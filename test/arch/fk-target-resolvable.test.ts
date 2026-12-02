/**
 * 外键目标可解性（0112，round432）的判据测试。
 *
 * 五段：
 *  ① 真实树读数锁：迁移 30 个文件 / schema 49 条边 / 文本 53 条声明 / 组合键 0 /
 *     自引用 5（点名到列）/ schema 边键无重 / parent 与 parent 列逐条是真表真列 /
 *     文本声明括号里那一位也是真列 / 文本比 schema 多出的恰是那 4 条且 origin 与
 *     roster 键集合逐字相等 / 主判据空串。
 *  ② 判据承重：喂合成 facts，九格各打它自己那一格失守（目标表缺 / 目标列缺 / 目标列
 *     不可引用 / 表级 UNIQUE 不许判宽 / 文本多一条未入册 / roster 项文本里已无 /
 *     raw 漂 / 已解开还留着 / 空理由 / 空收回 / 同一子列两个目标）+ 全绿合成对照。
 *  ③ 「可被引用」这把尺子对表 SQLite：26 种 parent 形状逐种真建真插，拿 SQLite 的
 *     当场判决与 ruleParentAccepts 比一致——这发是 ruleParentAccepts 存在的全部理由。
 *     另加 `to IS NULL`（不带列名的 REFERENCES）必须抛，不许按「能解」蒙过去。
 *  ④ 文本采集器口径：注释行不算 / 无表上下文进 unparsed / 表级 FOREIGN KEY 进 unparsed /
 *     ALTER 行取 ALTER 的表名 / CREATE 行取 CREATE 的表名（含 IF NOT EXISTS 与引号）。
 *  ⑤ 反假绿：0 迁移文件、oracle 库里 0 条边、文本 0 条边、有行归不了属，四条哨兵
 *     各抛各的（都构造得出真输入，不靠读源码字节）。
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { openDb } from "../../packages/hub/src/db/driver.js";
import { fixtureTmp } from "../../packages/hub/test/fixtures/fixture-dir.js";
import {
  checkFkTargets,
  collectEdgesFromSchema,
  collectFkFacts,
  collectTextEdges,
  edgeKey,
  type FkEdge,
  type FkFacts,
  listMigrationFiles,
  listSchemaTables,
  MIGRATIONS_DIR,
  readIndexColumns,
  readIndexList,
  readTableInfo,
  ruleParentAccepts,
  STALE_FK_ROSTER,
  type StaleFkRosterEntry,
  unresolvableReason,
} from "./fk-target-resolvable.js";
import { buildOracleDatabase, type OracleDb } from "./sql-schema-prepare.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TMP = fixtureTmp("fk-target-resolvable", import.meta.url);
const MIG_DIR = join(REPO_ROOT, MIGRATIONS_DIR);
const ORACLE = buildOracleDatabase(TMP);

afterAll(() => {
  ORACLE.close();
  rmSync(TMP, { recursive: true, force: true });
});

const FILES = listMigrationFiles(MIG_DIR);
const FACTS: FkFacts = collectFkFacts(REPO_ROOT, ORACLE);
const SCHEMA_KEYS = new Set(FACTS.schemaEdges.map(edgeKey));

const selfKeys = (): string[] =>
  FACTS.schemaEdges
    .filter((e) => e.selfRef)
    .map(edgeKey)
    .sort();
const staleTextEdges = (): FkEdge[] =>
  FACTS.textEdges.filter((e) => !SCHEMA_KEYS.has(edgeKey(e)));
let caseSeq = 0;
/** 每个用例一个目录名（共享计数器：前缀各段不同，天然不撞）。 */
function nextCase(prefix: string): string {
  caseSeq += 1;
  return join(TMP, prefix + caseSeq);
}

const lineOf = (origin: string): string => {
  const [f, ln] = origin.split(":");
  return (
    readFileSync(join(MIG_DIR, f as string), "utf8").split("\n")[
      Number(ln) - 1
    ] ?? ""
  );
};

