/**
 * 引擎路线的命令行入口（engine/work.ts + engine/hub-work.ts）。
 *
 * ── 这一发测的是【能不能真的用起来】，不是那三个模块的内部判定 ────────
 * dispatch / charter / approve 各自有自己的测试文件，那些测的是判定逻辑。
 * 本文件测的是把它们接起来之后那条【人走的路径】：一条命令推进、一条命令批准，
 * 中间那个「下发想法 → 读到提案 → 签下去 → 任务动起来」的链条真的通。
 * 之所以要有这一发：本仓抓了二十几篇的都是「模块写完、测试全绿、没有任何运行时
 * 路径走到它」（0013/0014/0020/0031/0032/0033/0040）。三个模块单测各自绿，
 * 【接起来能用】不是同一件事 —— 那一格今天由本文件补。
 *
 * ── 为什么走 runEngineCli 而不是直接调 cmdWork ───────────────────────
 * 直接调函数会跳过参数解析、未知子命令、退出码、以及【入口块不在测试里跑副作用】
 * 这四样，而那四样正是 CLI 的全部失效面（V13 的验收对象就是「命令行退出码」）。
 * 起真子进程那一头用现成夹具（fixtures/fake-claude.mjs，真的可执行文件、
 * 真的 spawn），所以这一发连「CLI 找不找得到」也是真的。
 *
 * 跑法（离线、node v24.14.0）：
 *   PATH=~/.nvm/versions/node/v24.14.0/bin:$PATH \
 *     node --experimental-transform-types --import /tmp/opc-harness/register.mjs \
 *     --test packages/hub/test/engine/work.test.ts
 */
import { mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../../src/db/migrate.js";
import { runEngineCli } from "../../src/engine/hub-work.js";
import {
  DECIDE_USAGE,
  parseDecideArgs,
  parseWorkArgs,
  WORK_USAGE,
} from "../../src/engine/work.js";
import { KIND_TO_ACTION } from "../../src/events/recorder.js";
import { INSERT_DELEGATION_GRAPH_SQL } from "../../src/org/commit.js";
import { fixtureTmp } from "../fixtures/fixture-dir.js";

const TMP = fixtureTmp("engine-work", import.meta.url);
const FAKE_CLI = fileURLToPath(
  new URL("./fixtures/fake-claude.mjs", import.meta.url),
);
const NOW = 1_700_000_000_000;

type Row = Record<string, unknown>;
type Db = {
  prepare: (sql: string) => {
    all: (...a: unknown[]) => Row[];
    get: (...a: unknown[]) => Row | undefined;
    run: (...a: unknown[]) => unknown;
  };
  exec: (sql: string) => void;
};
type Queue = {
  node: <T>(fn: () => Promise<T> | T) => Promise<T>;
  readConnection: () => Db;
  writeConnection: () => Db;
  close: () => Promise<void>;
};

const queues: Queue[] = [];
let fileSeq = 0;

beforeAll(() => mkdirSync(TMP, { recursive: true }));
afterAll(async () => {
  for (const q of queues) {
    try {
      await q.close();
    } catch {
      /* 已关 */
    }
  }
  rmSync(TMP, { recursive: true, force: true });
});

interface World {
  /** 库文件路径（CLI 参数要用它，所以这一发从一开始就把【真库文件】当坐标）。 */
  dbPath: string;
  db: Db;
  q: Queue;
  out: string;
  err: string;
}

/**
 * 一条停在 CHARTER_PENDING 的任务 + 组织图 v1（intake + ceo）。
 *
 * 任务【直接 INSERT】而不是走命令建：hub work 刻意不建任务（建任务那条路要把
 * graph_version 与 INSERT 放在同一事务里取，§18.4），而本文件要测的是
 * work/decide 那两发，不该顺手把「不建任务」这条边界演成「其实能建」。
 */
async function world(
  o: {
    readonly status?: string;
    readonly withCard?: boolean;
    /** tasks.assigned_role 那一格写什么（缺省 'intake'；给 'chief' 用来验留痕的 role 不是抄来的常量）。 */
    readonly assignedRole?: string;
  } = {},
): Promise<World> {
  const { WriteQueue } = await import("../../src/db/write-queue.js");
  const dbPath = TMP + "/w-" + process.pid + "-" + ++fileSeq + ".db";
  const q = new WriteQueue(dbPath) as unknown as Queue;
  queues.push(q);
  const db = q.writeConnection();
  migrate(db as unknown as Parameters<typeof migrate>[0]);
  db.prepare(
    "INSERT INTO tasks (id, title, status, assigned_role, current_node, created_at, updated_at, graph_version) " +
      "VALUES ('t1','做个 AI 笔记应用', ?, ?, 'intake', ?, ?, 1)",
  ).run(o.status ?? "CHARTER_PENDING", o.assignedRole ?? "intake", NOW, NOW);
  db.prepare(INSERT_DELEGATION_GRAPH_SQL).run(
    "g1",
    1,
    JSON.stringify({
      nodes: {
        ceo: {
          role_id: "ceo",
          can_manage: true,
          reports_to: null,
          model_family: "opus",
        },
        intake: {
          role_id: "intake",
          can_manage: true,
          reports_to: "ceo",
          model_family: "sonnet",
        },
      },
      edges: [],
    }),
    NOW,
    "ceo",
    "测试用组织图",
  );
  if (o.withCard === true) {
    const { createCard } = await import("../../src/approvals/cards.js");
    await createCard(
      q as never,
      {
        taskId: "t1",
        approvalType: "escalation",
        cardKey: "extra:card",
        summary: "另一件等你批的事",
        parameters: {
          impact_scope: "x",
          irreversible: false,
          recommendation: "y",
          recommendation_is_not_decision: true,
          timeout_behavior: "escalate",
        },
        evidence_refs: ["task:t1/evidence"],
        buttons: ["approve", "reject_with_comment", "defer_deep_review"],
      },
      { nowMs: NOW },
    );
  }
  const w: World = { dbPath, db, q, out: "", err: "" };
  return w;
}

/** 走真入口跑一发（io 收成字符串，好断言【人看见的那一行】）。 */
async function cli(w: World, argv: readonly string[]): Promise<number> {
  const r = await runEngineCli(argv, {
    write: (t) => {
      w.out += t;
    },
    error: (t) => {
      w.err += t;
    },
  });
  return r.code;
}

/** work 那一发的固定参数（两个上限【必填】，所以每次都得带 —— 少一个就是另一发用例）。 */
function workArgv(w: World, extra: readonly string[] = []): string[] {
  return [
    "work",
    "--db",
    w.dbPath,
    "--task",
    "t1",
    "--max-budget-usd",
    "0.5",
    "--task-limit-cents",
    "1000",
    "--bin",
    FAKE_CLI,
    ...extra,
  ];
}
function decideArgv(w: World, extra: readonly string[] = []): string[] {
  return ["decide", "--db", w.dbPath, "--task", "t1", ...extra];
}

function task(w: World): Row {
  const r = w.db.prepare("SELECT * FROM tasks WHERE id='t1'").get();
  if (r === undefined) throw new Error("任务不在了");
  return r;
}

describe("parseWorkArgs：两个上限不给默认值", () => {
  const base = [
    "--db",
    "d.db",
    "--task",
    "t1",
    "--max-budget-usd",
    "0.5",
    "--task-limit-cents",
    "500",
  ];
  it("齐了 ⇒ ok，--max-turns 缺省 12", () => {
    const p = parseWorkArgs(base);
    expect(p.ok).toBe(true);
    if (p.ok) expect(p.args.maxTurns).toBe(12);
  });
  it("少一个上限 ⇒ 那条错误点名【缺的是哪一个】，而不是泛泛一句缺参数", () => {
    const p = parseWorkArgs(
      base.filter((x) => x !== "--task-limit-cents" && x !== "500"),
    );
    expect(!p.ok && p.error).toContain("--task-limit-cents");
  });
  it("--max-turns 0 红（正整数），而不是静默变成「跑 0 轮」", () => {
    const p = parseWorkArgs([...base, "--max-turns", "0"]);
    expect(!p.ok && p.error).toContain("--max-turns");
  });
  it("--task-limit-cents 12.5 红（§6.1 禁浮点金额）", () => {
    const p = parseWorkArgs([
      ...base.slice(0, 6),
      "--task-limit-cents",
      "12.5",
    ]);
    expect(p.ok).toBe(false);
  });
  it("写了 --max-budget-usd 但【忘填值】时报的是缺参数，不是「必须是正数，实到 0」", () => {
    // Number("") === 0：那一发会把人指到自己【没写错】的那个数字上去。
    const p = parseWorkArgs([
      "--db",
      "d.db",
      "--task",
      "t1",
      "--max-budget-usd",
      "--task-limit-cents",
      "500",
    ]);
    expect(p.ok).toBe(false);
    if (!p.ok) {
      expect(p.error).toContain("--max-budget-usd");
      expect(p.error).not.toContain("实到 0");
    }
  });
  it("不认识的参数红，而不是被忽略", () => {
    const p = parseWorkArgs([...base, "--max-turn", "3"]);
    // 少打一个 s 的那种拼错：如果当成未知参数放行，她的 --max-turns 3 等于没写，
    // 默认 12 轮照跑，而她会以为上限是 3。
    expect(p.ok).toBe(false);
  });
});

describe("--clock：CLI 那条腿的时钟缝", () => {
  /**
   * 注入值一律取 `NOW + 偏移`，【不取 NOW】：夹具建任务时把 created_at/updated_at
   * 写成 NOW，如果注入值也是 NOW，「用了注入的钟」与「根本没接上钟、只是恰好
   * 读到别的列」两种库状态读出来一模一样（round439 那条等价变异：夹具给那列的
   * 值 == 代码里的常量 ⇒ 剪这根线不可判）。两个偏移也互不相同，好让 work 腿
   * 与 decide 腿各写各的数。
   */
  const INJ_WORK = NOW + 7_200_000;
  const INJ_DECIDE = NOW + 9_300_000;

  it("parseWorkArgs 认 --clock，解析出来的是一个能反复取的函数", () => {
    const p = parseWorkArgs([
      "--db",
      "d.db",
      "--task",
      "t1",
      "--max-budget-usd",
      "0.5",
      "--task-limit-cents",
      "500",
      "--clock",
      String(INJ_WORK),
    ]);
    expect(p.ok).toBe(true);
    if (p.ok) {
      // 函数而不是数：advance 每一轮都要现取一次，写死一个数等于让整条链
      // 所有轮次共用同一毫秒（那正好是这一发要测的「同源」，但它该是【选出来的】
      // 结论，不是解析器把钟压成常量的副作用）。
      expect(p.args.nowMs?.()).toBe(INJ_WORK);
      expect(p.args.nowMs?.()).toBe(INJ_WORK);
    }
  });
  it("不写 --clock ⇒ nowMs 是 undefined，不是 0 也不是某个默认钟", () => {
    const p = parseWorkArgs([
      "--db",
      "d.db",
      "--task",
      "t1",
      "--max-budget-usd",
      "0.5",
      "--task-limit-cents",
      "500",
    ]);
    expect(p.ok).toBe(true);
    // 这一条是第一发第二条腿的【绝对值】：只断「注入了等于 X」而不同时断
    // 「没注入就是没有」，那么「解析器恒返回一个常量函数」这种实现也能全绿。
    if (p.ok) expect(p.args.nowMs).toBeUndefined();
  });
  it("--clock abc 红，而且那句话点名 --clock 并把实到的值回显出来", () => {
    const p = parseWorkArgs([
      "--db",
      "d.db",
      "--task",
      "t1",
      "--max-budget-usd",
      "0.5",
      "--task-limit-cents",
      "500",
      "--clock",
      "abc",
    ]);
    expect(p.ok).toBe(false);
    if (!p.ok) {
      expect(p.error).toContain("--clock");
      // 「实到」是【格式】那一支独有的措辞（缺值那支说的是「不能静默退回墙钟」）。
      // 不回显实到值的话，两处报错在人眼里是同一句话，而她的输入明明不同。
      expect(p.error).toContain("实到");
    }
  });
  it("--clock 12.5 红（毫秒是整数，§6.1 禁浮点金额同一族）", () => {
    const p = parseWorkArgs([
      "--db",
      "d.db",
      "--task",
      "t1",
      "--max-budget-usd",
      "0.5",
      "--task-limit-cents",
      "500",
      "--clock",
      "12.5",
    ]);
    expect(p.ok).toBe(false);
    if (!p.ok) {
      expect(p.error).toContain("--clock");
      // 必须有【独有措辞】：只断「含 --clock」时，落地前那一版（解析器根本不认
      // --clock，报「work 不认识参数 --clock」）也照样绿 —— 这一发在红探针那次
      // 就是绿的，理由正是这个。文案判据要断这一支独有的那半句。
      expect(p.error).toContain("实到");
    }
  });
  it("写了 --clock 但值落在别的 flag 上 ⇒ 缺值红，【不是】静默用墙钟", () => {
    // 与 --max-turns 那一发【相反】的口径，理由是这条不同：--max-turns 缺值
    // 退回默认 12，而默认值与「压根没写」语义相同；--clock 缺值退回墙钟，
    // 后果是这一发【看起来】是确定性的（她以为钉住了时间）而每次跑都不一样。
    // 静默退回恰是这个参数唯一要防的失效，所以这里必须报错而不是沿用默认口径。
    const p = parseWorkArgs([
      "--db",
      "d.db",
      "--task",
      "t1",
      "--max-budget-usd",
      "0.5",
      "--task-limit-cents",
      "500",
      "--clock",
      "--max-turns",
      "3",
    ]);
    expect(p.ok).toBe(false);
    if (!p.ok) {
      expect(p.error).toContain("--clock");
      // 点名【哪一支】红：缺值与格式错得说不同的话。只断「含 --clock」时，
      // 删掉缺值分支也照样红（Number(undefined)=NaN 会落到格式那句「实到 undefined」），
      // 这一发就替那根线代打了 —— round439 那条「一臂红了但归因不可用」的同类。
      expect(p.error).toContain("不能静默退回墙钟");
    }
  });
  it("parseDecideArgs 的 --clock 缺值也红，并且说的是同一句不静默退回", () => {
    // 缺值守卫在两个解析器里写了两遍 ⇒ 各要一发。少了这发，删掉 decide 那份
    // 守卫后 decide 只剩格式校验兜底（NaN），没有任何断言摸过那一格。
    const p = parseDecideArgs([
      "--db",
      "d.db",
      "--task",
      "t1",
      "--button",
      "approve",
      "--clock",
    ]);
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.error).toContain("不能静默退回墙钟");
  });
  it("parseDecideArgs 也认 --clock（人敲的两条命令同一颗缝）", () => {
    const p = parseDecideArgs([
      "--db",
      "d.db",
      "--task",
      "t1",
      "--button",
      "approve",
      "--clock",
      String(INJ_DECIDE),
    ]);
    expect(p.ok).toBe(true);
    if (p.ok) expect(p.args.nowMs?.()).toBe(INJ_DECIDE);
  });
  it("parseDecideArgs 不写 --clock ⇒ nowMs 是 undefined", () => {
    // work 侧有这条绝对值腿，decide 侧也要有：两个解析器是两段代码，缺值口径
    // 各写各的，只在一边断「没写就没有」等于另一边可以随便塞默认钟。
    const p = parseDecideArgs([
      "--db",
      "d.db",
      "--task",
      "t1",
      "--button",
      "approve",
    ]);
    expect(p.ok).toBe(true);
    if (p.ok) expect(p.args.nowMs).toBeUndefined();
  });
  it("parseDecideArgs 的 --clock abc 也红，并且报的是格式那一支", () => {
    // 校验也是两段代码。decide 腿的 CLI 层只量了 work 的非整数退出码，
    // 这边不留一发的话，删掉 decide 的整数校验没有任何一发会红。
    // 措辞判据同上一条：断「含 --clock」会被「不认识参数 --clock」替打。
    const p = parseDecideArgs([
      "--db",
      "d.db",
      "--task",
      "t1",
      "--button",
      "approve",
      "--clock",
      "abc",
    ]);
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.error).toContain("实到");
  });
});

