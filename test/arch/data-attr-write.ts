/**
 * JS data-attribute 写指针守卫（round416，0096）。
 *
 * 语料形态：JS 里 `el.dataset.x = …` 这类【往元素的 dataset 上写一个键】的动作，
 * 断言「有一个机制真的会读回这个键」——要么 CSS 里有对应的属性选择器
 * （`[data-x]` / `attr(x)`，DOM 把 `dataset.x` 落成属性 `data-x`），要么 JS/e2e 里
 * 有读回（`dataset.x` 非赋值、`dataset["x"]`）。两者都没有 ⇒ 这一笔写是静默空转：
 * 写上去没人读，渲染不变、逻辑也不看它。
 *
 * 跟 0092/0093/0094/0095 同一家族（指针落空）：0095 是 `classList.*("cls")` 写一个
 * 既没 CSS 规则引用、也没 JS 读回的类名；0096 是 `dataset.x = …` 写一个既没
 * CSS 属性选择器、也没任何 JS 读回的 data-键。案发缺陷就一条 —— group.js:9366 的
 * `$(".profile-button").dataset.personalStatus = state.personalStatus`：DOM 把
 * `dataset.personalStatus` 落成属性 `data-personal-status`，全仓没有任何
 * `[data-personal-status]` 选择器、没有 `attr(personal-status)`、没有 JS 读它，
 * 而同一函数的三行兄弟写（:9363 `<select>` value、:9364 状态点 class、
 * :9365 可见文案）各自都有真消费者，只有这一笔 dataset 拷贝没人读 ⇒ 静默空写。
 *
 * 判据刻意只建模【本仓真实出现过的写法与消费者】，其余是零命中：
 *   写（writer）：`dataset.x = …`（点号驼峰赋值，语料里全部公开写都是这个形态；
 *                 `el.dataset[x] = …` 方括号写、`setAttribute("data-x", …)` 今天
 *                 public 面 0 处；不预先造分支，哪天写了再扩，别预置。）
 *   消费者（justifier）：
 *     · CSS 属性选择器 —— 某个 `.css` 里出现 `[data-<kebab>` 或 `attr(<kebab>)`。
 *       DOM 把 `dataset.personalStatus` 规范化成属性 `data-personal-status`（驼峰转
 *       kebab），所以匹配用 kebab 形态；这是「写」在 JS、消费者在 CSS 的两副语料
 *       跨文件配平的关键。
 *     · JS 读回 —— `dataset.x` 出现在【非赋值】位置（`??`/`||`/一元/取值/
 *       `===`·`==` 比较都算读；只有 `dataset.x = …` 是写），或 `dataset["x"]`
 *       方括号读。判别写 vs 读：一个 `dataset.x` 后面紧跟 `=` 且不是 `==`/`===`
 *       才算写，其余一律算读（比较、取值都是读，不算「写回」）。
 *
 * 两个【文档化的保留位】不是死写：theme.js 给主题按钮写的 `dataset.themeState` /
 * `dataset.nextTheme`，theme.js:124 明写「next 供宿主（可选）渲染文字标签；目前图标
 * 即语义，保留在 dataset 上备查」。它们今天确实 0 读者，但那是【刻意留的挂钩】，
 * 不是漏读。所以判据带一张小豁免表（每枚都要真是一个 writer，否则豁免自己就漏了），
 * 把这两枚点名单独放行 —— 跟 0094 建模 h() 造法保活 id、0007 §4.1「假红比假绿贵」
 * 是同一格：宁可点名列出「我为什么放过它」，也不把活线误判成死线恒红。
 */

export interface DataAttrSourceFile {
  readonly path: string;
  readonly text: string;
}

export interface DataAttrWrite {
  readonly file: string;
  readonly line: number;
  readonly attr: string;
}

const CAMEL = "[A-Za-z][A-Za-z0-9]*";

/** 驼峰 → kebab（DOM 把 `dataset.personalStatus` 落成属性 `data-personal-status`）。 */
export function kebab(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/gu, "$1-$2").toLowerCase();
}

/** 往 dataset 写一个键的字面量写法（今天 public 面全部写都是这个）。 */
export const DATASET_WRITE_RE: RegExp = new RegExp(
  `dataset\\.(${CAMEL})\\s*=[^=]`,
  "g",
);

