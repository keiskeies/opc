# 0106 · 契约「说已实现的端点」与「服务端两张路由表真接上 handler」三方没对账

## 1. 一句话

0101 / 0103 守「事件 kind 有没有生产者 / 消费者」、0104 守「DDL 建出来的表有没有活查询路径」、0105 守「`*_SQL` 常量有没有生产读路径接上」——那五族全是**单一已声明符号**有没有被某条消费侧接上。这一发开的是【HTTP 路由接线】这片此前没被任何守卫探过的取材面：**契约「已实现」主张与两张服务端路由表三方咬合的集合一致性**。

契约 `packages/contracts/src/api.ts:41` 的 `API_ENDPOINTS`（95 条，全集）与 `packages/contracts/src/api.ts:165` 的 `IMPLEMENTED_ENDPOINTS`（95 条，「这些已实现」主张）写着「这些端点已经落地」，`packages/contracts/src/api.ts:159` 那条注释把「在这里登记」定义成【app.ts 里有对应的 handler 分支】——**没有任何一条测试去对账这个主张是否属实**。服务端其实用**两张互不相交的路由表**派发请求：`packages/hub/src/http/app.ts` 里手写的瀑布 `matchRoute`（21 条**非** `/api/v1` 旧面端点，以 `return { kind, endpoint }` 对象字面量返回）与 `EndpointRouter` 注册器 `DOMAIN_ROUTER` 的 `.add("METHOD /api/v1/…")`（74 条 `/api/v1` 端点）。今天的真实读数是**干净的完美分区**：95 = 95，老表 21（全非 `/api/v1`）+ 新表 74（全 `/api/v1`）不相交、拼起来恰好覆盖 `IMPLEMENTED` 全部 95 条、且没有一条接在 `API_ENDPOINTS` 全集之外（幽灵）。

修复 = **零生产改动**（今天 0 缺口，守卫价值在「第一处未来漂移立刻响」）+ 新守卫 `test/arch/endpoint-wiring.ts`（老表取材器 `extractLegacyWiredEndpoints` 在 `test/arch/endpoint-wiring.ts:108`、新表取材器 `extractRegistrarWiredEndpoints` 在 `test/arch/endpoint-wiring.ts:140`、主判据 `checkEndpointWiring` 在 `test/arch/endpoint-wiring.ts:211`）。

## 2. 复算：这一格是怎么被指出的

round426 把「契约说已实现的端点，服务端两张路由表真都接上没」这件事从「靠人记得去 grep」变成一把量得出东西的尺子。三源对账（0068「零命中必须先过控制组」）：

- **契约【主张】侧**：`packages/contracts/src/api.ts` 的 `API_ENDPOINTS`（95 条，全集）与 `IMPLEMENTED_ENDPOINTS`（95 条，「这些已实现」主张）。用**括号配平**提取 `= [ … ]` 数组体（**不能**拿 `indexOf("[")` 找第一个左括号：`IMPLEMENTED_ENDPOINTS` 带 `readonly ApiEndpoint[]` 类型注解，其里的 `[ ]` 会先把括表吃掉、提出来是 0 条——round426 侦察那版探测器的 `IMPLEMENTED:0` 假读数就是这么来的，本守卫的取材器 `extractEndpointArray` 锚在 `= [` 之后，避开这个坑）。
- **服务端【老表】**：`packages/hub/src/http/app.ts` 手写瀑布 `matchRoute` 的 `return { kind, endpoint }`。用 **TypeScript 的 AST（`ts.createSourceFile`）只收对象字面量里名为 `endpoint` 的 `PropertyAssignment`**，天然排除：① 类型联合 `Route` 里那 21 个 `PropertySignature`（接口/类型成员用分号、非逗号对象字面量，形状不同）；② `matchRoute` 内部那条块状文档注释里复述的 `endpoint: "POST /approvals/:interruptId"`（`packages/hub/src/http/app.ts:772`，注释不是 AST 节点，正则搜文本会把它误计——本仓 round425 踩过同一个坑）。
- **服务端【新表】**：`packages/hub/src/http/{people,social,work,documents,catalog,dispatch-rules}.ts` 里 `DOMAIN_ROUTER`（`EndpointRouter`）的 `.add("METHOD /path", handler)`。用 **METHOD 前缀正则**收字符串实参：`router.ts` 里 `EndpointRouter.add` 的**方法定义**是 `add(endpoint: …)`（实参是标识符 `endpoint`、不带引号字面量），正则天然不命中它；真正登记端点的调用点一定是 `.add("GET /api/v1/…", handler)` 这种字符串实参。
- 逐源比对后收敛成**今天的完美分区**：`API_ENDPOINTS` 95 = `IMPLEMENTED` 95 = 老表 21 ∪ 新表 74（不相交、无重叠、无幽灵、无缺 handler）。**今天 0 缺口**，守卫价值在「第一处未来漂移立刻响」。

