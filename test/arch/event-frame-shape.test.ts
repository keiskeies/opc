/**
 * 事件形状 ⟺ 上线帧契约 配平守卫的判据（0121）。
 *
 * 四段（照 event-kind-producer / read-side-view-schema 的形状）：
 *  ① 取材面自锁（变体切得出、kind 与既有的 event-kind-producer 采集器【同一套】、
 *     成员采得到且确实摸到 taskId；取材断掉时 ② 的「零违规」就是假绿）。
 *  ② 今天的读数：R1+R2 零违规 + 把【判别力到底落在哪几个键上】逐字钉住 —— 这一发
 *     存在的意义是防止把「零违规」读成「整个联合都被契约管着」（passthrough 那格）。
 *  ③ 合成阳性对照（喂合成 bus 文本：带 null 的 taskId 必须被 R1 报出；契约必填而声明
 *     可选的 seq 必须被 R2 报出；注释里手写的 `name:` 不能算成员）。
 *  ④ 反向自证（倒带：把 0121 那发【原样装回真树文本】⇒ 违规立刻出现；把契约换成收
 *     null 的假契约 ⇒ 违规立刻消失，证明预期来自契约而不是本文件硬编码；
 *     探针基架自己不合法时必须【抛】而不是报「收 null」）。
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { feedItemSchema } from "@opc/contracts";
import { describe, expect, it } from "vitest";
import {
  collectMembers,
  describeViolations,
  EVENT_UNION_FILE,
  type FrameContract,
  findShapeViolations,
  sliceDomainEventUnion,
  splitVariants,
  toleratesAbsence,
  toleratesNull,
  variantKind,
} from "./event-frame-shape.js";
import { collectDeclaredEventKinds } from "./event-kind-producer.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const busText = (): string =>
  readFileSync(join(REPO_ROOT, EVENT_UNION_FILE), "utf8");

/** 真契约（判据吃的 frame 就是它，不是它的副本）。 */
const realFrame = (): FrameContract =>
  feedItemSchema as unknown as FrameContract;

/** 变体列表（① 反复用，切一次算一份）。 */
const variants = (): string[] =>
  splitVariants(sliceDomainEventUnion(busText()));

describe("① 取材面自锁（切少了/切错了会让 ② 的『零违规』变成假绿）", () => {
  it("⭐ 变体切得出的 kind 与 event-kind-producer 那把独立尺子【同一套】（两把尺子必须同判）", () => {
    const mine = variants()
      .map(variantKind)
      .filter((k): k is string => k !== undefined)
      .sort();
    const sibling = [...collectDeclaredEventKinds(busText())].sort();
    expect(mine).toEqual(sibling);
    // 下限：0101 那把尺子今天报 24 枚，本文件切不出 24 块就是切错了（不是「少一枚还没发现」）。
    expect(mine.length).toBeGreaterThanOrEqual(24);
    expect(mine).toContain("MeetingSummaryReady");
  });

  it("每个变体都采得到至少一个成员（全采空 ⇒ R1/R2 拿空集合判『零违规』= 恒绿仪器）", () => {
    const empty = variants()
      .map((v) => ({ kind: variantKind(v), n: collectMembers(v).length }))
      .filter((r) => r.kind !== undefined && r.n === 0);
    expect(empty).toEqual([]);
  });

  it("⭐ 取材面确实摸到 taskId，且 MeetingSummaryReady 的成员里带 meetingId（判据的对象真在语料里）", () => {
    const summary = variants().find(
      (v) => variantKind(v) === "MeetingSummaryReady",
    );
    expect(summary).toBeDefined();
    const names = collectMembers(summary as string).map((m) => m.name);
    expect(names).toContain("taskId");
    expect(names).toContain("meetingId");
    // 0121 修完之后的形状：可选（带 ?）、不可空。这一发钉的是【修法】本身。
    const task = collectMembers(summary as string).find(
      (m) => m.name === "taskId",
    );
    expect(task?.optional).toBe(true);
    expect(task?.nullable).toBe(false);
  });
});

