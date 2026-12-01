/**
 * 全局搜索「任务」命中的落点 e2e：0118（补 0117 §7 登记的那一面）。
 *
 * ── 治的是什么病 ────────────────────────────────────────────────────
 * openSearchHit 的 task 支是 `location.href = "/"`：命中行明明带着 tasks.id，
 * 落点把它整枚丢掉跳到 "/" —— 而 "/" 就是 group.html 自身，按钮对用户的承诺是
 * 「带你去看这条任务」，实际做的是「刷新当前页」。同形状在文档抽屉那一格已由 0117
 * 修掉（读口 GET /api/v1/tasks/:id + 回放页 ?id= 深链）；搜索下拉是七面共用一个
 * openSearchHit，当时登记为待办：钥匙已有，缺的是这一面的判据。本篇补的就是判据。
 *
 * ── 每根线各由哪一发动起来（剪掉哪一行必须看见哪一条红）────────────
 * ① 搜到 task 命中并真点一次 ⇒ 地址恰为 #/admin/replay?id=<TASK_ID>（? 与 = 原样，
 *    整段 encodeURIComponent 会写成 %3F/%3D，控制室解析出一个不存在的页名而地址
 *    看着仍像回事），且回放页选中的是这条任务而不是 DESC 列表第一条（诱饵在前 ⇒
 *    「query 没接到」会落在诱饵上，判据承重）。剪掉 setRoute 那行 ⇒ 屏幕原地不动。
 * ② 同一次搜索里点【诱饵】那一行 ⇒ 选中换成诱饵。这一发钉的是「id 逐击携带」：
 *    把 task 支硬编码成常量 TASK_ID，① 照样全绿，只有这里分辨得出来。
 * ③ 同一个查询串在 backlog_items 里再命中一条，点它 ⇒ 落 #/backlog/<id> 而不是
 *    回放页（列表行真出现）。这一发是【面判别】：把七条分支折叠成「不分面一律去
 *    回放」，①② 全绿，只有这里红。backlog 面走 LIKE 而不是 FTS 分词，中文标题
 *    在两条路上都真命中（fts5 默认分词器对连续 CJK 整段当一个 token，含子串查询
 *    会假阴 —— message/document 面因此不能用中文令牌做判别）。
 * ④ 负对照：task 徽标行的副行渲染的就是命中携带的【标题】（TASK_SQL 的 title/
 *    snippet 列）—— 0117 当时以为搜索面还要补一发读口才能把裸 id 变标题，实测
 *    【不需要】：搜索行的 id 与标题同排携带，缺的从来只有落点。这一发为「搜索行
 *    显示标题」作证，防的是将来有人把渲染改回 `small(text: hit.id)`。
 *
 * ── 一根线【没有】臂量过，写在这里而不是蒙混 ───────────────────────
 * · task 支里 closeMenus() 收下拉：onclick 里本来就调一次，点行之后下拉已关 ⇒
 *   分支内再调与不调不可观测（要让它可观测得先让 openSearchHit 独立于行点击）。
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
import { migrate } from "../../packages/hub/src/db/migrate.js";
import { WriteQueue } from "../../packages/hub/src/db/write-queue.js";
import { InMemoryEventBus } from "../../packages/hub/src/events/bus.js";
import {
  buildHubDeps,
  insertTask,
} from "../../packages/hub/src/http/real-deps.js";
import {
  type HubServer,
  serveHub,
} from "../../packages/hub/src/http/server.js";
import { DRIVER_OFF } from "../../packages/hub/test/fixtures/driver-state.js";

const ROOT = resolve(process.cwd());
const TOKEN = "search-task-e2e-token";
/** 三条行共用同一个查询令牌（一次搜索同时命中 task×2 + backlog×1）。 */
const TOKEN_TEXT = "令牌零一八";
const TASK_ID = "0118-search-task";
const TASK_TITLE = `${TOKEN_TEXT}·任务主证`;
/** DESC 列表里排第一的诱饵：② 的落点、① 的「没吃到 query」探测器。 */
const DECOY_ID = "0118-search-decoy";
const DECOY_TITLE = `${TOKEN_TEXT}·诱饵任务`;
/** backlog 同名标题：task 面与 backlog 面共享令牌的唯一来源（群/成员标题刻意避开）。 */
const BACKLOG_TITLE = `${TOKEN_TEXT}·待办对照`;
const NOW = 1_780_000_500_000;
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
let webPort = 0;
let directory = "";
let queue: WriteQueue | null = null;
let hub: HubServer | null = null;
let web: ChildProcess | null = null;
let webRelay: TcpServer | null = null;
let webOrigin = "";
let backlogId = "";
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