describe("--clock 真把落库时刻钉住：三条腿各量一条", () => {
  const INJ_WORK = NOW + 7_200_000;
  const INJ_DECIDE = NOW + 9_300_000;

  it("章程腿：harness_calls.created_at == 注入值", async () => {
    const w = await world({});
    expect(await cli(w, workArgv(w, ["--clock", String(INJ_WORK)]))).toBe(0);
    const rows = w.db.prepare("SELECT * FROM harness_calls").all();
    expect(rows.length).toBe(1);
    // 绝对值断言，不是「两次跑相等」：0==0 / NOW==NOW 都挡不住「钟没接上」。
    expect(Number(rows[0]?.["created_at"])).toBe(INJ_WORK);
  });

  it("advance 腿：CLI 没把自己解析出的钟传给 advance 时，这一行还是墙钟", async () => {
    // CHARTER_APPROVED 上 advance 真起一轮（假 CLI 的 handoff→tech 查不到人，
    // 那一轮以「不动状态」收场），但 recordTurn 照样落一行 —— 量的是那一行。
    const w = await world({ status: "CHARTER_APPROVED" });
    expect(await cli(w, workArgv(w, ["--clock", String(INJ_WORK)]))).toBe(0);
    const rows = w.db.prepare("SELECT * FROM harness_calls").all();
    expect(rows.length).toBe(1);
    expect(Number(rows[0]?.["created_at"])).toBe(INJ_WORK);
  });

  it("decide 腿：一次点击写的【四处】时刻同源（卡 / 两条审计 / 任务行）", async () => {
    const w = await world({});
    expect(await cli(w, workArgv(w))).toBe(0);
    expect(
      await cli(
        w,
        decideArgv(w, ["--button", "approve", "--clock", String(INJ_DECIDE)]),
      ),
    ).toBe(0);
    // 逐处点名而不是只读一处：approveCard 拿一个 now 喂四处写（CLAIM_CARD_SQL 的
    // decided_at、决策事件、state_change 事件、WRITE_EDGE_SQL 的 updated_at），
    // 只钉其中一处时「四处里有三处仍走 Date.now()」这种实现照样绿。
    expect(
      Number(
        w.db.prepare("SELECT decided_at AS c FROM approvals").get()?.["c"],
      ),
    ).toBe(INJ_DECIDE);
    const evs = w.db
      .prepare("SELECT action, actor_type, created_at FROM events ORDER BY id")
      .all();
    // 按【action + actor】筛，不是只按 action：卡片那条（ApprovalRequired）与点击那条
    // （ApprovalDecided）在库里【共用 action='approval'】（§22.1 那个枚举不开第 11 个值），
    // 只按 action 筛会数到 2 条 —— 而其中卡片那条的时间是【章程腿】的，与本次注入无关。
    const decided = evs.filter(
      (r) =>
        String(r["action"]) === KIND_TO_ACTION.ApprovalDecided &&
        String(r["actor_type"]) === "human",
    );
    expect(decided.length).toBe(1);
    expect(Number(decided[0]?.["created_at"])).toBe(INJ_DECIDE);
    const sc = evs.filter((r) => String(r["action"]) === "state_change");
    expect(sc.length).toBe(1);
    expect(Number(sc[0]?.["created_at"])).toBe(INJ_DECIDE);
    expect(Number(task(w)["updated_at"])).toBe(INJ_DECIDE);
  });

  it("--clock 写非整数 ⇒ 退出 2，而且那句说的是【整数】，不是「不认识参数」", async () => {
    // 参数确实存在、只是值写错 —— 报「不认识参数 --clock」会把人引去查拼写，
    // 而拼写没错。判据取那句话的措辞，正是为了区分这两支（落地前这一发红在
    // 「不认识参数」那半，落地后红=不存在；两支都得能被读出来）。
    const w = await world({});
    const code = await cli(w, workArgv(w, ["--clock", "abc"]));
    expect(code).toBe(2);
    expect(w.err).toContain("--clock");
    expect(w.err).toContain("整数");
    expect(w.err).not.toContain("不认识参数");
  });

  it("不写 --clock 时吃的仍是墙钟：留痕时刻落在本次跑动的窗口内", async () => {
    // 反向守卫：注入缝不能把默认支一起换掉。上界取 Date.now()+1s 而不是恒真式，
    // 因为「默认支误接了某个常量钟」恰是这一族最贵的失效（所有行同一毫秒）。
    const before = Date.now();
    const w = await world({});
    expect(await cli(w, workArgv(w))).toBe(0);
    const at = Number(
      w.db.prepare("SELECT created_at AS c FROM harness_calls").get()?.["c"],
    );
    expect(at).toBeGreaterThanOrEqual(before);
    expect(at).toBeLessThanOrEqual(Date.now() + 1_000);
  });

  it("不写 --clock 的 decide 也照旧吃墙钟：两处默认支都得留着", async () => {
    // 上一发只量了 work 那条腿的默认支。decide 的默认支是另一处代码
    //（`(a.nowMs ?? Date.now)()` 写第二遍），删掉 `?? Date.now` 会让未注入时
    // decided_at 变成 undefined —— 没有这一发就没有任何断言摸过那一格。
    const before = Date.now();
    const w = await world({});
    expect(await cli(w, workArgv(w))).toBe(0);
    expect(await cli(w, decideArgv(w, ["--button", "approve"]))).toBe(0);
    const at = Number(
      w.db.prepare("SELECT decided_at AS c FROM approvals").get()?.["c"],
    );
    expect(at).toBeGreaterThanOrEqual(before);
    expect(at).toBeLessThanOrEqual(Date.now() + 1_000);
  });
});

