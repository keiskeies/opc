/**
 * `*_SQL` 常量内容 ⟺ 真 schema 的 prepare oracle（round430，0110）。
 *
 * ── 这一发守的是哪一格 ─────────────────────────────────────────
 * 0105（`sql-const-orphan.ts`）配平的是【名字】：一份 `const X_SQL = …` 若没有任何
 * 生产路径引用它，就是纸面查询。它不看名字背后那个字符串【本身是否成立】——
 * 一条引用得干干净净、却 `SELECT` 了不存在的表/列的常量，在 0105 里是绿的。
 * 本守卫补的就是那一格：把 hub/src 全部 `const *_SQL` 的字面量内容在【真 schema】
 * （`migrate()` 应用 `resources/migrations/` 全部迁移 + `CHECKPOINT_TABLES` 两份 DDL）
 * 上逐条 `db.prepare()`。prepare 不执行查询、不需要数据，却会解析表名、列名、别名与
 * 语法 —— 「列被某次迁移改名而这条查询没跟上」这类形状在运行时是首 500，在这里是门禁红。
 * checkpoints/writes 两张表必须并进 oracle：它们的 DDL 按【设计】不住在迁移目录
 * （`checkpoint/schema.ts` 文件头写明它是唯一权威、Saver 构造时 IF NOT EXISTS 兜底）。
 * 漏了这一源，`REPLAY_CHECKPOINTS_SQL` 会报一张【本该存在】的幽灵表 —— 假红，
 * 而 oracle 的反面职责是不制造假红。test/arch/doc-refs.test.ts 把「两张表都在」
 * 锁成独立判据，替这个非显然的建库形状承重。
 *
 * ── 字面量折叠：哪些字符串能进 oracle ──────────────────────────
 * 仓里 246 枚 `*_SQL`（2026-11-30 读数，复算跑 test/arch/sql-schema-prepare.test.ts，
 * 别抄这句）分四种形状，全部被本文件建模：
 *   · 完全折叠（234）：字符串/无替换模板/`+` 拼接/引用本文件内已折叠的模块常量
 *     （如 `SELECT ${VIEW_COLS} …`）——逐字节真 prepare；
 *   · 骨架折叠（8）：拼进了运行期函数（`kindOf("e")`、`gaveUpSubquery(…)`，全是
 *     返回 SQL 片段的纯字符串工厂，别名/列名参数化）——不可求值子式替换成 `?` 占位符
 *     后 prepare 静态骨架：表/列/关键字照判，工厂拼出的动态片段不在射程；
 *   · 片段（1）：值不以语句关键字开头（`CONV_READ_CURSOR_SQL`）——判它折叠后的【整值】
 *     是某条已验证语句的逐字子串（父语句 `CONV_VIEW_COLS` 在 oracle 上 prepare 过，
 *     它就跟着过了），不是子串即红；
 *   · 整发不可建模（3）：整个值是运行期函数调用（`ftsSearchSql(DEFAULT_SHAPE)`、
 *     `NON_DECISION_KIND_SQL` 的 map/join）——字面量层面没有任何静态内容可判，
 *     进点名 roster（见下）。
 *
 * ── roster：3 枚名单格，双向相等判据 ──────────────────────────
 * roster 里每个名字必须【真的】整发不可建模（不可建模集合 ⟺ roster，两个方向都判）：
 * 新出现的不可建模常量必须点名进来，roster 里变得可静态折叠的名字必须摘掉 ——
 * 「豁免不许比现实活得久」与 0105/zero-producer 同一立场。
 *
 * ── 反假绿 ─────────────────────────────────────────────────────
 * 取材 0 个文件 / 采到 0 条语句 / oracle 0 条 prepare 成功 —— 采集器直接抛错而不是
 * 返回「干净」（[[empty-output-is-not-a-clean-result]] 那一族：没跑出来的 0 和跑完的
 * 0 长得一样）。oracle 建库失败同样抛。判据 test 另锁类别计数
 * （246=234+8+1+3 与 0 失败），折叠器整体失灵会以「234 掉到 0」当场红，
 * 而不是悄悄全进 roster。
 */

import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { CHECKPOINT_TABLES } from "../../packages/hub/src/checkpoint/schema.js";
import { openDb } from "../../packages/hub/src/db/driver.js";
import { migrate } from "../../packages/hub/src/db/migrate.js";
import { isRuntimeFixture } from "./run-fixtures.js";

