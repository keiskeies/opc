/**
 * 事件 kind 的「有没有消费者」守卫（round423，0103）。
 *
 * 0101（event-kind-producer.ts）守的是【事件 kind 有没有生产者】；这一发是它的镜像——守的是
 * 【事件 kind 有没有消费者】。同一枚 kind 落在两个方向之间：0101 抓「声明了却没人生产」、
 * 这里抓「生产了却没人读」。两轴靠「生产」这道闸天然互斥：本守卫只认【有生产点】的 kind
 * （复用 0101 的 isKindProducedIn），所以 round433 之前那枚零生产的 ExecutorRunFinished 不会
 * 掉进这里 —— 两个守卫各管一半，缝不重叠。round433 在 executors/run.ts 的广播侧给它接上了
 * 生产点（appendAudit 落 harness_call 行 + publishPersisted），它从此【有】生产点，消费半也
 * 正式认领它：web 投影（projection.ts 的 cursor 支）与 SSE 白名单（group.js 的
 * snapshotEventKinds）都在常态读面上兜着它，故它不在消费者的具名保留三格里。
 *
 * 判据刻意只建模本仓真实的「读事件」位置（别读成更强的东西）：
 *   · 取材面（要证伪的声明）＝ bus.ts 里 `DomainEvent` 联合的 24 枚 kind 判别字面量
 *     （复用 0101 的 collectDeclaredEventKinds）。
 *   · 生产语料＝ packages/hub/src（排掉 bus.ts，同 0101）——判「这枚 kind 今天有没有被造出来」。
 *   · 消费语料＝ packages/hub/src + packages/web，排掉【bus.ts 与 recorder.ts】两枚管线上游：
 *       - bus.ts 是【声明】侧（联合成员不是消费点），并入会把「类体将来某处写的字面量」
 *         误当成消费；
 *       - recorder.ts 是【持久化管线】，它对 24 枚 kind 在 KIND_TO_ACTION / targetOf 里
 *         各写一条 `case "K"`，是【每一枚都过一遍的均匀落点】，不是「谁读特定 kind」。若并入
 *         消费语料，24 枚全被判「已消费」，判据当场恒绿 —— 正是本守卫要证伪的失效方向。
 *     一枚 kind 只要在消费语料里出现任一【读位置】（见 isKindConsumedIn 的 5 格），就算它
 *     有消费者了。
 *
 * 「读位置」为什么是这 5 格（朝「有消费者」保守方向，假红比假绿贵）：
 *   · case "K" / case 'K'  —— switch 分派一格（web 投影的十一支 group 事件都在这一格）。
 *   · kind === / kind !== "K"  —— 逐事件比较（投影的收件箱增量、app.js 的角标）。
 *   · 单引号 SQL 字面量（= 'K' / <> 'K' / 'K' IN …） —— hub 里把 kind 当数据读回来
 *     （patrol.ts 的 `= 'HeartbeatStalled'`、charter-pump.ts 的 `= 'RoleTurnReported'`）。
 *   · { kind: "K", label: … } 查找键 —— role-memory.ts 那枚「不是决定」的 kind→人话映射表。
 *   · 白名单/数组元素（new Set([ … "K", … ])） —— web 的 snapshotEventKinds（group.js:790）
 *     收进 SSE 事件流的那一排 kind；被白名单收进＝下游至少有一份快照会读到它。
 * 生产写法 `kind: "K"` 一个都不命中这 5 格（它不是 case / 不是比较 / 不是 SQL 字面量 / 不是
 * 查找键的 kind 侧 / 不是列表元素），所以「消费语料里没这 5 格」是完备的「无人读」判定面。
 *
 * 唯一需要具名保留的两格（0103）：ReviewDecided / DocumentAccessed。它们今天
 * 【确实】有生产点、却没有任何一格读位置认领 —— 那是刻意的契约先行，不是漏接线：web 投影
 * 对没认领的 kind 只推 cursor（投影的 default 支立场：「不往任务表里塞私货，真消费者 T8–T11
 * 落地时订阅原始事件流去做」），所以这两枚当前【被快照/REST 对账那半兜着】，逐 kind 的读
 * 视图尚未接。哪天真去写它们各自的读视图（case 一格 / 比较 / SQL / 映射 / 白名单任一格），
 * checkUnconsumedRoster 的第④半会红，逼着把这一格从名单里摘掉。
 *
 * round435 从这张名单里摘掉的那格是 BudgetPaused：web 投影给它接上了【kind 比较】读位置
 * （group.js 的 handleSseFrame 在收到它时弹「任务 · 预算已暂停」toast，budgetPauseToast，
 * 同 ExecutorRunFinished 的 executorRunToast 一格）—— ② 格（逐事件比较）就此命中，第④半
 * 当场红 —— 与 round434 摘 ExecutorRunFinished 同一套发生学：读位置一落地，名单主张过期。
 * 没把它收进 snapshotEventKinds（⑤ 格）：预算暂停没有可刷新的快照增量，toast 是它的全部
 * 消费，挂白名单只会让每次暂停多触发一次空刷新 —— 一根线位就够了，别挂第二根不承重的线。
 */

