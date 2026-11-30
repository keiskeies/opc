/**
 * 「`var(--x)` 被消费 ⟺ 某处真声明了 `--x`」这条【CSS 自定义属性承重】守卫（round428，0108）——
 * 开的是【样式符号面】这片此前没被探过的取材面：死指针一族（0094 DOM id / 0095 类名 /
 * 0096 data-属性 / 0100 图标符号 / 0101 事件 kind）量过 HTML/JS 的每一类名字配对，唯独
 * CSS 变量这道名字从没被对过账。
 *
 * 承重关系从哪来（浏览器兜不了底的根因）：
 *   未分层手写 CSS 是本站唯一渲染真相（tw.css 产物 149B、theme 层空转），组件消费
 *   token 全靠 `var(--x)` 逐处手打。消费一个没声明的 `--x` 时浏览器【不报任何错】：
 *   声明整条按「无效」丢弃——`width: var(--gone)` 让盒子退回 auto，`color: var(--gone)`
 *   直接不画。症状是像素级的【静默变形】，与 0107 的 `params.id ?? ""` 同族：
 *   拼错的那一下不炸、不红、不进控制台，只让某一枚控件在别人眼里长得不对。
 *   本站没有 CSS 类型系统、没有 bundler 会替你查 var（Tailwind 只编译自己那份输入），
 *   tsc 更看不见 .css——这条真空只有对账守卫能拦。
 *
 * 为什么这条轴【不是】已收口那一族的重演：
 *   · 0094/0095/0096/0100 对的是【HTML 符号】（id/类名/data 属性/图标）的「写了没人用 /
 *     用了没人写」；本条对的是【CSS 符号】，语料面零重叠。
 *   · color-scale / space-scale / compact-scale / renderer-criteria 钉的是 token 的
 *     【值与落点纪律】（对比度、折档、琥珀落点），全部预设 token 存在；本条钉的是
 *     token 的【存在性配对】，四支判据没有一条读颜色值或几何值。两轴对同一枚 token
 *     各判各的维度，取材在 `--x` 这个符号上重叠、判据面零重叠（与 0106/0107 同一分法）。
 *   · tailwind-wiring A 已经钉了 tw-input.css @theme 右侧引用的 token 在 :root 存在——
 *     那是【编译期桥】那半张脸，本守卫刻意【不重复判】它（tw RHS 从 B 取材面摘出），
 *     只在 A 臂把「tw 消费」当豁免输入：桥接 token 不是死声明。
 *
 * 谓词为什么这么取材（别读成更强的东西）：
 *   · 运行时面 = group.css + admin.css + theme.css 的 var() 消费（先洗块注释，
 *     注释里的 `var(--x)` 不是消费——round425/426 同坑，本仓 CSS 注释爱复述 token 名，
 *     实测不洗会采出 3 条假阳）+ group.html 内联 style + 4 份非 vendor 前端 JS
 *     （app.js 真有 2 处 `style.color = "var(--green)"` 形状的运行时消费）。
 *   · 声明面 = 同三份 CSS 的 `--x:`（:root 全局 / .admin-root 局部 / html[data-theme]
 *     暗面 / @media 内）。tw-input.css 的 @theme 声明【不进】运行时声明面——@theme
 *     token 编译进 tw 工具类，运行时 :root 里根本没有它们（tw.css 实测 149B
 *     空 theme 层；守卫 ① 装了哨兵：哪天产物开始发射 --token，判据先红要求重钉）。
 *   · `var(--x, 兜底)` 带兜底的消费【不进 B】——没声明时兜底生效，不是静默变形。
 *     实测今天整树兜底写法 0 处，这条豁免是留给未来的正确形状，不是掩盖今天的洞。
 *   · 作用域臂只在【CSS 使用点】判：JS/HTML 发射的字符串最终挂在 .admin-root 里还是
 *     三栏里，静态上由挂载点决定、判不了——判不了就不装判得了（0107 forwardsParams
 *     同款显式盲区），JS/HTML 面只进 B 与 A 的消费计数，不进作用域判据。
 *   · 暗面 parity 判「暗面重定义浅色面没有的 token」：group.css 暗块头的注释明写
 *     「只重定义值，不新增/删」——这条散文承诺此前无人对账，本条把它变成判据。
 *
 * 今天真实读数（round428 探针 .workbuddy/round428-scout/ 四发锁数）：运行时 token 139 枚
 * ＝ :root 129 + admin 局部独有 10，逐枚有声明、逐枚被消费（双零：B=0、A=0）；
 * @media 独有声明 3 枚全在媒体查询内消费（B-scope=0）；暗面重定义 82 枚、孤儿 0；
 * 局部独有 10 枚在 .admin-root 外消费 0 处。这条守卫的价值和 0107 同构：不在「今天红」，
 * 在【第一处未来漂移立刻响】——新写一条 `var(--newName)` 忘了声明、把 admin 局部 token
 * 拿到三栏用、或暗块里顺手「重定义」一枚浅色根本没有的名字，三向各响在对应的支上。
 */

