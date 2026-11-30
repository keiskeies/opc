/**
 * 事件 kind「生产者落没落地」守卫（0101）—— 0100 事件侧的另一格：DomainEvent 联合
 * （packages/hub/src/events/bus.ts）声明的 24 枚 kind，若 packages/hub/src 生产代码里
 * 没有任何一处 `kind: "X"` 字面构造点，就是静默未生产的契约先行事件。判据与「为什么
 * 生产者语料必须排掉 bus.ts、为什么只认 kind 字面量、为什么具名保留 ExecutorRunFinished」
 * 写在 event-kind-producer.ts 头部。
 *
 * 四段（照 contract-request-schema / css-rule-dead 的形状）：
 *  ① 取材面非空（联合采得出 24 枚；生产者语料非空——漏扫会让 ② 把 24 枚全判成未生产）。
 *  ② 今天 hub 生产代码里 23/24 已生产，唯一零生产的是具名保留的那一枚（checkRoster 返回 ""）。
 *  ③ 判据承重（合成：新的未生产 kind 必须报；字面/单引号构造必须放过；
 *     名单内已生产必须红；名单外没理由/不在取材面必须红）。
 *  ④ 反向自证（给具名保留那枚加一个 `kind: "X"` 构造点 ⇒ 判据当场判它已生产 ⇒ 名单那一格红）。
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  checkRoster,
  collectDeclaredEventKinds,
  EVENT_UNION_FILE,
  EXCLUDED_PRODUCER_PATHS,
  findUnproducedEventKinds,
  HUB_SRC_ROOT,
  isKindProducedIn,
  UNPRODUCED_EVENT_KIND_ROSTER,
} from "./event-kind-producer.js";
import { isRuntimeFixture } from "./run-fixtures.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** 取材面：bus.ts 的 DomainEvent 联合里声明的全部 kind 判别字面量。 */
const declaredKinds = (): Set<string> =>
  collectDeclaredEventKinds(
    readFileSync(join(REPO_ROOT, EVENT_UNION_FILE), "utf8"),
  );

/**
 * 生产者语料：packages/hub/src 全部源码（js/ts/tsx/mjs，不含 node_modules / dist / 运行期
 * 夹具 / bus.ts）。这是 hub/src 那一格 ⇒ 必须在 walk 里排掉运行期夹具（BOUNDARY_PROBE，见
 * run-fixtures.ts 与 production-deps 的 NEEDS 格），否则 dependency-boundary 并发写进来的越界
 * 探针会被当成一个 kind 生产点；且必须排掉 bus.ts（声明侧，见 event-kind-producer.ts 头部，
 * 不排会让判据恒绿）。
 */
const producerCorpus = (): string => {
  const root = join(REPO_ROOT, HUB_SRC_ROOT);
  const parts: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "dist") continue;
        walk(full);
      } else if (/\.(js|ts|tsx|mjs)$/.test(entry.name)) {
        if (isRuntimeFixture(entry.name)) continue;
        const rel = relative(root, full).replace(/\\/gu, "/");
        if (EXCLUDED_PRODUCER_PATHS.includes(rel)) continue;
        parts.push(readFileSync(full, "utf8"));
      }
    }
  };
  walk(root);
  return parts.join("\n");
};

describe("① 取材面非空（漏扫会让 ② 把 24 枚全判成未生产 = 假红一片）", () => {
  it("联合采得出 24 枚 kind 判别字面量（体量有下限，且确含具名保留那枚）", () => {
    const declared = declaredKinds();
    expect(declared.size).toBe(24);
    expect(
      declared,
      "具名保留的那枚必须在取材面里（否则 ② 的 0 是假绿）",
    ).toContain("ExecutorRunFinished");
    // 正控制组：一枚【确实】被 hub 生产代码构造的 kind 也在取材面里（判据不是只认保留格）。
    expect(declared).toContain("DispatchAssigned");
  });

  it("生产者语料非空（空语料会把 24 枚全判成未生产 = 假红一片）", () => {
    expect(producerCorpus().length).toBeGreaterThan(100_000);
  });

  it("确有一枚 kind 是被 hub 生产代码构造的（判据能判出『已生产』，不是一边倒）", () => {
    expect(isKindProducedIn("DispatchAssigned", producerCorpus())).toBe(true);
  });
});

describe("② 今天 23/24 已生产，唯一零生产的是具名保留那枚", () => {
  it("⭐ checkRoster 返回空串（名单与今天的读数自洽）", () => {
    expect(
      checkRoster({
        declared: declaredKinds(),
        producerCorpus: producerCorpus(),
        roster: UNPRODUCED_EVENT_KIND_ROSTER,
      }),
    ).toBe("");
  });

  it("具名保留那一枚今天确实 hub 生产代码零构造（名单格不是无主装饰）", () => {
    expect(
      isKindProducedIn("ExecutorRunFinished", producerCorpus()),
      "具名保留的那枚若已有生产点，名单格已过期",
    ).toBe(false);
  });

  it("23 枚已生产的读数非平凡（不是 24 全报，也不是 0 报）", () => {
    const unproduced = findUnproducedEventKinds(
      declaredKinds(),
      producerCorpus(),
    );
    expect(unproduced).toEqual(["ExecutorRunFinished"]);
  });
});

