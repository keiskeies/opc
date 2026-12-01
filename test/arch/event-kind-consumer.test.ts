/**
 * 事件 kind「有没有消费者」守卫（0103）—— 0101（event-kind-producer.ts）的镜像：DomainEvent
 * 联合（packages/hub/src/events/bus.ts）声明的 24 枚 kind，若它【有生产点】却没有任何一格
 * 读位置（case / kind 比较 / SQL 字面量读回 / 查找键 / 白名单元素）认领它，就是静默未消费的
 * 契约先行事件。判据与「为什么消费语料必须排掉 bus.ts 与 recorder.ts、为什么读位置是这 5 格、
 * 为什么名单已空（round435 摘 BudgetPaused、round436 摘 ReviewDecided、round437 摘
 * DocumentAccessed）」写在 event-kind-consumer.ts 头部。
 *
 * 四段（照 event-kind-producer / contract-request-schema 的形状）：
 *  ① 取材面非空（联合采得出 24 枚；生产语料非空、消费语料非空——漏扫会让 ② 把 24 枚全判成未消费）。
 *  ② 名单已空且今天确实零枚未消费（读数非平凡：不是「取材断了」造成的 0），
 *     三枚摘格各自回归（今天已消费 + 剪掉那根线就回到零读位置）。
 *  ③ 判据承重（合成：5 格读位置各自承重；生产写法单独不算消费；
 *     名单外出现未消费 kind 必须红；名单内已消费必须红；空理由/不在取材面/重复必须红）。
 *  ④ 反向自证（倒带：把已落的读位置从语料里剪掉 ⇒ 判据改判它未消费）。
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  checkUnconsumedRoster,
  EXCLUDED_CONSUMER_PATHS,
  findUnconsumedEventKinds,
  HUB_SRC_ROOT,
  isKindConsumedIn,
  UNCONSUMED_EVENT_KIND_ROSTER,
  WEB_SRC_ROOT,
} from "./event-kind-consumer.js";
import {
  collectDeclaredEventKinds,
  isKindProducedIn,
} from "./event-kind-producer.js";
import { isRuntimeFixture } from "./run-fixtures.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** 取材面：bus.ts 的 DomainEvent 联合里声明的全部 kind 判别字面量（复用 0101 的提取）。 */
const declaredKinds = (): Set<string> =>
  collectDeclaredEventKinds(
    readFileSync(join(REPO_ROOT, "packages/hub/src/events/bus.ts"), "utf8"),
  );

/** 从一棵根 walk 出全部源码语料（js/ts/tsx/mjs，排 node_modules/dist/运行期夹具）。 */
const walk = (
  root: string,
  rel: (f: string) => string,
  excluded: Set<string>,
): string => {
  const parts: string[] = [];
  const rec = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "dist") continue;
        rec(full);
      } else if (/\.(js|ts|tsx|mjs)$/.test(entry.name)) {
        if (isRuntimeFixture(entry.name)) continue;
        const r = rel(full);
        if (excluded.has(r)) continue;
        parts.push(readFileSync(full, "utf8"));
      }
    }
  };
  rec(root);
  return parts.join("\n");
};

/** 生产语料：packages/hub/src 全部源码（排 bus.ts 与运行期夹具）——同 0101。 */
const producerCorpus = (): string =>
  walk(
    join(REPO_ROOT, HUB_SRC_ROOT),
    (f) => relative(join(REPO_ROOT, HUB_SRC_ROOT), f).replace(/\\/gu, "/"),
    new Set(EXCLUDED_CONSUMER_PATHS.filter((p) => p === "events/bus.ts")),
  );

/**
 * 消费语料：packages/hub/src + packages/web（排 bus.ts / recorder.ts 与运行期夹具）。
 * recorder.ts 是对 24 枚 kind 各写一条 `case` 的均匀管线，并入会让判据恒绿（见模块头部）。
 */
const consumerCorpus = (): string => {
  const hubRoot = join(REPO_ROOT, HUB_SRC_ROOT);
  const webRoot = join(REPO_ROOT, WEB_SRC_ROOT);
  const excluded = new Set(EXCLUDED_CONSUMER_PATHS);
  const hubPart = walk(
    hubRoot,
    (f) => relative(hubRoot, f).replace(/\\/gu, "/"),
    excluded,
  );
  const webPart = walk(
    webRoot,
    (f) => relative(webRoot, f).replace(/\\/gu, "/"),
    new Set<string>(),
  );
  return [hubPart, webPart].join("\n");
};

