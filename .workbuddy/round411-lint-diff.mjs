// round409：lint 逐文件逐规则对照 —— HEAD 树（.tmp/round409-lint-head 里跑的那份捕获）vs
// 工作树捕获。两边都是 --max-diagnostics=99999 的满捕获，直接按「文件+规则」多重集比。
import { readFileSync } from "node:fs";

const norm = (p) => {
  const t = readFileSync(p, "utf8").replace(/\x1b\[[0-9;]*m/gu, "");
  const c = new Map();
  for (
    const m of t.matchAll(
      /([A-Za-z0-9_.\-/\\]+\.(?:ts|tsx|js|mjs|json)):\d+:\d+ (lint\/[a-zA-Z/]+)/gu,
    )
  ) {
    const k = `${m[1].replace(/\\/gu, "/")} ${m[2]}`;
    c.set(k, (c.get(k) ?? 0) + 1);
  }
  return c;
};

const a = norm(".tmp/round411-lint-head-full.txt");
const b = norm(".tmp/round411-lint-wt-full.txt");
const keys = new Set([...a.keys(), ...b.keys()]);
for (const k of [...keys].sort()) {
  const x = a.get(k) ?? 0;
  const y = b.get(k) ?? 0;
  if (x !== y) console.log(`${k}  HEAD=${x} WT=${y}`);
}
const s = (m) => [...m.values()].reduce((p, c) => p + c, 0);
console.log(`合计 HEAD=${s(a)} WT=${s(b)}`);
