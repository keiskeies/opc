import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import {
  DOC_RETENTION_DAYS,
  type HireMemberRequest,
  type Persona,
} from "@opc/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { migrate } from "../../src/db/migrate.js";
import { WriteQueue } from "../../src/db/write-queue.js";
import {
  createDocument,
  createDocumentTemplate,
  deleteDocument,
  deleteDocumentPermission,
  documentServiceStatus,
  getDocument,
  getDocumentVersion,
  listDocumentAccess,
  listDocuments,
  listDocumentVersions,
  listTemplates,
  pruneDocumentVersions,
  restoreDocument,
  saveDocument,
  setDocumentPermission,
  updateDocumentMeta,
} from "../../src/documents/service.js";
import type { DomainEvent, EventBus } from "../../src/events/bus.js";
import { createGroup } from "../../src/groups/service.js";
import { hireMember } from "../../src/members/service.js";
import { fixtureTmp } from "../fixtures/fixture-dir.js";

const TMP = fixtureTmp("documents", import.meta.url);
mkdirSync(TMP, { recursive: true });
const NOW = Date.UTC(2026, 10, 23);
const DAY = 24 * 60 * 60 * 1000;
const queues: WriteQueue[] = [];
let fileSeq = 0;

class RecordingBus implements EventBus {
  readonly published: { event: DomainEvent; seq: number }[] = [];
  fail = false;

  publishPersisted(event: DomainEvent, seq: number): void {
    if (this.fail) throw new Error("bus unavailable");
    this.published.push({ event, seq });
  }

