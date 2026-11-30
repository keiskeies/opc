/**
 * DDL 表「建了却没有任何活查询路径引用」守卫（0104）—— 开的是【数据库表】这片此前没被探过
 * 的取材面：43 张迁移建的表里，5 张（charters / skill_mounts / artifacts_meta / trust_scores /
 * secrets）今天 5 格查询位置（FROM / INTO / UPDATE / JOIN / ALTER）全零。判据与「为什么只认
 * 这 5 格、为什么排掉 RENAME 过渡表、为什么具名保留这 5 张」写在 ddl-table-orphan.ts 头部。
 *
 * 四段（照 event-kind-producer / event-kind-consumer 的形状）：
 *  ① 取材面非空（DDL 采得出 44 张活表；消费语料非空、且确有一张活表被引用——漏扫会让 ② 把 44 张全判孤儿）。
 *  ② 今天 5 张孤儿表，全部具名保留（checkOrphanRoster 返回 ""）。
 *  ③ 判据承重（合成：5 格查询位置各自承重；纯注释/REFERENCES 单独不算引用；
 *     名单外出现孤儿表必须红；名单内已引用必须红；空理由/不在取材面必须红）。
 *  ④ 反向自证（给具名保留那张接一条活路径 ⇒ 判据当场判它已被引用 ⇒ 名单那一格红）。
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CHECKPOINT_DDL_FILE,
  checkOrphanRoster,
  collectDeclaredTables,
  findOrphanTables,
  HUB_SRC_ROOT,
  isTableReferencedIn,
  MIGRATIONS_DIR,
  ORPHAN_DDL_TABLE_ROSTER,
  WEB_SRC_ROOT,
} from "./ddl-table-orphan.js";
import { isRuntimeFixture } from "./run-fixtures.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** DDL 取材面：迁移目录全部 *.sql + checkpoint 的 DDL 声明（两棵树拼接成一片语料）。 */
const ddlCorpus = (): string => {
  const migDir = join(REPO_ROOT, MIGRATIONS_DIR);
  const migPart = readdirSync(migDir)
    .filter((n) => n.endsWith(".sql"))
    .sort()
    .map((n) => readFileSync(join(migDir, n), "utf8"))
    .join("\n");
  const ckptPart = readFileSync(join(REPO_ROOT, CHECKPOINT_DDL_FILE), "utf8");
  return migPart + "\n" + ckptPart;
};

/** 取材面：DDL 里声明的活表（已减去建表后 RENAME 的过渡表）。 */
const declaredTables = (): Set<string> => collectDeclaredTables(ddlCorpus());

/** 从一棵根 walk 出全部源码语料（js/ts/tsx/mjs，排 node_modules/dist/运行期夹具）。 */
const walk = (root: string): string => {
  const parts: string[] = [];
  const rec = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "dist") continue;
        rec(full);
      } else if (/\.(js|ts|tsx|mjs)$/.test(entry.name)) {
        if (isRuntimeFixture(entry.name)) continue;
        parts.push(readFileSync(full, "utf8"));
      }
    }
  };
  rec(root);
  return parts.join("\n");
};

/** 消费语料：packages/hub/src + packages/web（排 node_modules / dist / 运行期夹具）。 */
const consumerCorpus = (): string =>
  [
    walk(join(REPO_ROOT, HUB_SRC_ROOT)),
    walk(join(REPO_ROOT, WEB_SRC_ROOT)),
  ].join("\n");

