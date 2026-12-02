/**
 * 手写 CSS 死规则守卫（0097）—— 0095 的镜像：
 * 一条手写 CSS 规则选了一个类名 `.x`，却没有代码会真的产生这个类 ⇒ 死字节。
 * 判据与「为什么用子串、为什么具名保留 kind-」写在 css-rule-dead.ts 头部。
 *
 * 四段，各挡各的（照 0095 的形状）：
 *  ① 取材面非空（漏扫会让 ② 恒绿）。
 *  ② 今天全语料 0 条死规则（唯一会被子串判据误判成死的 kind-* 已由具名保留族接住）。
 *  ③ 判据自己承重 —— 合成一条「选了一个没人产生的类」必须报；被源码产生过 / 落在
 *     具名保留族里，各必须放过。
 *  ④ 真语料锚点 + 反向自证 —— 把一条真孤儿规则塞进去 ⇒ 判据当场抓；kind-* 不被误报。
 */
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  type ClassSourceFile,
  distinctCssClasses,
  findDeadCssRules,
} from "./css-rule-dead.js";
import { isRuntimeFixture } from "./run-fixtures.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PUB = "packages/web/public";

const normPath = (abs: string): string =>
  relative(REPO_ROOT, abs).split(String.fromCharCode(92)).join("/");

/** 4 份顶层手写 CSS（取材面；vendor CSS 不在内）。 */
const topCssFiles = (): ClassSourceFile[] =>
  ["group.css", "admin.css", "theme.css", "tw.css"].map((f) => ({
    path: normPath(join(PUB, f)),
    text: readFileSync(join(REPO_ROOT, PUB, f), "utf8"),
  }));

/**
 * 生产者语料：packages 下全部源码（js/ts/tsx/html/mjs，含 vendor，不含
 * node_modules / dist / .tmp）。拼成一份大字符串喂给子串判据。
 *
 * `.tmp` 必须跳：它是测试夹具根（packages/hub/.tmp，fixture-dir.ts 的
 * FIXTURE_ROOT_REL 相对 packages/hub/test/fixtures 解析而来），并发测试会在
 * afterAll 里整目录 rmSync —— walk 恰好路过被删的兄弟目录会读进半删状态而抛
 * ENOENT（0120 §9 登记的 flake，round451 复现/修复）。
 * 与 plan-refs（round364）、doc-refs 等其它 walk 跳过 `.tmp` 的守卫同一格。
 */
const skipDir = (name: string): boolean =>
  name === "node_modules" || name === "dist" || name === ".tmp";

/**
 * 递归收 `root` 下全部源码文件（js/ts/tsx/html/mjs，含 vendor，不含
 * node_modules / dist / .tmp）；返回相对 root 的 posix 路径。
 *
 * 根可注入：跳过名单要有判据，而真仓库里「被跳过的目录里恰好没有源码」会假绿
 * 掉整条排除 —— 所以用临时树造出「里面确实有文件」的形状来锁接线
 * （同 plan-refs collect 的 round364 修法）。
 */
const collectSourceFiles = (root: string): string[] => {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (skipDir(entry.name)) continue;
        walk(full);
      } else if (
        /\.(js|ts|tsx|html|mjs)$/.test(entry.name) &&
        !isRuntimeFixture(entry.name)
      ) {
        out.push(relative(root, full).split(String.fromCharCode(92)).join("/"));
      }
    }
  };
  walk(root);
  return out;
};

const sourceCorpus = (): string =>
  collectSourceFiles(join(REPO_ROOT, "packages"))
    .map((rel) => readFileSync(join(REPO_ROOT, "packages", rel), "utf8"))
    .join("\n");

describe("① 取材面非空（漏扫会让 ② 恒绿）", () => {
  it("4 份顶层 CSS 在取材面（group 最大，缺一份 = 语料被改窄）", () => {
    const paths = topCssFiles().map((f) => f.path);
    for (const name of [
      "packages/web/public/group.css",
      "packages/web/public/admin.css",
      "packages/web/public/theme.css",
      "packages/web/public/tw.css",
    ]) {
      expect(paths, `取材面缺了 ${name}`).toContain(name);
    }
  });

  it("确实采到类选择器（不是 0 条取材），且体量有下限", () => {
    const classes = distinctCssClasses(topCssFiles());
    expect(classes.size).toBeGreaterThanOrEqual(300);
  });

  it("生产者语料非空（空语料会让所有类都被判死 = 假红一片）", () => {
    expect(sourceCorpus().length).toBeGreaterThan(100_000);
  });
});

