/**
 * `*_SQL` 预置查询常量「声明了却没接进任何生产读路径」守卫（round425，0105）—— 开的是
 * 【预置查询常量】这片此前没被探过的取材面：packages/hub/src 里 233 个 `const *_SQL`
 * 预置语句里，3 个今天没有任何【生产】代码把名字交给 db.prepare / 三目操作数 / 函数实参。
 * 判据与「为什么按 const/let/var 声明位排除」「为什么排掉测试树」「为什么具名保留这 3 个」
 * 写在下方文件头与 0105 台账 §3/§8。
 *
 * 与 0104（DDL 表孤儿）是【同族的姊妹面】但取材完全不同：0104 的取材面是【数据库表名】
 * （唯一标识、5 格查询位置才算引用），0105 的取材面是【预置查询常量名】（`*_SQL` 后缀唯一、
 * 只要在一个非声明位出现就算被生产读路径接上）。表那一面 0104 收口，常量这一面 0105 收口，
 * 两面的判据互相独立、不共用谓词。0104 §8 拒掉的「死列」是【跨表撞名】的列（status / kind），
 * 归因不清；`*_SQL` 常量名带后缀、天生唯一，归因是干净的——这是两张面都能立起来的根本。
 *
 * 判据刻意只建模本仓真实的「接上生产读路径」形态（别读成更强的东西）：
 *   · 取材面（要证伪的声明）＝ packages/hub/src 里全部 `const/let/var *_SQL` 声明名（233 个）。
 *   · 生产消费语料＝ packages/hub/src + packages/web + packages/desktop/src（排 node_modules /
 *     dist / 运行期夹具；【不含任何 test/ 树】——测试树里的引用是「测试在拿它当字面量锚点」，
 *     不是「生产读路径接上了」，混进来会把 0105 的判定面抹成恒绿，同 0104 排夹具的口径）。
 *   · 「接上了」＝ 常量名在【生产读路径】里作为一个【非声明位】的裸标识符出现（db.prepare 实参、
 *     三目操作数、拼接片段、断言实参…）。朝「接上了」保守：只要有一处非声明引用就判已接，
 *     绝不会因为把某处接上而误判成没接（假绿比假红贵，0007 §4.1，本仓反复栽的那族）。
 *
 * 为什么用 TypeScript 的 AST（ts.createSourceFile）而不是搜文本 / 正则去注释：
 *   · `FTS_SEARCH_SQL` 在 replay/search.ts:190 的块状文档注释里被点名过一句（「下面
 *     FTS_SEARCH_SQL 那个对外常量……」）。搜文本会把那一句当成引用、判成「已接上」，把这一格
 *     假绿掉。AST 的编译产物里【注释根本不是标识符节点】——文档注释里的 `FTS_SEARCH_SQL` 不是
 *     一个 Identifier 节点，所以天然不算引用；正则去注释在 3MB 拼接语料上会因模板串 / 正则字面量
 *     里的 `/`、`*` 反复脱同步（round425 取证阶段实测过 4 版正则谓词全踩雷），AST 一劳永逸。
 *   · 声明位 / 引用的区分靠父节点：`const X_SQL =`（VariableDeclaration.name）是【声明】，
 *     `obj.X_SQL` / `a.X_SQL`（PropertyAccess / QualifiedName）是【另一物的成员】不是本常量，
 *     `import { X_SQL }`（ImportSpecifier）是导入不是接上读路径。这三类刻意不算「接上生产读路径」；
 *     其余任何一处裸 `X_SQL`（db.prepare / 三目 / 实参 / 拼接）都算接上了。
 *
 * 3 枚具名保留（0105），今天【确实】声明了却没有任何生产读路径把名字接进去：
 *   · SELECT_GRAPH_WITH_META_BY_VERSION_SQL —— 被取代残留：org/commit.ts:177 声明，文档行写「GET
 *     /org 用」，但 GET /org 读路径实际走 SELECT_LATEST_GRAPH_SQL（commit.ts:482 的
 *     db.prepare(SELECT_LATEST_GRAPH_SQL)）与 SELECT_GRAPH_BY_VERSION_SQL（:453）；这一枚从没有
 *     任何 db.prepare( ) 或三目操作数接上，是一条写了却没接进读路径的预置查询。
 *   · FTS_SEARCH_SQL —— 刻意测试基准：replay/search.ts:226 声明，生产检索走的是【参数化函数】
 *     ftsSearchSql(shape)（:194，scope / order 两个维度拼 SQL），常量只是「全库 + 最近优先」
 *     那一个默认形状的一次取值（ftsSearchSql(DEFAULT_SHAPE)），留着给 test/replay/search.test.ts
 *     断言字面量用（:560 的 expect(FTS_SEARCH_SQL).toBe(...)）；文件头 :188 明写这是刻意的——
 *     「用例断言的字面量与真跑的那条 SQL 是同一个来源」，不是漏接。
 *   · LIKE_SEARCH_SQL —— 刻意测试基准：replay/search.ts:227 声明，生产 LIKE 兜底走参数化函数
 *     likeSearchSql(shape)（:215），常量同为默认形状一次取值，给 search.test.ts 的 ESCAPE 子句
 *     断言当字面量锚点（:420 的 expect(LIKE_SEARCH_SQL).toContain("ESCAPE")）；刻意保留，非漏接。
 * 前 1 枚是【被取代的残留】（活读路径在别处，这条是没接进读路径的写本），后 2 枚是【刻意测试
 * 基准】（生产走参数化函数，常量是给测试的字面量锚点）。哪天 SELECT_…_WITH_META 真被某条读路径
 * 接上、或 FTS/LIKE 那对常量被改成直接喂 db.prepare，checkOrphanSqlConstRoster 的第④半会红，逼着
 * 把那一格从名单里摘掉。
 */

