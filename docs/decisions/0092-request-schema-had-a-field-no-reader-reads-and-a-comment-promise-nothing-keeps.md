# 0092 · 请求 schema 里躺着一枚全仓零读者的键：注释承诺的幂等机制，实现里从来没有过

## 1. 一句话

`approvalDecisionRequestSchema`（`packages/contracts/src/api.ts:426`）带一个可选字段 `idempotency_key`，注释写着「幂等凭据：同一次点击重发两次不该产生两条决策（见 approvalOutcome）」—— 而读者轴扫描实测它是 44 个请求 schema / 151 个字段里**唯一全仓零读者**的一个：`approvalOutcome`（`packages/contracts/src/api.ts:1095`）只读 `exists / alreadyDecided / taskId / approvalId / request.resume / request.note`，决策路由（`packages/hub/src/http/app.ts:1303`）解析完就把整包交出去，没有任何一行代码碰过这个键。真正的去重是**结构性的**：状态闸门（已决策 ⇒ replayed）+ 带 `WHERE status = 'pending'` 的条件 UPDATE（抢输 ⇒ replayed），与「同一次点击」的键毫无关系。修复 = 删掉那两行死字节，而不是给假主张上户口（0067① 先例）。

## 2. 复算：这一格是怎么被指出来的

0090 关掉响应侧轴后，round412 换请求侧轴：从 contracts 的 44 个请求 schema 提取 151 个字段，对照三端（web / desktop / mobile e2e）实际发送的体 —— 得 20 条「界面从未发送」。第一版结论差点直接照抄这张表：20 条里有 19 条是**合法的**（服务端自填、引擎内部装配、刻意省略语义，逐条见 §8）。真正把这一格钉出来的换成了**读者轴**：对每个字段名在 `packages/hub/src` + `packages/web/public` + `packages/desktop/src` 全量计数，并先跑**正控制组**（0068「零命中必须先过控制组」）—— `idea` 命中 62、`note` 命中 312、读者面 153 个文件，控制绿了才认零命中。结果全场只有一条零读者：`approvalDecisionRequestSchema` 的 `idempotency_key`。它的特殊在注释：别的未发送字段是「预留能力」，这一条的注释在**主张一个已存在的机制**，还点名了一个不读它的函数 —— 与 app.ts 自己点名过的失败形状「注释承诺了实现没有的性质」同族。

## 3. 病因：死字段贵的那一半是注释

- 字节本身只贵两行 `.optional()`；贵的是注释把「点两次不会生成两条决策」的因果记到了键头上。下一个人要么在客户端实现发键（键没人读，白做），要么更糟 —— 拿注释当依据去**删**结构性去重（那才是真回归）。
- 结构性去重有两道，键一道都不占：其一是决策前读卡片状态，已决策直接 `replayed: true` 且不写第二条审计；其二是 `recordDecision` 的条件 UPDATE 返回 applied 位，并发抢输的那一路 `replayed: !applied` 且**不恢复图**。两道都在服务端、都与请求体里多一个键无关。
- 「幂等」这个词在仓内还有另一处合法住户：harness gateway 的 `settleKey` 机制（与审批决策无关的结算去重）。扫描按标识符计数时它是 `idempotencyKey`（驼峰），与 snake_case 的契约键天然分家 —— 别名形态恰好避免了两个域互相污染计数。

## 4. 落地：删两行，外加一次行为清点

- **落地**：schema 里删注释行 + 字段行共 2 行（`packages/contracts/src/api.ts` 1262 → 1260 行），`.strict()` 与 `superRefine` 一字未动。
- **行为清点（`.strict()` 把删除变成行为变更）**：schema 是 strict 的，所以删除键**不是**「多余键继续被静默剥离」而是「带该键的请求从 200 变 422」。删除前逐端清点发方：web `decide()` 发 `{resume}` 或 `{resume, note}`（`packages/web/public/app.js:1837` 是拼体处）、桌面 `hub:decideApproval` 同形（`packages/desktop/src/main/channels.ts:211`）、mobile e2e 发 `{resume: "approve"}`，全仓 grep `idempotency` 在 hub 测试与 e2e 面 0 命中 —— 没有任何发方带过这个键，422 只会落在「本来就在发一个没人读的键」的假想客户端上。
- 台账面同步核查：docs/ 里所有「幂等」主张（0004/0005/0010/0026/0028）讲的都是迁移版本表、事件写入、审批认领与通道动作 —— 没有一条依赖请求体里有这个键，删完 0 篇变脏。

## 5. 判据：三发，钉「谁读它」而不是钉「它能用」

describe 在 `packages/hub/test/http/contract.test.ts:1427`（`packages/hub/test/http/contract.test.ts:1428` / `packages/hub/test/http/contract.test.ts:1435` / `packages/hub/test/http/contract.test.ts:1455`）：

| 发 | 判据 | 在 HEAD 字节上 |
| --- | --- | --- |
| ① 字段名单 | `Object.keys(schema.shape)` 严格等于 `["resume", "note"]` —— 加字段的人必须同时给出读者，否则这里红 | 红（多一枚 `idempotency_key`） |
| ② strict 反例 | 带 `idempotency_key` 的决策请求 ⇒ 422 且 `recordDecision` 0 次；「静默剥离」正是这条的失败形状 | 红（HEAD 上 200，键被吞） |
| ③ 发方回归 | 三端真实在发的 `{resume}` 与 `{resume, note}` 两种体照常 200、各记一次决策 | 绿（两侧都绿 —— 收紧不发方的护栏线） |

