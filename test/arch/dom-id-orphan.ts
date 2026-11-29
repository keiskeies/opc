/**
 * DOM 元素 id 孤儿守卫（round418，0098）—— 0094 的**镜像**。
 *
 * 0094（dom-id-pointer）守「JS 里 `$("#id")` 按 id 取一个【从没被造出】的 id」；
 * 这一发反过来守「【被造出来的】元素 id，却被没有任何机制读」—— 造了却没人要，
 * 那枚 `id="…" / id: "…"` 属性就是死字节。案发孤儿 6 枚，已在 group.html / group.js
 * 里删掉：
 *   · group.html `themeToggleButton`（主题切换）—— theme.js 靠 `[data-theme-toggle]`
 *     取，不认 id；
 *   · group.html `navRail`（导航栏）—— 只被自己的 `aria-describedby="navReorderHint"`
 *     指到，无 id 读者；
 *   · group.js `docDrawer`（文档抽屉 body）—— e2e 用 `getByRole("region")` 取，不认 id；
 *   · group.js `docDraftRestore` / `docDraftDiscard`（草稿两枚按钮）—— 由闭包接 onClick，
 *     id 是纯属性；
 *   · group.js `group-danger`（危险操作卡）—— 同上，按钮闭包接线，id 没人读。
 *
 * 判据刻意只建模【本仓真实的两种造法、五族读法】，其余是零命中：
 *   造（def）：HTML 属性 `id="…"` 与 h() 构建器 / 对象字面量 `id: "…"`。
 *   读（ref）：CSS/选择器/锚点/`$`助手/e2e locator 一族 `#id`（最广，朝「活」保守），
 *     加四族不带 `#` 的 by-id 读：`getElementById`、`scrollToSection`、
 *     `aria-*="id"` / `list:"id"`（datalist 关联）。
 *
 * 「读」的语料 = 生产侧（public 的 js/html/css）＋ e2e（test/e2e 的 spec）。e2e 是真
 * 读者：`load-older` / `docDraftBar` / `navReorderHint` 三枚 id 只被 `page.locator("#…")`
 * 定位，不把它进取材语料就会假红一片 —— 这是 0094 跨文件配平同款纪律。
 *
 * 「造」里有一族是**数据键**不是 DOM 元素 id，被另一种机制消费（hash 路由段 /
 * section 键），本读法不建模，故按具名保留族放行（登记的不是垃圾桶，照 0096/0097）：
 *   · `i-*`：SVG 图标 sprite，经 icon() 助手的 `href="#i-${name}"`（group.js:21）与
 *     散落的 `<use href="#i-…">` 消费，动态那枚无字面锚点，全族保留；
 *   · ROUTES / SETTINGS_SECTIONS 的 10 枚路由与分区键：today/board/inbox/org/budget/replay
 *     经 `location.hash` + `r.id===page`（app.js:276）消费；member/groups/roles/plugins 经
 *     `s.id===section`（group.js:924）消费。
 *
 * 承重谓词：一个被造出、又不落在保留族、且在全部读法里 0 命中的元素 id ⇒ 孤儿死字节。
 */

export interface OrphanIdSourceFile {
  readonly path: string;
  readonly text: string;
}

export interface OrphanDomId {
  readonly file: string;
  readonly line: number;
  readonly id: string;
}

/** 元素 id 的字符形态（首字符必须是字母，排除数值型如 01）。 */
const ID = "[A-Za-z][\\w-]*";

/** 造出元素 id 的两种写法（本仓今天全部造法）。 */
const DEF_FORMS: readonly RegExp[] = [
  // HTML 属性 id="x"（`\b` 在 `=` 与字母边界成立，一并收）
  new RegExp(`\\bid=["'](${ID})["']`, "g"),
  // h() 构建器 / 对象字面量 id: "x"
  new RegExp(`\\bid\\s*:\\s*["'](${ID})["']`, "g"),
];

