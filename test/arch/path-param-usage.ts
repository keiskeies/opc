/**
 * 「端点模板声明的 :param ⟺ 注册它的 handler 真的读这个名字」这条【路径参数承重】守卫（round427，0107）——
 * 开的是【新表 .add 的 params 语义】这片此前没被探过的取材面。
 *
 * 承重关系从哪来（编译器帮不上忙的根因）：
 *   packages/contracts/src/api.ts:316 起 ENDPOINT_PATTERNS = API_ENDPOINTS.map(...)，
 *   matchContractEndpoint（api.ts:333）命中一条模板时，把模板里以 : 起头的段拼成
 *   params: Record<string, string>，键恰是那些 : 后面的名字（api.ts:362 的
 *   `params[seg.slice(1)] = got`）。handler 从 EndpointRouter.handle（router.ts:37-51）拿到的
 *   就是这个 params。于是对一个 handler 来说：
 *     · 它读 params.foo，而它注册用的模板里没有 :foo ⇒ 运行期 params.foo 恒 undefined
 *       ⇒ 配 `?? ""` 的写法静默变成空串 ⇒ 拿空 id 去查库 ⇒ 取到错的资源、却 200 返回。
 *       【这条是硬线，不给豁免。】
 *     · 它的模板写了 :id，handler 里 params 一次都没整份转发出去、也没有任何一处读 id
 *       ⇒ 这个 id 被结构上证明【从未到达 handler】。若确有意图（路径 id 是 REST 装饰，
 *       关系由 body 决定），就进名单登记；若没人解释 ⇒ 是漏读。
 *       【这条是名单线，且双向：名单里那条一旦开始读 params 也要红——名单过期同样是漂移。】
 *
 * 为什么这条轴【不是】已收口那一族的重演：0106 管的是「契约说已实现 ⟺ 两张路由表接了 handler」
 * （端点这一格有没有接上），本条管的是【接上之后模板的 :param 与 handler 读法对不对得上】——
 * 0106 对同一端点的 handler 内部不作断言，两轴正交、取材面互不重叠。0080/0092 管的是
 * query/body 参数消费，走 zod schema（.strict() 会把拼错的键报成 422，拼错会响）；
 * 路径参数不经过 zod，拼错是静默 undefined，这条真空只有本守卫能拦。
 *
 * 谓词为什么这么取材（别读成更强的东西）：
 *   · 只扫【新表】6 个注册器目录下平铺的 .ts。老表（app.ts 的 matchRoute）用 segs 手工下标
 *     解到 Route 联合字段（{kind, endpoint, id}），根本不是 params 对象——配对关系不同，
 *     与 0106 一样按路由表分家；这条只管新表。
 *   · handler 一律是 .add("…", handler) 的第二个实参【节点内】扫描，不追进具名函数体：
 *     14 条把 params 整份转给命名 *Route 函数的（如 backlogId(params) 那类），本守卫
 *     判不了，也【不装判得了】——整份转发是「原样交给下游」，静态上没有任何键选择可看。
 *     所以 A 臂要求 params 在 handler 节内【从未整份转发出去】才能下 discarded 判语，
 *     opaque 的那些不红。B 臂反过来：只要 handler 里出现了 params.NAME，那一次属性读就在
 *     本节内可证，与转发与否无关。
 *   · 用 TypeScript AST 而不是正则（round425/426 同一坑）：正则收不到跨行解构的边界，
 *     也会把注释里的 .add( 误计成调用点；AST 里注释不是节点，天然排除。一条真接线必须
 *     同时带【端点字面量 + handler】两个实参——router.ts 里 add( ) 的方法定义（实参是
 *     标识符）与 Set.add("…") 那种单实参调用都不落进读数。
 *   · 只认 params 作为【属性读基座】（params.NAME）与【整份转发】两种用法。实测 75 个
 *     handler 里 params["…"] 元素访问、params 嵌套解构、...params 展开均为 0 处——
 *     若将来出现（比如有人 params[idKey]），会被整份转发那条归类挡住而不误判 B，
 *     但会脱离 discarded 判定（正确：动态键静态读不出来）。
 *   · B 只比对 handler 自己那条模板的 declared，不做跨端点合并：router.ts 的 add( ) 按端点
 *     字面量做键（router.ts:13 的 Map<ApiEndpoint, RouteHandler>），params 的形状由那一条模板
 *     决定，跨端点取并集会凭空造出一个不存在的对象。
 *   · A 的名单按【端点字面量】认，端点字符串在 router.ts 是唯一的 Map 键，重复登记会当场抛；
 *     名单条目若与任何真实端点对不上 ⇒ 判「名单过期」。
 *
 * 今天真实读数：新表 75 条 .add，47 条模板带 :param；B 硬线命中 0 条；A 精确判据命中 1 条
 * （social.ts 的 open-private）——已核实为有意：handler 签名是 ({ deps, req })，
 * 关系由 body 的 member_a/member_b（openPrivateRequestSchema，strict）决定，路径 :id 是
 * REST 装饰，前端实发的是 /conversations/private/open-private。它进名单带原因。
 * 这条守卫的价值不在「今天红」，在【第一处未来漂移立刻响】：有人新接一条带 :param 的端点
 * 却读错名字（`params.useId` vs `:userId`），或把名单里那条的 id 真接上却不撤名单——
 * 两向各响在对应的支上。假绿比假红贵（0007 §4.1），所以判据朝【读的名字 ⊆ 声明的名字】
 * 这格单向收紧（读多出来必红，无豁免），名单那格双向收紧。
 */

