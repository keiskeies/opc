// 0089 变异机：逐根剪掉「入群那一刻的 joined_at 一路读到席位行」的接线
// → 跑对应尺子（那 5 发单测 / 那一条 e2e）→ 立刻按 SHA 还原（自回滚）。
//
// 规矩（沿用 round408 的形状）：
//  · 每根线用 replace 真抹掉字节，不许只改注释；
//  · 锚点必须恰好命中 1 次，否则预热阶段就停机；
//  · 剪线后跑尺子，红 = KILLED，绿 = SURVIVED（测试不承重）；
//  · 无论红绿都先还原，再核对 SHA 与剪线前一致；
//  · 开工前先在【未变异】上跑两把尺子：必须都绿才准开工；
//  · 退非零但输出里没有任何测试计数 ⇒ 那一发什么都没测，判 INDETERMINATE 并停机；
//  · KILLED 但实红归类不到任何一根线 ⇒ 停机人工看（多半是变异把文件改崩，那种红不承重）。
//
// 落库侧 S1…S6（尺子：单测，S5 另跑 e2e）· 渲染侧 R1…R4 + 客户端 C1…C4 + 结构面 C6
// （尺子：e2e）· C5 = 控制组（特助席的席位文案），它【应当】活下来。
//
// joined_at 与 0088 的 installed_at 有一个结构差：本字段【没有任何 UPDATE 路径】——
// 四个 INSERT 站点之外只有 DELETE。所以「顺手推钟」那族在 0088 是改既有 UPDATE 的
// SET 清单，这里只能是【拼接一条推钟语句】（S5：PATCH 群时把全群席位推走一天；
// S6：归档成员时把 TA 的席位推走一天）。落库侧其余四发（S1–S4）是坐席那一刻落错值
// （固定纪元），单测按 (group, member, seat) 双读数钉死，e2e 抓不到它们 ——
// DOM 判据与对照组读的是同一格库值，插入值整体错位时两边一起错，界面分不出来；
// 那是单测的职责面，不是渲染侧失守（0088 的 S1–S4 里 e2e 能看见的是「PATCH 推钟」
// 那一类，这里对应 S5）。
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const GSVC = "packages/hub/src/groups/service.ts";
const MSVC = "packages/hub/src/members/service.ts";
const GROUP = "packages/web/public/group.js";
const UNIT = "packages/hub/test/groups/service.test.ts";
const E2E = "test/e2e/group-workbench.spec.ts";
const E2E_TITLE = "入群时刻的钟：席位行读出服务端那一枚 joined_at，拉人改名都不许碰";
const UNIT_TITLE = "入群时刻";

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
/** 席位行里新加的那一截「· 入群于 …」（连整段 small 一起锚，防只删半截）。 */
const SMALL_CLOCK =
  "                  h(\"small\", {\n" +
  "                    text: `${roleName(seat.role_id)} · ${seatLabels[seat.seat]} · 入群于 ${fmtDateTime(seat.joined_at)}`,\n" +
  "                  }),\n";
/** 同一行里读的是哪一列（R2 改标签、R3 改时刻，都锚这一行）。 */
const TEXT_CLOCK =
  "                    text: `${roleName(seat.role_id)} · ${seatLabels[seat.seat]} · 入群于 ${fmtDateTime(seat.joined_at)}`,\n";
/** 全站共用的日期时间格式化器（只到秒）。 */
const FMT_LINE =
  '  value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "—";';
/** 席位卡的锚 id —— 判据全部挂在它上面，它改名判据必须瞎（C6 结构面）。 */
const SEATS_CARD = '            { class: "card", id: "group-seats" },\n';
/** 拉人进群的收尾：拉新 → 重绘 → 播报。 */
const CORE_ADD =
  "    await loadCore();\n" +
  "    renderList();\n" +
  "    renderMain();\n" +
  '    toast("成员已入座");\n';
/** 保存群资料的收尾（同一形状，另一处字节）。 */
const CORE_SAVE =
  "      await loadCore();\n" +
  "      renderList();\n" +
  "      renderMain();\n" +
  '      toast("群组已保存");\n';
/** 移出席位的收尾。 */
const CORE_REMOVE =
  "      await loadCore();\n" +
  "      renderList();\n" +
  "      renderMain();\n" +
  '      toast("已移出群组");\n';
/** 首屏按 hash 的 id 段认领 settings 条目 —— 线 3 重载唯一的接线。
 *  前一行（await openDocument）是认领块里 boot 独有、hashchange 侧没有的字节，靠它保唯一。 */
const BOOT_SETTINGS =
  '      else if (route === "documents") await openDocument(decoded);\n' +
  '      else if (route === "settings") setRoute(route, decoded);\n';

// —— 落库侧锚点
/** groups：拉人那支（joined_at 是第 5 参，换成纪元 = 坐进 1970）。 */
const PARAMS_ADD =
  "    const seatParams: unknown[] = [\n" +
  "      o.groupId,\n" +
  "      o.req.member_id,\n" +
  "      seatRoleId,\n" +
  '      "member",\n' +
  "      o.nowMs,\n" +
  "    ];\n";
