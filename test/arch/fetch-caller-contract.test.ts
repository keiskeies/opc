/**
 * 「前端每一条 fetch 系调用 (METHOD, hub 路径) ⟺ 契约 API_ENDPOINTS 登记了它」
 * 调用方→契约对账守卫（0109）的判据测试。
 *
 * 四段（照 endpoint-wiring / css-var-pairing 的形状）：
 *  ① 真实树读数锁：107 调用点 = request 75 + backlogMutation 7 + api 23 + SSE 2，
 *     fetch 原语恰 4，契约 97，静态命中 105，幽灵/方法不匹配各 0，DYN 恰 2 具名，
 *     主判据空串，三枚桥哨兵各恰现一次。
 *  ② 判据承重：八支各喂它自己那格失守的合成 facts（含最后一发「四臂皆绿但命中 ≠104」
 *     的一致性网），绝不共用同一份合成数据。
 *  ③ 采集器取材：模板串嵌套引号、options 配平取 method、具名方法/位参方法/默认方法、
 *     定义行跳过、DYN 判定、hub 路径族映射（SSE 先判的顺序回归对照）、normPath 四条、
 *     以及一份合成小树的 collectFacts 端到端。
 *  ④ 保行号剥注释自证：真实树每个调用点的 line 在【原文】同一行确有该调用；注释里的假
 *     调用不计；app.js:93 那枚含引号正则字面量（已知唯一失同步源）之后的真调用照采。
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  APP_JS_FILE,
  BRIDGE_SENTINELS,
  type CallSite,
  CONTRACT_API_FILE,
  checkFetchCallerContract,
  collectCallSites,
  collectFacts,
  collectSseSites,
  countFetchPrimitive,
  type FetchCallerFacts,
  GROUP_JS_FILE,
  hubPath,
  normPath,
  stripCommentsHere,
} from "./fetch-caller-contract.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (f: string) => readFileSync(join(REPO_ROOT, f), "utf8");

const groupReal = read(GROUP_JS_FILE);
const appReal = read(APP_JS_FILE);
const FACTS: FetchCallerFacts = collectFacts({
  groupSrc: groupReal,
  appSrc: appReal,
  contractSrc: read(CONTRACT_API_FILE),
});
const FETCH_PRIMS = countFetchPrimitive(groupReal, appReal);

const countFn = (f: FetchCallerFacts, file: string, fn: string) =>
  f.sites.filter((s) => s.file === file && s.fn === fn).length;

describe("① 真实树读数锁（读数变了 = 行为变了，先解释再动尺）", () => {
  it("调用面 107 = request 75 + backlogMutation 7 + api 23 + SSE 2", () => {
    expect(FACTS.sites.length).toBe(107);
    expect(countFn(FACTS, GROUP_JS_FILE, "request")).toBe(75);
    expect(countFn(FACTS, GROUP_JS_FILE, "backlogMutation")).toBe(7);
    expect(countFn(FACTS, APP_JS_FILE, "api")).toBe(23);
    expect(countFn(FACTS, GROUP_JS_FILE, "fetch")).toBe(1);
    expect(countFn(FACTS, APP_JS_FILE, "fetch")).toBe(1);
  });

  it("fetch 原语恰 4（2 包装器定义 + 2 SSE 直连）⇒ 107 覆盖取数全量而非抽查", () => {
    expect(FETCH_PRIMS).toBe(4);
  });

  it("契约 97 条；静态命中 105；幽灵与方法不匹配各 0（今天全咬合）", () => {
    expect(FACTS.contract.length).toBe(97);
    expect(FACTS.hitCount).toBe(105);
    expect(FACTS.ghosts).toEqual([]);
    expect(FACTS.mismatches).toEqual([]);
  });

  it("DYN 恰两条具名转发器（loadTeamPanel / backlogMutation），键按名不随行号漂", () => {
    expect([...FACTS.dynKeys].sort()).toEqual(
      [
        GROUP_JS_FILE + ":loadTeamPanel",
        GROUP_JS_FILE + ":backlogMutation",
      ].sort(),
    );
  });

  it("⭐ 主判据在真实树上返回空串", () => {
    expect(checkFetchCallerContract(FACTS, FETCH_PRIMS)).toBe("");
  });

  it("三枚桥哨兵字节各在全仓恰现一次（改动即红，逼重钉映射）", () => {
    for (const s of BRIDGE_SENTINELS) {
      if (s.file === "__surface__") continue;
      const hits = read(s.file).split(s.needle).length - 1;
      expect(hits, s.label).toBe(1);
    }
  });
});

/** 合成基线：107 点 / 105 命中 / 2 具名 DYN / 契约 97 —— 让 ②的每支单独失守。 */
function baseFacts(): FetchCallerFacts {
  const g = (
    fn: string,
    line: number,
    path: string | null,
    method: string,
  ): CallSite => ({
    file: GROUP_JS_FILE,
    fn,
    line,
    path,
    method,
  });
  const a = (
    fn: string,
    line: number,
    path: string | null,
    method: string,
  ): CallSite => ({
    file: APP_JS_FILE,
    fn,
    line,
    path,
    method,
  });
  const sites: CallSite[] = [];
  for (let i = 0; i < 74; i += 1)
    sites.push(g("request", 100 + i, "/p", "GET"));
  sites.push(g("request", 900, null, "")); // loadTeamPanel 转发器
  for (let i = 0; i < 6; i += 1)
    sites.push(g("backlogMutation", 200 + i, "/p", "PATCH"));
  sites.push(g("backlogMutation", 901, "/p", "DYN"));
  for (let i = 0; i < 23; i += 1) sites.push(a("api", 300 + i, "/p", "GET"));
  sites.push(a("fetch", 400, "/api/events", "GET"));
  sites.push(g("fetch", 401, "/api/events", "GET"));
  return {
    sites,
    contract: Array.from({ length: 97 }, (_, i) => `GET /p${i}`),
    hitCount: 105,
    ghosts: [],
    mismatches: [],
    dynKeys: [
      GROUP_JS_FILE + ":loadTeamPanel",
      GROUP_JS_FILE + ":backlogMutation",
    ],
  };
}

