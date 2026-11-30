/**
 * DDL 表「建了却没有任何活查询路径引用」守卫（round424，0104）。
 *
 * 0092 / 0100 / 0102 守的是【契约字段 / 请求 schema / 读侧 schema 有没有落点】，0101 / 0103
 * 守的是【事件 kind 有没有生产者 / 消费者】。这一发开的是【数据库表】这一整片此前没被任何
 * 守卫探过的取材面 —— 43 张迁移建出来的表里，有多少是【建了却没有任何活 SQL 语句去
 * FROM / INTO / UPDATE / JOIN / ALTER 它】的孤儿表。表名是【唯一】标识（不像列名 status /
 * kind 会在 43 张表里互相撞名，导致 grep 归因不清），所以这张面天生比「列」那张面脆：
 * 表名出现一次就是引用一次，不需要跨表消歧。
 *
 * 判据刻意只建模本仓真实的「读 / 写表」位置（别读成更强的东西）：
 *   · 取材面（要证伪的声明）＝ packages/hub/resources/migrations/*.sql + checkpoint/schema.ts
 *     里全部 `CREATE TABLE` 表名，减去【建表后立刻 RENAME 的过渡表】（如 0028 的
 *     conversations_new：建了→拷数据→drop 旧表→RENAME 成 conversations，它自己不是活表）。
 *   · 消费语料＝ packages/hub/src + packages/web（排 node_modules / dist / 运行期夹具）。
 *     表名只在【查询位置】出现才算「被活路径引用」——即 5 格：`FROM <t>` / `INTO <t>` /
 *     `UPDATE <t>` / `JOIN <t>` / `ALTER TABLE <t>`（朝「有引用」保守，假红比假绿贵）。
 *
 * 为什么只认这 5 格、不建模裸表名出现：注释、文档、`REFERENCES <t>(id)`（那是【另一张表】
 * 里挂到本表的 FK，不是本表的活路径）、`CREATE INDEX … ON <t>(…)`（建索引不是读写数据）
 * 都会让裸表名「出现一次」。但 5 格是【数据读写】的真位置：只要有一格命中，就确实有代码在
 * 动这张表的数据。5 格全零 ⇒ 这张表今天没有任何活路径碰它的行。
 *
 * 5 枚具名保留（0104），今天【确实】建了表却 5 格全零：
 *   · charters —— 0001 里 `tasks.charter_id REFERENCES charters(id)` 还挂着它的 FK，但 0011
 *     已把岗位书搬进 role_charters（活表，org/commit.ts 有 INSERT/SELECT），charters 成了
 *     被取代的残留。
 *   · skill_mounts —— 0001 的角色级挂载台账，0013 的文件头明写「为什么另开 member_skills 而不
 *     是复用 skill_mounts」，活表是 member_skills；skill_mounts 被取代，零读写。
 *   · artifacts_meta —— 0001 的产物登记列，0002 起证据侧改用 evidence_bundles（活表，
 *     evidence/store.ts 有 INSERT），artifacts_meta 被取代，零读写。
 *   · trust_scores —— 0001 的信任分列（0001 §2 / 0011 记过它的外键坑），至今没有任何
 *     活路径读写；信任分是未来功能，今天这条表只被建出来。
 *   · secrets —— 0001 的加密 at rest 列，http/auth.ts 明写「也不落 secrets 表」，
 *     至今没有活路径写它；secret 加密面是未来功能。
 * 前 3 枚是【被取代的残留】（活表在别处，这张是历史壳），后 2 枚是【契约先行】（功能未接）。
 * 哪天真去读其中一张（给 5 格任一格接上），checkOrphanRoster 的第④半会红，逼着把这一格
 * 从名单里摘掉；哪天想删壳（DROP TABLE），也走这份名单的口径登记，不能静默消失。
 */

/** 迁移目录（DDL 取材根之一：29 份 0001_init … 0029_assets_dedupe_per_purpose）。 */
export const MIGRATIONS_DIR = "packages/hub/resources/migrations";

/** checkpoint 的 DDL 声明文件（另两张表 checkpoints / writes 建在这）。 */
export const CHECKPOINT_DDL_FILE = "packages/hub/src/checkpoint/schema.ts";