describe("parseDecideArgs：三颗按钮的取值与那句必填的理由", () => {
  const base = ["--db", "d.db", "--task", "t1"];
  it("--button 拼错一个字母红，而不是把「undefined」写进卡片状态列", () => {
    const p = parseDecideArgs([...base, "--button", "aproved"]);
    expect(!p.ok && p.error).toContain("approve");
  });
  it("reject_with_comment 不带 --note 红，而且退出码那一支是【参数错】", () => {
    const p = parseDecideArgs([...base, "--button", "reject_with_comment"]);
    expect(!p.ok && p.error).toContain("--note");
  });
  it("approve 不需要 --note", () => {
    expect(parseDecideArgs([...base, "--button", "approve"]).ok).toBe(true);
  });
  it("--note 空串 ≠ 有理由（Number('')===0 那一族的另一面）", () => {
    const p = parseDecideArgs([
      ...base,
      "--button",
      "reject_with_comment",
      "--note",
      "",
    ]);
    expect(p.ok).toBe(false);
  });
});

describe("入口的分发与退出码", () => {
  it("--help 走 stdout 而退出 0（脚本里 `hub work --help` 不该被判成失败）", async () => {
    const w = await world({});
    const code = await cli(w, ["--help"]);
    expect(code).toBe(0);
    expect(w.out).toContain("pnpm hub:engine work");
    expect(w.out).toContain("pnpm hub:engine decide");
    expect(w.err).toBe("");
  });
  it("什么都没敲 ⇒ 用法在 stderr 且退出 2（打错了，不是在问）", async () => {
    const w = await world({});
    expect(await cli(w, [])).toBe(2);
    expect(w.err).toContain("pnpm hub:engine work");
    expect(w.out).toBe("");
  });
  it("未知子命令退出 2，并把【有哪两条】打出来", async () => {
    const w = await world({});
    expect(await cli(w, ["run", "--db", "x"])).toBe(2);
    expect(w.err).toContain("没有 [run]");
  });
  it("库文件不存在 ⇒ 2 且说的是【这个文件不存在】，不是 SQLite 那句原话", async () => {
    const w = await world({});
    const code = await cli(w, [
      "work",
      "--db",
      TMP + "/nope-" + process.pid + ".db",
      "--task",
      "t1",
      "--max-budget-usd",
      "1",
      "--task-limit-cents",
      "100",
    ]);
    expect(code).toBe(2);
    expect(w.err).toContain("数据库文件不存在");
  });
  it("守卫抛出来的那句话进 stderr 而【不是一段 stack】，码 1", async () => {
    // 造一次真抛：库里把 tasks 表改名，dispatch 的 loadTask 会撞 SQL 错。
    const w = await world({ status: "IN_PROGRESS" });
    w.db.exec("ALTER TABLE tasks RENAME TO tasks_gone");
    const code = await cli(w, workArgv(w));
    expect(code).toBe(1);
    expect(w.err).toContain("执行失败：");
    expect(w.err).not.toContain("    at ");
  });
});

