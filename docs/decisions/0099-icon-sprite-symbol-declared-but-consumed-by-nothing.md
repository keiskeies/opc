# 0099 · 一枚 SVG 图标 symbol 被声明，却被没有任何消费路径接住

## 1. 一句话

前端在 group.html 的图标 sprite 里声明了 `<symbol id="i-x">`，却**没有任何消费路径接住它**——既没有字面 `<use href="#i-x">`（html 静态或 js 模板串拼出来的 use href），也没有会喂进动态锚点 `#i-${name}` 的裸字符串字面量 `"x"`（`icon("x")` / `iconButton("x",…)` / `iconTool("x",…)` / `docKindIcons` 值表，任一都得把图标名 `x` 写成字面量）——那枚 `<symbol>` 就是死字节。这是 0098 的**收尾追问**：0098（`dom-id-orphan`）守「被造出的元素 id 没有任何机制读」，但它对 `i-*` 图标族只能**整族保留**——因为 sprite 里那枚动态的 `icon()` 助手（group.js 第 21 行 `use.setAttribute("href", \`#i-${name}\`)`）没有字面锚点，0098 无法区分哪枚 `i-*` 真的没人用，只能全族放行。这一发把那枚「无字面锚点」追问下去，把 0098 整族保留的 `i-*` **收紧成逐枚可查**：今天这条轴复跑出 **2 枚孤儿 symbol**，已删掉（见 §4）：`i-download` / `i-volume`（group.html）——全仓无 `<use href="#i-download">`、无 `icon("download")`，连字符串字面 `"download"` / `"volume"` 都 0 命中。修复 = 删掉 2 枚死 `<symbol>`（**零行为改动**：删的每枚都确凿无人用，26 枚活 symbol 各由字面 `<use>` 目标或喂进动态锚点的裸字符串接住），外加一个新守卫（`test/arch/icon-orphan.ts`）：造法面 = group.html 的 `<symbol id="i-…">`，读法面 = public 的 js+html+css 加 e2e spec（拼成一份语料喂 2 族消费路径判据），承重谓词 = 「被声明、却没有任何消费路径（既非 `<use>` 目标、也无裸字符串喂进动态锚点）」的非空 symbol。

## 2. 复算：这一格是怎么被指出的

round419 把 0098 结出的「`i-*` 图标整族保留」追问成「**逐枚可查**」：0098 的 `dom-id-orphan` 判据对 `i-*` 前缀无条件放行（`isReservedDomId` 里 `id.startsWith("i-")`），因为它建模不了那枚动态 `icon()` 助手——sprite 里每个 `<symbol id="i-x">` 要么被某个字面 `<use href="#i-x">` 指到（静态可查），要么被 `icon("x")` / `docKindIcons` 值表这类**把图标名写成裸字符串**的路径经 `#i-${name}` 动态消费（无字面锚点，只能查「那个名字 `x` 作为字符串出现没有」）。

取证先跑**正控制组**（0068「零命中必须先过控制组」）：朴素「只数字面 `<use href="#i-x">` 命中」初版把 26 枚活 symbol 误判成 10 枚死（`i-send` / `i-close` / `i-check` / `i-tree` 等只被 `icon(name)` / 值表喂进动态锚点、没有字面 `<use>`，却被算成死）。补上「**裸字符串字面量也是消费路径**」那一族（覆盖 `icon()` 首参、`iconButton()` / `iconTool()` 首参、`docKindIcons` 值表 group.js:151 `const docKindIcons = {`，它们都把图标名写成字面量）后收敛下来——候选只剩 2 枚真孤儿：`i-download`（`<use href="#i-download">` 全仓 0 处、`icon("download")` 0 处、连字符串 `"download"` 都 0 命中）、`i-volume`（同上，`"volume"` 字面 0 命中）⇒ **2 枚真死 symbol**。其余 26 枚各有一条消费路径接住（字面 `<use>` 目标或裸字符串喂进动态锚点），不误报。

## 3. 病因：死 symbol 是先烂在「sprite 声明侧」的那种字节，编译器与测试全无感

