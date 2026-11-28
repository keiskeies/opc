// round408 收尾：把台账与 INDEX 入口行里的坐标一次性搬到【格式化之后的最终字节】。
// 为什么还要这一趟：SNAP 的键值取自目标行 .trim()，而 biome format 把新用例里若干
// `toHaveText(...)` 拆成两行 ⇒ spec 行号整体后移；group.js 那两枚则是上一趟 re-pin
// 顺手把【新文件里已经是工作树坐标】的数字又 +4（re-pin 的映射面是 docs/**，新台账
// 也在面上 —— 它不知道这几枚是本轮刚写的最终值）。
// 家法照旧：单趟搬运（每个数字只由原始值映射一次，避免 5150→5147 与 5153→5150 互撞）、
// 只搬数字不改别的字节。
import { readFileSync, writeFileSync } from "node:fs";

const APPLY = process.argv.includes("--apply");
const LEDGER =
  "docs/decisions/0088-plugin-registration-clock-never-reached-the-ui.md";
const SPEC = "test/e2e/group-workbench.spec.ts";
const GROUP = "packages/web/public/group.js";

// 旧 → 新（旧 = 未格式化的判据字节 + re-pin 多搬的 4 行）
const MAP = new Map([
  [`${SPEC}:5132`, `${SPEC}:5129`],
  [`${SPEC}:5136`, `${SPEC}:5133`],
  [`${SPEC}:5137`, `${SPEC}:5134`],
  [`${SPEC}:5150`, `${SPEC}:5147`],
  [`${SPEC}:5153`, `${SPEC}:5150`],
  [`${SPEC}:5161`, `${SPEC}:5160`],
  [`${SPEC}:5163`, `${SPEC}:5162`],
  [`${SPEC}:5179`, `${SPEC}:5180`],
  [`${SPEC}:5184`, `${SPEC}:5187`],
  [`${SPEC}:5189`, `${SPEC}:5192`],
  [`${SPEC}:5201`, `${SPEC}:5206`],
  [`${SPEC}:5217`, `${SPEC}:5224`],
  [`${GROUP}:7812`, `${GROUP}:7808`],
  [`${GROUP}:9725`, `${GROUP}:9721`],
]);

const files = [LEDGER, "docs/INDEX.md"];
let sites = 0;
for (const f of files) {
  const before = readFileSync(f, "utf8");
  const lines = before.split("\n");
  const wrote = lines
    .map((l) => {
      if (!l.startsWith("- **0088**") && f === "docs/INDEX.md") return l;
      return l.replace(
        /[A-Za-z0-9_./-]+\.(?:ts|tsx|js|mjs|cjs|sql):[0-9]+/gu,
        (s) => {
          const to = MAP.get(s);
          if (!to) return s;
          sites += 1;
          return to;
        },
      );
    })
    .join("\n");
  if (wrote !== before && APPLY) writeFileSync(f, wrote);
}
console.log(`${APPLY ? "已搬" : "待搬"} ${sites} 处（映射表 ${MAP.size} 条）`);
if (!APPLY) console.log("dry-run：加 --apply 落盘");