describe("hub work 停在章程那一格：起草 + 建卡 + 把下一步打成一条能照抄的命令", () => {
  it("CHARTER_PENDING ⇒ 起一轮起草、建出一张 charter 卡、任务【原地不动】、退出 0", async () => {
    const w = await world({});
    const code = await cli(w, workArgv(w));
    expect(code).toBe(0);
    expect(String(task(w)["status"])).toBe("CHARTER_PENDING");
    const cards = w.db.prepare("SELECT * FROM approvals").all();
    expect(cards.length).toBe(1);
    expect(cards[0]?.["approval_type"]).toBe("charter");
    // 真的花了钱（假 CLI 报 0.042 美元 = 4 美分），而且落在了 tasks.consumed_cents 上
    expect(Number(task(w)["consumed_cents"])).toBe(4);
    expect(w.out).toContain("pnpm hub:engine decide");
  });

  it("提示句里那条命令【照抄就能跑】：库路径、任务、卡片 id、按钮四样都在", async () => {
    const w = await world({});
    await cli(w, workArgv(w));
    const id = String(
      w.db.prepare("SELECT id FROM approvals").get()?.["id"] ?? "",
    );
    expect(id.length).toBeGreaterThan(10);
    // 这不只是「文案里有个 id」：下面真的拿这一行去跑 decide。
    // 找行用的是【带 pnpm 前缀的完整形态】：少了前缀那一串不是人能照抄的命令
    // （hub 只是脚本名，系统里没有 hub 这个可执行名，见 test/arch/cmd-name-runnable.ts）。
    const line =
      w.out.split("\n").find((l) => l.includes("pnpm hub:engine decide")) ?? "";
    expect(line).toContain(w.dbPath);
    expect(line).toContain(id);
    expect(line).toContain("--button approve");
  });

  it("再敲一次 hub work【不重烧一次起草】，而且仍然退出 0", async () => {
    const w = await world({});
    await cli(w, workArgv(w));
    const calls = Number(
      w.db.prepare("SELECT count(*) AS c FROM harness_calls").get()?.["c"],
    );
    // 这一发原来只比「第二次不比第一次多」，而第一条腿从没被断过值：CLI 章程那一格
    // 当时压根不写 harness_calls，于是 calls 恒为 0，「0 == 0」在「一次都没留痕」与
    // 「留痕一次且没重烧」两种库上读出来一模一样。接线之后先把它钉成 1。
    expect(calls).toBe(1);
    w.out = "";
    const code = await cli(w, workArgv(w));
    expect(code).toBe(0);
    expect(
      Number(w.db.prepare("SELECT count(*) AS c FROM approvals").get()?.["c"]),
    ).toBe(1);
    // 执行日志没有第二条：唯一索引挡得住第二张卡，挡不住第二次烧钱，这一条钉的是后者
    expect(
      Number(
        w.db.prepare("SELECT count(*) AS c FROM harness_calls").get()?.["c"],
      ),
    ).toBe(calls);
    expect(w.out).toContain("已经有一张待批的章程卡");
  });

  it("起草那一轮真的在 harness_calls 里留了一行（§12.7 第 4 层，CLI 路线）", async () => {
    const w = await world({});
    expect(await cli(w, workArgv(w))).toBe(0);
    const rows = w.db.prepare("SELECT * FROM harness_calls").all();
    expect(rows.length).toBe(1);
    const r = rows[0] as Row;
    expect(String(r["task_id"])).toBe("t1");
    // role / 钱各占一发（见下面两发）：同一条 test 里混几格时，几根断线的变异会死在
    // 同一个用例名下，归因表就读不出哪根线承哪格重（round438 那条「逐发读归因表」）。
    expect(Number(r["exit_code"])).toBe(0);
    // session_id 这一格是【已登记的形状决定的 null】：CharterResult 不带 sessionId
    // （起草是一次性的，不 resume），泵那一侧同一口径、同一条登记。钉成 null 是为了
    // 让「将来有人顺手往这里塞了一个别的会话」变红，而不是假装它有值。
    expect(r["session_id"]).toBeNull();
    // 留痕写不写得进去，人必须在终端上看得见。⚠ 成功侧【不加行】：advance 那条腿
    // 一直是「只有没记上才说话」（work.ts 里 onTurn 那句 ⚠），章程这条跟它同一口径。
    expect(w.out).toContain("章程提案已进 CEO 收件箱");
    expect(w.out).not.toContain("执行日志没写进去");
  });

  it("留痕的 agent_role 跟着任务的 assigned_role 走（不是抄 CHARTER_DRAFT_ROLE 那个常量）", async () => {
    // assigned_role 故意写成 'ceo'（组织图 v1 上有这一格，起草不会被 org_blocked）：
    // 任务用默认的 'intake' 时它与 CHARTER_DRAFT_ROLE 长得一样，「抄常量」这种实现
    // 照样绿 —— 换一个图上存在的别的角色，抄错才看得见。
    const w = await world({ assignedRole: "ceo" });
    expect(await cli(w, workArgv(w))).toBe(0);
    const rows = w.db.prepare("SELECT agent_role FROM harness_calls").all();
    expect(rows.length).toBe(1);
    expect(String(rows[0]?.["agent_role"])).toBe("ceo");
  });

  it("留痕那一行的 cost_cents 与任务同源：假 CLI 报 0.042 美元 = 4 美分", async () => {
    // 钱单独一问：dispatch 那一族把「花了多少」记进两条地方（harness_calls 与
    // tasks.consumed_cents），起草这条腿也应当同一把尺。两处不一致就是同一个数在
    // 两张表上给两个答案 —— 所以这一发同时读这两处，而不是只钉一个数字。
    const w = await world({ assignedRole: "ceo" });
    expect(await cli(w, workArgv(w))).toBe(0);
    const rows = w.db.prepare("SELECT * FROM harness_calls").all();
    expect(rows.length).toBe(1);
    const cost = Number(rows[0]?.["cost_cents"]);
    expect(cost).toBe(4);
    expect(
      Number(
        w.db
          .prepare("SELECT consumed_cents AS c FROM tasks WHERE id = 't1'")
          .get()?.["c"],
      ),
    ).toBe(cost);
  });

  it("起草失败那一轮【照样留痕】且 exit_code=1：留痕不跟着钱走（0043 那条口径）", async () => {
    const w = await world({});
    process.env["FAKE_CLAUDE_MODE"] = "nonzero";
    try {
      // 假 CLI 在 is_error 那一条里照样报账单（4 美分），charter 那一格回 no_draft ⇒ CLI 退出 1。
      expect(await cli(w, workArgv(w))).toBe(1);
    } finally {
      delete process.env["FAKE_CLAUDE_MODE"];
    }
    const rows = w.db.prepare("SELECT * FROM harness_calls").all();
    expect(rows.length).toBe(1);
    expect(Number(rows[0]?.["cost_cents"])).toBe(4);
    expect(Number(rows[0]?.["exit_code"])).toBe(1);
    // 记上了就不该出现那句告警（成功侧静默与 advance 同口径，见上一发的注释）。
    expect(w.out).not.toContain("执行日志没写进去");
  });

  it("assigned_role 是空串 ⇒ 留痕的 role 记 intake，不是空串（空 role = 归进不存在的桶）", async () => {
    // 空 role 不报错，只在事后按角色统计花费时静默错一格。起草那一轮真跑的是
    // CHARTER_DRAFT_ROLE（intake，组织图 v1 上有它），日志说「这一轮没有角色」就是记录造假。
    const w = await world({ assignedRole: "" });
    expect(await cli(w, workArgv(w))).toBe(0);
    const rows = w.db.prepare("SELECT * FROM harness_calls").all();
    expect(rows.length).toBe(1);
    expect(String(rows[0]?.["agent_role"])).toBe("intake");
  });

  it("执行日志写不进去时 CLI 要说出来，而不是静默少一行", async () => {
    const w = await world({});
    // 把 harness_calls 这张表挪走：recordTurn 那一发必然抛，但它不该带走整条命令。
    w.db.exec("DROP TABLE harness_calls");
    const code = await cli(w, workArgv(w));
    expect(code).toBe(0);
    // 卡照样建出来了（留痕失败不该让起草这件事变成没发生）。
    expect(
      Number(w.db.prepare("SELECT count(*) AS c FROM approvals").get()?.["c"]),
    ).toBe(1);
    expect(w.out).toContain("执行日志没写进去");
  });

  it("任务不存在 ⇒ 2，并且【不建库不建任务】", async () => {
    const w = await world({});
    const code = await cli(w, workArgv(w, ["--task", "ghost"]));
    expect(code).toBe(2);
    expect(w.err).toContain("任务不存在");
    expect(w.db.prepare("SELECT count(*) AS c FROM tasks").get()?.["c"]).toBe(
      1,
    );
  });
});

