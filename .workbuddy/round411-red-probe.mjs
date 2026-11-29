// 0091 红探针（最终测试字节版）：只把三个产品文件退回 `git show HEAD:` 字节 ——
// 本轮产品侧改动恰是三处：server.ts 的推导式墙（HEAD：64KB）、catalog.ts 的线性形状
// 正则（HEAD：递归量词旧写法）、group.js 的 fmtBytes MB 档（HEAD：只有 B/KB 两档）。
// 新判据（transport-cap 5 发 + 0091 e2e）在 HEAD 产品字节上的预期读数：
//  · 单测 4 红 1 绿 —— 红：结构线（65536 够不着 b64Max+4096）、真TCP 200KB（裸 413）、
//    1.2MB（裸 413）、20MB+1（墙先抢答，自证墙内不成立）；
//  · 绿的那发是 base64-422 线：三种坏法的 body 都小得过量不过旧墙，旧递归正则对小输入
//    同样判 422 —— 这一发在 HEAD 上照绿是【如实读数】：它钉的是抬墙后新守的门
//    （往返判定与形状档的活体），承重由变异机 B1/B2/B3/R1 逐根点名，不由红探针冒充；
//  · e2e 必须红 —— 1.19MB 的 body 在 HEAD 墙上折成裸 413，断在【线 1】那一发 201。
// 跑完按 sha256 还原并逐字节核对。
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const FILES = [
  "packages/hub/src/http/server.ts",
  "packages/hub/src/http/catalog.ts",
  "packages/web/public/group.js",
];
const DECL = 5607;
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
  console.log("已把三个产品文件退回 HEAD 字节");

  const unit = spawnSync(
    "npx",
    ["vitest", "run", "packages/hub/test/http/transport-cap.test.ts"],
    { encoding: "utf8", shell: true, maxBuffer: 64 * 1024 * 1024 },
  );
  const unitOut = `${unit.stdout ?? ""}${unit.stderr ?? ""}`;
  const unitCounts = /Tests[^\n]*/u.exec(unitOut)?.[0] ?? "无计数";
  const failed = Number(/(\d+) failed/u.exec(unitOut)?.[1] ?? "0");
  console.log(
    `单测（预期 4 红 1 绿）：exit=${unit.status ?? -1} ${unitCounts.trim()}`,
  );
  if (failed !== 4) {
    console.log("⛔ 红数不是 4 —— 与机头归类不符，停（人工看输出）");
    console.log(unitOut.slice(-3000));
    exitCode = 4;
  }

  const e2e = spawnSync(
    "npx",
    [
      "playwright",
      "test",
      "test/e2e/group-workbench.spec.ts",
      "-g",
      "超过旧 64KiB 墙的文件能真导入，回执按 MB 档读服务端 size_bytes",
      "--reporter=list",
      "--timeout=60000",
    ],
    { encoding: "utf8", shell: true, maxBuffer: 64 * 1024 * 1024 },
  );
  const e2eOut = `${e2e.stdout ?? ""}${e2e.stderr ?? ""}`;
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
