# 0120 角色读视图的形状闸：`roles.category` 是全表唯一没有 CHECK 的枚举列

登记入口：0102 那份 `UNAPPLIED_READ_SIDE_ROSTER` 里的 `roleViewSchema` 那一格，
以及 0111 明写在模块头的那句「反面（词表存在但没有对应 DDL 域）不判红」。
本篇不推翻谁的药方 —— 它是一次【逐枚复核】的产物：把 0102 名单里那 5 枚一枚一枚
对着今天的代码读，结果 1 枚的理由是错的、2 枚接了等于自我复读、1 枚属于另一格，
只有 1 枚是真缺口。
结论先行：**真缺口是 `roleViewSchema`，而它缺的那一格比「忘了 safeParse」更具体 ——
它撞上了一列没有任何库级约束的枚举**。

## 1. 缺陷的形状

角色那族读路径把库行交给界面之前，只经过一处装配。装配里那一行是：

```
category: row.category as RoleCategory,
```

`as` 在运行期一个字节都不做。所以「契约说 category 只有五种」这句话，从库到界面的
整条路上一次都没有被执行过 —— 与 0102 整篇立的那族形状完全同格，只是这一枚撞上了
一个放大它的巧合。

## 2. 放大它的那一格：这一列在库里也没有约束

`roles` 表的 DDL 里，两个枚举列各挂一道 CHECK，`category` 那道没有：

```
kind         TEXT NOT NULL CHECK (kind IN ('builtin', 'custom')),
category     TEXT NOT NULL,                    -- 职能分类（executive/product/…）
model_tier   TEXT NOT NULL CHECK (model_tier IN ('management', 'execution')),
```

⇒ 契约外的分类**写得进库**。写侧那道 zod（`createRole` / `updateRole` 的请求契约）确实拦着，
所以「HTTP 面正常操作」永远造不出这种行；能造出它的是迁移里那段裸 SQL 种子、
手工改库、以及未来某个手写 UPDATE 的迁移 —— 这些恰好是全仓绕过一切 zod 的三条路。

0111 那守卫也不管这一格，而且是**刻意**不管：它把【已存在的 CHECK】配到导出词表做值集
相等，反面「词表存在但没有对应 DDL 域」写在模块头明说「不判红」，理由是 contracts 里有
大批纯接口层词表本来就不该有 CHECK。这个设计对它是对的（不然一片假红），代价就是
`category` 这种「本该有却没有」的列在那把尺子下是隐形的。两件事合起来：
**没有任何一把现存的尺子会告这一列**。

## 3. 坏值到界面之后会做什么（这一格不是「显示得丑一点」）

`packages/web/public/group.js` 里那张贴着 category 的表是一张**没有兜底**的字面量表
（executive/product/engineering/design/support 五项）。越界值查出来是 `undefined`，
直接落进模板串，于是岗位卡片副标题印成：

```
undefined · 内置 · 3 人在任
```

两处都是这个形状。更贵的是编辑那一格：category 用一个 `<select>`，option 只从那张表
生成 ⇒ 库里那个越界值没有任何 option 能选中，浏览器退回首项，于是运维打开那张表单
按下保存，坏值就被**静默洗成 `executive`**。也就是说这个缺陷自带一个「把事故痕迹抹掉」
的机制 —— 想事后查「它原来是什么」已经查不到了。

这就是本篇选择在**装配处抛**而不是发个错误码的原因：坏值不会崩，它会一边显示成别的东西、
一边把自己改掉。

## 4. 落点与立场

- **落在装配处**（`rowToView`），不落在 GET 的 handler：这一格是行 → 视图的**唯一**装配处，
  列表、单读、编辑装配、写后回显四条路全过它。落 handler 只挡得住其中一条。
- **抛**，不回错误码：与 `charter/store.ts` 的 `assertCharterShape`、
  `members/service.ts` 的 `assembleMember` 同一立场 —— 契约与库不一致必须当场响。
  HTTP 层那一发统一的 catch 会把原文带进 500 的 body（本机回环，读的人就是修它的人），
  所以消息里带 `role_id`：守门红时要能直接定位是哪一行。
- **不在这列补 DDL CHECK**：本篇没动 schema。补 CHECK 是对的方向，但它是**另一格**
  （迁移、以及「已有非法行时迁移会失败」那串问题），而且补完之后读侧那道闸仍然该在 ——
  它守的是「契约与库口径一致」，DDL 守的是「这一列今天能不能被写坏」，两把尺子不同源。
  登记在这里，不在本篇顺手做。