describe("② 今天的读数：零违规 + 判别力到底落在哪几个键上（防『零违规』被读成『全联合都被管』）", () => {
  it("⭐ findShapeViolations(真 bus.ts, 真 feedItemSchema) 返回空数组", () => {
    const violations = findShapeViolations(busText(), realFrame());
    expect(
      violations,
      "本轮修的就是这一格；非空就是 0121 那发的回归：\n" +
        describeViolations(violations),
    ).toEqual([]);
  });

  it("契约显式声明的键里，本守卫今天真正能判的只有 taskId（其余成员走 passthrough ⇒ null 一律收）", () => {
    // 这一发是 ② 第一发的【说明书】，不是装饰：feedItemSchema 是 .passthrough()，
    // 未知键整帧原样透传，所以 groupId / memberHint / summaryDocId 这些声明成
    // `string | null` 的成员，R1 结构上判不到（契约收 null）。守卫的判别面 = 契约
    // 自己写明的键 ∩ 变体成员名。写死在这里，哪天契约多写一个键而读数没变，就看得见。
    const judged: string[] = [];
    for (const key of ["seq", "kind", "taskId", "degraded"]) {
      if (toleratesNull(realFrame(), key)) continue;
      judged.push(key);
    }
    // 四枚全部不收 null（seq 是 nonnegative 数、kind 是 min(1) 串、taskId 同上、
    // degraded 是 literal(true)）；其中只有 taskId 会作为【变体成员】出现 —— seq 由
    // SeqEvent 统一加、kind 是判别式被 collectMembers 跳过、degraded 由 noteGap 那条路加。
    expect(judged).toEqual(["seq", "kind", "taskId", "degraded"]);
    const memberNames = new Set(
      variants().flatMap((v) => collectMembers(v).map((m) => m.name)),
    );
    expect([...memberNames].filter((k) => judged.includes(k))).toEqual([
      "taskId",
    ]);
  });

  it("今天 R2 无判别对象（契约必填的 seq / kind 两枚都不在变体成员名里）", () => {
    // 说清这条规则今天是【为下一枚必填键站着的闸】而不是已作证的行为：seq 由 SeqEvent
    // 统一加、kind 是判别式被跳过。它由 ③ 的合成阳性对照作证，不靠真语料。
    expect(toleratesAbsence(realFrame(), "seq")).toBe(false);
    const memberNames = new Set(
      variants().flatMap((v) => collectMembers(v).map((m) => m.name)),
    );
    expect([...memberNames].filter((k) => k === "seq" || k === "kind")).toEqual(
      [],
    );
  });

  it("契约侧读数：taskId 收缺席、不收 null（空串那一腿在 hub 侧契约测试作证，这里不重复）", () => {
    expect(toleratesAbsence(realFrame(), "taskId")).toBe(true);
    expect(toleratesNull(realFrame(), "taskId")).toBe(false);
  });
});

