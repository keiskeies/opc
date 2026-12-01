/**
 * 预算暂停观测 e2e：BudgetPaused 的 UI 消费端（round435）。
 *
 * ── 为什么用「测试进程注入」而不是跑一次真消费 ────────────────────────
 * 与 executor-observe.spec.ts 同构：BudgetPaused 的生产者（budget/tracker.ts
 * 越过上限那刻发事件）已被 budget-sync / phase1-gates 单测钉死；本轮唯一开放的
 * 消费端问题在 web 侧 —— SSE 帧到达后 group.js 到底弹不弹「预算已暂停」。
 * 所以这里用生产者侧的现成成品（appendAudit + publishPersisted，与
 * tracker.ts 越过上限那段的落法同形）把事件推进总线，hub 的 /api/events 端点
 * 照常把它送达浏览器 —— 端到端的只有群角色 UI 消费端这一段，其余都是真装备。
 *
 * 与 executor-observe 的差异：BudgetPaused 的审计 action 是 budget_consume
 * （recorder.ts 的 KIND_TO_ACTION 映射），target 回落 taskId（tracker.ts 越限
 * 时把 taskId 写进事件，审计行也落 task_id 列）—— 注入形状照生产端逐字对齐。
 * 消费端只有 handleSseFrame 那行 kind 比较分派（budgetPauseToast）；它不在
 * snapshotEventKinds 里 —— 预算暂停没有可刷新的快照增量，挂着只会空刷新。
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
const TOKEN = "budget-pause-e2e-token";
const MEMBER_ID = "budget-pm";
const MEMBER_NAME = "预算产品经理";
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

/** 与 tracker.ts 越限发事件的落法同形：写 budget_consume 审计行 → 拿 id → 推总线。 */
async function injectBudgetPaused(
  event: Extract<DomainEvent, { kind: "BudgetPaused" }>,
): Promise<void> {
  if (queue === null || bus === null) throw new Error("hub 未就绪");
  const seq = await queue.node(() => {
    const db = requireScopeDb("budget-pause.inject");
    // task_id 这一格传 null（同 executor-observe）：events.task_id REFERENCES tasks(id)，
    // e2e 没有真实任务；事件 payload 里的 taskId 照常随总线到达浏览器（toast 消费它）。
    return appendAudit(db, {
      taskId: null,
      actorType: "agent",
      actorId: "budget-tracker",
      action: "budget_consume",
      target: event.taskId,
      payload: { ...event },
    });
  });
  bus.publishPersisted(event, seq);
}

test.beforeAll(async () => {
  webPort = await availablePort();
  directory = mkdtempSync(join(tmpdir(), "opc-budget-pause-"));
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

test("预算暂停观测：BudgetPaused 在 toast 里说出任务与事件", async ({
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

  // ① 任务 8 位短 id 出现 + 「预算已暂停」文案 + 图标（任务面板 icon，非 error）。
  await injectBudgetPaused({
    kind: "BudgetPaused",
    taskId: "task-budget-over",
    spentUsdCents: 12000,
  });
  const pauseToast = page.locator("#toastRegion .toast", {
    hasText: "预算已暂停",
  });
  await expect(pauseToast).toHaveCount(1);
  await expect(pauseToast).toHaveText(/任务 task-bud · 预算已暂停/u);
  await expect(pauseToast).not.toHaveClass(/error/u);
  await expect(pauseToast.locator("svg.icon")).toHaveCount(1);

  expect(pageErrors, "页面运行时错误：" + pageErrors.join(" | ")).toEqual([]);
  expect(
    consoleErrors.filter((t) => !t.includes("Experimental")),
    "控制台错误：" + consoleErrors.join(" | "),
  ).toEqual([]);
});
