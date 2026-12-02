# 0110 · `*_SQL` 常量里的 SQL 文本没在真 schema 上成立过（列被某次迁移改名 = 运行时首 500，静态面全程绿）

## 1. 一句话

0105 守「一份 `const X_SQL = …` 有没有生产路径引用它」——它配平的是**名字**；这一发补的是名字背后那个字符串**本身是否成立**：把 `packages/hub/src` 全部 `const *_SQL` 的字面量内容，在**真 schema**（`packages/hub/src/db/migrate.ts:198` 应用 `packages/hub/resources/migrations/` 全部迁移 + `packages/hub/src/checkpoint/schema.ts:11` 那两份 DDL）上逐条 `db.prepare()`。

方向要说清，别和已收口的族读成同一张：

- **0104 ddl-table** 管【迁移建的表 → 有没有活查询路径读写它】；
- **0105 sql-const-orphan** 管【`*_SQL` 名字 → 有没有被引用】；一条引用得干干净净、却 `SELECT` 了不存在的列的常量，在 0105 里是**绿的**；
- **本条**管【`*_SQL` 的字面量内容 → 当前真 schema】：表名、列名、别名、语法在 prepare 阶段全解析，却不执行、不需要数据。

失守形状是运行时首 500：迁移把某列改了名而某条查询没跟上，`db.prepare()` 在第一个真实请求里抛 `no such column`。这一格 tsc 管不着（值是字符串字面量，类型永远是 `string`），biome 管不着，SQLite 建库也不管（不预编译存量语句）。

今天的真实读数：**246 枚 `*_SQL` = 234 枚完全折叠逐字节 prepare + 8 枚骨架 prepare + 1 枚片段被子串覆盖 + 3 枚整发不可建模（恰 = roster），0 条 prepare 失败**。修复 = **零生产改动** + 新守卫 `test/arch/sql-schema-prepare.ts`（骨架占位符 `test/arch/sql-schema-prepare.ts:68`、语句首关键字式 `test/arch/sql-schema-prepare.ts:71`、字面量折叠器 `test/arch/sql-schema-prepare.ts:83` 的 `evaluate` 在 `test/arch/sql-schema-prepare.ts:100`、oracle 建库 `test/arch/sql-schema-prepare.ts:184`、采集+判定 `test/arch/sql-schema-prepare.ts:215`、不可建模名单 `test/arch/sql-schema-prepare.ts:330`、主判据 `test/arch/sql-schema-prepare.ts:355`）。

## 2. 复算：这一格是怎么被指出的

round430 侦察用 `.workbuddy/round430-scout-sql-oracle3.mjs` → `-oracle4.mjs` 两代探针做最终测量，途中 triage 掉两个真分歧：

- **oracle 必须双源建库**（本轮最贵的一个读数）。首版只跑 `migrate()` 时 `REPLAY_CHECKPOINTS_SQL` 报了一张【本该存在】的幽灵表：`checkpoints` / `writes` 按设计**不住在迁移目录**——`packages/hub/src/checkpoint/schema.ts` 文件头写明那份常量是唯一权威，Saver 构造时用 `IF NOT EXISTS` 兜底。把两份 DDL 并进 oracle 才是真 schema；漏了这一源，oracle 制造的是**假红**，而 oracle 的反面职责是不制造假红。判据把「两张表都在」与「只跑迁移时必报幽灵表」钉成正反两发，替这个非显然的建库形状承重。
- **折叠要分四种形状，不是「能折就折、不能折就跳」**。仓里 246 枚（复算跑守卫测试，别抄这句）分四族，全部建模：
  - **完全折叠 234 枚**：字符串字面量 / 无替换模板 / `+` 拼接 / 引用本文件内已折叠的模块常量（如 `SELECT ${VIEW_COLS} …`）——逐字节真 prepare；
  - **骨架折叠 8 枚**：拼进了运行期纯字符串工厂（`kindOf("e")`、`gaveUpSubquery(…)`、`NON_DECISION_KIND_SQL`）。不可求值子式换成 `?`（`test/arch/sql-schema-prepare.ts:68`）后 prepare **静态骨架**：表/列/关键字照判，工厂拼出的动态片段不在射程；
  - **片段 1 枚**：`packages/hub/src/conversations/service.ts:212` 的 `CONV_READ_CURSOR_SQL` 值不以语句关键字开头 ⇒ 判它折叠后的整值是某条已验证语句的逐字子串（父 `CONV_VIEW_COLS` 在 oracle 上 prepare 过，它就跟着过了）；
  - **整发不可建模 3 枚**：整个 initializer 是运行期调用（`packages/hub/src/replay/search.ts:226` 的 `ftsSearchSql(DEFAULT_SHAPE)` 与 `likeSearchSql(…)`、`packages/hub/src/memory/role-memory.ts:371` 的 map/join）⇒ 进点名 roster，逐条写理由。
