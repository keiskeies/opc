/**
 * 角色读视图的形状闸（round444，0120）。
 *
 * ── 这一发守的是哪一格 ─────────────────────────────────────────
 * `GET /api/v1/roles` 把 `listRoles` 的结果原样发出去，而 `rowToView` 里那一行
 * `category: row.category as RoleCategory` 是【裸转】：`as` 在运行期一个字节都不做。
 * roles.category 曾是全表【唯一没有 DDL CHECK】的枚举列（同表的 kind / model_tier 都有
 * `CHECK (col IN (…))`），round450/0030 已给它补上约束。自此两把尺子分工（0120 §10.5）：
 * DDL 挡【今后写不进】（正常 UPDATE/INSERT 越界值被当场拒绝），读侧这枚闸兜【库里
 * 已经拷进来的坏行】——旧库在 0030 之前遗留的坏值、绕过一切闸的手工写入，落进库就靠
 * 装配处拦住。0111 那守卫也不管这一格——它只把【已存在的 CHECK】配到词表，反面
 * （词表有、CHECK 没有）刻意不判红。
 * 于是「契约说只有五种分类」这句话，在从库到界面的整条路上【一次都没有被执行过】。
 *
 * 坏值到了界面不会崩，只会【安静地显示成别的东西】：group.js 的 `categoryLabels` 是一张
 * 没有兜底的字面量表，越界分类查出来是 undefined，直接落进模板串 ⇒ 卡片上出现
 * 「undefined · 内置 · N 人在任」（两处）；编辑表单那个 <select> 也没有能选中的 option，
 * 浏览器退回首项，于是下一次保存把坏值【洗成 executive】。这一族的形状与 0102/0113 同格：
 * 读侧契约先行，读路径却没接这道闸。
 *
 * ⚠ 闸落在 rowToView（行 → 视图的唯一一处装配），不是 GET 的 handler：列表、单读、编辑
 *   装配、写后回显四条路全过这一格，落 handler 只挡得住其中一条。
 *   这与 members/service.ts 的立场一致（那里在装配处 safeParse，坏了把原因翻成可读错误）。
 */
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ROLE_CATEGORIES } from "@opc/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { migrate } from "../../src/db/migrate.js";
import { WriteQueue } from "../../src/db/write-queue.js";
import { getRole, getRoleForEdit, listRoles } from "../../src/roles/service.js";
import { fixtureTmp } from "../fixtures/fixture-dir.js";

const TMP = fixtureTmp("roles-view-gate", import.meta.url);
mkdirSync(TMP, { recursive: true });

type AnyDb = {
  prepare: (sql: string) => {
    all: (...a: unknown[]) => Record<string, unknown>[];
    get: (...a: unknown[]) => Record<string, unknown> | undefined;
    run: (...a: unknown[]) => unknown;
  };
  exec: (sql: string) => void;
};

const queues: WriteQueue[] = [];
let fileSeq = 0;

async function newDb(): Promise<AnyDb> {
  const path = join(TMP, "rg-" + process.pid + "-" + ++fileSeq + ".db");
  const q = new WriteQueue(path) as WriteQueue;
  queues.push(q);
  const db = (
    q as unknown as { writeConnection: () => AnyDb }
  ).writeConnection();
  migrate(db as never);
  return db;
}

afterAll(async () => {
  for (const q of queues) {
    try {
      await (q as unknown as { close?: () => Promise<void> | void }).close?.();
    } catch {
      /* 关掉失败不影响别的 */
    }
  }
  rmSync(TMP, { recursive: true, force: true });
});

/**
 * 把 boss 那行的 category 换成契约外的值。
 *
 * 为什么绕 CHECK 直接写：这一发要模拟的正是「服务自己绝不会写、但库里就是有」的
 * 那一行（0030 在旧库上落地前就存在的坏行、绕过一切闸的手工改库）。走 `updateRole`
 * 反而测不到——写侧的请求契约本来就拦着非法 category；0030 之后连裸 UPDATE 也被
 * DDL CHECK 当场拒绝，只有 `PRAGMA ignore_check_constraints=ON` 能把坏值灌进 0030
 * 之后的新库里——读侧闸兜的就是这种「已经落库」的形状。
 */
function poisonCategory(db: AnyDb, roleId: string, value: string): void {
  db.exec("PRAGMA ignore_check_constraints = ON;");
  try {
    db.prepare("UPDATE roles SET category = ? WHERE role_id = ?").run(
      value,
      roleId,
    );
  } finally {
    db.exec("PRAGMA ignore_check_constraints = OFF;");
  }
}