describe("① 取材面非空（漏扫会让 ② 把 44 张活表全判成孤儿 = 假红一片）", () => {
  it("DDL 采得出 44 张活表（43 迁移 + checkpoint 减 1 张 RENAME 过渡表；确含 5 张具名保留 + 对照活表）", () => {
    const declared = declaredTables();
    expect(declared.size).toBe(44);
    for (const t of [
      "charters",
      "skill_mounts",
      "artifacts_meta",
      "trust_scores",
      "secrets",
    ]) {
      expect(declared, `${t} 应在取材面`).toContain(t);
    }
    // 正控制组：一张【确实】被活路径引用的表也在取材面里。
    expect(declared).toContain("evidence_bundles");
  });

  it("RENAME 过渡表 conversations_new 被排除（建了立刻 RENAME 成 conversations，它自己不是活表）", () => {
    const declared = declaredTables();
    expect(declared).not.toContain("conversations_new");
    // 而它重命名后的活表在取材面里。
    expect(declared).toContain("conversations");
  });

  it("消费语料非空（hub+web 都在，漏了会把所有表全判成孤儿）", () => {
    const corpus = consumerCorpus();
    expect(corpus.length).toBeGreaterThan(200_000);
    // 确含一张活表的引用（判据不是只认 hub 侧）。
    expect(isTableReferencedIn("evidence_bundles", corpus)).toBe(true);
  });
});

describe("② 今天 5 张「建了却 5 格全零」的表，全部具名保留", () => {
  it("⭐ checkOrphanRoster 返回空串（名单与今天的读数自洽）", () => {
    expect(
      checkOrphanRoster({
        declared: declaredTables(),
        consumerCorpus: consumerCorpus(),
        roster: ORPHAN_DDL_TABLE_ROSTER,
      }),
    ).toBe("");
  });

  it("5 张具名保留今天确实 5 格全零（名单格不是无主装饰）", () => {
    const corpus = consumerCorpus();
    for (const t of [
      "charters",
      "skill_mounts",
      "artifacts_meta",
      "trust_scores",
      "secrets",
    ]) {
      expect(isTableReferencedIn(t, corpus), `${t} 应仍 5 格全零`).toBe(false);
    }
  });

  it("孤儿读数非平凡（恰 5 张，不是 44 全报，也不是 0 报）", () => {
    const orphans = findOrphanTables(declaredTables(), consumerCorpus());
    expect(orphans).toEqual([
      "artifacts_meta",
      "charters",
      "secrets",
      "skill_mounts",
      "trust_scores",
    ]);
  });
});

