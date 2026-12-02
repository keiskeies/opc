# 0112 · 每条 `REFERENCES t(c)` 声明 ⟺ 终态 schema 里 `t.c` 真存在且可被引用

## 1. 这一条守的是哪一格

`packages/hub/resources/migrations/*.sql` 里每一处 `REFERENCES t(c)`（列位与表位都算）是一句**主张**：「`t` 这张表存在，而且 `t.c` 这一列**可以被引用**」。此前没有任何守卫把这句主张和【迁移全跑完之后那本库】放在一起比过：

- **0104** 比的是【表名】有没有活路径读写——`REFERENCES ghost(pid)` 里那张 `ghost` 有没有人查它的行，跟「这根 FK 指不指得到」是两件事。
- **0110** 逐条 `prepare()` 的是【SELECT/INSERT 语句内容】——`prepare()` 解析查询语句，**压根不解析建表 DDL 里的 `REFERENCES`**。
- **0111** 读的是终态 schema 里的【CHECK 枚举域】——同一套 oracle 库，但 `sqlite_master` 里那段 `CREATE TABLE` 文本的 FK 那一格它全程无感。

所以今天「引用的那张表被某次迁移 `DROP` 了」「引用的那列被重建表换掉了」这类漂移在门禁里是**全绿**的。

## 2. 为什么这事必须在门禁判：SQLite 只在 DML 期爆，DDL 期一声不响

这一节的每一行都是本轮在真 `node:sqlite` 上重跑过的（探针在 `.workbuddy/round432-claim-probe.mjs`），不是从文档抄的：

1. `CREATE TABLE child(... REFERENCES ghost(pid))` **建表成功**，无警告——SQLite 在建表期完全不校验 FK 目标（外键约束默认还是关的）。
2. `PRAGMA foreign_key_list('child')` **照样列出**这条指向 `ghost` 的边——所以「pragma 里有这条边」不能当作「目标存在」的证据。
3. `PRAGMA foreign_key_check` 返回 **0 行**——这个名字最像判据的东西，在表缺失时恰好什么都看不见。
4. 但**任何**一次 `INSERT` / `UPDATE` / `DELETE` 打在这张子表上，抛 `no such table: main.ghost`。
5. 表在、列不在（`REFERENCES p2(nope)`）：建表照样成功，DML 抛 `foreign key mismatch - "c2" referencing "p2"`。

结论：这类漂移的症状**只在第一次写这张子表时**出现，位置在运行期、而不是在改动者面前的 diff 里；而且它不是「约束没满足」这种业务报错，是「表/列不存在」这种结构性报错。这一格和 0107 的 `params.id ?? ""`、0108 的 `var(--gone)` 同族：**拼错那一下不炸不红，炸的是很远之后的另一处**。

## 3. 「可被引用」这把尺子对表 SQLite

被引用侧不是「列存在」就够——SQLite 要求父键是**单列主键**或**与引用列数完全相等、且非部分索引的 UNIQUE 键组**。这条判据不是从文档抄的，是本轮把 **26 种父表形状**（13 接受 / 13 拒绝）逐个真建表、真插一行、真查 `foreign_key_check` 对表出来的（`test/arch/fk-target-resolvable.test.ts:714` 那一发锁住 26 这个数与 13/13 的切分）：

**接受（13）**：单列 `PRIMARY KEY`（含 `INTEGER` rowid 别名、`DESC`、`TEXT`、`INT`/`BIGINT` 写法、`WITHOUT ROWID`、叠 `NOT NULL`），以及**与引用列数逐字相等**的非部分 `UNIQUE` 键组（含单列 UNIQUE 与复合 UNIQUE）。

**拒绝（13）**：普通列、`rowid`、部分索引（`UNIQUE(...) WHERE ...`）、表达式索引（含 `(lower(a), b)` 对 `REFERENCES p(b)`——前缀撞上但形状不算）、键组的**子集**（引用 `p(a)` 而父键是 `(a,b)`）、复合主键的子集。

关键的一条：**表达式 UNIQUE 索引不算数**，哪怕被引用的表达式和列名逐字相同。SQLite 的键匹配是结构比较，不是文本比较；判据里 `ruleParentAccepts`（`test/arch/fk-target-resolvable.ts:148`）因此只吃 `PRAGMA table_info` / `index_list` / `index_xinfo` 三张机器读来的表，不吃 DDL 文本。

