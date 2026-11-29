/**
 * SVG 图标 sprite 孤儿守卫（round419，0099）—— 0098 的收尾追问。
 *
 * 0098（dom-id-orphan）守「被造出来的元素 id 没有任何机制读」，但 `i-*` 图标族
 * 它整族保留：因为 `<symbol id="i-x">` 经 `icon()` 助手的动态锚点
 * `use.setAttribute("href", `#i-${name}`)`（group.js 第 21 行）消费，那一枚
 * 没有字面锚点，0098 无法区分哪枚 `i-*` 真的没人用，只能全族放行。
 *
 * 这一发把那枚「无字面锚点」追问下去，把 0098 整族保留的 `i-*` 收紧成【逐枚可查】：
 * 一个 `<symbol id="i-x">` 被声明在 group.html，却**没有任何消费路径**——既没有字面
 * `<use href="#i-x">`，也没有会喂进动态 `#i-${name}` 锚点的裸字符串 `"x"`（`icon("x")` /
 * `iconButton("x",…)` / `iconTool("x",…)` / `docKindIcons` 值表，任一都得把名字 `x`
 * 写成字面量）——那枚 `<symbol>` 就是死字节。案发 2 枚，已删（见 0099 §4）：
 *   · `i-download`：group.html 声明，全仓无 `<use href="#i-download">`、无 `icon("download")`，
 *     连字符串字面 `"download"` 都没有；
 *   · `i-volume`：同上，`"volume"` 字面 0 命中。
 *
 * 判据刻意只建模【本仓真实的图标消费路径】：
 *   造（def）：`<symbol id="i-…">`（sprite 在 group.html 一份）。
 *   读（ref）：一族字面 `<use href="#i-x">`（html 与 js 模板串都算）+ 一族「裸字符串
 *     `"x"` / `'x'`」（覆盖 icon/iconButton/iconTool 首个实参与 docKindIcons 值表这类
 *     经动态锚点消费的路径——它们都会把图标名写成字面量；朝「活」保守，命中即判活）。
 *
 * 「读」的语料 = 生产侧（public 的 js/html/css）＋ e2e（test/e2e 的 spec），与 0098
 * readerText() 同格。sprite 声明所在的 group.html 也进读法面：它自己那枚
 * `<symbol id="i-x">` 不含 `#i-x"` 也不含裸 `"x"`，不会自消费，放进来无害。
 *
 * 承重谓词：一个被声明、却没有任何消费路径（既非 `<use>` 目标、也无裸字符串喂进动态
 * 锚点）的 `i-*` symbol ⇒ 孤儿死字节。非空 ⇒ 有该删的 `<symbol>`。
 */

export interface IconSourceFile {
  readonly path: string;
  readonly text: string;
}

export interface OrphanIcon {
  readonly file: string;
  readonly line: number;
  readonly id: string;
}

/** 图标 sprite 的 symbol id 形态：`i-` 前缀 + 名字（首字符字母）。 */
const ICON_ID = "i-[A-Za-z][\\w-]*";

/** 声明一枚图标 symbol 的写法（本仓今天全部造法：group.html 的 sprite）。 */
const DEF_RE = new RegExp(`\\bsymbol\\s+id=["'](${ICON_ID})["']`, "g");

const escapeRegExp = (s: string): string =>
  s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * 一枚图标 symbol 是否被任意一条消费路径引用（朝「活」保守：命中任一即判活）。
 * `id` 形如 `i-x`：
 *   · `#i-x"`：字面 `<use href="#i-x">`（html 静态，或 js 模板串里拼出来的 use href）。
 *   · `["']x["']`：裸字符串 `"x"`/`'x'` —— icon()/iconButton()/iconTool() 首个实参，
 *     与 docKindIcons 值表这类经动态 `#i-${name}` 锚点消费的路径，都会把图标名 `x`
 *     写成字面量。命中任意一处即判活。
 */
export function isIconSymbolConsumed(id: string, readerText: string): boolean {
  const e = escapeRegExp(id);
  const suffix = id.slice(2);
  const es = escapeRegExp(suffix);
  const forms: readonly RegExp[] = [
    new RegExp(`#${e}(?=[\\"'])`, "g"),
    new RegExp(`["']${es}["']`, "g"),
  ];
  return forms.some((re) => re.test(readerText));
}

/** 全语料里被【声明】过的图标 symbol（带文件与行号）。 */
export function collectDeclaredIconSymbols(
  corpus: readonly IconSourceFile[],
): OrphanIcon[] {
  const out: OrphanIcon[] = [];
  for (const src of corpus) {
    const lines = src.text.split(/\r?\n/u);
    for (let i = 0; i < lines.length; i += 1) {
      const line = (lines[i] ?? "") as string;
      DEF_RE.lastIndex = 0;
      let m: RegExpExecArray | null = DEF_RE.exec(line);
      while (m !== null) {
        out.push({ file: src.path, line: i + 1, id: m[1] as string });
        m = DEF_RE.exec(line);
      }
    }
  }
  return out;
}

/** 全语料里被声明过的图标 symbol 去重集合。 */
export function distinctDeclaredIconSymbols(
  corpus: readonly IconSourceFile[],
): Set<string> {
  return new Set(collectDeclaredIconSymbols(corpus).map((d) => d.id));
}

/**
 * 承重谓词：报出所有「被声明、却没有任何消费路径」的图标 symbol（孤儿死字节）。
 * 非空 ⇒ 有该删的 `<symbol>`。两个入参分开：`defCorpus` 是造法面（public 的 html，
 * sprite 声明在那），`readerText` 是读法面（public 的 js+html+css ＋ e2e spec，
 * 拼成一份大串喂 isIconSymbolConsumed）—— 图标名经裸字符串喂进动态锚点，e2e 里
 * 若按名取图标也算读者，故 e2e 必须进取料（与 0098 同款跨文件配平纪律）。
 */
export function findOrphanIconSymbols(
  defCorpus: readonly IconSourceFile[],
  readerText: string,
): OrphanIcon[] {
  const out: OrphanIcon[] = [];
  const seen = new Set<string>();
  for (const d of collectDeclaredIconSymbols(defCorpus)) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    if (!isIconSymbolConsumed(d.id, readerText)) out.push(d);
  }
  return out;
}
