/**
 * 审查决定观测 e2e：ReviewDecided 的 UI 消费端（round436）。
 *
 * ── 为什么用「测试进程注入」而不是跑一次真消费 ────────────────────────
 * 与 executor-observe.spec.ts / budget-pause-observe.spec.ts 同构：ReviewDecided 的
 * 生产者（engine/dispatch.ts 审查门由 agent 出结论时发一条）已被 dispatch 单测钉死；
 * 本轮唯一开放的消费端问题在 web 侧 —— SSE 帧到达后 group.js 到底弹不弹「审查
 * 通过/驳回」。这里用生产者侧的现成成品（appendAudit + publishPersisted，与
 * dispatch.ts 那段的落法同形）把事件推进总线，hub 的 /api/events 端点照常把它
 * 送达浏览器 —— 端到端的只有群角色 UI 消费端这一段，其余都是真装备。
 *
 * 与 executor-observe 的差异：ReviewDecided 的审计 action 也是 review_decision
 * （recorder.ts 的 KIND_TO_ACTION 映射），target 回落 gate（recorder.targetOf
 * 对 ReviewDecided 返回 e.gate）—— 注入形状照生产端逐字对齐（dispatch.ts 的
 * appendAudit 用 actorId=task.role、target=gateId、payload={...evt, note}；
 * 线上 SSE 形状不吃 note，这里注入线上形状 { kind, taskId, gate, decision }）。
 * 消费端只有 handleSseFrame 那行 kind 比较分派（reviewDecidedToast）；它不在
 * snapshotEventKinds 里 —— 审查决定没有可刷新的快照增量（任务状态不变），
 * 挂着只会空刷新（同 BudgetPaused 一格）。
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import {
  connect,
  createServer as createTcpServer,
  type Socket,
  type Server as TcpServer,
} from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { requireScopeDb } from "../../packages/hub/src/checkpoint/tx-scope.js";
import { migrate } from "../../packages/hub/src/db/migrate.js";
import { WriteQueue } from "../../packages/hub/src/db/write-queue.js";
import {
  type DomainEvent,
  InMemoryEventBus,
} from "../../packages/hub/src/events/bus.js";
import { appendAudit } from "../../packages/hub/src/events/recorder.js";
import { buildHubDeps } from "../../packages/hub/src/http/real-deps.js";
import {
  type HubServer,
  serveHub,
} from "../../packages/hub/src/http/server.js";
import { hireMember } from "../../packages/hub/src/members/service.js";
import { DRIVER_OFF } from "../../packages/hub/test/fixtures/driver-state.js";

const ROOT = resolve(process.cwd());
const TOKEN = "review-decided-e2e-token";
const MEMBER_ID = "review-pm";
const MEMBER_NAME = "审查产品经理";
let webPort = 0;
const WEB_AGENT_PRELOAD = `data:text/javascript,${encodeURIComponent(`
  import http from "node:http";
  import net from "node:net";
  class IsolatedLoopbackAgent extends http.Agent {
    createConnection(options) {
      const socket = net.createConnection({
        ...options,
        ...(options.host === "127.0.0.1" ? { localAddress: "127.0.0.2" } : {}),
      });
      return socket;
    }
  }
  http.globalAgent = new IsolatedLoopbackAgent({
    keepAlive: true,
    maxSockets: 16,
  });
`)}`;
let directory = "";
let queue: WriteQueue | null = null;
let bus: InMemoryEventBus | null = null;
let hub: HubServer | null = null;
let web: ChildProcess | null = null;
let webRelay: TcpServer | null = null;
let webOrigin = "";
const relaySockets = new Set<Socket>();

async function availablePort() {
  const probe = createTcpServer();
  await new Promise<void>((resolveListen, rejectListen) => {
    probe.once("error", rejectListen);
    probe.listen(0, "127.0.0.1", () => resolveListen());
  });
  const address = probe.address();
  if (address === null || typeof address === "string") {
    throw new Error("临时 TCP 探针未分配端口");
  }
  const port = address.port;
  await new Promise<void>((resolveClose) => probe.close(() => resolveClose()));
  return port;
}

/** 与 dispatch.ts 越门发事件的落法同形：写 review_decision 审计行 → 拿 id → 推总线。 */
async function injectReviewDecided(
  event: Extract<DomainEvent, { kind: "ReviewDecided" }>,
): Promise<void> {
  if (queue === null || bus === null) throw new Error("hub 未就绪");
  const seq = await queue.node(() => {
    const db = requireScopeDb("review-decided.inject");
    // task_id 这一格传 null（同 executor/budget 两个先例）：events.task_id
    // REFERENCES tasks(id)，e2e 没有真实任务；事件 payload 里的 taskId 照常随
    // 总线到达浏览器（toast 消费它）。target 传 gate（同 dispatch.ts 用 targetOf）。
    return appendAudit(db, {
      taskId: null,
      actorType: "agent",
      actorId: "reviewer",
      action: "review_decision",
      target: event.gate,
      payload: { ...event },
    });
  });
  bus.publishPersisted(event, seq);
}

