# 0111 · 同一个枚举被写了两次（DDL 的 `CHECK (col IN (…))` 与代码的 `as const` 词表），此前没有任何守卫把它们放在一起比

## 1. 一句话

`CHECK (col IN ('a','b'))` 是【库】承认的取值范围，`export const X = ["a","b"] as const` 是【代码】承认的取值范围。同一件事在仓里被写了 24 次，两侧今天都是绿的：把 `packages/hub/resources/migrations/` 全部迁移跑完之后落进 `sqlite_master` 的**每一条枚举域**（`test/arch/ddl-check-domain.ts:166` 从 schema 读，不扫 `.sql` 文本），都必须在 `packages/contracts/src` 或 `packages/hub/src` 里找到一枚**导出的、显式 `as const` 的、字符串元素与域内取值集合相等**的词表（取材根 `test/arch/ddl-check-domain.ts:46`，配对判据 `test/arch/ddl-check-domain.ts:303`）。

方向要说清，别和已收口的族读成同一张：

- **0104 ddl-table** 管【迁移建的表 → 有没有活查询路径读写它】；
- **0105 sql-const-orphan** 管【`*_SQL` 名字 → 有没有被引用】；
- **0110 sql-schema-prepare** 管【`*_SQL` 的字面量内容 → 当前真 schema】——但它 prepare 的是 **SELECT/INSERT 那一侧**，`prepare()` 根本不解析建表 DDL 里的 CHECK，枚举域这一格 0110 全程无感；
- **本条**管【DDL 的 CHECK 取值域 ⟺ 代码的 `as const` 词表】：两侧都是「已声明 ⟺ 有落点」的失守，方向相反，一次判完。

失守形状有两种，都比 500 更安静：

- 迁移往 CHECK 里加第 N 种取值而 contracts 的白名单没跟上 ⇒ 服务层按白名单校验永远不放行新值，新枚举**看起来存在、实际写不进去**（没有任何一条报错，只有那一档永远选不上）；
- 词表加了值而 CHECK 没加 ⇒ 校验通过、INSERT 当场 `CHECK constraint failed`。

今天的真实读数：**164 个 .ts 文件采到 84 条 `as const` 串词表；终态 schema 里 24 枚枚举域 = 23 枚串域 + 1 枚非串域；23 枚串域全部有词表逐字相等（幽灵 0）、0 枚域内重复取值、配对到的词表恰 20 枚、词表常量名 0 重名；唯一那枚非串域 `cos_dispatch_rules.enabled`（`0, 1`）进点名 roster `test/arch/ddl-check-domain.ts:103`。修复 = 零生产改动** + 新守卫 `test/arch/ddl-check-domain.ts`（域正则 `test/arch/ddl-check-domain.ts:58`、词表名口径 `test/arch/ddl-check-domain.ts:52`、集合键 `test/arch/ddl-check-domain.ts:128`、域解析 `test/arch/ddl-check-domain.ts:133`、词表解析 `test/arch/ddl-check-domain.ts:179`、采集 `test/arch/ddl-check-domain.ts:236`、oracle 转口 `test/arch/ddl-check-domain.ts:380`）。

## 2. 复算：这一格是怎么被指出的

round431 侦察用 `.workbuddy/round431-recon-check-enum.mjs` 一把跑完两侧取材 + 配对，再落两支探针（`.workbuddy/round431-probe-schema.ts`、`round431-probe-lexicon.ts`）复核分歧。triage 掉三个真分歧，每一个都改变了判据形状：

