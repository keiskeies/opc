# 0104 · DDL 里建出来的表，被任何一条活查询路径（FROM / INTO / UPDATE / JOIN / ALTER）都没碰过

## 1. 一句话

0092 / 0100 / 0102 守的是「契约字段 / 请求 schema / 读侧 schema 有没有落点」，0101 / 0103 守的是「事件 kind 有没有生产者 / 消费者」。这一发开的是【数据库表】这片此前没被任何守卫探过的取材面——`packages/hub/resources/migrations/*.sql` + `packages/hub/src/checkpoint/schema.ts` 里 `CREATE TABLE` 出来的 45 张表（减去 0028 建了立刻 `RENAME` 掉的过渡表 `conversations_new` 后，**44 张活表**）里，有多少张是【建了却没有任何活 SQL 语句去动它的数据】的孤儿表。表名是【唯一】标识（不像列名 `status` / `kind` 会在 43 张表里互相撞名、grep 归因不清），所以这张面天生比「列」那张面脆：表名出现一次就是引用一次。判据只认 5 格**数据读写**位置（`FROM <t>` / `INTO <t>` / `UPDATE <t>` / `JOIN <t>` / `ALTER TABLE <t>`），朝「有引用」保守方向（假红比假绿贵）。今天 44 张活表里 **38 张被至少一格活路径引用、5 张 5 格全零**：`charters` / `skill_mounts` / `artifacts_meta`（前 3 张是**被取代的残留**——活表分别在 `role_charters` / `member_skills` / `evidence_bundles`）与 `trust_scores` / `secrets`（后 2 张是**契约先行**——信任分 / secret 加密面是未来功能）。修复 = **零生产改动**（5 张 finding 都是有意登记，不删不补）+ 新守卫 `test/arch/ddl-table-orphan.ts`（承重谓词 `isTableReferencedIn` 在 `:95`、`findOrphanTables` 在 `:115`）+ 双向保留名单 `ORPHAN_DDL_TABLE_ROSTER`（在 `:127`）。

## 2. 复算：这一格是怎么被指出的

round424 把「DDL 建出来的表有没有活查询路径去动它」这件事从「靠人记得去 grep」变成一把量得出东西的尺子。取证先过**正控制组**（0068「零命中必须先过控制组」）：

- **取材面**：`packages/hub/resources/migrations/`（29 份 `0001_init` … `0029_assets_dedupe_per_purpose`）+ `packages/hub/src/checkpoint/schema.ts`（另两张表 `checkpoints` / `writes` 建在这）全部 `CREATE TABLE` 表名，**减去建表后立刻 `ALTER … RENAME` 的过渡表**。0028 的 `conversations_new` 是过渡壳（建了→拷数据→`DROP` 旧表→`RENAME` 成 `conversations`，见 `packages/hub/resources/migrations/0028_boss_private_conversations.sql:42`），它自己不是活表，排掉。采出 **44 张活表**。
- **消费侧**：`packages/hub/src` + `packages/web`（js/ts/tsx/mjs，排 `node_modules` / `dist` / 运行期夹具）。表名只在**查询位置**出现才算「被活路径引用」——即 5 格：`FROM <t>` / `INTO <t>` / `UPDATE <t>` / `JOIN <t>` / `ALTER TABLE <t>`。
- 为什么**只认 5 格**、不建模裸表名出现：注释、文档、`REFERENCES <t>(id)`（那是**另一张表**挂到本表的 FK，不是本表的活读写路径）、`CREATE INDEX … ON <t>(…)`（建索引不是读写数据）都会让裸表名「出现一次」。但 5 格是**数据读写**的真位置：只要一格命中就确实有代码在动这张表的行；5 格全零 ⇒ 这张表今天没有任何活路径碰它的行。
- 逐张比对后收敛成 **5 张「建了却 5 格全零」**：`charters`（`packages/hub/resources/migrations/0001_init.sql:188`）、`skill_mounts`（`packages/hub/resources/migrations/0001_init.sql:225`）、`artifacts_meta`（`packages/hub/resources/migrations/0001_init.sql:212`）、`trust_scores`（`packages/hub/resources/migrations/0001_init.sql:178`）、`secrets`（`packages/hub/resources/migrations/0001_init.sql:264`）。初版探针对「看起来该死」的这 5 张全报 5 格全零；对「其实有人读写」的 `role_charters` / `member_skills` / `evidence_bundles` / `tasks` / `events` 则**判已被引用**（活 SQL 语句各有一格命中），避免误报——这是正控制组守住的一片「其实有活路径」。

## 3. 病因：被取代的残留表 / 契约先行的表，烂在「查询侧」，建表接好了、读写路径缺位