/** 消费语料的第二棵根：web 侧。 */
export const WEB_SRC_ROOT = "packages/web";

/** 消费语料的 hub 根（所有活 SQL 语句都在这 + web 之下）。 */
export const HUB_SRC_ROOT = "packages/hub/src";

export interface OrphanEntry {
  /** DDL 里的表名，逐字形如 `charters`。 */
  readonly table: string;
  /** 为什么它「建了却 5 格全零」不算缺口。空串 = 一格没理由的豁免，判据直接红。 */
  readonly reason: string;
}

export interface OrphanRosterFacts {
  /** DDL 里声明的表名集合（已减去建表后 RENAME 的过渡表）。 */
  readonly declared: ReadonlySet<string>;
  /** 消费语料（hub/src + web，已排 node_modules / dist / 运行期夹具）。 */
  readonly consumerCorpus: string;
  /** 具名保留名单。 */
  readonly roster: readonly OrphanEntry[];
}

/**
 * 取材面提取：从 DDL 文本里采出全部 `CREATE TABLE` 表名，减去【建表后立刻 RENAME 的过渡表】。
 * 一张表 T 若在同一片 DDL 语料里出现 `ALTER TABLE T RENAME TO …`，说明 T 是过渡壳（真正活的是
 * 重命名后的名字），从取材面里摘掉——否则 0028 的 conversations_new 会被当成一张孤儿表假红。
 */
export function collectDeclaredTables(ddlCorpus: string): Set<string> {
  const declared = new Set<string>();
  for (const m of ddlCorpus.matchAll(
    /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?([A-Za-z0-9_]+)/giu,
  )) {
    declared.add(m[1] as string);
  }
  // 过渡表：建了又 RENAME 的，不算活表。
  for (const m of ddlCorpus.matchAll(
    /ALTER TABLE\s+([A-Za-z0-9_]+)\s+RENAME TO\b/giu,
  )) {
    declared.delete(m[1] as string);
  }
  return declared;
}

/**
 * 承重谓词（引用判定）：一张表在消费语料里是否命中【任一】数据读写位置。
 * 5 格见文件头；朝「有引用」保守方向（大小写都认、5 格任一命中即算被引用）。
 * 表名两侧用前后瞻限定词边界，避免 `events` 误命中 `events_fts` / `sub_events`。
 */
export function isTableReferencedIn(
  table: string,
  consumerCorpus: string,
): boolean {
  const lb = "(?<![A-Za-z0-9_])";
  const rb = "(?![A-Za-z0-9_])";
  const positions: string[] = [
    "FROM\\s+" + lb + table + rb,
    "INTO\\s+" + lb + table + rb,
    "UPDATE\\s+" + lb + table + rb,
    "JOIN\\s+" + lb + table + rb,
    "ALTER\\s+TABLE\\s+" + lb + table + rb,
  ];
  return positions.some((p) => new RegExp(p, "giu").test(consumerCorpus));
}

/**
 * 承重谓词：报出「DDL 里建了、却在消费语料 5 格里全零」的表。
 * 非空 ⇒ 有「建了却没活路径读写」的孤儿表（缺口，或需要登记在名单里的那格）。
 */
export function findOrphanTables(
  declared: ReadonlySet<string>,
  consumerCorpus: string,
): string[] {
  const out: string[] = [];
  for (const table of [...declared].sort()) {
    if (!isTableReferencedIn(table, consumerCorpus)) out.push(table);
  }
  return out;
}