- **roster 双向相等**：新出现的不可建模常量没入册 ⇒ 红；roster 里变得可静态折叠的名字没摘掉 ⇒ 红；理由为空 ⇒ 红。与 0105 / zero-producer 同一立场——豁免不许比现实活得久。
- **名字口径与 0105 逐字一致**：`test/arch/sql-const-orphan.ts:66` 的 `SQL_CONST_NAME` 是本守卫采集式的抄本来源，两把尺认同一批名字，才不会一边数 246 一边数 240。

折叠器本身的三次返工（探针级，教训记在 §8）：`${模块常量}` 的模板 span 要能查表折叠；模板尾串必须无条件拼接；左递归 `+` 链折叠时骨架前缀不能整块丢掉。每次返工都由**直接证据**（探针 dump 的差异行）定位，没有一次是靠解释收敛。

## 3. 病因：SQL 是字符串，schema 是迁移，两者之间没有一环会报错

- 查询文本住在 `.ts` 的字符串字面量里，schema 住在 `.sql` 迁移文件里，中间**没有任何编译期联系**。tsc 只看类型（`string` 就是 `string`），biome 只看格式，SQLite 建库时不预编译存量语句。
- 断裂发生在**另一条时间线**：改列名的人跑的是迁移与它自己的用例，看不见 246 条查询里哪几条引了这个列；症状出现在首个走那条查询的 HTTP 请求，报 `no such column`，栈里离病因隔了好几层调用。
- 「拼法多样」让朴素正则失明：同一族查询有四五种拼装形状（`+` 链、模板嵌常量、工厂函数返回片段、跨常量引用），行正则扫不动 ⇒ 必须用 TS 解析器在**字符串域内**求值。
- oracle 若只建「迁移那一份 schema」，它对设计在迁移之外的表给出的是**假红**，而假红的代价是整条守卫被当噪音关掉——所以双源这一格不是实现细节，是判据成立的前提。

## 4. 落地：零生产改动，外加守卫与判据

- **修复**：无（今天 246 枚全部在真 schema 上成立，无缺口可修；守卫只登记「内容 ⟺ schema」的咬合关系，不擅动生产代码）。
- **守卫**：新增 `test/arch/sql-schema-prepare.ts`（字面量折叠器 + 双源 oracle + 四臂判定 + roster）与 `test/arch/sql-schema-prepare.test.ts`（四段 19 发，真实树主判据那发在 `test/arch/sql-schema-prepare.test.ts:88`）。
- **SQLite 边界**：守卫**不 import `node:sqlite`**——biome 的 noRestrictedImports 把 `test/` 挡在 SQLite 界外（唯一例外是 `packages/hub/**`）。建库走 hub 自己的 `openDb`（`packages/hub/src/db/driver.ts:30`，全仓唯一 SQLite 入口），oracle 库连接型直接取 `ReturnType<typeof openDb>`；先例见 `test/org/versioning.test.ts` 同一处理。
- **readdirSync 登记**：本守卫的 walk 在**模块本体**的采集函数里（根 = `packages/hub/src`，读文件内容喂解析器），所以 production-deps 的 NEEDS 登记的键是**守卫模块 `.ts` 而非 `.test.ts`**——`test/arch/production-deps.test.ts:382`；与 0105/0104 把 walk 写在测试里的接法不同，登记面按「哪个文件里出现了 readdirSync」判，按扩展名猜会漏。

