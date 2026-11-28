// round408 §7/§9 复算（最终字节版）：把台账里当输入用的四个计数在最终状态下重测一遍：
//  A. HEAD 侧 docs 的 group.js 坐标整面（不同行号数）与「落在 7805 之后需要搬」的数量；
//  B. 终态 docs 不许再含旧坐标（c<=7805 出现于 HEAD、c>7805 ⇒ 必须已搬）——防 over-sweep 残留；
//  C. doc-refs 的 git diff 行分类：改动行是否全为 SNAP 键行（机械证「只搬键/加键，值零改」）；
//  D. SNAP 键数 / 唯一数 / 重复数。
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const RE = /packages\/web\/public\/group\.js:(\d+)/gu;
const docs = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if ([".git", "node_modules", ".tmp", "dist"].includes(e.name)) continue;
    const p = `${d}/${e.name}`;
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".md")) docs.push(p);
  }
})("docs");
docs.push("test/arch/doc-refs.test.ts");

// A：HEAD 侧
const headNums = new Set();
let headSites = 0;
for (const rel of docs) {
  let txt;
  try {
    txt = execFileSync("git", ["show", `HEAD:${rel}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch {
    continue; // 本轮新增的文档，HEAD 没有
  }
  for (const m of txt.matchAll(RE)) {
    headSites++;
    headNums.add(Number(m[1]));
  }
}
const needMove = [...headNums].filter((n) => n > 7805).sort((a, b) => a - b);
console.log(`A. HEAD 侧 docs（不含 SNAP）：整面 ${headSites} 处 / ${headNums.size} 个不同行号；>7805 需搬 ${needMove.length} 个（${needMove[0]}..${needMove[needMove.length - 1]}）`);

// B：终态不许残留旧坐标
let stale = 0;
for (const rel of docs) {
  const cur = fs.readFileSync(rel, "utf8");
  const curNums = new Set([...cur.matchAll(RE)].map((m) => Number(m[1])));
  for (const n of needMove) {
    if (curNums.has(n) && curNums.has(n + 4) === false) {
      // 只搬了没加的不算残留；只有当 n 出现且 n 不是任何合法的「本轮新坐标」才算问题。
      // 合法新坐标的最小值 = 7806，n>7805 也可能恰是 0088 写的新坐标 ⇒ 需查它是否本来就在 HEAD 同文件同文档。
      const headTxt = (() => {
        try {
          return execFileSync("git", ["show", `HEAD:${rel}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
        } catch {
          return "";
        }
      })();
      const headHad = new Set([...headTxt.matchAll(RE)].map((m) => Number(m[1])));
      if (headHad.has(n)) {
        console.log(`⚠ B. ${rel} 同时含旧坐标 ${n} 且不含 ${n + 4} —— 需人工看`);
        stale++;
      }
    }
  }
}
console.log(`B. 旧坐标残留嫌疑：${stale}`);

// C：doc-refs diff 分类
const diff = execFileSync("git", ["diff", "-U0", "--", "test/arch/doc-refs.test.ts"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const keyLineRe = /^\s*"((?:[^"\\]|\\.)+>packages\/web\/public\/group\.js:\d+|[^"]+)":/u;
let plus = 0;
let minus = 0;
let nonKey = [];
for (const l of diff.split("\n")) {
  if (l.startsWith("+++") || l.startsWith("---")) continue;
  if (l.startsWith("+")) {
    plus++;
    if (!keyLineRe.test(l.slice(1))) nonKey.push(l.slice(0, 80));
  } else if (l.startsWith("-")) {
    minus++;
    if (!keyLineRe.test(l.slice(1))) nonKey.push(l.slice(0, 80));
  }
}
console.log(`C. doc-refs diff：+${plus} / -${minus}，非键行 ${nonKey.length}${nonKey.length ? "\n   " + nonKey.join("\n   ") : ""}`);
// D：SNAP 计数
const src = fs.readFileSync("test/arch/doc-refs.test.ts", "utf8");
const keys = [...src.matchAll(/^ {2}"([^"]+)":/gmu)].map((m) => m[1]);
console.log(`D. SNAP 键行数 ${keys.length} / 唯一 ${new Set(keys).size} / 重复 ${keys.length - new Set(keys).size}`);
