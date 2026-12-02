/**
 * DDL 枚举域 ⟺ 运行期 `as const` 词表对账（0111，round431）的判据测试。
 *
 * 五段（照 sql-schema-prepare / fetch-caller-contract 的形状）：
 *  ① 真实树读数锁：24 枚 CHECK IN 域 = 23 串域 + 1 非串域（恰 = roster），串域 0 幽灵、
 *     0 域内重复值、配对到 20 枚导出词表（重名 0）、主判据空串；外加一发反向对照——
 *     扫 .sql 文本会数到 27 枚（0015 的 conversations.kind 已被 0028 整表重建换掉；0030
 *     重建 roles_new 里的三条 CHECK 也数进文本面），证「判据吃的是终态 schema」这根线
 *     各自承重。
 *  ② 判据承重：喂合成 facts，四格各打它自己那一格失守（串域无配对 / 域内重复 /
 *     新非串域未入册 / 入册 raw 漂 / roster stale / 空理由）+ 全绿合成对照。
 *  ③ 采集器端到端 + 反假绿：合成小树跑 collectCheckDomainFacts（真 oracle），串域配对、
 *     非串域点名、多行域、注释里的假域各一格；三条抛错哨兵（0 文件 / 0 词表 / 0 域）；
 *     运行期夹具探针不计入取材面。
 *  ④ 取材口径自证：非导出、空数组、含变量元素、小写名、非 `as const` 五格全不计。
 *  ⑤ 配对口径自证：配对只认【值集合相等】——顺序无关；成员集合漂一枚即不配对；
 *     配对词表名逐字锁死（换名要过一轮红）。
 */
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { openDb } from "../../packages/hub/src/db/driver.js";
import { fixtureTmp } from "../../packages/hub/test/fixtures/fixture-dir.js";
import {
  buildSchemaOracle,
  type CheckDomainFacts,
  checkDdlCheckDomains,
  collectCheckDomainFacts,
  collectDomainsFromSchema,
  type DomainEntry,
  domainsFromSqlText,
  type LexiconEntry,
  OPAQUE_DOMAIN_ROSTER,
} from "./ddl-check-domain.js";
import { BOUNDARY_PROBE } from "./run-fixtures.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TMP = fixtureTmp("ddl-check-domain", import.meta.url);
const ORACLE = buildSchemaOracle(TMP);

afterAll(() => {
  ORACLE.close();
  rmSync(TMP, { recursive: true, force: true });
});

const FACTS: CheckDomainFacts = collectCheckDomainFacts(REPO_ROOT, ORACLE);
const stringsOf = (): DomainEntry[] =>
  FACTS.domains.filter((d) => d.kind === "strings");
const opaqueOf = (): DomainEntry[] =>
  FACTS.domains.filter((d) => d.kind === "opaque");
/** 与某域值集合相等的导出词表名（判据的配对口径，测试里独立复算一遍）。 */
const pairedNames = (d: DomainEntry): string[] =>
  FACTS.lexicons
    .filter(
      (l) =>
        [...l.values].sort().join("\u0000") ===
        [...d.values].sort().join("\u0000"),
    )
    .map((l) => l.name)
    .sort();