## 3. 病因：主张与接线分家，编译器帮不上忙

- 一条端点被写进 `IMPLEMENTED_ENDPOINTS`（「已实现」那半主张接好了），却**没有对应 handler 被接进两张路由表**——它不参与编译（tsc 对「契约说已实现、服务端没接」无感），也没有测试会数「95 条主张今天各有没有 handler 去接」。它悄悄变成「契约说实现了、真跑必 501」的暗格。
- **编译器在这里帮不上忙**：`packages/hub/src/http/app.ts:605` 的 `never` 断言只收掉【`switch` 漏 `case`】那一半（`routeHit.kind` 的判别联合），**收不掉**【`matchRoute` 瀑布漏写一条 `return`】或【某端点只在契约里、两张表都没接】——那些漂移 tsc 全绿。三源集合对账的牙只有测试能补。
- 五支失守形态（任一格失守，对应那一支红）：② 老表与新表**同时**接了同一条端点（运行时谁赢是瀑布顺序的碰运气，而顺序这条承重关系在 diff 里看不见）；③ 契约说已实现、两张表却都没接（缺 handler ⇒ 真跑 501）；④ handler 接了、契约却说未实现（被 `isImplemented` 的 501 分支吞掉，handler 死）；⑤ 接上了契约全集 `API_ENDPOINTS` 里根本没有的端点（幽灵，鉴权/契约都对不上）。

## 4. 落地：零生产改动，外加守卫与判据

- **修复**：无（今天 0 缺口——95 = 95 的干净分区。删掉/补任何一条都会破坏分区，这一格**只登记主张与接线的咬合关系、不擅动生产代码**，靠三源对账把「哪格失守」变成可复算的读数：新缺口若不在任何一支上 ⇒ 红；某支今天失守 ⇒ 逼着要么补 handler、要么把契约「已实现」那格挪回未实现、要么补进 `API_ENDPOINTS` 全集）。
- **守卫**：新增 `test/arch/endpoint-wiring.ts`（取材器：`extractEndpointArray` 括号配平提契约数组、`extractLegacyWiredEndpoints` AST 收老表、`extractRegistrarWiredEndpoints` METHOD 前缀收新表；主判据 `checkEndpointWiring`，先证尺子①取材非空、再读工件②③④⑤五支）与 `test/arch/endpoint-wiring.test.ts`（四段判据，16 发，⭐ 判据入口在 `test/arch/endpoint-wiring.test.ts:79`）。

## 5. 判据：四段十六发，钉「契约已实现 ⟺ 两张路由表真接上」

`test/arch/endpoint-wiring.test.ts`（① 取材面非空 4 发、② 判据承重 6 发、③ 取材器自身牙 3 发、④ 反向自证 3 发，共 16 发）：

| 段 | 判据 | 在最终字节上 |
| --- | --- | --- |
| ①.1 | 四份取材面真实读数：`API_ENDPOINTS` 95 / `IMPLEMENTED` 95 / 老表 21 / 新表 74 | 绿 |
| ①.2 | 老表全非 `/api/v1`、新表全 `/api/v1`（两表天然按前缀分家，不相交是结构保证不是碰运气） | 绿 |
| ①.3 | ⭐ 老表 ∪ 新表 = 95 恰好覆盖 `IMPLEMENTED` 全部、无幽灵（`checkEndpointWiring` 返回空串） | 绿（轴自身闭合） |
| ①.4 | 五支判据在真实树上各自为 0（今天干净的完美分区） | 绿 |
| ②.1 | ⭐ 老表与新表同时接了同一端点 ⇒ 判「不相交」那支红 | 绿 |
| ②.2 | ⭐ 契约说已实现、两张表却没接 ⇒ 判「缺 handler」那支红 | 绿 |
| ②.3 | ⭐ handler 接了、契约却说未实现 ⇒ 判「被 501 吞」那支红 | 绿 |
| ②.4 | ⭐ 接上了契约全集里根本没有的端点 ⇒ 判「幽灵」那支红 | 绿 |
| ②.5 | 某份取材面是 0 ⇒ 判「取材断了」那支先红（不退回全对） | 绿 |
| ②.6 | 主张侧 0（`IMPLEMENTED` 被删空）⇒ 同样红在取材而非放全 | 绿 |
| ③.1 | 老表（AST）：只有 `return` 的对象字面量 `endpoint` 才算，类型联合的 `PropertySignature` 不算 | 绿 |
| ③.2 | ⭐ 老表（AST）：文档注释里点名某端点【不】算接线（正则搜文本会把它误计，round425 同坑） | 绿 |
| ③.3 | 新表（正则）：只收 METHOD 起头的字符串实参，方法定义 / 非端点字符串 / 非白名单动词都不算 | 绿 |
| ④.1 | 真实 `app.ts` 老表 21 条全部来自 `matchRoute` 的 `return` 对象字面量，且无一条是 `/api/v1` | 绿 |
| ④.2 | 那条注释里复述的端点已被某条 `return` 收走，单独喂注释进老表取材器提不出端点 | 绿 |
| ④.3 | 把真实 legacy 里删掉任意一条 ⇒ ③（声称已实现却缺 handler）红一根（判据的牙） | 绿 |

