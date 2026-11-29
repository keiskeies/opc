// 0090 变异机：逐根剪掉「asset.size_bytes 从响应一路读到两条上传回执」的接线
// → 跑对应尺子（那 3 发单测 / 那一条 e2e）→ 立刻按 SHA 还原（自回滚）。
//
// 规矩（沿用 round409 的形状）：
//  · 每根线用 replace 真抹掉字节，不许只改注释；
//  · 锚点必须恰好命中 1 次，否则预热阶段就停机；
//  · 剪线后跑尺子，红 = KILLED，绿 = SURVIVED（测试不承重）；
//  · 无论红绿都先还原，再核对 SHA 与剪线前一致；
//  · 开工前先在【未变异】上跑两把尺子：必须都绿才准开工；
//  · 退非零但输出里没有任何测试计数 ⇒ 那一发什么都没测，判 INDETERMINATE 并停机；
//  · KILLED 但实红归类不到任何一根线 ⇒ 停机人工看。
//
// 本轮的结构与 0088/0089 不同：字段是【既有服务端行为】，服务端零改动，
// 落库侧（S1/S2）剪的是「口径本身」——这两发在 HEAD 字节上就会把单测打红，
// 用来证明 U1–U3 真钉住了服务端语义；渲染侧（R1–R6 + 结构面 T1）剪的是接线。
// 关键判据：e2e 的 route 注入把第二发头像与导入那发的【响应读数】改成与 file.size
// 无关的值，于是「把 asset.asset.size_bytes 换成 file.size」这种等价替换（R2/R3）
// 不再能绿穿 —— 没有注入时它必然存活，那正是 0088 里「量错来源」的形状。
// 控制组 K1/K2 声明为应存活（判据不认弹窗帮助文案 / 不认服务端报错文案）。
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const ASSET = "packages/hub/src/assets/service.ts";
const GROUP = "packages/web/public/group.js";
const UNIT = "packages/hub/test/assets/service.test.ts";
const E2E = "test/e2e/group-workbench.spec.ts";
const E2E_TITLE = "上传回执的大小：头像与导入都读出服务端那一枚 size_bytes";
const UNIT_TITLE = "size_bytes caliber";

/** shell: true 是必需的：Windows 上 npx 是 npx.cmd，不经 shell 会 ENOENT。 */
const runSpec = (args) => ({
  cmd: "npx",
  args,
  opts: {
    shell: true,
    env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
  },
});
const unitRun = () => runSpec(["vitest", "run", UNIT, "-t", UNIT_TITLE]);
const e2eRun = () =>
  runSpec([
    "playwright",
    "test",
    E2E,
    "-g",
    E2E_TITLE,
    "--reporter=list",
    "--timeout=60000",
  ]);

// —— 渲染侧锚点（group.js）
/** 头像回执整句（R1 抹掉读数、R2 换来源都锚这一行）。 */
const AVATAR_TOAST =
  "          `头像图片已上传（${fmtBytes(asset.asset.size_bytes)}），点保存按钮生效。`,\n";
/** 导入回执整句（R3 换来源、R4 抹掉括号段都锚这一行）。 */
const IMPORT_TOAST =
  "      toast(`文档已导入（${fmtBytes(asset.asset.size_bytes)}）`);\n";
/** 导入那发的「真落地」那一调（R7 整段抹掉 ⇒ 播报照报、201 永远等不到）。 */
const IMPORT_CALL =
  "      await request(\"/documents/import\", {\n" +
  "        method: \"POST\",\n" +
  "        body: {\n" +
  "          asset_id: asset.asset?.asset_id || asset.asset_id,\n" +
  "          ...(data.get(\"title\") ? { title: data.get(\"title\") } : {}),\n" +
  "          ...(data.get(\"group_id\") ? { group_id: data.get(\"group_id\") } : {}),\n" +
  "        },\n" +
  "      });\n";