- `<symbol id="i-download">` 与 0098 的孤儿元素 id、0095 的死类名、0096 的死 data-键一样不参与编译：tsc 与测试对「声明了没人 `<use>` 的 symbol」无感。删掉一个没人引用的 `<symbol>` 字节日志上完全看不见——它从没被任何字面 `<use href>` 指到、也没被任何把名字写成字面量的 `icon(...)` 调用过。
- 它之所以能活过这么多轮：「这枚 symbol 还活不活」的判据必须建模**本仓真实的消费路径**（一族字面 `<use href="#i-x">` + 一族「裸字符串 `x` 喂进动态 `#i-${name}` 锚点」），任何不建模真实配平关系的判据都会假红一片（初版正栽在这里：只查 `<use>` 命中，把 10 枚靠动态锚点活着的 symbol 误判成死）。裸字符串那一族是承重关键——`docKindIcons`（group.js 第 151 行起那张 kind → symbol 名值表）与 `icon(error ? "close" : "check")` 这类三元实参，都不留下字面 `<use>`，只会留下那个裸字符串字面量；不建模它，判据就把这些活 symbol 全判死。
- 下游危害：死 symbol 会误导「按 `#i-download` 取图标」的人（它从没被任何地方取过，真取的是别的 symbol）、让 sprite 里堆着没人用的 `<symbol>` 标签（每枚一行 path 字节），且新增功能时容易误以为某枚 symbol 可用、引用一个从不渲染的东西。

## 4. 落地：删 2 枚死 symbol，外加守卫与判据

- **修复**：删掉 2 枚孤儿 `<symbol>`（**零行为改动**——被删的每枚都确凿无任何消费路径，见 §2）：
  - group.html `i-download`：`<symbol id="i-download" viewBox="0 0 24 24">…</symbol>` 整行删（全仓 0 处 `<use href="#i-download">`、0 处 `icon("download")`、0 处字符串字面 `"download"`）。
  - group.html `i-volume`：`<symbol id="i-volume" viewBox="0 0 24 24">…</symbol>` 整行删（同上，`"volume"` 字面 0 命中）。
  删完 sprite 剩 26 枚活 symbol，全部有消费路径接住。
- **守卫**：新增 `test/arch/icon-orphan.ts`（造法面 1 种 `<symbol id="i-…">`；读法面 2 族消费路径判据——`#i-x` 字面 `<use>` 目标 + `"x"`/`'x'` 裸字符串喂进动态锚点，e2e 语料进取料；承重谓词 `findOrphanIconSymbols` 在 test/arch/icon-orphan.ts:105）与 `test/arch/icon-orphan.test.ts`（四段判据，11 发）。

## 5. 判据：四段十一发，钉「声明的 symbol 真有消费路径」

`test/arch/icon-orphan.test.ts`（① 取材面非空 2 发、② 全语料 0 孤儿 2 发、③ 判据承重 5 发、④ 反向自证 2 发）：

| 段 | 判据 | 在最终字节上 |
| --- | --- | --- |
| ①-a | 造法面（group.html）与读法面（public css/js/html + e2e spec）都在，体量有下限 | 绿 |
| ①-b | 确实采到 ≥20 个 distinct 图标 symbol（不是 0 条取材） | 绿 |
| ②-a | ⭐ 全语料 0 枚孤儿（26 枚活 symbol 全被 `<use>` 目标或喂进动态锚点的裸字符串接住） | 绿（轴自身闭合） |
| ②-b | 案发 2 枚孤儿 symbol 已从 sprite 删掉（反向字面不复现） | 绿 |
| ③-1 | 合成「声明了一枚没消费路径的 symbol」必须报 1 条（判据承重） | 绿 |
| ③-2 | 声明的 symbol 是字面 `<use>` 目标（`#i-live`）⇒ 不报（`<use>` 消费路径承重） | 绿 |
| ③-3 | 声明的 symbol 被裸字符串喂进动态 `#i-${name}` 锚点（`icon("send")`）⇒ 不报（**承重：判据没退化成只看 `<use>`**） | 绿 |
| ③-4 | 同一条判据对 `<use>` 目标也成立（`isIconSymbolConsumed` 直验） | 绿 |
| ③-5 | 裸字符串消费路径承重（`docKindIcons = { mindmap: "tree" }` 判活，无 `<use>` 也判活） | 绿 |
| ④-1 | 反向自证：把 `<symbol id="i-download">` 塞回 sprite（无消费路径）⇒ 判据当场抓那 1 枚 | 绿 |
| ④-2 | 当前读法面里也没有任何消费路径指 `i-download`（确是孤儿） | 绿 |