describe("② 判据承重：八支各喂各的失守数据，红在该红的那支", () => {
  it("⭐ 调用面读数 ≠107 ⇒ 读数锁那支红", () => {
    const f = baseFacts();
    expect(
      checkFetchCallerContract({ ...f, sites: f.sites.slice(0, 106) }, 4),
    ).toContain("调用面读数");
  });

  it("⭐ fetch 原语 ≠4 ⇒ 面完整性那支红", () => {
    expect(checkFetchCallerContract(baseFacts(), 5)).toContain(
      "fetch( 字面量数",
    );
  });

  it("⭐ 契约 ≠97 ⇒ 分母那支红", () => {
    const f = baseFacts();
    expect(
      checkFetchCallerContract({ ...f, contract: f.contract.slice(0, 96) }, 4),
    ).toContain("API_ENDPOINTS 条数");
  });

  it("⭐ 幽灵路径 ⇒ 硬线那支红并点名", () => {
    const f = baseFacts();
    const msg = checkFetchCallerContract(
      { ...f, ghosts: ["packages/web/public/group.js:88 GET /api/v1/nope"] },
      4,
    );
    expect(msg).toContain("根本不在契约里");
    expect(msg).toContain("/api/v1/nope");
  });

  it("⭐ 方法不匹配 ⇒ 硬线那支红并点名", () => {
    const f = baseFacts();
    const msg = checkFetchCallerContract(
      { ...f, mismatches: ["packages/web/public/app.js:77 DELETE /groups"] },
      4,
    );
    expect(msg).toContain("method 与契约登记不符");
  });

  it("⭐ 名单外冒出 DYN ⇒ 点名制那支红", () => {
    const f = baseFacts();
    const msg = checkFetchCallerContract(
      { ...f, dynKeys: [...f.dynKeys, GROUP_JS_FILE + ":brandNewForwarder"] },
      4,
    );
    expect(msg).toContain("具名名单之外");
  });

  it("⭐ 具名 DYN 消失 ⇒ 失锚那支红（静态化/改名都得人来看）", () => {
    const f = baseFacts();
    const msg = checkFetchCallerContract(
      { ...f, dynKeys: [GROUP_JS_FILE + ":backlogMutation"] },
      4,
    );
    expect(msg).toContain("转发器消失");
  });

  it("⭐ 一致性网：四臂皆绿但命中 ≠105（有调用点静默退出对账）⇒ 兜底红", () => {
    expect(
      checkFetchCallerContract({ ...baseFacts(), hitCount: 104 }, 4),
    ).toContain("静默退出了对账");
  });
});

