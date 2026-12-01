# 0088 · 插件登记的钟：服务端写了一次、列表靠它排序，界面九段线一个字没读它

## 1. 一句话

契约 `pluginViewSchema` 的 `installed_at`（`packages/contracts/src/plugin.ts:32`）由服务端在安装那一刻真写一次 —— 只有 `INSERT_PLUGIN_SQL`（`packages/hub/src/plugins/service.ts:218`）带这一列，三条窄 UPDATE（改名/配置 `packages/hub/src/plugins/service.ts:238`、端点 `packages/hub/src/plugins/service.ts:241`、启停 `packages/hub/src/plugins/service.ts:244`）与探活那条（`packages/hub/src/plugins/service.ts:247`）无一碰它。语义因此很硬：**装它的那一刻，写一次，之后谁也不许挪**。列表侧早就认它 —— `VIEW_COLUMNS` 里有（`packages/hub/src/plugins/service.ts:193`），排序就是 `installed_at DESC`（`packages/hub/src/plugins/service.ts:199`）。而 `renderPluginSettings`（`packages/web/public/group.js:7848`）的「基本信息」卡把 kind、启停、端点、探活时刻全摆上了，独独没有「什么时候装的」：同一张卡已经在渲染 `probed_at` 那一类时刻，登记钟却是零读者。补渲染一行「安装于 …」（`packages/web/public/group.js:7897`）。

服务端一个字节没动 —— 三发单测钉的是 HEAD 已有的写入口径，这一轮对服务端做的是**把口径固化成断言**，不是加行为。

## 2. 复算：这一格是怎么被指出来的

还是响应侧轴（`.workbuddy/round406-response-zero-read.mjs`，0086 §2 立的那根）。正控制复算仍是 **30 个 schema / 226 个字段**；候选从 0087 收尾时的 **14** 降到落地后的 **13**，少的正是 `plugin.ts :: pluginViewSchema :: installed_at` —— 0087 §2 表尾三枚真候选之一，这轮做掉了它。

triage 剩下两枚真候选：`assetViewSchema :: size_bytes`、`groupMemberViewSchema :: joined_at`。其余 11 条照旧随排期页面走或是内部主键与无落点字段（`imBindingViewSchema` 四条、`dispatchRuleViewSchema` 三条、`turn_id` / `card_id` / `buttons` / `input_schema_json`）。

这一格比前两枚更好指：它不是「零出现」，而是**同一张卡里同类字段有读者、它没有** —— 卡里 `probeText` 那一句就在它该在的位置上方。扫描器负责撒网，判定永远是人工的（0087 §2 的脾性一在这轮又兑了一次：`installed_at` 在 HEAD 的 group.js 里字面出现 0 次，但「零出现」本身不足以定案，定案靠的是同卡对照）。

## 3. 病因：排序用了它，界面没用它

`ORDER BY installed_at DESC` 说明这枚钟一直是「 newest first」的依据 —— 列表顺序在用它，卡片内容却不显示它。于是界面出现一种说不通的组合：最新装的插件排在最前，而卡片里唯一的时刻是「最近一次探测」，一个天天在动、一个装完就定，读者手上只有会动的那一枚。这不是漏了一个字段，是**同区块内两类时刻只落地了会变的那个**，与 0086（散会时刻）/0087（入职时刻）同一族。

`installed_at` 是 NOT NULL（`packages/hub/resources/migrations/0019_plugins.sql:28`），渲染侧不另设 null 挡。

## 4. 落地

- 渲染 +4 行：`renderPluginSettings` 的 `section#plugin-basic` 里、`probeText` 那一句之后追加一句 `安装于 ${fmtDateTime(plugin.installed_at)}`（`packages/web/public/group.js:7897`），复用全站格式化器 `fmtDateTime`（`packages/web/public/group.js:81`，只到秒）。无新契约字段、无新迁移、无新 CSS、无新样式类（沿用同卡的 `p.help`）。
- 服务端 0 行：见 §1 末。三发单测（`packages/hub/test/plugins/service.test.ts:631`、`:649`、`:668`）在 HEAD 字节上照绿 —— 这一点由红探针实测，不是叙述（§7）。

## 5. 判据：三发单测 + 一条十段线，每根判自己那一次动作

