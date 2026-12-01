/**
 * 「端点模板声明的 :param ⟺ handler 真的读这个名字」路径参数承重守卫（0107）的判据测试。
 *
 * 四段（照 endpoint-wiring / ddl-table-orphan 的形状）：
 *  ① 取材面非空（真实树：75 条 .add、47 条带 :param、32 条读到与模板同名的键、14 条整份转发；
 *     B 硬线 0 命中、A 精确判据 1 命中且恰为名单里那条 ⇒ checkPathParamUsage 返回空串）。
 *  ② 判据承重（合成：三支各守一根线，每根线喂它自己那格失守的事实，各自红在该红的那支上，
 *     绝不共用同一份合成数据）。
 *  ③ 取材器自身的牙（AST 跳过注释里的假 .add；handler 定义/非字符串实参不计数；
 *     整份转发的那条【不】被 A 误判——静态判不了就不能装判得了）。
 *  ④ 反向自证（真实树里 32 条「声明且读到同名键」的端点，随便把一条改成只转发不读 ⇒ A 立刻点名它；
 *     名单里那条一旦开始读 params ⇒ ③b 名单过期那支红）。
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  checkPathParamUsage,
  extractParamUsage,
  findDeclaredButNeverRead,
  findReadsOutsideDeclared,
  findStaleRoster,
  HUB_HTTP_DIR,
  INTENTIONAL_DEAD_PARAM_ROSTER,
  type ParamUsageFact,
} from "./path-param-usage.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const FACTS: ParamUsageFact[] = readdirSync(join(REPO_ROOT, HUB_HTTP_DIR), {
  withFileTypes: true,
})
  .filter((e) => e.isFile() && e.name.endsWith(".ts"))
  .flatMap((e) =>
    extractParamUsage(
      readFileSync(join(REPO_ROOT, HUB_HTTP_DIR, e.name), "utf8"),
      e.name,
    ),
  );

const TEMPLATED = FACTS.filter((f) => f.declared.length > 0);

/** 把 .add 源码喂进取材器的快捷方式（合成语料一律走同一个真取材器，不造假事实）。 */
const synth = (lines: readonly string[]): ParamUsageFact[] =>
  extractParamUsage(lines.join("\n"), "synth.ts");

describe("① 取材面非空 + 真实读数锁死（漏扫会让 ②③④ 拿空集互比 = 假绿一片）", () => {
  it("75 条 .add / 47 条模板带 :param / 32 条读到同名键 / 14 条整份转发", () => {
    expect(FACTS.length).toBe(75);
    expect(TEMPLATED.length).toBe(47);
    expect(TEMPLATED.filter((f) => f.readNames.length > 0).length).toBe(32);
    expect(FACTS.filter((f) => f.forwardsParams).length).toBe(14);
  });

  it("⭐ 今天的真实读数：B 硬线 0 命中，A 精确判据 1 命中且正是名单里那条", () => {
    expect(findReadsOutsideDeclared(FACTS)).toEqual([]);
    const a = findDeclaredButNeverRead(FACTS);
    expect(a).toEqual([
      "social.ts :: POST /api/v1/conversations/:id/open-private 声明 :id",
    ]);
  });

  it("名单与实际命中严丝合缝：checkPathParamUsage 返回空串、名单不过期", () => {
    expect(checkPathParamUsage(FACTS)).toBe("");
    expect(findStaleRoster(FACTS)).toEqual([]);
  });

  it("名单不是空壳：那条端点确实还在新表里，且它的 reason 写了 body 来源（防止有人把原因清成空串）", () => {
    const only = INTENTIONAL_DEAD_PARAM_ROSTER[0];
    expect(only).toBeDefined();
    expect(FACTS.some((f) => f.endpoint === only?.endpoint)).toBe(true);
    expect(only?.reason).toContain("member_a");
  });
});

