import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import {
  feedItemSchema,
  type HireMemberRequest,
  type Persona,
} from "@opc/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { migrate } from "../../src/db/migrate.js";
import { WriteQueue } from "../../src/db/write-queue.js";
import { depositMeetingSummary } from "../../src/documents/deposit.js";
import type { DomainEvent, EventBus } from "../../src/events/bus.js";
import { createGroup } from "../../src/groups/service.js";
import {
  concludeMeeting,
  createMeeting,
  postTurn,
} from "../../src/meetings/service.js";
import { hireMember } from "../../src/members/service.js";
import { fixtureTmp } from "../fixtures/fixture-dir.js";

/**
 * 「一场没有任务的会议」发出去的那一帧，必须过它自己那份对外契约。
 *
 * 这道闸【已经存在】，只是不在本仓：web 投影对每一帧都跑 feedItemSchema.safeParse，
 * 解不开就【抛】（packages/web 的 projection.ts 的 applyEvent），app.js 接住之后
 * 弹红条「帧不合法」+ 把连接标 stale + 强制重拉快照。所以本节量的不是
 * 「界面会不会画错一个字段」，而是「一场没有任务的会议散会后，看板会不会白刷一次快照」。
 *
 * feedItemSchema 的 taskId 是 z.string().min(1).optional()，并且 .passthrough()。
 * 因此「键缺席」合法、「键在而值是 null」被拒 —— 实测过，不是推断。
 */
const TMP = fixtureTmp("summary-frame", import.meta.url);
mkdirSync(TMP, { recursive: true });
const NOW = Date.UTC(2026, 10, 23);
const queues: WriteQueue[] = [];
let fileSeq = 0;

class RecordingBus implements EventBus {
  readonly published: { event: DomainEvent; seq: number }[] = [];

  publishPersisted(event: DomainEvent, seq: number): void {
    this.published.push({ event, seq });
  }

  subscribe(): never {
    throw new Error("not used by this probe");
  }

  latestSeq(): number {
    return this.published.at(-1)?.seq ?? 0;
  }
}

const PERSONA: Persona = {
  style: "read first",
  values: ["evidence"],
  honesty: "test before claiming",
};

/**
 * 真任务行：meetings.task_id 指向的外键目标（SQLite 到 INSERT 才撞外键，必须先有这行）。
 * 与 meetings/service.test.ts 的同一手写法。
 */
function insertTask(db: DatabaseSync, id: string): void {
  db.prepare(
    "INSERT INTO tasks (id, title, status, assigned_role, current_node, created_at, updated_at)" +
      " VALUES (?, '任务', 'pending', 'dev', 'start', ?, ?)",
  ).run(id, NOW, NOW);
}

/**
 * 散掉一场会议。不带 taskId ⇒ meetings.task_id 落 SQL NULL；带 taskId ⇒ 挂上那条真任务。
 * 两条腿分别喂生产者那行条件展开的两支，缺一条就会有一支从没被任何动作走过。
 */
async function concludedMeeting(taskId?: string): Promise<{
  q: WriteQueue;
  db: DatabaseSync;
  bus: RecordingBus;
  meetingId: string;
}> {
  const q = new WriteQueue(join(TMP, `frame-${process.pid}-${++fileSeq}.db`));
  queues.push(q);
  const db = q.writeConnection();
  migrate(db);
  for (const [id, role] of [
    ["pm-1", "product_director"],
    ["dev-1", "dev"],
  ] as const) {
    const req: HireMemberRequest = {
      name: `Member ${id}`,
      role_id: role,
      model_tier: "execution",
      persona: PERSONA,
      tone: "direct",
      skills: [],
      executors: [
        {
          seq: 1,
          kind: "pure-model",
          config: { kind: "pure-model" },
          enabled: true,
        },
      ],
      seat_group_ids: [],
    };
    const hired = await hireMember(q, { req, nowMs: NOW, newId: () => id });
    if (!hired.ok) throw new Error(hired.reason);
  }
  const group = await createGroup(q, {
    req: { title: "Launch", goal: "Ship", member_ids: ["pm-1", "dev-1"] },
    nowMs: NOW,
  });
  if (!group.ok) throw new Error(group.reason);
  if (taskId !== undefined) insertTask(db, taskId);
  const bus = new RecordingBus();
  const created = await createMeeting(q, bus, {
    req: {
      group_id: group.group.group_id,
      topic: "Launch decision",
      moderator_member_id: "pm-1",
      speaking_order: ["pm-1", "dev-1"],
      ...(taskId === undefined ? {} : { task_id: taskId }),
    },
    nowMs: NOW,
    newId: () => "meeting-1",
  });
  if (!created.ok) throw new Error(created.reason);
  await postTurn(q, bus, {
    meetingId: "meeting-1",
    req: { speaker_member_id: "pm-1", content: "建议上线" },
    nowMs: NOW + 1,
  });
  const concluded = await concludeMeeting(q, bus, {
    meetingId: "meeting-1",
    req: {
      decision: "上线",
      owner_member_id: "dev-1",
      deadline_at: NOW + 1000,
    },
    nowMs: NOW + 2,
  });
  if (!concluded.ok) throw new Error(concluded.reason);
  return { q, db, bus, meetingId: "meeting-1" };
}

