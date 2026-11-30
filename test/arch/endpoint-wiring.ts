/**
 * 「契约说已实现的端点 ⟺ 服务端真的接了 handler」这张【三源对账】守卫（round426，0106）——
 * 开的是【HTTP 路由接线】这片此前没被探过的取材面：把三份各自独立的登记咬合成一张图，
 * 缺一条边就红。
 *
 * 三源分别是：
 *   · 契约侧【主张】：packages/contracts/src/api.ts 的 IMPLEMENTED_ENDPOINTS（95 条）——
 *     它说「这些端点【已经落地】」。api.ts:153 那条注释把「在这里登记」定义成
 *     【app.ts 里有对应的 handler 分支】，而【没有任何一条测试】去对账这个主张是否属实。
 *   · 服务端【老表】：packages/hub/src/http/app.ts 里手写瀑布 matchRoute 的 return {kind, endpoint}
 *     ——21 条非 /api/v1 的旧面端点。
 *   · 服务端【新表】：packages/hub/src/http/{people,social,work,documents,catalog,dispatch-rules}.ts
 *     里 DOMAIN_ROUTER（EndpointRouter）的 .add("METHOD /path", handler) ——74 条 /api/v1 端点。
 *
 * 为什么这条轴【不是】已收口那一族（0101/0103 事件 kind、0102 读侧 schema、0104 DDL 表、
 * 0105 *_SQL 常量）的重演：那五族全是【单一已声明符号】有没有被某条消费侧接上；本条是
 * 【契约「已实现」主张】与【两张服务端路由表】三方咬合的集合一致性——ui-caller-roster（0068）
 * 管的是【契约 → 渲染侧调用方】那一向，本条管的是【契约主张 → 服务端 handler 接线】这一向，
 * 两向正交、取材面互不重叠。编译器在这里帮不上忙：app.ts:603 的 never 断言只收掉【switch 漏 case】
 * 那半，收不掉【matchRoute 瀑布漏写一条 return】或【某端点只在契约里、两张表都没接】——
 * 那些漂移 tsc 全绿。
 *
 * 今天真实读数是【干净的完美分区】：95 = 95，老表 21（全非 /api/v1）与新表 74（全 /api/v1）
 * 不相交、拼起来恰好覆盖 IMPLEMENTED 全部 95 条、且没有一条接在 API_ENDPOINTS 之外（幽灵）。
 * 这条守卫的价值不在「今天红」，而在【第一处未来漂移立刻响】：有人把一条 /api/v1 端点加进契约
 * 却忘了在新表 .add、或删了 handler 却留着契约「已实现」那一格、或新表接了个契约没登记的幽灵
 * 端点——任意一格失守，本守卫的对应那一支就红。假绿比假红贵（0007 §4.1），所以判据朝
 * 「主张与接线一致」这格【双向】收紧，缺哪半边都报。
 *
 * 谓词为什么这么取材（别读成更强的东西）：
 *   · 老表用 TypeScript AST（ts.createSourceFile）只收【对象字面量里】名为 endpoint 的
 *     PropertyAssignment（return { kind, endpoint } 那类），天然排除：① matchRoute 内部那段
 *     块状文档注释里复述的 endpoint: "POST /approvals/:interruptId"（注释不是 AST 节点，
 *     正则搜文本会把它误计——本仓 round425 踩过同一个坑）；② Route 联合类型那 21 个
 *     PropertySignature（接口/类型成员用的是分号，不是逗号对象字面量，形状不同）。
 *   · 新表用【METHOD 前缀】正则收 .add("METHOD /path")：router.ts 里 EndpointRouter.add 的
 *     方法【定义】是 add(endpoint: …)（不带引号字面量），正则天然不命中它；而真正登记端点
 *     的调用点一定是 .add("GET /api/v1/…", handler) 这种字符串实参。
 *   · 契约两份数组用【括号配平】提取出 = [ … ] 的数组体（不能拿 indexOf("[") 找第一个左括号：
 *     IMPLEMENTED_ENDPOINTS 带 readonly ApiEndpoint[] 类型注解，其里的 [ ] 会先把括表吃掉，
 *     提出来是 0 条——round426 侦察那版探测器的 IMPLEMENTED:0 假读数就是这么来的）。
 */

import ts from "typescript";

/** 契约主张所在文件与两份数组名。 */
export const CONTRACT_API_FILE = "packages/contracts/src/api.ts";
export const API_ENDPOINTS_NAME = "API_ENDPOINTS";
export const IMPLEMENTED_ENDPOINTS_NAME = "IMPLEMENTED_ENDPOINTS";

/** 服务端老表（手写瀑布 matchRoute）所在文件。 */
export const HUB_APP_FILE = "packages/hub/src/http/app.ts";

/** 服务端新表（DOMAIN_ROUTER 注册器）所在目录。 */
export const HUB_HTTP_DIR = "packages/hub/src/http";

