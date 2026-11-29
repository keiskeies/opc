/**
 * 跨文件符号指针守卫（round413，0093）。
 *
 * 语料形态：注释行里「`X.ts` 的 \`sym\`」—— 文件名 + 连接词（的/里/中/那条）+
 * 反引号标识符，断言「sym 在 X.ts 里存在」。这是一个可机械证伪的事实主张：
 * 把语料里每个指针的 sym 在对应的 X.ts 文件里做整词检索，找不到 ⇒ 错指。
 *
 * 判据刻意窄（语料全仓只有 10 条）：
 *   · 只扫注释行（代码行的反引号是运行时字符串，不是文档指针）；
 *   · 只认 `文件名.ext 的/里/中/那条 \`标识符\`` 形态（裸文件名 + 反引号）；
 *   · 符号不做大小写过滤 —— 语料全量 10 条里既有全小写（num）也有
 *     驼峰，过滤反而会漏掉合法形态。
 *
 * 已知缺陷（round413 落地时修复）：
 *   im.ts:130 / :517 注释写「patrol.ts 的 `asNumber`」，
 *   patrol.ts:302 实际定义的是 `num` —— 同族 0092（注释承诺机制，实现没有）。
 */

export interface PointerSourceFile {
  readonly path: string;
  readonly text: string;
}

export interface SymbolPointer {
  readonly file: string;
  readonly line: number;
  readonly targetBase: string;
  readonly symbol: string;
  readonly negated: boolean;
}

export interface BrokenPointer extends SymbolPointer {
  readonly targetMissing: boolean;
}

const POINTER =
  /([A-Za-z0-9_][A-Za-z0-9_-]*)\.(ts|tsx|js|mjs|sql)(?::\d+)?\s*(?:的|里|中|那条|那个)?\s*`([A-Za-z_$][\w$]{1,})`/g;

const NEGATION = /并不|没有|不存在|从未|尚无|缺|无此|不认|不接受|不写/;

export function isCommentLine(line: string): boolean {
  return /^\s*(\/\/|\*|\/\*|-)/u.test(line);
}

export function collectSymbolPointers(src: PointerSourceFile): SymbolPointer[] {
  const out: SymbolPointer[] = [];
  const lines = src.text.split(/\r?\n/u);
  for (let i = 0; i < lines.length; i += 1) {
    const line = (lines[i] ?? "") as string;
    if (!isCommentLine(line)) continue;
    POINTER.lastIndex = 0;
    let m: RegExpExecArray | null = POINTER.exec(line);
    while (m !== null) {
      const [, base, , symRaw] = m;
      const sym = symRaw as string;
      const targetBase = (base as string) + "." + (m[2] as string).trim();
      const idx = m.index;
      const winStart = Math.max(0, idx - 20);
      const winEnd = idx + (m[0] as string).length + 30;
      const negated = NEGATION.test(line.slice(winStart, winEnd));
      out.push({
        file: src.path,
        line: i + 1,
        targetBase,
        symbol: sym,
        negated,
      });
      m = POINTER.exec(line);
    }
  }
  return out;
}

/**
 * 检查一个语料里所有指针：目标文件（按 basename）存在且包含该符号（整词匹配）。
 * 返回所有错指（含否定重述之外的），调用方过滤 negated。
 */
export function findBrokenPointers(
  corpus: readonly PointerSourceFile[],
): BrokenPointer[] {
  const byBase = new Map<string, readonly PointerSourceFile[]>();
  for (const f of corpus) {
    const key = f.path.split("/").pop();
    if (key === undefined || key.length === 0) continue;
    const list = byBase.get(key) ?? [];
    byBase.set(key, [...list, f]);
  }
  const B = String.fromCharCode(92) + "b";
  const out: BrokenPointer[] = [];
  for (const src of corpus) {
    const pointers = collectSymbolPointers(src);
    for (const p of pointers) {
      if (p.negated) continue;
      const targets = byBase.get(p.targetBase) ?? [];
      const missing = targets.length === 0;
      if (missing) {
        out.push({ ...p, targetMissing: true });
      } else {
        const re = new RegExp(B + p.symbol.replace(/\$/g, "\\$") + B, "gu");
        const inAny = targets.some((t) => re.test(t.text));
        if (!inAny) out.push({ ...p, targetMissing: false });
      }
    }
  }
  return out;
}
