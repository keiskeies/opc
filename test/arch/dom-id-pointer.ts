/**
 * DOM `#id` 选择器指针守卫（round414，0094）。
 *
 * 语料形态：JS 里 `$("#feed")` / `getElementById("feed")` 这类【按 id 取元素】的
 * 写法，断言「有一个 id 为 feed 的元素确实存在于 DOM」。这是一个可机械证伪的事实
 * 主张：把语料里每个 id 指针，去比对「有没有任何机制真的造出这个 id」。
 *
 * 跟 0092/0093 同一家族（指针落空）：0093 是注释里 `X.ts 的 \`sym\`` 指向被改名的
 * 符号；0094 是 JS 里 `$("#id")` 指向从未被创建的 id。案发缺陷就一条 ——
 * group.js:939 的 `$("#workspace")`：DOM 里那个元素是 `<div class="workspace">`
 * （index 在 group.html），根本没有 `id="workspace"`；而下一行 :940 的
 * `$(".workspace")` 已经在真元素上干了同一件事，于是 :939 是个带 `?.` 的静默空转。
 *
 * 判据刻意只建模【本仓真实出现过的两种取法、两种造法】，其余是零命中：
 *   取（ref）：`$("#id")` 与 `getElementById("id")` —— 语料里 80 + 8 处。
 *              （`$`/`$$`/`querySelector`/`querySelectorAll` 的 `#id` 变体今天 0 处；
 *              不把它们也收进来，是因为本仓没写过 —— 哪天写了再扩，别预先造分支。）
 *   造（def）：HTML 属性 `id="…"` 与 h() 构建器的对象字面量 `id: "…"`。
 *              后一种是 4 个「差点误报」的 id（docListToggle / saveDocument /
 *              hireSkills / hireExecutors）唯一的造法 —— 不建模它，这 4 个活 id
 *              会被当成死指针恒红，整条守卫从出生就不可信。
 *
 * 「取」与「造」跨文件配平：group.js 里的 `#id` 指针，可能由 group.html 的
 * 属性、或同文件 h() 构建器造出。所以 def 集合是全语料并集，ref 逐个去查。
 */

export interface DomIdSourceFile {
  readonly path: string;
  readonly text: string;
}

export interface DomIdPointer {
  readonly file: string;
  readonly line: number;
  readonly id: string;
  readonly form: "dollar" | "getElementById";
}

const ID = "[A-Za-z0-9_-]+";

/** 按 id 取元素的两种写法（今天语料里全部取法）。 */
const REF_FORMS: ReadonlyArray<readonly [DomIdPointer["form"], RegExp]> = [
  ["dollar", new RegExp(`\\$\\(\\s*["']#(${ID})["']`, "g")],
  ["getElementById", new RegExp(`getElementById\\(\\s*["'](${ID})["']`, "g")],
];

/** 造出 id 的两种写法（今天语料里全部造法）。 */
const DEF_FORMS: ReadonlyArray<RegExp> = [
  // HTML 属性 id="x" 与 JS 属性 .id = "x"（`\b` 在 . 与 i 之间同样成立，一并收）
  new RegExp(`\\b${"id"}\\s*=\\s*["'](${ID})["']`, "g"),
  // h() 构建器对象字面量 id: "x"
  new RegExp(`\\b${"id"}\\s*:\\s*["'](${ID})["']`, "g"),
];

export function collectDomIdPointers(src: DomIdSourceFile): DomIdPointer[] {
  const out: DomIdPointer[] = [];
  const lines = src.text.split(/\r?\n/u);
  for (let i = 0; i < lines.length; i += 1) {
    const line = (lines[i] ?? "") as string;
    for (const [form, re] of REF_FORMS) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null = re.exec(line);
      while (m !== null) {
        out.push({
          file: src.path,
          line: i + 1,
          id: m[1] as string,
          form,
        });
        m = re.exec(line);
      }
    }
  }
  return out;
}

/** 全语料里被【任何机制】造出过的 id 集合（ref 逐个来查这个）。 */
export function collectDefinedIds(
  corpus: readonly DomIdSourceFile[],
): Set<string> {
  const ids = new Set<string>();
  for (const src of corpus) {
    const lines = src.text.split(/\r?\n/u);
    for (let i = 0; i < lines.length; i += 1) {
      const line = (lines[i] ?? "") as string;
      for (const re of DEF_FORMS) {
        re.lastIndex = 0;
        let m: RegExpExecArray | null = re.exec(line);
        while (m !== null) {
          ids.add(m[1] as string);
          m = re.exec(line);
        }
      }
    }
  }
  return ids;
}

/**
 * 报出所有「按 id 取元素」但那个 id 从未被任何机制造出的指针。
 * 这是守卫的唯一承重谓词：非空 ⇒ 有死指针。
 */
export function findDeadDomIdPointers(
  corpus: readonly DomIdSourceFile[],
): DomIdPointer[] {
  const defs = collectDefinedIds(corpus);
  const out: DomIdPointer[] = [];
  for (const src of corpus) {
    for (const p of collectDomIdPointers(src)) {
      if (!defs.has(p.id)) out.push(p);
    }
  }
  return out;
}
