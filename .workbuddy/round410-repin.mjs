// round410 重钉（0090）：group.js 两处行内改写 + 一次行内扩张 + 尾部纯追加：
//  · HEAD 6423（`toast("头像图片已上传，点保存按钮生效。");`）⇒ 3 行（6423–6425）⇒ 之下全体 +2；
//  · HEAD 6479（`toast("文档已导入");`）⇒ 1 行（工作树 6481，只吃上面那 +2）；
//  · HEAD 9748（`boot();`）之后纯追加 9 行（fmtBytes 那一截），HEAD 行号最大 9748 ⇒ 不参与映射。
// spec 纯追加在最后 5439 行之后（+161 行）⇒ HEAD 行号全体恒等。
// 服务端 service.ts / contracts / 台账之外的源码本轮零坐标改动 ⇒ 不进映射面。
//  门 0   映射整文件自证：除 replaced 点名的改写行外，HEAD 每一行必须逐字节落在映射位；
//  门 0.5 落在改写行上的【HEAD 面】旧坐标 = 旧值已废，必须点名交人工（预期 0 处）。扫描面
//        是 HEAD 版的 docs/** 与 SNAP（git show HEAD:）：本轮新写的台账/INDEX 引用的正是
//        新值，扫工作树会把它们误报成旧坐标。
//  门 1   坐标集合等势（单趟搬运不许碰撞）+ 落盘只认 HEAD 面已有坐标。
// 默认 dry-run。
import fs from "node:fs";
import { execFileSync } from "node:child_process";

const APPLY = process.argv.includes("--apply");
const SNAP_PATH = "test/arch/doc-refs.test.ts";

const TARGETS = [
  {
    rel: "packages/web/public/group.js",
    re: /packages\/web\/public\/group\.js:(\d+)/gu,
    // git diff -U0：@@ -6423 +6423,3 @@ / @@ -6479 +6481 @@ / @@ -9748,0 +9751,9 @@
    steps: [
      { after: 6423, add: 2 },
      { after: 9748, add: 9 },
    ],
    replaced: [6423, 6479],
  },
  {
    rel: "test/e2e/group-workbench.spec.ts",
    re: /test\/e2e\/group-workbench\.spec\.ts:(\d+)/gu,
    // git diff -U0：@@ -5439,0 +5440,161 @@ —— HEAD 5439 行之后纯追加 161 行，HEAD 行全体不动。
    steps: [{ after: 5439, add: 161 }],
    replaced: [],
  },
];

const docs = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (["node_modules", ".git", ".tmp", "dist"].includes(e.name)) continue;
    const p = `${d}/${e.name}`;
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".md")) docs.push(p);
  }
})("docs");
const files = [...docs, SNAP_PATH];

let sites = 0;
for (const t of TARGETS) {
  const cur = fs.readFileSync(t.rel, "utf8").split("\n");
  const head = execFileSync("git", ["show", `HEAD:${t.rel}`], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }).split("\n");
  const move = (n) =>
    n + t.steps.filter((s) => n > s.after).reduce((a, s) => a + s.add, 0);

  // —— 门 0：映射整文件自证。
  let mapBad = 0;
  for (let i = 1; i <= head.length; i++) {
    if (t.replaced.includes(i)) continue;
    if ((head[i - 1] ?? "") !== (cur[move(i) - 1] ?? "")) mapBad++;
  }
  if (mapBad !== 0) {
    console.log(
      `⛔ [${t.rel}] 映射自证不符 ${mapBad} 行 —— 分档与真实 diff 不一致，停`,
    );
    process.exit(3);
  }
  const totalAdd = t.steps.reduce((a, s) => a + s.add, 0);
  if (cur.length - head.length !== totalAdd) {
    console.log(
      `⛔ [${t.rel}] 行数差 ${cur.length - head.length} ≠ 分档和 ${totalAdd} —— 停`,
    );
    process.exit(3);
  }
  console.log(
    `门 0 过 [${t.rel}]：HEAD ${head.length - 1} 行（wc -l）映射后非改写行 0 行不符，净增 ${totalAdd} ⇒ 工作树 ${cur.length - 1} 行；改写行点名：${t.replaced.join(",") || "无"}`,
  );

  // —— 门 0.5：HEAD 面里落在被改写行上的旧主张必须点名交给人。
  const mid = [];
  for (const rel of files) {
    let headText;
    try {
      headText = execFileSync("git", ["show", `HEAD:${rel}`], {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      });
    } catch {
      continue; // HEAD 里没有的文件（本轮新台账）不可能带 HEAD 时代的旧坐标
    }
    headText = headText.replace(/\r\n/gu, "\n");
    for (const m of headText.matchAll(t.re)) {
      if (t.replaced.includes(Number(m[1]))) mid.push(`${rel} ${m[1]}`);
    }
  }
  if (mid.length > 0) {
    console.log(
      `⛔ [${t.rel}] ${mid.length} 处坐标落在改写行上，需人工重钉：\n  ${mid.join("\n  ")}`,
    );
    process.exit(4);
  }
  console.log(`门 0.5 过 [${t.rel}]：HEAD 面无坐标落在改写行 ${t.replaced.join("/")} 上`);

  // —— 门 1：坐标集合等势（单趟搬运不许碰撞）。普查与落盘都只认【HEAD 面里已有的坐标】。
  const headSites = new Map();
  const nums = new Set();
  for (const rel of files) {
    const set = new Set();
    let headText;
    try {
      headText = execFileSync("git", ["show", `HEAD:${rel}`], {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      }).replace(/\r\n/gu, "\n");
    } catch {
      headText = null;
    }
    if (headText) {
      for (const m of headText.matchAll(t.re)) {
        set.add(Number(m[1]));
        nums.add(Number(m[1]));
      }
    }
    headSites.set(rel, set);
  }
  const after = new Set([...nums].map((n) => move(n)));
  if (after.size !== nums.size) {
    console.log(
      `⛔ [${t.rel}] ${nums.size} 个不同行号搬成 ${after.size} 个（碰撞）—— 停`,
    );
    process.exit(5);
  }
  const moved = [...nums].filter((n) => move(n) !== n).sort((a, b) => a - b);
  console.log(
    `门 1 过 [${t.rel}]：HEAD 面 ${nums.size} 个不同行号 → ${after.size} 个、无碰撞；需搬 ${moved.length} 个${
      moved.length ? `（${moved.join(" → ")}）` : "（无——恒等映射如预期）"
    }`,
  );

  // —— 落盘：每处坐标按原始值一次映射（只搬 HEAD 面已有的旧主张）。
  for (const rel of files) {
    const set = headSites.get(rel);
    if (set.size === 0) continue;
    const before = fs.readFileSync(rel, "utf8");
    const wrote = before.replace(t.re, (s) => {
      const n = Number(s.split(":").pop());
      if (!set.has(n)) return s;
      const to = move(n);
      if (to === n) return s;
      sites += 1;
      return `${s.split(":")[0]}:${to}`;
    });
    if (wrote !== before && APPLY) fs.writeFileSync(rel, wrote);
  }
}
console.log(
  `${APPLY ? "已改写" : "待改写"}坐标合计 ${sites} 处（面：${files.length} 个文件）`,
);
if (!APPLY) console.log("dry-run：加 --apply 落盘");
