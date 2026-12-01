/**
 * 文档抽屉「关联任务」e2e：0117 那条修复的四根前端线 + 一根 else 支。
 *
 * ── 治的是什么病 ────────────────────────────────────────────────────
 * 旧写法拿 doc.task_id 去 state.backlog 里 find 标题。那一格装的是
 * GET /backlog 的行（主键 backlog_items.id），而 task_id 指向 tasks.id —— 两个命名
 * 空间，真库上恒不命中。于是永远落到 else：显示一串裸 UUID + 一枚「在管理视图查看
 * 任务」按钮，而那枚按钮干的是 location.href="/" —— 目标页就是当前页，真实功能是
 * 刷新。判据与后效记在 0117。
 *
 * ── 这五根线各由哪一发动起来（剪掉哪一行必须看见哪一条红）────────────
 * ① 那一格读出的是【标题】不是裸 id。生产者是被测动作本身：fillTaskLabel 打
 *    GET /api/v1/tasks/:id（本轮新开的读口）。剪掉 fetch ⇒ 永远停在裸 id；剪掉
 *    hub 那个 handler ⇒ 404 走 catch，同样停在裸 id。
 * ② 真点一次按钮 ⇒ 地址是 #/admin/replay?id=<id>，? 与 = 必须是【原样】的。
 *    setRoute 里 query 走的是第三个参数，不是把整段 encodeURIComponent：后者会写成
 *    %3F/%3D，控制室 parseAdminHash 解析出一个不存在的页名，地址看着却仍然像回事。
 *    同一发还要求回放页【选中这条任务】：回放列表按 created_at DESC 排，第二条
 *    （诱饵）在第一位，所以「hinted 没吃到」会落在诱饵上而不是恰好撞上，判据承重。
 * ③ 在地址栏改 hash（用户在文档页手打一条带 query 的管理地址）⇒ 工作台要真的换页。
 *    这一发专打 hashchange 的跨页分支：state.route 还是 documents，剪掉那四行
 *    （换 route、喂 sync、renderList、renderMain）界面就留在编辑器里，[data-pick]
 *    根本不存在。选中的是【诱饵】那条，与 ② 的 replayTask 不同 ⇒ 顺带量到
 *    renderReplay 里 hinted !== replayTask 那一支。
 * ④ 冷启动直接打开同一条地址（把地址复制给别人、下次再开）：boot 把 hash 第三段
 *    拆成【页名 + query】后，query 要原样交回 setRoute 第三个参数。只取页名会把
 *    query 留在 boot 里，而 setRoute 随后用它自己那份空 query 重写地址 —— 屏幕上
 *    写着 replay、选中的却是诱饵。剪掉第三个参数即红。
 * ⑤ 没有 task_id 的文档：那一格仍是「暂无关联任务」且【没有】那枚按钮（三元的
 *    else 支 —— ①②只量到 if 支，不补这一发，「无条件渲染按钮」一路绿）。
 *
 * ── 两根线【没有】臂量过，写在这里而不是蒙混 ─────────────────────────
 * · fillTaskLabel 里 `state.selectedDocument !== doc.doc_id` 那道陈旧写守卫：
 *   openDocument 每次重渲都新建那一格节点，切走后旧节点已脱离文档，迟到的
 *   textContent 写进一个看不见的节点 ⇒ 现有数据流下不可观测，属防御性字节。
 *   判别办法记着：先在同一根线另一侧造一发能红的（例如让节点复用），再谈判据。
 * · hashchange 里 `if (page) adminPage = page` 那一行（中间栏选中态镜像）：
 *   currentAdminPageId 在页名不在控制室名单时退回 adminApi.currentPage()，两条路
 *   都报「回放」⇒ 断言（下面确有）只防回归，不为这一行作证。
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
const TOKEN = "drawer-task-e2e-token";
/** 文档 A 挂着的那条任务：① 的标题、② 的选中项。 */
const TASK_ID = "0117-drawer-task";
const TASK_TITLE = "上线支付模块";
/** 第二条任务：created_at 更晚 ⇒ 在 DESC 列表里排第一，专门接住「hinted 丢了」。 */
const DECOY_ID = "0117-drawer-decoy";
const DECOY_TITLE = "诱饵任务";
/** 空 created_at 差值：让诱饵严格晚于 TASK_ID，别依赖同一毫秒内的插入顺序。 */
const NOW = 1_780_000_000_000;
const DOC_WITH_TASK = "抽屉关联任务稿";
const DOC_WITHOUT_TASK = "抽屉无关联稿";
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
let docId = "";
let plainDocId = "";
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

/** 同源建一份文档（走 web 代理口：token 在 dev-server 上，浏览器直连不到 hub）。 */
async function createDocument(title: string, taskId?: string): Promise<string> {
  const response = await fetch(`${webOrigin}/api/v1/documents`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      kind: "markdown",
      title,
      body_text: "# 关联任务\n\n只验那一格。",
      watermark_profile: "internal",
      ...(taskId === undefined ? {} : { task_id: taskId }),
    }),
  });
  expect(response.status, "建文档应 201").toBe(201);
  const body = (await response.json()) as { document?: { doc_id?: string } };
  const id = body.document?.doc_id ?? "";
  expect(id).not.toBe("");
  return id;
}

