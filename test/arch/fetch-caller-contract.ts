/**
 * 「浏览器侧每一条 fetch 系调用 (METHOD, hub 路径) ⟺ 契约 API_ENDPOINTS 登记了它」
 * 这张【调用方 → 契约】对账守卫（round429，0109）——开的是【前端取数面】这片此前没被探过的取材面。
 *
 * 方向先说清楚，别和已收口的族读成同一张：
 *   · 0068 ui-caller-roster 管【契约端点 → 有没有渲染侧调用方】（反向；且它 normalizePath
 *     把 /api/v1 前缀【剥掉】做家族归并——本守卫【绝不复用】那把尺，理由见 hubPath 注释）；
 *   · 0106 endpoint-wiring 管【契约主张已实现 → 服务端两张路由表接没接 handler】；
 *   · 本条管【前端真发出的 (method,path) → 契约全集】这一向：group.js/app.js 里每一处
 *     request()/backlogMutation()/api()/直连 fetch 都拼出一条 URL，拼出来的东西契约里
 *     没有 ⇒ 运行时 404/501；method 拼错 ⇒ 运行时 405。编译器全程帮不上忙——
 *     这些是浏览器里的裸 JS 字符串拼接，一行都不在 tsc 的管辖范围内。
 *
 * 承重关系从哪来（桥不是推测，是 dev-server.ts 的字面 rewrite）：
 *   packages/web/src/dev-server.ts 的 proxy() 把 /api/xxx → Hub 的 /xxx，
 *   但 /api/v1/xxx【原样透传】（群角色上层契约前缀）。所以浏览器侧三种写法落到 hub 的形态不同：
 *   group.js 的 request() 前缀是 const API = "/api/v1" ⇒ hub 路径 = /api/v1 + path；
 *   app.js 的 api(M,path) 拼 "/api" + path ⇒ rewrite 剥掉 /api ⇒ hub 路径 = path；
 *   两处 SSE 直连 fetch("/api/events"…) ⇒ hub /events（契约 `GET /events`）。
 *   这条映射【必须字节级成立】——rewrite 或前缀一旦改动，本对账整面失真，
 *   所以三枚桥哨兵各钉一条唯一字节串，改一个字节就红并要求重钉（见 collectFacts 末段）。
 *
 * 今天真实读数（锁死在判据 ①，读数变了就是行为变了，不是尺子该跟着挪）：
 *   105 个调用点 = group.js request 73 + backlogMutation 7 + app.js api 23 + SSE 直连 2；
 *   103 条静态解析全部命中契约，0 幽灵路径、0 方法不匹配；
 *   2 条【具名动态转发器】——loadTeamPanel（request(path)，喂入 /research/today、/rhythm/events）
 *   与 backlogMutation 体内（request(path, {method, body})，喂入 /backlog 家族 6 条）——
 *   它们的 path 是变量，静态判不了，走【点名制】：具名才算数，名单外冒出任何 DYN 即红。
 *
 * 谓词为什么这么取材（别读成更强的东西）：
 *   · 调用点采集器是【结构扫描】不是行正则：路径实参允许模板串且 ${…} 里允许任意引号
 *     （group.js:9410 的 SSE 模板里嵌了三引号嵌套，行正则 v3 因此漏采 4 处、还造出一条假
 *     MISMATCH——round429 侦察 v3→v5 的教训全烙在 scanQuoted/scanOptions 里）；
 *   · options 用花括号配平取 method，method: 值是变量 ⇒ DYN（不是猜测也不是 GET）；
 *   · 注释先【保行号】剥掉（ui-caller-roster 的 stripComments 会压行——复用会把 ④ 的
 *     函数名定位错位，见 stripCommentsHere 注释）；
 *   · path 归一：?query 整段截掉、${…} 与 :param → {}、尾斜杠补 {}——
 *     与 ui-caller-roster.extractPathPatterns 的 {} 约定同族，但作用在 hub 路径上；
 *   · 面完整性：public/ 下 fetch( 字面量全仓恰好 4 处（两处包装器定义 + 两处 SSE 直连），
 *     没有 XMLHttpRequest/sendBeacon/WebSocket，其余 public 文件零调用点——105 就是全量，
 *     不是抽查。fetch 原语若多出一处，判据 ① 的 105 与下方 fetch( 哨兵先红。
 */

import { extractAllEndpoints } from "./endpoint-wiring.js";