- **口径必须取【迁移跑完之后的库】，不能扫 `.sql` 文本**（本轮最贵的一个读数）。同一列的枚举域会被后续迁移整表重建换掉：`conversations.kind` 在 `packages/hub/resources/migrations/0015_conversations.sql:31` 建、又在 `packages/hub/resources/migrations/0028_boss_private_conversations.sql:22` 那份 `conversations_new` 重建里整表换掉。扫文本会同时数到旧的那条：**同一把正则扫 `.sql` 数到 27 枚（14 个列名，其中 `kind` 出现 10 次），读 `sqlite_master` 只数到 24 枚**（0030 那份重建中间表 `roles_new` 的三条 CHECK 也数进来，终态 schema 里只有换名后那一枚）。判据把这件事钉成正反两发（`test/arch/ddl-check-domain.test.ts:139`）：文本 27 + 其中 `('group','private')` 那一对命中 2 次 + 终态 schema 里 `conversations.kind` 恰 1 枚。反过来若只扫文本，守卫承诺的就是「历史上曾经存在过的每一条域」，而那是另一件事。
- **配对按【值集合逐字相等】，不按名字对齐**。DDL 的 `members.status` 由 `packages/contracts/src/group.ts:10` 的 `GROUP_STATUSES` 命中（域在 `packages/hub/resources/migrations/0013_members.sql:43`）是刻意的：同词表跨列复用是既有设计（`members.status` 与 `groups.status` 同一组词表），「列名 ⟺ 常量名」的对应关系机器判不了，而值集合相等才是那句承诺本身。集合键在 `test/arch/ddl-check-domain.ts:128`：排序后拼接 ⇒ 声明顺序不参与判定（⑤ 段专有一发拿反序词表钉这根线，真树顺序恰好一致、测不到它）。
- **反面（词表存在但没有对应 DDL 域）不判红**。contracts 里有一大批纯接口层词表（搜索面、导出格式…）本来就不落库，判它等于把对账变成一份需要维护的清单。这条取舍写进守卫模块头注释，是范围声明而不是漏判。

另外两处由**合成夹具**才暴露的假设（真树恰好都不触发，所以必须自己造）：

- 「纯串域」的谓词最初写成 `raw === quoted.map(…).join(", ")`，那等于把「逗号后必有一个空格」这种**排版习惯**当成语义 ⇒ `IN ('a','b')` 会被误判成非串域。真迁移恰好全带空格，只有夹具里的 `('alpha','beta')` 撞出来。改成「引号之外只剩分隔符」（`test/arch/ddl-check-domain.ts:133`），`raw` 本身仍保留逐字节原文（roster 的逐字比吃它）。
- 引号里混进裸字面量的 `IN ('x', 1)` 不是「全是串」⇒ 落非串域；`CHECK (length(trim(x)) > 0)` 这种没有 `IN` 的根本不算域。四种形状（纯串 / 非串 / 多行折行 / 域内重复）各有一发断言，各自有变异机那一发（见 §6 的 G1–G3）。

## 3. 病因：枚举被写了两遍，中间没有任何一环会报错

- 取值域住在 `.sql` 的 CHECK 里，白名单住在 `.ts` 的 `as const` 里，中间**没有编译期联系**。词表那侧的类型是字符串字面量联合，`tsc` 只保证「代码里传的值在这个联合里」；库那侧 SQLite 不预校验任何历史 DDL。两边各自自洽，加一枚取值的人只可能同时改到两处中的一处。
- 两个方向的后果**都不在改动者面前出现**：CHECK 加值 ⇒ 服务层白名单挡住，写不进去，没有任何报错；词表加值 ⇒ 校验一路放行，`INSERT` 当场 `CHECK constraint failed`，栈里离病因隔了 schema 那一层。
- 「加一枚值」是最高频的改动之一。`packages/hub/resources/migrations/0019_plugins.sql:24` 的 `('mcp', 'builtin')` 与 `packages/contracts/src/charter.ts:22` 的 `MODEL_TIERS` 今天咬得死死的，靠的是有人每次手工改两处——这正是那条「记得去改另一处」的规矩要消灭的东西。

## 4. 落地：零生产改动，外加守卫与判据

