# 0105 · 声明了的 `*_SQL` 预置查询常量，被任何一条生产读路径都没接上去

## 1. 一句话

0092 / 0100 / 0102 守的是「契约字段 / 请求 schema / 读侧 schema 有没有落点」，0101 / 0103 守的是「事件 kind 有没有生产者 / 消费者」，0104 守的是「DDL 建出来的表有没有活查询路径去动它」。这一发开的是【预置查询常量】这片此前没被任何守卫探过的取材面——`packages/hub/src` 里 **233 个 `const *_SQL` 预置语句**里，有多少条今天**没有任何【生产】代码把名字交给 db.prepare / 三目操作数 / 函数实参**。常量名带 `*_SQL` 后缀、**天生唯一**（不像 0104 §8 拒掉的死列 `status` / `kind` 会在 43 张表里互相撞名、grep 归因不清），所以这张面天生比「列」脆：名字在一个非声明位出现一次就是引用一次。判据只认**非声明位的裸标识符**（`db.prepare` 实参、三目操作数、拼接片段、断言实参…），朝「接上了」保守方向（假绿比假红贵）。今天 233 个里 **230 个被至少一处生产读路径接上、3 个没接上**：`SELECT_GRAPH_WITH_META_BY_VERSION_SQL`（**被取代的残留**——活读路径在 `SELECT_LATEST_GRAPH_SQL` / `SELECT_GRAPH_BY_VERSION_SQL`）与 `FTS_SEARCH_SQL` / `LIKE_SEARCH_SQL`（**刻意测试基准**——生产走参数化函数 `ftsSearchSql` / `likeSearchSql`，常量只留作 test 的字面量锚点）。修复 = **零生产改动**（3 枚都是有意登记，不删不补）+ 新守卫 `test/arch/sql-const-orphan.ts`（引用判定 `isSqlConstWired` 在 `test/arch/sql-const-orphan.ts:138`、承重谓词 `findOrphanSqlConsts` 在 `:149`、双向保留名单 `ORPHAN_SQL_CONST_ROSTER` 在 `:177`）。

## 2. 复算：这一格是怎么被指出的

round425 把「声明的 `*_SQL` 常量有没有被生产读路径接上」这件事从「靠人记得去 grep」变成一把量得出东西的尺子。取证先过**正控制组**（0068「零命中必须先过控制组」）：

- **取材面**：`packages/hub/src`（js/ts/tsx/mjs，排 `node_modules` / `dist` / 运行期夹具）全部 `const/let/var *_SQL` 声明，采出 **233 个**。
- **生产消费侧**：`packages/hub/src` + `packages/web` + `packages/desktop/src`（**不含任何 test/ 树**）。常量名只在**非声明位**出现才算「被生产读路径接上」；`const X_SQL = …` 那处是声明本身，`obj.X_SQL` / `import { X_SQL }` 是另一物的成员 / 导入名，都不算。
- 为什么用 **TypeScript 的 AST（`ts.createSourceFile`）而不是搜文本 / 正则去注释**：`FTS_SEARCH_SQL` 在 `replay/search.ts` 的块状文档注释里被点名过一句（「下面 FTS_SEARCH_SQL 那个对外常量……」）。搜文本会把那一句当成引用、判成「已接上」，把这一格假绿掉；AST 的编译产物里**注释根本不是标识符节点**，天然不算引用。取证阶段实测过 4 版「正则 + 去注释」谓词，每一版都在 3MB 拼接语料上因模板串 / 正则字面量里的 `/` / `*` 反复脱同步（把活路径 `.prepare(GATE_ROUND_NO_SQL)` 误吞成 0 引用、把 9 枚误判成孤儿、把 `GATE_ROUND_NO_SQL` 等 4 枚活常量误判死），AST 一劳永逸。
- 逐枚比对后收敛成 **3 个「声明了却没接上生产读路径」**：`SELECT_GRAPH_WITH_META_BY_VERSION_SQL`（`packages/hub/src/org/commit.ts:177`）、`FTS_SEARCH_SQL`（`packages/hub/src/replay/search.ts:226`）、`LIKE_SEARCH_SQL`（`packages/hub/src/replay/search.ts:227`）。初版探针对这 3 枚全判「无生产读路径」；对「其实有人接上」的 `SELECT_LATEST_GRAPH_SQL` / `GATE_ROUND_NO_SQL` / `CEO_APPROVED_SQL` / `GROUP_SQL` / `INSERT_HARNESS_CALL_SQL` 等 13 枚活常量则**判已被接上**（各有一处非声明引用），避免误报——这是正控制组守住的一片「其实有活路径」。

