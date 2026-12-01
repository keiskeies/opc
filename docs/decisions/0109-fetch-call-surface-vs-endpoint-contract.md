# 0109 · 前端真发出的 fetch 调用 `(METHOD, path)` 与契约 `API_ENDPOINTS` 没对账（拼错路径 = 运行时 404、拼错方法 = 运行时 405，浏览器全程沉默）

## 1. 一句话

0108 守「CSS 消费的 `var(--x)` ⟺ 真声明的 `--x`」；这一发换到**前端取数面**，开的是 `request()` / `backlogMutation()` / `api()` / 直连 `fetch` 拼出来的 URL 此前没被任何守卫对过账的那片取材面：**浏览器每一条真发出的 `(method, hub 路径) 与契约 API_ENDPOINTS 登记对不对得上`**。

承重链条和 0107/0108 同族——全是浏览器不报错的那种：group.js 与 app.js 是浏览器里的裸 JS，取数 URL 全靠字符串拼接（`API + "/tasks/" + id`、`"/api" + path`、模板串嵌 `${}`）。路径拼错一格，运行时 404；方法拼错一格，运行时 405；契约里压根没有的路径，404 或 501。这些拼接**一行都不在 tsc 的管辖范围内**——不炸、不红、不进控制台，只在某个人点开某个面板时空白。方向也要说清楚，别和已收口的族读成同一张：

- **0068 ui-caller-roster** 管【契约端点 → 有没有渲染侧调用方】（反方向；且它的 normalizePath 把 `/api/v1` 前缀**剥掉**做家族归并——本守卫**绝不复用**那把尺）；
- **0106 endpoint-wiring** 管【契约主张已实现 → 服务端两张路由表接没接 handler】；
- **本条**管【前端真发出的 `(method, path)` → 契约全集】这一向：拼出来的东西契约里没有 ⇒ 运行时 404/501，method 对不上 ⇒ 运行时 405。

失守分四臂：

- **① 读数锁（硬线）**：调用面 105 点（request 73 + backlogMutation 7 + api 23 + SSE 直连 2）、fetch 原语恰 4、契约 95——读数变了就是行为变了，先解释再动尺。
- **② 幽灵（硬线）**：静态解析出的 `(method, hub 路径)` 在契约里**连路径都没有** ⇒ 红并点名。无豁免。
- **③ 方法不匹配（硬线）**：路径在契约里有、方法没有 ⇒ 红并点名（405 的静态预演）。
- **④ DYN 点名制（双向）**：path 或 method 是变量的调用点静态判不了 ⇒ 不猜、也不算 GET，记 DYN 键 `file:enclosingFunction`；**具名才算数**，名单外冒出任何 DYN 即红，具名 DYN 消失（静态化/改名）也红。外加一张**一致性网**：四臂皆绿但静态命中 ≠103 ⇒ 有调用点静默退出了对账，兜底红。

今天的真实读数：**105 个调用点、103 条静态解析全部命中契约、0 幽灵、0 方法不匹配；2 条具名动态转发器**（`loadTeamPanel` 与 `backlogMutation` 体内）——逐条调用有契约、逐格拼法有名字。修复 = **零生产改动** + 新守卫 `test/arch/fetch-caller-contract.ts`（桥哨兵 `BRIDGE_SENTINELS` 在 `test/arch/fetch-caller-contract.ts:57`、保行号剥注释 `stripCommentsHere` 在 `test/arch/fetch-caller-contract.ts:113`、模板感知取参 `scanQuoted` 在 `test/arch/fetch-caller-contract.ts:162`、花括号配平取 options `scanOptions` 在 `test/arch/fetch-caller-contract.ts:209`、调用点采集 `collectCallSites` 在 `test/arch/fetch-caller-contract.ts:233`、SSE 采集 `collectSseSites` 在 `test/arch/fetch-caller-contract.ts:300`、路径归一 `normPath` 在 `test/arch/fetch-caller-contract.ts:315`、族映射 `hubPath` 在 `test/arch/fetch-caller-contract.ts:329`、DYN 具名键 `dynKey` 在 `test/arch/fetch-caller-contract.ts:336`、事实汇总 `collectFacts` 在 `test/arch/fetch-caller-contract.ts:357`、fetch 原语计数 `countFetchPrimitive` 在 `test/arch/fetch-caller-contract.ts:403`、主判据 `checkFetchCallerContract` 在 `test/arch/fetch-caller-contract.ts:417`）。

