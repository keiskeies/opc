/**
 * 「契约说已实现的端点 ⟺ 服务端真的接了 handler」三源对账守卫（0106）的判据测试。
 *
 * 四段（照 sql-const-orphan / ddl-table-orphan 的形状）：
 *  ① 取材面非空（真实树：API_ENDPOINTS 95、IMPLEMENTED 95、老表 21、新表 74；两表不相交；
 *     拼起来恰好覆盖 IMPLEMENTED 全部、且无一条落在 API_ENDPOINTS 之外——checkEndpointWiring 返回 ""）。
 *  ② 判据承重（合成：五支各守一根线，每根线喂它自己那格失守的 facts，各自红在该红的那支上，
 *     绝不共用同一份合成数据）。
 *  ③ 取材器自身的判据（为什么用 AST 收老表、为什么用 METHOD 前缀收新表——正/反对照，
 *     证明取材器不把类型成员 / 文档注释 / 方法定义误计成接线）。
 *  ④ 反向自证（真实 app.ts：老表 21 条全部来自 matchRoute 的 return 对象字面量，
 *     类型联合那 21 个 PropertySignature 与 770 行那条注释里的 endpoint 复述都不算数）。
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CONTRACT_API_FILE,
  checkEndpointWiring,
  type EndpointWiringFacts,
  extractAllEndpoints,
  extractClaimedImplemented,
  extractLegacyWiredEndpoints,
  extractRegistrarWiredEndpoints,
  findClaimedButUnwired,
  findGhostWired,
  findWiredButUnclaimed,
  HUB_APP_FILE,
  HUB_HTTP_DIR,
  legacyAndRegistrarDisjoint,
  wiredEndpoints,
} from "./endpoint-wiring.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** 读契约文件。 */
const apiSource = readFileSync(join(REPO_ROOT, CONTRACT_API_FILE), "utf8");

/** 读 app.ts。 */
const appSource = readFileSync(join(REPO_ROOT, HUB_APP_FILE), "utf8");

/** 读 http 目录里全部 .ts（注册器所在层，平铺一层，与守卫取材口径一致）。 */
const httpFiles = readdirSync(join(REPO_ROOT, HUB_HTTP_DIR), {
  withFileTypes: true,
})
  .filter((e) => e.isFile() && e.name.endsWith(".ts"))
  .map((e) => ({
    path: join(HUB_HTTP_DIR, e.name),
    text: readFileSync(join(REPO_ROOT, HUB_HTTP_DIR, e.name), "utf8"),
  }));

const ALL = extractAllEndpoints(apiSource);
const CLAIMED = extractClaimedImplemented(apiSource);
const LEGACY = extractLegacyWiredEndpoints(appSource);
const REGISTRAR = extractRegistrarWiredEndpoints(httpFiles);

const FACTS: EndpointWiringFacts = {
  allEndpoints: ALL,
  claimed: CLAIMED,
  legacy: LEGACY,
  registrar: REGISTRAR,
};

describe("① 取材面非空（漏扫会让 ②③④⑤ 拿空集互比 = 假绿一片）", () => {
  it("四份取材面真实读数：API_ENDPOINTS 95 / IMPLEMENTED 95 / 老表 21 / 新表 74", () => {
    expect(ALL.length).toBe(95);
    expect(CLAIMED.length).toBe(95);
    expect(LEGACY.length).toBe(21);
    expect(REGISTRAR.length).toBe(74);
  });

  it("老表全非 /api/v1、新表全 /api/v1（两表天然按前缀分家，不相交是结构保证不是碰运气）", () => {
    expect(LEGACY.every((ep) => !ep.includes("/api/v1"))).toBe(true);
    expect(REGISTRAR.every((ep) => ep.includes("/api/v1"))).toBe(true);
    expect(legacyAndRegistrarDisjoint(LEGACY, REGISTRAR)).toEqual([]);
  });

  it("⭐ 老表 ∪ 新表 = 95 恰好覆盖 IMPLEMENTED 全部、无幽灵（checkEndpointWiring 返回空串）", () => {
    expect(wiredEndpoints(LEGACY, REGISTRAR).size).toBe(95);
    expect(checkEndpointWiring(FACTS)).toBe("");
  });

  it("五支判据在真实树上各自为 0（今天干净的完美分区）", () => {
    expect(legacyAndRegistrarDisjoint(LEGACY, REGISTRAR)).toEqual([]);
    expect(findClaimedButUnwired(FACTS)).toEqual([]);
    expect(findWiredButUnclaimed(FACTS)).toEqual([]);
    expect(findGhostWired(FACTS)).toEqual([]);
  });
});

