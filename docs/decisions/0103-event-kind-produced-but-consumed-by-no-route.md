# 0103 · 事件联合里有生产点的 kind，却被任何一处读位置都没认领（只有生产者在发它）

## 1. 一句话

0101 守的是「事件 kind 有没有**生产者**」（`DomainEvent` 联合声明的 24 枚 kind，23 枚在 `packages/hub/src` 生产代码里都有 `kind: "X"` 字面构造点，唯一零生产者的 `ExecutorRunFinished` 是契约先行格）。这一发是它的**镜像**——守的是「**事件 kind 有没有消费者**」：一枚 kind **有生产点**（hub/src 里有 `kind: "X"` 字面构造点）、却**没有任何一格读位置**在 web/hub 里认领它（无 `case "X"`、无 `kind ===/!== "X"`、无 SQL 单引号字面量读回、无 `{ kind: "X", label }` 查找键、无 `new Set([ … "X", … ])` 白名单元素）＝ 一个**静默未消费**的契约先行事件——「生产者在发、没有任何读者」。今天 24 枚里有生产点的 23 枚中，**恰好 3 枚**零读位置：`ReviewDecided` / `BudgetPaused` / `DocumentAccessed`；**round435 已摘掉 `BudgetPaused`**（§10）、**round436 已摘掉 `ReviewDecided`**（§11）——web 渲染层在 `handleSseFrame` 用 kind 比较②格接上 toast 消费端，今天名单剩一枚 `DocumentAccessed`。它和 0101 靠「生产」这道闸**天然互斥**：本守卫只认【有生产点】的 kind（复用 0101 的 `isKindProducedIn`），所以 0101 那枚零生产的 `ExecutorRunFinished` 根本进不了这里（取材面直接跳过它）——**两轴把 24 枚 kind 里配平的那族各管一半、缝不重叠**。修复 = **零生产改动**（3 枚 finding 都是有意契约先行，不删不补）+ 新守卫 `test/arch/event-kind-consumer.ts`（承重谓词 `isKindConsumedIn` 在 `:95`、`findUnconsumedEventKinds` 在 `:134`）+ 双向保留名单 `UNCONSUMED_EVENT_KIND_ROSTER`（在 `:148`）。

## 2. 复算：这一格是怎么被指出的

round423 把「有生产点的事件 kind 有没有读位置」这件事从「靠人记得去 grep」变成一把量得出东西的尺子。取证先过**正控制组**（0068「零命中必须先过控制组」）：

- **取材面**：`bus.ts` 的 `DomainEvent` 联合采出 24 枚 kind 判别字面量（复用 0101 的 `collectDeclaredEventKinds`）。
- **生产侧**：`packages/hub/src`（排掉 bus.ts，同 0101）——判「这枚 kind 今天有没有被造出来」。
- **消费侧**：`packages/hub/src` + `packages/web`（js/ts/tsx/mjs，**排掉 bus.ts 与 recorder.ts 两枚管线上游**）。为什么必须排掉 **recorder.ts**：它对 24 枚 kind 在 `KIND_TO_ACTION` / `targetOf` 里**各写一条 `case "K"`**，是「每一枚都过一遍的均匀落点」，不是「谁读特定 kind」——并入消费语料会让 24 枚全被判成「已消费」，判据当场恒绿。bus.ts 是【声明】侧，同理排掉。
- 读位置是 **5 格**（朝「有消费者」保守方向，假红比假绿贵）：`case "K"`（switch 分派，投影的十一支 group 事件都在这一格）/ `kind ===/!== "K"`（逐事件比较）/ SQL 单引号字面量读回（patrol.ts 的 `= 'HeartbeatStalled'`、charter-pump.ts 的 `= 'RoleTurnReported'`）/ `{ kind: "K", label }` 查找键（role-memory.ts 那枚 kind→人话映射表）/ `new Set([ … "K", … ])` 白名单元素（web 的 snapshotEventKinds，group.js 收进 SSE 事件流的那一排 kind）。生产写法 `kind: "K"` 一个都不命中这 5 格（它不是 case / 不是比较 / 不是 SQL 字面量 / 不是查找键的 kind 侧 / 不是列表元素），所以「消费语料里没这 5 格」是**完备**的「无人读」判定面。
- 逐枚比对后收敛成 **3 枚「有生产点却零读位置」**：`ReviewDecided`（生产在 `packages/hub/src/engine/dispatch.ts:2178`）、`BudgetPaused`（生产在 `packages/hub/src/budget/tracker.ts:252`）、`DocumentAccessed`（生产在 `packages/hub/src/http/documents.ts:137`）。初版探针对这 3 枚全报零读位置；对「看起来该死」的 `HeartbeatStalled` / `MeetingSummaryReady` 则**判已消费**（patrol.ts 的 SQL 读回 + group.js 白名单），避免误报——这是正控制组守住的两枚「其实有人读」。（round435 后 `BudgetPaused` 从「零读位置」名单长出，见 §10。）

## 3. 病因：契约先行的事件 kind 先烂在「消费侧」，生产者接好了、读视图缺位

