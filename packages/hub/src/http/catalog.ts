/** Catalog, plugin, global-search and asset HTTP routes. */
import {
  createRoleRequestSchema,
  HTTP_NOT_FOUND,
  HTTP_NOT_IMPLEMENTED,
  HTTP_UNPROCESSABLE,
  installPluginRequestSchema,
  updatePluginRequestSchema,
  updateRoleRequestSchema,
  uploadAssetRequestSchema,
} from "@opc/contracts";
import { getAsset, putAsset } from "../assets/service.js";
import {
  deletePlugin,
  installPlugin,
  listPlugins,
  type PluginServiceError,
  pluginServiceStatus,
  probePlugin,
  updatePlugin,
} from "../plugins/service.js";
import {
  createRole,
  deleteRole,
  listRoles,
  type RoleServiceError,
  roleServiceStatus,
  updateRole,
} from "../roles/service.js";
import { searchAll } from "../search/service.js";
import type { HubDeps, HubRequest, HubResponse } from "./app.js";
import type { EndpointRouter } from "./router.js";

function res(
  status: number,
  body: unknown,
  headers?: Readonly<Record<string, string>>,
): HubResponse {
  return { status, body, ...(headers === undefined ? {} : { headers }) };
}

function writerMissing(): HubResponse {
  return res(HTTP_NOT_IMPLEMENTED, {
    error:
      "本装配未接领域写入（HubDeps.domainWriter）。501 而不是 404：路由已注册，" +
      "但写队列尚未接入。",
  });
}

type ParsedJson =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false };

function parseJson(text: string): ParsedJson {
  if (text.trim() === "") return { ok: true, value: {} };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

function malformedJson(): HubResponse {
  return res(HTTP_UNPROCESSABLE, {
    error: "请求体不是合法 JSON。",
    code: "bad_body",
  });
}

function invalidBody(
  error: string,
  issues: readonly { path: PropertyKey[]; message: string }[] = [],
): HubResponse {
  return res(HTTP_UNPROCESSABLE, {
    error,
    code: "bad_body",
    issues: issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    })),
  });
}

function roleError(error: RoleServiceError): HubResponse {
  return res(roleServiceStatus(error.code), {
    error: error.reason,
    code: error.code,
  });
}

function pluginError(error: PluginServiceError): HubResponse {
  return res(pluginServiceStatus(error.code), {
    error: error.reason,
    code: error.code,
  });
}

function searchRoute(deps: HubDeps, req: HubRequest): HubResponse {
  const rawFaces = req.query["faces"];
  const faces =
    rawFaces === undefined
      ? undefined
      : rawFaces.split(",").map((face) => face.trim());
  const result = searchAll(deps.db, {
    q: req.query["q"],
    ...(faces === undefined ? {} : { faces }),
    ...(req.query["limit"] === undefined ? {} : { limit: req.query["limit"] }),
  });
  return result.ok
    ? res(200, { hits: result.hits })
    : res(HTTP_UNPROCESSABLE, { error: result.reason, code: result.code });
}