describe("③ 合成阳性对照：判据吃文本，那就直接喂文本证明它认得", () => {
  const R1_TEXT = `export type DomainEvent =
  | { kind: "Ghost"; taskId: string | null; meetingId: string }
`;

  it("⭐ R1：声明 `taskId: string | null` ⇒ 报出这一处（0121 那发的形状）", () => {
    const list = findShapeViolations(R1_TEXT, realFrame());
    expect(list).toEqual([
      {
        kind: "Ghost",
        member: "taskId",
        rule: "null",
        declared: "string | null",
      },
    ]);
  });

  it("⭐ R2：契约必填的 seq 写成可选 ⇒ 报出（这条规则的真阳性由合成文本作证）", () => {
    const text = `export type DomainEvent =
  | { kind: "Ghost"; seq?: number; meetingId: string }
`;
    expect(findShapeViolations(text, realFrame())).toEqual([
      { kind: "Ghost", member: "seq", rule: "required", declared: "number" },
    ]);
    // 反向：同一枚键写成必填 ⇒ 不报（放行支不是死字节）。
    expect(
      findShapeViolations(
        `export type DomainEvent = | { kind: "Ghost"; seq: number }\n`,
        realFrame(),
      ),
    ).toEqual([]);
  });

  it("嵌套对象的字段与注释里手写的 `name:` 都不算成员（深度 + 抹注释两层都要真认）", () => {
    const text = `export type DomainEvent =
  | {
      kind: "Ghost";
      /** 载荷里长这样： payload: { inner: string | null } */
      payload: { inner: string | null };
    }
`;
    const v = splitVariants(sliceDomainEventUnion(text)).find(
      (x) => variantKind(x) === "Ghost",
    );
    expect(v).toBeDefined();
    const names = collectMembers(v as string).map((m) => m.name);
    expect(names).toEqual(["payload"]); // 嵌套的 inner 与注释里的 payload 都不算第二个
    expect(findShapeViolations(text, realFrame())).toEqual([]);
  });

  it("`string|null`（无空格）也认（正则不吃空格 ⇒ 写法换了不会漏判）", () => {
    const list = findShapeViolations(
      `export type DomainEvent = | { kind: "Ghost"; taskId: string|null }\n`,
      realFrame(),
    );
    expect(list.map((v) => v.rule)).toEqual(["null"]);
  });

  it("报警文案指认现场（kind.成员 + 声明文本 + 后果），空列表时是空串", () => {
    const msg = describeViolations(findShapeViolations(R1_TEXT, realFrame()));
    expect(msg).toContain("Ghost.taskId");
    expect(msg).toContain("string | null");
    expect(msg).toContain("feedItemSchema");
    expect(describeViolations([])).toBe("");
  });
});

describe("④ 反向自证：今天的零违规是修出来的，不是仪器恒真", () => {
  it("⭐ 倒带：把 0121 那发原样装回【真树文本】⇒ 违规立刻出现（零违规不是恒真）", () => {
    const reInjured = busText().replace(
      '| { kind: "MeetingSummaryReady"; taskId?: string; meetingId: string }',
      '| { kind: "MeetingSummaryReady"; taskId: string | null; meetingId: string }',
    );
    expect(reInjured).not.toBe(busText()); // 装回去的那一刀必须真落到字节上
    const list = findShapeViolations(reInjured, realFrame());
    expect(list.map((v) => v.kind + "." + v.member)).toEqual([
      "MeetingSummaryReady.taskId",
    ]);
  });

  it("⭐ 把契约换成收 null 的假契约 ⇒ 同一份 R1 文本立刻零违规（预期来自契约，不是本文件硬编码）", () => {
    const lenient: FrameContract = {
      safeParse: () => ({ success: true }),
    };
    expect(
      findShapeViolations(
        `export type DomainEvent = | { kind: "Ghost"; taskId: string | null }\n`,
        lenient,
      ),
    ).toEqual([]);
  });

  it("⭐ 仪器坏了就抛：探针基架自己解不开时不许回答「收 null / 能缺席」", () => {
    const broken: FrameContract = {
      safeParse: () => ({ success: false, error: { issues: [] } }),
    };
    expect(() => toleratesNull(broken, "taskId")).toThrow(/探针/);
    expect(() => toleratesAbsence(broken, "taskId")).toThrow(/探针/);
  });

  it("别的键先崩不能替被问的键作答（null 那发的归因只认落在该键上的 issue）", () => {
    // 一份「永远判不合法、但把 issue 记在指定键上」的契约：它照收探针基架（否则
    // assertProbeFrame 会先抛，量不到归因这一格）。问 taskId 收不收 null 时，
    // 反对证据落在 seq 上 ⇒ 判据必须回答「收」，不能把别人的红算给 taskId。
    const attributing = (path: string): FrameContract => ({
      safeParse: (data) => {
        const d = data as Record<string, unknown>;
        const isProbe =
          Object.keys(d).length === 2 &&
          d.seq === 0 &&
          d.kind === "__opc_shape_probe__";
        return isProbe
          ? { success: true }
          : {
              success: false,
              error: { issues: [{ path: [path], message: "归因在这一格" }] },
            };
      },
    });
    expect(toleratesNull(attributing("seq"), "taskId")).toBe(true);
    // 同一份契约，反对证据落在被问的键上 ⇒ 立刻回答「不收」（归因不是摆设）。
    expect(toleratesNull(attributing("taskId"), "taskId")).toBe(false);
  });
});