/** 契约全集所在文件（API_ENDPOINTS，95 条 = 21 旧面 + 74 /api/v1 上层）。 */
export const CONTRACT_API_FILE = "packages/contracts/src/api.ts";

/** 前端取数面：两个入口 JS（采集器只认这两个文件里的四类调用形态）。 */
export const GROUP_JS_FILE = "packages/web/public/group.js";
export const APP_JS_FILE = "packages/web/public/app.js";

/**
 * 三枚桥哨兵 + 一枚面哨兵（每条都在全仓【恰出现一次】，round429 逐条 grep 验过）：
 * 字节变了 ⇒ 归一化前提变了 ⇒ 必须人重新确认映射后重钉，不许守卫静默跟着漂移。
 */
export const BRIDGE_SENTINELS: readonly {
  readonly label: string;
  readonly file: string;
  readonly needle: string;
}[] = [
  {
    label: "group.js 的 request 前缀 = /api/v1（透传面）",
    file: GROUP_JS_FILE,
    needle: 'const API = "/api/v1";',
  },
  {
    label: 'app.js 的 api() 拼 "/api" + path（rewrite 剥前缀面）',
    file: APP_JS_FILE,
    needle: 'fetch("/api" + path',
  },
  {
    label: "dev-server 对非 /api/v1 的 /api 前缀剥离",
    file: "packages/web/src/dev-server.ts",
    needle: 'slice("/api".length)',
  },
  {
    label: "public/ 下 fetch 原语总量 = 4（2 包装器定义 + 2 SSE 直连）",
    file: "__surface__",
    needle: "4",
  },
];

/** 采集到的一个调用点。path=null 或 method="DYN" ⇒ 静态判不了，走 DYN 点名制。 */
export interface CallSite {
  readonly file: string;
  readonly line: number;
  readonly fn: string;
  readonly path: string | null;
  readonly method: string;
  readonly why?: string;
}

export interface FetchCallerFacts {
  readonly sites: readonly CallSite[];
  readonly contract: readonly string[];
  /** 命中（method+hub 路径都在契约里）的调用点数。 */
  readonly hitCount: number;
  readonly ghosts: readonly string[];
  readonly mismatches: readonly string[];
  /** 静态判不了的调用点，key = file: enclosingFunction（具名，不具行号）。 */
  readonly dynKeys: readonly string[];
}

/**
 * 保行号的注释剥离：块注释的非首行内容保留、换行全保留 ⇒ 行号与原文严格对齐。
 * 为什么不复用 ui-caller-roster.stripComments：那把尺把整段块注释压成一行
 * （group.js 9756 → 9619 行），① 锁的是原文行号、④ 靠行号回溯函数名，
 * 复用会把两处都对不上——round429 strip-check 实测过。
 * 字符串内的 // 不误剥（引号状态机）；正则字面量含引号的已知仅 app.js:93 一处 /["'<>]/ 类，
 * 失同步不跨行、下一行自动恢复，判据 ① 的 105 读数即阳性对照。
 */
export function stripCommentsHere(src: string): string {
  const out: string[] = [];
  let i = 0;
  let quote = "";
  while (i < src.length) {
    const c = src[i] ?? "";
    if (quote !== "") {
      out.push(c);
      if (c === "\\") {
        out.push(src[i + 1] ?? "");
        i += 2;
        continue;
      }
      if (c === quote) quote = "";
      i += 1;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      out.push(c);
      i += 1;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") i += 1;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      let j = i + 2;
      let nl = 0;
      while (j < src.length) {
        if (src[j] === "\n") nl += 1;
        if (src[j] === "*" && src[j + 1] === "/") {
          j += 2;
          break;
        }
        j += 1;
      }
      for (let k = 0; k < nl; k += 1) out.push("\n");
      i = j;
      continue;
    }
    out.push(c);
    i += 1;
  }
  return out.join("");
}

/** 从 quote 起始下标扫描字符串体。模板串的 ${…} 内允许任意引号（大括号配平，可嵌套）。 */
function scanQuoted(src: string, qi: number): { body: string; end: number } {
  const q = src[qi] ?? "";
  let i = qi + 1;
  let body = "";
  while (i < src.length) {
    const c = src[i] ?? "";
    if (c === "\\") {
      body += src[i + 1] ?? "";
      i += 2;
      continue;
    }
    if (c === q) return { body, end: i };
    if (q === "`" && c === "$" && src[i + 1] === "{") {
      let depth = 1;
      let j = i + 2;
      let inner = "";
      while (j < src.length && depth > 0) {
        const d = src[j] ?? "";
        if (d === '"' || d === "'" || d === "`") {
          const sub = scanQuoted(src, j);
          inner += src.slice(j, sub.end + 1);
          j = sub.end + 1;
          continue;
        }
        if (d === "{") depth += 1;
        else if (d === "}") depth -= 1;
        if (depth === 0) break;
        inner += d;
        j += 1;
      }
      body += "${" + inner + "}";
      i = j + 1;
      continue;
    }
    body += c;
    i += 1;
  }
  throw new Error("unterminated string literal");
}

