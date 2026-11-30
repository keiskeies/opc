# 0107 · 端点模板声明的 :param 与 handler 实际读的路径参数没对账（读了没声明的 = 静默空串；声明了没人读的 = 无人解释的丢弃）

## 1. 一句话

0106 守「契约说已实现 ⟺ 两张路由表接了 handler」（端点这一格**有没有接上**）；这一发往 handler 内部再走一步，开的是【新表 `.add` 的 params 语义】这片此前没被任何守卫探过的取材面：**端点模板声明的 `:param` 名字集合 与 handler 真正读的名字集合 对不对得上**。

承重链条是可机器读的：`packages/contracts/src/api.ts:316` 把 `ENDPOINT_PATTERNS` 定义成 `API_ENDPOINTS.map(...)`，`matchContractEndpoint` 命中一条模板时只把模板里以 `:` 起头的段拼进 `params`（`packages/contracts/src/api.ts:362` 那一行 `params[seg.slice(1)] = got;` 是唯一的注入口），handler 经 `packages/hub/src/http/router.ts:40` 拿到这份对象。于是对一个 handler 来说只有两种失守：

- **B（硬线）**：handler 读 `params.foo`，而它注册用的模板没有 `:foo` ⇒ 运行期那个键恒 `undefined` ⇒ 全仓 handler 的惯用写法 `params.id ?? ""` 静默变成空串 ⇒ 拿空 id 查库 ⇒ **取到错的资源、却 200 返回**。query/body 参数拼错会被 zod `.strict()` 报成 422（响），路径参数不经过 zod——这条静默真空只有守卫能拦。
- **A（名单线，双向）**：模板声明了 `:id`、handler 里 `params` 从未整份转发出去、也一次没读 `id` ⇒ 那个 id 被结构证明**从未到达 handler**。有意（REST 装饰）就进名单带原因，没人解释就是漏读。

今天的真实读数：**74 条 `.add`，46 条模板带 `:param`；B 硬线 0 命中；A 精确判据 1 命中**——`packages/hub/src/http/social.ts:127` 的 `POST /api/v1/conversations/:id/open-private`，已核实为有意：handler 签名是 `({ deps, req })`，私聊双方由 body 的 `member_a`/`member_b`（`openPrivateRequestSchema`，strict）决定，路径 `:id` 是 REST 装饰，前端实发 `/conversations/private/open-private`。它进名单带原因。

修复 = **零生产改动** + 新守卫 `test/arch/path-param-usage.ts`（取材器 `extractParamUsage` 在 `test/arch/path-param-usage.ts:112`、B 判据 `findReadsOutsideDeclared` 在 `test/arch/path-param-usage.ts:174`、A 判据 `findDeclaredButNeverRead` 在 `test/arch/path-param-usage.ts:192`、名单双向半边 `findStaleRoster` 在 `test/arch/path-param-usage.ts:207`、主判据 `checkPathParamUsage` 在 `test/arch/path-param-usage.ts:235`）。

## 2. 复算：这一格是怎么被指出的

round427 侦察先排除了六条候选轴（逐条取证见 §8），锁定路径参数轴后用 AST 探针做最终测量 + 三个阳性对照（合成 B、合成 A、合成对照组），三条全过才动手。判据形状（0068「零命中必须先过控制组」）：

- **取材**：TypeScript AST（`ts.createSourceFile`）扫 `packages/hub/src/http` 平铺 `.ts` 里 `.add("METHOD /path", handler)` 的调用点，对每条收集 `{declared, readNames, forwardsParams}`——`declared` 取端点字面量里的 `:name`；`readNames` 取 handler 节内 `params.NAME` 属性读；`forwardsParams` = `params` 作为「既非属性读基座、也非解构声明」的独立标识符出现过（整份转发的形状）。用 AST 不用正则：注释里复述的 `.add(` 不是节点（round425/426 同坑）。
- **B 判据**：`readNames` 里有名字不在该条 `declared` ⇒ 红，无豁免。
- **A 判据**：`declared` 非空、`forwardsParams` 为 false、却有名字从未被读 ⇒ 红，除非在名单。`forwardsParams` 为 true 的 13 条（把 `params` 整份转给命名 `*Route` 函数，如 `backlogId(params)` 那类）**不装判得了**——整份转发在静态上没有任何键选择可看，误报它们就是把「判不了」伪装成「判了」。
- **名单双向**：名单条目对应的 handler 一旦开始读 `params`、或端点整条消失 ⇒ 「名单过期」红。名单不是只进不出的黑洞。
- 实测结构读数：74 个 handler 全部是内联箭头函数（无裸函数引用实参）；`params["…"]` 元素访问、嵌套解构、`...params` 展开在真实树里各 0 处——谓词与真实用法面严丝合缝。A 判据因此是**逐名精确**的（同一条模板声明 `:x` `:y` 只读 `x` ⇒ 点名 `y`），比「`params` 标识符整节缺席」更强。

