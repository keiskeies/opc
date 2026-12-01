# 0098 · 一个 DOM 元素 id 被造出来，却被没有任何机制读

## 1. 一句话

前端造了一个元素 id（HTML 属性 `id="…"` 或 h() 构建器 / 对象字面量 `id: "…"`），却**没有任何机制读它**（CSS `#id`、`$("#id")` / `getElementById` / 选择器、`scrollToSection("id")`、`aria-*="id"` / datalist `list:"id"`、`<a href="#id">` 锚点、e2e `page.locator("#id")` 全无命中）——那枚 `id` 属性就是死字节。这是 0094 的**镜像**：0094（`dom-id-pointer`）守「JS 里 `$("#id")` 指着一个**从没被造出**的 id」，这一发反过来守「**造出来的**元素 id，被没有任何机制读」。今天这条轴复跑出 **6 枚孤儿元素 id**，已删掉（见 §4）：`themeToggleButton` / `navRail`（group.html）与 `docDrawer` / `docDraftRestore` / `docDraftDiscard` / `group-danger`（group.js）——各由「另一种机制」活着（`[data-theme-toggle]`、`aria-describedby`、`getByRole`、闭包 `onClick`），id 本身没人读。修复 = 删掉 6 枚死 id 属性（**零行为改动**：主题切换靠 `[data-theme-toggle]`、草稿两枚按钮靠闭包 `onClick`、危险卡靠 `scrollToSection` 不到它），外加一个新守卫（`test/arch/dom-id-orphan.ts`）：造法面 = public 的 html+js 里两种 `id` 造法，读法面 = public 的 css+js+html 加 e2e spec（拼成一份语料喂 5 族读法判据），承重谓词 = 「被造出、又不落在保留族、且在全部读法里 0 命中」的非空元素 id。

## 2. 复算：这一格是怎么被指出的

round418 把 0094 结出的「`#id` 死指针轴」反过来续成「**孤儿元素 id 轴**」：扫 public 的 html+js 里所有 `id="…"` / `id: "…"` 造法（95 枚 distinct 元素 id + 38 枚保留族），逐个去比对「有没有任何机制真的读它」。

取证先跑**正控制组**（0068「零命中必须先过控制组」）：朴素启发式初版把「死 id」数在一度 40（误把 15 枚 `i-*` SVG symbol 与 10 枚路由/分区数据键算成 DOM 死 id）、一度 23 反复摆。拿「**完整读者网**」权威复核后稳定下来——`i-*` 是图标 sprite 的 `<symbol id>`，经 `icon()` 助手（group.js 第 21 行 `use.setAttribute("href", \`#i-${name}\`)`）与散落的 `<use href="#i-…">` 消费、动态那枚无字面锚点；`today/board/inbox/org/budget/replay` 是 `ROUTES` 路由键（app.js:276 `ROUTES.some((r) => r.id === parsed0.page)`，经 `location.hash` 段消费）、`member/groups/roles/plugins` 是 `SETTINGS_SECTIONS` 区键（group.js:975 `SETTINGS_SECTIONS.some((s) => s.id === id)`，经 `#/settings/<section>` 消费）——**都不是 DOM 元素 id**，经「另一种机制」活着，本读法不建模，故按具名保留族放行（照 0096 `DATA_ATTR_EXEMPT` / 0097 `COMPUTED_CLASS_RESERVATION` 的具名惯例，登记表不是垃圾桶）。复核后候选收敛成 6 枚真孤儿，逐一取证后各由「另一种机制」活着但 **id 无人读**：`themeToggleButton`（theme.js:115 靠 `[data-theme-toggle]` 取、不认 id）、`navRail`（只被自己 `aria-describedby="navReorderHint"` 指到）、`docDrawer`（e2e 用 `getByRole("region",{name:"文档关联"})` 取，group.js:5431 注释明写）、`docDraftRestore`/`docDraftDiscard`（`button()` 助手闭包接 `onClick`，id 是纯属性）、`group-danger`（同上，`scrollToSection` 只认 `group-basic`/`group-seats`，不认它）⇒ **6 枚真死 id 属性**。

## 3. 病因：孤儿 id 属性是先烂在「标签侧」的那种字节，编译器与测试全无感

