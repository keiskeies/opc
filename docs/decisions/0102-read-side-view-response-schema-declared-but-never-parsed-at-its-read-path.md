# 0102 · 契约里以「唯一真源」重导出的读侧（视图/响应）schema，却没在它的读路径上被拦过一行

## 1. 一句话

0100 守的是**请求侧**输入校验有没有落地（一份重导出的 `*RequestSchema`/`*QuerySchema` 有没有被 hub 路由/service 真的 `.parse`/`.safeParse`）。0101 换到了**事件侧**（联合里声明的 kind 有没有生产者）。这一发是 0100 的**读侧镜像**——守的是**输出校验有没有落地**：一份在共享契约里声明、并以「唯一真源」身份从 barrel（`packages/contracts/src/index.ts`）重导出的**视图/响应** schema（`*ViewSchema`/`*ResponseSchema`/`*ItemSchema`/`*FrameSchema`/`*DetailSchema`，今天 **27 枚**），若 `packages/hub/src` 里**没有任何一处**真的 `.parse`/`.safeParse` 它（且它也没被某个**已落地**的父 schema 传递强制），那么这条**输出**校验器就是一份**静默未强制的纸面契约**：它看着是「读出来的那行长什么样」的形状闸门，其实没有任何一条读路径拿它拦过库行。

本仓读侧的支配纪律恰恰是**反过来立**的：documents / meetings / groups / members / talent / rhythm 那一族 service 读回一行就 `xViewSchema.safeParse(row)`、坏形状当场拒当合法视图（「行形状坏」那句日志）。所以「一份重导出的视图 schema 却没在它的读路径上被拦过」是**这一族里缺的那一格**、不是常态。复跑出**恰好 5 枚零直接应用**（下面 §3 逐枚给理由），其中第 6 枚候选 `pluginToolViewSchema` 是**经由**已落地的 `pluginViewSchema` 传递强制的（它是 `pluginViewSchema` 的 `z.array` 成员，`packages/contracts/src/plugin.ts:35`；父 schema 在 `packages/hub/src/plugins/service.ts:315` 过了 `.safeParse`），父过一次那一刻它一起过了——它**不算**真缺口，被传递强制那根线判成「已落地」、从名单里摘出去，但具名写在模块头里防「只认导出名」的旧尺子把它误判成未落地（假红）。修复 = **零生产改动**（不删不补，只登记 5 枚「读侧契约先行」格）+ 新守卫 `test/arch/read-side-view-schema.ts`（四段 18 发判据，承重谓词 `findUnappliedReadSideSchemas` 在 `test/arch/read-side-view-schema.ts:230`；双向保留名单 `UNAPPLIED_READ_SIDE_ROSTER` 在 `test/arch/read-side-view-schema.ts:256`）。

## 2. 复算：这一格是怎么被指出的

round422 把「重导出的读侧视图/响应 schema 有没有在它的读路径上被 `.parse`/`.safeParse` 拦过」从「靠人记得去 grep」变成一把量得出东西的尺子。取证先过**正控制组**（0068「零命中必须先过控制组」）：

- **取材面**：契约 barrel（`packages/contracts/src/index.ts`）里重导出的读侧视图/响应 schema（`*View/*Response/*Item/*Frame/*Detail` 五个后缀）采出 **27 枚**；声明侧与 barrel 一一对应，没有「声明了却没重导出」的暗格。
- **消费侧语料**：`packages/hub/src` 全部源码（js/ts/tsx/mjs，不含 node_modules 与 dist，**已排掉运行期夹具**）。
- **契约声明侧语料**：`packages/contracts/src` 全部源码——传递强制判定要读「某 schema 被组合进哪个 `const` 定义」，那份信息住在声明侧。
- 逐枚比对（直接应用 + 传递强制两条线都判）后收敛成 **22 枚已应用（21 直接 + 1 传递）、5 枚零直接应用**：`assetViewSchema` / `roleViewSchema` / `dispatchRuleListResponseSchema` / `feedItemSchema` / `approvalDetailResponseSchema`。初版「只认导出名」的探针对 `pluginToolViewSchema` 判成未落地（假红），补上「被已落地父 schema 组合也算已落地」那根传递线后，它被正确判成已落地、从缺口里摘出去，只剩 5 枚真 finding，且它们确凿是「读路径今天没人拦它」。