/**
 * oracle 库的连接型。不写 `import … from "node:sqlite"`：SQLite 只准待在
 * packages/hub/**（biome noRestrictedImports 把 test/ 挡在界外，test/org/versioning.test.ts
 * 同款处理），而建库走 hub 自己的 openDb —— 它本来就是全仓唯一 SQLite 入口（§5.6.1）。
 */
export type OracleDb = ReturnType<typeof openDb>;

/** 取材根：本仓预置查询常量全部声明在 hub/src（与 0105 同口径）。 */
export const HUB_SRC_ROOT = "packages/hub/src";

/** 排除目录：构建产物与依赖，与 0105 逐字同名单。 */
export const EXCLUDED_DIRS = ["node_modules", "dist"];

/** 骨架折叠里替换不可求值子式的占位符：`?` 在任意子式位都是合法绑定参数。 */
export const SKELETON_TOKEN = "?";

/** 语句首关键字：值以它开头 ⇒ 独立语句，直接 prepare；否则 ⇒ 片段。 */
const STATEMENT_START = /^(SELECT|WITH|INSERT|UPDATE|DELETE)\b/iu;

/** 常量名的识别式：与 0105 的 `SQL_CONST_NAME` 逐字一致。 */
const SQL_CONST_NAME = /^[A-Z][A-Z0-9_]*_SQL$/u;

/** 折叠结果的三种形状：full 逐字节可 prepare；skel 是骨架；none 整发不可建模。 */
export type Folded =
  | { readonly kind: "full"; readonly value: string }
  | { readonly kind: "skel"; readonly value: string }
  | { readonly kind: "none" };

/** 一份文件里模块级可折叠常量的收集与求值（折叠规则见文件头）。 */
class FileFolder {
  private readonly consts = new Map<string, string>();

  constructor(sf: ts.SourceFile) {
    this.each(sf, (n) => {
      if (
        ts.isVariableDeclaration(n) &&
        ts.isIdentifier(n.name) &&
        n.initializer
      ) {
        const f = this.evaluate(n.initializer);
        if (f.kind === "full") this.consts.set(n.name.text, f.value);
      }
    });
  }

  /** 对 initializer 求值。只认字符串域内的构造：字面量、括号、`+` 链、模板、模块常量引用。 */
  evaluate(node: ts.Node): Folded {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      return { kind: "full", value: node.text };
    }
    if (ts.isParenthesizedExpression(node))
      return this.evaluate(node.expression);
    if (ts.isIdentifier(node)) {
      const v = this.consts.get(node.text);
      return v === undefined ? { kind: "none" } : { kind: "full", value: v };
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.PlusToken
    ) {
      const parts: string[] = [];
      let dyn = false;
      const walk = (n: ts.Node): void => {
        if (
          ts.isBinaryExpression(n) &&
          n.operatorToken.kind === ts.SyntaxKind.PlusToken
        ) {
          walk(n.left);
          walk(n.right);
          return;
        }
        const f = this.evaluate(n);
        if (f.kind === "full") parts.push(f.value);
        else if (f.kind === "skel") parts.push(f.value);
        else {
          parts.push(SKELETON_TOKEN);
          dyn = true;
        }
      };
      walk(node);
      if (!dyn) return { kind: "full", value: parts.join("") };
      return { kind: "skel", value: parts.join("") };
    }
    if (ts.isTemplateExpression(node)) {
      let out = node.head.text;
      let dyn = false;
      for (const s of node.templateSpans) {
        const f = this.evaluate(s.expression);
        if (f.kind === "full") out += f.value;
        else {
          out += SKELETON_TOKEN;
          dyn = true;
        }
        out += s.literal.text;
      }
      return dyn ? { kind: "skel", value: out } : { kind: "full", value: out };
    }
    return { kind: "none" };
  }

  private each(node: ts.Node, cb: (n: ts.Node) => void): void {
    cb(node);
    node.forEachChild((c) => this.each(c, cb));
  }
}