function rawCategory(db: AnyDb, roleId: string): unknown {
  const row = db
    .prepare("SELECT category FROM roles WHERE role_id = ?")
    .get(roleId) as { category: unknown } | undefined;
  return row?.["category"];
}

function capture(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  return "";
}

describe("角色读视图：category 越界的行必须在装配处响，不送到界面", () => {
  it("夹具自锁：种子行今天全在词表内，闸不会把内置角色挡掉", async () => {
    const db = await newDb();
    const roles = listRoles(db as never);
    // 绝对值：内置角色随迁移而来，一条都不该被闸挡掉（挡掉 = 闸误伤）。
    expect(roles.length).toBeGreaterThan(0);
    expect(roles.some((r) => r.role_id === "boss")).toBe(true);
    // 夹具自锁第二层：种子值确实都在词表里，否则「全过闸」这一发是在量一个空集合。
    for (const r of roles) {
      expect(ROLE_CATEGORIES).toContain(r.category);
    }
  });

  it("0030 之后：越界值直接写不进 roles.category（DDL 物理闸，今后续写不坏）", async () => {
    const db = await newDb();
    expect(() =>
      db
        .prepare("UPDATE roles SET category = ? WHERE role_id = ?")
        .run("exec", "boss"),
    ).toThrow(/CHECK constraint failed/);
    const row = db
      .prepare("SELECT category FROM roles WHERE role_id = ?")
      .get("boss") as { category: unknown };
    expect(row["category"]).toBe("executive");
  });

  it("category 越界 ⇒ listRoles 当场抛，且报错点名是哪一行哪一列", async () => {
    const db = await newDb();
    poisonCategory(db, "boss", "exec");
    // 自锁：毒确实落库了（否则这一发量的是一条合法行，抛与不抛都与闸无关）。
    expect(rawCategory(db, "boss")).toBe("exec");
    const msg = capture(() => listRoles(db as never));
    expect(msg).not.toBe("");
    expect(msg).toContain("boss");
    expect(msg).toContain("category");
  });

  it("同一条闸覆盖单读与编辑装配（与列表共用同一次装配）", async () => {
    const db = await newDb();
    poisonCategory(db, "boss", "exec");
    expect(rawCategory(db, "boss")).toBe("exec");
    expect(capture(() => getRole(db as never, "boss"))).toContain("category");
    expect(capture(() => getRoleForEdit(db as never, "boss"))).toContain(
      "category",
    );
  });

  it("对照：把值改回合法 ⇒ 单读与列表重新读得到（闸不是恒红）", async () => {
    const db = await newDb();
    poisonCategory(db, "boss", "exec");
    expect(capture(() => getRole(db as never, "boss"))).toContain("category");
    poisonCategory(db, "boss", "executive");
    expect(rawCategory(db, "boss")).toBe("executive");
    expect(getRole(db as never, "boss")?.category).toBe("executive");
    expect(listRoles(db as never).some((r) => r.role_id === "boss")).toBe(true);
  });

  it("毒在别的行也只响那一行所在的读：不认识的行不会被静默跳过", async () => {
    const db = await newDb();
    // boss 合法、另一行越界 ⇒ 全量列表这一发必须响（列表把坏行一起端给界面才是最贵的形状）。
    const otherId = listRoles(db as never)
      .map((r) => r.role_id)
      .find((id) => id !== "boss");
    if (otherId === undefined) {
      // 自锁：没有第二个对象 ⇒ 这一发投毒的就是 "undefined" 这个字符串，判据会假绿。
      throw new Error(
        "夹具里找不到 boss 之外的角色行，这一发没有可投毒的对象。",
      );
    }
    poisonCategory(db, otherId, "sales");
    const msg = capture(() => listRoles(db as never));
    expect(msg).toContain(otherId);
    expect(capture(() => getRole(db as never, "boss"))).toBe("");
  });

  it("特技灌进毒后读侧闸照拦：读这格不靠 CHECK 顶班（两把尺子各自承重）", async () => {
    const db = await newDb();
    // 上一发已证普通 UPDATE 写不进越界值；这一发证 read-view 闸不是搭 0030 的便车——
    // 即使坏行真的落库（ignore_check_constraints 特技），装配处照样拦、点名是哪一行。
    poisonCategory(db, "boss", "exec");
    expect(rawCategory(db, "boss")).toBe("exec");
    expect(capture(() => listRoles(db as never))).toContain("boss");
    expect(capture(() => getRoleForEdit(db as never, "boss"))).toMatch(
      /category|exec/,
    );
  });
});
