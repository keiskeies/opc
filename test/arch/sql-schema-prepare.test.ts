/**
 * `*_SQL` 常量内容 ⟺ 真 schema prepare oracle（0110，round430）的判据测试。
 *
 * 四段（照 fetch-caller-contract / sql-const-orphan 的形状）：
 *  ① 真实树读数锁：246 条 *_SQL = 234 完全折叠 prepare + 8 骨架 prepare + 1 片段覆盖
 *     + 3 整发不可建模（恰 = roster），0 条 prepare 失败，主判据空串；oracle 双源建库
 *     的正反两发（checkpoints/writes 两张表在 oracle 里；只有迁移没有 checkpoint DDL 时
 *     REPLAY_CHECKPOINTS_SQL 必须报幽灵表 —— 否则第二段 DDL 接线不承重）。
 *  ② 判据承重：喂合成 facts，每支各打它自己那一格失守（prepare 失败点名 / 新不可建模
 *     未入册 / roster 项已可折叠要摘 / 空理由 / 片段未覆盖 / 全绿合成对照）。
 *  ③ 采集器端到端：合成小树跑 collectSqlPrepareFacts（真 prepare），锁 full/skel/frag/
 *     none 四种形状各一 + 两条反假绿抛错（0 文件 / 0 条 prepare 成功）+ 运行期夹具排除。
 *  ④ 取材口径自证：注释里的声明不计、属性位不算声明、小写名不算 —— 取材面只认
 *     `const 大写*_SQL = 字面量域表达式`。
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { openDb } from "../../packages/hub/src/db/driver.js";
import { migrate } from "../../packages/hub/src/db/migrate.js";
import { fixtureTmp } from "../../packages/hub/test/fixtures/fixture-dir.js";
import { BOUNDARY_PROBE } from "./run-fixtures.js";
import {
  buildOracleDatabase,
  checkSqlPrepare,
  collectSqlPrepareFacts,
  DYNAMIC_SQL_ROSTER,
  type OracleDb,
  type SqlPrepareEntry,
  type SqlPrepareFacts,
} from "./sql-schema-prepare.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TMP = fixtureTmp("sql-schema-oracle", import.meta.url);
const ORACLE: OracleDb = buildOracleDatabase(TMP);

afterAll(() => {
  ORACLE.close();
  rmSync(TMP, { recursive: true, force: true });
});

const FACTS: SqlPrepareFacts = collectSqlPrepareFacts(REPO_ROOT, ORACLE);
const byKind = (k: SqlPrepareEntry["kind"]) =>
  FACTS.entries.filter((e) => e.kind === k);
const namesOf = (k: SqlPrepareEntry["kind"]) =>
  byKind(k)
    .map((e) => e.name)
    .sort();
const errored = () => FACTS.entries.filter((e) => e.error !== "");

describe("① 真实树读数锁（读数变了 = 行为变了，先解释再动尺）", () => {
  it("取材面非空：142+ 个 hub/src 文件、246 条 *_SQL 声明", () => {
    expect(FACTS.filesScanned).toBeGreaterThanOrEqual(142);
    expect(FACTS.total).toBe(246);
  });

  it("四种形状配平：234 full + 8 skel + 1 frag + 3 none = 246", () => {
    expect(byKind("full").length).toBe(234);
    expect(byKind("skel").length).toBe(8);
    expect(byKind("frag").length).toBe(1);
    expect(byKind("none").length).toBe(3);
  });

  it("骨架折叠确实触达那 8 枚（折叠器整体失灵会全掉进 none/roster 外）", () => {
    expect(namesOf("skel")).toEqual(
      [
        "ACTIVE_SQL",
        "BLOCKED_SQL",
        "CHARTER_ATTEMPTS_SQL",
        "CHARTER_BLOCKED_SQL",
        "CHARTER_CANDIDATES_SQL",
        "MEMORY_COVERAGE_SQL",
        "PATROL_SQL",
        "STOPPED_SQL",
      ].sort(),
    );
    for (const e of byKind("skel")) expect(e.error).toBe("");
  });

  it("片段覆盖恰 1 枚且是 CONV_READ_CURSOR_SQL（父 CONV_VIEW_COLS 在 oracle 上过了它才过）", () => {
    expect(namesOf("frag")).toEqual(["CONV_READ_CURSOR_SQL"]);
    expect(byKind("frag")[0]?.error).toBe("");
  });

  it("0 条 prepare 失败，主判据空串", () => {
    expect(errored()).toEqual([]);
    expect(checkSqlPrepare(FACTS)).toBe("");
  });

  it("oracle 双源建库：checkpoints/writes 两张表真在（第二段 DDL 源接线）", () => {
    const rows = ORACLE.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (?, ?)",
    ).all("checkpoints", "writes") as { name: string }[];
    expect(rows.map((r) => String(r.name)).sort()).toEqual([
      "checkpoints",
      "writes",
    ]);
  });

  it("反向对照：只跑迁移不并 CHECKPOINT_TABLES 时 REPLAY_CHECKPOINTS_SQL 必报幽灵表", () => {
    const db = openDb(join(TMP, "neg-checkpoint.db"));
    try {
      migrate(db);
      expect(() => db.prepare("SELECT * FROM checkpoints")).toThrow(
        /no such table/u,
      );
    } finally {
      db.close();
    }
  });
});

/** 合成 facts 的便捷构造：给定条目数组拼一份最小 facts。 */
function factsOf(entries: SqlPrepareEntry[]): SqlPrepareFacts {
  return { filesScanned: 1, total: entries.length, entries };
}
const okFull = (name: string): SqlPrepareEntry => ({
  file: "a.ts",
  line: 1,
  name,
  kind: "full",
  error: "",
});