describe("③ 采集器取材（模板/options/位参/DYN/族映射，逐根线自己的形状）", () => {
  const G = (src: string) =>
    collectCallSites(src, GROUP_JS_FILE, "request", 0, "GET");

  it("默认方法 GET、options 字面量 method、位参 method 三种形状各采各的", () => {
    const src = [
      "async function request(path, o) {}",
      "async function f() {",
      '  await request("/groups");',
      '  await request("/groups", { method: "POST", body: b });',
      '  await request("/backlog", "PATCH");',
      "}",
    ].join("\n");
    const got = G(src);
    expect(got.length).toBe(3); // 定义行 request( 不算
    expect(got.map((c) => `${c.line} ${c.method} ${c.path}`)).toEqual([
      "3 GET /groups",
      "4 POST /groups",
      "5 PATCH /backlog",
    ]);
    // backlogMutation 签名自带 method = "PATCH" 默认位（真实树 7 点都显式传，
    // 默认位必须由这一发自己观察到——M-default 变异实测：不喂这发，剪默认位无人报警）
    const bm = collectCallSites(
      'async function f() { await backlogMutation("/backlog/1"); }',
      GROUP_JS_FILE,
      "backlogMutation",
      0,
      "PATCH",
    );
    expect(bm.map((c) => `${c.method} ${c.path}`)).toEqual([
      "PATCH /backlog/1",
    ]);
  });

  it("模板路径 + ${} 内嵌引号（group.js:9410 的形状）照采不误", () => {
    const src =
      '  response = await fetch(\n    `/api/events${cond ? `?cursor=${c}` : ""}`,' +
      "\n    { headers: h });";
    const sse = collectSseSites(src, GROUP_JS_FILE);
    expect(sse.length).toBe(1);
    expect(sse[0]?.line).toBe(1); // 行号锚在 fetch( 那行（模板体在下一行，与探针口径一致）
    expect(sse[0]?.path).toBe("/api/events");
  });

  it("options 里 method: 是变量 ⇒ DYN；path 是变量 ⇒ 采不到并记 why", () => {
    const src =
      'async function f(p) {\n  await request("/x", { method, body: b });\n  await request(p);\n}';
    const got = G(src);
    expect(got[0]?.method).toBe("DYN");
    expect(got[1]?.path).toBe(null);
    expect(got[1]?.why).toBe("arg-not-literal");
  });

  it("api(METHOD, path) 位参形状 + 尾随拼接（encodeURIComponent / +q）都归到路径字面量", () => {
    const src = [
      "async function api(m, p, b) {}",
      'await api("GET", "/tasks/" + encodeURIComponent(id));',
      'await api("GET", "/replay/" + id + "?limit=30");',
    ].join("\n");
    const got = collectCallSites(src, APP_JS_FILE, "api", 1, "");
    expect(got.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /tasks/",
      "GET /replay/",
    ]);
    expect(hubPath(got[0] as CallSite)).toBe("/tasks/{}");
  });

  it("hub 族映射：group 系补 /api/v1、app 系原样、SSE 恒 /events 且先于族前缀判", () => {
    const g: CallSite = {
      file: GROUP_JS_FILE,
      line: 1,
      fn: "request",
      path: "/groups",
      method: "GET",
    };
    const ap: CallSite = {
      file: APP_JS_FILE,
      line: 1,
      fn: "api",
      path: "/tasks/1x",
      method: "GET",
    };
    const sseG: CallSite = {
      file: GROUP_JS_FILE,
      line: 1,
      fn: "fetch",
      path: "/api/events",
      method: "GET",
    };
    expect(hubPath(g)).toBe("/api/v1/groups");
    expect(hubPath(ap)).toBe("/tasks/1x");
    // v5 修过的顺序回归：SSE 若后判会拼出 /api/v1/api/events 假幽灵
    expect(hubPath(sseG)).toBe("/events");
  });

  it("normPath 四条：query 截断、${}→{}、:param→{}、尾斜杠补 {}", () => {
    expect(normPath("/events?cursor=17")).toBe("/events");
    expect(normPath("/groups/${encodeURIComponent(id)}")).toBe("/groups/{}");
    expect(normPath("/charter/:roleId")).toBe("/charter/{}");
    expect(normPath("/charter/")).toBe("/charter/{}");
  });

  it("合成小树端到端：命中/幽灵/方法不匹配各归各格，主判据在读数锁那支红", () => {
    const f = collectFacts({
      groupSrc: [
        'const API = "/api/v1";',
        "async function request(p, o) {}",
        'async function a() { await request("/groups"); await request("/groups", { method: "POST" }); await request("/groups", { method: "DELETE" }); }',
      ].join("\n"),
      appSrc: [
        "async function api(m, p) {}",
        'async function b() { await api("GET", "/events"); await api("GET", "/nope"); }',
      ].join("\n"),
      contractSrc:
        'export const API_ENDPOINTS = [\n  "GET /api/v1/groups",\n  "POST /api/v1/groups",\n  "GET /events",\n] as const;',
    });
    expect(f.hitCount).toBe(3);
    expect(f.ghosts.length).toBe(1);
    expect(f.ghosts[0]).toContain("GET /nope");
    expect(f.mismatches.length).toBe(1);
    expect(f.mismatches[0]).toContain("DELETE /api/v1/groups");
    expect(checkFetchCallerContract(f, 4)).toContain("调用面读数");
  });
});

