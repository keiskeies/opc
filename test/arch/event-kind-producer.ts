/**
 * 事件 kind 的「生产者落没落地」守卫（round421，0101）。
 *
 * 0100 守的是【契约请求 schema 有没有 `.parse` 落点】；这一发是事件侧的另一格——守的是
 * 【事件 kind 有没有生产者】。`DomainEvent` 联合（`packages/hub/src/events/bus.ts`）今天
 * 声明了 24 枚 kind，其中 23 枚在 hub 生产代码里都有 `kind: "X"` 字面构造点（喂给
 * `recorder.record()` / `bus.publishPersisted()`），唯一零生产者是 `ExecutorRunFinished`。
 *
 * 判据刻意只建模本仓真实的配平关系（别读成更强的东西）：
 *   · 取材面（要证伪的声明）＝ bus.ts 里 `DomainEvent` 联合的 24 枚 kind 判别字面量
 *     （今天 24 枚）。提取【有界】到 `export type DomainEvent = …` 到下一个
 *     `export type …` 之间那段：联合体的判别字面量只活在联合体里，联合体之后是
 *     `EventBus` 类实现（只读 `.kind` 属性、不含字面量），把整文件采进来会把「类体
 *     将来某处写的字面量」误当成联合成员。
 *   · 生产者语料＝ packages/hub/src 全部源码（js/ts/tsx/mjs，不含 node_modules /
 *     dist / 运行期夹具 / **bus.ts 本身**）。某个 kind 只要以 `kind: "X"`（或
 *     `kind: 'X'`）字面量在语料里出现一次，就算它有生产者了。
 *
 * 为什么生产者语料必须**把 bus.ts 排除在外**：bus.ts 那 24 枚 `kind: "X"` 是【声明】不是
 * 生产。若把声明文件并进生产者语料，24 枚全被判成「已生产」，判据当场失效（恒绿）——
 * 这正是本守卫要证伪的失效方向，取材时先堵死它。
 *
 * 为什么只认 `kind: "X"` 字面量、不建模别名：本仓所有 DomainEvent 都是【内联字面量对象】
 * 直接喂给 `record()` / `publishPersisted()`（`{ kind: "X", … }`，可带 spread），没有任何
 * 工厂 / `makeEvent()` / `return { kind: … }` 助手替 DomainEvent 造对象（im.ts / channels/
 * 那些 `return { kind: … }` 是**别的** kind 类型——绑定态 / 通道判定，与 DomainEvent 无关，
 * 字符串也撞不上）。所以「kind 字面量出现在 hub 生产语料」是完备的生产者判定面。
 *
 * 唯一需要具名保留的格：`ExecutorRunFinished`（0101）。它今天【确实】在 hub 生产代码零
 * 构造——但那是刻意的契约先行，不是漏接线：
 *   · 它在 recorder.ts:73 的 KIND_TO_ACTION 里映射到 'harness_call'、在 recorder.ts:397
 *     的 targetOf 里也有专 case（持久化那半已接好）；
 *   · 它被 web 侧白名单收进 SSE 事件流（web/public/group.js:800），web 投影
 *     （web/src/hub/projection.ts:438）对它只推 cursor，注释明写「未来消费者：T10/T11
 *     执行观测（成员头像旁的『干完一票』提示）」；
 *   · 实施计划 §5 那张 kind→action 表（design-2026-11-23-群角色上层-实施计划.md:232）把它
 *     记成「七执行器统一回执」，生产者是 T10/T11 才接的执行观测面——今天的七执行器
 *     （executors/）只走 `appendAudit` 的 tool_call 审计行，没有 publishPersisted 的
 *     harness_call 广播行。
 * 故按 0096 DATA_ATTR_EXEMPT / 0097 kind- / 0100 的具名惯例登记在下面那份名单里：它是一条
 * 被点名的「契约先行」格，不是垃圾桶。哪天执行观测面（T10/T11）真去
 * `publishPersisted({ kind: "ExecutorRunFinished", … })` 了，双向判的另一半会红，逼着把
 * 这一格从名单里摘掉。
 */

/** 事件 kind 的声明取材面（`DomainEvent` 联合判别字面量都在这份文件里）。 */
export const EVENT_UNION_FILE = "packages/hub/src/events/bus.ts";

/** 生产者语料取材根：所有 DomainEvent 生产点都在 packages/hub/src 之下。 */
export const HUB_SRC_ROOT = "packages/hub/src";

/**
 * 从生产者语料里排除掉的【相对 HUB_SRC_ROOT】路径：bus.ts 是【声明】侧（它的 24 枚
 * 字面量是联合成员，不是生产点），并入语料会令判据恒绿（见文件头「为什么必须排除」）。
 */
export const EXCLUDED_PRODUCER_PATHS: readonly string[] = ["events/bus.ts"];

export interface UnproducedEntry {
  /** DomainEvent 联合里的 kind 名，逐字形如 `ExecutorRunFinished`。 */
  readonly kind: string;
  /** 为什么它零生产而不算缺口。空串 = 一格没理由的豁免，判据直接红。 */
  readonly reason: string;
}

