import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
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
import { buildHubDeps } from "../../src/http/real-deps.js";
import { DRIVER_OFF } from "../fixtures/driver-state.js";
import { fixtureTmp } from "../fixtures/fixture-dir.js";

/**
 * 资产交付时【谁有权说这是什么类型】（0119）。
 *
 * 修之前这一格是上传方说了算：`mime` 一路从请求体走到 `content-type`，中间唯一
 * 那道判据是「非空字符串且 ≤200 字符」。于是【一份真 PNG + 一句 mime:"text/html"】
 * 会以同源 HTML 的身份被送回来，还挂着 `immutable` —— 浏览器照声明渲染，脚本就在
 * 本机的页源上跑。台账登记过的药方是「加一发 X-Content-Type-Options: nosniff」，
 * 那味药治的是【嗅探】：声明写对时它才有得拦；这里声明本身就是错的，浏览器不必
 * 嗅探——它是【照着一句谎话渲染】的。所以判据必须落在交付那一格：
 * 响应头的类型由【服务器】点名，不由上传方点名。
 *
 * 判据成对写（每根线各自承重）：
 *  · 谎报的那发 ⇒ 交付类型不是 HTML，且带 nosniff；
 *  · 如实报的 image/png ⇒ 逐字节原样、类型一字未动（对照臂：门不是无差别覆盖，
 *    少了它「全都改 octet-stream」这种错法也全绿）；
 *  · 可脚本容器 image/svg+xml ⇒ 同样降级（顶层导航打开时会执行 SVG 里的脚本）；
 *  · 界面真用的 text/markdown ⇒ 保持原样（防把导入链当 collateral 削掉）；
 *  · 存进去的 mime ⇒ 一个字都不动（documents.ts 的 detectDocumentFormat 读的就是
 *    这一列，sanitize 只在交付那一层发生；这条断言挡的是「顺手在写入侧抹 mime」）。
 */
const TMP = fixtureTmp("asset-mime-delivery", import.meta.url);
mkdirSync(TMP, { recursive: true });
const NOW = Date.UTC(2026, 10, 23);
const TOKEN = "asset-mime-delivery-token";
const queues: WriteQueue[] = [];
let fileSeq = 0;

/** 同一份真实 PNG 字节，四次上传只改 mime —— 谎报的正是【声明】那一维。 */
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01,
]);
const PNG_BASE64 = PNG_BYTES.toString("base64");