describe("① 真实树读数锁（读数变了 = 行为变了，先解释再动尺）", () => {
  it("取材面非空：164+ 个 contracts/hub 文件、85 条 as const 串词表", () => {
    expect(FACTS.filesScanned).toBeGreaterThanOrEqual(164);
    expect(FACTS.lexicons.length).toBe(85);
  });

  it("域数恰 24：串域 23 + 非串域 1", () => {
    expect(FACTS.domains.length).toBe(24);
    expect(stringsOf().length).toBe(23);
    expect(opaqueOf().length).toBe(1);
  });

  it("非串域恰 1 枚且是 cos_dispatch_rules.enabled（0/1 布尔编码），raw 逐字锁", () => {
    expect(opaqueOf().map((d) => d.key)).toEqual([
      "cos_dispatch_rules.enabled",
    ]);
    expect(opaqueOf()[0]?.raw).toBe("0, 1");
  });

  it("23 枚串域全部有词表逐字相等：幽灵 0", () => {
    const ghost = stringsOf().filter((d) => pairedNames(d).length === 0);
    expect(ghost.map((d) => d.key)).toEqual([]);
  });

  it("串域 0 域内重复取值", () => {
    expect(
      stringsOf()
        .filter((d) => d.duplicates.length > 0)
        .map((d) => d.key),
    ).toEqual([]);
  });

  it("配对到的词表恰 20 枚（逐字点名，多一枚少一枚都红）", () => {
    const names = new Set<string>();
    for (const d of stringsOf()) for (const n of pairedNames(d)) names.add(n);
    expect([...names].sort()).toEqual([
      "ASSET_PURPOSES",
      "AUTHOR_KINDS",
      "BACKLOG_STATES",
      "CONVERSATION_KINDS",
      "DOC_KINDS",
      "DOC_ORIGINS",
      "DOC_PERMISSION_TIERS",
      "EXECUTOR_KINDS",
      "GROUP_SEATS",
      "GROUP_STATUSES",
      "HIRE_EVENT_ACTIONS",
      "MEETING_STATUSES",
      "MESSAGE_KINDS",
      "MODEL_TIERS",
      "PLUGIN_KINDS",
      "RHYTHM_EVENT_KINDS",
      "ROLE_CATEGORIES",
      "ROLE_KINDS",
      "TALENT_SOURCES",
      "WATERMARK_PROFILES",
    ]);
  });

  it("词表常量名无重名（同层同名不可能，漂了就说明取材面混进了副本）", () => {
    const seen = new Map<string, number>();
    for (const l of FACTS.lexicons)
      seen.set(l.name, (seen.get(l.name) ?? 0) + 1);
    expect([...seen].filter(([, c]) => c > 1)).toEqual([]);
  });

  it("主判据在真实树上是空串", () => {
    expect(checkDdlCheckDomains(FACTS)).toBe("");
  });

  it("反向对照：判据吃的是终态 schema —— 同一把正则扫 .sql 文本会数到 27 枚", () => {
    const MIG = join(REPO_ROOT, "packages", "hub", "resources", "migrations");
    let textCount = 0;
    let textGroupPrivate = 0;
    for (const f of readdirSync(MIG).sort()) {
      if (!f.endsWith(".sql")) continue;
      const found = domainsFromSqlText("t", readFileSync(join(MIG, f), "utf8"));
      textCount += found.length;
      textGroupPrivate += found.filter(
        (d) => setKeyOf(d.values) === setKeyOf(["group", "private"]),
      ).length;
    }
    // 终态 24 枚 + 0015 那条【已被 0028 整表重建换掉】的 conversations.kind + 0030
    // 重建中间表 roles_new 自己 DDL 里的三条 CHECK（kind/category/model_tier —— 文本面
    // 把换壳前的 DDL 也数进去，schema 面只有换名后那一枚）。
    expect(textCount).toBe(27);
    expect(textGroupPrivate).toBe(2); // 0015 与 0028 各一条
    expect(
      collectDomainsFromSchema(ORACLE).filter(
        (d) => d.key === "conversations.kind",
      ).length,
    ).toBe(1);
  });
});

/** 判据的集合键（守卫内部同款算法的独立复算）。 */
function setKeyOf(values: readonly string[]): string {
  return [...values].sort().join("\u0000");
}

/** 合成 facts 的便捷构造。 */
function factsOf(
  domains: DomainEntry[],
  lexicons: LexiconEntry[],
): CheckDomainFacts {
  return { filesScanned: 1, domains, lexicons };
}
const dom = (key: string, values: string[]): DomainEntry => {
  const [table, column] = key.split(".");
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const v of values) {
    if (seen.has(v) && !duplicates.includes(v)) duplicates.push(v);
    seen.add(v);
  }
  return {
    table: table ?? "",
    column: column ?? "",
    key,
    raw: values.map((v) => `'${v}'`).join(", "),
    kind: "strings",
    values,
    duplicates,
  };
};
/** 非串域合成构造：raw 就是括号内原文，kind 固定 opaque。 */
const opq = (key: string, raw: string): DomainEntry => {
  const [table, column] = key.split(".");
  return {
    table: table ?? "",
    column: column ?? "",
    key,
    raw,
    kind: "opaque",
    values: [],
    duplicates: [],
  };
};
const lex = (name: string, values: string[]): LexiconEntry => ({
  file: "a.ts",
  line: 1,
  name,
  values,
});

