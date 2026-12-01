# 0094 · JS 里按 id 取元素的写法，指着一个从未被造出来的 id

## 1. 一句话

`packages/web/public/group.js` 里切路由那格的 `$("#workspace")?.classList.remove("list-open")` 是一个**死指针**：DOM 里那个元素是 `<div class="workspace">`（在 `packages/web/public/group.html:125`），全仓没有任何机制造出 `id="workspace"`；而它下一行的类选择器 `$(".workspace")` 已经在真元素上做了同一件事，于是那行 `#workspace` 是个带 `?.` 的静默空转。这是 0092/0093 同一家族（指针落空）的 DOM 变体：0092 是 schema 里躺着一个没有读者的键、0093 是注释指着一个已改名的符号，这一发是 JS 里 `$("#id")` 指着一个从未被创建的 id。修复 = 删掉死的那一行 + 一个能机械证伪这类指针的守卫（`test/arch/dom-id-pointer.ts`）：语料 42 条 id 指针 / 95 个被造出的 id，错指 1 条，判据窄到不需要豁免。

## 2. 复算：这一格是怎么被指出来的

round414 把 0093 关掉的「注释点名引用轴」续成「DOM 指针落空轴」：扫 `packages/web/public` 下 JS 里两种「按 id 取元素」的写法（`$("#id")` 80 处、`getElementById("id")` 8 处），把每个 id 去比对「有没有任何机制真的造出这个 id」。取证先跑**正控制组**（0068「零命中必须先过控制组」）：取法 42 个 distinct id，造法 95 个（HTML 属性 `id="…"` 68 + h() 构建器对象字面量 `id: "…"` 27），错指 1 条（`#workspace`）。

关键取证：初版用「`grep id="` 字面」做造法，把 4 个 id（`docListToggle`/`saveDocument`/`hireSkills`/`hireExecutors`）误判成死指针——它们其实只由 h() 构建器的 `h("div", { id: "…", … })` 对象字面量造出（`group.js:5737`/`:5618`/`:6922`/`:6942`），HTML 里没有 `id="…"` 字面。**判据必须建模 h() 这一造法**，否则这 4 个活 id 会被当成死指针恒红，整条守卫从出生就不可信（0007 §4.1「假红比假绿贵」）。

## 3. 病因：`$("#id")` 是最先腐烂的坐标，`?.` 让死指针静默存活

- id 指针跟行号、符号名一样不参与编译：tsc 与测试对 `$("#workspace")` 无感。改元素、加 class、删节点之后，`$("#id")` 会悄悄指向虚空。
- `?.`（可选链）把死指针的失败模式从「崩溃」改成「静默空转」——这正是它能在 :939 活下来的原因：读的人看不出它没在干任何事，下一行 :940 的类选择器默默把它该做的那件事也做了。带 `?.` 的死指针比裸 `$("#id")` 更难被发现（裸写会当场 TypeError，`.click()`/`.disabled` 那些反而好认）。
- 下游危害（比 0092/0093 更直接）：读者看到 :939 会以为「切路由时要关掉 workspace 的 list-open」，去 grep `id="workspace"` 找那个元素，0 命中，要么误判「没有这个功能」，要么动手给 `<div class="workspace">` 补一个 `id`——为一个本就不存在的机制补坐标。

## 4. 落地：删一行死指针，外加守卫与判据

- **修复**：删掉那行 `$("#workspace")?.classList.remove("list-open");`（它带 `?.` 静默空转、DOM 里根本没有 `id="workspace"`），保留 `group.js:1002` 的类选择器 `$(".workspace").classList.remove("list-open")`——它已经在真元素上做了同一件事，一字未动。
- **守卫**：新增 `test/arch/dom-id-pointer.ts`（取法 2 种 + 造法 2 种，跨文件配平）与 `test/arch/dom-id-pointer.test.ts`（四段判据，10 发）。守卫语料面 = `packages/web/public` 下 5 个 `.js`/`.html` 文件。

## 5. 判据：四段十发，钉「按 id 取的元素真被造出来」

`test/arch/dom-id-pointer.test.ts`（① 取材面非空、② 全语料 0 死指针、③ 判据承重、④ 真语料锚点 + 反向自证）：

| 段 | 判据 | 在 HEAD（案发字节）上 |
| --- | --- | --- |
| ①-a | 取材面 5 个文件非空、含 group.js/group.html/app.js —— 漏扫会让 ② 恒绿 | 绿 |
| ①-b | 确实采到 ≥40 条 id 指针（不是 0 条取材） | 绿 |
| ② | 全语料 0 条死指针 | 红（1 条 `#workspace`） |
| ③-1 | 合成「取一个没造的 id」必须报 1 条 | 绿（判据承重） |
| ③-2 | 取一个 attr 造过的 id ⇒ 不报 | 绿 |
| ③-3 | 取一个 h() 对象字面量造过的 id ⇒ 不报（hprop 判据承重） | 绿 |
| ③-4 | `getElementById` 取法同样受管 | 绿 |
| ④-1 | 4 个靠 h() 造的活 id 被采到且不误报 | 绿（HEAD 也绿，hprop 判据保住它们） |
| ④-2 | 把 `$("#workspace")` 塞回去 ⇒ 判据当场抓 | 绿（证反向也抓得住） |
| ④-3 | 当前语料里已无指向 `#workspace` 的指针（案发字面不复现） | 红 |

