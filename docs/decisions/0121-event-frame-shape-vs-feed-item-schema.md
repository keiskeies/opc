# 0121 事件形状 ⟺ 上线帧契约：`MeetingSummaryReady` 声明了 `null`，契约只收「键缺席」

> 台账坐标一律自由形态（不写 `文件:行号`），因为 `docs/` 下这种写法会被 `test/arch/doc-refs.test.ts`
> 采成快照引用，而引用一旦钉上就跟着源码搬行号搬出假坐标。

## 1. 缺陷的形状

`feedItemSchema`（`packages/contracts` 的 SSE 帧契约）里 `taskId` 那一行是 `z.string().min(1).optional()`：
**收键缺席，不收 `null`，不收空串**。而 `DomainEvent` 联合里 `MeetingSummaryReady` 那一支声明的是
`taskId: string | null` —— **必填且可空**，与契约的「可选且不可空」正好在两个轴上都拧着。它是整把新守卫
在改动前**唯一**一枚报红的（实测：对 HEAD 的 `bus.ts` 跑一次，违规列表就是这一条，`rule: "null"`）。
它的唯一生产者（散会纪要落库那条）照声明写 `taskId: wrote.meetingTaskId ?? null`。

`meetings.task_id` 是可空列。⇒ **一场没挂任务的会议散掉**，纪要照常落库、事件照常广播，帧上带着一枚
`taskId: null`。这一帧过不了契约。

## 2. 门本来就存在，只是挂在最贵的那一侧

0102 的名单把 `feedItemSchema` 登记成「读侧视图没有 safeParse」的待办之一，0120 复核那批时把它自否了，
理由是「它是帧形状不是 handler 字面量外层，接了会真红」。**结论对，但两边都没说清它到底在哪被校验**。
这次把这条链读完：Hub 侧的广播路径一个字节都不校验（`bus.ts` 的 `publishPersisted` 只写库 + 推环，
`sse.ts` 把整个 item `JSON.stringify` 发出去），校验发生在**消费端** ——
`packages/web/src/hub/projection.ts` 的 `applyEvent` 对不合法帧**抛**，`packages/web/public/app.js`
接住之后把连接标成 `stale`、抹掉订阅、`void resnapshot()` 重拉整份快照，界面上挂一枚红色「帧不合法」提示。

⇒ 这不是「没有门」，是**门挂在最贵的那一侧**：一枚 null 的代价 = 一次全量重拉 + 连接作废 + 一枚看起来像
「网络抖动」的用户可见故障，而它本该是编译期就写对的类型。这也是为什么修法落在生产侧而不是把门再挪一格。

## 3. 「没有任务」的四种写法，三道闸各判各的

| 写法 | 契约（实测） | 类型 | `node:sqlite` |
| --- | --- | --- | --- |
| 不带 `taskId` 这个键 | 通过 | ✅（`exactOptionalPropertyTypes` 下这才是「可选」的写法） | 不经过绑定 |
| `taskId: null` | **拒绝** | 旧声明合法、新声明不合法 | 能绑 NULL |
| `taskId: ""` | 拒绝（`min(1)`） | 合法 | 能绑空串 |
| `taskId: undefined` | **通过**（zod 的 `.optional()` 只看值，不看键在不在） | **不合法**（见 §6） | 实测**抛** `Provided value cannot be bound to SQLite parameter 1` |

⇒ 最后一行是本轮读到的最有意思的一格：那一枚「占位」写法**契约拦不住**，拦住它的是类型层与 SQL 层，三道闸的
判法各不相同。所以「哪种写法安全」不能靠推理，只能逐格问一遍 —— 我原本按「契约收不收缺席」把 undefined 也
归成拒绝，实测才发现归错（写在这张表里而不是删掉，因为它正说明「契约 = 唯一裁判」这个默认假设有多容易错）。

修法因此是**条件展开**而不是给 null 找个替身：库里那一列照样落 SQL `NULL`（走的是同一函数里 `appendAudit`
的 `meetingTaskId`，与事件对象无关），事件对象在没任务时**压根不挂这个键**。空串那种「拿占位符糊过去」的写法
被契约的 `min(1)` 拦着，而且它会伪造出一个不存在的任务 id —— 比 null 更坏。

## 4. 为什么不把门搬到总线上抛

先纠正一个容易写错的名字：总线**没有** `publish`，唯一的发布面就是 `publishPersisted`（它只接受写库之后的
事件、seq 必须是 `events.id`，坏帧与历史帧都从这里进环）。所以「把门搬到总线」具体就是「在
`publishPersisted` 里 safeParse 后抛」。这个落点被两条实测否掉：

- **抛会被上层吃掉 ⇒ 变成静默丢事件**。`depositMeetingSummary` 本来就容忍会抛的总线：现成的那发断言写的是
  广播失败时 `ok: true, created: true, broadcastError: "bus unavailable"` —— 纪要照样落库、审计行照样写、
  只是不广播。把形状违规也做成一种 throw，结果就是**形状写错的那一刻起这一族事件永远发不出去，而全链路一切
  「正常」**：库里有历史、订阅者永远收不到、没有任何一处红。这比今天的症状（连接标 stale + 重拉快照）坏得多。