- 元素 id 与 0094 的 `#id` 指针、0095 的类名、0096 的 data-键一样不参与编译：tsc 与测试对 `<button id="themeToggleButton">` 这种「造了没人读」的属性无感。把功能迁到 `data-*` / 闭包 / 角色选择器之后，这枚 id 会悄悄失去一切后果——它从没被任何 `getElementById` / `$("#id")` / `#id` CSS 规则 / 锚点碰过。
- 它之所以能活过这么多轮：「这个 id 还活不活」的判据必须建模**本仓真实的造法与读法**（HTML attr + h() 字面两种造法；CSS/选择器/`$`/`getElementById`/`scrollToSection`/`aria`/datalist/锚点/e2e 一族读法），任何不建模真实配平关系的判据都会假红一片（0094/0095 反复警告的那族）。初版侦察正栽在这里：不建模 `i-*` symbol 与路由/分区数据键「经另一种机制活着」这件事，就把 38 枚活 id 误判成死。
- 下游危害：孤儿 id 会误导「按 `#themeToggleButton` 定位」的人（它从没被 id 定位过，真定位走 `[data-theme-toggle]`）、让 html/js 里堆着没人读的属性标签，且新增功能时容易误以为某个 id 有读者、绕着它写定位逻辑。

## 4. 落地：删 6 枚死 id 属性，外加守卫与判据

- **修复**：删掉 6 枚孤儿元素 id 属性（**零行为改动**——被删的每枚都确凿无人读，其功能由另一机制承载，见 §2）：
  - group.html `themeToggleButton`（第 117 行）：`<button … data-theme-toggle …>` 去掉 `id=`（theme.js:115/131 靠 `[data-theme-toggle]` 取）。
  - group.html `navRail`（第 126 行）：`<nav class="nav-rail" …>` 去掉 `id=`。
  - group.js `docDrawer`（第 5345 行）：`h("div",{class:"doc-drawer-body",id:"docDrawer"})` 去掉 id（e2e 用 `getByRole` 取）。
  - group.js `docDraftRestore` / `docDraftDiscard`（第 5542/5552 行）：`button(…,{id:"docDraftRestore"})` / `{id:"docDraftDiscard"}` 两枚去掉 extra 里的 id（闭包接 `onClick`）。
  - group.js `group-danger`（第 7675 行）：`h("section",{class:"card",id:"group-danger"})` 去掉 id（`scrollToSection` 只认 `group-basic`/`group-seats`）。
- **守卫**：新增 `test/arch/dom-id-orphan.ts`（造法面 2 种 `id` 造法；读法面 5 族读法判据 + e2e 语料；`i-*` 前缀族 + `ROUTE_SECTION_DATA_KEYS` 10 枚路由/分区键的具名保留族；承重谓词 `findOrphanDomIds` 在 `test/arch/dom-id-orphan.ts:141`）与 `test/arch/dom-id-orphan.test.ts`（四段判据，11 发）。

## 5. 判据：四段十一发，钉「造出的元素 id 真有读者」

`test/arch/dom-id-orphan.test.ts`（① 取材面非空 2 发、② 全语料 0 孤儿 2 发、③ 判据承重 5 发、④ 反向自证 2 发）：

| 段 | 判据 | 在最终字节上 |
| --- | --- | --- |
| ①-a | 造法面（group.js + group.html）与读法面（public css/js/html + e2e spec）都在，体量有下限 | 绿 |
| ①-b | 确实采到 ≥40 个 distinct 元素 id（不是 0 条取材） | 绿 |
| ②-a | ⭐ 全语料 0 枚孤儿（`i-*` 图标与路由/分区数据键已被保留族内排除，e2e 读者已进读法面） | 绿（轴自身闭合） |
| ②-b | 案发 6 枚孤儿 id 已从造法面删掉（反向字面不复现） | 绿 |
| ③-1 | 合成「造了一枚没人读的 id」必须报 1 条（判据承重） | 绿 |
| ③-2 | 造的 id 被选择器读法引用（`$("#id")`）⇒ 不报（读法承重） | 绿 |
| ③-3 | 造的 id 只被 e2e `page.locator("#id")` 定位 ⇒ 不报（e2e 读者承重，独立一根线） | 绿 |
| ③-4 | 造的 id 落在保留族（路由/分区数据键）⇒ 不报，哪怕本读法 0 命中 | 绿 |
| ③-5 | 造的 id 落在保留族（`i-*` 图标）⇒ 不报 | 绿 |
| ④-1 | 反向自证：把 `id="themeToggleButton"` 塞回 group.html（无读者）⇒ 判据当场抓那 1 枚 | 绿 |
| ④-2 | 当前读法面里也没有任何读者指 `#themeToggleButton`（确是孤儿） | 绿 |

