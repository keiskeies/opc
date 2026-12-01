# 0113 · `DocumentAccessed` 的读视图落地，与 `events.target` 那条索引的**实测否决**

## 1. 这一条做了两件事

1. **给 0103 名单里最后一枚契约先行格写出真读视图**：`DocumentAccessed` 自 round423 起一直挂在 `UNCONSUMED_EVENT_KIND_ROSTER`（「生产者在发、没有任何读者」）。本轮把「谁能打开/导出过这份文档」这件事实真正读回来——hub 多一条 `GET /api/v1/documents/:id/access`，文档抽屉多一块「访问记录」，SSE 收到那一帧时只重灌**这一份**文档的面板。名单随之清空（见 0103 §12）。
2. **把这条读查询的索引决定做成有读数的判定**：`events.target` 到底该不该建索引。结论是**不建**，而「不建」在这个仓里不是「没做」，是留下三个可复算的量与一条**重开条件**（§5）。

依据的是群角色上层设计文档「文档中心」那一节里那句「操作日志进现有审计（谁能打开/编辑/导出，审计照抄现有事件表）」——「照抄现有事件表」意味着**不建第二份表**：读侧直接 SELECT `events`，第二份表迟早和审计对不上账，而这一块面板的答案必须和 `GET /replay` 里看到的几行是同一件事。

## 2. 落地形状：写侧早已在，本轮只补读侧

写侧（打开留痕 / 导出留痕）在 round423 就是现成的，本轮一行没动。新增的是：

- **hub service**：`LIST_ACCESS_SQL`（`packages/hub/src/documents/service.ts`）——`WHERE target = ? AND <kind 表达式> = 'document_accessed' ORDER BY e.id DESC LIMIT 100`。取 `ORDER BY e.id DESC` 而不是 `created_at DESC`：`id` 是 `AUTOINCREMENT` 的物理写入序也就是因果序，而 `created_at` 由注入时钟给，两者在正常路径同序、在测试注入路径可以不同序——面板讲的是「先后」，用因果序那一列。
- **hub HTTP**：`GET /api/v1/documents/:id/access` 注册进 `DOMAIN_ROUTER`（`packages/hub/src/http/documents.ts`），走既有 `withUser` 作用域；不可见的文档返回 `not_found` 而不是空列表（空列表会把「不存在」与「没人选过它」这两件事混成一格，而 `GET` 一条不存在的文档的既有口径就是 `not_found`）。
- **web**：文档抽屉里加「访问记录」区块（`packages/web/public/group.js`），`DOC_ACCESS_LABELS` 把 `opened`/`exported` 映射成「打开」/「导出」，`docAccessActor` 把 `ceo` 认成「老板」、其余走 `memberName`；`handleSseFrame` 收到 `DocumentAccessed` 时 `activeDocumentSession?.reloadAccess()`，且**只在 `payload.docId === state.selectedDocument` 时**重灌。
- **两套命名世界**（这格最容易读错的地方）：审计行落的是 `payload.kind = "document_accessed"`（小写下划线），总线帧是 `{ kind: "DocumentAccessed", … }`（Pascal）——写侧本来就这么分两套写的，读 SQL 吃的是小写那一枚。因此 0103 那五格里，这条 SQL 的 `= 'document_accessed'` **不算** `DocumentAccessed` 的读位置（两个字符串压根不相等）；这一枚 kind 的消费半只有 `handleSseFrame` 那一根线，剪掉它就回到零读位置——判据钉的就是这件事（§7）。同理 ⑤ 格白名单刻意不挂：打开文档这个动作自己就发这一帧，进白名单等于「每次打开文档触发一次全量快照刷新」。

## 3. 判据

- **hub service 单测 7 发**（`packages/hub/test/documents/service.test.ts` 的 `document access audit read view`）：倒序 + 执行人/动作两列、跨文档隔离、**畸形 payload 的审计行被跳过而不是拖垮整块面板**、形状坏的合法 JSON 拒当合法视图、上限 100 行取最新、不可见文档 `not_found`、没人打开过 ⇒ 空列表。
  - 「畸形行跳过」那发的形状：直接往库里插一行 `payload = 'not json at all'`，断言它不在结果里**且同批那条好行还在**（只有后半句能防「整条查询抛错被兜成空列表」这种假绿）。