## 5. 判据：四段十九发，钉「内容 ⊆ 真 schema，且读数是读数」

`test/arch/sql-schema-prepare.test.ts`（① 真实树读数锁 7 发、② 判据承重 6 发、③ 采集器端到端 5 发、④ 取材口径自证 1 发，共 19 发）：

| 段 | 判据 | 在最终字节上 |
| --- | --- | --- |
| ①.1 | 取材面非空：hub/src 文件数 ≥142、`*_SQL` 声明恰 246 | 绿 |
| ①.2 | 四种形状配平：234 full + 8 skel + 1 frag + 3 none = 246（折叠器整体失灵会以「234 掉到 0」当场红，而不是悄悄全进 roster） | 绿 |
| ①.3 | 骨架折叠确实触达那 8 枚且逐枚 0 error（点名到 8 个常量名） | 绿 |
| ①.4 | 片段覆盖恰 1 枚且是 `CONV_READ_CURSOR_SQL` | 绿 |
| ①.5 | ⭐ 0 条 prepare 失败，主判据返回空串（轴自身闭合） | 绿 |
| ①.6 | ⭐ 双源建库正面：`checkpoints` / `writes` 两张表真在 oracle 里 | 绿 |
| ①.7 | ⭐ 双源建库反面：只跑迁移不并第二份 DDL 时必报 `no such table` —— 第二段 DDL 接线承重 | 绿 |
| ②.1 | ⭐ prepare 失败要点名到 `文件:行号 常量名 ⇒ 原因` | 绿 |
| ②.2 | ⭐ 新出现的整发不可建模常量未入 roster ⇒ 红并点名 | 绿 |
| ②.3 | ⭐ roster 项今天已可静态折叠 ⇒ stale 豁免红 | 绿 |
| ②.4 | ⭐ roster 理由为空 ⇒ 红（空理由 = 垃圾桶） | 绿 |
| ②.5 | ⭐ 片段未被父覆盖（error 由采集器写入）⇒ 判据兜住并点名 | 绿 |
| ②.6 | 全绿合成对照：真实 none 三枚 + 无错条目 ⇒ 空串（上面各支的红都只由自己那格造成） | 绿 |
| ③.1 | 合成小树端到端：full/skel/frag/none 各恰一枚，可判定的三枚 0 error（真 oracle 上跑） | 绿 |
| ③.2 | 片段未被覆盖的合成格：frag 带 error 点名（真树里这格恒 0） | 绿 |
| ③.3 | ⭐ 反假绿①：取材 0 文件 ⇒ 抛错不空跑 | 绿 |
| ③.4 | ⭐ 反假绿②：语句全挂 ⇒ 0 条 prepare 成功也抛（不把全红读成「跑过了」） | 绿 |
| ③.5 | 运行期夹具探针（isRuntimeFixture）不计入取材面 | 绿 |
| ④.1 | 注释里的声明不计、属性位不算声明、小写名不算 ⇒ 恰 1 枚被采 | 绿 |

两条反假绿哨兵（③.3/③.4）与「0 和跑完的 0 长得一样」是同一族：采集器在 0 文件或 0 条 prepare 成功时**抛**，不返回「干净」。

## 6. 变异机：14 发逐线点名 + 1 控制组，生产面与守卫面各抹各的

`.workbuddy/round430-wire-mutations.mjs`：每发真抹字节、单跑守卫测试（19 发）、按**内存 SHA 快照**自回滚并逐发核对还原一致（不碰 git——守卫两个文件本轮还没提交，`git checkout --` 会把新文件整个抹掉）。剪线分两面：**P 组在真生产文件上制造断裂**（证明 oracle 读的是当前树的真 schema），**G 组剪守卫自己的线**（证明每格失守有它自己的那次红）。完整输出存 `.workbuddy/round430-mut-run.log`：