## 6. 变异机：4 发逐线点名，源与判据各抹各的

对守卫模块抹真字节、每发单跑守卫测试、ANSI 剥净再读 `×` 归因、**快照字节**回滚（不碰 git —— 0098 的 6 枚删除 + 两个新守卫文件本轮还没提交，`git checkout --` 会退回到带孤儿 id 的 HEAD，把本轮删除与守卫一起抹掉，这是 0093/0094/0095/0096/0097 踩过的同一坑）：

| 发 | 变异 | 杀死的线 | 实测红 |
| --- | --- | --- | --- |
| M-reader | `hasAnyReader` 恒 false（读法判据抹空 ⇒ 一切造出的 id 都判孤儿） | ②-a、③-2、③-3 | 红 3 |
| M-reserved | `isReservedDomId` 恒 false（保留族抹空 ⇒ `i-*` 与路由/分区键判孤儿） | ②-a、③-4、③-5 | 红 3 |
| M-extract | `collectProducedElementIds` 恒空（取材面空转） | ①-b、②-a、③-1、④-1 | 红 10 |
| M-predicate | `findOrphanDomIds` 恒 []（承重谓词抹空） | ③-1、④-1、④-2 | 红 3 |

⚠ 各发各担一根线：M-reader 只抹「读法判据」，抹掉后 ②-a（真语料 0 孤儿）与 ③-2/③-3（被读的不报）跟着亮；M-reserved 只抹「保留族判据」，②-a 与 ③-4/③-5（落在保留族的不报）跟着亮；M-extract 把取材面整个抹空，①-b/②-a/③-1/④-1 全亮；M-predicate 把谓词抹空，③-1/④-1/④-2 亮。归因仍按 round375/round412/round415/round416/round417 老规矩：ANSI 不剥则 `×`/FAIL 行零匹配、假阴性；本发解析器先剥净再逐行匹配 `×`，4 发归因表无空表（M-reader 红 3 / M-reserved 红 3 / M-extract 红 10 / M-predicate 红 3，回滚后复跑 0 红全绿 11/11）。⚠ M-reader / M-reserved 初版误锚到函数签名上（`export function …{`），抹掉签名后原函数体悬空成语法错，套件以「转译失败」红而非「断言红」，读不出 `×` 归因（0097 M-extract 同款坑）——改成锚到 `return …` 那一行（M-reader 抹 `return forms.some(…)`、M-reserved 抹 `return id.startsWith("i-") || …`）才各担各的线。

## 7. 红探针与坐标

红探针在 HEAD（无守卫、6 枚孤儿 id 还在）+ 最终测试字节上跑：②-a 的报错体是「有造了却没人读的元素 id（照 0098 删掉那枚 id 属性，或给它接上读者）」；④-1 `expected [] to deeply contain the orphan id`（把 `id="themeToggleButton"` 塞回 group.html 后被判据当场抓出）。删掉 6 枚后同一条命令 11/11 全绿。坐标说明：本轮**改了 4 行既有生产文件**（group.html 第 117/126 行各删一个 `id=`；group.js 第 5345/5542/5552/7675 行删 id 属性），故 group.js 里**删点之后的行号会位移**（删 5542/5552 两行 extra 里的 `id` 让后续上移），新增两个守卫文件（`test/arch/dom-id-orphan.ts`/`.test.ts`，尾追）；`test/arch/doc-refs.test.ts` 的 0098 SNAP 组只钉**删点之前不动的坐标**（app.js:276 / group.js:975 / group.js 第 21 行 均在删点之前，行号不变）+ 守卫自身坐标，删点之后的坐标不重钉（同 0096「只钉删完之后仍成立的稳定坐标」）。production-deps 把 `dom-id-orphan.test.ts` 登记进 **OUT_OF_SCOPE**（造法面两根 `readdirSync` 根都在 packages/web/public 与 test/e2e，走不到 packages/hub/src，与 0094 dom-id-pointer 同格）。