export interface RosterFacts {
  /** bus.ts 的 DomainEvent 联合里声明的 kind 名集合。 */
  readonly declared: ReadonlySet<string>;
  /** 生产者语料（hub/src 全部源码、已排掉 bus.ts 与运行期夹具）。 */
  readonly producerCorpus: string;
  /** 具名保留名单。 */
  readonly roster: readonly UnproducedEntry[];
}

/**
 * 取材面提取：从 bus.ts 文本里采出 `DomainEvent` 联合体的 24 枚 kind 判别字面量（去重）。
 * 有界到 `export type DomainEvent = …` 到下一个 `export type …` 之间那段（联合体之后是
 * EventBus 类实现，不含联合判别字面量）。联合体找不到 ⇒ 返回空集（① 取材面非空那发先红）。
 */
export function collectDeclaredEventKinds(busText: string): Set<string> {
  const out = new Set<string>();
  let startIdx = -1;
  let endIdx = -1;
  for (const m of busText.matchAll(/export type \w+/gu)) {
    if (startIdx === -1) {
      if (m[0] === "export type DomainEvent") startIdx = m.index as number;
      continue;
    }
    endIdx = m.index as number;
    break;
  }
  if (startIdx === -1) return out;
  const region = busText.slice(
    startIdx,
    endIdx === -1 ? busText.length : endIdx,
  );
  for (const m of region.matchAll(/kind:\s*["']([A-Za-z_$][\w$]*)["']/gu)) {
    out.add(m[1] as string);
  }
  return out;
}

/**
 * 生产者判定的承重线：一个 kind 以 `kind: "X"` / `kind: 'X'` 字面量出现在生产者语料里
 * ⇒ 它有生产者。朝「有生产者」保守方向（引号两侧都认）。
 */
export function isKindProducedIn(
  kind: string,
  producerCorpus: string,
): boolean {
  const e = kind.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const re = new RegExp("kind:\\s*[\"']" + e + "[\"']", "g");
  return re.test(producerCorpus);
}

/**
 * 承重谓词：报出「在联合里声明了、却没有任何一处 `kind: "X"` 构造点」的 kind。
 * 非空 ⇒ 有静默未生产的契约先行事件（缺口，或需要登记在名单里的那格）。
 */
export function findUnproducedEventKinds(
  declared: ReadonlySet<string>,
  producerCorpus: string,
): string[] {
  const out: string[] = [];
  for (const kind of [...declared].sort()) {
    if (!isKindProducedIn(kind, producerCorpus)) out.push(kind);
  }
  return out;
}

/** 名单本体。唯一一格是 0101 的契约先行格。 */
export const UNPRODUCED_EVENT_KIND_ROSTER: readonly UnproducedEntry[] = [
  {
    kind: "ExecutorRunFinished",
    reason:
      "【排期 T10/T11】契约先行，非漏接线：它在 recorder.ts:73 的 KIND_TO_ACTION 里映射到 " +
      "'harness_call'、在 recorder.ts:397 的 targetOf 有专 case（持久化那半已接好），也被 web " +
      "侧收进 SSE 事件流（web/public/group.js:800），web 投影（web/src/hub/projection.ts:438）" +
      "对它只推 cursor、注释明写「未来消费者：T10/T11 执行观测」；实施计划 §5 表（" +
      "design-2026-11-23-群角色上层-实施计划.md:232）记成「七执行器统一回执」，生产者是 " +
      "T10/T11 才接的执行观测面。今天七执行器（executors/）只走 appendAudit 的 tool_call " +
      "审计行、没有 publishPersisted 的 harness_call 广播行，故 hub 生产代码零构造。哪天 T10/T11 " +
      '真去 publishPersisted({ kind: "ExecutorRunFinished", … })，这格就该摘掉。',
  },
];

/**
 * 双向判（照 0100 / 0068 的形状）：名单外的「未生产 kind」必须全部登记，名单内的必须
 * 【今天仍然】未生产（生产了就得回来摘掉）。返回 "" = 自洽，非空 = 人话报警。
 *
 * 检查顺序有意：先证尺子（① 取材面采得出、② 名单条目本身合法），再读工件。
 */
export function checkRoster(f: RosterFacts): string {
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

  // ③ 名单外的未生产 kind：新声明的一个没人生产，不能静默入库。
  const unproduced = findUnproducedEventKinds(f.declared, f.producerCorpus);
  const unlisted = unproduced.filter((k) => !seen.has(k));
  if (unlisted.length > 0) {
    return (
      "名单外出现了 hub 生产代码零构造的 kind " +
      unlisted.length +
      " 枚（" +
      unlisted.join(" , ") +
      "）⇒ 要么给它接进某个生产者（publishPersisted / record），要么按这份名单的口径登记「为什么零生产不算缺口」"
    );
  }

  // ④ 名单内的 kind 必须【今天仍然】未生产（生产了就回来摘掉，主张已过期）。
  const nowProduced = [...seen].filter((k) =>
    isKindProducedIn(k, f.producerCorpus),
  );
  if (nowProduced.length > 0) {
    return (
      "名单里的 " +
      nowProduced.length +
      " 枚 kind 现在【已】有生产点了（" +
      nowProduced.join(" , ") +
      "）⇒ 生产者接线落地了，请把这一格从名单里摘掉并同步 docs 里那条主张（双向判的另一半）"
    );
  }

  return "";
}