describe("① 取材面非空（漏扫会让 ② 把 24 枚全判成未消费 = 假红一片）", () => {
  it("联合采得出 24 枚 kind 判别字面量（体量有下限，且确含具名保留那枚与已摘格的两枚）", () => {
    const declared = declaredKinds();
    expect(declared.size).toBe(24);
    expect(declared).toContain("ReviewDecided");
    expect(declared).toContain("DocumentAccessed");
    // ReviewDecided（round436）与 BudgetPaused（round435）摘的只是「无消费端」那格，kind 本身仍在联合里。
    expect(declared).toContain("BudgetPaused");
    // 正控制组：一枚【确实】被 hub 生产代码构造、且【确实】被读位置认领的 kind 也在取材面里。
    expect(declared).toContain("DispatchAssigned");
  });

  it("生产语料非空（空语料会把 24 枚全判成『无生产』⇒ 无一枚进消费判定 = 假红一片）", () => {
    expect(producerCorpus().length).toBeGreaterThan(100_000);
  });

  it("消费语料非空（hub+web 都在，漏了 web 会把 11 枚 case/白名单全判成未消费）", () => {
    const corpus = consumerCorpus();
    expect(corpus.length).toBeGreaterThan(200_000);
    // 确含 web 白名单与投影那枚 case（判据不是只认 hub 侧）。
    expect(isKindConsumedIn("GroupUpdated", corpus)).toBe(true);
  });

  it("确有一枚 kind 是被 hub 生产代码构造的（判据能判出『已生产』，不是一边倒）", () => {
    expect(isKindProducedIn("DispatchAssigned", producerCorpus())).toBe(true);
  });
});

describe("② 名单已空：今天零枚『生产了却零读位置』", () => {
  it("⭐ checkUnconsumedRoster 返回空串（空名单与今天的读数自洽）", () => {
    expect(
      checkUnconsumedRoster({
        declared: declaredKinds(),
        producerCorpus: producerCorpus(),
        consumerCorpus: consumerCorpus(),
        roster: UNCONSUMED_EVENT_KIND_ROSTER,
      }),
    ).toBe("");
  });

  it("名单确实是空的（空格是【今天真的没人欠账】，不是「登记了一张没人看的名单」）", () => {
    expect(UNCONSUMED_EVENT_KIND_ROSTER).toEqual([]);
  });

  it("零读位置的读数非平凡（恰 0 枚：既不是 24 全报的取材断掉，也不是语料为空的假绿）", () => {
    const unconsumed = findUnconsumedEventKinds(
      declaredKinds(),
      producerCorpus(),
      consumerCorpus(),
    );
    expect(unconsumed).toEqual([]);
    // 反假绿哨兵：0 来自「每枚都有读位置」，而不是判定面本身失灵。
    expect(declaredKinds().size).toBe(24);
    expect(consumerCorpus().length).toBeGreaterThan(200_000);
  });

  it("⭐ round437 摘格回归：DocumentAccessed 今天已被消费端认领（handleSseFrame 的 kind 比较②格）", () => {
    const cons = consumerCorpus();
    expect(isKindProducedIn("DocumentAccessed", producerCorpus())).toBe(true);
    expect(isKindConsumedIn("DocumentAccessed", cons)).toBe(true);
    // 承重对照：这一枚只有【一根】线（那发 SQL 比的是小写落库形态，不是 ③ 格），
    // 所以剪掉 group.js 那一行比较就必须回到「零读位置」。
    const stripDispatch = cons.replaceAll(
      'payload.kind === "DocumentAccessed"',
      'payload.kind === "NotIt"',
    );
    expect(isKindConsumedIn("DocumentAccessed", stripDispatch)).toBe(false);
  });

  it("⭐ round436 摘格回归：ReviewDecided 今天已被消费端认领（handleSseFrame 的 kind 比较②格）", () => {
    const cons = consumerCorpus();
    expect(isKindConsumedIn("ReviewDecided", cons)).toBe(true);
    // 承重对照：把分派那行 kind 比较拿掉 ⇒ 判据回到「零读位置」（消费端只有这一根线）。
    const stripDispatch = cons.replaceAll(
      'payload.kind === "ReviewDecided"',
      'payload.kind === "NotIt"',
    );
    expect(isKindConsumedIn("ReviewDecided", stripDispatch)).toBe(false);
  });

  it("⭐ round435 摘格回归：BudgetPaused 今天已被消费端认领（handleSseFrame 的 kind 比较②格）", () => {
    const cons = consumerCorpus();
    expect(isKindConsumedIn("BudgetPaused", cons)).toBe(true);
    // 承重对照：把分派那行 kind 比较拿掉 ⇒ 判据回到「零读位置」（消费端只有这一根线）。
    const stripDispatch = cons.replaceAll(
      'payload.kind === "BudgetPaused"',
      'payload.kind === "NotIt"',
    );
    expect(isKindConsumedIn("BudgetPaused", stripDispatch)).toBe(false);
  });
});

