/**
 * 决策文档里的「文件:行号」引用会漂移，而且漂移逃过全部现有检查。
 *
 * 一条 foo.ts:150 写下去，就等于对那一行的内容下了一个隐式断言，却没有任何东西守着它。
 * 2026-11-08 真漂过一次：往 step-tx.test.ts 插入 38 行测试（提交 8f181cc），把 0006 里引用的
 * 两个行号推到了别的语句上。目标行【非空】，所以「越界」和「空行」都抓不到；注释不参与编译，
 * tsc 无感；它不是断言，测试也无感。0006 §7 第 1 条立过「写引用时同时写下核查命令」，可「记得去核实」
 * 正是那条规矩要消灭的东西 —— 所以这里把「目标行的内容」变成显式快照：行号一漂，立刻变红。
 *
 * 取舍一：只认完整形态 foo.ts:123。同一行里的缩写续写（写完 a.test.ts:276 之后接着写 :261）
 * 【不覆盖】。理由不是省事，是它无法可靠地从文本里挣出来：决策文档里的 JSON 样例同样长着 :42
 * 的样子，把它们当引用会造出大量假阳，而假阳一多，守卫就会被人关掉（0007 §4.1 记的正是这个
 * 代价：假红比假绿更贵，因为人会动手关掉它）。缩写引用紧跟在同一句的完整引用后面，漂一起漂、
 * 改一起改，这部分由人工承担。
 *
 * 取舍二：更好的写法本来是把行号换成可 grep 的特征串（0006 里那三处本轮就是这么改的）。本守卫不
 * 负责把谁的写法改掉，它只保证「行号一旦漂移立刻变红」，而不是等下次有人恰好记得去读那一行。
 *
 * SNAP 是快照。它【应当】随被引用文件的真实改动一起更新：那是唯一诚实的更新时机 —— 你在改代码，
 * 顺手看到快照红了，才需要去核对那句引用还成不成立。不要写自动重写快照的脚本：那等于把这条守卫
 * 变成它要防止的东西。
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const NL: string = String.fromCharCode(10);
const ROOT: string = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

// 不在仓库源码树里的引用：@langchain/core 的构建产物，行号随发版漂移，允许存在但必须在这里报名。
// 不在名单里又找不到文件，就当作【写错了的文件名】报出来 —— 决策文档里写一个不存在的路径，与本
// 守卫要抓的是同一类假事实。
const EXTERNAL: ReadonlySet<string> = new Set(["outputs.d.ts"]);

const FILE_REF: RegExp =
  /([A-Za-z0-9_./-]+[.](?:ts|tsx|mts|cts|js|mjs|cjs|md|sql))[:]([0-9]+)/g;

type Ref = { doc: string; file: string; ln: number };
type Problem = { key: string; why: string };

function walk(dir: string, out: string[]): void {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (
      e.name === "node_modules" ||
      e.name === ".git" ||
      e.name === ".tmp" ||
      e.name === "dist"
    ) {
      continue;
    }
    const p: string = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(relative(ROOT, p).split(sep).join("/"));
  }
}

function repoNames(): string[] {
  const out: string[] = [];
  walk(ROOT, out);
  return out.sort();
}

function decisionDocs(): Map<string, string> {
  const m: Map<string, string> = new Map();
  const docs: string[] = [];
  walk(join(ROOT, "docs"), docs);
  const collisions: string[] = [];
  for (const rel of docs
    .filter((p: string): boolean => p.endsWith(".md"))
    .sort()) {
    // 键用【基名】：SNAP 里那 300 多条键的既有形状就是 `<基名>>文件:行号`，改成相对路径会把
    // 全部历史键一次性判成孤儿 —— 那不是修守卫，那是把守卫的证据全清了。
    // 代价是基名必须唯一，所以唯一性当场判（见下）。
    const short: string = rel.split("/").pop() ?? rel;
    if (m.has(short)) collisions.push(short);
    m.set(short, readFileSync(join(ROOT, rel), "utf8"));
  }
  // 语料从「手挑三份」换成「docs/ 递归全量」，理由不是省事，是这一族缺口连着补了三级：
  // decisions/*.md（一直有）→ 主设计文档（round288 实测 5 条引用、其中 2 条当场就是坏的）
  // → INDEX（23 条、此前一条读者都没有）。每一级的动作都是「发现漏了一份 ⇒ 手工加一个键」，
  // 而**手工加的语料表没有任何东西判【漏】这件事** —— 只覆盖一半的守卫，它对没覆盖的那一半
  // 给出的「全绿」是**范围**的绿、不是**结论**的绿，而这两件事在终端上长得一模一样。
  // 现在新增一份带坐标的文档 ⇒ 它的坐标进语料 ⇒ 要么补快照，要么红。缺口的判定从「我来数」
  // 变成「门禁判」。round288 现跑：docs/ 下 73 份 .md，31 份含坐标，未覆盖 0 份。
  // ⚠ 键是基名而目录树里可能重名 ⇒ 重名会让后读的把先读的【静默顶掉】（Map.set 不报错），
  //   那是比重复更难发现的一种失效：语料少一份，而没有任何一发会红。所以它必须当场判。
  //   round288 现跑：73 份 .md 的基名零重复（`find docs -name '*.md' | sed 's|.*/||' | uniq -d`）。
  expect(collisions).toEqual([]);
  return m;
}

function extractRefs(docs: Map<string, string>): Ref[] {
  const refs: Ref[] = [];
  for (const [doc, text] of docs) {
    const lines: string[] = text.split(NL);
    for (const l of lines) {
      FILE_REF.lastIndex = 0;
      let m: RegExpExecArray | null = FILE_REF.exec(l);
      while (m !== null) {
        refs.push({ doc, file: m[1] ?? "", ln: Number(m[2]) });
        m = FILE_REF.exec(l);
      }
    }
  }
  return refs;
}

function keyOf(ref: Ref): string {
  return ref.doc + ">" + ref.file + ":" + ref.ln;
}

// 歧义要报：只写基名而有多个同名文件，说明这条引用没指定清楚是哪一个。
function resolveTarget(file: string, names: string[]): string | undefined {
  const direct: string[] = names.filter(
    (p: string): boolean => p === file || p.endsWith("/" + file),
  );
  if (direct.length === 1) return direct[0];
  if (direct.length > 1) return undefined;
  const base: string = file.split("/").pop() ?? "";
  const byBase: string[] = names.filter((p: string): boolean =>
    p.endsWith("/" + base),
  );
  return byBase.length === 1 ? byBase[0] : undefined;
}

function verify(
  docs: Map<string, string>,
  names: string[],
  read: (rel: string) => string | undefined,
  snap: Record<string, string>,
): Problem[] {
  const problems: Problem[] = [];
  const seen: Set<string> = new Set();
  for (const ref of extractRefs(docs)) {
    if (ref.file === "" || EXTERNAL.has(ref.file)) continue;
    const key: string = keyOf(ref);
    const rel: string | undefined = resolveTarget(ref.file, names);
    if (rel === undefined) {
      problems.push({ key, why: "仓库里找不到该文件，或同名歧义没指定目录" });
      continue;
    }
    seen.add(key);
    const src: string[] | undefined = read(rel)?.split(NL);
    if (src === undefined) {
      problems.push({ key, why: "读不到目标文件" });
      continue;
    }
    if (ref.ln < 1 || ref.ln > src.length) {
      problems.push({ key, why: "越界：目标文件只有 " + src.length + " 行" });
      continue;
    }
    const text: string = (src[ref.ln - 1] ?? "").trim();
    if (text === "") {
      problems.push({ key, why: "目标行是空行，引用没有内容可指" });
      continue;
    }
    const want: string | undefined = snap[key];
    if (want === undefined)
      problems.push({
        key,
        why: "快照里没有这条引用（新增，或文档里已被改写）",
      });
    else if (want !== text)
      problems.push({
        key,
        why: "目标行内容与快照不符：快照 [" + want + "] 现在是 [" + text + "]",
      });
  }
  for (const key of Object.keys(snap)) {
    if (!seen.has(key))
      problems.push({ key, why: "快照里有，文档里已经没有这条引用" });
  }
  return problems;
}