- **修复**：无（今天 23 枚串域全部配得上、0 幽灵、0 域内重复，无缺口可修；守卫只登记两侧的咬合关系，不擅动生产代码）。
- **守卫**：新增 `test/arch/ddl-check-domain.ts`（域正则 + sqlite_master 采集 + TS 解析器词表采集 + roster + 主判据）与 `test/arch/ddl-check-domain.test.ts`（五段 30 发，真实树主判据那发在 `test/arch/ddl-check-domain.test.ts:135`、真实树读数的入口在 `test/arch/ddl-check-domain.test.ts:53`）。
- **oracle 直接转口 0110，不另起第二套建库口径**：`test/arch/ddl-check-domain.ts:380` 只是 `test/arch/sql-schema-prepare.ts:184` 的转口导出。理由不是省事——建库口径如果有两份，0110 改了双源而本条没跟上时，本条会拿着一份缺表的 schema 判绿，而「缺表」恰是 0110 §2 记过的最贵的那个读数。
- **SQLite 边界**：守卫**不 import `node:sqlite`**（biome noRestrictedImports 把 `test/` 挡在界外）；判据 test 需要另开一份「不跑迁移」的空库来够到 0 域哨兵，走的仍是 hub 唯一入口 `packages/hub/src/db/driver.ts:30`。连接型 `OracleDb` 取 `ReturnType<typeof openDb>`，避免把 `node:sqlite` 引进 `test/`。
- **readdirSync 登记**：本普查的键是「哪个 `test/arch` 文件里出现了 `readdirSync`」，本轮**两个文件各登记一处**：守卫模块 `test/arch/production-deps.test.ts:388`（NEEDS——walk 在模块本体的 `listTsFiles`，根 = LEXICON_ROOTS，已按 WIRED 第一种接法用 `isRuntimeFixture` 排除探针），判据 test 在 `test/arch/production-deps.test.ts:407`（OUT_OF_SCOPE——它唯一的 walk 在「反向对照」那一发里，根是 `packages/hub/resources/migrations`，在 `hub/src` **之外**，探针天然住不到）。⚠ 只登记守卫模块会当场红：0110 那一轮只需登记模块，本轮 test 自己也 walk 了一次，按扩展名猜「`.ts` 登记、`.test.ts` 不用」这条捷径在这里不成立。

## 5. 判据：五段三十发，钉「两侧配平，且读数是读数」

`test/arch/ddl-check-domain.test.ts`（① 真实树读数锁 9 发、② 判据承重 8 发、③ 采集器端到端 + 反假绿 8 发、④ 取材口径自证 2 发、⑤ 配对口径自证 3 发，共 30 发）：

