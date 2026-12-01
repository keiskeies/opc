/**
 * 事件形状 ⟺ 上线帧契约 的配平守卫（round445，0121）。
 *
 * ── 这一轴为什么存在 ──────────────────────────────────────────────
 * DomainEvent（packages/hub/src/events/bus.ts）声明「事件长什么样」，
 * feedItemSchema（packages/contracts/src/api.ts）声明「一帧上线之后长什么样」，
 * 而这两份声明今天【没有任何一处判据把二者放在一起比过】。0102 那条名单登记
 * feedItemSchema「零应用、契约先行」，登记的是 hub/src 那半边 —— 而闸其实早就立着了，
 * 只是立在消费端：packages/web 的 applyEvent 对每一帧跑 feedItemSchema.safeParse，
 * 解不开就【抛】，app.js 接住之后弹红条「帧不合法」+ 标 stale + 强制重拉快照。
 * 所以这道契约不是没被执行，是【被执行在了它坏掉时最贵的那一侧】：
 * 服务端一路把不合法的帧写到 socket 上，等浏览器自己发现。
 *
 * 0121 那发就是这么撞出来的：MeetingSummaryReady 的 taskId 声明成 string | null，
 * 生产者在会议没挂任务时写 null，而契约的 taskId 是 z.string().min(1).optional() ——
 * null 判不合法。一场【没有任务的会议散会】就让看板白刷一次快照。
 *
 * ── 判什么 ───────────────────────────────────────────────────────
 * 对 DomainEvent 每个变体声明的每一个成员，问契约两件事，两件事各一条规则：
 *  R1「这个键收不收 null」：直接拿 feedItemSchema 去 safeParse 一帧 { 必填键…, [k]: null }
 *     —— 收不收由 schema 自己回答，不由本文件猜。不收 ⇒ 声明里带 null 的变体违规。
 *  R2「这个键能不能缺席」：看它是否落在 schema 的必填键集合里。契约要求它必须在场、
 *     而声明把它写成可选（带 ?）⇒ 违规，因为那是一条【类型合法、帧不合法】的路：
 *     生产者照声明省掉这个键，消费端就判掉整帧。反过来（契约能缺席而声明必填）只是
 *     把口径收紧，不是缺陷，不报。
 * 今天的读数：两条都零违规（R1 的零违规是本轮修出来的，R2 一直是零）。
 *
 * ── 为什么判【声明的形状】而不是判运行期产物 ──────────────────────
 * 因为这条不变量【已经有类型背书】了：`FeedItemView = z.infer<typeof feedItemSchema>`，
 * 而 `taskId` 是 `.optional()` ⇒ 视图侧那一格是 `string | undefined`，null 不在值域里。
 * 把 DomainEvent 整个喂进一个 `DomainEvent & { seq: number }` 的赋值守卫，在 0121 之前的
 * 树上就红 —— 可那把尺子只能由 tsc 进程量，vitest 里量不到，而且它只覆盖【声明到视图】
 * 这一跳，与「生产者实际发出的是哪枚键」无关。所以这里判的仍是声明，但【预期来自 zod
 * 而不是硬编码】：哪天有人把契约改成 `.nullable().optional()`，R1 会跟着松口，
 * 守卫不会变成一把「守着旧口径的尺子」。
 *
 * ── 刻意不判的三格（都朝【会红】的方向坏）────────────────────────
 *  ① 类型位置写【别名】而非内联联合（`taskId: TaskIdOrNull`）：采不到值域里的 null，
 *     R1 对该成员漏判（假绿方向）。兜法见 ② —— 采集口径由合成阳性对照直接喂文本作证。
 *     本仓今天全是内联。
 *  ② 值域里的 null 写作 `string|null`（无空格）之外的怪形状（如带注释打断）：正则漏采
 *     ⇒ 与 ① 同向（漏判可空 ⇒ 可能假绿）。这一格由 ③ 的合成阳性对照兜住：
 *     判据函数吃的是【文本】，测试直接喂带 null 的合成文本，证明正则真的认。
 *  ③ 成员类型里出现 null 但【键名不在契约里】（passthrough 收下 null）：R1 不报。
 *     这是契约的真实语义（未知键整帧原样透传），不是漏判。
 *
 * ⚠ 名单条数不写死在本文件头：R1/R2 的违规集合随两侧任一改动而动。真实读数只在
 *   测试 ② 那一发逐字钉一次。
 */

