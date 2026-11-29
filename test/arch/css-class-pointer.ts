/**
 * JS 类名写指针守卫（round415，0095）。
 *
 * 语料形态：JS 里 `el.classList.add("x")` / `remove("x")` / `toggle("x")` 这类
 * 【往元素上写一个类名】的动作，断言「有一个机制真的会让这个类名产生可观测后果」——
 * 要么有一条 CSS 规则引用它（`.x` 出现在某处选择器里，写上去才会改变渲染），
 * 要么有 JS 读回它（`classList.contains("x")` / `indexOf("x")`，写上去才会被读走）。
 * 两样都没有 ⇒ 这一笔写是静默空转：读的人看不出它没在干任何事。
 *
 * 跟 0094 同一家族（指针落空）的 CSS 变体：0094 是 JS 里 `$("#id")` 指向从未被
 * 创建的 id，0095 是 JS 里 `classList.*("cls")` 写一个【既没被任何 CSS 规则引用、
 * 也没被任何 JS 读回】的类名。案发缺陷就一条 —— group.js:1913 的
 * `toggle.classList.toggle("is-collapsed", collapsed)`：全仓没有任何 `.is-collapsed`
 * 规则（真实折叠由 `.workspace.list-collapsed` 完成，group.css:621-622），按钮的
 * 折叠态已由 `aria-expanded`/`aria-label`/`title` 承载，于是这一笔是个静默空转。
 *
 * 这是 0094 §8 明写「归人工」的那根轴（类名没有集中的定义清单，配平判据不成立）。
 * 本条把它收窄成一条**可机械证伪的窄判据**：一个 JS 写出去的类名，必须至少被
 * ① 一条 CSS 规则引用、或 ② 一处 JS 读回，二者居其一。0094 守 id 是因为 id 有
 * 明确的造法（HTML 属性 / h() 对象字面量）；这里守类名用的是「有没有消费者」，
 * 因为类名没有集中的造法清单。
 *
 * 判据刻意只建模【本仓真实出现过的写法与消费者】，其余是零命中：
 *   写（writer）：`classList.add("x")` / `remove("x")` / `toggle("x", …)`，且类名是
 *                 字符串字面量。语料里 19 个 distinct 类名、全字面量。
 *                 （`classList.add(var)` 变量类名、`el.className = "a b"` 赋值、
 *                 `$$('.x')` / `querySelector('.x')` 读法今天 0 处；不预先造分支，
 *                 哪天写了再扩，别预置。）
 *   消费者（justifier）：
 *     · CSS 规则引用 —— 某个 `.css` 里出现 `\.x` 作类 token（链式选择器
 *       `.a.b` 也算 `b` 被引用：判定用 `\.x(?![\w-])`，不要求前导边界，否则
 *       `.workspace.list-collapsed` 这种会被误判成没被引用 ⇒ 假红，0007 §4.1）。
 *     · JS 读回 —— `classList.contains("x")` / `classList.indexOf("x")`。
 *
 * 「写」在 JS 文件里、「消费者」的 CSS 侧在 CSS 文件里，两副语料分开给：
 * writer 只扫 .js，CSS 消费者只扫 .css，JS 读者也扫 .js。
 */

export interface ClassSourceFile {
  readonly path: string;
  readonly text: string;
}

export interface ClassWrite {
  readonly file: string;
  readonly line: number;
  readonly cls: string;
  readonly form: "add" | "remove" | "toggle";
}

const CLS = "[A-Za-z][A-Za-z0-9_-]*";

/** 往元素上写类名的三种字面量写法（今天语料里全部写法）。 */
const WRITER_FORMS: ReadonlyArray<readonly [ClassWrite["form"], RegExp]> = [
  ["add", new RegExp(`classList\\.add\\(\\s*["'](${CLS})["']`, "g")],
  ["remove", new RegExp(`classList\\.remove\\(\\s*["'](${CLS})["']`, "g")],
  ["toggle", new RegExp(`classList\\.toggle\\(\\s*["'](${CLS})["']`, "g")],
];

function esc(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/gu, (c) => `\\${c}`);
}

/** 在某份 JS 文本里采集所有类名写。 */
export function collectClassWrites(src: ClassSourceFile): ClassWrite[] {
  const out: ClassWrite[] = [];
  const lines = src.text.split(/\r?\n/u);
  for (let i = 0; i < lines.length; i += 1) {
    const line = (lines[i] ?? "") as string;
    for (const [form, re] of WRITER_FORMS) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null = re.exec(line);
      while (m !== null) {
        out.push({ file: src.path, line: i + 1, cls: m[1] as string, form });
        m = re.exec(line);
      }
    }
  }
  return out;
}

/**
 * 类名是否被某条 CSS 规则引用（justifier ①）。
 * 用 `\.name(?![\w-])`：既不被更长的类名误吞（尾负向），也不要求前导边界
 * （`.a.b` 里 `b` 的 `.` 前是字母，仍算被引用 —— 前导加边界会制造假红）。
 */
export function isClassReferencedInCss(
  cls: string,
  cssFiles: readonly ClassSourceFile[],
): boolean {
  const re = new RegExp(`\\.${esc(cls)}(?![A-Za-z0-9_-])`);
  for (const f of cssFiles) {
    if (re.test(f.text)) return true;
  }
  return false;
}

/** 类名是否被某处 JS 读回（justifier ②）。 */
export function isClassReadInJs(
  cls: string,
  jsFiles: readonly ClassSourceFile[],
): boolean {
  const re = new RegExp(
    `classList\\.(contains|indexOf)\\(\\s*["']${esc(cls)}["']`,
  );
  for (const f of jsFiles) {
    if (re.test(f.text)) return true;
  }
  return false;
}

/**
 * 报出所有「写了一个类名，但既没被任何 CSS 规则引用、也没被任何 JS 读回」的写。
 * 这是守卫的唯一承重谓词：非空 ⇒ 有死类名写。
 */
export function findDeadClassWrites(
  jsFiles: readonly ClassSourceFile[],
  cssFiles: readonly ClassSourceFile[],
): ClassWrite[] {
  const out: ClassWrite[] = [];
  for (const f of jsFiles) {
    for (const w of collectClassWrites(f)) {
      if (
        !isClassReferencedInCss(w.cls, cssFiles) &&
        !isClassReadInJs(w.cls, jsFiles)
      ) {
        out.push(w);
      }
    }
  }
  return out;
}

/** 语料里出现过的全部 distinct 写类名（供取材面非空自检）。 */
export function distinctWrittenClasses(
  jsFiles: readonly ClassSourceFile[],
): Set<string> {
  const s = new Set<string>();
  for (const f of jsFiles) {
    for (const w of collectClassWrites(f)) s.add(w.cls);
  }
  return s;
}