## 6. 变异机：4 发逐线点名，源与判据各抹各的

对守卫模块抹真字节、每发单跑守卫测试、ANSI 剥净再读 `×` 归因、**快照字节**回滚（不碰 git —— 0099 的 2 枚删除 + 两个新守卫文件本轮还没提交，`git checkout --` 会退回到带孤儿 symbol 的 HEAD，把本轮删除与守卫一起抹掉，这是 0093/0094/0095/0096/0097/0098 踩过的同一坑）：

| 发 | 变异 | 杀死的线 | 实测红 |
| --- | --- | --- | --- |
| M-consumed | `isIconSymbolConsumed` 恒 false（消费判据抹空 ⇒ 26 枚全判孤儿） | ②-a、③-2、③-3、③-4、③-5 | 红 5 |
| M-extract | `collectDeclaredIconSymbols` 改名摘线（取材面空转 ⇒ `distinctDeclared` / `findOrphan` 都落空） | ①-b、②-a、②-b、③-1、③-2、③-3、④-1、④-2 | 红 8 |
| M-predicate | `findOrphanIconSymbols` 恒 []（承重谓词抹空） | ③-1、④-1、④-2 | 红 3 |
| M-def | `DEF_RE` 正则加不可命中前缀（声明面采不到任何 symbol） | ①-b、③-1、④-1、④-2 | 红 4 |

⚠ 各发各担一根线：M-consumed 只抹「消费判据」，抹掉后 ②-a（真语料 0 孤儿）与 ③-2/③-3/③-4/③-5（有消费路径的不报）全亮；M-extract 把取材面整个摘线，①-b/②-a/②-b/③ 全亮；M-predicate 把承重谓词抹成恒 []，③-1/④-1/④-2 亮；M-def 把声明面正则抹到采不到东西，①-b/③-1/④-1/④-2 亮。归因仍按 round375/round412/round415/round416/round417/round418 老规矩：ANSI 不剥则 `×`/FAIL 行零匹配、假阴性；本发解析器先剥净再逐行匹配 `×`，4 发归因表无空表（M-consumed 红 5 / M-extract 红 8 / M-predicate 红 3 / M-def 红 4，回滚后复跑 0 红全绿 11/11）。

## 7. 红探针与坐标

红探针在 HEAD（无守卫、2 枚孤儿 symbol 还在）+ 最终测试字节上跑：②-a 的报错体是「有声明了却没任何消费路径的 `<symbol>`（照 0099 删掉那枚，或给它接上读者）」；④-1 `expected [] to deeply contain the orphan symbol`（把 `<symbol id="i-download">` 塞回 group.html 后被判据当场抓出）。删掉 2 枚后同一条命令 11/11 全绿。坐标说明：本轮**改了 group.html 两行**（第 82 / 85 行各删一枚 `<symbol>`；sprite 声明都在文件顶部，删掉后**不影响任何被引用文件的行号**——group.html 是 `.html`，doc-refs 机器不查，见 §9），新增两个守卫文件（`test/arch/icon-orphan.ts`/`.test.ts`，尾追）；`test/arch/doc-refs.test.ts` 的 0099 SNAP 组只钉**机器可查的坐标**（group.js:151 `docKindIcons` 值表、`test/arch/icon-orphan.ts:105` 承重谓词），`icon()` 助手那一行（group.js 第 21 行，含 `${name}` 插值）写成非坐标散文，不造会触发 noTemplateCurlyInString 的 SNAP 值。production-deps 把 `icon-orphan.test.ts` 登记进 **OUT_OF_SCOPE**（两根 `readdirSync` 根都在 packages/web/public 与 test/e2e，走不到 packages/hub/src，与 0094 dom-id-pointer / 0098 dom-id-orphan 同格）。

