-- 0030_roles_category_check.sql —— 给全表唯一没有 CHECK 的枚举列 roles.category 补上约束
-- requires foreign_keys=off
--
-- ── 这一条立的是什么 ────────────────────────────────────────────────
-- 0120（角色读视图的形状闸）手工复核时发现：roles 里两个枚举列各有 DDL CHECK，唯独
-- category 没有 —— 契约外的分类【写得进库】（迁移里的裸 SQL 种子、手工改库、未来某个
-- 手写 UPDATE 的迁移是全仓绕过一切 zod 的三条路）。0120 选择在【装配处】抛来守住运行期，
-- 那一格已落地；但「这一列今天能不能被写坏」是另一把尺子，归 DDL：本篇把 CHECK 补上，
-- 取值与 packages/contracts/src/role.ts 的 ROLE_CATEGORIES 逐字相等
-- （executive/product/engineering/design/support）。
--
-- ── 为什么是整表重建而不是 ALTER ────────────────────────────────────
-- SQLite 没有「ALTER TABLE … ADD CONSTRAINT」；补 CHECK 必须重建整表。重建里最危险的是
-- 外键：DROP 掉带孩子的 roles 会当场抛 FOREIGN KEY constraint failed —— 必须让框架在
-- 【事务外】关掉 PRAGMA foreign_keys（框架对 `-- requires foreign_keys=off` 标记的语义，
-- 见 migrate.ts）。关掉之后 COPY→DROP→RENAME 全程不再校验，所以框架在 COMMIT 之前跑
-- PRAGMA foreign_key_check 兜底：重建若把既有数据弄悬空了，整个事务回滚。
--
-- ── 与 0028 那场整表重建的差异 ─────────────────────────────────────
-- 0028 重建 conversations 时没有伤到外键：目标表没有被人引用。roles 是 company tree 的根，
-- members/groups/cos_dispatch_rules + reports_to 自引用全指着它 —— 这正是 0028 的路径
-- 到不了、而本迁移必须 FK-OFF 的原因。同样地，role_id 行本身不能变（members 等指着它），
-- 只把 category 那一列约束加上；触发器与索引必须原样重建，否则重建一场反而丢了只读保护。
-- 种子行的时间戳固定 epoch 不变（迁移可重放）。
--
-- ── 坏值发现后的立场 ─────────────────────────────────────────────
-- 本迁移不把越界 category 静默归一成某个合法值（那会把「它原来是什么」抹掉，0120 §3 正是
-- 靠保留原值才能修）。拷贝路径 INSERT…SELECT 会把坏值也原样搬进来 —— 然后新表的 CHECK
-- 当场拒绝整条迁移、回滚，于是「库里已有坏值」会在这里【炸出来】而不是被洗掉。运维看到
-- 的是真正的违例值，再审阅修哪一行。

-- 重建：建新壳（补上 CHECK）→ 原样拷贝 → 换名顶替。
CREATE TABLE roles_new (
  role_id      TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('builtin', 'custom')),
  category     TEXT NOT NULL CHECK (category IN ('executive', 'product', 'engineering', 'design', 'support')),
  reports_to   TEXT REFERENCES roles(role_id),
  model_tier   TEXT NOT NULL CHECK (model_tier IN ('management', 'execution')),
  charter_json TEXT,
  avatar_seed  TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

-- 数据原样搬（含 avatar_seed：INSERT…SELECT 取的是旧表的值，不触发新表的 DEFAULT）。
INSERT INTO roles_new
SELECT role_id, name, kind, category, reports_to, model_tier, charter_json, avatar_seed, created_at, updated_at
FROM roles;

DROP TABLE roles;
ALTER TABLE roles_new RENAME TO roles;

-- 原样重建：索引与触发器是一场「换新壳时必须带走的行李」。
CREATE INDEX idx_roles_reports ON roles(reports_to);
CREATE TRIGGER roles_builtin_no_delete BEFORE DELETE ON roles
WHEN old.kind = 'builtin'
BEGIN
  SELECT RAISE(ABORT, '内置角色不可删除（D9）：builtin 行随迁移而来，删除等于把公司树凿穿');
END;
CREATE TRIGGER roles_builtin_no_rekind BEFORE UPDATE OF kind ON roles
WHEN old.kind = 'builtin' AND new.kind <> old.kind
BEGIN
  SELECT RAISE(ABORT, '内置角色不可降级为 custom（D9）');
END;