  subscribe(): never {
    throw new Error("not used by service tests");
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

async function hire(q: WriteQueue, id: string, roleId: string): Promise<void> {
  const req: HireMemberRequest = {
    name: `Member ${id}`,
    role_id: roleId,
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
  const result = await hireMember(q, { req, nowMs: NOW, newId: () => id });
  if (!result.ok)
    throw new Error(`hire ${id}: ${result.code} ${result.reason}`);
}

async function world(): Promise<{
  q: WriteQueue;
  db: DatabaseSync;
  bus: RecordingBus;
  groupId: string;
}> {
  const q = new WriteQueue(join(TMP, `doc-${process.pid}-${++fileSeq}.db`));
  queues.push(q);
  const db = q.writeConnection();
  migrate(db);
  await hire(q, "pm-1", "product_director");
  await hire(q, "dev-1", "dev");
  await hire(q, "outsider", "qa");
  const group = await createGroup(q, {
    req: { title: "Launch", goal: "Ship", member_ids: ["pm-1", "dev-1"] },
    nowMs: NOW,
  });
  if (!group.ok) throw new Error(group.reason);
  return { q, db, bus: new RecordingBus(), groupId: group.group.group_id };
}

/** 真任务行：建 documents.task_id 指向的那条外键目标（与 groups 测试同一手写法）。 */
function insertTask(db: DatabaseSync, id: string): void {
  db.prepare(
    "INSERT INTO tasks (id, title, status, assigned_role, current_node, created_at, updated_at)" +
      " VALUES (?, '任务', 'pending', 'dev', 'start', ?, ?)",
  ).run(id, NOW, NOW);
}

function countEvents(db: DatabaseSync): number {
  return (
    db.prepare("SELECT COUNT(*) AS count FROM events").get() as {
      count: number;
    }
  ).count;
}

const boss = { kind: "boss" } as const;
const pm = { kind: "member", memberId: "pm-1" } as const;
const dev = { kind: "member", memberId: "dev-1" } as const;
const outsider = { kind: "member", memberId: "outsider" } as const;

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

describe("document creation and versions", () => {
  it("creates from a server-side template with version 1, audit, and broadcast", async () => {
    const { q, db, bus } = await world();
    const result = await createDocument(q, bus, {
      viewer: boss,
      req: { kind: "markdown", title: "Weekly", template_id: "tpl_weekly" },
      nowMs: NOW,
      newId: () => "doc-1",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document).toMatchObject({
      doc_id: "doc-1",
      title: "Weekly",
      owner: "boss",
      origin: "created",
      template_id: "tpl_weekly",
      my_tier: "owner",
    });
    expect(result.document.body_text).toContain("周报");
    expect(getDocumentVersion(db, "doc-1", 1, boss)).toMatchObject({
      ok: true,
      version: { seq: 1, body_text: result.document.body_text },
    });
    const audit = db
      .prepare("SELECT id, action, payload FROM events WHERE target = ?")
      .get("doc-1") as { id: number; action: string; payload: string };
    expect(audit.action).toBe("state_change");
    expect(JSON.parse(audit.payload)).toMatchObject({
      kind: "document_changed",
      op: "created",
    });
    expect(bus.published).toEqual([
      {
        event: { kind: "DocumentChanged", docId: "doc-1", op: "created" },
        seq: audit.id,
      },
    ]);
    expect(listTemplates(db)).toHaveLength(4);
    const custom = await createDocumentTemplate(q, {
      req: { name: "Custom", kind: "markdown", body_text: "# Custom" },
      nowMs: NOW,
      newId: () => "tpl_custom",
    });
    expect(custom).toMatchObject({
      ok: true,
      template: { template_id: "tpl_custom", builtin: false },
    });
    expect(listTemplates(db)).toHaveLength(5);
  });

  it("挂不存在的任务 ⇒ task_not_found，整单不写（与建群/开会同一口径）", async () => {
    const { q, db, bus } = await world();
    const before = countEvents(db);
    const result = await createDocument(q, bus, {
      viewer: boss,
      req: {
        kind: "markdown",
        title: "幽灵任务档案",
        body_text: "x",
        task_id: "ghost-task",
      },
      nowMs: NOW,
      newId: () => "unused-doc",
    });
    expect(result).toMatchObject({ ok: false, code: "task_not_found" });
    expect(
      db
        .prepare("SELECT COUNT(*) AS count FROM documents WHERE title = ?")
        .get("幽灵任务档案"),
    ).toEqual({ count: 0 });
    expect(countEvents(db)).toBe(before);
    expect(bus.published).toEqual([]);
  });

  it("同一份请求换成真任务必须建得出 —— 否则上一条的绿可能来自「task_id 一律拒」", async () => {
    const { q, db, bus } = await world();
    insertTask(db, "task-real");
    const real = await createDocument(q, bus, {
      viewer: boss,
      req: {
        kind: "markdown",
        title: "真任务档案",
        body_text: "x",
        task_id: "task-real",
      },
      nowMs: NOW,
      newId: () => "doc-real",
    });
    expect(real).toMatchObject({
      ok: true,
      document: { doc_id: "doc-real", task_id: "task-real" },
    });
  });

  it("enforces optimistic concurrency and restores by adding a new version", async () => {
    const { q, db, bus } = await world();
    await createDocument(q, bus, {
      viewer: boss,
      req: { kind: "markdown", title: "Doc", body_text: "v1" },
      nowMs: NOW,
      newId: () => "doc-conflict",
    });
    const conflict = await saveDocument(q, bus, {
      docId: "doc-conflict",
      viewer: boss,
      req: { body_text: "stale", base_seq: 2 },
      nowMs: NOW + 1,
    });
    expect(conflict).toMatchObject({ ok: false, code: "version_conflict" });
    const saved = await saveDocument(q, bus, {
      docId: "doc-conflict",
      viewer: boss,
      req: { body_text: "v2", title: "Doc 2", base_seq: 1 },
      nowMs: NOW + 2,
    });
    expect(saved).toMatchObject({
      ok: true,
      document: { body_text: "v2", title: "Doc 2" },
    });
    const restored = await restoreDocument(q, bus, {
      docId: "doc-conflict",
      seq: 1,
      viewer: boss,
      nowMs: NOW + 3,
    });
    expect(restored).toMatchObject({ ok: true, document: { body_text: "v1" } });
    const versions = listDocumentVersions(db, "doc-conflict", boss);
    expect(
      versions.ok && versions.versions.map((version) => version.seq),
    ).toEqual([3, 2, 1]);
    expect(bus.published.at(-1)?.event).toEqual({
      kind: "DocumentChanged",
      docId: "doc-conflict",
      op: "restored",
    });
  });

  it("prunes expired snapshots but always keeps each document's latest version", async () => {
    const { q, db, bus } = await world();
    await createDocument(q, bus, {
      viewer: boss,
      req: { kind: "markdown", title: "Retention", body_text: "one" },
      nowMs: NOW,
      newId: () => "doc-retention",
    });
    await saveDocument(q, bus, {
      docId: "doc-retention",
      viewer: boss,
      req: { body_text: "two" },
      nowMs: NOW + 1,
    });
    await saveDocument(q, bus, {
      docId: "doc-retention",
      viewer: boss,
      req: { body_text: "three" },
      nowMs: NOW + 2,
    });
    db.prepare(
      "UPDATE document_versions SET created_at = ? WHERE doc_id = ? AND seq IN (1, 2)",
    ).run(NOW - (DOC_RETENTION_DAYS + 1) * DAY, "doc-retention");
    expect(await pruneDocumentVersions(q, { nowMs: NOW })).toEqual({
      ok: true,
      deleted: 2,
    });
    const versions = listDocumentVersions(db, "doc-retention", boss);
    expect(
      versions.ok && versions.versions.map((version) => version.seq),
    ).toEqual([3]);
  });
});

describe("document permissions", () => {
  it("does not leak private docs and applies explicit member > group > default", async () => {
    const { q, db, bus, groupId } = await world();
    await createDocument(q, bus, {
      viewer: boss,
      req: { kind: "doc", title: "Private", body_text: "secret" },
      nowMs: NOW,
      newId: () => "private-doc",
    });
    expect(getDocument(db, "private-doc", pm)).toMatchObject({
      ok: false,
      code: "document_not_found",
    });
    await setDocumentPermission(q, bus, {
      docId: "private-doc",
      viewer: boss,
      req: { grantee: "pm-1", tier: "editor" },
      nowMs: NOW + 1,
    });
    expect(getDocument(db, "private-doc", pm)).toMatchObject({
      ok: true,
      document: { my_tier: "editor" },
    });
    await setDocumentPermission(q, bus, {
      docId: "private-doc",
      viewer: boss,
      req: { grantee: `group:${groupId}`, tier: "reader" },
      nowMs: NOW + 2,
    });
    expect(getDocument(db, "private-doc", dev)).toMatchObject({
      ok: true,
      document: { my_tier: "reader" },
    });
    expect(getDocument(db, "private-doc", outsider)).toMatchObject({
      ok: false,
      code: "document_not_found",
    });
    expect(getDocument(db, "private-doc", pm)).toMatchObject({
      ok: true,
      document: { my_tier: "editor" },
    });
  });

  it("gives seated members default reader access to group docs and reserves permission changes for owner", async () => {
    const { q, db, bus, groupId } = await world();
    await createDocument(q, bus, {
      viewer: boss,
      req: {
        kind: "doc",
        title: "Group doc",
        group_id: groupId,
        body_text: "shared",
      },
      nowMs: NOW,
      newId: () => "group-doc",
    });
    expect(getDocument(db, "group-doc", dev)).toMatchObject({
      ok: true,
      document: { my_tier: "reader" },
    });
    expect(
      await updateDocumentMeta(q, bus, {
        docId: "group-doc",
        viewer: boss,
        req: { title: "Group doc 2", watermark_profile: "internal" },
        nowMs: NOW + 1,
      }),
    ).toMatchObject({
      ok: true,
      document: { title: "Group doc 2", watermark_profile: "internal" },
    });
    expect(
      await updateDocumentMeta(q, bus, {
        docId: "group-doc",
        viewer: dev,
        req: { group_id: null },
        nowMs: NOW + 1,
      }),
    ).toMatchObject({ ok: false, code: "not_authorized" });
    expect(
      await saveDocument(q, bus, {
        docId: "group-doc",
        viewer: dev,
        req: { body_text: "denied" },
        nowMs: NOW + 1,
      }),
    ).toMatchObject({ ok: false, code: "not_authorized" });
    expect(
      await setDocumentPermission(q, bus, {
        docId: "group-doc",
        viewer: dev,
        req: { grantee: "dev-1", tier: "editor" },
        nowMs: NOW + 1,
      }),
    ).toMatchObject({ ok: false, code: "not_authorized" });
    await deleteDocumentPermission(q, bus, {
      docId: "group-doc",
      grantee: "dev-1",
      viewer: boss,
      nowMs: NOW + 2,
    });
  });

  it("filters list results by access and returns bad_query instead of throwing", async () => {
    const { q, db, bus } = await world();
    await createDocument(q, bus, {
      viewer: pm,
      req: { kind: "markdown", title: "PM private", body_text: "mine" },
      nowMs: NOW,
      newId: () => "pm-doc",
    });
    expect(listDocuments(db, {}, boss)).toMatchObject({
      ok: true,
      documents: [],
    });
    const mine = listDocuments(db, {}, pm);
    expect(
      mine.ok && mine.documents.map((document) => document.doc_id),
    ).toEqual(["pm-doc"]);
    expect(listDocuments(db, { limit: 101 }, pm)).toMatchObject({
      ok: false,
      code: "bad_query",
    });
  });
});

describe("document soft delete", () => {
  it("hides deleted documents while retaining versions and an audit trail", async () => {
    const { q, db, bus } = await world();
    await createDocument(q, bus, {
      viewer: boss,
      req: { kind: "markdown", title: "Delete me", body_text: "keep history" },
      nowMs: NOW,
      newId: () => "doc-delete",
    });
    const deleted = await deleteDocument(q, bus, {
      docId: "doc-delete",
      viewer: boss,
      nowMs: NOW + 1,
    });
    if (!deleted.ok) throw new Error(`${deleted.code}: ${deleted.reason}`);
    expect(deleted).toMatchObject({
      ok: true,
      document: { deleted_at: NOW + 1 },
    });
    expect(getDocument(db, "doc-delete", boss)).toMatchObject({
      ok: false,
      code: "document_not_found",
    });
    expect(listDocuments(db, {}, boss)).toMatchObject({
      ok: true,
      documents: [],
    });
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS count FROM document_versions WHERE doc_id = ?",
        )
        .get("doc-delete"),
    ).toEqual({
      count: 1,
    });
    expect(bus.published.at(-1)?.event).toEqual({
      kind: "DocumentChanged",
      docId: "doc-delete",
      op: "deleted",
    });
  });
});

describe("document access audit read view", () => {
  /**
   * 直接往审计表插一行访问留痕，形状逐字对齐 http/documents.ts 的 auditDocumentAccess：
   * payload.kind 是【小写下划线】的 `document_accessed`（不是联合里那枚 Pascal 名），
   * actor_id 是角色 id。测试自己写一套形态 ⇒ 读视图会对生产侧的真实形态失明。
   */
  function seedAccess(
    db: DatabaseSync,
    docId: string,
    op: string,
    actorId = "ceo",
    createdAt = NOW,
  ): number {
    const info = db
      .prepare(
        "INSERT INTO events (task_id, actor_type, actor_id, action, target, payload, created_at)" +
          " VALUES (NULL, 'human', ?, 'state_change', ?, ?, ?)",
      )
      .run(
        actorId,
        docId,
        JSON.stringify({
          kind: "document_accessed",
          op,
          doc_id: docId,
          group_id: null,
        }),
        createdAt,
      );
    return Number(info.lastInsertRowid);
  }

  it("reads back opens and exports newest-first with the actor and op", async () => {
    const { q, db, bus } = await world();
    await createDocument(q, bus, {
      viewer: boss,
      req: { kind: "markdown", title: "Accessed", body_text: "one" },
      nowMs: NOW,
      newId: () => "doc-access",
    });
    // 打开会留痕、导出会留痕，而「谁看过这份访问记录」不会（listAccessRoute 纯读）。
    const opened = seedAccess(db, "doc-access", "opened", "ceo", NOW + 1);
    const exported = seedAccess(db, "doc-access", "exported", "pm-1", NOW + 2);
    // 同一份文档的【非访问】审计行（建文档那行 document_changed）必须被 kind 过滤掉。
    const auditRows = db
      .prepare("SELECT COUNT(*) AS count FROM events WHERE target = ?")
      .get("doc-access") as { count: number };
    const result = listDocumentAccess(db, "doc-access", boss);
    if (!result.ok) throw new Error(`${result.code}: ${result.reason}`);
    expect(result.accesses).toEqual([
      {
        event_id: exported,
        actor_type: "human",
        actor_id: "pm-1",
        op: "exported",
        created_at: NOW + 2,
      },
      {
        event_id: opened,
        actor_type: "human",
        actor_id: "ceo",
        op: "opened",
        created_at: NOW + 1,
      },
    ]);
    // 反「表本来就是空的」哨兵：审计表里这一份文档有 3 行，读视图只认其中 2 行。
    expect(auditRows.count).toBe(3);
    // 承重对照：这一格确实是「倒序」而不是「恰好插了两行」。
    expect(result.accesses.map((row) => row.event_id)).not.toEqual([
      opened,
      exported,
    ]);
  });

  it("keeps another document's access rows out of the list", async () => {
    const { q, db, bus } = await world();
    for (const id of ["doc-a", "doc-b"]) {
      await createDocument(q, bus, {
        viewer: boss,
        req: { kind: "markdown", title: `Doc ${id}`, body_text: "x" },
        nowMs: NOW,
        newId: () => id,
      });
    }
    seedAccess(db, "doc-a", "opened");
    seedAccess(db, "doc-b", "exported");
    const result = listDocumentAccess(db, "doc-a", boss);
    if (!result.ok) throw new Error(`${result.code}: ${result.reason}`);
    expect(result.accesses.map((row) => row.op)).toEqual(["opened"]);
  });

  it("skips a malformed-payload audit row instead of failing the whole panel", async () => {
    const { q, db, bus } = await world();
    await createDocument(q, bus, {
      viewer: boss,
      req: { kind: "markdown", title: "Dirty", body_text: "one" },
      nowMs: NOW,
      newId: () => "doc-dirty",
    });
    const good = seedAccess(db, "doc-dirty", "opened");
    // 0010 的迁移注释证过：老库里【确实】有 payload 不是合法 JSON 的行，而 append-only
    // 触发器挡住了「洗干净它」。所以这一行必须被跳过，不能整块读视图报错。
    db.prepare(
      "INSERT INTO events (task_id, actor_type, actor_id, action, target, payload, created_at)" +
        " VALUES (NULL, 'human', 'ceo', 'state_change', ?, 'not json at all', ?)",
    ).run("doc-dirty", NOW + 5);
    const result = listDocumentAccess(db, "doc-dirty", boss);
    if (!result.ok) throw new Error(`${result.code}: ${result.reason}`);
    expect(result.accesses.map((row) => row.event_id)).toEqual([good]);
  });

  it("refuses a well-formed audit row whose access shape is broken", async () => {
    const { q, db, bus } = await world();
    await createDocument(q, bus, {
      viewer: boss,
      req: { kind: "markdown", title: "Half-broken", body_text: "one" },
      nowMs: NOW,
      newId: () => "doc-half",
    });
    // 合法 JSON、kind 也对，但少了 op —— 它【命中】WHERE，所以一定会走到 mapper。
    // 与上一发的区别就是 json_valid 那层守卫管不管得到：管不到的这里要抛。
    db.prepare(
      "INSERT INTO events (task_id, actor_type, actor_id, action, target, payload, created_at)" +
        " VALUES (NULL, 'human', 'ceo', 'state_change', ?, ?, ?)",
    ).run("doc-half", JSON.stringify({ kind: "document_accessed" }), NOW + 1);
    expect(() => listDocumentAccess(db, "doc-half", boss)).toThrow(
      /拒当合法视图/u,
    );
  });

  it("caps the list at the newest hundred rows", async () => {
    const { q, db, bus } = await world();
    await createDocument(q, bus, {
      viewer: boss,
      req: { kind: "markdown", title: "Busy", body_text: "one" },
      nowMs: NOW,
      newId: () => "doc-busy",
    });
    const newest = seedAccess(db, "doc-busy", "opened", "ceo", NOW + 1);
    for (let i = 0; i < 120; i += 1) {
      seedAccess(db, "doc-busy", "opened", "ceo", NOW + 2 + i);
    }
    const result = listDocumentAccess(db, "doc-busy", boss);
    if (!result.ok) throw new Error(`${result.code}: ${result.reason}`);
    expect(result.accesses).toHaveLength(100);
    // 截的是【旧的】那一头：留下的第一行必须是最新的一行。
    expect(result.accesses[0]?.event_id).toBe(newest + 120);
    expect(result.accesses.at(-1)?.event_id).toBe(newest + 21);
  });

  it("returns not_found instead of access rows for an invisible document", async () => {
    const { q, db, bus } = await world();
    await createDocument(q, bus, {
      viewer: pm,
      req: { kind: "doc", title: "Private access", body_text: "secret" },
      nowMs: NOW,
      newId: () => "doc-private",
    });
    seedAccess(db, "doc-private", "opened");
    expect(listDocumentAccess(db, "doc-private", pm)).toMatchObject({
      ok: true,
      accesses: [{ op: "opened" }],
    });
    expect(listDocumentAccess(db, "doc-private", outsider)).toMatchObject({
      ok: false,
      code: "document_not_found",
    });
    const deleted = await deleteDocument(q, bus, {
      docId: "doc-private",
      viewer: pm,
      nowMs: NOW + 1,
    });
    expect(deleted.ok).toBe(true);
    // 软删后审计行还在表里（append-only），但读视图跟着文档一起关门。
    expect(listDocumentAccess(db, "doc-private", pm)).toMatchObject({
      ok: false,
      code: "document_not_found",
    });
  });

  it("returns an empty list for a document nobody has opened", async () => {
    const { q, db, bus } = await world();
    await createDocument(q, bus, {
      viewer: boss,
      req: { kind: "markdown", title: "Pristine", body_text: "one" },
      nowMs: NOW,
      newId: () => "doc-pristine",
    });
    expect(listDocumentAccess(db, "doc-pristine", boss)).toEqual({
      ok: true,
      accesses: [],
    });
  });
});

describe("document write resilience", () => {
  it("keeps committed saves when broadcast fails", async () => {
    const { q, db, bus } = await world();
    await createDocument(q, bus, {
      viewer: boss,
      req: { kind: "markdown", title: "Resilient", body_text: "one" },
      nowMs: NOW,
      newId: () => "doc-resilient",
    });
    bus.fail = true;
    const result = await saveDocument(q, bus, {
      docId: "doc-resilient",
      viewer: boss,
      req: { body_text: "two" },
      nowMs: NOW + 1,
    });
    expect(result).toMatchObject({
      ok: true,
      broadcastError: "bus unavailable",
    });
    expect(getDocument(db, "doc-resilient", boss)).toMatchObject({
      ok: true,
      document: { body_text: "two" },
    });
  });

  it("maps document errors to stable status categories", () => {
    expect(documentServiceStatus("document_not_found")).toBe(404);
    expect(documentServiceStatus("version_not_found")).toBe(404);
    expect(documentServiceStatus("task_not_found")).toBe(404);
    expect(documentServiceStatus("not_authorized")).toBe(403);
    expect(documentServiceStatus("version_conflict")).toBe(409);
    expect(documentServiceStatus("bad_body")).toBe(422);
    expect(documentServiceStatus("not_writable")).toBe(500);
  });
});
