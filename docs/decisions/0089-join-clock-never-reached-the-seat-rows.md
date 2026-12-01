# 0089 · 入群时刻的钟：四个落席站点都真写它，席位行一个字没读它

## 1. 一句话

契约 `groupMemberViewSchema` 的 `joined_at`（`packages/contracts/src/group.ts:52`，库侧 NOT NULL `packages/hub/resources/migrations/0014_groups.sql:39`）由服务端在「坐进席位那一刻」真写：建群成员席（`packages/hub/src/groups/service.ts:447`）、建群特助席（`packages/hub/src/groups/service.ts:434`）、拉人进群（`packages/hub/src/groups/service.ts:615`）、招聘即落座（`packages/hub/src/members/service.ts:676`）四个 INSERT 站点各挂各的 `nowMs`，此外没有任何 UPDATE 路径 —— 席位只有一个出口 `DELETE_SEAT_SQL`（`packages/hub/src/groups/service.ts:182`），移出再拉回是「删行 + 新行挂新钟」。列表侧早就认它：席位排序 `ORDER BY seat, joined_at, member_id`（`packages/hub/src/groups/service.ts:214`）。而群设置席位卡的每一行只渲染 `角色名 · 席次` —— 同一行已经在渲染服务端字段，独缺这一枚。补渲染一截「· 入群于 …」（`packages/web/public/group.js:7673`，行内改一行、行数不变）。

服务端一个字节没动 —— 五发单测钉的是 HEAD 已有的写入口径，这一轮对服务端做的是**把口径固化成断言**，不是加行为（§7 红探针把这句话变成读数）。

## 2. 复算：这一格是怎么被指出来的

还是响应侧轴（`.workbuddy/round406-response-zero-read.mjs`）。正控制复算仍是 30 个 schema / 226 个字段；候选从 0088 收尾时的 **13** 降到落地后的 **12**，少的正是 `group.ts :: groupMemberViewSchema :: joined_at`。

triage 剩一枚真候选：`assetViewSchema :: size_bytes`。其余 11 条照旧随排期页面走或是内部主键与无落点字段。

指认形状与 0088 同款且更直白：**同一行里同类字段有读者、它没有** —— 席位行那一小串已经在渲染 `seat.role_id` 与 `seat.seat`，同一视图对象上的 `joined_at` 零读者；而且这一轮的「零读者」是响应侧轴开张以来最干净的：连字符串拼接、tooltip、data-* 属性这类间接读者都没有（grep `joined_at` 在 group.js 里 0 命中）。

## 3. 病因：排序用了它，界面没用它

与 0088 同族且更硬：`ORDER BY seat, joined_at, member_id` 里它是席位排序的第二个键 —— 特助席恒在最前之后，同席次内按入群先后排。排序键在用、视图字段在返回（`listGroupMembers` 整行透出），界面却连「谁先到这个群」都答不出来。`members/service.ts` 头注（`packages/hub/src/members/service.ts:35`）把它的分量写得很明白：「归档是可逆的……释放再重占会把 joined_at 的时间线打断」—— 一列被注释赋予「时间点证据」的地位，读者却只有排序时的那一次消费。

## 4. 落地

- 渲染 +0 行：席位行 small 那一串追加 ` · 入群于 ${fmtDateTime(seat.joined_at)}`（`packages/web/public/group.js:7673`），复用全站格式化器 `fmtDateTime`（`packages/web/public/group.js:80`，只到秒）。无新契约字段、无新迁移、无新 CSS（沿用同卡 `.setting-copy small`）。行数 9748 → 9748，纯行内改写一行 —— 这也是 §7 重钉空手而归的原因。
- 服务端 0 行：见 §1 末。五发单测（U1–U5，`packages/hub/test/groups/service.test.ts:851`、`:869`、`:888`、`:919`、`:936`）在 HEAD 字节上照绿 —— 由红探针实测，不是叙述（§7）。

## 5. 判据：五发单测 + 一条六段线，每根判自己那一次动作

单测（`describe` 在 `packages/hub/test/groups/service.test.ts:801`，共用 `readBoth` 一次拿视图与裸列两枚读数；按 (group, member, seat) 认行，因为一行里可能同时有 member 与 cos 两席）：