## 6. 变异机：6 发逐线点名 + 1 控制组，源与判据各抹各的

对守卫**模块**抹真字节、每发单跑守卫测试（16 发）、**快照字节**回滚（不碰 git —— 0106 的两个新文件本轮还没提交，`git checkout --` 会把模块整个抹掉，这是 0093–0104 反复踩的同一坑；锚点全取无正则字面量的简单行，M-legacy 是全函数替换把 AST 换成裸正则、命中仍恰好 1）。`.workbuddy/round426-wire-mutations.mjs`：

| 发 | 变异 | 杀死的线 | 实测红 |
| --- | --- | --- | --- |
| M-check | `checkEndpointWiring` 恒 `""`（五支判据全抹成恒绿） | ①.3、②.1、②.2、②.3、②.4、②.5、②.6、④.3 | 红 |
| M-disjoint | `legacyAndRegistrarDisjoint` 恒 `[]`（判据②抹空） | ②.1 | 红 |
| M-claimed | `findClaimedButUnwired` 恒 `[]`（判据③抹空） | ②.2、④.3 | 红 |
| M-wired | `findWiredButUnclaimed` 恒 `[]`（判据④抹空） | ②.3 | 红 |
| M-ghost | `findGhostWired` 恒 `[]`（判据⑤抹空） | ②.4 | 红 |
| M-legacy | 老表取材从【AST 只收对象字面量】换成【裸正则扫全文】（连注释 / 类型成员一并采） | ③.2、④.2 | 红 |
| K1 | 改一行模块头注释（测试不读它，声明为应存活） | 无 | 存活（控制组如预期） |

归因按 round375 / round420–425 老规矩：ANSI 先剥净再逐行匹配 `×` 那行的 it 标题，6 根真实线**各自**有独立目击者（M-disjoint 只红「不相交」那格、M-claimed 只红「缺 handler」+「删一条即红」、M-wired 只红「被 501 吞」、M-ghost 只红「幽灵」、M-legacy 只红「注释不算接线」两片——注意 M-legacy 在真实树上因 21 个类型成员字面值与 21 个 `return` 字面值两两相同而 ①.1「真实 21 条」仍幸存，牙在 ③.2 / ④.2 两根纯注释合成线上），控制组 K1 如预期存活。6 发真实线全部被杀、每发各担一根线；剪线 7 根（含 1 控制组）后模块 SHA 回滚核对一致，复跑 16/16 全绿（exit 0）。

## 7. 红探针与坐标

红探针在 HEAD（无守卫、95 = 95 的分区仍成立）+ 最终测试字节上跑：合成一份 facts 把某条 `claimed` 里的端点从两张表抹掉，`checkEndpointWiring` 立刻报「契约 IMPLEMENTED_ENDPOINTS 里有 … 条【声称已实现】、但老表与新表都没有对应 handler」（②.2）；把新表接一条 `API_ENDPOINTS` 全集之外的端点则报「… 却连 API_ENDPOINTS 全集里都没有」（②.4）。两种改法各自当场红，证明尺子有牙。

坐标说明：本轮**没改任何生产源文件**，只新增两个守卫文件（`test/arch/endpoint-wiring.ts` / `.test.ts`，尾追）+ 在 `test/arch/production-deps.test.ts` 的 **OUT_OF_SCOPE** 名单补一行。该守卫 `readdirSync` 只枚举【`packages/hub/src/http` 这个子目录】（非递归、只收 `.ts`），再对那批已知文件 `readFileSync` 拼三源语料；依赖边界越界探针落在 `packages/hub/src`【顶层】，到不了 `http/` 子目录 ⇒ 探针天然不在射程里 ⇒ OUT_OF_SCOPE（与 0094 dom-id-pointer / 0098 dom-id-orphan / 0099 icon-orphan 同格：取材根锁在 `hub/src` 之外的那个子目录上；**成立条件是枚举根还锁在 `http/`**，哪天扩到 `hub/src` 顶层或仓库根就作废、搬去 NEEDS）。`test/arch/doc-refs.test.ts` 的 0106 SNAP 组只钉**机器可查的坐标**（契约全集 `packages/contracts/src/api.ts:41`；主张锚点 `packages/contracts/src/api.ts:159`；契约主张 `packages/contracts/src/api.ts:165`；501 分支谓词 `packages/contracts/src/api.ts:286`；never 断言 `packages/hub/src/http/app.ts:605`；文档注释复述 `packages/hub/src/http/app.ts:772`；老表取材器 `test/arch/endpoint-wiring.ts:108`；新表取材器 `test/arch/endpoint-wiring.ts:140`；主判据 `test/arch/endpoint-wiring.ts:211`；判据入口 `test/arch/endpoint-wiring.test.ts:79`）；散文里提到「两张路由表」「瀑布顺序」「handler 分支」等，都是**散文形态指认，不带坐标不进快照**。

