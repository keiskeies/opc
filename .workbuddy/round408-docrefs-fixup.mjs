// round408 补钉（第二版）：re-pin 在「恢复 doc-refs 后重放」那一趟里把 docs/** 扫了第二遍 ——
// 0075/0076/0079/0081/0084/INDEX 里既有的 group.js 坐标被 +8（首趟已 +4、重放又 +4），
// 而 SNAP 键恢复 HEAD 后只扫了一遍（正确的 +4）。守卫报 19 对错位。
// 修法：以 SNAP 键为准 —— 对每枚 group.js 键（n>7805），台账里若已无 n 而有 n+4，
// 把该台账里这一坐标的所有出现改回 n。SNAP 的值一个字节不动。默认 dry-run。
import fs from "node:fs";

const APPLY = process.argv.includes("--apply");
const src = fs.readFileSync("test/arch/doc-refs.test.ts", "utf8");
const body = src.match(/const SNAP: Record<string, string> = (\{[\s\S]*?\n\});/u)[1];
const snap = new Function(`return ${body};`)();

const docPath = (doc) => (doc === "INDEX.md" ? "docs/INDEX.md" : `docs/decisions/${doc}`);
const fixes = new Map(); // rel -> [[from,to],...]
for (const k of Object.keys(snap)) {
  const mm = k.match(/^(.+>packages\/web\/public\/group\.js):(\d+)$/u);
  if (!mm) continue;
  const n = Number(mm[2]);
  if (n <= 7805) continue;
  const doc = k.split(">")[0];
  const rel = docPath(doc);
  const fp = mm[1].split(">").pop();
  const txt = fs.readFileSync(rel, "utf8");
  const has = (x) => txt.includes(`${fp}:${x}`);
  if (has(n)) continue;
  if (has(n + 4)) {
    if (!fixes.has(rel)) fixes.set(rel, []);
    fixes.get(rel).push([n + 4, n]);
  } else {
    console.log(`⛔ ${k}：台账里 ${n} 与 ${n + 4} 都没有 —— 交人工`);
    process.exit(3);
  }
}
let total = 0;
for (const [, list] of fixes) total += list.length;
console.log(`错位坐标 ${total} 枚（守卫报 19，先核对计数）`);
if (total !== 19) {
  console.log("⛔ 与守卫报的 19 不符 —— 停");
  process.exit(6);
}
for (const [rel, list] of fixes) {
  let txt = fs.readFileSync(rel, "utf8");
  const before = txt;
  for (const [from, to] of list) {
    const needle = `packages/web/public/group.js:${from}`;
    const cnt = txt.split(needle).length - 1;
    txt = txt.split(needle).join(`packages/web/public/group.js:${to}`);
    console.log(`${rel}  ${from} -> ${to}（${cnt} 处）`);
  }
  if (txt !== before && APPLY) fs.writeFileSync(rel, txt);
}
console.log(`${APPLY ? "已改写" : "待改写"} ${fixes.size} 份文档`);
if (!APPLY) console.log("dry-run：加 --apply 落盘");
