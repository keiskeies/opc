// 0090 红探针（最终测试字节版）：只把 group.js 退回 `git show HEAD:` 字节 —— 本轮产品侧
// 唯一改动就是那两条上传回执与文件尾的 fmtBytes；服务端 service.ts 一个字节没动
// （putAsset 按 data.byteLength 写 size_bytes 的口径 HEAD 就有，U1–U3 是口径固化）。所以：
//  · e2e 必须红 —— HEAD 的 group.js 里没有 fmtBytes，回执回调抛 ReferenceError 落进
//    既有 try/catch 改报错误 toast ⇒ 断在【线 2】那一发 toContainText；
//  · 单测在 HEAD 字节上【应当照绿】：三发钉的是 HEAD 已有的写入口径。这一发跑出来只为把
//    「本轮服务端零改动」这件事变成一个可复算的读数，而不是靠叙述。
// 跑完按 sha256 还原并逐字节核对。
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const FILES = ["packages/web/public/group.js"];
const DECL = 5444;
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
  console.log(
    `${f}：HEAD ${head.get(f).split("\n").length - 1} 行 / 工作树 ${work.get(f).text.split("\n").length - 1} 行（SHA ${work.get(f).sha}）`,
  );
}

let exitCode = 0;
try {
  for (const f of FILES) writeFileSync(f, head.get(f));
  console.log("已把产品文件退回 HEAD 字节");

  const unit = spawnSync(
    "npx",
    [
      "vitest",
      "run",
      "packages/hub/test/assets/service.test.ts",
      "-t",
      "size_bytes caliber",
    ],
    { encoding: "utf8", shell: true, maxBuffer: 64 * 1024 * 1024 },
  );
  const unitOut = `${unit.stdout ?? ""}${unit.stderr ?? ""}`;
  const unitCounts = /Tests[^\n]*/u.exec(unitOut)?.[0] ?? "无计数";
  console.log(
    `单测（预期照绿）：exit=${unit.status ?? -1} ${unitCounts.trim()} —— 服务端本轮零改动，三发钉的是 HEAD 既有口径`,
  );
  if ((unit.status ?? -1) !== 0) {
    console.log(
      "⛔ 单测在 HEAD 字节上没绿 —— 本轮对服务端确有行为改动，探针前提不成立，停",
    );
    console.log(unitOut.slice(-2000));
    exitCode = 4;
  }

  const e2e = spawnSync(
    "npx",
    [
      "playwright",
      "test",
      "test/e2e/group-workbench.spec.ts",
      "-g",
      "上传回执的大小：头像与导入都读出服务端那一枚 size_bytes",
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
console.log(
  exitCode === 0 ? "探针完成且文件已按 SHA 还原" : `探针判红，exit=${exitCode}`,
);
process.exit(exitCode);