⚠ 同一个 `rowToView` 里 `kind` / `model_tier` 那两枚三元式是**先归一再进闸**
（`row.kind === "builtin" ? "builtin" : "custom"`）。因此新加的这道闸量不到它们的越界值。
这不是漏接线：这两列有 DDL CHECK，越界行物理上不存在 ⇒ 在那里写判据是一把**没有可达
红形状的尺子**。理由由变异臂 M7 作证（把 `kind` 退回 `as` 裸转 ⇒ 探针全绿），不靠散文自证。

## 5. 判据

新增 `packages/hub/test/roles/read-view-gate.test.ts` 五发，夹具每发一个独立库：

1. **夹具自锁**：种子行今天全在 `ROLE_CATEGORIES` 内、`boss` 在列、列表非空 ——
   这发如果红，说明后面几发量的是一个空集合或被误伤的闸。
2. **投毒 ⇒ 列表当场抛，且报错点名是哪一行哪一列**：先自锁 `rawCategory === "exec"`
   （毒确实落库），否则这一发量的是一条合法行、抛与不抛都与闸无关。
3. **同一条闸覆盖单读与编辑装配**（与列表共用同一次装配）。
4. **对照**：把值改回合法的 `executive` ⇒ 单读与列表重新读得到 ⇒ 闸不是恒红。
5. **毒在别的行也只响那一行所在的读**：投毒一个非 `boss` 行 ⇒ 报错点名那一行，
   而 `getRole(boss)` 仍然干净（证明闸是逐行判，不是「有坏行就整表拒」的那种粗判）。

为什么直接 `UPDATE` 而不走服务：这一发要模拟的正是「服务自己绝不会写、但库里就是有」
的那一行；走 `updateRole` 反而测不到 —— 写侧的请求契约本来就拦着非法 category。

同时 `test/arch/read-side-view-schema.ts` 的名单摘掉 `roleViewSchema` 那一格，
`test/arch/read-side-view-schema.test.ts` ②-c 那份逐枚清单跟着收敛到实测的 4 枚
（`approvalDetailResponseSchema` / `assetViewSchema` / `dispatchRuleListResponseSchema` /
`feedItemSchema`）。这条收敛是**被测出来**的：②-c 当场报「4 对不上 5」，不是我先改了清单。

## 6. 变异机

`.workbuddy/round444-view-gate-mutations.mjs`，7 臂，逐臂真抹字节 → 只跑那一发探针 →
按退出码判红绿 → 按 md5 证还原逐字一致。空白基线先跑一发，**基线不绿则整个脚本抛**。

| 臂 | 刀口 | 预期 | 实测 |
| --- | --- | --- | --- |
| M1 | 删掉整块 `if (!parsed.success) throw` | RED | RED（红 4 发） |
| M2 | 报错文案不带 `role_id` | RED | RED（红 2 发） |
| M3 | 反极性 `!parsed.success` → `parsed.success` | RED | RED（红 5 发） |
| M4 | 越界值静默归一成 `executive`（闸永不响） | RED | RED（红 4 发） |
| M5 | `category` 换成 `as` 裸转写法（闸仍在） | GREEN | GREEN |
| M6 | 中和夹具的投毒（毒不落库） | RED | RED（红 4 发） |
| M7 | `kind` 退回 `as` 裸转 | GREEN | GREEN |

M5/M7 是**声明的存活**，不是漏网的线：M5 证「那枚 `as` 本来就一个字节都不做、承重的是
新加的 `safeParse`」；M7 是 §4 那句 ⚠ 的证人（`kind` 没有可达的红形状）。
M6 是必要性证人：把毒的注入点中和 ⇒ 判据必须响，不然第 2/5 发量的是一条合法行。

### 6.1 变异机自己造了一次七臂全绿的假象

第一版 runner 用 `execFileSync("npx", …)`。Windows 上 `npx` 是 `.cmd`，`spawnSync` 直接
`ENOENT`，而当时写的 `e.status ?? 1` 把「压根没跑」当成了退出码 1 ⇒ **七臂全报 RED**，
其中四臂「符合预期」。当时唯一的露馅痕迹是每臂「红用例 0 发」—— 归因行一条都没解析出来。

修法三条，都进了那个脚本的头注释：

1. 直接 `spawnSync(process.execPath, ["…/vitest/vitest.mjs", …])`，不经 shell；
2. **只有真拿到退出码才判红绿**：`r.error` / `r.signal` 一律当场抛，不许冒充任何一种颜色；
3. 用 tap-flat 的逐用例状态行证「跑的确实是这一发」——**0 条状态行也当场抛**，
   并在跑臂之前先打一发**空白基线**（不绿就抛，否则每臂的 RED 可能只是既有红）。

