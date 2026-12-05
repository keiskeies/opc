# 0097 · 一条手写 CSS 规则选了一个没有任何代码会产生的类名

## 1. 一句话

`packages/web/public` 顶层 4 份手写 CSS（group/admin/theme/tw）里，一条 CSS 规则若选了一个**没有任何源码会真的产生**的类名 `.x`（既不是 vendor 族、也落在具名保留族外、字面 token 也从未出现在 `packages` 全部源码里），那个选择器永远匹配不到节点，规则是死字节。这是 0095 的**镜像**：0095 守「JS 往元素上写一个类名，却没有任何 CSS 规则选它」，这一发反过来守「CSS 选了一个类，却没有任何代码会产生这个类」。今天这条轴复跑**0 条死规则**：唯一会被朴素子串判据误判成死的 4 枚 `kind-*` 选择器（group.css:1024-1026/1134）由 `kind-${doc.kind}`（group.js 第 5064 行）插值产生、`doc.kind` 闭集由 `DOC_KINDS`（`packages/contracts/src/document.ts:10` = `["doc","sheet","markdown","mindmap"]`）决定，判据按前缀具名保留一族 `kind-`（照 0096 `DATA_ATTR_EXEMPT` 的具名惯例）；74 枚 `x-spreadsheet-*` 等第三方 DOM 的类走 vendor 族前缀放行（跟「vendor CSS 不进取材面」同一格）。修复 = 零（轴当前 0 死规则，本轮**只落守卫 + 判据 + 台账**，不动任何生产字节）—— 新增一个能机械证伪这类死规则的守卫（`test/arch/css-rule-dead.ts`）：取材面 4 份顶层手写 CSS（去注释、去 vendor 族、去伪类）采出类选择器，生产者语料 = `packages` 全部源码（子串判据、朝「活」保守方向），承重谓词 = 「选了一个既非 vendor、也非具名保留、也从未被源码产生过的类」，非空 ⇒ 有死规则。

## 2. 复算：这一格是怎么被指出来的

round417 把 0095 结出的「CSS 类名指针落空轴」反过来续成「**CSS 死规则轴**」：扫顶层 4 份手写 CSS 里的类选择器（`.name`，首字母必须是字母以排除 `.5em`/`.8fr` 这类数值度量，去块注释、去 `x-spreadsheet-`/`ql-`/`skeleton-`/`xsl-`/`xlsx` 等 vendor 族、去伪类），逐个去比对「有没有任何源码会真的产生这个类」。

取证先跑**正控制组**（0068「零命中必须先过控制组」）：朴素启发式初版把候选数在 45↔114 之间反复摆（插值类 `class="admin-stat${…}"`、计算模板 `kind-${doc.kind}`、动态 HTML、vendor 类各漏各的），拿「**子串**」权威复核后稳定下来——类名产生方式五花八门（静态字面 `class:"conversation-item"`、插值 `class:\`member-row${selected?" selected":""}\`` 里的 `selected`、拼接、vendor 类），子串判据朝「活」的方向**多判**（保守）：宁可放过一条真死规则，也不把活规则误判成死（假红＝本仓反复栽的那族）。词边界精确匹配朝反方向多判「死」，会漏掉所有插值/拼接产生的类 ⇒ 假红一大片，故弃。复核后候选只剩 4 枚 `kind-*`，逐一取证后全由 `kind-${doc.kind}` + 闭集 `DOC_KINDS` 保住 ⇒ **今天 0 条真死规则**。

## 3. 病因：CSS 死规则是先烂在「样式侧」的那种坐标，编译器与测试全无感