## 6. 变异机：3 发逐线点名，先交了一张假空表

对 `packages/contracts/src/api.ts` 抹真字节、每发单跑 contract.test.ts、finally 字节级回滚（实测「回滚校验：字节级一致 = true」）：

| 发 | 变异 | 打死 |
| --- | --- | --- |
| S1 | 把那两行原样请回来 | ①② —— 名单与 422 各红各的 |
| S2 | 只摘决策 schema 的 `.strict()` | ② —— strict 这根线有自己的那次动作，不靠 S1 代打 |
| S3 | 死字段以【必填】姿态回来 | ①②③ 全死，连同既有 decide 全家 12 发 —— ③ 的证人就是它自己那两次 422 |

⚠ 第一趟归因表是**全空**的（「S1 打死 2 发却报归因：无」）：归因解析器没剥 ANSI，FAIL 行一条都没匹配上 —— 计数行读对了、线名全读丢。假阴性藏在归因表这种「有形式没内容」的输出里比藏在计数里难发现得多，因为表看起来是跑完了。**归因表全空时先杀解析器，别信变异机。**
⚠ 变异插点一开始写错：字段行必须插进 `.object({ })` 的闭合括号**之前**，插到 `.strict()` 之后是语法错 —— 一发语法错会同时打死全部三根线，归因表整张作废（round400「语法错一发杀三线」的形状，这次在写表时被插点顺序本身触到）。

## 7. 红探针与坐标

红探针两发的终值（在 HEAD 的 contracts 字节 + 最终测试字节上跑）：① `expected [ 'resume', 'note', 'idempotency_key' ] to strictly equal [ 'resume', 'note' ]`；② `expected 200 to be 422`。删除后同一条命令 55/55 全绿（contract.test.ts 全体）。坐标说明：本轮对测试文件是**纯尾追**（EOF 前加一个 describe）+ import 一行（全体后移 1 行），对 contracts 是中段删 2 行 —— api.ts 既有 SNAP 键在 41/159/275，全部在删除点（428–429）之上，不受推移；重钉按老规矩只认 HEAD 面旧坐标。

## 8. 记下来但没动的

- 请求侧轴其余 19 条「界面从未发送」逐条 triage 后**都不删**：`binding`/`bindingVerify` 的 `platform`+`external_user_id` 是桌面专用写通道（0069 花名册【判断】格）；dispatch-rules 两条写端点的 `keyword`/`target_role_id` 属 CEO 排期（【排期】格）；`executorRun` 的 8 个字段是引擎内部装配的请求体（UI 根本不调那条路由）；`markRead` 的 `last_seq_in_conv` 是刻意省略＝读到最新语义；`createRhythmEvent.digest_doc_id` 由服务端/自动化填；`createTask.parent_id` 界面不发是因为拆分接口在服务端建子任务链 —— 它是未落地的能力候选，不是假主张。
- ⚠ 本轮差点写进判据的一条废线：「旧客户端带该键仍 200（strip 兼容）」。它是**没先读 schema 修饰符就写下的判据** —— `.strict()` 在场，删除后带键请求是 422，这条的极性写反了。**写判据前先把被测对象的修饰符读完**（strict/loose/passthrough 会翻转同一动作的预期）。
- `idempotency_key` 的「能力」如果真要落地（多端重试语义），正确形状是客户端生成键 + 服务端按键落库判重，届时字段名单这一发会要求新字段连同读者一起进来 —— 那正是钉名单的用途。

## 9. 实跑读数

⚠ 落 INDEX 摘要那条自己先红了 C7：摘要里写了「本轮一条差点入册的…」，而 C7 的判据范围恰好是 `docs/INDEX.md` 本身 —— 入口是承诺给仓库读的面，「本轮」在那里没有可解析的指称。其余文档的轮次词只报数不判红（那是作者的第一人称时间锚点）。修法是把入口措辞换成轮次绝对指称（用条目自己的编号「0092 落判据时」），别的文档不动。全量门禁跑出来的自造红，改完 check-gate 复零。

全量读数（C7 修完之后在最终字节上重跑，INDEX 被 check-gate 与 verify 都读、门禁绿后再改它即作废判据）：

- vitest 全量：206 文件全绿，4265 passed | 6 skipped（0091 基线 4262 + 本条判据 3 发）；contract 单文件 55/55。
- e2e 全量：76 passed（exit 0）＝ `test/e2e` 面 `test(` 声明数 76，基线自算、本轮 e2e 面零改动。
- check-gate：exit 0、FAIL 0（C7 对 `docs/INDEX.md` 报 0 处轮次相对指称）；verify：SUCCESS，豁免 50 / 腐烂 0 / 采集面 760 token、719 文件（+1 是本台账）、分项和 760＝token 760、提交引用 511 条。
- lint：HEAD 临时 worktree 对照，两侧 biome 逐规则多重集一致（各 115 warnings）＝净新增 0。
- 读者轴在最终字节上复跑：44 schema / 150 字段引用 / 全仓零读者字段 0 条 —— 轴对自身闭合。