describe("② 判据承重（每支各喂它自己那格失守）", () => {
  it("prepare 失败要点名到文件行号与原因", () => {
    const f = factsOf([
      okFull("GOOD_SQL"),
      {
        file: "b.ts",
        line: 42,
        name: "BAD_SQL",
        kind: "full",
        error: "no such column: ghost",
      },
    ]);
    const out = checkSqlPrepare(f);
    expect(out).toContain("b.ts:42 BAD_SQL");
    expect(out).toContain("no such column: ghost");
  });

  it("新出现的整发不可建模常量未入 roster ⇒ 红并点名", () => {
    const f = factsOf([
      okFull("GOOD_SQL"),
      { file: "c.ts", line: 7, name: "NEW_DYN_SQL", kind: "none", error: "" },
    ]);
    expect(checkSqlPrepare(f)).toContain("NEW_DYN_SQL");
  });

  it("roster 项今天已可静态折叠 ⇒ stale 豁免红（豁免不许比现实活得久）", () => {
    const f = factsOf([okFull("GOOD_SQL"), okFull("FTS_SEARCH_SQL")]);
    expect(checkSqlPrepare(f)).toContain("FTS_SEARCH_SQL");
  });

  it("roster 理由为空 ⇒ 红：空理由 = 垃圾桶", () => {
    const f = factsOf([
      { file: "d.ts", line: 1, name: "X_DYN_SQL", kind: "none", error: "" },
    ]);
    const out = checkSqlPrepare(f, [
      { name: "X_DYN_SQL", reason: "   " },
      ...DYNAMIC_SQL_ROSTER,
    ]);
    expect(out).toContain("X_DYN_SQL");
    expect(out).toContain("没写理由");
  });

  it("片段未被父覆盖（error 由采集器写入）⇒ 判据兜住并点名", () => {
    const f = factsOf([
      {
        file: "e.ts",
        line: 9,
        name: "ORPHAN_FRAG_SQL",
        kind: "frag",
        error: "片段值不是任何一条完全折叠语句的逐字子串（父语句未验证它）",
      },
    ]);
    expect(checkSqlPrepare(f)).toContain("ORPHAN_FRAG_SQL");
  });

  it("全绿合成对照：真实 none 三枚 + 无错条目 ⇒ 空串（上面各支的红都是各自那格造成的）", () => {
    const f = factsOf([
      okFull("GOOD_SQL"),
      ...DYNAMIC_SQL_ROSTER.map(
        (r): SqlPrepareEntry => ({
          file: "d.ts",
          line: 1,
          name: r.name,
          kind: "none",
          error: "",
        }),
      ),
    ]);
    expect(checkSqlPrepare(f)).toBe("");
  });
});

/** 在合成小树里写一个 hub/src 文件。 */
function miniFile(root: string, name: string, body: string): void {
  const dir = join(root, "packages", "hub", "src");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), body, "utf8");
}