describe("③ 判据承重：合成各种改法，各自红在该红的那一格上", () => {
  const producedCorpus =
    'bus.publishPersisted({ kind: "DispatchAssigned", taskId: "t", memberId: "m", groupId: null }, seq);\n';
  const declaredTwo = new Set(["DispatchAssigned", "GhostKind"]);

  it("一枚新声明、从未生产的 kind ⇒ 判据报出它（缺口不能静默入库）", () => {
    expect(findUnproducedEventKinds(declaredTwo, producedCorpus)).toEqual([
      "GhostKind",
    ]);
  });

  it("被双引号字面构造过的 kind ⇒ 不报（双引号生产线承重）", () => {
    expect(
      findUnproducedEventKinds(new Set(["DispatchAssigned"]), producedCorpus),
    ).toEqual([]);
  });

  it("被单引号字面构造过的 kind ⇒ 不报（单引号生产线承重，另一条线）", () => {
    const singleQuote =
      "bus.publishPersisted({ kind: 'BudgetPaused', taskId: 't', spentUsdCents: 0 }, seq);\n";
    expect(
      findUnproducedEventKinds(new Set(["BudgetPaused"]), singleQuote),
    ).toEqual([]);
  });

  it("⭐ 名单里的 kind 一旦有生产点 ⇒ checkRoster 红（双向判的另一半：接了生产者要摘掉主张）", () => {
    const produced =
      'bus.publishPersisted({ kind: "ExecutorRunFinished", executionId: "e", memberHint: null, ok: true, executorKind: "cli" }, seq);\n';
    const msg = checkRoster({
      declared: new Set(["ExecutorRunFinished"]),
      producerCorpus: produced,
      roster: UNPRODUCED_EVENT_KIND_ROSTER,
    });
    expect(msg).toContain("现在【已】有生产点");
  });

  it("⭐ 名单外出现未生产 kind ⇒ checkRoster 红（新缺口不能静默入库）", () => {
    const msg = checkRoster({
      declared: new Set(["GhostKind"]),
      producerCorpus: 'bus.publishPersisted({ kind: "SomethingElse" }, seq);\n',
      roster: [],
    });
    expect(msg).toContain("名单外");
    expect(msg).toContain("GhostKind");
  });

  it("名单格空理由 ⇒ 红（没理由的登记等于把缺口登记成豁免）", () => {
    const msg = checkRoster({
      declared: new Set(["GhostKind"]),
      producerCorpus: 'bus.publishPersisted({ kind: "SomethingElse" }, seq);\n',
      roster: [{ kind: "GhostKind", reason: "   " }],
    });
    expect(msg).toContain("没有理由");
  });

  it("名单格指向一个已不在取材面的 kind ⇒ 红（守着不存在的东西）", () => {
    const msg = checkRoster({
      declared: new Set(["LiveKind"]),
      producerCorpus: 'bus.publishPersisted({ kind: "LiveKind" }, seq);\n',
      roster: [{ kind: "GoneKind", reason: "【排期】旧格" }],
    });
    expect(msg).toContain("不在取材面里");
  });

  it("同名 kind 登记两次 ⇒ 红", () => {
    const msg = checkRoster({
      declared: new Set(["GhostKind"]),
      producerCorpus: 'bus.publishPersisted({ kind: "SomethingElse" }, seq);\n',
      roster: [
        { kind: "GhostKind", reason: "【排期】甲" },
        { kind: "GhostKind", reason: "【排期】乙" },
      ],
    });
    expect(msg).toContain("登记了两次");
  });

  it("取材面 0 枚（联合断掉）⇒ checkRoster 红在取材而非退回全对", () => {
    const msg = checkRoster({
      declared: new Set(),
      producerCorpus: 'bus.publishPersisted({ kind: "X" }, seq);\n',
      roster: [],
    });
    expect(msg).toContain("取材断了");
  });
});

describe("④ 反向自证：给具名保留那枚接上生产点，判据当场改判它已生产", () => {
  it("给 ExecutorRunFinished 加一个 kind 字面构造点 ⇒ 它从未生产变已生产", () => {
    const produced =
      'bus.publishPersisted({ kind: "ExecutorRunFinished", executionId: "e", memberHint: "m", ok: false, executorKind: "plugin" }, seq);\n';
    expect(isKindProducedIn("ExecutorRunFinished", produced)).toBe(true);
    // 对照：不接生产点时它确实未生产（这发是 ② 那条保留格的反面自证，两发互为正/反控制组）。
    expect(isKindProducedIn("ExecutorRunFinished", "const t = 1;\n")).toBe(
      false,
    );
  });

  it("kind 名带特殊字面量前缀的判定不吃子串（'Task' 不会误判 'TaskStateChanged'）", () => {
    // 判据是整词 kind: "X"（引号收尾），不是子串。"Task" 不是联合成员，但这条自证
    // 判据不会把 "TaskStateChanged" 的构造点误当成 "Task" 的生产点。
    const corpus =
      'recorder.record({ kind: "TaskStateChanged", taskId: "t", from: "a", to: "b" });\n';
    expect(isKindProducedIn("Task", corpus)).toBe(false);
    expect(isKindProducedIn("TaskStateChanged", corpus)).toBe(true);
  });

  it("当前真实语料里没有为具名保留那枚造出的生产点（保留格是『今天确实没人生产』，不是误判）", () => {
    expect(
      isKindProducedIn("ExecutorRunFinished", producerCorpus()),
      "若 hub 生产代码已真接上，具名保留格就过期了（应摘掉，见 ③ 那发）",
    ).toBe(false);
  });
});
