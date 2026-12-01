# 0118 · 搜索下拉那枚「刷新当前页」的任务落点：一行落地，两条前账的药方都开重了

## 1. 起因：两篇台账挂的是同一格

- 0117 §7 收尾登记：「**同形状还剩一枚**（全局搜索下拉点任务命中也跳 `/`，已核实它带的就是
  `tasks.id`）」，并写明缺的是那一面的夹具与回归，不是钥匙。
- 0076 §记下来但没动的 第一条挂的是同一格，但连药方一起开了：「要让搜索命中的任务落进看板，
  需要给看板页加一枚按 id 直接开抽屉的 query 语义 + group.js 侧一条不二次编码的 hash 通路
  —— 那是控制室的地址协议变更」。
- 0079 §记下来但没动的 也复述了一次「仍未接」。

三处指向同一枚按钮：下拉里 `task` 面的那一行，徽标写着「任务」、标题也显示得好好的，点下去执行的是
`location.href = "/"`。而 `/` 就是 `group.html` 自己 ⇒ **那枚按钮的真实功能是刷新本页**，命中带的
id 被整枚丢掉。改动前取证：`git grep -c "location.href" HEAD -- packages/web/public/group.js` =
**1 次**；改动后同一把尺子 **0 次**（`location.assign(` / `location.replace(` 也各 0 次）。

## 2. 两条前账的药方都开重了（这一格真正的发现）

落地前逐条对着代码复核，两篇的判断都被推翻：

1. **「需要给看板页加 query 语义」不成立。** 控制室的回放页**早就**认 `?id=`：`app.js` 的
   `renderReplay` 里那行 `hinted = new URLSearchParams(currentQuery).get("id")` 与紧随其后的
   `hinted !== replayTask` 分支就是「按 id 直接选中这一条」。0117 又把 hash 第三段的 query 通路
   铺到了 `setRoute` 的第三个参数（原样写进 hash，不二次编码）⇒ **两半都在，只差把
   `location.href` 换成一次 `setRoute`**。落点是回放页而不是看板页：看板页的抽屉确实不认 id，
   但那一格本来就不需要看板页。
2. **「需要搜索面补读口才能把 id 变成标题」不成立**（0117 §7 写的是「新补那条读口正好是它需要的
   钥匙」）。搜索命中的 `TASK_SQL` 自己就 `SELECT id AS id, title ...`，下拉那一行渲染的是
   `hit.title`，`small` 是 `hit.snippet || hit.id` ⇒ **徽标行今天已经显示标题**，读口在这条面上
   没有用武之地。新 e2e 专门留了一发量这件事（该行文本含标题而不含裸 id）。

⇒ 一句话的形状：**前两轮把「缺一格 UI」诊断成了「缺一套协议 + 缺一条契约」**。这不是它们写错
事实（两半在当时都真缺），而是它们把「缺」当成了「要新建」，没去查已有的那一半。登记为口径：
**接手一篇台账登记的待办时，先把它开的药方当成【待验证的假设】重新取证**，别当施工图。

## 3. 落地：一行

`packages/web/public/group.js` 的 `openSearchHit` 里 `task` 那一支换成一次带 query 的换栏。
判据与后效写在这篇，注释里**不写**被禁的字节（见 §5）。

```js
setRoute("admin", "replay", "id=" + encodeURIComponent(hit.id));
```

## 4. 判据

**静态尺子**（`test/web/search-face-parity.test.ts` 新增一节，共 4 发）：新增 `fullPageJumps()`
取 `openSearchHit` 函数体，匹配 `location.` 后面跟 `href =` / `assign(` / `replace(` 三种写法。

- 尺子取的是「**整页自导航**」而不是「有没有用 `hit.id`」：后者会把
  `openConversation(hit.conversation_id)` 这种正当调用也判成违规（假阳）。
- 为什么已有的奇偶发抓不到这一格：奇偶发只数「七面各有一条分支」，而那枚按钮**正是**一条分支，
  在配平上是满分。这一节钉的是分支**里面**的形状。
- 判别力自证：把三种写法各注入一次 ⇒ 尺子各报一次；换回 `setRoute` ⇒ 空数组。

**真浏览器闭环**（`test/e2e/search-task-hit.spec.ts`，一发四腿）：同一次搜索用一枚共享词根命中
task×2 + backlog×1（task/backlog 两面走 LIKE，CJK 安全；message/document 走 FTS，中文连续串会被
切成单 token ⇒ 故意不用它们做判别）。

