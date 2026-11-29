# 0096 · JS 往元素 dataset 上写的一个键，既没被任何 CSS 属性选择器引用、也没被任何 JS 读回

## 1. 一句话

`packages/web/public/group.js` 的 `applyPersonalStatus()`（把决策人的个人在线状态落到头像那枚 profile 按钮）里，案发那行（删掉后第 9366 行位置）`$(".profile-button").dataset.personalStatus = state.personalStatus` 往 DOM 元素上写了一个 `data-personal-status` 键（`dataset.personalStatus` 被 DOM 规范化成属性 `data-personal-status`），但全仓**没有任何一条 CSS 属性选择器引用 `[data-personal-status]`/`attr(personal-status)`、也没有任何一处 JS 读回它**（`dataset.personalStatus` 非赋值位置 0 命中、`dataset["personalStatus"]` 0 命中）——同一函数的三行兄弟写各自都有真消费者：`:9363` 的 `$("#personalStatus").value`（`<select>` 的 value）、`:9364` 的 `$("#profileStatusDot").className`（状态点配色）、`:9365` 的 `$("#profileStatusText").textContent`（可见文案），只有这一笔 dataset 拷贝没人读，是个静默空写。这是 0092/0093/0094/0095 同一家族（指针落空）的 data-attribute 变体：0095 是 `classList.*("cls")` 写一个既没 CSS 规则引用、也没 JS 读回的类名，这一发是 `dataset.X = …` 写一个既没 CSS 属性选择器、也没任何 JS 读回的 data-键。修复 = 删掉死的那一行 + 一个能机械证伪这类空写的守卫（`test/arch/data-attr-write.ts`）：语料 5 个被写出的 distinct data-键（`draftBody`/`mode`/`theme`/`themeState`/`nextTheme`，共 9 处写）/ 3 个有真消费者（`draftBody`/`mode`/`theme` 靠 JS 读回或 CSS `[data-x]` 保住）/ 2 个文档化保留位（`themeState`/`nextTheme`，`theme.js:124` 明写「保留在 dataset 上备查」，点名单独放行），空写 1 个（即 `personalStatus`，案发那行删后归零），判据靠一张小豁免表把两个保留位点名放行。

## 2. 复算：这一格是怎么被指出来的

round416 把 0095 结出的「CSS 类名指针落空轴」续成「data-attribute 指针落空轴」：扫 `packages/web/public` 顶层 4 个 `.js`（`group.js`/`app.js`/`markdown.js`/`theme.js`）里 `dataset.X = …` 的**点号驼峰赋值**写（9 处 / 5 个 distinct 键），逐个去比对「有没有任何机制让它产生可观测后果」——要么有某个 `.css` 里出现对应的属性选择器 `[data-<kebab>]` / `attr(<kebab>)`（写上去才会改变渲染），要么有一处 JS 读回（`dataset.X` 非赋值位置 / `dataset["X"]` 方括号读）。取证先跑**正控制组**（0068「零命中必须先过控制组」）：5 个写键里 3 个被真消费者保住（`draftBody` 被 group.js:5095/9534 `dataset.draftBody` 读走驱动逻辑、`mode` 被 group.css:1091-1097 的 `[data-mode=…]` 属性选择器吃、`theme` 被 theme.js:37 `root().dataset.theme` 读回 + group.css:195 的 `[data-theme=…]` 吃）、2 个是文档化保留位（`themeState`/`nextTheme`，`theme.js:123`/`:125` 写、`:124` 明写「保留在 dataset 上备查」），**1 个两头都没有**（`personalStatus`，案发那一行写，删掉后原第 9366 行位置）。

关键取证：初版侦察用启发式正则（凡 `data-<kebab>` 在 CSS 或 JS 里 grep 0 命中就报「dangling」）把 6 个键列成「疑似死写」，但拿 grep 权威复核后其中 `data-draftBody`/`data-theme`/`data-mode` 全有真消费者（启发式的跨文件 kebab 配平漏了），只有 `data-personal-status` 是真死写。这正是 0094/0095 那个「判据若不建模本仓真实配平关系就假红一大片」的 data-attribute 版：**写侧是驼峰 `dataset.personalStatus`、消费侧（CSS）是 kebab `data-personal-status`，跨语料配平必须做驼峰→kebab 归一，否则把活线误判成死线**。