## 4. 判据形状：两侧采集 + 双向咬合 + 陈旧名单

- **schema 侧**（`collectEdgesFromSchema` 在 `test/arch/fk-target-resolvable.ts:275`）：对 oracle 库逐表 `PRAGMA foreign_key_list`，得到【今天真的挂着】的 FK 边。
- **文本侧**（`collectTextEdges` 在 `test/arch/fk-target-resolvable.ts:371`）：逐迁移文件扫 `REFERENCES`（`REFERENCES_RE` 在 `test/arch/fk-target-resolvable.ts:51`），带行号与原文。
- **不可解判定**（`unresolvableReason` 在 `test/arch/fk-target-resolvable.ts:464`）：父表不在 schema / 父列不在 schema / 父键不可被引用，三种理由各自独立。
- **双向咬合**（`checkFkTargets` 在 `test/arch/fk-target-resolvable.ts:488`）：文本声明了但 schema 侧采不到 ⇒ 红；schema 侧挂着但文本采不到 ⇒ 红。
- **陈旧声明名单**（`STALE_FK_ROSTER` 在 `test/arch/fk-target-resolvable.ts:218`）：今天 4 条，逐条 `key` + `raw` + `reason` + `retract` 四根硬线（未入册红 / raw 漂红 / 空理由或空撤除红 / 名单里的键在 schema 侧又采到了红）。（本条守门当天的读数只有 3 条；第 4 条是 0030 那份重建迁移自己带进来的，见 §5。）

## 5. 真实读数

锁在 `test/arch/fk-target-resolvable.test.ts` 的五段 **40 发**（① 真实树读数锁 12 / ② 判据承重 11 / ③ 尺子对表 5 / ④ 文本采集器口径 7 / ⑤ 反假绿哨兵 5）：

- 迁移 **30** 个 `.sql`；schema 侧 FK 边 **49** 条；文本侧 `REFERENCES` 声明 **53** 行。（守门当天的读数是 29 个迁移 / 52 行声明；0030 那份 `roles_new` 重建迁移又带进一根指向自己的过渡 FK，见下。）
- **49 ≠ 53** 不是 bug，正是本轮要的那格：多出的 4 行就是 4 条陈旧声明——`conversations.member_a` → `members`（`packages/hub/resources/migrations/0015_conversations.sql:33`）、`conversations.member_b` → `members`（`packages/hub/resources/migrations/0015_conversations.sql:34`）、`conversations_new.group_id` → `groups`（`packages/hub/resources/migrations/0028_boss_private_conversations.sql:23`）、`roles_new.reports_to` → `roles`（`packages/hub/resources/migrations/0030_roles_category_check.sql:38`）。前两条所在的那张表后来被 0028 整个重建掉了，第三条指向的表被 `RENAME` 成 `conversations`，第四条挂在 0030 那份重建的过渡壳表名上（`roles_new` 终态里不存在，换名后那条自引用归 `roles`）——**迁移文本里至今挂着四根终态 schema 里对不上的 FK**，而 SQLite 全程一声不响（见 §2）。
- 组合键 FK **0** 条；自引用 **5** 条（`backlog_items.merged_into`、`backlog_items.parent_id`、`messages.reply_to`、`roles.reports_to`、`tasks.parent_id`）——自引用单独锁一发，因为「父表 == 子表」是 `tables.has()` 这类朴素判定的天然盲区。
- 不可解边 **0** 条（名单外）：今天的 49 条 schema 边**逐条**都指向存在且可被引用的父键。

## 6. 变异机

`.workbuddy/round432-wire-mutations.mjs`，窗口化臂表 + 内存 SHA 字节回滚 + 逐发 vitest + `×` 行红标题归因。全量 **60 臂**：

- **KILLED 59 / 对照存活 1（K1）/ 剪了没红 0 / 归因不明 0**，退出码 0；`git status` 与逐行复读双证零残留。
- P 组（生产侧 P1–P5）真改迁移字节（把被引用的列名改掉、`DROP` 掉父表、删掉父表上的 `PRIMARY KEY`），证 oracle 读的是**当前树**而不是缓存。
- G 组剪守卫自己的线（正则、三类兜底 `?? ""`、`type = 'table'` 过滤、`continue`、双向 `has()`、`uniq.length`、roster 三根线）。