/** fmtBytes 的 B 档（R5 剪掉 ⇒ 7 B 变 0 KB）。 */
const FMT_B = "  if (size < 1024) return `${size} B`;\n";
/** fmtBytes 的 KB 档（R6 剪掉 ⇒ 12345 B 变 12 KB 那句等不到）。 */
const FMT_KB = "  return `${Math.round(size / 1024)} KB`;\n";
/** 播报落点（结构面 T1：回执区域压根不挂 ⇒ 证明 #toastRegion 不是装饰）。 */
const TOAST_APPEND = '  $("#toastRegion").append(item);\n';
/** 控制组：导入弹窗的帮助文案（判据不读它）。 */
const HELP_TEXT =
  '          text: "文件先以 base64 上传到 assets，再由 Hub 解析并登记为文档。最大 20 MB。",\n';

// —— 落库侧锚点（packages/hub/src/assets/service.ts）
/** 视图层把列读成 number 的那一行（S1 换成常量 ⇒ 响应里永远 0）。 */
const META_READ = "    size_bytes: Number(row.size_bytes),\n";
/** INSERT 参数里那一枚 size（S2 换成固定 1024 ⇒ 行与读回都按 1024 写）。 */
const INSERT_SIZE = "      size,\n";
/** 控制组：超限报错文案（判据只认 ok:false）。 */
const SIZE_MSG = '  if (size > MAX_ASSET_BYTES) return invalid("资产内容不能超过 20MB。");\n';

const MUTATIONS = [
  // ================= 落库侧（尺子：单测 U1–U3；这三发在 HEAD 服务端字节上同样会红） =================
  {
    id: "S1-视图不读那一列",
    file: ASSET,
    side: "both",
    from: META_READ,
    to: "    size_bytes: 0,\n",
    expect:
      "单测 U1/U2/U3（口径整条失效的形状）+ e2e 线 1（响应那一枚就是传进去的字节数 —— 0 对不上 27）",
  },
  {
    id: "S2-INSERT 落固定值",
    file: ASSET,
    side: "unit",
    from: INSERT_SIZE,
    to: "      1024,\n",
    expect:
      "U1（插完回读走同一行 ⇒ 7 变 1024）+ U3（裸列 1024 对不上 300）；U2 两边同错⇒ 由 U1/U3 点名",
  },
  // ================= 渲染侧（尺子：e2e） =================
  {
    id: "R1-头像回执不读大小",
    file: GROUP,
    side: "e2e",
    from: AVATAR_TOAST,
    to: '          `头像图片已上传（${"大小未知"}），点保存按钮生效。`,\n',
    expect:
      "线 2 与线 3（回执句子里压根没有读数）—— 这就是本轮的原始缺陷形状；线 0 照绿，剪掉不会伪造恒真红",
  },
  {
    id: "R2-头像回执改读 file.size",
    file: GROUP,
    side: "e2e",
    from: AVATAR_TOAST,
    to: "          `头像图片已上传（${fmtBytes(file.size)}），点保存按钮生效。`,\n",
    expect:
      "线 3（响应那枚被注入成 777、file.size 是 34 ⇒ 停在「34 B」）；线 2 无注入恒等，由线 3 承重",
  },
  {
    id: "R3-导入回执改读 file.size",
    file: GROUP,
    side: "e2e",
    from: IMPORT_TOAST,
    to: "      toast(`文档已导入（${fmtBytes(file.size)}）`);\n",
    expect:
      "线 5（响应被注入成 12345 ⇒ 该渲染「12 KB」，读 file.size=3924 渲染「4 KB」）",
  },
  {
    id: "R4-导入回执不拼括号段",
    file: GROUP,
    side: "e2e",
    from: IMPORT_TOAST,
    to: '      toast("文档已导入");\n',
    expect: "线 5（等不到带读数的整句）；播报照报 ⇒ 只有读数判据能发现",
  },
  {
    id: "R5-fmtBytes 的 B 档剪掉",
    file: GROUP,
    side: "e2e",
    from: FMT_B,
    to: "",
    expect: "线 2（7 B 落进 KB 档 ⇒ 「0 KB」）与线 3（777 ⇒ 「1 KB」）",
  },
  {
    id: "R6-fmtBytes 的 KB 档剪掉",
    file: GROUP,
    side: "e2e",
    from: FMT_KB,
    to: '  return `${size} B`;\n',
    expect: "线 5（12345 ⇒ 「12345 B」，等不到「12 KB」）",
  },
  {
    id: "R7-导入不发 POST /documents/import",
    file: GROUP,
    side: "e2e",
    from: IMPORT_CALL,
    to: "",
    expect:
      "线 4（等 /documents/import 那发 201 ⇒ 超时红）；播报照报「文档已导入（…）」—— 只有落地判据能发现这句是假话",
  },
  {
    id: "T1-播报压根不挂进回执区（结构面，应当被杀）",
    file: GROUP,
    side: "e2e",
    from: TOAST_APPEND,
    to: "  void item;\n",
    expect:
      "线 2/3/5 全瞎 ⇒ 三条 DOM 判据一起红（这一发证明 #toastRegion 这个锚不是装饰）",
  },
  // ================= 控制组（声明为应当存活） =================
  {
    id: "K1-控制组：导入弹窗帮助文案改掉（应当存活）",
    file: GROUP,
    side: "e2e",
    from: HELP_TEXT,
    to: '          text: "文件先以 base64 上传到 assets，再由 Hub 解析并登记为文档。最大 20 MiB。",\n',
    expect: "无（范围声明：判据不认弹窗帮助文案）",
    control: true,
  },
  {
    id: "K2-控制组：服务端超限报错文案改掉（应当存活）",
    file: ASSET,
    side: "unit",
    from: SIZE_MSG,
    to: '  if (size > MAX_ASSET_BYTES) return invalid("资产内容不能超过 20 MiB。");\n',
    expect: "无（范围声明：那发拒绝用例只认 ok:false，不认文案）",
    control: true,
  },
];