describe("④ 保行号剥注释自证（行号是 ① 锁与 ④ 函数名定位的地基）", () => {
  it("真实树：每个调用点的 line 在【原文】同一行确有该调用（行号未漂）", () => {
    for (const [src, file, fn] of [
      [groupReal, GROUP_JS_FILE, "request"],
      [appReal, APP_JS_FILE, "api"],
    ] as const) {
      const orig = src.split("\n");
      for (const c of collectCallSites(
        stripCommentsHere(src),
        file,
        fn,
        fn === "request" ? 0 : 1,
        "GET",
      )) {
        expect(orig[c.line - 1] ?? "", `${file}:${c.line}`).toContain(fn + "(");
      }
    }
  });

  it("注释里的假调用不计（不剥注释就会把死代码当成取数面）", () => {
    const src =
      '// request("/ghost-in-comment");\n/* request("/ghost-block"); */\nawait request("/real");';
    const got = collectCallSites(
      stripCommentsHere(src),
      GROUP_JS_FILE,
      "request",
      0,
      "GET",
    );
    expect(got.map((c) => c.path)).toEqual(["/real"]);
  });

  it("剥注释不改行数（块注释塌行会把 DYN 函数名定位带偏——strip-check 实测过的坑）", () => {
    for (const src of [groupReal, appReal]) {
      expect(stripCommentsHere(src).split("\n").length).toBe(
        src.split("\n").length,
      );
    }
  });

  it("阳性对照：app.js:93 含引号正则字面量之后的真调用照采（已知唯一失同步源）", () => {
    const src =
      'const esc = (s) => String(s).replace(/[&<>"\x27]/g, "&amp;");\nawait request("/after-regex");';
    const got = collectCallSites(
      stripCommentsHere(src),
      GROUP_JS_FILE,
      "request",
      0,
      "GET",
    );
    expect(got.map((c) => c.path)).toEqual(["/after-regex"]);
  });

  it("⭐ 真语料手术（一）：契约抹掉 GET /events 那格 ⇒ 两条 SSE 直连立刻成幽灵、命中掉到 103", () => {
    const cut = read(CONTRACT_API_FILE).replace('  "GET /events",\n', "");
    const f = collectFacts({
      groupSrc: groupReal,
      appSrc: appReal,
      contractSrc: cut,
    });
    expect(f.contract.length).toBe(96);
    expect(f.hitCount).toBe(103);
    expect(f.ghosts.length).toBe(2);
    expect(f.ghosts.every((g) => g.includes("GET /events"))).toBe(true);
  });

  it("⭐ 真语料手术（二）：group 的 SSE 路径字面量改掉一个字符 ⇒ 调用面读数掉到 106", () => {
    const cut = groupReal.replace("/api/events${", "/api/eventz${");
    const f = collectFacts({
      groupSrc: cut,
      appSrc: appReal,
      contractSrc: read(CONTRACT_API_FILE),
    });
    expect(f.sites.length).toBe(106);
    expect(checkFetchCallerContract(f, FETCH_PRIMS)).toContain("调用面读数");
  });
});
