# 0100 · 契约里声明并「唯一真源」重导出的请求/查询 schema，却没有任何路由真的拿它拦过请求体

## 1. 一句话

0092–0099 那族守的是**死字节**（写了一个没人读的类名 / data-键 / DOM id / icon symbol / 注释指针）。这一发换一格——守**输入校验有没有落地**：一份声明在共享契约（`packages/contracts`）、并以「唯一真源」身份从 barrel `packages/contracts/src/index.ts` 重导出的请求/查询 schema（`*RequestSchema` / `*QuerySchema`，今天 52 枚），如果在 `packages/hub/src` 里**没有任何一处**真的 `.parse` / `.safeParse` 它，那这条输入校验器就是一份**静默未强制的纸面契约**：它看着是「请求的形状」，其实没有一个 HTTP 路由或 service 拿它拦过请求体。复跑出**恰好 1 枚**：`setRoleCharterRequestSchema`（`packages/contracts/src/role.ts:91`，barrel 重导出在 `packages/contracts/src/index.ts:437`）——它在 hub/src **零应用**，而那是**刻意的契约先行**（不是漏接线，见 §3），已按 0096/0097 的具名惯例登记进新守卫的保留名单。修复 = **零生产改动**（唯一的 finding 是有理由的契约先行，不删不补）+ 新守卫 `test/arch/contract-request-schema.ts`（四段 18 发判据，承重谓词 `findUnappliedRequestSchemas` 在 `test/arch/contract-request-schema.ts:178`）+ 双向保留名单 `UNAPPLIED_REQUEST_SCHEMA_ROSTER`。

## 2. 复算：这一格是怎么被指出的

round420 把「契约 schema 有没有被应用」这件事从「靠人记得去 grep」变成一把量得出东西的尺子。取证先过**正控制组**（0068「零命中必须先过控制组」）：

- **取材面**：barrel `index.ts` 重导出的 `*RequestSchema`/`*QuerySchema` 去重得 **52 枚**；声明侧（`contracts/src` 各 `export const …Schema`）与 barrel **一一对应、0 枚「声明了却没重导出」的暗格**（comm 双向核对）。
- **消费侧**：hub/src 全部源码里 `.parse(`/`.safeParse(` 的应用点，连**本地别名**一起认（`reprioritizeBacklogRequestSchema` 就是先 `const reprioritizeBacklogSchema = …` 起别名再 `safeParse`，只认导出名会把它误判成未落地 ⇒ 假红）。
- 逐枚比对后收敛成 **51 枚已落地、1 枚零应用**：`setRoleCharterRequestSchema`。初版「只匹配导出名」的探针对 52 枚里 2 枚（含那枚靠别名的）会假报，别名并集修好后只剩 1 枚真 finding，且它确凿是「今天没人接」。

## 3. 病因：契约先行格先烂在「声明侧」，编译器与测试全无感

- 一份 schema 声明在 contracts、以「唯一真源」重导出，却**没有路由真正 `.safeParse` 它**——它不参与编译（tsc 对一个「导出但没被调用」的 zod 对象无感），也没有测试会数「这份契约的 52 枚输入校验器今天各有没有落点」。删掉它、或它悄悄变成纯纸面，字节日志上完全看不见。
- 它之所以是**契约先行**而非漏接线：`setRoleCharterRequestSchema` 内嵌的是 `roles.charter_json` 列的**写前归一输入形状**，对应的 service `setRoleCharter`（`packages/hub/src/roles/service.ts:681`）今天**只被测试调用**；而 HTTP 面写岗位书走的是**另一份**全局契约 `saveCharterRequestSchema` → `saveCharterVersion`（`packages/hub/src/http/charter.ts:158`，落 versioned 的 `role_charters` 账本）。`roles/service.ts:187` 明写：「PATCH 带岗位书是将来 IPC 面的直连需求，HTTP 面收 updateRoleRequestSchema 的 strict 会先拒」——所以今天**没有**该用 `setRoleCharterRequestSchema` 的路由，零应用是有意为之。
- 下游危害：若哪天新写一份 schema 重导出却忘了接路由，它就成了「看着有校验、其实没人拦」的纸面契约——调用方会以为请求体被校验过，实际没有。守卫把「哪枚未落地」变成可复算的读数：新缺口若不在名单里 ⇒ 红。

## 4. 落地：零生产改动，外加守卫与判据

- **修复**：无（唯一的 finding 是契约先行格，删了它等于把一个将来 IPC 面要用的输入形状从契约里拿掉，反而错；补一条假路由去「落地」它更是引入死代码——所以这一格**只登记、不删不补**，靠保留名单把它从「缺口」里摘出来）。
- **守卫**：新增 `test/arch/contract-request-schema.ts`（取材面 = barrel 重导出的 52 枚 schema 名；消费侧 = hub/src 全部源码；应用判定 = 导出名 + 两种本地别名（`const A = Name` / `import { Name as A }`）的 `.parse`/`.safeParse` 并集；承重谓词 `findUnappliedRequestSchemas` 在 test/arch/contract-request-schema.ts:178；双向保留名单 `UNAPPLIED_REQUEST_SCHEMA_ROSTER` 在 test/arch/contract-request-schema.ts:190）与 `test/arch/contract-request-schema.test.ts`（四段判据，18 发）。