- 一枚 kind 在 hub 生产代码里被 `recorder.record()` / `bus.publishPersisted()` 造出来（生产那半接好），持久化管线也对它各写了一条 `case`，却**没有任何一处读位置真读它**——它不参与编译（tsc 对「生产了没人读」无感），也没有测试会数「24 枚有生产点的 kind 今天各有没有读位置」。它悄悄变成「生产者在发一个永远不会被读的帧」，字节日志上完全看不见。
- 这 3 枚之所以是**契约先行**而非漏接线：web 投影对没认领的 kind **只推 cursor**（`packages/web/src/hub/projection.ts` 的 default 支立场：「不往任务表里塞私货，真消费者 T8–T11 落地时订阅原始事件流去做」）。`ReviewDecided` 是「审查门由 agent 出结论时发的一条」（逐 kind 的「审查决定」视图尚未接）；`BudgetPaused` 在 `packages/web/src/hub/projection.ts:333` 只被注释说成「要上浮给 UI 的旗标」，预算暂停横幅是未来 UI（**round435 已在 `handleSseFrame` 接上 toast 消费端**，§10）；`DocumentAccessed` 是文档打开/导出的审计行，访问历史视图是未来消费者。当时这三条**只被 SSE default 支的 cursor 推进兜着**，逐 kind 的读视图排在 T8–T11 群角色上层还没接。所以 hub/web 消费代码里 `case "ReviewDecided"` / `case "BudgetPaused"` / `case "DocumentAccessed"` 零命中，是有意为之的排期格。
- 下游危害：若哪天新接了一个生产点、却忘了给它任何读视图（或反过来接了读视图却删错生产者），它就长成一个「生产者在发、没人读」的暗格。守卫把「哪枚有生产点却零读位置」变成可复算的读数：新缺口若不在名单里 ⇒ 红；名单里那枚哪天真接上了读位置 ⇒ 双向判的第④半红逼着摘掉主张。
- **与 0101 不重叠**：`ExecutorRunFinished` 在 0101 是「有声明、零生产」的契约先行格；在本守卫的取材面里它**没有生产点**，被 `isKindProducedIn` 那道闸直接挡掉，不会漏进「有生产点却零读位置」的读数。24 枚 kind 的配平那族因此被两轴**互斥地**各管一半：0101 管「声明侧零生产」、0103 管「生产侧零消费」。

## 4. 落地：零生产改动，外加守卫与判据

- **修复**：无（3 枚 finding 都是契约先行格。删掉它们等于把「审查决定/预算暂停/文档访问」这三条将来 T8–T11 要接读视图的事件从联合里拿掉，反而错；补一条假读视图去「落地」它更是引入死代码——所以这一格**只登记、不删不补**，靠保留名单把它们从「缺口」里摘出来）。
- **守卫**：新增 `test/arch/event-kind-consumer.ts`（取材面 = 复用 0101 的 24 枚 kind；生产侧 = hub/src、**排掉 bus.ts**；消费侧 = hub/src + web、**排掉 bus.ts 与 recorder.ts 与运行期夹具**；读位置判定 = `isKindConsumedIn` 的 5 格在 `:95`；承重谓词 `findUnconsumedEventKinds` 在 `:134`；双向保留名单 `UNCONSUMED_EVENT_KIND_ROSTER` 在 `:148`）与 `test/arch/event-kind-consumer.test.ts`（四段判据，23 发，⭐ 判据入口在 `test/arch/event-kind-consumer.test.ts:127`）。

## 5. 判据：四段二十四发，钉「有生产点的 kind 真有读位置」

`test/arch/event-kind-consumer.test.ts`（① 取材面非空 4 发、② 全语料 1 枚读数 5 发、③ 判据承重 12 发、④ 反向自证 3 发）：

| 段 | 判据 | 在最终字节上 |
| --- | --- | --- |
| ①-a | 联合采得出 24 枚（体量有下限，且确含具名保留那枚 `DocumentAccessed` + 已摘格的 `ReviewDecided` / `BudgetPaused` 两枚 + 已消费对照 `DispatchAssigned`；round435/436 摘的只是「无消费端」那格，kind 仍在联合里） | 绿 |
| ①-b | 生产语料非空（空语料会把 24 枚全判无生产 = 无一枚进消费判定，假红一片） | 绿 |
| ①-c | 消费语料非空（hub+web 都在；确含 web 白名单那枚 `GroupUpdated` case，判据不只认 hub 侧） | 绿 |
| ①-d | 确有一枚 kind 是被 hub 生产代码构造的（判据能判出「已生产」，不是一边倒） | 绿 |
| ②-a | ⭐ checkUnconsumedRoster 返回空串（名单与今天的读数自洽） | 绿（轴自身闭合） |
| ②-b | 具名保留 `DocumentAccessed` 今天确实「有生产点却零读位置」（名单格不是无主装饰） | 绿 |
| ②-c | ⭐ round436 摘格回归：`ReviewDecided` 今天已被消费端认领（handleSseFrame 的 kind 比较②格）；把分派那行 kind 比较拿掉 ⇒ 判据回到「零读位置」（消费端只有这一根线） | 绿 |
| ②-d | ⭐ round435 摘格回归：`BudgetPaused` 今天已被消费端认领（同上，另一根独立分派线） | 绿 |
| ②-e | 零读位置读数非平凡（恰 1 枚 `["DocumentAccessed"]`，不是 24 全报/0 报；`ExecutorRunFinished` 无生产点不在内、`BudgetPaused`/`ReviewDecided` 已先后摘格） | 绿 |
| ③-1 | case 分派一格承重：只 case ⇒ 已消费；纯生产写法（`kind:` 字面量、无 5 格位置）⇒ 未消费 | 绿 |
| ③-2 | kind 比较一格承重（`kind === "K"`，另一条线，非 case） | 绿 |
| ③-3 | SQL 字面量读回一格承重（`= 'K'` 两侧任一方向；`<>`/`IN`） | 绿 |
| ③-4 | 查找键 `{ kind: "K", label }` 一格承重（kind 侧相邻 label） | 绿 |
| ③-5 | 白名单/数组元素一格承重（`new Set([ … 元素 … ])`） | 绿 |
| ③-6 | 一枚新接生产点、却零读位置 ⇒ 判据报出它（缺口不能静默入库） | 绿 |
| ③-7 | ⭐ 名单外出现未消费 kind ⇒ checkUnconsumedRoster 红（新缺口不能静默入库） | 绿 |
| ③-8 | ⭐ 名单里的 kind 一旦有读位置 ⇒ checkUnconsumedRoster 红（接了消费者要摘掉主张） | 绿 |
| ③-9 | 名单格空理由 ⇒ 红（没理由的登记等于把缺口登记成豁免） | 绿 |
| ③-10 | 名单格指向已不在取材面的 kind ⇒ 红（守着不存在的东西） | 绿 |
| ③-11 | 同名 kind 登记两次 ⇒ 红 | 绿 |
| ③-12 | 取材面 0 枚（联合断掉）⇒ checkUnconsumedRoster 红在取材而非退回全对 | 绿 |
| ④-1 | 给具名保留那枚加一个 case 读位置 ⇒ 它从未消费变已消费（判据当场改判；纯生产写法不触发） | 绿 |
| ④-2 | kind 判定不吃子串（`Task` 不误判 `TaskStateChanged` 的消费） | 绿 |
| ④-3 | 当前真实语料里具名保留 `DocumentAccessed` 确实零读位置（保留格是「今天确实没人读」，不是误判；已摘格的 `BudgetPaused` / `ReviewDecided` 不在其列） | 绿 |

