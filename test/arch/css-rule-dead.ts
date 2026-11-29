/**
 * 手写 CSS 死规则守卫（round417，0097）—— 0095 的镜像。
 *
 * 0095 守的是「JS 往元素上写一个类名，却没有任何 CSS 规则选它」；这一发反过来：
 * 「某条手写 CSS 规则选了一个类名 `.x`，却没有任何代码会真的产生这个类」——
 * 选择器永远匹配不到节点，规则是死字节。
 *
 * 判据（刻意只建模本仓真实的配平关系，别读成更强的东西）：
 *   · 取材面（要证伪的选择器）＝ 4 份顶层手写 CSS（group/admin/theme/tw）。
 *     vendor CSS（quill / xspreadsheet）不进取材面——它们是第三方规则，不是我们写的。
 *   · 生产者语料＝ packages 下全部源码（js/ts/tsx/html/mjs，含 vendor 目录，不含
 *     node_modules 与 dist）：只要某个类名的【裸 token】作为子串出现在这份语料里，
 *     就认为它活着。
 *
 * 为什么用「子串」而不是「词边界精确匹配」：这一发判的是【规则会不会匹配到节点】，
 * 而类名的产生方式五花八门——静态字面（`class: "conversation-item"`）、插值
 * （`class: \`member-row${selected ? " selected" : ""}\`` 里的 `selected`）、拼接、
 * 甚至 vendor 的类。子串判据朝「活着」的方向多判（保守）：宁可放过一条真死规则，
 * 也不许把一条活规则误判成死（假红＝本仓反复栽的那族）。词边界精确匹配朝反方向
 * 多判「死」，会漏掉所有插值/拼接产生出来的类 ⇒ 假红一大片。所以这里用子串。
 *
 * 唯一需要具名保留的族：`kind-`。它由 `kind-${doc.kind}`（group.js:5064）插值产生，
 * 字面 token（`kind-markdown` 等）在源码里【不会出现】，子串判据会误判成死。故按
 * 前缀具名保留（照 0096 DATA_ATTR_EXEMPT 的具名惯例）：`kind-` 这一族是活的，闭集
 * 由 DOC_KINDS（contracts/src/document.ts:10）决定。保留条目是登记表，不是垃圾桶——
 * 只认 `kind-` 这一条，新增别的插值族要另加一条并写明由谁产生。
 */

export interface CssRule {
  readonly file: string;
  readonly line: number;
  readonly cls: string;
}

export interface ClassSourceFile {
  readonly path: string;
  readonly text: string;
}

/**
 * 具名保留的「计算类族」：类名前缀 → 产生它的机制（写清楚，别留成无主豁免）。
 * 今天只有一条：`kind-`。
 */
export const COMPUTED_CLASS_RESERVATION: ReadonlyMap<string, string> = new Map([
  [
    "kind-",
    "kind- 前缀由 group.js 第 5064 行把 doc.kind 拼上去产生；doc.kind 闭集 = DOC_KINDS @ contracts/src/document.ts:10",
  ],
]);

/** 去掉块注释（slash-star … star-slash），但【保住行数】—— 台账要引 CSS 的真实行号，不能漂。 */
export function stripCssCommentsPreservingLines(text: string): string {
  let out = "";
  let inBlock = false;
  for (const line of text.split("\n")) {
    if (inBlock) {
      const end = line.indexOf("*/");
      if (end === -1) {
        out += "\n";
        continue;
      }
      inBlock = false;
      out += line.slice(end + 2) + "\n";
      continue;
    }
    let i = 0;
    let res = "";
    while (i < line.length) {
      const start = line.indexOf("/*", i);
      if (start === -1) {
        res += line.slice(i);
        break;
      }
      res += line.slice(i, start);
      const end = line.indexOf("*/", start + 2);
      if (end === -1) {
        inBlock = true;
        break;
      }
      i = end + 2;
    }
    out += res + "\n";
  }
  return out;
}

/**
 * 从一份【已去注释】的 CSS 文本里采出类选择器 token（保留原始行号）。
 * 首字母必须是字母（把 `.5em` / `.8fr` / `.12s` 这类数值度量排掉——它们不是类名），
 * 只收形如 `.name` 的 token。
 */
export function collectCssClassSelectors(css: ClassSourceFile): CssRule[] {
  const out: CssRule[] = [];
  const clean = stripCssCommentsPreservingLines(css.text);
  const lines = clean.split("\n");
  const re = /\.([A-Za-z][A-Za-z0-9_-]*)/g;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    re.lastIndex = 0;
    let m: RegExpExecArray | null = re.exec(line);
    while (m !== null) {
      out.push({ file: css.path, line: i + 1, cls: m[1] as string });
      m = re.exec(line);
    }
  }
  return out;
}

/**
 * vendor 类族前缀：这些类的 DOM 由第三方库产生（x-spreadsheet 的 minify 产物里
 * 类名是动态拼的，字面 token 不在语料里），我们的手写 CSS 是给【它们】做样式，
 * 不是我们控制其产生方的类。跟「vendor CSS 不进取材面」同一格：这类选择器不判死。
 */
export const VENDOR_CLASS_PREFIXES: readonly string[] = [
  "x-spreadsheet-",
  "ql-",
  "skeleton-",
  "xsl-",
  "xlsx",
];

/** 是否落在某条具名保留族里。 */
export function isReservedClass(cls: string): boolean {
  for (const prefix of COMPUTED_CLASS_RESERVATION.keys()) {
    if (cls.startsWith(prefix)) return true;
  }
  return false;
}

/** 是否是 vendor 类族（不归本守卫判断——产生方是第三方库）。 */
export function isVendorClass(cls: string): boolean {
  return VENDOR_CLASS_PREFIXES.some((p) => cls.startsWith(p));
}

/**
 * 生产者判据（保守方向）：类名的裸 token 作为子串出现在源码语料里 ⇒ 活着。
 * 朝「活」多判，避免把插值/拼接产生出来的类误判成死。
 */
export function isClassProducedInSource(
  cls: string,
  sourceCorpus: string,
): boolean {
  return sourceCorpus.includes(cls);
}

/**
 * 唯一承重谓词：报出所有「选了一个类，既不是 vendor 族、也不在具名保留族里、
 * 也从未被任何源码产生过」的手写 CSS 规则。非空 ⇒ 有死规则。
 */
export function findDeadCssRules(
  cssFiles: readonly ClassSourceFile[],
  sourceCorpus: string,
): CssRule[] {
  const out: CssRule[] = [];
  for (const f of cssFiles) {
    for (const r of collectCssClassSelectors(f)) {
      if (isVendorClass(r.cls)) continue;
      if (isReservedClass(r.cls)) continue;
      if (isClassProducedInSource(r.cls, sourceCorpus)) continue;
      out.push(r);
    }
  }
  return out;
}

/** 取材面里出现过的全部 distinct 类选择器（供非空自检）。 */
export function distinctCssClasses(
  cssFiles: readonly ClassSourceFile[],
): Set<string> {
  const s = new Set<string>();
  for (const f of cssFiles) {
    for (const r of collectCssClassSelectors(f)) s.add(r.cls);
  }
  return s;
}