单测（同文件，`describe` 在 `packages/hub/test/plugins/service.test.ts:620`，共用 `readBoth` 一次拿视图与裸列两枚读数）：

| 发 | 判据 |
| --- | --- |
| U1（`packages/hub/test/plugins/service.test.ts:631`） | mcp 安装 ⇒ 视图、裸列、返回体三处读数都是这一次传进来的 `nowMs`（钉具体值，不是「> 0」） |
| U2（`packages/hub/test/plugins/service.test.ts:649`） | 一次 PATCH 改名字 + 端点 + 启停 ⇒ 变了三格，钟一毫秒不许动（返回体与裸列双读数） |
| U3（`packages/hub/test/plugins/service.test.ts:668`） | 探测落的是 `last_probe_json`，那一格归 `probed_at`，登记钟不许陪着动 |

e2e 一发（`test/e2e/group-workbench.spec.ts:5053`），全程真 UI、自己装一个 mcp 插件（端点指向不可达回环：安装不联网，探活才联网），十个分段各判各的动作：

| 线 | 判据 | 位置 |
| --- | --- | --- |
| 0 | 这一刻还没有这一格：主区空态「选择要配置的插件」+ 左侧「暂无插件」+「安装于」计数 0 | `test/e2e/group-workbench.spec.ts:5066` |
| 0b | 服务端那一枚钟就在安装响应里，且落在「点安装」这一瞬（前后 `Date.now()` 夹住） | `test/e2e/group-workbench.spec.ts:5081` |
| 1 | 尺子自证：安装那一枚渲染得出来，且与「渲染这一刻」的读数分得开 | `test/e2e/group-workbench.spec.ts:5133`（守卫线，见 §6） |
| 2 | 「安装于」进基本信息卡（计数 1） | `test/e2e/group-workbench.spec.ts:5147` |
| 3 | 行内整句 == `安装于 + fmtDateTime(服务端那一枚 epoch)` | `test/e2e/group-workbench.spec.ts:5150` |
| 4 | 整页重载后仍是那一枚（标题 + 整句） | `test/e2e/group-workbench.spec.ts:5160`、整句 `test/e2e/group-workbench.spec.ts:5162` |
| 5 | 真 UI 改名后**不重载**，界面读的还是那一枚 | `test/e2e/group-workbench.spec.ts:5180` |
| 6 | 改过的档案里库里那一枚逐毫秒等于安装那一刻，重载后界面读的还是它 | 裸读数 `test/e2e/group-workbench.spec.ts:5187`、重载后整句 `test/e2e/group-workbench.spec.ts:5192` |
| 7 | 启停那一支同形：按钮翻成「启用插件」作证 + 裸读数 + 重载后整句 +「从未探测」仍在 | `test/e2e/group-workbench.spec.ts:5206` |
| 8 | 探活落的是 `probed_at`：「上次探测失败」出现、「从未探测」让位、登记钟纹丝不动 | `test/e2e/group-workbench.spec.ts:5224` |

三处口径先于判据本身：

- **SSE 掐断**（`test/e2e/group-workbench.spec.ts:5058`）：不掐，「装完/改完不重载就看不见」那几根线会被后台 `refreshAll()` 替打，线 5 永远没有自己的目击者。回一发立刻结束的空流而不是 abort。
- **尺子自证**（`test/e2e/group-workbench.spec.ts:5129` 的 `settlePastSecond`，1100ms）：`fmtDateTime` 只到秒，本机跑得快时「安装那一刻」与「渲染这一刻」渲染成同一个字符串，线 2 起的相等断言会静默退化成永真。等过被测对象的分辨率，再用两发 `not.toBe`（`test/e2e/group-workbench.spec.ts:5134`）把「这把尺此刻分得开」钉成断言。
- **重载必须是 `page.reload()`**：点完左侧那一行，`setRoute` 已把状态镜像进 hash（`packages/web/public/group.js:1006`），地址栏此刻就是 `#/settings/<id>`；此时 `page.goto` 一枚除 hash 外与当前相同的地址是**同文档导航，boot() 一次也不跑**。第一版判据就是这么写的，于是「重载后」三发读的一直是同一份内存里的 `state` —— 剪掉首屏认领那条接线（`packages/web/public/group.js:9828`）的变异体实测存活，才把这层揭穿。改 `page.reload()` 之后那一发才有自己的目击者。

