// 0091 变异机：逐根剪掉「传输墙由契约推导 + base64 两道门 + fmtBytes MB 档」的接线
// → 跑对应尺子（transport-cap 5 发单测 / 0091 那条 e2e）→ 立刻按 SHA 还原（自回滚）。
//
// 规矩（沿用 round410 的形状）：
//  · 每根线用 replace 真抹掉字节，不许只改注释；
//  · 锚点必须恰好命中 1 次，否则预热阶段就停机；
//  · 剪线后跑尺子，红 = KILLED，绿 = SURVIVED（测试不承重）；
//  · 无论红绿都先还原，再核对 SHA 与剪线前一致；
//  · 开工前先在【未变异】上跑两把尺子：必须都绿才准开工；
//  · 退非零但输出里没有任何测试计数 ⇒ 那一发什么都没测，判 INDETERMINATE 并停机；
//  · KILLED 但实红归类不到任何一根线 ⇒ 停机人工看。
//
// 本轮与 0089/0090 的形状差异：被剪的三个对象里有两个是【本轮新写】的守卫
// （推导式 MAX_BODY_BYTES、线性形状正则），剪回旧字节就是复现原始缺陷 ——
// S1（墙回 64KB）与 R1（正则回递归形）这两发同时充当缺陷 1 / 缺陷 2 的红探针。
// 控制组 K1/K2/K3 声明为应存活：K3（整段删形状档）的存活理由是【重叠守卫】——
// 规范与否由往返判定独立兜底（逐字节），形状档的独立证人是 B3（形状过严误杀合法
// 上传）与 R1（非线性炸栈），不是「删掉它 422 会变 201」。
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const SERVER = "packages/hub/src/http/server.ts";
const CATALOG = "packages/hub/src/http/catalog.ts";
const GROUP = "packages/web/public/group.js";
const SVC = "packages/hub/src/assets/service.ts";
const UNIT = "packages/hub/test/http/transport-cap.test.ts";
const E2E = "test/e2e/group-workbench.spec.ts";
const E2E_TITLE =
  "超过旧 64KiB 墙的文件能真导入，回执按 MB 档读服务端 size_bytes";
const UNIT_DESC = 'describe("传输层上限与契约上界（0091）"';

/** shell: true 是必需的：Windows 上 npx 是 npx.cmd，不经 shell 会 ENOENT。 */
const runSpec = (args) => ({
  cmd: "npx",
  args,
  opts: {
    shell: true,
    env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
  },
});
const unitRun = () => runSpec(["vitest", "run", UNIT]);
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

// —— server.ts 锚点
/** 推导式墙（S1 剪回旧值、S2 剪掉余量、S3 剪成无限、E1 与 S1 同锚走 e2e 尺子）。 */
const WALL =
  "export const MAX_BODY_BYTES = Math.ceil(MAX_ASSET_BYTES / 3) * 4 + 4 * 1024;\n";
const WALL_NO_PAD =
  "export const MAX_BODY_BYTES = Math.ceil(MAX_ASSET_BYTES / 3) * 4;\n";
/** 413 响应文案的中段（K2：判据只认状态码，不认这句的措辞）。 */
const MSG_413 =
  '                " 字节。413 而不是 422：422 说「内容不合 schema」，" +\n';

// —— catalog.ts 锚点
const SHAPE_GATE =
  '    if (!/^[A-Za-z0-9+/]*={0,2}$/u.test(encoded)) {\n' +
  '      return invalidBody("data_base64 不是合法 base64。");\n' +
  "    }\n";
const SHAPE_STRICT =
  '    if (!/^[A-Za-z0-9+/]*$/u.test(encoded)) {\n' +
  '      return invalidBody("data_base64 不是合法 base64。");\n' +
  "    }\n";
const ROUNDTRIP_GATE =
  '    if (data.toString("base64") !== encoded)\n' +
  '      return invalidBody("data_base64 不是规范 base64。");\n';
const ROUNDTRIP_INVERTED =
  '    if (data.toString("base64") === encoded)\n' +
  '      return invalidBody("data_base64 不是规范 base64。");\n';
