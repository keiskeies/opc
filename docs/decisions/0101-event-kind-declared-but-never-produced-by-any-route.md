# 0101 · 事件联合里声明的 kind，却被任何一条生产路径都没造出来（只有消费者在等它）

## 1. 一句话

0100 守的是「契约请求 schema 有没有 `.parse` 落点」。这一发是**事件侧的另一格**——守的是「**事件 kind 有没有生产者**」：`DomainEvent` 联合（`packages/hub/src/events/bus.ts`）今天声明了 **24 枚** kind，全部 24 枚在 `packages/hub/src` 生产代码里都有 `kind: "X"` 字面构造点（喂给 `recorder.record()` / `bus.publishPersisted()`）。0101 初版（round421）复跑出的唯一零生产者 `ExecutorRunFinished`（联合声明在 `packages/hub/src/events/bus.ts:262`）——持久化那半早已接好（`KIND_TO_ACTION` 映射 `packages/hub/src/events/recorder.ts:73`、`targetOf` 专 case `packages/hub/src/events/recorder.ts:397`）、web 侧也收进 SSE 白名单（`packages/web/public/group.js:827`）、web 投影对它只推 cursor（`packages/web/src/hub/projection.ts:440`），当时按**刻意的契约先行**（不是漏接线，见 §3）登记进保留名单。**round433（0101 摘格）在 `packages/hub/src/executors/run.ts` 的广播侧接上了生产点**：路由器每次尝试落一行 `action='harness_call'`、target=裸 executionId 的 events 行（`appendAudit`），再 `publishPersisted({ kind: "ExecutorRunFinished", … })`——双向判当场红、名单摘格，今天名单为空（§10）。守卫本体 `test/arch/event-kind-producer.ts`（四段 18 发判据，承重谓词 `findUnproducedEventKinds` 在 `test/arch/event-kind-producer.ts:112`）+ 双向保留名单 `UNPRODUCED_EVENT_KIND_ROSTER`（`test/arch/event-kind-producer.ts:124`，今天为空）。

## 2. 复算：这一格是怎么被指出的

round421 把「声明的事件 kind 有没有生产者」这件事从「靠人记得去 grep」变成一把量得出东西的尺子。取证先过**正控制组**（0068「零命中必须先过控制组」）：

- **取材面**：`bus.ts` 的 `DomainEvent` 联合（`export type DomainEvent = …` 到下一个 `export type` 之间那段）采出 24 枚 kind 判别字面量，去重得 **24 枚**；提取**有界**到联合体那段（联合体之后是 `EventBus` 类实现，只读 `.kind` 属性、不含字面量，把整文件采进来会把类体将来某处的字面量误当成联合成员）。
- **生产侧**：`packages/hub/src` 全部源码里 `kind: "X"`（或 `kind: 'X'`）的构造点——**必须把 `bus.ts` 本身排除在外**（它的 24 枚字面量是联合成员，不是生产点；并进去 24 枚全被判成「已生产」，判据当场恒绿）。
- 逐枚比对后（round421 当轮读数）收敛成 **23 枚已生产、1 枚零生产**：`ExecutorRunFinished`（`packages/hub/src/events/bus.ts:262`）。初版「把声明文件并进生产者语料」的探针对 24 枚全判已生产（假绿一片），排除 bus.ts 后只剩 1 枚真 finding，且它确凿是「当时没人生产」。round433 已在 `packages/hub/src/executors/run.ts` 接上生产点（§10），今天读数 24/24。

## 3. 病因：契约先行的事件 kind 先烂在「生产侧」，持久化与消费者都接好、唯独生产点缺席