/**
 * 上线帧契约的【最小结构类型】—— 为什么不在这里 `import type { ZodType } from "zod"`：
 * zod 只挂在 packages/contracts 的依赖上（node_modules 根没有它），test/arch 这一层
 * 解析不到，vitest 跑得动（类型 import 会被整行抹掉）但 tsc 会报 TS2307。这里只声明
 * 本文件真正用到的那一个方法，真实 feedItemSchema 结构上就满足它；同时这一层也保证
 * 判据函数不依赖 zod 的私有字段（哪天换契约库，本文件不用改）。
 */
export interface FrameContract {
  safeParse(data: unknown): {
    success: boolean;
    error?: {
      issues: readonly {
        path: readonly (string | number | symbol)[];
        message: string;
      }[];
    };
  };
}

/** 一条违规：哪个 kind 的哪个成员、踩了哪条规则、声明里那一段类型长什么样。 */
export interface ShapeViolation {
  readonly kind: string;
  readonly member: string;
  /** "null" = R1（契约不收 null 而声明带了 null）；"required" = R2（契约要求在场而声明写成可选）。 */
  readonly rule: "null" | "required";
  /** 从 bus.ts 采到的类型文本，用于报警时指认现场。 */
  readonly declared: string;
}

/** 一个变体里采到的一个成员声明。 */
export interface DeclaredMember {
  readonly name: string;
  readonly optional: boolean;
  readonly nullable: boolean;
  readonly typeText: string;
}

/** bus.ts 里 DomainEvent 联合的所在文件（相对仓库根）。 */
export const EVENT_UNION_FILE = "packages/hub/src/events/bus.ts";

/**
 * 从 bus.ts 文本里切出 DomainEvent 联合的【判别式区域】。
 * 形状照 test/arch/event-kind-producer.ts 的同名做法：从 `export type DomainEvent`
 * 起、到下一个 `export type` 止（联合自己不带分号之外的边界，这是最稳的一刀）。
 */
export function sliceDomainEventUnion(busText: string): string {
  let start = -1;
  let end = -1;
  for (const m of busText.matchAll(/export type \w+/gu)) {
    if (start === -1) {
      if (m[0] === "export type DomainEvent") start = m.index as number;
      continue;
    }
    end = m.index as number;
    break;
  }
  if (start === -1) return "";
  return busText.slice(start, end === -1 ? busText.length : end);
}

/**
 * 把一段区域按【顶层的 `|`】切成变体，顺带把注释与字符串整段抹平。
 *
 * 为什么不用现成的 stripComments 再 split("|")：联合里每个变体是多行 `{ … }`，
 * 而载荷里的字符串字面量与注释里出现的 `|`（「approved | rejected」这种人话）
 * 都会把一刀切的分隔符骗过。这里一次扫描同时干三件事：只在 brace 深度 0 处切、
 * 注释整段丢掉、字符串整段跳过。深度用 {} 计，圆角括号不计（本仓变体顶层没有 `(|A|B)`
 * 这种形状；真出现了后果是那个变体整块被切开 ⇒ 那个 kind 采不到 ⇒ ② 的具名读数变红）。
 */
