# 0093 · 注释里的跨文件符号指针，指着一个代码里早已改名的符号

## 1. 一句话

`packages/hub/src/bindings/im.ts` 的两条注释（:130 与 :517）都写「patrol.ts 的 `asNumber` 就是在处理这件事」，而 patrol.ts 里处理 INTEGER 列 bigint 转 number 的助手真名是 `num`（`packages/hub/src/heartbeat/patrol.ts:302`），全仓 grep `asNumber` 0 命中——注释指向一个不存在的符号。这是 0092 同族病形（注释承诺了实现没有的东西）的变体：0092 是注释点名一个不读的**字段**，这一发是注释点名一个已改名的**函数**。修复 = 把两处 `asNumber` 改成 `num`，外加一个能机械证伪这类指针的守卫（`test/arch/comment-symbol-pointer.ts`）：语料全仓 10 条跨文件指针，8 条本通、这 2 条错指，判据窄到不需要任何豁免。

## 2. 复算：这一格是怎么被指出来的

0092 关掉请求侧轴后，round413 换「注释点名引用轴」：扫注释行里「`X.ts` 的 `` `sym` ``」形态（文件名 + 连接词 的/里/中/那条 + 反引号标识符），把每条指针的 `sym` 到对应 `X.ts` 里做整词检索。取证先跑**正控制组**（0068「零命中必须先过控制组」）：语料 10 条、否定重述 0 条、错指 2 条（都是 im.ts 指 patrol.ts 的 `asNumber`）。超集扫描（全部反引号代码引用 = 1686 条 / 135 悬空）太吵——那 135 条里绝大多数是合法形态（spec 键名、反事实「没有 `onMessage`」、迁移表名），机械判不出真假，故判据刻意收在「`文件.ext 的/里/中 `` `标识符` ``」这 10 条窄形态上。

## 3. 病因：注释里的符号名是最先腐烂的坐标

- 行号会漂（0006 已用 SNAP 挡住），符号名会跟着重构改名（`asNumber`→`num`），但两者都不参与编译、不是断言，tsc 与测试都无感。
- 这条注释的机制描述（「node:sqlite 对 INTEGER 可能交回 bigint，得 Number() 一层收敛」）是**对的**——patrol.ts 确实在做这件事——错的是它点名的助手名。比 0092 更隐蔽的失败形状：读者顺着注释去 grep `asNumber`，0 命中，会误判「这套收敛逻辑不存在」而动手删一个真实机制（0092 §3 记的同一种下游危害）。
- 全仓还有 8 条同形态指针本就指对了真名（不在此发改动面），另有若干**非**跨文件指针形态的过期名（散文里「见 X」的 X、迁移表名等），判据面不收——机械判据只守它能可靠证伪的那 10 条，其余归人工。

## 4. 落地：改两行注释，外加守卫与判据

- **修复**：`im.ts:130` 与 `:517` 的 `asNumber` → `num`，各一行，机制描述一字未动。
- **守卫**：新增 `test/arch/comment-symbol-pointer.ts`（语料抽取 + 整词检索 + 否定窗口）与 `test/arch/comment-symbol-pointer.test.ts`（四段判据，9 发）。守卫语料面 = `packages/{contracts,hub,web,desktop}` 四个 src/public 的注释行。

## 5. 判据：四段九发，钉「指针指着的符号真在目标文件里」

`test/arch/comment-symbol-pointer.test.ts:57`（① 全语料 0 错指 + 取材面非空）、`:76`（② 合成错指承重，4 发）、`:123`（③ 真语料锚点，2 发）、`:153`（④ 反向自证，1 发）：

| 段 | 判据 | 在 HEAD（案发字节）上 |
| --- | --- | --- |
| ①-a | 语料面非空（>100 文件、含 im.ts 指针行）——漏扫会让 ① 恒绿 | 绿 |
| ①-b | 全语料跨文件指针 0 条错指 | 红（2 条 `asNumber`） |
| ② | 合成「指向不存在符号」「目标文件缺席」必须各自报、真存在不报、否定重述跳过 | 绿（判据承重） |
| ③-1 | im.ts 两条现都指 patrol.ts 里真有的 `num`、语料总数 ≥10 | 红（HEAD 是 `asNumber`） |
| ③-2 | im.ts 里已无指 patrol.ts 的 `asNumber`（案发字面不复发） | 红 |
| ④ | 把 `num` 换回 `asNumber` ⇒ 判据当场红 | 绿（证反向也抓得住） |

## 6. 变异机：6 发逐线点名，源与判据各抹各的

对 `im.ts` / `patrol.ts` / 守卫模块抹真字节、每发单跑守卫测试、ANSI 剥净再读 FAIL、finally 字节级回滚（实测「回滚：字节级一致 = true」）：

| 发 | 变异 | 杀死的线 |
| --- | --- | --- |
| S1 | im.ts 第一处指针回案发（:130 `num`→`asNumber`，仅首处） | ①-b、③-1、③-2 |
| S2 | im.ts 两处指针全回案发（replaceAll） | ①-b、③-1、③-2、④ |
| S3 | patrol.ts `num` 整体改名 `asNumber`（定义+用法） | ①-b、④（③ 仍绿——指针已指 `num` 而目标改叫 `asNumber`，正是要抓的「改名」形态） |
| M1 | 判据：目标文件缺席不再上报（抹 missing 分支的 push） | ②-2 |
| M2 | 判据：否定词表抹空（NEGATION 永不命中） | ②-4 |
| M3 | 判据：byBase 键从 basename 换成全路径（目标永远找不到） | ①-b、②-1、②-3 |

⚠ S3 是**期望中 ③ 仍绿**的那一发：源码里把目标符号改名后，已改好的指针（指 `num`）与目标（叫 `asNumber`）失配，红落在 ①-b 与 ④（反向自证把 im.ts 也拉回案发名，两处同失配）。它证的是「改名」这根线由 ①-b 承担，不是每发都要杀满。
⚠ 归因仍按 round375/round412 老规矩：ANSI 不剥则 FAIL 行零匹配、「有形式没内容」的假阴性；本发解析器先剥净再逐行匹配 tag，6 发归因表无空表。

## 7. 红探针与坐标

红探针在 HEAD（案发）字节 + 最终测试字节上跑：①-b `expected [ …asNumber… ] to deeply equal []`；③-1 `expected 'asNumber' to be 'num'`；③-2 `expected [ { …(5) } ] to deeply equal []`。修复后同一条命令 9/9 全绿。坐标说明：本轮对 im.ts 是**两处单行替换**（:130、:517，无新增行、无推移）；patrol.ts 零改动；新增两个守卫文件（尾追，不进既有文件行号面）。重钉只认 HEAD 面旧坐标。

## 8. 记下来但没动的

- 散文里「见 X / 由 X 指向」的**非跨文件指针**形态过期名（本发 §3 第 3 条）不在此判据面：机械判据只守 `文件.ext 的/里/中 `` `标识符` `` 这 10 条可靠证伪的形态，收进更宽的「所有反引号引用」会把 135 条合法形态（spec 键、反事实、迁移名）一起拖进假红——0007 §4.1 记的「假红比假绿贵」，判据宁可窄而真。
- 守卫的符号**不做大小写过滤**：全量 10 条语料里既有全小写 `num` 也有驼峰，过滤反而会漏合法形态（本发实测：加 looksLikeSymbol 会误伤，recon 去过滤后 corpus=10/broken=0 才闭合）。
- 「跨文件指针」若将来扩到非注释行的 doc 字符串（JSDoc 之外的模板串），需要单独的轴；本发只守注释行——代码行反引号是运行时字符串，不是文档指针。