- 类选择器与 0094 的 id、0095 的类名、0096 的 data-键一样不参与编译：tsc 与测试对 `.some-orphan { … }` 无感。删掉产生那个类的 JS、把状态迁走之后，这条 CSS 规则会悄悄失去一切后果——节点上永远匹配不到。
- 它之所以能活过这么多轮：手写 CSS 体量比 JS 写类名大得多（4 份顶层 CSS 去注释后 300+ distinct 类选择器），而「这个类还活不活」的判据必须建模**本仓真实的类产生方式**（字面 + 插值 + 拼接 + vendor），任何不建模真实配平关系的判据都会假红一片（0094/0095 反复警告的那族）。
- 下游危害：死规则会误导「给 `.x` 补样式」的人（它从没匹配过节点）、占位无用的选择器让 CSS 文件越长越像无人维护的坟场，且新增一个真类名时容易撞进某个早已失配的旧选择器。

## 4. 落地：零生产改动，外加守卫与判据

- **修复**：无。这条轴今天复跑 0 条死规则（4 枚 `kind-*` 由 `kind-${doc.kind}` + `DOC_KINDS` 闭集保住，走具名保留族；74 枚 `x-spreadsheet-*` 走 vendor 族前缀放行），本轮**不动任何生产字节**。
- **守卫**：新增 `test/arch/css-rule-dead.ts`（取材面 4 份顶层手写 CSS，去注释保行号、去 vendor 族、去伪类、首字母必须是字母；生产者语料 = `packages` 全部源码子串、朝「活」保守方向；一张 1 枚的具名保留族表 `COMPUTED_CLASS_RESERVATION` 点名 `kind-`；`VENDOR_CLASS_PREFIXES` 放行第三方 DOM 类）与 `test/arch/css-rule-dead.test.ts`（四段判据，11 发）。

## 5. 判据：四段十一发，钉「手写 CSS 选出的类真有产生方」

`test/arch/css-rule-dead.test.ts`（① 取材面非空 3 发、② 全语料 0 死规则 2 发、③ 判据承重 4 发、④ 真语料锚点 + 反向自证 2 发）：

| 段 | 判据 | 在最终字节上 |
| --- | --- | --- |
| ①-a | 4 份顶层 CSS 在取材面（group 最大，缺一份 = 语料被改窄） | 绿 |
| ①-b | 确实采到 ≥300 个 distinct 类选择器（不是 0 条取材） | 绿 |
| ①-c | 生产者语料非空（空语料会让所有类都被判死 = 假红一片） | 绿 |
| ②-a | ⭐ 全语料 0 条死规则（vendor 族与 `kind-*` 保留族已被谓词内排除） | 绿（轴自身闭合） |
| ②-b | `kind-*` 保留族今天确实在取材面里（保留条目不是无主装饰） | 绿 |
| ③-1 | 合成「选了一个从没被源码产生的类」必须报 1 条（判据承重） | 绿 |
| ③-2 | 选的类被源码产生过（字面量/插值/拼接都行）⇒ 不报（子串判据承重） | 绿 |
| ③-3 | 选的类落在具名保留族（`kind-`）⇒ 不报，哪怕字面 token 不出现 | 绿 |
| ③-4 | 选的类落在 vendor 族（`x-spreadsheet-`）⇒ 不报（产生方是第三方库） | 绿 |
| ④-1 | 反向自证：把一条真孤儿规则塞进 group.css ⇒ 判据当场抓 | 绿 |
| ④-2 | 当前取材面里没有 `zz-never-produced`（反向字面不复现） | 绿 |

## 6. 变异机：5 发逐线点名，源与判据各抹各的

对守卫模块抹真字节、每发单跑守卫测试、ANSI 剥净再读 `×` 归因、**快照字节**回滚（不碰 git —— 0097 两个新文件本轮还没提交，`git checkout --` 会退回到不带守卫的 HEAD，把本轮守卫抹掉，这是 0093/0094/0095/0096 踩过的同一坑）：

| 发 | 变异 | 杀死的线 |
| --- | --- | --- |
| M-producer | `isClassProducedInSource` 恒 false（子串判据抹空 ⇒ 所有类都判死） | ②-a、③-2 |
| M-reserved | `isReservedClass` 恒 false（保留族抹空 ⇒ `kind-*` 判死） | ②-a、③-3 |
| M-vendor | `isVendorClass` 恒 false（vendor 族抹空 ⇒ `x-spreadsheet-*` 判死） | ②-a、③-4 |
| M-extract | `collectCssClassSelectors` 恒空（取材面空转） | ①-b、②-b、③-1、④-1 |
| M-predicate | `findDeadCssRules` 恒 []（承重谓词抹空） | ③-1、④-1 |