- **hub HTTP 1 发**（`packages/hub/test/http/domain-routes.test.ts`）：真发一次 `GET`，断言 200 + 行内容，并**再数一次审计行数**——读访问记录这件事本身不许再写一行审计（否则每次刷新面板就多一条「我刷新了面板」的记录，面板会自喂自长）。
- **e2e 1 发六根线**（`test/e2e/document-access-observe.spec.ts`）：① 打开文档留一行「老板 · 打开」 ② **真点**导出弹层（选格式 → 下载）⇒ 面板两行且「老板 · 导出」在前、「老板 · 打开」在后 ③ 注入一帧 `exported` ⇒ 面板不重开、不整页刷就长出第三行 ③b 同一格换成 `actor_id` 是成员的 `opened` ⇒ 首行走 `memberName` 分支拿花名（`docAccessActor` 的另一条分支）④ 读侧不留痕：收起/展开抽屉行数不变，再直接打一次读取口（200 + 四条）⇒ **审计总行数纹丝不动** ⑤ 切到另一份文档后帧只灌这一份（页内 fetch 计数器，见 §4）。
- **0103 摘格回归**（`test/arch/event-kind-consumer.test.ts`，24 → 25 发）：`isKindConsumedIn("DocumentAccessed", corpus) === true`，且把 `handleSseFrame` 那行 kind 比较替换掉 ⇒ 回到零读位置。名单清空后，`UNCONSUMED_EVENT_KIND_ROSTER` 为空 = 「今天没有有生产零消费的 kind」，不是守卫过期。

## 4. 第⑤根线：为什么负判据要配一个「送达哨兵」

「越界的帧不该刷这块面板」这句负主张，用「等一等，行数没变」是**测不出来的**——帧也许压根没送到。而它也不能用行数判：任何一次真 `reloadAccess` 都会把新行读回来，越界与不越界在行数上长得一样。

判据因此换成**页内 fetch 计数器** + **同连接上的有序哨兵**：把 `window.fetch` 包一层，只数命中 `/access` 的请求；然后按 seq 注入两帧——一帧打给**另一份**文档（越界，不该触发）、一帧打给**当前这份**（哨兵，必然触发）。SSE 按 seq 有序派发，所以「哨兵那一帧被消费」这件事一旦成立，在它之前的越界帧**已经派发完了**，此时计数必须恰好停在 2。删掉 `payload.docId === state.selectedDocument` 那道守卫，计数变 3。这样负判据是一个**因果结论**，不是一次超时观察。

## 5. 索引判定：三个量，结论是【不建】

`LIST_ACCESS_SQL` 的 `WHERE target = ?` 今天没有任何索引可用（`events` 上活着的三条是 `idx_events_task` / `idx_events_action` / 0003 那条表达式索引，一条都不覆盖 `target`）。探针与原始读数在 `.workbuddy/round437-bench-*.mjs` 与同名 `.log` 里（scratch，不入库，数字按台账口径抄在这里）：

**① 读侧代价与「访问在表头还是表尾」强相关**（60 万行库，TARGET 灌 200 条访问，`LIMIT 50`）：

| 夹具 | 无索引 | 说明 |
| --- | --- | --- |
| 访问写在**表头**（最坏：这份文档的访问都很久远） | N=5 万 **2.76 ms** / N=20 万 **13.23 ms** / N=60 万 **39.68 ms** | `SCAN e`，从表尾倒扫一路扫穿整表 |
| 访问写在**表尾**（最近活动） | 三档全 **0.05 ms** | 同样是 `SCAN e`，但取满 50 行即停 |

**② 热点文档不构成额外的理由**（TARGET 的访问拉到 2 万条、其它事件 20 万条）：这条探针**第一版是坏的**——它把 `CREATE INDEX` 语句声明在臂表里却从没用 `db.exec` 执行过，于是 T1/T2 量的都是同一张**无索引**表，两侧 `EXPLAIN QUERY PLAN` 都是 `SCAN e`，而当时打出的「T2 `USE TEMP B-TREE FOR ORDER BY`、慢 500 倍」那个对比压根不存在。补上执行 + 一条自锁（plan 里必须出现该臂自己那条索引的名字，否则当场抛）之后重跑：`ORDER BY e.id DESC` 中位 **0.039 ms**、`ORDER BY e.created_at DESC` 中位 **0.040 ms**——两条都走了索引，谁也不比谁快。**「换一列排序能更快」这个动机当场消失**，也就不必为了配合索引把 `ORDER BY` 换成与索引表达式绑定的写法（那种绑定的漂移后果是索引静默失效，正是 patrol 那条 `kindOf` 存在的理由要防的）。