describe("③ 判据承重：合成各种改法，各自红在该红的那一格上", () => {
  const ghost = "ghost_table";

  it("FROM 一格承重：有 `FROM t` ⇒ 被引用；纯注释里的表名 ⇒ 不引用", () => {
    expect(isTableReferencedIn(ghost, `SELECT * FROM ghost_table;`)).toBe(true);
    // 只在注释/文档里出现的裸表名不算（没有查询位置）。
    expect(isTableReferencedIn(ghost, `// 这张 ghost_table 目前没用上。`)).toBe(
      false,
    );
  });

  it("INTO 一格承重（写路径，非 FROM）", () => {
    expect(
      isTableReferencedIn(ghost, `INSERT INTO ghost_table (a) VALUES (1);`),
    ).toBe(true);
  });

  it("UPDATE 一格承重（改路径，非 FROM/INTO）", () => {
    expect(
      isTableReferencedIn(ghost, `UPDATE ghost_table SET x = 1 WHERE id = ?;`),
    ).toBe(true);
  });

  it("JOIN 一格承重（读侧联表）", () => {
    expect(
      isTableReferencedIn(ghost, `SELECT m.* FROM a JOIN ghost_table g ON …`),
    ).toBe(true);
  });

  it("ALTER TABLE 一格承重（在线 DDL 也算活路径）", () => {
    expect(
      isTableReferencedIn(ghost, `ALTER TABLE ghost_table ADD COLUMN b TEXT;`),
    ).toBe(true);
  });

  it("REFERENCES 挂过来的 FK 不算本表的活引用（那是另一张表挂过来的）", () => {
    // 只有 `REFERENCES ghost_table(id)`、没有 5 格查询位置 ⇒ 判未引用。
    expect(
      isTableReferencedIn(
        ghost,
        `CREATE TABLE other (id TEXT REFERENCES ghost_table(id));`,
      ),
    ).toBe(false);
  });

  it("表名前后瞻：`events` 不会误命中 `events_fts` / `sub_events`（词边界承重）", () => {
    expect(isTableReferencedIn("events", `SELECT * FROM events_fts;`)).toBe(
      false,
    );
    expect(isTableReferencedIn("events", `SELECT * FROM sub_events;`)).toBe(
      false,
    );
    expect(isTableReferencedIn("events", `SELECT * FROM events;`)).toBe(true);
  });

  it("⭐ 名单外的孤儿表 ⇒ checkOrphanRoster 红（新缺口不能静默入库）", () => {
    const msg = checkOrphanRoster({
      declared: new Set([ghost]),
      consumerCorpus: `SELECT * FROM some_live_table;`,
      roster: [],
    });
    expect(msg).toContain("名单外");
    expect(msg).toContain(ghost);
  });

  it("⭐ 名单里的表一旦被活路径引用 ⇒ checkOrphanRoster 红（接了线要摘掉主张）", () => {
    const msg = checkOrphanRoster({
      declared: new Set(ORPHAN_DDL_TABLE_ROSTER.map((e) => e.table).concat()),
      consumerCorpus: `INSERT INTO secrets (key, ciphertext, created_at) VALUES (?, ?, ?);`,
      roster: ORPHAN_DDL_TABLE_ROSTER,
    });
    expect(msg).toContain("现在【已】有活路径引用");
  });

  it("名单格空理由 ⇒ 红（没理由的登记等于把缺口登记成豁免）", () => {
    const msg = checkOrphanRoster({
      declared: new Set([ghost]),
      consumerCorpus: `SELECT * FROM live;`,
      roster: [{ table: ghost, reason: "   " }],
    });
    expect(msg).toContain("没有理由");
  });

  it("名单格指向一个已不在取材面的表 ⇒ 红（守着不存在的东西）", () => {
    const msg = checkOrphanRoster({
      declared: new Set(["live_table"]),
      consumerCorpus: `SELECT * FROM live_table;`,
      roster: [{ table: "gone_table", reason: "【被取代残留】旧表" }],
    });
    expect(msg).toContain("不在取材面里");
  });

  it("同名表登记两次 ⇒ 红", () => {
    const msg = checkOrphanRoster({
      declared: new Set([ghost]),
      consumerCorpus: `SELECT * FROM live;`,
      roster: [
        { table: ghost, reason: "【被取代残留】甲" },
        { table: ghost, reason: "【被取代残留】乙" },
      ],
    });
    expect(msg).toContain("登记了两次");
  });

  it("取材面 0 张表（DDL 断掉）⇒ checkOrphanRoster 红在取材而非退回全对", () => {
    const msg = checkOrphanRoster({
      declared: new Set(),
      consumerCorpus: `SELECT * FROM live;`,
      roster: [],
    });
    expect(msg).toContain("取材断了");
  });
});

describe("④ 反向自证：给具名保留那张接上活路径，判据当场改判它已被引用", () => {
  it("给 secrets 加一条 INSERT ⇒ 它从「孤儿」变「已引用」", () => {
    const live = `INSERT INTO secrets (key, ciphertext, created_at) VALUES (?, ?, ?);`;
    expect(isTableReferencedIn("secrets", live)).toBe(true);
    // 对照：纯生产/注释写法（无 5 格位置）不触发引用判定。
    expect(isTableReferencedIn("secrets", `// 目前不落 secrets 表。`)).toBe(
      false,
    );
  });

  it("当前真实语料里 5 张具名保留确实 5 格全零（保留格是「今天确实没人读写」，不是误判）", () => {
    const corpus = consumerCorpus();
    for (const t of [
      "charters",
      "skill_mounts",
      "artifacts_meta",
      "trust_scores",
      "secrets",
    ]) {
      expect(isTableReferencedIn(t, corpus), `${t} 若已有活路径就该摘掉`).toBe(
        false,
      );
    }
  });
});
