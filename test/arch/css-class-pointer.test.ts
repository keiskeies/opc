/**
 * JS 往元素上写的类名，必须至少被一条 CSS 规则引用、或被一处 JS 读回 ——
 * 判据在 css-class-pointer.ts，理由写在那儿。
 *
 * 四段，各挡各的（照 0094 的四段十发形状，本发 9 发）：
 *  ① 取材面非空（漏扫会让 ② 恒绿）。
 *  ② 今天全语料 0 条死类名写（group.js:1913 那条 `is-collapsed` 已删；
 *     17 个真类名靠 CSS/JS 判据保住，不误报）。
 *  ③ 判据自己承重 —— 合成一条「写一个没被引用也没被读的类名」必须报；
 *     CSS 引用过 / JS 读回过 / 链式选择器引用过，各必须放过。
 *  ④ 真语料锚点 + 反向自证 —— 案发那天的 `is-collapsed` 塞回去 ⇒ 判据当场抓。
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  type ClassSourceFile,
  collectClassWrites,
  distinctWrittenClasses,
  findDeadClassWrites,
} from "./css-class-pointer.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PUB = "packages/web/public";

const normPath = (abs: string): string =>
  relative(REPO_ROOT, abs).split(String.fromCharCode(92)).join("/");

/** 手写的顶层 .js（writer 语料；vendor 在子目录，不进取材面）。 */
const jsWriters = (): ClassSourceFile[] =>
  readdirSync(join(REPO_ROOT, PUB))
    .filter((f) => f.endsWith(".js"))
    .map((f) => ({
      path: normPath(join(PUB, f)),
      text: readFileSync(join(REPO_ROOT, PUB, f), "utf8"),
    }));

/** 递归收全部 .css（justifier 语料；含 vendor，消费者是谁都算）。 */
const cssJustifiers = (): ClassSourceFile[] => {
  const out: ClassSourceFile[] = [];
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

  it("确实采到类名写（不是 0 条取材）", () => {
    expect(distinctWrittenClasses(jsWriters()).size).toBeGreaterThanOrEqual(15);
  });
});

describe("② 全语料：今天没有一条死类名写", () => {
  it("⭐ 0 条死写（照 0095 把 `is-collapsed` 那种空写删掉，或给它接上消费者）", () => {
    const dead = findDeadClassWrites(jsWriters(), cssJustifiers());
    expect(
      dead.map((d) => `${d.file}:${d.line} .${d.cls} [${d.form}]`),
      "写了个既没被任何 CSS 规则引用、也没被任何 JS 读回的类名（照 0095 删掉，或接上消费者）",
    ).toEqual([]);
  });
});

describe("③ 判据承重：合成写法必须被抓，被引用/被读回的必须放过", () => {
  const oneJs = (text: string): ClassSourceFile[] => [
    { path: "packages/web/public/a.js", text },
  ];
  const noCss: ClassSourceFile[] = [];
  const cssWith = (text: string): ClassSourceFile[] => [
    { path: "packages/web/public/a.css", text },
  ];

  it("写一个既没被引用也没被读的类名 ⇒ 报 1 条", () => {
    const dead = findDeadClassWrites(
      oneJs(
        'const el = document.querySelector("#x"); el.classList.add("ghostCls");',
      ),
      noCss,
    );
    expect(dead).toHaveLength(1);
    expect(dead[0]?.cls).toBe("ghostCls");
  });

  it("写一个被 CSS 规则引用过的类名 ⇒ 不报（css 判据承重）", () => {
    const dead = findDeadClassWrites(
      oneJs('el.classList.add("realCls");'),
      cssWith(".realCls { color: red; }"),
    );
    expect(dead).toEqual([]);
  });

  it("写一个被 JS 读回过的类名 ⇒ 不报（js 读者判据承重）", () => {
    const dead = findDeadClassWrites(
      oneJs(
        'el.classList.toggle("stateCls", on);\nif (el.classList.contains("stateCls")) mark();',
      ),
      noCss,
    );
    expect(dead).toEqual([]);
  });

  it("类名只被链式选择器 .a.b 引用 ⇒ 仍算被引用（别假红，0007 §4.1）", () => {
    const dead = findDeadClassWrites(
      oneJs('el.classList.toggle("list-collapsed", on);'),
      cssWith(".workspace.list-collapsed { width: 0; }"),
    );
    expect(dead).toEqual([]);
  });
});

describe("④ 真语料锚点 + 反向自证", () => {
  it("17 个真类名不被误报（抽查 CSS 判据保住的那几个）", () => {
    const js = jsWriters();
    const css = cssJustifiers();
    const dead = findDeadClassWrites(js, css);
    for (const cls of [
      "list-collapsed",
      "list-open",
      "nav-collapsed",
      "rich-editor",
      "admin-off",
      "drawer-open",
    ]) {
      expect(
        dead.filter((d) => d.cls === cls),
        `.${cls} 被 CSS 判据保住，不得误报`,
      ).toEqual([]);
    }
  });

  it("反向自证：把案发那天的 `is-collapsed` 塞回去 ⇒ 判据当场抓", () => {
    const js = jsWriters().map((f) =>
      f.path === "packages/web/public/group.js"
        ? {
            ...f,
            text:
              f.text +
              '\n  toggle.classList.toggle("is-collapsed", collapsed);\n',
          }
        : f,
    );
    const dead = findDeadClassWrites(js, cssJustifiers());
    expect(
      dead.filter((d) => d.cls === "is-collapsed"),
      "案发字面 `is-collapsed` 塞回去必须被抓住",
    ).toHaveLength(1);
  });

  it("当前语料里已无 `is-collapsed` 写（案发字面不复现）", () => {
    const writes = jsWriters().flatMap((f) => collectClassWrites(f));
    expect(
      writes.filter((w) => w.cls === "is-collapsed"),
      "is-collapsed 是案发那天的死写，删完不应再出现",
    ).toEqual([]);
  });
});