afterAll(async () => {
  for (const q of queues) {
    try {
      await q.close();
    } catch {
      // Already closed.
    }
  }
  let cleared = false;
  for (let attempt = 0; attempt < 40 && !cleared; attempt += 1) {
    try {
      rmSync(TMP, { recursive: true, force: true });
      cleared = true;
    } catch (error) {
      if (attempt === 39) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
});

/** 取广播出来的那一帧；没广播就抛 —— 否则下面每发都只对 undefined 断言。 */
function summaryFrame(bus: RecordingBus): { event: DomainEvent; seq: number } {
  const entry = bus.published.find(
    (item) => item.event.kind === "MeetingSummaryReady",
  );
  if (entry === undefined) {
    throw new Error(
      "纪要落库了却没广播 MeetingSummaryReady：本节无从判定帧形状",
    );
  }
  return entry;
}

/** 只关心形状的那两发不必带上 seq，但同一处「没广播就抛」的自锁要复用。 */
function summaryReady(bus: RecordingBus): DomainEvent {
  return summaryFrame(bus).event;
}

describe("MeetingSummaryReady 上线形状", () => {
  it("没有任务的会议：事件对象【不带 taskId 键】", async () => {
    const { q, bus, meetingId } = await concludedMeeting();
    const result = await depositMeetingSummary(q, bus, {
      meetingId,
      nowMs: NOW + 3,
      newId: () => "summary-doc",
    });
    expect(result).toMatchObject({ ok: true });
    const event = summaryReady(bus);
    // 判「键在不在」而不是判「值是不是 undefined」：后者对 { taskId: undefined }
    // 同样成立，而那种形状 JSON.stringify 之后与缺席同形、却仍是「生产者写了个 null 的近亲」。
    expect("taskId" in event).toBe(false);
  });

  it("挂了任务的会议：事件对象带上那个 taskId（条件展开的另一支）", async () => {
    const { q, bus, meetingId } = await concludedMeeting("task-for-summary");
    const result = await depositMeetingSummary(q, bus, {
      meetingId,
      nowMs: NOW + 3,
      newId: () => "summary-doc",
    });
    expect(result).toMatchObject({ ok: true });
    // 上一发只证了「没任务 ⇒ 不带键」：把生产者的条件展开剪成「永远不带」，
    // 那一发照样绿。这一发才是那一支自己的动作 —— 库里有任务，帧上就得有它。
    expect(summaryReady(bus)).toMatchObject({ taskId: "task-for-summary" });
  });

  it("同一份事件对象 + seq 过 feedItemSchema.safeParse ⇒ 通过", async () => {
    for (const taskId of [undefined, "task-for-parse"]) {
      const { q, bus, meetingId } = await concludedMeeting(taskId);
      await depositMeetingSummary(q, bus, {
        meetingId,
        nowMs: NOW + 3,
        newId: () => `summary-doc-${taskId ?? "none"}`,
      });
      const entry = summaryFrame(bus);
      // 帧 = 事件对象 + seq（sse.ts 的 #next 把整个 item JSON.stringify 出去）。
      const parsed = feedItemSchema.safeParse({
        ...entry.event,
        seq: entry.seq,
      });
      expect(parsed.success).toBe(true);
    }
  });

  it("反面证人：taskId 显式为 null 必须被契约判【不通过】", () => {
    // 上一节那句「通过」要有意义，"通过" 与 "被拒" 必须分得开：把契约改成
    // .nullable() 会让两节同时变绿，而 bus.ts 的注释明令不能那么改
    // （「没有任务」只能是键缺席）。这一发钉的就是那条禁令本身。
    const shape = { seq: 1, kind: "MeetingSummaryReady", meetingId: "m-1" };
    expect(feedItemSchema.safeParse(shape).success).toBe(true);
    expect(feedItemSchema.safeParse({ ...shape, taskId: null }).success).toBe(
      false,
    );
    expect(feedItemSchema.safeParse({ ...shape, taskId: "" }).success).toBe(
      false,
    );
  });
});