describe("② 判据承重：每支喂它自己那格失守的 facts，各自红在该红的那支", () => {
  /** 一份「除了一格之外全都对得上」的基线 facts，好让每支单独失守。 */
  const base = () => ({
    allEndpoints: ["GET /a", "POST /b", "GET /c"],
    claimed: ["GET /a", "POST /b", "GET /c"],
    legacy: ["GET /a"],
    registrar: ["POST /b", "GET /c"],
  });

  it("⭐ ② 老表与新表同时接了同一端点 ⇒ 判「不相交」那支红", () => {
    const f = base();
    f.legacy = ["GET /a", "GET /c"];
    f.registrar = ["POST /b", "GET /c"];
    expect(legacyAndRegistrarDisjoint(f.legacy, f.registrar)).toEqual([
      "GET /c",
    ]);
    expect(checkEndpointWiring(f)).toContain("同时接了");
  });

  it("⭐ ③ 契约说已实现、两张表却没接 ⇒ 判「缺 handler」那支红", () => {
    const f = base();
    f.claimed = ["GET /a", "POST /b", "GET /c", "DELETE /z"]; // DELETE /z 只写在契约
    f.allEndpoints = ["GET /a", "POST /b", "GET /c", "DELETE /z"];
    expect(findClaimedButUnwired(f)).toEqual(["DELETE /z"]);
    expect(checkEndpointWiring(f)).toContain("声称已实现");
  });

  it("⭐ ④ handler 接了、契约却说未实现（不在 IMPLEMENTED）⇒ 判「被 501 吞」那支红", () => {
    const f = base();
    f.claimed = ["GET /a", "POST /b"]; // GET /c 没登记成已实现，但两张表接了 handler
    expect(findWiredButUnclaimed(f)).toEqual(["GET /c"]);
    expect(checkEndpointWiring(f)).toContain("却不在 IMPLEMENTED_ENDPOINTS");
  });

  it("⭐ ⑤ 接上了契约全集里根本没有的端点 ⇒ 判「幽灵」那支红", () => {
    const f = base();
    f.registrar = ["POST /b", "GET /c", "GET /ghost"]; // /ghost 连 API_ENDPOINTS 都没有
    f.claimed = ["GET /a", "POST /b", "GET /c", "GET /ghost"]; // 已实现也写了（否则先红在 ④）
    expect(findGhostWired(f)).toEqual(["GET /ghost"]);
    expect(checkEndpointWiring(f)).toContain("幽灵");
  });

  it("① 某份取材面是 0 ⇒ 判「取材断了」那支先红（不退回全对）", () => {
    const f = base();
    f.registrar = [];
    expect(checkEndpointWiring(f)).toContain("取材断了");
  });

  it("① 主张侧 0（IMPLEMENTED 被删空）⇒ 同样红在取材而非放全", () => {
    const f = base();
    f.claimed = [];
    expect(checkEndpointWiring(f)).toContain("主张侧取材断了");
  });
});

describe("③ 取材器自身的牙：证明取材不把类型成员 / 注释 / 方法定义误计成接线", () => {
  it("老表（AST）：只有 return 的对象字面量 endpoint 才算，类型联合的 PropertySignature 不算", () => {
    // 同一条端点写在【类型成员】（分号）与【对象字面量】（逗号）里，AST 只收后者。
    const src = [
      'type Route = { kind: "x"; endpoint: "GET /x"; id?: undefined };',
      'function r() { return { kind: "x", endpoint: "GET /x" }; }',
    ].join("\n");
    expect(extractLegacyWiredEndpoints(src)).toEqual(["GET /x"]);
  });

  it("⭐ 老表（AST）：文档注释里点名某端点【不】算接线（正则搜文本会把它误计，round425 同坑）", () => {
    const src =
      '// 交出 endpoint: "POST /approvals/:interruptId" ⇒ 那一发会红在 endpoint 不一致）。\n' +
      "const kind = 'x';\n";
    // 纯注释 + 一条无关赋值：没有任何对象字面量的 endpoint，AST 一条都采不出。
    expect(extractLegacyWiredEndpoints(src)).toEqual([]);
  });

  it("新表（正则）：只收形如 METHOD 起头的字符串实参，方法定义 / 非端点字符串 / 非白名单动词都不算", () => {
    const files = [
      {
        path: "router.ts",
        text: "add(endpoint: string, h: Handler): void { this.m.set(endpoint, h); }",
      },
      {
        path: "people.ts",
        text: [
          "registerPeopleRoutes(r): void {",
          '  r.add("GET /api/v1/people", h1);',
          '  r.add("POST /api/v1/people", h2);',
          '  r.add("FROB /api/v1/people", h3); // 非白名单动词，不算端点',
          '  r.add("hello", h4); // 不是 METHOD 起头，不算端点',
          "}",
        ].join("\n"),
      },
    ];
    expect(extractRegistrarWiredEndpoints(files)).toEqual([
      "GET /api/v1/people",
      "POST /api/v1/people",
    ]);
  });
});

describe("④ 反向自证：真实 app.ts 的老表 21 条全部来自 matchRoute 的 return 对象字面量", () => {
  it("真实读数为 21，且没有任何一条是 /api/v1（老表只收旧面端点）", () => {
    expect(LEGACY.length).toBe(21);
    expect(LEGACY.every((ep) => !ep.includes("/api/v1"))).toBe(true);
  });

  it("770 行那条注释里复述的端点已被某条 return 收走，故不会因注释而多出一条（对照：把 21 条 return 全删光后注释也提不出端点）", () => {
    // 真实 app.ts 的 legacy 集合里确实含有注释所复述的那条（它同时是一条活 return），
    // 但【单独】那行注释喂进取材器是提不出来的——证明注释本身不产生读数。
    const commentOnly =
      '    // 交出 endpoint: "POST /approvals/:interruptId" ⇒ 那一发会红在 endpoint 不一致）。\n';
    expect(extractLegacyWiredEndpoints(commentOnly)).toEqual([]);
    // 而真实树里它确实作为一条 return 被计入 21 之一。
    expect(LEGACY).toContain("POST /approvals/:interruptId");
  });

  it("把真实 legacy 里删掉任意一条都会让 ③（声称已实现却缺 handler）红一根——判据的牙", () => {
    // 合成：拿真实 facts，从老表里抹掉一条，它便从「已接」变「没接」，③ 立刻点名它。
    const f: EndpointWiringFacts = {
      allEndpoints: ALL,
      claimed: CLAIMED,
      legacy: LEGACY.slice(0, -1),
      registrar: REGISTRAR,
    };
    const dropped = LEGACY[LEGACY.length - 1];
    expect(findClaimedButUnwired(f)).toEqual([dropped]);
    expect(checkEndpointWiring(f)).toContain(dropped);
  });
});
