// round409：SNAP 键数机械读数（键行 = SNAP 对象体内两空格缩进的 "key": 行）。
import { readFileSync } from "node:fs";

const t = readFileSync("test/arch/doc-refs.test.ts", "utf8");
const m = /const SNAP[^\n]*\{([\s\S]*?)\n\};/u.exec(t);
const body = m[1];
const keys = [...body.matchAll(/^ {2}"((?:[^"\\]|\\.)+)"\s*:/gmu)].map((x) => x[1]);
const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
const mine = keys.filter((k) => k.startsWith("0089") || k.startsWith("INDEX.md>"));
console.log(
  `SNAP 键 ${keys.length} 枚 / 重复 ${dup.length} / 本轮新键 ${mine.length} 枚（台账+INDEX 键行）`,
);
console.log(`SNAP 对象块首行 ≈ 文件第 ${t.slice(0, m.index).split("\n").length} 行`);