- 一张表在迁移里被 `CREATE TABLE` 建出来（建表那半接好），却**没有任何一条活 SQL 语句去 `SELECT` / `INSERT` / `UPDATE` 它的行**——它不参与编译（tsc 对「建了没人读写」无感），也没有测试会数「44 张活表今天各有没有活路径去动它的行」。它悄悄变成「建了一张永远不会被读写的壳」，字节日志上完全看不见。
- 这 5 张分两格病因：
  - **被取代的残留（3 张）**：`charters` 是 0001 的旧岗位书表，0011 把岗位书搬进活表 `role_charters`（`packages/hub/src/org/commit.ts` / `charter/store.ts` 有 `INSERT` / `SELECT`）；`skill_mounts` 是 0001 的角色级挂载台账，`packages/hub/resources/migrations/0013_members.sql` 文件头明写「为什么另开 member_skills 而不是复用 skill_mounts」，活表是 `member_skills`；`artifacts_meta` 是 0001 的产物登记列，0002 起证据侧改用活表 `evidence_bundles`（`packages/hub/src/evidence/store.ts` 有 `INSERT INTO evidence_bundles`）。三张都是历史壳，被活表取代、5 格全零。
  - **契约先行（2 张）**：`trust_scores`（0001 §2 / 0011 记过它的外键坑）的信任分是未来功能，至今没有活路径读写；`secrets` 的加密 at rest 列，`packages/hub/src/http/auth.ts` 文件头明写「也不落 secrets 表」，secret 加密面是未来功能。今天这两条**只被建出来、5 格全零**，是有意为之的排期格。
- 下游危害：若哪天新加一张表、却忘了给它任何活读写路径（或反过来把一张活表的查询写错成另一张表名），它就长成一个「建了没人动」的暗格。守卫把「哪张建了却 5 格全零」变成可复算的读数：新缺口若不在名单里 ⇒ 红；名单里那张哪天真接上了活路径 ⇒ 双向判的第④半红逼着摘掉主张。

## 4. 落地：零生产改动，外加守卫与判据

- **修复**：无（5 张 finding 都是有意登记——前 3 张被取代的残留、后 2 张契约先行。删掉它们等于把「岗位书 / 挂载 / 证据 / 信任分 / secret」这些将来要接的功能壳从库里拿掉反而错；补一条假读写去「落地」它更是引入死代码——所以这一格**只登记、不删不补**，靠保留名单把它们从「缺口」里摘出来）。
- **守卫**：新增 `test/arch/ddl-table-orphan.ts`（取材面 = 迁移 + checkpoint 的 44 张活表、**排掉 RENAME 过渡表**；消费侧 = hub/src + web、**排 node_modules / dist / 运行期夹具**；引用判定 = `isTableReferencedIn` 的 5 格在 `:95`；承重谓词 `findOrphanTables` 在 `:115`；双向保留名单 `ORPHAN_DDL_TABLE_ROSTER` 在 `:127`）与 `test/arch/ddl-table-orphan.test.ts`（四段判据，21 发，⭐ 判据入口在 `test/arch/ddl-table-orphan.test.ts:107`）。

## 5. 判据：四段二十一发，钉「建出来的表真有活路径引用」

`test/arch/ddl-table-orphan.test.ts`（① 取材面非空 3 发、② 全语料 5 张读数 3 发、③ 判据承重 12 发、④ 反向自证 2 发）：

| 段 | 判据 | 在最终字节上 |
| --- | --- | --- |
| ①-a | DDL 采得出 44 张活表（45 减 1 张 RENAME 过渡表；确含 5 张具名保留 + 对照活表 `evidence_bundles`） | 绿 |
| ①-b | RENAME 过渡表 `conversations_new` 被排除（建了立刻 RENAME 成 `conversations`，它自己不是活表；而重命名后的活表在取材面里） | 绿 |
| ①-c | 消费语料非空（hub+web 都在；确含一张活表的引用，判据不只认 hub 侧） | 绿 |
| ②-a | ⭐ checkOrphanRoster 返回空串（名单与今天的读数自洽） | 绿（轴自身闭合） |
| ②-b | 5 张具名保留今天确实 5 格全零（名单格不是无主装饰） | 绿 |
| ②-c | 孤儿读数非平凡（恰 5 张 `["artifacts_meta","charters","secrets","skill_mounts","trust_scores"]`，不是 44 全报/0 报） | 绿 |
| ③-1 | FROM 一格承重：有 `FROM t` ⇒ 被引用；纯注释里的表名 ⇒ 不引用 | 绿 |
| ③-2 | INTO 一格承重（写路径，非 FROM） | 绿 |
| ③-3 | UPDATE 一格承重（改路径，非 FROM/INTO） | 绿 |
| ③-4 | JOIN 一格承重（读侧联表） | 绿 |
| ③-5 | ALTER TABLE 一格承重（在线 DDL 也算活路径） | 绿 |
| ③-6 | REFERENCES 挂过来的 FK 不算本表的活引用（只有 `REFERENCES t(id)`、没有 5 格位置 ⇒ 判未引用） | 绿 |
| ③-7 | 表名前后瞻承重（`events` 不误命中 `events_fts` / `sub_events`，词边界承重） | 绿 |
| ③-8 | ⭐ 名单外出现孤儿表 ⇒ checkOrphanRoster 红（新缺口不能静默入库） | 绿 |
| ③-9 | ⭐ 名单里的表一旦被活路径引用 ⇒ checkOrphanRoster 红（接了线要摘掉主张） | 绿 |
| ③-10 | 名单格空理由 ⇒ 红（没理由的登记等于把缺口登记成豁免） | 绿 |
| ③-11 | 名单格指向已不在取材面的表 ⇒ 红（守着不存在的东西） | 绿 |
| ③-12 | 同名表登记两次 ⇒ 红 | 绿 |
| ③-13 | 取材面 0 张表（DDL 断掉）⇒ checkOrphanRoster 红在取材而非退回全对 | 绿 |
| ④-1 | 给具名保留那枚加一条 INSERT ⇒ 它从「孤儿」变「已引用」（判据当场改判；纯注释不触发） | 绿 |
| ④-2 | 当前真实语料里 5 张具名保留确实 5 格全零（保留格是「今天确实没人读写」，不是误判） | 绿 |