## 6. 变异机：17 根真线 + 1 控制组，逐线点名各有目击者

`.workbuddy/round408-wire-mutations.mjs`，剪线跨两文件（服务端 `plugins/service.ts`、渲染 `group.js`），锚点各命中 1 次、真抹字节、sha256 自还原；预热 18 根锚点全部恰好命中 1 次 + 未变异单测/e2e 双绿才开工。

- **服务端变异一律保持参数个数不变**（`installed_at = installed_at + N`）：`runSql` 每次都先过 `assertSingleStatement` / `assertParamCount`，问号数一变就是当场抛错杀死的变异，那种红不承重。
- **漂移分两档，各测一把尺**：`+1`（毫秒）只有读裸数的尺子看得见 —— S1 在只到秒的 DOM 线（线 5）照绿、死在线 6 的裸读数；`+86400000`（一天）连 DOM 也看得见 —— S6 同一支语句、只差幅度，当场死在线 5。两档缺一档，「DOM 判据遮得住亚秒漂移」这件事就只是嘴上说说。
- 落库侧：S1/S2/S3（三条窄 UPDATE 各顺手推钟）⇒ U2 + 线 6/线 7；S4（探活那一支推钟）⇒ U3 + 线 8；S5（安装时写成固定纪元）⇒ U1 + 线 0b 的窗口断言；S6 见上。
- 渲染侧：R1 整句不渲染 / R2 标签换成「登记于」⇒ 线 2；R3 拿渲染那一刻当登记钟 / R5 共用格式化器退化成只到日 ⇒ 线 3（R5 同时证明尺子读的是那把尺而不是「页面上有个日期」）；R4 登记钟读成探活时刻 ⇒ 线 8。
- 客户端：C1 安装/保存回调不重新拉状态 ⇒ 线 2；C2 启停不重拉 ⇒ 线 7；C3 探活不重拉 ⇒ 线 8；C4 剪掉 `resolveSettingsSection` 认领插件那一行（`packages/web/public/group.js:7646`）⇒ 线 2（点行也走 `setRoute` ⇒ 认领失败最早在 DOM 判据上露出来，线 4 有 C5 专打，这里不冒领）；C5 剪掉首屏按 hash 认领条目那一支 ⇒ 线 4；C6 左侧名单空态守卫恒假 ⇒ 线 0；C7（安装弹窗里那句配置说明）控制组如预期 SURVIVED。
- **两根曾经想声明成守卫线的推断，各被一发真变异体驳回**，记录在案：
  - 线 4 曾判「hashchange 与 boot 两支互为替身 ⇒ 专属体不存在」。第一版据此把 线 0 改成应用内导航、让 线 4 去 `goto(#/settings/<id>)`，C5 照样存活 —— 真正的原因见 §5 第三条。**结构上「不存在专属变异体」的论证，必须先证明那条路径真的会被走到**。
  - 线 6 曾判「DOM 读者在上游 ⇒ 永远拿不到第一目击者」。S1（+1 毫秒）确实如它所料在线 5 存活了一发，但 S6 把同一支改成 +1 天 ⇒ 线 5 当场红：DOM 遮住的只是**亚秒级**漂移，不是全部漂移。所以线 6 有专属目击者，不该挂 ◆。
- 只剩 **线 1 是声明的守卫线**（◆）：它读的是测试自己那份 `fmtLocal`，与 group.js 的字节没有因果；它承重的方式是让线 3 起不可能永真 —— R3 那一发的击杀就靠它拉开的那一秒。
- 硬门沿用：退非零但输出里没有任何测试计数 ⇒ 判 INDETERMINATE 停机；KILLED 但归因「未归类」⇒ 当场停机。

结果：**17/17 KILLED**、控制组如预期活、逐线点名 **0 根线无人剪过**（12 项各有点名 —— 3 发单测 + 9 段 e2e 线，另有 1 根声明守卫线以 ◆ 列出）；两文件收尾 SHA（sha256 前缀 `45990526453af2c0` / `7b03581bb68c8c6a`）与开工逐字节一致。

## 7. 红探针与坐标

