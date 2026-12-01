/**
 * 文档访问记录 e2e：DocumentAccessed 的 UI 消费端 + 读取口不留痕（round437）。
 *
 * ── 这条 spec 证哪五根线 ────────────────────────────────────────────
 * ① 打开文档 ⇒ 抽屉「访问记录」出现「老板 · 打开」。生产者是被测动作本身
 *    （GET /documents/:id 里 auditDocumentAccess 落一条 opened），不是注入。
 * ② 真点一次「导出」⇒ 面板多出一行「老板 · 导出」。走真 modal（默认格式 md +
 *    点「下载」），不直接调 downloadDocument —— 留痕必须挂在用户那次点击上。
 * ③ 注入一帧 DocumentAccessed ⇒ 面板自己再灌一次。0103 摘格要证的消费端就是
 *    group.js 里那行 kind 比较（handleSseFrame → activeDocumentSession.reloadAccess）。
 *    紧接着一发把 actor 换成成员 id：docAccessActor 的另一条分支（非 "ceo" 去
 *    花名册查名字）要有读数，否则「这一格一律写老板」这种剪线永远绿着。
 * ④ 读侧不留痕：GET /documents/:id/access 不写审计 —— 否则每开一次抽屉就自我
 *    增殖一行，列表永远在读到自己。
 * ⑤ 帧只灌这一份文档：换到另一份文档上，先注入【它自己】的留痕证明计数器与连接
 *    都活着，再注入【前一份】的留痕要求页内 /access 请求数纹丝不动。没有这一步，
 *    「删掉 docId === state.selectedDocument 那句守卫」会一路绿到底 —— 因为
 *    任何一次真 reloadAccess 都会把新的那行读回来，行数看不出差别。
 *
 * ── 两处判据设计（都不是随手写的）────────────────────────────────────
 * 「同一块面板」用 data-mark 钉死：openDocument 每次重渲都会新建一个
 * [data-access-list] 并在构造时 void loadAccess()。若中途发生重渲，新节点自己
 * 会 GET 一次并把行填回来 —— 那时「多出的一行」既可能是 SSE 的功劳也可能只是
 * 一次重渲。所以首帧落定后先给当前节点打标，之后每一发都只认打标节点里的行：
 * 行数是效果，「还在这块节点里」才证明驱动它的是 reloadAccess 而不是重渲。
 * 顺序也因此承重：②③必须在首帧灌满【之后】做（先 await 到「老板 · 打开」）。
 *
 * ── 为什么③用「测试进程注入」而不是跑一次真生产 ──────────────────────
 * 与 executor-observe / budget-pause-observe / review-decided-observe 同构。真生产
 * 一帧 exported 只有两条路：浏览器再点一次「导出」（和②同因，证不了注入那行），
 * 或从测试进程调 packages/hub/src/http/documents.ts 里那个未导出的
 * auditDocumentAccess（拿不到）。所以用生产端现成成品 appendAudit +
 * publishPersisted 注入线上形状 { kind, docId, op }，hub 的 /api/events 照常送达
 * 浏览器 —— 端到端的只有群角色 UI 消费端这一段，其余都是真装备。
 *
 * 不写「审计总行数恰为 N」：那是把本 spec 焊死在「这一发是本轮第一次动这张表」
 * 上，将来任何前置动作（登录、种子数据）都会让它红，而它要证的只是【不变】。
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
const TOKEN = "document-access-e2e-token";
const DOC_TITLE = "访问留痕验收稿";
/** ⑤ 用的第二份文档：作用域判据要有「另一份」才能观察。 */
const OTHER_DOC_TITLE = "访问留痕对照稿";
const MEMBER_ID = "access-reviewer";
const MEMBER_NAME = "访问记录验收成员";
/** 打在首帧面板宿主节点上的标记（见文件头「同一块面板」）。 */
const MARK = "round437-first-panel";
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

/** 与 http/documents.ts 的 auditDocumentAccess 同形：审计行 → 拿 id → 推总线。 */
async function injectDocumentAccess(
  event: Extract<DomainEvent, { kind: "DocumentAccessed" }>,
  actorId = "ceo",
): Promise<void> {
  if (queue === null || bus === null) throw new Error("hub 未就绪");
  const seq = await queue.node(() => {
    // requireScopeDb 而非 readConnection：后者是物理只读连接，拿它写会直接报
    // "attempt to write a readonly database"（write-queue.ts 的 readConnection 注释）。
    const db = requireScopeDb("document-access.inject");
    // 留痕形状逐字对齐生产端：actorType human / actorId "ceo"（CEO_ROLE_ID，不是
    // "boss"）/ action state_change / target = doc_id / payload.kind 用蛇形
    // document_accessed —— 读侧 json_extract 的过滤尺子就钉在这个字面量上。
    // 总线帧是另一套命名（Pascal + docId），照常送达浏览器。
    return appendAudit(db, {
      taskId: null,
      actorType: "human",
      actorId,
      action: "state_change",
      target: event.docId,
      payload: {
        kind: "document_accessed",
        op: event.op,
        doc_id: event.docId,
        group_id: null,
      },
    });
  });
  bus.publishPersisted(event, seq);
}