## 3. 病因：被取代的残留常量 / 刻意测试基准，烂在「读路径侧」，声明接好了、接上读路径缺位

- 一条预置查询常量在 `packages/hub/src` 里被 `const` 声明出来（声明那半接好），却**没有任何一处生产读路径把它当成名字接上去**——它不参与编译（tsc 对「声明了没人接」无感），也没有测试会数「233 个常量今天各有没有生产读路径去接它」。它悄悄变成「写了一条永远没人接的预置查询」，字节日志上完全看不见。
- 这 3 枚分两格病因：
  - **被取代的残留（1 枚）**：`SELECT_GRAPH_WITH_META_BY_VERSION_SQL` 是 `org/commit.ts` 的「按版本取图谱 + 元数据」查询，它的文档行写「GET /org 用；graph_json 之外还要 id / effective_from / change_summary」，但 GET /org 的读路径实际走的是 `SELECT_LATEST_GRAPH_SQL`（commit.ts 里 `db.prepare(SELECT_LATEST_GRAPH_SQL)` 那一发）与 `SELECT_GRAPH_BY_VERSION_SQL`（按版本那发）；这一枚从没有 `db.prepare( )` 或三目操作数接上，是一条**写了却从未接进读路径**的预置查询——一条被 LATEST / BY_VERSION 那两枚取代后遗留的写本。
  - **刻意测试基准（2 枚）**：`FTS_SEARCH_SQL` / `LIKE_SEARCH_SQL` 是 `replay/search.ts` 的 FTS / LIKE 两发。生产检索**走的是参数化函数** `ftsSearchSql(shape)` / `likeSearchSql(shape)`（scope / order 两个维度拼 SQL），常量只是「全库 + 最近优先」那一个默认形状的一次取值（`ftsSearchSql(DEFAULT_SHAPE)`），留着给 `test/replay/search.test.ts` 断言字面量用（`expect(FTS_SEARCH_SQL).toBe(…)` / `expect(LIKE_SEARCH_SQL).toContain("ESCAPE")`）。文件头明写这是刻意的——「用例断言的字面量与真跑的那条 SQL 是同一个来源」，不是漏接；**生产有意用函数不用常量**。
- 下游危害：若哪天新加一条预置查询、却忘了给它任何生产读路径（或误以为某条读路径在用它），它就长成一个「写了没人接」的暗格。守卫把「哪条声明了却没接上」变成可复算的读数：新缺口若不在名单里 ⇒ 红；名单里那条哪天真被某条生产读路径接上 ⇒ 双向判的第④半红逼着摘掉主张。

## 4. 落地：零生产改动，外加守卫与判据

- **修复**：无（3 枚 finding 都是有意登记——1 枚被取代的残留、2 枚刻意测试基准。删掉那条被取代残留等于清壳可以走名单口径登记，但补一条假读路径去「落地」它反而引入死代码；测试基准那 2 枚删了会丢掉 test 的字面量锚点——所以这一格**只登记、不删不补**，靠保留名单把它们从「缺口」里摘出来）。
- **守卫**：新增 `test/arch/sql-const-orphan.ts`（取材面 = hub/src 的 233 个 `*_SQL` 声明；生产消费侧 = hub/src + web + desktop、**不含任何 test/ 树**；引用判定 = `isSqlConstWired` 的非声明位计数在 `test/arch/sql-const-orphan.ts:138`；承重谓词 `findOrphanSqlConsts` 在 `test/arch/sql-const-orphan.ts:149`；双向保留名单 `ORPHAN_SQL_CONST_ROSTER` 在 `test/arch/sql-const-orphan.ts:177`）与 `test/arch/sql-const-orphan.test.ts`（四段判据，17 发，⭐ 判据入口在 `test/arch/sql-const-orphan.test.ts:88`）。