test.beforeAll(async () => {
  webPort = await availablePort();
  directory = mkdtempSync(join(tmpdir(), "opc-search-task-"));
  queue = new WriteQueue(join(directory, "hub.db"));
  migrate(queue.writeConnection());
  // 两条任务走真 insertTask（与 0117 同因：外键与读口都得认得这两行）；
  // 诱饵 created_at 严格更晚 ⇒ GET /tasks 的 DESC 列表把它顶在第一位。
  await insertTask(queue, {
    id: TASK_ID,
    title: TASK_TITLE,
    assignedRole: "director",
    nowMs: NOW,
  });
  await insertTask(queue, {
    id: DECOY_ID,
    title: DECOY_TITLE,
    assignedRole: "director",
    nowMs: NOW + 1000,
  });
  const deps = buildHubDeps({
    queue,
    bus: new InMemoryEventBus(),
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
  // 同名待办走真 POST（search 的 backlog 面走 LIKE，中文标题必命中）。
  const created = await fetch(`${webOrigin}/api/v1/backlog`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: BACKLOG_TITLE,
      detail: "只做面判别的对照行。",
    }),
  });
  expect(created.status, "建待办应 201").toBe(201);
  const body = (await created.json()) as { item?: { id?: string } };
  backlogId = body.item?.id ?? "";
  expect(backlogId).not.toBe("");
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

test("搜索任务命中：徽标行带标题 + 点击落回放页选中这一条 + 换行换 id + 待办面落点仍是待办", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });

  await page.goto(`${webOrigin}/`, { waitUntil: "load" });
  await expect(page.locator("#connectionText")).toHaveText("实时同步");
  const backlogRowInList = page
    .locator("#listPane .doc-list-item")
    .filter({ hasText: BACKLOG_TITLE });
  // 前提：boot 的 GET /backlog 已把这条待办带进 state.backlog（行由 paintBacklogRows
  // 画）。⚠ 只验【可见】不点行 —— selectBacklog 不写 hash（实测点完 hash 仍是
  // #/backlog），而 ③ 要的 selected 类是 state.selectedBacklog 的物证：这里先点一下
  // 就把 ③ 的那发预喂绿了。反「已在原地」靠【离开待办栏】：route 与 hash 都不在
  // #/backlog/<id> 上，③ 的地址判据必须是落点自己写出来的。
  await page.locator('.nav-item[data-nav="backlog"]').click();
  await expect(backlogRowInList).toBeVisible();
  await page.locator('.nav-item[data-nav="documents"]').click();
  await expect.poll(() => new URL(page.url()).hash).toBe("#/documents");

  const searched = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v1/search" && response.ok(),
    { timeout: 20_000 },
  );
  await page.locator("#globalSearch").fill(TOKEN_TEXT);
  const hits = (await (await searched).json()) as {
    hits: { face: string; id: string; title: string }[];
  };
  // 服务端这一面真有数据（否则下面绿的是「压根没有任务命中」）。
  expect(
    hits.hits.some(
      (hit) =>
        hit.face === "task" && hit.id === TASK_ID && hit.title === TASK_TITLE,
    ),
  ).toBe(true);

  const taskRow = page.locator(
    `.search-result[data-face="task"][data-id="${TASK_ID}"]`,
  );
  const decoyRow = page.locator(
    `.search-result[data-face="task"][data-id="${DECOY_ID}"]`,
  );
  await expect(taskRow).toBeVisible();
  await expect(decoyRow).toBeVisible();
  await expect(taskRow.locator(".search-face")).toHaveText("任务");
  // ④ 负对照：副行渲染的是携带的标题，不是裸 id（该行全文不含 id）。
  await expect(taskRow).toContainText(TASK_TITLE);
  await expect(taskRow).not.toContainText(TASK_ID);

  // ── ① 点主证行 ⇒ 未编码深链 + 选中这条而非诱饵 ──────────────────
  await taskRow.click();
  await expect
    .poll(() => new URL(page.url()).hash)
    .toBe(`#/admin/replay?id=${TASK_ID}`);
  const pick = page.locator("[data-pick]");
  await expect(pick).toHaveCount(1);
  await expect(pick).toHaveValue(TASK_ID);
  await expect(
    page.locator('#listPane .doc-list-item[aria-current="page"]'),
  ).toContainText("回放");

  // ── ② 换点诱饵行 ⇒ 携带的 id 必须跟着换（防硬编码落点）──────────
  // ② 与 ③ 的 fill 前先清空：内容不变时 Playwright 会跳过写入，而 debounce 只在
  // globalSearch 被调用时才排 —— 不跳步的写法会让 waitForResponse 干等。等待一律
  // 挂在触发动作【之前】（同文件首发的姿势）。
  await page.locator("#globalSearch").fill("");
  const searchedAgain = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v1/search" && response.ok(),
    { timeout: 20_000 },
  );
  await page.locator("#globalSearch").fill(TOKEN_TEXT);
  await searchedAgain;
  await expect(decoyRow).toBeVisible();
  await decoyRow.click();
  await expect
    .poll(() => new URL(page.url()).hash)
    .toBe(`#/admin/replay?id=${DECOY_ID}`);
  await expect(pick).toHaveValue(DECOY_ID);

  // ── ③ 同令牌命中待办面 ⇒ 落点按面走，不许折叠成回放 ─────────────
  await page.locator("#globalSearch").fill("");
  await page.locator("#globalSearch").fill(TOKEN_TEXT);
  const searchedThird = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v1/search" && response.ok(),
    { timeout: 20_000 },
  );
  await searchedThird;
  const backlogRow = page.locator(
    `.search-result[data-face="backlog"][data-id="${backlogId}"]`,
  );
  await expect(backlogRow).toBeVisible();
  await backlogRow.click();
  await expect
    .poll(() => new URL(page.url()).hash)
    .toBe(`#/backlog/${encodeURIComponent(backlogId)}`);
  // 落点不只是地址换了：待办栏真画出了这条、而且它是选中行（state.selectedBacklog
  // 吃到 id 的物证 —— 只在 route=backlog 时 renderList 才走 paintBacklogRows）。
  await expect(backlogRowInList).toHaveClass(/selected/u);

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