import { EVENT_UNION_FILE, isKindProducedIn } from "./event-kind-producer.js";

/** 事件 kind 的声明取材面（`DomainEvent` 联合判别字面量都在这份文件里）。 */
export const EVENT_UNION_FILE_FOR_CONSUMER = EVENT_UNION_FILE;

/** 生产语料取材根：所有 DomainEvent 生产点都在 packages/hub/src 之下。 */
export const HUB_SRC_ROOT = "packages/hub/src";

/** 消费语料的第二棵根：web 侧的投影 + 事件白名单。 */
export const WEB_SRC_ROOT = "packages/web";

/**
 * 从【消费】语料里排除掉的相对 hub/web 根的相对路径：bus.ts 是【声明】侧、recorder.ts 是
 * 对 24 枚 kind 各写一条 `case` 的均匀管线。并入消费语料会让判据恒绿（见文件头）。
 * 两枚都在 hub 树下，按 hub 相对路径排。
 */
export const EXCLUDED_CONSUMER_PATHS: readonly string[] = [
  "events/bus.ts",
  "events/recorder.ts",
];

export interface UnconsumedEntry {
  /** DomainEvent 联合里的 kind 名，逐字形如 `ReviewDecided`。 */
  readonly kind: string;
  /** 为什么它「有生产点却零读位置」不算缺口。空串 = 一格没理由的豁免，判据直接红。 */
  readonly reason: string;
}

export interface UnconsumedRosterFacts {
  /** bus.ts 的 DomainEvent 联合里声明的 kind 名集合。 */
  readonly declared: ReadonlySet<string>;
  /** 生产语料（hub/src 全部源码、已排掉 bus.ts 与运行期夹具）。 */
  readonly producerCorpus: string;
  /** 消费语料（hub/src + web，已排掉 bus.ts / recorder.ts 与运行期夹具）。 */
  readonly consumerCorpus: string;
  /** 具名保留名单。 */
  readonly roster: readonly UnconsumedEntry[];
}

/**
 * 承重谓词（消费判定）：一枚 kind 在消费语料里是否命中【任一】读位置。
 * 5 格见文件头；朝「有消费者」保守方向（引号两侧都认、5 格任一命中即算已消费）。
 */
export function isKindConsumedIn(
  kind: string,
  consumerCorpus: string,
): boolean {
  const e = kind.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const positions: RegExp[] = [
    // ① switch 分派一格
    new RegExp("case\\s+[\"']" + e + "[\"']", "u"),
    // ② 逐事件比较 kind ===/!== "K"（含 item?.kind）
    new RegExp("kind\\s*(?:===?|!==)\\s*[\"']" + e + "[\"']", "u"),
    // ③ SQL 字面量读回：= 'K' / <> 'K' / 'K' IN …（两侧任一方向都认）
    new RegExp(
      "[\"']" +
        e +
        "[\"']\\s*(?:=|<>|!=|IN\\b)|(?:=|<>|!=)\\s*[\"']" +
        e +
        "[\"']",
      "u",
    ),
    // ④ { kind: "K", label: … } 查找键（kind 侧或 label 侧同行相邻）
    new RegExp(
      "kind\\s*:\\s*[\"']" +
        e +
        "[\"'][^\\n]*label\\s*:|label\\s*:[^\\n]*kind\\s*:\\s*[\"']" +
        e +
        "[\"']",
      "u",
    ),
    // ⑤ 白名单/数组元素 new Set([ … "K", … ])（列表元素，不是 kind: 生产写法）
    new RegExp("[(,\\[]\\s*[\"']" + e + "[\"']\\s*[,)\\n]", "u"),
  ];
  return positions.some((re) => re.test(consumerCorpus));
}

/**
 * 承重谓词：报出「在联合里声明了、有生产点、却没有任何一格读位置认领」的 kind。
 * 非空 ⇒ 有「生产了却没人读」的契约先行事件（缺口，或需要登记在名单里的那格）。
 * 只有【有生产点】的 kind 才进这里（无生产点的归 0101，两轴不重叠）。
 */
