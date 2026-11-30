/**
 * 「`var(--x)` 被消费 ⟺ 某处真声明了 `--x`」CSS 自定义属性承重守卫（0108）的判据测试。
 *
 * 四段（照 path-param-usage 的形状）：
 *  ① 取材面非空 + 真实读数锁死（242 条声明按域 130/73/5/17/17；运行时 distinct 139 枚
 *     声明与消费双向闭合；tw RHS 49 枚；四臂全零 ⇒ 主判据空串）。
 *  ② 判据承重（合成：每根线喂它自己那格失守的事实，各自红在该红的那支上）。
 *  ③ 取材器自身的牙（注释里的假 var/假声明不是事实且保行号；兜底形态识别；
 *     @media 与 .admin-root 顶层块归属正确）。
 *  ④ 反向自证（真树抹一根真声明 ⇒ 点名消费线；改拼一个真消费 ⇒ 点名新名字；
 *     admin 局部独有 token 拿去全局块 ⇒ 作用域臂点名；暗块塞浅色没有的名字 ⇒ 暗面臂点名）。
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  checkCssVarPairing,
  extractThemeLayer,
  extractVarDecls,
  extractVarUses,
  extractVarUsesJsHtml,
  findDarkOnlyTokens,
  findDeclaredButNeverUsed,
  findScopeViolations,
  findStaleRoster,
  findUndeclaredUses,
  INTENTIONAL_UNUSED_VAR_ROSTER,
  RUNTIME_CSS,
  RUNTIME_JS_HTML,
  stripCssComments,
  TW_INPUT,
  TW_OUT,
  type VarDecl,
  type VarUse,
} from "./css-var-pairing.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (f: string) => readFileSync(join(REPO_ROOT, f), "utf8");
/** 洗注释后的 CSS 文本（行号与原文件逐行对齐）。 */
const css = (f: string) => stripCssComments(read(f));

// —— 真实树读数（全部由守卫自己的取材器采出，测试不复刻谓词）——
const DECLS: VarDecl[] = RUNTIME_CSS.flatMap((f) => extractVarDecls(css(f), f));
const CSS_USES: VarUse[] = RUNTIME_CSS.flatMap((f) =>
  extractVarUses(css(f), f),
);
const JS_USES: VarUse[] = RUNTIME_JS_HTML.flatMap((f) =>
  extractVarUsesJsHtml(read(f), f),
);
const USES: VarUse[] = [...CSS_USES, ...JS_USES];
// tw-input RHS 的 var(--x) 是【编译期桥的消费】：豁免 A 臂的输入，不是运行时消费面。
const TW_RHS = new Set(
  [...css(TW_INPUT).matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/gu)].map(
    (m) => m[1] ?? "",
  ),
);
const TW_OUT_SRC = read(TW_OUT);
const DECLARED = new Set<string>([...DECLS.map((d) => d.token), ...TW_RHS]);

/** 用真实事实跑主判据，允许逐字段替换成合成增量。 */
function check(
  over: Partial<{
    uses: readonly VarUse[];
    decls: readonly VarDecl[];
    twRhsTokens: ReadonlySet<string>;
    twOutSrc: string;
    roster: readonly { token: string; reason: string }[];
  }> = {},
): string {
  return checkCssVarPairing({
    uses: over.uses ?? USES,
    decls: over.decls ?? DECLS,
    twRhsTokens: over.twRhsTokens ?? TW_RHS,
    twOutSrc: over.twOutSrc ?? TW_OUT_SRC,
    ...(over.roster === undefined ? {} : { roster: over.roster }),
  });
}

/** 从一段合成 CSS 一次采齐 {decls, uses}（同一份文本、同一个假文件名）。 */
function synth(src: string): { decls: VarDecl[]; uses: VarUse[] } {
  const s = stripCssComments(src);
  return {
    decls: extractVarDecls(s, "synth.css"),
    uses: extractVarUses(s, "synth.css"),
  };
}

