/**
 * 注释里的跨文件符号指针必须指向目标文件里真存在的符号 —— 判据在
 * comment-symbol-pointer.ts，理由写在那儿。
 *
 * 四段，各挡各的：
 *  ① 今天全语料 0 条错指（im.ts 两条 `asNumber`→`num` 已修，其余 8 条本就通）。
 *  ② 判据自己承重 —— 喂一条合成的「指向不存在的符号」必须报（不报的判据是装饰）。
 *  ③ 真语料锚点 —— 已知的 10 条指针逐条解析通过（取材没坏：漏扫会让 ① 恒绿）。
 *  ④ 反向自证 —— 把 im.ts 的 `num` 改回案发那天的 `asNumber` ⇒ 判据当场抓那一处。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  collectSymbolPointers,
  findBrokenPointers,
  type PointerSourceFile,
} from "./comment-symbol-pointer.js";
import { isRuntimeFixture } from "./run-fixtures.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const ROOTS = [
  "packages/contracts/src",
  "packages/hub/src",
  "packages/web/public",
  "packages/desktop/src",
];

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    const s = statSync(p);
    if (s.isDirectory()) {
      if (
        e === "node_modules" ||
        e === "dist" ||
        e === ".git" ||
        e === "vendor"
      )
        continue;
      walk(p, out);
    } else if (/\.(ts|tsx|js|mjs|sql)$/.test(e)) {
      if (!isRuntimeFixture(e)) out.push(p);
    }
  }
  return out;
}

const corpus = (): PointerSourceFile[] =>
  ROOTS.flatMap((r) => walk(join(REPO_ROOT, r))).map((p) => ({
    path: relative(REPO_ROOT, p).split(String.fromCharCode(92)).join("/"),
    text: readFileSync(p, "utf8"),
  }));

describe("① 全语料：注释里跨文件符号指针今天一条错指都没有", () => {
  it("取材面非空（漏扫会让 ① 恒绿）", () => {
    const files = corpus();
    expect(files.length).toBeGreaterThan(100);
    // 锚点：im.ts 的指针行确实在扫描面里
    expect(files.map((f) => f.path).join("\n")).toContain(
      "packages/hub/src/bindings/im.ts",
    );
  });

  it("⭐ 全语料 0 条错指", () => {
    const broken = findBrokenPointers(corpus());
    expect(
      broken.map((b) => `${b.file}:${b.line} ${b.targetBase} \`${b.symbol}\``),
      "注释指向了目标文件里不存在的符号（照 0093 改指向真名）",
    ).toEqual([]);
  });
});

describe("② 判据承重：合成错指必须被抓住", () => {
  it("指向目标文件里不存在的符号 ⇒ 报 1 条", () => {
    const corpus_ = [
      {
        path: "a/x.ts",
        text: "// 走 y.ts 的 `ghostHelper` 收敛这条。",
      },
      { path: "y/y.ts", text: "export const realThing = 1;\n" },
    ];
    const broken = findBrokenPointers(corpus_);
    expect(broken).toHaveLength(1);
    expect(broken[0]?.symbol).toBe("ghostHelper");
    expect(broken[0]?.targetMissing).toBe(false);
  });

  it("目标文件压根不存在 ⇒ 报且标记 targetMissing", () => {
    const corpus_ = [
      { path: "a/x.ts", text: "// 走 zzz.ts 的 `helper` 收敛。" },
    ];
    const broken = findBrokenPointers(corpus_);
    expect(broken).toHaveLength(1);
    expect(broken[0]?.targetMissing).toBe(true);
  });

  it("符号真在目标文件里 ⇒ 不报", () => {
    const corpus_ = [
      { path: "a/x.ts", text: "// 走 y.ts 的 `realThing` 收敛。" },
      { path: "y/y.ts", text: "export const realThing = 1;\n" },
    ];
    expect(findBrokenPointers(corpus_)).toEqual([]);
  });

  it("否定重述（「没有 X 的 `sym`」）⇒ 目标缺席才是真话，跳过", () => {
    const corpus_ = [
      {
        path: "a/x.ts",
        text: "// 这一层刻意没有 y.ts 的 `ghostHelper`，走本地兜底。",
      },
      { path: "y/y.ts", text: "export const realThing = 1;\n" },
    ];
    const pts = collectSymbolPointers(corpus_[0] as PointerSourceFile);
    expect(pts).toHaveLength(1);
    expect(pts[0]?.negated).toBe(true);
    expect(findBrokenPointers(corpus_)).toEqual([]);
  });
});

describe("③ 真语料锚点：已知 10 条指针逐条解析通过", () => {
  it("im.ts 两条现在都指向 patrol.ts 里真有的 `num`", () => {
    const im = corpus().find(
      (f) => f.path === "packages/hub/src/bindings/im.ts",
    );
    expect(im).toBeDefined();
    const pts = collectSymbolPointers(im as PointerSourceFile);
    const patrol = pts.filter((p) => p.targetBase === "patrol.ts");
    expect(patrol.length).toBeGreaterThanOrEqual(2);
    for (const p of patrol) {
      expect(p.symbol, `im.ts:${p.line} 的指针应指 patrol.ts 的真名`).toBe(
        "num",
      );
    }
    // 取材没坏：全语料跨文件指针总数 ≥ 10（本轮量的是 10）
    const all = corpus().flatMap((f) => collectSymbolPointers(f));
    expect(all.length).toBeGreaterThanOrEqual(10);
  });

  it("im.ts 里已无指向 patrol.ts 的 `asNumber`（案发字面不复发）", () => {
    const im = corpus().find(
      (f) => f.path === "packages/hub/src/bindings/im.ts",
    );
    const asNum = collectSymbolPointers(im as PointerSourceFile).filter(
      (p) => p.targetBase === "patrol.ts" && p.symbol === "asNumber",
    );
    expect(asNum, "asNumber 是案发那天的错名，修完不应再出现").toEqual([]);
  });
});

describe("④ 反向自证：改回案发写法判据必红", () => {
  it("把 im.ts 的 `num` 换回 `asNumber` ⇒ 抓那一处", () => {
    const im = corpus().find(
      (f) => f.path === "packages/hub/src/bindings/im.ts",
    );
    expect(im).toBeDefined();
    const imText = (im as PointerSourceFile).text;
    const rolled = imText.replace(
      "patrol.ts 的 `num`",
      "patrol.ts 的 `asNumber`",
    );
    expect(rolled).not.toBe(imText); // 替换没落空：当前确实是修好的
    const broken = findBrokenPointers(
      corpus().map((f) =>
        f.path === "packages/hub/src/bindings/im.ts"
          ? { ...f, text: rolled }
          : f,
      ),
    );
    expect(
      broken.filter(
        (b) => b.targetBase === "patrol.ts" && b.symbol === "asNumber",
      ).length,
    ).toBeGreaterThanOrEqual(1);
  });
});