describe("② 判据承重（每支各喂它自己那格失守）", () => {
  it("串域没有等值词表 ⇒ 红并点名到 table.column 与域内容", () => {
    const f = factsOf([dom("t.kind", ["a", "b"])], [lex("OTHER", ["x"])]);
    const out = checkDdlCheckDomains(f, []);
    expect(out).toContain("t.kind");
    expect(out).toContain("没有任何导出的 as const 词表");
  });

  it("近乎配对但不相等 ⇒ 消息给出可行动的差集（域多/词表多各点名）", () => {
    const f = factsOf(
      [dom("t.kind", ["a", "b", "c"])],
      [lex("KINDS", ["a", "b", "d"])],
    );
    const out = checkDdlCheckDomains(f, []);
    expect(out).toContain("域多：c");
    expect(out).toContain("词表多：d");
  });

  it("域内重复取值 ⇒ 红（词表恰好也重复时不靠配对混过去）", () => {
    const f = factsOf([dom("t.kind", ["a", "a"])], [lex("KINDS", ["a"])]);
    expect(checkDdlCheckDomains(f, [])).toContain("域内重复取值");
  });

  it("新出现的非串域未入 roster ⇒ 红并点名", () => {
    const f = factsOf([opq("t.ok", "1, 2")], [lex("KINDS", ["a"])]);
    const out = checkDdlCheckDomains(f, []);
    expect(out).toContain("t.ok");
    expect(out).toContain("未入 roster");
  });

  it("roster 项的 raw 与今天不符 ⇒ 红（豁免文本不许停在旧域内容上）", () => {
    const head = OPAQUE_DOMAIN_ROSTER[0];
    if (!head)
      throw new Error(
        "roster 为空：豁免文本漂移判据需要至少一项已入册的非串域",
      );
    const f = factsOf(
      [
        {
          table: "cos_dispatch_rules",
          column: "enabled",
          key: head.key,
          raw: "0, 1, 2",
          kind: "opaque",
          values: [],
          duplicates: [],
        },
      ],
      [],
    );
    expect(checkDdlCheckDomains(f)).toContain("的域内容变了");
  });

  it("roster 项今天已不是非串域 ⇒ stale 红（豁免不许比现实活得久）", () => {
    const f = factsOf([dom("t.other", ["a"])], [lex("KINDS", ["a"])]);
    const out = checkDdlCheckDomains(f);
    expect(out).toContain("cos_dispatch_rules.enabled");
    expect(out).toContain("不是");
  });

  it("roster 理由为空 ⇒ 红：空理由 = 垃圾桶", () => {
    const f = factsOf(
      [
        {
          table: "x",
          column: "y",
          key: "x.y",
          raw: "0, 1",
          kind: "opaque",
          values: [],
          duplicates: [],
        },
      ],
      [],
    );
    const out = checkDdlCheckDomains(f, [
      { key: "x.y", raw: "0, 1", reason: "   " },
    ]);
    expect(out).toContain("x.y");
    expect(out).toContain("没写理由");
  });

  it("全绿合成对照：串域配得上 + 非串域按今天的 raw 入册带理由 ⇒ 空串", () => {
    const f = factsOf(
      [
        dom("t.kind", ["a", "b"]),
        {
          table: "x",
          column: "y",
          key: "x.y",
          raw: "0, 1",
          kind: "opaque",
          values: [],
          duplicates: [],
        },
      ],
      [lex("KINDS", ["b", "a"])],
    );
    expect(
      checkDdlCheckDomains(f, [
        { key: "x.y", raw: "0, 1", reason: "布尔编码" },
      ]),
    ).toBe("");
  });
});

/** 在合成小树里写一个 contracts 或 hub 文件（另一侧的根也建出来：采集器两条根都要走）。 */
function miniFile(
  root: string,
  which: "contracts" | "hub",
  name: string,
  body: string,
): void {
  mkdirSync(join(root, "packages/contracts/src"), { recursive: true });
  mkdirSync(join(root, "packages/hub/src"), { recursive: true });
  const dir = join(
    root,
    which === "hub" ? "packages/hub/src" : "packages/contracts/src",
  );
  writeFileSync(join(dir, name), body, "utf8");
}

