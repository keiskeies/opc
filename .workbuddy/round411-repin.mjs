// round411 重钉（0091）：四个产品/测试文件的改动形状各不相同，映射分档如下。
//
//  · packages/hub/src/http/server.ts：HEAD 70–71（旧注释 + `= 64 * 1024;`）⇒ 工作树 70–84
//    （16 行注释 + 推导式）⇒ 71 之下全体 +13。replaced = [70, 71]。
//  · packages/hub/src/http/catalog.ts：HEAD 226–230（5 行 if 头，含旧递归正则）⇒ 工作树
//    226–231（5 行注释 + 1 行线性 if）⇒ 230 之下全体 +1。replaced = [226..230]。
//  · packages/web/public/group.js：HEAD 9754–9755（两行「死格」注释）⇒ 工作树 9754–9756
//    （三行 0091 注释）⇒ 之下 +1；HEAD 9758（KB 档 return）⇒ 工作树 9759–9760（加下界的
//    KB 档 + 新 MB 档）⇒ 之下再 +1。合计净增 2。replaced = [9754, 9755, 9758]。
//  · test/e2e/group-workbench.spec.ts：HEAD 5600 行之后纯追加 61 行 ⇒ HEAD 行全体恒等。
//
// 家法与 round410 一致：门 0 整文件映射自证；门 0.5 落在改写行上的【HEAD 面】旧坐标必须
// 点名交人工；门 1 坐标集合等势；落盘只认 HEAD 面已有坐标、单趟搬运、只搬键不改键值。
//
// 门 0.5 本轮【已知有一处】：`packages/hub/src/http/server.ts:71` 在 0090 台账三处与 INDEX
// 入口行一处被引用，值 `export const MAX_BODY_BYTES = 64 * 1024;` —— 那一行本轮被抹掉了，
// 而它承载的主张（「请求体先被 64KB 卡死」）本身已被 0091 作废。这种坐标不搬、不重钉，
// 只能把散文改成非坐标形态（家法：重钉只搬键、永不改值；改了值就是给旧主张换新标签）。
// 于是这一处由人工处理，脚本在这里【报告后继续】而不是停机 —— 停机条件是「除已知清单外
// 还有别的落点」。已知清单写在 KNOWN_DECOORD 里，多一处就停。
// 默认 dry-run。
import fs from "node:fs";
import { execFileSync } from "node:child_process";

const APPLY = process.argv.includes("--apply");
const SNAP_PATH = "test/arch/doc-refs.test.ts";

const TARGETS = [
  {
    rel: "packages/hub/src/http/server.ts",
    re: /packages\/hub\/src\/http\/server\.ts:(\d+)/gu,
    // git diff -U0：@@ -54 +54 @@（行内改写）/ @@ -70,2 +70,16 @@
    steps: [{ after: 71, add: 13 }],
    replaced: [54, 70, 71],
  },
  {
    rel: "packages/hub/src/http/catalog.ts",
    re: /packages\/hub\/src\/http\/catalog\.ts:(\d+)/gu,
    // git diff -U0：@@ -226,5 +226,6 @@
    steps: [{ after: 230, add: 1 }],
    replaced: [226, 227, 228, 229, 230],
  },
  {
    rel: "packages/web/public/group.js",
    re: /packages\/web\/public\/group\.js:(\d+)/gu,
    // git diff -U0：@@ -9754,2 +9754,3 @@（注释 2→3）/ @@ -9758 +9759,2 @@（KB 档改写 + 新 MB 档）
    steps: [
      { after: 9755, add: 1 },
      { after: 9758, add: 1 },
    ],
    replaced: [9754, 9755, 9758],
  },
  {
    rel: "test/e2e/group-workbench.spec.ts",
    re: /test\/e2e\/group-workbench\.spec\.ts:(\d+)/gu,
    // git diff -U0：@@ -5600,0 +5601,62 @@ —— 纯追加（biome format 把一行拆两行后），HEAD 行全体不动。
    steps: [{ after: 5600, add: 62 }],
    replaced: [],
  },
];

/** 门 0.5 的已知人工处理清单（本轮唯一一处：被抹掉的那一行上的旧主张）。 */
const KNOWN_DECOORD = new Set([
  "docs/decisions/0090-upload-receipt-size-never-read-by-the-ui.md 71",
  "docs/INDEX.md 71",
  // SNAP 里那两枚键（台账侧 + INDEX 侧的 `…server.ts:71`）随散文去坐标一起【删】，
  // 不搬不重钉 —— 落盘循环本来就跳过 replaced 行上的坐标，所以这里只是免掉停机。
  "test/arch/doc-refs.test.ts 71",
]);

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

  // —— 门 0.5：HEAD 面里落在被改写行上的旧主张必须点名（已知清单外的 = 停机）。
  const mid = [];
  const known = [];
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
      if (!t.replaced.includes(Number(m[1]))) continue;
      const key = `${rel} ${m[1]}`;
      (KNOWN_DECOORD.has(key) ? known : mid).push(key);
    }
  }
  if (mid.length > 0) {
    console.log(
      `⛔ [${t.rel}] ${mid.length} 处坐标落在改写行上且不在已知清单里，需人工重钉：\n  ${mid.join("\n  ")}`,
    );
    process.exit(4);
  }
  if (known.length > 0) {
    console.log(
      `门 0.5 人工点名 [${t.rel}]：${known.length} 处落在改写行 ${t.replaced.join("/")} 上，按散文去坐标处理：\n  ${known.join("\n  ")}`,
    );
  } else {
    console.log(
      `门 0.5 过 [${t.rel}]：HEAD 面无坐标落在改写行 ${t.replaced.join("/")} 上`,
    );
  }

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
  // 人工去坐标的那几处不参与搬运（它们要被删掉，不是搬走）。
  const movedNums = [...nums].filter((n) => !t.replaced.includes(n));
  const after = new Set(movedNums.map((n) => move(n)));
  if (after.size !== movedNums.length) {
    console.log(
      `⛔ [${t.rel}] ${movedNums.length} 个不同行号搬成 ${after.size} 个（碰撞）—— 停`,
    );
    process.exit(5);
  }
  const moved = movedNums.filter((n) => move(n) !== n).sort((a, b) => a - b);
  console.log(
    `门 1 过 [${t.rel}]：HEAD 面 ${nums.size} 个不同行号（剔除人工 ${nums.size - movedNums.length} 个）→ ${after.size} 个、无碰撞；需搬 ${moved.length} 个${
      moved.length ? `（${moved.map((n) => `${n}→${move(n)}`).join(", ")}）` : "（无——恒等映射如预期）"
    }`,
  );

  // —— 落盘：每处坐标按原始值一次映射（只搬 HEAD 面已有的旧主张）。
  for (const rel of files) {
    const set = headSites.get(rel);
    if (set.size === 0) continue;
    const before = fs.readFileSync(rel, "utf8");
    const wrote = before.replace(t.re, (s) => {
      const n = Number(s.split(":").pop());
      if (!set.has(n) || t.replaced.includes(n)) return s;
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