| 段 | 判据 | 在最终字节上 |
| --- | --- | --- |
| ①.1 | 取材面非空：164 个 contracts/hub 文件、84 条 `as const` 串词表 | 绿 |
| ①.2 | ⭐ 域数恰 23 = 串 22 + 非串 1（正则整体失灵会以「域数掉到 0」当场红） | 绿 |
| ①.3 | ⭐ 非串域恰 1 枚且是 `cos_dispatch_rules.enabled`，raw 逐字锁成 `0, 1` | 绿 |
| ①.4 | ⭐ 23 枚串域全部有词表逐字相等 ⇒ 幽灵 0 | 绿 |
| ①.5 | 串域 0 域内重复取值 | 绿 |
| ①.6 | ⭐ 配对到的词表恰 20 枚（20 个名字逐字点名，多一枚少一枚都红） | 绿 |
| ①.7 | 词表常量名 0 重名（重名 = 取材面混进副本） | 绿 |
| ①.8 | ⭐ 主判据在真实树上是空串（轴自身闭合） | 绿 |
| ①.9 | ⭐ 反向对照：同一把正则扫 `.sql` 文本 27 枚、其中 group/private 那对命中 2 次，终态 schema 里 `conversations.kind` 恰 1 枚 | 绿 |
| ②.1 | ⭐ 串域没有等值词表 ⇒ 红并点名到 `table.column` 与域内容 | 绿 |
| ②.2 | ⭐ 近乎配对但不相等 ⇒ 消息给出可行动差集（域多/词表多各点名） | 绿 |
| ②.3 | ⭐ 域内重复取值 ⇒ 红（词表恰好也重复时不许靠配对混过去） | 绿 |
| ②.4 | ⭐ 新出现的非串域未入 roster ⇒ 红并点名 | 绿 |
| ②.5 | ⭐ roster 项的 raw 与今天不符 ⇒ 红（豁免文本不许停在旧域内容上） | 绿 |
| ②.6 | ⭐ roster 项今天已不是非串域 ⇒ stale 红（豁免不许比现实活得久） | 绿 |
| ②.7 | ⭐ roster 理由为空 ⇒ 红（空理由 = 垃圾桶） | 绿 |
| ②.8 | 全绿合成对照：串域配得上 + 非串域按今天的 raw 入册带理由 ⇒ 空串（上面各支的红只由自己那格造成） | 绿 |
| ③.1 | ⭐ 四种形状各恰其位：纯串 / 非串 / 混排落非串 / 多行 raw 折成单行 / 域内重复，无 `IN` 的 CHECK 不算域 | 绿 |
| ③.2 | 注释里的 `as const` 不是词表（合成树恰 1 枚被采） | 绿 |
| ③.3 | 主判据在合成树上按点名发红（配得上的那格消声，其余四格各点名） | 绿 |
| ③.4 | 非串域按今天的 raw 入册后那一格消声、其余仍红 | 绿 |
| ③.5 | ⭐ 反假绿①：取材 0 文件 ⇒ 抛错不空跑 | 绿 |
| ③.6 | ⭐ 反假绿②：有文件但 0 条串词表 ⇒ 抛错（不把「没采到」读成「没漂」） | 绿 |
| ③.7 | ⭐ 反假绿③：oracle 里 0 条 CHECK IN 域 ⇒ 抛错（建库没跑起来不是库干净） | 绿 |
| ③.8 | 运行期夹具探针（isRuntimeFixture）不计入取材面 | 绿 |
| ④.1 | ⭐ 七种「看着像词表」的形状全不计（未 export、非 `as const`、小写名、元素含非字面量、空数组、注释、属性位）⇒ 恰 1 枚被采 | 绿 |
| ④.2 | `.ts` 里写的 CHECK 文本不进域面：域数与真实树同一读数（域面只认 sqlite_master） | 绿 |
| ⑤.1 | ⭐ 顺序无关：反序词表照样配对 | 绿 |
| ⑤.2 | ⭐ 成员集合相等才算：多一枚少一枚都不配对 | 绿 |
| ⑤.3 | 跨名字复用是被承认的设计：`members.status` 由 `GROUP_STATUSES` 命中 | 绿 |

三条反假绿哨兵（③.5/③.6/③.7）与 0110 同一族：**「没跑出来的 0」和「跑完的 0」在终端上长得一模一样**，所以采集器在 0 文件、0 条词表、0 条域时**抛**，不返回「干净」。判据 test 另锁读数（24 = 23 + 1、20 枚配对、幽灵 0），正则整体失灵会以「域数掉到 0」当场红，而不是悄悄判成全绿。

## 6. 变异机：24 发逐线点名 + 1 控制组，生产面与守卫面各抹各的
（变异机那 24 发跑在 0111 当时的 23 枚域 / 19 枚配对读数上；0030 整表重建之后域数 24、配对 20，变异机本身没新增臂——读数锁那几发随真实树一起变了数，臂与归因结构不变。）

`.workbuddy/round431-wire-mutations.mjs`：每发真抹字节、单跑守卫测试（30 发）、按**内存 SHA 快照**自回滚并逐发核对还原一致（不碰 git——守卫两个文件本轮还没提交，`git checkout --` 会把新文件整个抹掉）。剪线分两面：**P 组在真生产文件上制造断裂**（证明判据吃的是当前树的真 schema 与真词表），**G 组剪守卫自己的线**（证明每格失守有它自己的那次红）。完整输出存 `.workbuddy/round431-mut-run.log`：