## 5. 判据：四段十八发，钉「声明的 schema 真有应用落点」

`test/arch/contract-request-schema.test.ts`（① 取材面非空 3 发、② 全语料 51/52 已落地 3 发、③ 判据承重 9 发、④ 反向自证 2 发，余 1 发为消费语料非空正控制组）：

| 段 | 判据 | 在最终字节上 |
| --- | --- | --- |
| ①-a | barrel 采得出 52 枚（体量有下限，且确含具名保留那枚 + 一枚已落地的对照） | 绿 |
| ①-b | 消费语料非空（空语料会把 52 枚全判未落地 = 假红一片） | 绿 |
| ①-c | 确有一枚 schema 是被 hub/src 应用的（判据不是一边倒） | 绿 |
| ②-a | ⭐ checkRoster 返回空串（名单与今天的读数自洽） | 绿（轴自身闭合） |
| ②-b | 具名保留那枚今天确实 hub/src 零应用（名单格不是无主装饰） | 绿 |
| ②-c | 51 枚已落地的读数非平凡（未落地集合恰为 `["setRoleCharterRequestSchema"]`） | 绿 |
| ③-1 | 一枚新声明、从未应用的 schema ⇒ 判据报出它 | 绿 |
| ③-2 | 被直接 `.safeParse` 过的 schema ⇒ 不报（导出名线承重） | 绿 |
| ③-3 | 只被本地别名应用（`const A = Name`）的 schema ⇒ 不报（const 别名线承重） | 绿 |
| ③-4 | 经 `import { Name as A }` 起别名的 schema ⇒ 不报（import 别名线承重） | 绿 |
| ③-5 | ⭐ 名单里的 schema 一旦落地 ⇒ checkRoster 红（接了线要摘掉主张） | 绿 |
| ③-6 | ⭐ 名单外出现未落地 schema ⇒ checkRoster 红（新缺口不能静默入库） | 绿 |
| ③-7 | 名单格空理由 ⇒ 红 | 绿 |
| ③-8 | 名单格指向已不在取材面的 schema ⇒ 红（守着不存在的东西） | 绿 |
| ③-9 | 同名 schema 登记两次 ⇒ 红 | 绿 |
| ③-10 | 取材面 0 枚（barrel 断掉）⇒ checkRoster 红在取材而非退回全对 | 绿 |
| ④-1 | 给具名保留那枚加一个 `.safeParse` ⇒ 它从「未落地」变「已落地」（判据当场改判） | 绿 |
| ④-2 | 当前真实语料里没有为它造出的应用点（保留格是「今天确实没人接」，不是误判） | 绿 |

## 6. 变异机：5 发逐线点名 + 1 控制组，源与判据各抹各的

对守卫**模块**抹真字节、每发单跑守卫测试（18 发）、**快照字节**回滚（不碰 git —— 0100 的两个新文件本轮还没提交，`git checkout --` 会把模块整个抹掉，这是 0093–0099 反复踩的同一坑）。锚点全部取**无正则字面量**的简单行（初版把含 `replace(/[…]/gu)` 那行当锚点，反斜杠转义把模块改崩出 unterminated-string，预热即停机——锚点得选得让 `replace` 之后仍是合法字节）：

| 发 | 变异 | 杀死的线 | 实测红 |
| --- | --- | --- | --- |
| M-pred | `isSchemaAppliedIn` 恒真（「有没有应用点」那根线抹空） | ②-a、②-b、②-c、③-1、③-6、④-1、④-2 | 红 7 |
| M-alias | `collectSchemaAliases` 退回只认导出名（const / import 别名两根线摘掉） | ②-a、②-c、③-3、③-4 | 红 4 |
| M-extract | `collectDeclaredRequestSchemas` 恒空（取材面摘线） | ①-a、②-a、②-c | 红 3 |
| M-find | `findUnappliedRequestSchemas` 恒 `[]`（承重谓词抹空） | ②-c、③-1、③-6 | 红 3 |
| M-roster | `checkRoster` 恒 `""`（双向判抹成恒绿） | ②-a、③-5、③-6、③-7、③-8、③-9、③-10 | 红 7 |
| K1 | 改一行模块头注释（测试不读它，声明为应存活） | 无 | 存活（控制组如预期） |

