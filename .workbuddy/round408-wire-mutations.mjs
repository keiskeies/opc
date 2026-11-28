// 0088 变异机：逐根剪掉「插件登记那一刻的 installed_at 一路读到基本信息卡」的接线
// → 跑对应尺子（那 3 发单测 / 那一条 e2e）→ 立刻按 SHA 还原（自回滚）。
//
// 规矩（沿用 round407 的形状）：
//  · 每根线用 replace 真抹掉字节，不许只改注释；
//  · 锚点必须恰好命中 1 次，否则预热阶段就停机；
//  · 剪线后跑尺子，红 = KILLED，绿 = SURVIVED（测试不承重）；
//  · 无论红绿都先还原，再核对 SHA 与剪线前一致；
//  · 开工前先在【未变异】上跑两把尺子：必须都绿才准开工；
//  · 退非零但输出里没有任何测试计数 ⇒ 那一发什么都没测，判 INDETERMINATE 并停机；
//  · KILLED 但实红归类不到任何一根线 ⇒ 停机人工看（多半是变异把文件改崩，那种红不承重）。
//
// 落库侧 S1…S6（尺子：单测，其中多根另跑 e2e）· 渲染侧 R1…R5 + 客户端 C1…C6
// （尺子：e2e）· C7 = 控制组（安装弹窗里那句配置说明），它【应当】活下来。
//
// 服务端变异一律保持参数个数不变：runSql 每次都先过 assertParamCount，问号数一变
// 就是当场抛错杀死的变异 —— 那种红什么判据也不承重（round384「runner 启动即错那次
// 跑什么都没测」的同族）。所以漂移一律写成 `installed_at = installed_at + N`：SQL 合法、
// 参数不变、只有钟动了。N 分两档，各测一把尺：+1（毫秒）只有读裸数的尺子看得见，
// +86400000（一天）连只到秒的 DOM 也看得见 —— 两档缺一档，「DOM 判据遮得住亚秒漂移」
// 这件事就只是嘴上说说。
//
// 三根【守卫线】里只剩一根（点名时走 ◆，不参与「无人剪过」计数，也不许冒领别人的击杀）：
//  · 线 1（尺子自证）读的是测试自己那份 fmtLocal，与 group.js 的字节没有因果。它承重的
//    方式是让 线 3 起不可能永真：R3（渲染那一刻 Date.now()）这一发的击杀就靠它拉开的那
//    一秒 —— 尺子若分不开，R3 会一路活到 线 4 之后。
// 其余两曾经想声明成守卫线，各被一发真变异体驳回，记录在案免得下轮又想当然：
//  · 线 4 曾判「hashchange 与 boot 两支互为替身 ⇒ 专属体不存在」。第一版把 线 0 从深链
//    改成应用内导航、再让 线 4 去 goto(#/settings/<id>)，C5 照样【存活】—— 因为点完那一行
//    setRoute 已把状态镜像进 hash（group.js:956），页面地址本来就是 #/settings/<id>，
//    goto 一枚除 hash 外相同的地址是同文档导航，boot() 一次也没跑。前一轮「每次 goto 都
//    真重载」的读法是错的：那次红在【线 0】只因那一版的 线 0 挂在带 hash 的地址上。
//    把 线 4/6/7 换成 page.reload() 之后 C5 才有自己的目击者 —— 顺带说明这三发此前
//    标的「重载后」是空话：读到的一直是同一份内存里的 state。
//  · 线 6 曾判「DOM 读者在上游 ⇒ 永远拿不到第一目击者」。S1（+1 毫秒）确实如它所料在
//    线 5 存活了一发（fmtDateTime 只到秒，+1ms 渲染成同一串），但 S6 把同一支改成 +1 天
//    ⇒ 线 5 的 DOM 判据当场红：DOM 遮住的只是【亚秒级】漂移，不是全部漂移。
//    所以线 6 有专属目击者，不该挂 ◆。
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const SERVICE = "packages/hub/src/plugins/service.ts";
const GROUP = "packages/web/public/group.js";
const UNIT = "packages/hub/test/plugins/service.test.ts";
const E2E = "test/e2e/group-workbench.spec.ts";
const E2E_TITLE = "插件登记的钟：安装那一刻上界面且此后不再漂移";
const UNIT_TITLE = "登记时刻";