describe("② 判据承重：每支喂它自己那格失守的合成事实，各自红在该红的那支", () => {
  it("⭐ B 硬线：handler 读了模板没有的名字 ⇒ 红，且点名那个名字", () => {
    const f = synth([
      'r.add("GET /api/v1/x/:id", ({ deps, params }) => h(deps, params.other));',
    ]);
    expect(findReadsOutsideDeclared(f)).toEqual([
      "synth.ts :: GET /api/v1/x/:id 读 params.other",
    ]);
    expect(checkPathParamUsage(f)).toContain("运行期那个键恒 undefined");
  });

  it("⭐ A 名单线：模板声明 :id 而 handler 整节没出现 params ⇒ 不在名单就红", () => {
    const f = synth(['r.add("POST /api/v1/y/:id", ({ deps }) => h(deps));']);
    expect(findDeclaredButNeverRead(f)).toEqual([
      "synth.ts :: POST /api/v1/y/:id 声明 :id",
    ]);
    expect(checkPathParamUsage(f)).toContain("结构上到不了 handler");
  });

  it("⭐ 名单双向半边：名单里的端点开始读 params ⇒ 判「名单过期」那支红", () => {
    const ep = INTENTIONAL_DEAD_PARAM_ROSTER[0]?.endpoint ?? "";
    const f = synth([`r.add("${ep}", ({ params }) => h(params.id));`]);
    expect(findDeclaredButNeverRead(f)).toEqual([]);
    expect(findStaleRoster(f)).toEqual([
      `${ep}（handler 已在读 params，名单该撤）`,
    ]);
    expect(checkPathParamUsage(f)).toContain("已过期");
  });

  it("名单里的端点整条消失（被改名/删除）⇒ 同样判名单过期", () => {
    const f = synth([
      'r.add("GET /api/v1/other/:id", ({ params }) => h(params.id));',
    ]);
    expect(findStaleRoster(f)).toEqual([
      "POST /api/v1/conversations/:id/open-private（端点已不在新表里）",
    ]);
  });

  it("对照组：模板声明且 handler 读了同名键 ⇒ 三支全不红", () => {
    const f = synth([
      'r.add("PATCH /api/v1/z/:id", ({ deps, params }) => h(deps, params.id));',
      'r.add("GET /api/v1/plain", ({ deps }) => h(deps));',
    ]);
    expect(findReadsOutsideDeclared(f)).toEqual([]);
    expect(findDeclaredButNeverRead(f)).toEqual([]);
    expect(checkPathParamUsage(f, [])).toBe("");
  });

  it("① 取材断了（0 条 .add / 一条带参模板都没有）⇒ 红在取材而非放全", () => {
    expect(checkPathParamUsage([])).toContain("取材断了");
    const noParam = synth([
      'r.add("GET /api/v1/plain", ({ deps }) => h(deps));',
    ]);
    expect(checkPathParamUsage(noParam)).toContain("带参数的接线面取材断了");
  });
});

describe("③ 取材器自身的牙：证明取材不把注释 / 方法定义 / 整份转发误计", () => {
  it("⭐ 注释里复述的 .add( 不算调用点（正则搜文本会把它误计，round425/426 同坑）", () => {
    const src = [
      '// 老写法 r.add("GET /api/v1/ghost/:nope", ({ params }) => params.wrong) 已删除',
      'r.add("GET /api/v1/real/:id", ({ params }) => h(params.id));',
    ].join("\n");
    const f = extractParamUsage(src, "comment.ts");
    expect(f.map((x) => x.endpoint)).toEqual(["GET /api/v1/real/:id"]);
  });

  it("EndpointRouter.add 的方法定义与端点非字符串实参的调用都不计数", () => {
    const f = extractParamUsage(
      [
        "add(endpoint: ApiEndpoint, handler: RouteHandler): void {",
        "  this.#routes.set(endpoint, handler);",
        "}",
        "x.add(someVar, h);",
        'set.add("GET /api/v1/looks-like-an-endpoint/:id");',
      ].join("\n"),
      "router.ts",
    );
    // 一条真接线必须同时带【端点字面量 + handler】两个实参：方法定义的实参是标识符、
    // x.add 的第一实参是变量、Set.add 只有一个实参——三者都不是接线，一条都不该进读数。
    expect(f).toEqual([]);
  });

  it("⭐ 整份转发 params 的那条【不】被 A 误判（静态判不了就不装判得了）", () => {
    const f = synth([
      'r.add("GET /api/v1/w/:id", ({ deps, params }) => wRoute(deps, params));',
    ]);
    expect(f[0]?.forwardsParams).toBe(true);
    expect(findDeclaredButNeverRead(f)).toEqual([]);
  });

  it("真实树里 14 条整份转发的端点确实一次都没在本节读键（转发的语义边界，不是判据漏读）", () => {
    const fwd = FACTS.filter((f) => f.forwardsParams);
    expect(fwd.every((f) => f.readNames.length === 0)).toBe(true);
  });

  it("同一条端点模板里的两个名字，只读其中一个 ⇒ A 精确点名没被读的那一个", () => {
    const f = synth([
      'r.add("GET /api/v1/a/:x/:y", ({ params }) => h(params.x));',
    ]);
    expect(findDeclaredButNeverRead(f)).toEqual([
      "synth.ts :: GET /api/v1/a/:x/:y 声明 :y",
    ]);
  });
});