const PARAMS_ADD_EPOCH =
  "    const seatParams: unknown[] = [\n" +
  "      o.groupId,\n" +
  "      o.req.member_id,\n" +
  "      seatRoleId,\n" +
  '      "member",\n' +
  "      1700000000000,\n" +
  "    ];\n";
/** groups：建群成员席那支。 */
const PARAMS_CREATE_MEMBER =
  "      const seatParams: unknown[] = [\n" +
  "        groupId,\n" +
  "        mid,\n" +
  "        m.role_id,\n" +
  '        "member",\n' +
  "        o.nowMs,\n" +
  "      ];\n";
const PARAMS_CREATE_MEMBER_EPOCH =
  "      const seatParams: unknown[] = [\n" +
  "        groupId,\n" +
  "        mid,\n" +
  "        m.role_id,\n" +
  '        "member",\n' +
  "        1700000000000,\n" +
  "      ];\n";
/** groups：特助席那支。 */
const PARAMS_COS =
  '    const cosSeatParams: unknown[] = [groupId, cosId, "cos", "cos", o.nowMs];\n';
const PARAMS_COS_EPOCH =
  '    const cosSeatParams: unknown[] = [groupId, cosId, "cos", "cos", 1700000000000];\n';
/** members：招聘即落座那支。 */
const PARAMS_HIRE =
  "      const seatParams: unknown[] = [gid, memberId, o.req.role_id, o.nowMs];\n";
const PARAMS_HIRE_EPOCH =
  "      const seatParams: unknown[] = [gid, memberId, o.req.role_id, 1700000000000];\n";
/** PATCH 群：UPDATE 之后拼一条「把全群席位推走一天」—— UPDATE_GROUP_SQL 只动 groups，
 *  席位钟本来碰不到；这一拼就是把「PATCH 不许碰席钟」那条不变量真抹掉。 */
const PATCH_GROUP_RUN =
  "    db.prepare(UPDATE_GROUP_SQL).run(...(params as never[]));\n" +
  "\n" +
  "    const after = mustGroup(db, o.groupId);\n";
const PATCH_GROUP_DRIFT =
  "    db.prepare(UPDATE_GROUP_SQL).run(...(params as never[]));\n" +
  "    db.prepare(\n" +
  '      "UPDATE group_members SET joined_at = joined_at + 86400000 WHERE group_id = ?",\n' +
  "    ).run(o.groupId);\n" +
  "\n" +
  "    const after = mustGroup(db, o.groupId);\n";
/** 归档成员：UPDATE 之后拼一条「把 TA 的席位推走一天」。 */
const ARCHIVE_RUN =
  "    db.prepare(UPDATE_MEMBER_SQL).run(...(params as never[]));\n";
const ARCHIVE_DRIFT =
  "    db.prepare(UPDATE_MEMBER_SQL).run(...(params as never[]));\n" +
  "    db.prepare(\n" +
  '      "UPDATE group_members SET joined_at = joined_at + 86400000 WHERE member_id = ?",\n' +
  "    ).run(o.memberId);\n";