## 8. 记下来但没动的

- 守卫只建模**本仓真实出现过**的 1 种造法（group.html 的 `<symbol id="i-…">`）与 2 族消费路径（字面 `<use href="#i-x">` + 裸字符串字面量喂进动态 `#i-${name}` 锚点），朝「活」保守方向（命中任一即判活）。`<use>` 的其它写法（`<use xlink:href>`、`<use href="#i-x" …>` 带额外属性）今天 public 面 0 处单独需要——已被「`#i-x` 后跟引号」这枚广网覆盖（子串即命中），不预先造分支（0093/0094/0095/0096/0097/0098 同款「判据宁可窄而真」）。
- 读法面**必须含 e2e**：e2e spec 里若按名取图标（`page.locator` 定位某枚图标后断言）也算读者，不把它进取材语料就假红（这是 0098 跨文件配平同款纪律，只是 0098 配平的是「读」的 `#id`，这发配平的是「消费路径」的裸字符串与 `<use>` 目标）。
- **0098 的 `i-*` 整族保留现在有了精确化**：0098 对 `i-*` 是「前缀无条件放行」（建模不了动态锚点），0099 把它收紧成「逐枚查有没有消费路径」。两者不冲突——0098 那枚 `dom-id-orphan` 判据继续把 `i-*` 整个前缀当保留族放行（它本来就不建模 symbol 消费），0099 另开一条更细的轴专查 symbol。哪天有人往 sprite 加新 `<symbol id="i-x">` 却忘了接消费路径，0099 会红逼他接上；0098 不会因此误报（它继续整族放行）。
- 判据朝「活」保守：它只会漏报一条真孤儿 symbol（假绿），绝不会把活 symbol 误判成孤儿（假红）。假红比假绿贵（0007 §4.1），本仓反复栽的那族——所以这里宁可保守。真想把某枚已知孤儿清掉，靠 ④ 反向自证那根线：把它塞进取材面、确认判据抓得住，再动手删（这发就是拿 `i-download` 做的）。

## 9. 实跑读数

全量读数（在最终字节上跑，INDEX 被 check-gate 与 verify 都读、门禁绿后再改它即作废判据）：

- vitest 全量：213 文件全绿，4338 passed | 6 skipped（0098 基线 212 文件 / 4327 + 本条守卫 1 文件 11 发）；守卫单文件 11/11。
- e2e 全量：76 passed（exit 0）＝ `test/e2e` 面 `test(` 声明数 76，基线自算、本轮 e2e 面零改动。
- check-gate：exit 0、FAIL 0（C7 对 `docs/INDEX.md` 报 0 处轮次相对指称）；verify：SUCCESS，豁免 / 腐烂 / 采集面 token 按当前基线。
- lint：HEAD 临时 worktree 对照，两侧 `--max-diagnostics=99999` biome 逐规则多重集一致＝净新增 0（两个新文件已跑 `biome check --write` 把 organizeImports/format 清到 0）。
- 孤儿 icon symbol 轴在最终字节上复跑：造法面 26 枚活 symbol（案发 2 枚 i-download/i-volume 已删）/ 读法面（public + e2e）0 误报 ⇒ 0 枚真孤儿 —— 轴对自身闭合。
- 新文件三处 arch 守卫联动（非「新增文件就该绿」，是各有那根线）：production-deps 把 `icon-orphan.test.ts` 登记进 OUT_OF_SCOPE（两根 `readdirSync` 都在 web/public 与 test/e2e，与 0094 / 0098 同格）；lint 对新文件走「修代码不登记 LINT_BASELINE」；test-type-baseline 保持 0 类型错。