describe("④ 反向自证：真实树上动一根线就红，证明读数由真代码承重", () => {
  it("32 条「声明且读到同名键」的端点占满模板面（47 = 32 读到 + 14 转发 + 1 丢弃）", () => {
    const readSame = TEMPLATED.filter((f) =>
      f.declared.some((d) => f.readNames.includes(d)),
    );
    expect(readSame.length).toBe(32);
    expect(TEMPLATED.length).toBe(
      readSame.length +
        TEMPLATED.filter((f) => f.forwardsParams).length +
        findDeclaredButNeverRead(FACTS).length,
    );
  });

  it("⭐ 把真实 facts 里任一「读到同名键」的端点的读法抹光 ⇒ A 立刻点名它", () => {
    const target = TEMPLATED.find(
      (f) => f.readNames.length > 0 && !f.forwardsParams,
    );
    expect(target).toBeDefined();
    const mutated: ParamUsageFact[] = FACTS.map((f) =>
      f === target ? { ...f, readNames: [] } : f,
    );
    expect(findDeclaredButNeverRead(mutated)).toEqual(
      expect.arrayContaining([
        `${target?.file} :: ${target?.endpoint} 声明 :${target?.declared.join(" ,:")}`,
      ]),
    );
    // 未进名单 ⇒ 主判据点名它（名单里那条 open-private 不背这个锅，A 仍只认它自己）。
    expect(checkPathParamUsage(mutated)).toContain(
      `${target?.endpoint} 声明 :${target?.declared.join(" ,:")}`,
    );
  });

  it("⭐ 把名单里那条改成真的读 params ⇒ ③b 名单过期那支红（反向：名单不是只进不出的黑洞）", () => {
    const ep = INTENTIONAL_DEAD_PARAM_ROSTER[0]?.endpoint ?? "";
    const mutated: ParamUsageFact[] = FACTS.map((f) =>
      f.endpoint === ep
        ? { ...f, readNames: ["id"], forwardsParams: false }
        : f,
    );
    expect(findDeclaredButNeverRead(mutated)).toEqual([]);
    expect(checkPathParamUsage(mutated)).toContain("名单里有 1 条已过期");
  });

  it("⭐ 把任一真实端点的 handler 注入一个模板外的读法 ⇒ B 硬线立刻点名它", () => {
    const target = FACTS[0];
    expect(target).toBeDefined();
    const mutated: ParamUsageFact[] = FACTS.map((f) =>
      f === target ? { ...f, readNames: [...f.readNames, "typoName"] } : f,
    );
    expect(findReadsOutsideDeclared(mutated)).toEqual([
      `${target?.file} :: ${target?.endpoint} 读 params.typoName`,
    ]);
    expect(checkPathParamUsage(mutated)).toContain("params.typoName");
  });
});