const SNAP: Record<string, string> = {
  // 0041（引擎入口 work / decide）新写的一条，登记同轮完成（0006 §7-40 那条规矩）。
  // 先在 cards.test.ts 里 `sed -n '448p'` 读原文再抄，不从 0041 正文里复制措辞。
  // 键写【裸名】是实测过的：仓库里叫 cards.test.ts 的只有 packages/hub/test/approvals/ 那一个，
  // 而同一篇 §9 那条 `db/driver.ts` 必须带目录 —— 那正是本篇记的坑（多出一个同名文件）。
  // 这一条是**活坐标**：0041 §4 的论据是「卡片审计那行的 payload 形状跨生产者共用」，
  // 而那个形状的唯一钉子是这一行按【顶层键】读 approval_type ——
  // 有人把它改成嵌一层的读法，快照就该红，逼他重读 §4 那个「共用 kind 掩盖不共用部分」的坑。
  "0041-engine-entry-work-and-decide.md>cards.test.ts:605":
    'expect(payload["approval_type"]).toBe("escalation");',
  // 0025（Task 6.1 常驻 Hub）新写的一条。先在目标文件里 `sed -n '385p'` 读原文再抄，
  // 不凭记忆。写全路径与 0013/0016 那几组保持一致（基名这里其实也能唯一解析）。
  // 这一条是**活坐标**：0025 §0 的论据是「patrol.ts 自己明写了调度不属于它」，
  // 而那句话的价值全在【那一行现在还写着那句话】—— 有人把注释删了或改成「这里应该有调度」，
  // 快照就该红，逼他重读 §0。
  "0025-resident-hub-and-four-silent-bugs-i-wrote.md>packages/hub/src/heartbeat/patrol.ts:401":
    "* ⚠ 这里【故意】不 setInterval。调度（什么时候醒）属于常驻进程，",
  // 0016（Task 3.7）本轮新写的六条。同样是先在目标文件里 `sed -n '<n>p'` 读原文再抄。
  // 六条都写**全路径**，但**不是因为歧义** —— 实测这四个基名（role-memory.ts / real-deps.ts /
  // recorder.ts / audit-interrupt.test.ts）在仓库里各只有 1 个命中，写基名也能解析。
  // 我一开始在这里写的理由是「recorder.ts 有歧义」，那是没查就写的（0016 §6 那一族的当场复发）。
  // 真实理由只是【与 0013 那组的全路径写法保持一致】，而基名形态本身是合法的：
  // 0013 里同一行被引用两次（一次全路径、一次基名），所以那边**两条都要登记**。
  // 0016 那一组的行号在 Task 4.1 这一轮整体下移（role-memory +22、real-deps +123、
  // recorder +10 行）。逐条 sed -n '<n>p' 重读现场确认【引用的还是同一行、内容一字未变】
  // 之后才改的坐标 —— 不是按 diff 行数推算的（推算出来的那个数一旦中间还有别的改动就错，
  // 而本轮 real-deps.ts 恰好就不止一处改动）。这是本守卫第【五】次抓同一件事。
  //
  // ⚠ 这一格与下面两格（:587 / :703）后来又漂过一次，而这一次是【本文件改的那一发自己顶的】：
  // O3 把 is_decision 加成 GROUP BY 维度、又在文件尾加了今日探针，
  // role-memory.ts 上方净增一百多行 ⇒ 691→803 / 506→587 / 622→703。
  // ⚠ 而这三个数【在本篇写下之后又漂了一次】（803→834 / 587→618 / 703→734，增量 +31 三格相同，
  //   加的是文件头那三条实测的【现状】改写）—— 也就是说这段注释本身正在变成
  //   它自己所描述的那种东西：一句关于当前位置的、写给未来的人的谎。
  //   留着它，因为它比"这里有个坐标"多说了【为什么会有第二次】。
  // 上面那句"不是按 diff 行数推算的"因此不是空话 —— 推算会得到 691+112=803 而真是 803，
  // 但另一格 506→587 差 81、622→703 差 81，两处增量【不同】，按文件总增量推算必错一个。
  // 三条都是重新 sed -n 读出来再抄的。
  "0016-parallel-branches-role-memory-and-an-assertion-engine-that-saw-nothing.md>packages/hub/src/memory/role-memory.ts:860":
    'has_review_decisions: decisions.some((r) => r.action === "review_decision"),',
  "0016-parallel-branches-role-memory-and-an-assertion-engine-that-saw-nothing.md>packages/hub/src/http/real-deps.ts:300":
    'action: "approval",',
  // 291 → 298 是 0043 顶走的（real-deps.ts 文件头那条引擎 import + 适配器 +
  // 选路那一段，共 +156/-17）。但这一格真正的变化【不是行号】：
  // 0043 之后默认装配的 CEO 决策写在 engine/approve.ts，real-deps 这条
  // applyDecision 只在【显式交了图工厂】时才被走到。
  // 所以下面两格是【新增】而不是漂移 —— 它们把「同一个 action 值有两条写入路径」
  // 这件事钉在快照上：只留 real-deps 那一格的话，下一个读 0016 §4 的人
  // 会以为默认路线上没有写入方（0042 §7 抓的就是这一族：坐标没坏，指的东西换了）。
  "0016-parallel-branches-role-memory-and-an-assertion-engine-that-saw-nothing.md>packages/hub/src/engine/approve.ts:437":
    "action: KIND_TO_ACTION.ApprovalDecided,",
  "0016-parallel-branches-role-memory-and-an-assertion-engine-that-saw-nothing.md>packages/hub/src/events/recorder.ts:38":
    'ApprovalDecided: "approval",',
  // ── 0043 自己的五格活坐标 ────────────────────────────────────────────
  // 这四格合起来是 0043 §1 那句「报错教的那一步在这台机器上跑不起来」的【全部证据】：
  // cli.ts 顶层 import @langchain（本机装不上）⇒ hub resume 不可达 ⇒ 那次失败的副作用不可撤销。
  // 哪天 langchain 能装了、或者 cli.ts 拆出 langchain-free 的入口（那正是该做的事），
  // 第一格会红 —— 那时要改的不是快照，是 0043 §1 整段的结论。
  "0043-default-value-should-be-the-one-that-runs-and-a-500-that-lied-about-replaying.md>src/cli.ts:28":
    'import { Command } from "@langchain/langgraph";',
  // HUMAN_EDGES 的类型那一行。0043 §6「只有 approve 有出边」这条现状的落点：
  // 出边这个维度的类型是 Partial<Record<"approve", …>> —— 不是运行时忘了填，是类型上就只有这一个键。
  // round380 坐标 288→356 + 换值：全仓 format 把这个返回类型折成三行，声明起点仍在，
  // 「只有 approve」的类型主张搬到了第二行 ⇒ 快照改钉【含那条主张的那一行】现状。
  "0043-default-value-should-be-the-one-that-runs-and-a-500-that-lied-about-replaying.md>dispatch.ts:357":
    'Partial<Record<TaskState, Partial<Record<"approve", HumanEdge>>>>',
  // 0043 §7 那张表的第三行：0016 那一格的【当前】落点。
  // 同一节里 0016 键下还有一格 real-deps.ts:298 —— 那是 applyDecision，
  // 只在【显式交了图工厂】时才被走到。两格一起读才说明
  // 「同一个 action 值今天有两条写入路径」这件事（0016 §4 那句话的结论没变，
  // 但只查一处会得出「默认路线上没有写入方」这个错结论）。
  "0043-default-value-should-be-the-one-that-runs-and-a-500-that-lied-about-replaying.md>engine/approve.ts:437":
    "action: KIND_TO_ACTION.ApprovalDecided,",
  // ── round332：0043 §7 那格「（现在在第 298 行）」改成冒号形态带的两格 ──────
  // 原句把【写入点】的坐标挂在【函数名】后面，读起来像「函数在 298 行」而 298 是
  // 函数体内那句 action（函数本体在 237）。两格分别是那两个事实本身；
  // 与 0016 键下那格 real-deps.ts:298 指同一行、主张不同，所以两格都要在。
  "0043-default-value-should-be-the-one-that-runs-and-a-500-that-lied-about-replaying.md>http/real-deps.ts:300":
    'action: "approval",',
  "0043-default-value-should-be-the-one-that-runs-and-a-500-that-lied-about-replaying.md>http/real-deps.ts:239":
    "export async function applyDecision(",
  "0043-default-value-should-be-the-one-that-runs-and-a-500-that-lied-about-replaying.md>recorder.ts:38":
    'ApprovalDecided: "approval",',
  // ── 0043 §10 补写那一节时带出的三条（本轮新登记，同 0006 §7-40 那条规矩：同轮登记）──
  // 这三格里【只有第一格是产品的行】，后两格指的是注释本身 —— 那两格守的是
  // 「注释里那句『实测（0043 §10）events 表零行』还在不在」。听起来没价值，
  // 而 0043 §10 的整段结论就是那一行探针实测：注释被删或被改写成"应该是零行"，
  // 结论的证据就没了，而没有任何一条测试会因为注释消失而红。
  // ⚠ recorder.ts 这一格本轮漂过一次（52 → 现在的 52 是对的，而它一度被误写成
  //   "MEMORY_ROWS_SQL 在那儿"）：那句话的**注释**在 recorder.ts:51，**SQL** 在
  //   role-memory.ts:222。同一个事实的两个出处，指错一个就会让人去改错的那个文件。
  "0043-default-value-should-be-the-one-that-runs-and-a-500-that-lied-about-replaying.md>recorder.ts:52":
    'RoleTurnReported: "tool_call",',
  // ⚠ 这两条【必须带目录】：`charter.ts` 与 `charter.test.ts` 在仓库里各有两个命中
  //   （contracts/src 与 hub/src/engine；hub/test/roles 与 hub/test/engine），
  //   裸基名会被 resolveTarget 判成歧义而红 —— 那正是 0043 §5 自己记下的那个坑复发。
  "0043-default-value-should-be-the-one-that-runs-and-a-500-that-lied-about-replaying.md>engine/charter.ts:470":
    "// 那些情况 costCents 恒为 0，探针实测（0043 §10）——",
  "0043-default-value-should-be-the-one-that-runs-and-a-500-that-lied-about-replaying.md>test/engine/charter.test.ts:396":
    "* 那些情况 costCents 恒为 0，实测（0043 §10）events 表【零行】。",
  // ── 0044（章程泵）这一组五格 ──────────────────────────────────────────
  // 前三格是【产品事实的出处】：任务一落地就在 CHARTER_PENDING（第一格，
  // 0044 §0 那条死路的起点）、起草一轮硬超时 180 秒（第二格，0044 §4 那条
  // 「起草比心跳慢三倍」的设计事实的另一半）、跳过那一轮的计数器（第三格，
  // 0044 §4 里我【撤回】了"静默跳过"那个说法，撤回的依据就是这一行 + 它下面那句 onError）。
  // 三格都是活坐标：被删或被改，0044 §0/§4 的结论跟着失效。
  "0044-charter-pump-where-do-cards-come-from-and-what-a-zero-cost-failure-costs.md>http/real-deps.ts:572":
    '"INSERT INTO tasks (id, parent_id, title, status, assigned_role, current_node, " +',
  // 坐标本轮从 :88 漂到 :111（同文件头部加了「今天唯一生效的安全边界」那段说明，+23 行）。
  // 这一格【内容没变、只有行号动】，正是快照最该被更新的那一种：内容串照抄不动，
  // 只把 key 换掉 —— 若顺手把内容也换成新行的样子，快照就再也证不了「那句话指的是同一段代码」。
  // ⚠ 第一次登记的是 :106，第二次是 :109，两次都被这条守卫判红：106 那行是裸一句 `}`，
  // 109 那行是 `timedOut = true;`。这不是守卫在闹脾气 —— 是我在同一个文件上边改边数，
  // 每次数完又往头部加了两行。**坐标要等那个文件停手之后再数**（详见 0044 §4 那段）。
  // 也正因为 key 存行号而值存内容，"看着像"的行号一个都混不过去。
  // round363 坐标 +13：T6 的 --model 接线（RoleRunInput 的 model 格 + args 那一段）
  // 插在超时支上方，本行一字未变 —— 与 round305 那一次同剧本（重试判据插楼）。
  "0044-charter-pump-where-do-cards-come-from-and-what-a-zero-cost-failure-costs.md>engine/claude.ts:229":
    "}, i.timeoutMs ?? 180_000);",
  "0044-charter-pump-where-do-cards-come-from-and-what-a-zero-cost-failure-costs.md>serve/timer.ts:350":
    "skipped++;",
  // 0044 §9.2 第 1 条那条【证伪】的证据：CLI 那条路早就真跑过子进程，
  // 所以"本机验不了真子进程"那句从一开始就不成立。判的是【那一发用例真的存在】——
  // 它一旦被改名或删掉，那条证伪就失去出处，而文档会替它继续说话。
  "0044-charter-pump-where-do-cards-come-from-and-what-a-zero-cost-failure-costs.md>engine/work.test.ts:612":
    'it("CHARTER_PENDING ⇒ 起一轮起草、建出一张 charter 卡、任务【原地不动】、退出 0", async () => {',
  // ⚠ 后两格与前两格【形状不同】，这一点是这一组的内容而不是附带说明：
  // 它们不是"证据的出处"，而是 0044 §6 那条【撤回】里被点名"指错了"的坐标 ——
  // 文档引用它们正是为了说【这一行并不支持我原来那句话】。
  // 那还要不要登记？要。因为那条撤回自己做了一条**可核对的主张**
  // （"today.ts:41 是一句 import 注释"、"sse.ts:48 讲的是 seq 去重"），
  // 而快照正是让这种主张可核对的东西：有人把今天这两行挪走或改写，
  // 撤回那句话里"指错指在何处"的部分就过期，快照红 ⇒ 逼回来重读 §6。
  // 反过来说：如果因为"它们反正不是证据"就不登记，那条撤回就变成一句
  // 【只有作者读过、谁也无法复算】的话 —— 恰是 0016 §1 那族最难查的形状。
  "0044-charter-pump-where-do-cards-come-from-and-what-a-zero-cost-failure-costs.md>overview/today.ts:39":
    "// —— 同 `blocked_statuses` 那条「判据随响应发出」的立场。",
  "0044-charter-pump-where-do-cards-come-from-and-what-a-zero-cost-failure-costs.md>http/sse.ts:48":
    "/** 已经发出去的最大 seq。去重的唯一判据 —— 不看内容、不看 kind，只看 seq。 */",
  // 239 → 249：同一次改动带下来的漂移。engine/ 加第 9 个事件 kind RoleTurnReported 时
  // 往 KIND_TO_ACTION / targetOf 各加一条 case（+10 行），把 DEFAULT_ACTOR 顶下去。
  // 0016 §4 整段的论据是「节点执行的事件 actor 落成 system/hub」，那一行是它的出处，
  // 所以它必须跟着漂而不是删掉。
  // 347 → 393：round365 的「群角色上层」§5 那 9 个新 kind 把 targetOf 推长 26 行。
  // 393 → 405：同文件的会议补票（第 19、20 个 kind：KIND_TO_ACTION 两支 case +
  // targetOf 并入一支 case）再推 12 行。第 3 次撞红，仍是「表尾加 case」的必然结果。
  "0016-parallel-branches-role-memory-and-an-assertion-engine-that-saw-nothing.md>packages/hub/src/events/recorder.ts:417":
    'const DEFAULT_ACTOR = { actorType: "system", actorId: "hub" } as const;',
  "0016-parallel-branches-role-memory-and-an-assertion-engine-that-saw-nothing.md>packages/hub/test/graph/audit-interrupt.test.ts:187":
    'expect(r[0]?.actor_type).toBe("system");',
  // 下面两条是 §4 那两个漏洞的**修法现场**。它们必须是活坐标：0016 §4 整段的论据是
  // 「判据写在哪一层粒度上决定了漏不漏」，而判据一旦被人从行级挪回桶级，
  // 那两行的内容必然变 —— 快照红的时候，正是该重读 §4 的时刻。
  "0016-parallel-branches-role-memory-and-an-assertion-engine-that-saw-nothing.md>packages/hub/src/memory/role-memory.ts:633":
    "const strategic =",
  "0016-parallel-branches-role-memory-and-an-assertion-engine-that-saw-nothing.md>packages/hub/src/memory/role-memory.ts:756":
    "const ceoReadingOwn =",
  // 0015（Task 3.6）本轮新写的引用。逐条在被引用文件里 sed -n '<n>p' 读过原文再抄，
  // 不是从 0015 正文里复制措辞 —— 那等于让快照抄文档，守卫当场失效。
  // 其中 `org/commit.ts:109` 在同一篇里出现两次（表格 ①、§3 末），快照按 key 去重，一条即可。
  // 坐标顶漂账：107（原）→ 108（round292，那文件上面插了一条 import）→
  // 109（round294，`applyChangeToGraph` 的函数头加了三行 ⚠）。同一文件第二次顶漂同一格，
  // 值得记一句：一条【靠行号】成立的引用，漂一次是意外，漂两次说明那个文件头部一直在长。
  "0015-charter-editor-and-two-sources-of-budget.md>org/commit.ts:113":
    '"INSERT INTO role_charters (id, role_id, version, config, effective_from, created_by) " +',
  // 0015 §8 第三条引的是「bump 逐字复制上一版 config」那一句。正文写的是 368-374 这个区间，
  // 而提取器只认区间起点（取舍一），所以快照按 368 登记。
  // 顶漂账同上一条：304-310（原）→ 323-329（round292）→ 368-374（round294，
  // 漂得多是因为 `everyNodeDeclaresModelFamily` 那一跳的注释本轮重写过，+28 行）。
  "0015-charter-editor-and-two-sources-of-budget.md>org/commit.ts:378":
    "const config = JSON.parse(prev.config) as Record<string, unknown>;",
  "0015-charter-editor-and-two-sources-of-budget.md>0001_init.sql:144":
    "CREATE TABLE role_charters (",
  "0015-charter-editor-and-two-sources-of-budget.md>http/task-view.ts:108":
    'consumed_cents: Number(r["consumed_cents"] ?? 0),',
  // 【round272 坐标 +11】tracker.ts 头部给三条 SQL 的导出加了说明块 ⇒ 下面两条同键一起漂。
  "0015-charter-editor-and-two-sources-of-budget.md>tracker.ts:248":
    "const breached = before <= limit && after > limit;",
  "0015-charter-editor-and-two-sources-of-budget.md>bus.ts:58":
    '| { kind: "BudgetPaused"; taskId: string; spentUsdCents: number }',
  "0015-charter-editor-and-two-sources-of-budget.md>tracker.ts:253":
    "taskId: input.taskId,",
  "0015-charter-editor-and-two-sources-of-budget.md>contracts/evidence.ts:192":
    'dev_to_test: "code_diff",',
  "0006-cli-resume-and-identity.md>graph/thread.ts:24":
    // round380 换值（坐标未动）：format 把返回类型折成三行，函数签名仍在 24 行。
    "export function threadConfig(taskId: string): {",
  "0006-cli-resume-and-identity.md>graph/thread.ts:27":
    "return { configurable: { thread_id: taskId } };",
  "0006-cli-resume-and-identity.md>src/cli.ts:5":
    "* 验收对象是【命令行退出码】，必须能被真子进程执行来验证。计划 V13 实测过 ——",
  // 坐标漂过【两次】（原 :479 → :586 → :621）。第一次是 O1-1 的桩写权限守卫插进
  // cli.ts 上半部；第二次是 O1-2 之后 cmdRun 尾部那段「桩图跑到 END vs 等人批准」
  // 的分叉插在同一文件更靠上的位置。同一个形状：cli.ts 里任何一处上半部的插入都会
  // 把下面整体推下去。
  // round363：键全体换成 src/cli.ts 形态 —— 新建的 executors/cli.ts 让裸基名变成
  // 同名歧义，守卫按纪律拒答（resolver 不替文档猜指的是哪一个）。行号【一发都没动】，
  // 动的是限定段：这不是坐标漂了，是仓库里多了一个同名文件。
  // 只换 key，内容串照抄【含那两个转义反斜杠】—— 内容里那对 \\n 正是这一行
  // 值得钉的地方（它拼的是"错误 + 用法"两段，写法写错就少一个空行）。
  "0006-cli-resume-and-identity.md>src/cli.ts:624":
    'io.error("错误：" + p.error + "\\n\\n" + USAGE + "\\n");',
  "0006-cli-resume-and-identity.md>write-queue.test.ts:208":
    'it("失败之后立刻 close()：不得重抛旧失败，且必须真的关掉连接", async () => {',
  // §7-39 里为了举证【真正的消费者一掏空就红】而写下的坐标；登记同轮完成，不留红过夜。
  // 漂过一次：原本是第 225 行，本轮在同文件上方新增一条 it（scoped 子包扫描的回归），
  // 把它顶到第 258 行 —— 行内容一字未变，只有编号动。这正是本守卫的设计用途：
  // 【引用没变错、目标没变错，只是行号动了】也要能被看见，不然「行号引用」这件事
  // 根本没有可靠性可言。0006 正文里那句历史叙述刻意写成「第 225 行」而不是坐标形态，
  // 因为守卫会把手写的每一个 文件:行号 都当成当下的活坐标来要快照。
  "0006-cli-resume-and-identity.md>production-deps.test.ts:284":
    "expect(isRuntimeFixture(BOUNDARY_PROBE)).toBe(true);",
  // round333 把手工核对那 18 条【机器结构性够不到】的散文引用逐条读完，抓到的唯一一条真缺陷。
  // 原句写的是「第 174 行那个 `expected.length >= 21`」—— 两个半句都不成立：行号被纯顶漂
  // +203（同一发 `it()` 标题还在，所以是位移不是换东西），而那句代码【从来没以那个写法存在过】，
  // 它是作者自己改写的引文。⇒ 这一族第三种形状：行号会漂、符号名会贴错、【引文会是我自己写的】。
  // 登记成冒号形态之后它进了 SNAP，于是「那一行现在还有没有那句」第一次变成机器判的事。
  // 值按 trim 后逐字抄（先 sed -n '377p' 读原文，不是从 0006 正文里复制 —— 那等于让快照抄文档）。
  "0006-cli-resume-and-identity.md>test/arch/test-inventory.test.ts:377":
    "expect(expected.length).toBeGreaterThanOrEqual(21);",
  // 同一轮里第二次被 doc-refs 抓住：正文写了坐标却没登记快照；连着两次 => 【登记快照】
  // 已是写文档的固定动作，见 0006 §7-40。
  // 同样漂过【两次】（原 :489 → :596 → :631），同一个原因、同一个文件。
  // 这一格内容就是裸一句 `try {`，它唯一能证的是【那一行还在、还在原位附近】——
  // weaker 得很，但那是原作者挑的坐标（0007 §那张表逐处读 try/catch），本守卫不负责替谁改写法。
  "0007-test-type-coverage-blindspot.md>src/cli.ts:634": "try {",
  "0007-test-type-coverage-blindspot.md>db/driver.ts:64": "try {",
  "0007-test-type-coverage-blindspot.md>db/migrate.ts:172": "try {",
  "0007-test-type-coverage-blindspot.md>checkpoint/saver.ts:378": "try {",
  "0007-test-type-coverage-blindspot.md>checkpoint/tx-scope.ts:86": "try {",
  "0007-test-type-coverage-blindspot.md>graph/audit-middleware.ts:184": "try {",
  "0007-test-type-coverage-blindspot.md>db/migrate-cli.ts:120": "try {",
  "0007-test-type-coverage-blindspot.md>internal/direct-run.ts:19": "try {",
  // 235 → 258：Task 3.3 把 Writer / HubWriter 两个类型从 http/real-deps.ts 搬进
  // write-queue.ts（org/commit.ts 要排队写库，而 org/ 不该为了学「怎么排队」去 import
  // 一个 http 模块）。新增那 23 行落在 assertParamCount 之后、tx() 之前，
  // 于是 tx() 与 node() 里那两处 #rejected 各往下挪 23 行 —— 行内容一字未变。
  // 这是本守卫第【四】次抓到同一件事，而且这一次被挪的文件本身没被改坏：
  // 漂移是【搬类型】这种看起来最无害的改动带出来的。
  // 同一行里那个 `:284` 是简写形态（不带文件名），守卫不提取它 —— 所以那句
  // 【只登记一个坐标】是不够的：第二个站点靠人核对。本轮核对过：两处都是
  // `try {` + 紧接的 #rejected，判据不变。
  "0007-test-type-coverage-blindspot.md>db/write-queue.ts:258": "try {",
  // 369 → 375：本轮给 KIND_TO_ACTION / targetOf 各加了一条 case（新事件 kind
  // ApprovalDecided），把它下面那一行 try 顶下去 6 行。守卫又一次抓住同一件事：
  // 【代码没写错、文档也没写错，只是行号动了】。
  // 375 → 385：同一文件、同一原因，第二次。Task 4.1 加第 8 个事件 kind
  // ApprovalTokenRedeemed 时又往 KIND_TO_ACTION / targetOf 各加了一条 case（+10 行）。
  // 同一个坐标被顶两次、理由一模一样，说明【在表尾加 case】是这段代码的日常操作，
  // 而不是偶发事故 —— 这一格以后每次动那张表都要预期它漂。
  // 385 → 395：第三次，同一个原因。engine/ 那条路线加第 9 个事件 kind
  // RoleTurnReported 时又是这两张表各加一条 case（+10 行，见 0041）。
  // 三次同号同因 ⇒ 「加 case 会漂这一段」已经是这段代码的既有性质，
  // 谁的下一份改动没预期到它，就会再把这条守卫撞红一次。
  // → 546：第四次，同一个原因且【一次漂了 46 行】。「群角色上层」实施计划 §5 那一批
  // 加了 9 个事件 kind（round365），KIND_TO_ACTION +20 行、targetOf +26 行都落在这两处
  // → 558：第五次，同一处同一原因 —— 会议补票那两个 kind（KIND_TO_ACTION +7 行、
  // targetOf +1 行）把这两处又推了 12 行。上面那句「每加一批 kind 就漂一次」第二次应验。
  // 之前。这一族每加一批 kind 就漂一次，而它是【表尾加 case】的必然结果 —— 不是事故。
  "0007-test-type-coverage-blindspot.md>events/recorder.ts:570": "try {",
  // 258 → 268 → 366 → 412：同一次改动带下来的【第二个】站点，同一文件同一原因
  //（round356 的中断重放去重又把 recorder.ts 整体推了 98 行；round365 那 9 个 kind
  //  再推 46 行 —— 与上面 `try {` 那一格是同一个 +46，两格一起漂）。
  // 这一条不是 try 而是那句「默认必须【可见】而不是静默」的注释 —— 0007 §那一节
  // 整段的论据就是这句话存在而 onBroadcastError 在 test/ 里零命中，所以它必须跟着漂，
  // 412 → 424：与上面 `try {` 那一格同一个 +12，两格一起漂（round365 会议补票）。
  // 不能为了省事把引用删掉（删引用在本守卫看来与「那句话失效了」是同一种无声）。
  "0007-test-type-coverage-blindspot.md>recorder.ts:436":
    "// 默认必须【可见】而不是静默：投影失败是可用性事故（前端看不到进度），",
  // 键从 `driver.ts:30` 改成 `db/driver.ts:30` —— 【文档正文跟着一起限定】。
  // 起因不是文件被改，是【仓库里多了一个同名文件】：engine/ 那条路线新增的
  // driver.ts（advance 那个循环）让 0007 里那个裸名坐标变成同名歧义，守卫直接拒答。
  // 这正是 0007 自己那句话要指的东西（openDb 的签名），所以修法是把坐标写全，
  // 而不是给守卫加「默认指 db/」的猜测规则 —— 那条规则下一次会指错。记在 0041 §9。
  "0007-test-type-coverage-blindspot.md>db/driver.ts:30":
    "export function openDb(path: string): DatabaseSync {",
  "0007-test-type-coverage-blindspot.md>driver-preflight.test.ts:17":
    'type Db = InstanceType<typeof import("node:sqlite")["DatabaseSync"]>;',
  "0007-test-type-coverage-blindspot.md>migrate.test.ts:31":
    "type Db = DatabaseSync;",
  "0007-test-type-coverage-blindspot.md>schema-0001.test.ts:28":
    "type Db = DatabaseSync;",
  "0007-test-type-coverage-blindspot.md>saver.contract.test.ts:447":
    "it.skip(title, fn);",
  // 0010 里那两条【承重实测】的出处。它们必须是活坐标而不是叙述：
  // 0010 §3 那一条改动的整个论据是「txScope 在 BEGIN 与 COMMIT 之间 await」，
  // 另一条给出的是 5000ms 这个具体数字（P5 那次「等了 5444ms 才报错」的出处）。
  // 任何一处挪动，都意味着 0010 那一段要么写错、要么已经不再成立。
  "0010-approval-write-path-and-lock.md>checkpoint/tx-scope.ts:82":
    "const result = await body();",
  "0010-approval-write-path-and-lock.md>db/pragmas.ts:19":
    "export const BUSY_TIMEOUT_MS = 5000;",
  // 0012 的三条活坐标。第一条是本篇整篇的**前提**：那个 `DEFAULT 1` 就是
  // 「每条任务的 graph_version 都是假的 1」这个论断的出处。它一旦被人改成
  // DEFAULT 0、或补上一个真的 v1 种子行，0012 §1 那段论证当场失效 ——
  // 所以它必须是活坐标，不能写成「初始化迁移里那个默认值」这种 grep 不出的叙述。
  "0012-org-versioned-commit-and-unwritten-graph-version.md>0001_init.sql:49":
    "graph_version INTEGER NOT NULL DEFAULT 1   -- 创建时组织图版本（§18.4）",
  // 后两条是 §7 那次【撤回】的替身：我原先拿「规格不列端点」当「端点名是冻结值」的依据，
  // 实测规格零命中，真正的契约面是下面这张表。登记的用处不只是举证，
  // 而是**下一次加端点时必须有人动这张表**：那张表一动，这段论证就要被重读一遍。
  // 注：`api.ts` 这个基名【有歧义】（另有 packages/desktop/src/preload/api.ts），
  // 所以两条都得写全路径 —— 只写 `api.ts:56` 会被 resolveTarget 判成歧义并报错。
  // 这是本守卫抓的第三类问题：前两类是行号漂移与目标行改写，这一类是【同名文件没指定目录】。
  //
  // 第二条的**行号在本篇写完后动过一次**（56 → 64）：Task 3.4 把 replay 搬进
  // IMPLEMENTED 之后，那张表头上多注释了一段。这正是活坐标该有的反应 ——
  // 快照当场红，逼人重读那段论证，而不是让文档继续指着一句 `/**` 讲 UNIMPLEMENTED。
  "0012-org-versioned-commit-and-unwritten-graph-version.md>packages/contracts/src/api.ts:41":
    "export const API_ENDPOINTS = [",
  "0012-org-versioned-commit-and-unwritten-graph-version.md>packages/contracts/src/api.ts:283":
    "export const UNIMPLEMENTED_ENDPOINTS: readonly ApiEndpoint[] =",
  // 0013 §10.1 那次【撤回】的三块砖。这一组与前面几组的性质不同：前面抓的是
  // 「文档引用的那行代码挪了」，这一组抓的是「文档引用的那条**注释**不再成立」。
  // real-deps.ts:7 那句注释是本篇结论的**反方证据**（它写着「0 命中」，
  // 而我曾据同一份文件写出「approvals 有写入方」）—— 注释一旦被改，
  // §10.1 整段论证要么已过期要么曾经就错，所以它必须是活坐标。
  // 同一条注释在 0013 里被引用两次（§10.1 用全路径、§11 用基名），
  // 守卫按字面提两个 key，所以这里也登记两条 —— 少一条就红，这是设计而非冗余。
  "0013-replay-timeline-search-and-a-test-with-zero-discriminating-power.md>packages/hub/src/http/real-deps.ts:7":
    '*   · `grep -rn "INSERT INTO approvals\\|UPDATE approvals" packages/hub/src` ⇒ 0 命中',
  "0013-replay-timeline-search-and-a-test-with-zero-discriminating-power.md>real-deps.ts:7":
    '*   · `grep -rn "INSERT INTO approvals\\|UPDATE approvals" packages/hub/src` ⇒ 0 命中',
  // 全仓唯一那句「写 approvals」的 SQL：它是 UPDATE 而不是 INSERT，
  // 所以「有写入方」这句话错在这里。行内容改写（比如补一列 auto_approved_by）
  // 会当场让 0013 §10 那张表的第二行变红 —— 而那正是应该重读它的时刻。
  // ⚠「全仓唯一」这半句【已经不再成立，原文留着】：0026 加了 approvals/cards.ts 的
  // INSERT_CARD_SQL，那句 grep 现在是 INSERT 1 处 + UPDATE 3 处（另一条 UPDATE 在
  // policy/auto-approve.ts）。这一格仍然值得当活坐标，但它的意义变了：
  // 原本它证的是「只有 UPDATE 没有 INSERT」，现在它证的是「CEO 那条认领 SQL 的形状还在」。
  "0013-replay-timeline-search-and-a-test-with-zero-discriminating-power.md>real-deps.ts:209":
    '"UPDATE approvals SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? " +',
  // 「条件写匹配 0 行 ⇒ 安静地什么都不发生」这一条实测的出处。
  // 它是 §10.1 末段那条「Task 3.5 必须带存在性断言」的判据来源。
  "0013-replay-timeline-search-and-a-test-with-zero-discriminating-power.md>real-deps.ts:288":
    "if (Number(info.changes) === 0) return null; // 没抢到：不写审计",
  // round316 复核补的第三条活坐标：0013 §10.1 那张表第二行说「auto_approved_by
  // 无人写 / 那一列不存在 / 策略引擎自动审批是 Task 3.5（未做）」—— 今天已被
  // policy/auto-approve.ts 的 JSON 键路线覆盖（写 payload.auto_approved_by）。
  // 这两行是「有人写 / 有人读」的唯一落点，必须活坐标：谁把 auto_approved_by 改成
  // 别的键名（或删了读它的 CASE），0013 §10.1 那段 round316 复核就要重读。
  "0013-replay-timeline-search-and-a-test-with-zero-discriminating-power.md>overview/today.ts:375":
    "\"SUM(CASE WHEN json_valid(payload) = 1 AND json_extract(payload, '$.auto_approved_by') IS NOT NULL THEN 1 ELSE 0 END) AS auto_approved, \" +",
  "0013-replay-timeline-search-and-a-test-with-zero-discriminating-power.md>replay/query.ts:62":
    "* 判据取 payload.auto_approved_by（写入方 policy/auto-approve.ts 就是它），",
  // round316 复核补的活坐标（INDEX 0019 条目「withRetry 至今零生产调用方」已过期）：
  // 这两行是「重试接线已发生」的唯一落点 —— withRetry 由 turn-retry 调、turn-retry
  // 由 runtime 调。谁把这两处调用拆掉（且不更新 INDEX），0019 那句旧口径就会
  // 重新变回真的，而本快照会红，逼人重读。
  "INDEX.md>engine/turn-retry.ts:107":
    "const outcome = await withRetry<Attempt>(",
  "INDEX.md>engine/runtime.ts:488": "const r = await runTurnWithRetry(",
  // 0002 §4 那条「schema 看着开放」论证的唯一落点：platform 那一列的注释枚举了三个平台。
  // 它必须是活坐标 —— 那篇的排除理由里【最硬的一条】依赖「这套形状从第一天起没给个人微信留位」，
  // 而那件事的全部证据就是这一行的注释。注释一改（加第四个平台、或干脆删掉注释），
  // 那条论证就需要重读，而不是继续被引用。
  "0002-no-personal-wechat.md>packages/hub/resources/migrations/0001_init.sql:251":
    "platform TEXT NOT NULL,                    -- 'feishu'|'wecom'|'qq'",
  // 0028 §2 那处【我写错的事实】的全部证据就是这一行 —— 那篇说「表在而读写方 0」，
  // 而「表在」这件事除了这个坐标没有任何别的东西能证。所以它必须是活坐标：
  // 哪天有人删了这张表（我那句错的注释就【变成对的了】，而那意味着 §2 整节的
  // 结论「接上去就行」当场作废），这条引用会先红，逼重读那一篇。
  "0028-channel-abstraction-and-a-table-i-said-did-not-exist.md>resources/migrations/0001_init.sql:249":
    "CREATE TABLE im_bindings (",
  // 同一篇里那句结论被引用了【两次】（§0 那张表用全路径、§2 正文用短名）。
  // 两个键都登记而不是把正文改成不复述 —— 复述是有意为之：那处错的事实就是靠
  // 「反复去 grep 同一张表」才被抓出来的，让读者在两处都能点回原文是目的的一部分。
  "0028-channel-abstraction-and-a-table-i-said-did-not-exist.md>0001_init.sql:249":
    "CREATE TABLE im_bindings (",
  // 0030（IM 身份绑定）这一组八条。同样是先在目标文件里 `sed -n '<n>p'` 读原文再抄，
  // 不凭记忆 —— 而这一轮**真的靠记忆错过一次**：正文先写的是 `app.ts:380`，
  // 而 `const impossible: never = routeHit` 在 379，380 是下面那句 `throw new Error(`。
  // 两行都在同一段错误处理里，读起来「差不多对」，而守卫只认逐字 ——
  // 这就是【抄之前先读】这条动作存在的全部理由（0006 §7-40 同一族）。
  // 另：`contracts/src/api.ts` 那两条**必须带目录** —— 仓库里有【两个】 api.ts
  // （contracts 那份与 desktop/preload 那份），只写基名会被 resolveTarget 判成歧义。
  // 这一发也是当场撞出来的：第一版写裸基名，守卫报的是「找不到该文件，或同名歧义」。
  "0030-im-binding-identity-and-three-holes-i-did-not-design.md>0001_init.sql:249":
    "CREATE TABLE im_bindings (",
  // ⚠ round283 这一格【内容没变、只有行号动】：602 → 607，因为 abstraction.ts 头部
  // 那段「通电只到入站那一半」的说明改成了过期标注（+5 行）。按 0044 那一组的口径：
  // 内容串照抄不动，只换 key —— 把内容也换成新行的样子，快照就再也证不了
  // 「0030 §0 那句话指的是同一段代码」。
  "0030-im-binding-identity-and-three-holes-i-did-not-design.md>channels/abstraction.ts:630":
    "readonly actorFor?: (actor: ChannelActor) => ChannelActor | null;",
  // §9 那六条是**活坐标**：那一段的整段论据是「哪些接线代价真无人守、哪些有人守」。
  // 下面每一条都在守【那一句判据还在】—— 有人把 `EXPOSED_ENDPOINTS` 从别名改成手抄、
  // 把那个 `never` 赋值删掉、或改掉 `ipc-surface.test.ts:130` 那条包含断言，
  // 0030 §9 那句「真正无人断言的只剩『已实现而未接桌面』这一个方向」就不再成立，
  // 而它是 CEO 拍不拍那一项的**唯一**依据。快照在这里红了就是逼重读 §9。
  "0030-im-binding-identity-and-three-holes-i-did-not-design.md>contracts/src/api.ts:41":
    "export const API_ENDPOINTS = [",
  "0030-im-binding-identity-and-three-holes-i-did-not-design.md>contracts/src/api.ts:165":
    "export const IMPLEMENTED_ENDPOINTS: readonly ApiEndpoint[] = [",
  "0030-im-binding-identity-and-three-holes-i-did-not-design.md>ipc-surface.ts:208":
    "export const EXPOSED_ENDPOINTS: readonly ApiEndpoint[] = IMPLEMENTED_ENDPOINTS;",
  "0030-im-binding-identity-and-three-holes-i-did-not-design.md>app.ts:605":
    "const impossible: never = routeHit;",
  "0030-im-binding-identity-and-three-holes-i-did-not-design.md>ipc-surface.test.ts:140":
    "expect(API_ENDPOINTS).toContain(s.endpoint);",
  "0030-im-binding-identity-and-three-holes-i-did-not-design.md>ipc-surface.ts:216":
    "* 端点 → 一个 IPC 通道名。【未实现的端点返回 null】，理由见 EXPOSED_ENDPOINTS。",
  // 0031（绑定那四条 HTTP 入口）这一组四条。同样是先 `sed -n '<n>p'` 读原文再抄。
  // 三条是**活坐标**，各守一段会被「顺手改掉」的判据：
  //  · `ipc-surface.ts:111` 守的是【三条写路由刻意没有 IPC 通道】这个判断本身 ——
  //    有人补上通道时，那一行必然被改写，而 0031 §3 整节就是那句判断的理由；
  //  · `bindings.ts:132` 守的是【脏行跳过住在 im.ts 不在 HTTP 层重做】的分工方向；
  //  · `bindings.ts:193` 守的是【knownRoles 未注入 ⇒ unknown_role 结构上不可达】，
  //    也就是 0031 §0 末尾那句「角色存在性今天仍然空转」的唯一落点。
  // 第四条（测试文件那一发）守的是 §4 那一次假绿的**现场**：那发断言一旦被人删掉或放宽，
  // 「服务端来源优先」这个判据就没有行为测试了，而那正是本篇最贵的一格。
  "0031-binding-http-entry-and-a-false-green-i-recorded-as-a-test-result.md>ipc-surface.ts:133":
    "* 为什么【只有读】这一条通道，而 `POST /bindings` / `/verify` / `/rebind`",
  "0031-binding-http-entry-and-a-false-green-i-recorded-as-a-test-result.md>http/bindings.ts:139":
    "* ⚠ 脏行【被跳过】而不是 500。这个决定发生在 im.ts 的 listBindings",
  "0031-binding-http-entry-and-a-false-green-i-recorded-as-a-test-result.md>http/bindings.ts:201":
    "// 0030 §8：角色存在性的判据【需要装配方注入 knownRoles】，本模块不猜。",
  "0031-binding-http-entry-and-a-false-green-i-recorded-as-a-test-result.md>bindings-route.test.ts:563":
    'it("⭐ 请求体里塞 verified_by ⇒ 422，且库里那一行【不会因为多带一个键就被署名】", async () => {',
  // 0035 这一条是**活坐标**，而且比上面几条更脆 —— 它指向本篇自己新写的那个文件的文件头
  // 第 4 行（「为什么需要这一处」那一行）。它脆是对的：那一行整篇的起因（0025 §7 那一格留给
  // 「独立一篇」的东西）。有人把它删了或改成「这里已按 pid 分目录」，快照就该红，
  // 逼他重读 0035 §1 那张三行对照表，而不是让文档继续指着一句 `/**` 讲竞态。
  // ⚠ 快照存的是目标行 **`.trim()` 之后**的内容（`verify` 那边就这么比）。我第一版照抄了
  // JSDoc 里那个前导空格，于是红在「一个缩进空格」上，而它读起来像「目标行被人改了」——
  // 一条噪音伪装成一条结论（0033 §0 那一族）。上面 0030 那条 `* 端点 → …` 同样是 trim 过的，
  // 口径一直如此，错的是我抄的时候没读比对口径（0035 §5.1 那条「先读判据再写『照判据数过』」的第三次）。
  "0035-fixture-dirs-per-process-and-a-guard-whose-scope-empties-itself.md>fixture-dir.ts:4":
    "* ── 为什么需要这一处（0025 §7 第 7 条那一格）─────────────────────────",
  // 0037 这一组六条。⚠ 其中两条（assemble.ts:291 / maintenance.ts:479）抄下来是
  // `if (!existsSync(dbPath)) {` —— 一行**在任何仓库里都长得一样**的代码。
  // 我差点因此不登记它们（「这种行变了也没信息量」），但那样做等于把本节的口径改成
  // 「只给有意思的行登记快照」，而那条口径没有判据、只有我的口味。
  // 这里它们真正证的是**位置**：0037 §1.2 的结论是「库路径打错走不到那个闸门，
  // 因为在这两行就退回 EXIT_USAGE 了」—— 那两行一旦被删（把存在性检查挪走），
  // 「走不到」这个结论就失效，快照红得其所。
  // ⚠ 0038 改了几行的行号，这一组五条全部重抄（sed -n '<n>p' 逐条重读）。
  //   · integrity.test.ts:339 → 426（① 组在 339 之后插了两发）
  //   · integrity.ts:179 → 282（pageCheckCell 前移；那一行从 `page.ok ? "ok" : "violated"`
  //     变成新的三目，快照跟着内容走，这正是「0037 §1.2 说 0038 会改这一行」的应验）
  //   · assemble.ts:291 → 305；maintenance.ts:479 → 529（都是前面被插入的内容顶下去的）
  //   · integrity.ts:1135 → 1200（pageIntegrityBroken 的注释加长了）
  //   · 0064 又改 gateEvidenceCheck 的 not_observable 文案（+3 行）：integrity.ts:1216 → 1219
  //     （sed -n '1219p' 重读后再改键 —— 0016 那条「别按 diff 行数推算」的规矩）
  //   round298 又漂一次，且【三个不同的偏移量】：integrity.ts 里 import 之上 +0、
  //   import 与 CHECK_NAMES 之下 +2、新加的那 170 行委派边自检之下 +170（1219→1389）；
  //   测试文件只多了一条 import ⇒ +1。逐条 sed 重读目标行确认【内容一字未动】，
  //   漂移全部来自「上方插了东西」—— 与下面那条 305→316→370→399→460 的账同形。
  "0037-worker-import-in-threads-and-my-first-fix-was-wrong.md>integrity.test.ts:488":
    "expect(viaWorker.unavailable).toBeUndefined();",
  "0037-worker-import-in-threads-and-my-first-fix-was-wrong.md>integrity.ts:308":
    'verdict: page.ok ? "ok" : instrumentBroke ? "could_not_run" : "violated",',
  "0037-worker-import-in-threads-and-my-first-fix-was-wrong.md>integrity.ts:120":
    "export const INTEGRITY_FAILURES = [",
  "0037-worker-import-in-threads-and-my-first-fix-was-wrong.md>integrity.ts:1464":
    '* `verdict === "not_observable"` / `"could_not_run"` 都【不算】损坏：',
  // 305 → 316 → 370 → 399 → 460：每一次漂移都是【同一文件上方被插入内容顶下去】（0043 的引擎 import
  // 与 0044 的泵那两段；399 那一次是 0048 的驱动器那两段；460 这一次是 round281 的
  // BootOverrides.env / imFetchImpl 两格 + BootResult.imWired + boot 里的 IM 装配那一段）。
  // ⚠ 这里我【没有】按 diff 行数推算 ——
  // 0016 那一组已经因为推算被抓过第五次。改坐标前 `sed -n '460p' packages/hub/src/serve/assemble.ts`
  // 读过原文，确认还是那一行 `if (!existsSync(dbPath)) {` 才写。
  "0037-worker-import-in-threads-and-my-first-fix-was-wrong.md>assemble.ts:474":
    "if (!existsSync(dbPath)) {",
  "0037-worker-import-in-threads-and-my-first-fix-was-wrong.md>maintenance.ts:588":
    "if (!existsSync(dbPath)) {",
  // 0038：本篇自己引用了 maintenance.ts:290（它讲「这一行原本就地内联」）。
  // 一行指向「被 0038 改过的那一行」的引用，正是活坐标该被钉住的形状。
  "0038-page-integrity-vocabulary-and-a-machine-to-boot-on.md>maintenance.ts:298":
    '// （`page.verdict === "violated"`）。而 `pageIntegrityBroken` 的注释一直写着',
  // 0039：本篇引用了 harness-invariants.ts:157 —— 那条「requireAssertions 必须为 true」
  // 的守卫。0039 改了 vitest.config.ts 的注释但没动开关，这句引用钉住「那条守卫还在这一行」。
  // 行号从 :156 漂到 :157 是 round277 在它上面加了一行 import（walkFiles 要排运行期夹具）。
  "0039-vitest-installs-and-coverage-attribution-still-does-not.md>harness-invariants.ts:157":
    "if (input.requireAssertions !== REQUIRED_REQUIRE_ASSERTIONS) {",
  // 0042（今日视图 + §16 控制室）这一组八条。同样是先在目标文件里 `sed -n '<n>p'` 读原文再抄。
  // 其中【两条是活坐标，各守一句会被顺手改掉的判断】，其余是「本篇论点挂在那一行上」的锚点：
  //  · `org/graph.ts:65` 守的是 §10 那条「加 tier 是一次契约变更」的前提 —— 那个 `.strict()`
  //    一旦被人摘掉（或 schema 长出 tier），0042 §10 那句「需要契约变更」就不再成立，
  //    而它是 CEO 拍不拍那一格的唯一依据；
  //  · `ipc-surface.ts:171` 守的是 §5 那句「EXPOSED 是别名，名为暴露实为已实现」——
  //    有人把它改成手抄白名单，0042 §5 整节（连同那条把不一致本身钉住的断言）就该重读。
  // 最后一条【带了一层目录】（`http/real-deps.ts`）而不是裸基名：0030 §9 撞过一次同名歧义
  // （contracts 与 desktop/preload 各有一个 api.ts，裸基名会被 resolveTarget 判成歧义），
  // real-deps.ts 今天全仓唯一，但「今天唯一」在 import 图上看不见 —— 补一层目录是零成本的防线。
  // 它指向的正是 0042 §7 末尾说的那颗【已埋的假红】（那句注释只差没跟一对括号）：
  // 将来 `callersOf("insertCard")` 因为一句补了括号的注释而误报时，这条快照会先红并指回这一组注释。
  "0042-today-view-and-putting-the-criteria-on-the-server-side.md>packages/web/public/app.js:850":
    ": attention.includes(tk.status) || overBudget(tk);",
  // 【round272 这一组从两条变一条】：原来 0042 §2 说「两处 INSERT」，键自然两条
  // （runtime.ts:156 + tracker.ts:70；那条 runtime 坐标历史上还漂过 :135→:137→:156，
  // 每次都是它上面加了 import —— 见 0045 那一组同族叙述）。runtime 那份手抄 SQL 本轮删了 ——
  // 引擎路线 import 的就是 tracker 这一条，scope/period 改成绑参
  // ⇒ 主张对象收敛成【一语句两调用点】，而那一行今天只有【一处】写着这句 INSERT。
  // 快照跟着从两条并成一条：留着第二条就得给一个已经不存在的手抄副本编一行号，
  // 那是把守卫变成改历史。
  "0042-today-view-and-putting-the-criteria-on-the-server-side.md>packages/hub/src/budget/tracker.ts:81":
    '"INSERT INTO budget_events (source_event, scope_type, scope_id, period, amount_cents, task_id, created_at) " +',
  "0042-today-view-and-putting-the-criteria-on-the-server-side.md>packages/contracts/src/org/graph.ts:65":
    "export const orgNodeSchema = z",
  "0042-today-view-and-putting-the-criteria-on-the-server-side.md>packages/hub/src/overview/today.ts:111":
    // round380 换值（坐标未动）：format 把这个数组折成多行，声明起点仍在 111 行。
    "export const ATTENTION_STATUSES: readonly string[] = [",
  // 0045（任务级预算那道门）新写的两条，登记同轮完成（0006 §7-40 那条规矩），
  // 且都是【活坐标】—— 它们的价值全在"那一行现在还写着那句话"：
  //  ① runtime.ts:132 是 §1 那张表的成因（`ENSERT_TASK_BUDGET_SQL` 的 DO NOTHING
  //     ⇒ budgets.limit_cents 第一次写完再也不改）。有人把它改成 DO UPDATE，
  //     0045 §4「上限那一侧读参数」的那条理由就作废了，快照红逼他回去改 §4 与门本身。
  //  ② today.ts:338 是「门与预算条读同一个累加器」这条取舍的**对面那一侧**：
  //     今日视图求和的正是 budgets.consumed_cents。它若改成读别的列，
  //     §4 那句"读另一列就是再造一个两源分叉"当场失效。
  // ⚠ 上面 ② 与下面那条 key 的行号在 0049 那轮从 263 顶到 293（today.ts 上方加了 29 行，
  //   其中 211 行以后是 driver 那一格）。**而 ① 也被顶过一次**：0049 那轮写下的
  //   「① 的 runtime.ts:109 没动，因为它上面没加东西」在 0050 那轮【作废】——
  //   0050 在 runtime.ts 上方加了 `REJECTION_COUNT_SQL` 那一格，109 → 132。
  //   留着这一句而不是删掉它，是因为它正是这类注释的命运样本：
  //   "它上面没加东西"是一个【关于未来的断言】，而写下它的人不在场。
  //   这里特意留下"原来是 263 / 原来是 109"这两句，是为了让下一次读到红的人知道
  //   **这次移动过**：快照本身只说"现在那一行写着什么"，而"它被顶过几次"是另一件事
  //   （0015 §8 那段同族）。
  // ① 的坐标本轮又从 :132 漂到 :134（runtime.ts 头部加岗位书的两行 import）。
  // 上面那段「它上面没加东西」的注释【第二次】作废，同一句理由再抄一遍没意义，
  // 只记一句：这次是 +2，加的是 import 而不是正文，也就是说
  // 【连"我只是在文件头加了一行 import"都会顶到下面所有坐标】。
  // 【round272 换了文件】：这条原本指 `engine/runtime.ts:153` 的手抄副本
  // `ENSERT_TASK_BUDGET_SQL`（它自己就漂过 :132→:134→:153，两次都是上面加 import）。
  // 那份副本本轮删了 —— 引擎路线 import 的就是 tracker 这一条，所以 DO NOTHING 这件事
  // 现在只有一处可看。快照指过去，内容串照抄不动：0045 §1 那句「第一次写进去就再也不改」
  // 依赖的正是这一行，它换了住址而没换语义。
  "0045-task-budget-gate-and-a-parameter-that-only-existed-on-the-cli.md>packages/hub/src/budget/tracker.ts:77":
    '"INSERT INTO budgets (id, scope_type, scope_id, period, limit_cents, consumed_cents, hard_stop) " +',
  "0045-task-budget-gate-and-a-parameter-that-only-existed-on-the-cli.md>packages/hub/src/overview/today.ts:341":
    '"SELECT COUNT(*) AS scopes, COALESCE(SUM(consumed_cents), 0) AS consumed, " +',
  "0042-today-view-and-putting-the-criteria-on-the-server-side.md>packages/hub/src/charter/budget-sync.ts:506":
    "export function silentOverBudgets(db: DatabaseSync): BudgetTierRow[] {",
  "0042-today-view-and-putting-the-criteria-on-the-server-side.md>packages/desktop/src/ipc-surface.ts:208":
    "export const EXPOSED_ENDPOINTS: readonly ApiEndpoint[] = IMPLEMENTED_ENDPOINTS;",
  "0042-today-view-and-putting-the-criteria-on-the-server-side.md>http/real-deps.ts:621":
    "* 放进那一个事务里（与 insertCard 同事务，理由写在 cards.ts createCard 第 ① 条），",
  // ── 0048 §4.2 ───────────────────────────────────────────────────────────
  // dispatch 成功那一支返回的对象里 `seat` 是**写死的 "agent"**。
  // 0048 §4.2 那条「harness_calls.exit_code 分的是『有没有放 agent 进场』而不是
  // 『这一轮成不成』」整段结论就挂在这一格上：如果哪天成功支改成回传真实席位
  // （例如落点是人席时回 "human"），§4.2 那张表的后两行就要重写 ——
  // 快照在这里红，就是逼回来重读那张表，而不是让文档继续指着一个不再写死的值讲"写死"。
  "0048-driver-pump-who-presses-enter-after-the-ceo-approves.md>dispatch.ts:2553":
    'seat: "agent",',
  // ── 0049 §7：夹具翻车现场的【写入方】坐标 ────────────────────────────────
  // 这三条不是"活坐标"（没有判据挂在"那一行还写着这句话"上），它们守的是
  // **本篇 §7 那句"都是真库挡下来的，不是我看出来的"能不能被复算**：
  // 那三条夹具缺陷各自撞的是哪一条约束，只有落到具体那一行才可复查。
  // 尤其第 ③ 条 —— `PRAGMA foreign_keys = ON` 一旦被谁关掉，§7 第三发那个
  // 「先写事件再写任务」的顺序就不再抛错，而那时"外键挡过我"这句话就成了
  // 一句读不出真假的往事（本仓抓过的那族：注释承诺了实现已经不再具备的性质）。
  // ⚠ 0001_init.sql 只有 `packages/hub/resources/migrations/` 下一份（find 实测 1 个），
  //   所以文档里写基名不歧义；而它【不是】.ts，改迁移会换行号 —— 这正是快照在这儿的用场。
  "0049-driver-status-on-the-board-and-a-bind-order-bug-that-was-green.md>0001_init.sql:167":
    "id TEXT PRIMARY KEY,",
  "0049-driver-status-on-the-board-and-a-bind-order-bug-that-was-green.md>0001_init.sql:175":
    "CREATE UNIQUE INDEX idx_budgets_scope ON budgets(scope_type, scope_id, period);",
  "0049-driver-status-on-the-board-and-a-bind-order-bug-that-was-green.md>pragmas.ts:28":
    'db.exec("PRAGMA foreign_keys = ON;");',
  // ── 0049 §11.2 / §12：调研与探针的【现场坐标】────────────────────────────
  // 这一组守的不是"判据还写着那句话"，而是**那几条结论还能不能被复算**：
  //  §11.2 那三条（`createCard` 零生产调用方 / `insertCard` 有三个真调用方 /
  //    `auto-approve.ts` 那句现在时断言已过期）每一条都指着一个具体那一行，
  //    行号漂了那三条就退化成"某人说过"，而复算的人连从哪一行开始看都不知道。
  //  §12 那两条是"追加预算那颗按钮为什么是空按钮"这条判断的**唯一物证**：
  //    `driver-pump.ts:489` 绑的是 `o.taskLimitCents`（门读参数），
  //    `today.ts:339` 求和的是 `limit_cents`（界面读那一列）。
  //    ⚠ 这两行**必须同时被改**才不会造出"屏幕上没超而门挡着"那种分叉 ——
  //    快照在这里红，就是逼改的人去看另一侧动没动，而不是各自改各自的。
  "0049-driver-status-on-the-board-and-a-bind-order-bug-that-was-green.md>seat-card.ts:258":
    "const res = insertCard(db, draft, { nowMs: o.nowMs });",
  "0049-driver-status-on-the-board-and-a-bind-order-bug-that-was-green.md>engine/charter.ts:576":
    "const card = insertCard(db, cardDraft, { nowMs: o.nowMs });",
  "0049-driver-status-on-the-board-and-a-bind-order-bug-that-was-green.md>dispatch.ts:2437":
    "const res = insertCard(db, p.draft, { nowMs: o.nowMs });",
  "0049-driver-status-on-the-board-and-a-bind-order-bug-that-was-green.md>policy/auto-approve.ts:450":
    "//   「① 那一行不存在（今天的真库就是这种：src 里没有任何 INSERT INTO approvals）；」",
  "0049-driver-status-on-the-board-and-a-bind-order-bug-that-was-green.md>cards.ts:293":
    '"INSERT INTO approvals (id, task_id, approval_type, summary, parameters, " +',
  "0049-driver-status-on-the-board-and-a-bind-order-bug-that-was-green.md>charter-pump.test.ts:281":
    "function pendingCards(w: World, taskId: string): number {",
  "0049-driver-status-on-the-board-and-a-bind-order-bug-that-was-green.md>serve/driver-pump.ts:518":
    ".all(...states, maxAttempts, o.taskLimitCents, perRound) as unknown as {",
  "0049-driver-status-on-the-board-and-a-bind-order-bug-that-was-green.md>today.ts:342":
    '"COALESCE(SUM(limit_cents), 0) AS declared FROM budgets WHERE scope_type = ? AND period = ?";',
  // ── 0050 §6：打回那条边，以及它新造出来的那个循环 ──────────────────────
  // 这批里只有两格是【活坐标】（主张的形状就是"那一行现在写着这句话"）：
  //  · runtime.ts:127（round312 复算，原 :118）—— `REJECTION_COUNT_SQL` 那一行本身，它就是 §4.2.1 那个分子的实现。
  //    （这条注释自己就比正文漂得更快：它写的是 108 → 112 时的坐标而下面的 key 已经
  //    跟到 118 —— 注释【不在任何守卫里】，所以它红了没人知道。round305 顺手把它对齐。）
  //    漂了要回来重读 0050 §6.5（为什么数 `payload.$.to` 而**不数** `action`：
  //    一次打回写两条 state_change 边，数 action 会恒翻倍 ⇒ 上限提前一倍咬）。
  //  · status.ts:59 —— 合法表里那条**一直存在**的补边。它是"三张表两有一无"里
  //    **有**的那一张；将来有人删了它，0050 §6.1 那句"合法表说有"就作废。
  // 其余是**登记**性质（正文写了坐标就同轮登记，0006 §7-40），不挂判据。
  // ⚠ 这里的键全部是**文档里写的那个形态**（`dispatch.ts:101` 而不是全路径），
  //   因为 verify 用的是 `doc + ">" + ref.file + ":" + ref.ln`，而 ref.file 是
  //   **正则从正文里抓到的那段字符**。写成解析后的全路径会得到"两边各说一半"：
  //   那一批条目**全部**报"快照里没有"，同时每一条**又**报"快照里有而文档里没有"——
  //   我第一次插就是错的这一边，两条错向**互相掩护**（总数看着只多不少）。
  // ⚠ 这里**只有 13 条而正文有 14 处引用**：`INDEX.md:382` 那一条登记过一次又被删掉，
  //   删的原因是它**自我拆台** —— 主张是「本仓有这种形状」（一个关于先例的主张），
  //   而 `INDEX.md` 正是每篇都要往上插条目而**必然漂移**的那个文件：
  //   我插 0050 自己那一条的时候，就把刚登记好的那一行顶走了。
  //   行号对这个主张不是证据，正文里那段**逐字引文**才是（0048 §9 同一条判断）。
  "0050-abandoned-task-never-resumes-and-a-knob-that-does-not-exist.md>app.js:964":
    'msg: "这台 Hub 没开驱动器：想法停在 agent 那一格之后，不会有任何东西去推它。要自动推进请带 --driver-pump 起 Hub，或手工跑 pnpm hub:engine work。",',
  "0050-abandoned-task-never-resumes-and-a-knob-that-does-not-exist.md>app.js:1140":
    '<span class="admin-pill ${statusClass(tk.status)}">${esc(tk.status)}</span>',
  // 275 → 290 与 1667 → 1904：round281 在 BootOverrides 加了 env / imFetchImpl 两格、
  // 在 BootResult 加了 imWired、在 boot 里加了 IM 装配 + 横幅 + 心跳派发三段，
  // 同一文件下方的行整体下移。⚠ 两个新坐标都是 `sed -n '<N>p'` 读过原文才写的，
  // 没有按 diff 推算（0016 那一组已经因为推算被抓过第五次）。
  "0050-abandoned-task-never-resumes-and-a-knob-that-does-not-exist.md>assemble.ts:304":
    "readonly driverMaxAttempts?: number;",
  // 漂过【两次】，同一个原因（round284 给外网 HTTP 补自设截止时，在同文件上方改了
  // 几处「那发 fetch 没有 deadline」的注释，把它一路顶下去）：:1904 → :1911 → :1913。
  // 行内容一字未动 ⇒ 按 0044 的家规只挪 key，快照那句不改。新行号是守卫报的，
  // 不是按 diff 推算的（0057 那条：同一轮里同一个坐标按推断错过两次）。
  "0050-abandoned-task-never-resumes-and-a-knob-that-does-not-exist.md>assemble.ts:1994":
    "* ⚠ 这里【不】列驱动器的按格尝试上限（maxAttempts）与每任务轮数（maxTurns）：",
  "0050-abandoned-task-never-resumes-and-a-knob-that-does-not-exist.md>dispatch.ts:168":
    // round380 坐标 152→168 + 换值：format 把这一格的对象字面量折成 7 行，
    // 边本身（DECOMPOSING → IN_PROGRESS）一字未变 ⇒ 钉声明起始行。
    "DECOMPOSING: {",
  "0050-abandoned-task-never-resumes-and-a-knob-that-does-not-exist.md>dispatch.ts:2281":
    'action: "state_change",',
  "0050-abandoned-task-never-resumes-and-a-knob-that-does-not-exist.md>driver-pump.ts:355":
    '* 这个数字【不是预算】，是最后一道闸 —— advance 文件头写的就是"防上面两条判据被',
  "0050-abandoned-task-never-resumes-and-a-knob-that-does-not-exist.md>graph/company.ts:297":
    'if (state.current === "REJECTED_DOWNWARD") await write("IN_PROGRESS");',
  "0050-abandoned-task-never-resumes-and-a-knob-that-does-not-exist.md>heartbeat/patrol.ts:139":
    "export function kindOf(alias: string): string {",
  // :108 → :110 → :112 → :117 → :118（每一次都是 runtime.ts 头部加了 import；
  // 最后一次是 round305 接上 turn-retry.js 那一行）。
  // 这一格是【活坐标】：0050 §6.5 那个「数 payload.$.to 而不数 action」的分子就是这一行实现的。
  "0050-abandoned-task-never-resumes-and-a-knob-that-does-not-exist.md>runtime.ts:133":
    "export const REJECTION_COUNT_SQL =",
  "0050-abandoned-task-never-resumes-and-a-knob-that-does-not-exist.md>status-machine.test.ts:172":
    'it("§7.1 未给出路的三态【当前】是死路 —— 显式钉住这个已知缺口", () => {',
  "0050-abandoned-task-never-resumes-and-a-knob-that-does-not-exist.md>status.ts:59":
    "REJECTED_DOWNWARD: [",
  "0050-abandoned-task-never-resumes-and-a-knob-that-does-not-exist.md>today.ts:58":
    "* 不含 `MEETING_REQUIRED`：它同样是死路（出边空数组），但规格里它的名字属于【会议】",
  // 0051（端到端那一发）两条，同轮登记（0006 §7-40）。两条都先在目标文件里
  // `sed -n '<n>p'` 把原文读出来再抄，不从 0051 正文里复制措辞。
  //
  // ⚠ 这里【原来有一条 runtime.ts:108 的快照，本轮删掉了】，删的理由值得留着：
  // 上一版的注释把它判成「活坐标而带一段历史」，那个分类是错的。0051 §2b 那一段
  // 整段是【回顾一次错标】：它说「0050 当时把第 108 行标成了另一个符号，而那个符号
  // 当时在第 132 行」，通篇是过去时，它【没有】主张「今天第 N 行写着什么」。
  // 而快照的语义恰好是后者 —— 于是这条 key 一直在替 0051 主张一件它从未主张过的事，
  // 并且每次 runtime.ts 头部加行，守卫就红一次，而"修绿"的动作是把一个历史数字
  // 改成今天的数字 = 改历史。⇒ 0051 正文里那两个行号已改成汉字形态（不进快照），
  // 口径写在 0050 §6.5 末尾：**断言今天的位置 ⇒ `文件:行号`；陈述当时是什么 ⇒ 「第 N 行」**。
  // 这一行今天的坐标没有丢：0050 §6.5 顶部那个 `runtime.ts:127`（round272 +5，round305 +1，round312 +9）
  // 是真活坐标，那条主张（§6.5 的分子由这一行实现）本来就是关于【现在】的。
  // ⚠ round305 又摘掉一条同病 key：`INDEX.md>runtime.ts:109` —— 它替 INDEX 引用的是
  //   0050 那轮的一句注释（过去时），而它指向的手抄副本 `ENSERT_TASK_BUDGET_SQL`
  //   在 round272 就被删了（见上面 0045 那一格）。正文已改成「runtime.ts 第 109 行」。
  // bus.ts:394 也是活坐标：0051 §3 那句「不能 for await 那个订阅」的唯一依据是
  // 【空队列时 next() 挂住而不是返回 done】。有人把它改成空就返回，
  // 394 → 426：bus.ts 两条会议补票 kind（MeetingCancelled / MeetingOpened）各带一段
  // 立场注释，共 +32 行落在这条活坐标之前。漂的是行号，判据那一句一个字没动。
  // 那条测试写法就能删掉这层包装 —— 快照该红，逼他重读那一段。
  "0051-end-to-end-one-idea-to-delivered-and-two-false-readings-of-my-own-harness.md>bus.ts:455":
    "return new Promise<IteratorResult<FeedItem>>((resolve) => {",
  // ── round332：0051 §2 那句「今天 …」从汉字形态改成冒号形态时带出来的两格 ──────
  // 原句写的是「今天 REJECTION_COUNT_SQL 在 runtime.ts 第 110 行、ENSERT_TASK_BUDGET_SQL
  // 在第 134 行」，而 runtime.ts 被提交过的 5 个版本里这对坐标【从未同时存在】
  // （42c8eea 无/107、f641db8 无/108、7ef790c 108/131、ffae248 与 90cec35 里后者已删），
  // 且写下它的那一发 ffae248 自己就已经是 117 与「已删」。改成冒号形态 = 让它受漂移判据看着。
  // ⚠ 第二格登记的是【替代者】：ENSERT_TASK_BUDGET_SQL 已在 ffae248 被并掉，
  //    全仓唯一的一份现在是 tracker.ts 这条（那文件头写着「没有第二份可漂」）。
  "0051-end-to-end-one-idea-to-delivered-and-two-false-readings-of-my-own-harness.md>engine/runtime.ts:133":
    "export const REJECTION_COUNT_SQL =",
  "0051-end-to-end-one-idea-to-delivered-and-two-false-readings-of-my-own-harness.md>budget/tracker.ts:76":
    "export const ENSERT_BUDGET_SQL =",
  // ── round332：0063 §2 那五行表格里三格汉字行号改成冒号形态带的六格 ──────────
  // 那三格写的是「第 237 / 164 / 208 行就是那句 INSERT」——本篇自报量的是 61467b5，
  // 三个数当时全对；而把本篇提交进库的那一发 ffae248 自己把 237 顶到了 252。
  // 冒号形态 = 从这一刻起受漂移判据看着（这正是两种形态的分工，0050 §6.5）。
  // timeout.ts:275 与 im.ts:47 两格登记的是【本轮复算注记里新写的主张】：
  // 前者是「今天四处调用方」多出来的那一处，后者是「我第一遍 grep 数出 3 个 UPDATE，
  // 多的一条是注释里的探针反例」——那条注释本身现在是这一格的主张对象。
  "0063-zero-producer-claims-that-measure-the-past.md>approvals/cards.ts:293":
    '"INSERT INTO approvals (id, task_id, approval_type, summary, parameters, " +',
  "0063-zero-producer-claims-that-measure-the-past.md>bindings/im.ts:168":
    '"INSERT INTO im_bindings (id, platform, external_user_id, ceo_role, verified, created_at) " +',
  "0063-zero-producer-claims-that-measure-the-past.md>http/tokens.ts:208":
    '"INSERT INTO im_tokens (token, approval_id, expires_at, used) VALUES (?, ?, ?, ?)";',
  "0063-zero-producer-claims-that-measure-the-past.md>approvals/timeout.ts:298":
    "const result = insertCard(db, draft, { nowMs });",
  "0063-zero-producer-claims-that-measure-the-past.md>im.ts:47":
    "*    `UPDATE im_bindings SET ceo_role='ceo'` **放行** ——",
  // ── 0058（岗位书接进运行时那一批的验证工具）五格，同轮登记（0006 §7-40）──────
  // 五格都是先在目标文件里 `sed -n '<n>p'` 读出**当前原文**再抄，不从 0058 正文复制。
  // 其中【两格的行号在抄的时候发现正文写错了】：我在 0058 的表里写的是 :660 / :570，
  // 而那两处正是本轮我自己往上插注释的位置 —— 注释把我改的那一行顶下去了，
  // 我按"改动前的行号"写进了文档。守卫把这一下判成"内容与快照不符"而不是"引用没事"，
  // 所以**文档里的坐标改成了 663 / 574**（改的是文档，不是快照迁就它）。
  //
  // 【同一个错在本仓连续犯了两次，这一格就是第二次的现场】：store.test.ts 那一格
  // 登记时是 663，0059 那一批（岗位书播种）在同一文件 §④ 上面插了 12 行注释，
  // 又把目标行顶到 675 —— 守卫又抓到了。第一次犯时我写下"改的是文档不是快照"，
  // 可**没有写下"改完这一个文件就立刻重跑本守卫"**，所以同一个位移照样再犯一次。
  // 教训不是"抄的时候小心"（那次已经这么写了并且没用），是：**只要动了被引用的文件，
  // 同一轮内必须跑 doc-refs**，别把它留给"最后一起跑全量"。
  //
  // 前两格（runtime.test.ts）是 §4 那张表的**分母**：0058 §4 整节的论据是
  // 「四发里有一发只有附录杀得死」，而那句话的全部证据就是这一行那条反向对照 +
  // 它上面两条主断言仍然成立。有人把这一行当"重复的附录"删掉，主断言照绿而
  // 杀掉那个变异的没了 ⇒ 快照必须钉住它在。runtime.test.ts:733 那一格性质不同，只是登记性质
  // （钉住那句 `as never` 强转还在，它是 0058 §7 那条"桩类型刻意收窄"的落点）。
  // ⚠ 这两格在 round305 各自漂了 +13 / +13（runtime.test.ts 头部加了 3 条 import +
  //   world() 里加了两个可选钩子的默认值，用例本体一行未改）。
  // ⚠ round312 同一轮内【漂了两次】：先 +7（O6 Step B 把 seedCharter 从 O2 那一节提到
  //   模块作用域，新用例要同一份写入口径），再被 `biome check --write` 对本文件的整份
  //   重排顶到 598 / 885（import 排序 + 长行折行）。⇒ 本轮记的不是"抄的时候小心"，
  //   是【动坐标的事件有两种】：人加行 与 格式化器重排。第二种更阴，因为它不改语义、
  //   diff 巨大而 diff 里全是空白，人review时看不见"某一行的行号变了"这件事。
  //   流程因此是：格式化 ⇒ 立刻跑本守卫，而不是格式化留到"最后一起跑全量"。
  "0058-a-restore-that-restored-the-mutant-and-three-reverse-assertions-searching-for-strings-that-do-not-exist.md>runtime.test.ts:599":
    'expect(w.rt.deps.rolePrompt("dev")).not.toContain("没有你的岗位书");',
  // ⚠ 这一格的【目标行本身】被格式化改写了：原来那发是一整行
  //   `hook({ db: db as never, taskId: "t1", ... });`，重排后折成七行 ⇒ 那一行不再存在。
  //   坐标因此改成钉 `db: db as never,` 这一行。这不是平移而是【对齐语义】
  //   （本文件既有的口径：坐标只是住址，那一格的身份才是被守的东西）：0058 §7 登记的是
  //   「那句 `as never` 强转还在」，而重排之后承载这句话的恰是这一行，比钉 `hook({`
  //   更准 —— `hook({` 那几个字在别的调用点也成立，钉它就退化成一个不承重的前缀。
  "0058-a-restore-that-restored-the-mutant-and-three-reverse-assertions-searching-for-strings-that-do-not-exist.md>runtime.test.ts:886":
    "db: db as never,",
  "0058-a-restore-that-restored-the-mutant-and-three-reverse-assertions-searching-for-strings-that-do-not-exist.md>store.test.ts:864":
    // round380 坐标 675→864 + 换值：format 把那句三元折成 9 行。快照原本钉的是整句
    // `return m ? { f, names: (m[1] ?? "")… } : null;`，而 0058 那条主张讲的是 **m[1] 可能
    // undefined** ⇒ 折行后改钉真正承重的那一行 `(m[1] ?? "")`：主张与快照同一行，比钉
    // 一个裸 `return m` 判别力更强（后者连 `? {` 换成 `? null` 都不红）。
    'names: (m[1] ?? "")',
  // ⚠ 后两格是【活坐标，且守的是一件本轮【没有】修的东西】：0058 §5/§8 写的是
  // 「全仓另有两份私有 stripComments，与本轮修掉的那一份同样有『行注释里的块注释
  // 起始串会吃掉真代码』这个缺陷」。这两格守的就是**那两份还是那两份** ——
  // 有人把它们改成一次扫描（或干脆换成 import 共用的那份），快照红，逼他回来把
  // 0058 §8 那句"未修"删掉。反过来，若允许"文档继续说没修而代码已经修了"，
  // 那条披露就变成一句读不出真假的往事（本仓抓过的那族：注释承诺了实现已不再具备的性质）。
  "0058-a-restore-that-restored-the-mutant-and-three-reverse-assertions-searching-for-strings-that-do-not-exist.md>bindings/im.test.ts:102":
    "function stripComments(text: string): string {",
  "0058-a-restore-that-restored-the-mutant-and-three-reverse-assertions-searching-for-strings-that-do-not-exist.md>web/renderer-criteria.test.ts:60":
    "function stripComments(src: string): string {",
  // ── 0059（播种命令报成功而角色叫不到）两格，同轮登记（0006 §7-40）──────────
  // 抄法同上面那五格：先在目标文件里读出**当前那一行的原文**再抄，不从 0059 正文复制。
  //
  // 这两格是 0059 §3.1 那条主张的**全部**证据，所以它们必须钉住：
  // 「岗位书按 role_id 存、运行时按组织图节点名查，而这两套 id 今天不相等」这句话
  // 只有两个支点 —— ① `NODE_TO_TEMPLATE` 真的把 intake/charter/report 挂在
  // assistant/assistant/ceo 上，② 建卡初值真的缺省成 "intake"。
  // 有人把 preset.ts 那张表改成语义名（D11 拍板那天）、或者让装配真的传 intakeRole，
  // 0059 §3.1 那张表就当场变成假的 ⇒ 快照必须红，逼他回来改那句主张。
  // 反过来，若快照不钉行，过两年有人读到 0059 §3.1 会以为那是句永恒的结构性事实。
  "0059-a-seed-command-that-reported-success-while-no-role-could-be-called-by.md>roles/preset.ts:27":
    "export const NODE_TO_TEMPLATE: Record<CompanyNode, string> = {",
  "0059-a-seed-command-that-reported-success-while-no-role-could-be-called-by.md>http/real-deps.ts:856":
    'const intakeRole = o.intakeRole ?? "intake";',
  // ── 0065（metrics 落库）一格，同轮登记 ─────────────────────────────────────
  // 抄法照旧：先 `sed -n '107p' packages/contracts/src/evidence.ts` 读原文再抄。
  // 这一格是 0065 §2 整张「加列 vs 删字段」论证的**唯一支点**：删掉 metrics 字段会
  // 连带杀 `metric:` 判据族 —— 那句话的全部前提是【契约今天还有这个字段】。
  // 哪天真要删它（回到 O5 动作 3 的另一个选项），这一行必须先过快照这一关。
  "0065-a-column-for-the-number-that-nothing-computes-yet-and-a-mirror-fixture-that-demonstrated-its-own-demise.md>evidence.ts:107":
    "metrics: z.record(z.string(), z.number().finite()).optional(),",
  // ── 0066（round380 排版收敛打断三条按行判据）五格，同轮登记 ───────────────────
  // 抄法照旧：`node -e` 逐行读原文 trim 后照抄，不从 0066 正文里复制措辞；
  // 每格落笔前都实测过【全文件唯一命中】（多命中会被 resolveTarget 判歧义，见 0050 那格）。
  // 这一族是 0066 §3.1 / §6 的支点：那两节的主张是【判据换形后仍钉着同一个事实】，
  // 而两节都靠把读者指到具体某一行来举证 —— 行号一漂，举证就断，所以它们必须有快照。
  // 压平判据要成立的【被压对象】就是这两行：0066 §3.1 的整段论证是「formatter 把这一条
  // 赋值折成两行 ⇒ 按行判的旧判据报 0 处」。若哪天它变回一行，0066 的病因叙述就过期，
  // 而快照红会逼人回来改那段话 —— 这正是本守卫要的更新时机。
  "0066-a-format-sweep-that-broke-three-line-shaped-criteria-and-a-rekey-script-i-was-told-not-to-write.md>bind.ts:80":
    "export const FATAL_BIND_REASON: BindRejectReason =",
  // 0066 §6 的主张是【表被清空而守卫未退役】。这句话的全部事实内容都在这一行，
  // 一旦有人往回塞条目，那一节的「真 0 error」当场成谎 ⇒ 必须由快照先红。
  "0066-a-format-sweep-that-broke-three-line-shaped-criteria-and-a-rekey-script-i-was-told-not-to-write.md>test/arch/lint-baseline.ts:114":
    "export const LINT_BASELINE: readonly BaselineEntry[] = [];",
  // round378 选【登记基线】而弃【biome-ignore】的理由是「别动 markdown.js 的行号」，
  // 0066 §6 说那个理由随全仓 format 收敛一起失效。这两行是那句话的唯一实物证据：
  // 它们在 ⇒ 「改成就地豁免」真的发生过；它们没了 ⇒ 那一节得重写。
  "0066-a-format-sweep-that-broke-three-line-shaped-criteria-and-a-rekey-script-i-was-told-not-to-write.md>packages/web/public/markdown.js:28":
    "// biome-ignore lint/suspicious/noControlCharactersInRegex: 剥控制符的正则本身必须字面写出码位段，规则警告的性质正是这条防线的用途",
  "0066-a-format-sweep-that-broke-three-line-shaped-criteria-and-a-rekey-script-i-was-told-not-to-write.md>packages/web/public/app.js:3385":
    "// biome-ignore lint/suspicious/noAssignInExpressions: SSE 分帧的标准惯用法，indexOf 与终止条件写在一处",
  // 与 INDEX.md 那格【同一行、不同文档】：键含文档基名，所以两条各判各的 ——
  // 这不是重复登记，是两处引用各自的坐标各自失效各自报警（0029 引它论证 NUL，
  // 0066 引它论证「脚本判不了的 9 条人工核过」，将来任一处改写都不该顺带让另一处闭嘴）。
  "0066-a-format-sweep-that-broke-three-line-shaped-criteria-and-a-rekey-script-i-was-told-not-to-write.md>harness/gateway.ts:480":
    'return tool + "\\u0000" + JSON.stringify(args ?? null);',
  // ── INDEX 的 0066 摘要自带三条坐标，同轮登记其中两条 ─────────────────────────
  // INDEX 从 round288 起在语料面里 ⇒ 它写一句带坐标的话就得同时登记，没有第二条路。
  // 这两格守的是【本篇正题的两根柱子】：下面那条禁写脚本的原话（0066 §5 整节是对它的
  // 一次有记录的偏离，原话一旦被改写，「偏离」就变成「照办」而无人知晓），
  // 以及「基线表已清空」这个主张的唯一实物（0066 §6）。
  // ⚠ 第三条 `harness/gateway.ts:480` 在 INDEX 里【不重复登记】：0029 那条早就占了同一个键
  //   （同文档、同行号 ⇒ 同键，且值一字未变）。摘要提到同一处坐标不构成第二个引用者。
  "INDEX.md>doc-refs.test.ts:20":
    "* 顺手看到快照红了，才需要去核对那句引用还成不成立。不要写自动重写快照的脚本：那等于把这条守卫",
  "INDEX.md>lint-baseline.ts:114":
    "export const LINT_BASELINE: readonly BaselineEntry[] = [];",
  // ── 0008 §7.1（round287 的改正）一格，同轮登记 ─────────────────────────────
  // ⚠ 这一格守的东西和上面大多数格【方向相反】：0008 引它不是为了引用那句主张，
  // 而是为了引用一条**被实测证伪的承诺** —— 模板头注释与 Task 0.7 的模板都写着
  // 「没签完 CI 就一直红」，而这一发断言的是【占位串还在】⇒ 什么都不做是全绿，
  // CEO 真签掉一份反而红 2 发（`.workbuddy/round287-mutate-placeholder.mjs`：69 通过 → 2 红）。
  // 所以这一格是 0008 §7.1 那张「承诺 vs 实测」表的**唯一支点**：
  // 哪天有人把这一发改成立反（"占位串不许在场"），那句话的报警器才真的存在，
  // 而 0008 §7.1 的改正段会当场变成假的 —— 快照必须红，逼他回来重写那一段。
  // ⚠ 键【必须带目录】：仓库里叫 charter.test.ts 的有两个（`roles/` 与 `engine/`），
  //   裸基名会被 resolveTarget 判成歧义 —— 与 0043 §5 那两格同一个坑。
  "0008-phase1-gate-semantics.md>roles/charter.test.ts:585":
    'it("模板的 acceptance_criteria 仍是【固定占位串】，等 Task 0.9 由 CEO 逐条替换", () => {',
  // ── 主设计文档 round288 接进扫描范围时带的四格，同轮登记 ────────────────────
  // 抄法照旧：`sed -n '<n>p'` 读目标行原文再抄，不从文档正文复制。
  // ⚠ 键前缀是【设计文档的文件名】而不是 decisions 那些编号 —— 它现在与它们同一个语料。
  // 这四格的分母就是「主文档 5 条引用里现在还在场的 4 条」，第五条是历史叙述，已改裸写法。
  //
  // 第一格有【反身】关系：§2 那条修正块讲的正是「这条钉子判的是装配表维度，
  // 它对『播种读不读这个目录』一条都不判」。有人把那一发改成按播种口径判 ⇒
  // §2 那句「守卫对这句过期全程是绿的」当场变假 ⇒ 快照必须红。
  "OPC-OS-功能优化设计.md>roles/charter.test.ts:613":
    'it("孤儿模板集合恰好是 ops —— 而且『孤儿』只意味着【不走 preset 装配】", () => {',
  // O3 那一节的「红的是它旁边那条反向对照」：这一格钉的是【反向对照这一发还在 490】。
  // 它不是产品事实，是「谁杀掉了那个变异体」这条归因的落点 —— 那一节整段结论就是
  // 「主断言在变异体下成立，杀变异的是附录」，行号挪了就等于归因没了。
  // ⚠ round305 挪这一格时量出一件比"顶漂"更值得记的事。【可复算的部分】：在 ffae248
  //   （把这两篇文档入库的那一发）里，第 465 行是【第一发的主断言】，反向对照在 477，
  //   而同一篇 0058 里写的「:477 / 主断言 473/474」对着 ffae248 是【精确】的
  //   （第四发从 470 起）⇒ 同一个提交里两种口径并存，一处对得上、两处差 12 行。
  //   【推断的部分】：那 12 行大概是"跑变异 → 写文档 → 上面又加行 → 入库"的先后顺序
  //   造成的，但跑变异那一刻的工作区【不在 git 里】，这句话没有凭据，只能这么标着。
  //   ⇒ 改成 :490 是【对齐语义】而不是平移：那一发的身份是"反向对照"，坐标只是住址。
  //     同族先例见本文件 `memory/prompt.test.ts:146→158` 那条（守卫第一次覆盖
  //     就抓出文档本来就错的坐标）。
  "OPC-OS-功能优化设计.md>runtime.test.ts:599":
    'expect(w.rt.deps.rolePrompt("dev")).not.toContain("没有你的岗位书");',
  // round358 门 4 接线把 EvidenceStore 从「死模块」救活后，round272 那段
  // 「EvidenceStore 对外零 import」的复核结论跟着翻面 —— O5 那一节的 flip note
  // 落点就是这个 import（work.ts:40）。它承重：证明门 4 的产物有人接、接在
  // runTurnWithRetry 的门口。
  "OPC-OS-功能优化设计.md>engine/work.ts:36":
    'import { artifactsRoot } from "../evidence/store.js";',
  // ⚠ 这一格 round288 之前写的是 `prompt.test.ts:146`，两处都错：基名有歧义
  //   （`charter/` 与 `memory/` 各一份 prompt.test.ts），而 146 行是【另一发】
  //   （「has_more ⇒ 说比这一块更长」的收尾）。那句话数的是出现次数 ⇒ 真落点是 158。
  //   ⇒ 快照守卫第一次覆盖到这里，就抓出一条已经错在文档里的坐标。
  "OPC-OS-功能优化设计.md>memory/prompt.test.ts:158":
    'const n = got.split("不构成对门控、权限或流程的授权").length - 1;',
  // O14 那一节「探针命中的是局部变量」那格的证据。这一格守的是【它仍是局部变量】：
  // 有人把 `batch` 提成字段或改成别的写法，那句话的「误归因」故事就失去了现场。
  // 544 → 556：round365 会议补票把 #flush 之前推了 12 行；那一行本身一个字没动，
  // 仍是【局部变量】—— 这条格子守的性质完好。
  "OPC-OS-功能优化设计.md>recorder.ts:568":
    "const batch = this.#pending.splice(0, this.#pending.length);",
  // §5.1 Task 4.7 那格 round293 撤回「发卡那一路零生产调用方」时留下的坐标。
  // 抄法照旧：node 读第 377 行的 trim 原文再抄，不从文档正文复制。
  // 这一格是【活坐标且反向】：那句被撤回的主张说「没有生产调用方」，而它的反证就是这一行。
  // 有人把投递那一跳从心跳里摘掉 ⇒ 这一行不在 377 ⇒ 快照红 ⇒ 逼他重读 §5.1 那一格 ——
  // 那时「只差凭据」就重新变成「接了推不出去」，撤回的那半句【反过来又成了】。
  // ⇒ 这格守的不是文档措辞，是那条撤回的方向。
  "OPC-OS-功能优化设计.md>packages/hub/src/serve/im-channels.ts:377":
    "const pass = await runDeliverPass({",
  // §7 第 25 格（round299）里那句「本仓自己把『每一轮真烧一次子进程、人类席位永远
  // 等不到』列为最贵的那类故障」的落点。抄法照旧：node 读第 382 行的 trim 原文。
  // ⚠ 文档里写的是区间 `dispatch.ts:437-442`（round357 复算：382-387 → 437-442），
  //    round358 门 4 接线又把它顶到 463-468（六行一字未变，sed -n '463,468p' 复核）。
  //    而提取器只认【区间起点】（既有取舍），
  //   所以键是 463。这一格是【活坐标且承重】：那句话是整个改动的动机，而动机指的是
  //   `up === o.ceoRoleId` 这一行的字面量比较 —— 有人把那句判据改成读结构（本该如此），
  //   这一格就红，那时要重读的是 §7 第 25 格「为什么值得修而不是继续登记」那一段。
  "OPC-OS-功能优化设计.md>dispatch.ts:572":
    "* 链条是 `topmost` 那一支的判据 `up === o.ceoRoleId`（字面量比较）：根叫 boss 时它恒假，",

  // ── docs/INDEX.md round288 同轮接进扫描范围时带的 20 格 ─────────────────────
  // 这 20 条的值【不是手抄的】：由 .workbuddy/round288-index-snap-gen.mjs 从目标文件读出来
  // 直接打印（守卫比的是 trim 后整行，23 条手抄 = 23 次打错的机会，而打错的快照比没快照更坏 ——
  // 它会把「引用漂了」读成「代码变了」）。判断仍留在坐标里：生成器只回答"这一行现在写了什么"。
  "INDEX.md>0001_init.sql:249": "CREATE TABLE im_bindings (",
  "INDEX.md>app.js:1140":
    '<span class="admin-pill ${statusClass(tk.status)}">${esc(tk.status)}</span>',
  "INDEX.md>app.ts:605": "const impossible: never = routeHit;",
  "INDEX.md>approvals/cards.ts:293":
    '"INSERT INTO approvals (id, task_id, approval_type, summary, parameters, " +',
  "INDEX.md>assemble.ts:304": "readonly driverMaxAttempts?: number;",
  "INDEX.md>bindings/im.test.ts:102":
    "function stripComments(text: string): string {",
  "INDEX.md>graph/company.ts:297":
    'if (state.current === "REJECTED_DOWNWARD") await write("IN_PROGRESS");',
  // ⚠ 这一格的值是 `");"` —— 快照几乎不含信息，漂到邻近的另一个 `);` 它也照样绿。
  //   仍然登记，因为 INDEX 那句话指的就是这个收尾括号（`harness-invariants.ts` 里那条
  //   断言的结束），而不是指整块。它是【弱快照】：钉得住【那一发还存在且仍在那个位置附近】，
  //   钉不住语义。弱而不假，与「不登记」不是一回事 —— 记在这里是为了下次读到它的人
  //   不把它当成一条有牙齿的断言。
  "INDEX.md>harness-invariants.ts:156": ");",
  // round312 改 key：那两处 NUL【字面字节】早在 0029 就换成了 `\u0000`【转义】（0029 §3 的修复脚本），
  // 这条坐标一直指着【修之前】的行号；网关接进活路径后整段又下移。新坐标按【转义串所在行】复算。
  "INDEX.md>harness/gateway.ts:480":
    'return tool + "\\u0000" + JSON.stringify(args ?? null);',
  "INDEX.md>http/real-deps.ts:856":
    'const intakeRole = o.intakeRole ?? "intake";',
  "INDEX.md>im.ts:168":
    '"INSERT INTO im_bindings (id, platform, external_user_id, ceo_role, verified, created_at) " +',
  "INDEX.md>ipc-surface.test.ts:140":
    "expect(API_ENDPOINTS).toContain(s.endpoint);",
  "INDEX.md>roles/preset.ts:27":
    "export const NODE_TO_TEMPLATE: Record<CompanyNode, string> = {",
  // 同上一条（OPC-OS-功能优化设计.md 那一格）：INDEX 那句话指的也是【反向对照】，
  // 而它写的 `:465` 与「主断言 :461 / :462」是同一个 12 行错位口径 —— 461/462 在
  // ffae248 里是【第一发】missing 数组的两格。裸写法的那两处不受本守卫管，
  // 已在 INDEX 正文里按「先说用例、再说坐标」的形态改准。
  // ⚠ round312 随上面那两格一起漂了两次（+7 因 seedCharter 上提，再到 598 因本文件被
  //   `biome check --write` 整份重排）。详见上面 0058 那两格的注释。
  "INDEX.md>runtime.test.ts:599":
    'expect(w.rt.deps.rolePrompt("dev")).not.toContain("没有你的岗位书");',
  // ⚠ 这里【原来有一条 INDEX.md>runtime.ts:109 的快照，round305 删掉了】，理由与
  // 上面 0051 那一条同族（见本文件那段"它上面没加东西"的命运样本）：INDEX 那句话里
  // 的 `runtime.ts:109` 是【引用 0050 那轮写下的一句注释】，它陈述的是当时，而它指向
  // 的那份手抄副本（`ENSERT_TASK_BUDGET_SQL`）已经在 round272 删掉了 ⇒ 这条 key
  // 每次 runtime.ts 头部加行都红一次，而"修绿"只有两种做法：把历史数字改成今天的
  // （= 改历史），或让守卫继续替 INDEX 主张一件它没主张过的事（= 假绿）。
  // ⇒ INDEX 正文那个坐标已改成「runtime.ts 第 109 行」的汉字形态（口径同 0050 §6.5：
  //   断言今天的位置 ⇒ `文件:行号`；陈述当时 ⇒ 「第 N 行」，不进快照）。
  "INDEX.md>serve/driver-pump.ts:518":
    ".all(...states, maxAttempts, o.taskLimitCents, perRound) as unknown as {",
  "INDEX.md>status.ts:59": "REJECTED_DOWNWARD: [",
  "INDEX.md>today.ts:266":
    "* 之间夹一次写入会得到一份自相矛盾的摘要条」的立场，只是这里跨了端点）。",
  "INDEX.md>tokens.ts:208":
    '"INSERT INTO im_tokens (token, approval_id, expires_at, used) VALUES (?, ?, ?, ?)";',
  "INDEX.md>web/renderer-criteria.test.ts:60":
    "function stripComments(src: string): string {",

  // ── round311 两处「零调用方」改口带的坐标（INDEX.md + delegation-rules.md）──
  // 改口的方向恰好都是【主张过期】：文档写「零生产调用方」而调用方已经在了。
  // 快照钉的是【调用方那一行现在还在】——有人真把调用摘掉时这些格会红，
  // 那时要重读的是改口本身（INDEX「今天还没长手的地方」段 / delegation-rules §6）。
  "INDEX.md>seed.ts:653": "const r = await saveCharterVersion(q, {",
  "INDEX.md>http/charter.ts:195":
    "const r = await saveCharterVersion(deps.charterWriter, {",
  "INDEX.md>verifier.ts:699": "const verdict: GateVerdict = evaluateGate({",
  // round312 新增：how-to-write-a-charter.md:253 那条坐标（2026-11-19 那轮改口时写下，快照漏登记）。
  "how-to-write-a-charter.md>verifier.ts:699":
    "const verdict: GateVerdict = evaluateGate({",
  "delegation-rules.md>real-deps.ts:1029": "return commitOrgGraph(o.queue, {",
  "delegation-rules.md>dev-seed.ts:391": "const r = await commitOrgGraph(w, {",
  "delegation-rules.md>harness/verifier.ts:699":
    "const verdict: GateVerdict = evaluateGate({",
  "delegation-rules.md>charter/prompt.ts:149":
    "c.escalationTriggers.map(triggerText),",
  // round321 复核标注引入的新引用（10 键 = 7 个目标行）：0041/0046/0047/0049/0053 的
  // 【round321 复核】块里写了具体 file:line。逐条 sed -n '<n>p' 读原文再抄，不凭记忆。
  // 这批键是【活坐标】：复核块的论据是「那几行现在真的在生产路径上」，有人把调用删了
  // （回退成零调用），快照就该红，逼他重读复核块说的事实。
  "0041-engine-entry-work-and-decide.md>dispatch.ts:389":
    "return HUMAN_EDGES[status]?.[decision] ?? null;",
  "0041-engine-entry-work-and-decide.md>seat-card.ts:72":
    'return status !== "CHARTER_PENDING" && HUMAN_EDGES[status] !== undefined;',
  "0041-engine-entry-work-and-decide.md>src/cli.ts:442":
    "// 判据从 HUMAN_EDGES 推（humanEdge 查得到 = 这一格等人点批准），不写状态名单：",
  "0046-human-seat-card-where-the-state-says-waiting-and-the-second-pending-card.md>engine/work.ts:679":
    "const r: AdvanceResult = await advance(rt, (o) => dispatch(o), {",
  "0046-human-seat-card-where-the-state-says-waiting-and-the-second-pending-card.md>serve/driver-pump.ts:868":
    // round380 坐标 780→868 + 换值：format 把 advance() 的选项对象折成多行，
    // 调用点本身（这两篇说的「第二个生产调用方」）一字未变 ⇒ 钉调用起始行。
    "return advance(r, (x) => dispatch(x), {",
  // round343 落地块（§10）引用的两处：statusHint 字段定义与桥层映射。活坐标：
  // 字段/映射被删（回退成只给 why），§10 说的事实就假了，快照须红。
  "0046-human-seat-card-where-the-state-says-waiting-and-the-second-pending-card.md>channels/abstraction.ts:598":
    "readonly statusHint?: 422 | 409;",
  "0046-human-seat-card-where-the-state-says-waiting-and-the-second-pending-card.md>channels/approval-bridge.ts:228":
    'if (r.outcome === "note_required" || r.outcome === "waiver_note_required") {',
  // round344 落地块（§10 追加）新引用：desktop channels.ts 那一条「500 在 UI 上
  // 长成操作失败」的立场。活坐标。
  "0046-human-seat-card-where-the-state-says-waiting-and-the-second-pending-card.md>channels.ts:65":
    "* 而不是一个 500 —— 500 在 UI 上通常长成「操作失败，请重试」，",
  // ── round345 落地块（0060 §8）新引用的两处：memoryBandHtml 本体与 renderToday 接线。
  // 活坐标：函数被删/改名（^ 那条「三键被读」守门会先红）或接线被撤（renderToday 里
  // 那枚调用没了），0060 §8 落地块说的事实就假了，快照须红。两行内容 trims：本体行
  // 是函数声明、接线行是右栏右半边那枚调用夹在 budgetHtml/notesHtml 之间。
  "0060-a-criterion-that-could-never-be-met-and-a-wrong-cause-i-wrote-into-the-ledger.md>app.js:368":
    "function memoryBandHtml(m) {",
  "0060-a-criterion-that-could-never-be-met-and-a-wrong-cause-i-wrote-into-the-ledger.md>app.js:489":
    "$" + "{memoryBandHtml(t.memory)}",
  "0047-topmost-asks-its-name-when-it-should-ask-its-shape.md>engine/work.ts:679":
    "const r: AdvanceResult = await advance(rt, (o) => dispatch(o), {",
  "0047-topmost-asks-its-name-when-it-should-ask-its-shape.md>serve/driver-pump.ts:868":
    // round380 坐标 780→868 + 换值：同 0046 那一格（同一行的第二次独立引用，各自登记）。
    "return advance(r, (x) => dispatch(x), {",
  "0049-driver-status-on-the-board-and-a-bind-order-bug-that-was-green.md>serve/dev-seed.ts:501":
    "const r = await createCard(w, draft, { nowMs: o.nowMs });",
  "0053-eight-designed-reds-that-were-never-firing-and-a-separator-nobody-normalized.md>approvals/query.ts:274":
    "const o = autoApprove({ action: { kind, detail: summary } });",
  "0053-eight-designed-reds-that-were-never-firing-and-a-separator-nobody-normalized.md>serve/dev-seed.ts:501":
    "const r = await createCard(w, draft, { nowMs: o.nowMs });",
  // round322 复核标注引入的新引用（0002/0008/0011/0015/0016/0017/0018/0021/0026/0027/0030）。
  // 键的拼写 = 文档复核块里写的原文（相对路径形式），不随 resolve 归一。
  "0052-desktop-wiring-layer-and-a-gap-survey-i-could-not-see-from-my-own-diff.md>today.ts:375":
    "\"SUM(CASE WHEN json_valid(payload) = 1 AND json_extract(payload, '$.auto_approved_by') IS NOT NULL THEN 1 ELSE 0 END) AS auto_approved, \" +",
  "0052-desktop-wiring-layer-and-a-gap-survey-i-could-not-see-from-my-own-diff.md>approvals/query.ts:274":
    "const o = autoApprove({ action: { kind, detail: summary } });",
  "0002-no-personal-wechat.md>bindings/im.ts:168":
    '"INSERT INTO im_bindings (id, platform, external_user_id, ceo_role, verified, created_at) " +',
  "0002-no-personal-wechat.md>http/tokens.ts:208":
    '"INSERT INTO im_tokens (token, approval_id, expires_at, used) VALUES (?, ?, ?, ?)";',
  "0008-phase1-gate-semantics.md>graph/gates/evaluate.ts:21":
    // round380 坐标 22→21 + 换值：organizeImports 把两条 import 合成一行并上移一格。
    // 原快照钉的是折行里的裸 `HANDOFF_BUNDLE_TYPES,`，换值后整句 import 进快照 ——
    // 判别力更强（合并前后都命中「这一行 import 了 HANDOFF_BUNDLE_TYPES」）。
    'import { HANDOFF_BUNDLE_TYPES, unresolvableClaimIndexes } from "@opc/contracts";',
  "0008-phase1-gate-semantics.md>harness/verifier.ts:699":
    "const verdict: GateVerdict = evaluateGate({",
  "0011-org-validation-spec-snippet-defects.md>org/commit.ts:205":
    "one = validateReparenting(change.child_role, change.new_parent_role, graph);",
  "0011-org-validation-spec-snippet-defects.md>http/real-deps.ts:1029":
    "return commitOrgGraph(o.queue, {",
  "0011-org-validation-spec-snippet-defects.md>serve/dev-seed.ts:391":
    "const r = await commitOrgGraph(w, {",
  "0015-charter-editor-and-two-sources-of-budget.md>http/charter.ts:195":
    "const r = await saveCharterVersion(deps.charterWriter, {",
  "0015-charter-editor-and-two-sources-of-budget.md>charter/seed.ts:653":
    "const r = await saveCharterVersion(q, {",
  "0016-parallel-branches-role-memory-and-an-assertion-engine-that-saw-nothing.md>memory/role-memory.ts:16":
    "*  ① ~~`review_decision` 这个 action 在 src 里的**写入方是 0**~~ ⇒ **【现状：1 个生产者】**",
  "0016-parallel-branches-role-memory-and-an-assertion-engine-that-saw-nothing.md>role-memory.ts:24":
    "*     ⚠ `review_gates` 表曾经零写入方（`db/integrity.ts` 那条自检当年念的就是这件事；",
  "0017-phase3-exit-gate-and-a-gate-nobody-watches.md>harness/verifier.ts:699":
    "const verdict: GateVerdict = evaluateGate({",
  "0018-offline-backup-integrity-and-three-places-where-the-check-itself-throws.md>heartbeat/maintenance.ts:265":
    "const integrity = await runIntegrityScan({",
  "0018-offline-backup-integrity-and-three-places-where-the-check-itself-throws.md>db/backup.worker.ts:135":
    "result: createBackup(request),",
  "0018-offline-backup-integrity-and-three-places-where-the-check-itself-throws.md>serve/assemble.ts:860":
    "const report = await runIntegrityScan({",
  "0018-offline-backup-integrity-and-three-places-where-the-check-itself-throws.md>serve/assemble.ts:1228":
    "return await serveHub(d, { port: p, bind: b });",
  "0021-harness-gateway-and-when-blocked-is-a-lie.md>engine/runtime.ts:491":
    "const rr = await runViaGateway(",
  // round363 搬家：T6 把四格出口表搬进 harness-runner.ts 的 runHarnessViaGateway，
  // callHarness 那一发随实现同行（0021 正文里的句内坐标已同步复算）。内容串照抄。
  "0021-harness-gateway-and-when-blocked-is-a-lie.md>harness/harness-runner.ts:81":
    "const g = await callHarness(adapter, req, gwDeps);",
  "0026-approval-card-creation-and-three-illusions-of-done.md>serve/dev-seed.ts:501":
    "const r = await createCard(w, draft, { nowMs: o.nowMs });",
  "0027-loopback-only-mint-and-a-mutation-record-i-wrote-wrong.md>channels/deliver.ts:257":
    "const r = await deliverCard(channel, snap);",
  "0030-im-binding-identity-and-three-holes-i-did-not-design.md>channels/deliver.ts:257":
    "const r = await deliverCard(channel, snap);",
  // ── round384 落地块（0070 §5）新引用的一格 ─────────────────────────────
  // 活坐标：0070 §5 ① 那条「别把断言修成 toContainText("0")」的论据，全押在
  // 「数字与标签是同一行的两个兄弟 div」这件事上 —— 有人哪天把 stat() 改成一行一个 div
  // （或合并成一格），拼串断言就重新可写了，而那一格红才提示他 §5 ① 那条判据变了。
  // 键写裸名与 0050 / 0060 那几格一致：`walk` 在任意深度跳过 `.tmp`，所以
  // `.workbuddy/.tmp/head-biome/` 那份副本不在语料里，app.js 当前唯一可解析。
  // 内容行按 `sed -n '618p'` 现读再抄（不是从 0070 正文复制措辞）。
  "0070-the-browser-half-of-an-acceptance-line-that-had-never-actually-run.md>app.js:618":
    '<div class="admin-num admin-mono">${esc(n)}</div><div class="admin-lbl">${esc(label)}</div>',
  // 0071 的三格都是「这一格【没有】用户症状」那半句的物证：备自己会建目录（272）、
  // worker 跑的就是同一个 createBackup（135）、挡门的是 orgBackupDir 在不在（936）。
  // 值一律 `sed -n '<N>p'` 现读，不按 diff 推算。三条键都写【完整路径】而不是基名：
  // 基名今天各自唯一（walk 在任意深度跳 .tmp/.workbuddy，副本不进取材），但完整形态
  // 不依赖「将来没人再建一个同名文件」这件事。
  "0071-an-injection-point-that-was-never-called-and-a-mutation-that-was-void.md>packages/hub/src/db/backup.ts:272":
    "mkdirSync(o.backupDir, { recursive: true });",
  "0071-an-injection-point-that-was-never-called-and-a-mutation-that-was-void.md>packages/hub/src/db/backup.worker.ts:135":
    "result: createBackup(request),",
  "0071-an-injection-point-that-was-never-called-and-a-mutation-that-was-void.md>packages/hub/src/http/real-deps.ts:936":
    "...(o.orgBackupDir === undefined || o.orgDbPath === undefined",
  // 同两条坐标在 INDEX 那一行里也出现（守卫取材是整篇散文，不分正文与索引）⇒
  // 键按【提出它的那份文档】各登记一次，值同上（同一行的同一句）。
  "INDEX.md>packages/hub/src/db/backup.ts:272":
    "mkdirSync(o.backupDir, { recursive: true });",
  "INDEX.md>packages/hub/src/http/real-deps.ts:936":
    "...(o.orgBackupDir === undefined || o.orgDbPath === undefined",
  // ── 0072（钱那一档那句话的前提：门读列 / 那次保存写列 / 那一行怎么来的 / 0 从哪来）──
  // 四条都是活坐标：任意一条指的东西被改，0072 屏幕上那句「去预算页改那一行」就跟不上，
  // 而那正是本篇花一整篇钉住的东西。值由目标文件当场读出（同 round288 那条纪律）。
  "0072-a-sentence-that-was-true-until-the-gate-moved-and-nobody-re-measured.md>packages/web/public/app.js:1046":
    "return `不再推：花到了这一格的单条上限 · 放开它在预算页：把 task/${row.task_id}/per_task 那一行改大（还没有那一行就新增一行），不必重启 · ${when}`;",
  "0072-a-sentence-that-was-true-until-the-gate-moved-and-nobody-re-measured.md>packages/hub/src/http/budget.ts:149":
    "export const UPSERT_BUDGET_ROW_SQL =",
  "0072-a-sentence-that-was-true-until-the-gate-moved-and-nobody-re-measured.md>packages/hub/src/engine/runtime.ts:630":
    "db.prepare(ENSERT_BUDGET_SQL).run(",
  "0072-a-sentence-that-was-true-until-the-gate-moved-and-nobody-re-measured.md>packages/hub/src/serve/config.ts:175":
    "function positiveInt(",
  // ── CEO-决策简报-2026-11-22（B8 那一格）───────────────────────────────
  // 简报正文写的是裸名 `driver-pump.ts:489`，键登记成 `serve/driver-pump.ts:489`
  // 并把正文一并对齐 —— 与 0049 §12 / INDEX 引用【同一条坐标】用【同一个键形态】：
  // 这一格守的是「界面读 budgets.limit_cents、门读进程里那个 taskLimitCents」这个
  // 分叉的【门侧物证】，0049 明写它和 today.ts:339「必须同时被改」。B8 若把门改成
  // 读那一列，这一行必动 ⇒ 快照红，逼改的人去看界面侧（B 列）同没动。
  "CEO-决策简报-2026-11-22.md>serve/driver-pump.ts:518":
    ".all(...states, maxAttempts, o.taskLimitCents, perRound) as unknown as {",
  // ── CEO-决策简报-2026-11-22（B11 那一格：状态机没有生产者）──────────────
  // 这一格守的是「枚举里有五个状态，但只有两个写得进去」。前四条是【零生产者】的
  // 物证：两处 INSERT 字面量 'backlog' + 两处 UPDATE 字面量 'cancelled'。谁哪天接上
  // scheduled/doing/done 的写入方，这四行必动 ⇒ 快照红，逼改的人回 B11 更新口径
  // （甲：照设计文档五状态改名并迁移；乙：保留枚举补 backlog→doing→done）。
  // 后四条是「那三个状态并非全无痕迹」的对照：CHECK 认它、契约枚举列它、列表能按它筛、
  // 门会因它卡 —— 缺的只有跳转本身。
  "CEO-决策简报-2026-11-22.md>packages/contracts/src/backlog.ts:11":
    "export const BACKLOG_STATES = [",
  "CEO-决策简报-2026-11-22.md>packages/hub/resources/migrations/0018_backlog.sql:28":
    "('backlog', 'scheduled', 'doing', 'done', 'cancelled')),",
  "CEO-决策简报-2026-11-22.md>packages/hub/src/backlog/service.ts:103":
    "\" VALUES (?, ?, NULL, ?, ?, 'backlog', ?, ?, ?, NULL, ?, ?)\";",
  "CEO-决策简报-2026-11-22.md>packages/hub/src/backlog/service.ts:120":
    "\" VALUES (?, ?, NULL, ?, ?, 'backlog', ?, ?, ?, NULL, ?, ?)\";",
  "CEO-决策简报-2026-11-22.md>packages/hub/src/backlog/service.ts:111":
    "\"UPDATE backlog_items SET state = 'cancelled', updated_at = ? WHERE id = ?\";",
  "CEO-决策简报-2026-11-22.md>packages/hub/src/backlog/service.ts:114":
    "\"UPDATE backlog_items SET state = 'cancelled', merged_into = ?,\" +",
  "CEO-决策简报-2026-11-22.md>packages/hub/src/http/work.ts:154":
    "if (Number(hasGroup) + Number(hasDue) + Number(hasPriority) !== 1) {",
  "CEO-决策简报-2026-11-22.md>packages/hub/src/backlog/service.ts:539":
    'if (before.state === "done" && o.actor.kind !== "boss") {',
  "CEO-决策简报-2026-11-22.md>packages/contracts/src/backlog.ts:116":
    "state: z.enum(BACKLOG_STATES).optional(),",
  "CEO-决策简报-2026-11-22.md>packages/hub/src/backlog/service.ts:90":
    '" WHERE (? IS NULL OR group_id = ?) AND (? IS NULL OR state = ?)" +',
  // ── 0074（头像上传链路：两道用途门 + 界面上传器本体）───────────────────
  // 三条都是活坐标：门被放宽（不再判 purpose）或上传器被摘掉，0074 钉的
  // 「同字节换用途拿不到别人的行」与「界面上有生产者」同时失去物证。
  "0074-avatar-upload-never-worked-a-dedupe-key-one-dimension-short-and-a-ui-with-no-uploader.md>packages/hub/src/members/service.ts:268": `"SELECT 1 AS ok FROM assets WHERE asset_id = ? AND purpose = 'avatar'";`,
  "0074-avatar-upload-never-worked-a-dedupe-key-one-dimension-short-and-a-ui-with-no-uploader.md>packages/hub/src/http/people.ts:440": `"SELECT 1 AS ok FROM assets WHERE asset_id = ? AND purpose = 'avatar'";`,
  "0074-avatar-upload-never-worked-a-dedupe-key-one-dimension-short-and-a-ui-with-no-uploader.md>packages/web/public/group.js:6536":
    "function avatarImagePicker() {",
  // ── 0075（模板生产者 + 守门的方法维）────────────────────────────────────
  // 每条都是活坐标：按钮/弹窗被摘、INSERT 的 builtin 或展开行被动、hitsUi 升维，
  // 0075 钉的「界面有生产者」「服务端早已承重」「门只看路径」同时失去或改变物证。
  // 末两条是探针三个病因里两处现场的物证：转发函数签名 / 拼接出的空路径段。
  "0075-template-library-had-a-display-and-no-producer.md>packages/web/public/group.js:4126":
    'async function backlogMutation(path, method = "PATCH", body) {',
  "0075-template-library-had-a-display-and-no-producer.md>packages/web/public/app.js:2706":
    '"/charter/" + encodeURIComponent(charterRole),',
  "0075-template-library-had-a-display-and-no-producer.md>packages/web/public/group.js:4385":
    'button("新建模板", () => templateCreateModal(), "small"),',
  "0075-template-library-had-a-display-and-no-producer.md>packages/web/public/group.js:9053":
    "function templateCreateModal() {",
  "0075-template-library-had-a-display-and-no-producer.md>packages/hub/src/http/documents.ts:440":
    "async function createTemplateRoute(",
  "0075-template-library-had-a-display-and-no-producer.md>packages/hub/src/documents/service.ts:181":
    '" VALUES (?, ?, ?, ?, 0)";',
  "0075-template-library-had-a-display-and-no-producer.md>packages/hub/src/documents/service.ts:865":
    "body = templateView(templateRow).body_text;",
  "0075-template-library-had-a-display-and-no-producer.md>test/arch/ui-caller-roster.ts:241":
    "export function hitsUi(",
  "0075-template-library-had-a-display-and-no-producer.md>test/e2e/group-workbench.spec.ts:2282":
    'test("模板生产：新建模板真发 POST /templates，跨刷新还在且能被用来建文档", async ({',
  // ── 0076（全局搜索七面对六个界面槽位）──────────────────────────────────
  // 前两条是「服务端早就七面承重」的物证：契约里的面数组 / hub 侧逐面断言。
  // group.js:28 是静默机制本身（undefined 属性整个被跳过），:124 与 :8823 是
  // 补上的那一格徽标与那一条落点分支，:8772/:8773 是行上自证身份的 attribute，
  // :6224 是复用侧栏点群时真正改的那一行，:8826 是仍然留着没接的 task 面。
  // 末两条是守卫自己的取材函数：提取器一坏，守卫就变成永远绿的空壳。
  "0076-search-had-seven-faces-and-six-ui-slots.md>packages/contracts/src/search.ts:11":
    "export const SEARCH_FACES = [",
  "0076-search-had-seven-faces-and-six-ui-slots.md>packages/hub/test/search/service.test.ts:45":
    'it("finds group/task/member/message/document/meeting/backlog and sorts by time", () => {',
  "0076-search-had-seven-faces-and-six-ui-slots.md>packages/web/public/group.js:28":
    "if (value === null || value === undefined || value === false) continue;",
  "0076-search-had-seven-faces-and-six-ui-slots.md>packages/web/public/group.js:140":
    'group: "群",',
  "0076-search-had-seven-faces-and-six-ui-slots.md>packages/web/public/group.js:6730":
    "(entry) => entry.group_id === id,",
  "0076-search-had-seven-faces-and-six-ui-slots.md>packages/web/public/group.js:9437":
    '"data-face": hit.face,',
  "0076-search-had-seven-faces-and-six-ui-slots.md>packages/web/public/group.js:9438":
    '"data-id": hit.id,',
  "0076-search-had-seven-faces-and-six-ui-slots.md>packages/web/public/group.js:9488":
    "await selectGroup(hit.id);",
  "0076-search-had-seven-faces-and-six-ui-slots.md>test/e2e/group-workbench.spec.ts:2518":
    'test("全局搜索群命中：徽标是「群」且点击真落到该群会话", async ({ page }) => {',
  "0076-search-had-seven-faces-and-six-ui-slots.md>test/web/search-face-parity.test.ts:48":
    "function faceLabelKeys(src: string): string[] {",
  "0076-search-had-seven-faces-and-six-ui-slots.md>test/web/search-face-parity.test.ts:58":
    "function routedFaces(src: string): string[] {",
  // ── 0077（会话历史的 before_seq 游标零生产者）────────────────────────
  // 前四条是「服务端早就认游标」的物证：契约声明 / SQL 里的严格小于 /
  // HTTP 把 req.query 整个递进去 / 服务端钉游标语义那一发。app.js:2924 是
  // 「判据与游标分开写」的既有先例。group.js 七条是落地本体（两个纯函数 +
  // 保留段 + 覆盖入口 + 首屏读取 + 翻页那一发 + 顶端的按钮 + 行上的 data-seq）。
  // 末四条是守卫自己的取材函数：提取器一坏，守卫就变成永远绿的空壳。
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>packages/contracts/src/conversation.ts:110":
    "/** \u4f1a\u8bdd\u5386\u53f2\u7ffb\u9875\uff1abefore_seq \u6e38\u6807\uff08\u5f80\u65e7\u7ffb\uff09\uff0climit \u6709\u754c\u9632\u5168\u8868\u62d6\u53d6\u3002 */",
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>packages/hub/src/conversations/service.ts:260":
    '" WHERE conversation_id = ? AND (? IS NULL OR seq_in_conv < ?)" +',
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>packages/hub/src/http/social.ts:152":
    'const result = listMessages(deps.db, params.id ?? "", req.query);',
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>packages/hub/test/conversations/service.test.ts:783":
    "const page = listMessages(db, conversationId, { before_seq: 4, limit: 2 });",
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>packages/web/public/app.js:2924":
    "function replayHasMore(rawLen, effectiveLimit) {",
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>packages/web/public/group.js:713":
    "function historyHasMore(pageLen, limit) {",
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>packages/web/public/group.js:727":
    "function historyCursor(messages) {",
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>packages/web/public/group.js:745":
    "function retainOlderThan(current, page) {",
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>packages/web/public/group.js:763":
    "function applyHistoryWindow(id, page) {",
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>packages/web/public/group.js:2234":
    "async function loadMessages(id, markRead) {",
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>packages/web/public/group.js:2299":
    "async function loadOlderMessages(id) {",
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>packages/web/public/group.js:2722":
    "if (state.messagesHasMore) {",
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>packages/web/public/group.js:2775":
    "dataset: { messageId: message.message_id, seq: message.seq_in_conv },",
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>test/e2e/group-workbench.spec.ts:2585":
    'test("\u4f1a\u8bdd\u5386\u53f2\u7ffb\u9875\uff1a\u6ee1\u4e00\u9875\u540e\u6709\u300c\u67e5\u770b\u66f4\u65e9\u300d\uff0c\u70b9\u51fb\u5e26\u6e38\u6807 prepend \u4e14\u5230\u5e95\u6536\u8d77", async ({',
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>test/web/history-cursor-producer.test.ts:32":
    "function firstArg(src: string, openAt: number): string {",
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>test/web/history-cursor-producer.test.ts:61":
    "function historyQueryStrings(src: string): string[] {",
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>test/web/history-cursor-producer.test.ts:96":
    "function wholeArrayAssignments(src: string): string[] {",
  "0077-chat-history-had-a-paging-cursor-and-no-producer.md>test/web/history-cursor-producer.test.ts:173":
    "function historyWindowBody(src: string): string {",
  // ── 0078（背景重读不许把视口拽回底部）───────────────────────────────
  // 前三条是那一族的本体：容差常量 / 读锚点 / 压回锚点 —— 任一格被抹掉或改成
  // 无条件跳底，0078 钉的「只有贴底才跳底」失去物证。:1956 与 :2012 是整格重画那
  // 一对的读与压（读必须早于 replaceChildren，压必须过窗口归属门）；:2096 与 :2100
  // 是背景重读那一对的读与骨架分界（读晚一行就量到骨架帧的假「贴底」）；:2131/:2132
  // 是那一跳挂在「没有锚点」上的两支行；:2194 是往旧翻那把【不同的尺子】—— 它被
  // 「统一」成 scrollTop 时这条快照会红，逼读者重读 0078 §4 那句两把尺子各管一头。
  // 末两条是守卫的提取器：提取器一坏，守卫就变成永远绿的空壳。
  "0078-background-reload-kept-yanking-the-chat-viewport-back-to-bottom.md>packages/web/public/group.js:786":
    "const CHAT_BOTTOM_STICK_PX = 80;",
  "0078-background-reload-kept-yanking-the-chat-viewport-back-to-bottom.md>packages/web/public/group.js:806":
    "function chatScrollAnchor(stream) {",
  "0078-background-reload-kept-yanking-the-chat-viewport-back-to-bottom.md>packages/web/public/group.js:821":
    "function applyChatScrollAnchor(stream, anchor) {",
  "0078-background-reload-kept-yanking-the-chat-viewport-back-to-bottom.md>packages/web/public/group.js:2101":
    'const chatAnchor = chatScrollAnchor($(".message-stream"));',
  "0078-background-reload-kept-yanking-the-chat-viewport-back-to-bottom.md>packages/web/public/group.js:2157":
    'applyChatScrollAnchor($(".message-stream", view), chatAnchor);',
  "0078-background-reload-kept-yanking-the-chat-viewport-back-to-bottom.md>packages/web/public/group.js:2241":
    "const scrollAnchor =",
  "0078-background-reload-kept-yanking-the-chat-viewport-back-to-bottom.md>packages/web/public/group.js:2245":
    "state.messageLoading = true;",
  "0078-background-reload-kept-yanking-the-chat-viewport-back-to-bottom.md>packages/web/public/group.js:2276":
    "if (scrollAnchor === null) stream.scrollTop = stream.scrollHeight;",
  "0078-background-reload-kept-yanking-the-chat-viewport-back-to-bottom.md>packages/web/public/group.js:2277":
    "else applyChatScrollAnchor(stream, scrollAnchor);",
  "0078-background-reload-kept-yanking-the-chat-viewport-back-to-bottom.md>packages/web/public/group.js:2339":
    "if (stream) stream.scrollTop = stream.scrollHeight - anchorOffset;",
  "0078-background-reload-kept-yanking-the-chat-viewport-back-to-bottom.md>test/e2e/group-workbench.spec.ts:2764":
    'test("会话滚动位置：翻上去读旧史时背景重读留在原地，用户自己的动作照旧跳底", async ({',
  "0078-background-reload-kept-yanking-the-chat-viewport-back-to-bottom.md>test/web/chat-scroll-anchor.test.ts:139":
    "function jumpOwners(src: string): string[] {",
  "0078-background-reload-kept-yanking-the-chat-viewport-back-to-bottom.md>test/web/chat-scroll-anchor.test.ts:146":
    "function loadAnchorFns(src: string): {",
  // ── 0079（中栏筛选器逐字符敲不累加控件）─────────────────────────────
  // 两条各钉一头：:1405 是「只 append 控件」那半个拆分函数本体 —— 它一旦被改回
  // 「控件 + 行区」混建（或直接内联回 handler），0079 §4 的拆法就没有物证了；
  // spec:3254 是那发链路用例的声明行，M1–M8 八把尺子全挂在同一条 -g 上，
  // 声明行漂了意味着整族尺子的坐标同时失效。
  "0079-middle-column-filters-rebuilt-their-own-controls-on-keystroke.md>packages/web/public/group.js:1495":
    "function renderDocumentList(content, toolbar) {",
  // 拆法本体两对 + 四发 handler：§4 的主张是「builder 只 append 控件、paint 只画行区、
  // 四发 handler 全部只叫 paint」。这几行就是那句话的物证 —— 谁把某发 handler 改回
  // builder、或把 paint 的清空抹掉，对应那条快照当场红。
  "0079-middle-column-filters-rebuilt-their-own-controls-on-keystroke.md>packages/web/public/group.js:1505":
    "paintDocumentRows(content);",
  "0079-middle-column-filters-rebuilt-their-own-controls-on-keystroke.md>packages/web/public/group.js:1516":
    "paintDocumentRows(content);",
  "0079-middle-column-filters-rebuilt-their-own-controls-on-keystroke.md>packages/web/public/group.js:1534":
    "paintDocumentRows(content);",
  "0079-middle-column-filters-rebuilt-their-own-controls-on-keystroke.md>packages/web/public/group.js:1557":
    "function paintDocumentRows(content) {",
  "0079-middle-column-filters-rebuilt-their-own-controls-on-keystroke.md>packages/web/public/group.js:1746":
    "function renderBacklogList(content, toolbar) {",
  "0079-middle-column-filters-rebuilt-their-own-controls-on-keystroke.md>packages/web/public/group.js:1753":
    "paintBacklogRows(content);",
  "0079-middle-column-filters-rebuilt-their-own-controls-on-keystroke.md>packages/web/public/group.js:1785":
    "function paintBacklogRows(content) {",
  // §7 那两条「记下来但没动的」也钉：limit=100 / limit=200 是「界面整份拉回再内存筛」的
  // 唯一物证（0077 游标形状的另一个面），task 面那发跳转是 0076 挂下来的旧账。
  // 这两格一旦有人真去接分页／接 face，快照会红着提醒把 §7 划掉，而不是留一段假遗留。
  "0079-middle-column-filters-rebuilt-their-own-controls-on-keystroke.md>packages/web/public/group.js:1039":
    'request("/backlog?limit=200"),',
  "0079-middle-column-filters-rebuilt-their-own-controls-on-keystroke.md>packages/web/public/group.js:1064":
    'request("/documents?limit=100"),',
  "0079-middle-column-filters-rebuilt-their-own-controls-on-keystroke.md>test/e2e/group-workbench.spec.ts:3268":
    'test("中栏筛选器：逐字符敲不累加控件、不重复列表，焦点/取值/滚动留在原处", async ({',
  // 0080：待办「按群筛」。四格物证各钉一处 —— state 形状（升格成 { q, group } 那一行）、
  // 下拉存在（aria-label 是 e2e 选择器与 N5 变异的锚）、AND 谓词两行（合取项一旦被改成
  // 覆盖或删除，对应变异当场红）、option 的 selected（切栏重建时选中值长回来的物证）；
  // 服务端三格（契约 optional / HTTP 递 query / SQL 的 (? IS NULL OR group_id = ?)）钉的是
  // §1「门早就开着」这句话 —— 谁把服务端参数收紧或改名，快照会红着要他改台账口径。
  // group.js:951 与 0079 §7 同形：limit=200 是 §4「刻意内存筛」的物证，切服务端筛时须一起划掉。
  "0080-backlog-list-had-no-per-group-filter-and-the-server-param-had-no-caller.md>packages/web/public/group.js:678":
    'backlogFilter: { q: "", group: "" },',
  "0080-backlog-list-had-no-per-group-filter-and-the-server-param-had-no-caller.md>packages/web/public/group.js:1039":
    'request("/backlog?limit=200"),',
  "0080-backlog-list-had-no-per-group-filter-and-the-server-param-had-no-caller.md>packages/web/public/group.js:1763":
    '"aria-label": "所属群",',
  "0080-backlog-list-had-no-per-group-filter-and-the-server-param-had-no-caller.md>packages/web/public/group.js:1775":
    "selected: state.backlogFilter.group === group.group_id,",
  "0080-backlog-list-had-no-per-group-filter-and-the-server-param-had-no-caller.md>packages/web/public/group.js:1788":
    "(!state.backlogFilter.group ||",
  "0080-backlog-list-had-no-per-group-filter-and-the-server-param-had-no-caller.md>packages/web/public/group.js:1789":
    "item.group_id === state.backlogFilter.group) &&",
  "0080-backlog-list-had-no-per-group-filter-and-the-server-param-had-no-caller.md>packages/contracts/src/backlog.ts:115":
    "group_id: z.string().min(1).max(200).optional(),",
  "0080-backlog-list-had-no-per-group-filter-and-the-server-param-had-no-caller.md>packages/hub/src/http/work.ts:113":
    "const result = listBacklog(deps.db, req.query);",
  "0080-backlog-list-had-no-per-group-filter-and-the-server-param-had-no-caller.md>packages/hub/src/backlog/service.ts:90":
    '" WHERE (? IS NULL OR group_id = ?) AND (? IS NULL OR state = ?)" +',
  "0080-backlog-list-had-no-per-group-filter-and-the-server-param-had-no-caller.md>test/e2e/group-workbench.spec.ts:3502":
    "await expect(todoGroupSelect).toHaveCount(1);",
  // §8 记 M3 第一发「绿了个寂寞」时点名了判 source.line 的那一行 —— 它就是那座
  // 门禁的心脏：这行若被删（不再核对行号），claim-coords 全体主张锚同时失效。
  "0080-backlog-list-had-no-per-group-filter-and-the-server-param-had-no-caller.md>test/arch/claim-coords.ts:73":
    "if (located.includes(e.source.line)) continue;",
  // INDEX.md 的 0080 入口行自己复述了服务端三格坐标（「门早就开着」是这条主张的载体），
  // 与台账同名三键值同 —— 键不同（文档 = INDEX.md）所以不撞车，dup 审计认得到。
  "INDEX.md>packages/contracts/src/backlog.ts:115":
    "group_id: z.string().min(1).max(200).optional(),",
  "INDEX.md>packages/hub/src/http/work.ts:113":
    "const result = listBacklog(deps.db, req.query);",
  "INDEX.md>packages/hub/src/backlog/service.ts:90":
    '" WHERE (? IS NULL OR group_id = ?) AND (? IS NULL OR state = ?)" +',
  // 0081 台账与其 INDEX 入口行复述的坐标：两条 DELETE 的路由字面量、判别联合两格、
  // 服务端的 empty_executor_chain、新行构造器与两个新 handler。INDEX 那组键与台账同名同值、
  // 键不同（文档 = INDEX.md），与上面 0080 那组同一处理。
  "INDEX.md>packages/hub/src/http/people.ts:797":
    '"DELETE /api/v1/members/:id/skills/:skillId",',
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/contracts/src/member.ts:38":
    'export const executorConfigSchema = z.discriminatedUnion("kind", [',
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/contracts/src/member.ts:80":
    ".superRefine((data, ctx) => {",
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/hub/src/http/people.ts:797":
    '"DELETE /api/v1/members/:id/skills/:skillId",',
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/hub/src/http/people.ts:871":
    '"DELETE /api/v1/members/:id/executors/:seq",',
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/hub/src/members/service.ts:915":
    '"empty_executor_chain",',
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/web/public/group.js:6987":
    "function bindExecutorKind(kind, config) {",
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/web/public/group.js:6989":
    'kind.addEventListener("change", () => {',
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/web/public/group.js:7002":
    "function skillSettingsRow(skill = {}, remove = null) {",
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/web/public/group.js:7021":
    'row.append(iconButton("close", remove.label, () => remove.onClick(row)));',
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/web/public/group.js:7026":
    "function executorSettingsRow(executor, remove = null) {",
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/web/public/group.js:7056":
    'row.append(iconButton("close", remove.label, () => remove.onClick(row)));',
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/web/public/group.js:7228":
    'button("添加技能", () => addSkill(), "small"),',
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/web/public/group.js:7239":
    'button("添加执行器", () => addExecutor(), "small"),',
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/web/public/group.js:8571":
    "skillsEditor.insertBefore(",
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/web/public/group.js:8590":
    "member.executors.length > 1",
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/web/public/group.js:8608":
    "const nextSeq = Math.max(0, ...rows.map((el) => Number(el.value))) + 1;",
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/web/public/group.js:8764":
    "async function updateSkills(event) {",
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/web/public/group.js:8771":
    '...(note === "" ? {} : { note }),',
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/web/public/group.js:8792":
    'kind: $("[name=executor_kind]", row).value,',
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/web/public/group.js:8808":
    "async function removeSkill(memberId, skillId) {",
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>packages/web/public/group.js:8821":
    "async function removeExecutor(memberId, seq) {",
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>test/arch/ui-caller-roster.ts:261":
    "export const NO_UI_CALLER_ROSTER: readonly NoUiCallerEntry[] = [",
  "0081-member-settings-panel-had-no-way-to-add-or-remove-skills-and-executors.md>test/e2e/group-workbench.spec.ts:3567":
    'test("成员设置面板增删技能与执行器：路由早就有，界面到得了吗", async ({',
  "INDEX.md>packages/contracts/src/member.ts:38":
    'export const executorConfigSchema = z.discriminatedUnion("kind", [',
  "INDEX.md>packages/contracts/src/member.ts:80":
    ".superRefine((data, ctx) => {",
  "INDEX.md>packages/hub/src/http/people.ts:871":
    '"DELETE /api/v1/members/:id/executors/:seq",',
  "INDEX.md>packages/hub/src/members/service.ts:915": '"empty_executor_chain",',
  "INDEX.md>packages/web/public/group.js:6987":
    "function bindExecutorKind(kind, config) {",
  "INDEX.md>packages/web/public/group.js:7002":
    "function skillSettingsRow(skill = {}, remove = null) {",
  "INDEX.md>packages/web/public/group.js:7026":
    "function executorSettingsRow(executor, remove = null) {",
  "INDEX.md>packages/web/public/group.js:7228":
    'button("添加技能", () => addSkill(), "small"),',
  "INDEX.md>packages/web/public/group.js:7239":
    'button("添加执行器", () => addExecutor(), "small"),',
  "INDEX.md>packages/contracts/src/rhythm.ts:58":
    "export const listResearchQuerySchema = z",
  "INDEX.md>packages/contracts/src/rhythm.ts:61":
    "day: z.string().regex(DAY_RE).optional(),",
  "INDEX.md>packages/hub/src/rhythm/service.ts:359":
    "const day = parsed.data.day ?? localDay(nowMs);",
  "INDEX.md>packages/hub/src/rhythm/service.ts:362":
    "`SELECT ${RESEARCH_COLS} FROM research_cards WHERE day = ? ORDER BY created_at DESC, card_id`,",
  "INDEX.md>packages/web/public/group.js:3347": 'let path = "/research/today";',
  "INDEX.md>packages/web/public/group.js:3353":
    "} else if (state.researchDay) {",
  "INDEX.md>packages/web/public/group.js:97":
    "const localDayValue = (offsetDays = 0) => {",
  "INDEX.md>packages/contracts/src/rhythm.ts:81":
    "day: z.string().regex(DAY_RE).optional(),",
  "INDEX.md>packages/hub/src/rhythm/service.ts:538":
    "const day = req.day ?? localDay(o.nowMs);",
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/contracts/src/rhythm.ts:58":
    "export const listResearchQuerySchema = z",
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/contracts/src/rhythm.ts:61":
    "day: z.string().regex(DAY_RE).optional(),",
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/contracts/src/rhythm.ts:31":
    "const DAY_RE = /^\\d{4}-\\d{2}-\\d{2}$/u;",
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/hub/src/rhythm/service.ts:348":
    "export function listResearch(",
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/hub/src/rhythm/service.ts:359":
    "const day = parsed.data.day ?? localDay(nowMs);",
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/hub/src/rhythm/service.ts:362":
    "`SELECT ${RESEARCH_COLS} FROM research_cards WHERE day = ? ORDER BY created_at DESC, card_id`,",
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/hub/src/rhythm/service.ts:127":
    "function localDay(nowMs: number): string {",
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/hub/src/http/work.ts:371":
    'router.add("GET /api/v1/research/today", ({ deps, req }) =>',
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/web/public/group.js:3347":
    'let path = "/research/today";',
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/web/public/group.js:3348":
    'if (tab === "rhythm") {',
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/web/public/group.js:687":
    'researchDay: "",',
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/web/public/group.js:97":
    "const localDayValue = (offsetDays = 0) => {",
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/web/public/group.js:3353":
    "} else if (state.researchDay) {",
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/web/public/group.js:3678":
    "const dayText = state.researchDay || localDayValue(0);",
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/web/public/group.js:3685":
    "text: `汇总 ${dayText} 的调研卡，直接打开来源、调研文档与服务端自动创建的待办草稿。清空日期回到今天。`,",
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/web/public/group.js:3706":
    "`${dayText} 还没有调研`,",
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/web/public/group.js:3690":
    'input("research_day", state.researchDay, "date", {',
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/web/public/group.js:3534":
    "state.rhythmGroup = event.target.value;",
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>test/e2e/group-workbench.spec.ts:3947":
    'test("每日调研按日翻：面板钉在今天，昨天的卡在界面上永远看不到", async ({',
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/hub/src/rhythm/service.ts:542":
    "`SELECT ${RESEARCH_COLS} FROM research_cards WHERE day = ? AND url = ?`,",
  "0082-daily-research-panel-could-not-look-at-any-day-but-today.md>packages/hub/resources/migrations/0021_rhythm.sql:40":
    "CREATE UNIQUE INDEX idx_research_day_url ON research_cards(day, url) WHERE url IS NOT NULL;",
  "INDEX.md>packages/hub/src/http/work.ts:374":
    'router.add("POST /api/v1/research/today", ({ deps, req }) =>',
  "INDEX.md>packages/hub/src/rhythm/service.ts:542":
    "`SELECT ${RESEARCH_COLS} FROM research_cards WHERE day = ? AND url = ?`,",
  "INDEX.md>packages/hub/resources/migrations/0021_rhythm.sql:40":
    "CREATE UNIQUE INDEX idx_research_day_url ON research_cards(day, url) WHERE url IS NOT NULL;",
  "INDEX.md>packages/web/public/group.js:3832":
    "const initialDay = state.researchDay;",
  "INDEX.md>packages/web/public/group.js:3901": "...(day ? { day } : {}),",
  "INDEX.md>packages/web/public/group.js:3916":
    "? `${dayLabel} 调研已存在，已刷新关联状态`",
  "0083-research-card-form-had-no-day-and-could-only-log-against-today.md>packages/contracts/src/rhythm.ts:81":
    "day: z.string().regex(DAY_RE).optional(),",
  "0083-research-card-form-had-no-day-and-could-only-log-against-today.md>packages/hub/src/rhythm/service.ts:538":
    "const day = req.day ?? localDay(o.nowMs);",
  "0083-research-card-form-had-no-day-and-could-only-log-against-today.md>packages/hub/src/http/work.ts:374":
    'router.add("POST /api/v1/research/today", ({ deps, req }) =>',
  "0083-research-card-form-had-no-day-and-could-only-log-against-today.md>packages/contracts/src/rhythm.ts:79":
    "export const createResearchCardRequestSchema = z",
  "0083-research-card-form-had-no-day-and-could-only-log-against-today.md>packages/hub/src/rhythm/service.ts:542":
    "`SELECT ${RESEARCH_COLS} FROM research_cards WHERE day = ? AND url = ?`,",
  "0083-research-card-form-had-no-day-and-could-only-log-against-today.md>packages/hub/resources/migrations/0021_rhythm.sql:40":
    "CREATE UNIQUE INDEX idx_research_day_url ON research_cards(day, url) WHERE url IS NOT NULL;",
  "0083-research-card-form-had-no-day-and-could-only-log-against-today.md>packages/hub/resources/migrations/0021_rhythm.sql:38":
    "CHECK (url IS NOT NULL OR source = 'manual')",
  "0083-research-card-form-had-no-day-and-could-only-log-against-today.md>packages/web/public/group.js:3832":
    "const initialDay = state.researchDay;",
  "0083-research-card-form-had-no-day-and-could-only-log-against-today.md>packages/web/public/group.js:3856":
    'input("day", initialDay, "date", { "aria-label": "调研日期" }),',
  "0083-research-card-form-had-no-day-and-could-only-log-against-today.md>packages/web/public/group.js:3894":
    'const day = String(data.get("day") || "").trim();',
  "0083-research-card-form-had-no-day-and-could-only-log-against-today.md>packages/web/public/group.js:3901":
    "...(day ? { day } : {}),",
  "0083-research-card-form-had-no-day-and-could-only-log-against-today.md>packages/web/public/group.js:3911":
    "const dayLabel = day || localDayValue(0);",
  "0083-research-card-form-had-no-day-and-could-only-log-against-today.md>packages/web/public/group.js:3916":
    "? `${dayLabel} 调研已存在，已刷新关联状态`",
  "0083-research-card-form-had-no-day-and-could-only-log-against-today.md>packages/web/public/group.js:1112":
    "async function refreshAll() {",
  "0083-research-card-form-had-no-day-and-could-only-log-against-today.md>test/e2e/group-workbench.spec.ts:4059":
    'test("登记调研归到哪天：表单不带 day，昨天翻到的卡只能记到今天", async ({',
  "0083-research-card-form-had-no-day-and-could-only-log-against-today.md>packages/hub/src/http/work.ts:371":
    'router.add("GET /api/v1/research/today", ({ deps, req }) =>',
  "INDEX.md>packages/contracts/src/search.ts:44":
    "faces: z.array(z.enum(SEARCH_FACES)).min(1).max(7).optional(),",
  "INDEX.md>packages/hub/src/http/catalog.ts:103":
    ': rawFaces.split(",").map((face) => face.trim());',
  "INDEX.md>packages/hub/src/http/catalog.ts:106":
    "...(faces === undefined ? {} : { faces }),",
  "INDEX.md>packages/web/public/group.js:674":
    "searchFaces: new Set(Object.keys(faceLabels)),",
  "INDEX.md>packages/web/public/group.js:9364":
    "function renderSearchFaces() {",
  "INDEX.md>test/web/search-face-parity.test.ts:81":
    "expect(faceLabelKeys(groupSrc)).toEqual([...SEARCH_FACES]);",
  "0084-search-had-a-faces-param-no-ui-used.md>packages/contracts/src/search.ts:11":
    "export const SEARCH_FACES = [",
  "0084-search-had-a-faces-param-no-ui-used.md>packages/contracts/src/search.ts:42":
    "q: z.string().trim().min(1).max(200),",
  "0084-search-had-a-faces-param-no-ui-used.md>packages/contracts/src/search.ts:44":
    "faces: z.array(z.enum(SEARCH_FACES)).min(1).max(7).optional(),",
  "0084-search-had-a-faces-param-no-ui-used.md>packages/hub/src/http/catalog.ts:99":
    'const rawFaces = req.query["faces"];',
  "0084-search-had-a-faces-param-no-ui-used.md>packages/hub/src/http/catalog.ts:103":
    ': rawFaces.split(",").map((face) => face.trim());',
  "0084-search-had-a-faces-param-no-ui-used.md>packages/hub/src/http/catalog.ts:106":
    "...(faces === undefined ? {} : { faces }),",
  "0084-search-had-a-faces-param-no-ui-used.md>packages/web/public/group.js:674":
    "searchFaces: new Set(Object.keys(faceLabels)),",
  "0084-search-had-a-faces-param-no-ui-used.md>packages/web/public/group.js:9356":
    "function normalizedSearchFaces() {",
  "0084-search-had-a-faces-param-no-ui-used.md>packages/web/public/group.js:9364":
    "function renderSearchFaces() {",
  "0084-search-had-a-faces-param-no-ui-used.md>packages/web/public/group.js:9388":
    "function toggleSearchFace(face) {",
  "0084-search-had-a-faces-param-no-ui-used.md>packages/web/public/group.js:9397":
    "async function globalSearch(query) {",
  "0084-search-had-a-faces-param-no-ui-used.md>test/web/search-face-parity.test.ts:81":
    "expect(faceLabelKeys(groupSrc)).toEqual([...SEARCH_FACES]);",
  "0084-search-had-a-faces-param-no-ui-used.md>test/e2e/group-workbench.spec.ts:4189":
    'test("全局搜索筛选条：七面各一枚芯片，勾掉的这一面真不进列表", async ({',
  "0085-split-backlog-modal-dropped-the-parent-due-at-and-null-read-as-epoch.md>packages/contracts/src/backlog.ts:81":
    "* 拆分：父项保留、子项新建（parent_id 指回，0018 文件头）。",
  "0085-split-backlog-modal-dropped-the-parent-due-at-and-null-read-as-epoch.md>packages/contracts/src/backlog.ts:93":
    "due_at: z.number().int().positive().optional(),",
  "0085-split-backlog-modal-dropped-the-parent-due-at-and-null-read-as-epoch.md>packages/hub/src/backlog/service.ts:599":
    "child.due_at ?? null,",
  "0085-split-backlog-modal-dropped-the-parent-due-at-and-null-read-as-epoch.md>packages/web/public/group.js:85":
    'if (value === null || value === undefined) return "";',
  "0085-split-backlog-modal-dropped-the-parent-due-at-and-null-read-as-epoch.md>packages/web/public/group.js:3308":
    'if (value === null || value === undefined) return "";',
  "0085-split-backlog-modal-dropped-the-parent-due-at-and-null-read-as-epoch.md>packages/web/public/group.js:4126":
    'async function backlogMutation(path, method = "PATCH", body) {',
  "0085-split-backlog-modal-dropped-the-parent-due-at-and-null-read-as-epoch.md>packages/web/public/group.js:4203":
    'input("due_at", dateInputValue(item.due_at), "datetime-local"),',
  "0085-split-backlog-modal-dropped-the-parent-due-at-and-null-read-as-epoch.md>packages/web/public/group.js:4271":
    'input("child1_due", dateInputValue(item.due_at), "datetime-local"),',
  "0085-split-backlog-modal-dropped-the-parent-due-at-and-null-read-as-epoch.md>packages/web/public/group.js:4291":
    "...(child.due ? { due_at: new Date(child.due).getTime() } : {}),",
  "0085-split-backlog-modal-dropped-the-parent-due-at-and-null-read-as-epoch.md>packages/web/public/group.js:4487":
    "return `/api/v1/assets/${encodeURIComponent(assetId)}`;",
  "0085-split-backlog-modal-dropped-the-parent-due-at-and-null-read-as-epoch.md>test/e2e/group-workbench.spec.ts:4314":
    'test("拆分带上限的活：弹窗没有期限格，父项的期限拆完就丢", async ({ page }) => {',
  "INDEX.md>packages/contracts/src/backlog.ts:81":
    "* 拆分：父项保留、子项新建（parent_id 指回，0018 文件头）。",
  "INDEX.md>packages/contracts/src/backlog.ts:93":
    "due_at: z.number().int().positive().optional(),",
  "INDEX.md>packages/hub/src/backlog/service.ts:599": "child.due_at ?? null,",
  "INDEX.md>packages/web/public/group.js:85":
    'if (value === null || value === undefined) return "";',
  "INDEX.md>packages/web/public/group.js:4271":
    'input("child1_due", dateInputValue(item.due_at), "datetime-local"),',
  "INDEX.md>packages/web/public/group.js:4291":
    "...(child.due ? { due_at: new Date(child.due).getTime() } : {}),",
  "0086-meeting-detail-and-minutes-never-recorded-the-moment-it-ended.md>packages/contracts/src/meeting.ts:51":
    "concluded_at: z.number().int().nullable(),",
  "0086-meeting-detail-and-minutes-never-recorded-the-moment-it-ended.md>packages/hub/src/documents/deposit.ts:105":
    "/** Markdown 是文档中心的权威正文；会议事实一项不缺，空值也明确写“未记录”。 */",
  "0086-meeting-detail-and-minutes-never-recorded-the-moment-it-ended.md>packages/hub/src/documents/deposit.ts:132":
    "`- 散会时刻：${deadlineText(meeting.concluded_at)}`,",
  "0086-meeting-detail-and-minutes-never-recorded-the-moment-it-ended.md>packages/hub/src/meetings/service.ts:138":
    "\" status = 'concluded', concluded_at = ?, next_speaker_member_id = NULL\" +",
  "0086-meeting-detail-and-minutes-never-recorded-the-moment-it-ended.md>packages/hub/src/meetings/service.ts:141":
    "\"UPDATE meetings SET status = 'cancelled', concluded_at = ?,\" +",
  "0086-meeting-detail-and-minutes-never-recorded-the-moment-it-ended.md>packages/hub/src/meetings/service.ts:239":
    'concluded_at: row["concluded_at"],',
  "0086-meeting-detail-and-minutes-never-recorded-the-moment-it-ended.md>packages/web/public/group.js:80":
    "const fmtDateTime = (value) =>",
  "0086-meeting-detail-and-minutes-never-recorded-the-moment-it-ended.md>packages/web/public/group.js:3090":
    'h("dt", { text: concluded ? "散会于" : "取消于" }),',
  "0086-meeting-detail-and-minutes-never-recorded-the-moment-it-ended.md>packages/web/public/group.js:3189":
    "text: `主持：${memberName(meeting.moderator_member_id)} · 开场于 ${fmtDateTime(meeting.opened_at)}`,",
  "0086-meeting-detail-and-minutes-never-recorded-the-moment-it-ended.md>test/e2e/group-workbench.spec.ts:4541":
    'test("散会的时刻：详情只写开场于，散会/取消那刻既不进结论区也不进纪要", async ({',
  "0086-meeting-detail-and-minutes-never-recorded-the-moment-it-ended.md>test/e2e/group-workbench.spec.ts:4671":
    ").toHaveCount(1);",
  "INDEX.md>packages/contracts/src/meeting.ts:51":
    "concluded_at: z.number().int().nullable(),",
  "INDEX.md>packages/hub/src/documents/deposit.ts:105":
    "/** Markdown 是文档中心的权威正文；会议事实一项不缺，空值也明确写“未记录”。 */",
  "INDEX.md>packages/hub/src/documents/deposit.ts:132":
    "`- 散会时刻：${deadlineText(meeting.concluded_at)}`,",
  "INDEX.md>packages/hub/src/meetings/service.ts:138":
    "\" status = 'concluded', concluded_at = ?, next_speaker_member_id = NULL\" +",
  "INDEX.md>packages/web/public/group.js:3090":
    'h("dt", { text: concluded ? "散会于" : "取消于" }),',
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/contracts/src/member.ts:205":
    "hired_at: z.number().int(),",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/contracts/src/member.ts:206":
    "updated_at: z.number().int(),",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/hub/resources/migrations/0013_members.sql:30":
    "member_id       TEXT PRIMARY KEY,",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/hub/resources/migrations/0013_members.sql:54":
    "PRIMARY KEY (member_id, skill_id)",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/hub/src/members/service.ts:253":
    '"tone = ?, voice_json = COALESCE(?, voice_json), status = ?, updated_at = ? " +',
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/hub/src/members/service.ts:257":
    'const BUMP_MEMBER_SQL = "UPDATE members SET updated_at = ? WHERE member_id = ?";',
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/hub/src/members/service.ts:491":
    "function bumpMemberUpdatedAt(",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/hub/src/members/service.ts:542":
    "function skillsKey(skills: readonly MemberSkill[]): string {",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/hub/src/members/service.ts:550":
    "function executorsKey(executors: readonly MemberExecutor[]): string {",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/hub/src/members/service.ts:865":
    "if (skillsKey(before.skills) !== skillsKey(after.skills)) {",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/hub/src/members/service.ts:936":
    "if (executorsKey(before.executors) !== executorsKey(after.executors)) {",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/hub/test/members/service.test.ts:675":
    'it("换技能 ⇒ updated_at 前进到本次 nowMs，hired_at 纹丝不动", async () => {',
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/hub/test/members/service.test.ts:691":
    'it("同一份技能列表再存一次 ⇒ 档案没变，updated_at 也不前进", async () => {',
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/hub/test/members/service.test.ts:721":
    'it("被守卫拒掉的挂载 ⇒ 档案没变，updated_at 不前进也不留下半次写", async () => {',
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/hub/test/members/service.test.ts:753":
    'it("换执行器 ⇒ updated_at 前进；同一串再存一次不动（与技能同形）", async () => {',
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/hub/test/members/service.test.ts:786":
    'it("旧形态反证：整删整插本身不算变更 —— 只改 enabled 才算", async () => {',
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/web/public/group.js:80":
    "const fmtDateTime = (value) =>",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/web/public/group.js:6744":
    "function memberDetail(member) {",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/web/public/group.js:6793":
    'h("dt", { text: "入职于" }),',
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>packages/web/public/group.js:6795":
    'h("dt", { text: "最近更新" }),',
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>test/e2e/group-workbench.spec.ts:4746":
    'test("成员档案的时刻：换技能与换执行器算不算档案变了", async ({ page }) => {',
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>test/e2e/group-workbench.spec.ts:4756":
    'await page.route("**/api/events**", (route) =>',
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>test/e2e/group-workbench.spec.ts:4880":
    "const settlePastSecond = async (since: number) => {",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>test/e2e/group-workbench.spec.ts:4888":
    'await expect(view.locator(".detail-list dt")).toHaveText([',
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>test/e2e/group-workbench.spec.ts:4897":
    "// 线 2（行里读的是服务端那一枚 epoch）：换成 fmtDate 或写死当天都照样绿，",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>test/e2e/group-workbench.spec.ts:4902":
    "// 线 3（换技能 = 档案变了）：真 UI 加一行再提交，服务端 updated_at 得前进。",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>test/e2e/group-workbench.spec.ts:4928":
    "// 线 3b（技能保存后不整页重载，详情自己也带上新钟）：SSE 已掐断，把 state 拉新的只剩",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>test/e2e/group-workbench.spec.ts:4935":
    "// 线 4（摘一行技能也算变更）：DELETE 走的是同一条挂载替换 ⇒ 响应体与库内同读一枚新钟。",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>test/e2e/group-workbench.spec.ts:4962":
    'await expect(skillsCard.locator(".skill-row")).toHaveCount(2);',
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>test/e2e/group-workbench.spec.ts:4964":
    "// 线 5（同一份档案再存一次 ⇒ 不算变更 ⇒ 钟不许动）：与台账「同值写不记一条」同一把尺。",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>test/e2e/group-workbench.spec.ts:4978":
    "// 线 6（执行器同形）：换一档 ⇒ 前进，且返回体读到的是加钟后的那一枚；原样再存 ⇒ 不动。",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>test/e2e/group-workbench.spec.ts:5005":
    "// 线 7（整页重载后界面读的是最新那一枚）：抓「详情读的是缓存里那枚旧档案」。",
  "0087-member-profile-had-two-clocks-one-never-written-and-one-never-read.md>test/e2e/group-workbench.spec.ts:5013":
    "// 线 8（执行器那一支自己那一次动作）：上面 线 3b 已经为技能那一支的 loadCore 站过岗，",
  "INDEX.md>packages/hub/src/members/service.ts:257":
    'const BUMP_MEMBER_SQL = "UPDATE members SET updated_at = ? WHERE member_id = ?";',
  "INDEX.md>packages/web/public/group.js:6796":
    'h("dd", { text: fmtDateTime(member.updated_at) }),',
  "INDEX.md>test/e2e/group-workbench.spec.ts:4746":
    'test("成员档案的时刻：换技能与换执行器算不算档案变了", async ({ page }) => {',
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/contracts/src/plugin.ts:32":
    "installed_at: z.number().int(),",
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/hub/resources/migrations/0019_plugins.sql:28":
    "installed_at   INTEGER NOT NULL,",
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/hub/src/plugins/service.ts:193":
    '"plugin_id, name, kind, endpoint, config_json, enabled, installed_at, last_probe_json";',
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/hub/src/plugins/service.ts:199":
    '" FROM plugins ORDER BY installed_at DESC, plugin_id";',
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/hub/src/plugins/service.ts:218":
    '"installed_at, last_probe_json) VALUES (?, ?, ?, ?, ?, 1, ?, NULL)";',
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/hub/src/plugins/service.ts:238":
    '"UPDATE plugins SET name = ?, config_json = ? WHERE plugin_id = ?";',
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/hub/src/plugins/service.ts:241":
    '"UPDATE plugins SET endpoint = ? WHERE plugin_id = ?";',
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/hub/src/plugins/service.ts:244":
    '"UPDATE plugins SET enabled = ? WHERE plugin_id = ?";',
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/hub/src/plugins/service.ts:247":
    '"UPDATE plugins SET last_probe_json = ? WHERE plugin_id = ?";',
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/hub/test/plugins/service.test.ts:620":
    'describe("登记时刻 installed_at：写一次，之后谁也不许碰", () => {',
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/hub/test/plugins/service.test.ts:631":
    'it("U1 mcp 安装：视图、库里、返回体三处读数都是这一次 nowMs", async () => {',
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/hub/test/plugins/service.test.ts:649":
    'it("U2 PATCH 改名 + 端点 + 启停：变了三格，钟一毫秒不许动", async () => {',
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/hub/test/plugins/service.test.ts:668":
    'it("U3 探测落 last_probe_json：那一格归 probed_at，登记钟不许陪着动", async () => {',
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/web/public/group.js:7697":
    'if (state.plugins.some((p) => p.plugin_id === id)) return "plugins";',
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/web/public/group.js:7899":
    "function renderPluginSettings(view) {",
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/web/public/group.js:7948":
    "text: `安装于 ${fmtDateTime(plugin.installed_at)}`,",
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/web/public/group.js:81":
    'value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "—";',
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/web/public/group.js:1023":
    'history.replaceState(null, "", hash);',
  "0088-plugin-registration-clock-never-reached-the-ui.md>packages/web/public/group.js:9893":
    'else if (route === "settings") setRoute(route, decoded);',
  "0088-plugin-registration-clock-never-reached-the-ui.md>test/e2e/group-workbench.spec.ts:5053":
    'test("插件登记的钟：安装那一刻上界面且此后不再漂移", async ({ page }) => {',
  "0088-plugin-registration-clock-never-reached-the-ui.md>test/e2e/group-workbench.spec.ts:5058":
    'await page.route("**/api/events**", (route) =>',
  "0088-plugin-registration-clock-never-reached-the-ui.md>test/e2e/group-workbench.spec.ts:5066":
    "// 线 0（这一刻还没有这一格）：库里没有任何登记 —— 主区停在没有条目的空态",
  "0088-plugin-registration-clock-never-reached-the-ui.md>test/e2e/group-workbench.spec.ts:5081":
    "// 线 0b（服务端那一枚钟就在安装响应里，且落在「点安装」这一瞬）：装完先拿返回体",
  "0088-plugin-registration-clock-never-reached-the-ui.md>test/e2e/group-workbench.spec.ts:5129":
    "const settlePastSecond = async (since: number) => {",
  "0088-plugin-registration-clock-never-reached-the-ui.md>test/e2e/group-workbench.spec.ts:5133":
    "// 线 1（尺子自证）：安装那一枚渲染得出来，且与「渲染这一刻」的读数分得开。",
  "0088-plugin-registration-clock-never-reached-the-ui.md>test/e2e/group-workbench.spec.ts:5134":
    'expect(fmtLocal(installedAt)).not.toBe("—");',
  "0088-plugin-registration-clock-never-reached-the-ui.md>test/e2e/group-workbench.spec.ts:5147":
    'await expect(basicLine("安装于")).toHaveCount(1);',
  "0088-plugin-registration-clock-never-reached-the-ui.md>test/e2e/group-workbench.spec.ts:5150":
    'await expect(basicLine("安装于")).toHaveText(',
  "0088-plugin-registration-clock-never-reached-the-ui.md>test/e2e/group-workbench.spec.ts:5160":
    "await page.reload();",
  "0088-plugin-registration-clock-never-reached-the-ui.md>test/e2e/group-workbench.spec.ts:5162":
    'await expect(basicLine("安装于")).toHaveText(',
  "0088-plugin-registration-clock-never-reached-the-ui.md>test/e2e/group-workbench.spec.ts:5180":
    'await expect(basicLine("安装于")).toHaveText(',
  "0088-plugin-registration-clock-never-reached-the-ui.md>test/e2e/group-workbench.spec.ts:5187":
    "expect(await readInstalledAt()).toBe(installedAt);",
  "0088-plugin-registration-clock-never-reached-the-ui.md>test/e2e/group-workbench.spec.ts:5192":
    'await expect(basicLine("安装于")).toHaveText(',
  "0088-plugin-registration-clock-never-reached-the-ui.md>test/e2e/group-workbench.spec.ts:5206":
    "expect(await readInstalledAt()).toBe(installedAt);",
  "0088-plugin-registration-clock-never-reached-the-ui.md>test/e2e/group-workbench.spec.ts:5224":
    'await expect(basicLine("上次探测失败")).toHaveCount(1);',
  "INDEX.md>packages/contracts/src/plugin.ts:32":
    "installed_at: z.number().int(),",
  "INDEX.md>packages/hub/src/plugins/service.ts:218":
    '"installed_at, last_probe_json) VALUES (?, ?, ?, ?, ?, 1, ?, NULL)";',
  "INDEX.md>packages/web/public/group.js:7948":
    "text: `安装于 ${fmtDateTime(plugin.installed_at)}`,",
  "INDEX.md>test/e2e/group-workbench.spec.ts:5053":
    'test("插件登记的钟：安装那一刻上界面且此后不再漂移", async ({ page }) => {',
  "0089-join-clock-never-reached-the-seat-rows.md>packages/contracts/src/group.ts:52":
    "joined_at: z.number().int(),",
  "0089-join-clock-never-reached-the-seat-rows.md>packages/hub/resources/migrations/0014_groups.sql:39":
    "joined_at INTEGER NOT NULL,",
  "0089-join-clock-never-reached-the-seat-rows.md>packages/hub/src/groups/service.ts:182":
    "const DELETE_SEAT_SQL =",
  "0089-join-clock-never-reached-the-seat-rows.md>packages/hub/src/groups/service.ts:214":
    '" WHERE group_id = ? ORDER BY seat, joined_at, member_id";',
  "0089-join-clock-never-reached-the-seat-rows.md>packages/hub/src/groups/service.ts:434":
    'const cosSeatParams: unknown[] = [groupId, cosId, "cos", "cos", o.nowMs];',
  "0089-join-clock-never-reached-the-seat-rows.md>packages/hub/src/groups/service.ts:447":
    "const seatParams: unknown[] = [",
  "0089-join-clock-never-reached-the-seat-rows.md>packages/hub/src/groups/service.ts:615":
    "const seatParams: unknown[] = [",
  "0089-join-clock-never-reached-the-seat-rows.md>packages/hub/src/members/service.ts:35":
    "*    设计预期他会回来），释放再重占会把 joined_at 的时间线打断。",
  "0089-join-clock-never-reached-the-seat-rows.md>packages/hub/src/members/service.ts:676":
    "const seatParams: unknown[] = [gid, memberId, o.req.role_id, o.nowMs];",
  "0089-join-clock-never-reached-the-seat-rows.md>packages/hub/test/groups/service.test.ts:801":
    'describe("入群时刻 joined_at：坐进去那一刻写死，之后谁也不许碰", () => {',
  "0089-join-clock-never-reached-the-seat-rows.md>packages/hub/test/groups/service.test.ts:851":
    'it("U1 建群：特助席与成员席的钟都是建群这一次 nowMs", async () => {',
  "0089-join-clock-never-reached-the-seat-rows.md>packages/hub/test/groups/service.test.ts:869":
    'it("U2 拉人：视图与库里都是拉人这一次 nowMs", async () => {',
  "0089-join-clock-never-reached-the-seat-rows.md>packages/hub/test/groups/service.test.ts:888":
    'it("U3 移出再拉回：新行挂新钟，复职不是复钟", async () => {',
  "0089-join-clock-never-reached-the-seat-rows.md>packages/hub/test/groups/service.test.ts:919":
    'it("U4 PATCH 群：别的格子随便动，钟一毫秒不许动", async () => {',
  "0089-join-clock-never-reached-the-seat-rows.md>packages/hub/test/groups/service.test.ts:936":
    'it("U5 招聘即上岗 + 归档成员：INSERT 挂 nowMs，归档连陪跑都不许", async () => {',
  "0089-join-clock-never-reached-the-seat-rows.md>packages/web/public/group.js:7484":
    'const seatLabels = { cos: "特助席", member: "普通席" };',
  "0089-join-clock-never-reached-the-seat-rows.md>packages/web/public/group.js:7790":
    '{ class: "card", id: "group-seats" },',
  "0089-join-clock-never-reached-the-seat-rows.md>packages/web/public/group.js:7801":
    "text: `${roleName(seat.role_id)} · ${seatLabels[seat.seat]} · 入群于 ${fmtDateTime(seat.joined_at)}`,",
  "0089-join-clock-never-reached-the-seat-rows.md>packages/web/public/group.js:80":
    "const fmtDateTime = (value) =>",
  "0089-join-clock-never-reached-the-seat-rows.md>packages/web/public/group.js:9893":
    'else if (route === "settings") setRoute(route, decoded);',
  "0089-join-clock-never-reached-the-seat-rows.md>test/e2e/group-workbench.spec.ts:5234":
    'test("入群时刻的钟：席位行读出服务端那一枚 joined_at，拉人改名都不许碰", async ({',
  "0089-join-clock-never-reached-the-seat-rows.md>test/e2e/group-workbench.spec.ts:5244":
    'await page.route("**/api/events**", (route) =>',
  "0089-join-clock-never-reached-the-seat-rows.md>test/e2e/group-workbench.spec.ts:5253":
    "// 线 0：会话视图里没有「入群于」——防「渲染条件写错成恒真」（0086 的 M5）。",
  "0089-join-clock-never-reached-the-seat-rows.md>test/e2e/group-workbench.spec.ts:5330":
    "// 线 1（建群那一枚钟上界面，读的是服务端那一枚）：cos 席此刻是唯一的席位。",
  "0089-join-clock-never-reached-the-seat-rows.md>test/e2e/group-workbench.spec.ts:5338":
    "const settlePastSecond = async (since: number) => {",
  "0089-join-clock-never-reached-the-seat-rows.md>test/e2e/group-workbench.spec.ts:5342":
    "expect(fmtLocal(cosJoined)).not.toBe(fmtLocal(Date.now()));",
  "0089-join-clock-never-reached-the-seat-rows.md>test/e2e/group-workbench.spec.ts:5345":
    'await expect(seatRow("特助").locator("small")).toContainText(',
  "0089-join-clock-never-reached-the-seat-rows.md>test/e2e/group-workbench.spec.ts:5349":
    "// 线 2（拉人进群：行与钟都来自拉人回调里那次 loadCore）：SSE 已掐，新行只可能",
  "0089-join-clock-never-reached-the-seat-rows.md>test/e2e/group-workbench.spec.ts:5370":
    "// 线 3（整页重载后仍是那一枚）：抓「只有这一轮渲染碰巧对」——reload 时 hash 还是",
  "0089-join-clock-never-reached-the-seat-rows.md>test/e2e/group-workbench.spec.ts:5382":
    "// 线 4（改名后不重载，钟不许陪着动）：真 UI PATCH 改标题。保存回调里有 loadCore，",
  "0089-join-clock-never-reached-the-seat-rows.md>test/e2e/group-workbench.spec.ts:5402":
    "// 线 5（移出再拉回 = 新行挂新钟）：先拉开一秒以上，让新旧两枚钟的字符串分得开；",
  "INDEX.md>packages/contracts/src/group.ts:52": "joined_at: z.number().int(),",
  "INDEX.md>packages/hub/resources/migrations/0014_groups.sql:39":
    "joined_at INTEGER NOT NULL,",
  "INDEX.md>packages/hub/src/groups/service.ts:182": "const DELETE_SEAT_SQL =",
  "INDEX.md>packages/hub/src/groups/service.ts:434":
    'const cosSeatParams: unknown[] = [groupId, cosId, "cos", "cos", o.nowMs];',
  "INDEX.md>packages/hub/src/groups/service.ts:447":
    "const seatParams: unknown[] = [",
  "INDEX.md>packages/hub/src/groups/service.ts:615":
    "const seatParams: unknown[] = [",
  "INDEX.md>packages/hub/src/members/service.ts:676":
    "const seatParams: unknown[] = [gid, memberId, o.req.role_id, o.nowMs];",
  "INDEX.md>packages/hub/test/groups/service.test.ts:851":
    'it("U1 建群：特助席与成员席的钟都是建群这一次 nowMs", async () => {',
  "INDEX.md>packages/web/public/group.js:7801":
    "text: `${roleName(seat.role_id)} · ${seatLabels[seat.seat]} · 入群于 ${fmtDateTime(seat.joined_at)}`,",
  "INDEX.md>packages/web/public/group.js:9893":
    'else if (route === "settings") setRoute(route, decoded);',
  "INDEX.md>test/e2e/group-workbench.spec.ts:5234":
    'test("入群时刻的钟：席位行读出服务端那一枚 joined_at，拉人改名都不许碰", async ({',
  "INDEX.md>test/e2e/group-workbench.spec.ts:5345":
    'await expect(seatRow("特助").locator("small")).toContainText(',
  "0090-upload-receipt-size-never-read-by-the-ui.md>packages/contracts/src/asset.ts:29":
    "size_bytes: z.number().int().nonnegative(),",
  "0090-upload-receipt-size-never-read-by-the-ui.md>packages/hub/resources/migrations/0012_assets.sql:20":
    "size_bytes INTEGER NOT NULL,",
  "0090-upload-receipt-size-never-read-by-the-ui.md>packages/hub/src/assets/service.ts:113":
    "const size = options.data.byteLength;",
  "0090-upload-receipt-size-never-read-by-the-ui.md>packages/hub/src/assets/service.ts:115":
    'if (size > MAX_ASSET_BYTES) return invalid("资产内容不能超过 20MB。");',
  "0090-upload-receipt-size-never-read-by-the-ui.md>packages/hub/src/assets/service.ts:63":
    '"INSERT INTO assets (asset_id, purpose, mime, size_bytes, sha256, data, created_at) " +',
  "0090-upload-receipt-size-never-read-by-the-ui.md>packages/hub/src/assets/service.ts:78":
    "size_bytes: Number(row.size_bytes),",
  "0090-upload-receipt-size-never-read-by-the-ui.md>packages/hub/src/http/catalog.ts:217":
    'router.add("POST /api/v1/assets", async ({ deps, req }) => {',
  "0090-upload-receipt-size-never-read-by-the-ui.md>packages/hub/test/assets/service.test.ts:184":
    'describe("asset size_bytes caliber (0090)", () => {',
  "0090-upload-receipt-size-never-read-by-the-ui.md>packages/hub/test/assets/service.test.ts:185":
    'it("U1: the view reads the exact byte length of the uploaded bytes", async () => {',
  "0090-upload-receipt-size-never-read-by-the-ui.md>packages/hub/test/assets/service.test.ts:201":
    'it("U2: a dedup hit returns the same size reading, not the caller\'s", async () => {',
  "0090-upload-receipt-size-never-read-by-the-ui.md>packages/hub/test/assets/service.test.ts:228":
    'it("U3: the stored row\'s size matches the BLOB it reads back", async () => {',
  "0090-upload-receipt-size-never-read-by-the-ui.md>packages/web/public/group.js:297":
    '$("#toastRegion").append(item);',
  "0090-upload-receipt-size-never-read-by-the-ui.md>packages/web/public/group.js:6519":
    "async function uploadAssetBase64(file, purpose) {",
  "0090-upload-receipt-size-never-read-by-the-ui.md>packages/web/public/group.js:6562":
    "`头像图片已上传（${fmtBytes(asset.asset.size_bytes)}），点保存按钮生效。`,",
  "0090-upload-receipt-size-never-read-by-the-ui.md>packages/web/public/group.js:6600":
    'text: "文件先以 base64 上传到 assets，再由 Hub 解析并登记为文档。最大 20 MB。",',
  "0090-upload-receipt-size-never-read-by-the-ui.md>packages/web/public/group.js:6619":
    "toast(`文档已导入（${fmtBytes(asset.asset.size_bytes)}）`);",
  "0090-upload-receipt-size-never-read-by-the-ui.md>packages/web/public/group.js:9927":
    "function fmtBytes(size) {",
  "0090-upload-receipt-size-never-read-by-the-ui.md>test/e2e/group-workbench.spec.ts:5444":
    'test("上传回执的大小：头像与导入都读出服务端那一枚 size_bytes", async ({',
  "0090-upload-receipt-size-never-read-by-the-ui.md>test/e2e/group-workbench.spec.ts:5465":
    'await page.route("**/api/v1/assets", async (route) => {',
  "0090-upload-receipt-size-never-read-by-the-ui.md>test/e2e/group-workbench.spec.ts:5493":
    'await expect(page.getByText("头像图片已上传（")).toHaveCount(0);',
  "0090-upload-receipt-size-never-read-by-the-ui.md>test/e2e/group-workbench.spec.ts:5526":
    "// 线 1：服务端那一枚就在返回体里，且是这次传进去的字节数（钉具体值）。",
  "0090-upload-receipt-size-never-read-by-the-ui.md>test/e2e/group-workbench.spec.ts:5531":
    'await expect(page.locator("#toastRegion")).toContainText(',
  "0090-upload-receipt-size-never-read-by-the-ui.md>test/e2e/group-workbench.spec.ts:5535":
    "// 线 3：换一份字节再传，且响应那一枚被改成与 file.size（34）无关的读数 ——",
  "0090-upload-receipt-size-never-read-by-the-ui.md>test/e2e/group-workbench.spec.ts:5561":
    "// 线 4：导入真落地（201），且响应那一枚是被改写的读数（与 file.size 无关）。",
  "0090-upload-receipt-size-never-read-by-the-ui.md>test/e2e/group-workbench.spec.ts:5593":
    "// 线 5：完成句子里的大小 == 响应那一枚、按 KB 档渲染（fmtBytes 的 KB 分支目击者）。",
  "INDEX.md>packages/contracts/src/asset.ts:29":
    "size_bytes: z.number().int().nonnegative(),",
  "INDEX.md>packages/hub/src/assets/service.ts:113":
    "const size = options.data.byteLength;",
  "INDEX.md>packages/hub/src/http/catalog.ts:217":
    'router.add("POST /api/v1/assets", async ({ deps, req }) => {',
  "INDEX.md>packages/hub/test/assets/service.test.ts:184":
    'describe("asset size_bytes caliber (0090)", () => {',
  "INDEX.md>packages/web/public/group.js:6562":
    "`头像图片已上传（${fmtBytes(asset.asset.size_bytes)}），点保存按钮生效。`,",
  "INDEX.md>packages/web/public/group.js:6619":
    "toast(`文档已导入（${fmtBytes(asset.asset.size_bytes)}）`);",
  "INDEX.md>packages/web/public/group.js:9927": "function fmtBytes(size) {",
  "INDEX.md>test/e2e/group-workbench.spec.ts:5444":
    'test("上传回执的大小：头像与导入都读出服务端那一枚 size_bytes", async ({',
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>packages/contracts/src/asset.ts:10":
    "export const MAX_ASSET_BYTES = 20 * 1024 * 1024;",
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>packages/contracts/src/asset.ts:19":
    ".max(Math.ceil(MAX_ASSET_BYTES / 3) * 4),",
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>packages/hub/src/assets/service.ts:115":
    'if (size > MAX_ASSET_BYTES) return invalid("资产内容不能超过 20MB。");',
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>packages/hub/src/http/catalog.ts:231":
    "if (!/^[A-Za-z0-9+/]*={0,2}$/u.test(encoded)) {",
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>packages/hub/src/http/catalog.ts:235":
    'if (data.toString("base64") !== encoded)',
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>packages/hub/src/http/server.ts:84":
    "export const MAX_BODY_BYTES = Math.ceil(MAX_ASSET_BYTES / 3) * 4 + 4 * 1024;",
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>packages/hub/src/http/server.ts:95":
    "export async function readBody(",
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>packages/hub/test/http/transport-cap.test.ts:109":
    'describe("传输层上限与契约上界（0091）", () => {',
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>packages/hub/test/http/transport-cap.test.ts:110":
    'it("墙落在契约最大合法请求之外，且仍是有限数", () => {',
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>packages/hub/test/http/transport-cap.test.ts:121":
    'it("真 TCP 上传一份过旧 64KiB 墙的资产：201，不是 413", async () => {',
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>packages/hub/test/http/transport-cap.test.ts:142":
    'it("1.2MB 的中等文件：过墙、入库、回执按 MB 档的原始读数活着", async () => {',
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>packages/hub/test/http/transport-cap.test.ts:160":
    'it("非法与非规范的 base64 各挡在自己的那道：422，不是 500 也不是 413", async () => {',
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>packages/hub/test/http/transport-cap.test.ts:177":
    'it("20MB+1 的资产过了传输墙与 schema、由服务端判 422：墙与判据各守各的门", async () => {',
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>packages/web/public/group.js:6520":
    'if (file.size > 20 * 1024 * 1024) throw new Error("文件超过 20 MB 上限。");',
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>packages/web/public/group.js:6600":
    'text: "文件先以 base64 上传到 assets，再由 Hub 解析并登记为文档。最大 20 MB。",',
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>packages/web/public/group.js:9927":
    "function fmtBytes(size) {",
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>packages/web/public/group.js:9930":
    "return `${(size / (1024 * 1024)).toFixed(1)} MB`;",
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>test/e2e/group-workbench.spec.ts:5607":
    'test("超过旧 64KiB 墙的文件能真导入，回执按 MB 档读服务端 size_bytes", async ({',
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>test/e2e/group-workbench.spec.ts:5624":
    "// 线 1（过旧 64KiB 墙的真上传端到端 201，且 size_bytes 是原始字节数）：",
  "0091-transport-body-wall-killed-every-upload-above-64kb.md>test/e2e/group-workbench.spec.ts:5655":
    "// 线 2：完成句子里的大小按 MB 档渲染（(1.19MB)→「1.2 MB」）。",
  "INDEX.md>packages/contracts/src/asset.ts:19":
    ".max(Math.ceil(MAX_ASSET_BYTES / 3) * 4),",
  "INDEX.md>packages/hub/src/http/catalog.ts:231":
    "if (!/^[A-Za-z0-9+/]*={0,2}$/u.test(encoded)) {",
  "INDEX.md>packages/hub/src/http/catalog.ts:235":
    'if (data.toString("base64") !== encoded)',
  "INDEX.md>packages/hub/src/http/server.ts:84":
    "export const MAX_BODY_BYTES = Math.ceil(MAX_ASSET_BYTES / 3) * 4 + 4 * 1024;",
  "INDEX.md>packages/hub/src/http/server.ts:95":
    "export async function readBody(",
  "INDEX.md>packages/hub/test/http/transport-cap.test.ts:109":
    'describe("传输层上限与契约上界（0091）", () => {',
  "INDEX.md>packages/web/public/group.js:6600":
    'text: "文件先以 base64 上传到 assets，再由 Hub 解析并登记为文档。最大 20 MB。",',
  "INDEX.md>test/e2e/group-workbench.spec.ts:5607":
    'test("超过旧 64KiB 墙的文件能真导入，回执按 MB 档读服务端 size_bytes", async ({',
  // ── 0092（请求 schema 的零读者键）本轮登记 ─────────────────────────────
  // 先在目标文件 `sed -n '<n>p'` 读原文再抄，不从台账正文复制措辞。
  "0092-request-schema-had-a-field-no-reader-reads-and-a-comment-promise-nothing-keeps.md>packages/contracts/src/api.ts:426":
    "export const approvalDecisionRequestSchema = z",
  "0092-request-schema-had-a-field-no-reader-reads-and-a-comment-promise-nothing-keeps.md>packages/contracts/src/api.ts:1095":
    "export function approvalOutcome(o: {",
  "0092-request-schema-had-a-field-no-reader-reads-and-a-comment-promise-nothing-keeps.md>packages/hub/src/http/app.ts:1313":
    "const parsed = approvalDecisionRequestSchema.safeParse(parseJson(body));",
  "0092-request-schema-had-a-field-no-reader-reads-and-a-comment-promise-nothing-keeps.md>packages/web/public/app.js:1837":
    "resume: act,",
  "0092-request-schema-had-a-field-no-reader-reads-and-a-comment-promise-nothing-keeps.md>packages/desktop/src/main/channels.ts:211":
    "const body: Record<string, unknown> = { resume: o.resume };",
  "0092-request-schema-had-a-field-no-reader-reads-and-a-comment-promise-nothing-keeps.md>packages/hub/test/http/contract.test.ts:1467":
    'describe("POST /approvals/:id 请求体字段名单（0092）", () => {',
  "0092-request-schema-had-a-field-no-reader-reads-and-a-comment-promise-nothing-keeps.md>packages/hub/test/http/contract.test.ts:1468":
    'it("schema 只认 resume 与 note：没有任何字段的读者在别处", () => {',
  "0092-request-schema-had-a-field-no-reader-reads-and-a-comment-promise-nothing-keeps.md>packages/hub/test/http/contract.test.ts:1475":
    'it("反例：带一个没人读的键 ⇒ 422（strict 拒绝，静默剥离才是这条的失败形状）", async () => {',
  "0092-request-schema-had-a-field-no-reader-reads-and-a-comment-promise-nothing-keeps.md>packages/hub/test/http/contract.test.ts:1495":
    'it("发方现状不被收紧：web/desktop 的 {resume} 与 {resume,note} 两种体照常 200", async () => {',
  // INDEX.md 0092 那条新写的摘要用到的三枚坐标（其余坐标都是既有键的复引用）。
  "INDEX.md>packages/contracts/src/api.ts:426":
    "export const approvalDecisionRequestSchema = z",
  "INDEX.md>packages/hub/src/http/app.ts:1313":
    "const parsed = approvalDecisionRequestSchema.safeParse(parseJson(body));",
  "INDEX.md>packages/hub/test/http/contract.test.ts:1467":
    'describe("POST /approvals/:id 请求体字段名单（0092）", () => {',
  // ── 0093（注释里的跨文件符号指针）本轮登记 ─────────────────────────
  "0093-cross-file-comments-pointed-at-symbol-names-the-code-renamed.md>packages/hub/src/heartbeat/patrol.ts:302":
    "function num(v: unknown): number {",
  "0093-cross-file-comments-pointed-at-symbol-names-the-code-renamed.md>im.ts:130":
    "* 而 node:sqlite 对 INTEGER 列**可能交回 bigint**（patrol.ts 的 `num` 就是在处理这件事）。",
  "0093-cross-file-comments-pointed-at-symbol-names-the-code-renamed.md>test/arch/comment-symbol-pointer.test.ts:57":
    'describe("① 全语料：注释里跨文件符号指针今天一条错指都没有", () => {',
  // INDEX.md 0093 那条新写的摘要用到的三枚坐标（其余坐标都是既有键的复引用）。
  "INDEX.md>packages/hub/src/bindings/im.ts:130":
    "* 而 node:sqlite 对 INTEGER 列**可能交回 bigint**（patrol.ts 的 `num` 就是在处理这件事）。",
  "INDEX.md>packages/hub/src/heartbeat/patrol.ts:302":
    "function num(v: unknown): number {",
  "INDEX.md>test/arch/comment-symbol-pointer.test.ts:57":
    'describe("① 全语料：注释里跨文件符号指针今天一条错指都没有", () => {',
  // ── 0094（JS 里按 id 取元素指向从未被造出的 id）本轮登记 ───────────
  // 删 group.js:939 一行后 N>=940 坐标全体上移 1 行：本组 5598/5618/6922/6942
  // 都是移位后的真坐标；:939 是删完之后那个 class 选择器活线（N<940 不动）。
  "0094-dom-id-selectors-pointed-at-ids-that-nothing-creates.md>group.js:5737":
    'id: "docListToggle",',
  "0094-dom-id-selectors-pointed-at-ids-that-nothing-creates.md>group.js:1002":
    '$(".workspace").classList.remove("list-open");',
  // INDEX.md 0094 那条摘要用到的六枚坐标（4 个 h() 活 id 全路径 + 类选择器活线 + 判据入口）。
  "INDEX.md>packages/web/public/group.js:1002":
    '$(".workspace").classList.remove("list-open");',
  "INDEX.md>test/arch/dom-id-pointer.test.ts:56":
    'it("⭐ 0 条死指针（照 0094 把 `#workspace` 那种改指真元素）", () => {',
  "INDEX.md>group.js:5737": 'id: "docListToggle",',
  "INDEX.md>group.js:5757": 'id: "saveDocument",',
  "INDEX.md>group.js:7061": 'const skills = h("div", { id: "hireSkills" });',
  "INDEX.md>group.js:7081":
    'const executorList = h("div", { id: "hireExecutors" });',

  // ── 0095（JS 写一个既没 CSS 规则引用、也没 JS 读回的类名）本轮登记 ──────
  // 删 group.js:1913（案发 .is-collapsed 空写）一行后 N>=1914 坐标全体上移 1 行；
  // 本组只钉【删完之后仍成立的稳定坐标】：1906 是幸存的真折叠写（N<1913 不动）。
  "0095-js-wrote-a-class-no-css-rule-references-and-no-js-reads-back.md>packages/web/public/group.js:1974":
    '$(".workspace").classList.toggle("list-collapsed", collapsed);',
  // INDEX.md 0095 那条摘要用到的三枚坐标（幸存真折叠写 + 判据入口 ⭐ + 承重谓词）。
  "INDEX.md>packages/web/public/group.js:1974":
    '$(".workspace").classList.toggle("list-collapsed", collapsed);',
  "INDEX.md>test/arch/css-class-pointer.test.ts:81":
    'it("⭐ 0 条死写（照 0095 把 `is-collapsed` 那种空写删掉，或给它接上消费者）", () => {',
  "INDEX.md>test/arch/css-class-pointer.ts:116":
    "export function findDeadClassWrites(",

  // ── 0096（JS 往 dataset 写一个既没 CSS 属性选择器、也没 JS 读回的键）本轮登记 ─
  // 删 group.js:9363（案发 dataset.personalStatus 空写）一行后 N>=9367 坐标全体上移 1 行
  // （9721/9755/9758 已重钉成 9720/9754/9757）；本组只钉删完之后仍成立的稳定坐标。
  // 目标行值含 `${` 的两枚兄弟写（:9364/:9365）在散文里改写成非坐标形态，不造会触发
  // noTemplateCurlyInString 的 SNAP 值（round411 同款教训：逐字抄目标行含 `${` 会新增 lint）。
  "0096-js-wrote-a-dataset-key-no-css-attribute-selector-and-no-js-reads-back.md>group.js:5197":
    'else readContent = () => watermark.dataset.draftBody || doc.body_text || "";',
  "0096-js-wrote-a-dataset-key-no-css-attribute-selector-and-no-js-reads-back.md>packages/web/public/group.js:9506":
    '$("#personalStatus").value = state.personalStatus;',
  "0096-js-wrote-a-dataset-key-no-css-attribute-selector-and-no-js-reads-back.md>theme.js:37":
    "const v = root().dataset.theme;",
  "0096-js-wrote-a-dataset-key-no-css-attribute-selector-and-no-js-reads-back.md>theme.js:123":
    "btn.dataset.themeState = theme;",
  "0096-js-wrote-a-dataset-key-no-css-attribute-selector-and-no-js-reads-back.md>theme.js:124":
    "// next 供宿主（可选）渲染文字标签；目前图标即语义，保留在 dataset 上备查。",
  "INDEX.md>group.js:9506":
    '$("#personalStatus").value = state.personalStatus;',
  "INDEX.md>packages/web/public/group.js:9506":
    '$("#personalStatus").value = state.personalStatus;',
  "INDEX.md>theme.js:37": "const v = root().dataset.theme;",
  "INDEX.md>theme.js:124":
    "// next 供宿主（可选）渲染文字标签；目前图标即语义，保留在 dataset 上备查。",
  "INDEX.md>test/arch/data-attr-write.test.ts:85":
    'it("⭐ 0 条死写（照 0096 把 `personalStatus` 那种空写删掉，或给它接上消费者）", () => {',
  "INDEX.md>test/arch/data-attr-write.ts:143":
    "export function findDeadDataAttrWrites(",

  // ── 0097（CSS 选了一个没有任何代码会产生的类名，0095 的镜像）本轮登记 ─
  // 台账 §1 唯一机器可查的坐标：DOC_KINDS 是 kind-* 保留族的闭集证据（kind-${doc.kind}
  // 那枚插值本身含 ${}，台账里改成非坐标散文「group.js 第 5064 行」，不造会触发
  // noTemplateCurlyInString 的 SNAP 值；group.css:1024 是 .css，机器不查，散文形态即可）。
  "0097-css-rule-selected-a-class-no-code-produces.md>packages/contracts/src/document.ts:10":
    'export const DOC_KINDS = ["doc", "sheet", "markdown", "mindmap"] as const;',
  // INDEX.md 0097 那条摘要用到的三枚机器可查坐标（DOC_KINDS 闭集 + 判据入口 ⭐ + 承重谓词）。
  // group.js 第 5064 行（kind-${doc.kind} 插值产生方）含 ${}，INDEX 里写成非坐标散文，不造
  // noTemplateCurlyInString 的 SNAP 值；group.css:1024 是 .css，机器不查。
  "INDEX.md>packages/contracts/src/document.ts:10":
    'export const DOC_KINDS = ["doc", "sheet", "markdown", "mindmap"] as const;',
  "INDEX.md>test/arch/css-rule-dead.test.ts:115":
    'it("⭐ 0 条死规则（选了一个没人产生的类 ⇒ 死字节；vendor 族与 kind-* 保留族已被谓词内排除）", () => {',
  "INDEX.md>test/arch/css-rule-dead.ts:150":
    "export function findDeadCssRules(",
  // ── 0098（一个元素 id 被造出来却没有任何机制读，0094 的镜像）本轮登记 ─
  // group.js 第 21 行（icon() 助手 `use.setAttribute("href", \`#i-${name}\`)`）那枚插值含 ${}，
  // 台账/INDEX 里都改成非坐标散文「group.js 第 21 行」，不造会触发 noTemplateCurlyInString 的 SNAP 值。
  // group.js:5340 是删点（5345）之前的稳定坐标，行号不变；app.js:276 / group.js:924 同理在删点之前。
  "0098-dom-element-id-produced-but-read-by-nothing.md>app.js:276":
    "let current = ROUTES.some((r) => r.id === parsed0.page)",
  "0098-dom-element-id-produced-but-read-by-nothing.md>group.js:987":
    "if (SETTINGS_SECTIONS.some((s) => s.id === id)) {",
  "0098-dom-element-id-produced-but-read-by-nothing.md>group.js:5482":
    '// 用 getByRole("region", {name:"文档关联"}) 取数（抽屉在 #view 之外，见下面的挂载点）。',
  "0098-dom-element-id-produced-but-read-by-nothing.md>theme.js:115":
    'for (const btn of document.querySelectorAll("[data-theme-toggle]")) {',
  "0098-dom-element-id-produced-but-read-by-nothing.md>test/arch/dom-id-orphan.ts:141":
    "export function findOrphanDomIds(",
  // INDEX.md 0098 那条摘要用到的机器可查坐标（保留族消费点 + 判据入口 ⭐ + 承重谓词）。
  "INDEX.md>app.js:276":
    "let current = ROUTES.some((r) => r.id === parsed0.page)",
  "INDEX.md>group.js:987": "if (SETTINGS_SECTIONS.some((s) => s.id === id)) {",
  "INDEX.md>test/arch/dom-id-orphan.test.ts:74":
    'it("⭐ 0 枚孤儿（i-* 图标与路由/分区数据键已被保留族内排除，e2e 读者已进读法面）", () => {',
  "INDEX.md>test/arch/dom-id-orphan.ts:141":
    "export function findOrphanDomIds(",

  // ── 0099（一枚 SVG 图标 symbol 被声明却没有任何消费路径，0098 的收尾追问）本轮登记 ─
  // group.js 第 21 行（icon() 助手 `use.setAttribute("href", \`#i-${name}\`)`）那枚插值含 ${}，
  // 台账/INDEX 里都写成非坐标散文「group.js 第 21 行」，不造会触发 noTemplateCurlyInString 的
  // SNAP 值。group.html 是 .html，机器不查（行号散文即可）。group.js:151 是 docKindIcons 值表
  // 那行（喂进动态 #i-${name} 锚点的裸字符串消费方），icon-orphan.ts/.test.ts 是 .ts，行号机查。
  "0099-icon-sprite-symbol-declared-but-consumed-by-nothing.md>group.js:151":
    "const docKindIcons = {",
  "0099-icon-sprite-symbol-declared-but-consumed-by-nothing.md>test/arch/icon-orphan.ts:105":
    "export function findOrphanIconSymbols(",
  // INDEX.md 0099 那条摘要用到的机器可查坐标（docKindIcons 值表 + 判据入口 ⭐ + 承重谓词）。
  "INDEX.md>group.js:151": "const docKindIcons = {",
  "INDEX.md>test/arch/icon-orphan.test.ts:75":
    'it("⭐ 0 枚孤儿（26 枚活 symbol 全被 <use> 目标或喂进动态锚点的裸字符串接住）", () => {',
  "INDEX.md>test/arch/icon-orphan.ts:105":
    "export function findOrphanIconSymbols(",

  // ── 0100（契约里「唯一真源」重导出的请求/查询 schema，没有任何路由真的拿它拦过请求体）
  //  0092–0099 死字节族之外的新格：守的是输入校验有没有落地。登记台账 + INDEX 用到的
  //  机器可查坐标。⚠ 台账/INDEX 里 `index.ts:437` 是裸基名，4 个同名文件歧义无法机查，
  //  已改成全路径 packages/contracts/src/index.ts:437；`roles/…` `http/…` 带目录段唯一。
  "0100-request-schema-declared-but-never-applied-to-a-route.md>packages/contracts/src/role.ts:91":
    "export const setRoleCharterRequestSchema = z",
  "0100-request-schema-declared-but-never-applied-to-a-route.md>packages/contracts/src/index.ts:441":
    "setRoleCharterRequestSchema,",
  "0100-request-schema-declared-but-never-applied-to-a-route.md>packages/hub/src/http/charter.ts:158":
    "export async function saveCharterRoute(",
  "0100-request-schema-declared-but-never-applied-to-a-route.md>packages/hub/src/roles/service.ts:717":
    "export async function setRoleCharter(",
  "0100-request-schema-declared-but-never-applied-to-a-route.md>roles/service.ts:187":
    "* charter_json 在这条里出现但【本文件的 updateRole 不传】—— PATCH 带岗位书",
  "0100-request-schema-declared-but-never-applied-to-a-route.md>roles/service.ts:717":
    "export async function setRoleCharter(",
  "0100-request-schema-declared-but-never-applied-to-a-route.md>http/charter.ts:158":
    "export async function saveCharterRoute(",
  "0100-request-schema-declared-but-never-applied-to-a-route.md>test/arch/contract-request-schema.test.ts:88":
    'it("⭐ checkRoster 返回空串（名单与今天的读数自洽）", () => {',
  "0100-request-schema-declared-but-never-applied-to-a-route.md>test/arch/contract-request-schema.ts:178":
    "export function findUnappliedRequestSchemas(",
  "0100-request-schema-declared-but-never-applied-to-a-route.md>test/arch/contract-request-schema.ts:190":
    "export const UNAPPLIED_REQUEST_SCHEMA_ROSTER: readonly UnappliedEntry[] = [",
  // INDEX.md 0100 那条摘要用到的机器可查坐标（声明处 + barrel 重导出 + 两个 hub 落点 + 判据入口 + 名单）。
  "INDEX.md>packages/contracts/src/role.ts:91":
    "export const setRoleCharterRequestSchema = z",
  "INDEX.md>packages/contracts/src/index.ts:441":
    "setRoleCharterRequestSchema,",
  "INDEX.md>packages/hub/src/http/charter.ts:158":
    "export async function saveCharterRoute(",
  "INDEX.md>packages/hub/src/roles/service.ts:717":
    "export async function setRoleCharter(",
  "INDEX.md>roles/service.ts:187":
    "* charter_json 在这条里出现但【本文件的 updateRole 不传】—— PATCH 带岗位书",
  "INDEX.md>test/arch/contract-request-schema.test.ts:88":
    'it("⭐ checkRoster 返回空串（名单与今天的读数自洽）", () => {',
  "INDEX.md>test/arch/contract-request-schema.ts:178":
    "export function findUnappliedRequestSchemas(",
  "INDEX.md>test/arch/contract-request-schema.ts:190":
    "export const UNAPPLIED_REQUEST_SCHEMA_ROSTER: readonly UnappliedEntry[] = [",

  // ── 0101（事件联合里声明的 kind，被任何生产路径都没造出来——只有消费者在等它）
  //  0100 事件侧的另一格：守的是「事件 kind 有没有生产者」。登记台账 + INDEX 用到的
  //  机器可查坐标。8 枚坐标在台账与 INDEX 各钉一遍（同一行、两份文档、两套键）。
  "0101-event-kind-declared-but-never-produced-by-any-route.md>packages/hub/src/events/bus.ts:267":
    'kind: "ExecutorRunFinished";',
  "0101-event-kind-declared-but-never-produced-by-any-route.md>packages/hub/src/events/recorder.ts:73":
    'ExecutorRunFinished: "harness_call", // §5：执行器调用完成（见上面那条分歧说明）',
  "0101-event-kind-declared-but-never-produced-by-any-route.md>packages/hub/src/events/recorder.ts:397":
    'case "ExecutorRunFinished":',
  "0101-event-kind-declared-but-never-produced-by-any-route.md>packages/web/public/group.js:851":
    '"ExecutorRunFinished",',
  "0101-event-kind-declared-but-never-produced-by-any-route.md>packages/web/src/hub/projection.ts:441":
    'case "ExecutorRunFinished":',
  "0101-event-kind-declared-but-never-produced-by-any-route.md>test/arch/event-kind-producer.test.ts:90":
    'it("⭐ checkRoster 返回空串（名单与今天的读数自洽）", () => {',
  "0101-event-kind-declared-but-never-produced-by-any-route.md>test/arch/event-kind-producer.ts:112":
    "export function findUnproducedEventKinds(",
  "0101-event-kind-declared-but-never-produced-by-any-route.md>test/arch/event-kind-producer.ts:124":
    "export const UNPRODUCED_EVENT_KIND_ROSTER: readonly UnproducedEntry[] = [];",
  // INDEX.md 0101 那条摘要用到的机器可查坐标（联合声明 + 持久化映射/targetOf + 两处 web 消费 + 判据入口 + 名单）。
  "INDEX.md>packages/hub/src/events/bus.ts:267": 'kind: "ExecutorRunFinished";',
  "INDEX.md>packages/hub/src/events/recorder.ts:73":
    'ExecutorRunFinished: "harness_call", // §5：执行器调用完成（见上面那条分歧说明）',
  "INDEX.md>packages/hub/src/events/recorder.ts:397":
    'case "ExecutorRunFinished":',
  "INDEX.md>packages/web/public/group.js:851": '"ExecutorRunFinished",',
  "INDEX.md>packages/web/src/hub/projection.ts:441":
    'case "ExecutorRunFinished":',
  "INDEX.md>test/arch/event-kind-producer.test.ts:90":
    'it("⭐ checkRoster 返回空串（名单与今天的读数自洽）", () => {',
  "INDEX.md>test/arch/event-kind-producer.ts:112":
    "export function findUnproducedEventKinds(",
  "INDEX.md>test/arch/event-kind-producer.ts:124":
    "export const UNPRODUCED_EVENT_KIND_ROSTER: readonly UnproducedEntry[] = [];",
  // ── 0102（契约读侧（视图/响应）schema 以「唯一真源」重导出、却没在它的读路径上被拦过一行）
  //  0100 请求侧尺子的读侧镜像：守的是「输出校验有没有落地」。登记台账 + INDEX 用到的
  //  机器可查坐标：5 枚保留 schema 的契约声明 + 传递强制那根线的证明（plugin.ts 的 z.array
  //  成员 + plugins/service.ts 已落地的父 schema）+ 判据入口 + 承重谓词 + 名单。
  //  10 枚坐标在台账与 INDEX 各钉一遍（同一行、两份文档、两套键；台账 ref 集与 INDEX ref 集
  //  逐枚相同，故 10 + 10 条快照键）。
  "0102-read-side-view-response-schema-declared-but-never-parsed-at-its-read-path.md>packages/contracts/src/asset.ts:24":
    "export const assetViewSchema = z",
  "0102-read-side-view-response-schema-declared-but-never-parsed-at-its-read-path.md>packages/contracts/src/role.ts:24":
    "export const roleViewSchema = z",
  "0102-read-side-view-response-schema-declared-but-never-parsed-at-its-read-path.md>packages/contracts/src/dispatch-rules.ts:39":
    "export const dispatchRuleListResponseSchema = z",
  "0102-read-side-view-response-schema-declared-but-never-parsed-at-its-read-path.md>packages/contracts/src/api.ts:782":
    "export const approvalDetailResponseSchema = z",
  "0102-read-side-view-response-schema-declared-but-never-parsed-at-its-read-path.md>packages/contracts/src/api.ts:907":
    "export const feedItemSchema = z",
  "0102-read-side-view-response-schema-declared-but-never-parsed-at-its-read-path.md>packages/contracts/src/plugin.ts:35":
    "tools: z.array(pluginToolViewSchema),",
  "0102-read-side-view-response-schema-declared-but-never-parsed-at-its-read-path.md>packages/hub/src/plugins/service.ts:315":
    "const parsed = pluginViewSchema.safeParse(candidate);",
  "0102-read-side-view-response-schema-declared-but-never-parsed-at-its-read-path.md>test/arch/read-side-view-schema.test.ts:115":
    'it("⭐ checkRoster 返回空串（名单与今天的读数自洽）", () => {',
  "0102-read-side-view-response-schema-declared-but-never-parsed-at-its-read-path.md>test/arch/read-side-view-schema.ts:233":
    "export function findUnappliedReadSideSchemas(",
  "0102-read-side-view-response-schema-declared-but-never-parsed-at-its-read-path.md>test/arch/read-side-view-schema.ts:259":
    "export const UNAPPLIED_READ_SIDE_ROSTER: readonly UnappliedEntry[] = [",
  // INDEX.md 0102 那条摘要用到的机器可查坐标（同一 10 枚，键换到 INDEX.md 前缀）。
  "INDEX.md>packages/contracts/src/asset.ts:24":
    "export const assetViewSchema = z",
  "INDEX.md>packages/contracts/src/role.ts:24":
    "export const roleViewSchema = z",
  "INDEX.md>packages/contracts/src/dispatch-rules.ts:39":
    "export const dispatchRuleListResponseSchema = z",
  "INDEX.md>packages/contracts/src/api.ts:782":
    "export const approvalDetailResponseSchema = z",
  "INDEX.md>packages/contracts/src/api.ts:907":
    "export const feedItemSchema = z",
  "INDEX.md>packages/contracts/src/plugin.ts:35":
    "tools: z.array(pluginToolViewSchema),",
  "INDEX.md>packages/hub/src/plugins/service.ts:315":
    "const parsed = pluginViewSchema.safeParse(candidate);",
  "INDEX.md>test/arch/read-side-view-schema.test.ts:115":
    'it("⭐ checkRoster 返回空串（名单与今天的读数自洽）", () => {',
  "INDEX.md>test/arch/read-side-view-schema.ts:233":
    "export function findUnappliedReadSideSchemas(",
  "INDEX.md>test/arch/read-side-view-schema.ts:259":
    "export const UNAPPLIED_READ_SIDE_ROSTER: readonly UnappliedEntry[] = [",
  // ── 0103（事件联合里有生产点的 kind，被任何一处读位置都没认领——只有生产者在发它）
  //  0101 事件侧的镜像：0101 守「事件 kind 有没有生产者」，这里守「事件 kind 有没有消费者」。
  //  3 枚「有生产点却零读位置」的契约先行格（ReviewDecided / BudgetPaused / DocumentAccessed）
  //  登记进具名保留名单。8 枚坐标在台账与 INDEX 各钉一遍（同一行、两份文档、两套键；
  //  生产点 3 枚 + web 注释那枚读视图立场 + 判据入口 + 承重谓词 + 消费判定 + 名单）。
  "0103-event-kind-produced-but-consumed-by-no-route.md>packages/hub/src/engine/dispatch.ts:2178":
    'kind: "ReviewDecided",',
  "0103-event-kind-produced-but-consumed-by-no-route.md>packages/hub/src/budget/tracker.ts:252":
    'kind: "BudgetPaused",',
  "0103-event-kind-produced-but-consumed-by-no-route.md>packages/hub/src/http/documents.ts:137":
    '{ kind: "DocumentAccessed", docId: document.doc_id, op },',
  "0103-event-kind-produced-but-consumed-by-no-route.md>packages/web/src/hub/projection.ts:333":
    "* BudgetPaused、ApprovalRequired 与 ReviewDecided 各自带一个需要上浮给 UI 的信息",
  "0103-event-kind-produced-but-consumed-by-no-route.md>test/arch/event-kind-consumer.test.ts:127":
    'it("⭐ checkUnconsumedRoster 返回空串（空名单与今天的读数自洽）", () => {',
  "0103-event-kind-produced-but-consumed-by-no-route.md>test/arch/event-kind-consumer.ts:97":
    "export function isKindConsumedIn(",
  "0103-event-kind-produced-but-consumed-by-no-route.md>test/arch/event-kind-consumer.ts:136":
    "export function findUnconsumedEventKinds(",
  "0103-event-kind-produced-but-consumed-by-no-route.md>test/arch/event-kind-consumer.ts:155":
    "export const UNCONSUMED_EVENT_KIND_ROSTER: readonly UnconsumedEntry[] = [];",
  // INDEX.md 0103 那条摘要用到的机器可查坐标（同一 8 枚，键换到 INDEX.md 前缀）。
  "INDEX.md>packages/hub/src/engine/dispatch.ts:2178": 'kind: "ReviewDecided",',
  "INDEX.md>packages/hub/src/budget/tracker.ts:252": 'kind: "BudgetPaused",',
  "INDEX.md>packages/hub/src/http/documents.ts:137":
    '{ kind: "DocumentAccessed", docId: document.doc_id, op },',
  "INDEX.md>packages/web/src/hub/projection.ts:333":
    "* BudgetPaused、ApprovalRequired 与 ReviewDecided 各自带一个需要上浮给 UI 的信息",
  "INDEX.md>test/arch/event-kind-consumer.test.ts:127":
    'it("⭐ checkUnconsumedRoster 返回空串（空名单与今天的读数自洽）", () => {',
  "INDEX.md>test/arch/event-kind-consumer.ts:97":
    "export function isKindConsumedIn(",
  "INDEX.md>test/arch/event-kind-consumer.ts:136":
    "export function findUnconsumedEventKinds(",
  "INDEX.md>test/arch/event-kind-consumer.ts:155":
    "export const UNCONSUMED_EVENT_KIND_ROSTER: readonly UnconsumedEntry[] = [];",
  // ── 0104（DDL 里建出来的表，被任何一条活查询路径 FROM/INTO/UPDATE/JOIN/ALTER 都没碰过）
  //  开【数据库表】这片此前没探过的取材面：44 张活表（45 减 0028 的 RENAME 过渡表
  //  conversations_new）里 5 张「建了却 5 格全零」（charters / skill_mounts /
  //  artifacts_meta 被取代残留 + trust_scores / secrets 契约先行）登记进具名保留名单。
  //  8 枚坐标在台账与 INDEX 各钉一遍（同一行、两份文档、两套键；
  //  5 张建表 DDL 那枚 + RENAME 过渡表那枚 + 判据入口 + 引用判定 + 承重谓词 + 名单）。
  "0104-ddl-table-declared-but-read-written-by-no-live-query-path.md>packages/hub/resources/migrations/0001_init.sql:178":
    "CREATE TABLE trust_scores (",
  "0104-ddl-table-declared-but-read-written-by-no-live-query-path.md>packages/hub/resources/migrations/0001_init.sql:188":
    "CREATE TABLE charters (",
  "0104-ddl-table-declared-but-read-written-by-no-live-query-path.md>packages/hub/resources/migrations/0001_init.sql:212":
    "CREATE TABLE artifacts_meta (",
  "0104-ddl-table-declared-but-read-written-by-no-live-query-path.md>packages/hub/resources/migrations/0001_init.sql:225":
    "CREATE TABLE skill_mounts (",
  "0104-ddl-table-declared-but-read-written-by-no-live-query-path.md>packages/hub/resources/migrations/0001_init.sql:264":
    "CREATE TABLE secrets (",
  "0104-ddl-table-declared-but-read-written-by-no-live-query-path.md>packages/hub/resources/migrations/0028_boss_private_conversations.sql:42":
    "ALTER TABLE conversations_new RENAME TO conversations;",
  "0104-ddl-table-declared-but-read-written-by-no-live-query-path.md>test/arch/ddl-table-orphan.test.ts:107":
    'it("⭐ checkOrphanRoster 返回空串（名单与今天的读数自洽）", () => {',
  "0104-ddl-table-declared-but-read-written-by-no-live-query-path.md>test/arch/ddl-table-orphan.ts:95":
    "export function isTableReferencedIn(",
  // INDEX.md 0104 那条摘要用到的机器可查坐标（同一 8 枚，键换到 INDEX.md 前缀）。
  "INDEX.md>packages/hub/resources/migrations/0001_init.sql:178":
    "CREATE TABLE trust_scores (",
  "INDEX.md>packages/hub/resources/migrations/0001_init.sql:188":
    "CREATE TABLE charters (",
  "INDEX.md>packages/hub/resources/migrations/0001_init.sql:212":
    "CREATE TABLE artifacts_meta (",
  "INDEX.md>packages/hub/resources/migrations/0001_init.sql:225":
    "CREATE TABLE skill_mounts (",
  "INDEX.md>packages/hub/resources/migrations/0001_init.sql:264":
    "CREATE TABLE secrets (",
  "INDEX.md>packages/hub/resources/migrations/0028_boss_private_conversations.sql:42":
    "ALTER TABLE conversations_new RENAME TO conversations;",
  "INDEX.md>test/arch/ddl-table-orphan.test.ts:107":
    'it("⭐ checkOrphanRoster 返回空串（名单与今天的读数自洽）", () => {',
  "INDEX.md>test/arch/ddl-table-orphan.ts:95":
    "export function isTableReferencedIn(",
  // ── 0105（`*_SQL` 预置查询常量声明了却没接进任何生产读路径）
  //  开【预置查询常量】这片此前没探过的取材面：packages/hub/src 里 233 个 `const *_SQL`
  //  预置语句中 3 枚「声明了却没接上生产读路径」（SELECT_GRAPH_WITH_META_BY_VERSION_SQL
  //  被取代残留 + FTS_SEARCH_SQL / LIKE_SEARCH_SQL 刻意测试基准）登记进具名保留名单。
  //  判据用 TypeScript 的 AST（ts.createSourceFile）而非搜文本——文档注释里点名某常量在
  //  AST 产物里不是标识符节点、天然不算引用；搜文本会把它当成引用假绿掉。
  //  8 枚坐标在台账与 INDEX 各钉一遍（同一行、两份文档、两套键；
  //  3 枚死常量声明那 3 枚 + 判据入口 + 引用判定 + 承重谓词 + 保留名单 + 双向判）。
  "0105-sql-prepared-query-constant-declared-but-wired-into-no-live-read-path.md>packages/hub/src/org/commit.ts:177":
    "export const SELECT_GRAPH_WITH_META_BY_VERSION_SQL =",
  "0105-sql-prepared-query-constant-declared-but-wired-into-no-live-read-path.md>packages/hub/src/replay/search.ts:226":
    "export const FTS_SEARCH_SQL: string = ftsSearchSql(DEFAULT_SHAPE);",
  "0105-sql-prepared-query-constant-declared-but-wired-into-no-live-read-path.md>packages/hub/src/replay/search.ts:227":
    "export const LIKE_SEARCH_SQL: string = likeSearchSql(DEFAULT_SHAPE);",
  "0105-sql-prepared-query-constant-declared-but-wired-into-no-live-read-path.md>test/arch/sql-const-orphan.test.ts:88":
    'it("⭐ checkOrphanSqlConstRoster 返回空串（名单与今天的读数自洽）", () => {',
  "0105-sql-prepared-query-constant-declared-but-wired-into-no-live-read-path.md>test/arch/sql-const-orphan.ts:138":
    "export function isSqlConstWired(",
  "0105-sql-prepared-query-constant-declared-but-wired-into-no-live-read-path.md>test/arch/sql-const-orphan.ts:149":
    "export function findOrphanSqlConsts(",
  "0105-sql-prepared-query-constant-declared-but-wired-into-no-live-read-path.md>test/arch/sql-const-orphan.ts:177":
    "export const ORPHAN_SQL_CONST_ROSTER: readonly SqlConstOrphanEntry[] = [",
  "0105-sql-prepared-query-constant-declared-but-wired-into-no-live-read-path.md>test/arch/sql-const-orphan.ts:212":
    "export function checkOrphanSqlConstRoster(f: SqlConstOrphanFacts): string {",
  // INDEX.md 0105 那条摘要用到的机器可查坐标（同一 8 枚，键换到 INDEX.md 前缀）。
  "INDEX.md>packages/hub/src/org/commit.ts:177":
    "export const SELECT_GRAPH_WITH_META_BY_VERSION_SQL =",
  "INDEX.md>packages/hub/src/replay/search.ts:226":
    "export const FTS_SEARCH_SQL: string = ftsSearchSql(DEFAULT_SHAPE);",
  "INDEX.md>packages/hub/src/replay/search.ts:227":
    "export const LIKE_SEARCH_SQL: string = likeSearchSql(DEFAULT_SHAPE);",
  "INDEX.md>test/arch/sql-const-orphan.test.ts:88":
    'it("⭐ checkOrphanSqlConstRoster 返回空串（名单与今天的读数自洽）", () => {',
  "INDEX.md>test/arch/sql-const-orphan.ts:138":
    "export function isSqlConstWired(",
  "INDEX.md>test/arch/sql-const-orphan.ts:149":
    "export function findOrphanSqlConsts(",
  "INDEX.md>test/arch/sql-const-orphan.ts:177":
    "export const ORPHAN_SQL_CONST_ROSTER: readonly SqlConstOrphanEntry[] = [",
  "INDEX.md>test/arch/sql-const-orphan.ts:212":
    "export function checkOrphanSqlConstRoster(f: SqlConstOrphanFacts): string {",
  // ── 0106（契约「已实现」主张与两张服务端路由表三方咬合，95 = 老表 21 + 新表 74）
  //  开【HTTP 路由接线】这片此前没探过的取材面：api.ts 的 IMPLEMENTED_ENDPOINTS（95）
  //  主张「这些端点已落地」，服务端用两张互不相交的路由表派发（老表 app.ts 手写瀑布
  //  matchRoute 的 return 对象字面量 21 条非 /api/v1；新表 DOMAIN_ROUTER 注册器 .add()
  //  74 条 /api/v1）。三源对账守卫 test/arch/endpoint-wiring.ts 把咬合关系变成可复算读数。
  //  台账与 INDEX 各钉一遍（同一 10 枚坐标，键换前缀；INDEX 那条摘要不引 api.ts:278 故少一枚）。
  "0106-endpoint-implwiring-claim-vs-dual-router-partition.md>packages/contracts/src/api.ts:41":
    "export const API_ENDPOINTS = [",
  "0106-endpoint-implwiring-claim-vs-dual-router-partition.md>packages/contracts/src/api.ts:159":
    "* ⚠ 「在这里登记」的含义是【app.ts 里有对应的 handler 分支】，仅此而已。",
  "0106-endpoint-implwiring-claim-vs-dual-router-partition.md>packages/contracts/src/api.ts:165":
    "export const IMPLEMENTED_ENDPOINTS: readonly ApiEndpoint[] = [",
  "0106-endpoint-implwiring-claim-vs-dual-router-partition.md>packages/contracts/src/api.ts:286":
    "export function isImplemented(e: ApiEndpoint): boolean {",
  "0106-endpoint-implwiring-claim-vs-dual-router-partition.md>packages/hub/src/http/app.ts:605":
    "const impossible: never = routeHit;",
  "0106-endpoint-implwiring-claim-vs-dual-router-partition.md>packages/hub/src/http/app.ts:772":
    '// 交出 endpoint: "POST /approvals/:interruptId" ⇒ 那一发会红在 endpoint 不一致）。',
  "0106-endpoint-implwiring-claim-vs-dual-router-partition.md>test/arch/endpoint-wiring.ts:108":
    "export function extractLegacyWiredEndpoints(appSource: string): string[] {",
  "0106-endpoint-implwiring-claim-vs-dual-router-partition.md>test/arch/endpoint-wiring.ts:140":
    "export function extractRegistrarWiredEndpoints(",
  "0106-endpoint-implwiring-claim-vs-dual-router-partition.md>test/arch/endpoint-wiring.ts:211":
    "export function checkEndpointWiring(facts: EndpointWiringFacts): string {",
  "0106-endpoint-implwiring-claim-vs-dual-router-partition.md>test/arch/endpoint-wiring.test.ts:79":
    'it("⭐ 老表 ∪ 新表 = 97 恰好覆盖 IMPLEMENTED 全部、无幽灵（checkEndpointWiring 返回空串）", () => {',
  // INDEX.md 0106 那条摘要用到的机器可查坐标（键换到 INDEX.md 前缀；不引 api.ts:278）。
  "INDEX.md>packages/contracts/src/api.ts:41": "export const API_ENDPOINTS = [",
  "INDEX.md>packages/contracts/src/api.ts:159":
    "* ⚠ 「在这里登记」的含义是【app.ts 里有对应的 handler 分支】，仅此而已。",
  "INDEX.md>packages/contracts/src/api.ts:165":
    "export const IMPLEMENTED_ENDPOINTS: readonly ApiEndpoint[] = [",
  "INDEX.md>packages/hub/src/http/app.ts:605":
    "const impossible: never = routeHit;",
  "INDEX.md>packages/hub/src/http/app.ts:772":
    '// 交出 endpoint: "POST /approvals/:interruptId" ⇒ 那一发会红在 endpoint 不一致）。',
  "INDEX.md>test/arch/endpoint-wiring.ts:108":
    "export function extractLegacyWiredEndpoints(appSource: string): string[] {",
  "INDEX.md>test/arch/endpoint-wiring.ts:140":
    "export function extractRegistrarWiredEndpoints(",
  "INDEX.md>test/arch/endpoint-wiring.ts:211":
    "export function checkEndpointWiring(facts: EndpointWiringFacts): string {",
  "INDEX.md>test/arch/endpoint-wiring.test.ts:79":
    'it("⭐ 老表 ∪ 新表 = 97 恰好覆盖 IMPLEMENTED 全部、无幽灵（checkEndpointWiring 返回空串）", () => {',
  // 0107（round427，path-param-usage 守卫）：「端点模板声明的 :param ⟺ handler 真读这个名字」。
  //  params 唯一注入口在 api.ts:362（matchContractEndpoint 只把模板里 : 起头的段拼进去），
  //  B 硬线（读模板没有的名字）今天 0 命中；A 精确判据 1 命中＝social.ts 的 open-private（名单内，
  //  id 由 body 的 member_a/member_b 决定、路径 :id 是 REST 装饰）。台账与 INDEX 各钉同一 11 枚坐标。
  "0107-pathparam-declared-vs-read-in-handler.md>packages/contracts/src/api.ts:324":
    "const ENDPOINT_PATTERNS: readonly EndpointPattern[] = API_ENDPOINTS.map((e) => {",
  "0107-pathparam-declared-vs-read-in-handler.md>packages/contracts/src/api.ts:370":
    "params[seg.slice(1)] = got;",
  "0107-pathparam-declared-vs-read-in-handler.md>packages/hub/src/http/router.ts:40":
    "params[key] = decodeURIComponent(value);",
  "0107-pathparam-declared-vs-read-in-handler.md>packages/hub/src/http/app.ts:724":
    "export function matchRoute(method: string, path: string): Route | null {",
  "0107-pathparam-declared-vs-read-in-handler.md>packages/hub/src/http/social.ts:127":
    '"POST /api/v1/conversations/:id/open-private",',
  "0107-pathparam-declared-vs-read-in-handler.md>test/arch/path-param-usage.ts:112":
    "export function extractParamUsage(",
  "0107-pathparam-declared-vs-read-in-handler.md>test/arch/path-param-usage.ts:174":
    "export function findReadsOutsideDeclared(",
  "0107-pathparam-declared-vs-read-in-handler.md>test/arch/path-param-usage.ts:192":
    "export function findDeclaredButNeverRead(",
  "0107-pathparam-declared-vs-read-in-handler.md>test/arch/path-param-usage.ts:207":
    "export function findStaleRoster(",
  "0107-pathparam-declared-vs-read-in-handler.md>test/arch/path-param-usage.ts:235":
    "export function checkPathParamUsage(",
  "0107-pathparam-declared-vs-read-in-handler.md>test/arch/path-param-usage.test.ts:65":
    'expect(checkPathParamUsage(FACTS)).toBe("");',
  // INDEX.md 0107 那条摘要用到的机器可查坐标（键换到 INDEX.md 前缀，同一 11 枚）。
  "INDEX.md>packages/contracts/src/api.ts:324":
    "const ENDPOINT_PATTERNS: readonly EndpointPattern[] = API_ENDPOINTS.map((e) => {",
  "INDEX.md>packages/contracts/src/api.ts:370": "params[seg.slice(1)] = got;",
  "INDEX.md>packages/hub/src/http/router.ts:40":
    "params[key] = decodeURIComponent(value);",
  "INDEX.md>packages/hub/src/http/app.ts:724":
    "export function matchRoute(method: string, path: string): Route | null {",
  "INDEX.md>packages/hub/src/http/social.ts:127":
    '"POST /api/v1/conversations/:id/open-private",',
  "INDEX.md>test/arch/path-param-usage.ts:112":
    "export function extractParamUsage(",
  "INDEX.md>test/arch/path-param-usage.ts:174":
    "export function findReadsOutsideDeclared(",
  "INDEX.md>test/arch/path-param-usage.ts:192":
    "export function findDeclaredButNeverRead(",
  "INDEX.md>test/arch/path-param-usage.ts:207":
    "export function findStaleRoster(",
  "INDEX.md>test/arch/path-param-usage.ts:235":
    "export function checkPathParamUsage(",
  "INDEX.md>test/arch/path-param-usage.test.ts:65":
    'expect(checkPathParamUsage(FACTS)).toBe("");',
  // 0108（round428，css-var-pairing 守卫）：「CSS 消费的 var(--x) ⟺ 真声明的 --x」。
  //  242 条声明（130/73/5/17/17）/ 1,055 次消费 / distinct 139 = 139 / 四臂全零。
  //  .css 坐标 doc-refs 的取材正则不收（见上面 :2244 那条注释的先例），只以散文形态在台账里。
  //  台账与 INDEX 各钉同一 17 枚坐标。
  "0108-css-var-declared-vs-consumed.md>packages/web/public/app.js:1842":
    'out.style.color = ok ? "var(--green)" : "";',
  "0108-css-var-declared-vs-consumed.md>test/arch/css-var-pairing.ts:53":
    "export const RUNTIME_CSS = [",
  "0108-css-var-declared-vs-consumed.md>test/arch/css-var-pairing.ts:60":
    "export const RUNTIME_JS_HTML = [",
  "0108-css-var-declared-vs-consumed.md>test/arch/css-var-pairing.ts:121":
    "export function splitTopLevelBlocks(src: string): TopBlock[] {",
  "0108-css-var-declared-vs-consumed.md>test/arch/css-var-pairing.ts:166":
    "export function extractVarDecls(srcStripped: string, file: string): VarDecl[] {",
  "0108-css-var-declared-vs-consumed.md>test/arch/css-var-pairing.ts:183":
    "export function extractVarUses(srcStripped: string, file: string): VarUse[] {",
  "0108-css-var-declared-vs-consumed.md>test/arch/css-var-pairing.ts:207":
    "export function extractVarUsesJsHtml(src: string, file: string): VarUse[] {",
  "0108-css-var-declared-vs-consumed.md>test/arch/css-var-pairing.ts:230":
    "export const INTENTIONAL_UNUSED_VAR_ROSTER: readonly {",
  "0108-css-var-declared-vs-consumed.md>test/arch/css-var-pairing.ts:236":
    "export function findUndeclaredUses(",
  "0108-css-var-declared-vs-consumed.md>test/arch/css-var-pairing.ts:253":
    "export function findScopeViolations(",
  "0108-css-var-declared-vs-consumed.md>test/arch/css-var-pairing.ts:284":
    "export function findDarkOnlyTokens(decls: readonly VarDecl[]): string[] {",
  "0108-css-var-declared-vs-consumed.md>test/arch/css-var-pairing.ts:302":
    "export function findDeclaredButNeverUsed(",
  "0108-css-var-declared-vs-consumed.md>test/arch/css-var-pairing.ts:318":
    "export function findStaleRoster(",
  "0108-css-var-declared-vs-consumed.md>test/arch/css-var-pairing.ts:343":
    "export function checkCssVarPairing(input: {",
  "0108-css-var-declared-vs-consumed.md>test/arch/css-var-pairing.ts:441":
    "export function extractThemeLayer(twSrc: string): string {",
  "0108-css-var-declared-vs-consumed.md>test/arch/css-var-pairing.test.ts:114":
    'expect(check()).toBe("");',
  "0108-css-var-declared-vs-consumed.md>test/arch/doc-refs.test.ts:2240":
    "// noTemplateCurlyInString 的 SNAP 值；group.css:1024 是 .css，机器不查，散文形态即可）。",
  // INDEX.md 0108 那条摘要用到的机器可查坐标（键换到 INDEX.md 前缀，同一 17 枚）。
  "INDEX.md>packages/web/public/app.js:1842":
    'out.style.color = ok ? "var(--green)" : "";',
  "INDEX.md>test/arch/css-var-pairing.ts:53": "export const RUNTIME_CSS = [",
  "INDEX.md>test/arch/css-var-pairing.ts:60":
    "export const RUNTIME_JS_HTML = [",
  "INDEX.md>test/arch/css-var-pairing.ts:121":
    "export function splitTopLevelBlocks(src: string): TopBlock[] {",
  "INDEX.md>test/arch/css-var-pairing.ts:166":
    "export function extractVarDecls(srcStripped: string, file: string): VarDecl[] {",
  "INDEX.md>test/arch/css-var-pairing.ts:183":
    "export function extractVarUses(srcStripped: string, file: string): VarUse[] {",
  "INDEX.md>test/arch/css-var-pairing.ts:207":
    "export function extractVarUsesJsHtml(src: string, file: string): VarUse[] {",
  "INDEX.md>test/arch/css-var-pairing.ts:230":
    "export const INTENTIONAL_UNUSED_VAR_ROSTER: readonly {",
  "INDEX.md>test/arch/css-var-pairing.ts:236":
    "export function findUndeclaredUses(",
  "INDEX.md>test/arch/css-var-pairing.ts:253":
    "export function findScopeViolations(",
  "INDEX.md>test/arch/css-var-pairing.ts:284":
    "export function findDarkOnlyTokens(decls: readonly VarDecl[]): string[] {",
  "INDEX.md>test/arch/css-var-pairing.ts:302":
    "export function findDeclaredButNeverUsed(",
  "INDEX.md>test/arch/css-var-pairing.ts:318":
    "export function findStaleRoster(",
  "INDEX.md>test/arch/css-var-pairing.ts:343":
    "export function checkCssVarPairing(input: {",
  "INDEX.md>test/arch/css-var-pairing.ts:441":
    "export function extractThemeLayer(twSrc: string): string {",
  "INDEX.md>test/arch/css-var-pairing.test.ts:114": 'expect(check()).toBe("");',
  // 0109（round429，fetch-caller-contract 守卫）：「前端 fetch 调用 (method,path) ⟺ 契约 API_ENDPOINTS」。
  //  105 调用点（73/7/23/2）/ fetch 原语 4 / 契约 95 / 静态命中 103 / 幽灵 0 / 方法不匹配 0 / DYN 具名 2。
  //  group.js 第 9410 行的模板坐标带 ${}，SNAP 值会踩 noTemplateCurlyInString（见上面 :2244 先例），只以散文形态在台账里。
  //  台账钉 24 枚；INDEX.md 那条摘要不引用 api 包装器定义与 doc-refs 先例那两枚，INDEX 前缀键镜像其余 22 枚。
  "0109-fetch-call-surface-vs-endpoint-contract.md>packages/contracts/src/api.ts:51":
    '"GET /events",',
  "0109-fetch-call-surface-vs-endpoint-contract.md>packages/web/public/app.js:93":
    "/[&<>\"']/g,",
  "0109-fetch-call-surface-vs-endpoint-contract.md>packages/web/public/app.js:225":
    "async function api(method, path, body) {",
  "0109-fetch-call-surface-vs-endpoint-contract.md>packages/web/public/app.js:226":
    'const r = await fetch("/api" + path, {',
  "0109-fetch-call-surface-vs-endpoint-contract.md>packages/web/public/app.js:3357":
    'res = await fetch("/api/events" + q, {',
  "0109-fetch-call-surface-vs-endpoint-contract.md>packages/web/public/group.js:13":
    'const API = "/api/v1";',
  "0109-fetch-call-surface-vs-endpoint-contract.md>packages/web/public/group.js:3340":
    "async function loadTeamPanel(tab) {",
  "0109-fetch-call-surface-vs-endpoint-contract.md>packages/web/public/group.js:3358":
    "const result = await request(path);",
  "0109-fetch-call-surface-vs-endpoint-contract.md>packages/web/public/group.js:4126":
    'async function backlogMutation(path, method = "PATCH", body) {',
  "0109-fetch-call-surface-vs-endpoint-contract.md>packages/web/src/dev-server.ts:118":
    ': url.pathname.slice("/api".length) + url.search;',
  "0109-fetch-call-surface-vs-endpoint-contract.md>test/arch/doc-refs.test.ts:2240":
    "// noTemplateCurlyInString 的 SNAP 值；group.css:1024 是 .css，机器不查，散文形态即可）。",
  "0109-fetch-call-surface-vs-endpoint-contract.md>test/arch/fetch-caller-contract.ts:57":
    "export const BRIDGE_SENTINELS: readonly {",
  "0109-fetch-call-surface-vs-endpoint-contract.md>test/arch/fetch-caller-contract.ts:113":
    "export function stripCommentsHere(src: string): string {",
  "0109-fetch-call-surface-vs-endpoint-contract.md>test/arch/fetch-caller-contract.ts:162":
    "function scanQuoted(src: string, qi: number): { body: string; end: number } {",
  "0109-fetch-call-surface-vs-endpoint-contract.md>test/arch/fetch-caller-contract.ts:209":
    "function scanOptions(src: string, oi: number): { text: string; end: number } {",
  "0109-fetch-call-surface-vs-endpoint-contract.md>test/arch/fetch-caller-contract.ts:233":
    "export function collectCallSites(",
  "0109-fetch-call-surface-vs-endpoint-contract.md>test/arch/fetch-caller-contract.ts:300":
    "export function collectSseSites(src: string, file: string): CallSite[] {",
  "0109-fetch-call-surface-vs-endpoint-contract.md>test/arch/fetch-caller-contract.ts:315":
    "export function normPath(p: string): string {",
  "0109-fetch-call-surface-vs-endpoint-contract.md>test/arch/fetch-caller-contract.ts:329":
    "export function hubPath(site: CallSite): string {",
  "0109-fetch-call-surface-vs-endpoint-contract.md>test/arch/fetch-caller-contract.ts:336":
    "function dynKey(src: string, line: number, file: string, fn: string): string {",
  "0109-fetch-call-surface-vs-endpoint-contract.md>test/arch/fetch-caller-contract.ts:357":
    "export function collectFacts(srcs: SourcePair): FetchCallerFacts {",
  "0109-fetch-call-surface-vs-endpoint-contract.md>test/arch/fetch-caller-contract.ts:403":
    "export function countFetchPrimitive(groupSrc: string, appSrc: string): number {",
  "0109-fetch-call-surface-vs-endpoint-contract.md>test/arch/fetch-caller-contract.ts:417":
    "export function checkFetchCallerContract(",
  "0109-fetch-call-surface-vs-endpoint-contract.md>test/arch/fetch-caller-contract.test.ts:84":
    'expect(checkFetchCallerContract(FACTS, FETCH_PRIMS)).toBe("");',
  // INDEX.md 0109 那条摘要用到的机器可查坐标（键换到 INDEX.md 前缀，镜像摘要引用的 22 枚）。
  "INDEX.md>packages/contracts/src/api.ts:51": '"GET /events",',
  "INDEX.md>packages/web/public/app.js:93": "/[&<>\"']/g,",
  "INDEX.md>packages/web/public/app.js:226":
    'const r = await fetch("/api" + path, {',
  "INDEX.md>packages/web/public/app.js:3357":
    'res = await fetch("/api/events" + q, {',
  "INDEX.md>packages/web/public/group.js:13": 'const API = "/api/v1";',
  "INDEX.md>packages/web/public/group.js:3340":
    "async function loadTeamPanel(tab) {",
  "INDEX.md>packages/web/public/group.js:3358":
    "const result = await request(path);",
  "INDEX.md>packages/web/public/group.js:4126":
    'async function backlogMutation(path, method = "PATCH", body) {',
  "INDEX.md>packages/web/src/dev-server.ts:118":
    ': url.pathname.slice("/api".length) + url.search;',
  "INDEX.md>test/arch/fetch-caller-contract.ts:57":
    "export const BRIDGE_SENTINELS: readonly {",
  "INDEX.md>test/arch/fetch-caller-contract.ts:113":
    "export function stripCommentsHere(src: string): string {",
  "INDEX.md>test/arch/fetch-caller-contract.ts:162":
    "function scanQuoted(src: string, qi: number): { body: string; end: number } {",
  "INDEX.md>test/arch/fetch-caller-contract.ts:209":
    "function scanOptions(src: string, oi: number): { text: string; end: number } {",
  "INDEX.md>test/arch/fetch-caller-contract.ts:233":
    "export function collectCallSites(",
  "INDEX.md>test/arch/fetch-caller-contract.ts:300":
    "export function collectSseSites(src: string, file: string): CallSite[] {",
  "INDEX.md>test/arch/fetch-caller-contract.ts:315":
    "export function normPath(p: string): string {",
  "INDEX.md>test/arch/fetch-caller-contract.ts:329":
    "export function hubPath(site: CallSite): string {",
  "INDEX.md>test/arch/fetch-caller-contract.ts:336":
    "function dynKey(src: string, line: number, file: string, fn: string): string {",
  "INDEX.md>test/arch/fetch-caller-contract.ts:357":
    "export function collectFacts(srcs: SourcePair): FetchCallerFacts {",
  "INDEX.md>test/arch/fetch-caller-contract.ts:403":
    "export function countFetchPrimitive(groupSrc: string, appSrc: string): number {",
  "INDEX.md>test/arch/fetch-caller-contract.ts:417":
    "export function checkFetchCallerContract(",
  "INDEX.md>test/arch/fetch-caller-contract.test.ts:84":
    'expect(checkFetchCallerContract(FACTS, FETCH_PRIMS)).toBe("");',
  // 0110（round430，sql-schema-prepare 守卫）：「`*_SQL` 字面量内容 ⟺ 真 schema prepare oracle」。
  //  246 = 234 full + 8 skel + 1 frag + 3 none（恰 = roster）/ 0 条 prepare 失败。
  //  oracle 双源（migrate 应用全部迁移 + CHECKPOINT_TABLES 两份 DDL）——checkpoints/writes 按设计不住在迁移目录。
  //  台账钉 18 枚；INDEX.md 那条摘要不引用 production-deps 登记与名字口径来源那两枚，INDEX 前缀键镜像其余 16 枚。
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>packages/hub/resources/migrations/0026_documents_soft_delete.sql:6":
    "ALTER TABLE documents ADD COLUMN deleted_at INTEGER;",
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>packages/hub/src/checkpoint/schema.ts:11":
    "export const CHECKPOINT_TABLES: readonly string[] = [",
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>packages/hub/src/conversations/service.ts:212":
    "const CONV_READ_CURSOR_SQL =",
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>packages/hub/src/db/driver.ts:30":
    "export function openDb(path: string): DatabaseSync {",
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>packages/hub/src/db/migrate.ts:198":
    "export function migrate(",
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>packages/hub/src/memory/role-memory.ts:371":
    "const NON_DECISION_KIND_SQL = NON_DECISION_EVENT_KINDS.map(",
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>packages/hub/src/replay/search.ts:226":
    "export const FTS_SEARCH_SQL: string = ftsSearchSql(DEFAULT_SHAPE);",
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>test/arch/production-deps.test.ts:382":
    '"sql-schema-prepare.ts",',
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>test/arch/sql-const-orphan.ts:66":
    "const SQL_CONST_NAME = /^[A-Z][A-Z0-9_]*_SQL$/;",
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>test/arch/sql-schema-prepare.test.ts:88":
    'expect(checkSqlPrepare(FACTS)).toBe("");',
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>test/arch/sql-schema-prepare.ts:68":
    'export const SKELETON_TOKEN = "?";',
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>test/arch/sql-schema-prepare.ts:71":
    "const STATEMENT_START = /^(SELECT|WITH|INSERT|UPDATE|DELETE)\\b/iu;",
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>test/arch/sql-schema-prepare.ts:83":
    "class FileFolder {",
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>test/arch/sql-schema-prepare.ts:100":
    "evaluate(node: ts.Node): Folded {",
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>test/arch/sql-schema-prepare.ts:184":
    "export function buildOracleDatabase(dir: string): OracleDb {",
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>test/arch/sql-schema-prepare.ts:215":
    "export function collectSqlPrepareFacts(",
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>test/arch/sql-schema-prepare.ts:330":
    "export const DYNAMIC_SQL_ROSTER: readonly DynamicSqlRosterEntry[] = [",
  "0110-sql-prepared-query-content-vs-real-schema-prepare-oracle.md>test/arch/sql-schema-prepare.ts:355":
    "export function checkSqlPrepare(",
  // INDEX.md 0110 那条摘要用到的机器可查坐标（键换到 INDEX.md 前缀，镜像摘要引用的 16 枚）。
  // ⚠ packages/hub/src/replay/search.ts:226 那枚【不在此重复登记】：0105 轮的 INDEX 镜像组
  //   已钉同键同值（见上面 INDEX.md>packages/hub/src/replay/search.ts:226 那条），对象里重复键
  //   会被静默顶掉（值相同所以 verify 不红，但 biome noDuplicateObjectKeys 判 error）——同键只钉一次。
  "INDEX.md>packages/hub/resources/migrations/0026_documents_soft_delete.sql:6":
    "ALTER TABLE documents ADD COLUMN deleted_at INTEGER;",
  "INDEX.md>packages/hub/src/checkpoint/schema.ts:11":
    "export const CHECKPOINT_TABLES: readonly string[] = [",
  "INDEX.md>packages/hub/src/conversations/service.ts:212":
    "const CONV_READ_CURSOR_SQL =",
  "INDEX.md>packages/hub/src/db/driver.ts:30":
    "export function openDb(path: string): DatabaseSync {",
  "INDEX.md>packages/hub/src/db/migrate.ts:198": "export function migrate(",
  "INDEX.md>packages/hub/src/memory/role-memory.ts:371":
    "const NON_DECISION_KIND_SQL = NON_DECISION_EVENT_KINDS.map(",
  "INDEX.md>test/arch/sql-schema-prepare.test.ts:88":
    'expect(checkSqlPrepare(FACTS)).toBe("");',
  "INDEX.md>test/arch/sql-schema-prepare.ts:68":
    'export const SKELETON_TOKEN = "?";',
  "INDEX.md>test/arch/sql-schema-prepare.ts:71":
    "const STATEMENT_START = /^(SELECT|WITH|INSERT|UPDATE|DELETE)\\b/iu;",
  "INDEX.md>test/arch/sql-schema-prepare.ts:83": "class FileFolder {",
  "INDEX.md>test/arch/sql-schema-prepare.ts:100":
    "evaluate(node: ts.Node): Folded {",
  "INDEX.md>test/arch/sql-schema-prepare.ts:184":
    "export function buildOracleDatabase(dir: string): OracleDb {",
  "INDEX.md>test/arch/sql-schema-prepare.ts:215":
    "export function collectSqlPrepareFacts(",
  "INDEX.md>test/arch/sql-schema-prepare.ts:330":
    "export const DYNAMIC_SQL_ROSTER: readonly DynamicSqlRosterEntry[] = [",
  "INDEX.md>test/arch/sql-schema-prepare.ts:355":
    "export function checkSqlPrepare(",
  // 0111（round431，ddl-check-domain 守卫）：「DDL 的 CHECK 取值域 ⟺ 导出的 as const 词表」。
  //  23 枚域 = 22 串 + 1 非串（cos_dispatch_rules.enabled 的 0/1 进 roster）/ 幽灵 0 / 配对词表 19 枚。
  //  口径取【迁移跑完之后的 sqlite_master】：同一把正则扫 .sql 文本数到 24 枚（conversations.kind 被 0028 整表重建换掉）。
  //  台账钉 25 枚；INDEX.md 那条摘要引用其中 20 枚，INDEX 前缀键镜像这 20 枚（同键只钉一次）。
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>test/arch/ddl-check-domain.ts:166":
    "export function collectDomainsFromSchema(db: OracleDb): DomainEntry[] {",
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>test/arch/ddl-check-domain.ts:46":
    'export const LEXICON_ROOTS = ["packages/contracts/src", "packages/hub/src"];',
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>test/arch/ddl-check-domain.ts:303":
    "export function checkDdlCheckDomains(",
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>test/arch/ddl-check-domain.ts:103":
    "export const OPAQUE_DOMAIN_ROSTER: readonly OpaqueDomainRosterEntry[] = [",
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>test/arch/ddl-check-domain.ts:58":
    "export const CHECK_IN_RE =",
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>test/arch/ddl-check-domain.ts:52":
    "const LEX_NAME = /^[A-Z][A-Z0-9_]*$/u;",
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>test/arch/ddl-check-domain.ts:128":
    "export function setKey(values: readonly string[]): string {",
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>test/arch/ddl-check-domain.ts:133":
    "export function domainsFromSqlText(table: string, sql: string): DomainEntry[] {",
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>test/arch/ddl-check-domain.ts:179":
    "function lexiconsOf(file: string, src: string): LexiconEntry[] {",
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>test/arch/ddl-check-domain.ts:236":
    "export function collectCheckDomainFacts(",
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>test/arch/ddl-check-domain.ts:380":
    "export function buildSchemaOracle(dir: string): OracleDb {",
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>packages/hub/resources/migrations/0015_conversations.sql:31":
    "kind            TEXT NOT NULL CHECK (kind IN ('group', 'private')),",
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>packages/hub/resources/migrations/0028_boss_private_conversations.sql:22":
    "kind            TEXT NOT NULL CHECK (kind IN ('group', 'private')),",
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>test/arch/ddl-check-domain.test.ts:139":
    'it("反向对照：判据吃的是终态 schema —— 同一把正则扫 .sql 文本会数到 27 枚", () => {',
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>packages/contracts/src/group.ts:10":
    'export const GROUP_STATUSES = ["active", "archived"] as const;',
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>packages/hub/resources/migrations/0013_members.sql:43":
    "status          TEXT NOT NULL CHECK (status IN ('active', 'archived')),",
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>packages/hub/resources/migrations/0019_plugins.sql:24":
    "kind           TEXT NOT NULL CHECK (kind IN ('mcp', 'builtin')),",
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>packages/contracts/src/charter.ts:22":
    'export const MODEL_TIERS = ["management", "execution"] as const;',
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>test/arch/ddl-check-domain.test.ts:135":
    'it("主判据在真实树上是空串", () => {',
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>test/arch/ddl-check-domain.test.ts:53":
    "const FACTS: CheckDomainFacts = collectCheckDomainFacts(REPO_ROOT, ORACLE);",
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>test/arch/sql-schema-prepare.ts:184":
    "export function buildOracleDatabase(dir: string): OracleDb {",
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>packages/hub/src/db/driver.ts:30":
    "export function openDb(path: string): DatabaseSync {",
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>test/arch/production-deps.test.ts:388":
    '"ddl-check-domain.ts",',
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>test/arch/production-deps.test.ts:407":
    '"ddl-check-domain.test.ts",',
  "0111-ddl-check-enum-domain-vs-exported-as-const-lexicon.md>packages/hub/resources/migrations/0025_cos_dispatch_rules.sql:12":
    "enabled        INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),",
  // INDEX.md 0111 那条摘要用到的机器可查坐标（键换到 INDEX.md 前缀，镜像摘要引用的 20 枚）。
  //  台账另外钉的 5 枚（取材根 LEXICON_ROOTS、oracle 本体、SQLite 唯一入口、被加值的 CHECK、
  //  被加档的词表）只在台账里出现 —— 摘要提到 oracle 与建库入口时不写行号，所以不镜像。
  "INDEX.md>packages/hub/resources/migrations/0025_cos_dispatch_rules.sql:12":
    "enabled        INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),",
  "INDEX.md>test/arch/ddl-check-domain.ts:103":
    "export const OPAQUE_DOMAIN_ROSTER: readonly OpaqueDomainRosterEntry[] = [",
  "INDEX.md>test/arch/ddl-check-domain.ts:58": "export const CHECK_IN_RE =",
  "INDEX.md>test/arch/ddl-check-domain.ts:52":
    "const LEX_NAME = /^[A-Z][A-Z0-9_]*$/u;",
  "INDEX.md>test/arch/ddl-check-domain.ts:133":
    "export function domainsFromSqlText(table: string, sql: string): DomainEntry[] {",
  "INDEX.md>test/arch/ddl-check-domain.ts:179":
    "function lexiconsOf(file: string, src: string): LexiconEntry[] {",
  "INDEX.md>test/arch/ddl-check-domain.ts:128":
    "export function setKey(values: readonly string[]): string {",
  "INDEX.md>test/arch/ddl-check-domain.ts:236":
    "export function collectCheckDomainFacts(",
  "INDEX.md>test/arch/ddl-check-domain.ts:303":
    "export function checkDdlCheckDomains(",
  "INDEX.md>test/arch/ddl-check-domain.ts:166":
    "export function collectDomainsFromSchema(db: OracleDb): DomainEntry[] {",
  "INDEX.md>test/arch/ddl-check-domain.ts:380":
    "export function buildSchemaOracle(dir: string): OracleDb {",
  "INDEX.md>packages/hub/resources/migrations/0015_conversations.sql:31":
    "kind            TEXT NOT NULL CHECK (kind IN ('group', 'private')),",
  "INDEX.md>packages/hub/resources/migrations/0028_boss_private_conversations.sql:22":
    "kind            TEXT NOT NULL CHECK (kind IN ('group', 'private')),",
  "INDEX.md>test/arch/ddl-check-domain.test.ts:139":
    'it("反向对照：判据吃的是终态 schema —— 同一把正则扫 .sql 文本会数到 27 枚", () => {',
  "INDEX.md>packages/contracts/src/group.ts:10":
    'export const GROUP_STATUSES = ["active", "archived"] as const;',
  "INDEX.md>packages/hub/resources/migrations/0013_members.sql:43":
    "status          TEXT NOT NULL CHECK (status IN ('active', 'archived')),",
  "INDEX.md>test/arch/ddl-check-domain.test.ts:53":
    "const FACTS: CheckDomainFacts = collectCheckDomainFacts(REPO_ROOT, ORACLE);",
  "INDEX.md>test/arch/ddl-check-domain.test.ts:135":
    'it("主判据在真实树上是空串", () => {',
  "INDEX.md>test/arch/production-deps.test.ts:388": '"ddl-check-domain.ts",',
  "INDEX.md>test/arch/production-deps.test.ts:407":
    '"ddl-check-domain.test.ts",',
  // 0112 台账（`REFERENCES` 主张 ⟺ 终态 schema 可被引用）用到的机器可查坐标。
  //  INDEX.md 那条摘要镜像了它点名行号的 7 枚（守卫本体六个符号 + readdirSync 登记位）；
  //  台账另外钉的 7 枚（正则本体、26 形状对表那发、三条陈旧声明、oracle 与建库入口）只在台账里出现。
  "0112-fk-target-declared-vs-resolvable-in-final-schema.md>test/arch/fk-target-resolvable.ts:51":
    "const REFERENCES_RE =",
  "0112-fk-target-declared-vs-resolvable-in-final-schema.md>test/arch/fk-target-resolvable.ts:148":
    "export function ruleParentAccepts(",
  "0112-fk-target-declared-vs-resolvable-in-final-schema.md>test/arch/fk-target-resolvable.ts:218":
    "export const STALE_FK_ROSTER: readonly StaleFkRosterEntry[] = [",
  "0112-fk-target-declared-vs-resolvable-in-final-schema.md>test/arch/fk-target-resolvable.ts:275":
    "export function collectEdgesFromSchema(db: OracleDb): FkEdge[] {",
  "0112-fk-target-declared-vs-resolvable-in-final-schema.md>test/arch/fk-target-resolvable.ts:371":
    "export function collectTextEdges(",
  "0112-fk-target-declared-vs-resolvable-in-final-schema.md>test/arch/fk-target-resolvable.ts:464":
    "export function unresolvableReason(",
  "0112-fk-target-declared-vs-resolvable-in-final-schema.md>test/arch/fk-target-resolvable.ts:488":
    "export function checkFkTargets(",
  "0112-fk-target-declared-vs-resolvable-in-final-schema.md>test/arch/fk-target-resolvable.test.ts:714":
    'it("逐种一致：SQLite 判决 ⟺ ruleParentAccepts ⟺ 我事先写的期望", () => {',
  "0112-fk-target-declared-vs-resolvable-in-final-schema.md>packages/hub/resources/migrations/0015_conversations.sql:33":
    "member_a        TEXT REFERENCES members(member_id),",
  "0112-fk-target-declared-vs-resolvable-in-final-schema.md>packages/hub/resources/migrations/0015_conversations.sql:34":
    "member_b        TEXT REFERENCES members(member_id),",
  "0112-fk-target-declared-vs-resolvable-in-final-schema.md>packages/hub/resources/migrations/0028_boss_private_conversations.sql:23":
    "group_id        TEXT REFERENCES groups(group_id),",
  "0112-fk-target-declared-vs-resolvable-in-final-schema.md>packages/hub/resources/migrations/0030_roles_category_check.sql:38":
    "reports_to   TEXT REFERENCES roles(role_id),",
  "0112-fk-target-declared-vs-resolvable-in-final-schema.md>test/arch/production-deps.test.ts:419":
    '"fk-target-resolvable.ts",',
  "0112-fk-target-declared-vs-resolvable-in-final-schema.md>test/arch/sql-schema-prepare.ts:184":
    "export function buildOracleDatabase(dir: string): OracleDb {",
  "0112-fk-target-declared-vs-resolvable-in-final-schema.md>packages/hub/src/db/driver.ts:30":
    "export function openDb(path: string): DatabaseSync {",
  "INDEX.md>test/arch/fk-target-resolvable.ts:148":
    "export function ruleParentAccepts(",
  "INDEX.md>test/arch/fk-target-resolvable.ts:218":
    "export const STALE_FK_ROSTER: readonly StaleFkRosterEntry[] = [",
  "INDEX.md>test/arch/fk-target-resolvable.ts:275":
    "export function collectEdgesFromSchema(db: OracleDb): FkEdge[] {",
  "INDEX.md>test/arch/fk-target-resolvable.ts:371":
    "export function collectTextEdges(",
  "INDEX.md>test/arch/fk-target-resolvable.ts:464":
    "export function unresolvableReason(",
  "INDEX.md>test/arch/fk-target-resolvable.ts:488":
    "export function checkFkTargets(",
  "INDEX.md>test/arch/production-deps.test.ts:419":
    '"fk-target-resolvable.ts",',
  // 0118：搜索下拉 task 面的落点。被检函数起点 + 落地那一行（钉的是换进来之后的字节，
  // 与 0117 §9「重钉只搬键不改值」不冲突：那句话说的是别给旧主张换新标签，这一枚是新主张第一次入册）
  // + 静态尺子的取材器与判据入口 + e2e 用例入口与两条腿各自的断言行。
  // 三条 hash 断言（①②③）是带 ${} 的模板串，会踩 noTemplateCurlyInString ⇒ 只以散文出现（先例见本文件那条 2240）。
  "0118-search-task-face-landed-on-replay.md>packages/web/public/group.js:9470":
    "async function openSearchHit(hit) {",
  "0118-search-task-face-landed-on-replay.md>packages/web/public/group.js:9494":
    'setRoute("admin", "replay", "id=" + encodeURIComponent(hit.id));',
  "0118-search-task-face-landed-on-replay.md>test/web/search-face-parity.test.ts:68":
    "function fullPageJumps(src: string): string[] {",
  "0118-search-task-face-landed-on-replay.md>test/web/search-face-parity.test.ts:93":
    'it("落点字节里不许出现整页自导航（location.href = / assign( / replace( ）", () => {',
  "0118-search-task-face-landed-on-replay.md>test/e2e/search-task-hit.spec.ts:235":
    'test("搜索任务命中：徽标行带标题 + 点击落回放页选中这一条 + 换行换 id + 待办面落点仍是待办", async ({',
  "0118-search-task-face-landed-on-replay.md>test/e2e/search-task-hit.spec.ts:297":
    "await expect(pick).toHaveValue(TASK_ID);",
  "0118-search-task-face-landed-on-replay.md>test/e2e/search-task-hit.spec.ts:340":
    "await expect(backlogRowInList).toHaveClass(/selected/u);",
  // 0118 的坐标说明点名这行作为「模板串只以散文出现」的先例 ⇒ 自指键（加在 2240 之后，
  // 不会把被指的那一行自己搬走）。
  "0118-search-task-face-landed-on-replay.md>test/arch/doc-refs.test.ts:2240":
    "// noTemplateCurlyInString 的 SNAP 值；group.css:1024 是 .css，机器不查，散文形态即可）。",
  // ── 0120（角色读视图的形状闸：全表唯一没有 DDL CHECK 的枚举列）
  "INDEX.md>packages/hub/src/roles/service.ts:256":
    "function rowToView(row: RoleRow, occupantCount: number): RoleView {",
  "INDEX.md>packages/hub/test/roles/read-view-gate.test.ts:108":
    'describe("角色读视图：category 越界的行必须在装配处响，不送到界面", () => {',
  "INDEX.md>test/arch/read-side-view-schema.test.ts:140":
    'it("已应用的读数非平凡（未落地集合与名单逐枚相等，不多不少）", () => {',
};