## 3. 病因：读侧契约先行的视图/响应 schema 先烂在「读路径」，契约先定死形状、读路径还没接这道闸

5 枚各自是**有理由的**契约先行（不是漏接线），逐枚写清：

- **`assetViewSchema`**（`packages/contracts/src/asset.ts:24`，barrel 重导出于 index.ts 的 asset 那格）：GET `/api/v1/assets/:id` 的 handler 今天直接把 assets service 的 `getAsset` 返回体发出去，`getAsset` 回的是 `Asset`（接口类型、不是 `AssetView`），整条读路径没有一处 `assetViewSchema.safeParse(row)`。契约先把「读出来的那一行」的形状定死并重导出，读路径却还没接这道闸。
- **`roleViewSchema`**（`packages/contracts/src/role.ts:24`）：GET `/api/v1/roles` 的 handler 直接 `res(200, { roles: listRoles })`，`listRoles` 回 `RoleView[]`（逐字段 map 出来的、没过 `roleViewSchema`）。写侧的 `createRoleRequestSchema` / `updateRoleRequestSchema` 都接了路由，唯独读侧那枚视图 schema 还没有读路径拿它拦过一行。
- **`dispatchRuleListResponseSchema`**（`packages/contracts/src/dispatch-rules.ts:39`）：GET `/api/v1/dispatch/rules` 的 handler 直接 `res(200, { rules: listDispatchRuleViews })`。单条那枚 `dispatchRuleViewSchema` 在 dispatch/rules 里过了 `.parse`，但把多条包成一个 `{ rules }` 的那份**列表响应**契约今天没有一处 `.safeParse`。
- **`feedItemSchema`**（`packages/contracts/src/api.ts:901`，`.passthrough()`）：SSE 帧的对外形状。hub/src 里那 3 处提到它的全是**注释**（events/bus、replay/query、serve/charter-pump）在论证「帧的 taskId 可以缺席」，没有任何一处真的 `.parse`/`.safeParse` 一帧。它是【规格】§5.8（事件总线 / SSE 帧格式）那族契约先行的形状。
- **`approvalDetailResponseSchema`**（`packages/contracts/src/api.ts:776`）：GET `/approvals/:id` 的响应 `{ approval, asOfMs }`。它内嵌的 `approvalDetailViewSchema` 在 approvals/query 里过了 `.parse`，但把 detail + asOfMs 包成一份完整响应的那份契约（app 的 `json(200, { approval: detail, asOfMs })`）今天没有一处 `approvalDetailResponseSchema.parse`。

下游危害：这些 schema 不参与编译（tsc 对「契约里多一个没人 `.parse` 的 schema」无感），也没有测试会数「27 枚读侧 schema 今天各有没有读路径拦过它」。它们悄悄长成「写进契约当形状闸门、读路径却从没拿它拦过一行」的暗格——库行坏形状时没有任何一道闸会拒。守卫把「哪枚没拦过」变成可复算的读数：新缺口若不在名单里 ⇒ 红；名单里那枚哪天真接上读路径了 ⇒ 双向判的另一半红逼着摘掉主张。

## 4. 落地：零生产改动，外加守卫与判据

