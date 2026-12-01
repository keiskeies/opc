/**
 * Hub 自己写的响应头，能不能【活着走到浏览器】—— 判据全部取真 HTTP 往返。
 *
 * ── 这一条 spec 到底测哪一格 ────────────────────────────────────
 * 浏览器从不直连 Hub（dev/test 这条链上是 dev-server 代签转发）。所以 Hub 侧
 * 无论把 content-type 修得多对、x-content-type-options 加得多齐，只要代理这一格
 * 【只转两个头】，安全头就在代理处静默死掉：界面上什么都正常，安全边界其实不在。
 * 本文件不读源码、不比对源码里有没有那行 —— 只问一句：从 127.0.0.1:webPort
 * 拿回来的响应里，那几枚头在不在。
 *
 * 三发各钉一头，缺一发就有对应的静默失效形状：
 *  ① 谎报 mime 的资产经代理取回：content-type 必须是服务器点名的降级值，
 *     且 x-content-type-options 必须在场。这一发同时钉住 A/B 两格 ——
 *     A（Hub 交付时改名）单独坏 ⇒ 第一断言红；B（代理丢响应头）单独坏 ⇒ 第二断言红。
 *  ② 导出的 content-disposition 必须经代理原样到达。这是第二枚【会被丢】的真头，
 *     且它的失效方向不是安全而是功能（另存为什么名字）—— 用它钉「转发不是
 *     为那一枚安全头临时加的白名单」：白名单形状下次遇到 x-frame-options/CSP 还会重演。
 *  ③ 如实申报的真 PNG 在【浏览器里】解码成功（naturalWidth=1）。挡的是反向失效：
 *     有人把降级做成无差别覆盖，①②照样全绿，界面却一个头像都不显示。
 *
 * ── 为什么放 e2e 而不是 test/web ───────────────────────────────
 * dev-server.ts 末尾有 server.listen()，import 不进来（dev-sign.ts 那次拆分的理由
 * 写在它自己文件头）。映射逻辑本身在 test/web/dev-proxy-headers.test.ts 有单测，
 * 本文件钉的是【接线】：那函数真被这条链用上了。两者不重复，缺一个都留洞。
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { migrate } from "../../packages/hub/src/db/migrate.js";
import { WriteQueue } from "../../packages/hub/src/db/write-queue.js";
import { InMemoryEventBus } from "../../packages/hub/src/events/bus.js";
import { buildHubDeps } from "../../packages/hub/src/http/real-deps.js";
import { serveHub } from "../../packages/hub/src/http/server.js";
import { DRIVER_OFF } from "../../packages/hub/test/fixtures/driver-state.js";

const ROOT = resolve(process.cwd());
const TOKEN = "asset-delivery-e2e-token";

/**
 * ⚠ 每次上传必须换【字节】，不能只换 mime。
 * putAsset 是内容寻址的：命中键是 (sha256, purpose)，命中时【连 mime 一起】返回旧行
 * （created:false）。本文件第一轮就栽在这一格 —— ①②喂同一份字节，② 拿回的是 ① 那行
 * mime=text/html，于是「如实申报应当保留」红在和本文件无关的地方。这不是判据写错，
 * 是夹具不判别：先怀疑这一点，再去怀疑生产代码。
 *
 * 换字节的方式是【换像素颜色重新编码】，不是往合法 PNG 后面粘一块 crc 归零的 tEXt：
 * 后者浏览器会当坏图拒掉（④ 要在真浏览器里解码，那种写法把对照臂变成了假红）。
 */
/**
 * 逐位移位的 CRC32（不做查表）：这里一次只校验 4 段、每段不到 30 字节，
 * 表法省下的那点开销换不来一枚 256 格数组，而数组在 noUncheckedIndexedAccess
 * 下每处读都要补一发「下标越界」的兜底 —— 那一格在这段码里永远不可能发生。
 */
