/**
 * `GET /api/v1/tasks/:id` —— 任务单条的 v1 读口（0117）。
 *
 * 为什么要有这一条：文档抽屉那一格「关联任务」要把 `documents.task_id` 显示成任务标题。
 * 工作台前端只走 `/api/v1` 前缀（dev 代理对该前缀【原样透传】），而任务读口一直只有
 * legacy 的 `GET /tasks/:id`（旧控制室 app.js 的 `api()` 拼 `/api` 前缀才够得着）。
 * 于是前端拿 `doc.task_id` 去 `state.backlog` 里找标题，而那是【另一个命名空间】
 * （backlog_items.id vs tasks.id），恒不命中 —— 症状见 0117。
 *
 * 出参形状与 legacy 那一门面【刻意不同】，差在错误而不是差在成功：
 *  · 成功同样回对外视图（`{ task }`，走 task-view.ts 那一份列名单与闸门）；
 *  · 失败用 v1 面统一的 `{ error, code }`，legacy 那边回的是英文裸 `{"error":"task not found"}`。
 * 把 legacy 的 body 搬过来会让这一发更「一致」却把 v1 的 code 约定抹掉，所以这里不搬。
 */
import { HTTP_NOT_FOUND } from "@opc/contracts";
import type { HubDeps, HubResponse } from "./app.js";
import type { EndpointRouter } from "./router.js";
import { readTasks } from "./task-view.js";

function res(status: number, body: unknown): HubResponse {
  return { status, body };
}

function taskNotFound(id: string): HubResponse {
  return res(HTTP_NOT_FOUND, {
    error: `任务 [${id}] 不存在。`,
    code: "task_not_found",
  });
}

function getTaskRoute(deps: HubDeps, id: string): HubResponse {
  const task = readTasks(deps.db, "WHERE id = ?", [id])[0];
  return task === undefined ? taskNotFound(id) : res(200, { task });
}

export function registerTaskRoutes(router: EndpointRouter): void {
  router.add("GET /api/v1/tasks/:id", ({ deps, params }) =>
    getTaskRoute(deps, params.id ?? ""),
  );
}