describe("③ 采集器端到端 + 反假绿（合成小树 + 真 oracle）", () => {
  const MINI = join(TMP, "mini-good");
  miniFile(
    MINI,
    "contracts",
    "a.ts",
    [
      'export const KINDS = ["alpha", "beta"] as const;',
      '// export const COMMENTED = ["nope"] as const;',
    ].join("\n") + "\n",
  );
  // 采集在 collect 期同步做完（facts 是纯数据），库当场关掉 —— 别把连接留到 it() 里。
  // 建库走 openDb 而不走 buildSchemaOracle：后者会跑全量真迁移，那 23 枚真域会混进
  // 合成树的读数里，「四种形状各恰其位」就退化成 toContain，且 0 域哨兵永远够不到。
  const miniSchemaDir = join(TMP, "mini-good-schema");
  mkdirSync(miniSchemaDir, { recursive: true });
  const miniDb = openDb(join(miniSchemaDir, "db.sqlite"));
  let mini: CheckDomainFacts = {
    filesScanned: 0,
    domains: [],
    lexicons: [],
  };
  let miniMsg = "";
  let miniMsgRostered = "";
  try {
    miniDb.exec(
      "CREATE TABLE things (" +
        "kind TEXT CHECK (kind IN ('alpha','beta'))," +
        "flag INTEGER CHECK (flag IN (0, 1))," +
        "mixed TEXT CHECK (mixed IN ('x', 1))," +
        "multi TEXT CHECK (multi IN (\n  'x',\n  'y'\n))," +
        "dup TEXT CHECK (dup IN ('p', 'p'))," +
        "no_in TEXT CHECK (length(trim(no_in)) > 0))",
    );
    mini = collectCheckDomainFacts(MINI, miniDb);
    miniMsg = checkDdlCheckDomains(mini, []);
    miniMsgRostered = checkDdlCheckDomains(mini, [
      { key: "things.flag", raw: "0, 1", reason: "布尔编码" },
    ]);
  } finally {
    miniDb.close();
  }
  const of = (key: string): DomainEntry | undefined =>
    mini.domains.find((d) => d.key === key);

  it("串域/非串域/多行/重复四种形状各恰其位，无 IN 的 CHECK 不算域", () => {
    expect(mini.domains.map((d) => d.key).sort()).toEqual([
      "things.dup",
      "things.flag",
      "things.kind",
      "things.mixed",
      "things.multi",
    ]);
    expect(of("things.flag")?.kind).toBe("opaque");
    // 引号里混进裸字面量 ⇒ 不是「全是串」，落进 opaque（分类线自己的那发）
    expect(of("things.mixed")?.kind).toBe("opaque");
    expect(of("things.mixed")?.values).toEqual([]);
    expect(of("things.multi")?.values).toEqual(["x", "y"]);
    // raw 是 opaque 的比对基准：多行 CHECK 必须先折成单行，否则 roster 的逐字比
    // 会因排版而漂（真迁移恰好全写在一行，只有合成夹具测得到这根折叠线）。
    expect(of("things.multi")?.raw).toBe("'x', 'y'");
    expect(of("things.dup")?.duplicates).toEqual(["p"]);
  });

  it("注释里的 as const 不是词表（KINDS 恰 1 枚）", () => {
    expect(mini.lexicons.map((l) => l.name)).toEqual(["KINDS"]);
  });

  it("主判据在合成树上按点名发红：kind 绿，flag/mixed 未入册、multi/dup 无配对", () => {
    expect(miniMsg).toContain("things.flag");
    expect(miniMsg).toContain("things.mixed");
    expect(miniMsg).toContain("things.multi");
    expect(miniMsg).toContain("things.dup");
    expect(miniMsg).not.toContain("things.kind");
  });

  it("非串域按今天的 raw 入册后 things.flag 那格消声（其余仍红）", () => {
    expect(miniMsgRostered).not.toContain("things.flag");
    expect(miniMsgRostered).toContain("things.multi");
  });

  it("反假绿①：取材 0 文件 ⇒ 抛错不空跑", () => {
    const empty = join(TMP, "mini-empty");
    mkdirSync(join(empty, "packages/contracts/src"), { recursive: true });
    mkdirSync(join(empty, "packages/hub/src"), { recursive: true });
    expect(() => collectCheckDomainFacts(empty, ORACLE)).toThrow(/0 个 \.ts/u);
  });

  it("反假绿②：有文件但 0 条串词表 ⇒ 抛错（不把「没采到」读成「没漂」）", () => {
    const root = join(TMP, "mini-nolex");
    miniFile(
      root,
      "contracts",
      "a.ts",
      'export const X = 1;\nconst y = ["a"];\n',
    );
    expect(() => collectCheckDomainFacts(root, ORACLE)).toThrow(
      /0 条 as const/u,
    );
  });

  it("反假绿③：oracle 里 0 条 CHECK IN 域 ⇒ 抛错（建库没跑起来不是库干净）", () => {
    const root = join(TMP, "mini-nodomain");
    miniFile(
      root,
      "contracts",
      "a.ts",
      'export const KINDS = ["a"] as const;\n',
    );
    const emptyDir = join(TMP, "mini-nodomain-schema");
    mkdirSync(emptyDir, { recursive: true });
    const bare = openDb(join(emptyDir, "db.sqlite"));
    bare.exec("CREATE TABLE bare (a TEXT)");
    try {
      expect(() => collectCheckDomainFacts(root, bare)).toThrow(
        /0 条 CHECK IN/u,
      );
    } finally {
      bare.close();
    }
  });

  it("运行期夹具探针（isRuntimeFixture）不计入取材面", () => {
    const root = join(TMP, "mini-probe");
    miniFile(
      root,
      "contracts",
      "a.ts",
      'export const KINDS = ["a"] as const;\n',
    );
    const before = collectCheckDomainFacts(root, ORACLE).lexicons.length;
    miniFile(
      root,
      "contracts",
      BOUNDARY_PROBE,
      'export const PROBE_KINDS = ["a"] as const;\n',
    );
    expect(collectCheckDomainFacts(root, ORACLE).lexicons.length).toBe(before);
  });
});