## 3. 病因：data-键写是最先腐烂的坐标之一，没有消费者/读者就静默空转

- data-键跟 0094 的 id、0095 的类名一样不参与编译：tsc 与测试对 `dataset.personalStatus = …` 无感。改样式、删节点、把状态迁到 `<select>` value / 状态点 class / 可见文案之后，这个 dataset 拷贝会悄悄失去一切后果。
- 它之所以能活过这么多轮：`applyPersonalStatus()` 的三行兄弟写（`<select>` value、状态点 className、可见文案）各自都在干活，`.profile-button` 那一笔 dataset 拷贝是「顺手也存一份」的冗余镜像，写上去没人读、CSS 也没样式吃它——不崩、不影响功能，读者看不出它没在干任何事。
- 下游危害（比 0094/0095 略轻、但同形）：将来给 `[data-personal-status]` 补一条 CSS 规则去「驱动」某样式的人会困惑（它从没被任何规则读过，值也不保证刷新）；或有人 grep `[data-personal-status]` 找样式 0 命中、grep `dataset.personalStatus` 找读者 0 命中，误判「按钮的在线状态没有落 data-键」而重复造一份。

## 4. 落地：删一行空写，外加守卫与判据

- **修复**：删掉 `applyPersonalStatus()` 里 `$(".profile-button").dataset.personalStatus = state.personalStatus;` 这一行（它写一个既没 CSS 属性选择器读、也没 JS 读回的 data-键，纯空写），保留同函数的 `$("#personalStatus").value = …`（`packages/web/public/group.js:9360`）与紧邻的状态点 `$("#profileStatusDot").className`（`group.js` 的下一行）、可见文案 `$("#profileStatusText").textContent`（再下一行，一行未动）三行。
- **守卫**：新增 `test/arch/data-attr-write.ts`（写 1 种点号驼峰赋值形态 + 消费者 2 种：CSS 属性选择器引用 / JS 非赋值读回，跨文件驼峰→kebab 归一配平；带一张 2 枚的文档化保留位豁免表 `DATA_ATTR_EXEMPT`）与 `test/arch/data-attr-write.test.ts`（四段判据，11 发）。守卫语料面 = 顶层 4 个手写 `.js`（writer）+ 递归全部 `.css` 含 vendor（justifier）。

## 5. 判据：四段十一发，钉「JS 写出去的 data-键真有消费者或读者」

`test/arch/data-attr-write.test.ts`（① 取材面非空、② 全语料 0 空写、③ 判据承重 5 发、④ 真语料锚点 + 反向自证 3 发）：

| 段 | 判据 | 在 HEAD（案发字节）上 |
| --- | --- | --- |
| ①-a | 取材面非空（4 个手写 writer + 主 CSS justifier）——漏扫会让 ② 恒绿 | 绿 |
| ①-b | 确实采到 ≥4 个 distinct data-键写（不是 0 条取材） | 绿 |
| ② | 全语料 0 条空写（`personalStatus` 案发那行删后归零；`themeState`/`nextTheme` 走豁免表） | 红（1 条 `personalStatus`） |
| ③-1 | 合成「写一个没被引用也没被读的键」必须报 1 条 | 绿（判据承重） |
| ③-2 | 写一个被 CSS 属性选择器（kebab）引用过的键 ⇒ 不报（驼峰→kebab 归一承重） | 绿 |
| ③-3 | 写一个被 JS 读回过的键 ⇒ 不报（js 读者判据承重） | 绿 |
| ③-4 | 把键拿去比较/取值（`===`/`??`/传参）都算读，不误判成死写 | 绿 |
| ③-5 | 驼峰写对应 kebab 属性选择器仍算被引用（防假红，0007 §4.1） | 绿 |
| ④-1 | 5 个真键（`draftBody`/`mode`/`theme` 靠 JS 读回/CSS 保住 + `themeState`/`nextTheme` 文档化保留位）不被误报 | 绿（HEAD 也绿，读者/豁免保住它们） |
| ④-2 | 把案发那天的 `dataset.personalStatus` 写塞回去 ⇒ 判据当场抓 | 绿（证反向也抓得住） |
| ④-3 | 当前语料里已无 `dataset.personalStatus` 写（案发字面不复现） | 红 |