const MUTATIONS = [
  // ================= 落库侧 =================
  {
    id: "S1-拉人落席坐进固定纪元",
    file: GSVC,
    side: "unit",
    from: PARAMS_ADD,
    to: PARAMS_ADD_EPOCH,
    expect:
      "单测：U2 钉 NOW+5；U3 的第二次落席钉 NOW+9（复职拿新钟那发同一支语句，它要能点名）",
  },
  {
    id: "S2-建群成员席坐进固定纪元",
    file: GSVC,
    side: "unit",
    from: PARAMS_CREATE_MEMBER,
    to: PARAMS_CREATE_MEMBER_EPOCH,
    expect: "单测：U1 的成员席半边（视图+裸列都钉建群 nowMs）",
  },
  {
    id: "S3-特助席坐进固定纪元",
    file: GSVC,
    side: "unit",
    from: PARAMS_COS,
    to: PARAMS_COS_EPOCH,
    expect: "单测：U1 的特助席半边",
  },
  {
    id: "S4-招聘即落座坐进固定纪元",
    file: MSVC,
    side: "unit",
    from: PARAMS_HIRE,
    to: PARAMS_HIRE_EPOCH,
    expect: "单测：U5 的落座半边（hireMember 的 INSERT_SEAT_SQL 变体也钉同一枚钟）",
  },
  {
    id: "S5-PATCH群顺手把全群席钟推走一天",
    file: GSVC,
    side: "both",
    from: PATCH_GROUP_RUN,
    to: PATCH_GROUP_DRIFT,
    expect:
      "单测：U4（PATCH 别的格子，钟一毫秒不许动）；e2e：线 4（改名后不重载，卡片读的还是那一枚）",
  },
  {
    id: "S6-归档成员顺手把席钟推走一天",
    file: MSVC,
    side: "unit",
    from: ARCHIVE_RUN,
    to: ARCHIVE_DRIFT,
    expect:
      "单测：U5 的归档半边（归档=席位保留⇒时间线原封；归档不释放席位那条不变量的钟侧）",
  },
  // ================= 渲染侧 =================
  {
    id: "R1-入群于那一截不渲染",
    file: GROUP,
    side: "e2e",
    from: SMALL_CLOCK,
    to: SMALL_CLOCK.replace(" · 入群于 ${fmtDateTime(seat.joined_at)}", ""),
    expect:
      "线 1（席位行里数得出那一截）—— 这就是本轮的原始缺陷形状；线 0 的 count 0 照绿，剪掉不会伪造恒真红",
  },
  {
    id: "R2-标签换成入职于",
    file: GROUP,
    side: "e2e",
    from: TEXT_CLOCK,
    to: "                    text: `${roleName(seat.role_id)} · ${seatLabels[seat.seat]} · 入职于 ${fmtDateTime(seat.joined_at)}`,\n",
    expect:
      "线 1（判据按「入群于」取串 ⇒ 永远等不到）；顺带钉住「入群/入职」两名不混用",
  },
  {
    id: "R3-渲染那一刻当入群钟",
    file: GROUP,
    side: "e2e",
    from: TEXT_CLOCK,
    to: "                    text: `${roleName(seat.role_id)} · ${seatLabels[seat.seat]} · 入群于 ${fmtDateTime(Date.now())}`,\n",
    expect:
      "线 1 的整句合成串 —— 击杀靠同一行里的尺子自证（settle 拉开的那一秒以上）；0088 的 R3 同族",
  },
  {
    id: "R4-共用格式化器退化成只到日",
    file: GROUP,
    side: "e2e",
    from: FMT_LINE,
    to: '  value ? new Date(value).toLocaleDateString("zh-CN") : "—";',
    expect: "线 1 起所有时刻读数；证明尺子读的是那把尺而不是「行里有个日期」",
  },
  // ================= 客户端接线 =================
  {
    id: "C1-拉人进群后不重新拉状态",
    file: GROUP,
    side: "e2e",
    from: CORE_ADD,
    to: '    renderList();\n    renderMain();\n    toast("成员已入座");\n',
    expect:
      "线 2（SSE 已掐 ⇒ 席位（2）与新行只可能来自 POST 之后的 loadCore；播报照报、行不出）",
  },
  {
    id: "C2-保存群资料后不重新拉状态",
    file: GROUP,
    side: "e2e",
    from: CORE_SAVE,
    to: '      renderList();\n      renderMain();\n      toast("群组已保存");\n',
    expect: "线 4（标题先换新名作证 —— 不拉新则标题停在旧名）",
  },
  {
    id: "C3-首屏不认领 settings 的条目 id",
    file: GROUP,
    side: "e2e",
    from: BOOT_SETTINGS,
    to: '      else if (route === "documents") await openDocument(decoded);\n',
    expect:
      "线 3（page.reload() 后 hash #/settings/<gid> 没人认领 ⇒ 落分区总览，席位行整个不在）",
  },
  {
    id: "C4-移出席位后不重新拉状态",
    file: GROUP,
    side: "e2e",
    from: CORE_REMOVE,
    to: '      renderList();\n      renderMain();\n      toast("已移出群组");\n',
    expect:
      "线 5（播报照报「已移出群组」，行却还挂在旧 state 上 ⇒ toHaveCount(0) 红）",
  },
  {
    id: "C6-席位卡换掉锚 id（结构面，应当被杀）",
    file: GROUP,
    side: "e2e",
    from: SEATS_CARD,
    to: '            { class: "card", id: "group-seat-rows" },\n',
    expect:
      "线 1（seatRow 判据全部挂在 #group-seats 上 ⇒ 换名即全瞎 —— 这一发证明锚不是装饰）",
  },
  {
    id: "C5-控制组：特助席的席位文案改掉（应当存活）",
    file: GROUP,
    side: "e2e",
    from: 'const seatLabels = { cos: "特助席", member: "普通席" };\n',
    to: 'const seatLabels = { cos: "首席特助席", member: "普通席" };\n',
    expect: "无（范围声明：判据不认席位文案）",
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
  const start = lines.findIndex((l) => l.startsWith('describe("入群时刻 joined_at'));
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
    // 线注释两种写法都要认：「线 N（说明）」与「线 N：说明」（线 0 只有后半截形状）。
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

// 线 0（这一刻页面里没有「入群于」）声明为守卫线：它防的是「渲染条件恒真」，
// 而这一截只存在于席位行模板内部 —— 行不渲染它就整段消失，恒真形状在本卡无从构造
// （0088 的 C6 剪的是插件空态守卫，本卡的空态在设置列表侧、与这一截无因果）。
// 它的承重方式是让 R1 不可能伪造「绿来自恒真」。
const GUARD_LINES = ["线 0 "];

const files = [GSVC, MSVC, GROUP];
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
  console.log(`${r.verdict.padEnd(22)} ${r.id.padEnd(28)} 实红在：${r.which}`);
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