| 发 | 变异 | 实红在（逐发读归因表，不是只看总分） | 实测 |
| --- | --- | --- | --- |
| P1 | 迁移 0019 往 `plugins.kind` 的 CHECK 加第 3 枚值 | ①.4 ①.6 ①.8 | KILLED |
| P2 | contracts 往 `MODEL_TIERS` 加第 3 档（`packages/contracts/src/charter.ts:22`，CHECK 没跟上） | ①.4 ①.6 ①.8 | KILLED |
| P3 | 迁移 0019 给 `plugins.enabled` 加一条非串 CHECK | ①.2 ①.3 ①.8 ①.9 | KILLED |
| P4 | 迁移 0025 把 roster 项的域内容改成 `(0, 1, 2)`（`packages/hub/resources/migrations/0025_cos_dispatch_rules.sql:12`） | ①.3 ①.8 | KILLED |
| G1 | 串域分类只看「有没有引号」（混排域被当 strings） | ③.1 | KILLED |
| G2 | raw 不做空白折叠 | ③.1 | KILLED |
| G3 | 域内重复值不收集 | ③.1 | KILLED |
| G4 | 集合键不排序（配对退化成逐字比） | ②.8 ⑤.1 | KILLED |
| G5 | 词表不再要求 `export` | ①.1 ④.1 | KILLED |
| G6 | 词表不再要求显式 `as const` | ④.1 | KILLED |
| G7 | 词表名允许小写 | ④.1 | KILLED |
| G8 | 词表不再要求元素全字面量 | ④.1 | KILLED |
| G9 | 空数组词表也算数 | ④.1 | KILLED |
| G10 | `listTsFiles` 不再递归子目录 | ①.1 ①.4 ①.6 ①.8 | KILLED |
| G11 | 反假绿①（0 文件）失声 | ③.5 | KILLED |
| G12 | 反假绿②（0 条词表）失声 | ③.6 | KILLED |
| G13 | 反假绿③（0 条域）失声 | ③.7 | KILLED |
| G14 | 主判据恒返回空串（整体失声） | ②.1 ②.2 ②.3 ②.4 ②.5 ②.6 ②.7 ③.3 ③.4 ⑤.2 | KILLED |
| G15 | 域内重复判据删 | ②.3 | KILLED |
| G16 | 串域配对命中后放行删（每枚域都喊无配对） | ①.8 ②.8 ③.3 ⑤.1 | KILLED |
| G17 | roster stale 判据极性反转 | ①.8 ②.5 ②.6 ②.7 ②.8 ③.4 | KILLED |
| G18 | roster raw 逐字比删 | ②.5 | KILLED |
| G19 | 空理由判据删 | ②.7 | KILLED |
| G20 | `nearMissNote` 恒空 | ②.2 | KILLED |
| K1 | 只改守卫模块头注释一行（测试不读它） | 无 | SURVIVED（控制组如预期） |

逐发读归因表而不是只看总分，本轮有两处值得记下：**P1/P2 两个相反方向的变异打中的是三发同一组读数锁**（①.4 幽灵数、①.6 配对词表点名、①.8 空串）——这是设计：那三发是这条轴在真树上的全部承诺，任何一侧动一枚值都必须同时让它们变色；**G17 的实红面比预期宽**（预热只声明 ②.6 stale 那一发，实际极性一反转连 ①.8 与 ②.8 两发「应当为空串」的也一起红），归因表逐发核对过，不是变异把文件改崩。剪线 25 根后三份被剪的生产文件与守卫模块 SHA 快照回滚核对一致（`git status` 对生产文件全干净），终跑 30/30 全绿。

## 7. 红探针与坐标