## 2. 复算：这一格是怎么被指出的

round429 侦察先排除候选轴（逐条见 §8），锁定「调用方 → 契约」轴后用 `.workbuddy/round429-scout/` 探针做最终测量。**取材器换代本身就是本轮最大的复算**：v3 用行正则扫 `api(` / `request(` 的调用面，在 `group.js` 第 9410 行的 SSE 模板（`${…}` 里嵌引号再嵌模板）上**漏采 4 处、还造出一条假 MISMATCH**——朴素行正则对「字符串语境内再嵌字符串」天生失明。v5 换成结构扫描：`scanQuoted`（`test/arch/fetch-caller-contract.ts:162`）逐字符走引号/反引号状态机、`${}` 内允许任意引号；`scanOptions`（`test/arch/fetch-caller-contract.ts:209`）花括号配平取 `method:` 值。判据形状（0068「零命中必须先过控制组」）：

- **桥是字面 rewrite 不是推测**：`packages/web/src/dev-server.ts:117` 的 proxy 把 `/api/xxx` → Hub 的 `/xxx`，但 `/api/v1/xxx` 原样透传。于是 `packages/web/public/group.js:13` 的 `const API = "/api/v1";` 使 group 系落到 hub 为 `/api/v1 + path`；`packages/web/public/app.js:226` 的 `fetch("/api" + path` 经 rewrite 剥前缀落到 hub 为 `path`；两处 SSE 直连（`packages/web/public/app.js:3357` 与 group.js 第 9410 行的模板版）落到 hub `/events`，对契约 `packages/contracts/src/api.ts:51` 的 `"GET /events"`。这条映射**必须字节级成立**——三枚桥哨兵（外加一枚 fetch 原语总量哨兵，`test/arch/fetch-caller-contract.ts:57`）各钉一条全仓恰现一次的字节串，改动即红逼重钉。
- **面完整性**：`packages/web/public/` 下 `fetch(` 字面量全仓恰 4 处（两处包装器定义 `packages/web/public/app.js:225` 的 `api(method, path, body)` 与 group.js 的 `request` + 两处 SSE 直连），无 XMLHttpRequest/sendBeacon/WebSocket，其余 public 文件零调用点——105 是全量不是抽查；fetch 原语多出一处时 `countFetchPrimitive`（`test/arch/fetch-caller-contract.ts:403`）先红。
- **DYN 只有两条**：`packages/web/public/group.js:3340` 的 `loadTeamPanel` 以变量喂 `request(path)`（见 `packages/web/public/group.js:3358`，喂入 /research/today、/rhythm/events）；`packages/web/public/group.js:4126` 的 `backlogMutation(path, method = "PATCH", body)` 体内再以变量喂 `request(path, {method, body})`（喂入 /backlog 家族 6 条）。键按名不按行号（`dynKey` 在 `test/arch/fetch-caller-contract.ts:336`），搬函数不漂。
- **归一**：`normPath`（`test/arch/fetch-caller-contract.ts:315`）截 query、`${…}` 与 `:param` → `{}`、尾斜杠补 `{}`；`hubPath`（`test/arch/fetch-caller-contract.ts:329`）先判 SSE 恒 `/events`、再给 group 系补 `/api/v1`——**顺序是 v5 修过的回归**，SSE 判定挪到族前缀之后 group 的 SSE 就变 `/api/v1/events` 成幽灵（变异机 `M-hub-order` 专门试了这一刀）。
- **契约分母**：`extractAllEndpoints`（0106 的 `test/arch/endpoint-wiring.ts` 导出）取 `packages/contracts/src/api.ts` 的 API_ENDPOINTS 全集 95 条 = 21 旧面 + 74 上层 `/api/v1`。

## 3. 病因：URL 是字符串拼接，全链路没有一环会报错

