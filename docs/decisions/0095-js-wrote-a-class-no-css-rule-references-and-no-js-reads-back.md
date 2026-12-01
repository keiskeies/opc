# 0095 · JS 往元素上写的一个类名，既没被任何 CSS 规则引用、也没被任何 JS 读回

## 1. 一句话

`packages/web/public/group.js` 的 `applyDocListCollapse()`（文档编辑页把左栏让给正文那个开关）里，案发那行（删掉后第 1913 行位置）`toggle.classList.toggle("is-collapsed", collapsed)` 写了一个 `.is-collapsed` 类名上去，但全仓**没有任何一条 CSS 规则引用 `.is-collapsed`、也没有任何一处 JS 读回它**（`classList.contains`/`indexOf` 都 0 命中）——真实的折叠视觉由 `.workspace.list-collapsed` 完成（`packages/web/public/group.css:621`），按钮的折叠态已由 `aria-expanded`/`aria-label`/`title` 三样承载，于是这一笔是个静默空写。这是 0094 同一家族（指针落空）的 CSS 类名变体：0094 是 JS `$("#id")` 指着从未被造出的 id，这一发是 JS `classList.*("cls")` 写着一个既没消费者（CSS）也没读者（JS）的类名。修复 = 删掉死的那一行 + 一个能机械证伪这类空写的守卫（`test/arch/css-class-pointer.ts`）：语料 19 个被写出的类名 / 18 个有消费者或读者 / 空写 1 个（`is-collapsed`），判据窄到不需要豁免。这正是 0094 §8 明写「归人工」的那根轴（类名没有集中的定义清单，配平判据不成立）——本发把它收窄成一条**可机械证伪的窄判据**：JS 写出去的类名，必须至少被 ① 一条 CSS 规则引用、或 ② 一处 JS 读回，二者居其一。

## 2. 复算：这一格是怎么被指出来的

round415 把 0094 结出的「DOM 指针落空轴」续成「CSS 类名指针落空轴」：扫 `packages/web/public` 顶层 4 个 `.js`（`group.js`/`app.js`/`markdown.js`/`theme.js`）里 `classList.add/remove/toggle("…")` 的**字面量**类名写（19 个 distinct），逐个去比对「有没有任何机制让它产生可观测后果」——要么有 `.x` 出现在某条 CSS 规则里（写上去才会改变渲染），要么有 `classList.contains("x")`/`indexOf("x")`（写上去才会被读走）。取证先跑**正控制组**（0068「零命中必须先过控制组」）：19 个写类名里 18 个被 CSS 判据保住（`list-collapsed`/`list-open`/`nav-collapsed`/`rich-editor`/`admin-*` 等都有 `.x` 规则）、1 个被 JS 读回保住（`.closed` 由 `classList.contains("closed")` 读走）、**1 个两头都没有**（`is-collapsed`）。

关键取证：初版 CSS 引用判定用了「`.x` 前必须是非字符边界」，结果把 `.workspace.list-collapsed` 这种**链式选择器**误判成「没被引用」（`.list-collapsed` 的 `.` 前面是字母 `e`，不是边界），17 个真类名集体假红、整条守卫从出生就不可信（0007 §4.1「假红比假绿贵」）。修法是 CSS 引用判定只用**尾负向** `\.x(?![\w-])`（防被更长的类名误吞）、**不要求前导边界**——`.a.b` 里 `b` 的 `.` 前是字母仍算被引用。这一发是 0094 那个「必须建模 h() 造法，否则 4 个活 id 假红」的类名版：**判据若不认链式选择器，就假红一大片**。

## 3. 病因：类名写是最先腐烂的坐标之一，没有消费者/读者就静默空转

- 类名跟 0094 的 id 一样不参与编译：tsc 与测试对 `classList.toggle("is-collapsed")` 无感。改样式、删节点、把状态迁到 ARIA 之后，这个类名写会悄悄失去一切后果。
- 它之所以能活过这么多轮：`.workspace.list-collapsed` 那条真规则在做折叠，按钮的可见态由 `aria-expanded`/`title` 兜着，`.is-collapsed` 写上去也没人读、也没样式吃它——不崩、不影响功能，读者看不出它没在干任何事。
- 下游危害（比 0094 略轻、但同形）：将来给 `.is-collapsed` 补一条 CSS 规则去「驱动」按钮外观的人会困惑（它从没被任何规则读过）；或有人 grep `.is-collapsed` 找样式 0 命中，误判「折叠按钮没有选中态」而重复造一个类。