function nextNonWs(src: string, i: number): number {
  let j = i;
  while (j < src.length && /\s/u.test(src[j] ?? "")) j += 1;
  return j;
}

/** options 对象：从 '{' 起花括号配平（字符串感知），返回对象文本。 */
function scanOptions(src: string, oi: number): { text: string; end: number } {
  let depth = 1;
  let i = oi + 1;
  while (i < src.length && depth > 0) {
    const c = src[i] ?? "";
    if (c === '"' || c === "'" || c === "`") {
      i = scanQuoted(src, i).end + 1;
      continue;
    }
    if (c === "{") depth += 1;
    else if (c === "}") depth -= 1;
    if (depth === 0) break;
    i += 1;
  }
  return { text: src.slice(oi, i + 1), end: i };
}

/**
 * 采集一个函数名的调用点。
 * pathArgPos=0：fn("<path>"[, { method: "X" } | "METHOD"]) —— request/backlogMutation；
 * pathArgPos=1：fn("METHOD", "<path>") —— app.js 的 api()。
 * 首参/次参不是字面量 ⇒ path=null（DYN）；options 里 method: 是变量 ⇒ method="DYN"。
 * 定义行（`function request(` 这种前缀）跳过——v5 验证过的形状。
 */
export function collectCallSites(
  src: string,
  file: string,
  fnName: string,
  pathArgPos: number,
  defaultMethod: string,
): CallSite[] {
  const out: CallSite[] = [];
  const re = new RegExp("\\b" + fnName + "\\(", "gu");
  for (const m of src.matchAll(re)) {
    const at = m.index ?? 0;
    const line = src.slice(0, at).split("\n").length;
    if (/function\s+$/u.test(src.slice(0, at))) continue; // 函数定义本身
    let i = nextNonWs(src, at + m[0].length);
    const argIdx = pathArgPos === 0 ? 0 : 1;
    let p = { body: "", end: i };
    let failed: string | null = null;
    for (let a = 0; a <= argIdx; a += 1) {
      i = nextNonWs(src, i);
      if (src[i] !== '"' && src[i] !== "'" && src[i] !== "`") {
        failed = "arg-not-literal";
        break;
      }
      p = scanQuoted(src, i);
      if (a === argIdx) break;
      i = nextNonWs(src, p.end + 1);
      if (src[i] !== ",") {
        failed = "no-second-arg";
        break;
      }
      i += 1; // 跨过逗号，下一轮从逗号后扫
    }
    if (failed !== null) {
      out.push({ file, line, fn: fnName, path: null, method: "", why: failed });
      continue;
    }
    const path = p.body;
    let method = defaultMethod;
    i = nextNonWs(src, p.end + 1);
    if (pathArgPos === 0) {
      if (src[i] === ",") {
        i = nextNonWs(src, i + 1);
        if (src[i] === "{") {
          const o = scanOptions(src, i);
          const mm = /method:\s*"([A-Z]+)"/u.exec(o.text);
          if (mm) method = mm[1] ?? "GET";
          // method: 是变量、或 { method, body } 简写（无冒号）⇒ 静态判不了，老实记 DYN
          else if (/method\s*[,:}]/u.test(o.text)) method = "DYN";
        } else if (src[i] === '"' || src[i] === "'" || src[i] === "`") {
          const p1 = scanQuoted(src, i);
          method = /^[A-Z]+$/u.test(p1.body) ? p1.body : "DYN";
        } else if (src[i] !== ")" && src[i] !== ",") {
          method = "DYN"; // 尾逗号无 options ⇒ 保持默认方法
        }
      }
    } else {
      // api(METHOD, path)：method 是首参，从调用点起点重扫第一枚引号
      const start = nextNonWs(src, at + m[0].length);
      const p0 = scanQuoted(src, start);
      method = /^[A-Z]+$/u.test(p0.body) ? p0.body : "DYN";
    }
    out.push({ file, line, fn: fnName, path, method });
  }
  return out;
}

