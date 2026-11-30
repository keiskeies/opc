/**
 * `*_SQL` 预置查询常量「声明了却没接进任何生产读路径」守卫（0105）—— 开的是【预置查询常量】
 * 这片此前没被探过的取材面：packages/hub/src 里 233 个 `const *_SQL` 预置语句里，3 个
 * （SELECT_GRAPH_WITH_META_BY_VERSION_SQL / FTS_SEARCH_SQL / LIKE_SEARCH_SQL）今天没有任何
 * 【生产】代码把名字交给 db.prepare / 三目 / 实参。判据与「为什么用 AST 不用搜文本」「为什么
 * 排掉测试树」「为什么具名保留这 3 个」写在 sql-const-orphan.ts 头部。
 *
 * 四段（照 ddl-table-orphan / event-kind-producer 的形状）：
 *  ① 取材面非空（hub/src 采得出 233 个 *_SQL 声明；生产消费语料非空、且确有一枚被引用——
 *     漏扫会让 ② 把 233 个全判孤儿）。
 *  ② 今天 3 枚孤儿常量，全部具名保留（checkOrphanSqlConstRoster 返回 ""）。
 *  ③ 判据承重（合成：生产读路径引用承重；文档注释里点名【不】算引用——FTS_SEARCH_SQL 在
 *     search.ts:190 那句正是这根线；成员访问 / 导入名不算本常量的引用；名单外出现孤儿必红；
 *     名单内已接上必红；空理由 / 不在取材面 / 同名两次必红）。
 *  ④ 反向自证（给具名保留那枚接一条生产读路径 ⇒ 判据当场判它已接 ⇒ 名单那一格红）。
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isRuntimeFixture } from "./run-fixtures.js";
import {
  checkOrphanSqlConstRoster,
  DESKTOP_SRC_ROOT,
  declaredSqlConstNames,
  findOrphanSqlConsts,
  HUB_SRC_ROOT,
  isSqlConstWired,
  ORPHAN_SQL_CONST_ROSTER,
  refCountsFromSource,
  WEB_SRC_ROOT,
} from "./sql-const-orphan.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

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

/** 取材面：hub/src 里声明的全部 `*_SQL` 常量（233 个）。 */
const HUB_SRC = walk(join(REPO_ROOT, HUB_SRC_ROOT));
/** 生产消费语料：hub/src + web + desktop/src（不含任何 test/ 树）。 */
const PROD_SRC = [
  HUB_SRC,
  walk(join(REPO_ROOT, WEB_SRC_ROOT)),
  walk(join(REPO_ROOT, DESKTOP_SRC_ROOT)),
].join("\n");

const DECLARED = declaredSqlConstNames(HUB_SRC);
const REFS = refCountsFromSource(PROD_SRC);
const ORPHANS = findOrphanSqlConsts(DECLARED, REFS);

const ROSTER_NAMES = ORPHAN_SQL_CONST_ROSTER.map((e) => e.name);

describe("① 取材面非空（漏扫会让 ② 把 233 个 *_SQL 全判成孤儿 = 假红一片）", () => {
  it("hub/src 采得出 233 个 *_SQL 声明（确含 3 枚具名保留 + 对照活常量）", () => {
    expect(DECLARED.size).toBe(233);
    for (const n of ROSTER_NAMES) {
      expect(DECLARED, `${n} 应在取材面`).toContain(n);
    }
    // 正控制组：一枚【确实】被生产读路径接上的常量也在取材面里。
    expect(DECLARED).toContain("SELECT_GRAPH_BY_VERSION_SQL");
  });

  it("生产消费语料非空且确有一枚被引用（判据不是只认声明、漏了消费树）", () => {
    expect(PROD_SRC.length).toBeGreaterThan(2_000_000);
    expect(isSqlConstWired("GATE_ROUND_NO_SQL", REFS)).toBe(true);
    expect(REFS.get("SELECT_LATEST_GRAPH_SQL")).toBeGreaterThan(0);
  });
});

describe("② 今天 3 枚「声明了却无生产读路径接上」的常量，全部具名保留", () => {
  it("⭐ checkOrphanSqlConstRoster 返回空串（名单与今天的读数自洽）", () => {
    expect(
      checkOrphanSqlConstRoster({
        declared: DECLARED,
        refCounts: REFS,
        roster: ORPHAN_SQL_CONST_ROSTER,
      }),
    ).toBe("");
  });

  it("3 枚具名保留今天确实无生产读路径接上（名单格不是无主装饰）", () => {
    for (const n of ROSTER_NAMES) {
      expect(isSqlConstWired(n, REFS), `${n} 应仍无生产读路径`).toBe(false);
    }
  });

  it("孤儿读数非平凡（恰 3 枚，不是 233 全报，也不是 0 报）", () => {
    expect(ORPHANS).toEqual([
      "FTS_SEARCH_SQL",
      "LIKE_SEARCH_SQL",
      "SELECT_GRAPH_WITH_META_BY_VERSION_SQL",
    ]);
  });
});