describe("③ 采集器端到端（合成小树 + 真 oracle，四种形状各打一发）", () => {
  const MINI = join(TMP, "mini-good");
  miniFile(
    MINI,
    "a.ts",
    'export const A_SQL = "SELECT name FROM sqlite_master";\n',
  );
  miniFile(
    MINI,
    "s.ts",
    "function dyn(a: string): string { return a; }\n" +
      'export const S_SQL = "SELECT name FROM sqlite_master WHERE name = " + dyn("a");\n',
  );
  miniFile(
    MINI,
    "f.ts",
    // 片段值是 A_SQL 折叠值的逐字子串 ⇒ 覆盖通过
    'export const F_FRAG_SQL = "name FROM sqlite_master";\n',
  );
  miniFile(
    MINI,
    "n.ts",
    "function gen(a: string): string { return a; }\n" +
      'export const N_ONE_SQL: string = gen("x");\n',
  );
  const good = collectSqlPrepareFacts(MINI, ORACLE);

  it("full/skel/frag/none 各恰一，且可判定的三发 0 error", () => {
    expect(good.total).toBe(4);
    expect(namesOf2(good, "full")).toEqual(["A_SQL"]);
    expect(namesOf2(good, "skel")).toEqual(["S_SQL"]);
    expect(namesOf2(good, "frag")).toEqual(["F_FRAG_SQL"]);
    expect(namesOf2(good, "none")).toEqual(["N_ONE_SQL"]);
    for (const e of good.entries)
      if (e.kind !== "none") expect(e.error).toBe("");
  });

  function namesOf2(f: SqlPrepareFacts, k: SqlPrepareEntry["kind"]): string[] {
    return f.entries
      .filter((e) => e.kind === k)
      .map((e) => e.name)
      .sort();
  }

  it("片段未被覆盖的合成格：frag 带 error 点名（真树里这格恒 0）", () => {
    const root = join(TMP, "mini-frag");
    // 一条能 prepare 的语句打底（否则「0 条 prepare 成功」哨兵先抛，测不到片段格）
    miniFile(
      root,
      "a.ts",
      'export const A_SQL = "SELECT name FROM sqlite_master";\n',
    );
    // 不以语句关键字开头 ⇒ 片段；内容没被任何完全折叠语句逐字包含 ⇒ 未覆盖
    miniFile(root, "g.ts", 'export const G_FRAG_SQL = "qqq_nope FROM x";\n');
    const f = collectSqlPrepareFacts(root, ORACLE);
    const e = f.entries.find((x) => x.name === "G_FRAG_SQL");
    expect(e?.kind).toBe("frag");
    expect(e?.error).toContain("逐字子串");
  });

  it("反假绿①：取材 0 文件 ⇒ 抛错不空跑", () => {
    const empty = join(TMP, "mini-empty", "packages", "hub", "src");
    mkdirSync(empty, { recursive: true });
    expect(() =>
      collectSqlPrepareFacts(join(TMP, "mini-empty"), ORACLE),
    ).toThrow(/0 个 .ts/u);
  });

  it("反假绿②：语句全挂 ⇒ 0 条 prepare 成功也抛（不把全红读成跑过了）", () => {
    const root = join(TMP, "mini-ghost");
    miniFile(
      root,
      "g1.ts",
      'export const G1_SQL = "SELECT nope FROM ghost_table";\n',
    );
    expect(() => collectSqlPrepareFacts(root, ORACLE)).toThrow(/prepare 成功/u);
  });

  it("运行期夹具探针（isRuntimeFixture）不计入取材面", () => {
    const root = join(TMP, "mini-probe");
    miniFile(
      root,
      "a.ts",
      'export const A_SQL = "SELECT name FROM sqlite_master";\n',
    );
    const before = collectSqlPrepareFacts(root, ORACLE).total;
    miniFile(
      root,
      BOUNDARY_PROBE,
      'export const PROBE_SQL = "SELECT name FROM sqlite_master";\n',
    );
    const after = collectSqlPrepareFacts(root, ORACLE);
    expect(after.total).toBe(before);
  });
});

describe("④ 取材口径自证（注释 / 属性位 / 小写名都不算声明）", () => {
  const ROOT = join(TMP, "mini-scope");
  miniFile(
    ROOT,
    "a.ts",
    [
      'export const REAL_SQL = "SELECT name FROM sqlite_master";',
      '// const COMMENTED_SQL = "SELECT nope FROM ghost";',
      '/* const BLOCKED_SQL = "SELECT nope2 FROM ghost2"; */',
      'export const cfg = { CFG_PROP_SQL: "SELECT nope3 FROM ghost3" };',
      'const lower_sql = "SELECT nope4 FROM ghost4";',
    ].join("\n") + "\n",
  );
  const f = collectSqlPrepareFacts(ROOT, ORACLE);

  it("恰 1 枚被采（REAL_SQL），注释/属性/小写四格全部不计", () => {
    expect(f.total).toBe(1);
    expect(f.entries[0]?.name).toBe("REAL_SQL");
  });
});