const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const count = (hay, needle) => hay.split(needle).length - 1;

function run(spec) {
  return spawnSync(spec.cmd, spec.args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    ...spec.opts,
  });
}

// —— 线表：单测按 it() 标题行分段，e2e 按 `// 线 N（…）` 注释分段。
function loadUnitWires() {
  const lines = readFileSync(UNIT, "utf8").split("\n");
  const start = lines.findIndex((l) =>
    l.startsWith('describe("asset size_bytes caliber (0090)"'),
  );
  if (start < 0) throw new Error("找不到那个 describe，取材失败");
  let end = -1;
  for (let i = start; i < lines.length; i += 1) {
    if (lines[i] === "});") {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("找不到 describe 的收尾，取材失败");
  const found = [];
  for (let i = start; i < end; i += 1) {
    const m = /^ *it\("(.+?)",/u.exec(lines[i]);
    if (m) found.push([i + 1, m[1]]);
  }
  if (found.length !== 3) {
    throw new Error(`单测用例只认到 ${found.length} 发（预期 3），取材失败`);
  }
  return found.map(([at, name], i) => [
    at,
    i + 1 < found.length ? found[i + 1][0] - 1 : end,
    name,
  ]);
}

function loadE2eWires() {
  const lines = readFileSync(E2E, "utf8").split("\n");
  const declAt = lines.findIndex((l) => l.startsWith(`test("${E2E_TITLE}`));
  if (declAt < 0) throw new Error("找不到那条 e2e 的声明行，取材失败");
  let endAt = -1;
  for (let i = declAt; i < lines.length; i += 1) {
    if (lines[i] === "});") {
      endAt = i;
      break;
    }
  }
  if (endAt < 0) throw new Error("找不到那条 e2e 的收尾，取材失败");
  const found = [];
  for (let i = declAt; i < endAt; i += 1) {
    const m = /^ *\/\/ 线 (\d+[a-z]?)\s*[：（](.+)$/u.exec(lines[i]);
    if (m) found.push([i + 1, `线 ${m[1]} ${m[2].replace(/[）：].*$/u, "").trim()}`]);
  }
  if (found.length !== 6) {
    throw new Error(`e2e 线注释认到 ${found.length} 段（预期 6），取材失败`);
  }
  return [
    found.map(([at, name], i) => [
      at,
      i + 1 < found.length ? found[i + 1][0] - 1 : endAt,
      name,
    ]),
    declAt + 1,
  ];
}

const UNIT_WIRES = loadUnitWires();
const [E2E_WIRES, E2E_DECL] = loadE2eWires();
console.log(
  `线表现推：单测 ${UNIT_WIRES.length} 发、e2e ${E2E_WIRES.length} 段线注释（声明行 ${E2E_DECL}）。`,
);

function wireOf(out, side) {
  if (side === "unit") {
    const rows = [
      ...new Set(
        [...out.matchAll(/service\.test\.ts:(\d+)/gu)].map((m) => Number(m[1])),
      ),
    ].sort((a, b) => a - b);
    const hit = new Set();
    for (const n of rows) {
      const w = UNIT_WIRES.find(([lo, hi]) => n >= lo && n <= hi);
      if (w) hit.add(w[2]);
    }
    for (const m of out.matchAll(
      /(?:FAIL .*service\.test\.ts > [^\n>]* > |× )([^\n]+?)\s*(?:\d+m?s)?\s*$/gmu,
    )) {
      const title = m[1].trim();
      const w = UNIT_WIRES.find(([, , name]) => name === title);
      if (w) hit.add(w[2]);
    }
    return hit.size ? [...hit].join(" + ") : `（未归类 ${rows.join(",") || "无"}）`;
  }
  const rows = [
    ...new Set(
      [...out.matchAll(/group-workbench\.spec\.ts:(\d+)/gu)]
        .map((m) => Number(m[1]))
        .filter((n) => n !== E2E_DECL),
    ),
  ].sort((a, b) => a - b);
  const hit = new Set();
  for (const n of rows) {
    const w = E2E_WIRES.find(([lo, hi]) => n >= lo && n <= hi);
    if (w) hit.add(w[2]);
  }
  return hit.size ? [...hit].join(" + ") : `（未归类 ${rows.join(",") || "无"}）`;
}

// 线 0（这一刻页面里没有那两句回执）声明为守卫线：它防的是「渲染条件恒真」，
// 而这两句只存在于上传回执的回调里 —— 没上传就没有它，恒真形状在本卡无从构造
// （本轮没有任何一条产品线的删除会让「未上传时就有回执」成立）。
// 它的承重方式是让 R1 不可能伪造「绿来自恒真」。
const GUARD_LINES = ["线 0 "];

const files = [ASSET, GROUP];
const original = new Map(
  files.map((f) => [f, { text: readFileSync(f, "utf8"), sha: "" }]),
);
for (const [f, entry] of original) {
  entry.sha = sha(entry.text);
  console.log(`${f} 起始 SHA ${entry.sha}`);
}

// —— 预热：锚点命中数 + 两把尺子在未变异上必须绿
let prewarmBad = 0;
for (const m of MUTATIONS) {
  const hits = count(original.get(m.file).text, m.from);
  if (hits !== 1) {
    console.log(`⛔ ${m.id} 在 ${m.file} 里锚点命中 ${hits} 次（必须恰好 1）—— 停机`);
    prewarmBad++;
  }
  if (m.from === m.to) {
    console.log(`⛔ ${m.id} 的 from 与 to 一字不差 ⇒ 假变异，停机`);
    prewarmBad++;
  }
}
if (prewarmBad > 0) process.exit(3);
console.log(`预热：${MUTATIONS.length} 根锚点全部恰好命中 1 次`);

for (const [name, spec] of [
  ["单测", unitRun()],
  ["e2e", e2eRun()],
]) {
  const pre = run(spec);
  const out = `${pre.stdout ?? ""}${pre.stderr ?? ""}`;
  if ((pre.status ?? -1) !== 0 || /No tests found/iu.test(out)) {
    console.log(`⛔ 未变异的${name}那一发没绿 —— 停（判据本身先坏）`);
    console.log(out.slice(-3000));
    process.exit(3);
  }
  console.log(`预热：未变异${name}绿，开工`);
}

const rows = [];
for (const m of MUTATIONS) {
  const entry = original.get(m.file);
  const mutated = entry.text.replace(m.from, m.to);
  if (mutated === entry.text) {
    console.log(`⛔ ${m.id} 替换后字节未变 —— 停`);
    process.exit(3);
  }
  writeFileSync(m.file, mutated);
  const sides = m.side === "both" ? ["unit", "e2e"] : [m.side];
  let out = "";
  const parts = [];
  try {
    for (const s of sides) {
      const res = run(s === "unit" ? unitRun() : e2eRun());
      out = `${res.stdout ?? ""}${res.stderr ?? ""}`;
      const counted = /\d+\s+(?:passed|failed|skipped)|\d+ tests?/u.test(out);
      let verdict;
      if ((res.status ?? -1) === 0) {
        verdict = m.control ? "SURVIVED(控制组如预期)" : "SURVIVED";
      } else if (!counted) verdict = "INDETERMINATE";
      else verdict = "KILLED";
      parts.push({
        side: s,
        verdict,
        which: verdict === "KILLED" ? wireOf(out, s) : "-",
      });
    }
  } finally {
    writeFileSync(m.file, entry.text);
  }
  const restored = sha(readFileSync(m.file, "utf8")) === entry.sha;
  const counted = parts.every((p) => p.verdict !== "INDETERMINATE");
  let verdict;
  if (!restored) verdict = "RESTORE-FAILED";
  else if (!counted) verdict = "INDETERMINATE";
  else if (parts.some((p) => p.verdict === "KILLED")) verdict = "KILLED";
  else verdict = m.control ? "SURVIVED(控制组如预期)" : "SURVIVED";
  const which =
    parts
      .filter((p) => p.verdict === "KILLED")
      .map((p) => `${p.side}：${p.which}`)
      .join(" + ") || "-";
  rows.push({ id: m.id, verdict, expect: m.expect, which });
  console.log(
    `> ${m.id} | ${verdict} | 预期红在：${m.expect} | 实红在：${
      verdict === "KILLED" ? which : "-"
    }`,
  );
  if (verdict === "KILLED" && parts.some((p) => p.which.startsWith("（未归类"))) {
    console.log("⛔ KILLED 但实红归类不到任何一根线 —— 停机（先怀疑变异把文件改崩）");
    console.log(out.slice(-3000));
    process.exit(6);
  }
  if (verdict === "RESTORE-FAILED") {
    console.log("⛔ 还原后 SHA 不一致 —— 立即停机，人工核对文件");
    process.exit(4);
  }
  if (verdict === "INDETERMINATE") {
    console.log("⛔ 那一发没有任何测试计数 —— 停机");
    console.log(out.slice(-2000));
    process.exit(5);
  }
}

console.log("\n=== 归因表 ===");
for (const r of rows) {
  console.log(`${r.verdict.padEnd(22)} ${r.id.padEnd(34)} 实红在：${r.which}`);
}
const ALL = [...UNIT_WIRES, ...E2E_WIRES];
const killedByWire = new Map();
for (const r of rows) {
  if (r.verdict !== "KILLED") continue;
  for (const [, , name] of ALL) {
    if (r.which.includes(name)) {
      if (!killedByWire.has(name)) killedByWire.set(name, []);
      killedByWire.get(name).push(r.id);
    }
  }
}
console.log("\n=== 逐线点名（谁替这根线代打） ===");
for (const [, , name] of ALL) {
  const ids = killedByWire.get(name) ?? [];
  if (GUARD_LINES.some((g) => name.startsWith(g))) {
    console.log(
      `◆ 守卫线（声明无可剪专属线）${name} ← ${ids.join(" / ") || "无专属击杀，见机头注释"}`,
    );
    continue;
  }
  console.log(
    `${ids.length ? "✓" : "✗ 无人剪过"} ${name} ← ${ids.join(" / ") || "无"}`,
  );
}
const realSurvived = rows.filter((r) => r.verdict === "SURVIVED").length;
const unwatched = ALL.filter(
  ([, , name]) =>
    !killedByWire.has(name) && !GUARD_LINES.some((g) => name.startsWith(g)),
).length;
console.log(
  `\n剪线 ${rows.length} 根（含 2 根控制组）：真线存活 ${realSurvived}，无目击者的线 ${unwatched}`,
);
console.log(
  realSurvived === 0 && unwatched === 0
    ? "✅ 真实接线全部被杀，且每根线各自有目击者"
    : `⚠ 存活 ${realSurvived} 根 / 无人剪过的线 ${unwatched} 根 ⇒ 判据不承重，别提交`,
);