describe("② 全语料：今天没有一条死手写 CSS 规则", () => {
  it("⭐ 0 条死规则（选了一个没人产生的类 ⇒ 死字节；vendor 族与 kind-* 保留族已被谓词内排除）", () => {
    const dead = findDeadCssRules(topCssFiles(), sourceCorpus());
    expect(dead, "有死手写 CSS 规则（选了一个没人产生的类）").toEqual([]);
  });

  it("kind-* 这条保留族今天确实在取材面里（保留条目不是无主装饰）", () => {
    const kinds = [...distinctCssClasses(topCssFiles())];
    for (const k of [
      "kind-doc",
      "kind-sheet",
      "kind-markdown",
      "kind-mindmap",
    ]) {
      expect(kinds, `保留族的 ${k} 不在取材面里，保留条目是死的`).toContain(k);
    }
  });
});

describe("③ 判据承重：合成死规则必须被抓，被产生/被保留的必须放过", () => {
  const cssWith = (text: string): ClassSourceFile[] => [
    { path: "packages/web/public/a.css", text },
  ];

  it("选了一个从没被任何源码产生的类 ⇒ 报 1 条", () => {
    const dead = findDeadCssRules(
      cssWith(".ghostRule { color: red; }"),
      "const x = 1;",
    );
    expect(dead).toHaveLength(1);
    expect(dead[0]?.cls).toBe("ghostRule");
  });

  it("选的类被源码产生过（字面量/插值/拼接都行）⇒ 不报（子串判据承重）", () => {
    const dead = findDeadCssRules(
      cssWith(".conversation-item { display: grid; }"),
      'h("div", { class: "conversation-item" });',
    );
    expect(dead).toEqual([]);
  });

  it("选的类落在具名保留族（kind-）⇒ 不报，哪怕字面 token 在源码里不出现", () => {
    const dead = findDeadCssRules(
      cssWith(".kind-markdown { display: flex; }"),
      "const t = 1;",
    );
    expect(dead).toEqual([]);
  });

  it("选的类落在 vendor 族（x-spreadsheet-）⇒ 不报（产生方是第三方库）", () => {
    const dead = findDeadCssRules(
      cssWith(".x-spreadsheet-toolbar { height: 40px; }"),
      "const t = 1;",
    );
    expect(dead).toEqual([]);
  });
});

describe("④ 真语料锚点 + 反向自证", () => {
  it("walk 跳过名单接线：node_modules / dist / .tmp 里的源码不收，普通子目录照常收", () => {
    // round451：sourceCorpus 的 walk 一度只跳 node_modules/dist，漏跳 .tmp ——
    // .tmp 是测试夹具根（packages/hub/.tmp），并发里被整棵 rmSync，walk
    // 路过读了半删的兄弟目录就抛 ENOENT（0120 §9 登记的 flake，round451 复现）。
    // 真仓库里「被跳目录恰好没源码」会让单测假绿，所以用临时树在【被跳目录里
    // 各放一个源码文件】来锁接线（同 plan-refs collect 的 round364 修法）。
    const root = mkdtempSync(join(tmpdir(), "css-dead-skip-"));
    try {
      const put = (dir: string, name: string): void => {
        mkdirSync(join(root, dir), { recursive: true });
        writeFileSync(join(root, dir, name), "const t = 1;\n", "utf8");
      };
      put("a", "ok.ts");
      put("a/b", "nested.js");
      put("node_modules", "dep.ts");
      put("dist", "bundle.js");
      put(".tmp", "junk.mjs");
      // 夹具根的标准形状 <名字>-<pid> 挂在 packages/hub/.tmp 下：
      // 整棵 .tmp 被跳过，这层的文件自然也进不来。
      put(join(".tmp", "backup-4242", "packages", "hub"), "w.ts");
      expect(collectSourceFiles(root).sort()).toEqual([
        "a/b/nested.js",
        "a/ok.ts",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("反向自证：把一条真孤儿规则塞进 group.css ⇒ 判据当场抓", () => {
    const files = topCssFiles().map((f) =>
      f.path === "packages/web/public/group.css"
        ? { ...f, text: f.text + "\n.zz-never-produced { margin: 0; }\n" }
        : f,
    );
    const dead = findDeadCssRules(files, sourceCorpus());
    expect(
      dead.filter((d) => d.cls === "zz-never-produced"),
      "塞进去的孤儿类必须被抓住",
    ).toHaveLength(1);
  });

  it("当前取材面里没有 `zz-never-produced`（反向字面不复现）", () => {
    expect(
      [...distinctCssClasses(topCssFiles())],
      "zz-never-produced 是塞进去那发的字面，删完不应再出现",
    ).not.toContain("zz-never-produced");
  });
});