## 6. 变异机：4 发逐线点名 + 1 控制组，源与判据各抹各的

对守卫**模块**抹真字节、每发单跑守卫测试（22 发）、**快照字节**回滚（不碰 git —— 0103 的两个新文件本轮还没提交，`git checkout --` 会把模块整个抹掉，这是 0093–0102 反复踩的同一坑；锚点全取无正则字面量的简单行，免得反斜杠转义把模块改崩——round420/421/422 反复踩的坑）。`.workbuddy/round423-wire-mutations.mjs`：

| 发 | 变异 | 杀死的线 | 实测红 |
| --- | --- | --- | --- |
| M-find | `findUnconsumedEventKinds` 恒 `[]`（承重谓词抹空） | ②-c、③-6、③-7 | 红 |
| M-roster | `checkUnconsumedRoster` 恒 `""`（双向判抹成恒绿） | ②-a、③-7、③-8、③-9、③-10、③-11、③-12 | 红 |
| M-consumed-false | `isKindConsumedIn` 恒 `false`（「有没有读位置」判成恒无） | ②-b、③-1..③-5（5 格全报未消费）、④-1 | 红 |
| M-consumed-true | `isKindConsumedIn` 恒 `true`（「有没有读位置」判成恒有） | ②-c（3 枚变已消费）、④-1、④-3 | 红 |
| K1 | 改一行模块头注释（测试不读它，声明为应存活） | 无 | 存活（控制组如预期） |

归因按 round375 / round420–422 老规矩：ANSI 先剥净再逐行匹配 `×` 那行的 it 标题，4 根真实线**各自**有独立目击者（M-find 只红谓词那格、M-roster 只红双向判那一组、M-consumed-false 只红「5 格全报未消费」那片、M-consumed-true 只红「3 枚变已消费 + ④」那片），控制组 K1 如预期存活。4 发真实线全部被杀、每发各担一根线；剪线 5 根（含 1 控制组）后模块 SHA 回滚核对一致，复跑 22/22 全绿（exit 0）。

## 7. 红探针与坐标

红探针在 HEAD（无守卫、3 枚 kind 仍「有生产点却零读位置」）+ 最终测试字节上跑：把具名保留某枚（如 `ReviewDecided`）临时从名单摘掉，checkUnconsumedRoster 立刻报「名单外出现了『有生产点却零读位置』的 kind」（②-a / ③-7）；给它接上一个 `case "ReviewDecided"` 读位置（合成语料）则 checkUnconsumedRoster 报「名单里的 … 现在有读位置了」（③-8）。两种改法各自当场红，证明尺子有牙。

坐标说明：本轮**没改任何生产源文件**，只新增两个守卫文件（`test/arch/event-kind-consumer.ts` / `.test.ts`，尾追）+ 在 `test/arch/production-deps.test.ts` 的 NEEDS 名单补一行（该守卫的 consumerCorpus walk 进 `packages/hub/src` + `packages/web` 并读文件内容拼语料，正踩在越界探针住址上，按 WIRED 第一种接法在 walk 里调 `isRuntimeFixture` 排除——与 0097 css-rule-dead / 0100 / 0101 / 0102 同格；取材面另读 `packages/hub/src/events/bus.ts` 单文件，是联合声明侧、被 `EXCLUDED_CONSUMER_PATHS` 排掉，排夹具只需接 consumerCorpus 那一条 walk）。`test/arch/doc-refs.test.ts` 的 0103 SNAP 组只钉**机器可查的坐标**（`packages/hub/src/events/bus.ts` 联合、`packages/hub/src/engine/dispatch.ts:2178`、`packages/hub/src/budget/tracker.ts:252`、`packages/hub/src/http/documents.ts:137`、`packages/web/src/hub/projection.ts:333`、`test/arch/event-kind-consumer.ts:97`、`test/arch/event-kind-consumer.ts:136`、`test/arch/event-kind-consumer.ts:155`、`test/arch/event-kind-consumer.test.ts:127`）；带子目录的坐标（如 `packages/hub/src/budget/tracker.ts:252` 这类）在 doc-refs 的 `FILE_REF` 正则面内正常采到，`.md:行号` 若指向中文文件名（如实施计划）仍不入 SNAP、正文只以「第 N 行」散文形态引。

