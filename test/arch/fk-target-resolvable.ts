/**
 * 外键目标可解性守卫：每条 `REFERENCES t(c)` ⟺ 终态 schema 里 `t.c` 真存在且可被引用（round432，0112）。
 *
 * ── 这一发守的是哪一格 ─────────────────────────────────────────
 * FK 是这个库里唯一一种【写下来时不校验】的约束。SQLite 在 DDL 阶段不解析外键目标：
 * `CREATE TABLE b(x) REFERENCES parent(nope)` 建表当场成功，而此后这张表的【每一次写】
 * 都抛 `foreign key mismatch` —— 插 NULL 抛、改一个与外键毫不相干的列也抛；
 * 目标表整个不存在则抛 `no such table: main.ghost`（实测见 0112 §2）。
 * 而 `PRAGMA foreign_key_list` 照样把它报成一条正常外键。于是这条线断掉的后果是：
 * 迁移全绿、启动全绿、`foreign_key_check` 也 0 行（它只查已存数据），
 * 直到生产上第一次写这张表才 500 —— 距离写出那行 DDL 可能已经隔了几十个提交。
 * 0110 prepare 的是 SELECT/INSERT 那一侧，0111 判的是 CHECK 的域，两边都不解析 FK 目标。
 *
 * ── 判据取【迁移跑完之后的库】──────────────────────────────────
 * 外键声明会被后续整表重建换掉或摘掉（0028 重建 conversations 时就把 member_a/member_b 的
 * REFERENCES 摘了），所以边的权威来源是 `sqlite_master` 的表清单 + 逐表
 * `PRAGMA foreign_key_list`，与 0111 同口径复用 buildOracleDatabase，不另起第二套建库。
 *
 * ── 「可被引用」的尺子是被实测钉出来的 ──────────────────────────
 * parent 侧什么形状才算合法，手写规则很容易判宽或判窄（`UNIQUE` 单列合法，`UNIQUE(a,b)`
 * 只引用 a 非法，部分索引非法，表达式索引非法，`REFERENCES p(rowid)` 非法）。所以这条尺子
 * 不是推出来的：另开一份库把 26 种 parent 形状逐个喂给 SQLite（PK 三种写法、列级/表级
 * UNIQUE、键组子集、裸列、rowid、部分索引、表达式索引、WITHOUT ROWID、生成列），
 * 拿 SQLite 的当场判决与 ruleParentAccepts 对表，26/26 一致才算这条尺子能用。
 *
 * ── 文本 ⟺ schema 双向：多出来的声明也要点名 ────────────────────
 * schema 有 / 文本没有 ⇒ 采集器漏了一格（典型：`ALTER TABLE … ADD COLUMN … REFERENCES`
 * 的所属表要从 ALTER 取，不能沿用上一条 CREATE TABLE 的表名）。
 * 文本有 / schema 没有 ⇒ 迁移文本承诺过一条今天已被重建摘掉的外键，读代码的人按文本办事。
 * 今天恰有 3 条这种陈旧声明（0028 重建 conversations 时摘掉 member_a/member_b 的 REFERENCES），
 * 进点名 roster：写清理由，并留一条「把 REFERENCES 补回去就删本项」的收回条件。
 *
 * ── 反假绿 ─────────────────────────────────────────────────────
 * 迁移 0 文件 / schema 采到 0 条边 / 文本采到 0 条边 / 边认不出所属表 ⇒ 采集器直接抛，
 * 不返回「干净」。判据 test 另锁读数（schema 49 / 文本 52 / 组合键 0 / 自引用 5 / 陈旧 3），
 * 正则整体失灵会以「边数掉到 0」当场红，而不是悄悄判成全绿。
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { OracleDb } from "./sql-schema-prepare.js";

/** 迁移目录：文本侧取材根，与 0110/0111 同一处权威源。 */
export const MIGRATIONS_DIR = "packages/hub/resources/migrations";