| 发 | 判据 |
| --- | --- |
| U1（`packages/hub/test/groups/service.test.ts:851`） | 建群 ⇒ 成员席与特助席的钟都是建群这一次 `nowMs`（成员的 `hired_at` 提前 1000ms，视图字段取错那枚当场对不上） |
| U2（`packages/hub/test/groups/service.test.ts:869`） | 拉人 ⇒ 返回体、视图、裸列三处都是拉人这一次 `nowMs` |
| U3（`packages/hub/test/groups/service.test.ts:888`） | 移出再拉回 ⇒ 新行挂新钟（NOW+9），复职不是复钟 |
| U4（`packages/hub/test/groups/service.test.ts:919`） | PATCH 群改名（nowMs=NOW+500）⇒ 别的格子随便动，席钟一毫秒不许动 |
| U5（`packages/hub/test/groups/service.test.ts:936`） | 招聘即落座（members 侧 INSERT 变体）挂 NOW+3；随后归档成员 ⇒ 席位保留 ⇒ 时间线原封（头注口径 `packages/hub/src/members/service.ts:35` 的钟侧） |

e2e 一发（`test/e2e/group-workbench.spec.ts:5234`），全程真 UI、自己建群自己招人，六段线各判各的动作：

| 线 | 判据 | 位置 |
| --- | --- | --- |
| 0 | 这一刻还没有这一格：会话视图里「入群于」计数 0 | `test/e2e/group-workbench.spec.ts:5253` |
| 1 | 建群那一枚钟上界面：`席位（1）` + 特助行整句 == `入群于 + fmtLocal(服务端那一枚)`；先 `settlePastSecond` 再 `not.toBe` 自证这把尺分得开 | 注释 `test/e2e/group-workbench.spec.ts:5330`、自证 `test/e2e/group-workbench.spec.ts:5342`、整句 `test/e2e/group-workbench.spec.ts:5345` |
| 2 | 拉人进群：行与钟都来自 POST 回调里那次 `loadCore`（SSE 已掐） | `test/e2e/group-workbench.spec.ts:5349` |
| 3 | 整页重载后仍是那一枚：**reload 后一次手动导航也不点**，首屏认领必须自己把这一格端回来 | `test/e2e/group-workbench.spec.ts:5370` |
| 4 | 改名后不重载：标题先换新名作证卡片从新 state 重渲染过，钟还得是入群那一刻那一枚 | `test/e2e/group-workbench.spec.ts:5382` |
| 5 | 移出再拉回 = 新行挂新钟：先拉开一秒以上让新旧字符串分得开，特助行的旧钟陪着复核 | `test/e2e/group-workbench.spec.ts:5402` |

三处口径先于判据本身：

- **SSE 掐断**（`test/e2e/group-workbench.spec.ts:5244`）：不掐，「拉完/改完不重载就看不见」那几根线会被后台推送替打（0087/0088 同款口径）。
- **尺子自证**（`settlePastSecond` 在 `test/e2e/group-workbench.spec.ts:5338`）：`fmtDateTime` 只到秒，等过被测对象的分辨率，再用 `not.toBe` 把「这把尺此刻分得开」钉成断言。
- **重载后不许补导航**：线 3 第一版是 `page.reload()` 之后手动点「设置 → 群组 → 行」进格 —— 于是首屏认领那条接线（`packages/web/public/group.js:9735`）根本不被判据消费，C3 剪线实测存活（§6）。改成 reload 后直接断 `.page-header h2` 就是群标题：认领断了就落在成员总览，第一发断言即红。这与 0088 §5「`goto` 同文档导航 ⇒ boot 一次也不跑」是同一家族的第二种形状 —— 那一轮坏在 reload 没真 reload，这一轮坏在真 reload 了、判据却把 reload 后的状态丢掉重新导航。**「做过 reload」不等于「判据读的是 reload 后的状态」。**

## 6. 变异机：15 根真线 + 1 控制组，逐线点名各有目击者

`.workbuddy/round409-wire-mutations.mjs`，剪线跨三文件（`groups/service.ts`、`members/service.ts`、`group.js`），锚点各命中 1 次、真抹字节、sha256 自还原；预热 16 根锚点全部恰好命中 1 次 + 未变异单测/e2e 双绿才开工。