describe("① 真实树读数锁", () => {
  it("迁移文件 30 个 .sql", () => {
    expect(FILES.length).toBe(30);
    // 计数会把「只收 .sql」洗掉：一个 .md 混进来只要总数仍 29 就不红，所以要形状断言。
    expect(FILES.every((f) => f.endsWith(".sql"))).toBe(true);
    expect(FILES).toEqual([...FILES].sort());
  });
  it("schema 49 条边 / 文本 53 条声明 / 组合键 0 / 自引用 5 枚点名", () => {
    expect(FACTS.schemaEdges.length).toBe(49);
    expect(FACTS.textEdges.length).toBe(53);
    expect(FACTS.schemaEdges.filter((e) => e.composite)).toEqual([]);
    expect(selfKeys()).toEqual([
      "backlog_items.merged_into->backlog_items",
      "backlog_items.parent_id->backlog_items",
      "messages.reply_to->messages",
      "roles.reports_to->roles",
      "tasks.parent_id->tasks",
    ]);
  });
  it("schema 边键无重（同一条 FOREIGN KEY 子句不会被并错或拆重）", () => {
    expect(SCHEMA_KEYS.size).toBe(FACTS.schemaEdges.length);
    // origin/raw 是文本侧字段，schema 侧恒为空串（SQLite 不报来源）。锁住这个空：
    // 若哪天有人给 schema 侧也填上 origin，roster 的 raw 判据就会同时吃两种来源。
    expect(
      FACTS.schemaEdges.every((e) => e.origin === "" && e.raw === ""),
    ).toBe(true);
  });
  it("每条 schema 边的 parent 是真表、parent 列是真列", () => {
    const tables = new Set(listSchemaTables(ORACLE));
    for (const e of FACTS.schemaEdges) {
      expect(tables.has(e.parent), `${edgeKey(e)} 的 parent 不是真表`).toBe(
        true,
      );
      expect(e.parentCols.length, `${edgeKey(e)} 没有目标列`).toBeGreaterThan(
        0,
      );
      const cols = ORACLE.prepare(`PRAGMA table_info("${e.parent}")`).all() as {
        name: string;
      }[];
      for (const pc of e.parentCols) {
        expect(
          cols.some((c) => c.name === pc),
          `${e.parent}.${pc} 不是真列`,
        ).toBe(true);
      }
    }
  });
  it("文本比 schema 多出的恰是 4 条，origin 逐字锁死", () => {
    expect(
      staleTextEdges()
        .map((e) => `${edgeKey(e)} @${e.origin}`)
        .sort(),
    ).toEqual([
      "conversations.member_a->members @0015_conversations.sql:33",
      "conversations.member_b->members @0015_conversations.sql:34",
      "conversations_new.group_id->groups @0028_boss_private_conversations.sql:23",
      "roles_new.reports_to->roles @0030_roles_category_check.sql:38",
    ]);
  });
  it("roster 恰 4 项、键集合与今天的陈旧文本边逐字相等、raw 与原文逐字相等", () => {
    expect(STALE_FK_ROSTER.length).toBe(4);
    const stale = new Map(staleTextEdges().map((e) => [edgeKey(e), e]));
    expect([...STALE_FK_ROSTER].map((r) => r.key).sort()).toEqual(
      [...stale.keys()].sort(),
    );
    for (const r of STALE_FK_ROSTER) {
      const e = stale.get(r.key) as FkEdge;
      expect(e.raw, `${r.key} 的 roster raw 与原文不符`).toBe(r.raw);
      expect(r.reason.trim().length).toBeGreaterThan(0);
      expect(r.retract.trim().length).toBeGreaterThan(0);
    }
  });
  it("每一条文本边的 origin 那一行真含 REFERENCES 与它自己的子列名", () => {
    for (const e of FACTS.textEdges) {
      const line = lineOf(e.origin);
      expect(line).toContain("REFERENCES");
      expect(line).toContain(e.childCols[0] as string);
      expect(e.raw).toBe(line.trim());
    }
  });
  it("文本声明括号里的目标列在终态 schema 里是真列（53 条逐条）", () => {
    // REFERENCES_RE 的第二组（目标列）在文本侧只进 FkEdge.parentCols，而 edgeKey 不吃它，
    // 所以「括号里那一位」必须在这儿有判决，否则它是一根采了不判的装饰线。
    // schema 侧那条边的目标列由 SQLite 自己报，判据在 checkFkTargets；这里补的是它看不见的
    // 那一格：FK 已被后续重建摘掉的 4 条声明（conversations.member_a/member_b、
    // conversations_new.group_id、roles_new.reports_to），SQLite 再也不报它们，但读迁移
    // 文本的人照样按它办事。
    const tables = new Set(listSchemaTables(ORACLE));
    const colsCache = new Map<string, string[]>();
    const colsOf = (t: string): string[] => {
      let c = colsCache.get(t);
      if (!c) {
        c = (
          ORACLE.prepare(`PRAGMA table_info("${t}")`).all() as unknown as {
            name: string;
          }[]
        ).map((r) => r.name);
        colsCache.set(t, c);
      }
      return c;
    };
    const parentGone: string[] = [];
    for (const e of FACTS.textEdges) {
      // 不带列名的写法今天 0 条（实测）；出现就是这把握子没量过的一格，先抛话再说。
      expect(
        e.parentCols.length,
        `${edgeKey(e)} @${e.origin} 文本没写出目标列（0112 §3 没量过这一格）`,
      ).toBe(1);
      if (!tables.has(e.parent)) {
        parentGone.push(`${edgeKey(e)} @${e.origin}`);
        continue;
      }
      expect(
        colsOf(e.parent).includes(e.parentCols[0] as string),
        `${edgeKey(e)} @${e.origin} 声明的目标列 ${e.parentCols[0]} 不是 ${e.parent} 的列`,
      ).toBe(true);
    }
    // 今天每条文本边的 parent 表都还在终态 schema 里（表整个消失的那格由 roster 那侧管）。
    expect(parentGone).toEqual([]);
  });
  it("反向对照：ALTER 归属若退回「沿用上一条 CREATE TABLE」，8 条边会挂错表", () => {
    // 0112 表头那条口径（ALTER 行取 ALTER 的表名）的承重证明：同一批 REFERENCES 行、
    // 同一个子列取法，只把「所属表」换成「沿用上一条 CREATE TABLE」，就有 8 条挂到别的表上。
    // 这 8 条全是 ALTER TABLE … ADD COLUMN … REFERENCES（0017 四条 meetings、0024 一条、
    // 0027 三条 research_cards），沿用口径下它们会被记到各文件里前一张 CREATE 的表上。
    const ALTER_KEYS = [
      "meetings.group_id->groups",
      "meetings.moderator_member_id->members",
      "meetings.owner_member_id->members",
      "meetings.summary_doc_id->documents",
      "meetings.next_speaker_member_id->members",
      "research_cards.group_id->groups",
      "research_cards.backlog_item_id->backlog_items",
      "research_cards.doc_id->documents",
    ];
    const realKeys = new Set(FACTS.textEdges.map(edgeKey));
    for (const k of ALTER_KEYS) {
      expect(realKeys.has(k), `真口径下应有 ${k}`).toBe(true);
      expect(SCHEMA_KEYS.has(k), `终态 schema 里应有 ${k}`).toBe(true);
    }
    // 独立写一遍朴素解析：只有 CREATE TABLE 会换表，ALTER 不换。
    const naive = new Set<string>();
    for (const f of FILES) {
      let cur = "";
      for (const ln of readFileSync(join(MIG_DIR, f), "utf8").split("\n")) {
        const ct =
          /^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["']?([A-Za-z0-9_]+)/iu.exec(
            ln,
          );
        if (ct) cur = ct[1] as string;
        if (
          /^\s*--/u.test(ln) ||
          !ln.toUpperCase().includes("REFERENCES") ||
          !cur
        )
          continue;
        const refs = /REFERENCES\s+["']?([A-Za-z0-9_]+)/iu.exec(ln);
        const col =
          /^\s*(?:ALTER\s+TABLE\s+\S+\s+ADD\s+COLUMN\s+)?["']?([A-Za-z0-9_]+)/iu.exec(
            ln,
          );
        if (!refs || !col) continue;
        naive.add(`${cur}.${col[1]}->${refs[1]}`);
      }
    }
    for (const k of ALTER_KEYS) {
      expect(naive.has(k), `朴素口径不该解出 ${k}（它把表名沿用了）`).toBe(
        false,
      );
    }
  });
  it("文本边按 文件名升序 + 同文件内行号升序（origin 可复现，不随 readdir 顺序漂）", () => {
    // origin 的行号没有零填充，所以判据不是「字符串升序」（:101 会排在 :37 前面），
    // 而是采集顺序本身：迁移文件按名升序、同一文件内按行号升序。
    const o = FACTS.textEdges.map((e) => e.origin);
    const ordered = [...o].sort((x, y) => {
      const [xf, xl] = x.split(":");
      const [yf, yl] = y.split(":");
      return xf === yf
        ? Number(xl) - Number(yl)
        : (xf as string) < (yf as string)
          ? -1
          : 1;
    });
    expect(o).toEqual(ordered);
  });
  it("表清单只收 type='table' 且不含 sqlite_%（拿独立重述的清单对一遍）", () => {
    // 采集器把 sqlite_master 拆成两条口径（type='table' 与 NOT LIKE 'sqlite_%'）。
    // 真 oracle 库里两格都真吃得到：AUTOINCREMENT 建了 sqlite_sequence（实测），
    // 而每张带 autoindex 的表都在 sqlite_master 里挂一条 type='index' 的同族名字。
    // 这里独立重述一遍取法，少任一条口径都会与守卫的清单不等。
    const tablesOnly = (
      ORACLE.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      ).all() as unknown as { name: string }[]
    )
      .map((r) => r.name)
      .sort();
    expect([...listSchemaTables(ORACLE)].sort()).toEqual(tablesOnly);
    // 两格各自确认真有东西被剔掉：影子表在 sqlite_master 里、但不在清单里。
    const loose = (
      ORACLE.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table'",
      ).all() as unknown as { name: string }[]
    ).map((r) => r.name);
    expect(loose).toContain("sqlite_sequence");
    expect(tablesOnly).not.toContain("sqlite_sequence");
    const notLike = (
      ORACLE.prepare(
        "SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND type = 'table' OR name LIKE 'sqlite_%'",
      ).all() as unknown as { name: string }[]
    ).map((r) => r.name);
    expect(new Set(notLike).size).toBeGreaterThan(new Set(tablesOnly).size);
  });
  it("主判据在真树上是空串", () => {
    expect(checkFkTargets(ORACLE, FACTS)).toBe("");
  });
});