- 拼接发生在浏览器裸 JS 里：tsc 不收 `packages/web/public/*.js`（没有类型），biome 只查格式，浏览器只在**运行时那一刻**发请求。路径拼错的那一下不炸、不红、不进控制台——症状是某块面板空白或 toast 报错，离病因隔了好几层调用。
- 「路径在、方法错」更隐蔽：`/backlog/{}` 契约里是 PATCH，调用侧若漂成 PUT，405 只在真点那个按钮时出现；`api()` 的 method 是**第一个位参**（`packages/web/public/app.js:225`），人眼 diff 里 method 与 path 隔在相邻两参，改一漏一眼就能错开。
- 桥（dev-server rewrite + 两侧前缀）把「浏览器写的路径」与「契约登记的路径」隔成三套书写形态（`/api/v1/…`、`/api…`、契约裸路径）——任何一环改动都让对账失真，所以三枚哨兵各钉字节。
- 动态转发器是上一代「统一封装」留下的口子：`loadTeamPanel` / `backlogMutation` 把 path 当参数传，静态视角看不见喂入值。放任它 ⇒ 整族调用可以随便拼 URL 而守卫恒绿；所以走点名制并双向锁（多一条红、少一条也红）。

## 4. 落地：零生产改动，外加守卫与判据

- **修复**：无（今天 105 格全部咬合，无缺口可修；守卫只登记「调用 ⟺ 契约」的咬合关系，不擅动生产代码）。
- **守卫**：新增 `test/arch/fetch-caller-contract.ts`（结构扫描采集器 + 桥归一 + 四臂判据 + 一致性网）与 `test/arch/fetch-caller-contract.test.ts`（四段 27 发，真实树主判据那发在 `test/arch/fetch-caller-contract.test.ts:84`）。
- **名单**：DYN 具名名单内联在 `checkFetchCallerContract`（`test/arch/fetch-caller-contract.ts:417`）里，今天恰 2 条（`group.js:loadTeamPanel` / `group.js:backlogMutation`）；判据双向——名单外冒出 DYN 红、具名 DYN 消失也红。

## 5. 判据：四段二十七发，钉「调用 ⊆ 契约，且读数是读数、不是尺子跟着挪」

`test/arch/fetch-caller-contract.test.ts`（① 真实树读数锁 6 发、② 判据承重 8 发、③ 采集器取材 7 发、④ 保行号剥注释自证 6 发，共 27 发）：

