# 0122 `GET /tasks` 不携带权威水位线 ⇒ 补洞（gap 恢复）永远补不上

> 台账坐标一律自由形态（不写 `文件:行号`），因为 `docs/` 下这种写法会被 `test/arch/doc-refs.test.ts`
> 采成快照引用，而引用一旦钉上就跟着源码搬行号搬出假坐标。

## 1. 缺陷的形状

SSE 事件流有三条路送「快照」给前端：首连的 `begin()`、断线重连的 `resume`（这两条走
`sse.ts`，快照帧**带 `as_of_seq`**），以及 **gap / 不合法帧触发的那条路** —— 它不走 SSE，
走 REST `GET /tasks` 全量重拉（`app.js` 的 `resnapshot()`）。

问题就在第三条路：`GET /tasks` 直到本轮**不返回任何水位线**。`resnapshot()` 于是拿客户端自己
的 `proj.cursor` 当 `as_of_seq` 补进快照 —— 但这个 cursor 在 `markGap` 之后**停在洞的左沿**
（`applyEvent` 的 gap 分支：link=stale、cursor **不前进**）。`applySnapshot` 的
`cursor: Math.max(p.cursor, snap.asOfSeq)` 拿「洞左沿」和「洞左沿」取最大，结果还是洞左沿
⇒ 下一帧无论带来什么都会被判成 gap ⇒ 又去重拉 ⇒ **永久重拉循环**，直到整页刷新（刷新是
首连路径，`begin()` 重新取游标才把循环打破）。

触发不需要真的丢事件：环形缓冲 512 条吐掉一段（`degraded` 帧）、或一枚不合法帧，都会走进
这条死循环。界面上挂「补洞中（连续出洞 N 次）」反复刷新，看起来像网络抖动，实际是协议缺口。

## 2. 为什么修在 REST 那格而不是把 `asOfSeq` 从 `proj.cursor` 抠出来

`applySnapshot` 的第一参数就带 `p.asOfSeq`，所以「快照别覆盖旧游标」本来就有半条路
（`asOfSeq` 取 max 不倒退）。错的是 `resnapshot()` 把**客户端手头的旧值**当服务端水位线递过去
—— 它没有第二个来源。想让「洞」被补上，补的快照必须声明【这份数据覆盖到了哪一帧】，而这个
数只有发快照的那一侧（hub）知道。

所以修法分两脚：
- **hub**：`GET /tasks` 返回 `as_of_seq = deps.bus.latestSeq()`，且在**读表之前**取，跟
  `sse.ts` 文件头那条排序不变式同一句 —— 少报无害（消费端会补拉），多报 = 声称覆盖了尚未
  应用到快照的帧 = 丢数据。同步处理器里「读前 / 读后」等价（没有并发插入），这条不变式的
  承重格在 sse.ts；REST 侧只保证「这个数从总线来、不是从任务表来」。
- **app.js**：`resnapshot()` 改读 `data.as_of_seq`，配 `Number.isInteger + >= 0` 守卫；
  非法值（缺失 / NaN / 负数 / 小数）时**宁可【不补洞】也【不】拿本地值顶替**——顶替就是
  回到那条死循环；挂一枚可见红 pill「水位线缺失」+ `return`（feedSay 在非法分支与
  applySnapshot 之间，保证非法值永远不会进 `Math.max` 毒化整个游标）。

## 3. 为什么不加一个 `taskListResponseSchema`

考虑过把 `as_of_seq` 收进一个契约响应 schema，否掉，两个理由：

1. **read-side-view-schema 守卫看不见 web 消费端**。那把守卫的消费侧语料只有
   `packages/hub/src`，而 `as_of_seq` 的唯一应用方是 `packages/web`。给它建契约 schema =
   造一枚「声明了但任何 hub 读路径都不解析」的视图，落在守卫的**假红名单**里，
   还得专门登记一条「web-only」豁免 —— 为一把 web 看不见的尺子养一条有害的名单。
2. **handler 侧解析是「只会绿的尺子」**。把 schema 挂在 `listTasks` 返回体上 safeParse，
   是拿一个"必过"的解析当判据 —— 这正是 0102 台账反复点名的那类死判据（
   `dispatchRuleListResponseSchema` / `approvalDetailResponseSchema` 的 reason 原话）。

因此本轮不建契约 schema，承重交给两把真判据：契约测试（hub 真的在响应里放 `as_of_seq`）
＋ app.js 源扫描（resnapshot 真的读它、真的带守卫）。契约缺口的本质是「web 读不到」，
守「web 读得到」靠源扫描更直接。

## 4. 判据

三座证人，八发：

- `contract.test.ts` 两发：① `GET /tasks` 的 `as_of_seq` 等于已发布的最高 seq（3）；
  ② 不受任务表内容影响（发布 2 条时 = latestSeq 2，非行数 1 —— 专门钉「把水位线错写成
  readTasks 行数」的反面）。