红探针常驻判据里三枚：**①.9** 用同一把正则扫 `.sql` 文本必须数到 27（口径一旦从 schema 漂回文本，这发先红；0030 整表重建之后由 24 升到 27）；**③.1** 的 `mixed IN ('x', 1)` 必须落非串域、`multi` 的多行 raw 必须折成单行 `'x', 'y'`（真迁移恰好全写在一行、全是串，这两根线只有夹具能目击）；**③.7** 在一份不跑迁移的空库上必须抛错（否则「oracle 建库失败」会被读成「库很干净」）。三种改法各自当场红。

坐标说明：本轮**没改任何生产源文件**，只新增两个守卫文件 + 在 production-deps 登记两行。台账钉 25 枚：取材根 `test/arch/ddl-check-domain.ts:46`、词表名口径 `test/arch/ddl-check-domain.ts:52`、域正则 `test/arch/ddl-check-domain.ts:58`、非串域 roster `test/arch/ddl-check-domain.ts:103`、集合键 `test/arch/ddl-check-domain.ts:128`、域解析 `test/arch/ddl-check-domain.ts:133`、schema 采集 `test/arch/ddl-check-domain.ts:166`、词表解析 `test/arch/ddl-check-domain.ts:179`、采集入口 `test/arch/ddl-check-domain.ts:236`、主判据 `test/arch/ddl-check-domain.ts:303`、oracle 转口 `test/arch/ddl-check-domain.ts:380`、oracle 本体 `test/arch/sql-schema-prepare.ts:184`、SQLite 唯一入口 `packages/hub/src/db/driver.ts:30`、readdirSync 两处登记 `test/arch/production-deps.test.ts:388` 与 `test/arch/production-deps.test.ts:407`、真实树读数入口 `test/arch/ddl-check-domain.test.ts:53`、主判据那发 `test/arch/ddl-check-domain.test.ts:135`、反向对照那发 `test/arch/ddl-check-domain.test.ts:139`、被加值的 CHECK `packages/hub/resources/migrations/0019_plugins.sql:24`、roster 项的 CHECK `packages/hub/resources/migrations/0025_cos_dispatch_rules.sql:12`、同一域的新旧两份 `packages/hub/resources/migrations/0015_conversations.sql:31` 与 `packages/hub/resources/migrations/0028_boss_private_conversations.sql:22`、跨列复用的那枚词表 `packages/contracts/src/group.ts:10` 与其域 `packages/hub/resources/migrations/0013_members.sql:43`、被加档的词表 `packages/contracts/src/charter.ts:22`。INDEX.md 那条摘要引用其中 20 枚，INDEX 前缀键镜像这 20 枚；余下 5 枚（取材根、oracle 本体、SQLite 唯一入口、被加值的那枚 CHECK、被加档的那枚词表）只在台账里出现，摘要提到 oracle 与建库入口时**不写行号**——同键在对象里重复会被静默顶掉（biome noDuplicateObjectKeys 判 error），同键只钉一次。散文里的家族故事、变异机说明与 §2 的探针路径不带坐标、不进快照。

## 8. 记下来但没动的