## 5. 判据：四段十七发，钉「声明了的常量真有生产读路径接上」

`test/arch/sql-const-orphan.test.ts`（① 取材面非空 2 发、② 全语料 3 枚读数 3 发、③ 判据承重 9 发、④ 反向自证 2 发，共 17 发）：

| 段 | 判据 | 在最终字节上 |
| --- | --- | --- |
| ①-a | hub/src 采得出 233 个 `*_SQL` 声明（确含 3 枚具名保留 + 对照活常量 `SELECT_GRAPH_BY_VERSION_SQL`） | 绿 |
| ①-b | 生产消费语料非空且确有一枚被引用（`GATE_ROUND_NO_SQL` 已接上；判据不只认声明、漏了消费树） | 绿 |
| ②-a | ⭐ checkOrphanSqlConstRoster 返回空串（名单与今天的读数自洽） | 绿（轴自身闭合） |
| ②-b | 3 枚具名保留今天确实无生产读路径接上（名单格不是无主装饰） | 绿 |
| ②-c | 孤儿读数非平凡（恰 3 枚 `["FTS_SEARCH_SQL","LIKE_SEARCH_SQL","SELECT_GRAPH_WITH_META_BY_VERSION_SQL"]`，不是 233 全报 / 0 报） | 绿 |
| ③-1 | 生产读路径引用承重：`db.prepare(X_SQL)` 实参 ⇒ 该常量被判已接 | 绿 |
| ③-2 | ⭐ 文档注释里点名某常量【不】算引用（FTS_SEARCH_SQL 在 search.ts 那句正是这根线） | 绿 |
| ③-3 | 成员访问 / 导入名【不】算本常量的引用（`obj.X_SQL`、`import { X_SQL }`） | 绿 |
| ③-4 | 三目 / 拼接位置裸引用承重：`cond ? A_SQL : B_SQL` ⇒ 两枚都判已接 | 绿 |
| ③-5 | ⭐ 名单外出现孤儿常量 ⇒ checkOrphanSqlConstRoster 红（新缺口不能静默入库） | 绿 |
| ③-6 | ⭐ 名单里的常量一旦被生产读路径接上 ⇒ checkOrphanSqlConstRoster 红（接了线要摘掉主张） | 绿 |
| ③-7 | 名单格空理由 ⇒ 红（没理由的登记等于把缺口登记成豁免） | 绿 |
| ③-8 | 名单格指向已不在取材面的常量 ⇒ 红（守着不存在的东西） | 绿 |
| ③-9 | 同名常量登记两次 ⇒ 红 | 绿 |
| ③-10 | 取材面 0 个常量（hub/src 断掉）⇒ checkOrphanSqlConstRoster 红在取材而非退回全对 | 绿 |
| ④-1 | 给具名保留那枚加一处 db.prepare ⇒ 它从「孤儿」变「已接」（判据当场改判） | 绿 |
| ④-2 | 当前真实生产语料里 3 枚具名保留确实无生产读路径（保留格是「今天确实没人接」，不是误判） | 绿 |

## 6. 变异机：4 发逐线点名 + 1 控制组，源与判据各抹各的

对守卫**模块**抹真字节、每发单跑守卫测试（17 发）、**快照字节**回滚（不碰 git —— 0105 的两个新文件本轮还没提交，`git checkout --` 会把模块整个抹掉，这是 0093–0104 反复踩的同一坑；锚点全取无正则字面量的简单行，免得反斜杠转义把模块改崩——round420–424 反复踩的坑）。`.workbuddy/round425-wire-mutations.mjs`：

