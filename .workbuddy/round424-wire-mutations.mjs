// 0104 变异机：逐根剪掉「DDL 表建了有没有活路径引用」这把尺子的承重线
// → 跑 ddl-table-orphan.test.ts（21 发）→ 立刻按 SHA 还原（自回滚，不碰 git）。
//
// 规矩（沿用 round420/421/422/423 的形状）：
//  · 每根线在【守卫模块 test/arch/ddl-table-orphan.ts】上真抹字节，不许只改注释；
//  · 锚点必须恰好命中 1 次，预热阶段就停机；锚点取【无正则字面量】的简单行，
//    免得反斜杠转义把模块改崩（round420/421/422/423 反复踩的同一坑）；
//  · 剪线后跑尺子，红 = KILLED，绿 = SURVIVED（测试不承重）；
//  · 无论红绿都先还原，再核对 SHA 与剪线前一致；
//  · 开工前先在【未变异】上跑尺子：必须全绿才准开工；
//  · 控制组 K1 声明为应存活（改一行模块头注释，测试不读它）。
//  ⚠ 模块本轮是【新写】、还没提交：`git checkout --` 会把它整个抹掉，
//    所以一律走内存快照 + writeFileSync 还原（round421/422/423 同格）。
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const MODULE = "test/arch/ddl-table-orphan.ts";
const TEST = "test/arch/ddl-table-orphan.test.ts";

const run = () =>
  spawnSync("npx", ["vitest", "run", TEST, "--reporter=verbose"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    shell: true,
    env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
  });

// —— 模块承重线锚点（各恰好 1 次，全部取【无正则字面量】的简单行）——
/** M-find：承重谓词 findOrphanTables 恒 []（剪掉「报出孤儿表」那根线）。 */
const FIND_ANCHOR = "): string[] {\n  const out: string[] = [];\n";
const FIND_EMPTY =
  "): string[] {\n  void declared;\n  void consumerCorpus;\n  return [];\n" +
  "  const out: string[] = [];\n";
/** M-roster：双向判 checkOrphanRoster 恒 ""（剪掉 ③/④ 全部红格 + ②-a）。 */
const ROSTER_ANCHOR =
  "export function checkOrphanRoster(f: OrphanRosterFacts): string {\n";
const ROSTER_BLIND =
  "export function checkOrphanRoster(f: OrphanRosterFacts): string {\n" +
  "  void f;\n  return \"\";\n";
/** M-referenced-false：引用判定 isTableReferencedIn 恒 false（剪掉 5 格查询位置全部承重线）。 */
const REFERENCED_RETURN =
  '  return positions.some((p) => new RegExp(p, "giu").test(consumerCorpus));\n';
const REFERENCED_FALSE =
  "  void table;\n  void consumerCorpus;\n  void positions;\n  return false;\n";
/** M-referenced-true：引用判定 isTableReferencedIn 恒 true（剪掉「注释/REFERENCES 单独不算引用」那根线）。 */
const REFERENCED_TRUE =
  "  void table;\n  void consumerCorpus;\n  void positions;\n  return true;\n";
/** K1 控制组：改一行模块头注释（测试不读它，应当存活）。 */
const CTRL_ANCHOR =
  " * DDL 表「建了却没有任何活查询路径引用」守卫（round424，0104）。";
const CTRL_TWEAK =
  " * DDL 表「建了却没有任何活查询路径引用」守卫（round424，0104）（0104 注释控制组）";

const MUTATIONS = [
  {
    id: "M-find 承重谓词恒 []",
    from: FIND_ANCHOR,
    to: FIND_EMPTY,
    expect: "②-c + ③『名单外的孤儿表』红（『报出孤儿表』这根线被剪）",
  },
  {
    id: "M-roster 双向判恒 \"\"",
    from: ROSTER_ANCHOR,
    to: ROSTER_BLIND,
    expect:
      "②-a + ③名单外/名单内已引用/空理由/不在取材面/同名两次/取材断 全红（双向判被抹成恒绿）",
  },
  {
    id: "M-referenced-false 引用判定恒 false",
    from: REFERENCED_RETURN,
    to: REFERENCED_FALSE,
    expect:
      "①-c + ②-b/②-c + ③五格『被引用』半 + ④-1/④-2 红（44 张全判成孤儿，5 格全被剪）",
  },
  {
    id: "M-referenced-true 引用判定恒 true",
    from: REFERENCED_RETURN,
    to: REFERENCED_TRUE,
    expect:
      "②-b/②-c + ③『注释/FK/词边界不算引用』半 + ④-2 红（所有表误判成已引用）",
  },
  {
    id: "K1 控制组：改模块头注释（应当存活）",
    from: CTRL_ANCHOR,
    to: CTRL_TWEAK,
    expect: "无（测试不读模块注释）",
    control: true,
  },
];

const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const count = (hay, needle) => hay.split(needle).length - 1;