- 一枚 kind 声明在 `DomainEvent` 联合、持久化映射（`KIND_TO_ACTION`）与消费者（SSE 白名单 + web 投影）都接好了，却**没有任何一条生产路径真造它**——它不参与编译（tsc 对「联合里多一个成员、没人构造」无感），也没有测试会数「24 枚 kind 今天各有没有生产点」。它悄悄变成「消费者在等一个永远不会来的事件」，字节日志上完全看不见。
- 它之所以是**契约先行**而非漏接线：`ExecutorRunFinished` 在设计文档里记成「七执行器统一回执」（实施计划 §5 那张 kind→action 表，docs/design-2026-11-23-群角色上层-实施计划.md 第 232 行），映射到 `harness_call`（`packages/hub/src/events/recorder.ts:73`）。今天的七执行器（`executors/` 的 cli/plugin/human/…）跑完只走 `appendAudit` 的 `tool_call` 审计行（append-only 问责口径），**没有**那条 `publishPersisted` 的 `harness_call` 广播行——广播那一半（回答前端「跑完了没有、成没成、哪个成员」）是 T10/T11 才接的「执行观测」面（`packages/web/src/hub/projection.ts:440` 当时明写「未来消费者」），当时没做。所以 hub 生产代码里 `kind: "ExecutorRunFinished"` 零构造，是有意为之的排期格。
- **round434 消费者落地**：web 侧那半也接上了 —— `packages/web/public/group.js` 的 `executorRunToast` 在 handleSseFrame 收到 `ExecutorRunFinished` 时弹成员 toast（成员名 + 头像 + 「干完一票 / 这票没干成」，memberHint 为空退成系统级文案），投影层注释从「未来消费者」改写为「渲染层消费原始事件流」。e2e `test/e2e/executor-observe.spec.ts` 用生产者同形注入（`appendAudit` harness_call 行 + `publishPersisted`）钉住：已知成员出现名字+头像、未知成员退系统文案+红样式、页面无运行时错误。至此这条 kind 的生产侧（round433）与消费侧（round434）都落地，0101 只是它「曾经没有生产者」的那笔史账。
- 下游危害：若哪天新声明一枚 kind、接了持久化与消费者、却忘了接生产者（或反过来接了生产者却删错），它就长成一个「消费者在等一个永不发生的事件」的暗格——投影层会永久等一个不来的帧。守卫把「哪枚无生产者」变成可复算的读数：新缺口若不在名单里 ⇒ 红；名单里那枚哪天真接上了生产者 ⇒ 双向判的另一半红逼着摘掉主张。**这正是 round433 实际发生的事**：executors 路由器接上广播后，名单里那枚当天就有生产点，双向判红、「现在【已】有生产点」逼着摘格（§10）。

## 4. 落地：守卫与判据（round421 初版），round433 摘格走向全绿

**round421 初版**：

- **修复**：无（唯一的 finding 是契约先行格。删掉它等于把「七执行器统一回执」这条将来 T10/T11 要广播的事件从联合里拿掉，反而错；补一条假生产者去「落地」它更是引入死代码——所以这一格**只登记、不删不补**，靠保留名单把它从「缺口」里摘出来）。
- **守卫**：新增 `test/arch/event-kind-producer.ts`（取材面 = `bus.ts` 联合的 24 枚 kind 名；生产侧 = hub/src 全部源码、**已排掉 bus.ts 与运行期夹具**；生产者判定 = `kind: "X"` / `kind: 'X'` 字面量；承重谓词 `findUnproducedEventKinds` 在 `test/arch/event-kind-producer.ts:112`；双向保留名单 `UNPRODUCED_EVENT_KIND_ROSTER` 在 `test/arch/event-kind-producer.ts:124`）与 `test/arch/event-kind-producer.test.ts`（四段判据，18 发，判据入口 `test/arch/event-kind-producer.test.ts:90`）。

**round433 摘格**：今天名单为空、读数 24/24（细则见 §10）。

## 5. 判据：四段十八发，钉「声明的 kind 真有生产点」

`test/arch/event-kind-producer.test.ts`（① 取材面非空 3 发、② 全语料 24/24 已生产 3 发、③ 判据承重 9 发、④ 反向自证 3 发）：

| 段 | 判据 | 在最终字节上 |
| --- | --- | --- |
| ①-a | 联合采得出 24 枚（体量有下限，且确含 round433 摘格那枚 + 一枚已生产的对照） | 绿 |
| ①-b | 生产者语料非空（空语料会把 24 枚全判未生产 = 假红一片） | 绿 |
| ①-c | 确有一枚 kind 是被 hub 生产代码构造的（判据不是一边倒） | 绿 |
| ②-a | ⭐ checkRoster 返回空串（名单与今天的读数自洽） | 绿（轴自身闭合） |
| ②-b | 24 枚已生产的读数非平凡（未生产集合恰为空） | 绿 |
| ②-c | ⭐ 真实语料里确有 `ExecutorRunFinished` 构造点（round433 接线在语料里，不是漏扫碰巧放过） | 绿 |
| ③-1 | 一枚新声明、从未生产的 kind ⇒ 判据报出它 | 绿 |
| ③-2 | 被双引号字面构造过的 kind ⇒ 不报（双引号生产线承重） | 绿 |
| ③-3 | 被单引号字面构造过的 kind ⇒ 不报（单引号生产线承重，另一条线） | 绿 |
| ③-4 | ⭐ 名单里残留一枚已生产的旧格 ⇒ checkRoster 红（round433 摘格后旧格就是过期主张，合成 roster） | 绿 |
| ③-5 | ⭐ 名单外出现未生产 kind ⇒ checkRoster 红（新缺口不能静默入库） | 绿 |
| ③-6 | 名单格空理由 ⇒ 红 | 绿 |
| ③-7 | 名单格指向已不在取材面的 kind ⇒ 红（守着不存在的东西） | 绿 |
| ③-8 | 同名 kind 登记两次 ⇒ 红 | 绿 |
| ③-9 | 取材面 0 枚（联合断掉）⇒ checkRoster 红在取材而非退回全对 | 绿 |
| ④-1 | 倒带：把 `ExecutorRunFinished` 构造点从语料里拿掉 ⇒ 判据当场改判未生产（24/24 是语料喂的，不是恒真） | 绿 |
| ④-2 | kind 判定不吃子串（`Task` 不误判 `TaskStateChanged`） | 绿 |
| ④-3 | 真实语料里 `ExecutorRunFinished` 的构造点确存在（接线旁落判据就该报 23/24） | 绿 |