/** 在某份 JS 文本里采集所有 dataset 写（含 e2e 探针里写的）。 */
export function collectDataAttrWrites(
  src: DataAttrSourceFile,
): DataAttrWrite[] {
  const out: DataAttrWrite[] = [];
  const lines = src.text.split(/\r?\n/u);
  for (let i = 0; i < lines.length; i += 1) {
    const line = (lines[i] ?? "") as string;
    DATASET_WRITE_RE.lastIndex = 0;
    let m: RegExpExecArray | null = DATASET_WRITE_RE.exec(line);
    while (m !== null) {
      out.push({ file: src.path, line: i + 1, attr: m[1] as string });
      m = DATASET_WRITE_RE.exec(line);
    }
  }
  return out;
}

/**
 * 某 data-键是否被 CSS 消费（justifier ①）：属性选择器 `[data-<kebab>` 或
 * `attr(<kebab>)`。匹配 kebab 形态是「写」在 JS、消费者在 CSS 跨语料配平的关键。
 */
export function isDataAttrReferencedInCss(
  attr: string,
  cssFiles: readonly DataAttrSourceFile[],
): boolean {
  const k = kebab(attr);
  const re = new RegExp(`\\[data-${k}\\b|\\[data-${k}=|attr\\(\\s*${k}\\s*\\)`);
  for (const f of cssFiles) {
    if (re.test(f.text)) return true;
  }
  return false;
}

/**
 * 某 data-键是否被 JS 读回（justifier ②）。`dataset.x` / `dataset["x"]` 的每一处
 * 引用都算，唯独【写】不算：`dataset.x = …`（`=` 不是 `==`/`===`/`+=` 那种读回）。
 * 取值（`??`/`||`/一元）、`===`/`==` 比较、传参都是读。只要存在一处非写引用 ⇒ 有读者。
 */
export function isDataAttrReadInJs(
  attr: string,
  jsFiles: readonly DataAttrSourceFile[],
): boolean {
  const refRe = new RegExp(
    `(?:dataset\\.(?:${attr}\\b)|dataset\\[\\s*["']${attr}["']\\s*\\])`,
    "g",
  );
  for (const f of jsFiles) {
    const text = f.text;
    refRe.lastIndex = 0;
    let m: RegExpExecArray | null = refRe.exec(text);
    while (m !== null) {
      // 写 = 该引用之后（允许空白）紧跟单个 `=`，且不是 `==`/`===`（那是比较读）。
      const tail = text.slice(refRe.lastIndex).match(/^\s*(={2,}|=)/u);
      const isWrite = tail !== null && tail[1] === "=";
      if (!isWrite) return true;
      m = refRe.exec(text);
    }
  }
  return false;
}

/** 文档化的保留位（点名单 + 理由），非死写；每枚都必须真是一个 writer。 */
export const DATA_ATTR_EXEMPT: ReadonlyMap<string, string> = new Map([
  [
    "themeState",
    "theme.js:124 明写「保留在 dataset 上备查」：图标即语义、next 留给可选宿主渲染标签，0 读者是刻意留的挂钩",
  ],
  [
    "nextTheme",
    "theme.js:124 明写「next 供宿主（可选）渲染文字标签；目前图标即语义，保留在 dataset 上备查」",
  ],
]);

/**
 * 报出所有「写了一个 data-键，但既没被 CSS 属性选择器引用、也没被 JS/e2e 读回、
 * 又不在文档化保留位里」的写。这是守卫的唯一承重谓词：非空 ⇒ 有死 data-键写。
 */
export function findDeadDataAttrWrites(
  jsFiles: readonly DataAttrSourceFile[],
  cssFiles: readonly DataAttrSourceFile[],
): DataAttrWrite[] {
  const out: DataAttrWrite[] = [];
  for (const f of jsFiles) {
    for (const w of collectDataAttrWrites(f)) {
      if (DATA_ATTR_EXEMPT.has(w.attr)) continue;
      if (
        !isDataAttrReferencedInCss(w.attr, cssFiles) &&
        !isDataAttrReadInJs(w.attr, jsFiles)
      ) {
        out.push(w);
      }
    }
  }
  return out;
}

/** 语料里出现过的全部 distinct 写 data-键（供取材面非空自检）。 */
export function distinctWrittenDataAttrs(
  jsFiles: readonly DataAttrSourceFile[],
): Set<string> {
  const s = new Set<string>();
  for (const f of jsFiles) {
    for (const w of collectDataAttrWrites(f)) s.add(w.attr);
  }
  return s;
}