## 4. 落地：删一行空写，外加守卫与判据

- **修复**：删掉 `applyDocListCollapse()` 里 `toggle.classList.toggle("is-collapsed", collapsed);` 这一行（它写一个既没 CSS 规则读、也没 JS 读回的类名，纯空写），保留同函数的 `$(".workspace").classList.toggle("list-collapsed", collapsed)`（`packages/web/public/group.js:1933`，已在 `.workspace` 上做真正的折叠）与 `aria-expanded`/`aria-label`/`title` 三行（一字未动）。
- **守卫**：新增 `test/arch/css-class-pointer.ts`（写 3 种字面量写法 + 消费者 2 种：CSS 规则引用 / JS 读回，跨文件配平）与 `test/arch/css-class-pointer.test.ts`（四段判据，10 发）。守卫语料面 = 顶层 4 个手写 `.js`（writer）+ 递归全部 `.css` 含 vendor（justifier）。

## 5. 判据：四段十发，钉「JS 写出去的类名真有消费者或读者」

`test/arch/css-class-pointer.test.ts`（① 取材面非空、② 全语料 0 空写、③ 判据承重 4 发、④ 真语料锚点 + 反向自证 3 发）：

| 段 | 判据 | 在 HEAD（案发字节）上 |
| --- | --- | --- |
| ①-a | 取材面非空（4 个手写 writer + 主 CSS justifier）——漏扫会让 ② 恒绿 | 绿 |
| ①-b | 确实采到 ≥15 个写类名（不是 0 条取材） | 绿 |
| ② | 全语料 0 条空写 | 红（1 条 `is-collapsed`） |
| ③-1 | 合成「写一个没被引用也没被读的类名」必须报 1 条 | 绿（判据承重） |
| ③-2 | 写一个被 CSS 规则引用过的类名 ⇒ 不报 | 绿 |
| ③-3 | 写一个被 JS 读回过的类名 ⇒ 不报（js 读者判据承重） | 绿 |
| ③-4 | 类名只被链式选择器 `.a.b` 引用 ⇒ 仍算被引用（防假红，0007 §4.1） | 绿 |
| ④-1 | 6 个真类名（`list-collapsed`/`list-open`/`nav-collapsed`/`rich-editor`/`admin-off`/`drawer-open`）被采到且不误报 | 绿（HEAD 也绿，CSS 判据保住它们） |
| ④-2 | 把案发那天的 `.is-collapsed` 写塞回去 ⇒ 判据当场抓 | 绿（证反向也抓得住） |
| ④-3 | 当前语料里已无 `.is-collapsed` 写（案发字面不复现） | 红 |

## 6. 变异机：4 发逐线点名，源与判据各抹各的

对守卫模块抹真字节、每发单跑守卫测试、ANSI 剥净再读 `×` 归因、**快照字节**回滚（不碰 git —— 0095 的 group.js 修与两个守卫文件本轮还没提交，`git checkout --` 会退回到带 `is-collapsed` 的 HEAD 版本，把本轮修抹掉，这是 0093/0094 踩过的同一坑）：

| 发 | 变异 | 杀死的线 |
| --- | --- | --- |
| M-css | `isClassReferencedInCss` 恒 false（CSS 判据抹空） | ②、③-2、③-4、④-1 |
| M-jsread | `isClassReadInJs` 恒 false（JS 读者判据抹空） | ③-3 |
| M-neglook | CSS 匹配加前导边界（`(^|[^\w-])`，链式 `.a.b` 假红） | ②、③-4、④-1 |
| M-predicate | `findDeadClassWrites` 恒 []（承重谓词抹空） | ③-1、④-2 |

⚠ M-css 与 M-neglook 各只杀它那一支 CSS 判据：M-css 把 CSS 判据整个抹掉后 ③-4（链式选择器）与 ④-1（真类名不误报）跟着红；M-neglook 只让匹配「认不出链式选择器」，③-2（普通 `.x` 引用）仍绿、只有 ③-4/④-1/② 亮——两发各担一根线，不是每发都杀满（0087/0093 同款纪律）。M-jsread 只杀 ③-3：抹掉 JS 读者后唯一靠读者保住的 `.closed` 会漏判，但那根线只有 ③-3 承重。
⚠ 归因仍按 round375/round412 老规矩：ANSI 不剥则 `×`/FAIL 行零匹配、「有形式没内容」的假阴性；本发解析器先剥净再逐行匹配 `×`，4 发归因表无空表。