function crc32(buf: Buffer): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return ~c >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** 一张合法的 1x1 真彩 PNG；tag 决定像素颜色 ⇒ 每枚 sha256 各不相同。 */
function pngBytes(tag: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0); // 宽
  ihdr.writeUInt32BE(1, 4); // 高
  ihdr[8] = 8; // 位深
  ihdr[9] = 2; // 色彩类型：truecolor
  const raw = Buffer.from([0, 10 + tag * 40, 60, 200 - tag * 30]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

let webPort = 0;
let directory = "";
let queue: WriteQueue | null = null;
let hub: Awaited<ReturnType<typeof serveHub>> | null = null;
let web: ChildProcess | null = null;
let api = "";

async function availablePort(): Promise<number> {
  const net = await import("node:net");
  const probe = net.createServer();
  await new Promise<void>((go, fail) => {
    probe.once("error", fail);
    probe.listen(0, "127.0.0.1", () => go());
  });
  const addr = probe.address();
  if (addr === null || typeof addr === "string")
    throw new Error("临时 TCP 探针未分配端口");
  const port = addr.port;
  await new Promise<void>((go) => probe.close(() => go()));
  return port;
}

test.beforeAll(async () => {
  webPort = await availablePort();
  directory = mkdtempSync(join(tmpdir(), "opc-asset-delivery-"));
  queue = new WriteQueue(join(directory, "hub.db"));
  migrate(queue.writeConnection());
  hub = await serveHub(
    buildHubDeps({
      queue,
      bus: new InMemoryEventBus(),
      token: TOKEN,
      now: () => Date.now(),
      driverState: () => DRIVER_OFF,
      callModel: async () => ({ text: "交付头验收不需要模型" }),
    }),
    { port: 0 },
  );
  web = spawn(process.execPath, ["packages/web/dist/dev-server.js"], {
    cwd: ROOT,
    env: {
      ...process.env,
      ORG_TOKEN: TOKEN,
      HUB_PORT: String(hub.port),
      WEB_PORT: String(webPort),
    },
    stdio: "pipe",
  });
  api = `http://127.0.0.1:${webPort}/api/v1`;
  await expect
    .poll(async () => {
      try {
        return (await fetch(`http://127.0.0.1:${webPort}/`)).ok;
      } catch {
        return false;
      }
    })
    .toBe(true);
});

test.afterAll(async () => {
  if (web !== null) {
    web.kill();
    await new Promise<void>((go) => {
      if (web === null || web.exitCode !== null) return go();
      web.once("exit", () => go());
    });
  }
  if (hub !== null) await hub.close();
  if (queue !== null) await queue.close();
  if (directory !== "") rmSync(directory, { recursive: true, force: true });
});

/**
 * 上传一枚资产，返回它的 id 与【实际上传的字节】。注意 mime 是【客户端自报】的 ——
 * 这正是被测的入口：契约只校验它是 1..200 的非空串，不校验它和字节相符。
 * tag 换字节（见 pngBytes 上面那段）：不换的话第二次上传命中内容寻址的旧行，
 * 拿回来的是第一次那枚资产的 mime。
 */
async function uploadAsset(
  mime: string,
  tag: number,
): Promise<{ id: string; bytes: Buffer }> {
  const bytes = pngBytes(tag);
  const res = await fetch(`${api}/assets`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      purpose: "attachment",
      mime,
      data_base64: bytes.toString("base64"),
    }),
  });
  expect(res.ok, `上传 ${mime} 应当成功`).toBe(true);
  const created = (await res.json()) as { asset: { asset_id: string } };
  // 自锁：这一发必须是【新建】的一行。命中旧行 = 夹具没判别，后面的判据全部失去意义。
  expect(
    (created as { created?: boolean }).created,
    `第 ${tag} 枚字节应新建资产`,
  ).toBe(true);
  return { id: created.asset.asset_id, bytes };
}

test("① 谎报 text/html 的资产经代理取回：类型被服务器改写，且 nosniff 活着到了这一侧", async () => {
  const { id, bytes } = await uploadAsset("text/html", 0);
  const res = await fetch(`${api}/assets/${id}`);
  expect(res.ok).toBe(true);
  // A 格：Hub 不再把上传方写的串原样发出去。
  expect(res.headers.get("content-type")).toBe("application/octet-stream");
  // B 格：这枚头【只可能】来自 Hub（代理自己不会凭空造），它在这一侧出现
  // 才等于「代理不再丢弃上游安全头」。修之前这一发拿到的是 null。
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  // 降级只改声明，不动字节（比字节，不比长度 —— 长度相等而内容被换掉也是事故）。
  expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true);
  // 上传的确实是一张合法 PNG 的开头，否则这一发只是「随便一堆字节」。
  expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
});

test("② 如实申报 image/png 的资产：类型原样保留，浏览器照旧渲染", async () => {
  const { id, bytes } = await uploadAsset("image/png", 1);
  const res = await fetch(`${api}/assets/${id}`);
  expect(res.headers.get("content-type")).toBe("image/png");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true);
});

test("③ 导出的 content-disposition 经代理原样到达（转发不是为某一枚头开的白名单）", async () => {
  const created = await fetch(`${api}/documents`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      kind: "doc",
      title: "交付头验收",
      body_text: "正文",
      watermark_profile: "none",
    }),
  });
  expect(created.ok).toBe(true);
  const doc = (await created.json()) as { document: { doc_id: string } };
  // format 的合法值是 md/docx/xlsx/pdf（DOC_EXPORT_FORMATS）—— 写成 markdown 会得到
  // 一发 422，而那一发同样拿不到 content-disposition：判据会红在夹具上，不是红在门之外。
  const res = await fetch(
    `${api}/documents/${doc.document.doc_id}/export?format=md`,
  );
  expect(res.ok, `导出应成功：${await res.text()}`).toBe(true);
  const disp = res.headers.get("content-disposition");
  // 修之前这一发是 null：代理只转 content-type 与 cache-control，
  // 「另存为」的文件名在那一格就没了。
  expect(disp, "导出应带 attachment 文件名").toMatch(/^attachment;/u);
  expect(disp).toContain(".md");
});

test("④ 真 PNG 在浏览器里解码成功（降级不能把合法图片一起削掉）", async ({
  page,
}) => {
  const { id } = await uploadAsset("image/png", 2);
  await page.goto(`http://127.0.0.1:${webPort}/`);
  // 页内探针一律写成字符串 IIFE：e2e 的 tsconfig 里 types 只带 node，
  // 往 page.evaluate 里塞闭包引用会拿到 undefined。
  const naturalWidth = await page.evaluate(
    `new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img.naturalWidth);
      img.onerror = () => resolve(-1);
      img.src = "/api/v1/assets/${id}";
    })`,
  );
  expect(naturalWidth).toBe(1);
});