| 发 | 变异 | 杀死的线 | 实测红 |
| --- | --- | --- | --- |
| M-find | `findOrphanSqlConsts` 恒 `[]`（承重谓词抹空） | ②-c、③-5 | 红 |
| M-roster | `checkOrphanSqlConstRoster` 恒 `""`（双向判抹成恒绿） | ③-5、③-6、③-7、③-8、③-9、③-10 | 红 |
| M-wired-false | `isSqlConstWired` 恒 `false`（「有没有生产读路径接上」判成恒无） | ①-b、②-a、②-c、③-1、③-4、③-6、④-1 | 红 |
| M-wired-true | `isSqlConstWired` 恒 `true`（「有没有生产读路径接上」判成恒有） | ②-a、②-b、②-c、③-2、③-3、③-5、④-1、④-2 | 红 |
| K1 | 改一行模块头注释（测试不读它，声明为应存活） | 无 | 存活（控制组如预期） |

归因按 round375 / round420–424 老规矩：ANSI 先剥净再逐行匹配 `×` 那行的 it 标题，4 根真实线**各自**有独立目击者（M-find 只红「报出孤儿常量」那格、M-roster 只红双向判那一组、M-wired-false 只红「生产读路径接上了」那片、M-wired-true 只红「所有常量误判成已接」那片），控制组 K1 如预期存活。4 发真实线全部被杀、每发各担一根线；剪线 5 根（含 1 控制组）后模块 SHA 回滚核对一致，复跑 17/17 全绿（exit 0）。

## 7. 红探针与坐标

红探针在 HEAD（无守卫、3 枚常量仍「声明了却没接上生产读路径」）+ 最终测试字节上跑：把具名保留某枚（如 `LIKE_SEARCH_SQL`）临时从名单摘掉，checkOrphanSqlConstRoster 立刻报「名单外出现了『声明了 *_SQL 却无生产读路径接上』的常量」（②-a / ③-5）；给它接上一处 `db.prepare(LIKE_SEARCH_SQL)`（合成语料）则 checkOrphanSqlConstRoster 报「名单里的 … 现在有生产读路径接上了」（③-6）。两种改法各自当场红，证明尺子有牙。

坐标说明：本轮**没改任何生产源文件**，只新增两个守卫文件（`test/arch/sql-const-orphan.ts` / `.test.ts`，尾追）+ 在 `test/arch/production-deps.test.ts` 的 NEEDS 名单补一行（该守卫的取材面与消费面都 walk 进 `packages/hub/src` + `packages/web` + `packages/desktop/src` 并读文件内容拼 AST 语料，正踩在越界探针住址上，按 WIRED 第一种接法在 walk 里调 `isRuntimeFixture` 排除——与 0097 / 0100 / 0101 / 0102 / 0103 / 0104 同格）。`test/arch/doc-refs.test.ts` 的 0105 SNAP 组只钉**机器可查的坐标**（3 枚死常量声明：`packages/hub/src/org/commit.ts:177`、`packages/hub/src/replay/search.ts:226`、`packages/hub/src/replay/search.ts:227`；判据入口：`test/arch/sql-const-orphan.test.ts:88`；引用判定承重谓词：`test/arch/sql-const-orphan.ts:138`；承重谓词 `findOrphanSqlConsts`：`test/arch/sql-const-orphan.ts:149`；双向保留名单 `ORPHAN_SQL_CONST_ROSTER`：`test/arch/sql-const-orphan.ts:177`；双向判 `checkOrphanSqlConstRoster`：`test/arch/sql-const-orphan.ts:212`）；散文里提到 `commit.ts` 的 LATEST 那发、`search.ts` 的文档注释点名句等，都是**散文形态指认，不带坐标不进快照**。

## 8. 记下来但没动的