- **红探针在最终测试字节上复取**（`.workbuddy/round408-red-probe-final.mjs`）：只把 `group.js` 退回 `git show HEAD:` 字节（服务端本轮零改动，故不进探针面）。e2e exit=1，红在 `test/e2e/group-workbench.spec.ts:5147`（线 2 的计数断言 —— 卡片里压根没有那一句）；单测尺子在 HEAD 字节上 **exit=0 三发全绿**，这一发跑出来只为把「服务端零改动」变成一个可复算的读数。还原按 sha256 前缀 `45990526453af2c0` 与剪线前逐字节一致。⚠ 探针自报的「单测计数」读数是 `1 passed` —— 那是 playwright/vitest 汇总里 `Test Files 1 passed` 那一行被正则抢先命中，真实的 `Tests 3 passed | 56 skipped` 要裸跑同一把尺子才拿得到；探针没因此判错（判据是 exit=0），但台账里的数取裸跑那一枚。
- **重钉**（`.workbuddy/round408-repin.mjs`，门 0 整文件映射自证 / 门 0.5 改写行点名交人 / 门 1 键集合等势）：`group.js` `wc -l` 9744 → **9748**，纯追加一个 hunk（HEAD 7805 之后插 4 行，`replaced` 空 ⇒ 门 0.5 空手放行）。HEAD 侧整面（docs/** + SNAP）**238 处 / 95 个不同行号**，其中 **17 个**（8427..9347）落在 7805 之后需要搬，无碰撞。终态机械复算（`.workbuddy/round408-recount.mjs` / `round408-recount2.mjs`，按行对位）：**真搬运 39 处**（docs 20 + SNAP 19）、旧坐标残留 **0**；`git diff` 落在 doc-refs 的改动行 = **+97 / −19**，其中非键行 **39 条**、逐条点名全是本轮 39 枚新键的**值行**（键行与 19 处搬动的键行都落在键行类）⇒ 「只搬键、值零改」这一条不是声称，是数出来的。
- ⚠ **格式化在台账与 SNAP 落盘之后**：biome format 把 spec 追加段重排（5223 → 5232 行，前 5040 行逐字节未动），已定稿的 spec 坐标全体作废。恢复路径里踩出一串连环坑，各自记牢：
  1. **lint 的 format 类目是一类 error** —— 全量 vitest 的 `lint-baseline` 守卫当场报「基线外的 error 类目（format=1）」。按既有口径修代码不登记基线：`biome format --write` 只动追加段。
  2. **格式化后所有行号作废** —— 红探针与变异机必须在最终字节上复取（`.workbuddy/round408-machine4.log` 取代 machine3）。
  3. **重放 re-pin 会把新台账自己扫第二遍** —— doc-refs 恢复 HEAD 后重放 re-pin，脚本的面含 `docs/**`：0075/0076/0079/0081/0084/INDEX 里既有的 group.js 坐标被扫成 **+8**（首趟 +4、重放又 +4），新台账与 SNAP 的正确 +4 也被再搬一遍。守卫报 19 对「文档 +8 / 快照 +4」错位才暴露 —— 这 19 对键值对得上真实代码行，证明 SNAP 那侧一直是对的。修复用单趟回拉（`.workbuddy/round408-docrefs-fixup.mjs`：以 SNAP 键为准、把 docs 里多搬的 −4 回来，SNAP 一个字节不动），再用 `round408-snap-remap.mjs` 把新台账/INDEX 里被重放搬错的 spec 坐标一次映射到格式化后的终值。**教训：格式化 ⇒ 行号全废 ⇒ 重钉与 SNAP 必须在格式化之后做；重放重钉脚本等于把同一趟映射跑第二遍 —— 重钉只能对「HEAD → 终态」跑一次。**
- **SNAP**：新键由 `.workbuddy/round408-snap-append.mjs` 按目标行 `.trim()` 原文生成、不手抄，键集合 = 守卫 `FILE_REF` 从台账与 INDEX 入口行真能抠出来的那一组（抠不出的路径不建键，能抠出的复述必须建键）。落盘后的机械数见 §9。
- 台账里引用旧轮次只写「00xx §N」章节号、不复述坐标；spec 注释里那处引用镜像行时省了路径前缀（守卫语料面是 `docs/**`，注释不在面上），台账与 INDEX 一律全路径 —— 复述裸坐标等于凭空造引用。

## 8. 记下来但没动的

- 「安装于」的**位置**排在了探活那一句之后：同类时刻挤在同一段落里，要不要拆成一行「登记 / 最近探测」并列属信息密度口径，归产品。
- 派生值（装了多久）没有渲染：与 0087 §8 同因 —— 它是算出来的，不是「服务端算了界面不读」。
- 「插件列表按安装时刻倒序」这条排序判据没有单独补发：`ORDER BY` 那一条在本轮变异面里没人剪过（判据不认列表顺序），要钉它得先有一条判「顺序」的线，属另一件事。
- 响应侧扫描仍不立门禁（0087 §8 同因）；剩余两枚真候选 `size_bytes` / `joined_at` 留在候选池。
- 本机 e2e 的 `page.reload()` 会重跑 `boot()`，因此线 4/6/7 各自付一次首屏加载的代价（整发 2.1s）。没有为省时间把它们合并 —— 三发各自对应一次真动作（深链首屏 / 改名后 / 启停后），合并会让「谁替谁代打」重新变成读不出来的东西。

## 9. 实跑读数

以下读数对应的字节 = 最终提交字节（文档与 SNAP 定稿后，守卫与全量都在其上重跑过）：

- 红探针对 HEAD 版 `group.js`：e2e exit=1，红在线 2 的计数断言（`test/e2e/group-workbench.spec.ts:5147`）；单测尺子在 HEAD 字节上 exit=0 三发全绿；还原 sha256 前缀 `45990526453af2c0` 逐字节一致；
- 变异机：预热 18 根锚点各命中 1 次 + 未变异单测/e2e 双绿；**17/17 KILLED** + 控制组如预期活 + 逐线点名 12 项各有目击者、另 1 根声明守卫线（◆）；收尾复算：group.js 的 sha256 前缀是 `45990526453af2c0`，service.ts 的 sha256 前缀是 `7b03581bb68c8c6a` —— 与开工逐字节一致（这一发是对最终提交字节重算的，不是抄机器日志）；
- 重钉：HEAD 侧整面 238 处 / 95 个不同行号、7805 之后需搬 17 个；真搬运 **39 处**（docs 20 + SNAP 19）、旧坐标残留 0；doc-refs diff **+97 / −19**、非键行 39 条全是新键值行；SNAP **537 键 / 0 重复**（498 → 537，见 §7）；
- 全量 vitest **205 files / 4249 passed | 6 skipped**（本轮净 +3 发单测）；全量 e2e **73 passed**（72 → 73）；
- `tsc -b` + `tsc -p tsconfig.test.json --noEmit` 双双 exit 0；`pnpm lint` **exit 0 / 0 error**、warnings **108** = 基线 106 **+2**，机械归因：doc-refs.test.ts 本轮新增行里含 `${` 的恰好 2 行（两枚新键的值行），与 0086 同形，照先例登记不修值；⚠ 归因路上上过一回当：`git show HEAD:… | biome check --stdin-file-path` 那侧恒 0 —— stdin 形态不是 HEAD 侧的对照测量，基线 106 认守卫的 LINT_BASELINE 对账，别拿假对照数给自己讲故事；
- `docs/review/check-gate.mjs`「判不了或不符的项：**0**」；`node docs/review/verify-open-invariants.mjs` **SUCCESS**（豁免 50 / 腐烂 0）；doc-refs 守卫 2/2；响应侧扫描 **30 schema / 226 字段 / 13 候选**，与 §2 持平；
- 台账、INDEX、spec、doc-refs 四文件 U+FFFD **0**。

过程读数一条：全量套件跑到 `test/arch/exempt-pierce.test.ts` 时，`verify-open-invariants.mjs` 会以约 3 秒一发的节奏被逐条换成 `zzzzzzz`（反向 canary 还会插一条合法 hex）——那是那条守卫在逐条自测豁免的承重，每发随后自动逐字节还原，不是外部篡改。我在穿透窗口中间伸手 `git checkout HEAD --` 去「救」它，恰好撞上它自己的还原断言，红了两发纯属我救出来的。正确处置：先 `grep zzzzzzz test/` 问是不是守卫自测，然后**等套件跑完再对照**，运行中别碰被它写脏的文件。