| 腿 | 量什么 | 变异机里的证人 |
| --- | --- | --- |
| ① | 点主证那行 ⇒ hash 恰为 `#/admin/replay?id=<主证>`、控制室选中值 == 主证 id、中栏当前页「回放」 | A1/A2/A4/A6 |
| ② | 换诱饵那行 ⇒ hash 与选中值跟着换成诱饵 id | A3（写死主证 id 的臂只能死在这条腿） |
| ③ | 点待办那一行 ⇒ hash `#/backlog/<id>` 且该行带 `selected` | A8（断 selected 线）+ A9（不写 hash） |
| ④ | 下拉那一行文本含标题、不含裸 id | 无臂（见 §7） |

夹具三件要紧的：本地起 hub + dev 代理 + ::1 中继（沿用文档抽屉那篇的形状）；两条 `insertTask` 时刻
错开 1000ms（否则两行同分，行序不可控）；`POST /backlog` 现造一条待办做面判别。

坐标说明：本篇没改生产文件以外的架构面，判据物证各钉一枚 —— 被检函数起点
`packages/web/public/group.js:9470`、落地那一行 `packages/web/public/group.js:9494`、静态尺子的
取材器 `test/web/search-face-parity.test.ts:68`、该节判据入口
`test/web/search-face-parity.test.ts:93`、e2e 用例入口 `test/e2e/search-task-hit.spec.ts:235`、
① 的「控制室选中值 == 主证 id」腿 `test/e2e/search-task-hit.spec.ts:297`、③ 的「待办行带
selected」腿 `test/e2e/search-task-hit.spec.ts:340`。三条 hash 断言（①②③ 各一条）是带 `${}`
的模板串，SNAP 值会踩 biome 的 noTemplateCurlyInString，故只以散文形态出现，先例见
`test/arch/doc-refs.test.ts:2240`。落地那一行也钉了，钉的是**换进来之后**的字节：这与 0117 §9
那条「重钉只搬键、永不改值」不冲突 —— 那句话说的是别给【旧主张】换新标签，而这一枚是本轮新写
的主张、第一次入册。

## 5. ⭐ 第一条教训：守卫的禁词不许出现在被它扫的对象里，包括注释

落地后 e2e 绿、静态尺子**仍红**。红的原因是我自己新写的那句解释注释里复述了旧写法
（`location.href = "/"`）—— `fullPageJumps` 取的是函数体的**原始字节**，不跳注释。

⇒ 两条互斥的修法，按家法选了第一条：**被扫对象里别写那些字节**（注释改成「旧写法是整页自导航回
`/`」）；第二条是提取器先剥注释，但那会让「注释里写着要禁的写法」变成合法状态，判别面变窄。
这和 0106 那条「AST 注释假阳对照」是同一族的另一面：那边是采集器误收注释，这边是采集器
**正确地**收了注释，而写注释的人以为注释不算代码。

## 6. ⭐ 第二条教训：`selectBacklog` 不写 hash，于是前置条件差点自己把判据喂绿

第一版把前置条件写成「先点一条待办 ⇒ hash 变成 `#/backlog/<id>`」，跑出来
`Expected "#/backlog/…" Received "#/backlog"`。根因：`selectBacklog()` 只在原地渲染详情，
**不碰地址栏**；写 hash 的是 `setRoute("backlog", id)` 那一支。

改法不是「换个写法点它」，而是**根本不在前置里点它**：

- 前置只做「该行在列表里可见」，然后把界面切走（点文档栏，hash 变 `#/documents`）——这样 ① 的
  hash 断言不可能因为「已经在那儿了」而假绿；
- 更要紧的是：在前置里点待办会把 `state.selectedBacklog` 先设成该条，而 ③ 那条腿量的正是
  `selected` 类名 ⇒ **前置条件自己把要被判定的那根线提前接上了**。这是自己造的假绿，不是判据太松。

顺带两条 e2e 家法复发一次的实录：重复 `fill()` 同一串内容会被 Playwright 跳过 ⇒ 二次搜索前先
`fill("")`，否则 260ms 防抖根本不会再发一次；`waitForResponse` 挂在动作**之前**。

## 7. 变异机：10 臂，8 KILLED，2 枚声明存活

`.workbuddy/round442-wire-mutations.mjs`：真抹生产字节、逐臂自回滚、判定只吃退出码、
锚点唯一性预检（10 臂各命中一次）、预热先发确认基线绿。e2e 三条腿同处一条用例 ⇒ 用例名没有
区分度，归因打 Expected/Received 原文与行号。