三条本轮学费：

1. **首跑 30 臂全报「红在非预期处」**——判据不承重的样子长得和判据红了**一模一样**。真因是 vitest verbose 打的是 `file > describe > title`，臂表钉的是裸标题，等值比较恒不命中。修的是解析器（剥掉 `file > describe > ` 前缀，先证实全仓 0 个标题含 `" > "`），一条判据都没放宽。
2. **G4 存活**：`idxName` 的 `?? ""` 兜底从没被走过——夹具每一行都带 `name`。按「剪线存活 ⇒ 先怀疑测试不承重」补的是**兜底自己的那一行**（`readIndexList(stub([{ unique: 1 }]), "p")`），不是删兜底。
3. **载入期抛的臂没有 `×` 行**：`collectFkFacts` 在 test 模块顶层跑，剪坏采集器的臂（G7/G23/G25/G26/G29/G31/G33）让整套在 import 期就死，红标题恒空。这类臂改成逐臂登记 `throwRe`，匹 `Failed Suites` 的 `Error:` 文本，措辞按臂各自不同（`采到 0 条 REFERENCES 边` / `没能归到某张表 … 认不出子列` / `无表上下文：ALTER …` / `下找到 0 个 .sql 文件`）。同时给机器加了一条自锁：既没钉 `expect` 也没钉 `throwRe` 的臂直接拒跑——那种臂无论红在哪都算 KILLED，等于没判。
4. 另外两条诚实记录：**G4/G26 这类「.sort() 删掉」的臂在本仓不可判**（`readdirSync` 本来就按升序返回，删排序观察不到），所以 G26 换成了反方向的 `.filter(() => false)`，G35 用 `.sort().reverse()`；**G25** 的落点也不是读数锁而是 ⑤ 那条哨兵（真迁移目录里没有非 `.sql` 文件，「29」与 `every(.sql)` 两发都不会动）。

## 7. 接线与例外

- `test/arch/production-deps.test.ts:419` 把 `fk-target-resolvable.ts` 登进 `OUT_OF_SCOPE`：它唯一的 `readdirSync` 根在 `packages/hub/resources/migrations`，在 `hub/src` 之外，`BOUNDARY_PROBE` 天然到不了。**登记口径按探针可达性判，不按扩展名猜**（0111 为这条捷径红过一次）。
- oracle 复用 **0110/0111** 那份 `buildOracleDatabase`（`test/arch/sql-schema-prepare.ts:184`），建库仍走 hub 唯一入口 `packages/hub/src/db/driver.ts:30`，守卫本体不 `import node:sqlite`（biome 把 test/ 挡在界外）。

## 8. 反面与盲区（不装判得了）

- **不判 `ON DELETE` / `ON UPDATE` 语义**：动作词法只影响运行期级联，与「指得指不到」无关，判它是另一格。
- **不判 `PRAGMA foreign_keys` 是否开启**：那是运行期开关，DDL 里不体现。
- **不判「FK 该不该存在」**：本条只判已声明的 FK 指不指得到，外加「schema 挂着但文本采不到」的反向漂移；要不要补一根 FK 是业务问题。
- **文本侧按行归因**：跨行写的 `REFERENCES`（今天 0 处）会被判「没能归到某张表」当场红——这是刻意的假红方向，比静默漏采便宜。

## 9. 什么时候会红

1. 迁移里新写一处 `REFERENCES`，父表或父列不存在 ⇒ 不可解边红。
2. 新写一处 `REFERENCES`，父键只是普通列 / 部分 UNIQUE / 表达式索引 / 键组子集 ⇒ 不可解边红（§3 那 13 种拒绝形状）。
3. 后续迁移 `DROP` 了某张被引用的表、或重建表时把 `PRIMARY KEY` 换了形状 ⇒ 原本绿的边变红。
4. schema 侧挂着一条边但文本侧采不到（跨行、文件被排除、正则漂）⇒ 双向咬合红。
5. `STALE_FK_ROSTER` 里某条键在 schema 侧又被采到了（比如哪天 0028 的重建表把 FK 接回来了）⇒ 名单过期红。