test.beforeAll(async () => {
  webPort = await availablePort();
  directory = mkdtempSync(join(tmpdir(), "opc-drawer-task-"));
  queue = new WriteQueue(join(directory, "hub.db"));
  migrate(queue.writeConnection());
  // 两条任务都走真 insertTask（生产端那条 INSERT），而不是自搓 SQL：documents.task_id
  // 上有 REFERENCES tasks(id)，且 documents 服务还会 validateTask 先查后写，两条路都得
  // 认得这两行。诱饵的 created_at 严格更晚 ⇒ GET /tasks 的 DESC 列表把它顶在第一位。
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
  docId = await createDocument(DOC_WITH_TASK, TASK_ID);
  plainDocId = await createDocument(DOC_WITHOUT_TASK);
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

/** 打开文档并展开右侧抽屉（关联区块在抽屉里，抽屉默认是 closed 的）。 */
async function openDrawer(page: import("@playwright/test").Page, id: string) {
  await page.goto(`${webOrigin}/#/documents/${id}`, { waitUntil: "load" });
  await expect(page.locator("#connectionText")).toHaveText("实时同步");
  await page.getByRole("button", { name: "权限与设置" }).click();
  await expect(page.locator("#mainPane")).toHaveClass(/drawer-open/u);
  await expect(page.getByRole("region", { name: "文档关联" })).toBeVisible();
}

test("文档抽屉关联任务：读口出标题 + 按钮写出未编码的 ?id= 并选中那条 + 手打 hash 换页 + 冷启动带 query + 无关联时的 else 支", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });

  // ── ① 那一格读到标题 ────────────────────────────────────────────
  await openDrawer(page, docId);
  const label = page.locator("[data-task-title]");
  await expect(label).toHaveCount(1);
  // data-task-id 钉的是「这一格对应哪条任务」——标题是效果，对应关系是身份。
  await expect(label).toHaveAttribute("data-task-id", TASK_ID);
  // 标题是异步填的：poll 到落定，别用 toBeVisible 那一类不等请求的姿势。
  await expect(label).toHaveText(TASK_TITLE);
  await expect(label).toHaveAttribute("title", TASK_TITLE);

  // ── ② 真点按钮 ⇒ 地址未编码 + 回放选中这一条 ─────────────────────
  await page.getByRole("button", { name: "在管理视图查看任务" }).click();
  // ? 与 = 必须原样：整段 encodeURIComponent 会写成 %3F/%3D，控制室解析出一个
  // 不存在的页名，而地址看着仍然像回事 —— 所以按【完整字面量】比。
  await expect
    .poll(() => new URL(page.url()).hash)
    .toBe(`#/admin/replay?id=${TASK_ID}`);
  const pick = page.locator("[data-pick]");
  await expect(pick).toHaveCount(1);
  // 选中项是这条任务，不是 DESC 列表第一条（那条是诱饵）⇒ hinted 真被吃到。
  await expect(pick).toHaveValue(TASK_ID);
  // 中间栏跟着高亮「回放」。⚠ 这一条只防回归：currentAdminPageId 有 currentPage()
  // 兜底，剪掉 hashchange 里的 adminPage 镜像照样绿 —— 台账里点名，不当臂用。
  await expect(
    page.locator('#listPane .doc-list-item[aria-current="page"]'),
  ).toContainText("回放");

  // ── ③ 回到文档页，手打一条带 query 的管理地址 ⇒ 工作台换页 ─────────
  // 走 hash 驱动那条路（goto 只换 hash ⇒ 同文档导航 + hashchange），正是用户在地址
  // 栏改地址那一刻浏览器做的事。
  await page.goto(`${webOrigin}/#/documents/${docId}`);
  await expect(page.locator("[data-task-title]")).toHaveCount(1);
  await page.evaluate(
    "location.hash = " + JSON.stringify(`#/admin/replay?id=${DECOY_ID}`),
  );
  await expect(pick).toHaveCount(1);
  await expect(pick).toHaveValue(DECOY_ID);

  // ── ④ 冷启动打开同一条地址 ⇒ 页名与 query 都从 hash 里活下来 ───────
  await page.reload({ waitUntil: "load" });
  await expect(page.locator("#connectionText")).toHaveText("实时同步");
  await expect
    .poll(() => new URL(page.url()).hash)
    .toBe(`#/admin/replay?id=${DECOY_ID}`);
  await expect(pick).toHaveValue(DECOY_ID);

  // ── ⑤ 没有 task_id 的文档：那一格回落 + 没有按钮 ──────────────────
  await openDrawer(page, plainDocId);
  await expect(page.locator("[data-task-title]")).toHaveCount(0);
  const relations = page.getByRole("region", { name: "文档关联" });
  await expect(relations).toContainText("暂无关联任务");
  await expect(
    page.getByRole("button", { name: "在管理视图查看任务" }),
  ).toHaveCount(0);

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
