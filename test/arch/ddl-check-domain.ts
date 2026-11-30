/**
 * DDL 枚举域 ⟺ 运行期 `as const` 词表对账守卫（round431，0111）。
 *
 * ── 这一发守的是哪一格 ─────────────────────────────────────────
 * DDL 里 `CHECK (col IN ('a','b'))` 是【库】承认的取值范围，`export const X = ["a","b"] as const`
 * 是【代码】承认的取值范围。同一件事被写了两次，此前没有任何守卫把它们放在一起比：
 * 0104 只比【表名】，0110 只 prepare【语句内容】（prepare 会解析 CHECK 所在的那条 DDL 吗？
 * 不会——它判的是 SELECT/INSERT 那一侧）。于是这两格今天全是绿的：
 *   · 迁移往 CHECK 里加第 N 种取值，而 contracts 的白名单没跟上 ⇒ 服务层按白名单校验
 *     永远不放行新值，新枚举【看起来存在、实际写不进去】；
 *   · 白名单加了值而 CHECK 没加 ⇒ 校验通过、INSERT 当场 `CHECK constraint failed`（500）。
 * 两侧都是「已声明 ⟺ 有落点」的失守，方向相反，本守卫一次判完。
 *
 * ── 为什么读 sqlite_master 而不是扫 .sql 文本 ──────────────────
 * 判据取的是【迁移跑完之后的库】里的 CHECK，也就是真正生效的那一份。同一列的枚举域会被
 * 后续迁移整表重建换掉（conversations.kind 在 0015 建、0028 重建），扫文本会同时数到旧的那条；
 * 读 schema 只有一条。建库复用 0110 的 buildOracleDatabase（迁移 + checkpoint DDL 双源），
 * 不另起第二套建库口径。
 *
 * ── 配对判据：值集合逐字相等 ────────────────────────────────────
 * 一条串枚举域【今天必须存在】某个导出词表，其字符串元素与域内取值【集合相等】
 * （不计顺序）。不按名字对齐：DDL 的 `members.status` 由 GROUP_STATUSES 命中是刻意的——
 * 同词表跨列复用是既有设计，名字对应关系不是机器可判的，值集合才是承诺本身。
 * 反面（词表存在但没有对应 DDL 域）不判红：contracts 里有大批纯接口层词表
 * （SEARCH_FACES、DOC_EXPORT_FORMATS…）本来就不落库，判它等于把对账变成清单。
 *
 * ── opaque 域 roster：非串域点名，双向 + raw + 理由 ────────────
 * `CHECK (enabled IN (0, 1))` 这类不是业务枚举（SQLite 无布尔列，0/1 是布尔编码），
 * 没有词表可对，进点名 roster。三条硬线：新出现的非串域未入册 ⇒ 红；入册项今天已不是
 * 非串域 ⇒ stale 红；入册 raw 与今天的 raw 不符 ⇒ 域内容变了、豁免文本还停在旧值 ⇒ 红；
 * 理由为空 ⇒ 红（空理由 = 垃圾桶）。
 *
 * ── 反假绿 ─────────────────────────────────────────────────────
 * 取材 0 文件 / 采到 0 条域 / 采到 0 条词表 ⇒ 采集器直接抛错，不返回「干净」。
 * 判据 test 另锁读数（域 23 = 串 22 + opaque 1、配对词表 19 枚、0 幽灵），
 * 正则整体失灵会以「域数掉到 0」当场红，而不是悄悄判成全绿。
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { isRuntimeFixture } from "./run-fixtures.js";
import { buildOracleDatabase, type OracleDb } from "./sql-schema-prepare.js";

/** 词表取材根：契约层 + hub 服务层（两侧都有人声明枚举词表，缺一侧就只有一半承诺）。 */
export const LEXICON_ROOTS = ["packages/contracts/src", "packages/hub/src"];

/** 排除目录：构建产物与依赖，与 0110 逐字同名单。 */
export const EXCLUDED_DIRS = ["node_modules", "dist"];

/** 词表常量名：全大写 + 数字 + 下划线。小写名不是「已声明的枚举」。 */
const LEX_NAME = /^[A-Z][A-Z0-9_]*$/u;

/**
 * `CHECK (col IN (…))`：列名 + 括号内的原文。
 * 非贪婪到第一个 `)` —— 仓里域内只有字面量，没有子查询与嵌套括号（0111 §2 记的边界）。
 */
export const CHECK_IN_RE =
  /CHECK\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s+IN\s*\(([\s\S]*?)\)/gu;

/** 域的形状：strings = 全单引号字面量（可对词表）；opaque = 其它（只能点名）。 */
export type DomainKind = "strings" | "opaque";

export interface DomainEntry {
  /** sqlite_master 里的表名。 */
  readonly table: string;
  /** CHECK 挂的列名。 */
  readonly column: string;
  /** `table.column`：roster 的键，也是判据消息里的定位符。 */
  readonly key: string;
  /** 括号内原文（空白折叠成单空格）——opaque 的 raw 一致性判据吃这个。 */
  readonly raw: string;
  readonly kind: DomainKind;
  /** strings：引号里的取值；opaque：空数组。 */
  readonly values: readonly string[];
  /** strings：域内重复出现的取值（重复 = 复制粘贴留下的第二枚，域本身仍是坏的）。 */
  readonly duplicates: readonly string[];
}