describe("④ 取材口径自证（七种「看着像词表」的形状全不计 + .ts 里的 CHECK 文本不造域）", () => {
  const ROOT = join(TMP, "mini-scope");
  miniFile(
    ROOT,
    "hub",
    "a.ts",
    [
      'export const REAL = ["ok"] as const;',
      'const NOT_EXPORTED = ["nope"] as const;',
      "export const EMPTY = [] as const;",
      'export const WITH_VAR = ["a", B] as const;',
      'export const lower_case = ["nope2"] as const;',
      'export const NO_ASSERT = ["nope3"];',
      'export const AS_OTHER = ["nope4"] as readonly string[];',
      // 域面的唯一来源是 sqlite_master：这段 CHECK 文本写得再真也不许造出一枚域
      "export const LOOKS_LIKE_DDL = \"CHECK (fake_col IN ('a', 'b'))\";",
    ].join("\n") + "\n",
  );
  const f = collectCheckDomainFacts(ROOT, ORACLE);

  it("恰 1 枚被采（REAL），其余六格全不计", () => {
    expect(f.lexicons.map((l) => l.name)).toEqual(["REAL"]);
  });

  it(".ts 里的 CHECK 文本不进域面：域数与真实树同一读数", () => {
    expect(f.domains.length).toBe(FACTS.domains.length);
    expect(f.domains.some((d) => d.key.includes("fake_col"))).toBe(false);
  });
});

describe("⑤ 配对口径自证（只认值集合相等）", () => {
  it("顺序无关：反序词表照样配对", () => {
    const f = factsOf([dom("t.k", ["a", "b"])], [lex("K", ["b", "a"])]);
    expect(checkDdlCheckDomains(f, [])).toBe("");
  });

  it("成员集合相等才算：多一枚少一枚都不配对", () => {
    expect(
      checkDdlCheckDomains(
        factsOf([dom("t.k", ["a", "b"])], [lex("K", ["a"])]),
        [],
      ),
    ).toContain("t.k");
    expect(
      checkDdlCheckDomains(
        factsOf([dom("t.k", ["a", "b"])], [lex("K", ["a", "b", "c"])]),
        [],
      ),
    ).toContain("t.k");
  });

  it("跨名字复用是被承认的设计：members.status 由 GROUP_STATUSES 命中", () => {
    const d = FACTS.domains.find((x) => x.key === "members.status");
    expect(d).toBeDefined();
    expect(pairedNames(d as DomainEntry)).toContain("GROUP_STATUSES");
  });
});