| 段 | 判据 | 在最终字节上 |
| --- | --- | --- |
| ①.1 | 调用面 105 = request 73 + backlogMutation 7 + api 23 + SSE 2 | 绿 |
| ①.2 | fetch 原语恰 4（2 包装器定义 + 2 SSE 直连）⇒ 105 是全量非抽查 | 绿 |
| ①.3 | 契约 95 条；静态命中 103；幽灵与方法不匹配各 0（今天全咬合） | 绿 |
| ①.4 | DYN 恰两条具名转发器（loadTeamPanel / backlogMutation），键按名不随行号漂 | 绿 |
| ①.5 | ⭐ 主判据 `checkFetchCallerContract` 在真实树上返回空串（轴自身闭合） | 绿 |
| ①.6 | 三枚桥哨兵字节各在全仓恰现一次（改动即红，逼重钉映射） | 绿 |
| ②.1 | ⭐ 读数 ≠105 ⇒ 读数锁红（多一笔少一笔都先站住） | 绿 |
| ②.2 | ⭐ fetch 原语 ≠4 ⇒ 面完整性红（新取数原语必须进模型） | 绿 |
| ②.3 | ⭐ 契约 ≠95 ⇒ 分母红（契约动了要重新解释调用面） | 绿 |
| ②.4 | ⭐ 幽灵路径 ⇒ 硬线红并点名 | 绿 |
| ②.5 | ⭐ 方法不匹配 ⇒ 硬线红并点名 | 绿 |
| ②.6 | ⭐ 名单外冒出 DYN ⇒ 点名制红（新开动态口子必须人解释） | 绿 |
| ②.7 | ⭐ 具名 DYN 消失 ⇒ 失锚红（静态化/改名都得人来看） | 绿 |
| ②.8 | ⭐ 一致性网：四臂皆绿但命中 ≠103（有调用点静默退出对账）⇒ 兜底红 | 绿 |
| ③.1 | 默认方法 GET、options 字面量 method、位参 method 三种形状各采各的 | 绿 |
| ③.2 | 模板路径 + `${}` 内嵌引号（group.js 第 9410 行的形状）照采不误 | 绿 |
| ③.3 | options 里 `method:` 是变量 ⇒ DYN；path 是变量 ⇒ 采不到并记 why | 绿 |
| ③.4 | `api(METHOD, path)` 位参形状 + 尾随拼接（encodeURIComponent / +q）都归到路径字面量 | 绿 |
| ③.5 | hub 族映射：group 系补 /api/v1、app 系原样、SSE 恒 /events 且先于族前缀判 | 绿 |
| ③.6 | normPath 四条：query 截断、`${}`→`{}`、`:param`→`{}`、尾斜杠补 `{}` | 绿 |
| ③.7 | 合成小树端到端：命中/幽灵/方法不匹配各归各格，主判据在读数锁那支红 | 绿 |
| ④.1 | 真实树：每个调用点的 line 在【原文】同一行确有该调用（行号未漂） | 绿 |
| ④.2 | 注释里的假调用不计（不剥注释就会把死代码当成取数面） | 绿 |
| ④.3 | 剥注释不改行数（块注释塌行会把 DYN 函数名定位带偏） | 绿 |
| ④.4 | 阳性对照：`packages/web/public/app.js:93` 含引号正则字面量之后的真调用照采 | 绿 |
| ④.5 | ⭐ 真语料手术（一）：契约抹掉 GET /events 那格 ⇒ 两条 SSE 直连立刻成幽灵、命中掉到 101 | 绿 |
| ④.6 | ⭐ 真语料手术（二）：group 的 SSE 路径字面量改掉一个字符 ⇒ 调用面读数掉到 104 | 绿 |

## 6. 变异机：16 发逐线点名 + 1 控制组，判据与取材器各抹各的

对守卫**模块**抹真字节、每发单跑守卫测试（27 发）、**快照字节**回滚（不碰 git——两个新文件本轮还没提交，`git checkout --` 会把模块整个抹掉，0093–0108 反复踩的同一坑）。`.workbuddy/round429-wire-mutations.mjs`，完整输出存 `.workbuddy/round429-final-run.log`：

| 发 | 变异 | 杀它的线 | 实测 |
| --- | --- | --- | --- |
| M-check | 主判据 `checkFetchCallerContract` 恒返回空串 | ② 全部八发 + ③.7 + ④.6（判据失声全体失守） | KILLED |
| M-default | `let method = defaultMethod` 改恒 `"GET"` | ③.1 | KILLED |
| M-optmethod | options 字面量 `method: "X"` 改恒 GET | ①.3 ①.5 ③.1 ③.7 ④.5 | KILLED |
| M-dynshorthand | 简写 `{ method, body }`（无冒号）不再判 DYN | ③.3 | KILLED |
| M-dynkey | DYN 键丢函数名（退化成整文件一键） | ①.4 ①.5 | KILLED |
| M-norm-query | normPath 不截 query | ①.3 ①.5 ③.6 ④.5 | KILLED |
| M-norm-tmpl | normPath 不把 `${…}` 折成 `{}` | ①.3 ①.5 ③.6 ④.5 | KILLED |
| M-hub-order | SSE 判定挪到族前缀之后（v5 修过的回归） | ①.3 ①.5 ③.5 ④.5 | KILLED |
| M-hub-family | group 系不补 `/api/v1` 前缀 | ①.3 ①.5 ③.5 ③.7 ④.5 | KILLED |
| M-classify | 幽灵与方法不匹配两分类互换 | ③.7 ④.5 | KILLED |
| M-hit | 命中计数恒加 0 | ①.3 ①.5 ③.7 ④.5 | KILLED |
| M-strip-line | 行注释不剥 | ④.2 | KILLED |
| M-strip-block | 块注释塌行（行号错位） | ①.4 ①.5 ④.1 ④.3 | KILLED |
| M-roster-extra | 名单外 DYN 不生气（extra 恒空） | ②.6 | KILLED |
| M-roster-empty | 具名 DYN 名单清空 | ①.5 ②.7 ②.8 | KILLED |
| M-net | 一致性网恒不响（`!== 103` 改 `!== -1`） | ①.5 | KILLED |
| K1 | 只改模块头注释一行（测试不读它） | 无 | SURVIVED（控制组如预期） |

