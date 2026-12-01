/**
 * 执行观测 e2e：ExecutorRunFinished 的 UI 消费端（T10/T11 那格）。
 *
 * ── 为什么用「测试进程注入」而不是跑一次真执行 ────────────────────────
 * run.ts 的广播路径（broadcastAttempt）已经被 run.test.ts 钉死：写一行
 * harness_call 审计（events 表，target=裸 executionId）→ 拿 events.id →
 * publishPersisted 推总线。本 spec 若再跑真执行器（pure-model 会真调
 * callModel），就只是在重复那条单测；而消费端唯一的开放问题在 web 侧：
 * SSE 帧到达后 group.js 到底弹不弹「干完一票」。所以这里用生产者侧的
 * 现成成品（appendAudit + publishPersisted，与 run.ts:153-165 逐字同形）
 * 把事件推进总线，hub 的 /api/events 端点照常把它送达浏览器 —— 端到端的
 * 只有群角色 UI 消费端这一段，其余都是真装备。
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
const TOKEN = "executor-observe-e2e-token";
const MEMBER_ID = "observe-pm";
const MEMBER_NAME = "观测产品经理";
let webPort = 0;
// 同 group-workbench：透明 TCP 中继让浏览器走 IPv6 回环，代理上游绑另一回环地址。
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

/** 与 run.ts broadcastAttempt 同形的注入：写 harness_call 行 → 拿 id → 推总线。 */
async function injectFinished(
  event: Extract<DomainEvent, { kind: "ExecutorRunFinished" }>,
): Promise<void> {
  if (queue === null || bus === null) throw new Error("hub 未就绪");
  const seq = await queue.node(() => {
    const db = requireScopeDb("executor-observe.inject");
    // task_id 这一格传 null：events.task_id REFERENCES tasks(id)，e2e 没有真实任务；
    // 该列可为空，run.ts 在任务存在时传真 id，此处只钉「事件能进总线+能到浏览器」。
    return appendAudit(db, {
      taskId: null,
      actorType: "system",
      actorId: "executors",
      action: "harness_call",
      target: event.executionId,
      payload: { ...event },
    });
  });
  bus.publishPersisted(event, seq);
}

test.beforeAll(async () => {
  webPort = await availablePort();
  directory = mkdtempSync(join(tmpdir(), "opc-executor-observe-"));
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
  // 对齐总线与 events.id：hireMember 只落库不广播（成员服务不碰总线是产品事实），
  // 于是库 id 已到 1、总线 latestSeq=0。若不带这一发，页面首连 cursor=0 后第一条
  // 到达的 SSE 帧（seq=2）会被 gap 判据当成「空了一格」直接 markStale() 吞掉，
  // toast 分支走不到。补发的这一帧用 MemberHired 的真实形状 —— 它是合法 DomainEvent、
  // 在浏览器快照白名单里（触发一次无害的 refetch），语义上也确实「hire 先于执行」。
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

/**
 * 三条断言共用一条流程：页面就位 → 注入事件 → 等 toast。
 * ok 与 memberHint 两条轴各走一格：成员名 + 头像、失败样式、系统兜底。
 */
test("执行观测：ExecutorRunFinished 在 toast 里落到成员身上", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  await page.goto(`${webOrigin}/`);
  // coreLoaded 之后 #createButton 才渲染，#connectionText 变“实时同步”说明 SSE 已接上。
  await expect(page.locator("#createButton")).toBeVisible();
  await expect(page.locator("#connectionText")).toHaveText("实时同步");
  // hub 侧确实有一条 SSE 订阅（浏览器经 relay→dev-server→hub 建立起的那条）。
  await expect.poll(() => bus?.subscribers() ?? 0).toBeGreaterThanOrEqual(1);

  // ① 成功 + 已知成员：成员名 + 干完一票 + 头像图标。
  // 用文案定位（成功文案唯一；失败文案不同，互不干扰）。
  await injectFinished({
    kind: "ExecutorRunFinished",
    executionId: "exec:observe:1",
    memberHint: MEMBER_ID,
    ok: true,
    executorKind: "pure-model",
  });
  const successToast = page.locator("#toastRegion .toast", {
    hasText: `${MEMBER_NAME} 干完一票`,
  });
  await expect(successToast).toHaveCount(1);
  await expect(successToast.locator(".avatar.small")).toHaveCount(1);
  expect(await successToast.locator(".avatar img").count()).toBe(1);
  await expect(successToast).not.toHaveClass(/error/u);

  // ② 失败 + 未知成员 id：退成系统级文案 + 红样式（提示位，不问责）。
  await injectFinished({
    kind: "ExecutorRunFinished",
    executionId: "exec:observe:2",
    memberHint: "ghost-member",
    ok: false,
    executorKind: "pure-model",
  });
  const failToast = page.locator("#toastRegion .toast", {
    hasText: "ghost-member 这票没干成",
  });
  await expect(failToast).toHaveCount(1);
  await expect(failToast).toHaveClass(/error/u);
  // ② 的图标是 check/close 而不是头像：成员未知时提示位没有可挂的像。
  await expect(failToast.locator(".avatar")).toHaveCount(0);

  expect(pageErrors, "页面运行时错误：" + pageErrors.join(" | ")).toEqual([]);
  expect(
    consoleErrors.filter((t) => !t.includes("Experimental")),
    "控制台错误：" + consoleErrors.join(" | "),
  ).toEqual([]);
});