describe("① 取材面与真实读数", () => {
  it("242 条声明按域钉死：global 130 / dark 73 / media 5 / admin-local 17 / dark-admin 17", () => {
    expect(DECLS.length).toBe(242);
    const by = new Map<string, number>();
    for (const d of DECLS) by.set(d.scope, (by.get(d.scope) ?? 0) + 1);
    expect(by.get("global")).toBe(130);
    expect(by.get("dark")).toBe(73);
    expect(by.get("media")).toBe(5);
    expect(by.get("admin-local")).toBe(17);
    expect(by.get("dark-admin")).toBe(17);
  });

  it("消费 1055 次 / 运行时 distinct 消费 139 = distinct 声明 139；tw RHS 49 枚；tw.css theme 层不发射 token", () => {
    expect(USES.length).toBe(1055);
    expect(new Set(USES.map((u) => u.token)).size).toBe(139);
    expect(new Set(DECLS.map((d) => d.token)).size).toBe(139);
    expect(TW_RHS.size).toBe(49);
    expect(extractThemeLayer(TW_OUT_SRC)).toBe("");
  });

  it("⭐ 真实树四臂全零且主判据返回空串（配对闭合：逐枚消费有声明、逐枚声明有消费）", () => {
    expect(findUndeclaredUses(USES, DECLARED)).toEqual([]);
    expect(findScopeViolations(USES, DECLS)).toEqual([]);
    expect(findDarkOnlyTokens(DECLS)).toEqual([]);
    expect(findDeclaredButNeverUsed(DECLS, USES, TW_RHS)).toEqual([]);
    expect(check()).toBe("");
  });

  it("名单结构在场且今天为空（今天无死 token；谁要豁免谁就得写原因）", () => {
    expect(INTENTIONAL_UNUSED_VAR_ROSTER).toEqual([]);
  });

  it("取材自证：三份 CSS 逐份采到声明与消费、JS/HTML 面恰有 app.js 的 2 处运行时消费", () => {
    for (const f of RUNTIME_CSS) {
      expect(extractVarDecls(css(f), f).length).toBeGreaterThan(10);
    }
    expect(JS_USES.length).toBe(2);
    expect(JS_USES.every((u) => u.file.endsWith("app.js"))).toBe(true);
  });
});