- 落库侧：joined_at **没有任何 UPDATE 路径**，「顺手推钟」在 0088 是改既有 UPDATE 的 SET 清单，这里只能是拼接一条推钟语句 —— S5（PATCH 群时把全群席位推走一天）⇒ U4 + 线 4；S6（归档成员时把 TA 的席位推走一天）⇒ U5。S1–S4 是四个 INSERT 站点各坐进固定纪元（1970）⇒ U2/U3、U1、U1、U5。插入值整体错位时 DOM 判据与对照组读的是同一格库值、一起错，界面分不出来 —— 那是单测的职责面（0088 的 S1–S4 同理）。
- 渲染侧：R1 那一截不渲染 / R2 标签换成「入职于」/ R4 共用格式化器退化成只到日 ⇒ 线 1；R3 拿渲染那一刻当入群钟 ⇒ 实测杀在**线 3** 而非线 1 —— 线 1 的渲染与断言常落在同一秒内，读错钟在渲染当下分不开；重载天然把它和 addedAt 拉开一秒以上，差值才露出来。照实记归因表。
- 客户端：C1 拉人不重拉状态 ⇒ 线 2；C2 保存群资料不重拉 ⇒ 线 4；C3 首屏认领剪掉 ⇒ 线 3（见下）；C4 移出不重拉 ⇒ 线 5；C6 席位卡换掉锚 id（`packages/web/public/group.js:7662`，判据全挂在 `#group-seats` 上）⇒ 线 1，证明锚不是装饰；C5（特助席的席位文案 `packages/web/public/group.js:7356`）控制组如预期 SURVIVED。
- **C3 第一发存活，判据真缺陷**。第一版机器 15/16：C3 剪掉 `packages/web/public/group.js:9735` 的认领行后 e2e 照绿 —— 原因不是「boot 与 hashchange 互为替身」那类结构论证，而是 §5 第三条的判据缺陷：线 3 在 reload 后手动点导航，剪掉的接线不在判据的因果链上。修判据（不剪产品字节）后**整机在最终字节上重跑**，C3 死在线 3。0088 家法「结构上不存在专属变异体的论证，必须先证明那条路径真的会被走到」这一轮的镜像教训是：**判据自称走过的路径，也必须证明它真的在读。**
- 只剩 **线 0 是声明的守卫线**（◆）：「入群于」只存在于席位行模板内部，会话视图恒没有它 —— 恒真形状在判据面上无从构造专属变异体（R1/C6 剪掉行或容器时线 0 照绿，这是它该有的样子）。它承重的方式是守住「这一截不泄漏到席位卡之外」这条边界。
- 硬门沿用：退非零但输出里没有任何测试计数 ⇒ INDETERMINATE 停机；KILLED 但归因「未归类」⇒ 当场停机。

结果（`.workbuddy/round409-machine2.log`，对最终字节的第二趟）：**15/15 KILLED**、控制组如预期活、逐线点名 10 项各有目击者（U1–U5 + 线 1–5）+ 1 根声明守卫线（◆）；三文件收尾与开工逐字节一致（groups/service.ts 的 sha256 `bb79139bb09e7da7`、members/service.ts 的 sha256 `6cb6b25ba20b81e6`、group.js 的 sha256 `d5eb9f60fa9e1f69`）。S2 的击杀面比预期宽（U1 之外连带 U4 —— 建群席就是 U4 读的席），归因表照实记。

## 7. 红探针与坐标