## 8. 记下来但没动的

- 守卫只建模**本仓真实出现过**的读位置形态（`case` / `kind ===/!==` / SQL 单引号字面量 / `{ kind, label }` 查找键 / `new Set([ … ])` 白名单元素）与生产形态（`kind: "X"` 字面量喂给 `record()` / `publishPersisted()`）。读位置判定面是完备的：本仓所有 DomainEvent 的「读」都落在这 5 格之一。哪天出现新的一种读写法（例如把 kind 存进一个 map 再统一读回、或一个 `consumeKind("X")` 助手），得先给判据加那一族，别让它静默漏判成「无人读」。
- 消费侧语料**必须排掉 `recorder.ts`**：这是本发最关键的自锁之一。recorder.ts 的 24 条 `case "K"`（KIND_TO_ACTION / targetOf）是均匀管线，不是真读位置；`EXCLUDED_CONSUMER_PATHS` 今天是 `["events/bus.ts", "events/recorder.ts"]`，加新的均匀落点文件时要同步扩这份名单，别让「每一枚都过一遍的管线」混进消费侧把判据抹成恒绿。
- 生产侧语料只排 `bus.ts`（同 0101）：生产侧不需要排 recorder.ts——recorder.ts 里的 `case` 是它的持久化分派，不是生产点，且 `kind: "X"` 生产写法本来就只认字面量，recorder.ts 里没有生产写法，排不排都不影响生产判定。
- `UNCONSUMED_EVENT_KIND_ROSTER` 今天**有一格** `DocumentAccessed`（round423 初版三格，round435 摘 `BudgetPaused`、round436 摘 `ReviewDecided`，各写清了为什么是契约先行、由 T8–T11 在将来接上读视图），是登记表不是垃圾桶：新增别的「有生产点却零读位置」kind 要另加一条并写明处置（判断 / 覆盖 / 排期），不许留成无主豁免。
- 判据朝「有读位置」保守：命中 5 格任一处即判已消费，只会在「真的全都没读」时误报未消费（假红），绝不会把已接消费者的误判成没接（假绿）——假红比假绿贵（0007 §4.1），本仓反复栽的那族，所以这里宁可朝「有读位置」多判。
- 与 0101 event-kind-producer 同构、镜像两格：0101 配平「**事件 kind** 有没有 hub/src **生产点**」（生产侧事实流），这一发配平「**事件 kind** 有没有读位置」（消费侧事实流）。两者共用 `collectDeclaredEventKinds` + `isKindProducedIn`，靠「生产」这道闸**互斥**地各管一半 24 枚 kind（0101 管「有声明零生产」，0103 管「有生产零消费」，`ExecutorRunFinished` 归 0101，`ReviewDecided`/`DocumentAccessed` 归 0103——`BudgetPaused` 曾是 0103 的第三格，round435 接上消费端摘格后归已消费那族，缝不重叠）。

## 9. 实跑读数

全量读数（在最终字节上跑；INDEX 被 check-gate 与 verify 都读，门禁绿后再改它即作废判据）：

- vitest 全量（`--exclude test/e2e/**`）：本条守卫 1 文件 24 发；守卫单文件 24/24。全量 226 文件 4630 passed / 6 skipped（首跑报过一发失败、未点名（那一跑没落日志），此后两复跑连绿才收——按 flake 老口径登记现象、不写没复现过的归因）。
- e2e 全量：79 passed（exit 0）＝ `test/e2e` 面 `test(` 声明数 79（12 个 spec 文件，基线自算；round436 新增 review-decided-observe 1 枚）。
- check-gate：exit 0、FAIL 0；verify：SUCCESS。
- lint：两个新文件已跑 `biome check --write` 把 organizeImports/format 清到 0，全树 biome 净新增 0 error。
- 事件 kind 消费轴在最终字节上复跑：联合 24 枚 / 有生产点 23 枚 / 1 枚（具名保留那枚）「有生产点却零读位置」⇒ 轴对自身闭合。
- 新文件三处 arch 守卫联动（非「新增文件就该绿」，是各有那根线）：production-deps 把 `event-kind-consumer.test.ts` 登记进 NEEDS（consumerCorpus walk 进 hub/src + web 读内容，与 0097 / 0100 / 0101 / 0102 同格）；lint 对新文件走「修代码不登记 LINT_BASELINE」；test-type-baseline 保持 0 类型错。

## 10. round435 摘格：BudgetPaused 接上消费端，名单 3 枚 → 2 枚