## 8. 记下来但没动的

- 守卫只建模**本仓真实出现过**的「服务端接 handler」形态（老表 `return { kind, endpoint }` 对象字面量、新表 `.add("METHOD /path", handler)` 字符串实参——都是可机器采的接线位）。三源咬合面是完备的：本仓所有把一条端点接进服务端路由的写法，都落在这两类上；**类型联合成员（`PropertySignature`）/ 文档注释里的 `endpoint` 复述 / `add( )` 方法定义**刻意**不算**接线。哪天出现第三种接法（例如某端点走 SSE 而非 `matchRoute` / `EndpointRouter`），得先给判据加那一族，别让它静默漏判成「没接上」。
- **老表必须用 AST 不用搜文本**：`packages/hub/src/http/app.ts` 的块状文档注释里复述过一条 `endpoint: "POST /approvals/:interruptId"`；搜文本会把那一句当成接线、假绿掉。AST 的编译产物里注释不是标识符节点、类型成员是 `PropertySignature` 非 `PropertyAssignment`，两者都天然排除；正则去注释在 3MB 拼接语料上会因模板串 / 正则字面量里的 `/` / `*` 反复脱同步（取证阶段实测过，round425 同一坑），AST 一劳永逸。别把老表取材改回搜文本。
- **新表必须用 METHOD 前缀正则不用泛 `.add` 正则**：`router.ts` 里 `EndpointRouter.add` 的**方法定义**是 `add(endpoint: …)`（实参是标识符），若只按 `.add(` 裸收会把方法定义误计成一条端点；METHOD 白名单（`GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS` + 空格 + `/` 起头）天然排除它。
- **两表不相交是承重线不是碰运气**（判据②）：今天老表全非 `/api/v1`、新表全 `/api/v1`，分区是**按前缀结构性分家**。哪天有人把一条旧面端点也 `.add` 进新表、或把一条 `/api/v1` 端点写进 `matchRoute`，两表就重叠、运行时命中哪张全看瀑布顺序——而顺序这条承重关系在 diff 里看不见。判据②守的就是这根。
- 判据朝「主张与接线一致」**双向**收紧：缺哪半边（③ 主张有接线无 / ④ 接线有主张无 / ⑤ 幽灵）都报。假绿比假红贵（0007 §4.1），本仓反复栽的那族，这里宁可朝「失守」多报。
- 与「单一已声明符号有没有被消费侧接上」那一族（0101 / 0103 / 0104 / 0105）天生不同：本条是**契约主张与两张服务端路由表三方咬合的集合一致性**，不是单一符号。ui-caller-roster（0068）管的是【契约 → 渲染侧调用方】那一向，本条管的是【契约主张 → 服务端 handler 接线】这一向，两向正交、取材面互不重叠。别把本条当那五族的扩展格去建模。

## 9. 实跑读数

全量读数（在最终字节上跑；INDEX 被 check-gate 与 verify 都读，门禁绿后再改它即作废判据）：

- vitest 全量（`--exclude "test/e2e/**"`）：本条守卫 1 文件 16 发；守卫单文件 16/16。
- e2e 全量：76 passed（exit 0）＝ `test/e2e` 面 `test(` 声明数 76，基线自算、本轮 e2e 面零改动。
- check-gate：exit 0、FAIL 0；verify：SUCCESS。
- lint：两个新文件已跑 `biome check --write` 把 organizeImports/format 清到 0，全树 biome 净新增 0 error。
- 三源对账轴在最终字节上复跑：`API_ENDPOINTS` 95 = `IMPLEMENTED` 95 = 老表 21 ∪ 新表 74（不相交、无幽灵、无缺 handler）⇒ 轴对自身闭合。
- 新文件三处 arch 守卫联动（非「新增文件就该绿」，是各有那根线）：production-deps 把 `endpoint-wiring.test.ts` 登记进 **OUT_OF_SCOPE**（它 `readdirSync` 只枚举 `packages/hub/src/http` 子目录、越界探针在 `hub/src` 顶层到不了 ⇒ 天然免疫，与 0094 / 0098 / 0099 同格；扩到 `hub/src` 顶层即作废搬去 NEEDS）；lint 对新文件走「修代码不登记 LINT_BASELINE」；test-type-baseline 保持 0 类型错。