⚠ 各发各担一根线：M-producer / M-reserved / M-vendor 各只抹它那一支「放行」判据，抹掉后 ②-a（真语料 0 死规则）跟着亮（因为原本被那支判据放活的类会重新被判死），对应 ③ 的承重发也亮；M-extract 把取材面整个抹空，①-b（采到 ≥300 类）/②-b/③-1/④-1 全亮；M-predicate 把谓词抹空，③-1/④-1 亮。归因仍按 round375/round412/round415/round416 老规矩：ANSI 不剥则 `×`/FAIL 行零匹配、假阴性；本发解析器先剥净再逐行匹配 `×`，5 发归因表无空表（M-producer 红 2 / M-reserved 红 2 / M-vendor 红 2 / M-extract 红 4 / M-predicate 红 2，回滚后复跑 0 红全绿）。

## 7. 红探针与坐标

红探针在 HEAD（无守卫）+ 最终测试字节上跑：②-a 的报错体是「有死手写 CSS 规则」；④-1 `expected [] to deeply contain the orphan class`（把 `.zz-never-produced` 塞进 group.css 后被判据当场抓出）。修复后同一条命令 11/11 全绿。坐标说明：本轮**不改任何既有文件行号**（两个守卫文件尾追、production-deps 只加一行登记），无重钉、无坐标位移；新增两个守卫文件（`test/arch/css-rule-dead.ts`/`.test.ts`，尾追，不进既有文件行号面）；production-deps 把 `css-rule-dead.test.ts` 登记进 **NEEDS**（`sourceCorpus` 那处 walk 根是仓库 `packages`、会读文件内容做子串语料，正踩在探针住址 `packages/hub/src` 上，已按 WIRED 第一种接法在 walk 里用 `isRuntimeFixture` 排除；取材面另一处 `topCssFiles` 只读 `packages/web/public/*.css`，锁在 public 之下，到不了 hub/src）。

## 8. 记下来但没动的

- 守卫只建模**本仓真实出现过**的取材形态（4 份顶层手写 CSS 的 `.name` 类选择器）与一种生产者判据（源码子串、朝「活」保守方向）。`attr(<x>)` 属性选择器、`id` 选择器、伪元素（`::before` 的类组合）今天顶层 CSS 里 0 处需要单独立轴的，不预先造分支（0093/0094/0095/0096 同款「判据宁可窄而真」）。
- 子串判据**刻意朝「活」多判**：它只会漏报一条真死规则（假绿），绝不会把活规则误判成死（假红）。假红比假绿贵（0007 §4.1），本仓反复栽的那族——所以这里宁可保守。真想把某条已知死规则清掉，靠 ④ 反向自证那根线：把它加进取材面、确认判据抓得住，再动手删。
- `COMPUTED_CLASS_RESERVATION` 是**登记表不是垃圾桶**：今天只有一条 `kind-`（指向 group.js 第 5064 行 `kind-${doc.kind}` + `DOC_KINDS` 闭集）。新增别的插值类族要**另加一条并写明由谁产生**（`kind-` 那条已经写清了），不许留成无主豁免（0096 `DATA_ATTR_EXEMPT` 同款纪律：每枚保留条目都必须真是一个 writer 在产生，否则保留自己就漏了）。
- `VENDOR_CLASS_PREFIXES`（`x-spreadsheet-`/`ql-`/`skeleton-`/`xsl-`/`xlsx`）放行的类，其 DOM 由第三方库产生，我们的手写 CSS 是给它们做样式，不是我们控制产生方的类——跟「vendor CSS 不进取材面」同一格。哪天 vendor 库升级改了类名，是 vendor 那侧的事，本守卫不追。

## 9. 实跑读数

全量读数（在最终字节上跑，INDEX 被 check-gate 与 verify 都读、门禁绿后再改它即作废判据）：