/** SSE 直连 fetch("/api/events"…)：两处，method 恒 GET，路径恒 /api/events。 */
export function collectSseSites(src: string, file: string): CallSite[] {
  const out: CallSite[] = [];
  for (const m of src.matchAll(/fetch\(\s*(["'`])\/api\/events/gu)) {
    out.push({
      file,
      line: src.slice(0, m.index ?? 0).split("\n").length,
      fn: "fetch",
      path: "/api/events",
      method: "GET",
    });
  }
  return out;
}

/** 路径归一：截 query、${…}/:param → {}、尾斜杠补 {}（与契约侧同尺）。 */
export function normPath(p: string): string {
  let x = p.split("?")[0] ?? "";
  x = x.replace(/\$\{[^}]*\}/gu, "{}");
  x = x.replace(/:[A-Za-z_][A-Za-z0-9_]*/gu, "{}");
  if (x !== "/" && x.endsWith("/")) x += "{}";
  return x;
}

/**
 * 浏览器路径 → hub 路径（映射依据 = dev-server proxy 的字节级 rewrite，哨兵已钉死）：
 * SSE 先判（两条族都可能命中前缀）；group 系走 /api/v1 透传；app 系被剥 /api。
 * ⚠ 别拿 ui-caller-roster.normalizePath 顶替：那把尺把 /api/v1 前缀【剥掉】做家族归并，
 *   会把 /api/v1/groups 与旧面 /groups 撞成同一条——在这张对账里是错的。
 */
export function hubPath(site: CallSite): string {
  if (site.path === "/api/events") return "/events";
  const p = normPath(site.path ?? "");
  return site.file === GROUP_JS_FILE ? "/api/v1" + p : p;
}

/** DYN 的具名键：file:最近前导 function 名——行号会因无关改动漂移，函数名不会。 */
function dynKey(src: string, line: number, file: string, fn: string): string {
  const lines = src.split("\n");
  let name = fn;
  for (let k = line - 1; k >= 0; k -= 1) {
    const l = lines[k] ?? "";
    const m = /function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/u.exec(l);
    if (m) {
      name = m[1] ?? fn;
      break;
    }
  }
  return file + ":" + name;
}

export interface SourcePair {
  readonly groupSrc: string;
  readonly appSrc: string;
  readonly contractSrc: string;
}

/** 采集全部事实（纯函数，读文件留在测试里做——变异机与判据都只喂字符串）。 */
export function collectFacts(srcs: SourcePair): FetchCallerFacts {
  const group = stripCommentsHere(srcs.groupSrc);
  const app = stripCommentsHere(srcs.appSrc);
  const sites: CallSite[] = [
    ...collectCallSites(group, GROUP_JS_FILE, "request", 0, "GET"),
    ...collectCallSites(group, GROUP_JS_FILE, "backlogMutation", 0, "PATCH"),
    ...collectCallSites(app, APP_JS_FILE, "api", 1, ""),
    ...collectSseSites(group, GROUP_JS_FILE),
    ...collectSseSites(app, APP_JS_FILE),
  ];

  const entries = extractAllEndpoints(srcs.contractSrc).map((ep) => {
    const i = ep.indexOf(" ");
    return { method: ep.slice(0, i), path: normPath(ep.slice(i + 1)) };
  });
  const pair = new Set(entries.map((e) => e.method + " " + e.path));
  const paths = new Set(entries.map((e) => e.path));

  let hitCount = 0;
  const ghosts: string[] = [];
  const mismatches: string[] = [];
  const dynKeys: string[] = [];
  for (const s of sites) {
    if (s.path === null || s.method === "DYN" || s.method === "") {
      const src = s.file === GROUP_JS_FILE ? srcs.groupSrc : srcs.appSrc;
      const key = dynKey(src, s.line, s.file, s.fn);
      if (!dynKeys.includes(key)) dynKeys.push(key);
      continue;
    }
    const hp = hubPath(s);
    if (pair.has(s.method + " " + hp)) hitCount += 1;
    else if (paths.has(hp))
      mismatches.push(s.file + ":" + s.line + " " + s.method + " " + hp);
    else ghosts.push(s.file + ":" + s.line + " " + s.method + " " + hp);
  }
  return {
    sites,
    contract: entries.map((e) => e.method + " " + e.path),
    hitCount,
    ghosts,
    mismatches,
    dynKeys,
  };
}

/** 全仓 public/ 下 fetch( 字面量总数（面完整性哨兵的读数侧）。 */
export function countFetchPrimitive(groupSrc: string, appSrc: string): number {
  let n = 0;
  for (const s of [groupSrc, appSrc]) {
    n += (s.match(/\bfetch\(/gu) ?? []).length;
  }
  return n;
}

/**
 * 主判据：返回 "" = 调用面与契约咬合；非空 = 人话点名。四臂各守一根线：
 * ① 读数锁（尺子没断、面没长）② 幽灵路径硬线 ③ 方法不匹配硬线 ④ DYN 点名制 + 桥哨兵。
 * 读数锁的口径（round429 全量侦察实测，不是抽查）：
 *   105 = request 73 + backlogMutation 7 + api 23 + SSE 2；静态命中 103；DYN 具名 2。
 */
export function checkFetchCallerContract(
  facts: FetchCallerFacts,
  fetchPrimitiveCount: number,
): string {
  const groupSites = facts.sites.filter(
    (s) => s.file === GROUP_JS_FILE && s.fn === "request",
  ).length;
  const bmSites = facts.sites.filter((s) => s.fn === "backlogMutation").length;
  const apiSites = facts.sites.filter((s) => s.fn === "api").length;
  const sseSites = facts.sites.filter((s) => s.fn === "fetch").length;
  const counts =
    facts.sites.length === 105 &&
    groupSites === 73 &&
    bmSites === 7 &&
    apiSites === 23 &&
    sseSites === 2;
  if (!counts) {
    return (
      "调用面读数 ≠ 105（request " +
      groupSites +
      " / backlogMutation " +
      bmSites +
      " / api " +
      apiSites +
      " / SSE " +
      sseSites +
      "，总 " +
      facts.sites.length +
      "）⇒ 取数面长/缩了或采集器取材断了，先核 surface 与采集器再谈对账"
    );
  }
  if (fetchPrimitiveCount !== 4) {
    return (
      "public/ 下 fetch( 字面量数 ≠ 4（实测 " +
      fetchPrimitiveCount +
      "）⇒ 取数原语多出一处（新包装器/裸 fetch），105 的口径不再覆盖全量，采集形态要先补"
    );
  }
  if (facts.contract.length !== 95) {
    return (
      "契约 API_ENDPOINTS 条数 ≠ 95（实测 " +
      facts.contract.length +
      "）⇒ 契约取材断了或契约面变了，对账分母不对"
    );
  }

  if (facts.ghosts.length > 0) {
    return (
      "有 " +
      facts.ghosts.length +
      " 条前端调用拼出的 hub 路径根本不在契约里（" +
      facts.ghosts.join(" , ") +
      "）⇒ 运行时 404/501，要么修拼法，要么把它登记进 API_ENDPOINTS"
    );
  }
  if (facts.mismatches.length > 0) {
    return (
      "有 " +
      facts.mismatches.length +
      " 条前端调用的 method 与契约登记不符（" +
      facts.mismatches.join(" , ") +
      "）⇒ 运行时 405，对齐 method 或改契约"
    );
  }

  const roster = [
    GROUP_JS_FILE + ":loadTeamPanel",
    GROUP_JS_FILE + ":backlogMutation",
  ];
  const extra = facts.dynKeys.filter((k) => !roster.includes(k));
  const missing = roster.filter((k) => !facts.dynKeys.includes(k));
  if (extra.length > 0) {
    return (
      "冒出具名名单之外的动态调用点（" +
      extra.join(" , ") +
      "）⇒ 静态判不了又没人签过字，先把它改成字面量或在 0109 复核后入册"
    );
  }
  if (missing.length > 0) {
    return (
      "具名 DYN 转发器消失（" +
      missing.join(" , ") +
      "）⇒ 它被静态化或被改名了；静态化是好事（读数会变，走 ① 重钉），改名则 ④ 的键失锚需重钉"
    );
  }
  // 一致性网：四臂各判各的都放行后，命中数仍须等于 103 —— 105 = 103 命中 + 2 DYN，
  // 若某条静默退化（method 空串、归一失效）而不落进上面任何一支，这一发兜住。
  if (facts.hitCount !== 103) {
    return (
      "四臂皆绿但静态命中 ≠ 103（实测 " +
      facts.hitCount +
      "）⇒ 命中集与 105=103+2 的口径对不上，有调用点静默退出了对账"
    );
  }
  return "";
}