export interface LexiconEntry {
  /** 仓库相对路径（posix 分隔）。 */
  readonly file: string;
  readonly line: number;
  readonly name: string;
  readonly values: readonly string[];
}

export interface CheckDomainFacts {
  /** 扫过的 .ts 文件数（反假绿哨兵之一）。 */
  readonly filesScanned: number;
  readonly domains: readonly DomainEntry[];
  readonly lexicons: readonly LexiconEntry[];
}

export interface OpaqueDomainRosterEntry {
  readonly key: string;
  /** 入册时看到的括号内原文，与今天的 raw 逐字比。 */
  readonly raw: string;
  readonly reason: string;
}

/** 今天恰 1 枚非串域；复算跑 test/arch/ddl-check-domain.test.ts，别抄这里。 */
export const OPAQUE_DOMAIN_ROSTER: readonly OpaqueDomainRosterEntry[] = [
  {
    key: "cos_dispatch_rules.enabled",
    raw: "0, 1",
    reason:
      "SQLite 没有布尔列，0/1 是布尔位的既定编码而非业务枚举；contracts 侧不存在" +
      "「真/假」词表可对，判它配对会逼出一个假词表。",
  },
];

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

/** 集合键：排序后拼接，配对判据只认值集合、不认声明顺序。 */
export function setKey(values: readonly string[]): string {
  return [...values].sort().join("\u0000");
}

/** 从一段建表 SQL 原文里读出 CHECK IN 域（sqlite_master 存的就是这段文本）。 */
export function domainsFromSqlText(table: string, sql: string): DomainEntry[] {
  const out: DomainEntry[] = [];
  for (const m of sql.matchAll(CHECK_IN_RE)) {
    const column = m[1] ?? "";
    const raw = (m[2] ?? "").replace(/\s+/gu, " ").trim();
    const quoted = [...raw.matchAll(/'([^']*)'/gu)].map((v) => v[1] ?? "");
    // 「纯串域」= 引号之外只剩分隔符。不写成 raw === quoted.map(...).join(", ")：
    // 那样等于把「逗号后必有一个空格」这种排版习惯当成语义，`IN ('a','b')` 会被误判成
    // opaque（真迁移恰好全带空格，所以只有合成夹具会暴露这条假设）。
    const pure =
      quoted.length > 0 && /^[,\s]*$/u.test(raw.replace(/'[^']*'/gu, ""));
    const seen = new Set<string>();
    const dups: string[] = [];
    if (pure) {
      for (const v of quoted) {
        if (seen.has(v) && !dups.includes(v)) dups.push(v);
        seen.add(v);
      }
    }
    out.push({
      table,
      column,
      key: table + "." + column,
      raw,
      kind: pure ? "strings" : "opaque",
      values: pure ? quoted : [],
      duplicates: dups,
    });
  }
  return out;
}

/** 从【已建好的 schema】里读出全部 CHECK IN 域（见文件头「为什么读 sqlite_master」）。 */
export function collectDomainsFromSchema(db: OracleDb): DomainEntry[] {
  const rows = db
    .prepare(
      "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL",
    )
    .all() as { name: unknown; sql: unknown }[];
  const out: DomainEntry[] = [];
  for (const r of rows)
    out.push(...domainsFromSqlText(String(r.name), String(r.sql)));
  return out;
}

/** 一份文件里的导出串词表：`const 大写名 = ["a", …] as const`，非空且元素全字面量。 */
function lexiconsOf(file: string, src: string): LexiconEntry[] {
  const out: LexiconEntry[] = [];
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.ES2022, true);
  const line = (n: ts.Node): number =>
    sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const walk = (n: ts.Node): void => {
    if (ts.isVariableStatement(n)) {
      const dMods = ts.canHaveModifiers(n.declarationList)
        ? (ts.getModifiers(n.declarationList) ?? [])
        : [];
      const mods = [...(n.modifiers ?? []), ...dMods];
      const exported = mods.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      if (exported) {
        for (const d of n.declarationList.declarations) {
          if (!ts.isIdentifier(d.name) || !LEX_NAME.test(d.name.text)) continue;
          let init = d.initializer;
          if (!init) continue;
          // 必须显式 `as const`：这是【已声明的枚举】在本仓的规范写法。裸数组字面量
          // 不收录——否则任何一份运行期可增删的清单都会被当成对库的承诺。
          // `as const` 的 type 节点是 TypeReference（kind 不是 ConstKeyword）——认文本。
          if (
            !ts.isAsExpression(init) ||
            init.type.getText(sf).replace(/\s+/gu, "") !== "const"
          )
            continue;
          init = init.expression;
          if (!ts.isArrayLiteralExpression(init)) continue;
          const values: string[] = [];
          let allStrings = init.elements.length > 0;
          for (const el of init.elements) {
            if (
              ts.isStringLiteral(el) ||
              ts.isNoSubstitutionTemplateLiteral(el)
            )
              values.push(el.text);
            else {
              allStrings = false;
              break;
            }
          }
          if (!allStrings) continue;
          out.push({
            file: file.split("\\").join("/"),
            line: line(d.name),
            name: d.name.text,
            values,
          });
        }
      }
    }
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return out;
}

/** 采集两侧事实。三条反假绿哨兵见文件头。 */
export function collectCheckDomainFacts(
  repoRoot: string,
  db: OracleDb,
): CheckDomainFacts {
  const files: string[] = [];
  for (const rel of LEXICON_ROOTS)
    files.push(...listTsFiles(join(repoRoot, rel)));
  if (files.length === 0) {
    throw new Error(
      "词表取材：在 " +
        LEXICON_ROOTS.join(" + ") +
        " 下找到 0 个 .ts 文件，判据不成立",
    );
  }
  const lexicons: LexiconEntry[] = [];
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    if (!src.includes("as const")) continue;
    lexicons.push(...lexiconsOf(f, src));
  }
  if (lexicons.length === 0) {
    throw new Error(
      "词表取材：扫了 " +
        files.length +
        " 个文件采到 0 条 as const 串词表，判据不成立",
    );
  }
  const domains = collectDomainsFromSchema(db);
  if (domains.length === 0) {
    throw new Error(
      "schema 取材：oracle 库里读到 0 条 CHECK IN 域 —— 建库没跑起来，不是「库很干净」",
    );
  }
  return { filesScanned: files.length, domains, lexicons };
}