## 8. 记下来但没动的

- 守卫只建模**本仓真实出现过**的 2 种造法（HTML 属性 `id="…"` 与 h()/字面量 `id: "…"`）与 5 族读法（选择器/锚点/`$`助手一族 `#id` + `getElementById` + `scrollToSection` + `aria-*`/datalist 关联 + e2e locator），朝「活」保守方向（命中任一即判活）。`querySelectorAll("#id")`、`document.querySelector("#id")` 今天 public 面 0 处单独需要——已被「选择器一族 `#id`」这枚广网覆盖（`#id` 子串即命中），不预先造分支（0093/0094/0095/0096 同款「判据宁可窄而真」）。
- 读法面**必须含 e2e**：`load-older` / `docDraftBar` / `navReorderHint` 三枚元素 id 只被 `page.locator("#…")` 定位、生产侧 0 读，不把它进取材语料就假红（这是 0094 跨文件配平同款纪律，只是 0094 配平的是「造」，这发配平的是「读」）。
- `ROUTE_SECTION_DATA_KEYS`（10 枚）与 `i-*` 前缀是**保留登记表不是垃圾桶**：今天 10 枚各写清了由谁消费（`ROUTES` 经 app.js:276、`SETTINGS_SECTIONS` 经 group.js:975；`i-*` 经 group.js 第 21 行的 `icon()` 助手）。新增一个路由/分区键或图标族时，若它也是经 hash 段 / 图标 href 消费，加进 `ROUTE_SECTION_DATA_KEYS`（或沿用 `i-` 前缀）并写明消费点，不许留成无主豁免（0096/0097 同款纪律：每枚保留条目都必须真是「另一种机制」在消费，否则保留自己就漏了）。
- 判据朝「活」保守：它只会漏报一条真孤儿 id（假绿），绝不会把活 id 误判成孤儿（假红）。假红比假绿贵（0007 §4.1），本仓反复栽的那族——所以这里宁可保守。真想把某枚已知孤儿清掉，靠 ④ 反向自证那根线：把它塞进取材面、确认判据抓得住，再动手删（这发就是拿 `themeToggleButton` 做的）。

## 9. 实跑读数

全量读数（在最终字节上跑，INDEX 被 check-gate 与 verify 都读、门禁绿后再改它即作废判据）：

- vitest 全量：212 文件全绿，4327 passed | 6 skipped（0097 基线 211 文件 / 4316 + 本条守卫 1 文件 11 发）；守卫单文件 11/11。
- e2e 全量：76 passed（exit 0）＝ `test/e2e` 面 `test(` 声明数 76，基线自算、本轮 e2e 面零改动。
- check-gate：exit 0、FAIL 0（C7 对 `docs/INDEX.md` 报 0 处轮次相对指称）；verify：SUCCESS，豁免 / 腐烂 / 采集面 token 按当前基线。
- lint：HEAD 临时 worktree（检出 0097 那个提交）对照，两侧 `--max-diagnostics=99999` biome 逐规则多重集一致＝净新增 0（两个新文件已跑 `biome check --write` 把 organizeImports/format 清到 0）。
- 孤儿元素 id 轴在最终字节上复跑：造法面 95 枚 distinct 元素 id + 38 枚保留族（`i-*` 33 + 路由/分区键 10 + … 实际按谓词内排除）/ 读法面（public + e2e）0 误报 ⇒ 0 枚真孤儿 —— 轴对自身闭合（案发 6 枚已删）。
- 新文件三处 arch 守卫联动（非「新增文件就该绿」，是各有那根线）：production-deps 把 `dom-id-orphan.test.ts` 登记进 OUT_OF_SCOPE（两根 `readdirSync` 都在 web/public 与 test/e2e，与 0094 dom-id-pointer 同格）；lint 对新文件走「修代码不登记 LINT_BASELINE」；test-type-baseline 保持 0 类型错。