describe("② 判据承重（合成事实，每根线喂自己那格）", () => {
  it("⭐ 硬线：消费一枚任何声明面都没有的 token ⇒ 主判据红并点名", () => {
    const s = synth(
      ":root{--ok:1px} .a{color:var(--ok); width:var(--ghost-token)}",
    );
    const msg = check({ uses: s.uses, decls: s.decls, twRhsTokens: new Set() });
    expect(msg).toContain("var(--ghost-token)");
    expect(msg).toContain("静默变形");
  });

  it("兜底豁免：var(--ghost, #fff) 声明不存在也不红（兜底生效，不是静默变形）", () => {
    const s = synth(
      ":root{--ok:1px} .a{color:var(--ghost, #fff); background:var(--ok)}",
    );
    expect(
      findUndeclaredUses(s.uses, new Set(s.decls.map((d) => d.token))),
    ).toEqual([]);
    // 作用域臂同样认兜底：局部独有 token 带兜底在局部外消费，拿到的是兜底值而非变形。
    const scoped = synth(".admin-root{--a1:1px} .o{color:var(--a1, #fff)}");
    expect(findScopeViolations(scoped.uses, scoped.decls)).toEqual([]);
  });

  it("⭐ 作用域臂·admin：局部独有 token 在局部外消费红、在 .admin-root 内消费绿", () => {
    const out = synth(".admin-root{--a1:1px} .outside{color:var(--a1)}");
    expect(findScopeViolations(out.uses, out.decls).length).toBe(1);
    const inn = synth(".admin-root{--a1:1px} .admin-root .x{color:var(--a1)}");
    expect(findScopeViolations(inn.uses, inn.decls)).toEqual([]);
  });

  it("⭐ 作用域臂·media：只在 @media 声明的 token 被块外消费红、块内消费绿", () => {
    const out = synth(
      "@media (max-width:640px){:root{--m-only:5px}} .o{width:var(--m-only)}",
    );
    expect(findScopeViolations(out.uses, out.decls).length).toBe(1);
    const inn = synth(
      "@media (max-width:640px){:root{--m-only:5px} .i{width:var(--m-only)}}",
    );
    expect(findScopeViolations(inn.uses, inn.decls)).toEqual([]);
  });

  it("⭐ 暗面 parity：暗块重定义一枚浅色声明面没有的 token ⇒ 红并点名", () => {
    const s = synth(
      ':root{--l1:1px} html[data-theme="dark"]{--l2:2px} .a{color:var(--l1)}',
    );
    const hits = findDarkOnlyTokens(s.decls);
    expect(hits.length).toBe(1);
    expect(hits[0]).toContain("--l2");
    expect(
      check({ uses: s.uses, decls: s.decls, twRhsTokens: new Set() }),
    ).toContain("--l2");
  });

  it("⭐ 死 token 线：全局声明零消费且 tw 不消费 ⇒ 点名；进名单 ⇒ 绿；tw RHS 消费 ⇒ 绿", () => {
    const s = synth(":root{--d1:1px;--ok:2px} .a{color:var(--ok)}");
    expect(findDeclaredButNeverUsed(s.decls, s.uses, new Set()).length).toBe(1);
    expect(
      check({ uses: s.uses, decls: s.decls, twRhsTokens: new Set() }),
    ).toContain("--d1");
    expect(
      check({
        uses: s.uses,
        decls: s.decls,
        twRhsTokens: new Set(),
        roster: [{ token: "--d1", reason: "留给下轮的语义档" }],
      }),
    ).toBe("");
    expect(
      findDeclaredButNeverUsed(s.decls, s.uses, new Set(["--d1"])),
    ).toEqual([]);
  });

  it("⭐ 名单双向：条目重新被消费 ⇒ 过期红；条目压根不是全局声明 ⇒ 过期红", () => {
    const consumed = synth(":root{--d1:1px} .a{color:var(--d1)}");
    expect(
      findStaleRoster(consumed.decls, consumed.uses, [{ token: "--d1" }]),
    ).toEqual(["--d1（已被消费，名单该撤）"]);
    const gone = synth(":root{--ok:1px} .a{color:var(--ok)}");
    expect(
      findStaleRoster(gone.decls, gone.uses, [{ token: "--never" }]),
    ).toEqual(["--never（已不是全局声明）"]);
    expect(
      check({
        uses: consumed.uses,
        decls: consumed.decls,
        twRhsTokens: new Set(),
        roster: [{ token: "--d1", reason: "它其实已被消费" }],
      }),
    ).toContain("已过期");
  });

  it("取材断了：声明面空 / 消费面空 / 产物 theme 层开始发射 token ⇒ 各红在该处而非放全", () => {
    expect(check({ decls: [] })).toContain("声明取材断了");
    expect(check({ uses: [] })).toContain("消费取材断了");
    expect(
      check({ twOutSrc: "@layer theme{--x:1px}@layer utilities{}" }),
    ).toContain("theme 层开始发射");
  });
});