- 守卫只建模**本仓真实出现过**的「接上生产读路径」形态（`db.prepare` 实参、三目操作数、拼接片段、断言实参——都是非声明位的裸标识符）。引用判定面是完备的：本仓所有把一条预置查询常量接上读路径的写法，都落在这类非声明位裸标识符上；**文档注释 / 声明名 / 成员访问（`obj.X_SQL`）/ 导入名**刻意**不算**接上。哪天出现新的一种接法（例如把常量名拼进 `import` 再统一 re-export、或一个 `registerSql(X)` 助手），得先给判据加那一族，别让它静默漏判成「没人接」。
- **消费侧语料必须排掉 test/ 树**：`FTS_SEARCH_SQL` / `LIKE_SEARCH_SQL` 在 `test/replay/search.test.ts` 里是**刻意测试基准**（字面量锚点），不是生产读路径。把 test 树并进消费语料会把这 2 枚误判成「已接上」，把 0105 的判定面抹成恒绿（同 0104 排运行期夹具的口径，但这里是排整片 test/）。
- **判据用 AST 不用搜文本**：`FTS_SEARCH_SQL` 在 `replay/search.ts` 的块状文档注释里被点名过一句；搜文本会把那一句当成引用、假绿掉。AST 的编译产物里注释不是标识符节点，天然不算引用；正则去注释在 3MB 拼接语料上会因模板串 / 正则字面量里的 `/` / `*` 反复脱同步（取证阶段 4 版全踩雷），AST 一劳永逸。别把判据改回搜文本。
- `ORPHAN_SQL_CONST_ROSTER` 今天**有三格** `SELECT_GRAPH_WITH_META_BY_VERSION_SQL`（被取代残留）+ `FTS_SEARCH_SQL` / `LIKE_SEARCH_SQL`（刻意测试基准），各写清了为什么是残留 / 测试基准，是登记表不是垃圾桶：新增别的「声明了却无生产读路径」的常量要另加一条并写明处置（被谁取代 / 刻意测试基准 / 契约先行），不许留成无主豁免。
- 判据朝「接上了」保守：命中任一非声明位即判已被接上，只会在「真的全都没接上」时误报孤儿（假红），绝不会把已接上生产读路径的常量误判成没人接（假绿）——假绿比假红贵（0007 §4.1），本仓反复栽的那族，所以这里宁可朝「接上了」多判。
- 与「列」那张面（0104 §8 拒掉的死列）天生不同：列名会跨表撞名、grep 归因不清；**`*_SQL` 常量名带后缀、天生唯一**，才让这张面可判。别把「死列」当成本轴的扩展格去建模。

## 9. 实跑读数

全量读数（在最终字节上跑；INDEX 被 check-gate 与 verify 都读，门禁绿后再改它即作废判据）：

- vitest 全量（`--exclude "test/e2e/**"`）：本条守卫 1 文件 17 发；守卫单文件 17/17。
- e2e 全量：76 passed（exit 0）＝ `test/e2e` 面 `test(` 声明数 76，基线自算、本轮 e2e 面零改动。
- check-gate：exit 0、FAIL 0；verify：SUCCESS。
- lint：两个新文件已跑 `biome check --write` 把 organizeImports/format 清到 0，全树 biome 净新增 0 error。
- `*_SQL` 常量引用轴在最终字节上复跑：声明 233 个 / 被生产读路径接上 230 个 / 3 个（具名保留那 3 枚）「声明了却没接上」⇒ 轴对自身闭合。
- 新文件三处 arch 守卫联动（非「新增文件就该绿」，是各有那根线）：production-deps 把 `sql-const-orphan.test.ts` 登记进 NEEDS（取材面 + 消费面都 walk 进 hub/src + web + desktop 读内容拼 AST 语料，与 0097 / 0100 / 0101 / 0102 / 0103 / 0104 同格）；lint 对新文件走「修代码不登记 LINT_BASELINE」；test-type-baseline 保持 0 类型错。
