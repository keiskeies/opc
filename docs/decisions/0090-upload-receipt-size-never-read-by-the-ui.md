# 0090 · 上传回执只报「完了」不报「多大」：size_bytes 一路送到浏览器，界面零读者

## 1. 一句话

契约 `assetViewSchema` 的 `size_bytes`（`packages/contracts/src/asset.ts:29`，库侧 NOT NULL `packages/hub/resources/migrations/0012_assets.sql:20`）由 `putAsset` 按 `data.byteLength` 真写（`packages/hub/src/assets/service.ts:113`）、INSERT 带上这一列（`packages/hub/src/assets/service.ts:63`）、视图整行透出（`packages/hub/src/assets/service.ts:78`），再随 POST `/api/v1/assets`（`packages/hub/src/http/catalog.ts:217`）的返回体一路送到浏览器 —— 而界面两处上传回执（头像上传、文档导入）只报「完了」：HEAD 面 group.js 里 grep `size_bytes` **0 命中**。补渲染两处回执读数（`packages/web/public/group.js:6562`、`packages/web/public/group.js:6619`）与共用的两档格式化器 `fmtBytes`（`packages/web/public/group.js:9927`）。

服务端一个字节没动 —— U1–U3 三发钉的是 HEAD 已有的写入口径，这一轮对服务端做的是**把口径固化成断言**（§7 红探针把这句话变成读数）。

## 2. 复算：这一格是怎么被指出来的

还是响应侧轴（`.workbuddy/round406-response-zero-read.mjs`）。正控制复算仍是 30 个 schema / 226 个字段；候选从 0089 收尾时的 **12** 降到落地后的 **11**，少的正是 `asset.ts :: assetViewSchema :: size_bytes`。

triage 至此**零真候选**：剩下 11 条全是内部主键、权限位或无 UI 落点字段（§8 逐条）。指认形状与 0088/0089 同族但更直白：不是「同一行里同类字段有读者」，而是**回执句子已经在播报这件事、这一列正是这件事里用户最想要的读数** —— 按下上传那一刻，「我这份多大、库里存下没有」就是这句话该说完的后半截。

## 3. 病因：写的人真写，看的人只听「完了」

服务端写它（按上传字节数）、透它（视图整行）、发它（POST 返回体），字段死在浏览器手里的响应对象上。界面的说法自洽得骗过了所有人：回执说「头像图片已上传」「文档已导入」—— 只是没说上传/导入了**多少**。

旁证是文案与真相的错位：服务端超限口径写 20MB（`packages/hub/src/assets/service.ts:115`），而 POST 走 JSON、请求体先被一道 64KB 的 body 上限卡死（0091 把那一墙抬到契约上界之外，此前的读数见那轮台账）—— 界面一侧唯一能暴露「实际多大、离墙多远」的读数就是 `size_bytes`，而它零读者。

## 4. 落地

- 渲染 +11 行：头像回执 HEAD 那行原地 1→3 行（终值 `packages/web/public/group.js:6562`）、导入回执行内改写（`packages/web/public/group.js:6619`）、尾部追加 9 行（注释 + `fmtBytes`，`packages/web/public/group.js:9927`）。行数 9748 → 9759。上传链路 `uploadAssetBase64`（`packages/web/public/group.js:6519`）本来就返回完整响应 `{ok, asset, created}` —— 落点是回执行内改写，零新接线。
- `fmtBytes` 只有 B/KB 两档。**MB 档是死格，直接删而不是控制组声明**：POST `/assets` 走 JSON，server 传输层当时把整个请求体卡死在 64KB —— 浏览器一侧永远传不出 MB 级资产；20MB 那格就算哪天为真也在非 JSON 的入口，与浏览器无关。判据不写够不到的档位。（0091 §4：那一墙抬到契约上界之外后，这一前提连同死格判定一起作废，MB 档已补回并有了自己的目击者。）
- 服务端 0 行：见 §1 末。三发单测（U1–U3，`packages/hub/test/assets/service.test.ts:185`、`:201`、`:228`）在 HEAD 字节上照绿 —— 红探针实测（§7），不是叙述。

## 5. 判据：三发单测 + 一条六段线，每根判自己那一次动作

