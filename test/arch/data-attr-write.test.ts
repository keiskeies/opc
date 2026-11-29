/**
 * JS 往元素 dataset 上写的键，必须至少被 CSS 属性选择器引用、或被 JS 读回 ——
 * 判据在 data-attr-write.ts，理由写在那儿。
 *
 * 四段，各挡各的（照 0094/0095 的四段十发形状）：
 *  ① 取材面非空（漏扫会让 ② 恒绿）。
 *  ② 今天全语料 0 条死 data-键写（group.js:9366 那条 `dataset.personalStatus` 已删；
 *     draftBody/mode/theme 靠 JS 读回或 CSS `[data-x]` 保住，themeState/nextTheme 是
 *     theme.js:124 文档化保留位，不误报）。
 *  ③ 判据自己承重 —— 合成一条「写一个没被引用也没被读的键」必须报；
 *     CSS 属性选择器引用过 / JS 读回过 / 比较取值都是读，各必须放过。
 *  ④ 真语料锚点 + 反向自证 —— 案发那天的 `dataset.personalStatus` 塞回去 ⇒ 判据当场抓。
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  collectDataAttrWrites,
  type DataAttrSourceFile,
  distinctWrittenDataAttrs,
  findDeadDataAttrWrites,
} from "./data-attr-write.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PUB = "packages/web/public";

const normPath = (abs: string): string =>
  relative(REPO_ROOT, abs).split(String.fromCharCode(92)).join("/");

/** 手写的顶层 .js（writer 语料；vendor 在子目录，不进取材面）。 */
const jsWriters = (): DataAttrSourceFile[] =>
  readdirSync(join(REPO_ROOT, PUB))
    .filter((f) => f.endsWith(".js"))
    .map((f) => ({
      path: normPath(join(PUB, f)),
      text: readFileSync(join(REPO_ROOT, PUB, f), "utf8"),
    }));

/** 递归收全部 .css（justifier 语料；含 vendor，消费者是谁都算）。 */
const cssJustifiers = (): DataAttrSourceFile[] => {
  const out: DataAttrSourceFile[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith(".css")) {
        out.push({ path: normPath(full), text: readFileSync(full, "utf8") });
      }
    }
  };
  walk(join(REPO_ROOT, PUB));
  return out;
};

describe("① 取材面非空（漏扫会让 ② 恒绿）", () => {
  it("手写 writer 文件在 JS 面、主 CSS 在 justifier 面", () => {
    const js = jsWriters().map((f) => f.path);
    expect(js.length).toBeGreaterThanOrEqual(4);
    for (const name of [
      "packages/web/public/group.js",
      "packages/web/public/app.js",
      "packages/web/public/theme.js",
    ]) {
      expect(js, `writer 面缺了 ${name}`).toContain(name);
    }
    const css = cssJustifiers().map((f) => f.path);
    for (const name of [
      "packages/web/public/group.css",
      "packages/web/public/admin.css",
    ]) {
      expect(css, `justifier 面缺了 ${name}`).toContain(name);
    }
  });

  it("确实采到 data-键写（不是 0 条取材）", () => {
    expect(distinctWrittenDataAttrs(jsWriters()).size).toBeGreaterThanOrEqual(
      4,
    );
  });
});

describe("② 全语料：今天没有一条死 data-键写", () => {
  it("⭐ 0 条死写（照 0096 把 `personalStatus` 那种空写删掉，或给它接上消费者）", () => {
    const dead = findDeadDataAttrWrites(jsWriters(), cssJustifiers());
    expect(
      dead.map((d) => `${d.file}:${d.line} dataset.${d.attr}`),
      "写了个既没被任何 CSS 属性选择器引用、也没被任何 JS 读回、又不是文档化保留位的 data-键（照 0096 删掉，或接上消费者）",
    ).toEqual([]);
  });
});

describe("③ 判据承重：合成写法必须被抓，被引用/被读回的必须放过", () => {
  const oneJs = (text: string): DataAttrSourceFile[] => [
    { path: "packages/web/public/a.js", text },
  ];
  const noCss: DataAttrSourceFile[] = [];
  const cssWith = (text: string): DataAttrSourceFile[] => [
    { path: "packages/web/public/a.css", text },
  ];

  it("写一个既没被引用也没被读的键 ⇒ 报 1 条", () => {
    const dead = findDeadDataAttrWrites(
      oneJs("el.dataset.ghostStatus = state.status;"),
      noCss,
    );
    expect(dead).toHaveLength(1);
    expect(dead[0]?.attr).toBe("ghostStatus");
  });

  it("写一个被 CSS 属性选择器引用过的键 ⇒ 不报（css 判据承重，驼峰→kebab）", () => {
    const dead = findDeadDataAttrWrites(
      oneJs("el.dataset.realStatus = v;"),
      cssWith('[data-real-status="x"] { color: red; }'),
    );
    expect(dead).toEqual([]);
  });

  it("写一个被 JS 读回过的键 ⇒ 不报（js 读者判据承重）", () => {
    const dead = findDeadDataAttrWrites(
      oneJs("el.dataset.stateCls = on;\nif (el.dataset.stateCls) mark();"),
      noCss,
    );
    expect(dead).toEqual([]);
  });

  it("把键拿去比较/取值（===、??、传参）都算读，不误判成死写", () => {
    const dead = findDeadDataAttrWrites(
      oneJs(
        'el.dataset.m = a;\nconst k = el.dataset.m ?? "d";\nif (el.dataset.m === "x") go();',
      ),
      noCss,
    );
    expect(dead).toEqual([]);
  });

  it("驼峰写对应 kebab 属性选择器仍算被引用（别假红，0007 §4.1）", () => {
    const dead = findDeadDataAttrWrites(
      oneJs("el.dataset.editorMode = m;"),
      cssWith('.panes[data-editor-mode="split"] { display: none; }'),
    );
    expect(dead).toEqual([]);
  });
});

describe("④ 真语料锚点 + 反向自证", () => {
  it("5 个真键不被误报（3 个靠 JS 读回/CSS 保住 + 2 个文档化保留位）", () => {
    const js = jsWriters();
    const css = cssJustifiers();
    const dead = findDeadDataAttrWrites(js, css);
    for (const attr of [
      "draftBody",
      "mode",
      "theme",
      "themeState",
      "nextTheme",
    ]) {
      expect(
        dead.filter((d) => d.attr === attr),
        `dataset.${attr} 是活线或文档化保留位，不得误报`,
      ).toEqual([]);
    }
  });

  it("反向自证：把案发那天的 `dataset.personalStatus` 塞回去 ⇒ 判据当场抓", () => {
    const js = jsWriters().map((f) =>
      f.path === "packages/web/public/group.js"
        ? {
            ...f,
            text:
              f.text +
              '\n  $(".profile-button").dataset.personalStatus = state.personalStatus;\n',
          }
        : f,
    );
    const dead = findDeadDataAttrWrites(js, cssJustifiers());
    expect(
      dead.filter((d) => d.attr === "personalStatus"),
      "案发字面 `dataset.personalStatus` 塞回去必须被抓住",
    ).toHaveLength(1);
  });

  it("当前语料里已无 `dataset.personalStatus` 写（案发字面不复现）", () => {
    const writes = jsWriters().flatMap((f) => collectDataAttrWrites(f));
    expect(
      writes.filter((w) => w.attr === "personalStatus"),
      "personalStatus 是案发那天的死写，删完不应再出现",
    ).toEqual([]);
  });
});