/** 运行时消费的三份手写 CSS（与 color-scale/space-scale 同一取材边界）。 */
export const RUNTIME_CSS = [
  "packages/web/public/group.css",
  "packages/web/public/admin.css",
  "packages/web/public/theme.css",
] as const;

/** 非 vendor 的前端 JS 与 HTML（var() 可出现在内联 style / 模板串里）。 */
export const RUNTIME_JS_HTML = [
  "packages/web/public/app.js",
  "packages/web/public/group.js",
  "packages/web/public/markdown.js",
  "packages/web/public/theme.js",
  "packages/web/public/group.html",
] as const;

/** Tailwind 源输入：它的 @theme 声明计入声明面，其右侧消费【不算】运行时消费。 */
export const TW_INPUT = "packages/web/styles/tw-input.css";

/** 编译产物哨兵路径：theme 层若开始发射 --token，声明面须人工重钉（判据 ① 红）。 */
export const TW_OUT = "packages/web/public/tw.css";

/** 一条 `--x:` 声明的声明域。 */
export type VarScope =
  /** :root / html / * 上的全局声明。 */
  | "global"
  /** 选择器含 .admin-root 且非暗面：管理视图局部。 */
  | "admin-local"
  /** html[data-theme="dark"] 且含 .admin-root。 */
  | "dark-admin"
  /** html[data-theme="dark"]（三栏暗面）。 */
  | "dark"
  /** @media/@supports 块内——只在断点命中时存在。 */
  | "media";

/** 一条声明事实。 */
export interface VarDecl {
  readonly file: string;
  readonly token: string;
  readonly line: number;
  readonly scope: VarScope;
}

/** 一次 var() 消费事实。 */
export interface VarUse {
  readonly file: string;
  readonly token: string;
  readonly line: number;
  /** 最近的【顶层块】选择器含 .admin-root（CSS 使用点才有意义）。 */
  readonly inAdminScope: boolean;
  /** 在 @media/@supports 顶层块内。 */
  readonly inMedia: boolean;
  /** 写了兜底 `var(--x, …)`。 */
  readonly hasFallback: boolean;
  /** 出现在 JS/HTML 面（作用域臂对它失明）。 */
  readonly fromJsHtml: boolean;
}

/** 洗 CSS 块注释但保行数（注释里的 var/声明都不是事实——round425/426 同坑）。 */
export function stripCssComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//gu, (m) => m.replace(/[^\n]/gu, " "));
}

/** 按【顶层块】切 CSS：返回 {prelude, body, bodyStartLine}，花括号配平只数顶层。 */
export interface TopBlock {
  readonly prelude: string;
  readonly body: string;
  readonly bodyStartLine: number;
}
export function splitTopLevelBlocks(src: string): TopBlock[] {
  const blocks: TopBlock[] = [];
  let i = 0;
  let preludeStart = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "{") {
      const prelude = src.slice(preludeStart, i).trim();
      let depth = 1;
      const bodyStart = i + 1;
      let j = i + 1;
      while (j < src.length && depth > 0) {
        if (src[j] === "{") depth++;
        else if (src[j] === "}") depth--;
        j++;
      }
      blocks.push({
        prelude,
        body: src.slice(bodyStart, Math.max(bodyStart, j - 1)),
        bodyStartLine: src.slice(0, bodyStart).split("\n").length,
      });
      i = j;
      preludeStart = j;
      continue;
    }
    i++;
  }
  return blocks;
}

