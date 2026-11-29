/**
 * JS 里按 id 取元素的写法必须指向真被造出来的 id —— 判据在
 * dom-id-pointer.ts，理由写在那儿。
 *
 * 四段，各挡各的：
 *  ① 取材面非空（漏扫会让 ② 恒绿）。
 *  ② 今天全语料 0 条死指针（group.js:939 那条 `#workspace` 已删；4 个 h() 造的
 *     活 id 靠 hprop 判据保住，不误报）。
 *  ③ 判据自己承重 —— 合成一条「取一个没造的 id」必须报；造过（attr 或 hprop）
 *     的 id 取它必须不报。不报的判据是装饰。
 *  ④ 反向自证 —— 把案发那天的 `$("#workspace")` 塞回去 ⇒ 判据当场抓那一处。
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  collectDomIdPointers,
  type DomIdSourceFile,
  findDeadDomIdPointers,
} from "./dom-id-pointer.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PUB = "packages/web/public";

const corpus = (): DomIdSourceFile[] =>
  readdirSync(join(REPO_ROOT, PUB))
    .filter((f) => /\.(js|html)$/.test(f))
    .map((f) => ({
      path: relative(REPO_ROOT, join(PUB, f))
        .split(String.fromCharCode(92))
        .join("/"),
      text: readFileSync(join(REPO_ROOT, PUB, f), "utf8"),
    }));

describe("① 取材面非空（漏扫会让 ② 恒绿）", () => {
  it("五个前端文件都在扫描面里", () => {
    const paths = corpus().map((f) => f.path);
    expect(paths.length).toBeGreaterThanOrEqual(5);
    for (const name of [
      "packages/web/public/group.js",
      "packages/web/public/group.html",
      "packages/web/public/app.js",
    ]) {
      expect(paths, `取材面缺了 ${name}`).toContain(name);
    }
  });

  it("确实采到 id 指针（不是 0 条取材）", () => {
    const all = corpus().flatMap((f) => collectDomIdPointers(f));
    expect(all.length).toBeGreaterThanOrEqual(40);
  });
});

describe("② 全语料：今天没有一条死指针", () => {
  it("⭐ 0 条死指针（照 0094 把 `#workspace` 那种改指真元素）", () => {
    const dead = findDeadDomIdPointers(corpus());
    expect(
      dead.map((d) => `${d.file}:${d.line} #${d.id} [${d.form}]`),
      "按 id 取了一个从未被造出的 id（照 0094 改成真的类选择器/造出这个 id）",
    ).toEqual([]);
  });
});

describe("③ 判据承重：合成取法必须被抓，造过的必须放过", () => {
  it("取一个没造的 id ⇒ 报 1 条", () => {
    const dead = findDeadDomIdPointers([
      { path: "packages/web/public/a.js", text: 'const x = $("#ghostPane");' },
      { path: "packages/web/public/a.html", text: '<div id="realPane"></div>' },
    ]);
    expect(dead).toHaveLength(1);
    expect(dead[0]?.id).toBe("ghostPane");
  });

  it("取一个 attr 造过的 id ⇒ 不报", () => {
    const dead = findDeadDomIdPointers([
      { path: "packages/web/public/a.js", text: 'const x = $("#realPane");' },
      { path: "packages/web/public/a.html", text: '<div id="realPane"></div>' },
    ]);
    expect(dead).toEqual([]);
  });

  it("取一个 h() 对象字面量造过的 id ⇒ 不报（hprop 判据承重）", () => {
    const dead = findDeadDomIdPointers([
      {
        path: "packages/web/public/a.js",
        text: 'const x = $("#builderPane");',
      },
      {
        path: "packages/web/public/b.js",
        text: 'const el = h("div", { id: "builderPane" });',
      },
    ]);
    expect(dead).toEqual([]);
  });

  it("getElementById 取法同样受管", () => {
    const dead = findDeadDomIdPointers([
      {
        path: "packages/web/public/a.js",
        text: 'const x = document.getElementById("ghostPane");',
      },
      { path: "packages/web/public/a.html", text: '<div id="realPane"></div>' },
    ]);
    expect(dead).toHaveLength(1);
    expect(dead[0]?.form).toBe("getElementById");
    expect(dead[0]?.id).toBe("ghostPane");
  });
});

describe("④ 真语料锚点 + 反向自证", () => {
  it("4 个靠 h() 造的活 id 不被误报，且确实被采到", () => {
    const files = corpus();
    const js = files.flatMap((f) => collectDomIdPointers(f));
    for (const id of [
      "docListToggle",
      "saveDocument",
      "hireSkills",
      "hireExecutors",
    ]) {
      expect(
        js.filter((p) => p.id === id).length,
        `${id} 的指针应被采到`,
      ).toBeGreaterThanOrEqual(1);
    }
    const dead = findDeadDomIdPointers(files);
    for (const id of [
      "docListToggle",
      "saveDocument",
      "hireSkills",
      "hireExecutors",
    ]) {
      expect(
        dead.filter((d) => d.id === id),
        `${id} 是 h() 造的活 id，不得误报`,
      ).toEqual([]);
    }
  });

  it("反向自证：把案发那天的 `#workspace` 塞回去 ⇒ 判据当场抓", () => {
    const files = corpus();
    const withCase = files.map((f) =>
      f.path === "packages/web/public/group.js"
        ? {
            ...f,
            text:
              f.text + '\n$("#workspace")?.classList.remove("list-open");\n',
          }
        : f,
    );
    const dead = findDeadDomIdPointers(withCase);
    expect(
      dead.filter((d) => d.id === "workspace"),
      "案发字面 `#workspace` 塞回去必须被抓住",
    ).toHaveLength(1);
  });

  it("当前语料里已无指向 `#workspace` 的指针（案发字面不复现）", () => {
    const js = corpus().flatMap((f) => collectDomIdPointers(f));
    expect(
      js.filter((p) => p.id === "workspace"),
      "#workspace 是案发那天的死指针，删完不应再出现",
    ).toEqual([]);
  });
});