## 6. 变异机：4 发逐线点名 + 1 控制组，源与判据各抹各的

对守卫**模块**抹真字节、每发单跑守卫测试（21 发）、**快照字节**回滚（不碰 git —— 0104 的两个新文件本轮还没提交，`git checkout --` 会把模块整个抹掉，这是 0093–0103 反复踩的同一坑；锚点全取无正则字面量的简单行，免得反斜杠转义把模块改崩——round420–423 反复踩的坑）。`.workbuddy/round424-wire-mutations.mjs`：

| 发 | 变异 | 杀死的线 | 实测红 |
| --- | --- | --- | --- |
| M-find | `findOrphanTables` 恒 `[]`（承重谓词抹空） | ②-c、③-8 | 红 |
| M-roster | `checkOrphanRoster` 恒 `""`（双向判抹成恒绿） | ②-a、③-8、③-9、③-10、③-11、③-12、③-13 | 红 |
| M-referenced-false | `isTableReferencedIn` 恒 `false`（「有没有活路径」判成恒无） | ①-c、②-a、②-b、②-c、③-1..③-5（5 格全报未引用）、③-9、④-1 | 红 |
| M-referenced-true | `isTableReferencedIn` 恒 `true`（「有没有活路径」判成恒有） | ②-a、②-b、②-c、③-1、③-6、③-7、③-8、④-1、④-2 | 红 |
| K1 | 改一行模块头注释（测试不读它，声明为应存活） | 无 | 存活（控制组如预期） |

归因按 round375 / round420–423 老规矩：ANSI 先剥净再逐行匹配 `×` 那行的 it 标题，4 根真实线**各自**有独立目击者（M-find 只红谓词那格、M-roster 只红双向判那一组、M-referenced-false 只红「5 格全报未引用」那片、M-referenced-true 只红「所有表误判成已引用」那片），控制组 K1 如预期存活。4 发真实线全部被杀、每发各担一根线；剪线 5 根（含 1 控制组）后模块 SHA 回滚核对一致，复跑 21/21 全绿（exit 0）。

## 7. 红探针与坐标

红探针在 HEAD（无守卫、5 张表仍「建了却 5 格全零」）+ 最终测试字节上跑：把具名保留某张（如 `secrets`）临时从名单摘掉，checkOrphanRoster 立刻报「名单外出现了『建了表却 5 格全零』的表」（②-a / ③-8）；给它接上一条 `INSERT INTO secrets …`（合成语料）则 checkOrphanRoster 报「名单里的 … 现在有活路径引用了」（③-9）。两种改法各自当场红，证明尺子有牙。