describe("③ 判据承重：合成各种改法，各自红在该红的那一格上", () => {
  // 一枚只被某【单格】读位置认领的 kind，逐格验证那一格承重（缺哪格哪格就必须报）。
  const ghost = "GhostKind";

  it("case 分派一格承重：只 case ⇒ 已消费；生产写法单独 ⇒ 未消费", () => {
    expect(
      isKindConsumedIn(
        ghost,
        `switch (item.kind) { case "GhostKind": return; }`,
      ),
    ).toBe(true);
    // 纯生产写法（kind: 字面量、无 5 格位置）不算消费。
    expect(
      isKindConsumedIn(
        ghost,
        `bus.publishPersisted({ kind: "GhostKind", taskId: "t" }, seq);`,
      ),
    ).toBe(false);
  });

  it("kind 比较一格承重（另一条线，非 case）", () => {
    expect(
      isKindConsumedIn(ghost, `if (item.kind === "GhostKind") { bump(); }`),
    ).toBe(true);
  });

  it("SQL 字面量读回一格承重（= 'K' 两侧任一方向）", () => {
    expect(isKindConsumedIn(ghost, `WHERE kind = 'GhostKind'`)).toBe(true);
    expect(isKindConsumedIn(ghost, `kind <> 'GhostKind'`)).toBe(true);
    expect(isKindConsumedIn(ghost, `kind IN ('GhostKind','Other')`)).toBe(true);
  });

  it("查找键 { kind, label } 一格承重（kind 侧相邻 label）", () => {
    expect(
      isKindConsumedIn(ghost, `{ kind: "GhostKind", label: "某句人话" },`),
    ).toBe(true);
  });

  it("白名单/数组元素一格承重（new Set([ … 元素 … ])）", () => {
    expect(
      isKindConsumedIn(
        ghost,
        `const kinds = new Set([ "GhostKind", "Other" ]);`,
      ),
    ).toBe(true);
  });

  it("一枚新接生产点、却零读位置的 kind ⇒ 判据报出它（缺口不能静默入库）", () => {
    const declared = new Set([ghost]);
    const producer = `recorder.record({ kind: "GhostKind", taskId: "t" });\n`;
    const consumer = `recorder.record({ kind: "OtherKind", taskId: "t" });\n`;
    expect(findUnconsumedEventKinds(declared, producer, consumer)).toEqual([
      ghost,
    ]);
  });

  it("⭐ 名单外的未消费 kind ⇒ checkUnconsumedRoster 红（新缺口不能静默入库）", () => {
    const msg = checkUnconsumedRoster({
      declared: new Set([ghost]),
      producerCorpus: `recorder.record({ kind: "GhostKind", taskId: "t" });\n`,
      consumerCorpus: `recorder.record({ kind: "Other", taskId: "t" });\n`,
      roster: [],
    });
    expect(msg).toContain("名单外");
    expect(msg).toContain(ghost);
  });

  it("⭐ 名单里的 kind 一旦有读位置 ⇒ checkUnconsumedRoster 红（接了消费者要摘掉主张）", () => {
    const msg = checkUnconsumedRoster({
      declared: declaredKinds(),
      producerCorpus: `recorder.record({ kind: "DocumentAccessed", docId: "d", op: "open" });\n`,
      consumerCorpus: `switch (item.kind) { case "DocumentAccessed": claim(); }`,
      // 名单在这发里【合成】回来：名单已空（round437 摘格），而这一发要证的是
      // 「第④半在名单非空时照样咬人」，拿今天的空名单当输入只会恒过，什么也没测。
      roster: [{ kind: "DocumentAccessed", reason: "【契约先行】合成回滚格" }],
    });
    expect(msg).toContain("现在【已】有读位置");
  });

  it("名单格空理由 ⇒ 红（没理由的登记等于把缺口登记成豁免）", () => {
    const msg = checkUnconsumedRoster({
      declared: new Set([ghost]),
      producerCorpus: `recorder.record({ kind: "GhostKind", taskId: "t" });\n`,
      consumerCorpus: `x;\n`,
      roster: [{ kind: ghost, reason: "   " }],
    });
    expect(msg).toContain("没有理由");
  });

  it("名单格指向一个已不在取材面的 kind ⇒ 红（守着不存在的东西）", () => {
    const msg = checkUnconsumedRoster({
      declared: new Set(["LiveKind"]),
      producerCorpus: `recorder.record({ kind: "LiveKind", taskId: "t" });\n`,
      consumerCorpus: `switch (k) { case "LiveKind": use(); }`,
      roster: [{ kind: "GoneKind", reason: "【契约先行】旧格" }],
    });
    expect(msg).toContain("不在取材面里");
  });

  it("同名 kind 登记两次 ⇒ 红", () => {
    const msg = checkUnconsumedRoster({
      declared: new Set([ghost]),
      producerCorpus: `recorder.record({ kind: "GhostKind", taskId: "t" });\n`,
      consumerCorpus: `x;\n`,
      roster: [
        { kind: ghost, reason: "【契约先行】甲" },
        { kind: ghost, reason: "【契约先行】乙" },
      ],
    });
    expect(msg).toContain("登记了两次");
  });

  it("取材面 0 枚（联合断掉）⇒ checkUnconsumedRoster 红在取材而非退回全对", () => {
    const msg = checkUnconsumedRoster({
      declared: new Set(),
      producerCorpus: `recorder.record({ kind: "X", taskId: "t" });\n`,
      consumerCorpus: `x;\n`,
      roster: [],
    });
    expect(msg).toContain("取材断了");
  });
});