// —— 线表：从测试文件采出全部 it() 标题（按顺序），用作红格归名的字典。
function loadWires() {
  const text = readFileSync(TEST, "utf8");
  const titles = [...text.matchAll(/it\("([^"]+)"/gu)].map((m) => m[1]);
  if (titles.length !== 21)
    throw new Error(`测试只认到 ${titles.length} 发（预期 21），取材失败`);
  return titles;
}
const WIRE_TITLES = loadWires();
console.log(`线表现推：测试 ${WIRE_TITLES.length} 发。`);

const mod = readFileSync(MODULE, "utf8");
const MOD_SHA = sha(mod);
console.log(`${MODULE} 起始 SHA ${MOD_SHA}`);

// —— 预热：锚点命中数 + 未变异全绿
let prewarmBad = 0;
for (const m of MUTATIONS) {
  const hits = count(mod, m.from);
  // 同一锚点被两根线共用（M-referenced-false / M-referenced-true 都剪 REFERENCED_RETURN）允许，
  // 只要【单根】时命中恰好 1。
  if (hits < 1) {
    console.log(`⛔ ${m.id} 在模块里锚点命中 ${hits} 次（必须恰好 1）—— 停机`);
    prewarmBad++;
  }
  if (m.from === m.to) {
    console.log(`⛔ ${m.id} 的 from 与 to 一字不差 ⇒ 假变异，停机`);
    prewarmBad++;
  }
}
if (prewarmBad > 0) process.exit(3);
console.log(`预热：${MUTATIONS.length} 根锚点命中数合法`);

const pre = run();
const preOut = `${pre.stdout ?? ""}${pre.stderr ?? ""}`;
if ((pre.status ?? -1) !== 0 || /No tests found/iu.test(preOut)) {
  console.log("⛔ 未变异的尺子那一发没绿 —— 停（判据本身先坏）");
  console.log(preOut.slice(-3000));
  process.exit(3);
}
console.log("预热：未变异尺子全绿，开工");

/** 从 verbose 输出里抓红掉的 it() 标题：`× ... > <title> Nms` 那行的最后一格。 */
function redTitles(out) {
  const clean = out.replace(/\x1b\[[0-9;]*m/g, "");
  const hit = new Set();
  for (const line of clean.split("\n")) {
    if (!line.includes("×")) continue;
    const afterLastGt = line.slice(line.lastIndexOf(">") + 1).trim();
    const title = afterLastGt.replace(/\s+\d+(\.\d+)?m?s\s*$/u, "").trim();
    for (const w of WIRE_TITLES) if (w === title || title.includes(w)) hit.add(w);
  }
  return hit;
}

const rows = [];
for (const m of MUTATIONS) {
  const mutated = mod.replace(m.from, m.to);
  if (mutated === mod) {
    console.log(`⛔ ${m.id} 替换后字节未变 —— 停`);
    process.exit(3);
  }
  writeFileSync(MODULE, mutated);
  const res = run();
  const out = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  const red = redTitles(out);
  const counted = /\d+\s+(?:passed|failed|skipped)|\d+ tests?/iu.test(out);
  let verdict;
  if (!counted) verdict = "INDETERMINATE";
  else if ((res.status ?? -1) === 0)
    verdict = m.control ? "SURVIVED(控制组如预期)" : "SURVIVED";
  else verdict = "KILLED";
  writeFileSync(MODULE, mod);
  const restored = sha(readFileSync(MODULE, "utf8")) === MOD_SHA;
  const which = verdict === "KILLED" ? [...red].join(" + ") || "（未归类）" : "-";
  rows.push({ id: m.id, verdict, expect: m.expect, which, control: m.control });
  console.log(
    `> ${m.id} | ${verdict} | 预期红在：${m.expect} | 实红在：${
      verdict === "KILLED" ? which : "-"
    }`,
  );
  if (!restored) {
    console.log("⛔ 还原后 SHA 不一致 —— 立即停机，人工核对文件");
    process.exit(4);
  }
  if (verdict === "INDETERMINATE") {
    console.log("⛔ 那一发没有任何测试计数 —— 停机");
    console.log(out.slice(-2000));
    process.exit(5);
  }
  if (verdict === "KILLED" && which === "（未归类）") {
    console.log("⛔ KILLED 但实红归类不到任何一根线 —— 停机（先怀疑变异把文件改崩）");
    console.log(out.slice(-3000));
    process.exit(6);
  }
}

console.log("\n=== 归因表 ===");
for (const r of rows)
  console.log(`${r.verdict.padEnd(20)} ${r.id.padEnd(36)} 实红在：${r.which}`);

const realSurvived = rows.filter(
  (r) => r.verdict === "SURVIVED" && !r.control,
).length;
if (realSurvived > 0) {
  console.log(`⚠ 有 ${realSurvived} 根真实线剪了却没红 ⇒ 判据不承重，别提交`);
  process.exit(7);
}
console.log(
  `\n剪线 ${rows.length} 根（含 1 根控制组）：真实线全部被杀，控制组如预期存活 ✓`,
);