- **门落在 24 族共用的传输层**：一枚声明写错就让那一族事件整体黑洞化，代价与缺陷不成比例；而它本该是编译期
  与一把尺子的事。另外这一格是热路径（每条事件、每次发布），逐帧 safeParse 是给全部流量加税去买一枚可静态
  判掉的形状。

至于「消费侧那道门今天有多贵」：`subscribe(fromSeq)` 是从环里 `filter` 出 backlog 再逐条 deliver，所以坏帧
**在环里期间**每次带游标的重连都要重新付一遍（挤出环才停），且这期间界面上的红不会自己好。

⇒ 落点 = 生产者那一行 + 一把静态守卫（`test/arch/event-frame-shape.ts`）：把「声明」和「契约」的配平变成
编译期之后、上线之前的一把尺子，运行时一个字节不加。运行时的形状由新契约测试直接喂 `feedItemSchema`
证明（真事件对象 + 真 seq），不靠猜。

## 5. 判据

- **`packages/hub/test/documents/summary-ready-frame-shape.test.ts`（4 发，新）**：不挂任务的会议 ⇒
  帧用 `toStrictEqual` 钉成「只有 `kind` 与 `meetingId` 两个键」；**挂任务的会议 ⇒ 帧上就得带那个 `taskId`**；
  同一份事件对象 + seq 过 `feedItemSchema.safeParse`（两条腿各过一次）；反向证人（null 与空串被拒、裸形状被收）。
  取帧的辅助函数在「没广播」时**抛**而不是返回 `undefined` —— 否则下面每一发都只对 `undefined` 断言，恒绿。
- **`test/arch/event-frame-shape.test.ts`（16 发，新守卫）**：① 取材面自锁（切出的 kind 与 0101 那把独立
  尺子 `toEqual`、下限 24、每支至少采到一个成员、目标那支确实摸到 `taskId`/`meetingId` 且形状是「可选不可空」）；
  ② 今天的读数 = **零违规**，外加把「判别面到底落在哪几枚键上」逐字钉住；③ 合成阳性对照（直接喂文本让 R1/R2
  报出该报的）；④ 反向自证（倒带、换假契约、仪器坏了要抛、归因只认落在被问键上的 issue）。
- **原有断言跟着改**：`deposit.test.ts` 里那枚钉了很久的 `taskId: null` 换掉，且用 `toStrictEqual` 不用
  `toEqual` —— 后者把 `{ taskId: undefined }` 判成与 `{}` 相等，「生产者又写了一枚空值键」这条回归正好从
  这条断言底下溜走。

## 6. 中途写错的一发判据，以及为什么把源码改动撤了

我先给 `recorder.ts` 的 `taskIdOf` 加了 `?? null`（怕「键在场但值是 undefined」漏进 `events.task_id`），
并配一发「可选键显式写成 undefined 也落 NULL」的测试。运行时**绿**，`tsc -p tsconfig.test.json --noEmit`
报 TS2345。

真因：`tsconfig.base.json` 开着 `exactOptionalPropertyTypes` ⇒ 在全仓任何地方 `{ taskId: undefined }` 都
**不是**一枚合法的 `DomainEvent`。于是那一发要写就得加 cast 才能编译，而 `?? null` 是在防一个**类型系统
已经禁止的形状** —— 死代码。处置：`git checkout --` 撤掉 `recorder.ts` 的改动、删掉那一发测试（撤销前先
确认 diff 就是那 +6/−2，不是顺手抹了别的）。附带取证：`node:sqlite` 绑 `undefined` 实测**抛**
（不是静默写 NULL），所以「真把 undefined 递到 SQL 层」的症状是崩而不是脏数据。

**教训：运行时绿 + 类型层红的判据，先问「它防的形状在这套编译选项下表示得出来吗」**，表示不出来的判据
要么改成断类型（那是 tsc 的活），要么删。守卫的 `FrameContract` 也是同一条纪律的另一面：那边是 zod 从
`test/arch` 解析不到（`import type { ZodType } from "zod"` 在 vitest 里能跑、在 tsc 里 TS2307），所以自带
一个最小结构类型 —— 两处都是「尺子的类型层要能被 tsc 承认」。

## 7. 判别面只有 `taskId` 一枚，这是尺子诚实的部分

`feedItemSchema` 是 `.passthrough()`。未知键整帧原样透传 ⇒ `groupId` / `memberHint` / `summaryDocId` 这些
声明成 `string | null` 的变体成员，R1 结构上判不到（契约对它们收 null，报出来就是假红）。守卫的判别面 =
**契约显式声明的键 ∩ 变体成员名**，今天实测只有 `taskId`。这一格写死在判据里，是因为「零违规」很容易被
读成「整个联合都被契约管着」—— 不是。R2（契约必填而声明写成可选）今天**没有判别对象**（`seq` 由 `SeqEvent`
统一加、`kind` 是判别式被采集器跳过），所以它由合成文本作证，判据里明写这一条是「为下一枚必填键站着的闸」。