describe("hub decide：收件箱里那一次点击真的把任务推走", () => {
  it("单张待批卡 ⇒ 不填 --card 也办得对，任务 CHARTER_PENDING → CHARTER_APPROVED", async () => {
    const w = await world({});
    await cli(w, workArgv(w));
    w.out = "";
    const code = await cli(w, decideArgv(w, ["--button", "approve"]));
    expect(code).toBe(0);
    expect(String(task(w)["status"])).toBe("CHARTER_APPROVED");
    expect(w.db.prepare("SELECT status FROM approvals").get()?.["status"]).toBe(
      "approved",
    );
    expect(w.out).toContain("CHARTER_PENDING → CHARTER_APPROVED");
  });

  it("负责角色【不被那颗按钮顺手改掉】（current_node 与 assigned_role 原值回填）", async () => {
    const w = await world({});
    await cli(w, workArgv(w));
    await cli(w, decideArgv(w, ["--button", "approve"]));
    expect(String(task(w)["assigned_role"])).toBe("intake");
    expect(String(task(w)["current_node"])).toBe("intake");
    // 人的一格不烧 token：钱是起草那一轮的花费，批准不叠加
    expect(Number(task(w)["consumed_cents"])).toBe(4);
  });

  it("决策与状态边【同一事务】：审计里两条都在，都是 human/ceo", async () => {
    const w = await world({});
    await cli(w, workArgv(w));
    await cli(w, decideArgv(w, ["--button", "approve"]));
    const rows = w.db
      .prepare(
        "SELECT action, actor_type, actor_id, target, payload FROM events ORDER BY id",
      )
      .all();
    /**
     * 按【署名 + target】筛，【不是】按 payload.kind —— 而我一开始写的是后者，
     * 于是这一发数出「0 条决策审计」而其实库里有一条好好的决策。原因值得记下来：
     * 「建了一张卡」与「点了这张卡」在库里【共用 action='approval'】（§22.1 那个枚举
     * 不开第 11 个值），而决策那条的 payload 是 {approvalId, resume} —— 【没有 kind】。
     * bus.ts 注释里那句「它在库里的身份靠 payload.kind」说的只是 ApprovalTokenRedeemed
     * 那一条【写进事件形状里】的 kind，不是所有共用 'approval' 的行都带 kind。
     * applyDecision（http 那条路）落的 payload 同样不带 kind，所以这不是引擎路线
     * 少写了一格：是【库里今天没有「这条 approval 是请求还是决策」这个事实的机器可读列】。
     * 能区分两者的只有 actor（system/hub vs human/ceo）与 target。这一发因此断这两样，
     * 而那个缺失本身登记在 0041（读侧「按 payload.kind 分辨」的写法会静默数到 0）。
     */
    const decided = rows.filter(
      (r) =>
        String(r["action"]) === "approval" &&
        String(r["actor_type"]) === "human",
    );
    expect(decided.length).toBe(1);
    expect(String(decided[0]?.["actor_id"])).toBe("ceo");
    // 卡片那条【还在】，而且 target 指向同一张卡：一次点击挂在正确的卡片上
    const asked = rows.filter(
      (r) =>
        String(r["action"]) === "approval" &&
        String(r["actor_type"]) === "system",
    );
    expect(asked.length).toBe(1);
    expect(String(asked[0]?.["target"])).toBe(
      String(w.db.prepare("SELECT id FROM approvals").get()?.["id"]),
    );
    expect(String(decided[0]?.["target"])).toBe(String(asked[0]?.["target"]));
    // 决策那句理由落在 state_snapshot 而不是 payload（applyDecision 同一条边界）
    const snap = JSON.parse(String(decided[0]?.["payload"])) as Record<
      string,
      unknown
    >;
    expect(snap["resume"]).toBe("approve");

    const moved = rows.filter((r) => String(r["action"]) === "state_change");
    expect(moved.length).toBe(1);
    expect(String(moved[0]?.["actor_type"])).toBe("human");
    // 人推的那一步署人名而不是 agent：§12.7 第 2 层问的就是「这一步是谁推的」
    expect(String(moved[0]?.["actor_id"])).toBe("ceo");
  });

  it("【没有待批卡片】时红在 2，并说清下一步该干嘛（不是让人去排查这个进程）", async () => {
    const w = await world({ status: "CHARTER_PENDING" });
    const code = await cli(w, decideArgv(w, ["--button", "approve"]));
    expect(code).toBe(2);
    expect(w.err).toContain("没有待批的卡片");
    expect(w.err).toContain("pnpm hub:engine work");
  });

  it("两张待批卡 ⇒ 【不替 CEO 猜】办哪一张，把 id 列出来让她指", async () => {
    const w = await world({ withCard: true });
    await cli(w, workArgv(w));
    expect(
      w.db
        .prepare("SELECT count(*) AS c FROM approvals WHERE status = 'pending'")
        .get()?.["c"],
    ).toBe(2);
    w.err = "";
    const code = await cli(w, decideArgv(w, ["--button", "approve"]));
    expect(code).toBe(2);
    expect(w.err).toContain("不能替你猜");
    // 一张都没被办掉：猜错的代价是一次【不可逆的】批准
    expect(
      w.db
        .prepare("SELECT count(*) AS c FROM approvals WHERE status = 'pending'")
        .get()?.["c"],
    ).toBe(2);
  });

  it("--card 指着一条不相干的 id ⇒ 红，并把【此刻该打的那几个 id】打出来", async () => {
    const w = await world({});
    await cli(w, workArgv(w));
    w.err = "";
    const code = await cli(
      w,
      decideArgv(w, ["--card", "not-a-card", "--button", "approve"]),
    );
    expect(code).toBe(2);
    expect(w.err).toContain("not-a-card");
    const real = String(w.db.prepare("SELECT id FROM approvals").get()?.["id"]);
    expect(w.err).toContain(real);
    expect(String(task(w)["status"])).toBe("CHARTER_PENDING");
  });

  it("批过之后再批一次 ⇒ already_decided，【零新审计】（append-only 里不能说「又决定了一次」）", async () => {
    const w = await world({});
    await cli(w, workArgv(w));
    await cli(w, decideArgv(w, ["--button", "approve"]));
    const before = Number(
      w.db.prepare("SELECT count(*) AS c FROM events").get()?.["c"],
    );
    w.out = "";
    const code = await cli(w, decideArgv(w, ["--button", "approve"]));
    expect(code).toBe(2);
    // 卡片此刻已经不是 pending，所以红在 CLI 那一层（列不出待批卡），
    // 而不是进到 approveCard 里去撞 already_decided —— 两支都不写，这一条断的是【不写】。
    expect(
      Number(w.db.prepare("SELECT count(*) AS c FROM events").get()?.["c"]),
    ).toBe(before);
    expect(String(task(w)["status"])).toBe("CHARTER_APPROVED");
  });

  it("defer_deep_review ⇒ 卡片 deferred 而【任务原地】，输出里明说没有出边", async () => {
    const w = await world({});
    await cli(w, workArgv(w));
    w.out = "";
    const code = await cli(w, decideArgv(w, ["--button", "defer_deep_review"]));
    expect(code).toBe(0);
    expect(w.db.prepare("SELECT status FROM approvals").get()?.["status"]).toBe(
      "deferred",
    );
    expect(String(task(w)["status"])).toBe("CHARTER_PENDING");
    expect(w.out).toContain("没有");
    // 「卡片记掉了而任务没动」是一次【成立】的点击，不是失败：重跑只会撞已决策
    expect(w.out).not.toContain("CHARTER_PENDING → ");
  });
});