export function findUnconsumedEventKinds(
  declared: ReadonlySet<string>,
  producerCorpus: string,
  consumerCorpus: string,
): string[] {
  const out: string[] = [];
  for (const kind of [...declared].sort()) {
    if (!isKindProducedIn(kind, producerCorpus)) continue;
    if (!isKindConsumedIn(kind, consumerCorpus)) out.push(kind);
  }
  return out;
}

/** 名单本体。两格是 0103 的契约先行格（round435 摘掉 BudgetPaused：handleSseFrame 的 kind 比较分派 + 渲染层 toast 已接消费端）。 */
export const UNCONSUMED_EVENT_KIND_ROSTER: readonly UnconsumedEntry[] = [
  {
    kind: "ReviewDecided",
    reason:
      "契约先行：生产点在 engine/dispatch.ts:2178（审查门由 agent 出结论时发一条），但 5 格读位置" +
      "零命中 —— 不在 web 快照白名单（group.js:790）、无 case / 无 kind 比较 / 无 SQL 字面量 / 无" +
      "映射查找键。web 投影对它落 default 只推 cursor（不往任务表塞私货），逐 kind 的「审查决定」" +
      "视图排在 T8–T11 群角色上层尚未接。哪天真写出它的读视图，checkUnconsumedRoster 第④半会红。",
  },
  {
    kind: "DocumentAccessed",
    reason:
      "契约先行：生产点在 http/documents.ts:136（文档打开/导出的审计行），但 5 格读位置零命中 —— " +
      "没有任何一处 case / 比较 / SQL / 映射 / 白名单读这个 kind（http/documents.ts:109 那枚只是" +
      "类型上的 Extract<DomainEvent,…> 取 op 值域，是类型引用不是消费点）。访问历史视图是未来" +
      "消费者，今天这条只被 SSE default 支兜着。真去读它的访问历史时摘掉这一格。",
  },
];

/**
 * 双向判（照 0101 / 0100 的形状）：名单外的「生产了却零读位置」kind 必须全部登记，名单内的
 * 必须【今天仍然】零读位置（接上消费者了就回来摘掉）。返回 "" = 自洽，非空 = 人话报警。
 *
 * 检查顺序有意：先证尺子（① 取材面采得出、② 名单条目本身合法），再读工件。
 */
export function checkUnconsumedRoster(f: UnconsumedRosterFacts): string {
  // ① 取材面非空：联合一个 kind 都没采到 ⇒ 取材断了，「名单全对」没意义。
  if (f.declared.size === 0) {
    return "取材面 0 枚 DomainEvent kind（bus.ts 联合换了写法或路径），判据的取材断了";
  }

  // ② 名单条目自身合法：kind 必须在取材面里（否则守着不存在的 kind）、理由非空、不重复。
  const seen = new Set<string>();
  for (const e of f.roster) {
    if (e.reason.trim() === "") {
      return (
        "名单里 " +
        e.kind +
        " 那一格没有理由 —— 没理由的登记等于把缺口登记成豁免"
      );
    }
    if (seen.has(e.kind)) {
      return "名单里 " + e.kind + " 登记了两次";
    }
    seen.add(e.kind);
    if (!f.declared.has(e.kind)) {
      return (
        "名单里的 " +
        e.kind +
        " 不在取材面里（已不是 DomainEvent 联合成员）⇒ 守的是一个不存在的东西"
      );
    }
  }

  // ③ 名单外的「生产了却零读位置」kind：新接了一个生产点却没人读，不能静默入库。
  const unconsumed = findUnconsumedEventKinds(
    f.declared,
    f.producerCorpus,
    f.consumerCorpus,
  );
  const unlisted = unconsumed.filter((k) => !seen.has(k));
  if (unlisted.length > 0) {
    return (
      "名单外出现了「有生产点却零读位置」的 kind " +
      unlisted.length +
      " 枚（" +
      unlisted.join(" , ") +
      "）⇒ 要么给它接一个读视图（case / 比较 / SQL 读回 / 映射 / 白名单任一格），要么按这份名单的口径登记「为什么无人读不算缺口」"
    );
  }

  // ④ 名单内的 kind 必须【今天仍然】零读位置（接上消费者了就回来摘掉，主张已过期）。
  const nowConsumed = [...seen].filter((k) =>
    isKindConsumedIn(k, f.consumerCorpus),
  );
  if (nowConsumed.length > 0) {
    return (
      "名单里的 " +
      nowConsumed.length +
      " 枚 kind 现在【已】有读位置了（" +
      nowConsumed.join(" , ") +
      "）⇒ 消费者接线落地了，请把这一格从名单里摘掉并同步 docs 里那条主张（双向判的另一半）"
    );
  }

  return "";
}