/**
 * 数据键保留族（不是 DOM 元素 id，经 hash/section 消费，本读法不建模）。
 * 登记而非垃圾桶：新增一个路由/分区键时，若它也是经 hash 段消费，加进来并
 * 写明消费点；否则它会以孤儿假红。
 */
export const ROUTE_SECTION_DATA_KEYS: ReadonlySet<string> = new Set([
  // ROUTES（app.js:81）：today 默认页 + 其余可配页，经 location.hash + r.id===page
  "today",
  "board",
  "inbox",
  "org",
  "budget",
  "replay",
  // SETTINGS_SECTIONS（group.js:832）：#/settings/<section>，经 s.id===section
  "member",
  "groups",
  "roles",
  "plugins",
]);

const escapeRegExp = (s: string): string =>
  s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 某元素 id 是否被任意一种读法引用（朝「活」保守：命中任一即判活）。 */
export function hasAnyReader(id: string, corpusText: string): boolean {
  const e = escapeRegExp(id);
  const forms: readonly RegExp[] = [
    // 选择器 / 锚点 / `$`助手 / e2e locator —— 语料里任何 `#id` 都算读者（最广一族）。
    new RegExp(`#${e}(?![\\w-])`, "g"),
    // 不带 # 的 by-id 读：getElementById
    new RegExp(`getElementById\\(\\s*["']${e}["']`, "g"),
    // 锚点滚动
    new RegExp(`scrollToSection\\(\\s*["']${e}["']`, "g"),
    // aria-*="id" 与 datalist 的 list:"id" 关联
    new RegExp(`(aria-[a-z]+|list)["']?\\s*[:=]\\s*["']${e}["']`, "g"),
  ];
  return forms.some((re) => re.test(corpusText));
}

/** 是否属于保留族（i-* 图标 + 路由/分区数据键）。 */
export function isReservedDomId(id: string): boolean {
  return id.startsWith("i-") || ROUTE_SECTION_DATA_KEYS.has(id);
}

/** 全语料里被【任何机制】造出过的元素 id 出现点（带文件与行号）。 */
export function collectProducedElementIds(
  corpus: readonly OrphanIdSourceFile[],
): OrphanDomId[] {
  const out: OrphanDomId[] = [];
  for (const src of corpus) {
    const lines = src.text.split(/\r?\n/u);
    for (let i = 0; i < lines.length; i += 1) {
      const line = (lines[i] ?? "") as string;
      for (const re of DEF_FORMS) {
        re.lastIndex = 0;
        let m: RegExpExecArray | null = re.exec(line);
        while (m !== null) {
          const id = m[1] as string;
          if (!isReservedDomId(id))
            out.push({ file: src.path, line: i + 1, id });
          m = re.exec(line);
        }
      }
    }
  }
  return out;
}

/** 全语料里被造出过的元素 id 去重集合（保留族已在产出面排除，故不含图标与数据键）。 */
export function distinctProducedElementIds(
  corpus: readonly OrphanIdSourceFile[],
): Set<string> {
  return new Set(collectProducedElementIds(corpus).map((p) => p.id));
}

/**
 * 承重谓词：报出所有「被造出、不在保留族、却没有任何读法引用」的元素 id（孤儿死字节）。
 * 非空 ⇒ 有该删的 id 属性。两个入参分开：`defCorpus` 是造法面（public 的 html+js），
 * `readerText` 是读法面（public 的 css+js+html ＋ e2e spec，拼成一份大串喂 hasAnyReader）
 * —— e2e 是真读者（`load-older` 那几枚只被 `page.locator("#…")` 定位），必须进取料。
 */
export function findOrphanDomIds(
  defCorpus: readonly OrphanIdSourceFile[],
  readerText: string,
): OrphanDomId[] {
  const out: OrphanDomId[] = [];
  const seen = new Set<string>();
  for (const p of collectProducedElementIds(defCorpus)) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    if (!hasAnyReader(p.id, readerText)) out.push(p);
  }
  return out;
}