/**
 * 审计总行数。读连接直连，绕开 requireScopeDb（那一层要 txScope，这里只是读数、
 * 不写，套一层假事务只会把「读不留痕」这条判据的取证路径搞得像参与了写入）。
 */
function countAuditRows(): number {
  const db = queue?.readConnection();
  if (db === undefined) throw new Error("hub 未就绪");
  const row = db.prepare("SELECT COUNT(*) AS n FROM events").get() as {
    n: number;
  };
  return row.n;
}

test.beforeAll(async () => {
  webPort = await availablePort();
  directory = mkdtempSync(join(tmpdir(), "opc-doc-access-"));
  queue = new WriteQueue(join(directory, "hub.db"));
  migrate(queue.writeConnection());
  // 一名真成员：docAccessActor 的第二条分支（非 "ceo" 走 memberName 查花名册）
  // 需要审计行里真出现一个成员 id 才有读数 —— 否则「一律显示老板」这种剪线照样绿。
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
  // 同 review-decided-observe：总线与 events.id 对齐（hireMember 只落库不广播），
  // 补发一帧合法回执让首连游标吃到这一格，不错失后续。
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

test("文档访问记录：打开留痕 + 真点导出 + DocumentAccessed 只灌同一块面板 + 读取不留痕", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });

  // 同源建一份文档：浏览器直连不到 hub（token 在 web dev-server 上），走代理口。
  // kind=markdown + md 导出：formats.ts 只禁止非 sheet 导 xlsx，默认格式正是 md。
  const created = await fetch(`${webOrigin}/api/v1/documents`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      kind: "markdown",
      title: DOC_TITLE,
      body_text: "# 访问留痕\n\n只记打开与导出。",
      watermark_profile: "internal",
    }),
  });
  expect(created.status, "建文档应 201").toBe(201);
  const createdBody = (await created.json()) as {
    document?: { doc_id?: string };
  };
  const docId = createdBody.document?.doc_id ?? "";
  expect(docId).not.toBe("");

  await page.goto(`${webOrigin}/#/documents/${docId}`, { waitUntil: "load" });
  await expect(page.locator("#connectionText")).toHaveText("实时同步");
  await expect.poll(() => bus?.subscribers() ?? 0).toBeGreaterThanOrEqual(1);

  // 首帧面板出现 ⇒ 打标（此刻之后出现的每一行都必须落在这块节点里才算数）。
  const panel = page.locator("[data-access-list]");
  await expect(panel).toHaveCount(1);
  await page.locator("[data-access-list]").evaluate((el) => {
    el.setAttribute("data-mark", "round437-first-panel");
  });
  const marked = page.locator(`[data-access-list][data-mark="${MARK}"]`);
  const markedRows = marked.locator(".access-item");

  // 抽屉默认收起（.doc-drawer-wrap.closed 是 visibility:hidden）⇒ 先点开再验可见性。
  await page.getByRole("button", { name: "权限与设置" }).click();
  await expect(page.locator("#mainPane")).toHaveClass(/drawer-open/u);
  await expect(marked).toBeVisible();

  // ① 打开文档本身留痕：GET /documents/:id 落了 opened，面板首帧就该读到。
  await expect(markedRows).toHaveCount(1);
  await expect(markedRows.first()).toContainText("老板 · 打开");

  // ② 真点一次导出：「导出」→ modal 选格式（默认 md）→「下载」。
  await page.getByRole("button", { name: "导出", exact: true }).click();
  await expect(page.locator("#modalTitle")).toHaveText("导出文档");
  await page.locator("#modalSubmit").click();
  await expect(page.locator("#modal")).not.toBeVisible();
  await expect(
    page.locator("#toastRegion .toast", { hasText: "导出文件已下载" }),
  ).toHaveCount(1);
  // exported 那帧 SSE 把面板灌成两行，最新在前（SQL 按 e.id DESC，因果序）。
  await expect(markedRows).toHaveCount(2);
  await expect(markedRows.first()).toContainText("老板 · 导出");
  await expect(markedRows.nth(1)).toContainText("老板 · 打开");

  // ③ 注入一帧 exported：0103 摘格钉的那行消费端 —— 面板不重开、不整页刷，
  //    自己再灌一次，而且灌的还是打了标的那块节点。
  await injectDocumentAccess({
    kind: "DocumentAccessed",
    docId,
    op: "exported",
  });
  await expect(markedRows).toHaveCount(3);
  await expect(markedRows.first()).toContainText("老板 · 导出");

  // ③b 同一格换成成员留痕：docAccessActor 的另一条分支（非 "ceo" 拿花名册里的名字）。
  await injectDocumentAccess(
    {
      kind: "DocumentAccessed",
      docId,
      op: "opened",
    },
    MEMBER_ID,
  );
  await expect(markedRows).toHaveCount(4);
  await expect(markedRows.first()).toContainText(`${MEMBER_NAME} · 打开`);

  // ④ 读侧不留痕：直接打一次读取口，审计总行数必须纹丝不动 —— 否则每开一次抽屉
  //    就自我增殖一行，列表永远在读到自己。收起/展开抽屉只切 class（setDrawer 不
  //    重新请求），顺带确认这三行不是「靠展开才现出来」的假象。
  const toggle = page.getByRole("button", { name: "权限与设置" });
  await toggle.click();
  await expect(page.locator("#mainPane")).not.toHaveClass(/drawer-open/u);
  await toggle.click();
  await expect(page.locator("#mainPane")).toHaveClass(/drawer-open/u);
  await expect(markedRows).toHaveCount(4);

  const before = countAuditRows();
  const response = await fetch(
    `${webOrigin}/api/v1/documents/${encodeURIComponent(docId)}/access`,
  );
  expect(response.status, "读取口应 200").toBe(200);
  const body = (await response.json()) as { accesses?: unknown[] };
  expect(body.accesses?.length, "读取口应返回四条留痕").toBe(4);
  expect(countAuditRows(), "读访问记录不应写审计").toBe(before);

  // ⑤ 帧只灌【这一份】文档：切到另一份文档上看，消费端那句
  //    payload.docId === state.selectedDocument 才有落点。判据用页内 fetch 计数器
  //    ——「面板行数没变」单独不承重（重渲也会得到同样的行数），而
  //    reloadAccess 每跑一次必定多一个 /access 请求，那是它独有的脚印。
  //    计数器在这一发之后才装（doc2 自己那一次 loadAccess 不算进来）。
  const other = await fetch(`${webOrigin}/api/v1/documents`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      kind: "markdown",
      title: OTHER_DOC_TITLE,
      body_text: "# 另一份\n\n只做作用域对照。",
      watermark_profile: "internal",
    }),
  });
  expect(other.status, "建对照文档应 201").toBe(201);
  const otherBody = (await other.json()) as {
    document?: { doc_id?: string };
  };
  const otherDocId = otherBody.document?.doc_id ?? "";
  expect(otherDocId).not.toBe("");

  await page.goto(`${webOrigin}/#/documents/${otherDocId}`, {
    waitUntil: "load",
  });
  const otherPanel = page.locator("[data-access-list]");
  await expect(otherPanel).toHaveCount(1);
  await expect(otherPanel.locator(".access-item")).toHaveCount(1);
  await expect.poll(() => bus?.subscribers() ?? 0).toBeGreaterThanOrEqual(1);
  // 页侧探针一律字符串 IIFE：tsconfig 的 types 只有 node，闭包会被当成 Node 侧编译。
  await page.evaluate(
    `(() => {
      const orig = window.fetch;
      window.__accessFetches = 0;
      window.fetch = function patched(...args) {
        try {
          if (String(args[0]).includes("/access")) window.__accessFetches += 1;
        } catch (err) {
          void err;
        }
        return orig.apply(this, args);
      };
    })()`,
  );
  const accessFetches = async (): Promise<number> =>
    (await page.evaluate("window.__accessFetches")) as number;

  // ⑤a 先立「此刻连接活着 + 计数器真看得见那一发」：注入 doc2 自己的留痕
  //    ⇒ 计数器 +1、面板多一行。这一发排在反向那发【之前】，这样反向发落空时
  //    「帧没送到」这条退路已经被同一条 SSE 上的紧邻一发堵死了。
  await injectDocumentAccess({
    kind: "DocumentAccessed",
    docId: otherDocId,
    op: "exported",
  });
  await expect
    .poll(accessFetches, "reloadAccess 每跑一次必有一个 /access 请求")
    .toBe(1);
  await expect(otherPanel.locator(".access-item")).toHaveCount(2);
  await expect(otherPanel.locator(".access-item").first()).toContainText(
    "老板 · 导出",
  );

  // ⑤b 换一份文档的留痕注进来：同一条连接、同一时刻、只有 docId 不同。作用域判据
  //    若在，这一次不许产生任何 /access 请求。但「等一会儿没动静」不承重（帧也许
  //    压根没送到），所以后面再补一发 doc2 自己的留痕当【送达哨兵】：SSE 按 seq
  //    有序派发，哨兵被消费时前一发的帧必然已经派发完 —— 于是「计数停在 2」是
  //    因果结论而不是超时观察。删掉那句 docId 比较时这里会读到 3。
  await injectDocumentAccess({
    kind: "DocumentAccessed",
    docId,
    op: "exported",
  });
  await injectDocumentAccess({
    kind: "DocumentAccessed",
    docId: otherDocId,
    op: "opened",
  });
  await expect
    .poll(accessFetches, "哨兵帧到达后计数必须恰好停在 2（3 = 越界灌了一次）")
    .toBe(2);
  await expect(otherPanel.locator(".access-item")).toHaveCount(3);
  await expect(otherPanel.locator(".access-item").first()).toContainText(
    "老板 · 打开",
  );

  expect(pageErrors, "页面运行时错误：" + pageErrors.join(" | ")).toEqual([]);
  expect(
    consoleErrors.filter((t) => !t.includes("Experimental")),
    "控制台错误：" + consoleErrors.join(" | "),
  ).toEqual([]);
});