- **触发**：round435 给 `BudgetPaused` 接上 web 消费端（同 round434 给 `ExecutorRunFinished` 接消费端的另一半做法）。生产点早就在（`packages/hub/src/budget/tracker.ts:252`，越限那刻 `record(role_event)→publishPersisted`），缺的是 web 投影认领；本轮在 `packages/web/public/group.js` 的 `handleSseFrame` 加了一行 kind 比较分派：

  ```js
  if (payload.kind === "BudgetPaused") {
    budgetPauseToast(payload);
  }
  ```

  新函数 `budgetPauseToast`（与 `executorRunToast` 同格）只消费 `taskId` + `spentUsdCents`，弹「任务 `<8位短id>` · 预算已暂停」toast（图标 = 任务面板 icon，非 error）——**不把金额抄进来**（金额在 /admin 预算页有服务端真实现，这里抄一份就是第二份视图），也**不挂进 `snapshotEventKinds`**（预算暂停没有可刷新的快照增量，任务状态不变，挂着只会让每次暂停多触发一次空刷新）。
- **守卫侧动作**：名单里那枚一有读位置，双向判④（checkUnconsumedRoster 的「名单里的 kind 必须今天仍然零读位置」）当场红——「现在【已】有读位置」逼着摘格。本轮：`UNCONSUMED_EVENT_KIND_ROSTER` 摘掉 `BudgetPaused` 剩两格（`ReviewDecided` / `DocumentAccessed`），文件头注释同步（「唯一需要具名保留的两格」）；测试 ② 段新增 ⭐ `round435 摘格回归`（`isKindConsumedIn("BudgetPaused", corpus) === true`，并把分派那行 kind 比较替换成 `"NotIt"` ⇒ 回到零读位置——证明消费端只有这一根线），②-d 的读数从 3 枚变 `["DocumentAccessed","ReviewDecided"]`。判据 23 发（原 22 发 + 摘格回归 1 发）。
- **e2e 判据**：新增 `test/e2e/budget-pause-observe.spec.ts`（生产者侧现成成品注入，同 executor-observe 的「测试进程注入」写法）——`appendAudit` 落 `budget_consume` 审计行（target 回落 taskId、task_id 列传 null，同 executor-observe 的 FK 口径）+ `publishPersisted` 推总线，浏览器断言 toast：8 位短 id 出现、文案含「预算已暂停」、图标存在且非 error、页面无运行时错误 / 控制台无错误。e2e 面从此 77 → 78 passed、spec 文件 10 → 11 个（此数 round436 在提交树上复算修正：round434 的 executor-observe 已把 76 抬到 77，本节初稿把 round435 那一发记成 76 → 77 是少算了一轮——复算判据见 §11 末条）。
- **变异机（round435）**：`.workbuddy/round435-toast-mutations.mjs` 3 根真实线 + 1 控制组，全部自回滚（快照字节，不碰 git）——A1 删分派调用（toast 根本不产生 ⇒ ①红）、A2 翻转文案（预算已暂停 ⟷ 预算恢复正常 ⇒ ①文案红）、A3 删 toast 调用（函数体还在但调用消失 ⇒ 运行时错误收集红），K1 注释控制组存活（SURVIVED）。每根线各有它的那一次动作（A1 剪调用、A2 改文案、A3 剪调用行），不是全局 console 清扫代打。
- **doc-refs SNAP 重钉**：本轮改了两处 group.js（`budgetPauseToast` 函数块 +12 行、`handleSseFrame` 分派 +3 行）→ 旧行 ≤310 不变、311..9507 位移 +12、≥9508 位移 +15；`projection.ts` 的 `case "ExecutorRunFinished"` 注释区位移 +2（第 438 行）；`event-kind-consumer.ts` 三处承重谓词位移 +7（isKindConsumedIn :88→95、findUnconsumedEventKinds :127→134、UNCONSUMED_EVENT_KIND_ROSTER :141→148）；`event-kind-consumer.test.ts` 判据入口 :124→125。重钉走 `.workbuddy/repin435.cjs` dry-run 全量自检（「新行内容 === 旧 SNAP 值」167 条全过）后写盘，md 坐标 194 条同步位移。
- **读数**：事件 kind 消费轴 2 枚「有生产点却零读位置」全绿（守卫 23/23 + e2e 77 passed），doc-refs SNAP 全绿。这条 0103 轴自此还剩两枚契约先行格（`ReviewDecided` / `DocumentAccessed`），T8–T11 真去写它们的读视图时（5 格任一一格），双向判④另一半红会逼着摘格——与 0101 摘 `ExecutorRunFinished`、round435 摘 `BudgetPaused` 同一条纪律。

## 11. round436 摘格：ReviewDecided 接上消费端，名单 2 枚 → 1 枚

- **触发**：round436 给 `ReviewDecided` 接上 web 消费端（round434 `ExecutorRunFinished` / round435 `BudgetPaused` 的同一条路）。生产点早就在（`packages/hub/src/engine/dispatch.ts:2178`，审查门出结论那刻 `publishPersisted`），缺的是渲染层认领；本轮在 `packages/web/public/group.js` 的 `handleSseFrame` 加了一段 kind 比较分派：

  ```js
  if (payload.kind === "ReviewDecided") {
    reviewDecidedToast(payload);
  }
  ```

  新函数 `reviewDecidedToast`（与 `executorRunToast` / `budgetPauseToast` 同格）消费 `taskId` + `gate` + `decision`：pass 弹对勾图标（绿色）「任务 `<8位短id>` · 审查通过 `<gate>`」，reject 弹叉图标（error 样式）「任务 `<8位短id>` · 驳回 `<gate>`」——事件不承诺任务名（任务墙在快照里，老板看细节去待办看板），toast 只把「审查门出结论」这件事实说出口。**也不挂 `snapshotEventKinds`**：审查决定不改任务状态字段，没有可刷新的快照增量，挂着只会让每次结论多触发一次空刷新——toast 是它的全部消费。