| 臂 | 抹什么 | 结果 | 红在哪条腿 |
| --- | --- | --- | --- |
| A1 | 退回整页自导航 | KILLED | 静态尺子 + ①（`Received "#/messages"`） |
| A2 | 丢掉 query | KILLED | ①（`Received "#/admin/replay"`） |
| A3 | query 写死主证 id | KILLED | 只有 ②（① 仍绿 ⇒ 写死不是判别） |
| A4 | task 支换成 backlog 落点 | KILLED | ①（`Received "#/backlog/0118-search-task"`） |
| A5 | 摘掉 `encodeURIComponent` | **SURVIVED（声明）** | 见下 |
| A6 | query 取 `hit.title` | KILLED | ①（Received 是标题的百分号编码） |
| A7 | 换成 `location.assign("/")` | KILLED | 静态尺子（尺子只认 `href =` 就会漏这一臂） |
| A8 | 断 `selected` 那根线 | KILLED | **只有** ③ 的类名腿 |
| A9 | 待办支不写 hash | KILLED | **只有** ③ 的 hash 腿 |
| K1 | 只加一行不含禁词的注释 | SURVIVED | 对照臂必须活 |

**A5 为什么是声明存活**：夹具两枚 id 都是 ASCII UUID，编码前后逐字节相同 ⇒ 这一臂在现有数据上
不可观测（同 0113 那条「被剪那行在现有数据流下不可观测」）。要让它可判得给 id 里塞一个需要编码的
字符，而 `tasks.id` 是服务端生成的 UUID，那种数据今天不存在。

**第一版变异机漏了一整列证人**：`run()` 写成「静态尺子先红就不跑 e2e」，于是 A1/A7 的归因表里
e2e 那一栏压根没跑过（打印的是「(parity 先倒，e2e 未跑)」）。改成两判据**恒跑**后，A1 的 e2e 腿
才真的被取到。这与 round384 那条「runner 启动即错那次跑什么都没测」同族：少跑一次不会让判定变绿，
但它会让归因表少一列而**看起来**是完整的。

**没被任何臂量过的格子（照写不作证）**：

- 腿 ④（下拉行显示标题而非裸 id）防的是夹具/契约侧的回归，不落在本轮改动的那一行上；
- `closeMenus()` 在下拉行点击里那一步（关掉面板）没有判据——它不是本轮引入的线；
- A8/A9 量的是待办那一支的既有两行，本轮没改它们：那两枚臂是为了让腿 ③ 有【自己的】证人而存在，
  不然「面分派塌成一种面」这类变异只会被 ① 抓住，③ 就成了恒绿装饰。

## 8. 快照与两篇旧台账的退役

- `docs/decisions/0076-…md` §7 与 `docs/decisions/0079-…md` 那两段挂账各加一条后效（原句留着：
  它们记的是当时那一格确实空着），并把两处指向 `group.js` 那行的**坐标引用改成散文**——那行字节已经不是旧写法了。
- SNAP 侧随之**退役两枚键**（0076 与 0079 各一枚，键值都是 `location.href = "/";`）。
- `group.js` 那一处 +3 行 ⇒ 该文件 **14 枚键**（含 `INDEX.md` 与裸名写法各一枚）整体 +3 重钉；
  `search-face-parity.test.ts` 因新增一节 ⇒ 3 枚键重钉（其中一枚跨 +13 行）。重钉用内容锚：
  逐枚验「新行 == 该值」且「旧行 != 该值」，验不过即拒；**单趟**替换，避免 9924→9927 与
  9927→9930 分两趟自撞。
- ⚠ **重钉工具自己的残留检查在链式位移上是假阳**：单趟做完后文本里合法地存在一枚 `…:9927`
  （它是 9924 的新家），而残留检查按「旧键名是否还在」判 ⇒ 报「旧键残留」。修法是把「任何一枚
  新键的落点」排除掉。**这个排除在这里是安全的**，因为真正的正向检查是随后那道守卫本身。
- ⭐ **改 doc-refs 守卫自己会搬动它自己的判据**：SNAP 里有两枚键指向 `test/arch/doc-refs.test.ts`
  内部的一行注释（0108/0109 登记的「散文形态先例」）。这次删掉块内 4 行 ⇒ 那一行自己往上走了 4 行
  ⇒ 守卫红在「自己的快照值与自己的当前行不符」。退役键之后必须顺手把这两枚键（连同两篇台账里
  复述它的三处散文）一起搬一次。
- ⚠ 重钉第一趟只少找了一枚：匹配用「路径后缀」而 `INDEX.md` 里有一枚键写的是**裸名**（基名 + 冒号 +
  行号那种形态，指向本轮 +3 之前的 `personalStatus` 那一行）。守卫按基名解析，工具的口径必须与它一致
  ⇒ 换成基名匹配（基名全仓唯一性已实测：`group.js` 只有 `packages/web/public/` 与
  `packages/contracts/dist/` 两处，后者不是任何键的目标；`search-face-parity.test.ts` 只有
  `test/web/` 一处）。