| 发 | 变异 | 杀它的线 | 实测 |
| --- | --- | --- | --- |
| P1 | `CONV_VIEW_COLS` 里 `c.group_id` 改幽灵列 `c.group_idX` | ①.5 | KILLED |
| P2 | 迁移 0026 把 `documents.deleted_at` 改名 `dropped_at` | ①.5 | KILLED |
| P3 | `packages/hub/src/checkpoint/schema.ts` 把 `checkpoints` 表改名 | ①.5 ①.6 | KILLED |
| P4 | 注入未入 roster 的整发动态 `GHOST_DYN_SQL` | ①.1 ①.2 ①.5 | KILLED |
| P5 | roster 项 `FTS_SEARCH_SQL` 改成静态字面量（stale 豁免） | ①.2 ①.5 | KILLED |
| G1 | 片段分支删（非语句开头也送去 prepare） | ①.2 ①.4 ①.5 ③.1 ③.2 | KILLED |
| G2 | 片段覆盖判定忽略（任何片段无条件过） | ③.2 | KILLED |
| G3 | 片段分类改标 full | ①.2 ①.4 ③.1 | KILLED |
| G4 | 反假绿哨兵①（0 文件）失声 | ③.3 | KILLED |
| G5 | 反假绿哨兵②（0 条 prepare 成功）失声 | ③.4 | KILLED |
| G6 | 主判据恒返回空串（整体失声） | ②.1 ②.2 ②.3 ②.4 ②.5 | KILLED |
| G7 | 新不可建模未入册不生气 | ②.2 | KILLED |
| G8 | roster stale 检查删 | ②.3 | KILLED |
| G9 | 空理由检查删 | ②.4 | KILLED |
| K1 | 只改守卫模块头注释一行（测试不读它） | 无 | SURVIVED（控制组如预期） |

归因按 round375 / round420–429 老规矩：ANSI 剥净后逐行匹配 `×` 那行的 it 标题，14 根真实线**各自**有独立目击者，逐发读 `> NNNN |` 那行而不是只看总分。两处值得记下：**P3 的实红面比预期宽**——预热只声明了 ①.5，实际 ①.6（两张表正面那发）也各抓它一次，归因表逐发核对过；**P4/P5 同时打中读数锁**（总数与配平），这是设计而非噪音：246 与 234/8/1/3 是硬线，动态口子一多一少都必须先站住。剪线 15 根后四份生产文件与守卫模块 SHA 快照回滚核对一致（`git status` 对四份生产文件全干净），终跑 19/19 全绿。

## 7. 红探针与坐标

红探针常驻判据里两枚：①.7 在临时库里**只跑迁移**建库、对 `checkpoints` 的 prepare 必须报 `no such table`（第二段 DDL 一旦不接线，正面那发红、这发也红）；③.2 写一条真树里不存在的孤儿片段常量，采集器必须给它带上「不是任何一条完全折叠语句的逐字子串」的 error。两种改法各自当场红，证明尺子有牙。

坐标说明：本轮**没改任何生产源文件**，只新增两个守卫文件 + 在 production-deps 登记一行。该守卫模块**调 `readdirSync`**（walk 在模块本体），故 production-deps 的 NEEDS 登记的键是 `test/arch/production-deps.test.ts:382` 那行指向的**模块名而非测试名**。`test/arch/doc-refs.test.ts` 的 0110 SNAP 组钉机器可查坐标：骨架占位符 `test/arch/sql-schema-prepare.ts:68`、语句首关键字式 `test/arch/sql-schema-prepare.ts:71`、字面量折叠器 `test/arch/sql-schema-prepare.ts:83`、求值入口 `test/arch/sql-schema-prepare.ts:100`、oracle 建库 `test/arch/sql-schema-prepare.ts:184`、采集+判定 `test/arch/sql-schema-prepare.ts:215`、不可建模名单 `test/arch/sql-schema-prepare.ts:330`、主判据 `test/arch/sql-schema-prepare.ts:355`、SQLite 唯一入口 `packages/hub/src/db/driver.ts:30`、迁移应用 `packages/hub/src/db/migrate.ts:198`、第二 DDL 源 `packages/hub/src/checkpoint/schema.ts:11`、片段常量 `packages/hub/src/conversations/service.ts:212`、map/join 常量 `packages/hub/src/memory/role-memory.ts:371`、工厂取值常量 `packages/hub/src/replay/search.ts:226`、名字口径来源 `test/arch/sql-const-orphan.ts:66`、判据入口 `test/arch/sql-schema-prepare.test.ts:88`、readdirSync 登记 `test/arch/production-deps.test.ts:382`、被改名的列 `packages/hub/resources/migrations/0026_documents_soft_delete.sql:6`。台账钉 18 枚；INDEX.md 那条摘要不引用 production-deps 登记与名字口径来源那两枚，INDEX 前缀键镜像其余 16 枚——但其中工厂取值常量那枚在 0105 轮的 INDEX 镜像组里已同键同值钉过，本轮只新增 15 条（对象里重复键会被静默顶掉，biome noDuplicateObjectKeys 判 error，同键只钉一次，dedupe 理由写在 SNAP 的 0110 镜像组头注释里）。散文里的方向说明与家族故事不带坐标、不进快照。