export function splitVariants(region: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let buf = "";
  let i = 0;
  const push = (): void => {
    if (buf.trim() !== "") out.push(buf);
    buf = "";
  };
  while (i < region.length) {
    const c = region[i] as string;
    const n = i + 1 < region.length ? region[i + 1] : "";
    if (c === "/" && n === "/") {
      const nl = region.indexOf("\n", i);
      i = nl === -1 ? region.length : nl;
      continue;
    }
    if (c === "/" && n === "*") {
      const close = region.indexOf("*/", i + 2);
      i = close === -1 ? region.length : close + 2;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      const start = i;
      i += 1;
      while (i < region.length) {
        if (region[i] === "\\") {
          i += 2;
          continue;
        }
        if (region[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      // ⚠ 字面量整段【原样保留】（只跳过内容里的 `|`），不像注释那样丢掉：
      // kind 判别式就是字符串字面量，抹掉它等于每个变体都失去 kind ⇒ 全部采不到。
      buf += region.slice(start, i);
      continue;
    }
    if (c === "{" || c === "(") depth += 1;
    if (c === "}" || c === ")") depth -= 1;
    if (c === "|" && depth === 0) {
      push();
      i += 1;
      continue;
    }
    buf += c;
    i += 1;
  }
  push();
  return out;
}

/** 一个变体块里的 kind 字面量；采不到就不是变体（联合头部 `= {` 之前的那截）。 */
export function variantKind(variant: string): string | undefined {
  const m = /kind:\s*["']([A-Za-z_$][\w$]*)["']/u.exec(variant);
  return m?.[1];
}

/**
 * 一遍扫描产出【每个下标处的 brace 深度】，同时把注释与字符串覆盖区标成 -1。
 * 标 -1 的意义：成员采集只看深度 1 的真实代码字符，于是
 * `{ payload: { a: string | null } }` 里的 a（深度 2）与注释里手写的「taskId: xxx」
 * 都不会被当成顶层成员。
 */
function depthMap(text: string): Int32Array {
  const depths = new Int32Array(text.length).fill(-1);
  let depth = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i] as string;
    const n = i + 1 < text.length ? text[i + 1] : "";
    if (c === "/" && n === "/") {
      const nl = text.indexOf("\n", i);
      i = nl === -1 ? text.length : nl;
      continue;
    }
    if (c === "/" && n === "*") {
      const close = text.indexOf("*/", i + 2);
      i = close === -1 ? text.length : close + 2;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      i += 1;
      while (i < text.length) {
        if (text[i] === "\\") {
          i += 2;
          continue;
        }
        if (text[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (c === "{") depth += 1;
    if (c === "}") depth -= 1;
    depths[i] = depth;
    i += 1;
  }
  return depths;
}

/**
 * 采一个变体【顶层】的成员声明：深度 1 处出现的 `名字?:`，类型读到同深度的 `;`。
 * 嵌套对象里的字段（深度 2）不算事件的成员。
 */
export function collectMembers(variant: string): DeclaredMember[] {
  const depths = depthMap(variant);
  const out: DeclaredMember[] = [];
  const memberRe = /([A-Za-z_$][\w$]*)(\?)?\s*:/gu;
  for (const m of variant.matchAll(memberRe)) {
    const at = m.index as number;
    if (depths[at] !== 1) continue;
    const name = m[1] as string;
    if (name === "kind") continue;
    let end = variant.length;
    for (let j = at + m[0].length; j < variant.length; j += 1) {
      if (variant[j] === ";" && depths[j] === 1) {
        end = j;
        break;
      }
    }
    const typeText = variant.slice(at + m[0].length, end).trim();
    out.push({
      name,
      optional: m[2] === "?",
      nullable: /\|\s*null\b/u.test(typeText) || /\bnull\s*\|/u.test(typeText),
      typeText: typeText.slice(0, 80),
    });
  }
  return out;
}

/** 探针基架：一份除「被问的键」之外尽量合法的帧。 */
const PROBE_BASE: Readonly<Record<string, unknown>> = {
  seq: 0,
  kind: "__opc_shape_probe__",
};

/**
 * ⚠ 基架自己不合法 ⇒ 抛，不把读不到的读数折成任何一种颜色。
 * 哪天契约新增一个必填键而这个探针没带上，守卫必须当场停下来说「探针过期了」，
 * 而不是拿着解不开的帧回答「这个键收 null / 能缺席」—— 0120 那条
 * 「仪器坏了也报像样读数」在这里的对应格。
 */
function assertProbeFrame(frame: FrameContract): void {
  const parsed = frame.safeParse(PROBE_BASE);
  if (!parsed.success) {
    const issues = (parsed.error?.issues ?? [])
      .map((i) => String(i.path.join(".")) + " " + i.message)
      .join("；");
    throw new Error(
      "契约探针基架 " +
        JSON.stringify(PROBE_BASE) +
        " 本身就不是合法帧（" +
        issues +
        "）⇒ 探针的读数不可归因，先更新探针或确认契约必填集",
    );
  }
}

/**
 * 契约侧：问「这个键带 null 收不收」。
 * 只有【落在该键上的 issue】才算「不收」—— 别的键先崩了不能替它作答。
 */
export function toleratesNull(frame: FrameContract, key: string): boolean {
  assertProbeFrame(frame);
  const parsed = frame.safeParse({ ...PROBE_BASE, [key]: null });
  if (parsed.success) return true;
  return !(parsed.error?.issues ?? []).some((issue) => issue.path[0] === key);
}

/** 契约侧：这个键能不能缺席 —— 只用正面证据回答：删掉它仍然合法才算能缺席。 */
export function toleratesAbsence(frame: FrameContract, key: string): boolean {
  assertProbeFrame(frame);
  const rest: Record<string, unknown> = { ...PROBE_BASE };
  delete rest[key];
  return frame.safeParse(rest).success;
}

/**
 * 承重谓词：把两侧摆在一起，报出「声明的形状发出去会被自己那份帧契约判掉」的成员。
 * frame 由调用方注入（判据纯、可拿合成 schema 测承重，也躲开 zod 私有字段的版本耦合）。
 */
export function findShapeViolations(
  busText: string,
  frame: FrameContract,
): ShapeViolation[] {
  const region = sliceDomainEventUnion(busText);
  const declaredByKind: { kind: string; members: DeclaredMember[] }[] = [];
  for (const variant of splitVariants(region)) {
    const kind = variantKind(variant);
    if (kind === undefined) continue;
    declaredByKind.push({ kind, members: collectMembers(variant) });
  }
  const keys = [
    ...new Set(declaredByKind.flatMap((v) => v.members.map((m) => m.name))),
  ].sort();
  const tolerated = new Map<
    string,
    { nullable: boolean; optionalOk: boolean }
  >();
  for (const key of keys) {
    tolerated.set(key, {
      nullable: toleratesNull(frame, key),
      optionalOk: toleratesAbsence(frame, key),
    });
  }
  const out: ShapeViolation[] = [];
  for (const v of declaredByKind) {
    for (const m of v.members) {
      const t = tolerated.get(m.name);
      if (t === undefined) continue;
      if (m.nullable && !t.nullable) {
        out.push({
          kind: v.kind,
          member: m.name,
          rule: "null",
          declared: m.typeText,
        });
      }
      if (m.optional && !t.optionalOk) {
        out.push({
          kind: v.kind,
          member: m.name,
          rule: "required",
          declared: m.typeText,
        });
      }
    }
  }
  return out;
}

/** 人话报警：空串 = 两侧对上号了。 */
export function describeViolations(list: readonly ShapeViolation[]): string {
  if (list.length === 0) return "";
  const lines = list.map(
    (v) =>
      v.kind +
      "." +
      v.member +
      "（声明 " +
      v.declared +
      "）" +
      (v.rule === "null"
        ? " 契约不收 null，发出去会被 feedItemSchema 判成不合法帧（消费端：标 stale + 重拉快照）"
        : " 契约要求该键必须在场而声明写成可选 ⇒ 生产者照声明省掉它就整帧不合法"),
  );
  return (
    "DomainEvent 有 " +
    list.length +
    " 处成员的形状与上线帧契约对不上：\n" +
    lines.join("\n") +
    "\n「不属于某样东西」一律走【键缺席】（可选 + 非空串），别拿 null 凑必填。"
  );
}