import ts from "typescript";

/** 取材根：`*_SQL` 声明与生产消费语料都从这里 walk（hub 侧）。 */
export const HUB_SRC_ROOT = "packages/hub/src";

/** 生产消费语料另两棵根：web 侧与 desktop 侧（不含 test）。 */
export const WEB_SRC_ROOT = "packages/web";
export const DESKTOP_SRC_ROOT = "packages/desktop/src";

/** 排除的运行期夹具根（node_modules / dist，与 0104 同口径）。 */
export const EXCLUDED_DIRS = ["node_modules", "dist"];

/** 常量名的识别式：全大写下划线开头、以 `_SQL` 收尾（本仓预置查询常量的唯一约定）。 */
const SQL_CONST_NAME = /^[A-Z][A-Z0-9_]*_SQL$/;

/**
 * 判定一个 `*_SQL` 标识符节点是不是【声明位 / 另一物的成员 / 导入名 / 对象字面量属性名】
 * （这几类都【不算】「接上生产读路径」）。靠父节点判断，不靠词法位置：
 *   · VariableDeclaration 的 name —— `const X_SQL = …`，是声明本身；
 *   · PropertyAccessExpression / QualifiedName 的 name —— `obj.X_SQL` / `a.X_SQL`，是另一物的成员；
 *   · ImportSpecifier / PropertyDeclaration / PropertySignature / PropertyAssignment 的 name ——
 *     导入、类字段、接口字段、对象字面量属性名，都不是把这条常量接上读路径。
 * 真把这条常量接上读路径的位置（db.prepare 实参、三目操作数、拼接片段、断言实参…）都是
 * 【表达式位】的裸标识符，父节点是 CallExpression / ConditionalExpression / BinaryExpression /
 * 实参列表等，不落在上面任何一格，于是被判已接。
 */
function isDefinitionSite(n: ts.Identifier): boolean {
  const p = n.parent;
  if (p && ts.isVariableDeclaration(p) && p.name === n) return true;
  if (p && ts.isPropertyAccessExpression(p) && p.name === n) return true;
  if (p && ts.isQualifiedName(p) && p.right === n) return true;
  if (p && ts.isImportSpecifier(p) && p.name === n) return true;
  if (p && ts.isPropertyDeclaration(p) && p.name === n) return true;
  if (p && ts.isPropertySignature(p) && p.name === n) return true;
  if (p && ts.isPropertyAssignment(p) && p.name === n) return true;
  return false;
}