- ⚠ **坐标入册要在格式化之后，而本仓的格式化检查藏在判据里**：新 e2e 那三枚键先按当时的字节入册
  （232 / 293 / 336），随后全量 `pnpm test` 才由 `test/arch/lint-baseline` 报出「基线外的 error 类目
  （format=1）」⇒ `biome check --write` 收格式 ⇒ 那三行各往下走 3～4 行 ⇒ 刚入册的键当场红。按家法
  「基线外新 error 类目修代码不登记」，修的是字节而不是名单；家法里那句「格式由 `--write` 收的」
  （0076 §8 写过）在这里的正确读法是**建新文件当刻就收**，而不是等门禁去收——否则「入册」与「门禁」
  之间永远隔着一次会搬行的改写。重钉仍按内容锚：逐枚验「新行 == 该值」，验不过即拒。
- ⚠ 同一趟格式改写也让变异机 `why` 里的证人行号作废（`:290`→`:294` 等），已随重钉一并搬；证据脚本
  本身未跟踪（`.workbuddy` 里近几轮的机器脚本都没入库），搬它是为了让下一个人在复算时不撞空锚。

## 9. 实跑

- **红探针**：判据先写、生产字节退回改动前（`location.href = "/"`）⇒ 静态尺子与 e2e ① 各红
  （变异机的 A1 臂就是这一发的机械化版本，见 §7）。
- **静态尺子**：`test/web/search-face-parity.test.ts` 单跑 **4 passed**（该文件 HEAD 侧 `it(` 计数
  **3** ⇒ 本篇 +1 节 = 落点形状那一节，含它自带的三发自证）。
- **e2e**：新用例单跑绿；Playwright 全量 **82 passed**（HEAD 侧 `^test(` 计数 54 ⇒ 本篇 +1 = 55 条
  顶层 `test(`；跑出来的 82 是全仓包括 `test()` 嵌套写法那批，本篇只加顶层那一发）。
- **全量**：`vitest run` **227 文件 / 4672 passed / 6 skipped**。文件数 **持平 227** 是预期而不是遗漏：
  本篇没新增 vitest 判据文件（尺子加在既有 parity 文件里），而新 e2e 是 `.spec.ts`、不在
  `vitest.config.ts` 的 `include`（`test/**/*.test.{ts,tsx}` + `packages/*/test/**/*.test.{ts,tsx}`）里。
- **两把类型门**：`pnpm typecheck`（`tsc -b` + `tsc -p tsconfig.test.json --noEmit`）**exit 0**。
  ⚠ 这一条第一次是**假绿**的：命令挂成 `pnpm typecheck | tail`，`$?` 拿到的是 `tail` 的退出码
  ——正是 0076 §9 记过的那把刀（同一族第二次撞）。改成先重定向进 `.workbuddy/round442-typecheck.log`
  再读退出码，真 exit 0 复现一次才算。
- **lint 净新增 0**：`biome check . --max-diagnostics=none` 逐规则计数，HEAD（`git worktree add --detach`
  到 `9a33763` 后 **cd 进去**跑，biome 拒扫 root 外路径）与工作树各 **120 条**、逐规则差集为空。
  ⚠ 这条尺子必须带 `--max-diagnostics=none`：默认上限下两次都只报 20 条，「净新增 0」会变成
  两边都被截断出来的假象（同 round375「`2>/dev/null` 让两侧计数恒 0 = 压根没量」同族）。
  过程中真红过一次：新 e2e 文件带 1 条 `format` ⇒ `test/arch/lint-baseline` 报「基线外的 error 类目」
  ⇒ 按家法修字节不登记，教训见 §8 末两条。
- `node --check packages/web/public/group.js` 通过 · `verify-open-invariants` **SUCCESS** ·
  `check-gate` **判不了或不符 0**（新 INDEX 入口行的轮次相对指称 **0**，写完后 C7 复核过）·
  U+FFFD 台账 / INDEX / 各改动 md 全 **0** · SNAP **1028 键**（1021 − 退役 2 + 新登记 9，逐枚值与所在行相符）。
- **变异机在最终字节上重跑**（e2e 文件收格式后行号整体下移，早先那组归因量的是旧字节）：
  预热 `PREWARM GREEN（parity + e2e 两判据皆绿）` + `ANCHORS OK 10 臂各命中一次` ⇒
  **8/10 KILLED**、实际存活 = 声明存活 **A5, K1**、`ROLLBACK OK`。逐发归因见表 §7。
- ⚠ 全量在飞期间 `docs/review/verify-open-invariants.mjs` 的 `EXEMPT` 会被 `exempt-pierce` 那一发临时
  改成失效态（`ddc62928`→`zzzzzzz`）⇒ 那一会儿 `git status` 显示它脏是**预期**，跑完自己还原；
  本轮因此把 verify / check-gate 放在全量之后跑（见家法「全量中勿跑 verify 系」）。