/** 与域有交集但不相等的词表 —— 只用于把红写成可行动的话（多/少了哪几枚）。 */
function nearMissNote(
  d: DomainEntry,
  lexicons: readonly LexiconEntry[],
): string {
  const want = new Set(d.values);
  const hits: string[] = [];
  for (const l of lexicons) {
    const have = new Set(l.values);
    let overlap = 0;
    for (const v of want) if (have.has(v)) overlap += 1;
    if (overlap === 0) continue;
    const missing = [...want].filter((v) => !have.has(v));
    const extra = [...have].filter((v) => !want.has(v));
    if (missing.length === 0 && extra.length === 0) continue;
    hits.push(
      l.name +
        "（域多：" +
        (missing.join("/") || "-") +
        " 词表多：" +
        (extra.join("/") || "-") +
        "）",
    );
  }
  return hits.length === 0 ? "" : "；最接近：" + hits.slice(0, 3).join(" / ");
}

/**
 * 主判据。返回空串 = 全绿；否则每条一行、点名到位。
 * 四格：串域无配对 / 域内重复值 / opaque 未入册或 raw 漂 / roster stale 与空理由。
 */
export function checkDdlCheckDomains(
  facts: CheckDomainFacts,
  roster: readonly OpaqueDomainRosterEntry[] = OPAQUE_DOMAIN_ROSTER,
): string {
  const problems: string[] = [];
  const byKey = new Map<string, string[]>();
  for (const l of facts.lexicons) {
    const k = setKey(l.values);
    const arr = byKey.get(k);
    if (arr) arr.push(l.name);
    else byKey.set(k, [l.name]);
  }
  const opaqueToday = new Map<string, DomainEntry>();
  for (const d of facts.domains) {
    if (d.kind === "opaque") {
      opaqueToday.set(d.key, d);
      continue;
    }
    if (d.duplicates.length > 0) {
      problems.push(
        d.key +
          " 域内重复取值：" +
          d.duplicates.join(",") +
          "（" +
          d.raw +
          "）",
      );
    }
    const names = byKey.get(setKey(d.values));
    if (names && names.length > 0) continue;
    problems.push(
      d.key +
        " [" +
        d.values.join(",") +
        "] 没有任何导出的 as const 词表与之逐字相等" +
        nearMissNote(d, facts.lexicons),
    );
  }
  const keys = new Set<string>();
  for (const r of roster) {
    keys.add(r.key);
    const today = opaqueToday.get(r.key);
    if (!today) {
      problems.push(
        r.key +
          " 在 roster 里，但今天它【不是】非串枚举域（豁免不许比现实活得久）",
      );
      continue;
    }
    if (today.raw !== r.raw) {
      problems.push(
        r.key +
          " 的域内容变了：roster 记的是【" +
          r.raw +
          "】，今天是【" +
          today.raw +
          "】",
      );
    }
    if (r.reason.trim() === "") {
      problems.push(r.key + " 在 roster 里但没写理由（空理由 = 垃圾桶）");
    }
  }
  for (const [key, d] of opaqueToday) {
    if (!keys.has(key)) {
      problems.push(
        d.key +
          " 是非串枚举域（" +
          d.raw +
          "）但未入 roster —— 要么给它建词表，要么点名说明为什么不可对",
      );
    }
  }
  return problems.join("\n");
}

/** 供 test 复用：真 schema 的 oracle 建库（与 0110 同一口径，转口导出避免第二套建库）。 */
export function buildSchemaOracle(dir: string): OracleDb {
  return buildOracleDatabase(dir);
}