/**
 * 从契约文件里按【括号配平】提出一份 const NAME = [ … ]; 的字符串数组体。
 * 找 NAME 之后第一个 `= [`（跳过 readonly ApiEndpoint[] 这类注解里的 [ ]），再往前配平右括号。
 * 这是本守卫的取材命门：找错左括号 ⇒ 提 0 条 ⇒ 判据在空转（§ 取材自证那支会拦，但根源在这）。
 */
export function extractEndpointArray(
  source: string,
  arrayName: string,
): string[] {
  const anchor = new RegExp("\\bconst\\s+" + arrayName + "\\b").exec(source);
  if (anchor === null) {
    return [];
  }
  const after = source.slice(anchor.index + anchor[0].length);
  const eq = after.indexOf("= [");
  if (eq === -1) {
    return [];
  }
  const open = after.indexOf("[", eq);
  let depth = 0;
  for (let i = open; i < after.length; i += 1) {
    const ch = after[i];
    if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) {
        const body = after.slice(open + 1, i);
        return [...body.matchAll(/["']([^"']+)["']/g)]
          .map((m) => m[1])
          .filter((s): s is string => s !== undefined);
      }
    }
  }
  return [];
}

/** 契约【全集】：API_ENDPOINTS。 */
export function extractAllEndpoints(apiSource: string): string[] {
  return extractEndpointArray(apiSource, API_ENDPOINTS_NAME);
}

/** 契约【主张已实现】：IMPLEMENTED_ENDPOINTS。 */
export function extractClaimedImplemented(apiSource: string): string[] {
  return extractEndpointArray(apiSource, IMPLEMENTED_ENDPOINTS_NAME);
}

/**
 * 服务端【老表】：从 app.ts 采出全部手写瀑布 return { kind, endpoint } 的 endpoint 字面量。
 * 用 AST 收 PropertyAssignment（对象字面量成员，逗号分隔），排除类型成员（PropertySignature，
 * 分号分隔）与文档注释里的复述——三者里只有【运行期 return 的对象字面量】才算真接上了。
 */