- `hub-projection.test.ts` 两发：③ 用服务端 `as_of_seq` 补的快照 ⇒ 游标越过洞 ⇒ 下一帧
  `applied`（不再 gap）；④ 用客户端旧 cursor 补的快照 ⇒ 游标永远停在洞左沿 ⇒ 下一帧仍 gap
  （现状回放）。这两发属于**行为层**，数量投影函数本身；它们是稳态 oracle，修之前就绿
  （红色的位置在调用侧，不在函数里）。
- `resnapshot-watermark.test.ts` 四发：⑤ 读了 `data?.as_of_seq`；⑥ applySnapshot 的参数里
  **没有** `proj.cursor`；⑦ 非法水位线走「数一下 + 不补洞」分支：`Number.isInteger` /
  `asOfSeq < 0` / 守卫与 applySnapshot 之间有 `return` / 报错是看得见的 feedSay；⑧ 自证：
  拿「旧接线（自报 proj.cursor）」当样本喂同一套判据 ⇒ 必红（判据不是空转）。

## 5. 变异机：7 承重杀 + 3 对照存活的逐臂归因

`.workbuddy/round446-resnapshot-watermark-mutations.mjs`，逐臂抹字节、三套件同跑、
判定只看退出码、逐字节回滚并自证还原。归因表（红用例名是逐发解析的，不是推的）：

| 臂 | 抹什么 | 谁红 |
| --- | --- | --- |
| A1 | hub 水位线换成 readTasks 行数 | ①②（get /tasks 两发，expected 3/2 vs 1） |
| A2 | 剪掉 `as_of_seq` 那一行 | ①②（undefined vs 3/2） |
| A3(对照) | 取水位线时机挪到读表后 | **存活（预期）**：同步处理器里两条等价，排序不变式承重在 sse.ts 那格 |
| A4 | app.js 改回 `proj.cursor` | ⑤⑦（源扫描；行为层③④依旧绿 —— 函数层无感知） |
| A5 | 丢 `asOfSeq < 0` 半判 | ⑦（缺 asOfSeq < 0） |
| A6 | 整个守卫块剪掉 | ⑤⑦（NaN 直进 applySnapshot） |
| A7 | 只剪 feedSay 红 pill | ⑦（报错变无声） |
| C1(对照) | 改 asOfMs 的取值 | 存活（预期）：没有证人读它 |
| C2(对照) | 改红 pill 文案一个字 | 存活（预期）：源扫描钉结构不钉文案 |

A3 是「声明存活」而不是漏杀：它动的是同步处理器里不可观测的等价重排，把「读前取」的不变式
写死在这一格反而不诚实 —— 承重的是 sse.ts 那条（0121 §4 同一立场：别为不可达形状立尺子）。
A4 之后 ⑤⑦ 红而 ③④ 绿，恰好证明行为层 oracle 的数量面在调用侧，不在函数里。

## 6. 工具教训（两条）

- **MVP 判据的第一版正则对不上自己落地的形状**：写好 `asOfSeq: data.as_of_seq` 的断言，
  落地时用了 `const asOfSeq = data?.as_of_seq` + 简写 `asOfSeq,`（可选链 + 属性简写）。
  源扫描判据必须钉「代码实际怎么写」，别钉「计划里怎么写」—— 落地的接线才是判据的输入，
  计划里的句子不是。
- **「报错要看得见」也要一起钉**：最初守卫只盯「不补洞」的 `return`，A7（剪 feedSay 留
  return）会存活 —— 静默的不补洞 = 症状又变成「任务不见了」没线索。给守卫加
  `expect(body).toMatch(/feedSay\(/)` 之后 A7 才被杀。判定要覆盖【缺陷的全部可观测面】，
  不是只覆盖判据里写得顺的那面。

## 7. 已登记未做

- `GET /org` 的组织侧补洞（`resnapshot()` 注释提到两条路，本轮只修了任务侧 —— 组织侧的快照
  不带 `as_of_seq` 与否待查，若同样缺则同一死循环在角色视图重演）。**round448 复查：关闭。
  组织页（`renderOrg` 及其角色清单变体）是纯拉取视图** —— 进入或点「刷新」时直接
  `GET /org`，不消费 SSE 帧、不持游标、无增量应用；全局投影只有 tasks/inbox，
  `onChange` 订阅只有游标文本与连接灯；「组织变更不广播 → 跳号 → gap」的 stale 处置
  按 0012 §9 + 0040 §6.5 定案为「重拉 `/tasks` + 组织页自身刷新」，没有第二条增量链路。
  死循环三件套（增量投影 + 洞左沿游标 + 本地值顶水位线）在组织侧缺前两件，无法成立。
- SSE 出口的帧校验（0121 登记同一条，依旧未做：要先答「环里已有坏帧怎么办」）。
  **round447（0123）已做**：出口逐帧校验，坏帧不发、seq 照常前进、告警可见。