坐标说明：本轮**没改任何生产源文件**，只新增两个守卫文件（`test/arch/ddl-table-orphan.ts` / `.test.ts`，尾追）+ 在 `test/arch/production-deps.test.ts` 的 NEEDS 名单补一行（该守卫的 consumerCorpus walk 进 `packages/hub/src` + `packages/web` 并读文件内容拼语料，正踩在越界探针住址上，按 WIRED 第一种接法在 walk 里调 `isRuntimeFixture` 排除——与 0097 / 0100 / 0101 / 0102 / 0103 同格；取材面另读 `packages/hub/resources/migrations/*.sql` + `packages/hub/src/checkpoint/schema.ts` 单文件，是 DDL 声明侧、被 `collectDeclaredTables` 排掉 RENAME 过渡表，排夹具只需接 consumerCorpus 那一条 walk）。`test/arch/doc-refs.test.ts` 的 0104 SNAP 组只钉**机器可查的坐标**（5 张死表建表 DDL：`packages/hub/resources/migrations/0001_init.sql:178`、`packages/hub/resources/migrations/0001_init.sql:188`、`packages/hub/resources/migrations/0001_init.sql:212`、`packages/hub/resources/migrations/0001_init.sql:225`、`packages/hub/resources/migrations/0001_init.sql:264`；RENAME 过渡表那枚：`packages/hub/resources/migrations/0028_boss_private_conversations.sql:42`；判据入口：`test/arch/ddl-table-orphan.test.ts:107`；引用判定承重谓词：`test/arch/ddl-table-orphan.ts:95`）；承重谓词 `findOrphanTables` 与双向保留名单 `ORPHAN_DDL_TABLE_ROSTER` 都在同一份 `test/arch/ddl-table-orphan.ts` 里（散文形态指认，不带坐标不进快照）。带子目录的坐标（如 `packages/hub/resources/migrations/0001_init.sql:188` 这类）在 doc-refs 的 `FILE_REF` 正则面内正常采到。

## 8. 记下来但没动的

- 守卫只建模**本仓真实出现过**的表读写形态（`FROM` / `INTO` / `UPDATE` / `JOIN` / `ALTER TABLE` 5 格）与 DDL 建表形态（`CREATE TABLE`）。引用判定面是完备的：本仓所有对活表的「读写数据」都落在这 5 格之一；`REFERENCES`（另一张表挂过来的 FK）与 `CREATE INDEX`（建索引不是数据读写）刻意**不算**本表的活引用。哪天出现新的一种读写法（例如把表名拼进动态 SQL 再统一执行、或一个 `queryFrom("…")` 助手），得先给判据加那一族，别让它静默漏判成「没人动」。
- 消费侧语料**必须排掉 RENAME 过渡表**（在取材面里，不在消费语料里）：0028 的 `conversations_new` 是过渡壳，`collectDeclaredTables` 采到它后立刻按 `ALTER TABLE <t> RENAME TO` 摘掉。加新的「建了立刻改名」迁移时，这套「建表 → RENAME」的配对要能自动识别，别让过渡表混进取材面把判据抹成假红（它不是活表，不该被要求有活路径）。
- `ORPHAN_DDL_TABLE_ROSTER` 今天**有五格** `charters` / `skill_mounts` / `artifacts_meta`（被取代残留）+ `trust_scores` / `secrets`（契约先行），各写清了为什么是残留 / 未来功能，是登记表不是垃圾桶：新增别的「建了却 5 格全零」的表要另加一条并写明处置（被谁取代 / 契约先行排到哪），不许留成无主豁免。
- 判据朝「有活路径」保守：命中 5 格任一处即判已被引用，只会在「真的全都没动」时误报孤儿（假红），绝不会把已接活路径的表误判成没人动（假绿）——假红比假绿贵（0007 §4.1），本仓反复栽的那族，所以这里宁可朝「有活路径」多判。
- 与「列」那张面天生不同：列名（`status` / `kind` / `action` / `created_at`）会在 43 张表里**互相撞名**，grep 一个裸 `col = 'x'` 没法归因到某张表，所以本仓没有、也不该有「死列」守卫；**表名是唯一标识**（没有跨表撞名），才让这张面天生脆、可判。别把「死列」当成本轴的扩展格去建模（那条路 grep 归因不清、且大部分是契约先行不是隐患）。

## 9. 实跑读数

全量读数（在最终字节上跑；INDEX 被 check-gate 与 verify 都读，门禁绿后再改它即作废判据）：

- vitest 全量（`--exclude "test/e2e/**"`）：本条守卫 1 文件 21 发；守卫单文件 21/21。
- e2e 全量：76 passed（exit 0）＝ `test/e2e` 面 `test(` 声明数 76，基线自算、本轮 e2e 面零改动。
- check-gate：exit 0、FAIL 0；verify：SUCCESS。
- lint：两个新文件已跑 `biome check --write` 把 organizeImports/format 清到 0，全树 biome 净新增 0 error。
- DDL 表引用轴在最终字节上复跑：活表 44 张 / 被引用 39 张 / 5 张（具名保留那 5 张）「建了却 5 格全零」⇒ 轴对自身闭合。
- 新文件三处 arch 守卫联动（非「新增文件就该绿」，是各有那根线）：production-deps 把 `ddl-table-orphan.test.ts` 登记进 NEEDS（consumerCorpus walk 进 hub/src + web 读内容，与 0097 / 0100 / 0101 / 0102 / 0103 同格）；lint 对新文件走「修代码不登记 LINT_BASELINE」；test-type-baseline 保持 0 类型错。