test.beforeAll(async () => {
  webPort = await availablePort();
  directory = mkdtempSync(join(tmpdir(), "opc-review-decided-"));
  queue = new WriteQueue(join(directory, "hub.db"));
  migrate(queue.writeConnection());
  const hired = await hireMember(queue, {
    req: {
      name: MEMBER_NAME,
      role_id: "product_director",
      model_tier: "execution",
      persona: {
        style: "结论先行",
        values: ["用户价值"],
        honesty: "不确定就说明",
      },
      skills: [],
      executors: [
        {
          seq: 1,
          kind: "pure-model",
          config: { kind: "pure-model" },
          enabled: true,
        },
      ],
      tone: "direct",
      seat_group_ids: [],
    },
    nowMs: Date.now(),
    newId: () => MEMBER_ID,
  });
  expect(hired.ok).toBe(true);
  if (hired.ok === false) throw new Error("hireMember 应成功");
  bus = new InMemoryEventBus();
  // 同 executor-observe：对齐总线与 events.id（hireMember 只落库不广播），
  // 补发一帧合法的 MemberHired 让首连 cursor 能吃到 seq=1 的帧而不错失后续。
  bus.publishPersisted(
    {
      kind: "MemberHired",
      memberId: MEMBER_ID,
      groupId: null,
      roleId: "product_director",
    },
    hired.auditSeq,
  );
  const deps = buildHubDeps({
    queue,
    bus,
    token: TOKEN,
    now: () => Date.now(),
    driverState: () => DRIVER_OFF,
    callModel: async () => ({ text: "观测用，不需要决策" }),
  });
  hub = await serveHub(deps, { port: 0 });
  web = spawn(
    process.execPath,
    ["--import", WEB_AGENT_PRELOAD, "packages/web/dist/dev-server.js"],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        ORG_TOKEN: TOKEN,
        HUB_PORT: String(hub.port),
        WEB_PORT: String(webPort),
      },
      stdio: "pipe",
    },
  );
  await expect
    .poll(async () => {
      try {
        const response = await fetch(`http://127.0.0.1:${webPort}/`);
        return response.ok;
      } catch {
        return false;
      }
    })
    .toBe(true);
  webRelay = createTcpServer((client) => {
    const upstream = connect({
      port: webPort,
      host: "127.0.0.1",
      localAddress: "127.0.0.2",
    });
    relaySockets.add(client);
    relaySockets.add(upstream);
    const close = () => {
      client.destroy();
      upstream.destroy();
    };
    client.on("error", close);
    upstream.on("error", close);
    client.on("close", () => {
      relaySockets.delete(client);
      upstream.destroy();
    });
    upstream.on("close", () => {
      relaySockets.delete(upstream);
      client.destroy();
    });
    client.pipe(upstream);
    upstream.pipe(client);
  });
  await new Promise<void>((resolveListen, rejectListen) => {
    if (webRelay === null) return rejectListen(new Error("TCP relay 未创建"));
    webRelay.once("error", rejectListen);
    webRelay.listen(0, "::1", () => {
      const address = webRelay?.address();
      if (
        address === null ||
        address === undefined ||
        typeof address === "string"
      )
        return rejectListen(new Error("TCP relay 未分配端口"));
      webOrigin = `http://[::1]:${address.port}`;
      resolveListen();
    });
  });
});

test.afterAll(async () => {
  for (const socket of relaySockets) socket.destroy();
  if (webRelay !== null)
    await new Promise<void>((resolveClose) =>
      webRelay?.close(() => resolveClose()),
    );
  if (web !== null) {
    web.kill();
    await new Promise<void>((resolveExit) => {
      if (web === null || web.exitCode !== null) return resolveExit();
      web.once("exit", () => resolveExit());
    });
  }
  if (hub !== null) await hub.close();
  if (queue !== null) await queue.close();
  if (directory !== "") rmSync(directory, { recursive: true, force: true });
});

test("审查决定观测：ReviewDecided 在 toast 里说出任务与门，pass/reject 各一", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  await page.goto(`${webOrigin}/`);
  await expect(page.locator("#createButton")).toBeVisible();
  await expect(page.locator("#connectionText")).toHaveText("实时同步");
  await expect.poll(() => bus?.subscribers() ?? 0).toBeGreaterThanOrEqual(1);

  // ① pass：任务短 id + 「审查通过」 + 门 id + 对勾图标（非 error）。
  await injectReviewDecided({
    kind: "ReviewDecided",
    taskId: "task-pass-nine",
    gate: "in_review:producer->reviewer",
    decision: "pass",
  });
  const passToast = page.locator("#toastRegion .toast", {
    hasText: "审查通过",
  });
  await expect(passToast).toHaveCount(1);
  await expect(passToast).toHaveText(
    /任务 task-pas · 审查通过 in_review:producer->reviewer/u,
  );
  await expect(passToast).not.toHaveClass(/error/u);
  await expect(passToast.locator("svg.icon")).toHaveCount(1);

  // ② reject：任务短 id + 「审查驳回」 + 门 id + 红色 error 样式。
  await injectReviewDecided({
    kind: "ReviewDecided",
    taskId: "task-reject-one",
    gate: "in_review:producer2->reviewer2",
    decision: "reject",
  });
  const rejectToast = page.locator("#toastRegion .toast", {
    hasText: "审查驳回",
  });
  await expect(rejectToast).toHaveCount(1);
  await expect(rejectToast).toHaveText(
    /任务 task-rej · 审查驳回 in_review:producer2->reviewer2/u,
  );
  await expect(rejectToast).toHaveClass(/error/u);
  await expect(rejectToast.locator("svg.icon")).toHaveCount(1);

  expect(pageErrors, "页面运行时错误：" + pageErrors.join(" | ")).toEqual([]);
  expect(
    consoleErrors.filter((t) => !t.includes("Experimental")),
    "控制台错误：" + consoleErrors.join(" | "),
  ).toEqual([]);
});