/** 缺陷 2 本体：抬墙前被遮蔽的递归量词正则（实测 4,473,912 字符起 RangeError）。 */
const OLD_REGEX =
  "/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u";
const NEW_REGEX = "/^[A-Za-z0-9+/]*={0,2}$/u";

// —— service.ts 锚点
/** 视图层把列读成 number 的那一行（S4 换成常量 ⇒ 回执读数恒 0）。 */
const META_READ = "    size_bytes: Number(row.size_bytes),\n";

// —— group.js 锚点
/** fmtBytes 的 MB 档（F1 抹掉 ⇒ 1.19MB 落空返回 undefined）。 */
const FMT_MB = '  return `${(size / (1024 * 1024)).toFixed(1)} MB`;\n';
/** 播报落点（E2：回执压根不挂 ⇒ 证明 #toastRegion 对这个测试不是装饰）。 */
const TOAST_APPEND = '  $("#toastRegion").append(item);\n';
/** 控制组：导入弹窗的帮助文案（判据不读它）。 */
const HELP_TEXT =
  '          text: "文件先以 base64 上传到 assets，再由 Hub 解析并登记为文档。最大 20 MB。",\n';

const MUTATIONS = [
  // ================= 传输墙（尺子：单测） =================
  {
    id: "S1-墙剪回旧的 64KB",
    file: SERVER,
    side: "unit",
    from: WALL,
    to: "export const MAX_BODY_BYTES = 64 * 1024;\n",
    expect:
      "结构线（≥b64Max+4096 不成立）+ 真TCP（200KB 折成裸 413）+ 1.2MB + 20MB+1（413 代答 422 且自证墙内不成立）—— 这一发就是缺陷 1 的红探针",
  },
  {
    id: "S2-推导式里剪掉 4KB 包裹余量",
    file: SERVER,
    side: "unit",
    from: WALL,
    to: WALL_NO_PAD,
    expect:
      "结构线（b64Max < b64Max+4096）+ 20MB+1（body 比 base64 上界多出几十字节 ⇒ 自证墙内先红）",
  },
  {
    id: "S3-墙剪成正无穷（OOM 守卫退化）",
    file: SERVER,
    side: "unit",
    from: WALL,
    to: "export const MAX_BODY_BYTES = Number.POSITIVE_INFINITY;\n",
    expect:
      "结构线只红在有限数那一半（≥ 与 ≤ 对 Infinity 恒真 —— 这正是那半句存在的全部理由）",
  },
  {
    id: "S4-视图层不读 size_bytes 那一列",
    file: SVC,
    side: "unit",
    from: META_READ,
    to: "    size_bytes: 0,\n",
    expect:
      "真TCP（0 对不上 204800）+ 1.2MB（0 对不上 1258291）—— 尺寸读数在传输侧的承重",
  },
  // ================= base64 两道门（尺子：单测） =================
  {
    id: "B1-往返判定整段剪掉",
    file: CATALOG,
    side: "unit",
    from: ROUNDTRIP_GATE,
    to: "",
    expect:
      "base64-422 线（\"AAAA==\" 解出 3 字节再编码变 \"AAA=\" —— 没有往返它就作为规范数据 201 入库）",
  },
  {
    id: "B2-往返判定极性翻转",
    file: CATALOG,
    side: "unit",
    from: ROUNDTRIP_GATE,
    to: ROUNDTRIP_INVERTED,
    expect:
      "真TCP（规范数据被 422 拒收）+ 1.2MB + base64-422 线（不规范的反被放行 201）",
  },
  {
    id: "B3-形状档剪严：去掉对尾部 = 的许可",
    file: CATALOG,
    side: "unit",
    from: SHAPE_GATE,
    to: SHAPE_STRICT,
    expect:
      "真TCP（200KB ⇒ base64 带一枚 = ⇒ 合法上传 422）+ 1.2MB（带两枚 ==）—— 形状档对合法上传的承重",
  },
  {
    id: "R1-形状档剪回递归量词旧写法",
    file: CATALOG,
    side: "unit",
    from: NEW_REGEX,
    to: OLD_REGEX,
    expect:
      "20MB+1 线（26,962,024 字符 ≫ 4,473,912 阈值 ⇒ RangeError ⇒ 500，等不来 422）—— 这一发就是缺陷 2 的红探针；1.2MB 只有 1.6M 字符、在阈值下，由 20MB+1 那发承重",
  },
  // ================= 渲染侧 MB 档（尺子：e2e） =================
  {
    id: "E1-墙剪回 64KB（e2e 侧）",
    file: SERVER,
    side: "e2e",
    from: WALL,
    to: "export const MAX_BODY_BYTES = 64 * 1024;\n",
    expect: "线 1（1.19MB 上传折成裸 413，等不来 201）",
  },
  {
    id: "F1-fmtBytes 的 MB 档抹掉",
    file: GROUP,
    side: "e2e",
    from: FMT_MB,
    to: "",
    expect:
      "线 2（1.19MB 落空返回 undefined ⇒ 「文档已导入（undefined）」）—— MB 分支的活体目击者",
  },
  {
    id: "E2-播报压根不挂进回执区（结构面）",
    file: GROUP,
    side: "e2e",
    from: TOAST_APPEND,
    to: "  void item;\n",
    expect: "线 2（#toastRegion 永远等不到那句 —— 这个测试的 toast 锚不是装饰）",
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
    id: "K2-控制组：413 文案中段改写（应当存活）",
    file: SERVER,
    side: "unit",
    from: MSG_413,
    to: '                " 字节。请缩小请求体后重试。" +\n',
    expect:
      "无（判据认状态码与 not.toMatch 的方向；not 侧对缺失文案恒真是预期内的冗余，承重的是 422/201 两枚状态码）",
    control: true,
  },
  {
    id: "K3-控制组：形状档整段删除（应当存活 —— 重叠守卫）",
    file: CATALOG,
    side: "unit",
    from: SHAPE_GATE,
    to: "",
    expect:
      "无：往返判定逐字节独立兜底，删形状档后三种坏法仍全 422。形状档的独立证人是 B3（过严误杀）与 R1（非线性炸栈），不是这条 422",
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
  const start = lines.findIndex((l) => l.startsWith(UNIT_DESC));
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
  if (found.length !== 5) {
    throw new Error(`单测用例只认到 ${found.length} 发（预期 5），取材失败`);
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
    const m = /^ *\/\/ 线 (\d+)/u.exec(lines[i]);
    if (m) found.push([i + 1, `线 ${m[1]}`]);
  }
  if (found.length !== 3) {
    throw new Error(`e2e 线注释认到 ${found.length} 段（预期 3：线1×2+线2），取材失败`);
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
        [...out.matchAll(/transport-cap\.test\.ts:(\d+)/gu)].map((m) =>
          Number(m[1]),
        ),
      ),
    ].sort((a, b) => a - b);
    const hit = new Set();
    for (const n of rows) {
      const w = UNIT_WIRES.find(([lo, hi]) => n >= lo && n <= hi);
      if (w) hit.add(w[2]);
    }
    for (const m of out.matchAll(
      /(?:FAIL .*transport-cap\.test\.ts > [^\n>]* > |× )([^\n]+?)\s*(?:\d+m?s)?\s*$/gmu,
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

const files = [SERVER, CATALOG, GROUP, SVC];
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
  const sides = [m.side];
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
  console.log(`${r.verdict.padEnd(22)} ${r.id.padEnd(40)} 实红在：${r.which}`);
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
  console.log(
    `${ids.length ? "✓" : "✗ 无人剪过"} ${name} ← ${ids.join(" / ") || "无"}`,
  );
}
const realSurvived = rows.filter((r) => r.verdict === "SURVIVED").length;
const unwatched = ALL.filter(([, , name]) => !killedByWire.has(name)).length;
console.log(
  `\n剪线 ${rows.length} 根（含 3 根控制组）：真线存活 ${realSurvived}，无目击者的线 ${unwatched}`,
);
console.log(
  realSurvived === 0 && unwatched === 0
    ? "✅ 真实接线全部被杀，且每根线各自有目击者"
    : `⚠ 存活 ${realSurvived} 根 / 无人剪过的线 ${unwatched} 根 ⇒ 判据不承重，别提交`,
);