## 3. 病因：模板与读法分家，编译器帮不上忙

- `handler` 的类型是 `(o: { deps; req; params: Record<string, string> }) => …`——`Record<string, string>` 对任意键都「合法」，读 `params.memberId` 而模板只有 `:id` 在 tsc 全绿。`params.id ?? ""` 的惯用写法把 `undefined` 吞成空串，连运行期 NaN/异常这点症状都没有。
- 端点字面量与 handler 相隔几个 parameter 声明行，模板改名的 diff 与 handler 读法的 diff 落在不同 hunk，人眼对账靠不住。
- 反向的「声明了没人读」同样无人守：`router.ts` 会替它 decode 好塞进 params，谁也不缺什么——直到有人以为它生效。今天唯一那条（open-private）恰好是有意装饰，但「恰好有人核实过」不是守卫，判据要的是**下一处不核实就红**。

## 4. 落地：零生产改动，外加守卫与判据

- **修复**：无（今天 0 缺口；唯一命中已有原因并进名单。守卫只登记「模板 ⟺ 读法」的咬合关系，不擅动生产代码）。
- **守卫**：新增 `test/arch/path-param-usage.ts`（AST 取材器 + 三支判据 + 主判据）与 `test/arch/path-param-usage.test.ts`（四段 19 发，判据入口在 `test/arch/path-param-usage.test.ts:65`）。
- **名单**：`INTENTIONAL_DEAD_PARAM_ROSTER` 一条，逐条带原因；判据对它双向（§5 ②.3/②.4 与 ④.2 三发各守一侧）。

## 5. 判据：四段十九发，钉「模板声明 ⊇ handler 读法，且丢弃者必有名有因」

`test/arch/path-param-usage.test.ts`（① 取材面非空 + 真实读数锁死 4 发、② 判据承重 6 发、③ 取材器自身的牙 5 发、④ 反向自证 4 发，共 19 发）：

| 段 | 判据 | 在最终字节上 |
| --- | --- | --- |
| ①.1 | 74 条 `.add` / 46 条带 `:param` / 32 条读到同名键 / 13 条整份转发 | 绿 |
| ①.2 | ⭐ 真实读数：B 硬线 0 命中，A 精确判据 1 命中且正是名单里那条 | 绿 |
| ①.3 | 名单与实际命中严丝合缝：`checkPathParamUsage` 返回空串、名单不过期 | 绿（轴自身闭合） |
| ①.4 | 名单不是空壳：端点还在新表里、原因写了 body 来源 | 绿 |
| ②.1 | ⭐ B 硬线：合成 handler 读模板没有的名字 ⇒ 红并点名 | 绿 |
| ②.2 | ⭐ A 名单线：合成端点声明 `:id` 而 handler 没出现 `params` ⇒ 不在名单就红 | 绿 |
| ②.3 | ⭐ 名单双向：名单端点开始读 params ⇒ 「名单过期」红 | 绿 |
| ②.4 | 名单端点整条消失 ⇒ 同样判名单过期 | 绿 |
| ②.5 | 对照组：模板声明且读了同名键 / 无参端点 ⇒ 三支全不红 | 绿 |
| ②.6 | 取材断了（0 条 `.add` / 无带参模板）⇒ 红在取材而非放全 | 绿 |
| ③.1 | ⭐ 注释里复述的 `.add(` 不算调用点（正则搜文本会误计） | 绿 |
| ③.2 | 方法定义 / 非字符串实参 / 单实参 `Set.add` 都不计数 | 绿 |
| ③.3 | ⭐ 整份转发 params 的那条【不】被 A 误判（判不了不装判得了） | 绿 |
| ③.4 | 真实树 13 条转发端点确实一次都没在本节读键（转发语义边界） | 绿 |
| ③.5 | 一条模板两个名字只读一个 ⇒ A 精确点名没读的那个 | 绿 |
| ④.1 | 46 = 32 读到 + 13 转发 + 1 丢弃（模板面被三种归宿占满，无第四种） | 绿 |
| ④.2 | ⭐ 真实 facts 抹掉任一「读到同名键」的读法 ⇒ A 立刻点名它 | 绿 |
| ④.3 | ⭐ 名单那条改成真读 params ⇒ 名单过期那支红（名单不是黑洞） | 绿 |
| ④.4 | ⭐ 真实端点注入模板外读法 ⇒ B 硬线立刻点名它 | 绿 |