**③ 写侧是永久代价**（5000 行一批、生产 pragmas WAL + `synchronous=NORMAL`、各 5 轮）：

| 臂 | 每批耗时 |
| --- | --- |
| W0（只有 0001 那两条索引） | 65.8 – 68.1 ms |
| W1 = **今天的现状**（再加 0003 表达式索引） | 124.9 – 132.0 ms |
| W3 = 今天 + `idx_events_target` | 166.5 – 177.6 ms |

本轮提议的**边际**代价 = W3 vs W1 = **+25% ~ +39%**（W1 vs W0 的 +90% 是 0003 立项时已经付掉的账，拿它当标定尺，不算在本轮头上）。而 `events` 是全仓最热的**只增**表：打开一次文档、导出一次文档，各写一行。

**结论：不建 `idx_events_target`。** 换来的收益是一条**有界**的最坏情形（整表倒扫，60 万行 40 ms，且只在「这份文档的访问都很久远」时出现；最近的访问永远在表尾附近，那一档是 0.05 ms），付出去的是一条每写一行都要付 25%~39%、且永不 amortize 的税。

**重开条件**（写在这里是为了将来别再凭感觉重议）：当事件表进入**千万行量级**（按①的线性外推，40 ms 那档会变成秒级），或者真实库上这块面板的读被量到 > 100 ms——那时再建，并且连同 patrol 那条同款纪律一起处理：SQL 里的索引表达式与 DDL 必须逐字一致，否则索引静默失效不报错。

## 6. 变异机跑出来的第二种「存活」：一行压根不承重的守卫

`.workbuddy/round437-wire-mutations.mjs` 第一版里有一臂 `H3-strip-op-json-valid`：剥掉 `$.op` 那层 `CASE WHEN json_valid(...)` 壳。它**存活**了。

按「剪线存活 ⇒ 先怀疑测试不承重」查下去，结论不是「测试缺一发」，而是**这行压根不可能被观察到**：同一句 SQL 的 `WHERE` 已经用同一层 `json_valid` 把畸形行滤在门外，被 SELECT 的 `$.op` 只可能来自合法 JSON——那层壳在当前的查询形状下是死代码，而它的块状注释当时还写着「那一层守卫不是防御性冗余」。这一句被本轮的变异机**证伪**了。

处置：删掉 SELECT 侧那层壳（`WHERE` 那道保留——它才是干活的，`H2`/`H3` 两支各自把它剪掉时都当场红），注释改写为「守卫只在 WHERE 那道 / SELECT 侧不重复，剪掉一项判据都不红 = 不承重的死代码」，并把那臂**改打 WHERE 侧**（新臂名 `H3-strip-where-json-valid`，杀的就是「畸形 payload 让整条查询抛 malformed JSON」那发）。

这条值得单独记一笔，因为它和 round400 那条「剪线变异存活 ⇒ 先怀疑测试不承重」是**同一诊断的第三种结局**：剪线存活可以是 (a) 测试真缺一发 ⇒ 补测试；(b) 剪的不是承重的地方 ⇒ 换地方剪；(c) **被剪的那行在现有数据流下不可观察** ⇒ 它是死字节，删掉它并改掉夸它的那句注释。三种结局的处理方向完全相反，逐发读归因表才能分清是哪一种。

## 7. 变异机

12 臂（11 根真实线 + 1 注释对照），逐臂字节快照自回滚（不碰 git），判定按**子进程退出码**而不是扫输出里的 `failed`——生产日志本身会合法地打出这个词（`domain-routes` 那条故意造一次广播失败的用例），按字判会把绿 run 认成红 run。全量：**KILLED 11 / 对照存活 1（K1）/ 剪了没红 0**，`ROLLBACK OK`、`EXIT 0`。逐发归因（每臂打印它自己那次运行里最先倒下的用例名）：

- `A1-del-loader` → e2e ①「面板一行都不该有」；`A2-del-consumer-call` → e2e ③ 注入帧灌不进面板；`A3-del-docscope-guard` → e2e ⑤b 计数停在 3；`A4-flip-access-labels` / `A5-actor-ceo-to-boss` → e2e ① 文案；`A6-del-section-mount` → e2e 取不到 `[data-access-list]`。
- `H1-order-asc` → 「newest-first」+「cap」两发；`H2-drop-kind-filter` → 「newest-first」+「跨文档隔离」（`createDocument` 自己那条 `document_changed` 审计行漏进来）；`H3-strip-where-json-valid` → 「skips a malformed-payload」；`H5-limit-1000` → 「caps the list」；`H6-del-route-registration` → HTTP 那发（404）。
- `K1-comment-control` 存活：它只加一行注释，若它被杀说明判据在看字节而不是看行为。