## 8. 记下来但没动的

- **骨架折叠不追工厂产物**：`kindOf(…)` / `gaveUpSubquery(…)` / `ftsSearchSql(…)` 是纯字符串工厂，静态面只 prepare 它们的**骨架**（`?` 占位）。工厂产物若本身拼出坏 SQL，本条看不见——它的盖子是各工厂自己的执行测试（如 `packages/hub/test/replay/search.test.ts` 在真库上执行检索），roster 与 ①.3 的点名把「哪些在射程外」写死，不装作全覆盖。
- **prepare 只判静态成立，不判结果对错**：prepare 解析表/列/别名/语法，不执行。语义错（JOIN 少条件、聚合漏 GROUP BY）不在本条射程——那是数据级用例的职责。判据尺子与被剪线要有因果，这里量的是「这条文本在这份 schema 上能不能编译」。
- **oracle 用临时库不用内存库**：`openDb` 按房规拒 `:memory:`（【规格】§5.6.1 的唯一入口纪律），所以 oracle 落临时目录、测试 `afterAll` 删掉。别为了省一个文件改回 `node:sqlite` 直连——那会撞 biome 的 SQLite 边界，也会让 oracle 绕开全仓唯一入口的 pragma。
- **迁移目录没有校验和**：`migrate()` 按文件名顺序应用 `NNNN_*.sql`，不校验历史迁移内容。P2 那发证明「当前树的全部迁移跑完的 schema」确实是判据底本；但「已上线库里那份迁移文件被改写过」这一族不在本条射程（属迁移不可变性轴，另立才判得住）。
- **`test/` 与 `packages/hub/test/` 里的 `*_SQL` 不采**：取材根是 `packages/hub/src`（与 0105 同口径）。测试里的夹具查询由测试自己执行，静态面再判一遍只会把夹具里的故意坏 SQL 判成红。
- **探针三代返工的教训**（防重踩）：折叠器的三处 bug 都长得像「测试红了」，真因全在折叠语义（模板 span 查表、模板尾串、左递归 `+` 链的骨架前缀）。收敛手段是把 v3/v4 的分歧逐条 dump 出来直接比对，而不是放宽判据或解释掉差异。

## 9. 实跑读数

全量读数（在最终代码字节上跑；INDEX 被 check-gate 与 verify 都读，门禁绿后再改它即作废判据）：

- vitest 全量（`--exclude "test/e2e/**"`）：224 文件 4555 passed | 6 skipped；本条守卫 1 文件 19 发；守卫单文件 19/19。
- 轴自身复跑：142 个 hub/src 文件 / 246 枚 `*_SQL` = 234 full + 8 skel + 1 frag + 3 none / 0 条 prepare 失败 / roster 恰 3 枚 ⇒ `checkSqlPrepare` 返回空串。
- e2e 全量：76 passed（exit 0），本轮 e2e 面零改动。
- lint：两个新文件与 hand-edit 的 production-deps 单文件 `biome check` 均 0 error；全树 0 error / 119 warning（warning 不进门禁，与上一轮同数）。首版曾在 `test/` import `node:sqlite` 触发 noRestrictedImports——按房规改走 hub 的 `openDb`（§4），而不是加豁免。
- 变异机：14 根真实线全杀 + 1 控制组如预期存活，四份被剪生产文件 SHA 与 `git status` 双证零残留。
- production-deps：登记键为守卫模块名（§4），8/8 绿；test-type-baseline 保持 0 类型错。