- **只判「域 → 词表」，不判「词表 → 域」**：仓里 84 条词表只有 20 条落库，其余是纯接口层清单。反方向判红等于维护一份「哪些词表该落库」的名册，而名册本身会漂。这条范围声明写在守卫模块头注释里，§2 第 3 条记了理由。
- **非串域只能点名，不能配对**：`CHECK (enabled IN (0, 1))` 是 SQLite 无布尔列的编码，contracts 侧不存在「真/假」词表；给它建一枚假词表会让「配对成功」变成一个空洞的绿。roster 用 key + raw + 理由三条硬线兜住（未入册红、raw 漂红、空理由红、stale 红）。
- **值集合相等不判语义**：`('a','b')` 与另一枚值相同但含义不同的词表照样算配对。名字与语义的对应机器判不了（§2 第 2 条），判据尺子只承诺「库承认的取值集合 == 代码承认的取值集合」，不承诺「用的是同一份业务概念」。
- **CHECK 之外的约束不在射程**：`UNIQUE`、外键、`CHECK (length(…) > 0)` 这类没有 `IN` 的约束不进域面（③.1 有一发专门锁这条）。它们各自是另一条轴。
- **「已上线库里那份迁移文件被改写过」不判**：本条读的是当前树全部迁移跑完的终态，与 0110 §8 同一挂账——迁移不可变性是另一条轴，另立才判得住。
- **词表取材只到 contracts 与 hub**：`packages/web` 侧的清单不采（取材根 `test/arch/ddl-check-domain.ts:46` 就是这两个目录）。web 的展示映射不落库，且它由 `test/e2e/` 与 web 自己的守卫盯着；把三个目录并进来会让「域没词表」的红指向一个本不该落库的文件，那种红会把人教成去建假词表。
- **排版假设由夹具逼出来这一条，值得单记**：`pure` 谓词第一版把分隔符排版写死，真树 22 枚全绿、一发都没红——因为它那条假设**在真数据上恰好成立**。是 `('alpha','beta')` 这个自己写的夹具把它抓出来的。所以「真树上全绿」从来不等于「判据成立」，每根线要有它自己的那次动作（§6 的 G1–G3 就是这三根线各自的那次）。

## 9. 实跑读数

全量读数（在最终代码字节上跑；INDEX 被 check-gate 与 verify 都读，门禁绿后再改它即作废判据）：

- vitest 全量（`--exclude "test/e2e/**"`）：225 文件 4585 passed | 6 skipped；本条守卫 1 文件 30 发；守卫单文件 30/30。
- 轴自身复跑：164 个 .ts / 84 条 `as const` 串词表 / 23 枚域 = 22 串 + 1 非串 / 幽灵 0 / 域内重复 0 / 配对词表 19 枚 / roster 恰 1 枚 ⇒ `checkDdlCheckDomains` 返回空串。反向对照：`.sql` 文本 24 枚、终态 schema 23 枚、`conversations.kind` 终态恰 1 枚。**（以上是 0111 落轮当天的读数；0030 补上 `roles.category` 的 CHECK 之后真实树升到 24 枚域 = 23 串 + 1 非串、配对 20 枚、文本面 27 枚 —— 判据跟着真实树走，见 0120。）**
- e2e 全量：76 passed（exit 0），本轮 e2e 面零改动。
- lint：两个新文件与 hand-edit 的 production-deps 单文件 `biome check` 均 0 error；全树 0 error / 119 warning（warning 不进门禁，与上一轮同数）。首版在守卫模块里 import 了 test 才需要的 `openDb`，被 noUnusedImports 判出——按房规把 import 收进 test，而不是给守卫加豁免。
- 变异机：24 根真实线全杀 + 1 控制组如预期存活，三份被剪生产文件 SHA 与 `git status` 双证零残留。
- production-deps：本轮**两条登记**（守卫模块进 NEEDS、判据 test 进 OUT_OF_SCOPE，§4），8/8 绿；test-type-baseline 保持 0 类型错。
- **这一发真挡到了东西**：首版守卫读 `declarationList.modifiers` 拿 `export`——`VariableDeclarationList` 类型上没这个字段（TS2339），且实测 `export` 只挂在语句上、那份 spread 恒空。守卫自己的 30 发全绿照样带着它：AST 采集器少读一侧修饰符，配对结果一模一样，判据看不见。同批还有三发把 `CheckDomainFacts` 的字段名写成了局部构造的 `files`、一发把 `noUncheckedIndexedAccess` 下的 `roster[0]` 直接展开。这些全是 vitest 全量里的 test-type-baseline 报的，不是守卫报的——它挡的就是「守卫自己不承重」。修法：两侧修饰符都走 `ts.canHaveModifiers` 收窄后再取、局部构造改成 `CheckDomainFacts` 标注、`roster[0]` 先窄化再取 `key`。修完 25 根剪线复跑仍是 24 杀 + 控制组存活。