describe("整条链：下发想法 → 起草 → 签署 → 任务动起来", () => {
  /**
   * 这一发是本文件存在的理由。
   *
   * 三个模块各自的测试全绿时，这条链【依然是断的】：dispatch 停在人席、
   * charter 建卡、approve 推状态，三处判定都对，而没有任何运行时路径把三者接起来
   * （HUMAN_EDGES 写完至今零生产调用方就是这一族的实证）。所以这里断的是
   * 【两次命令之后的库状态】，不猜中间任何一步。
   */
  it("两次 CLI 调用之后：任务在 CHARTER_APPROVED、卡片 approved、审计链完整", async () => {
    const w = await world({});
    expect(await cli(w, workArgv(w))).toBe(0);
    expect(String(task(w)["status"])).toBe("CHARTER_PENDING"); // 起草不推进状态
    expect(await cli(w, decideArgv(w, ["--button", "approve"]))).toBe(0);

    expect(String(task(w)["status"])).toBe("CHARTER_APPROVED");
    const cards = w.db.prepare("SELECT * FROM approvals").all();
    expect(cards.length).toBe(1);
    expect(cards[0]?.["status"]).toBe("approved");
    expect(cards[0]?.["approval_type"]).toBe("charter");

    const actions = w.db
      .prepare("SELECT action FROM events ORDER BY id")
      .all()
      .map((x) => String(x["action"]));
    // 数组里 'approval' 出现【两次】不是笔误：卡片那条（ApprovalRequired）与点击那条
    // （ApprovalDecided）共用同一个 action 值（§22.1 的枚举不开第 11 个值），
    // 所以这条断言能钉住的是【顺序 + 条数 + 没有多余的状态变化】，
    // 「哪条是请求、哪条是决策」由上面那发（按 actor / target 筛）钉。
    // 打头的 'harness_call' 是 O6 Step B（round312）的角色轮走 gateway 时
    // 每个出口必落的那行审计（harness/gateway.ts 的 finish —— 行 898 注释
    // 「每个出口都要落」，事件先于角色轮结果写库）。
    expect(actions).toEqual([
      "harness_call", // O6 接线：这一轮请求与授权的审计行
      KIND_TO_ACTION.RoleTurnReported, // 起草那一轮（钱与提案原文）
      KIND_TO_ACTION.ApprovalRequired, // 那张卡
      KIND_TO_ACTION.ApprovalDecided, // 那次点击
      "state_change", // CHARTER_PENDING → CHARTER_APPROVED
    ]);
    expect(actions.filter((x) => x === "approval").length).toBe(2);
    // 账：起草那一轮 4 美分，批准 0；budgets / budget_events / tasks 三处同一个数
    expect(Number(task(w)["consumed_cents"])).toBe(4);
    expect(
      Number(
        w.db.prepare("SELECT consumed_cents FROM budgets").get()?.[
          "consumed_cents"
        ],
      ),
    ).toBe(4);
    expect(
      w.db.prepare("SELECT count(*) AS c FROM budget_events").get()?.["c"],
    ).toBe(1);
  });
});