## 6. 变异机：9 发逐线点名 + 1 控制组，判据与取材器各抹各的

对守卫**模块**抹真字节、每发单跑守卫测试（19 发）、**快照字节**回滚（不碰 git——两个新文件本轮还没提交，`git checkout --` 会把模块整个抹掉，0093–0106 反复踩的同一坑）。`.workbuddy/round427-param-mutations.mjs`：

| 发 | 变异 | 杀死的线 | 实测 |
| --- | --- | --- | --- |
| M-check | 主判据恒 `""`（①②③③b 全抹） | ②.1 ②.2 ②.3 ②.6 ④.2 ④.3 ④.4 | KILLED |
| M-B | `findReadsOutsideDeclared` 恒 `[]` | ②.1、④.4 | KILLED |
| M-A | `findDeclaredButNeverRead` 的 discarded 恒 `[]` | ①.2 ①.3 ②.2 ③.5 ④.1 ④.2 | KILLED |
| M-blind | 抹掉「整份转发 ⇒ 不红」的盲区守卫 | ①.2 ①.3 ③.3 ④.1 ④.3 | KILLED |
| M-stale | `findStaleRoster` 恒 `[]` | ②.3 ②.4 ④.3 | KILLED |
| M-roster | 名单条目换成不存在的端点 | ①.3 ①.4 ②.3 ②.4 ④.3 | KILLED |
| M-scope | handler 节取材换成整文件取材 | ①.1 ①.2 ①.3 ②.5 ③.4 ④.1 ④.2 ④.3 ④.4 | KILLED |
| M-ast | 取材器 AST 换裸正则扫全文 | ①.1 ①.2 ①.3 ②.5 ③.1 ③.2 ③.3 ④.1 ④.2 ④.3 ④.4 | KILLED |
| M-propbase | 「属性读基座」归类抹掉（读 params 的全被误判成转发） | ①.1 ③.4 ③.5 ④.1 ④.2 | KILLED |
| K1 | 改一行模块头注释（测试不读它） | 无 | SURVIVED（控制组如预期） |

归因按 round375 / round420–426 老规矩：ANSI 剥净后逐行匹配 `×` 那行的 it 标题，9 根真实线**各自**有独立目击者；两点值得记下：**M-scope 就是写守卫过程中真踩过的 bug**（初版把 `(sf, handler)` 漏改成传整份 SourceFile，B 立刻冒出 123 条「假缺陷」——变异机把这一形状钉成了永久哨兵）；M-propbase 证明 `isPropBase` 那行归类不是装饰——抹掉后 45 条会全被误判成「整份转发」，A 线将瞎在几乎整个模板面上。剪线 10 根（含 1 控制组）后模块 SHA 快照回滚核对一致（剪前剪后同一份摘要），复跑 19/19 全绿。

## 7. 红探针与坐标

红探针（最终字节 + 真语料）两枚：把真实 facts 里任一「读到同名键」端点的读法抹光 ⇒ `findDeclaredButNeverRead` 立刻点名它（④.2 的形状）；把任一真实 handler 注入 `params.typoName` ⇒ B 硬线立刻点名它（④.4 的形状）。两种改法各自当场红，证明尺子有牙。

