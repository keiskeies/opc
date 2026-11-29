/**
 * SVG 图标 sprite 孤儿守卫（0099）—— 0098 的收尾追问：
 * 一枚【被声明】的 `<symbol id="i-x">`，却被没有任何消费路径读（既非字面
 * `<use href="#i-x">`、也无裸字符串 `"x"` 喂进动态 `#i-${name}` 锚点）
 * ⇒ 那枚 symbol 是死字节。判据与「为什么整族 i-* 保留不够、要逐枚查、
 * 为什么裸字符串也算读者」写在 icon-orphan.ts 头部。
 *
 * 四段，各挡各的（照 0098/0097 的形状）：
 *  ① 取材面非空（漏扫会让 ② 恒绿）。
 *  ② 今天全语料 0 枚孤儿（案发 2 枚 i-download/i-volume 已删；26 枚活 symbol 全被
 *     消费路径接住，不误报）。
 *  ③ 判据自己承重 —— 合成一枚「声明了没消费路径的 symbol」必须报；被 `<use>` 目标 /
 *     被裸字符串喂进动态锚点，各必须放过（裸字符串读者那一发单独承重，钉住 0098 那枚
 *     追问没有退化成「只看 <use>」）。
 *  ④ 反向自证 —— 把一枚案发孤儿塞回 sprite ⇒ 判据当场抓；当前语料里没有它。
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  distinctDeclaredIconSymbols,
  findOrphanIconSymbols,
  type IconSourceFile,
  isIconSymbolConsumed,
} from "./icon-orphan.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PUB = "packages/web/public";
const E2E = "test/e2e";

const normPath = (abs: string): string =>
  relative(REPO_ROOT, abs).split(String.fromCharCode(92)).join("/");

/** 造法面：sprite 只声明在 public 的 html（symbol id="i-…">）。 */
const defFiles = (): IconSourceFile[] =>
  readdirSync(join(REPO_ROOT, PUB))
    .filter((f) => f.endsWith(".html"))
    .map((f) => ({
      path: normPath(join(PUB, f)),
      text: readFileSync(join(REPO_ROOT, PUB, f), "utf8"),
    }));

/**
 * 读法面：public 的 css + js + html（`<use href="#i-x">` 与喂进动态锚点的裸字符串都在这），
 * 再加 e2e spec（按名取图标也算读者）。拼成一份大串喂 isIconSymbolConsumed。
 */
const readerText = (): string => {
  const pub = readdirSync(join(REPO_ROOT, PUB))
    .filter((f) => /\.(css|js|html)$/.test(f))
    .map((f) => readFileSync(join(REPO_ROOT, PUB, f), "utf8"));
  const specs = readdirSync(join(REPO_ROOT, E2E))
    .filter((f) => f.endsWith(".spec.ts"))
    .map((f) => readFileSync(join(REPO_ROOT, E2E, f), "utf8"));
  return [...pub, ...specs].join("\n");
};

describe("① 取材面非空（漏扫会让 ② 恒绿）", () => {
  it("造法面与读法面都在（缺一面会让 ② 恒绿）", () => {
    const paths = defFiles().map((f) => f.path);
    expect(paths, "造法面缺了 group.html").toContain(
      "packages/web/public/group.html",
    );
    expect(readerText().length, "读法面不该是空串").toBeGreaterThan(100_000);
  });

  it("确实采到图标 symbol（不是 0 条取材），体量有下限", () => {
    expect(distinctDeclaredIconSymbols(defFiles()).size).toBeGreaterThanOrEqual(
      20,
    );
  });
});

describe("② 全语料：今天没有一枚孤儿图标 symbol", () => {
  it("⭐ 0 枚孤儿（26 枚活 symbol 全被 <use> 目标或喂进动态锚点的裸字符串接住）", () => {
    const orphans = findOrphanIconSymbols(defFiles(), readerText());
    expect(
      orphans.map((o) => `${o.file}:${o.line} ${o.id}`),
      "有声明了却没任何消费路径的 <symbol>（照 0099 删掉那枚，或给它接上读者）",
    ).toEqual([]);
  });

  it("案发 2 枚孤儿 symbol 已从 sprite 删掉（反向字面不复现）", () => {
    const declared = [...distinctDeclaredIconSymbols(defFiles())];
    for (const id of ["i-download", "i-volume"]) {
      expect(
        declared,
        `${id} 是案发那天的孤儿 symbol，删完不应再被声明`,
      ).not.toContain(id);
    }
  });
});

describe("③ 判据承重：声明了没消费必须被抓，被 <use>/被裸字符串喂进锚点必须放过", () => {
  const reader = (text: string): string => text;

  it("声明了一枚没有任何消费路径的 symbol ⇒ 报 1 条（承重）", () => {
    const orphans = findOrphanIconSymbols(
      [
        {
          path: "packages/web/public/a.html",
          text: '<symbol id="i-ghost"></symbol>',
        },
      ],
      reader("const x = 1;"),
    );
    expect(orphans).toHaveLength(1);
    expect(orphans[0]?.id).toBe("i-ghost");
  });

  it("声明的 symbol 是字面 <use> 目标（#i-live）⇒ 不报", () => {
    const orphans = findOrphanIconSymbols(
      [
        {
          path: "packages/web/public/a.html",
          text: '<symbol id="i-live"></symbol>',
        },
      ],
      reader('<svg class="icon"><use href="#i-live"/></svg>'),
    );
    expect(orphans).toEqual([]);
  });

  it("声明的 symbol 被裸字符串喂进动态 icon 锚点（icon 首参）⇒ 不报（承重：没退化只看 <use>）", () => {
    const orphans = findOrphanIconSymbols(
      [
        {
          path: "packages/web/public/a.html",
          text: '<symbol id="i-send"></symbol>',
        },
      ],
      reader('icon("send");'),
    );
    expect(orphans).toEqual([]);
  });

  it("同一条判据对 <use> 目标也成立（字面消费路径承重）", () => {
    expect(isIconSymbolConsumed("i-grip", '<use href="#i-grip"/>')).toBe(true);
    expect(isIconSymbolConsumed("i-grip", "const x = 1;")).toBe(false);
  });

  it("裸字符串消费路径承重：只被 icon(name) 喂、无 <use> 也判活", () => {
    expect(
      isIconSymbolConsumed("i-tree", 'docKindIcons = { mindmap: "tree" };'),
    ).toBe(true);
    expect(isIconSymbolConsumed("i-volume", "const x = 1;")).toBe(false);
  });
});

describe("④ 反向自证：把一枚案发孤儿塞回 sprite ⇒ 判据当场抓", () => {
  it('塞回 `<symbol id="i-download">`（无消费路径）⇒ 判据抓出那 1 枚', () => {
    const orphans = findOrphanIconSymbols(
      defFiles().map((f) =>
        f.path === "packages/web/public/group.html"
          ? {
              ...f,
              text:
                f.text +
                '\n<symbol id="i-download" viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5"/></symbol>\n',
            }
          : f,
      ),
      readerText(),
    );
    expect(
      orphans.filter((o) => o.id === "i-download"),
      "塞回去的孤儿 symbol 必须被抓住",
    ).toHaveLength(1);
  });

  it("当前读法面里也没有任何消费路径指 i-download（确是孤儿）", () => {
    const orphans = findOrphanIconSymbols(
      [
        {
          path: "packages/web/public/group.html",
          text: '<symbol id="i-download"></symbol>',
        },
      ],
      readerText(),
    );
    expect(orphans.map((o) => o.id)).toContain("i-download");
  });
});