/** 一条 `*_SQL` 的判定行。 */
export interface SqlPrepareEntry {
  /** 仓库相对 posix 路径。 */
  readonly file: string;
  /** 声明所在行（1 起）。 */
  readonly line: number;
  /** 常量名。 */
  readonly name: string;
  /** full/skel = 已 prepare；frag = 子串覆盖判定；none = 整发不可建模。 */
  readonly kind: "full" | "skel" | "frag" | "none";
  /** 失败原因，"" = 通过（none 不在此判，由 roster 判）。 */
  readonly error: string;
}

/** 采集 + oracle 判定的全部读数（判据与 test 都读这份，不在别处复算）。 */
export interface SqlPrepareFacts {
  /** 扫过的 hub/src .ts 文件数（反假绿哨兵之一）。 */
  readonly filesScanned: number;
  /** 采到的 `*_SQL` 声明总数。 */
  readonly total: number;
  readonly entries: readonly SqlPrepareEntry[];
}

/** 在 dir 下建一个真 schema 的 oracle 库（迁移 + checkpoint DDL 双源，见文件头）。 */
export function buildOracleDatabase(dir: string): OracleDb {
  mkdirSync(dir, { recursive: true });
  const db = openDb(join(dir, "oracle.db"));
  try {
    migrate(db);
    for (const ddl of CHECKPOINT_TABLES) db.exec(ddl);
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}

function listTsFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (EXCLUDED_DIRS.includes(e.name)) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".ts") && !isRuntimeFixture(e.name)) out.push(p);
    }
  };
  walk(root);
  return out;
}

/**
 * 采集 hub/src 全部 `const *_SQL`，折叠后在 oracle 上判定。
 * 两条反假绿哨兵：0 文件、0 条 prepare 成功都直接抛（见文件头「反假绿」）。
 */
export function collectSqlPrepareFacts(
  repoRoot: string,
  db: OracleDb,
): SqlPrepareFacts {
  const hubRoot = join(repoRoot, HUB_SRC_ROOT);
  const files = listTsFiles(hubRoot);
  if (files.length === 0) {
    throw new Error(
      "oracle 取材：在 " + hubRoot + " 下找到 0 个 .ts 文件，判据不成立",
    );
  }
  const posix = (p: string): string => p.split("\\").join("/");
  type Raw = {
    file: string;
    line: number;
    name: string;
    folder: FileFolder;
    init: ts.Expression;
  };
  const raws: Raw[] = [];
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    if (!/_SQL\s*[:=]/u.test(src)) continue;
    const sf = ts.createSourceFile(f, src, ts.ScriptTarget.ES2022, true);
    const folder = new FileFolder(sf);
    const walk = (n: ts.Node): void => {
      if (
        ts.isVariableDeclaration(n) &&
        ts.isIdentifier(n.name) &&
        SQL_CONST_NAME.test(n.name.text) &&
        n.initializer
      ) {
        raws.push({
          file: posix(f).slice(posix(repoRoot).length + 1),
          line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1,
          name: n.name.text,
          folder,
          init: n.initializer,
        });
      }
      n.forEachChild(walk);
    };
    walk(sf);
  }

  // 第一遍：折叠 + 收集「完全折叠的语句体」，供片段做第二遍的子串覆盖
  const folded = new Map<Raw, Folded>();
  const fullStmts: string[] = [];
  for (const r of raws) {
    const e = r.folder.evaluate(r.init);
    folded.set(r, e);
    if (e.kind === "full" && STATEMENT_START.test(e.value.trimStart())) {
      fullStmts.push(e.value);
    }
  }

  const entries: SqlPrepareEntry[] = [];
  let prepared = 0;
  for (const r of raws) {
    const e = folded.get(r) as Folded;
    const base = { file: r.file, line: r.line, name: r.name };
    if (e.kind === "none") {
      entries.push({ ...base, kind: "none", error: "" });
      continue;
    }
    if (!STATEMENT_START.test(e.value.trimStart())) {
      if (e.kind === "full" && fullStmts.some((s) => s.includes(e.value))) {
        entries.push({ ...base, kind: "frag", error: "" });
      } else {
        entries.push({
          ...base,
          kind: "frag",
          error: "片段值不是任何一条完全折叠语句的逐字子串（父语句未验证它）",
        });
      }
      continue;
    }
    let error = "";
    try {
      db.prepare(e.value);
      prepared += 1;
    } catch (err) {
      const msg = String(err instanceof Error ? err.message : err);
      error = msg.split("\n", 1)[0] ?? msg;
    }
    entries.push({ ...base, kind: e.kind, error });
  }

  if (prepared === 0) {
    throw new Error(
      "oracle 对 0 条语句 prepare 成功（采到 " +
        raws.length +
        " 条 *_SQL）—— oracle 库或折叠器坏了，判据不成立",
    );
  }
  return { filesScanned: files.length, total: raws.length, entries };
}

