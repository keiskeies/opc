/**
 * 开发代理【转发上游响应头】的映射，逐名钉。
 *
 * ── 为什么单开这一发 ───────────────────────────────────────────
 * dev-server 的 proxy() 原先手写了两个键（content-type + cache-control），
 * 于是 Hub 侧写的任何其它响应头都在这一格静默消失。这不是假设：资产交付的
 * x-content-type-options 与导出的 content-disposition 都是这么没的，而两端源码
 * 各自都「是对的」—— 只有中间那格坏了，界面上没有任何痕迹。
 *
 * 判据取真函数的返回（forwardHeaders），不比对源码文本：源码里出现过头名
 * 不等于它被转发了，正如这条缺陷存在的那段时间里两枚头名都在 Hub 侧写着。
 *
 * ── 三组各钉一个失效方向 ───────────────────────────────────────
 *  ① 转发组 —— 安全头 + 功能头 + 不相关头都要过去。含不相关头那一发是防
 *     「有人把它改成第二份名单」：名单形状今天漏 nosniff，明天同样漏 CSP。
 *  ② 覆盖组 —— cache-control 由代理定（开发面不缓存），content-type 缺省补 JSON。
 *     这两格钉的是「覆盖只覆盖它自己那一格」，转发组里的其它键不许被顺手改掉。
 *  ③ 剔除组 —— 逐跳头与 content-length 不许转。这一组挡的是反向失效：
 *     「整份透传」被写成字面上的 Object.entries 全转，于是把上游那一跳的分帧声明
 *     也带给浏览器（Node 自己还要再套一层 chunked）。
 */
import { describe, expect, it } from "vitest";
import { forwardHeaders } from "../../packages/web/src/dev-proxy-headers.js";

/** Node 交给回调的那一份形状（值可以是 string | string[] | undefined）。 */
type Raw = Record<string, string | string[] | undefined>;

describe("dev 代理转发上游响应头", () => {
  it("① 上游写的头一律转出去（安全头、文件名、以及任何将来才加的头）", () => {
    const raw: Raw = {
      "content-type": "application/octet-stream",
      "x-content-type-options": "nosniff",
      "content-disposition": 'attachment; filename="a.md"',
      // 一枚与本轮修复毫无关系的上游头 —— 它在，才等于「转发的默认是透传」。
      "x-accel-buffering": "no",
      etag: '"abc"',
    };
    const out = forwardHeaders(raw);
    expect(out["x-content-type-options"]).toBe("nosniff");
    expect(out["content-disposition"]).toBe('attachment; filename="a.md"');
    expect(out["x-accel-buffering"]).toBe("no");
    expect(out["etag"]).toBe('"abc"');
    expect(out["content-type"]).toBe("application/octet-stream");
  });

  it("② 只有 cache-control 被代理覆盖，content-type 缺省时补 JSON", () => {
    const withCache = forwardHeaders({
      "content-type": "image/png",
      "cache-control": "private, max-age=31536000, immutable",
    });
    // 覆盖生效……
    expect(withCache["cache-control"]).toBe("no-cache");
    // ……但没有越界：同一次调用的另一格原样保留。
    expect(withCache["content-type"]).toBe("image/png");

    const bare = forwardHeaders({});
    expect(bare["content-type"]).toBe("application/json; charset=utf-8");
    expect(bare["cache-control"]).toBe("no-cache");

    // 空串 content-type 不是「没有 content-type」—— 上游真这么发时不许被改写。
    const empty = forwardHeaders({ "content-type": "" });
    expect(empty["content-type"]).toBe("");

    // 上游把缓存头写成首字母大写时，覆盖必须【仍然】生效 —— 不是多挂一份。
    // writeHead 不查重，两份 cache-control 里浏览器听哪一份是不确定的。
    const caps = forwardHeaders({ "Cache-Control": "max-age=31536000" });
    expect(
      Object.keys(caps).filter((k) => k.toLowerCase() === "cache-control"),
    ).toEqual(["cache-control"]);
    expect(caps["cache-control"]).toBe("no-cache");
  });

  it("③ 逐跳头与 content-length 不转（那是上一跳连接的事）", () => {
    const raw: Raw = {
      "content-type": "text/event-stream",
      "transfer-encoding": "chunked",
      connection: "close",
      "keep-alive": "timeout=5",
      "proxy-connection": "keep-alive",
      upgrade: "websocket",
      "proxy-authenticate": "Basic",
      trailer: "Expires",
      te: "trailers",
      "content-length": "42",
      // Node 的类型里值可以是 undefined（未出现的头），这种格子不许变成键。
      "x-never-set": undefined,
    };
    const out = forwardHeaders(raw);
    for (const name of [
      "transfer-encoding",
      "connection",
      "keep-alive",
      "proxy-connection",
      "upgrade",
      "proxy-authenticate",
      "trailer",
      "te",
      "content-length",
      "x-never-set",
    ]) {
      expect(name in out, name + " 不该出现在转出的一侧").toBe(false);
    }
    // 同一次调用里，承重的那一枚照旧要过。
    expect(out["content-type"]).toBe("text/event-stream");
  });

  it("③ 大小写不敏感：上游写成 Transfer-Encoding / Content-Length 一样挡得住", () => {
    // 头名按 HTTP 是大小写不敏感的，而 Node 通常已归一成小写 —— 这一发钉的是
    // 【判定本身】认得不认得，不是钉 Node 的归一化行为（那是别人的契约，会变）。
    const out = forwardHeaders({
      "Transfer-Encoding": "chunked",
      "Content-Length": "7",
      "X-Content-Type-Options": "nosniff",
    });
    expect(out["x-content-type-options"]).toBe("nosniff");
    for (const name of ["transfer-encoding", "Transfer-Encoding"]) {
      expect(name in out, name).toBe(false);
    }
    for (const name of ["content-length", "Content-Length"]) {
      expect(name in out, name).toBe(false);
    }
  });

  it("④ 多值头原样保留（set-cookie 那一族不是单个字符串）", () => {
    const out = forwardHeaders({
      "x-my-multi": ["a", "b"],
    } as unknown as Parameters<typeof forwardHeaders>[0]);
    expect(out["x-my-multi"]).toEqual(["a", "b"]);
  });
});