## 8. 变异机：11 臂，10 杀，声明存活 K1

判据恒跑两把：vitest（新契约测试 + 守卫测试 + `deposit.test.ts`，`--reporter=tap-flat` 逐用例读归因）与
`tsc -b packages/hub`。**判定只吃退出码**，输出只用于归因；逐臂回滚后 md5 比对（`ROLLBACK OK`）。

| 臂 | 刀口 | 结果 | 证人 |
| --- | --- | --- | --- |
| D1 | 去掉声明的 `?`（变必填不可空） | KILLED | 守卫 ①/④ + tsc 在生产者那行报 TS2345 |
| D2 | 装回 `string \| null` | KILLED | 守卫 ① + ② 零违规 + ④ + tsc |
| P1 | 生产者的条件展开剪成「永远不带」 | KILLED | **只有「挂了任务的会议」那一发** |
| P2 | `?? null` 换成 `?? ""` | KILLED | `deposit` 的 `toStrictEqual` + 不带键那一发 + 过契约那一发（`min(1)` 判死）；**「挂了任务」那发不判**（有任务时两种写法同值） |
| G1 | `splitVariants` 丢掉字符串字面量 | KILLED | ① 取材自锁 + ③ 四发 |
| G2 | R1 不再问契约（视契约为全收） | KILLED | ② ③ ④（含「换假契约 ⇒ 立刻零违规」那一发） |
| G3 | R2 不再问契约 | KILLED | ② 零违规 |
| G4 | 归因放宽成「有任何 issue 就算不收」 | KILLED | ④ 归因那一发 |
| G5 | 摘掉探针基架自锁 | KILLED | ④「仪器坏了就抛」 |
| G6 | 摘掉深度门（嵌套字段也当成员） | KILLED | ③ 嵌套/注释那一发 |
| K1 | 只加一行注释 | SURVIVED（声明） | — |

P1 这一臂是本轮最值钱的：**只有**新加的「挂了任务的会议 ⇒ 帧上带 taskId」那一发杀得掉它。原有的第一发
只证「没任务 ⇒ 不带键」，把生产者剪成「永远不带」它照样绿 —— 每一根线要有自己的那次动作，这是那条纪律
在本轮的具体形状。（另有一枚中间产物：第一版机器只有 vitest 一把判据，D1 臂量不到，后来把 `tsc -b` 接成
第二判据 —— 那一臂的红是**类型层**的红，vitest 看不见。）

## 9. 顺手纠正的陈旧登记

`test/arch/read-side-view-schema.ts` 里 `feedItemSchema` 那格的 reason 原写「hub/src 里**那 3 处**提到它的全是
注释」并逐处带行号 —— 两处都坏了：**条数**已经是 4 处（本篇在生产者那一行又加了一条），而其中指向 `bus.ts`
的那枚**行号坐标**今天指的是别的句子（同一文件里族级注释的第 ③ 条才是讲 taskId 的那句）。改成**只点名不写
行数与条数**（同一条纪律见 0120：条数会随下一轮接线而变质），并按 §2 的实测补上真正缺的那半句：**不是没人
执行它，而是闸立在消费侧**；生产侧配平交棒给本篇这把尺子。

⚠ 本节差点自己踩进 0118 记过的那把刀：第一版把旧 reason 的坐标**原样抄进**这段说明里，于是台账凭空多出两枚
`bus.ts` 引用（FILE_REF 取原始字节、不认「我只是在描述旧写法」）⇒ 说明性引用一律写成不带行号的形态。
新守卫不新增 `readdirSync` ⇒ `production-deps` 无新账（8/8 绿）。

## 10. 门禁读数，与一枚只在并发下出现的 flake

主测 **232 个文件 / 4715 通过 / 0 失败 / 6 跳过**；e2e 首跑 **85 通过 / 1 失败**、两枚类型闸各自 0 错、
biome 与 HEAD 工作树逐规则对照 **120 : 120（净新增 0）**、两份文档门禁各 0 项不符。

那发失败是 `group-workbench` 的滚动位置用例：它先问「聊天区第一枚回复行进洞了没」，那一发读到 `-1`
（该问句用 `>= 0` 表示「找到了」）。**单发复跑两次皆绿**（各约 4s）。本篇没碰渲染层、没碰滚动、没碰
SSE 消费端，那枚探针读的是 DOM 里回复行的存在性 ⇒ 症状与本篇的改动之间没有因果路径。按既有口径
**只登记现象、不写没复现过的归因**（要查就得单独立一轮：那条腿是等帧还是等布局）。

## 11. 未做

- 把 `feedItemSchema` 的校验**移到 SSE 出口**（Hub 侧 safeParse 后拒发）：要先答「环里已有坏帧怎么办」，
  本篇只保证出口不再生产坏帧、不保证能处置历史坏帧。
- R1 之外再加 R3（声明用字面量联合而契约用 enum）：今天无对象，等真出现再立。
