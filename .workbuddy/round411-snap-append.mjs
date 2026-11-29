// round411：给 0091 台账与 INDEX 入口行追加 SNAP 键。家法：键集合 = 守卫 FILE_REF 从这两处
// 真能抠出来的那一组（本脚本用同一条正则现抠，不手抄清单）；值 = 目标行 .trim() 原文，由
// 逐行读源文件生成；插入点 = SNAP 对象收尾 `};` 前；插完交给 biome format 排版。
// 另有一处手工项不在本脚本面内：0090 时代 server.ts:71 的两枚旧键已随坐标作废删除
// （§7 门 0.5 那六处的 SNAP 侧），本脚本不重建它们 —— 守卫从台账与 INDEX 已抠不出那个坐标。
//
// 抠不出来的路径不建键（建了就是孤儿红）；能抠出的复述必须建键（漏了就是「快照里没有这条
// 引用」红）。台账与 INDEX 一律全路径。
import { readFileSync, writeFileSync } from "node:fs";

const APPLY = process.argv.includes("--apply");
const SNAP_FILE = "test/arch/doc-refs.test.ts";
const LEDGER = "docs/decisions/0091-transport-body-wall-killed-every-upload-above-64kb.md";
const INDEX_ENTRY_PREFIX = "- **0091**";

// 与 test/arch/doc-refs.test.ts 里的 FILE_REF 逐字一致。
const FILE_REF =
  /([A-Za-z0-9_./-]+[.](?:ts|tsx|mts|cts|js|mjs|cjs|md|sql))[:]([0-9]+)/gu;

const sitesOf = (text) => {
  const out = new Set();
  for (const m of text.matchAll(FILE_REF)) out.add(`${m[1]}:${m[2]}`);
  return [...out].sort();
};

const indexLine = readFileSync("docs/INDEX.md", "utf8")
  .split("\n")
  .find((l) => l.startsWith(INDEX_ENTRY_PREFIX));
if (!indexLine) {
  console.log(`⛔ INDEX 里找不到 ${INDEX_ENTRY_PREFIX} 入口行 —— 停`);
  process.exit(3);
}
const ledgerBase = LEDGER.split("/").pop();
const SITES = [
  ...sitesOf(readFileSync(LEDGER, "utf8")).map((f) => [ledgerBase, f]),
  ...sitesOf(indexLine).map((f) => ["INDEX.md", f]),
];

const line = (f, n) =>
  readFileSync(`D:/item/opc/${f}`, "utf8").split("\n")[n - 1].trim();
const entries = SITES.map(([doc, site]) => {
  const at = site.lastIndexOf(":");
  const f = site.slice(0, at);
  const n = Number(site.slice(at + 1));
  const text = line(f, n);
  if (text === "") {
    console.log(`⛔ ${doc}>${site} 目标行是空行 —— 键值会是空串，停`);
    process.exit(4);
  }
  return [`${doc}>${site}`, text];
});
const seen = new Set();
for (const [k] of entries) {
  if (seen.has(k)) {
    console.log(`⛔ 键集合内部重复：${k} —— 停`);
    process.exit(5);
  }
  seen.add(k);
}
for (const [k, v] of entries) console.log(`${k}\n    ${JSON.stringify(v)}`);

const snap = readFileSync(`D:/item/opc/${SNAP_FILE}`, "utf8");
let text = snap;
const fresh = entries.filter(([k]) => {
  if (text.includes(`"${k}":`)) {
    console.log(`跳过（键已在册）：${k}`);
    return false;
  }
  return true;
});
const block = fresh
  .map(([k, v]) => `  ${JSON.stringify(k)}:\n    ${JSON.stringify(v)},`)
  .join("\n");
const at = text.lastIndexOf("\n};");
if (at < 0) {
  console.log("⛔ 找不到 SNAP 收尾 —— 停");
  process.exit(3);
}
text = text.slice(0, at) + "\n" + block + text.slice(at);
console.log(
  `台账侧 ${sitesOf(readFileSync(LEDGER, "utf8")).length} 键 / INDEX 侧 ${sitesOf(indexLine).length} 键`,
);
if (APPLY) {
  writeFileSync(`D:/item/opc/${SNAP_FILE}`, text);
  console.log(`已插入 ${fresh.length} 键`);
} else console.log(`dry-run：将插入 ${fresh.length} 键，加 --apply 落盘`);