/** shell: true 是必需的：Windows 上 npx 是 npx.cmd，不经 shell 会 ENOENT。 */
const runSpec = (args) => ({
  cmd: "npx",
  args,
  opts: { shell: true, env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" } },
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
/** 基本信息卡里新加的那一整句「安装于 …」。 */
const P_CLOCK = [
  '            h("p", {',
  '              class: "help",',
  "              text: `安装于 ${fmtDateTime(plugin.installed_at)}`,",
  "            }),",
  "",
].join("\n");
/** 同一句里读的是哪一列（R2 改标签、R3 改时刻、R4 改列，都锚这一行）。 */
const TEXT_CLOCK =
  "              text: `安装于 ${fmtDateTime(plugin.installed_at)}`,\n";
/** 全站共用的日期时间格式化器（只到秒）。 */
const FMT_LINE =
  '  value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "—";';
/** 安装/保存弹窗的收尾：拉新 → 重绘 → 播报。 */
const CORE_INSTALL =
  "      await loadCore();\n" +
  "      renderList();\n" +
  "      renderMain();\n" +
  '      toast(editing ? "插件已保存" : "插件已安装");\n';
/** 启停的收尾（同一形状，另一处字节）。 */
const CORE_TOGGLE =
  "      await loadCore();\n" +
  "      renderList();\n" +
  "      renderMain();\n" +
  '      toast(plugin.enabled ? "插件已停用" : "插件已启用");\n';
/** 探活的收尾：后面紧跟那句「外层 result.ok 只代表…」注释，靠它保唯一。 */
const CORE_PROBE =
  "    await loadCore();\n" +
  "    renderList();\n" +
  "    renderMain();\n" +
  "    // 外层 result.ok 只代表「探测已记账」：连不上也落 last_probe_json 并记审计，\n";
/** hash 的 id 段落在哪个分区 —— 深链 #/<plugin_id> 唯一的认领处。 */
const RESOLVE_PLUGINS =
  '  if (state.plugins.some((p) => p.plugin_id === id)) return "plugins";\n';
/** 左侧名单的空态守卫。 */
const EMPTY_GUARD =
  "  if (!state.plugins.length)\n" + "    content.append(\n";
/** 首屏按 hash 的 id 段认领 settings 分区 —— 线 4 深链唯一的接线。 */
const BOOT_SETTINGS =
  '      else if (route === "documents") await openDocument(decoded);\n' +
  '      else if (route === "settings") setRoute(route, decoded);\n';

// —— 落库侧锚点（service.ts）
const SQL_META =
  'const UPDATE_PLUGIN_META_SQL =\n  "UPDATE plugins SET name = ?, config_json = ? WHERE plugin_id = ?";';
const SQL_ENDPOINT =
  '  "UPDATE plugins SET endpoint = ? WHERE plugin_id = ?";';
const SQL_ENABLED =
  '  "UPDATE plugins SET enabled = ? WHERE plugin_id = ?";';
const SQL_PROBE =
  '  "UPDATE plugins SET last_probe_json = ? WHERE plugin_id = ?";';
const PARAMS_MCP =
  "    const insertParams: unknown[] = [\n" +
  "      pluginId,\n" +
  "      name,\n" +
  '      "mcp",\n' +
  "      o.req.endpoint,\n" +
  "      JSON.stringify(o.req.config),\n" +
  "      o.nowMs,\n" +
  "    ];\n";

const MUTATIONS = [
  // ================= 落库侧 =================
  {
    id: "S1-改名那一支顺手推钟",
    file: SERVICE,
    side: "both",
    from: SQL_META,
    to: 'const UPDATE_PLUGIN_META_SQL =\n  "UPDATE plugins SET name = ?, config_json = ?, installed_at = installed_at + 1 WHERE plugin_id = ?";',
    expect:
      "单测：U2（返回体 + 裸列都钉 NOW）；e2e：停在线 6 那次读裸数 —— +1 毫秒在只到秒的 DOM 上渲染成同一串，线 5 照绿（两轮实测都是这个归类）",
  },
  {
    id: "S2-改端点那一支顺手推钟",
    file: SERVICE,
    side: "unit",
    from: SQL_ENDPOINT,
    to: '  "UPDATE plugins SET endpoint = ?, installed_at = installed_at + 1 WHERE plugin_id = ?";',
    expect:
      "单测：U2（一次 PATCH 改三格，钟一毫秒不许动）。e2e 不跑这一支：改名 PATCH 带的端点与库里同一串 ⇒ 服务端 endpoint 分支不进，跑了只会白活",
  },
  {
    id: "S3-启停那一支顺手推钟",
    file: SERVICE,
    side: "both",
    from: SQL_ENABLED,
    to: '  "UPDATE plugins SET enabled = ?, installed_at = installed_at + 1 WHERE plugin_id = ?";',
    expect:
      "单测：U2；e2e：停在线 7（改名那发干净 ⇒ 这次推钟的第一读者是线 7 里那次读库）",
  },
  {
    id: "S4-探活那一支顺手推钟",
    file: SERVICE,
    side: "both",
    from: SQL_PROBE,
    to: '  "UPDATE plugins SET last_probe_json = ?, installed_at = installed_at + 1 WHERE plugin_id = ?";',
    expect:
      "单测：U3（落的是 probed_at，登记钟不许陪着动）；e2e：停在线 8 那次读库",
  },
  {
    id: "S5-安装时登记钟写成固定纪元",
    file: SERVICE,
    side: "both",
    from: PARAMS_MCP,
    to:
      "    const insertParams: unknown[] = [\n" +
      "      pluginId,\n" +
      "      name,\n" +
      '      "mcp",\n' +
      "      o.req.endpoint,\n" +
      "      JSON.stringify(o.req.config),\n" +
      "      1700000000000,\n" +
      "    ];\n",
    expect:
      "单测：U1 三处读数钉 NOW+7；e2e：停在线 0b 的窗口断言（钟必须落在「点安装」这一瞬）",
  },
  {
    id: "S6-改名那一支把钟推走一天",
    file: SERVICE,
    side: "both",
    from: SQL_META,
    to: 'const UPDATE_PLUGIN_META_SQL =\n  "UPDATE plugins SET name = ?, config_json = ?, installed_at = installed_at + 86400000 WHERE plugin_id = ?";',
    expect:
      "单测：U2；e2e：停在线 5 —— 与 S1 同一支语句、只差一档幅度：+1 毫秒在 线 5 的 DOM 上活得住（fmtDateTime 只到秒，0086 的 M4），+一天连只到秒的读数也遮不住。S1 在 线 5 存活、却在 线 6 红，这一发把「DOM 那把尺只遮得住亚秒漂移」钉成两发的对照",
  },
  // ================= 渲染侧 =================
  {
    id: "R1-「安装于」那一整句不渲染",
    file: GROUP,
    side: "e2e",
    from: P_CLOCK,
    to: "",
    expect:
      "线 2（卡片里数得出那一句）；线 0 的 count 0 照绿 —— 剪掉不会伪造出「恒真」那种红",
  },
  {
    id: "R2-标签换成「登记于」",
    file: GROUP,
    side: "e2e",
    from: TEXT_CLOCK,
    to: "              text: `登记于 ${fmtDateTime(plugin.installed_at)}`,\n",
    expect: "线 2（basicLine 按标签取那一句 ⇒ count 落在 0）",
  },
  {
    id: "R3-渲染那一刻当登记钟",
    file: GROUP,
    side: "e2e",
    from: TEXT_CLOCK,
    to: "              text: `安装于 ${fmtDateTime(Date.now())}`,\n",
    expect:
      "线 3（判的是「安装于 + fmtDateTime(服务端那一枚)」整句合成串）—— 这一发的击杀靠线 1 拉开的那一秒以上",
  },
  {
    id: "R4-登记钟读成探活时刻",
    file: GROUP,
    side: "e2e",
    from: TEXT_CLOCK,
    to:
      "              text: `安装于 ${fmtDateTime(plugin.last_probe_json?.probed_at ?? plugin.installed_at)}`,\n",
    expect:
      "线 8（第一发探活之前那格是 null ⇒ 前面七段全绿，只有两格同框这刻分得开）",
  },
  {
    id: "R5-共用格式化器退化成只到日",
    file: GROUP,
    side: "e2e",
    from: FMT_LINE,
    to: '  value ? new Date(value).toLocaleDateString("zh-CN") : "—";',
    expect: "线 3 起所有时刻读数；同时证明尺子读的是那把尺而不是「页面上有个日期」",
  },
  {
    id: "C1-安装/保存后不重新拉状态",
    file: GROUP,
    side: "e2e",
    from: CORE_INSTALL,
    to: '      renderList();\n      renderMain();\n      toast(editing ? "插件已保存" : "插件已安装");\n',
    expect:
      "线 2（SSE 已掐 ⇒ 左侧名单里出现这一行只可能是 state.plugins 被回调拉新）",
  },
  {
    id: "C2-启停后不重新拉状态",
    file: GROUP,
    side: "e2e",
    from: CORE_TOGGLE,
    to: '      renderList();\n      renderMain();\n      toast(plugin.enabled ? "插件已停用" : "插件已启用");\n',
    expect:
      "线 7 的按钮那一发（播报照报「插件已停用」，卡片却从旧 state 重绘 ⇒ 按钮还写「停用插件」）",
  },
  {
    id: "C3-探活后不重新拉状态",
    file: GROUP,
    side: "e2e",
    from: CORE_PROBE,
    to:
      "    renderList();\n" +
      "    renderMain();\n" +
      "    // 外层 result.ok 只代表「探测已记账」：连不上也落 last_probe_json 并记审计，\n",
    expect: "线 8（「上次探测失败」那一格 count 停在 0：库里落了，卡片没读到）",
  },
  {
    id: "C4-深链不认领插件分区",
    file: GROUP,
    side: "e2e",
    from: RESOLVE_PLUGINS,
    to: "",
    expect:
      "线 2（点那一行也走 openSettingsItem → setRoute → resolveSettingsSection ⇒ 认领失败最早在 线 2 的 DOM 判据上露出来；线 4 有 C5 专打，这里不冒领）",
  },
  {
    id: "C5-首屏不认领 settings 的条目 id",
    file: GROUP,
    side: "e2e",
    from: BOOT_SETTINGS,
    to: '      else if (route === "documents") await openDocument(decoded);\n',
    expect:
      "线 4（boot 按 hash 的 id 段认领条目那一支被剪 ⇒ 整页 reload 后落在分区总览，标题先不对）",
  },
  {
    id: "C6-左侧名单的空态守卫恒假",
    file: GROUP,
    side: "e2e",
    from: EMPTY_GUARD,
    to: "  if (false)\n    content.append(\n",
    expect:
      "线 0（空态说明不再出现 ⇒ 判「这一刻还没有这一格」的那发拿不到锚）",
  },
  {
    id: "C7-控制组：安装弹窗里的配置说明改掉（应当存活）",
    file: GROUP,
    side: "e2e",
    from: '              "随插件登记保存的键值配置，安装后不可在这里改写。",\n',
    to: '              "随插件登记保存的键值配置。",\n',
    expect: "无（范围声明：判据不认提示语）",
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
  const start = lines.findIndex((l) => l.startsWith('describe("登记时刻 installed_at'));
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
    const m = /^ *\/\/ 线 (\d+[a-z]?)（(.+?)）/u.exec(lines[i]);
    if (m) found.push([i + 1, `线 ${m[1]} ${m[2]}`]);
  }
  if (found.length !== 10) {
    throw new Error(`e2e 线注释认到 ${found.length} 段（预期 10，含线 0b）—— 取材失败`);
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
    // `FAIL file > describe > it 标题` 与 list reporter 的 `× it 标题` 都按标题点名：
    // 一个 it 里挂了多发射，`❯ file:N:C` 只报 vitest 挑的那一格，其余的发不落行。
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

const GUARD_LINES = ["线 1 尺子自证"];

const files = [SERVICE, GROUP];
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
  // side:"both" ⇒ 同一份变异字节上两把尺子各跑一发（先单测后 e2e）：落库侧那根线
  // 在 e2e 上也有自己的读者（线 5/7/8），只跑单测就是「单测替 e2e 代打」。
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
  // KILLED 但红点归类不到任何一根线 ⇒ 多半是「文件压根没跑起来」（语法错、
  // 启动崩），那种红不承重任何判据，不能计入击杀 —— 停机人工看原文。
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
  console.log(`${r.verdict.padEnd(22)} ${r.id.padEnd(30)} 实红在：${r.which}`);
}
// 每根线要有【只属于它】的目击者：全局清扫会替没有自己判据的线代打，
// 全红也可能漏掉一根从没被单独剪过的线。所以这里按「实红在」逐线点名。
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
    console.log(`◆ 守卫线（声明无可剪专属线）${name} ← ${ids.join(" / ") || "无专属击杀，见机头注释"}`);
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
  `\n剪线 ${rows.length} 根（含 1 根控制组）：真线存活 ${realSurvived}，无目击者的线 ${unwatched}`,
);
console.log(
  realSurvived === 0 && unwatched === 0
    ? "✅ 真实接线全部被杀，且每根线各自有目击者"
    : `⚠ 存活 ${realSurvived} 根 / 无人剪过的线 ${unwatched} 根 ⇒ 判据不承重，别提交`,
);