/** 表名捕获：`CREATE TABLE [IF NOT EXISTS] t` / `ALTER TABLE [IF EXISTS] t` 的前缀。 */
const TABLE_PREFIX_RE =
  /^\s*(CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?|ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?)(["']?[A-Za-z0-9_]+["']?)/iu;

/** `REFERENCES t` / `REFERENCES t(`：目标表 + 可选的第一个目标列。 */
const REFERENCES_RE =
  /REFERENCES\s+(["']?[A-Za-z0-9_]+["']?)(?:\s*\(\s*(["']?[A-Za-z0-9_]+["']?))?/iu;

/** 行首的子列名：列声明的第一个标识符。 */
const CHILD_COL_RE = /^\s*(["']?[A-Za-z0-9_]+["']?)/iu;

/** 表级 `FOREIGN KEY (…)` 子句——今天 0 条，见 collectTextEdges 里的就地抛。 */
const TABLE_FK_CLAUSE_RE = /\bFOREIGN\s+KEY\s*\(/iu;

/** 不是列名的关键字：childColOf 认到它们即「这行认不出子列」，不许当成列名造一条边。 */
const KEYWORD_RE =
  /^(?:FOREIGN|PRIMARY|UNIQUE|CHECK|CONSTRAINT|CREATE|ALTER|TABLE|ADD|COLUMN|REFERENCES)$/iu;

/** 把 `"t"` / `[t]` / `` `t` `` 剥成裸名。 */
export function unquoteIdent(raw: string): string {
  return raw.replace(/^["'[`]+|["'\]`]+$/gu, "");
}

/** PRAGMA table_info 一行的形状（只取本守卫要用的字段；type 不采，尺子不吃列类型）。 */
export interface ColumnInfo {
  readonly name: string;
  readonly pk: number;
}

/** PRAGMA index_list 一行的形状。 */
export interface IndexInfo {
  readonly name: string;
  readonly unique: number;
  readonly partial: number;
}

/** PRAGMA index_info 一行的形状（SQLite 对表达式位报 null，采集时统一成空串）。 */
export interface IndexColumnInfo {
  readonly name: string;
}

/** PRAGMA 一行的原始形状（node:sqlite 的 `.all()` 不给列类型）。 */
type PragmaRow = Record<string, unknown>;
const colName = (r: PragmaRow): string => String(r.name ?? "");
const colPk = (r: PragmaRow): number => Number(r.pk ?? 0);
const idxName = (r: PragmaRow): string => String(r.name ?? "");
const idxUnique = (r: PragmaRow): number => Number(r.unique ?? 0);
const idxPartial = (r: PragmaRow): number => Number(r.partial ?? 0);

/** `PRAGMA table_info` 的三列取成 ColumnInfo（不 cast：PRAGMA 返回的是无类型行）。 */
export function readTableInfo(db: OracleDb, table: string): ColumnInfo[] {
  return (
    db.prepare(`PRAGMA table_info("${table}")`).all() as unknown as PragmaRow[]
  ).map((r) => ({ name: colName(r), pk: colPk(r) }));
}

/** `PRAGMA index_list` 的三列取成 IndexInfo（origin 不采：尺子不吃来源，采了不判就是假覆盖）。 */
export function readIndexList(db: OracleDb, table: string): IndexInfo[] {
  return (
    db.prepare(`PRAGMA index_list("${table}")`).all() as unknown as PragmaRow[]
  ).map((r) => ({
    name: idxName(r),
    unique: idxUnique(r),
    partial: idxPartial(r),
  }));
}

/** `PRAGMA index_info` 的列名。表达式索引位的 name 是 null（实测），这里统一成字符串：
 *  真正判住表达式索引的是下面那条【键位长度】比较——表达式位照样占一位，所以它既不会被
 *  剔掉、也不会与某个真列名相等；null 与空串在这把尺子上判不出差别，故不保留 null。 */
export function readIndexColumns(
  db: OracleDb,
  index: string,
): IndexColumnInfo[] {
  return (
    db.prepare(`PRAGMA index_info("${index}")`).all() as unknown as PragmaRow[]
  ).map((r) => ({ name: colName(r) }));
}

/** 终态 schema 里的表名集合（排除 SQLite 自己的影子表）。 */
export function listSchemaTables(db: OracleDb): string[] {
  return (
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      )
      .all() as unknown as PragmaRow[]
  ).map((r) => String(r.name ?? ""));
}

/**
 * parent 侧「可被引用」的判定。两条真值线，缺一即 SQLite 抛 `foreign key mismatch`：
 *  ① 恰一列 PRIMARY KEY 且引用的正是它 —— 只有这条线认得住 rowid 别名
 *    （`i INTEGER PRIMARY KEY` 在 `index_list` 里【没有任何条目】，实测 `int_pk` 与
 *    `int_pk_notnull` 两格；不另认它就会被 ② 判成不可引用）；
 *  ② 存在键组【完全相等】的非部分 UNIQUE 索引（PK 的 autoindex、列级/表级 UNIQUE、
 *    CREATE UNIQUE INDEX 都归这一条；多出的那一列不是外键的一部分 ⇒ 非法）。
 * ①不再细分类型：实测 TEXT/DATE/BLOB/VARCHAR/NOT NULL/WITHOUT ROWID 的单列 PK 一律可引用，
 * 而这些形状全都带 autoindex（②本来就放行），所以「必须恰是 INTEGER」与「必须非
 * WITHOUT ROWID」两个子条件在本尺子上【没有一种形状能改变判决】——它们是装饰线，删。
 * 这条规则与 SQLite 的实测对表见 0112 §3（26 种形状 26 致），test 里的矩阵复算它。
 */
export function ruleParentAccepts(
  cols: readonly ColumnInfo[],
  indexes: readonly IndexInfo[],
  columnsOfIndex: (indexName: string) => readonly IndexColumnInfo[],
  parentCols: readonly string[],
): boolean {
  const pkCols = cols.filter((c) => c.pk > 0);
  const pk = pkCols.length === 1 ? pkCols[0] : undefined;
  if (
    parentCols.length === 1 &&
    pk !== undefined &&
    pk.name === parentCols[0]
  ) {
    return true;
  }
  for (const idx of indexes) {
    if (idx.unique !== 1 || idx.partial !== 0) continue;
    const entries = columnsOfIndex(idx.name);
    // 长度按【索引的全部键位】比，表达式位也算一位：`UNIQUE INDEX ON p(lower(a), b)`
    // 里 SQLite 拒绝 `REFERENCES p(b)`（实测），因为那条索引的键组是 (expr, b) 而不是 (b)。
    // 先把表达式位剔掉再比长度会把这种索引判成合法 —— 尺子判宽 = 这一格永久假绿。
    if (entries.length !== parentCols.length) continue;
    if (parentCols.every((pc) => entries.some((c) => c.name === pc)))
      return true;
  }
  return false;
}

/** 不可解的三种原因，直接写进红话里。 */
export type UnresolvableKind =
  | "missing-table"
  | "missing-column"
  | "not-unique";

/** 一条外键边。schema 侧带列组，文本侧只有单个子列（文本里没有 seq）。 */
export interface FkEdge {
  readonly child: string;
  readonly childCols: readonly string[];
  readonly parent: string;
  readonly parentCols: readonly string[];
  /** 自引用（child === parent）——今天 5 条，判据照常解，只是读数里要点名。 */
  readonly selfRef: boolean;
  /** 文本侧的 `文件:行号`；schema 侧为空串。 */
  readonly origin: string;
  /** 文本侧：那一行的原文（剥首尾空白）；schema 侧为空串。roster 的 raw 判据吃这个。 */
  readonly raw: string;
  /** 组合外键（列组多于 1）——今天 0 条，出现就要求判据跟着扩。 */
  readonly composite: boolean;
}

export interface FkFacts {
  readonly filesScanned: number;
  readonly schemaEdges: readonly FkEdge[];
  readonly textEdges: readonly FkEdge[];
}

export interface StaleFkRosterEntry {
  /** `child.childCol->parent`，与边的 key 同形。 */
  readonly key: string;
  /** 文本里看到的原文（剥空白后）。 */
  readonly raw: string;
  readonly reason: string;
  /** 收回条件 —— 空 = 垃圾桶。 */
  readonly retract: string;
}

/**
 * 今天恰 3 条「文本声明过、终态 schema 里没有」的外键，前两条来自 0028 的整表重建、
 * 第三条来自同一次重建的中间表。复算跑 test/arch/fk-target-resolvable.test.ts，别抄这里。
 */
export const STALE_FK_ROSTER: readonly StaleFkRosterEntry[] = [
  {
    key: "conversations.member_a->members",
    raw: "member_a        TEXT REFERENCES members(member_id),",
    reason:
      "0028 为给 private 会话换归属模型整表重建 conversations，新 DDL 没再写这两列的" +
      "REFERENCES；成员存在性改由对话层的 CHECK（kind='private' 时两列非空且 a<b）与" +
      "服务层校验兜，终态 schema 里确实没有这条外键。",
    retract:
      "把 REFERENCES members(member_id) 补回重建后的 conversations DDL（或另起迁移重建补上）后删本项。",
  },
  {
    key: "conversations.member_b->members",
    raw: "member_b        TEXT REFERENCES members(member_id),",
    reason:
      "与 member_a 同一条重建：0015 建表时写的外键在 0028 的新 DDL 里消失，" +
      "今天这两列仍是无外键的裸 TEXT。",
    retract: "同 member_a：外键补回 schema 后删本项。",
  },
  {
    key: "conversations_new.group_id->groups",
    raw: "group_id        TEXT REFERENCES groups(group_id),",
    reason:
      "0028 的重建中间表 conversations_new 自己写了这条 REFERENCES，而它随后就改名顶替" +
      "conversations、名字被占用过又消失——终态 schema 里根本没有 conversations_new 这张表，" +
      "所以这条声明按【名字】永远解不到东西，只能按【表】对账时才会出现。",
    retract:
      "0028 是已应用的迁移、不许改；此项随 0028 一起被取代（若将来用新迁移重建 conversations 并改名流程变化）时删本项。",
  },
  {
    key: "roles_new.reports_to->roles",
    raw: "reports_to   TEXT REFERENCES roles(role_id),",
    reason:
      "0030 给 roles.category 补 CHECK 时的整表重建中间表 roles_new 自己写了这条 REFERENCES" +
      "（重建的 DDL 必须包含旧表全部列引用）；随后 DROP roles → RENAME roles_new TO roles，" +
      "终态 schema 里没有 roles_new 这张表，这条声明按【名字】解不到，只能按【表】对账出现。" +
      "真外键是换名后 roles.reports_to->roles（自引用，schema 里有、自引用 5 枚清单点名过）。",
    retract:
      "0030 是已应用的迁移、不许改；将来若再重建 roles 且改名流程变化时随本项被取代。",
  },
];

/** 一条边的定位键。 */
export function edgeKey(e: FkEdge): string {
  return `${e.child}.${e.childCols.join("+")}->${e.parent}`;
}

/** 文本里看到的原文（行内容剥首尾空白）——roster 的 raw 一致性判据吃这个。 */
export function edgeRaw(line: string): string {
  return line.trim();
}

/**
 * 逐表读 `PRAGMA foreign_key_list`，按 (表, id) 归组成边。
 * seq 只用来决定列序，不参与分组 —— 分组按 id（= 那条 FOREIGN KEY 子句），
 * 否则「两条单列外键 id=0/1」会被并成一条、或反之。
 */
export function collectEdgesFromSchema(db: OracleDb): FkEdge[] {
  const edges: FkEdge[] = [];
  for (const name of listSchemaTables(db)) {
    const raw = (
      db
        .prepare(`PRAGMA foreign_key_list("${name}")`)
        .all() as unknown as PragmaRow[]
    ).map((r) => ({
      id: Number(r.id ?? 0),
      seq: Number(r.seq ?? 0),
      table: String(r.table ?? ""),
      from: String(r.from ?? ""),
      to: r.to === null || r.to === undefined ? null : String(r.to),
    }));
    const rows: {
      id: number;
      seq: number;
      table: string;
      from: string;
      to: string;
    }[] = [];
    for (const r of raw) {
      const to = r.to;
      if (to === null) {
        throw new Error(
          `schema 取材：${name}.${r.from} 写的是不带列名的 REFERENCES ${r.table}` +
            "（foreign_key_list 把 to 报成 null，目标列隐含为 parent 的主键列）—— " +
            "今天这种写法 0 条，本守卫那把尺子没量过它（0112 §3 的矩阵里没有这一格），" +
            "照 §3 的方法补量并扩 ruleParentAccepts 之后再放行，不许按「能解」蒙过去",
        );
      }
      rows.push({ id: r.id, seq: r.seq, table: r.table, from: r.from, to });
    }
    const byId = new Map<number, { table: string; rows: typeof rows }>();
    for (const r of rows) {
      const g = byId.get(r.id);
      if (g) g.rows.push(r);
      else byId.set(r.id, { table: r.table, rows: [r] });
    }
    for (const g of byId.values()) {
      const ordered = [...g.rows].sort((a, b) => a.seq - b.seq);
      const childCols = ordered.map((r) => r.from);
      const parentCols = ordered.map((r) => r.to);
      const parent = g.table;
      edges.push({
        child: name,
        childCols,
        parent,
        parentCols,
        selfRef: name === parent,
        origin: "",
        raw: "",
        composite: childCols.length > 1,
      });
    }
  }
  return edges;
}

/** 迁移目录里的 .sql 文件名（排序后返回，保证 origin 可复现）。 */
export function listMigrationFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
}

/**
 * 从一行的 REFERENCES 之前剥出子列名。三类前缀要先抹掉，否则第一个标识符不是列名：
 *  `CREATE TABLE [IF NOT EXISTS] t (` → 抹到左括号；`ALTER TABLE t ADD COLUMN ` → 抹到列名；
 *  都不匹配时（列声明行本身）原样即列名。
 */
export function childColOf(line: string): string | null {
  const ctx = TABLE_PREFIX_RE.exec(line);
  let rest = line;
  if (ctx) {
    rest = line.slice((ctx.index ?? 0) + (ctx[0] ?? "").length);
    rest = /^\s*ALTER\s+TABLE/iu.test(line)
      ? rest.replace(/^\s*ADD\s+COLUMN\s+/iu, "")
      : rest.replace(/^\s*\(/u, "");
  }
  const m = CHILD_COL_RE.exec(rest);
  if (!m) return null;
  const name = unquoteIdent(m[1] as string);
  return KEYWORD_RE.test(name) ? null : name;
}

/**
 * 扫迁移文本里的 `REFERENCES` 行，得到「文本承诺」的外键边。
 * 三条口径（写死在这里，变异机逐根剪）：
 *  · 注释行不算（整行以 `--` 开头）；
 *  · 没有表上下文的 REFERENCES 不算（不属于任何表的声明进 unparsed，不是凭空造一条边）；
 *  · 所属表按【当前】语句取：ALTER 行取 ALTER 的表名，别沿用上一条 CREATE TABLE 的
 *    （0017 先 `CREATE TABLE conversations_new` 再 `ALTER TABLE conversations ADD COLUMN
 *    group_id … REFERENCES groups`，沿用会把这条记成 conversations_new 的边——而那条今天存在，
 *    于是漏掉一条真边、又凭空多一条假边，两个错互相抵消，判据全绿）。
 */
export function collectTextEdges(
  files: readonly string[],
  dir: string,
): { edges: FkEdge[]; unparsed: string[]; refsSeen: number } {
  const edges: FkEdge[] = [];
  const unparsed: string[] = [];
  let refsSeen = 0;
  for (const f of files) {
    const lines = readFileSync(join(dir, f), "utf8").split("\n");
    let cur = "";
    lines.forEach((ln, i) => {
      const isComment = /^\s*--/u.test(ln);
      const ctx = TABLE_PREFIX_RE.exec(ln);
      if (ctx) cur = unquoteIdent(ctx[2] as string);
      if (isComment || !ln.toUpperCase().includes("REFERENCES")) return;
      refsSeen += 1;
      const origin = `${f}:${i + 1}`;
      if (TABLE_FK_CLAUSE_RE.test(ln)) {
        unparsed.push(
          `${origin} 表级 FOREIGN KEY 子句：${edgeRaw(ln)} —— 文本采集器只认列声明那种写法` +
            "（今天 0 条）；要加组合外键得先按 0112 §3 的方法把这一格量出来再扩这里",
        );
        return;
      }
      if (!cur) {
        unparsed.push(`${origin} 无表上下文：${edgeRaw(ln)}`);
        return;
      }
      const refs = REFERENCES_RE.exec(ln);
      if (!refs) {
        unparsed.push(`${origin} REFERENCES 形状不认识：${edgeRaw(ln)}`);
        return;
      }
      const childCol = childColOf(ln);
      if (childCol === null) {
        unparsed.push(`${origin} 认不出子列：${edgeRaw(ln)}`);
        return;
      }
      const parent = unquoteIdent(refs[1] as string);
      const p1 = refs[2];
      edges.push({
        child: cur,
        childCols: [childCol],
        parent,
        parentCols: p1 ? [unquoteIdent(p1)] : [],
        selfRef: cur === parent,
        origin,
        raw: edgeRaw(ln),
        composite: false,
      });
    });
  }
  return { edges, unparsed, refsSeen };
}

/** 采集两侧事实。四条反假绿哨兵见文件头。 */
export function collectFkFacts(repoRoot: string, db: OracleDb): FkFacts {
  const dir = join(repoRoot, MIGRATIONS_DIR);
  const files = listMigrationFiles(dir);
  if (files.length === 0) {
    throw new Error(
      "迁移取材：" + MIGRATIONS_DIR + " 下找到 0 个 .sql 文件，判据不成立",
    );
  }
  const schemaEdges = collectEdgesFromSchema(db);
  if (schemaEdges.length === 0) {
    throw new Error(
      "schema 取材：oracle 库里读到 0 条外键边 —— 建库没跑起来，不是「库很干净」",
    );
  }
  const { edges: textEdges, unparsed, refsSeen } = collectTextEdges(files, dir);
  if (textEdges.length === 0) {
    throw new Error(
      "文本取材：扫了 " +
        files.length +
        " 个迁移采到 0 条 REFERENCES 边（见到 " +
        refsSeen +
        " 行 REFERENCES）—— 采集器失灵，不是「没有外键声明」",
    );
  }
  if (unparsed.length > 0) {
    throw new Error(
      "文本取材：" +
        unparsed.length +
        " 行 REFERENCES 没能归到某张表（" +
        unparsed.slice(0, 3).join(" / ") +
        "）—— 归不了属的声明不许当不存在",
    );
  }
  return { filesScanned: files.length, schemaEdges, textEdges };
}

/** parent 表存在性 + 列存在性 + 可引用性；parent 表不存在时不再往下判（那时无列可读）。 */
export function unresolvableReason(
  db: OracleDb,
  edge: FkEdge,
  tables: ReadonlySet<string>,
): UnresolvableKind | "" {
  if (!tables.has(edge.parent)) return "missing-table";
  const cols = readTableInfo(db, edge.parent);
  for (const pc of edge.parentCols) {
    if (!cols.some((c) => c.name === pc)) return "missing-column";
  }
  const ok = ruleParentAccepts(
    cols,
    readIndexList(db, edge.parent),
    (name) => readIndexColumns(db, name),
    edge.parentCols,
  );
  return ok ? "" : "not-unique";
}

/**
 * 主判据。返回空串 = 全绿；否则每条一行、点名到位。
 * 四格：外键目标不可解 / 文本有 schema 没有（未入 roster）/ roster stale 与 raw 漂、
 * 空理由空收回 / 同一子列被声明两次指向不同目标（采集器把两条边并错）。
 */
export function checkFkTargets(
  db: OracleDb,
  facts: FkFacts,
  roster: readonly StaleFkRosterEntry[] = STALE_FK_ROSTER,
): string {
  const problems: string[] = [];
  const tables = new Set(listSchemaTables(db));
  for (const e of facts.schemaEdges) {
    const why = unresolvableReason(db, e, tables);
    if (why === "") continue;
    problems.push(
      edgeKey(e) +
        " 的目标不可解（" +
        why +
        "）—— 这张表的第一次写就会抛 foreign key mismatch，DDL 与迁移都不会拦",
    );
  }
  const schemaKeys = new Set(facts.schemaEdges.map(edgeKey));
  const textByChild = new Map<string, string[]>();
  for (const e of facts.textEdges) {
    const k = `${e.child}.${e.childCols.join("+")}`;
    const arr = textByChild.get(k);
    if (arr) arr.push(e.parent);
    else textByChild.set(k, [e.parent]);
    if (schemaKeys.has(edgeKey(e))) continue;
    const listed = roster.find((r) => r.key === edgeKey(e));
    if (!listed) {
      problems.push(
        edgeKey(e) +
          " 在迁移文本里声明过（" +
          e.origin +
          "），但终态 schema 里没有这条外键，且不在 roster —— 要么补回 schema，要么点名说明",
      );
      continue;
    }
    if (listed.raw !== e.raw) {
      problems.push(
        listed.key +
          " 的声明原文变了：roster 记的是【" +
          listed.raw +
          "】，今天 " +
          e.origin +
          " 写的是【" +
          e.raw +
          "】（豁免文本停在旧内容）",
      );
    }
  }
  for (const [k, parents] of textByChild) {
    const uniq = [...new Set(parents)];
    if (uniq.length > 1) {
      problems.push(
        k +
          " 在文本里被声明成指向多个目标：" +
          uniq.join(",") +
          "（同一列两条外键 = 采集器把边并错，或迁移真的写了两次）",
      );
    }
  }
  const textKeys = new Set(facts.textEdges.map(edgeKey));
  for (const r of roster) {
    if (!textKeys.has(r.key)) {
      problems.push(
        r.key +
          " 在 roster 里，但今天的迁移文本里没有这条声明（豁免不许比现实活得久）",
      );
    }
    if (r.reason.trim() === "") {
      problems.push(r.key + " 在 roster 里但没写理由（空理由 = 垃圾桶）");
    }
    if (r.retract.trim() === "") {
      problems.push(
        r.key + " 在 roster 里但没写收回条件（没有收回条件的豁免是永久豁免）",
      );
    }
    const live = facts.schemaEdges.some((e) => edgeKey(e) === r.key);
    if (live) {
      problems.push(
        r.key +
          " 已经在终态 schema 里解开了，roster 项该删（豁免不许盖住一条真边）",
      );
    }
  }
  return problems.join("\n");
}