export function extractLegacyWiredEndpoints(appSource: string): string[] {
  const sf = ts.createSourceFile(
    HUB_APP_FILE,
    appSource,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const found = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText(sf) === "endpoint" &&
      ts.isStringLiteral(node.initializer)
    ) {
      found.add(node.initializer.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return [...found].sort();
}

/** 端点字面量形状：METHOD + 空格 + 以 / 起头（METHOD 白名单限定，收掉任何非端点字符串实参）。 */
const ENDPOINT_LITERAL =
  /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \/[^\s"'`]*$/;

/**
 * 服务端【新表】：从注册器文件采出全部 .add("METHOD /path", handler) 登记的端点。
 * 只收字符串实参且形如 "METHOD /…" 的——router.ts 里 add( ) 的方法定义（实参是标识符 endpoint）
 * 与任何 set.add 之类的调用都不落在这个形状上，天然排除。
 */
export function extractRegistrarWiredEndpoints(
  httpFiles: readonly { path: string; text: string }[],
): string[] {
  const found = new Set<string>();
  for (const f of httpFiles) {
    for (const m of f.text.matchAll(/\.add\(\s*["'`]([^"'`]+)["'`]/g)) {
      const ep = m[1];
      if (ep !== undefined && ENDPOINT_LITERAL.test(ep)) {
        found.add(ep);
      }
    }
  }
  return [...found].sort();
}

export interface EndpointWiringFacts {
  /** 契约全集：API_ENDPOINTS。 */
  readonly allEndpoints: readonly string[];
  /** 契约主张：IMPLEMENTED_ENDPOINTS（「这些【已实现】」）。 */
  readonly claimed: readonly string[];
  /** 老表：matchRoute 的 endpoint。 */
  readonly legacy: readonly string[];
  /** 新表：DOMAIN_ROUTER 注册器 .add( ) 的 endpoint。 */
  readonly registrar: readonly string[];
}

/** 服务端接线面 = 老表 ∪ 新表。 */
export function wiredEndpoints(
  legacy: readonly string[],
  registrar: readonly string[],
): Set<string> {
  return new Set([...legacy, ...registrar]);
}

/**
 * 判据 ②：老表与新表【不相交】。同一条端点在两张表里都接上，运行时谁赢是瀑布顺序的碰运气，
 * 而顺序这条承重关系在 diff 里看不见（app.ts 头部那条「batch 必须排在 :interruptId 之前」记过）。
 */
export function legacyAndRegistrarDisjoint(
  legacy: readonly string[],
  registrar: readonly string[],
): string[] {
  const reg = new Set(registrar);
  return legacy.filter((ep) => reg.has(ep));
}

/** 判据 ③：契约说【已实现】、但两张表都没接的那批（缺 handler ⇒ 真跑必 501，主张过期）。 */
export function findClaimedButUnwired(facts: EndpointWiringFacts): string[] {
  const wired = wiredEndpoints(facts.legacy, facts.registrar);
  return facts.claimed.filter((ep) => !wired.has(ep)).sort();
}

/** 判据 ④：handler 接了、契约却说【未实现】的那批（被 isImplemented 的 501 分支吞掉，handler 死）。 */
export function findWiredButUnclaimed(facts: EndpointWiringFacts): string[] {
  const claimed = new Set(facts.claimed);
  const wired = wiredEndpoints(facts.legacy, facts.registrar);
  return [...wired].filter((ep) => !claimed.has(ep)).sort();
}

/** 判据 ⑤：接上了、却根本不在契约全集 API_ENDPOINTS 里的那批（幽灵端点，鉴权/契约外）。 */
export function findGhostWired(facts: EndpointWiringFacts): string[] {
  const all = new Set(facts.allEndpoints);
  const wired = wiredEndpoints(facts.legacy, facts.registrar);
  return [...wired].filter((ep) => !all.has(ep)).sort();
}

/**
 * 三源对账的主判据（照 0101/0104/0105 的「先证尺子再读工件」顺序）。返回 "" = 三份登记自洽，
 * 非空 = 人话点名哪一格对不上。五支各守一根线：① 取材非空（尺子没断）、② 两表不相交、
 * ③ 主张⊆接线（缺 handler）、④ 接线⊆主张（被 501 吞）、⑤ 接线⊆全集（幽灵端点）。
 */
export function checkEndpointWiring(facts: EndpointWiringFacts): string {
  // ① 取材自证：四份取材面都得采得出，任一份是 0 ⇒ 取材断了，判据没意义。
  if (facts.allEndpoints.length === 0) {
    return "契约全集 API_ENDPOINTS 一条都没采到（api.ts 换了路径或改名），三源对账的取材断了";
  }
  if (facts.claimed.length === 0) {
    return "契约主张 IMPLEMENTED_ENDPOINTS 一条都没采到（api.ts 那格被删空），主张侧取材断了";
  }
  if (facts.legacy.length === 0) {
    return "老表 matchRoute 一条 endpoint 都没采到（app.ts 结构变了或瀑布被删），老表取材断了";
  }
  if (facts.registrar.length === 0) {
    return "新表 DOMAIN_ROUTER 注册器一条 .add 都没采到（注册器目录变了），新表取材断了";
  }

  // ② 两表不相交：同一端点在两张路由表里都接上 ⇒ 运行时命中哪张是顺序碰运气。
  const overlap = legacyAndRegistrarDisjoint(facts.legacy, facts.registrar);
  if (overlap.length > 0) {
    return (
      "老表与新表同时接了 " +
      overlap.length +
      " 条端点（" +
      overlap.join(" , ") +
      "）⇒ 运行时谁赢是瀑布顺序的碰运气，请让它只落在一张表里"
    );
  }

  // ③ 主张 ⊆ 接线：契约说已实现、两张表却都没接 ⇒ 真跑必 501，主张过期。
  const claimedNotWired = findClaimedButUnwired(facts);
  if (claimedNotWired.length > 0) {
    return (
      "契约 IMPLEMENTED_ENDPOINTS 里有 " +
      claimedNotWired.length +
      " 条【声称已实现】、但老表与新表都没有对应 handler（" +
      claimedNotWired.join(" , ") +
      "）⇒ 真跑会 501「尚未实现」，要么补上 handler，要么把它从 IMPLEMENTED 挪回未实现"
    );
  }

  // ④ 接线 ⊆ 主张：handler 接了、契约却说未实现 ⇒ 被 isImplemented 的 501 分支吞掉，handler 死。
  const wiredNotClaimed = findWiredButUnclaimed(facts);
  if (wiredNotClaimed.length > 0) {
    return (
      "有 " +
      wiredNotClaimed.length +
      " 条端点【两张路由表接了 handler】、却不在 IMPLEMENTED_ENDPOINTS 里（" +
      wiredNotClaimed.join(" , ") +
      "）⇒ 会被 501 分支挡在 handler 前面，handler 永远跑不到；把它登记进 IMPLEMENTED"
    );
  }

  // ⑤ 接线 ⊆ 全集：接了个契约根本没登记的端点（幽灵），鉴权/契约都对不上。
  const ghosts = findGhostWired(facts);
  if (ghosts.length > 0) {
    return (
      "有 " +
      ghosts.length +
      " 条端点【路由表接了 handler】、却连 API_ENDPOINTS 全集里都没有（" +
      ghosts.join(" , ") +
      "）⇒ 契约外幽灵端点，先补进 API_ENDPOINTS（与 IMPLEMENTED）再谈接线"
    );
  }

  return "";
}