## 6. 变异机：4 发逐线点名 + 1 控制组，源与判据各抹各的

对守卫**模块**抹真字节、每发单跑守卫测试（18 发）、**快照字节**回滚（不碰 git —— 0101 的两个新文件本轮还没提交，`git checkout --` 会把模块整个抹掉，这是 0093–0099 反复踩的同一坑）。锚点全部取**无正则字面量**的简单行（初版把含 `kind.replace(/[…]/gu)` 那行当 M-pred 锚点，反斜杠转义把模块改崩，预热即停机——锚点改选到 `): boolean {` 那行、只到 `const e = kind.replace(` 就断，不吞含正则的下一行）：

| 发 | 变异 | 杀死的线 | 实测红 |
| --- | --- | --- | --- |
| M-extract | `collectDeclaredEventKinds` 恒空（取材面摘线） | ①-a、②-a、②-c | 红 3 |
| M-pred | `isKindProducedIn` 恒真（「有没有生产点」那根线抹空） | ①-c、②-a、②-c、③-1、③-4、③-5、④-1、④-2、④-3 | 红 9 |
| M-find | `findUnproducedEventKinds` 恒 `[]`（承重谓词抹空） | ②-b、③-1、③-5 | 红 3 |
| M-roster | `checkRoster` 恒 `""`（双向判抹成恒绿） | ②-a、③-4、③-5、③-6、③-7、③-8、③-9 | 红 7 |
| K1 | 改一行模块头注释（测试不读它，声明为应存活） | 无 | 存活（控制组如预期） |

归因按 round375 / round420 老规矩：ANSI 先剥净再逐行匹配 `×` 那行的 it 标题，4 根真实线**各自**有独立目击者（M-extract 只红取材那格、M-pred 只红「有没有生产点」那一片、M-find 只红谓词那格、M-roster 只红双向判那一组），控制组 K1 如预期存活。4 发真实线全部被杀、每发各担一根线；剪线 5 根（含 1 控制组）后模块 SHA 回滚核对一致，复跑 18/18 全绿。round433 摘格后 ② 段从「保留格零构造」翻转成「24/24 已生产」：M-pred 现在连 ④-3 一共红 9 发（「构造点在哪、按哪判」被抹成恒真后，摘格后那些以真实语料为对手的断言全倒）。

## 7. 红探针与坐标

红探针在 HEAD（无守卫、`ExecutorRunFinished` 仍无生产点）+ 最终测试字节上跑：把具名保留那枚临时从名单摘掉，checkRoster 立刻报「名单外出现了 hub 生产代码零构造的 kind」（②-a / ③-5）；给它接上 `kind: "ExecutorRunFinished"` 构造点（合成语料）则 checkRoster 报「名单里的 … 现在有生产点了」（③-4）。两种改法各自当场红，证明尺子有牙。round433 改写后红探针以最终测试字节为准：② 段翻转成 24/24，③-4 用合成 roster 验证「残留旧格 ⇒ 红」（因为名单已空，真实语料里已经造不出「名单里那枚已生产」的情况——那是 round421 探针的形状，如今只活在合成语料里）。