- **守卫侧动作**：名单里那枚一有读位置，双向判④当场红逼摘格。本轮：`UNCONSUMED_EVENT_KIND_ROSTER` 摘掉 `ReviewDecided` 剩一格（`DocumentAccessed`），文件头注释同步（「唯一需要具名保留的一格」）；测试 ② 段新增 ⭐ `round436 摘格回归`（`isKindConsumedIn("ReviewDecided", corpus) === true`，把分派那行 kind 比较替换成 `"NotIt"` ⇒ 回到零读位置），②-d 读数从 2 枚变 `["DocumentAccessed"]`；③ 段「名单里的 kind 一旦有读位置 ⇒ checkUnconsumedRoster 红」的合成用例改用名单里现存的 `DocumentAccessed` 构造（`ReviewDecided` 已不在名单，旧构造不再成立）；④ 反向自证逐格检查面收窄到 `DocumentAccessed`。判据 24 发（原 23 发 + 摘格回归 1 发）。
- **投影层同步**：`packages/web/src/hub/projection.ts` 注释区第 333 行把「BudgetPaused 与 ApprovalRequired 两者」改写为「BudgetPaused、ApprovalRequired 与 ReviewDecided 三者」（ReviewDecided 与 BudgetPaused 同路落渲染层 toast、本投影对它走 default 只推 cursor）——该行键不搬、SNAP 值随新字节重钉；注释块净增 1 行，其后全体位移 +1。`test/web/hub-projection.test.ts` 补一发非状态事件判据：`ReviewDecided` 经 `applyEvent` 后 cursor 前进、link 保持 live、tasks 一行不动（action applied 不改 status、不记 consumed），投影 37 → 38 发。
- **e2e 判据**：新增 `test/e2e/review-decided-observe.spec.ts`（生产者同形注入，同 budget-pause-observe 写法）——`appendAudit` 落 `review_decision` 审计行（actor=reviewer、target=gate id、task_id 列传 null 的既有 FK 口径）+ `publishPersisted` 推总线，浏览器断言两发 toast：pass 出现「任务 task-pas · 审查通过 …」且非 error、reject 出现「任务 task-rej · 驳回 …」且带 error，图标各 1 枚 svg，页面无运行时错误 / 控制台无错误。
- **变异机（round436）**：`.workbuddy/round436-toast-mutations.mjs` 4 根真实线 + 1 控制组，全部自回滚（快照字节，不碰 git）——A1 删分派调用行（toast 根本不产生 ⇒ 红）、A2 翻转 pass 文案（通过 ⟷ 驳回 ⇒ 文案红）、A3 翻转判定极性（`decision === "pass"` → `"reject"` ⇒ 两条 toast 的样式与文案全反 ⇒ 红）、A4 删 toast 调用行（函数体还在但调用消失 ⇒ 红），K1 注释控制组存活（SURVIVED）。⚠ A2 的「通过/驳回」同为 2 个 CJK 字，替换后字节数不变——脚本按字节数报 `changed=false` 是假阴性，实发改 grep 复核补丁真实落盘、e2e 照杀；字节计数只能证「变了」，不能证「没变」。
- **doc-refs SNAP 重钉**：本轮 group.js 两处插入（`reviewDecidedToast` 函数块 +17 行、`handleSseFrame` 分派 +3 行）→ 旧行 ≤322 不变、323..9522 位移 +17、≥9523 位移 +20；`projection.ts` 注释区净增 1 行（333 键不搬、值重钉，`case "ExecutorRunFinished"` 440→441 及其后全体 +1）；`event-kind-consumer.ts` 文件头注释扩 6 行、三处承重谓词位移 +6（isKindConsumedIn 95→101、findUnconsumedEventKinds 134→140、UNCONSUMED_EVENT_KIND_ROSTER 148→154）；`event-kind-consumer.test.ts` 判据入口 :125 不动。重钉走 `.workbuddy/repin436.cjs` dry-run 全量自检（「新行内容 === 旧 SNAP 值」165 条全过）后写盘，md 坐标 191 条同步位移；投影注释区那行键不搬的 SNAP 值是内容改写不是位移，脚本管不到，手工随新字节重钉两条（0103 / INDEX 前缀各一）。
- **读数**：事件 kind 消费轴 1 枚「有生产点却零读位置」全绿（守卫 24/24 + e2e 全量 79 passed、spec 文件 12 个），doc-refs SNAP 全绿。这条 0103 轴自此还剩一枚契约先行格（`DocumentAccessed`——访问历史视图是未来消费者，投影只推 cursor 的立场不变）；哪天给它写出读视图（5 格任一），双向判④另一半红会逼着摘格——与 0101 摘 `ExecutorRunFinished`、round435/436 摘格同一条纪律。
- **e2e 计数复算差异（登记不修）**：§10 写「e2e 面从此 76 → 77 passed」，但本轮在 HEAD（= round435 那次提交）树上逐文件复算 `test(` 声明数是 78（HEAD~1 树同法复算 77）——声明计数比真库少 1；同两棵树上复算 spec 文件数是 10 → 11，与 §10 一致，差只落在 passed 那一处。病因（哪一轮、哪条声明造成的差）本轮没有复原，按 round400 纪律只记复发判据、不写没复现过的过程主张：**复发时用「`git ls-tree -r <ref> --name-only test/e2e/` 逐文件 `git show` 喂 `grep -cE "^\s*test\("`」在对应提交树上复算，以复算数为准修文本**；本轮（round436）读数以 §9 的复算证据为准。