单测（describe 在 `packages/hub/test/assets/service.test.ts:184`）：

| 发 | 判据 |
| --- | --- |
| U1（`packages/hub/test/assets/service.test.ts:185`） | 传 7 字节 ⇒ 视图读数 == 7 == `byteLength`，两个读数互钉 |
| U2（`packages/hub/test/assets/service.test.ts:201`） | 去重命中 ⇒ 拿回第一行的读数（asset_id 点名 + size 相同），调用方带来的 `nowMs`/`newId` 劫持不走 |
| U3（`packages/hub/test/assets/service.test.ts:228`） | 300 字节 ⇒ 裸列 300 == BLOB 字节数 == 视图读数，三处同一枚 |

e2e 一发六段线（`test/e2e/group-workbench.spec.ts:5444`），全程真 UI、自己上传自己导入：

| 线 | 判据 | 位置 |
| --- | --- | --- |
| 0 | 这一刻还没有回执句子：两句回执前缀 `toHaveCount(0)` 各一枚（`test/e2e/group-workbench.spec.ts:5493`）—— 防渲染条件写成恒真（0086 M5 同款） | `test/e2e/group-workbench.spec.ts:5493` |
| 1 | 返回体里钉的就是传进去的字节数：`created` + `size_bytes == 27` | `test/e2e/group-workbench.spec.ts:5526` |
| 2 | 屏幕上整句：`头像图片已上传（27 B），点保存按钮生效。` | `test/e2e/group-workbench.spec.ts:5531` |
| 3 | 第二发 34 字节、响应被注入成 777 ⇒ 界面必须跟 777 走 | `test/e2e/group-workbench.spec.ts:5535` |
| 4 | 导入真落地：import 那发 201，且响应那一枚是注入值 12345；两条 wait 都注册在动作前 | `test/e2e/group-workbench.spec.ts:5561` |
| 5 | 完成句子按 KB 档：`文档已导入（12 KB）` —— 12345 是注入值，读 `file.size`（3924）会渲染「4 KB」 | `test/e2e/group-workbench.spec.ts:5593` |

三处口径先于判据本身：

- **注入开刀，拆等价**（`test/e2e/group-workbench.spec.ts:5465`）：base64 上传逐字节还原，诚实字节上 `file.size` 与响应那一枚恒等 —— 不开这一刀，「把 `asset.asset.size_bytes` 换成 `file.size`」的等价替换会一路绿穿（R2/R3 实测如此）。`page.route` 拦截那两发 POST，`route.fetch()` 后把响应体 `size_bytes` 改成与 `file.size` 无关的读数（777/12345）再 `fulfill`（剥掉 content-length/encoding 三件）。这是家法「绿了 N 轮的判据可能从没成立过」的镜像：那轮是量错时刻，这一轮是**所量之物在诚实字节上是常量** —— 判据必须自带开刀。
- **wait 在动作前，线注释管到注册行**（`test/e2e/group-workbench.spec.ts:5561`）：`imported` 与 `importUpload` 两条 wait 都注册在点击之前 —— R7 的红落在 wait 注册行上，归因表按线注释分段认线，所以线 4 的注释必须提到它管的那行之前。机器二把 R7 记成了线 3 的目击者（§6），修的是注释位置、不是产品字节。
- **每发上传独有字节**：内容寻址去重会让共用字节的用例互顶 `created` 读数（0074 的教训），同尺寸两次回执在文本上也分不开 —— 每根线的目击者必须是它自己那一句。

## 6. 变异机：10 根真线 + 2 控制组，三台才跑齐「每根线各自的目击者」

`.workbuddy/round410-wire-mutations.mjs`，剪线跨两文件（`packages/hub/src/assets/service.ts`、`group.js`），锚点各命中 1 次、真抹字节、sha256 自还原；预热 = 12 根锚点各命中 1 次 + 未变异单测/e2e 双绿才开工。