/** roster 格：一枚整发不可建模的 `*_SQL` 与它为什么不需要 oracle。 */
export interface DynamicSqlRosterEntry {
  /** 常量名（判据按名字对齐，不按文件路径——路径挪动不该让 roster 漂）。 */
  readonly name: string;
  /** 为什么它静态不可建模、缺口由什么盖着。空串 = 无理由豁免，判据红。 */
  readonly reason: string;
}

/**
 * 整发不可建模名单（今天 3 枚，逐条给理由）。
 * `FTS_SEARCH_SQL` / `LIKE_SEARCH_SQL` 的值是 `ftsSearchSql/likeSearchSql(DEFAULT_SHAPE)`
 * ——两个纯字符串工厂的产物，其内容已由 `packages/hub/test/replay/search.test.ts`
 * 在真库上【执行】过（执行比 prepare 更强）；静态面这里只剩调用表达式本身。
 * `NON_DECISION_KIND_SQL` 是 `NON_DECISION_EVENT_KINDS.map(…).join(", ")`，它的宿主
 * `MEMORY_COVERAGE_SQL` 以骨架形态 prepare（map/join 段被 `?` 替换），
 * 表/列那部分照判。
 */
export const DYNAMIC_SQL_ROSTER: readonly DynamicSqlRosterEntry[] = [
  {
    name: "FTS_SEARCH_SQL",
    reason:
      "值 = ftsSearchSql(DEFAULT_SHAPE)（replay/search.ts 的纯字符串工厂）。" +
      "工厂产物在 packages/hub/test/replay/search.test.ts 里对真库执行过，强于 prepare。",
  },
  {
    name: "LIKE_SEARCH_SQL",
    reason:
      "值 = likeSearchSql(DEFAULT_SHAPE)，同上：search.test.ts 真库执行覆盖其内容。",
  },
  {
    name: "NON_DECISION_KIND_SQL",
    reason:
      '值 = NON_DECISION_EVENT_KINDS.map(e => "\'" + e.kind + "\'").join(", ")，' +
      "纯运行期拼接、无静态字面量可判。宿主 MEMORY_COVERAGE_SQL 以骨架形态 prepare。",
  },
];

/**
 * 判据（纯函数，变异测试直接喂合成 facts）。返回 "" = 绿；否则返回逐条点名的红。
 * 四条线：prepare 失败点名 / 不可建模 ⟺ roster 双向相等 / roster 理由不许为空 /
 * （片段覆盖失败已编码在 entry.error 里，由第一条线兜住）。
 */
export function checkSqlPrepare(
  facts: SqlPrepareFacts,
  roster: readonly DynamicSqlRosterEntry[] = DYNAMIC_SQL_ROSTER,
): string {
  const problems: string[] = [];
  for (const e of facts.entries) {
    if (e.error !== "") {
      problems.push(e.file + ":" + e.line + " " + e.name + " ⇒ " + e.error);
    }
  }
  const reasons = new Map(roster.map((r) => [r.name, r.reason]));
  const noneNames = new Set(
    facts.entries.filter((e) => e.kind === "none").map((e) => e.name),
  );
  for (const n of noneNames) {
    if (!reasons.has(n)) {
      problems.push(
        "新增整发不可建模的 *_SQL " +
          n +
          " 未入 DYNAMIC_SQL_ROSTER —— 它绕过了 oracle，必须点名并写理由",
      );
    }
  }
  for (const r of roster) {
    if (!noneNames.has(r.name)) {
      problems.push(
        "roster 里的 " +
          r.name +
          " 今天已可静态折叠（或已不存在）—— 豁免不许比现实活得久，请把它摘掉",
      );
    }
    if (r.reason.trim() === "") {
      problems.push("roster 里的 " + r.name + " 没写理由 —— 空理由 = 垃圾桶");
    }
  }
  return problems.join("\n");
}