/** 名单本体。五格是 0104 的「被取代残留 / 契约先行」格。 */
export const ORPHAN_DDL_TABLE_ROSTER: readonly OrphanEntry[] = [
  {
    table: "charters",
    reason:
      "被取代残留：0001:188 建的旧岗位书表，0011 把岗位书搬进活表 role_charters（" +
      "packages/hub/src/org/commit.ts / charter/store.ts 有 INSERT/SELECT）。0001:38 还挂着 " +
      "tasks.charter_id REFERENCES charters(id) 这条 FK，但那是【另一张表】挂过来的引用，" +
      "不是 charters 自己的活读写路径 —— 5 格（FROM/INTO/UPDATE/JOIN/ALTER）对 charters 全零。",
  },
  {
    table: "skill_mounts",
    reason:
      "被取代残留：0001:225 的角色级挂载台账，0013 文件头明写「为什么另开 member_skills 而不" +
      "是复用 skill_mounts」（伪造 mounted_from/to 三列的代价），活表是 member_skills。" +
      "skill_mounts 5 格全零，无活路径读写。",
  },
  {
    table: "artifacts_meta",
    reason:
      "被取代残留：0001:212 的产物登记列，0002 起证据侧改用活表 evidence_bundles" +
      "（packages/hub/src/evidence/store.ts 有 INSERT INTO evidence_bundles）。" +
      "artifacts_meta 5 格全零，无活路径读写。",
  },
  {
    table: "trust_scores",
    reason:
      "契约先行：0001:178 的信任分列（0001 §2 / 0011 记过它的外键坑），至今没有任何活路径" +
      "读写 —— 信任分是未来功能，今天这条表只被建出来、5 格全零。哪天真去读信任分时摘掉这格。",
  },
  {
    table: "secrets",
    reason:
      "契约先行：0001:264 的加密 at rest 列，http/auth.ts 文件头明写「也不落 secrets 表」，" +
      "至今没有活路径写它 —— secret 加密面是未来功能，5 格全零。哪天真去落 secrets 时摘掉这格。",
  },
];

/**
 * 双向判（照 0101 / 0100 / 0103 的形状）：名单外的「建了却 5 格全零」表必须全部登记，名单内
 * 的必须【今天仍然】5 格全零（接上活路径了就回来摘掉）。返回 "" = 自洽，非空 = 人话报警。
 *
 * 检查顺序有意：先证尺子（① 取材面采得出、② 名单条目本身合法），再读工件。
 */
export function checkOrphanRoster(f: OrphanRosterFacts): string {
  // ① 取材面非空：一张表都没采到 ⇒ 取材断了（迁移目录换了路径或 DDL 换了写法），判据没意义。
  if (f.declared.size === 0) {
    return "取材面 0 张 DDL 表（迁移目录换了路径或 CREATE TABLE 换了写法），判据的取材断了";
  }

  // ② 名单条目自身合法：表名必须在取材面里（否则守着不存在的表）、理由非空、不重复。
  const seen = new Set<string>();
  for (const e of f.roster) {
    if (e.reason.trim() === "") {
      return (
        "名单里 " +
        e.table +
        " 那一格没有理由 —— 没理由的登记等于把缺口登记成豁免"
      );
    }
    if (seen.has(e.table)) {
      return "名单里 " + e.table + " 登记了两次";
    }
    seen.add(e.table);
    if (!f.declared.has(e.table)) {
      return (
        "名单里的 " +
        e.table +
        " 不在取材面里（DDL 已删掉这张表或被 RENAME 走）⇒ 守的是一个不存在的东西"
      );
    }
  }

  // ③ 名单外的孤儿表：新建了一张却没有活路径去读写它，不能静默入库。
  const orphans = findOrphanTables(f.declared, f.consumerCorpus);
  const unlisted = orphans.filter((t) => !seen.has(t));
  if (unlisted.length > 0) {
    return (
      "名单外出现了「建了表却 5 格全零」的表 " +
      unlisted.length +
      " 张（" +
      unlisted.join(" , ") +
      "）⇒ 要么给它接一条活路径（FROM / INTO / UPDATE / JOIN / ALTER 任一格），要么按这份" +
      "名单的口径登记「为什么建了不读不算缺口」"
    );
  }

  // ④ 名单内的表必须【今天仍然】5 格全零（接上活路径了就回来摘掉，主张已过期）。
  const nowReferenced = [...seen].filter((t) =>
    isTableReferencedIn(t, f.consumerCorpus),
  );
  if (nowReferenced.length > 0) {
    return (
      "名单里的 " +
      nowReferenced.length +
      " 张表现在【已】有活路径引用了（" +
      nowReferenced.join(" , ") +
      "）⇒ 读 / 写接线落地了，请把这一格从名单里摘掉并同步 docs 里那条主张（双向判的另一半）"
    );
  }

  return "";
}