- 落库侧：`size_bytes` 没有任何 UPDATE 路径，落库面只有 INSERT/视图两格 —— S1 视图不读那一列（`packages/hub/src/assets/service.ts:78` 置 0）⇒ U1–U3 + 线 1（响应 0 对不上 27）；S2 INSERT 落固定值 1024（`packages/hub/src/assets/service.ts:63` 那一列）⇒ U1–U3。插入值整体错位时 DOM 判据读的是同一枚库值、一起错 —— 那是单测的职责面（0088/0089 同理）。
- 渲染侧：R1 头像回执不读大小 ⇒ 线 2；R2 改读 `file.size` ⇒ 线 3（注入的目击者）；R3 导入侧同款 ⇒ 线 5；R4 导入回执不拼括号段 ⇒ 线 5（播报照报，只有读数判据能发现这句是半句）；R5 剪 B 档 ⇒ 实红记在线 2（7 B 落进 KB 档变「0 KB」）；R6 剪 KB 档 ⇒ 线 5（12345 渲染成「12345 B」，等不到「12 KB」）；R7 导入不发 POST ⇒ 线 4（回执照报「文档已导入（…）」这句假话，只有 201 判据能拆穿）；T1 播报不挂进 `#toastRegion`（`packages/web/public/group.js:297`）⇒ 线 2，证明锚不是装饰。
- 控制组：K1 导入弹窗帮助文案、K2 服务端超限报错文案 —— 判据都不读，如预期 SURVIVED。
- **三台机器才跑齐**：机器一（11 根）真线全杀，点名却抓出**线 1、线 4「无人剪过」**—— S1 的 side 只登记了单测侧（其实响应那一枚就是它，线 1 也杀得动），R7 还不存在（线 4 唯一专属的动作就是「不发那一发 POST」）；机器二（12 根）R7 的红落在 `imported` 的 wait 注册行，按注释分段被归给了线 3 —— 归因的尺子是注释分段，于是把线 4 的注释提到它管的注册行之前；机器三在最终字节上 10/10 KILLED、逐线点名 8 项各有目击者（U1–U3 + 线 1–5）+ 1 根声明守卫线（◆ 线 0：R1/T1 剪掉行或容器时线 0 照绿，它恒真的方式是守「回执读数不泄漏」的边界）。家法补一句：**`KILLED` 三个字会藏两种「杀错了」—— 没有杀手的线（机器一）和被报错名字的杀手（机器二），逐发读归因表才是数。**
- 结果（`.workbuddy/round410-machine3.log`，对最终字节的第三趟）：**10/10 真线 KILLED** + 2 控制组如预期活；两文件收尾与开工逐字节一致（assets/service.ts 的 sha256 `ac26018418305938`、group.js 的 sha256 `e63a359e91332a46`）。

## 7. 红探针与坐标