export function registerCatalogRoutes(router: EndpointRouter): void {
  router.add("GET /api/v1/roles", ({ deps }) =>
    res(200, { roles: listRoles(deps.db) }),
  );

  router.add("POST /api/v1/roles", async ({ deps, req }) => {
    const writer = deps.domainWriter;
    if (writer === undefined) return writerMissing();
    const body = parseJson(req.body);
    if (!body.ok) return malformedJson();
    const parsed = createRoleRequestSchema.safeParse(body.value);
    if (!parsed.success)
      return invalidBody("角色创建请求非法。", parsed.error.issues);
    const result = await createRole(writer, {
      req: parsed.data,
      nowMs: deps.now(),
    });
    return result.ok ? res(201, result) : roleError(result);
  });

  router.add("PATCH /api/v1/roles/:id", async ({ deps, req, params }) => {
    const writer = deps.domainWriter;
    if (writer === undefined) return writerMissing();
    const body = parseJson(req.body);
    if (!body.ok) return malformedJson();
    const parsed = updateRoleRequestSchema.safeParse(body.value);
    if (!parsed.success)
      return invalidBody("角色更新请求非法。", parsed.error.issues);
    const result = await updateRole(writer, {
      roleId: params.id ?? "",
      req: parsed.data,
      nowMs: deps.now(),
    });
    return result.ok ? res(200, result) : roleError(result);
  });

  router.add("DELETE /api/v1/roles/:id", async ({ deps, params }) => {
    const writer = deps.domainWriter;
    if (writer === undefined) return writerMissing();
    const result = await deleteRole(writer, {
      roleId: params.id ?? "",
      nowMs: deps.now(),
    });
    return result.ok ? res(200, result) : roleError(result);
  });

  router.add("GET /api/v1/plugins", ({ deps }) =>
    res(200, { plugins: listPlugins(deps.db) }),
  );

  router.add("POST /api/v1/plugins", async ({ deps, req }) => {
    const writer = deps.domainWriter;
    if (writer === undefined) return writerMissing();
    const body = parseJson(req.body);
    if (!body.ok) return malformedJson();
    const parsed = installPluginRequestSchema.safeParse(body.value);
    if (!parsed.success)
      return invalidBody("插件安装请求非法。", parsed.error.issues);
    const result = await installPlugin(writer, {
      req: parsed.data,
      nowMs: deps.now(),
    });
    return result.ok ? res(201, result) : pluginError(result);
  });

  router.add("PATCH /api/v1/plugins/:id", async ({ deps, req, params }) => {
    const writer = deps.domainWriter;
    if (writer === undefined) return writerMissing();
    const body = parseJson(req.body);
    if (!body.ok) return malformedJson();
    const parsed = updatePluginRequestSchema.safeParse(body.value);
    if (!parsed.success)
      return invalidBody("插件更新请求非法。", parsed.error.issues);
    const result = await updatePlugin(writer, {
      pluginId: params.id ?? "",
      req: parsed.data,
      nowMs: deps.now(),
    });
    return result.ok ? res(200, result) : pluginError(result);
  });

  router.add("DELETE /api/v1/plugins/:id", async ({ deps, params }) => {
    const writer = deps.domainWriter;
    if (writer === undefined) return writerMissing();
    const result = await deletePlugin(writer, {
      pluginId: params.id ?? "",
      nowMs: deps.now(),
    });
    return result.ok ? res(200, result) : pluginError(result);
  });

  router.add("POST /api/v1/plugins/:id/probe", async ({ deps, params }) => {
    const writer = deps.domainWriter;
    if (writer === undefined) return writerMissing();
    const result = await probePlugin(writer, {
      pluginId: params.id ?? "",
      nowMs: deps.now(),
    });
    return result.ok ? res(200, result) : pluginError(result);
  });

  router.add("GET /api/v1/search", ({ deps, req }) => searchRoute(deps, req));

  router.add("POST /api/v1/assets", async ({ deps, req }) => {
    const writer = deps.domainWriter;
    if (writer === undefined) return writerMissing();
    const body = parseJson(req.body);
    if (!body.ok) return malformedJson();
    const parsed = uploadAssetRequestSchema.safeParse(body.value);
    if (!parsed.success)
      return invalidBody("资产上传请求非法。", parsed.error.issues);
    const encoded = parsed.data.data_base64;
    // 形状用【线性】正则：字符集 + 至多两枚尾部 '='。旧写法 (?:[A-Za-z0-9+/]{4})*
    // 的量词组每 4 字符递归一层，实测 4,473,912 字符（≈3.2MB 原始）之上直接
    // RangeError: Maximum call stack size exceeded —— 传输层抬墙后它会把合法的大上传
    // 变成 500。「是不是规范 base64」由下面那次往返判定（逐字节，不递归）说了算，
    // 形状这一关只需把带空白/怪字符的挡在解码之前 —— 往返本身兜住其余一切。
    if (!/^[A-Za-z0-9+/]*={0,2}$/u.test(encoded)) {
      return invalidBody("data_base64 不是合法 base64。");
    }
    const data = Buffer.from(encoded, "base64");
    if (data.toString("base64") !== encoded)
      return invalidBody("data_base64 不是规范 base64。");
    const result = await putAsset(writer, {
      purpose: parsed.data.purpose,
      mime: parsed.data.mime,
      data,
      nowMs: deps.now(),
    });
    return result.ok
      ? res(201, result)
      : res(HTTP_UNPROCESSABLE, { error: result.reason, code: result.code });
  });

  router.add("GET /api/v1/assets/:id", ({ deps, params }) => {
    const asset = getAsset(deps.db, params.id ?? "");
    return asset === undefined
      ? res(HTTP_NOT_FOUND, { error: "资产不存在。", code: "asset_not_found" })
      : res(200, asset.data, {
          "content-type": deliveryContentType(asset.mime),
          "x-content-type-options": "nosniff",
          "cache-control": "private, max-age=31536000, immutable",
        });
  });
}

/**
 * 交付时的 content-type 由【服务器】点名：只有名单里的光栅图片按申报值发出，其余一律
 * application/octet-stream。
 *
 * 为什么必须在交付这一格而不是上传那一格加校验：库里那一列 mime 是有消费者的
 * （documents.ts 的 detectDocumentFormat 拿它判导入格式），在写入口收紧会把
 * 「能登记成文档的格式」一起削掉。这里只管对外那一句声明。
 *
 * 为什么【放行名单】而不是拦截 text/html：拦截名单对新类型默认放行，而
 * content-type 的可用值不是一个能枚举完的集合 —— 失效方向必须是「没登记就降级」。
 * 代价经核对为零：界面对资产 URL 的全部用法是 <img src>（group.js 的富文本贴图与
 * humanizer.ts 的 avatarUrl），没有任何一条路把非图片资产交给浏览器渲染；
 * 而 documents.ts 读的是库里那一列，不是这个响应头。
 *
 * nosniff 单独一味药不够，这一格要留着说明理由：它治的是【嗅探】——声明写对时才有得拦。
 * 修之前声明本身就是上传方写的 text/html，浏览器不必嗅探，它是【照着谎话渲染】的。
 * 两者各挡一半：改名挡「照声明渲染」，nosniff 挡「声明之外再猜一层」。
 */
const DELIVERABLE_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
]);

function deliveryContentType(mime: string): string {
  // 归一化两件事：剥掉参数段（charset=…）、转小写（content-type 值大小写不敏感）。
  // 不归一的后果是两个方向都会错：名单漏过 "TEXT/HTML"，又把合法的 "Image/PNG" 降级。
  const declared = (mime.split(";")[0] ?? "").trim().toLowerCase();
  return DELIVERABLE_IMAGE_MIMES.has(declared)
    ? declared
    : "application/octet-stream";
}