- **修复**：无（5 枚 finding 都是有理由的读侧契约先行格。把读路径「补上」`.safeParse` 会改变响应行为、不是本轮该动的生产改动；删掉 schema 又等于把契约里定好的形状闸门从 barrel 拿掉，反而错。所以这一格**只登记、不删不补**，靠保留名单把它从「缺口」里摘出来）。
- **守卫**：新增 `test/arch/read-side-view-schema.ts`（取材面 = barrel 重导出的 27 枚读侧 schema；消费侧 = hub/src 全部源码、已排运行期夹具；契约声明侧 = contracts/src 全部源码；应用判定 = 直接 `.parse`/`.safeParse`（导出名 + 两种本地别名）**或**被已落地父 schema 传递强制（`z.array(X)` 成员 / `X.extend` 基类 / `: X` 字段类型引用）；承重谓词 `findUnappliedReadSideSchemas` 在 `test/arch/read-side-view-schema.ts:230`；双向保留名单 `UNAPPLIED_READ_SIDE_ROSTER` 在 `test/arch/read-side-view-schema.ts:256`）与 `test/arch/read-side-view-schema.test.ts`（四段判据，18 发，判据入口 `test/arch/read-side-view-schema.test.ts:111`）。

## 5. 判据：四段十八发，钉「读侧 schema 真有读路径拦过」

`test/arch/read-side-view-schema.test.ts`（① 取材面非空 3 发、② 全语料 22/27 已应用 3 发、③ 判据承重 10 发、④ 反向自证 2 发）：

| 段 | 判据 | 在最终字节上 |
| --- | --- | --- |
| ①-a | barrel 采得出 27 枚读侧 schema（体量有下限，且确含一枚具名保留那枚 + 一枚已落地对照） | 绿 |
| ①-b | 消费语料非空（空语料会把 27 枚全判未落地 = 假红一片） | 绿 |
| ①-c | 契约声明语料非空（传递强制判定要读它；空了会把传递线一并剪断） | 绿 |
| ②-a | ⭐ checkRoster 返回空串（名单与今天的读数自洽） | 绿（轴自身闭合） |
| ②-b | 具名保留的 5 枚今天确实 hub/src 零【直接】应用（名单格不是无主装饰） | 绿 |
| ②-c | 22 枚已应用的读数非平凡（未落地集合恰为那 5 枚，不多不少） | 绿 |
| ③-1 | 一枚新声明、从未应用的读侧 schema ⇒ 判据报出它 | 绿 |
| ③-2 | 被直接 `.safeParse` 过的 schema ⇒ 不报（导出名直接应用线承重） | 绿 |
| ③-3 | 只被本地别名应用（`const A = Name`）的 schema ⇒ 不报（const 别名线承重） | 绿 |
| ③-4 | 经 `import { Name as A }` 起别名的 schema ⇒ 不报（import 别名线承重） | 绿 |
| ③-5 | 被已落地父 schema 组合（`z.array(X)`）的 schema ⇒ 不报（传递强制线承重） | 绿 |
| ③-6 | 被组合进一个【未落地】父 schema 的 schema ⇒ 仍报（传递强制不成立） | 绿 |
| ③-7 | ⭐ 名单里的 schema 一旦（直接 or 传递）落地 ⇒ checkRoster 红（接了线要摘掉主张） | 绿 |
| ③-8 | ⭐ 名单外出现未落地 schema ⇒ checkRoster 红（新缺口不能静默入库） | 绿 |
| ③-9 | 名单格空理由 ⇒ 红（没理由的登记等于把缺口登记成豁免） | 绿 |
| ③-10 | 同名 schema 登记两次 ⇒ 红 | 绿 |
| ④-1 | 给具名保留那枚（`assetViewSchema`）加一个 `.safeParse` ⇒ 它从「未落地」变「已落地」（判据当场改判，正反控制组） | 绿 |
| ④-2 | 当前真实语料里没有为它造出的应用点（保留格是「今天确实没人接」，不是误判） | 绿 |

## 6. 变异机：6 发逐线点名 + 1 控制组，源与判据各抹各的

对守卫**模块**抹真字节、每发单跑守卫测试（18 发）、**快照字节**回滚（不碰 git —— 0102 的两个新文件本轮还没提交，`git checkout --` 会把模块整个抹掉，这是 0093–0101 反复踩的同一坑）。锚点全部取**无正则字面量**的简单行（M-pred / M-alias / M-transitive / M-find / M-extract / M-roster 各一根承重线 + K1 改头注释作控制组）：

