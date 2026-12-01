/**
 * 开发代理转发上游响应头的那一格映射，单独住在这里。
 *
 * 拆出来不是为了整洁，是为了【能被测】：dev-server.ts 末尾有 server.listen()，
 * import 进来就会真开一个端口（dev-sign.ts 当年同样理由拆过一次，见它文件头）。
 *
 * ── 这一格的形状是被一条红测试逼出来的 ─────────────────────────
 * 修之前它压根不是一格 —— 而是 proxy() 里手写的两个键：
 *   { "content-type": …, "cache-control": "no-cache" }
 * 后果是 Hub 侧写的任何其它头都在代理处静默消失：x-content-type-options（资产
 * 交付的 MIME 降级声明）到不了浏览器，content-disposition（导出文件名）也到不了。
 * 两端代码都写得对，而界面上没有任何痕迹 —— 本仓记过至少三次的那一族「接线漏了
 * 但没人看见」。
 *
 * 所以这里的默认是【透传】，覆盖要逐名写出来。名单式的转发白名单是反向的形状：
 * 它今天会漏掉 nosniff，明天会同样漏掉 x-frame-options 或 CSP，而每次的症状都是
 * 「什么都没坏」。
 */
import type { IncomingHttpHeaders } from "node:http";

/**
 * 逐跳头（RFC 9110 §7.6.1 那一族）：描述的是【这一段连接】，不是消息内容，
 * 因此不能原样转给下一跳。
 *  - transfer-encoding 转出去 = 在 Node 自己已经套好的分帧上再声明一层，收到的一方
 *    看到矛盾的分帧声明；
 *  - keep-alive / upgrade / proxy-connection 同理，且 proxy-connection 是历史上的
 *    请求走私帮凶，任何时候都不该出现在转出的一侧。
 * content-length 不在这一族，但这里也不转：本代理一律按流透传（SSE 靠这个才活着），
 * Node 会自己套 chunked —— 照抄上游的 content-length 再叠一层 chunked，是对端最易读错的组合。
 */
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

export function forwardHeaders(
  raw: IncomingHttpHeaders,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    // 键归一成小写再落盘。Node 解析报文头时已经这么做了，但【不能靠它】：
    // 下面两条覆盖（cache-control、缺省 content-type）写的都是小写键，
    // 若上游以 "Cache-Control" 的形态进来，两份就会同时挂在 writeHead 上 ——
    // writeHead 不查重，浏览器收到两个 cache-control。归一化让覆盖真的是覆盖。
    const lower = name.toLowerCase();
    if (HOP_BY_HOP.has(lower) || lower === "content-length") continue;
    out[lower] = value;
  }
  // 开发面：本地改一行就要刷得出来，所以缓存策略由代理定，覆盖上游那一句。
  out["cache-control"] = "no-cache";
  if (out["content-type"] === undefined) {
    out["content-type"] = "application/json; charset=utf-8";
  }
  return out;
}