describe("用法文本本身（打错命令的人唯一会读的东西）", () => {
  it("WORK_USAGE 里嵌了 DECIDE_USAGE，两段都在", () => {
    expect(WORK_USAGE).toContain("pnpm hub:engine work");
    expect(WORK_USAGE).toContain("pnpm hub:engine decide");
    expect(DECIDE_USAGE).toContain("--button");
  });
  it("用法教的是【真跑得通的命令名】：hub 不是可执行名，只写 hub work 是假救兵", () => {
    // 判据取「不含裸形态」而不是「含 pnpm 形态」的补集：两者都要，缺一个就是
    // 半截 —— 只查含 pnpm 会漏掉同一句里另写了一遍裸形态的情况。
    expect(WORK_USAGE).not.toMatch(/(?<!pnpm )hub (work|decide)\b/u);
    expect(DECIDE_USAGE).not.toMatch(/(?<!pnpm )hub (work|decide)\b/u);
  });
  it("⭐ 【第一行】就是能照抄的用法：pinned 到行首而不是全文任意处", () => {
    // 上一发只保证全文某处出现 pnpm 形态 —— 我拿它验过一次变异【存活】：
    // 把首行的 pnpm 抹掉后，正文里另一句「不是再敲一次 pnpm hub:engine work」
    // 仍让 toContain 绿。人打错命令时读的是【第一行】，所以判据必须钉行首。
    expect(WORK_USAGE.split("\n")[0]).toMatch(/^用法：pnpm hub:engine work /u);
    expect(DECIDE_USAGE.split("\n")[0]).toMatch(
      /^用法：pnpm hub:engine decide /u,
    );
  });
  it("用法里明写着【本命令不建任务】这条边界，而不是只写在源码注释里", () => {
    expect(WORK_USAGE).toContain("不建任务");
  });
  it("DECIDE_USAGE 明说另两颗按钮推不动任务（不是让人点了才知道）", () => {
    expect(DECIDE_USAGE).toContain("只有 approve");
  });
  it("--clock 在 WORK_USAGE 的可选参数行里（解析器认而用法不教的参数等于不存在）", () => {
    // 判据不查「含 --clock」的字面（源码注释里写一句也能满足），查的是【方括号形态】
    // —— 人扫用法时读的就是那一串可选参数。
    // 只取 DECIDE_USAGE 拼进来【之前】那一段：WORK_USAGE 末尾并了 DECIDE_USAGE，
    // 整串去匹配时「work 那行删掉 --clock」会被 decide 那行替打（变异臂就是这么存活的）。
    const workOwn = WORK_USAGE.slice(0, WORK_USAGE.indexOf(DECIDE_USAGE));
    expect(workOwn).toMatch(/\[--clock <epoch 毫秒>\]/u);
  });
  it("--clock 也在 DECIDE_USAGE 的可选参数行里", () => {
    expect(DECIDE_USAGE).toMatch(/\[--clock <epoch 毫秒>\]/u);
  });
  it("用法明写「不写就是墙钟」：这条参数不能让人靠猜知道它会不会静默退回", () => {
    expect(WORK_USAGE).toContain("不写就是墙钟");
  });
});
