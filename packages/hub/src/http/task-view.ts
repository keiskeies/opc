/**
 * 任务行的对外读法（列名单 + 视图闸门），从 `app.ts` 搬出来供两个门面共用（0117）。
 *
 * 为什么要搬而不是在新门面里再写一遍：这一族【本来就是】两个门面读同一张表 ——
 * legacy `GET /tasks/:id` 与 v1 `GET /api/v1/tasks/:id`。列名单决定「哪一列对外可见」，
 * 视图闸门决定「库与契约不一致时响不响」，这两件事各只该有一处定义。复制一份的
 * 失效方向本仓反复付过学费（0114 那条「三处先查后写只有一处测过」同形）：将来给
 * `tasks` 加一列，改了这边忘了那边，两个门面就对同一行给出不同形状，而且两边都 200。
 *
 * 参数从 `HubDeps` 换成 `DatabaseSync` 是为了断开运行期环：`app.ts` 经
 * `registrars.ts` 装配各注册器，注册器再回头 import `app.ts` 会在模块求值期成环。
 * 这里只需要一条读连接，拿 `DatabaseSync` 反而更贴切 —— 装配层的依赖不该混进读法里。
 */
import type { DatabaseSync } from "node:sqlite";
import { type TaskView, taskViewSchema } from "@opc/contracts";
import { legalTransitionsFrom, type TaskState } from "../graph/status.js";

/**
 * 对外可见的列。具名列而不是 SELECT *：表里【本来就躺着】state_snapshot 与
 * graph_checkpoint_id 这类内部字段，用 * 的话以后加一列就【自动】把它变成对外契约，
 * 而那时没人 review 过它。具名列 + taskViewSchema 的 .strict() 等于
 * 「加列必须同时改这两处」—— 一次会被 review 的改动，而不是一次静默的泄漏。
 *
 * （这一版最初写成 sql.replace("SELECT *", "SELECT …")，那是更糟的做法：
 * 它把「用的是 *」这件事从代码里擦掉，读的人以为写的是具名列，而调用点还写着 *。
 * 意图正确、手法是自我安慰，记在这里免得再来一次。）
 */
export const TASK_COLUMNS =
  "id, title, status, assigned_role, current_node, parent_id, " +
  "budget_cents, consumed_cents, created_at, updated_at";

/** 校验对外视图；不过则【抛】而不是丢行。 */
export function toTaskView(v: TaskView): TaskView {
  // 库里读出来的行过不了对外 schema，说明【库与契约不一致】（比如有人手工写了一行
  // status 为空串的任务，或某次迁移漏了一列）。两种处理都考虑过：
  //  - 静默跳过：列表少一条而总数不变，CEO 以为任务被删了；
  //  - 抛：整条 GET 变 500，一个坏行让【整个看板】不可用。
  // 选【抛】。理由是这条路径几乎只可能来自代码或迁移的缺陷，它需要被立刻看见；
  // 「看板少了任务 #37、刷新又好了」正是本仓最难查的那类失效，而 500 的报错里
  // 会直接带上是哪一行、哪个字段（handleRequest 把 message 原样带出）。
  // 真要做容错，正确形态是给那一行加 degraded 标记 + 照常返回原始值，
  // 那是 Task 3.4 回放视图的事，不是现在顺手塞在这里。
  const r = taskViewSchema.safeParse(v);
  if (!r.success) {
    throw new Error(
      "库里读出的任务行不符合对外契约（id=" +
        v.id +
        "）：" +
        r.error.issues
          .map((x) => x.path.join(".") + " " + x.message)
          .join("; ") +
        "。契约与库不一致时必须当场响，静默丢行会让「任务不见了」变成一次无从排查的报障。",
    );
  }
  // schema 只管到 status 是【非空字符串】—— 这是刻意的：contracts 不能 import hub
  // （§5.6.1 的边界，test/arch 有守卫），所以它手上没有那 15 个状态名。
  // 于是【状态名的对账只能发生在这里】，也就是唯一同时看得见两边的那一层。
  // 少了这一行的话，一行 status = "IN_PROGRES"（少一个 S）的脏数据会被
  // 【原样发到前端】，前端按状态名分支渲染，认不出来就整块不画 ——
  // 症状是「看板上这个任务不见了」，而 API 返回 200、日志干净。
  assertKnownStatus(v.status);
  return v;
}

/**
 * 状态名的对外闸门（Task 3.1 三层校验里第一层的对外形态）。
 *
 * 【不自己维护状态清单】—— 这一版最初在这里手抄了 15 个状态名，抄完就多了两处
 * 会漂移的地方：union 改了这里没改，后果是「对外接受一个状态名，写库时被
 * assertTaskTransition 拒」，一次跨越 API 层与状态机层的报错，最难查。
 * 现在唯一判据是 legalTransitionsFrom：它对未知状态抛错（用 Object.hasOwn，
 * 所以 "constructor" 这类原型键也过不了），对已知状态一定返回数组。
 */
export function assertKnownStatus(s: string): TaskState {
  try {
    legalTransitionsFrom(s as TaskState);
  } catch (e) {
    throw new Error(
      "非法的任务状态名 [" +
        s +
        "]，未被状态机接受。" +
        (e instanceof Error ? e.message : String(e)),
    );
  }
  return s as TaskState;
}

/** 按 WHERE / ORDER BY 片段读任务行，出参已过对外视图闸门。 */
export function readTasks(
  db: DatabaseSync,
  whereOrOrder: string,
  params: readonly unknown[],
): TaskView[] {
  const rows = db
    .prepare("SELECT " + TASK_COLUMNS + " FROM tasks " + whereOrOrder)
    .all(...(params as never[])) as Record<string, unknown>[];
  const out: TaskView[] = [];
  for (const r of rows) {
    out.push(
      toTaskView({
        id: String(r["id"]),
        title: String(r["title"]),
        status: String(r["status"]),
        assigned_role: String(r["assigned_role"]),
        current_node: String(r["current_node"]),
        parent_id: (r["parent_id"] as string | null) ?? null,
        budget_cents: (r["budget_cents"] as number | null) ?? null,
        consumed_cents: Number(r["consumed_cents"] ?? 0),
        created_at: Number(r["created_at"]),
        updated_at: Number(r["updated_at"]),
      }),
    );
  }
  return out;
}