function world(): { deps: HubDeps; db: DatabaseSync } {
  const q = new WriteQueue(
    join(TMP, `asset-mime-${process.pid}-${++fileSeq}.db`),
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

function request(method: string, path: string, body?: unknown): HubRequest {
  const text = body === undefined ? "" : JSON.stringify(body);
  return {
    method,
    path,
    target: path,
    query: {},
    headers: signedHeaders(TOKEN, {
      method,
      target: path,
      body: text,
      now: NOW,
    }),
    body: text,
    peer: LOOPBACK_HOST,
  };
}

async function call(
  deps: HubDeps,
  method: string,
  path: string,
  body?: unknown,
) {
  return handleRequest(deps, request(method, path, body));
}

async function upload(
  deps: HubDeps,
  mime: string,
  purpose = "attachment",
): Promise<string> {
  const res = await call(deps, "POST", "/api/v1/assets", {
    purpose,
    mime,
    data_base64: PNG_BASE64,
  });
  expect(res.status).toBe(201);
  const id = (res.body as { asset: { asset_id: string } }).asset.asset_id;
  expect(typeof id).toBe("string");
  return id;
}

function storedMime(db: DatabaseSync, id: string): string {
  const row = db
    .prepare("SELECT mime FROM assets WHERE asset_id = ?")
    .get(id) as { mime: string } | undefined;
  if (row === undefined) throw new Error(`资产 ${id} 不在表里。`);
  return row.mime;
}

function header(
  res: { headers?: Record<string, string> },
  name: string,
): string | undefined {
  return res.headers?.[name];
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

describe("asset delivery names its own content type", () => {
  it("谎报 text/html 的真 PNG：交付不照抄声明，且带上 nosniff", async () => {
    const { deps, db } = world();
    const id = await upload(deps, "text/html");

    const got = await call(deps, "GET", `/api/v1/assets/${id}`);
    expect(got.status).toBe(200);
    const ct = header(got, "content-type") ?? "";
    expect(ct.toLowerCase()).not.toContain("html");
    expect(header(got, "x-content-type-options")).toBe("nosniff");
    // 降级不等于丢内容：字节还是那份 PNG。
    expect(Buffer.from(got.body as Uint8Array).equals(PNG_BYTES)).toBe(true);
    // 门只发生在交付那一层：写入侧那一列原样留着，documents.ts 的导入判型靠它。
    expect(storedMime(db, id)).toBe("text/html");
  });

  it("如实申报的 image/png 逐字节原样、类型一字未动", async () => {
    const { deps } = world();
    const id = await upload(deps, "image/png");

    const got = await call(deps, "GET", `/api/v1/assets/${id}`);
    expect(got.status).toBe(200);
    expect(header(got, "content-type")).toBe("image/png");
    expect(header(got, "x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(got.body as Uint8Array).equals(PNG_BYTES)).toBe(true);
  });

  it("image/svg+xml 是可脚本容器：顶层导航打开也拿不到执行位", async () => {
    const { deps } = world();
    const id = await upload(deps, "image/svg+xml");

    const got = await call(deps, "GET", `/api/v1/assets/${id}`);
    expect(got.status).toBe(200);
    expect(header(got, "content-type")).toBe("application/octet-stream");
    expect(header(got, "x-content-type-options")).toBe("nosniff");
  });

  it("非图片申报同样降级：门是【放行名单】不是拦截名单", async () => {
    const { deps } = world();
    // 界面把资产 URL 只放进 <img src>（richEditorAssetUrl 与 humanizer.avatarUrl 两处），
    // 没有任何一条路把非图片资产当文档交给浏览器渲染 ⇒ 非图片一律降级不丢功能。
    // 放行名单的方向是【默认拒】：以后新增的危险类型（xhtml、svg 的变体…）不登记就是降级，
    // 而拦截名单反过来 —— 它对新类型默认放行，那正是这一格要避免的失效方向。
    // 导入链不受影响：documents.ts 读的是库里那一列，不是这个响应头（下一条断言）。
    const id = await upload(deps, "text/markdown", "import-source");

    const got = await call(deps, "GET", `/api/v1/assets/${id}`);
    expect(got.status).toBe(200);
    expect(header(got, "content-type")).toBe("application/octet-stream");
    expect(Buffer.from(got.body as Uint8Array).equals(PNG_BYTES)).toBe(true);
  });

  it("大写与带参数的谎报同样落不进 HTML", async () => {
    const { deps } = world();
    // content-type 的值本身大小写不敏感，而「字符集参数」是声明的一部分：
    // 只比对字面 "text/html" 的门会从 `TEXT/HTML; charset=utf-8` 漏过去。
    const id = await upload(deps, "TEXT/HTML; charset=utf-8");

    const got = await call(deps, "GET", `/api/v1/assets/${id}`);
    expect(got.status).toBe(200);
    expect(header(got, "content-type")).toBe("application/octet-stream");
  });

  it("存量库里已经躺着的那一行也在门下（门不在写入侧）", async () => {
    const { deps, db } = world();
    // 这一发绕开上传端点直接写行：证的正是「即使行已在表里，交付仍然改名」。
    const bytes = Buffer.from("<svg onload=alert(1)>");
    db.prepare(
      "INSERT INTO assets (asset_id, purpose, mime, size_bytes, sha256, data, created_at)" +
        " VALUES ('legacy-html', 'attachment', 'text/html; charset=utf-8', ?, ?, ?, ?)",
    ).run(bytes.length, "b".repeat(64), bytes, NOW);

    const got = await call(deps, "GET", "/api/v1/assets/legacy-html");
    expect(got.status).toBe(200);
    expect(header(got, "content-type")).toBe("application/octet-stream");
    expect(header(got, "x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(got.body as Uint8Array).equals(bytes)).toBe(true);
  });

  it("如实申报但大小写不同：名单认得出来，交付的是规范化后的那一个", async () => {
    const { deps } = world();
    // content-type 值的大小写按 HTTP 语义不敏感；名单只存小写，比对先归一。
    // 少了归一这一半，「Image/PNG」会被自家门降级成 octet-stream —— 那是要防的
    // 「把合法流量当威胁处理」方向，与「谎报漏过去」同为失效。
    const id = await upload(deps, "Image/PNG");

    const got = await call(deps, "GET", `/api/v1/assets/${id}`);
    expect(got.status).toBe(200);
    expect(header(got, "content-type")).toBe("image/png");
  });
});