| 发 | 变异 | 杀死的线 | 实测红 |
| --- | --- | --- | --- |
| M-pred | `isReadSideSchemaAppliedIn` union 恒 true（「有没有应用点」那根线抹空） | ②-a、②-b、②-c、③-1、③-6、③-8、④-1、④-2 | 红 8 |
| M-alias | `collectSchemaAliases` 退回只认导出名（const / import 别名两根线摘掉） | ③-3、③-4 | 红 2 |
| M-transitive | `isSchemaTransitivelyAppliedIn` 恒 false（`z.array`/`extend` 传递线剪断） | ②-a、②-c、③-5 | 红 3 |
| M-find | `findUnappliedReadSideSchemas` 恒 `[]`（承重谓词抹空） | ②-b、②-c、③-1、③-6、③-8 | 红 5 |
| M-extract | `collectDeclaredReadSideSchemas` 恒空（取材面摘线） | ①-a、②-a、②-c | 红 3 |
| M-roster | `checkRoster` 恒 `""`（双向判抹成恒绿） | ②-a、③-7、③-8、③-9、③-10 | 红 5 |
| K1 | 改一行模块头注释（测试不读它，声明为应存活） | 无 | 存活（控制组如预期） |

归因按 round375 / round420 / round421 老规矩：ANSI 先剥净再逐行匹配 `×` 那行的 it 标题，6 根真实线**各自**有独立目击者（M-pred 红「有没有应用点」整片、M-alias 只红 const/import 别名两格、M-transitive 只红 `z.array` 传递线、M-find 只红「报出未落地 schema」谓词、M-extract 只红取材那一格、M-roster 红双向判整组），控制组 K1 如预期存活。6 发真实线全部被杀、每发各担一根线；剪线 7 根（含 1 控制组）后模块 SHA 回滚核对一致，复跑 18/18 全绿。

## 7. 红探针与坐标

红探针在 HEAD（无守卫、5 枚读侧 schema 仍零直接应用）+ 最终测试字节上跑：把具名保留那枚（`assetViewSchema`）临时从名单摘掉，checkRoster 立刻报「名单外出现了 hub/src 未应用的读侧 schema」（②-a / ③-8）；给它接上 `.safeParse`（合成语料）则 checkRoster 报「名单里的 assetViewSchema 现在有应用点了」（③-7）。两种改法各自当场红，证明尺子有牙。

坐标说明：本轮**没改任何生产源文件**，只新增两个守卫文件（`test/arch/read-side-view-schema.ts` / `.test.ts`，尾追）+ 在 `test/arch/production-deps.test.ts` 的 NEEDS 名单补一行（该守卫的 `consumerCorpus` walk 进 `packages/hub/src` 并读文件内容拼语料、`contractCorpus` walk 进 `packages/contracts/src`，正踩在越界探针住址上，按 WIRED 第一种接法在 consumerCorpus 那一条 walk 里调 `isRuntimeFixture` 排除运行期夹具——与 0097 css-rule-dead / 0100 contract-request-schema / 0101 event-kind-producer 同格；contractCorpus 读的是契约声明侧、夹具不写进契约，无需排除）。`test/arch/doc-refs.test.ts` 的 0102 SNAP 组只钉**机器可查的坐标**（5 枚保留 schema 的契约声明 `packages/contracts/src/asset.ts:24`、`packages/contracts/src/role.ts:24`、`packages/contracts/src/dispatch-rules.ts:39`、`packages/contracts/src/api.ts:776`、`packages/contracts/src/api.ts:901`；传递强制那根线的证明 `packages/contracts/src/plugin.ts:35`（`pluginViewSchema` 的 `z.array` 成员）+ `packages/hub/src/plugins/service.ts:315`（已落地的父 schema）；判据入口 `test/arch/read-side-view-schema.test.ts:111` + 承重谓词 `test/arch/read-side-view-schema.ts:230` + 名单 `test/arch/read-side-view-schema.ts:256`）；路由/handler 那几处（catalog 的 GET /api/v1 路由、dispatch-rules 的列表端点、getAsset / listRoles 的返回体）正文里只以「handler 直接 res」散文形态引、不造会漂移的坐标引用。