## 7. 红探针与坐标

红探针在 HEAD（案发）字节 + 最终测试字节上跑：② 的报错体是「`group.js` 的案发第 1913 行 `.is-collapsed`（`toggle`）被报出」；④-3 `expected [ { cls: "is-collapsed", … } ] to deeply equal []`。把案发那行塞回**真 group.js** 再单跑，②/④-2/④-3 三发同红、② 报出的正是那条 `.is-collapsed` 写。修复后同一条命令 10/10 全绿。坐标说明：本轮对 group.js 是**删一行**（案发第 1913 行，无新增、后续行号上移 1 行——N≥1914 全 −1，重钉只认 HEAD 面旧坐标）；新增两个守卫文件（尾追，不进既有文件行号面）；production-deps 把 `css-class-pointer.test.ts` 登记进 **OUT_OF_SCOPE**（取材全在 `packages/web/public` 之下——顶层 `.js` writer + 递归 `.css` justifier——到不了 `packages/hub/src`，与 0094 dom-id-pointer 同格）。

## 8. 记下来但没动的

- 守卫只建模**本仓真实出现过**的 3 种写（`classList.add/remove/toggle("…")` 字面量）与 2 种消费者（CSS 规则引用 / JS `contains`/`indexOf` 读回）。`el.className = "a b"` 赋值、`classList.add(varName)` 变量类名、`$$('.x')`/`querySelector('.x')` 读法今天 0 处，不预先造分支——哪天写了再扩（0093/0094 同款「判据宁可窄而真」）。
- writer 语料只收**顶层手写 4 个 `.js`**，vendor 子目录（quill/xspreadsheet）不收：那是第三方代码，不是我们的指针。justifier 侧的 CSS 仍递归含 vendor（多搜一片无害，消费者是谁都算）。
- `.closed` 这条是靠 **JS 读回**（`classList.contains`）保住的、不是 CSS：它没有任何 `.closed` 规则，但 group.js 有处读它驱动逻辑，故不算空写。这类「纯状态类、无样式只有 JS 读」是判据里刻意保留的第二支——删掉它会把 `.closed` 误判成空写假红。
- 将来若某条 CSS 规则被删、它驱动的那个类名又没有 JS 读者，本守卫的 ② 会当场红——那是它该红的时候（0094 §8 同款：类选择器的活线没了，死写才真的死）。

## 9. 实跑读数

全量读数（在最终字节上跑，INDEX 被 check-gate 与 verify 都读、门禁绿后再改它即作废判据）：

- vitest 全量：209 文件全绿，4294 passed | 6 skipped（0094 基线 4284 + 本条守卫 10 发）；守卫单文件 10/10。
- e2e 全量：76 passed（exit 0）＝ `test/e2e` 面 `test(` 声明数 76，基线自算、本轮 e2e 面零改动。
- check-gate：exit 0、FAIL 0（C7 对 `docs/INDEX.md` 报 0 处轮次相对指称）；verify：SUCCESS，豁免 50 / 腐烂 0 / 采集面 760 token、722 文件（+1 是本台账），分项和 760＝token 760、提交引用 511 条。
- lint：HEAD 临时 worktree（检出 0094 那个提交）对照，两侧 `--max-diagnostics=99999` biome 逐规则多重集一致（各 115 warnings，50 个 noNonNullAssertion / 26 noTemplateCurlyInString / 12 noUnusedVariables / 12 useOptionalChain / 8 noUnusedImports / 3 noExplicitAny / 3 noUnusedFunctionParameters / 1 useMathMinMax）＝净新增 0。
- CSS 类名轴在最终字节上复跑：写类名 19 个 / 空写 0 / CSS 判据保住的 18 个活类名 0 误报 —— 轴对自身闭合。
- 新文件三处 arch 守卫联动（非「新增文件就该绿」，是各有那根线）：production-deps 把 `css-class-pointer.test.ts` 登记进 OUT_OF_SCOPE（取材根锁在 `packages/web/public`，到不了 hub/src）；lint-baseline 对两个新文件跑 `biome check --write` 把 organizeImports/format 清到 0（走「修代码不登记 LINT_BASELINE」）；test-type-baseline 保持 0 类型错。
