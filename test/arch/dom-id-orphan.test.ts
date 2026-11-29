/**
 * DOM 元素 id 孤儿守卫（0098）—— 0094 的镜像：
 * 一个【被造出来】的元素 id，却被没有任何机制（CSS/选择器/锚点/`$`助手/e2e/aria/datalist）
 * 读 ⇒ 那枚 id 属性是死字节。判据与「为什么 e2e 也算读者、为什么 i- 族图标 / 路由键具名保留」
 * 写在 dom-id-orphan.ts 头部。
 *
 * 四段，各挡各的（照 0094/0097 的形状）：
 *  ① 取材面非空（漏扫会让 ② 恒绿）。
 *  ② 今天全语料 0 枚孤儿（案发 6 枚已删；i-* 图标与路由/分区数据键走保留族不误报）。
 *  ③ 判据自己承重 —— 合成一枚「造了没人读的 id」必须报；被任一读法引用 / 落在保留族，
 *     各必须放过（e2e 读者那一发单独承重）。
 *  ④ 反向自证 —— 把一枚案发孤儿 id 塞回语料 ⇒ 判据当场抓；当前语料里没有它。
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  distinctProducedElementIds,
  findOrphanDomIds,
  type OrphanIdSourceFile,
} from "./dom-id-orphan.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PUB = "packages/web/public";
const E2E = "test/e2e";

const normPath = (abs: string): string =>
  relative(REPO_ROOT, abs).split(String.fromCharCode(92)).join("/");

/** 造法面：public 的 html + js（id 属性与 h() 字面量都产在这里）。 */
const defFiles = (): OrphanIdSourceFile[] =>
  readdirSync(join(REPO_ROOT, PUB))
    .filter((f) => /\.(html|js)$/.test(f))
    .map((f) => ({
      path: normPath(join(PUB, f)),
      text: readFileSync(join(REPO_ROOT, PUB, f), "utf8"),
    }));

/**
 * 读法面：public 的 css + js + html，再加 e2e spec（`page.locator("#…")` 是真读者）。
 * 拼成一份大串喂给 hasAnyReader。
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
    for (const name of [
      "packages/web/public/group.js",
      "packages/web/public/group.html",
    ]) {
      expect(paths, `造法面缺了 ${name}`).toContain(name);
    }
    expect(readerText().length, "读法面不该是空串").toBeGreaterThan(100_000);
  });

  it("确实采到元素 id（不是 0 条取材），体量有下限", () => {
    expect(distinctProducedElementIds(defFiles()).size).toBeGreaterThanOrEqual(
      40,
    );
  });
});

describe("② 全语料：今天没有一枚孤儿元素 id", () => {
  it("⭐ 0 枚孤儿（i-* 图标与路由/分区数据键已被保留族内排除，e2e 读者已进读法面）", () => {
    const orphans = findOrphanDomIds(defFiles(), readerText());
    expect(
      orphans.map((o) => `${o.file}:${o.line} #${o.id}`),
      "有造了却没人读的元素 id（照 0098 删掉那枚 id 属性，或给它接上读者）",
    ).toEqual([]);
  });

  it("案发 6 枚孤儿 id 已从造法面删掉（反向字面不复现）", () => {
    const produced = [...distinctProducedElementIds(defFiles())];
    for (const id of [
      "themeToggleButton",
      "navRail",
      "docDrawer",
      "docDraftRestore",
      "docDraftDiscard",
      "group-danger",
    ]) {
      expect(
        produced,
        `${id} 是案发那天的孤儿 id，删完不应再被造出`,
      ).not.toContain(id);
    }
  });
});

describe("③ 判据承重：造了没人读必须被抓，被读/被保留必须放过", () => {
  const reader = (text: string): string => text;

  it("造了一枚没有任何读法引用的 id ⇒ 报 1 条（承重）", () => {
    const orphans = findOrphanDomIds(
      [
        {
          path: "packages/web/public/a.js",
          text: 'const el = h("div", { id: "ghostPane" });',
        },
      ],
      reader("const x = 1;"),
    );
    expect(orphans).toHaveLength(1);
    expect(orphans[0]?.id).toBe("ghostPane");
  });

  it("造的 id 被选择器读法引用（$ 助手按 #id 取）⇒ 不报", () => {
    const orphans = findOrphanDomIds(
      [
        {
          path: "packages/web/public/a.js",
          text: 'const el = h("div", { id: "livePane" });',
        },
      ],
      reader('const x = $("#livePane");'),
    );
    expect(orphans).toEqual([]);
  });

  it("造的 id 只被 e2e 的 page.locator 按 #id 定位 ⇒ 不报（e2e 读者承重）", () => {
    const orphans = findOrphanDomIds(
      [
        {
          path: "packages/web/public/a.js",
          text: 'const el = h("button", { id: "loadOlder" });',
        },
      ],
      reader('await page.locator("#loadOlder").click();'),
    );
    expect(orphans).toEqual([]);
  });

  it("造的 id 落在保留族（路由/分区数据键）⇒ 不报，哪怕本读法 0 命中", () => {
    const orphans = findOrphanDomIds(
      [
        {
          path: "packages/web/public/a.js",
          text: 'const r = { id: "today", label: "今日" };',
        },
      ],
      reader("const x = 1;"),
    );
    expect(orphans).toEqual([]);
  });

  it("造的 id 落在保留族（i-* 图标）⇒ 不报", () => {
    const orphans = findOrphanDomIds(
      [
        {
          path: "packages/web/public/a.html",
          text: '<symbol id="i-ghost"></symbol>',
        },
      ],
      reader("const x = 1;"),
    );
    expect(orphans).toEqual([]);
  });
});

describe("④ 反向自证：把一枚案发孤儿塞回去 ⇒ 判据当场抓", () => {
  it('塞回 `id="themeToggleButton"`（无读者）⇒ 判据抓出那 1 枚', () => {
    const orphans = findOrphanDomIds(
      defFiles().map((f) =>
        f.path === "packages/web/public/group.html"
          ? {
              ...f,
              text:
                f.text +
                '\n<button id="themeToggleButton" data-theme-toggle></button>\n',
            }
          : f,
      ),
      readerText(),
    );
    expect(
      orphans.filter((o) => o.id === "themeToggleButton"),
      "塞回去的孤儿 id 必须被抓住",
    ).toHaveLength(1);
  });

  it("当前读法面里也没有任何读者指 `#themeToggleButton`（确是孤儿）", () => {
    const orphans = findOrphanDomIds(
      [
        {
          path: "packages/web/public/group.html",
          text: '<button id="themeToggleButton"></button>',
        },
      ],
      readerText(),
    );
    expect(orphans.map((o) => o.id)).toContain("themeToggleButton");
  });
});