- vitest 全量：211 文件全绿，4316 passed | 6 skipped（0096 基线 210 文件 / 4305 + 本条守卫 1 文件 11 发）；守卫单文件 11/11。
- e2e 全量：76 passed（exit 0）＝ `test/e2e` 面 `test(` 声明数 76，基线自算、本轮 e2e 面零改动。
- check-gate：exit 0、FAIL 0（C7 对 `docs/INDEX.md` 报 0 处轮次相对指称）；verify：SUCCESS，豁免 50 / 腐烂 0、采集面 760 token、724 文件（+1 是本台账）。
- lint：HEAD 临时 worktree（检出 0096 那个提交）对照，两侧 `--max-diagnostics=99999` biome 逐规则多重集一致＝净新增 0（两个新文件已跑 `biome check --write` 把 organizeImports/format 清到 0）。
- CSS 死规则轴在最终字节上复跑：取材面 4 份顶层 CSS（去注释后 300+ distinct 类）/ 子串判据 0 误报 / `kind-*` 4 枚由保留族保住 + `x-spreadsheet-*` 74 枚由 vendor 族放行 ⇒ 0 条真死规则 —— 轴对自身闭合。
- 新文件三处 arch 守卫联动（非「新增文件就该绿」，是各有那根线）：production-deps 把 `css-rule-dead.test.ts` 登记进 NEEDS（`sourceCorpus` walk 读 `packages/hub/src` 内容、已接 `isRuntimeFixture` 排探针，与 0093 comment-symbol-pointer 同格）；lint 对新文件走「修代码不登记 LINT_BASELINE」；test-type-baseline 保持 0 类型错。

## 10. round451 补充：生产者语料 walk 漏跳 `.tmp`（0120 §9 登记的那格）

- **症状**：全量并发里 `sourceCorpus` 偶发 ENOENT（0120 §9 登记的 flake，成因当时查实为「walk 正读一个目录、属主进程把那个目录删了」，修法归属这条守卫自己的格子）。夹具根 = `packages/hub/.tmp`（`fixture-dir.ts` 的 `FIXTURE_ROOT_REL` 相对 `packages/hub/test/fixtures` 解析），被并发测试 `afterAll` 整目录 `rmSync` —— 而 `sourceCorpus` 的 walk 从 `packages/` 整棵树递归、跳过名单只有 `node_modules` 与 `dist`，**没有 `.tmp`** ⇒ 恰好路过被删的兄弟目录时读进半删状态而抛 ENOENT。
- **修复**：walk 目录分支补跳 `.tmp`（与 plan-refs round364、doc-refs 等其它守卫对 `.tmp` 的处理同一格），并把跳过谓词抽成 `skipDir`、递归收文件抽成根可注入的 `collectSourceFiles`。
- **判据**：新增 1 发「walk 跳过名单接线」—— 用临时树在【被跳目录里各放一个源码文件】来锁接线（真仓库里「被跳目录恰好没源码」会让单测假绿，同 plan-refs collect 的 round364 修法）；直接断言 `.tmp`、`node_modules`、`dist` 下的 `.ts/.js/.mjs` 不收、普通子目录照常收。判据 11 → 12 发。
- **变异验证**：临时去掉 `skipDir` 里的 `.tmp` ⇒ 新判据当场红（临时树里 `.tmp` 下的 `junk.mjs` 被收进语料）；恢复后 12 发全绿。修法确实被量过。
- **同类排查 → round452 收口**：读 `packages/hub/src` 的守卫 walk 根都在 `src` 之下、到不了 `packages/hub/.tmp`；walk 仓库根的守卫（doc-refs / harness-invariants / test-inventory / plan-refs / ui-caller 两族）已跳 `.tmp`，唯一漏网的是 comment-test-readers 的 `testBasenames` —— 0124 轮补上（根可注入 `collectTestBasenames` + 临时树接线判据，判据 12→13 发，去掉 `.tmp` 即红）。census 的 `.tmp` 不跳但只测量不判定，如实记录。