describe("④ 反向自证：把已落的读位置倒带掉，判据当场改判它未消费", () => {
  it("给 ReviewDecided 加一个 case 读位置 ⇒ 它从未消费变已消费", () => {
    const consumed = `switch (item.kind) { case "ReviewDecided": applyReview(); }`;
    expect(isKindConsumedIn("ReviewDecided", consumed)).toBe(true);
    // 对照：纯生产写法（无 5 格位置）不触发消费判定（这发是「生产 ≠ 消费」的反面自证）。
    expect(
      isKindConsumedIn(
        "ReviewDecided",
        `recorder.record({ kind: "ReviewDecided", taskId: "t", gate: "g", decision: "pass" });`,
      ),
    ).toBe(false);
  });

  it("kind 名带特殊字面量前缀的判定不吃子串（'Task' 不会误判 'TaskStateChanged' 的消费）", () => {
    const corpus = `switch (item.kind) { case "TaskStateChanged": apply(); }`;
    expect(isKindConsumedIn("Task", corpus)).toBe(false);
    expect(isKindConsumedIn("TaskStateChanged", corpus)).toBe(true);
  });

  it("倒带整条 DocumentAccessed 消费线 ⇒ 它从「已消费」回到「未消费」（名单空格的成立条件是今天的语料，不是一句声明）", () => {
    const cons = consumerCorpus();
    const rewound = cons.replaceAll(
      'payload.kind === "DocumentAccessed"',
      'payload.kind === "NotIt"',
    );
    const declared = declaredKinds();
    expect(findUnconsumedEventKinds(declared, producerCorpus(), cons)).toEqual(
      [],
    );
    expect(
      findUnconsumedEventKinds(declared, producerCorpus(), rewound),
    ).toEqual(["DocumentAccessed"]);
  });
});