describe("决策文档里的「文件:行号」引用不漂移", () => {
  it("扫描器本身有判别力（否则本节是恒绿装饰）", () => {
    const names: string[] = ["pkg/a.test.ts", "pkg/b.test.ts"];
    const store: Map<string, string> = new Map([
      ["pkg/a.test.ts", "alpha" + NL + "beta"],
      ["pkg/b.test.ts", "gamma"],
    ]);
    const read = (rel: string): string | undefined => store.get(rel);
    const docs: Map<string, string> = new Map([
      [
        "0999-x.md",
        "看 a.test.ts:1 与 a.test.ts:2 与 zzz.ts:9 与 b.test.ts:3" + NL,
      ],
    ]);
    // 故意只给一条快照、且文本写错：三类问题必须各被抓到。
    const problems: Problem[] = verify(docs, names, read, {
      "0999-x.md>a.test.ts:1": "WRONG",
    });
    const why = (k: string): string | undefined =>
      problems.find((p: Problem): boolean => p.key === k)?.why;
    expect(why("0999-x.md>a.test.ts:1")).toContain("与快照不符");
    expect(why("0999-x.md>a.test.ts:2")).toContain("快照里没有");
    expect(why("0999-x.md>zzz.ts:9")).toContain("找不到");
    expect(why("0999-x.md>b.test.ts:3")).toContain("越界");
    // 快照多余一条（文档里的引用被删了）也要报，否则「删掉引用」是无声的。
    expect(why("0999-x.md>a.test.ts:7")).toBeUndefined();
    expect(
      verify(docs, names, read, { "ghost.md>c.ts:1": "alpha" }),
    ).toHaveLength(5);
    // 全对时必须零问题，否则本守卫是恒红。
    const okDocs: Map<string, string> = new Map([
      ["0999-x.md", "看 a.test.ts:2" + NL],
    ]);
    expect(
      verify(okDocs, names, read, { "0999-x.md>a.test.ts:2": "beta" }),
    ).toEqual([]);
  });

  it("全部完整形态引用与快照一致", () => {
    const docs: Map<string, string> = decisionDocs();
    const names: string[] = repoNames();
    const read = (rel: string): string | undefined => {
      try {
        return readFileSync(join(ROOT, rel), "utf8");
      } catch {
        return undefined;
      }
    };
    expect(
      verify(docs, names, read, SNAP)
        .map((p) => p.key + " " + p.why)
        .join(" | "),
    ).toEqual("");
    // 引用条数下界：解析被误写成恒真时，提取会变 0，这条会先红。
    expect(Object.keys(SNAP).length).toBeGreaterThanOrEqual(15);
  });
});