坐标说明：本轮**没改任何生产源文件**，只新增两个守卫文件 + `test/arch/production-deps.test.ts` 的 OUT_OF_SCOPE 名单补一行。该守卫 `readdirSync` 只枚举【`packages/hub/src/http` 子目录】（非递归、只收 `.ts`）；依赖边界越界探针落在 `packages/hub/src` 顶层，到不了 `http/` 子目录 ⇒ OUT_OF_SCOPE（与 0106 endpoint-wiring / 0094 / 0098 / 0099 同格；**成立条件是枚举根还锁在 `http/`**，扩到顶层即作废搬去 NEEDS）。`test/arch/doc-refs.test.ts` 的 0107 SNAP 组只钉机器可查坐标：params 唯一注入口 `packages/contracts/src/api.ts:362`、模板表派生 `packages/contracts/src/api.ts:316`、decode 透传 `packages/hub/src/http/router.ts:40`、老表手工分段（排除依据）`packages/hub/src/http/app.ts:722`、名单端点字面量 `packages/hub/src/http/social.ts:127`、取材器 `test/arch/path-param-usage.ts:112`、B 判据 `test/arch/path-param-usage.ts:174`、A 判据 `test/arch/path-param-usage.ts:192`、双向半边 `test/arch/path-param-usage.ts:207`、主判据 `test/arch/path-param-usage.ts:235`、判据入口 `test/arch/path-param-usage.test.ts:65`。散文里的「瀑布」「转发」等指认不带坐标、不进快照。

## 8. 记下来但没动的

- **本轮侦察排除的候选轴**（防重探）：① zod 非 strict（93 个 object schema 只 1 个没 `.strict()`，且拼错键是响的 422，与 0080/0092 重叠）；② query 参数消费（服务端经 zod 读、不读 `req.query.X`）；③ SQL 列名 ⟺ DDL 列名（15 个「命中」逐条考古全是别名/关键字假阳，取材器拿不到干净的牙）；④ NOT NULL ⟺ INSERT 列（修掉拼接字面量截断后 0 命中；无 INSERT 的 5 张表恰是 0104 已登记的契约先行集，重叠）；⑤ CHECK 值域 ⟺ 代码 SQL 字面量（24 个域 0 违例、9 个域内字面量，太薄，且 `kind` 列名在各表撞名——0104 §8 记过同类坑）；⑥ 事件 kind 的 SSE 线名（= 域事件 kind，0101/0103 已收）。
- **老表刻意排除在外**：`packages/hub/src/http/app.ts:722` 的 `matchRoute` 用手工 `segs` 下标解到 Route 联合字段（`{kind, endpoint, id}`），参数根本不经过 `params` 对象——配对关系不同，与 0106 一样按路由表分家。哪天老表迁进 `EndpointRouter`，本守卫自动覆盖它（同一取材目录），不需要改判据。
- **`forwardsParams` 的 13 条是声明的盲区，不是漏网**：整份转发给命名 `*Route` 函数后读什么键，静态上要么放弃（追进具名函数 = 无界调用下降，0107i 探针试过，backlog 那族的二跳把 A 灌成假阳）要么不装判。判据把「判不了」显式建模成 `forwardsParams`，③.3/③.4 两发守着它的边界：转发者不得在本节读键，读键者不算转发。**给下游函数加参数级守卫不是本条的职责**，若某条转发链将来真出事，应立一条自己的守卫，别把本条的牙磨宽。
- **B 只比对 handler 自己那条模板的 `declared`，不跨端点合并**：`EndpointRouter` 按端点字面量做 Map 键（`add` 重复注册当场抛），params 形状由那一条模板决定；跨端点取并集会凭空造出一个运行期不存在的对象。
- **名单按端点字面量认**（不是文件+行号，端点字符串才是运行期的键）；名单条目过期红，但**「该进名单的新命中」不会自动进**——必须人来写原因。这是刻意的：豁免的门槛应该是解释，不是加一行。
- 与 0106 的正交性：0106 对同一端点的 handler **内部**不作断言（只管接没接上），本条不碰契约主张与两表分区（只管接上之后模板与读法对不对得上）。两轴取材面在 `.add` 这一个符号上重叠、判据面零重叠——别合并成一条，合并后「端点没接」与「读法拼错」会挤在同一发红里，归因变糊。

## 9. 实跑读数

全量读数（在最终字节上跑；INDEX 被 check-gate 与 verify 都读，门禁绿后再改它即作废判据）：

- vitest 全量（`--exclude "test/e2e/**"`）：本条守卫 1 文件 19 发；守卫单文件 19/19。
- 轴自身复跑：74 条 `.add` / 46 带参 / B 0 / A 1（名单内）/ 转发 13 ⇒ `checkPathParamUsage` 返回空串。
- e2e 全量：76 passed（exit 0），本轮 e2e 面零改动。
- lint：两个新文件 `biome check --write` 后 lint 0 诊断，全树 biome 净新增 0 error。
- production-deps 登记 `path-param-usage.test.ts` 进 OUT_OF_SCOPE（同 0106 边界论证）；test-type-baseline 保持 0 类型错。