## 9. 实跑读数

全量读数（在最终字节上跑，INDEX 被 check-gate 与 verify 都读、门禁绿后再改它即作废判据）：

- vitest 全量：207 文件全绿，4274 passed | 6 skipped（0092 基线 4265 + 本条守卫 9 发）；守卫单文件 9/9。
- e2e 全量：76 passed（exit 0）＝ `test/e2e` 面 `test(` 声明数 76，基线自算、本轮 e2e 面零改动。
- check-gate：exit 0、FAIL 0（C7 对 `docs/INDEX.md` 报 0 处轮次相对指称）；verify：SUCCESS，豁免 50 / 腐烂 0 / 采集面 760 token、720 文件（+1 是本台账），分项和 760＝token 760、提交引用 511 条。
- lint：HEAD 临时 worktree（检出 0092 那个提交）对照，两侧 `--max-diagnostics=99999` biome 逐规则多重集一致（各 115 warnings，50 个 noNonNullAssertion / 26 noTemplateCurlyInString / 12 noUnusedVariables / 12 useOptionalChain / 8 noUnusedImports / 3 noExplicitAny / 3 noUnusedFunctionParameters / 1 useMathMinMax）＝净新增 0。
- 跨文件指针轴在最终字节上复跑：语料 10 条 / 错指 0 / 否定重述 0 —— 轴对自身闭合。
- 新文件三处 arch 守卫联动（非「新增文件就该绿」，是各有那根线）：production-deps 把 `comment-symbol-pointer.test.ts` 登记进 NEEDS（它四处 walk 根含 `packages/hub/src`，按 WIRED 第一种在 walk 里调 isRuntimeFixture 排除）；lint-baseline / test-type-baseline 各把新文件的 lint 错类目（organizeImports / noAssignInExpressions / 非空断言）与 1 条 tsc 类型错清到 0，走「修代码不登记 LINT_BASELINE / TYPE_BASELINE」。