判据（退出码）与归因（哪几发红）是两件事：这一族至少第四次撞「仪器坏了却报出像样的读数」。
`?? 1` 那半句是这一发的真凶 —— **缺失的读数必须抛，不能被折叠成任何一种颜色**。

## 7. 复核 0102 名单的副产品：一枚写错的、三枚接了等于自我复读

本篇原计划是「按名单逐枚接线」。逐枚读代码之后只有 `roleViewSchema` 落地了，其余四枚
在名单里的**理由**需要修正或定性，全部登记在这里而不是默默留着：

- **`assetViewSchema` —— 理由写错了**。名单原文称「GET 那个 handler 直接把 `getAsset`
  的返回体发出去」。这不对：那条路由发的是 `asset.data` 那份 **BLOB**（外加三个头），
  压根没序列化 JSON 行。真正把这份元数据序列化出去的是**上传**那条路由的
  `res(201, { ok, asset, created })`，而 `packages/web` 里对资产 URL 的全部用法只有
  `<img src>`，没有任何消费端会替它验形状。**结论不变**（今天确实零应用），但**依据换掉**，
  名单里的 reason 已按实测改写。⚠ 这一枚是「登记的理由会过期」的样本：登记当时可能也对，
  但它描述的代码后来被 0119 改写过（那条路由加了交付头），没人回来复核这句话。
- **`dispatchRuleListResponseSchema` / `approvalDetailResponseSchema` —— 接上等于自我复读**。
  两枚的**内容物**已经在自己的装配处过了 `.parse`（单条那份 `dispatchRuleViewSchema` /
  详情那份 `approvalDetailViewSchema`），而外层那个 `{ rules: … }` / `{ approval, asOfMs }`
  是 handler 用字面量现拼的：在外层再 `.parse` 一次，判的是「刚拼好的字面量形状对不对」——
  一把只会绿的尺子。⇒ **不接线**，保留登记，且这一条定性已写进这两枚各自的 reason
  （名单格不止说「还没接」，还说「照着接也不承重」，否则下一个人会把它当待办清掉）。
  理由不是「懒得接」：判别力这条纪律本仓早有实测（0005「断言的判别力不来自条数，来自它
  能否区分」、0006 那族「测试变红不是断言有判别力的证据」反过来读即「恒绿的断言不承重」），
  本篇只是把它用到【外层响应包装】这一格上。真要收宽这两格，前提是先有一个
  **能造出非法外层形状**的入口，那属于别的轮次。
- **`feedItemSchema` —— 另属一格，本篇没接也不给它编理由**。它是 SSE 帧的对外形状，
  不以任何 handler 的字面量为外层，帧由多条生产者路径流向线上（0101 守的是生产侧）。
  在 SSE 出口 `.parse` 一帧是**真会红**的判据（`kind: ""`、负 `seq`、以及 reason 里那族
  「用 `"none"` 占位taskId」的错形都拦得住）—— 所以它**不属于上面那族自我复读**，本篇
  把它混进去过一次、当场自己否掉了。它留在名单里的理由仍是原来那句「读侧契约先行」。
  ⚠ `.passthrough()` 只放宽「未知字段」一项，其余字段照常判 ⇒ 别拿它当「接了也没用」的借口。
  这一格本篇**没做**，登记在此作为后续可接的真格子。

## 8. 顺手修的三处陈旧计数

- `read-side-view-schema.ts` 模块头与「名单本体」那两处的硬编码条数改成不写死，并把规则
  写进头注释：**条数随「哪条读路径接上了闸」而动，真实读数只在 ② 那一发的 `toEqual([...])`
  里逐枚钉一次**。
- `read-view-gate.test.ts` 里两发用例名写「三处读者」、`service.ts` 注释先写「九个调用方」
  后改「六个调用方」——三处都不是数出来的。改成点名字段（列表 / 单读 / 编辑装配 / 写后回显）
  并留一句 grep 指路，条数不再进文本。
- ⚠ 过程中我自己往新写的头注释里塞了一句**没取证的过程主张**（「0103 摘掉一枚就没人回来
  改这里的『6 枚』」）。`git show HEAD` 复算之后它站不住：当时那句 6 枚 = 名单 5 格 +
  同段点名的 `pluginToolViewSchema`，是个自洽的数，不是陈迹。已删成只留规则、不留故事。
  这是「别把设计理由写成观察结果」的又一次复发，复现路径也照旧：**先写结论、后补证据**。