import ts from "typescript";

/** 新表注册器所在目录（平铺一层，与 0106 同一取材边界）。 */
export const HUB_HTTP_DIR = "packages/hub/src/http";

/** 一条 .add( ) 调用点的静态事实。 */
export interface ParamUsageFact {
  /** 端点字面量（router.ts 的 Map 键）。 */
  readonly endpoint: string;
  /** 所在文件相对仓库根的路径（只用于报错点名）。 */
  readonly file: string;
  /** 模板里声明的 :param 名（按出现顺序）。 */
  readonly declared: readonly string[];
  /** handler 节内通过 params.NAME 读到的名字（去重）。 */
  readonly readNames: readonly string[];
  /** handler 节内 params 是否作为「既非属性读基座、也非解构声明」的独立标识符出现过
   *  （整份转发的形状）——true ⇒ 静态判不了它到底读了什么。 */
  readonly forwardsParams: boolean;
}

/** 收集 handler 子树里对 params 的用法：属性读的名字集合 + 是否存在整份转发。 */
function collectParamsUsage(handler: ts.Node): {
  readNames: string[];
  forwardsParams: boolean;
} {
  const read = new Set<string>();
  let forwards = false;
  const walk = (n: ts.Node): void => {
    if (ts.isIdentifier(n) && n.text === "params") {
      const p = n.parent;
      const isPropBase = ts.isPropertyAccessExpression(p) && p.expression === n;
      // 形参里的 params 是个 BindingElement（({ deps, req, params }) => …）——声明而非使用。
      const isDeclaration = p !== undefined && ts.isBindingElement(p);
      // 属性名位（{ params: 1 } 的冒号右边）不是对 params 变量的用法。
      const isMemberName = p !== undefined && ts.isPropertyName(p);
      if (!isPropBase && !isDeclaration && !isMemberName) forwards = true;
    }
    if (ts.isPropertyAccessExpression(n)) {
      const base = n.expression;
      if (ts.isIdentifier(base) && base.text === "params")
        read.add(n.name.text);
    }
    ts.forEachChild(n, walk);
  };
  walk(handler);
  return { readNames: [...read], forwardsParams: forwards };
}

/**
 * 从一个注册器源文件里采出全部 .add("METHOD /path", handler) 的 params 用法事实。
 * 用 AST 而不是正则：router.ts 里 EndpointRouter.add 的【方法定义】参数是标识符，
 * 而注释里复述的 .add( 不是节点——两者都不该进读数（round425/426 同坑）。
 */