## 6. 变异机：5 发逐线点名，源与判据各抹各的

对守卫模块 / 生产文件抹真字节、每发单跑守卫测试、读 FAIL 归因、**快照字节**回滚（不碰 git —— 0094 的 group.js 修本轮还没提交，`git checkout --` 会退回到带 `#workspace` 的 HEAD 版本，把本轮修抹掉，这是 round413 踩过的同一坑）：

| 发 | 变异 | 杀死的线 |
| --- | --- | --- |
| M-dollar | 剪 `$(#id)` 取法（`#(${ID})`→`#NEVER_`，永不命中） | ①-b、③-1、④-2 |
| M-getbyid | 剪 `getElementById` 取法（正则体改名，永不命中） | ③-4、④-2、④-3 |
| M-attr | 剪 HTML 属性造法（`\\s*=\\s*` 后追加 `$`，永不命中） | ②、③-2、④-2、④-3 |
| M-hprop | 剪 h() 对象字面量造法（`\\s*:\\s*` 后追加 `$`，永不命中） | ②、③-3、④-1、④-2、④-3 |
| M-prod | 把案发那天的 `#workspace` 塞回 group.js | ②、④-2、④-3 |

⚠ M-attr 与 M-hprop 各只杀它那一支造法：M-attr 抹掉 HTML 属性后，那 4 个 h() 造的活 id 仍由 hprop 兜住，所以 M-attr 的红落在「取 attr 造的 id」与 ②，不碰 ④-1（活 id 不误报）；M-hprop 抹掉 h() 后 ④-1 的红才亮出来——两发各担一根线，不是每发都杀满（0087/0093 同款纪律）。
⚠ 归因仍按 round375/round412 老规矩：ANSI 不剥则 FAIL 行零匹配、「有形式没内容」的假阴性；本发解析器先剥净再逐行匹配 tag，5 发归因表无空表。

## 7. 红探针与坐标

红探针在 HEAD（案发）字节 + 最终测试字节上跑：② `expected [ '…#workspace…' ] to deeply equal []`；④-3 `expected [ { …workspace… } ] to deeply equal []`。修复后同一条命令 10/10 全绿。坐标说明：本轮对 group.js 是**删一行**（:939，无新增行、后续行号上移 1 行——:940 变 :939，重钉只认 HEAD 面旧坐标）；新增两个守卫文件（尾追，不进既有文件行号面）；production-deps 把 `dom-id-pointer.test.ts` 登记进 **OUT_OF_SCOPE**（不是 NEEDS：它只走 `packages/web/public`，到不了 `packages/hub/src`，与 0069 ui-caller-roster 同格）。

## 8. 记下来但没动的

- 守卫只建模**本仓真实出现过**的 2 取法 2 造法（`$("#id")`/`getElementById` + HTML 属性/h() 对象字面量）。`$$`/`querySelector`/`querySelectorAll` 的 `#id` 变体、动态 `.id = "…"`/`setAttribute("id", "…")` 今天 0 处，不预先造分支——哪天写了再扩（0093 同款「判据宁可窄而真」）。
- 「按类取元素」（`$(".workspace")`、`$$(".skill-row")`）是另一轴：类名没有集中的定义清单，配平判据不成立（不像 id 有明确的造法语料）。本发只守 id，类选择器归人工。
- `#workspace` 的 `?.` 静默空转之所以能活过这么多轮：它不崩、下一行还兜着。将来若删掉 :940 的类选择器（重构），:939 那种死指针会悄悄「复活」成唯一的 list-open 清除点——那时 ② 会当场红，就是它该红的时候。

## 9. 实跑读数

全量读数（在最终字节上跑，INDEX 被 check-gate 与 verify 都读、门禁绿后再改它即作废判据）：

- vitest 全量：208 文件全绿，4284 passed | 6 skipped（0093 基线 4274 + 本条守卫 10 发）；守卫单文件 10/10。
- e2e 全量：76 passed（exit 0）＝ `test/e2e` 面 `test(` 声明数 76，基线自算、本轮 e2e 面零改动。
- check-gate：exit 0、FAIL 0（C7 对 `docs/INDEX.md` 报 0 处轮次相对指称）；verify：SUCCESS，豁免 50 / 腐烂 0 / 采集面 760 token、721 文件（+1 是本台账），分项和 760＝token 760、提交引用 511 条。
- lint：HEAD 临时 worktree（检出 0093 那个提交）对照，两侧 `--max-diagnostics=99999` biome 逐规则多重集一致（各 115 warnings，50 个 noNonNullAssertion / 26 noTemplateCurlyInString / 12 noUnusedVariables / 12 useOptionalChain / 8 noUnusedImports / 3 noExplicitAny / 3 noUnusedFunctionParameters / 1 useMathMinMax）＝净新增 0。
- DOM 指针轴在最终字节上复跑：取法 42 条 / 错指 0 / hprop 保住的 4 个活 id 0 误报 —— 轴对自身闭合。
- 新文件三处 arch 守卫联动（非「新增文件就该绿」，是各有那根线）：production-deps 把 `dom-id-pointer.test.ts` 登记进 OUT_OF_SCOPE（取材根锁在 `packages/web/public`，到不了 hub/src）；lint-baseline 对两个新文件跑 `biome check --write` 把 organizeImports/format 清到 0（走「修代码不登记 LINT_BASELINE」）；test-type-baseline 保持 0 类型错。
