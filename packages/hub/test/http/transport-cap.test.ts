/**
 * 0091：传输层请求体上限必须落在【契约最大合法请求】之外。
 *
 * 三层对上传承诺了同一个数：契约 MAX_ASSET_BYTES=20MB、资产服务「资产内容不能超过
 * 20MB。」、界面「最大 20 MB。」。而传输层在 schema 之前就把请求体卡死在一个和它们
 * 无关的常量上——那个数若小于 base64 后最大合法请求，上传能力整条是死的：任何超过
 * 它的文件在【浏览器与 Hub 之间】就换成一条裸 413，schema 与服务端的 20MB 判据
 * 压根没被喂到，用户看到的报错是一串字节数。
 *
 * 所以这里钉两根：
 *  ① 结构：MAX_BODY_BYTES ≥ base64 上界（+ 包裹余量），且仍是有限数（OOM 守卫不退化成无上限）；
 *  ② 行为：真 TCP 上传一份【过旧 64KiB 墙、低于 20MB】的资产 ⇒ 201 且 size_bytes 真写，
 *     另加一份超 20MB 的 ⇒ 422 而非 413——两发合起来把「墙在传输、判据在服务」钉死。
 */
import { mkdirSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import { MAX_ASSET_BYTES } from "@opc/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../../src/db/migrate.js";
import { WriteQueue } from "../../src/db/write-queue.js";
import { InMemoryEventBus } from "../../src/events/bus.js";
import { signedHeaders } from "../../src/http/auth.js";
import { LOOPBACK_HOST } from "../../src/http/bind.js";
import { buildHubDeps } from "../../src/http/real-deps.js";
import { MAX_BODY_BYTES, serveHub } from "../../src/http/server.js";
import { DRIVER_OFF } from "../fixtures/driver-state.js";
import { fixtureTmp } from "../fixtures/fixture-dir.js";

const TMP = fixtureTmp("transport-cap", import.meta.url);
const NOW = 1_700_000_000_000;
const TOKEN = "transport-cap-token";

const queues: WriteQueue[] = [];
const servers: { close(): Promise<void> }[] = [];
let fileSeq = 0;

beforeAll(() => {
  rmSync(TMP, { recursive: true, force: true });
  mkdirSync(TMP, { recursive: true });
});

afterAll(async () => {
  for (const s of servers) await s.close();
  for (const q of queues) {
    try {
      await q.close();
    } catch {
      /* 已关 */
    }
  }
  rmSync(TMP, { recursive: true, force: true });
});

/** 真 TCP 一发：签名头 + 原样 body 串，返回状态码与响应体。 */
async function post(
  port: number,
  path: string,
  body: string,
): Promise<{ status: number; body: string }> {
  const headers = signedHeaders(TOKEN, {
    method: "POST",
    target: path,
    body,
    now: NOW,
  });
  return new Promise((ok, bad) => {
    const req = httpRequest(
      {
        host: LOOPBACK_HOST,
        port,
        method: "POST",
        path,
        headers: { ...headers, "content-type": "application/json" },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c as Buffer));
        res.on("end", () =>
          ok({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
        res.on("error", bad);
      },
    );
    req.on("error", bad);
    req.end(body);
  });
}

async function serveReal(): Promise<number> {
  const q = new WriteQueue(join(TMP, `cap-${process.pid}-${++fileSeq}.db`));
  queues.push(q);
  migrate(q.writeConnection());
  const deps = buildHubDeps({
    queue: q,
    bus: new InMemoryEventBus(),
    token: TOKEN,
    now: () => NOW,
    driverState: () => DRIVER_OFF,
  });
  const srv = await serveHub(deps, { port: 0 });
  servers.push(srv);
  return srv.port;
}

describe("传输层上限与契约上界（0091）", () => {
  it("墙落在契约最大合法请求之外，且仍是有限数", () => {
    // 传输层的墙 ≥ 上传请求的最大合法 JSON 体（base64 上界）。等号都行：schema 随后
    // 会把不合规的更小请求判成 422，墙只要不抢跑。有限数那一半不能丢：无上限等于
    // 把「最坏情况下 Hub 还活着」这条 OOM 守卫删掉（server.ts 的 readBody 注释）。
    expect(Number.isFinite(MAX_BODY_BYTES)).toBe(true);
    // base64 每 3 字节变 4 字符：这是 data_base64 字段的最大合法字符数。
    const b64Max = Math.ceil(MAX_ASSET_BYTES / 3) * 4;
    // +4096 是给 JSON 包裹（字段名、purpose、mime、引号逗号）的余量。
    expect(MAX_BODY_BYTES).toBeGreaterThanOrEqual(b64Max + 4096);
  });

  it("真 TCP 上传一份过旧 64KiB 墙的资产：201，不是 413", async () => {
    const port = await serveReal();
    // 200KB 原始字节：base64 后约 266KB —— 在旧的 64KiB 传输墙【之外】、
    // 20MB 契约上界【之内】。修复前这一发在 readBody 就折成裸 413。
    const data = Buffer.alloc(200 * 1024, 0x61); // 'a' 重复，压缩不压缩与本题无关
    const body = JSON.stringify({
      purpose: "attachment",
      mime: "application/octet-stream",
      data_base64: data.toString("base64"),
    });
    const res = await post(port, "/api/v1/assets", body);
    // 413 是本轮要杀的报错：它出现时连内容都没进 schema。
    expect(res.status).toBe(201);
    const parsed = JSON.parse(res.body) as {
      created: boolean;
      asset: { size_bytes: number };
    };
    expect(parsed.created).toBe(true);
    expect(parsed.asset.size_bytes).toBe(data.byteLength);
  });

  it("1.2MB 的中等文件：过墙、入库、回执按 MB 档的原始读数活着", async () => {
    const port = await serveReal();
    // MB 级但远不到 20MB —— 这发替「上传不再有小文件上限」挣一个日常尺寸的目击者，
    // 它同时是 fmtBytes MB 分支的传输侧前提：浏览器真能把这个尺寸送到库里。
    const data = Buffer.alloc(1.2 * 1024 * 1024, 0x63);
    const body = JSON.stringify({
      purpose: "attachment",
      mime: "application/octet-stream",
      data_base64: data.toString("base64"),
    });
    const res = await post(port, "/api/v1/assets", body);
    expect(res.status).toBe(201);
    const parsed = JSON.parse(res.body) as {
      asset: { size_bytes: number };
    };
    expect(parsed.asset.size_bytes).toBe(data.byteLength);
  });

  it("非法与非规范的 base64 各挡在自己的那道：422，不是 500 也不是 413", async () => {
    const port = await serveReal();
    // 三种坏法走两条门：带空白/怪字符的被形状挡（形状必须是线性的，见 catalog 注释），
    // 字符集合法但不规范的（"AAAA==" 解出来再编码会短一截）由往返判定挡。
    // 这一发同时是「往返判定还活着」的证人：把它剪掉，"AAAA==" 会作为规范数据入库。
    for (const bad of ["AAAA AAAA", "AAAA==", "AAAA!"]) {
      const body = JSON.stringify({
        purpose: "attachment",
        mime: "application/octet-stream",
        data_base64: bad,
      });
      const res = await post(port, "/api/v1/assets", body);
      expect(res.status, bad).toBe(422);
      expect(res.body, bad).not.toMatch(/413 而不是 422/u);
    }
  });

  it("20MB+1 的资产过了传输墙与 schema、由服务端判 422：墙与判据各守各的门", async () => {
    const port = await serveReal();
    // 这一发的尺寸是【算出来的】，不是随手取的 21MB：schema 限的是 base64 的
    // 【字符数】(ceil(20MB/3)*4)，服务限的是解码后的【字节数】(20MB)，两个尺子之间
    // 正好差出 1 字节 —— MAX_ASSET_BYTES+1 是「合 schema 但超服务上限」的唯一那一格。
    // 它必须活到服务端那一判：422 说「内容不合 20MB 契约」，413 说「请求太大」，
    // 两者对用户是两种修法。抬墙之前这一格由 413 代答，抬墙之后它归服务判 ——
    // 也正是这一发证明 +4KB 包裹余量真的用得上（body 比 base64 上界多出几十字节）。
    const data = Buffer.alloc(MAX_ASSET_BYTES + 1, 0x62);
    const body = JSON.stringify({
      purpose: "attachment",
      mime: "application/octet-stream",
      data_base64: data.toString("base64"),
    });
    // 先自证这一发确实【在传输墙之内】：否则下面那句 422 可能是「压根没喂到」的另一种写法。
    expect(Buffer.byteLength(body)).toBeLessThanOrEqual(MAX_BODY_BYTES);
    const res = await post(port, "/api/v1/assets", body);
    expect(res.status).toBe(422);
    expect(res.body).not.toMatch(/413 而不是 422/u); // 不是传输层那句
    expect(res.body).toMatch(/20MB/u); // 是服务那句
  });
});
