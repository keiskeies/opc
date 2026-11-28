// 0088 红探针（最终测试字节版）：只把 group.js 退回 `git show HEAD:` 字节 —— 本轮产品侧
// 唯一改动就是那一句「安装于」，`plugins/service.ts` 一个字节没动（写一次的语义 HEAD 就有，
// U1…U3 是口径固化，不是新行为）。所以：
//  · e2e 必须红 —— 断在「卡片里数得出那一句」那一发；
//  · 单测在 HEAD 字节上【应当照绿】：三发钉的是 HEAD 已有的写入口径。这一发跑出来只为把
//    「本轮服务端零改动」这件事变成一个可复算的读数，而不是靠叙述。
// 跑完按 sha256 还原并逐字节核对。
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const FILES = ["packages/web/public/group.js"];
const DECL = 5053;
const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);

const work = new Map(
  FILES.map((f) => {
    const text = readFileSync(f, "utf8");
    return [f, { text, sha: sha(text) }];
  }),
);
const head = new Map(
  FILES.map((f) => [
    f,
    execFileSync("git", ["show", `HEAD:${f}`], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    }),
  ]),
);
for (const f of FILES) {
  if (head.get(f) === work.get(f).text) {
    console.log(`⛔ ${f} 工作树与 HEAD 一字不差 ⇒ 本轮没改它，探针无意义 —— 停`);
    process.exit(3);
  }
  console.log(`${f}：HEAD ${head.get(f).split("\n").length - 1} 行 / 工作树 ${work.get(f).text.split("\n").length - 1} 行（SHA ${work.get(f).sha}）`);
}

let exitCode = 0;
try {
  for (const f of FILES) writeFileSync(f, head.get(f));
  console.log("已把产品文件退回 HEAD 字节");

  const unit = spawnSync(
    "npx",
    ["vitest", "run", "packages/hub/test/plugins/service.test.ts", "-t", "登记时刻"],
    { encoding: "utf8", shell: true, maxBuffer: 64 * 1024 * 1024 },
  );
  const unitOut = `${unit.stdout ?? ""}${unit.stderr ?? ""}`;
  const unitCounts = /\d+ passed[^\n]*/u.exec(unitOut)?.[0] ?? "无计数";
  console.log(
    `单测（预期照绿）：exit=${unit.status ?? -1} ${unitCounts} —— 服务端本轮零改动，三发钉的是 HEAD 既有口径`,
  );

  const e2e = spawnSync(
    "npx",
    [
      "playwright",
      "test",
      "test/e2e/group-workbench.spec.ts",
      "-g",
      "插件登记的钟：安装那一刻上界面且此后不再漂移",
      "--reporter=list",
      "--timeout=60000",
    ],
    { encoding: "utf8", shell: true, maxBuffer: 64 * 1024 * 1024 },
  );
  const e2eOut = `${e2e.stdout ?? ""}${e2e.stderr ?? ""}`;
  // 失败标题行也报 `spec.ts:${DECL}`（test 声明行），那是用例名不是断言位置 —— 跳过它取
  // 第一枚【断言】坐标；顺带列出全部坐标供台账点名（声明行不作数）。
  const rows = [
    ...new Set(
      [...e2eOut.matchAll(/group-workbench\.spec\.ts:(\d+)/gu)]
        .map((m) => Number(m[1]))
        .filter((n) => n !== DECL),
    ),
  ].sort((a, b) => a - b);
  const atLine = rows[0];
  console.log(
    `e2e：exit=${e2e.status ?? -1} 断言红行=${atLine ?? "无"}（全部坐标 ${rows.join(",") || "无"}）`,
  );
  if ((e2e.status ?? -1) === 0 || !atLine) {
    console.log("⛔ e2e 在 HEAD 字节上没红（或没测到）—— 判据不承重，停");
    console.log(e2eOut.slice(-2000));
    exitCode = 4;
  }
} finally {
  let bad = 0;
  for (const [f, entry] of work) {
    writeFileSync(f, entry.text);
    const ok = sha(readFileSync(f, "utf8")) === entry.sha;
    console.log(`还原 ${f}：SHA ${ok ? "一致" : "⚠ 不符"}（${entry.sha}）`);
    if (!ok) bad++;
  }
  if (bad > 0) {
    console.log("⛔ 还原不符 —— 人工核对");
    exitCode = 5;
  }
}
console.log(exitCode === 0 ? "探针完成且文件已按 SHA 还原" : `探针判红，exit=${exitCode}`);
process.exit(exitCode);