归因按 round375 / round420–428 老规矩：ANSI 剥净后逐行匹配 `×` 那行的 it 标题，16 根真实线**各自**有独立目击者。两处值得记下：**首跑 M-default 存活**——真实树里 7 处 backlogMutation 调用全部显式传方法，「默认 PATCH」这根线在真语料上压根没被观察到，剪掉它测试全体没反应；按「剪线存活 ⇒ 先怀疑测试不承重」的规矩，补的是**测试**（③.1 加了合成目击者：`backlogMutation("/backlog/1")` 省略方法必须采成 `PATCH /backlog/1`）而不是删守卫里那行默认值。**M-check 的实红面比预期宽**——预热按预期只声明了 ② 八发，实际 ④.6（手术二的读数锁）也各抓它一次：判据失声时读数锁与手术各自都不放行，归因表逐发核对过。剪线 17 根后模块 SHA 快照回滚核对一致，终跑 27/27 全绿（全表见 `.workbuddy/round429-final-run.log`）。

## 7. 红探针与坐标

红探针（最终字节 + 真语料）两枚，都在判据 ④.5/④.6 里常驻：把契约里的 `"GET /events"`（`packages/contracts/src/api.ts:51`）整格抹掉 ⇒ 两条 SSE 直连立刻成幽灵、命中 103→101；把 group.js 的 SSE 模板路径字面量改掉一个字符（`/api/events${` → `/api/eventz${`）⇒ 采集面当场掉到 104、读数锁立刻红。两种改法各自当场红，证明尺子有牙。

坐标说明：本轮**没改任何生产源文件**，只新增两个守卫文件。该守卫模块**不调 `readdirSync`**——取材面是模块里写死的三份文件（group.js / app.js / api.ts）加 0106 的 `extractAllEndpoints`，全部锁在 `packages/web/public/**` 与 `packages/contracts/src/**` 之下，走不到 `packages/hub/src` ⇒ production-deps 的 readdirSync 登记面**不命中本守卫**（它只扫调了 `readdirSync` 的 `test/arch/*.ts`），与 `color-scale` / `space-scale` / `compact-scale` / css-var-pairing 那几族同一格，无需登记。`test/arch/doc-refs.test.ts` 的 0109 SNAP 组钉机器可查坐标：桥哨兵 `test/arch/fetch-caller-contract.ts:57`、保行号剥注释 `test/arch/fetch-caller-contract.ts:113`、模板感知取参 `test/arch/fetch-caller-contract.ts:162`、options 配平取参 `test/arch/fetch-caller-contract.ts:209`、调用点采集 `test/arch/fetch-caller-contract.ts:233`、SSE 采集 `test/arch/fetch-caller-contract.ts:300`、路径归一 `test/arch/fetch-caller-contract.ts:315`、族映射 `test/arch/fetch-caller-contract.ts:329`、DYN 具名键 `test/arch/fetch-caller-contract.ts:336`、事实汇总 `test/arch/fetch-caller-contract.ts:357`、fetch 原语计数 `test/arch/fetch-caller-contract.ts:403`、主判据 `test/arch/fetch-caller-contract.ts:417`、判据入口 `test/arch/fetch-caller-contract.test.ts:84`、group 前缀 `packages/web/public/group.js:13`、动态转发器一 `packages/web/public/group.js:3340`、其转发处 `packages/web/public/group.js:3358`、动态转发器二 `packages/web/public/group.js:4126`、阳性对照 `packages/web/public/app.js:93`、api 包装器 `packages/web/public/app.js:225`、拼桥字节 `packages/web/public/app.js:226`、SSE 直连 `packages/web/public/app.js:3357`、rewrite `packages/web/src/dev-server.ts:117`、契约 SSE 格 `packages/contracts/src/api.ts:51`；散文形态坐标先例见 `test/arch/doc-refs.test.ts:2244`（group.js 第 9410 行的模板带 `${}`，SNAP 值会踩 noTemplateCurlyInString 的 lint，故只以「第 9410 行」散文出现、不进快照）。台账与 INDEX 各钉同一组（INDEX 那条摘要不引用 doc-refs 先例与 api 包装器定义那两枚，故 INDEX 前缀键少二）。散文里的方向说明、家族故事不带坐标、不进快照。

