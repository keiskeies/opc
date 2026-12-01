/**
 * `GET /api/v1/tasks/:id` 对外开放的那一面（0117）。
 *
 * 这一格的由来：文档抽屉要把 `documents.task_id` 显示成任务标题，而工作台前端走
 * `/api/v1` 前缀（dev 代理对该前缀【原样透传】），够不着旧控制室用的 legacy
 * `GET /tasks/:id`。所以这里补一条 v1 读口 —— 补的是【同一份读法的第二个门面】，
 * 不是第二套口径：出参见下面第一发对 `taskViewSchema` 的逐字段断言。
 *
 * 三发各钉一根线：
 * ① 真任务 ⇒ 200 + 对外字段。承重的是【标题与状态真的从库里读出来】，
 *    不是「路由能命中」—— 命中而回空对象也照样 200。
 * ② 幽灵 id ⇒ 404 且 code=task_not_found。这一发钉的是【v1 的错误形状】：
 *    legacy 那门面回的是英文 `{"error":"task not found"}`、没有 code，
 *    而 v1 面每一条 404 都带 code（documents/groups/members 皆然）。
 *    把 legacy 的 body 原样搬过来会让这一发红，而那正是想要的差别。
 * ③ 空 id（`/api/v1/tasks/`）⇒ 不许命中这一条。路径匹配器把空段视为畸形，
 *    若哪天有人给模板加个「空段也算参数」的宽写，这里会先响。
 */
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { taskViewSchema } from "@opc/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { migrate } from "../../src/db/migrate.js";
import { WriteQueue } from "../../src/db/write-queue.js";
import { InMemoryEventBus } from "../../src/events/bus.js";
import {
  type HubDeps,
  type HubRequest,
  handleRequest,
} from "../../src/http/app.js";
import { signedHeaders } from "../../src/http/auth.js";
import { LOOPBACK_HOST } from "../../src/http/bind.js";
import { buildHubDeps, insertTask } from "../../src/http/real-deps.js";
import { DRIVER_OFF } from "../fixtures/driver-state.js";
import { fixtureTmp } from "../fixtures/fixture-dir.js";

const TMP = fixtureTmp("tasks-route", import.meta.url);
mkdirSync(TMP, { recursive: true });
const NOW = Date.UTC(2026, 10, 30);
const TOKEN = "tasks-route-token";
const TASK_ID = "task-route-1";
const TASK_TITLE = "抽屉标题解析验收任务";
const queues: WriteQueue[] = [];
let fileSeq = 0;

async function world(): Promise<{ deps: HubDeps; db: DatabaseSync }> {
  const q = new WriteQueue(
    join(TMP, "tk-" + process.pid + "-" + ++fileSeq + ".db"),
  );
  queues.push(q);
  const db = q.writeConnection();
  migrate(db);
  return {
    deps: buildHubDeps({
      queue: q,
      bus: new InMemoryEventBus(),
      token: TOKEN,
      now: () => NOW,
      driverState: () => DRIVER_OFF,
    }),
    db,
  };
}

function request(method: string, path: string): HubRequest {
  return {
    method,
    path,
    target: path,
    query: {},
    headers: signedHeaders(TOKEN, { method, target: path, body: "", now: NOW }),
    body: "",
    peer: LOOPBACK_HOST,
  };
}

afterAll(async () => {
  for (const q of queues) {
    await q.close();
  }
  rmSync(TMP, { recursive: true, force: true });
});

describe("GET /api/v1/tasks/:id", () => {
  it("真任务 ⇒ 200，出参是 taskViewSchema 认得的对外字段", async () => {
    const { deps, db } = await world();
    const queue = queues[queues.length - 1];
    if (queue === undefined) throw new Error("WriteQueue 未建立");
    await insertTask(queue, {
      id: TASK_ID,
      title: TASK_TITLE,
      assignedRole: "product_director",
      nowMs: NOW,
    });
    const response = await handleRequest(
      deps,
      request("GET", "/api/v1/tasks/" + TASK_ID),
    );
    expect(response.status, "真任务应 200").toBe(200);
    const body = response.body as { task?: Record<string, unknown> };
    expect(body.task?.["id"], "应回这一条任务").toBe(TASK_ID);
    expect(body.task?.["title"], "抽屉要的就是这一格").toBe(TASK_TITLE);
    expect(body.task?.["status"]).toBe("CHARTER_PENDING");
    // 对外形状与 legacy 门面同一份 schema：这里过的就是 readTasks 那条读法
    // 在出参侧上的同一道闸，两门面若有分歧会在这一发红。
    const parsed = taskViewSchema.safeParse(body.task);
    expect(parsed.success, JSON.stringify(parsed)).toBe(true);
    // 内部列不得随门面泄漏（tasks 表里躺着 state_snapshot 这类字段）。
    expect(db.prepare("SELECT COUNT(*) AS n FROM tasks").get()).toEqual({
      n: 1,
    });
    expect(body.task).not.toHaveProperty("state_snapshot");
    expect(body.task).not.toHaveProperty("graph_checkpoint_id");
  });

  it("幽灵 id ⇒ 404 + code=task_not_found（v1 形状，不是 legacy 的英文裸 error）", async () => {
    const { deps } = await world();
    const response = await handleRequest(
      deps,
      request("GET", "/api/v1/tasks/ghost"),
    );
    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: expect.stringContaining("ghost"),
      code: "task_not_found",
    });
  });

  it("空 id（尾斜杠）⇒ 不命中这一条读口", async () => {
    const { deps } = await world();
    const response = await handleRequest(
      deps,
      request("GET", "/api/v1/tasks/"),
    );
    expect(response.status).toBe(404);
    // 承重的是【哪一种 404】：空段必须在匹配器那一层就判畸形（没命中 ⇒ 路由级
    // "no such route"），而不是命中了读口再拿空串去查库（那会回 task_not_found）。
    // 只断 404 的写法两种都绿，等于没量。
    expect((response.body as { code?: string }).code).not.toBe(
      "task_not_found",
    );
  });
});
