// round409 重钉（0089）：group.js 是【行内加一截】——9748 行 → 9748 行，只有 7661 一行内容
// 变了（行数零变化 ⇒ 所有行号恒等映射）；spec 纯追加在最后 5232 行之后（HEAD 行号全体不
// 动）；两个服务端 service.ts 本轮零改动 ⇒ 不进映射面。所以本轮的重钉必须【空手而归】，
// 而「空手」是门跑出来的读数，不是声称：
//  门 0   映射整文件自证：除 replaced 点名的改写行外，HEAD 每一行必须逐字节落在原位；
//  门 0.5 落在改写行上的【HEAD 面】旧坐标 = 旧值已废，必须点名交人工（预期 0 处）。扫描面
//        是 HEAD 版的 docs/** 与 SNAP（git checkout HEAD -- ）：本轮新写的台账/INDEX 引用
//        的正是改写行【新值】，那是本轮的产出不是待搬的旧主张，扫工作树会把它们误报成旧坐标。
//  门 1   恒等映射下坐标集合天然等势，仍照跑（防 steps 写错）。
// 默认 dry-run。
import fs from "node:fs";
import { execFileSync } from "node:child_process";

const APPLY = process.argv.includes("--apply");
const SNAP_PATH = "test/arch/doc-refs.test.ts";

const TARGETS = [
  {
    rel: "packages/web/public/group.js",
    re: /packages\/web\/public\/group\.js:(\d+)/gu,
    steps: [],
    replaced: [7661],
  },
  {
    rel: "test/e2e/group-workbench.spec.ts",
    re: /test\/e2e\/group-workbench\.spec\.ts:(\d+)/gu,
    // git diff -U0：@@ -5232,0 +5233,207 @@ —— HEAD 5232 行之后纯追加 207 行，HEAD 行全体不动。
    steps: [{ after: 5232, add: 207 }],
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

  // —— 门 0：映射整文件自证。行数不许变（本轮形状 = 行内改写/纯追加）。
  let mapBad = 0;
  for (let i = 1; i <= head.length; i++) {
    if (t.replaced.includes(i)) continue;
    if ((head[i - 1] ?? "") !== (cur[move(i) - 1] ?? "")) mapBad++;
  }
  if (mapBad !== 0) {
    console.log(`⛔ [${t.rel}] 映射自证不符 ${mapBad} 行 —— 分档与真实 diff 不一致，停`);
    process.exit(3);
  }
  const totalAdd = t.steps.reduce((a, s) => a + s.add, 0);
  if (cur.length - head.length !== totalAdd) {
    console.log(`⛔ [${t.rel}] 行数差 ${cur.length - head.length} ≠ 分档和 ${totalAdd} —— 停`);
    process.exit(3);
  }
  console.log(
    `门 0 过 [${t.rel}]：HEAD ${head.length - 1} 行（wc -l）映射后非改写行 0 行不符，净增 ${totalAdd} ⇒ 工作树 ${cur.length - 1} 行；改写行点名：${t.replaced.join(",") || "无"}`,
  );

  // —— 门 0.5：HEAD 面里落在被改写行上的旧主张必须点名交给人（这些行内容真的变了）。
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
    console.log(`⛔ [${t.rel}] ${mid.length} 处坐标落在改写行上，需人工重钉：\n  ${mid.join("\n  ")}`);
    process.exit(4);
  }

  // —— 门 1：坐标集合等势（单趟搬运不许碰撞）。普查与落盘都只认【HEAD 面里已有的坐标】：
  //    本轮新写的台账/INDEX 引用的是新值（终值），对它们再施加一次映射 = 搬两遍。
  const headSites = new Map(); // rel -> Set<number>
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
      headText = null; // HEAD 里没有的文件：整文件都是新值，无一可搬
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
    console.log(`⛔ [${t.rel}] ${nums.size} 个不同行号搬成 ${after.size} 个（碰撞）—— 停`);
    process.exit(5);
  }
  const moved = [...nums].filter((n) => move(n) !== n).sort((a, b) => a - b);
  console.log(
    `门 1 过 [${t.rel}]：HEAD 面 ${nums.size} 个不同行号 → ${after.size} 个、无碰撞；需搬 ${moved.length} 个${
      moved.length ? `（${moved[0]}..${moved[moved.length - 1]}）` : "（无——恒等映射如预期）"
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
console.log(`${APPLY ? "已改写" : "待改写"}坐标合计 ${sites} 处（面：${files.length} 个文件）`);
if (!APPLY) console.log("dry-run：加 --apply 落盘");