describe("② 判据承重（合成 facts + 真开的小库）", () => {
  const edge = (
    child: string,
    childCol: string,
    parent: string,
    parentCol: string,
    origin = "9001_x.sql:1",
    raw = `${childCol} TEXT REFERENCES ${parent}(${parentCol}),`,
  ): FkEdge => ({
    child,
    childCols: [childCol],
    parent,
    parentCols: [parentCol],
    selfRef: child === parent,
    origin,
    raw,
    composite: false,
  });
  const rosterItem = (
    key: string,
    over: Partial<StaleFkRosterEntry> = {},
  ): StaleFkRosterEntry => ({
    key,
    raw: "b TEXT REFERENCES p(id),",
    reason: "合成：这条声明今天已被重建摘掉。",
    retract: "外键补回 schema 后删本项。",
    ...over,
  });
  /** 只含两张小表的临时库：p 有 PK 与一枚裸列与一枚表级 UNIQUE，q 三个裸列。 */
  function miniDb(): { db: OracleDb; close: () => void } {
    const dir = nextCase("mini-");
    mkdirSync(dir, { recursive: true });
    const db = openDb(join(dir, "db.sqlite"));
    db.exec(
      `CREATE TABLE p(id TEXT PRIMARY KEY, plain TEXT, other TEXT, UNIQUE(other))`,
    );
    db.exec(`CREATE TABLE q(a TEXT, b TEXT, c TEXT)`);
    return {
      db,
      close: () => {
        db.close();
        rmSync(dir, { recursive: true, force: true });
      },
    };
  }

  it("全绿对照：目标表 + PK 列 ⇒ 空串", () => {
    const { db, close } = miniDb();
    const e = edge("q", "a", "p", "id");
    expect(
      checkFkTargets(
        db,
        { filesScanned: 1, schemaEdges: [e], textEdges: [e] },
        [],
      ),
    ).toBe("");
    close();
  });
  it("目标表不存在 ⇒ missing-table（且这一格不再往下判列）", () => {
    const { db, close } = miniDb();
    const e = edge("q", "a", "ghost", "id");
    expect(unresolvableReason(db, e, new Set(["p", "q"]))).toBe(
      "missing-table",
    );
    expect(
      checkFkTargets(
        db,
        { filesScanned: 1, schemaEdges: [e], textEdges: [] },
        [],
      ),
    ).toContain("missing-table");
    close();
  });
  it("目标列不存在 ⇒ missing-column", () => {
    const { db, close } = miniDb();
    const e = edge("q", "a", "p", "nope");
    expect(unresolvableReason(db, e, new Set(["p", "q"]))).toBe(
      "missing-column",
    );
    expect(
      checkFkTargets(
        db,
        { filesScanned: 1, schemaEdges: [e], textEdges: [] },
        [],
      ),
    ).toContain("missing-column");
    close();
  });
  it("目标列存在但不可引用 ⇒ not-unique", () => {
    const { db, close } = miniDb();
    const e = edge("q", "a", "p", "plain");
    expect(unresolvableReason(db, e, new Set(["p", "q"]))).toBe("not-unique");
    const msg = checkFkTargets(
      db,
      { filesScanned: 1, schemaEdges: [e], textEdges: [] },
      [],
    );
    expect(msg).toContain("not-unique");
    expect(msg).toContain("第一次写就会抛");
    close();
  });
  it("表级 UNIQUE 单列 ⇒ 可引用（not-unique 不许判宽）", () => {
    const { db, close } = miniDb();
    expect(
      unresolvableReason(db, edge("q", "a", "p", "other"), new Set(["p", "q"])),
    ).toBe("");
    close();
  });
  it("文本多一条未入 roster 的边 ⇒ 点名并给出文件行号", () => {
    const { db, close } = miniDb();
    const msg = checkFkTargets(
      db,
      {
        filesScanned: 1,
        schemaEdges: [edge("q", "a", "p", "id")],
        textEdges: [edge("q", "b", "p", "id", "9001_x.sql:7")],
      },
      [],
    );
    expect(msg).toContain("q.b->p");
    expect(msg).toContain("9001_x.sql:7");
    close();
  });
  it("roster 项在今天的文本里已不存在 ⇒ stale 红", () => {
    const { db, close } = miniDb();
    const msg = checkFkTargets(
      db,
      {
        filesScanned: 1,
        schemaEdges: [edge("q", "a", "p", "id")],
        textEdges: [],
      },
      [rosterItem("q.zzz->p")],
    );
    expect(msg).toContain(
      "q.zzz->p 在 roster 里，但今天的迁移文本里没有这条声明",
    );
    close();
  });
  it("roster 项的 raw 与今天的原文不符 ⇒ 红（豁免文本停在旧值）", () => {
    const { db, close } = miniDb();
    const e = edge(
      "q",
      "b",
      "p",
      "id",
      "9001_x.sql:7",
      "b TEXT REFERENCES p(id) ON DELETE SET NULL,",
    );
    const msg = checkFkTargets(
      db,
      { filesScanned: 1, schemaEdges: [], textEdges: [e] },
      [rosterItem("q.b->p")],
    );
    expect(msg).toContain("的声明原文变了");
    expect(msg).toContain("ON DELETE SET NULL");
    close();
  });
  it("roster 项已经在 schema 里解开 ⇒ 该删（豁免不许盖住真边）", () => {
    const { db, close } = miniDb();
    const e = edge("q", "a", "p", "id");
    const msg = checkFkTargets(
      db,
      { filesScanned: 1, schemaEdges: [e], textEdges: [e] },
      [rosterItem("q.a->p", { raw: e.raw })],
    );
    expect(msg).toContain("q.a->p 已经在终态 schema 里解开了");
    close();
  });
  it("空理由与空收回各红一发，写法齐全时绿", () => {
    const { db, close } = miniDb();
    const e = edge("q", "b", "p", "id");
    const mk = (over: Partial<StaleFkRosterEntry>): string =>
      checkFkTargets(db, { filesScanned: 1, schemaEdges: [], textEdges: [e] }, [
        rosterItem("q.b->p", over),
      ]);
    expect(mk({ reason: "   " })).toContain("空理由 = 垃圾桶");
    expect(mk({ retract: "" })).toContain("没写收回条件");
    expect(mk({})).toBe("");
    close();
  });
  it("同一子列在文本里指向两个目标 ⇒ 红", () => {
    const { db, close } = miniDb();
    const msg = checkFkTargets(
      db,
      {
        filesScanned: 1,
        schemaEdges: [edge("q", "a", "p", "id")],
        textEdges: [edge("q", "a", "p", "id"), edge("q", "a", "p2", "id2")],
      },
      [],
    );
    expect(msg).toContain("q.a 在文本里被声明成指向多个目标");
    expect(msg).toContain("p,p2");
    close();
  });
});