## 8. 记下来但没动的

- 守卫只建模**本仓真实出现过**的取材形态（barrel 里五个读侧后缀的重导出）与应用形态（直接 `.parse`/`.safeParse` + 两种本地别名 + 三种传递强制：`z.array(X)` 成员 / `X.extend(...)` 基类 / `: X` 字段类型引用）。应用判定面朝「已落地」保守：直接**或**传递任一成立即判已落地，只会在「真的全都没接」时误报未落地（假红），绝不会把已接线的误判成未接（假绿）——假红比假绿贵（0007 §4.1），本仓反复栽的那族。
- **传递强制线是本发最关键的自锁**：只认导出名会把 `pluginToolViewSchema`（`pluginViewSchema` 的 `z.array` 成员、父已落地）误判成未落地 ⇒ 假红。它今天确实零【直接】`.safeParse`，但被 `packages/contracts/src/plugin.ts:35` 那个 `z.array` 成员 + `packages/hub/src/plugins/service.ts:315` 的父 schema `.safeParse` 传递强制。它**不在**名单里（已被判成已落地）；一旦哪天父 schema 那处 `.safeParse` 被拆掉，它会自动落进未落地集合、而名单里没有它那一格 ⇒ checkRoster ③ 立刻红。
- `UNAPPLIED_READ_SIDE_ROSTER` 今天**有五格**（5 枚读侧契约先行），逐条写清了为什么零应用不算缺口，是登记表不是垃圾桶：新增别的读侧 schema 却忘了接读路径要另加一条并写明处置（判断 / 覆盖 / 排期），不许留成无主豁免。哪天某条读路径真去 `.safeParse` 其中一枚了，双向判的另一半会红逼着把那一格摘掉。
- 与 0100 contract-request-schema **同族镜像**：0100 在契约 schema 的**声明侧**找请求/查询 schema 的零 `.parse` 落点（输入校验），这一发在同一声明侧找**视图/响应** schema 的零 `.parse` 落点（输出校验），并多一根**传递强制**线（读侧 schema 常作为已落地父 schema 的 `z.array` 成员/子字段被组合，父过一次 safeParse 它一起过）。往 barrel 重导出一枚读侧 schema 却忘了在它的读路径上接 `.safeParse` 时 0102 会红。

## 9. 实跑读数

全量读数（在最终字节上跑；INDEX 被 check-gate 与 verify 都读，门禁绿后再改它即作废判据）：

- vitest 全量（`--exclude test/e2e/**`）：216 文件全绿，4392 passed | 6 skipped（0101 基线 215 文件 / 4374 主套 + 本条守卫 1 文件 18 发）；守卫单文件 18/18。
- e2e 全量：76 passed（exit 0）＝ `test/e2e` 面 `test(` 声明数 76，基线自算、本轮 e2e 面零改动。
- check-gate：exit 0、FAIL 0（C7 对 `docs/INDEX.md` 报 0 处轮次相对指称）；verify：SUCCESS。
- lint：两个新文件已跑 `biome check --write` 把 organizeImports/format 清到 0，全树 biome 净新增 0 error（115 warnings 基线不变）。
- 读侧视图/响应 schema 校验轴在最终字节上复跑：barrel 27 枚 / 22 已应用（21 直接 + 1 传递）/ 5 枚（具名保留那 5 枚）hub/src 零直接应用 ⇒ 轴对自身闭合。
- 新文件三处 arch 守卫联动（非「新增文件就该绿」，是各有那根线）：production-deps 把 `read-side-view-schema.test.ts` 登记进 NEEDS（consumerCorpus walk 进 hub/src 读内容，与 0097 css-rule-dead / 0100 contract-request-schema / 0101 event-kind-producer 同格，consumerCorpus 那条 walk 接 `isRuntimeFixture` 排除运行期夹具）；lint 对新文件走「修代码不登记 LINT_BASELINE」；test-type-baseline 保持 0 类型错。