## 12. round437 摘格：DocumentAccessed 写出真读视图，名单 1 枚 → 0 枚

- **触发**：round437 按群角色上层设计文档「文档中心」那一节里那句「操作日志进现有审计：谁能打开/编辑/导出，审计照抄现有事件表」把最后一枚契约先行格做成真的读视图，三段一起落——hub 新增 `GET /api/v1/documents/:id/access`（`LIST_ACCESS_SQL` 直接照抄事件表 `target = ?` + payload 里的落库 kind，不新建表）、文档抽屉新增「访问记录」区块（`loadAccess` 首帧自取 + `reloadAccess` 供 SSE 唤醒）、`handleSseFrame` 加 kind 比较分派。生产点还是那一个（`packages/hub/src/http/documents.ts` 第 137 行的 `publishPersisted`，本轮因 imports 净增 1 行从 136 位移到 137）。
- **⚠ 那发 SQL 不认领这枚 kind（本轮最容易自欺的一格）**：审计行落库的是小写 `document_accessed`，总线帧里是 Pascal `DocumentAccessed`（两套命名，见 0113 落地形状）。读视图 SQL 的 `= 'document_accessed'` 命中的是 ③ 格「SQL 单引号字面量读回」，但它比的是**另一个字符串**——把小写形态喂给 `isKindConsumedIn("DocumentAccessed", …)` 判据不认。所以这枚 kind 的消费端**只有一根线**（`handleSseFrame` 里那次 `payload.kind === "DocumentAccessed"` 比较，② 格），摘格判据也照这一根线下手：把它整串替换成 `"NotIt"` ⇒ 回到零读位置。这根线在守卫语料上有**恰好一处**出现，`replaceAll` 与 `replace` 等价才成立；将来加第二处消费点时这条承重对照会连带剪掉它们，届时要改成逐点剪，别把「剪一根」的主张写成「剪全部」。
- **守卫侧动作**：名单 1 枚 → `[]`（空数组），文件头注释同步（「名单今天已空：三枚契约先行格分别在 round435/436/437 长出读视图」）。名单空了之后 ② / ③ / ④ 三段各有一格**语义失效**，逐个换尺子而不是删掉：
  - ② 原来的「具名保留那枚确实零读位置」换成三发：名单结构上确实是 `[]`（防「登记了一张没人看的名单」）、零读数非平凡（`findUnconsumedEventKinds` 恰返回 `[]`，外加 `declaredKinds().size === 24` 与消费语料 > 200_000 字符两枚反假绿哨兵——0 枚既不能来自「24 全报的取材断掉」也不能来自「语料为空的假绿」）、⭐ round437 摘格回归（已消费 + 剪那根线回到零读位置）。
  - ③ 的「名单内的 kind 一旦有读位置 ⇒ checkUnconsumedRoster 红」这发原来直接喂 `UNCONSUMED_EVENT_KIND_ROSTER`；名单一空，喂空名单进去这发**恒过、什么也没测**。改成在该发内部【合成】一张带 `DocumentAccessed` 的名单——它要证的是「双向判④那半在名单非空时照样咬人」，与今天的名单是否为空无关。
  - ④ 原来的方向是「给具名保留那枚【接上】读位置 ⇒ 判它已消费 ⇒ 名单那格红」，今天已经没有名单格可红；方向整体**倒带**成「把已落的读位置从语料里剪掉 ⇒ 判据改判它未消费」，即 `findUnconsumedEventKinds` 在真语料上返回 `[]`、在倒带语料上返回 `["DocumentAccessed"]`。这样「名单为空」这件事的成立条件被钉在**今天的字节**上，而不是一句声明上。判据 24 → 25 发。