describe("③ 「可被引用」这把尺子对表 SQLite（26 种 parent 形状）", () => {
  type Shape = {
    name: string;
    ddl: readonly string[];
    parentCols: readonly string[];
    want: boolean;
  };
  const SHAPES: readonly Shape[] = [
    {
      name: "int_pk",
      ddl: [`CREATE TABLE p(i INTEGER PRIMARY KEY)`],
      parentCols: ["i"],
      want: true,
    },
    {
      name: "int_pk_desc",
      ddl: [`CREATE TABLE p(i INTEGER PRIMARY KEY DESC)`],
      parentCols: ["i"],
      want: true,
    },
    {
      name: "text_pk",
      ddl: [`CREATE TABLE p(t TEXT PRIMARY KEY)`],
      parentCols: ["t"],
      want: true,
    },
    {
      // p 有一枚单列 PK(t)，但引用的是另一枚裸列 u ⇒ SQLite 判非法。
      // 这一格钉的是 ① 里「引用的正是那枚 PK」这条线：只看「有单列 PK」会判宽。
      name: "pk_other_plain_col",
      ddl: [`CREATE TABLE p(t TEXT PRIMARY KEY, u TEXT)`],
      parentCols: ["u"],
      want: false,
    },
    {
      // p 的单列 PK(a) 之外还有一枚裸列 b，引用 (a,b) 这一组 ⇒ 非法。
      // 这一格钉的是 ① 里「parentCols 恰一列」这条线：少判这一位会判宽。
      name: "pk_plus_extra_ref",
      ddl: [`CREATE TABLE p(a TEXT PRIMARY KEY, b TEXT)`],
      parentCols: ["a", "b"],
      want: false,
    },
    {
      name: "col_unique",
      ddl: [`CREATE TABLE p(c TEXT UNIQUE)`],
      parentCols: ["c"],
      want: true,
    },
    {
      name: "tbl_unique1",
      ddl: [`CREATE TABLE p(c TEXT, UNIQUE(c))`],
      parentCols: ["c"],
      want: true,
    },
    {
      name: "tbl_unique2",
      ddl: [`CREATE TABLE p(a TEXT, b TEXT, UNIQUE(a,b))`],
      parentCols: ["a", "b"],
      want: true,
    },
    {
      name: "tbl_unique2_subset",
      ddl: [`CREATE TABLE p(a TEXT, b TEXT, UNIQUE(a,b))`],
      parentCols: ["a"],
      want: false,
    },
    {
      name: "plain_col",
      ddl: [`CREATE TABLE p(c TEXT)`],
      parentCols: ["c"],
      want: false,
    },
    {
      name: "not_null_plain",
      ddl: [`CREATE TABLE p(c TEXT NOT NULL)`],
      parentCols: ["c"],
      want: false,
    },
    {
      name: "rowid_ref",
      ddl: [`CREATE TABLE p(x TEXT)`],
      parentCols: ["rowid"],
      want: false,
    },
    {
      name: "pk_multi_subset",
      ddl: [`CREATE TABLE p(a TEXT, b TEXT, PRIMARY KEY(a,b))`],
      parentCols: ["a"],
      want: false,
    },
    {
      name: "unique_collate",
      ddl: [`CREATE TABLE p(c TEXT UNIQUE COLLATE NOCASE)`],
      parentCols: ["c"],
      want: true,
    },
    {
      name: "gen_unique",
      ddl: [
        `CREATE TABLE p(a TEXT, g TEXT GENERATED ALWAYS AS (a) VIRTUAL UNIQUE)`,
      ],
      parentCols: ["g"],
      want: true,
    },
    {
      name: "col_unique_idx",
      ddl: [`CREATE TABLE p(c TEXT)`, `CREATE UNIQUE INDEX pi ON p(c)`],
      parentCols: ["c"],
      want: true,
    },
    {
      // 非 UNIQUE 索引哪怕恰好覆盖这一列也不算可引用（尺子看 unique 位，不看有没有索引）。
      name: "plain_idx_not_unique",
      ddl: [`CREATE TABLE p(c TEXT)`, `CREATE INDEX pi ON p(c)`],
      parentCols: ["c"],
      want: false,
    },
    {
      // 键组数量相等但内容不同：UNIQUE(b,c) 对不上 (a,b)。只比长度不看内容会把这格判绿。
      name: "same_size_other_group",
      ddl: [`CREATE TABLE p(a TEXT, b TEXT, c TEXT, UNIQUE(b,c))`],
      parentCols: ["a", "b"],
      want: false,
    },
    {
      // 同上，单列版：p 有一枚 UNIQUE(b)，引用 a 仍然非法。
      name: "same_size_other_group_1",
      ddl: [`CREATE TABLE p(a TEXT, b TEXT, UNIQUE(b))`],
      parentCols: ["a"],
      want: false,
    },
    {
      name: "expr_unique_lower",
      ddl: [`CREATE TABLE p(c TEXT)`, `CREATE UNIQUE INDEX pi ON p(lower(c))`],
      parentCols: ["c"],
      want: false,
    },
    {
      // 实测钉出来的判宽哨兵：键组是 (lower(a), b)，SQLite 拒绝 `REFERENCES p(b)`
      // （foreign key mismatch）。若尺子先把表达式位剔掉再比长度，这一格会被判成合法。
      name: "expr_plus_col_unique",
      ddl: [
        `CREATE TABLE p(a TEXT, b TEXT)`,
        `CREATE UNIQUE INDEX pi ON p(lower(a), b)`,
      ],
      parentCols: ["b"],
      want: false,
    },
    {
      name: "partial_unique_idx",
      ddl: [
        `CREATE TABLE p(c TEXT)`,
        `CREATE UNIQUE INDEX pi ON p(c) WHERE c IS NOT NULL`,
      ],
      parentCols: ["c"],
      want: false,
    },
    {
      name: "without_rowid_intpk",
      ddl: [`CREATE TABLE p(i INTEGER PRIMARY KEY) WITHOUT ROWID`],
      parentCols: ["i"],
      want: true,
    },
    {
      name: "int_pk_notnull",
      ddl: [`CREATE TABLE p(i INTEGER NOT NULL PRIMARY KEY)`],
      parentCols: ["i"],
      want: true,
    },
    {
      name: "int64_pk",
      ddl: [`CREATE TABLE p(i INT PRIMARY KEY)`],
      parentCols: ["i"],
      want: true,
    },
    {
      name: "bigint_pk",
      ddl: [`CREATE TABLE p(i BIGINT PRIMARY KEY)`],
      parentCols: ["i"],
      want: true,
    },
  ];

  /** 真问 SQLite：这个键组能不能被外键引用（建表 + 插 NULL 各一次，任一抛即 false）。 */
  function sqliteSays(db: OracleDb, shape: Shape): boolean {
    try {
      for (const s of shape.ddl) db.exec(s);
      const childCols = shape.parentCols.map((_, i) => `k${i}`);
      db.exec(
        shape.parentCols.length === 1
          ? `CREATE TABLE ch(k0 TEXT REFERENCES p(${shape.parentCols[0]}))`
          : `CREATE TABLE ch(${childCols.map((c) => `${c} TEXT`).join(", ")}, ` +
              `FOREIGN KEY(${childCols.join(",")}) REFERENCES p(${shape.parentCols.join(",")}))`,
      );
      db.exec(
        `INSERT INTO ch VALUES (${shape.parentCols.map(() => "NULL").join(",")})`,
      );
      return true;
    } catch {
      return false;
    }
  }

  /** 守卫那把尺子对同一形状的判定（读同一份 PRAGMA，不复制规则）。 */
  function ruleSays(db: OracleDb, shape: Shape): boolean {
    return ruleParentAccepts(
      readTableInfo(db, "p"),
      readIndexList(db, "p"),
      (n) => readIndexColumns(db, n),
      shape.parentCols,
    );
  }

  it("逐种一致：SQLite 判决 ⟺ ruleParentAccepts ⟺ 我事先写的期望", () => {
    const rows: string[] = [];
    SHAPES.forEach((shape, i) => {
      const dirA = join(TMP, "shape-sqlite-" + i);
      mkdirSync(dirA, { recursive: true });
      const a = openDb(join(dirA, "db.sqlite"));
      let theirs: boolean;
      try {
        theirs = sqliteSays(a, shape);
      } finally {
        a.close();
        rmSync(dirA, { recursive: true, force: true });
      }
      const dirB = join(TMP, "shape-rule-" + i);
      mkdirSync(dirB, { recursive: true });
      const b = openDb(join(dirB, "db.sqlite"));
      let mine: boolean;
      try {
        for (const s of shape.ddl) b.exec(s);
        mine = ruleSays(b, shape);
      } finally {
        b.close();
        rmSync(dirB, { recursive: true, force: true });
      }
      rows.push(
        `${shape.name}=${theirs ? "accept" : "reject"}/rule=${mine ? "accept" : "reject"}`,
      );
      expect(
        mine,
        `${shape.name}：尺子与 SQLite 不一致（SQLite=${theirs}）`,
      ).toBe(theirs);
      expect(
        theirs,
        `${shape.name}：SQLite 判决与期望不符——矩阵被 SQLite 版本改了？`,
      ).toBe(shape.want);
    });
    expect(rows.length).toBe(26);
    expect(rows.filter((r) => r.includes("accept/rule=accept")).length).toBe(
      13,
    );
    expect(rows.filter((r) => r.includes("reject/rule=reject")).length).toBe(
      13,
    );
  });
  it("PRAGMA 行缺字段时归一成的形状（拿 stub 库逐字段钉住兜底值）", () => {
    // 采集器把无类型的 PRAGMA 行归一成带类型的记录，兜底值是写死的（空串 / 0）。
    // 真库里 PRAGMA 永远带全字段 ⇒ 这些兜底在真数据上永不动作；但「永不动作」不等于
    // 「不必判」：喂一份缺字段的 stub 行，把兜底钉成可见的形状，剪掉兜底就会红。
    const stub = (rows: unknown[]) =>
      ({
        prepare: () => ({ all: () => rows }),
      }) as unknown as OracleDb;
    expect(readTableInfo(stub([{ pk: 1 }]), "p")).toEqual([
      { name: "", pk: 1 },
    ]);
    expect(readTableInfo(stub([{ name: "a" }]), "p")).toEqual([
      { name: "a", pk: 0 },
    ]);
    expect(readIndexList(stub([{ name: "i" }]), "p")).toEqual([
      { name: "i", unique: 0, partial: 0 },
    ]);
    // 兜底是逐字段的，所以每个字段都得有「自己缺字段」的那一行：只喂带 name 的行时，
    // name 的兜底永远不动作 ⇒ 剪掉它机器判存活（实测 G4 存活过一次）。
    expect(readIndexList(stub([{ unique: 1 }]), "p")).toEqual([
      { name: "", unique: 1, partial: 0 },
    ]);
    expect(readIndexColumns(stub([{}]), "i")).toEqual([{ name: "" }]);
    // 外键行缺 id/seq/table/from：兜底成 0/0/空串/空串，边照样成一条但坐标是空的。
    const fkStub = {
      prepare(sql: string) {
        const rows: unknown[] = sql.includes("sqlite_master")
          ? [{ name: "ch" }]
          : [{ to: "id" }];
        return { all: () => rows };
      },
    } as unknown as OracleDb;
    const es = collectEdgesFromSchema(fkStub);
    expect(es.length).toBe(1);
    expect(edgeKey(es[0] as FkEdge)).toBe("ch.->");
    expect((es[0] as FkEdge).parentCols).toEqual(["id"]);
  });
  it("foreign_key_list 行序被打乱时仍按 seq 归位（stub 库）", () => {
    // 实测：SQLite 对组合外键的 foreign_key_list 天然按 seq 升序返回 ⇒ 真库里 sort 那行
    // 永远没有活干。但「返回顺序」不是任何契约承诺过的事，所以这里造一份行序倒置的
    // stub 库喂采集器，让「按 seq 排序」这一行有自己的那次动作。
    const stub = {
      prepare(sql: string) {
        const rows: unknown[] = sql.includes("sqlite_master")
          ? [{ name: "p" }, { name: "ch" }]
          : sql.includes('foreign_key_list("ch")')
            ? [
                { id: 0, seq: 1, table: "p", from: "x", to: "a" },
                { id: 0, seq: 0, table: "p", from: "y", to: "b" },
              ]
            : [];
        return { all: () => rows };
      },
    } as unknown as OracleDb;
    const es = collectEdgesFromSchema(stub).filter((e) => e.child === "ch");
    expect(es.length).toBe(1);
    expect((es[0] as FkEdge).childCols).toEqual(["y", "x"]);
    expect((es[0] as FkEdge).parentCols).toEqual(["b", "a"]);
  });
  it("不带列名的 REFERENCES（foreign_key_list 的 to 为 null）当场抛", () => {
    const dir = join(TMP, "to-null");
    mkdirSync(dir, { recursive: true });
    const db = openDb(join(dir, "db.sqlite"));
    try {
      db.exec(`CREATE TABLE p(t TEXT PRIMARY KEY)`);
      db.exec(`CREATE TABLE ch(k TEXT REFERENCES p)`);
      expect(() => collectEdgesFromSchema(db)).toThrow(/REFERENCES p/u);
      expect(() => collectEdgesFromSchema(db)).toThrow(/不许按「能解」蒙过去/u);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("组合外键：按 (表, id) 归组成一条边、列组按 seq 排、composite 为真", () => {
    // 真树 0 条组合外键 ⇒ 归组与列序那两根线在真树数据上永不动作。这里造一条真的
    // 两条列的外键喂采集器，让「按 id 归组」「按 seq 排序」各有自己的那次动作。
    const dir = join(TMP, "composite");
    mkdirSync(dir, { recursive: true });
    const db = openDb(join(dir, "db.sqlite"));
    try {
      db.exec(`CREATE TABLE p(a TEXT, b TEXT, PRIMARY KEY(a,b))`);
      db.exec(
        `CREATE TABLE ch(x TEXT, y TEXT, FOREIGN KEY(y, x) REFERENCES p(b, a))`,
      );
      const es = collectEdgesFromSchema(db).filter((e) => e.child === "ch");
      expect(es.length).toBe(1);
      const e = es[0] as FkEdge;
      expect(e.childCols).toEqual(["y", "x"]);
      expect(e.parentCols).toEqual(["b", "a"]);
      expect(e.composite).toBe(true);
      expect(edgeKey(e)).toBe("ch.y+x->p");
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("④ 文本采集器口径", () => {
  const tmpCase = (sql: string): string => {
    const dir = nextCase("case-");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "0001_x.sql"), sql);
    return dir;
  };
  it("注释行里的 REFERENCES 不算边、不计数、也不进 unparsed", () => {
    const dir = tmpCase(
      "CREATE TABLE a(x TEXT);\n-- x TEXT REFERENCES b(y),\nCREATE TABLE b(y TEXT PRIMARY KEY);\n",
    );
    const r = collectTextEdges(["0001_x.sql"], dir);
    expect(r.edges).toEqual([]);
    expect(r.refsSeen).toBe(0);
    expect(r.unparsed).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });
  it("没有表上下文的 REFERENCES 进 unparsed（不凭空造边）", () => {
    const dir = tmpCase("x TEXT REFERENCES b(y),\n");
    const r = collectTextEdges(["0001_x.sql"], dir);
    expect(r.edges).toEqual([]);
    expect(r.unparsed.length).toBe(1);
    expect(r.unparsed[0]).toContain("无表上下文");
    rmSync(dir, { recursive: true, force: true });
  });
  it("REFERENCES 前认不出子列 ⇒ 进 unparsed（关键字与无前缀标识符各一发）", () => {
    // childColOf 的两条 null 各有各的输入：①第一个标识符是关键字（KEYWORD_RE 拦下，
    // 否则 `PRIMARY` 会被当成列名凭空造一条边）；②行首根本不是标识符（CHILD_COL_RE
    // 认不出来）。真树 0 条这种行，所以两格都得在这儿有自己的那次动作。
    const kw = tmpCase(
      "CREATE TABLE a(x TEXT);\n  PRIMARY KEY REFERENCES b(y),\n",
    );
    const rk = collectTextEdges(["0001_x.sql"], kw);
    expect(rk.edges).toEqual([]);
    // refsSeen 的另一半：注释那发钉住 0，这一发钉住 1 —— 少了这一发，`refsSeen += 1`
    // 剪成 `+= 0` 在真树上永远读不到差别（唯一的非零用途是红话里的「见到 N 行」）。
    expect(rk.refsSeen).toBe(1);
    expect(rk.unparsed.length).toBe(1);
    expect(rk.unparsed[0]).toContain("认不出子列");
    rmSync(kw, { recursive: true, force: true });
    const lead = tmpCase(
      "CREATE TABLE a(x TEXT);\n  ,x TEXT REFERENCES b(y),\n",
    );
    const rl = collectTextEdges(["0001_x.sql"], lead);
    expect(rl.edges).toEqual([]);
    expect(rl.refsSeen).toBe(1);
    expect(rl.unparsed.length).toBe(1);
    expect(rl.unparsed[0]).toContain("认不出子列");
    rmSync(lead, { recursive: true, force: true });
  });
  it("表级 FOREIGN KEY 子句进 unparsed（今天 0 条，出现即要求先量再扩）", () => {
    const dir = tmpCase(
      "CREATE TABLE a(x TEXT, y TEXT, FOREIGN KEY(x, y) REFERENCES b(u, v));\n",
    );
    const r = collectTextEdges(["0001_x.sql"], dir);
    expect(r.edges).toEqual([]);
    expect(r.refsSeen).toBe(1);
    expect(r.unparsed[0]).toContain("表级 FOREIGN KEY 子句");
    rmSync(dir, { recursive: true, force: true });
  });
  it("ALTER 行取 ALTER 的表名，不沿用上一条 CREATE TABLE", () => {
    const dir = tmpCase(
      [
        "CREATE TABLE conversations_new (id TEXT);",
        "ALTER TABLE conversations ADD COLUMN group_id TEXT REFERENCES groups(group_id);",
        "",
      ].join("\n"),
    );
    const r = collectTextEdges(["0001_x.sql"], dir);
    expect(r.edges.length).toBe(1);
    expect(edgeKey(r.edges[0] as FkEdge)).toBe(
      "conversations.group_id->groups",
    );
    rmSync(dir, { recursive: true, force: true });
  });
  it("CREATE TABLE 行取 CREATE 的表名（IF NOT EXISTS 与引号都剥）", () => {
    const dir = tmpCase(
      'CREATE TABLE IF NOT EXISTS "a" (x TEXT REFERENCES b(y));\n',
    );
    const r = collectTextEdges(["0001_x.sql"], dir);
    expect(edgeKey(r.edges[0] as FkEdge)).toBe("a.x->b");
    rmSync(dir, { recursive: true, force: true });
  });
  it("真树 53 条边的 origin 形状逐条自证", () => {
    for (const e of FACTS.textEdges) {
      expect(e.origin).toMatch(/^0\d\d\d_[a-z0-9_]+\.sql:\d+$/u);
    }
  });
});

describe("⑤ 反假绿哨兵（四条各构造得出真输入）", () => {
  /** 造一个假的仓根：只铺 packages/hub/resources/migrations/<文件>。 */
  const fakeRoot = (files: Record<string, string>): string => {
    const root = nextCase("root-");
    const dir = join(root, MIGRATIONS_DIR);
    mkdirSync(dir, { recursive: true });
    for (const [name, body] of Object.entries(files)) {
      writeFileSync(join(dir, name), body);
    }
    return root;
  };
  it("迁移目录 0 个 .sql ⇒ 抛「判据不成立」", () => {
    const root = fakeRoot({ "README.md": "不是迁移\n" });
    try {
      expect(() => collectFkFacts(root, ORACLE)).toThrow(
        /下找到 0 个 \.sql 文件/u,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it("oracle 库里 0 条外键 ⇒ 抛「建库没跑起来」", () => {
    const root = fakeRoot({ "0001_x.sql": "CREATE TABLE a(x TEXT);\n" });
    const dir = nextCase("bare-");
    mkdirSync(dir, { recursive: true });
    const bare = openDb(join(dir, "db.sqlite"));
    try {
      expect(() => collectFkFacts(root, bare)).toThrow(/建库没跑起来/u);
    } finally {
      bare.close();
      rmSync(root, { recursive: true, force: true });
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("迁移里 0 条 REFERENCES 边 ⇒ 抛「采集器失灵」，并带上看到的行数", () => {
    const root = fakeRoot({
      "0001_x.sql":
        "CREATE TABLE a(x TEXT);\nCREATE TABLE b(y TEXT PRIMARY KEY);\n",
    });
    try {
      expect(() => collectFkFacts(root, ORACLE)).toThrow(/采集器失灵/u);
      expect(() => collectFkFacts(root, ORACLE)).toThrow(
        /见到 0 行 REFERENCES/u,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it("文本里真有 REFERENCES 但归不了属 ⇒ 抛（unparsed 不许当不存在）", () => {
    // 0002 里那条是可解析的边（先过「0 条边」哨兵），0001 第一行没有表上下文 ⇒
    // 只有 unparsed 那条判断能让它红，不会与「采集器失灵」串台。
    const root = fakeRoot({
      "0001_x.sql": "  x TEXT REFERENCES b(y),\n",
      "0002_y.sql":
        "CREATE TABLE b(y TEXT PRIMARY KEY);\nCREATE TABLE a(x TEXT REFERENCES b(y));\n",
    });
    try {
      expect(() => collectFkFacts(root, ORACLE)).toThrow(
        /归不了属的声明不许当不存在/u,
      );
      expect(() => collectFkFacts(root, ORACLE)).toThrow(/无表上下文/u);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it("正面对照：同一份假根把表上下文补上就采得到边、不抛", () => {
    const root = fakeRoot({
      "0001_x.sql":
        "CREATE TABLE b(y TEXT PRIMARY KEY);\nCREATE TABLE a(x TEXT REFERENCES b(y));\n",
    });
    try {
      const f = collectFkFacts(root, ORACLE);
      expect(f.filesScanned).toBe(1);
      expect(f.schemaEdges.length).toBe(49);
      expect(f.textEdges.length).toBe(1);
      expect(edgeKey(f.textEdges[0] as FkEdge)).toBe("a.x->b");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