锚点唯一性有两处不能凭印象：`payload.docId === state.selectedDocument &&` 在 `handleSseFrame` 里命中 **2** 次（`DocumentChanged` 分支同款），A3 的锚点必须带满三行条件；`ORDER BY e.id DESC` 命中 **2** 次（代码 + 一句注释），H1 锚在带引号那半句上。两处都是预热阶段 `uniqueness != 1` 直接拒跑抓出来的。

## 8. 反面与盲区（不装判得了）

- **不判「谁该看到访问记录」**：本期与文档其余元信息同权限（能打开抽屉就能看这块面板），tier 收窄归权限面自己那一格。
- **不判访问记录的分页**：上限固定 100 行取最新，没有「更早的」入口——这是刻意留白（访问历史是「最近谁碰过」，不是可翻页的账本），要做翻页得先决定游标按 `id` 还是按时间。
- **不判 op 的闭集**：`DOC_ACCESS_LABELS` 只有 `opened`/`exported` 两枚，写侧将来加第三种 op 时会落到「原样回显英文」——那是可见的降级，不是静默错，故不立守卫。
- **⑤ 白名单那格刻意空**（§2 末），e2e 因此不覆盖「非文档路由时这帧被忽略」：在没有第二观察渠道（比如 toast 证人）的情况下，路由守卫那一侧没有任何外部可见效果，判它是伪覆盖。
- **e2e 的第⑤根线只在「同一条 SSE 连接上」成立**：它依赖 SSE 按 seq 有序派发这一实现性质。若将来派发变成并发/乱序，这一判据要换成显式 ack。

## 9. 什么时候会红

1. `handleSseFrame` 里那行 kind 比较被删 ⇒ 0103 名单那半红（`DocumentAccessed` 回到零读位置）+ e2e ③⑤ 红。
2. 越界重灌的守卫被放宽 ⇒ e2e ⑤b 计数从 2 变 3。
3. 读访问记录的路径被塞进一次审计写 ⇒ HTTP 那发的「审计行数不变」红。
4. `LIST_ACCESS_SQL` 的 `WHERE`/`ORDER BY`/`LIMIT` 任一根漂移 ⇒ hub 那 7 发按各自那一格红。
5. 事件表进千万行量级或这块面板读实测 > 100 ms ⇒ §5 的重开条件成立，回到「建索引」那一侧，并连带处理表达式逐字一致的纪律。

## 10. 实跑读数（在最终字节上跑）

- **vitest 全量**（`--exclude test/e2e/**`）：**226 文件 / 4639 passed / 6 skipped / 0 失败**。本条新增面：hub service 7 发 + hub HTTP 1 发 + 摘格守卫 24 → 25 发。
- **e2e 全量**：**80 passed**（exit 0），与 `test(` 声明数复算一致：HEAD 树 `test/e2e/` 下 13 个条目里 12 个 `.spec.ts`、声明 79；工作树 13 个 `.spec.ts`、声明 80。多出来的那个条目 `o13-dev-child.ts` 是子进程夹具、不含声明，别把它算进 spec 文件数。
- **tsc**：`tsconfig.test.json --noEmit` 与 `tsc -b` 双 exit 0。**biome**：0 error（新增的 e2e 那一发初次是 `format` 类目，按纪律 `--format --write` 修代码、没登记基线）；改动四文件里唯一那条 warning 是 group.js 里 `budgetPauseToast` 的未用参数，HEAD 同函数同一处早就有，不是本轮引入。
- **verify**：SUCCESS；**check-gate**：exit 0、「判不了或不符的项：0」。**变异机**：12 臂 KILLED 11 / 对照存活 1 / 剪了没红 0，`ROLLBACK OK`、`EXIT 0`（与 §7 同一次形状，最终字节上复跑一遍）。
- **别当成做到了**：访问记录这块面板的权限与文档其余元信息同档（§8 首条），分页与 op 闭集也刻意留白；`idx_events_target` 的「不建」只在①那三档夹具的口径下成立——它量的是「单份文档的访问集中在表头或表尾」，没有模拟「几十份文档的访问交织成一层薄雾」那种分布，真出现那种分布时读侧的常数会变，而重开条件里那条 > 100 ms 实测正是为这种情况留的口子。