describe("③ 取材器自身的牙", () => {
  it("⭐ CSS 注释里的假声明与假消费都不是事实，且洗注释后声明/消费行号逐行对齐", () => {
    const s = synth(
      ":root{--real:1px;--real2:2px}\n/* --ghost: 2px;\n   .z{color:var(--ghost)} */\n\n.a{--real3:3px; color:var(--real)}",
    );
    expect(s.decls.map((d) => [d.token, d.line])).toEqual([
      ["--real", 1],
      ["--real2", 1],
      ["--real3", 5],
    ]);
    expect(s.uses.length).toBe(1);
    expect(s.uses[0]?.token).toBe("--real");
    expect(s.uses[0]?.line).toBe(5);
  });

  it("⭐ JS 面整行注释里的 var 不计，字符串/模板串里的真消费才计", () => {
    const uses = extractVarUsesJsHtml(
      'const a = "color:var(--jj)";\n// 别抄 var(--kk)\nconst b = `var(--ll)`;',
      "s.js",
    );
    expect(uses.map((u) => u.token).sort()).toEqual(["--jj", "--ll"]);
  });

  it("⭐ 显式盲区：JS 面发射的 admin 局部 token 不进作用域判据（挂载点静态判不了）", () => {
    const decls = extractVarDecls(
      stripCssComments(".admin-root{--a1:1px}"),
      "synth.css",
    );
    const jsUse = extractVarUsesJsHtml(
      'el.style.color = "var(--a1)";',
      "synth.js",
    );
    expect(jsUse[0]?.fromJsHtml).toBe(true);
    expect(findScopeViolations(jsUse, decls)).toEqual([]);
    // 同一枚 token 的 CSS 使用点在局部外 ⇒ 照样红（盲区只罩 JS 面，不罩 CSS 面）。
    const cssUse = extractVarUses(
      stripCssComments(".x{color:var(--a1)}"),
      "s.css",
    );
    expect(findScopeViolations(cssUse, decls).length).toBe(1);
  });

  it("兜底形态识别：var(--x, 0) 记 hasFallback，var(--x) 不记", () => {
    const { uses } = synth(".a{color:var(--fx, 0); border:var(--fy)}");
    expect(uses.find((u) => u.token === "--fx")?.hasFallback).toBe(true);
    expect(uses.find((u) => u.token === "--fy")?.hasFallback).toBe(false);
  });

  it("顶层块归属：@media 内消费记 inMedia；选择器含 .admin-root 的块记 inAdminScope", () => {
    const { uses } = synth(
      "@media (min-width:1px){.a{color:var(--m1)}}\n.admin-root .b{color:var(--m1)}",
    );
    expect(uses.length).toBe(2);
    expect(uses[0]?.inMedia).toBe(true);
    expect(uses[0]?.inAdminScope).toBe(false);
    expect(uses[1]?.inMedia).toBe(false);
    expect(uses[1]?.inAdminScope).toBe(true);
  });
});

describe("④ 反向自证（真字节注入）", () => {
  const GROUP = "packages/web/public/group.css";

  it("⭐ 抹掉真声明 --rail-bg（浅色 + 暗面两处）⇒ 硬线立刻点名它的消费线", () => {
    const mutated = css(GROUP).replace(/\n[ \t]*--rail-bg:[^\n]*/gu, "");
    const decls = extractVarDecls(mutated, GROUP);
    expect(decls.some((d) => d.token === "--rail-bg")).toBe(false);
    const declared = new Set([...DECLARED].filter((t) => t !== "--rail-bg"));
    const hits = findUndeclaredUses(CSS_USES, declared);
    expect(hits.some((h) => h.includes("var(--rail-bg)"))).toBe(true);
  });

  it("⭐ 把一枚真消费改拼一个不存在的名字 ⇒ 硬线点名拼错的那个", () => {
    const mutated = css(GROUP).replace("var(--rail-bg)", "var(--rail-bgg)");
    const uses = extractVarUses(mutated, GROUP);
    const hits = findUndeclaredUses(uses, DECLARED);
    expect(hits.some((h) => h.includes("var(--rail-bgg)"))).toBe(true);
  });

  it("⭐ 真局部独有 --chip-active 拿去全局块消费 ⇒ 作用域臂点名（真声明 + 合成消费增量）", () => {
    const extra = synth(".zz{color:var(--chip-active)}");
    expect(
      findScopeViolations([...USES, ...extra.uses], DECLS).some((h) =>
        h.includes("--chip-active"),
      ),
    ).toBe(true);
    expect(check({ uses: [...USES, ...extra.uses] })).toContain(
      "--chip-active",
    );
  });

  it("⭐ 暗块塞一枚浅色没有的名字 ⇒ 暗面臂点名；:root 塞一枚零消费 ⇒ 死 token 臂点名", () => {
    const dark = extractVarDecls(
      stripCssComments('html[data-theme="dark"]{--qqq-dark:1px}'),
      "synth.css",
    );
    const dead = extractVarDecls(
      stripCssComments(":root{--qqq-dead:1px}"),
      "synth.css",
    );
    expect(check({ decls: [...DECLS, ...dark] })).toContain("--qqq-dark");
    expect(check({ decls: [...DECLS, ...dead] })).toContain("--qqq-dead");
  });
});
