// round408 §7 终态计数：对每份 HEAD 里存在的文档（含 SNAP 文件），group.js 坐标从 HEAD 值 c
// 变成终态 c+4 的处数 = 真搬运处数；不许出现 c+8 或别的形状。
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const RE = /packages\/web\/public\/group\.js:(\d+)/gu;
const files = ["test/arch/doc-refs.test.ts"];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if ([".git", "node_modules", ".tmp", "dist"].includes(e.name)) continue;
    const p = `${d}/${e.name}`;
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".md")) files.push(p);
  }
})("docs");

let moved = 0;
let other = 0;
const perFile = [];
for (const rel of files) {
  let headTxt;
  try {
    headTxt = execFileSync("git", ["show", `HEAD:${rel}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch {
    continue;
  }
  const cur = fs.readFileSync(rel, "utf8");
  // 按行对位统计：同一行内 HEAD 有 c(>7805)、终态同一行有 c+4 ⇒ 该处搬运成立。
  const hl = headTxt.split("\n");
  const cl = cur.split("\n");
  let mv = 0;
  let bad = 0;
  for (let i = 0; i < Math.min(hl.length, cl.length); i++) {
    const hs = [...hl[i].matchAll(RE)].map((m) => Number(m[1])).filter((n) => n > 7805);
    if (hs.length === 0) continue;
    const cs = new Set([...(cl[i] ?? "").matchAll(RE)].map((m) => Number(m[1])));
    for (const n of hs) {
      if (cs.has(n + 4) && !cs.has(n)) mv++;
      else {
        bad++;
        console.log(`⚠ ${rel}:${i + 1} HEAD ${n} ⇒ 终态行坐标 [${[...cs].join(",")}]`);
      }
    }
  }
  moved += mv;
  other += bad;
  if (mv) perFile.push(`${rel} ${mv}`);
}
console.log(`真搬运合计 ${moved} 处（另有 ${other} 处形状不符预期）`);
console.log(perFile.join("\n"));