- **投影层同步：本轮没有**。`packages/web/src/**` 与 `test/web/**` 本轮零改动（`git diff --stat` 面里没有它们）——toast 那三枚（`ExecutorRunFinished` / `BudgetPaused` / `ReviewDecided`）走的是「事件不携带可刷新增量 ⇒ 投影 default 只推 cursor、渲染层自己弹话」这条路；访问记录走的是**独立 HTTP 读视图**，抽屉打开时自己取、SSE 只负责唤醒（`reloadAccess`），压根不挤进投影状态，也就没有 §11 那条「注释区改写 + 投影判据补发」。这是同一枚事件 kind 的两种合法消费形状，别再照抄上一轮的清单。
- **e2e 判据**：新增 `test/e2e/document-access-observe.spec.ts`（一发 `test(`，内含六个动作）——① 打开文档后面板首行「老板 · 打开」（打开动作自己那条留痕）② **真点**一次导出弹层（选格式 → 下载）⇒ 两行且「老板 · 导出」在前 ③ 注入一帧 `exported` ⇒ 面板不重开、不整页刷就长出第三行（这一发就是摘格那根消费线的运行时证人）③b 同一格换成 `actor_id` 是成员的 `opened` ⇒ 首行走 `memberName` 分支 ④ 收展抽屉不增行 + 直接打一次读取口（200 + 四条）后**审计总行数纹丝不动**（读侧不留痕）⑤ 切到另一份文档后帧只灌这一份。⑤ 是一个**负判据**，只能靠送达哨兵成立：页侧把 `window.fetch` 包一层只数 `/access`，先注入一发打给【当前】文档的留痕把计数抬到 1（这发同时证明连接活着、且计数器确实看得见那一发），再注入一发打给**别的**文档的帧 + 紧跟一发打给当前文档的哨兵；SSE 按 seq 序派发，哨兵被消费时越界那帧早已派发完 ⇒ 「计数停在恰好 2」是**因果结论**而不是一次超时观察。剪掉 `docId === state.selectedDocument` 守卫 ⇒ 变 3。面板节点同一性用首帧打的 `data-mark` 标记钉住，后续断言一律挂在那枚节点上（否则切文档后的新列表会冒充旧列表）。e2e 面 79 → 80 声明、spec 文件 12 → 13（两棵树同法复算，复算口径见 §11 末条）。
- **变异机（round437）**：`.workbuddy/round437-wire-mutations.mjs` 11 根真实线 + 1 控制组，逐线点名，`ROLLBACK OK` / `EXIT 0`。前端六根（构造期 `void loadAccess()` / `reloadAccess` 那次调用 / docId 作用域守卫 / 两枚文案对调 / `"ceo"` → `"boss"` / 区块挂载）各杀各的；服务端五根（`ORDER BY` 翻转 / 摘掉 kind 过滤 / 剥掉 WHERE 侧 `json_valid` 壳 / `ACCESS_ROWS_LIMIT` 放大 / 摘掉路由注册）各杀各的。⚠ **H3 第一次是存活的，而存活的原因是第三种结局**：原先 SQL 在 SELECT 侧与 WHERE 侧各包了一层 `CASE WHEN json_valid`，剪掉 SELECT 侧那层时**一项判据都不红**——WHERE 已经用同一把尺子把脏行滤在门外，SELECT 侧永远只能看到合法 JSON。这不是「测试缺一枚证人」（补证人只会补出一枚恒绿判据），而是**被剪的那根线在当前数据流下不可观测 = 死代码**：删掉 SELECT 侧那层壳，并改掉注释里那句「这一层不是防御性冗余」（它当时正在夸一段死代码）。剪线变异存活有三种结局，逐个排除后才动手：①测试缺证人 ⇒ 补证人；②这根线不承重 ⇒ 该剪的在别处；③这根线在数据流里不可观测 ⇒ 它是死字节，删。**判别顺序**：先在【同一根线】的另一侧造一发能红的（本轮把臂改打 WHERE 侧那层壳 ⇒ 「skips a malformed-payload」当场红）——另一侧红、这一侧不红，才配叫「不可观测的死代码」，否则只是量错了地方。
- **doc-refs SNAP 重钉**：group.js 五处插入共 +58 行（新字节第 522 行起 +7、第 5322 行 +1、第 5388 行起 +39、第 5500 行 +1、第 9597 行起 +10）→ 旧行 ≤521 不变、522..5314 位移 +7、5315..5379 位移 +8、5380..5452 位移 +47、5453..9548 位移 +48、≥9549 位移 +58（分段边界按 hunk 头逐段核过：插入点是「在第 5314 行之后插一行」，所以旧 5314 自己还吃 +7、旧 5315 起才 +8，**别把边界写成整体平移**）；`packages/hub/src/documents/service.ts` +62、`packages/hub/src/http/documents.ts` +14、`packages/contracts` 三文件 +28 也各自推动引用它们的 md 坐标。守卫侧：`event-kind-consumer.ts` 文件头注释净减 4 行、名单从 3 行收成 1 行 ⇒ 三处谓词 101→97、140→136、154→155（前一格 −4、后一格 +1，同一文件里两格方向相反）；`event-kind-consumer.test.ts` 判据入口 125→127。SNAP 侧 187 个键换了标签（**只搬键、值随新字节重钉**），覆盖 32 篇决策台账 + INDEX 共 33 篇 md，SNAP 总条数 1022 不变——本轮只搬键，没有新增引用面。
- **索引判定（本轮附带的撤回）**：`events.target` 今天没有索引，访问查询走 `SCAN e`。实测「最坏那一档」（这份文档最后一次被访问之后又写了 60 万条别的事件）是 39.68 ms，而那条索引要给**每一次**事件写入永久加 +25%~39% 的写侧代价——结论是**不建**，并写下重开条件。⚠ 支撑这个结论的第一版热文档探针是坏的：臂表里声明了 DDL 却从没 `db.exec`，两臂量的都是同一张无索引表，于是「换 ORDER BY 就慢 500 倍」那条对比压根没被测过；补执行 + 一条自锁（QUERY PLAN 里必须出现该臂自己那条索引的名字）后两臂都是 0.04 ms。数与结论都在 docs/decisions/0113，本节只登记「0103 轴这轮的取数探针自己也要过自锁」这条纪律。
- **读数**：事件 kind 消费轴 0 枚「有生产点却零读位置」（守卫 25/25），`UNCONSUMED_EVENT_KIND_ROSTER` 自本轮起为空，24 枚声明的 kind 全部有生产点且全部有读位置。doc-refs SNAP 全绿。**名单空了之后这条轴的牙在哪**：② 的「零读数非平凡」+ ③ 的合成名单发 + ④ 的倒头发——三者合起来盯的是「新 kind 没消费端不能静默入库」与「今天的消费端不能被悄悄剪断」，不再依赖任何一张具名名单。将来 T8–T11 若再契约先行地声明 kind，③ 那发「名单外出现未消费 kind ⇒ 红」会当场拦住，并要求写理由进名单（名单是空的，不是「不存在这件事」）。