坐标说明：round421 那轮**没改任何生产源文件**，只新增两个守卫文件（`test/arch/event-kind-producer.ts` / `.test.ts`，尾追）+ 在 `test/arch/production-deps.test.ts` 的 NEEDS 名单补一行（该守卫的 producerCorpus walk 进 `packages/hub/src` 并读文件内容拼语料，正踩在越界探针住址上，按 WIRED 第一种接法在 walk 里调 `isRuntimeFixture` 排除——与 0097 css-rule-dead / 0100 contract-request-schema 同格；取材面另读 `packages/hub/src/events/bus.ts` 单文件，是联合声明侧、被 `EXCLUDED_PRODUCER_PATHS` 排掉，排夹具只需接 producerCorpus 那一条 walk）。`test/arch/doc-refs.test.ts` 的 0101 SNAP 组只钉**机器可查的坐标**（`packages/hub/src/events/bus.ts:262`、`packages/hub/src/events/recorder.ts:73`、`packages/hub/src/events/recorder.ts:397`、`packages/web/src/hub/projection.ts:440`、`packages/web/public/group.js:827`、`test/arch/event-kind-producer.ts:112`、`test/arch/event-kind-producer.ts:124`、`test/arch/event-kind-producer.test.ts:90`）；实施计划那张 kind→action 表是中文文件名（docs/design-2026-11-23-群角色上层-实施计划.md），`.md:行号` 坐标因文件名含中文字符不被 doc-refs 的 `FILE_REF` 正则采到，故不入 SNAP、正文里只以「第 N 行」散文形态引。round433 摘格后守卫模块行号位移（名单条目删除让 `UNPRODUCED_EVENT_KIND_ROSTER` 从 131 移到 124、`findUnproducedEventKinds` 从 119 移到 112；测试 ② 段重写让 `it("⭐ checkRoster…")` 从 89 移到 90），SNAP 已按本轮最终字节重钉。

## 8. 记下来但没动的

- 守卫只建模**本仓真实出现过**的取材形态（联合体的 24 枚 kind 判别字面量）与生产形态（`kind: "X"` / `kind: 'X'` 字面量喂给 `record()` / `publishPersisted()`）。生产判定面是完备的：本仓所有 DomainEvent 都是**内联字面量对象**直接喂给生产者，**没有**工厂 / `makeEvent()` / `return { kind: … }` 助手替 DomainEvent 造对象（`bindings/im.ts` / `channels/abstraction.ts` 那些 `return { kind: … }` 是**别的** kind 类型——绑定态 / 通道判定，字符串也撞不上）。哪天出现新的一种生产写法（例如把 kind 存进一个 map 再统一构造），得先给判据加那一族，别让它静默漏判成「未生产」。
- 生产侧语料**必须排掉 `bus.ts`**：这是本发最关键的自锁——bus.ts 的 24 枚字面量是声明不是生产，并进去判据当场恒绿。`EXCLUDED_PRODUCER_PATHS` 今天只有一条 `events/bus.ts`，加新联合文件时要同步扩这份名单，别让声明侧混进生产侧。
- `UNPRODUCED_EVENT_KIND_ROSTER` 今天**为空**：round421 初版登记的唯一一格 `ExecutorRunFinished`（写清了为什么是契约先行、由 T10/T11 在将来接上生产者）在 round433 被摘掉——executors 路由器真把生产点接上了。名单是登记表不是垃圾桶：新增别的未生产 kind 要另加一条并写明处置（判断 / 覆盖 / 排期），不许留成无主豁免；只要还有一格在名单里，这一格就必须是「今天仍然没有生产点」的诚实登记。
- 判据朝「有生产」保守：命中双引号或单引号的任一 `kind: "X"` 构造点即判已生产，只会在「真的全都没生产」时误报未生产（假红），绝不会把已接生产者的误判成未接（假绿）——假红比假绿贵（0007 §4.1），本仓反复栽的那族，所以这里宁可朝「有生产」多判。
- 与 0100 contract-request-schema 同构、不同格：0100 配平「**契约 schema** 有没有 hub/src `.parse` 应用落点」（请求侧输入校验），这一发配平「**事件 kind** 有没有 hub/src 生产点」（事件侧事实流）。两者都是「双向判 + 具名保留名单 + 契约先行格」的形状，判据本体各自独立；0100 那格在联合/契约的**声明侧**找零落点，这一发在事件**联合**的声明侧找零生产点。

## 9. 实跑读数

全量读数（在最终字节上跑；INDEX 被 check-gate 与 verify 都读，门禁绿后再改它即作废判据）：