## 6. 变异机：4 发逐线点名，源与判据各抹各的

对守卫模块抹真字节、每发单跑守卫测试、ANSI 剥净再读 `×` 归因、**快照字节**回滚（不碰 git —— 0096 的 group.js 修与两个守卫文件本轮还没提交，`git checkout --` 会退回到带 `personalStatus` 空写的 HEAD 版本，把本轮修抹掉，这是 0093/0094/0095 踩过的同一坑）：

| 发 | 变异 | 杀死的线 |
| --- | --- | --- |
| M-css | `isDataAttrReferencedInCss` 恒 false（CSS 判据抹空） | ②、③-2、③-5、④-1 |
| M-jsread | `isDataAttrReadInJs` 恒 false（JS 读者判据抹空） | ②、③-3、③-4、④-1 |
| M-kebab | CSS 匹配用驼峰而非 kebab（归一抹空，活线假红） | ③-2、③-5 |
| M-predicate | `findDeadDataAttrWrites` 恒 []（承重谓词抹空） | ③-1、④-2 |

⚠ M-css / M-jsread / M-kebab 各只杀它那一支消费者判据：M-css 把 CSS 判据整个抹掉后 ③-2（kebab 引用）/③-5（链式 kebab）/④-1（真键不误报）跟着红；M-jsread 把 JS 读者判据抹掉后唯一靠读者保住的 `draftBody`/`mode` 会漏判；M-kebab 只让 CSS 匹配「认不出驼峰↔kebab 归一」，③-3/④（纯 JS 读者）仍绿、只有 ③-2/③-5 亮——各发各担一根线，不是每发都杀满（0087/0093/0095 同款纪律）。
⚠ 归因仍按 round375/round412/round415 老规矩：ANSI 不剥则 `×`/FAIL 行零匹配、「有形式没内容」的假阴性；本发解析器先剥净再逐行匹配 `×`，4 发归因表无空表（M-css 红 4 / M-jsread 红 4 / M-kebab 红 2 / M-predicate 红 2，回滚后复跑 0 红全绿）。

## 7. 红探针与坐标

红探针在 HEAD（案发）字节 + 最终测试字节上跑：② 的报错体是「`group.js` 的案发第 9366 行 `dataset.personalStatus`（`personalStatus`）被报出」；④-3 `expected [ { attr: "personalStatus", … } ] to deeply equal []`。把案发那行塞回**真 group.js** 再单跑，②/④-2/④-3 三发同红、② 报出的正是那条 `dataset.personalStatus` 写。修复后同一条命令 11/11 全绿。坐标说明：本轮对 group.js 是**删一行**（案发第 9366 行，无新增、后续行号上移 1 行——N≥9367 全 −1，重钉只认 HEAD 面旧坐标：`9721→9720`/`9755→9754`/`9758→9757` 三枚坐标在 4 个决策台账 + INDEX + SNAP 面合计搬键、永不改值）；新增两个守卫文件（尾追，不进既有文件行号面）；production-deps 把 `data-attr-write.test.ts` 登记进 **OUT_OF_SCOPE**（取材全在 `packages/web/public` 之下——顶层 `.js` writer + 递归 `.css` justifier——到不了 `packages/hub/src`，与 0094 dom-id-pointer / 0095 css-class-pointer 同格）。

## 8. 记下来但没动的