/** 把一片源码语料解析成 AST 并采出全部 `*_SQL` 标识符节点（父节点由 createSourceFile 自动挂上）。 */
function parseSqlConsts(src: string): {
  declared: Set<string>;
  refs: Map<string, number>;
} {
  const declared = new Set<string>();
  const refs = new Map<string, number>();
  const sf = ts.createSourceFile(
    "sql-const-corpus.tsx",
    src,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && SQL_CONST_NAME.test(node.text)) {
      if (isDefinitionSite(node)) declared.add(node.text);
      else refs.set(node.text, (refs.get(node.text) ?? 0) + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { declared, refs };
}

/**
 * 取材面提取：从一片源码语料里采出全部 `const/let/var *_SQL` 声明名。用 AST 而非文本搜索——
 * 文档注释里提到某常量（如 search.ts:190 点名 FTS_SEARCH_SQL）不是声明，也不该混进取材面。
 * 本仓的预置查询常量全在 hub/src 声明，故对 hub/src 语料调用即得 233 个。
 */
export function declaredSqlConstNames(corpus: string): Set<string> {
  return parseSqlConsts(corpus).declared;
}

/**
 * 引用计数：从一片生产源码语料里数出每个 `*_SQL` 常量在【非声明位】作为裸标识符出现的次数。
 * 文档注释 / 声明名 / 成员访问 / 导入名都不计数（见 isDefinitionSite）；db.prepare 实参、三目操作数、
 * 拼接片段、断言实参等真读路径位置都计数。生产读路径只要把名字接上任意一处，计数就 ≥ 1。
 */
export function refCountsFromSource(corpus: string): Map<string, number> {
  return parseSqlConsts(corpus).refs;
}

/**
 * 承重谓词（引用判定）：一个 `*_SQL` 常量是否已被【任意】生产读路径接上（非声明位出现 ≥ 1 次）。
 * 朝「接上了」保守：命中即判已接。这是 ②-b / ③「未接」那半 / ④ 共同承重的那根线。
 */
export function isSqlConstWired(
  constName: string,
  refCounts: ReadonlyMap<string, number>,
): boolean {
  return (refCounts.get(constName) ?? 0) > 0;
}

/**
 * 承重谓词：报出「hub/src 声明了、却没有任何生产读路径接上」的 `*_SQL` 常量。
 * 非空 ⇒ 有「声明了却没接进生产读路径」的预置查询常量（缺口，或需要登记在名单里的那格）。
 */
export function findOrphanSqlConsts(
  declared: ReadonlySet<string>,
  refCounts: ReadonlyMap<string, number>,
): string[] {
  const out: string[] = [];
  for (const name of [...declared].sort()) {
    if (!isSqlConstWired(name, refCounts)) out.push(name);
  }
  return out;
}

export interface SqlConstOrphanEntry {
  /** 常量名，逐字形如 `SELECT_GRAPH_WITH_META_BY_VERSION_SQL`。 */
  readonly name: string;
  /** 为什么它「声明了却无生产读路径」不算缺口。空串 = 一格没理由的豁免，判据直接红。 */
  readonly reason: string;
}

export interface SqlConstOrphanFacts {
  /** 取材面：hub/src 里声明的全部 `*_SQL` 常量名。 */
  readonly declared: ReadonlySet<string>;
  /** 生产消费语料的引用计数（hub/src + web + desktop，不含 test 树；由 refCountsFromSource 采出）。 */
  readonly refCounts: ReadonlyMap<string, number>;
  /** 具名保留名单。 */
  readonly roster: readonly SqlConstOrphanEntry[];
}

/** 名单本体。3 格是 0105 的「被取代残留 / 刻意测试基准」格。 */
export const ORPHAN_SQL_CONST_ROSTER: readonly SqlConstOrphanEntry[] = [
  {
    name: "SELECT_GRAPH_WITH_META_BY_VERSION_SQL",
    reason:
      "被取代残留：org/commit.ts:177 声明，文档行写「GET /org 用；graph_json 之外还要 " +
      "id/effective_from/change_summary」，但 GET /org 读路径实际走 SELECT_LATEST_GRAPH_SQL" +
      "（commit.ts:482 的 db.prepare(SELECT_LATEST_GRAPH_SQL)）与 SELECT_GRAPH_BY_VERSION_SQL" +
      "（:453）；这一枚没有任何 db.prepare( ) / 三目操作数接上，是一条写了却从未接进读路径的" +
      "预置查询。哪天真把某条读路径换成它，或按 LATEST 那枚的口径删壳，都走这份名单收口。",
  },
  {
    name: "FTS_SEARCH_SQL",
    reason:
      "刻意测试基准：replay/search.ts:226 声明，生产检索走【参数化函数】ftsSearchSql(shape)" +
      "（:194，scope / order 两维拼 SQL），常量只是 ftsSearchSql(DEFAULT_SHAPE) 一个默认形状的" +
      "取值，留着给 test/replay/search.test.ts:560 的 expect(FTS_SEARCH_SQL).toBe(ftsSearchSql(" +
      "DEFAULT_SHAPE)) 当字面量锚点（文件头 :188 明写「用例断言的字面量与真跑的那条 SQL 同一个" +
      "来源」）。生产【有意】不用这条常量而用函数，不是漏接；哪天把某条读路径改成直接 db.prepare(" +
      "FTS_SEARCH_SQL) 接上它，就从名单摘掉。",
  },
  {
    name: "LIKE_SEARCH_SQL",
    reason:
      "刻意测试基准：replay/search.ts:227 声明，生产 LIKE 兜底走【参数化函数】likeSearchSql(" +
      "shape)（:215，含 ESCAPE 子句），常量同为默认形状一次取值，给 search.test.ts:420 的 " +
      'expect(LIKE_SEARCH_SQL).toContain("ESCAPE") 当字面量锚点；生产【有意】用函数不用常量，' +
      "非漏接。哪天某条读路径直接 db.prepare(LIKE_SEARCH_SQL) 接上它，就从名单摘掉。",
  },
];

/**
 * 双向判（照 0101 / 0100 / 0103 / 0104 的形状）：名单外的「声明了却无生产读路径」常量必须全部
 * 登记，名单内的必须【今天仍然】无生产读路径（接上了生产读路径就回来摘掉）。返回 "" = 自洽，
 * 非空 = 人话报警。检查顺序有意：先证尺子（① 取材面采得出、② 名单条目本身合法），再读工件。
 */
export function checkOrphanSqlConstRoster(f: SqlConstOrphanFacts): string {
  // ① 取材面非空：一个常量都没采到 ⇒ 取材断了（hub/src 路径变了或 `*_SQL` 换命名约定），判据没意义。
  if (f.declared.size === 0) {
    return "取材面 0 个 *_SQL 常量（hub/src 换了路径或预置查询换了命名约定），判据的取材断了";
  }

  // ② 名单条目自身合法：常量名必须在取材面里（否则守着不存在的常量）、理由非空、不重复。
  const seen = new Set<string>();
  for (const e of f.roster) {
    if (e.reason.trim() === "") {
      return (
        "名单里 " +
        e.name +
        " 那一格没有理由 —— 没理由的登记等于把缺口登记成豁免"
      );
    }
    if (seen.has(e.name)) {
      return "名单里 " + e.name + " 登记了两次";
    }
    seen.add(e.name);
    if (!f.declared.has(e.name)) {
      return (
        "名单里的 " +
        e.name +
        " 不在取材面里（hub/src 已删掉这条常量或改了名）⇒ 守的是一个不存在的东西"
      );
    }
  }

  // ③ 名单外的孤儿常量：新声明了一条预置查询却没有任何生产读路径接上，不能静默入库。
  const orphans = findOrphanSqlConsts(f.declared, f.refCounts);
  const unlisted = orphans.filter((n) => !seen.has(n));
  if (unlisted.length > 0) {
    return (
      "名单外出现了「声明了 *_SQL 却无生产读路径接上」的常量 " +
      unlisted.length +
      " 个（" +
      unlisted.join(" , ") +
      "）⇒ 要么给它接一条生产读路径（db.prepare / 三目 / 实参任一格），要么按这份名单的口径" +
      "登记「为什么声明了不接不算缺口」（被取代残留 / 刻意测试基准 / 契约先行）"
    );
  }

  // ④ 名单内的常量必须【今天仍然】无生产读路径（接上了生产读路径就回来摘掉，主张已过期）。
  const nowWired = [...seen].filter((n) => isSqlConstWired(n, f.refCounts));
  if (nowWired.length > 0) {
    return (
      "名单里的 " +
      nowWired.length +
      " 个常量现在【已】有生产读路径接上了（" +
      nowWired.join(" , ") +
      "）⇒ 接上生产读路径了，请把这一格从名单里摘掉并同步 docs 里那条主张（双向判的另一半）"
    );
  }

  return "";
}