归因按 round375 / round412 / round415–419 老规矩：ANSI 先剥净再逐行匹配 `×` 那行的 it 标题，5 根真实线**各自**有独立目击者（M-alias 只红别名那两根线、M-find 只红谓词那格、M-roster 只红双向判那一片），控制组 K1 如预期存活。5 发真实线全部被杀、每发各担一根线；剪线 6 根（含 1 控制组）后模块 SHA 回滚核对一致，复跑 18/18 全绿。

## 7. 红探针与坐标

红探针在 HEAD（无守卫、`setRoleCharterRequestSchema` 仍未应用）+ 最终测试字节上跑：②-a 的报警体是「名单外出现了 hub/src 零应用的 schema」（若把那枚从名单摘掉）；③-6 `expected …toContain 名单外`。删掉 2 枚那发不存在——这发**不删生产字节**，红探针体现在判据本身：把具名保留那枚临时从名单摘掉，checkRoster 立刻报「名单外出现了 hub/src 零应用的 schema」；给它接上 `.safeParse`（合成语料）则 checkRoster 报「名单里的 … 现在有应用点了」。两种改法各自当场红，证明尺子有牙。

坐标说明：本轮**没改任何生产源文件**，只新增两个守卫文件（`test/arch/contract-request-schema.ts` / `.test.ts`，尾追）+ 在 `test/arch/production-deps.test.ts` 的 NEEDS 名单补一行（该守卫 walk 进 `packages/hub/src` 并读文件内容拼语料，正踩在越界探针住址上，按 WIRED 第一种接法在 walk 里调 `isRuntimeFixture` 排除——与 0097 css-rule-dead 同格）。`test/arch/doc-refs.test.ts` 的 0100 SNAP 组只钉**机器可查的坐标**（`packages/contracts/src/role.ts:91`、`packages/contracts/src/index.ts:437`、`test/arch/contract-request-schema.ts:178`、`test/arch/contract-request-schema.test.ts:88`）；`roles/service.ts:681`（`export async function setRoleCharter(`）与 `http/charter.ts:158`（`export async function saveCharterRoute(`）也是 .ts 机查坐标，一并入 SNAP。

## 8. 记下来但没动的

- 守卫只建模**本仓真实出现过**的取材形态（barrel 重导出的 52 枚）与消费形态（导出名 + 两种本地别名的 `.parse`/`.safeParse`）。应用判定面是完备的：本仓 hub/src **没有** `.strict().parse` 这类派生形态（语料已复核），所以「导出名 + 别名」并集不会漏判。哪天出现新的一种应用写法（例如把 schema 存进一个 map 再统一 parse），得先给判据加那一族，别让它静默漏判成「未落地」。
- `UNAPPLIED_REQUEST_SCHEMA_ROSTER` 今天**只有一格** `setRoleCharterRequestSchema`（写清了为什么是契约先行、由谁在将来接上），是登记表不是垃圾桶：新增别的未落地 schema 要另加一条并写明处置（判断 / 覆盖 / 排期），不许留成无主豁免。
- 判据朝「已落地」保守：命中导出名或任一别名的任一应用点即判落地，只会在「真的全都没接」时误报未落地（假红），绝不会把已接线的误判成未接（假绿）——假红比假绿贵（0007 §4.1），本仓反复栽的那族，所以这里宁可朝「落地」多判。
- 与 0068 ui-caller-roster 同构、不同格：ui-caller-roster 配平「**已实现端点**有没有渲染侧调用方」，这一发配平「**契约 schema** 有没有 hub/src 应用落点」。两者都是「双向判 + 具名保留名单」的形状，判据本体各自独立。

## 9. 实跑读数

全量读数（在最终字节上跑；INDEX 被 check-gate 与 verify 都读，门禁绿后再改它即作废判据）：

- vitest 全量（`--exclude test/e2e/**`）：214 文件全绿，4356 passed | 6 skipped（0099 基线 213 文件 / 4338 主套 + 本条守卫 1 文件 18 发）；守卫单文件 18/18。
- e2e 全量：76 passed（exit 0）＝ `test/e2e` 面 `test(` 声明数 76，基线自算、本轮 e2e 面零改动。
- check-gate：exit 0、FAIL 0（C7 对 `docs/INDEX.md` 报 0 处轮次相对指称）；verify：SUCCESS。
- lint：两个新文件已跑 `biome check --write` 把 organizeImports/format 清到 0，全树 biome 净新增 0 error。
- schema 应用轴在最终字节上复跑：barrel 52 枚 / 51 已落地 / 1 枚（具名保留那枚）hub/src 零应用 ⇒ 轴对自身闭合。
- 新文件三处 arch 守卫联动（非「新增文件就该绿」，是各有那根线）：production-deps 把 `contract-request-schema.test.ts` 登记进 NEEDS（walk hub/src 读内容，与 0097 css-rule-dead 同格）；lint 对新文件走「修代码不登记 LINT_BASELINE」；test-type-baseline 保持 0 类型错。