- **红探针在最终测试字节上**（`.workbuddy/round409-red-probe.mjs`）：只把 `group.js` 退回 `git show HEAD:` 字节（本轮产品侧唯一改动就是那一行）。e2e exit=1，红在 `test/e2e/group-workbench.spec.ts:5345`（线 1 的整句断言 —— 席位行里压根没有「入群于」）；单测尺子在 HEAD 字节上 **exit=0，5 passed | 29 skipped**，这一发跑出来只为把「服务端零改动」变成可复算的读数。还原按 sha256 前缀 `d5eb9f60fa9e1f69` 逐字节核对一致。
- **重钉**（`.workbuddy/round409-repin.mjs`）：本轮形状 = group.js 行内改写一行（9748 行 → 9748 行，改写行点名 7661）+ spec 纯追加（HEAD 5232 行之后 +207）。门 0 映射整文件自证：非改写行 0 行不符、行数差与分档和一致；门 0.5 落在改写行 7661 上的旧坐标 **0 处**（开工前 grep 与门内复算双向证：docs 与 SNAP 从来没有任何坐标钉过这一行）；门 1 两侧键集合等势、需搬 0 处 —— **重钉空手而归是三门跑出来的读数，不是声称**。
- **SNAP**：新键由 `.workbuddy/round409-snap-append.mjs` 按目标行 `.trim()` 原文生成、不手抄，键集合 = 守卫 `FILE_REF` 从台账与 INDEX 入口行真能抠出来的那一组。落盘后的机械数见 §9。
- 台账里引用旧轮次只写「00xx §N」章节号、不复述坐标；台账与 INDEX 一律全路径。

## 8. 记下来但没动的

- 席位行的「入群于」排在 `角色名 · 席次` 之后串成一行：三截信息要不要分行、行内要不要带「谁拉进来的」（审计事件里有）属信息密度口径，归产品。
- 「谁先到群」的**列表侧**展示没做：群列表的行只报成员数，排序键 `joined_at` 在席位卡内可见即可，属另一件事。
- 响应侧扫描仍不立门禁（0087 §8 同因）；最后一枚真候选 `size_bytes` 留池。
- U3 复职那发没有断「旧行确实被删过」的中间态（removeGroupMember 的 ok 与行数在既有测试里已各自钉过）—— 本轮补的是钟侧，不重复劳动。

## 9. 实跑读数

以下读数对应的字节 = 最终提交字节（文档与 SNAP 定稿后，守卫与全量都在其上重跑过）：

- 红探针对 HEAD 版 `group.js`：e2e exit=1，红在线 1 整句断言（`test/e2e/group-workbench.spec.ts:5345`）；单测尺子在 HEAD 字节上 exit=0（5 passed | 29 skipped）；还原 sha256 前缀 `d5eb9f60fa9e1f69` 逐字节一致；
- 变异机：预热 16 根锚点各命中 1 次 + 未变异单测/e2e 双绿；**15/15 KILLED** + 控制组如预期活 + 逐线点名 10 项各有目击者、另 1 根声明守卫线（◆）；三文件收尾 SHA 与开工一致（§6）；
- 重钉：三门读数见 §7；真搬运 **0 处**、旧坐标残留 0；
- 全量 vitest **205 files / 4254 passed | 6 skipped**（exit 0，`.workbuddy/round409-vitest-final.log`）；全量 e2e **74 passed**（73 → 74，`.workbuddy/round409-e2e-full.log`）；
- `tsc -b` + `tsc -p tsconfig.test.json --noEmit` 双双 exit 0；`pnpm lint` **exit 0**，warnings 108 → **110** 且逐条归因清楚：多出的两条全是 `noTemplateCurlyInString`、全落守卫自己的新 SNAP 键值（台账与 INDEX 各一枚 7661 键，值按家法逐字抄那一行、而那行本身含两处 `${`）—— 对照法是 HEAD 树临时 worktree 与工作树各跑一遍 `biome lint . --max-diagnostics=99999`，再按「文件+规则」多重集比（`.workbuddy/round409-lint-diff.mjs`；默认捕获有诊断窗上限，两边都只截到 20 条，窗口本身会造假账）；产品侧规则计数与基线逐条一致；
- `docs/review/check-gate.mjs` **不符项 0**；`node docs/review/verify-open-invariants.mjs` **SUCCESS（豁免 50 / 腐烂 0）**；doc-refs 守卫 **2 passed**（SNAP **580 键 / 0 重复**，本轮净 +43 = 台账 31 + INDEX 12，键值按目标行 `.trim()` 原文生成，机械数由 `.workbuddy/round409-snap-count.mjs` 现数）；响应侧扫描 **30 schema / 226 字段 / 候选 12**（13 → 12，少的正是 `joined_at` 这一格）；
- 台账、INDEX、spec、doc-refs 四文件 U+FFFD **0**。