## 9. 全量门禁的读数，与两发只在并发下出现的 flake

全量七门最终读数：主 vitest 230 文件 4689 passed | 6 skipped（连跑两遍同一读数）、
e2e 86 passed、`tsc -b` 与 tsconfig.test 两侧 0 条类型错、biome 0 error / 120 warning
（HEAD 那份工作树同尺子 0 error / 120 warning、逐规则计数逐条相等 ⇒ 净新增 0）、
verify SUCCESS、check-gate 判不了或不符 0、`node --check` 两份脚本过。

中间那一遍全量先红了两发，两发单独跑都是绿的，之后连跑两遍全量也再没红过。
按「只登记现象，不写没复现的归因」的老规矩分别记：

1. **css 死规则守卫那条「生产者语料非空」抛 ENOENT** —— 这一发的成因**查实了**：它的语料
   walk 从 `packages` 整棵树递归，跳过的名单只有 `node_modules` 与 `dist`，**没有 `.tmp`**；
   而 `packages/hub/test/db/backup.test.ts` 的 afterAll 会 `rmSync` 自己那份带 pid 的夹具
   目录。两条并发腿撞在一起 = walk 正读那个目录、属主进程把它删了。`git show` 复算过 HEAD
   那份 walk：跳过名单一字未动，本篇也没碰这两个文件。**「为什么以前没见它红」没有取证**——
   本篇新增了一个测试文件、会改变并发调度，这只是候选解释，不写进结论。
   修法属于那条守卫自己的格子（walk 该跳过夹具根），不在这里顺手做。
2. **`serve/assemble.test.ts` 那条真起真停的 fetch 抛 `bad port`** —— 现象之外**没有归因**：
   单独跑绿、复跑两遍全量绿，投毒条件没复原过，所以不写它「大概是什么」。只登记这一族
   （真绑回环端口的用例）在并发全量里出现过一次端口层失败。

顺带一条流程教训：**格式闸会在门禁绿之前把新写的那行长中文 throw 判红**（`format` 是
error 类目，基线外的新类目 ⇒ lint-baseline 那条当场红，红话点名类目）。本篇是「格式化
之后行号全部作废」的又一次现场——那次 biome 只搬了探针自己文件里的行，`describe` 停在
原位，所以快照没动；判「要不要重钉」的依据是重跑 doc-refs，不是猜它没动。

## 10. 落轮（0030）：给 `roles.category` 补上 DDL CHECK

§4 登记的那格落地了：新增 `packages/hub/resources/migrations/0030_roles_category_check.sql`，
终态 schema 里 `roles.category` 挂上与 `ROLE_CATEGORIES` 逐字相等的 CHECK。落点前必须先
解决迁移框架的一个机制问题——**SQLite 没有 `ALTER TABLE … ADD CONSTRAINT`，补 CHECK 必须
整表重建；而重建第一步 `DROP TABLE roles` 会撞到四个指着它的孩子**（members / groups /
cos_dispatch_rules / 自引用 reports_to），需要 `PRAGMA foreign_keys=OFF`；但框架把整个
迁移文件包进 `BEGIN IMMEDIATE`，而这条 PRAGMA 在事务内是 **no-op**（`fk-off-intx-probe` 实测）。
「迁移脚本自己想关」这条路也走不通：脚本没有能力在事务外执行任何语句。

### 10.1 框架机制：文件头标记 + 事务外交互

`migrate.ts` 新增对文件头标记 `-- requires foreign_keys=off`（前 8 行内）的解读，语义如下：

1. **BEGIN 之前**框架在事务外执行 `PRAGMA foreign_keys = OFF`（唯一能在事务外生效的位置）；
2. 事务内照常 `exec` 整个迁移文件——`COPY → DROP → RENAME` 全程不再校验外键；
3. 事务内、`COMMIT` 之前跑 `PRAGMA foreign_key_check` **兜底**：重建若把既有数据弄悬空了
   （比如 DROP 带走了某张子表倚仗的父行），非空即抛、整条迁移回滚；
4. `finally` 里**无论成败**恢复 `ON`（`openDb` 出厂设置就是 ON，恢复 ON 是回到出厂状态）。