- 守卫只建模**本仓真实出现过**的 1 种写（`dataset.X = …` 点号驼峰赋值，语料里全部公开写都是这个形态）与 2 种消费者（CSS 属性选择器 `[data-<kebab>]`/`attr(<kebab>)` / JS 非赋值读回）。`el.dataset[x] = …` 方括号写、`setAttribute("data-x", …)` 今天 public 面 0 处，不预先造分支——哪天写了再扩（0093/0094/0095 同款「判据宁可窄而真」）。
- writer 语料只收**顶层手写 4 个 `.js`**，vendor 子目录（quill/xspreadsheet）不收：那是第三方代码，不是我们的指针。justifier 侧的 CSS 仍递归含 vendor（多搜一片无害，消费者是谁都算）。
- `themeState`/`nextTheme` 这两枚是**刻意留的挂钩**不是漏读：theme.js:124 明写「next 供宿主（可选）渲染文字标签；目前图标即语义，保留在 dataset 上备查」，它们今天确实 0 读者但那是有意为之。判据带一张 `DATA_ATTR_EXEMPT` 小豁免表把它们点名单独放行（每枚都必须真是一个 writer，否则豁免自己就漏了）——跟 0094 建模 h() 造法保活 id、0007 §4.1「假红比假绿贵」是同一格：宁可点名列出「我为什么放过它」，也不把活线误判成死线恒红。
- 写 vs 读的判别：一个 `dataset.X` 引用后面（允许空白）紧跟单个 `=` 且不是 `==`/`===`/`+=` 才算写，其余（比较、取值、传参、一元）一律算读。初版探针把 `dataset.ghostStatus = …`（`=` 前有空白）误判成读，改成 `slice(refEnd).match(/^\s*(={2,}|=)/)` 后判别才稳（round416 变异机 M-jsread 那根线就靠它承重）。
- 将来若某条 CSS 属性选择器被删、它驱动的那个 data-键又没有 JS 读者，本守卫的 ② 会当场红——那是它该红的时候（0094/0095 §8 同款：活线没了，死写才真的死）。

## 9. 实跑读数

全量读数（在最终字节上跑，INDEX 被 check-gate 与 verify 都读、门禁绿后再改它即作废判据）：

- vitest 全量：210 文件全绿，4305 passed | 6 skipped（0095 基线 209 文件 / 4294 + 本条守卫 1 文件 11 发）；守卫单文件 11/11。
- e2e 全量：76 passed（exit 0）＝ `test/e2e` 面 `test(` 声明数 76，基线自算、本轮 e2e 面零改动。
- check-gate：exit 0、FAIL 0（C7 对 `docs/INDEX.md` 报 0 处轮次相对指称）；verify：SUCCESS，豁免 50 / 腐烂 0 / 采集面 760 token、723 文件（+1 是本台账），分项和 760＝token 760、提交引用 511 条。
- lint：HEAD 临时 worktree（检出 0095 那个提交）对照，两侧 `--max-diagnostics=99999` biome 逐规则多重集一致（各 115 warnings，50 个 noNonNullAssertion / 26 noTemplateCurlyInString / 12 noUnusedVariables / 12 useOptionalChain / 8 noUnusedImports / 3 noExplicitAny / 3 noUnusedFunctionParameters / 1 useMathMinMax）＝净新增 0（两个新文件已跑 `biome check --write` 把 organizeImports/format 清到 0）。
- data-attribute 轴在最终字节上复跑：写键 5 个 distinct（9 处）/ 空写 0 / 真消费者保住 3 个 + 文档化保留位 2 个 0 误报 —— 轴对自身闭合。
- 新文件三处 arch 守卫联动（非「新增文件就该绿」，是各有那根线）：production-deps 把 `data-attr-write.test.ts` 登记进 OUT_OF_SCOPE（取材根锁在 `packages/web/public`，到不了 hub/src）；lint-baseline 对两个新文件跑 `biome check --write` 清到 0（走「修代码不登记 LINT_BASELINE」）；test-type-baseline 保持 0 类型错。