/** 顶层块 prelude → 声明域。 */
function classifyPrelude(prelude: string): VarScope {
  const dark = prelude.includes('data-theme="dark"');
  const admin = prelude.includes(".admin-root");
  if (/^\s*@(media|supports)/u.test(prelude)) return "media";
  if (dark && admin) return "dark-admin";
  if (dark) return "dark";
  if (admin) return "admin-local";
  return "global";
}

const DECL_RE = /(^|[;{}\s])(--[A-Za-z0-9_-]+)\s*:/gu;
const USE_RE = /var\(\s*(--[A-Za-z0-9_-]+)(\s*,)?/gu;

/** 从一份 CSS 文本采声明事实（已洗注释的文本 + 文件坐标）。 */
export function extractVarDecls(srcStripped: string, file: string): VarDecl[] {
  const out: VarDecl[] = [];
  for (const b of splitTopLevelBlocks(srcStripped)) {
    const scope = classifyPrelude(b.prelude);
    for (const m of b.body.matchAll(DECL_RE)) {
      const token = m[2];
      if (token === undefined) continue;
      const pos = (m.index ?? 0) + m[0].indexOf(token);
      const line =
        b.bodyStartLine + b.body.slice(0, pos).split("\n").length - 1;
      out.push({ file, token, line, scope });
    }
  }
  return out;
}

/** 从一份 CSS 文本采 var() 消费事实（带顶层作用域）。 */
export function extractVarUses(srcStripped: string, file: string): VarUse[] {
  const out: VarUse[] = [];
  for (const b of splitTopLevelBlocks(srcStripped)) {
    const scope = classifyPrelude(b.prelude);
    for (const m of b.body.matchAll(USE_RE)) {
      const token = m[1];
      if (token === undefined) continue;
      const line =
        b.bodyStartLine + b.body.slice(0, m.index ?? 0).split("\n").length - 1;
      out.push({
        file,
        token,
        line,
        inAdminScope: b.prelude.includes(".admin-root"),
        inMedia: scope === "media",
        hasFallback: m[2] !== undefined,
        fromJsHtml: false,
      });
    }
  }
  return out;
}

/** 从 JS/HTML 文本采 var() 消费（整文件、无顶层块；JS 面须先洗 // 整行注释）。 */
export function extractVarUsesJsHtml(src: string, file: string): VarUse[] {
  const cleaned = src.replace(/^\s*\/\/[^\n]*$/gmu, "");
  const out: VarUse[] = [];
  for (const m of cleaned.matchAll(USE_RE)) {
    const token = m[1];
    if (token === undefined) continue;
    out.push({
      file,
      token,
      line: cleaned.slice(0, m.index ?? 0).split("\n").length,
      inAdminScope: false,
      inMedia: false,
      hasFallback: m[2] !== undefined,
      fromJsHtml: true,
    });
  }
  return out;
}

/**
 * 【A 名单】：全局声明却运行时零消费、tw 也不消费的 token —— 经核实属有意保留才进名单。
 * 今天 0 条 ⇒ 名单空。判据对它双向：命中必须在名单；名单条目重新被消费 ⇒ 名单过期红。
 */
export const INTENTIONAL_UNUSED_VAR_ROSTER: readonly {
  readonly token: string;
  readonly reason: string;
}[] = [];

/** 判据 ②：消费了任何声明面都不存在的 token ⇒ 该条声明按无效丢弃、像素静默变形。 */
export function findUndeclaredUses(
  uses: readonly VarUse[],
  declaredTokens: ReadonlySet<string>,
): string[] {
  const hits: string[] = [];
  for (const u of uses) {
    if (u.hasFallback) continue; // 有兜底不是静默变形，是显式兜底。
    if (!declaredTokens.has(u.token)) {
      hits.push(`${u.file}:${u.line} var(${u.token})`);
    }
  }
  return hits.sort();
}

/** 判据 ③：作用域臂。两处形状——
 *  a) .admin-root 局部独有的 token 被【局部外】的 CSS 使用点消费 ⇒ 三栏拿不到它；
 *  b) token 的全部声明都在 @media/@supports 块内、却被【块外】消费 ⇒ 断点外拿不到它。 */
export function findScopeViolations(
  uses: readonly VarUse[],
  decls: readonly VarDecl[],
): string[] {
  const globalish = new Set(
    decls
      .filter(
        (d) =>
          d.scope === "global" || d.scope === "dark" || d.scope === "media",
      )
      .map((d) => d.token),
  );
  const mediaOnly = new Set(
    [...new Set(decls.map((d) => d.token))].filter((t) =>
      decls.every((d) => d.token !== t || d.scope === "media"),
    ),
  );
  const hits: string[] = [];
  for (const u of uses) {
    if (u.fromJsHtml) continue; // JS/HTML 挂载点静态判不了，不装判得了。
    if (u.hasFallback) continue;
    if (mediaOnly.has(u.token) && !u.inMedia) {
      hits.push(`${u.file}:${u.line} var(${u.token})（只在 @media 里声明）`);
    } else if (!globalish.has(u.token) && !u.inAdminScope) {
      hits.push(`${u.file}:${u.line} var(${u.token})（admin 局部独有）`);
    }
  }
  return hits.sort();
}

/** 判据 ④：暗面（含暗 admin）重定义了浅色声明面没有的 token ⇒ 违反「只重定义值」契约。 */
export function findDarkOnlyTokens(decls: readonly VarDecl[]): string[] {
  const light = new Set(
    decls
      .filter((d) => d.scope === "global" || d.scope === "admin-local")
      .map((d) => d.token),
  );
  const darkOnly = new Set<string>();
  for (const d of decls) {
    if (d.scope !== "dark" && d.scope !== "dark-admin") continue;
    if (!light.has(d.token)) darkOnly.add(`${d.file}:${d.line} ${d.token}`);
  }
  return [...darkOnly].sort();
}

/**
 * 判据 ⑤：全局声明、运行时（CSS+HTML+JS）零消费、tw-input 右侧也不消费 ⇒ 死 token，
 * 除非在名单带原因。twRhsTokens 是豁免输入（编译期桥），不是本守卫的消费面。
 */
export function findDeclaredButNeverUsed(
  decls: readonly VarDecl[],
  uses: readonly VarUse[],
  twRhsTokens: ReadonlySet<string>,
): string[] {
  const consumed = new Set(uses.map((u) => u.token));
  const hit = new Set<string>();
  for (const d of decls) {
    if (d.scope !== "global") continue;
    if (consumed.has(d.token) || twRhsTokens.has(d.token)) continue;
    hit.add(`${d.file} ${d.token}`);
  }
  return [...hit].sort();
}

/** 判据 ⑤b：名单条目重新被消费（或压根不是全局声明）⇒ 名单过期。 */
export function findStaleRoster(
  decls: readonly VarDecl[],
  uses: readonly VarUse[],
  roster: readonly { readonly token: string }[] = INTENTIONAL_UNUSED_VAR_ROSTER,
): string[] {
  const consumed = new Set(uses.map((u) => u.token));
  const globalTokens = new Set(
    decls.filter((d) => d.scope === "global").map((d) => d.token),
  );
  const stale: string[] = [];
  for (const r of roster) {
    if (!globalTokens.has(r.token)) {
      stale.push(`${r.token}（已不是全局声明）`);
    } else if (consumed.has(r.token)) {
      stale.push(`${r.token}（已被消费，名单该撤）`);
    }
  }
  return stale;
}

/**
 * 主判据。返回 "" = 配对闭合；非空 = 点名哪根线失守。
 * 五支：① 取材自证 + 产物哨兵、② 消费⊆声明（硬线无豁免）、③ 作用域、
 * ④ 暗面 parity（硬线）、⑤ 死 token 名单线 + ⑤b 双向。
 */
export function checkCssVarPairing(input: {
  readonly uses: readonly VarUse[];
  readonly decls: readonly VarDecl[];
  readonly twRhsTokens: ReadonlySet<string>;
  readonly twOutSrc: string;
  readonly roster?: readonly {
    readonly token: string;
    readonly reason: string;
  }[];
}): string {
  const roster = input.roster ?? INTENTIONAL_UNUSED_VAR_ROSTER;
  // ① 取材自证：任一面空转就判「取材断了」，不许退回全绿。
  if (input.decls.length === 0) {
    return "一份 CSS 声明都没采到（文件改名/结构变了？），CSS 变量守卫的声明取材断了";
  }
  if (input.uses.length === 0) {
    return "运行时面一个 var() 消费都没采到（消费全进了未扫描的文件？），CSS 变量守卫的消费取材断了";
  }
  if (/--[A-Za-z0-9_-]+\s*:/.test(extractThemeLayer(input.twOutSrc))) {
    return "tw.css 产物的 theme 层开始发射 --token —— 运行时声明面变了，本守卫的声明面边界须人工重钉后再放行";
  }

  const declaredTokens = new Set([
    ...input.decls.map((d) => d.token),
    ...input.twRhsTokens, // tw RHS 引用的 token 也是真声明（:root 里就有）。
  ]);

  // ② 消费 ⊆ 声明：未声明 ⇒ 整条声明按无效丢弃，像素静默变形，无豁免。
  const rogue = findUndeclaredUses(input.uses, declaredTokens);
  if (rogue.length > 0) {
    return (
      "有 " +
      rogue.length +
      " 处 var() 消费的 token 在任何声明面都不存在（" +
      rogue.join(" ; ") +
      "）⇒ 那条声明按无效丢弃、控件静默变形；要么补声明，要么改读真有的 token"
    );
  }

  // ③ 作用域：局部/@media 独有的 token 只许在拿得到它的作用域里被 CSS 消费。
  const scope = findScopeViolations(input.uses, input.decls);
  if (scope.length > 0) {
    return (
      "有 " +
      scope.length +
      " 处 CSS 在其声明作用域【外】消费了局部独有或仅 @media 声明的 token（" +
      scope.join(" ; ") +
      "）⇒ 该作用域外拿不到它，声明按无效丢弃"
    );
  }

  // ④ 暗面 parity：暗块只重定义值，不新增浅色面没有的名字。
  const darkBad = findDarkOnlyTokens(input.decls);
  if (darkBad.length > 0) {
    return (
      "暗面块里出现了浅色声明面【不存在】的 token（" +
      darkBad.join(" ; ") +
      "）⇒ 违反「只重定义值，不新增/删」；浅色侧要么补声明，要么撤掉这条暗面定义"
    );
  }

  // ⑤ 死 token：全局声明却运行时零消费且 tw 不消费 ⇒ 必须进名单带原因。
  const dead = findDeclaredButNeverUsed(
    input.decls,
    input.uses,
    input.twRhsTokens,
  );
  const rostered = new Set(roster.map((r) => r.token));
  const unrostered = dead.filter((line) => {
    const t = line.split(" ")[1] ?? line;
    return !rostered.has(t);
  });
  if (unrostered.length > 0) {
    return (
      "有 " +
      unrostered.length +
      " 枚全局 token 零消费且 tw 也不消费（" +
      unrostered.join(" ; ") +
      "）⇒ 死声明该删；确要保留就进 INTENTIONAL_UNUSED_VAR_ROSTER 写清原因"
    );
  }

  // ⑤b 名单双向：名单条目重新被消费/不再是全局声明 ⇒ 名单过期。
  const stale = findStaleRoster(input.decls, input.uses, roster);
  if (stale.length > 0) {
    return (
      "名单里有 " +
      stale.length +
      " 条已过期（" +
      stale.join(" ; ") +
      "）⇒ 要么它已被消费，要么声明已没了，把名单条目撤掉"
    );
  }

  return "";
}

/** 抽 tw.css 的 @theme 层内容（哨兵只查这一层，工具类层里的 --tw-* 内部变量不算运行时 token 声明）。 */
export function extractThemeLayer(twSrc: string): string {
  const m = /@layer theme\{([\s\S]*?)\}\s*(@layer|$)/u.exec(twSrc);
  return m?.[1] ?? "";
}