export function extractParamUsage(
  source: string,
  fileName: string,
): ParamUsageFact[] {
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const facts: ParamUsageFact[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "add"
    ) {
      const first = node.arguments[0];
      const second = node.arguments[1];
      if (
        first !== undefined &&
        second !== undefined &&
        ts.isStringLiteral(first)
      ) {
        const endpoint = first.text;
        const { readNames, forwardsParams } = collectParamsUsage(second);
        facts.push({
          endpoint,
          file: fileName,
          declared: [...endpoint.matchAll(/:([A-Za-z_][A-Za-z0-9_]*)/g)].map(
            (m) => m[1] ?? "",
          ),
          readNames,
          forwardsParams,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return facts;
}

/**
 * 【A 名单】：模板声明了 :param、handler 静态可证【不读】、但经核实属有意的端点。
 * 一条一格，各自带原因。判据对它双向：命中 ⇒ 必须在名单；名单条目开始读 params ⇒ 红。
 */
export const INTENTIONAL_DEAD_PARAM_ROSTER: readonly {
  readonly endpoint: string;
  readonly reason: string;
}[] = [
  {
    endpoint: "POST /api/v1/conversations/:id/open-private",
    reason:
      "handler 签名是 ({ deps, req })，私聊双方由 body 的 member_a/member_b" +
      "（openPrivateRequestSchema，strict）决定；路径上的 :id 是 REST 装饰，" +
      "前端实发 /conversations/private/open-private。",
  },
];

/** 判据 ②：handler 读了模板没声明的参数名 ⇒ 运行期恒 undefined ⇒ `?? ""` 恒空串。 */
export function findReadsOutsideDeclared(
  facts: readonly ParamUsageFact[],
): string[] {
  const hits: string[] = [];
  for (const f of facts) {
    for (const name of f.readNames) {
      if (!f.declared.includes(name)) {
        hits.push(`${f.file} :: ${f.endpoint} 读 params.${name}`);
      }
    }
  }
  return hits.sort();
}

/**
 * 判据 ③：模板声明了 :param、handler 里 params 从未整份转发、却一次都没读这个名字
 * ⇒ 那个 id 结构上不可能到达 handler ⇒ 静默丢弃。
 */
export function findDeclaredButNeverRead(
  facts: readonly ParamUsageFact[],
): string[] {
  const hits: string[] = [];
  for (const f of facts) {
    if (f.declared.length === 0) continue;
    const discarded = f.declared.filter((d) => !f.readNames.includes(d));
    if (discarded.length === 0) continue;
    if (f.forwardsParams) continue; // 整份转发给下游，静态判不了，不装判得了。
    hits.push(`${f.file} :: ${f.endpoint} 声明 :${discarded.join(" ,:")}`);
  }
  return hits.sort();
}

/** 判据 ③ 的反向半边：名单里的端点不再命中 A ⇒ 它已经在读 params 了（或端点被改名/删除），名单过期。 */
export function findStaleRoster(
  facts: readonly ParamUsageFact[],
  roster: readonly {
    readonly endpoint: string;
  }[] = INTENTIONAL_DEAD_PARAM_ROSTER,
): string[] {
  const aHitEndpoints = new Set(
    findDeclaredButNeverRead(facts).map(
      (line) => line.split(" :: ")[1]?.split(" 声明 ")[0] ?? line,
    ),
  );
  const allEndpoints = new Set(facts.map((f) => f.endpoint));
  const stale: string[] = [];
  for (const r of roster) {
    if (!allEndpoints.has(r.endpoint)) {
      stale.push(`${r.endpoint}（端点已不在新表里）`);
    } else if (!aHitEndpoints.has(r.endpoint)) {
      stale.push(`${r.endpoint}（handler 已在读 params，名单该撤）`);
    }
  }
  return stale;
}

/**
 * 主判据（照 0106 的「先证尺子再读工件」）。返回 "" = 一致，非空 = 点名哪一根线失守。
 * 四支：① 取材非空（尺子没断）、② 读的名字 ⊆ 声明的名字（硬线，无豁免）、
 * ③ 声明却不读的必须都在名单（名单线）、③b 名单不许过期（双向）。
 */
export function checkPathParamUsage(
  facts: readonly ParamUsageFact[],
  roster: readonly {
    readonly endpoint: string;
  }[] = INTENTIONAL_DEAD_PARAM_ROSTER,
): string {
  // ① 取材自证：一条 .add 都没采到 ⇒ 目录/结构变了，判据在空转，不许退回全绿。
  if (facts.length === 0) {
    return "新表 .add 一条都没采到（注册器目录或调用形状变了），路径参数守卫的取材断了";
  }
  if (!facts.some((f) => f.declared.length > 0)) {
    return "新表没有任何一条端点模板带 :param（契约模板全被改成静态路径？）——带参数的接线面取材断了";
  }

  // ② 读的名字 ⊆ 声明的名字：多出来的名字运行期恒 undefined ⇒ 静默空串查错资源。
  const rogue = findReadsOutsideDeclared(facts);
  if (rogue.length > 0) {
    return (
      "有 " +
      rogue.length +
      " 处 handler 读了端点模板里【没有】的路径参数（" +
      rogue.join(" ; ") +
      '）⇒ 运行期那个键恒 undefined，配 ?? "" 会静默拿空串去查库；' +
      "要么模板补上 :" +
      (rogue[0]?.split(" params.")[1] ?? "?") +
      "，要么 handler 改读模板里真有的名字"
    );
  }

  // ③ 声明却不读：静态可证那个 id 到不了 handler ⇒ 必须逐条在名单里带原因登记。
  const dead = findDeclaredButNeverRead(facts);
  const rostered = new Set(roster.map((r) => r.endpoint));
  const unrostered = dead.filter((line) => {
    const ep = line.split(" :: ")[1]?.split(" 声明 ")[0] ?? line;
    return !rostered.has(ep);
  });
  if (unrostered.length > 0) {
    return (
      "有 " +
      unrostered.length +
      " 条端点模板声明了 :param、handler 却没读且没整份转发 params（" +
      unrostered.join(" ; ") +
      "）⇒ 那个 id 结构上到不了 handler，是漏读还是有意？有意就进 INTENTIONAL_DEAD_PARAM_ROSTER 写清原因"
    );
  }

  // ③b 名单双向：名单里的端点若已在读 params（或端点没了），名单过期同样是漂移。
  const stale = findStaleRoster(facts, roster);
  if (stale.length > 0) {
    return (
      "名单里有 " +
      stale.length +
      " 条已过期（" +
      stale.join(" ; ") +
      "）⇒ 要么端点没了，要么 handler 已在读路径参数，把名单条目撤掉"
    );
  }

  return "";
}