describe("③ 判据承重：合成各种写法，各自红在该红的那一格上", () => {
  it("生产读路径引用承重：`db.prepare(X_SQL)` 实参 ⇒ 该常量被判已接", () => {
    const refs = refCountsFromSource(`db.prepare(GHOST_SQL).get(1);`);
    expect(isSqlConstWired("GHOST_SQL", refs)).toBe(true);
  });

  it("⭐ 文档注释里点名某常量【不】算引用（FTS_SEARCH_SQL 在 search.ts:190 那句正是这根线）", () => {
    // 文档注释 + 一条声明：注释里那处 GHOST_SQL 不是标识符节点，不算生产读路径引用。
    const src =
      "/** 下面 GHOST_SQL 那个对外常量只是函数一次取值 */\n" +
      "export const GHOST_SQL = f();\n";
    const refs = refCountsFromSource(src);
    expect(isSqlConstWired("GHOST_SQL", refs)).toBe(false);
  });

  it("成员访问 / 导入名【不】算本常量的引用（obj.X_SQL、import { X_SQL }）", () => {
    const src =
      'const obj = { X_SQL: "x" };\nconst a = obj.X_SQL;\nimport { X_SQL } from "m";\n';
    const refs = refCountsFromSource(src);
    expect(isSqlConstWired("X_SQL", refs)).toBe(false);
  });

  it("三目 / 拼接位置裸引用承重：`cond ? A_SQL : B_SQL` ⇒ 两枚都判已接", () => {
    const refs = refCountsFromSource(
      'const pick = useScope ? A_SQL : B_SQL; const q = "…" + B_SQL;',
    );
    expect(isSqlConstWired("A_SQL", refs)).toBe(true);
    expect(isSqlConstWired("B_SQL", refs)).toBe(true);
  });

  it("⭐ 名单外出现孤儿常量 ⇒ checkOrphanSqlConstRoster 红（新缺口不能静默入库）", () => {
    const msg = checkOrphanSqlConstRoster({
      declared: new Set(["GHOST_SQL"]),
      refCounts: new Map([["LIVE_SQL", 1]]),
      roster: [],
    });
    expect(msg).toContain("名单外");
    expect(msg).toContain("GHOST_SQL");
  });

  it("⭐ 名单里的常量一旦被生产读路径接上 ⇒ checkOrphanSqlConstRoster 红（接了线要摘掉主张）", () => {
    const msg = checkOrphanSqlConstRoster({
      declared: new Set(ROSTER_NAMES),
      refCounts: new Map([["FTS_SEARCH_SQL", 1]]),
      roster: ORPHAN_SQL_CONST_ROSTER,
    });
    expect(msg).toContain("现在【已】有生产读路径接上了");
  });

  it("名单格空理由 ⇒ 红（没理由的登记等于把缺口登记成豁免）", () => {
    const msg = checkOrphanSqlConstRoster({
      declared: new Set(["GHOST_SQL"]),
      refCounts: new Map(),
      roster: [{ name: "GHOST_SQL", reason: "   " }],
    });
    expect(msg).toContain("没有理由");
  });

  it("名单格指向一个已不在取材面的常量 ⇒ 红（守着不存在的东西）", () => {
    const msg = checkOrphanSqlConstRoster({
      declared: new Set(["LIVE_SQL"]),
      refCounts: new Map([["LIVE_SQL", 1]]),
      roster: [{ name: "GONE_SQL", reason: "【被取代残留】旧常量" }],
    });
    expect(msg).toContain("不在取材面里");
  });

  it("同名常量登记两次 ⇒ 红", () => {
    const msg = checkOrphanSqlConstRoster({
      declared: new Set(["GHOST_SQL"]),
      refCounts: new Map(),
      roster: [
        { name: "GHOST_SQL", reason: "【刻意测试基准】甲" },
        { name: "GHOST_SQL", reason: "【被取代残留】乙" },
      ],
    });
    expect(msg).toContain("登记了两次");
  });

  it("取材面 0 个常量（hub/src 断掉）⇒ checkOrphanSqlConstRoster 红在取材而非退回全对", () => {
    const msg = checkOrphanSqlConstRoster({
      declared: new Set(),
      refCounts: new Map(),
      roster: [],
    });
    expect(msg).toContain("取材断了");
  });
});

describe("④ 反向自证：给具名保留那枚接上生产读路径，判据当场改判它已接", () => {
  it("给 LIKE_SEARCH_SQL 加一处 db.prepare ⇒ 它从「孤儿」变「已接」", () => {
    expect(isSqlConstWired("LIKE_SEARCH_SQL", REFS)).toBe(false);
    // 对照：合成一条生产读路径把名字接上 ⇒ 立刻判已接（判据的牙）。
    const refs = refCountsFromSource(`db.prepare(LIKE_SEARCH_SQL).all();`);
    expect(isSqlConstWired("LIKE_SEARCH_SQL", refs)).toBe(true);
  });

  it("当前真实生产语料里 3 枚具名保留确实无生产读路径（保留格是「今天确实没人接」，不是误判）", () => {
    for (const n of ROSTER_NAMES) {
      expect(isSqlConstWired(n, REFS), `${n} 若已有生产读路径就该摘掉`).toBe(
        false,
      );
    }
  });
});