配套护栏一根：迁移脚本自己写 `PRAGMA foreign_keys=off` 而文件头没有标记 ⇒ 拒绝并指路
框架机制（标记解读成 `--` 注释行不算声明，另有正反两发锁住）。这段机制逻辑进
`migrate.ts` 后，`packages/hub/test/db/migrate.test.ts` 补了 4 发 + 版本清单，共 16 发全绿。

### 10.2 迁移本体：换名顶替 + 不洗坏值 + 行李原样带走

- 拷贝路径 `INSERT … SELECT` 把坏值**原样搬进来**，然后新表的 CHECK 当场拒绝整条迁移、
  回滚——于是「库里已有坏值」在这里炸出来而不是被静默归一（§3 那枚「把事故痕迹抹掉」
  的机制，DDL 这一侧用炸出来对抗）。
- `role_id` 行本身不能变（孩子们指着它）；触发器与索引原样重建（`roles_builtin_no_delete`、
  `roles_builtin_no_rekind`、`idx_roles_reports`），重建一场不许丢了只读保护。
- 种子行时间戳固定 epoch 不变（迁移可重放）。

### 10.3 守卫读数连锁

- **0111**（ddl-check-domain）：域 23 → **24**（配对词表 19 → **20**，`ROLE_CATEGORIES` 补上）；
  文本侧 24 → **27**（0030 的 `roles_new` 过渡壳那三条 CHECK 也在文本里，终态 schema 只有换名后
  那一枚——正反两发把「文本 27 / schema 24」一起钉住）。
- **0112**（fk-target-resolvable）：迁移 29 → **30**、文本侧声明 52 → **53**、stale 名单 3 → **4**
  （多了 `roles_new.reports_to → roles` @0030:38——挂在一个终态里不存在的过渡表名上）。
- **0104**（ddl-table-orphan）：取材面 29 → **30** 份迁移。
- **zero-producer**：`KNOWN_TABLES` 补 `roles_new`。
- `fk-target-resolvable.test.ts` 与 `ddl-check-domain.test.ts` 的「五段 N 发」结构未变，
  只更新读数锁与 roster。

### 10.4 变异机

`.workbuddy/round450-fkoff-mutations.mjs`：剪框架那 5 根线（忽视标记、事务内关、不跑
foreign_key_check、不恢复 ON、内联护栏失效）全 **KILLED**；控制臂按声明存活。逐臂真抹
字节 → 只跑相关那一发 → 按退出码判红绿 → 内存 SHA 回滚 + `git status` 双证零残留。

### 10.5 与 0120 前几节的关系

§4 那枚读侧闸（`rowToView` 抛）**仍然该在**：它守的是「契约与库口径一致」，DDL 守的是
「这一列今天能不能被写坏」，两把尺子不同源。0030 只补后者；前者在 §4 已落地。自此
`roles.category` 与 `kind`/`model_tier` 对齐——越界行物理上不存在，读侧那枚闸对 category
也成了「没有可达红形状的尺子」，但它仍是那族读路径拒绝漂移的第一道保险，不摘。

### 10.6 测试适配：0030 生效后 §4 判据的种毒方式换了

`packages/hub/test/roles/read-view-gate.test.ts` 原判据 5 发、投毒走裸
`UPDATE roles SET category = 'exec'`——0030 的 CHECK 落库后这一发当场被
`CHECK constraint failed` 拒绝，整组 5 发（除夹具自锁）转红。这是 DDL 生效的实证，但
判据本身要换种毒路径才能继续量读侧闸：

- **种毒改走 `PRAGMA ignore_check_constraints = ON`**：先 ON、UPDATE、finally OFF。
  「服务写不进、库里就是有」那格（§4 原注释的语义）在 0030 之后只剩这一条路能造出来，
  保持绕过一切服务与连接级约束的立场。
- **新增第 6 发**：普通 `UPDATE roles SET category = 'exec'` 必须抛
  `CHECK constraint failed`、且 `SELECT` 回来仍是 `executive`——量的是 0030 的物理闸
  （今后续写不坏），补上了原注释里「全表唯一没有 CHECK」那半句被删除后留下的空位。
- **新增第 7 发**：`ignore_check_constraints` 特技灌毒后，`listRoles` /
  `getRoleForEdit` 照拦、点名 `boss`——证明读侧闸不靠 0030 顶班（两把尺子各自承重，
  即使坏行真落库，装配处照样不让它到界面）。
- 测试头注释同步改写：DDL 挡【今后写不进】，读侧闸兜【0030 之前旧库遗留 / 手工绕过
  一切闸写进库】的坏行，两把尺子分工。判据总数 5 → 7，INDEX 0120 bullet 已同步。