## 8. 记下来但没动的

- **本轮侦察排除的候选轴**（防重探）：① ARIA idref 配对（`aria-labelledby`/`aria-controls` 等指 `#id`）——全仓只有 1 份 HTML、60 枚 id、3 处 idref 且 0 悬空，取材面太薄不成轴；② CSS 具名结构配对（`@keyframes` 名 ⟺ `animation`、`grid-template-areas` ⟺ `grid-area`）——4 枚 keyframes 零孤儿、grid-areas 全仓 0 枚，且 animation 值实际是 `var(--dur-*)` token（0108 的尺已经盖住）；③ 朴素行正则直接扫 api() 路径——实测 0 命中（对模板/多行参数失明），这正是 v3→v5 换结构扫描的实证。
- **0068 的 normalizePath 绝不复用**：那把尺把 `/api/v1` 前缀剥掉做家族归并（服务「契约 → 有没有调用方」的反向存在性判断），本条的 hubPath 恰恰**依赖前缀存在**（透传面 vs 剥离面是桥的两条腿）。复用 = 把桥拆了再对账。同族先例：0106/0107 也各自持尺，取材可重叠、判据面各守一根线。
- **group.js 第 9410 行的模板坐标只以散文出现**：SNAP 值含 `${` 会触发 biome 的 noTemplateCurlyInString（先例 `test/arch/doc-refs.test.ts:2244`），判据 ③.2 已在测试里直接断言该形状照采，无需快照键。
- **DYN 名单不做成配置文件**：两条具名键内联在主判据里，加豁免=改守卫代码=必然过一轮测试与评审；门槛是解释不是加行。哪天 `loadTeamPanel` 的两枚喂入值（/research/today、/rhythm/events）静态化，具名失锚那支会红逼着装回静态面——名单不是黑洞。
- **喂入值本身不对账**：DYN 转发器喂什么 path 是运行期数据流问题，静态判不了 ⇒ 判不了就不装判得了（0107 `forwardsParams`、0108 `fromJsHtml` 同款显式盲区）。本条锁的是「动态口子只有这两处、且各有名字」，不是「口子喂的值合法」。
- **生产面 `fetch("…"` 硬编码字面量**（除 4 处原语外无）：若哪天有人绕过包装器直接 `fetch("https://…")` 拼外部域，`countFetchPrimitive` 的 4 会先红——但「外部域白名单」不是本条的职责，红之后人决定建模方式。

## 9. 实跑读数

全量读数（在最终字节上跑；INDEX 被 check-gate 与 verify 都读，门禁绿后再改它即作废判据）：

- vitest 全量（`--exclude "test/e2e/**"`）：223 文件 4536 passed | 6 skipped；本条守卫 1 文件 27 发；守卫单文件 27/27。
- 轴自身复跑：105 调用点（73/7/23/2）/ fetch 原语 4 / 契约 95 / 静态命中 103 / 幽灵 0 / 方法不匹配 0 / DYN 具名 2 ⇒ `checkFetchCallerContract` 返回空串。
- e2e 全量：76 passed（exit 0），本轮 e2e 面零改动。
- lint：首版两个新文件报 4 条基线外 error（format=3 + organizeImports=1，LINT_BASELINE 已清空 ⇒ 任何 error 即红）；按既有纪律修代码不登记豁免，`biome check --write` 后 0 error。test 文件留 4 条 `noTemplateCurlyInString` warning——warning 不进门禁，且与 0108 的 SNAP 值同源同规则。格式化重排行号 ⇒ SNAP/台账/INDEX 坐标全体重钉 + 整机在最终字节上重跑（§6）。
- production-deps：本守卫不调 `readdirSync`，登记面不命中（§7 已写明理由）；test-type-baseline 保持 0 类型错。
