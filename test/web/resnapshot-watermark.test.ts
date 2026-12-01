/**
 * 补洞快照的 as_of_seq 必须来自服务端响应（0122）。
 *
 * 为什么要有这个文件：补洞（gap / 不合法帧 ⇒ resnapshot）是「快照 + 续订」恢复路径
 * 里唯一【不由 SSE 快照帧驱动】的那一格 —— 它走 REST `GET /tasks`，而 GET /tasks
 * 直到 0122 都不返回任何水位线。消费端于是拿自己的 `proj.cursor` 当 as_of_seq 补进去：
 * markGap 之后 cursor 【停在洞左沿】，`applySnapshot` 的 `Math.max(cursor, asOfSeq)`
 * 永远算不出一个越过洞的值 ⇒ 下一帧又判 gap ⇒ 又去重拉 ⇒ 永久重拉循环，直到整页刷新。
 *
 * 行为本身（快照 as_of_seq 越过洞 ⇒ 后续帧不再判 gap）由 test/web/hub-projection.test.ts
 * 那两发执行证据钉住；本文件守的是【app.js 的 resnapshot() 真的把响应里的 as_of_seq
 * 传给 applySnapshot，而不是把 proj.cursor 塞回去】—— 那是一行接线，且历史上一再
 * 被「顺手传自己手头有的数」写错（sse.ts 文件头、app.js:3458 附近都记着同族教训）。
 *
 * ⚠ 形状沿用同目录的源扫描守卫（group.js 顶层就 boot()、零 export，vitest 导不进来；
 * app.js 也是浏览器 ESM，app-loader 只能捞纯函数，resnapshot 碰 fetch 与全局 proj，
 * 进不了执行射程）。判别力自证放在最后一发。取材面用与 history-cursor-producer.test.ts
 * 同一份函数体提取（注释/字符串/模板全跳过的那个 integer 扫描）。
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..");
const APP_JS = join(REPO, "packages/web/public/app.js");
const src = readFileSync(APP_JS, "utf8");

/** 跳过单/双引号串，返回收尾引号的下标。 */
function skipQuoted(s: string, start: number, quote: string): number {
  for (let i = start + 1; i < s.length; i += 1) {
    if (s[i] === "\\") i += 1;
    else if (s[i] === quote) return i;
  }
  throw new Error("引号串没闭合，取材失败");
}

/** 跳过模板串（含 `${}` 里嵌的串），返回收尾反引号的下标。 */
function skipTemplate(s: string, start: number): number {
  for (let i = start + 1; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === "\\") i += 1;
    else if (ch === "`") return i;
    else if (ch === "$" && s[i + 1] === "{") {
      let depth = 1;
      i += 2;
      while (i < s.length && depth > 0) {
        const inner = s[i];
        if (inner === "\\") i += 1;
        else if (inner === '"' || inner === "'") i = skipQuoted(s, i, inner);
        else if (inner === "`") i = skipTemplate(s, i);
        else if (inner === "{") depth += 1;
        else if (inner === "}") depth -= 1;
        i += 1;
      }
      i -= 1;
    }
  }
  throw new Error("模板串没闭合，取材失败");
}

/** 取一个顶层函数声明的函数体（含首尾花括号）。 */
function functionBody(s: string, header: string): string {
  const at = s.indexOf(header);
  if (at < 0) throw new Error(`找不到 ${header}，取材失败`);
  const open = s.indexOf("{", at + header.length);
  if (open < 0) throw new Error(`${header} 没有函数体，取材失败`);
  let depth = 0;
  for (let i = open; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === "/" && s[i + 1] === "/") {
      i = s.indexOf("\n", i);
      if (i < 0) break;
    } else if (ch === "/" && s[i + 1] === "*") {
      i = s.indexOf("*/", i + 2) + 1;
    } else if (ch === '"' || ch === "'") {
      i = skipQuoted(s, i, ch);
    } else if (ch === "`") {
      i = skipTemplate(s, i);
    } else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return s.slice(open, i + 1);
    }
  }
  throw new Error(`${header} 的函数体没闭合，取材失败`);
}

/** resnapshot 的函数体 —— 补洞那一格的事实源。 */
function resnapshotBody(s: string): string {
  return functionBody(s, "async function resnapshot(");
}

/** applySnapshot 那段调用（含参数对象），从函数体里捞出来单独当禁词面。 */
function applyCall(body: string): string {
  return body.match(/applySnapshot\([\s\S]*?\n\s*\)/u)?.[0] ?? "";
}

describe("补洞快照的水位线读的是响应不是自报（0122）", () => {
  it("resnapshot 把响应里的 as_of_seq 传给 applySnapshot", () => {
    const body = resnapshotBody(src);
    // 读数这一格：值来自响应（含可选链写法 data?.as_of_seq）。
    expect(body).toMatch(/data\??\.as_of_seq/u);
    // 接线这一格：applySnapshot 收到的形参是上面那个变量（不是 proj.cursor）。
    expect(applyCall(body)).toMatch(/asOfSeq\b/u);
  });

  it("不再拿客户端自己的 proj.cursor 当水位线（自报 = 停在洞左沿）", () => {
    const body = resnapshotBody(src);
    // 只禁 applySnapshot 那一格：resnapshot 其它地方碰 proj 是合法的。
    expect(applyCall(body)).not.toMatch(/proj\.cursor/u);
  });

  it("非法水位线走【报错 + 不补洞】分支，NaN/undefined 不进 applySnapshot", () => {
    const body = resnapshotBody(src);
    const assign = body.match(/const asOfSeq = ([^;]+);/u)?.[1] ?? "";
    expect(assign).toMatch(/data\??\.as_of_seq/u);
    expect(body).toMatch(/Number\.isInteger\(asOfSeq\)/u);
    expect(body).toMatch(/asOfSeq < 0/u);
    // 报错必须是【看得见的】（feedSay 红 pill），不是静默吞掉 —— 否则症状
    // 又是一句「任务不见了」，没线索（0122 判据：静默 = 不可诊断）。
    expect(body).toMatch(/feedSay\(/u);
    // 守卫与 applySnapshot 之间隔着 return：非法分支不碰 applySnapshot。
    const guardAt = body.indexOf("Number.isInteger(asOfSeq)");
    const snapAt = body.indexOf("applySnapshot(");
    expect(guardAt).toBeGreaterThan(0);
    expect(snapAt).toBeGreaterThan(guardAt);
    expect(body.slice(guardAt, snapAt)).toMatch(/return;/u);
  });

  it("判别力自证：旧接线（自报 proj.cursor）真的会红、本判据不是空转", () => {
    const oldBody = `async function resnapshot() {
  const { status, data } = await api("GET", "/tasks");
  if (status !== 200) return;
  setProj(
    applySnapshot(proj, {
      tasks: data.tasks,
      asOfMs: Date.now(),
      asOfSeq: proj.cursor,
    }),
  );
}`;
    // 判据 1/3 的读数：旧形状【压根不读响应水位线】⇒ 这两发都会红。
    expect(oldBody.match(/data\??\.as_of_seq/u)).toBeNull();
    expect(oldBody.match(/Number\.isInteger\(asOfSeq\)/u)).toBeNull();
    // 判据 2 的禁词：旧形状确实把 proj.cursor 写进了 applySnapshot 参数。
    expect(applyCall(oldBody)).toMatch(/proj\.cursor/u);
  });
});