- **红探针在最终测试字节上**（`.workbuddy/round410-red-probe.mjs`）：只把 `group.js` 退回 `git show HEAD:` 字节。e2e exit=1，红在 `test/e2e/group-workbench.spec.ts:5531`（线 2 整句 —— HEAD 的回执压根没有读数）；单测尺子在 HEAD 字节上 **exit=0，3 passed | 4 skipped**，这一发只为把「服务端零改动」变成可复算的读数。还原按 sha256 前缀 `e63a359e91332a46` 逐字节核对一致。
- **重钉**（`.workbuddy/round410-repin.mjs`）：本轮形状与 0089 不同 —— 改写点在中部（HEAD 行内改写两行：1→3 行那一处净 +2、行内那一处 0）加尾部追加 9 行，映射 = 「≤6423 恒等、之上 +2、9748 之后不再动 HEAD 坐标」。门 0 整文件自证：非改写行 0 行不符、行数差 11 == 分档和；门 0.5 落在改写行上的旧坐标 **0 处**（HEAD 面 docs 与 SNAP 从没钉过那两行，开工前 grep 与门内复算双向证）；门 1 两侧键集合等势。**本轮重钉不空手：落盘搬运 101 处** —— 37 个不同行号（6590..9721 段）在 docs/** 与 SNAP 里全体 +2，spec 面 53 个行号纯追加搬 0；0089 的两枚 SNAP 键随行号同步改名、键值逐字节不变。旧坐标残留 0（doc-refs 守卫在终字节上复验，§9）。
- **SNAP**：新键由 `.workbuddy/round410-snap-append.mjs` 按目标行 `.trim()` 原文生成、不手抄，键集合 = 守卫 `FILE_REF` 从台账与 INDEX 入口行真能抠出来的那一组。落盘后的机械数见 §9。
- 台账里引用旧轮次只写「00xx §N」章节号、不复述坐标；HEAD 面的旧写法一律以逐字句子复述、不带行号；台账与 INDEX 一律全路径。

## 8. 记下来但没动的

- **响应侧轴闭轴**：余下 11 条候选逐条 triage 完 —— imBinding 的 external_user_id/verified/verified_at/verified_by（内部主键与权限位）、dispatchRule 的 rule_id/target_role_id/target_role_name（规则编辑器未排期）、approvalCardDraft 的 buttons、meetingTurn 的 turn_id、pluginTool 的 input_schema_json、researchCard 的 card_id（后四者无 UI 落点）。真候选 0，自 0087 开张以来这条轴把「响应里有、界面里没」的存量清完；扫描器仍不立门禁（0087 §8 同因）。下一轮候选得换轴找。
- 导入弹窗帮助文案写「最大 20 MB。」（`packages/web/public/group.js:6600`），而 POST 走 JSON 先撞传输层那道 64KB 墙 —— 浏览器侧真实上限远低于文案。本轮不动文案（产品口径；K1 恰好证明判据不读它，改它不需要任何判据陪跑）。（0091 追记：墙才是那处文案的实情偏差，抬墙落地后文案与真相终值一致，见 0091 §4。）
- `fmtBytes` 按 KB 四舍五入（777 B 渲染「1 KB」），小数位口径归产品。
- 头像 GET 侧的尺寸表达没做 —— 本轮只补写侧回执那一截。

## 9. 实跑读数

以下读数对应的字节 = 最终提交字节（文档与 SNAP 定稿后，守卫与全量都在其上重跑过）：

- 红探针对 HEAD 版 `group.js`：e2e exit=1，红在线 2 整句断言（`test/e2e/group-workbench.spec.ts:5531`）；单测尺子在 HEAD 字节上 exit=0（3 passed | 4 skipped）；还原 sha256 前缀 `e63a359e91332a46` 逐字节一致；
- 变异机（机器三，对最终字节）：预热 12 根锚点各命中 1 次 + 未变异单测/e2e 双绿；**10/10 真线 KILLED** + 2 控制组如预期活 + 逐线点名 8 项各有目击者、另 1 根声明守卫线（◆）；两文件收尾 SHA 与开工一致（§6）；机器一/二的两次杀错见 §6；
- 重钉：三门读数见 §7；真搬运 **101 处**（37 个不同行号 × docs/** 与 SNAP 面）、旧坐标残留 0；
- 全量 vitest **205 files / 4257 passed | 6 skipped**（exit 0，`.workbuddy/round410-vitest-final.log`）；全量 e2e **75 passed**（74 → 75，`.workbuddy/round410-e2e-full.log`）；
- `tsc -b` + `tsc -p tsconfig.test.json --noEmit` 双双 exit 0；`pnpm lint` **exit 0**，warnings 110 → **114** 且逐条归因清楚：多出的四条全是 `noTemplateCurlyInString`、全落守卫自己的新 SNAP 键值（台账与 INDEX 各两枚，值按家法逐字抄 6424/6481 两行、那两行本身各含一处 `${`）—— 对照法是 HEAD 树临时 worktree 与工作树各跑一遍 `biome lint . --max-diagnostics=99999`，再按「文件+规则」多重集比（`.workbuddy/round410-lint-diff.mjs`）；产品侧规则计数与基线逐条一致；
- `docs/review/check-gate.mjs` **不符项 0**；`node docs/review/verify-open-invariants.mjs` **SUCCESS（豁免 50 / 腐烂 0）**；doc-refs 守卫 **2 passed**（SNAP **615 键 / 0 重复**，本轮净 +35 = 台账 26 + INDEX 9，键值按目标行 `.trim()` 原文生成，机械数由 `.workbuddy/round410-snap-count.mjs` 现数）；响应侧扫描 **30 schema / 226 字段 / 候选 11**（12 → 11，少的正是 `size_bytes` 这一格；余 11 条 triage 净，§8）；
- 台账、INDEX、spec、单测、doc-refs 五文件 U+FFFD **0**。