- vitest 全量（`--exclude test/e2e/**`）：215 文件全绿，4374 passed | 6 skipped（0100 基线 214 文件 / 4356 主套 + 本条守卫 1 文件 18 发）；守卫单文件 18/18。
- e2e 全量：76 passed（exit 0）＝ `test/e2e` 面 `test(` 声明数 76，基线自算、本轮 e2e 面零改动。
- check-gate：exit 0、FAIL 0（C7 对 `docs/INDEX.md` 报 0 处轮次相对指称）；verify：SUCCESS。
- lint：两个新文件已跑 `biome check --write` 把 organizeImports/format 清到 0，全树 biome 净新增 0 error。
- 事件 kind 生产轴在最终字节上复跑：联合 24 枚 / 23 已生产 / 1 枚（具名保留那枚）hub 生产代码零构造 ⇒ 轴对自身闭合。
- 新文件三处 arch 守卫联动（非「新增文件就该绿」，是各有那根线）：production-deps 把 `event-kind-producer.test.ts` 登记进 NEEDS（producerCorpus walk 进 hub/src 读内容，与 0097 css-rule-dead / 0100 同格）；lint 对新文件走「修代码不登记 LINT_BASELINE」；test-type-baseline 保持 0 类型错。

## 10. round433 摘格：契约先行格结清，名单走向空

- **触发**：round433 给 `executors` 路由器接上 `ExecutorRunFinished` 的生产点（`packages/hub/src/executors/run.ts`）。接到 dispatch 链路的每一处返回点，把一次尝试的**业务事实**落成 `harness_call` 审计行 + 总线事件：`appendAudit`（events 表、target=裸 executionId）之后 `publishPersisted({ kind: "ExecutorRunFinished", … })`（【规格】§5.8 提交后广播的顺序约束，见 `packages/hub/src/executors/run.ts` 广播注释）。**两次 write 各一层**：router 每次尝试仍有一条 `tool_call` 审计行（`auditExecutorRun`，系统 dispatch 过哪次尝试），广播那行回答「这次跑完没有、成不成、哪个成员」。
- **守卫侧动作**：名单里那枚一有生产点，双向判④（checkRoster 的「名单里的 kind 必须今天仍然未生产」）当场红——「现在【已】有生产点了」逼着摘格。本轮：`UNPRODUCED_EVENT_KIND_ROSTER` 清空为 `[]`，文件头改写落幕散文；测试②段翻转为 24/24 已生产 + 「真实语料里确有 `ExecutorRunFinished` 构造点」；③-4 改合成 roster 验证「残留旧格 ⇒ 红」；④ 段翻转成「倒带：构造点拿掉 ⇒ 判据改判未生产」。0103 consumer 侧无需动名单（`ExecutorRunFinished` 从 0101 的零生产长出来，SSE 白名单 + 投影 cursor 本就是它的常态读面，消费守卫天然把它当已消费）；只在 `event-kind-consumer.ts`/`.test.ts` 的文件头陈述里同步「那枚零生产」的说法。
- **读数**：事件 kind 生产轴 24/24 双子守卫 18/18 + 22/22 全绿，doc-refs SNAP 按本轮最终字节重钉（findUnproducedEventKinds 与 UNPRODUCED_EVENT_KIND_ROSTER 两行坐标位移，及测试 ② 段 it 行位移）。这条 0101 轴自此闭合：名单空 = 「无未生产 kind」——往联合加新 kind 却忘了接生产路径时，③-5 名单外一红，判据依旧有牙。
- **广播接线变异机（round433）**：12 根真实线 + 1 控制组，逐根剪 `ExecutorRunFinished` 广播那一段的承重线并自回滚（内存 SHA，不碰 git）——
  - kind 字面量改掉（事件不再是这个 kind）、publishPersisted 移除（总线零事件）、总线 seq 塌成 0（【规格】§5.8「先提交后广播」那根线：库行 id 序列对总线 seq 的断言红）、appendAudit 短路（库零行）、action 改成词表外值（`appendAudit` 的词表校验当场炸，整轮同步抛 ⇒ 4 发全红，比形状断言红得更早）、actor_id / executionId / memberHint / ok 极性 / executorKind 各改一处（形状那发逐格点名）、循环改成只广播最后一发（每发尝试各一条那根线）。
  - 11 根全部 KILLED（红发数 2–4，每臂至少红到形状那发或该格自己的断言），K1 注释控制组如预期存活；还原后模块 SHA 与剪线前一致，复跑 13 发全绿。广播侧每一根线都自有目击者。
  - 新增 witness：测试 13 现在断言「总线 seq == 刚落库那行 harness_call 的 events.id」——M-seq 一剪它最先倒，【规格】§5.8 的顺序约束从此不是注释而是断言。
