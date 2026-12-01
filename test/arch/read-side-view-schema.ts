/**
 * 契约读侧（视图/响应）schema 的「校验落没落地」守卫（round422，0102）。
 *
 * 0100 守的是【请求侧】：一份声明在共享契约、以「唯一真源」身份从 barrel 重导出的
 * `*RequestSchema`/`*QuerySchema`，若 packages/hub/src 里【没有任何一处】真的
 * `.parse`/`.safeParse` 它，就是静默未强制的纸面输入校验器。0101 换到了【事件侧】：
 * 声明在 DomainEvent 联合里的 kind，若没有任何生产代码路径 `kind: "X"` 构造过它，
 * 就是一个只被消费方等待的纸面事件。
 *
 * 这一发是【读侧】——0100 的镜像：一份声明在共享契约、以「唯一真源」身份从 barrel
 * 重导出的【视图/响应】schema（`*ViewSchema` / `*ResponseSchema` / `*ItemSchema` /
 * `*FrameSchema` / `*DetailSchema`，今天 27 枚），如果 packages/hub/src 里【没有任何一处】
 * 真的 `.parse`/`.safeParse` 它，那么这条【输出】校验器就是一份静默未强制的纸面契约：
 * 它看着是「读出来的那行长什么样」的形状闸门，其实没有任何一条读路径拿它拦过库行。
 *
 * 本仓读侧的支配纪律恰恰是反过来立的：documents/meetings/groups/members/talent/rhythm
 * 那一族 service 读回一行就 `xViewSchema.safeParse(row)`，坏形状当场拒当合法视图
 * （「行形状坏」那句日志）。所以「一份重导出的视图 schema 却没在它的读路径上被拦过」
 * 是【这一族里缺的那一格】，不是常态。复跑收敛成少数几枚零直接应用（下面那份名单逐个给
 * 理由），其中 1 枚（`pluginToolViewSchema`）是【经由】已落地的 `pluginViewSchema` 传递
 * 强制的——它是 `pluginViewSchema` 的 `z.array(pluginToolViewSchema)` 成员，父过
 * `.safeParse` 那一刻它就一起过了。它不算真缺口，具名保留在名单里写清了这一层。
 *
 * ⚠ 这份文件头【不写死名单条数】：条数随「哪条读路径接上了闸」而动，写死的数字会在别人
 *   接线之后变成假主张。真实读数只在 ② 那一发的 `toEqual([...])` 里逐枚钉一次。
 *
 * 判据刻意只建模本仓真实的配平关系（别读成更强的东西）：
 *   · 取材面（要证伪的声明）＝ 契约 barrel `packages/contracts/src/index.ts` 里重导出的
 *     全部读侧视图/响应 schema 名（今天 27 枚；声明侧与 barrel 一一对应，
 *     没有「声明了却没重导出」的暗格）。
 *   · 消费者语料＝ packages/hub/src 全部源码（js/ts/tsx/mjs，不含 node_modules 与 dist）。
 *   · 应用判定＝ 该 schema 的【导出名】或某个本地别名在语料里出现过一次 `.parse(` /
 *     `.safeParse(`（0100 的别名线照搬）；【或者】它被【组合进】一个已落地的父 schema
 *     （`z.array(X)` 成员 / `X.extend(...)` 基类 / 某字段的 `: X` 类型引用）——
 *     因为父 schema 过一次 `.safeParse` 时，它嵌在里面那份子 schema 的定义也一起被过了，
 *     这正是 0100 别名线在【读侧】的对应格：只认导出名会把这种传递强制误判成未落地（假红）。
 *
 * 唯一需要具名保留的格（逐条写理由）见 `UNAPPLIED_READ_SIDE_ROSTER`。它是一条
 * 被点名的「读侧契约先行 / 传递强制」名单，不是垃圾桶：哪天某条读路径真去 `.safeParse`
 * 其中一枚了，守卫会自动把它当「已落地」放行，那一格就该从名单摘掉。
 */

/** 契约 barrel 的取材面（要证伪的「单一真源」重导出都在这份文件里）。 */
export const CONTRACT_BARREL = "packages/contracts/src/index.ts";

/** 契约声明侧取材根（读侧视图 schema 的 `export const …Schema` 都散在这份目录下）。 */
export const CONTRACT_SRC_ROOT = "packages/contracts/src";

/** 消费侧取材根：读路径（service / http 路由）都在 packages/hub/src 之下。 */
export const HUB_SRC_ROOT = "packages/hub/src";

/** 一条名单格：这个读侧 schema 今天在 hub/src 零直接应用，且这是【有理由的】。 */
export interface UnappliedEntry {
  /** 契约里重导出的读侧 schema 名，逐字形如 `assetViewSchema`。 */
  readonly schema: string;
  /** 为什么它零直接应用而不算缺口。空串 = 一格没理由的豁免，判据直接红。 */
  readonly reason: string;
}

export interface RosterFacts {
  /** 契约 barrel 里重导出的读侧视图/响应 schema 名集合。 */
  readonly declared: ReadonlySet<string>;
  /** 消费侧语料（hub/src 全部源码拼成一份大串）。 */
  readonly consumerCorpus: string;
  /** 契约声明侧语料（contracts/src 全部源码拼成一份大串）——传递强制判定要用。 */
  readonly contractCorpus: string;
  /** 具名保留名单。 */
  readonly roster: readonly UnappliedEntry[];
}

/** 剥掉行注释与块注释，保住字符串里的斜杠（复用 ui-caller-roster 的口径）。 */
export function stripComments(text: string): string {
  let out = "";
  let i = 0;
  let mode: "code" | "line" | "block" | "dq" | "sq" | "tpl" = "code";
  while (i < text.length) {
    const c = text[i] as string;
    const n = i + 1 < text.length ? text[i + 1] : "";
    if (mode === "code") {
      if (c === "/" && n === "/") {
        mode = "line";
        i += 2;
        continue;
      }
      if (c === "/" && n === "*") {
        mode = "block";
        i += 2;
        continue;
      }
      if (c === '"') mode = "dq";
      else if (c === "'") mode = "sq";
      else if (c === "`") mode = "tpl";
      out += c;
      i += 1;
      continue;
    }
    if (mode === "line") {
      if (c === "\n") {
        mode = "code";
        out += c;
      }
      i += 1;
      continue;
    }
    if (mode === "block") {
      if (c === "*" && n === "/") {
        mode = "code";
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }
    const close = mode === "dq" ? '"' : mode === "sq" ? "'" : "`";
    if (c === "\\") {
      out += c + n;
      i += 2;
      continue;
    }
    if (c === close) mode = "code";
    out += c;
    i += 1;
  }
  return out;
}

/**
 * 取材面提取：从 barrel 文本里采出重导出的读侧视图/响应 schema 名（去重）。
 * 只认 barrel 里的标识符——那是「单一真源」这一格的确切取材形状（0100 同格，
 * 只是把 `(?:Request|Query)` 换成读侧那族后缀）。
 */
export function collectDeclaredReadSideSchemas(
  barrelText: string,
): Set<string> {
  const out = new Set<string>();
  for (const m of stripComments(barrelText).matchAll(
    /\b([A-Za-z_$][\w$]*(?:View|Response|Item|Frame|Detail)Schema)\b/gu,
  )) {
    out.add(m[1] as string);
  }
  return out;
}

/** 一个 schema 的【全部本地别名】：`const A = Name;` 与 `import { Name as A }`（0100 照搬）。 */
export function collectSchemaAliases(
  name: string,
  consumerCorpus: string,
): ReadonlySet<string> {
  const aliases = new Set<string>([name]);
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  for (const m of consumerCorpus.matchAll(
    new RegExp(
      "const\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*" + escaped + "\\s*[;\\n]",
      "g",
    ),
  )) {
    aliases.add(m[1] as string);
  }
  for (const m of consumerCorpus.matchAll(
    new RegExp(
      "import\\s*\\{[^}]*\\b" + escaped + "\\s+as\\s+([A-Za-z_$][\\w$]*)",
      "g",
    ),
  )) {
    aliases.add(m[1] as string);
  }
  return aliases;
}

/** 直接应用线：导出名（或任一本地别名）在语料里出现过一次 `.parse(`/`.safeParse(`。 */
export function isSchemaDirectlyAppliedIn(
  name: string,
  consumerCorpus: string,
): boolean {
  for (const alias of collectSchemaAliases(name, consumerCorpus)) {
    const e = alias.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    const re = new RegExp("\\b" + e + "\\.(?:safeParse|parse)\\s*\\(", "g");
    if (re.test(consumerCorpus)) return true;
  }
  return false;
}

/**
 * 传递强制线（读侧别名线的对应格）：X 被组合进一个【已直接落地】的父 schema。
 * 三种产生形状（本仓 contracts 里真实出现过的）：
 *   · `z.array(X)`  成员：父过 safeParse 时逐项过 X（pluginViewSchema → pluginToolViewSchema）。
 *   · `X.extend(...)` 基类：子 schema 是父的超集（approvalDetailResponseSchema → …）。
 *   · 某字段的 `: X` 类型引用：父 shape 里那一项用的就是 X 的 parse。
 * 只在【父本身已直接应用】时才算 X 被传递强制；父若也没落地，X 仍是缺口。
 * 取材在契约声明侧（contracts/src）里找「X 被组合进哪个已落地的 const 定义」。
 */
export function isSchemaTransitivelyAppliedIn(
  name: string,
  contractCorpus: string,
  consumerCorpus: string,
): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  // 找出 contracts 里所有 `export const YSchema = …;` 的定义块。
  const defs: ReadonlyArray<[string, string]> = [
    ...contractCorpus.matchAll(/export const (\w+Schema)\s*=[\s\S]*?;/g),
  ].map((m) => [m[1] as string, m[0] as string]);
  for (const [parentName, parentBody] of defs) {
    if (parentName === name) continue;
    // X 是否被组合进 parent 的定义体（非 X 自身声明那一行）。
    const embedded =
      parentBody.includes("z.array(" + name) ||
      new RegExp("\\b" + escaped + "\\.extend\\(").test(parentBody) ||
      new RegExp(":\\s*" + escaped + "\\b").test(parentBody);
    if (!embedded) continue;
    // 父本身直接落地了？（父的导出名或其别名在 hub 语料里 .parse/.safeParse）
    if (isSchemaDirectlyAppliedIn(parentName, consumerCorpus)) return true;
  }
  return false;
}

/**
 * 应用判定的承重线（朝「已落地」保守方向）：直接应用【或】传递强制 ⇒ 已落地。
 * 只在「真的全都没接」时才会误报未落地（假红），不会把已接线的误判成未接（假绿）。
 */
export function isReadSideSchemaAppliedIn(
  name: string,
  consumerCorpus: string,
  contractCorpus: string,
): boolean {
  if (isSchemaDirectlyAppliedIn(name, consumerCorpus)) return true;
  return isSchemaTransitivelyAppliedIn(name, contractCorpus, consumerCorpus);
}

/**
 * 承重谓词：报出「声明了、却既没直接落地也没被传递强制」的读侧 schema。
 * 非空 ⇒ 有静默未强制的输出校验器（缺口，或需要登记在名单里的那格）。
 */
export function findUnappliedReadSideSchemas(
  declared: ReadonlySet<string>,
  consumerCorpus: string,
  contractCorpus: string,
): string[] {
  const out: string[] = [];
  for (const name of [...declared].sort()) {
    if (!isReadSideSchemaAppliedIn(name, consumerCorpus, contractCorpus)) {
      out.push(name);
    }
  }
  return out;
}

/**
 * 名单本体：下面这些既没直接应用、也没被已落地父 schema 传递强制的读侧 schema，逐条写清
 * 为什么不算缺口。条数不在这里钉（钉在 ② 的 `toEqual([...])`），理由里也别写「共 N 枚」。
 *
 * ⚠ 注意 `pluginToolViewSchema` 今天确实零【直接】.safeParse——但它是 pluginViewSchema
 * 的 `z.array(pluginToolViewSchema)` 成员（plugin.ts:35），而 pluginViewSchema 在
 * plugins/service.ts:315 过了 .safeParse。传递强制那根线（`isSchemaTransitivelyAppliedIn`）
 * 已经把它判成「已落地」并从 `findUnappliedReadSideSchemas` 里摘出去了，所以它【不在】
 * 这份名单里：一旦哪天 pluginViewSchema 那处 .safeParse 被拆掉，它会自动落进未落地集合、
 * 而名单里没有它那一格 ⇒ checkRoster ③ 立刻红。它留在这段而不是删掉，是因为「只认导出名」
 * 的旧尺子会把它误判成未落地（0100 别名线在读侧的对应格假红），具名写在这里是防那根线被剪。
 */
export const UNAPPLIED_READ_SIDE_ROSTER: readonly UnappliedEntry[] = [
  {
    schema: "assetViewSchema",
    reason:
      "【读侧契约先行】assets 那两条读路径今天都没过这道闸，但【不是因为「直接发了行」】——" +
      "GET /api/v1/assets/:id（http/catalog.ts:248）发的是 asset.data 那份 BLOB（外加 content-type/" +
      "nosniff/cache-control 三个头），压根没序列化 JSON 行；真正把这份元数据序列化出去的是 " +
      "POST /api/v1/assets 的 res(201, { ok, asset, created })，asset 就是 assets/service.ts 的 " +
      "AssetMetadata（getAsset：assets/service.ts:145 回的是 Asset 接口类型，不是 AssetView）。" +
      "两处都没 assetViewSchema.safeParse，而 packages/web 里对资产 URL 的全部用法只有 " +
      "humanizer.ts 拼的那个 <img src>，没有任何消费端会替它验形状。契约在 asset.ts:24 先把" +
      "「读出来的那一行」定死并重导出（index.ts:83），读路径却还没接这道闸。",
  },
  {
    schema: "dispatchRuleListResponseSchema",
    reason:
      "【读侧契约先行】GET /api/v1/dispatch/rules 的 handler（http/dispatch-rules.ts:80）直接 " +
      "res(200, { rules: listDispatchRuleViews })。单条那枚 dispatchRuleViewSchema 在 dispatch/rules.ts:205 " +
      "过了 .parse，但把多条包成一个 { rules } 的那份【列表响应】契约（dispatch-rules.ts:39，重导出于 " +
      "index.ts:149）今天没有一处 safeParse。" +
      "⚠ 这一格【接了也不承重】：外层那个 { rules } 是 handler 用字面量现拼的，元素已在上面过了 " +
      ".parse ⇒ 在外层再判一次，判的是「刚拼好的字面量形状对不对」= 一把只会绿的尺子。" +
      "要收宽得先有能造出非法外层形状的入口，别照着这行去接线凑数。",
  },
  {
    schema: "feedItemSchema",
    reason:
      "【读侧契约先行 + 闸在另一侧】SSE 帧的对外形状（api.ts:907，.passthrough()）。hub/src 里提到它的" +
      "全是注释（events/bus.ts 的族级注释第 ③ 条与 MeetingSummaryReady 变体上方那条、replay/query.ts:14、" +
      "serve/charter-pump.ts:307、documents/service.ts 的 MeetingSummaryReady 广播处）在论证「帧的 taskId " +
      "可以缺席」，hub/src 没有任何一处真的 feedItemSchema.parse / safeParse 一帧。⚠ 但【不是没人执行它】：" +
      "消费端 packages/web 的 applyEvent 对每帧 safeParse、解不开就抛，app.js 接住后标 stale + 重拉快照" +
      "（0121 实测）。所以这一格是「闸立在消费侧」而不是「闸不存在」，生产侧的配平由 " +
      "test/arch/event-frame-shape.ts 那把尺子接（0121）。",
  },
  {
    schema: "approvalDetailResponseSchema",
    reason:
      "【读侧契约先行】GET /approvals/:id 的响应 { approval, asOfMs }（api.ts:774，重导出于 index.ts:25）。" +
      "它内嵌的 approvalDetailViewSchema 在 approvals/query.ts:461 过了 .parse，但把 detail + asOfMs " +
      "包成一份完整响应的那份契约（app.ts:1252 的 json(200, { approval: detail, asOfMs })）今天没有一处 " +
      "approvalDetailResponseSchema.parse。" +
      "⚠ 与 dispatchRuleListResponseSchema 同格【接了也不承重】：外层是 handler 现拼的字面量、" +
      "detail 已在上面过了 .parse ⇒ 外层再判一次恒绿。别照着这行去接线凑数。",
  },
];

/**
 * 双向判（照 0068 ui-caller-roster / 0100 的形状）：名单外的「未落地读侧 schema」必须全部登记，
 * 名单内的必须【今天仍然】未被应用（应用了就得回来摘掉）。返回 "" = 自洽，非空 = 人话报警。
 *
 * 检查顺序有意：先证尺子（① 取材面采得出、② 名单条目本身合法），再读工件。
 */
export function checkRoster(f: RosterFacts): string {
  // ① 取材面非空：barrel 一个读侧 schema 都没采到 ⇒ 取材断了，「名单全对」没意义。
  if (f.declared.size === 0) {
    return (
      "取材面 0 枚读侧 *View/*Response/*Item/*Frame/*Detail schema" +
      "（barrel 换了写法或路径），判据的取材断了"
    );
  }

  // ② 名单条目自身合法：名字必须在取材面里（否则守着不存在的 schema）、理由非空、不重复。
  const seen = new Set<string>();
  for (const e of f.roster) {
    if (e.reason.trim() === "") {
      return (
        "名单里 " +
        e.schema +
        " 那一格没有理由 —— 没理由的登记等于把缺口登记成豁免"
      );
    }
    if (seen.has(e.schema)) {
      return "名单里 " + e.schema + " 登记了两次";
    }
    seen.add(e.schema);
    if (!f.declared.has(e.schema)) {
      return (
        "名单里的 " +
        e.schema +
        " 不在取材面里（已不是重导出的读侧 schema）⇒ 守的是一个不存在的东西"
      );
    }
  }

  // ③ 名单外的未落地 schema：新写/新声明的一个没落地（直接也没、传递也没），不能静默入库。
  const unapplied = findUnappliedReadSideSchemas(
    f.declared,
    f.consumerCorpus,
    f.contractCorpus,
  );
  const unlisted = unapplied.filter((s) => !seen.has(s));
  if (unlisted.length > 0) {
    return (
      "名单外出现了 hub/src 未应用（直接 safeParse 没有、也没被已落地的父 schema 传递强制）的读侧 schema " +
      unlisted.length +
      " 枚（" +
      unlisted.join(" , ") +
      "）⇒ 要么把它接进某条读路径，要么按这份名单的口径登记「为什么零应用不算缺口」"
    );
  }

  // ④ 名单内的 schema 必须【今天仍然】未应用（直接 or 传递任一落地就回来摘掉，主张已过期）。
  const nowApplied = [...seen].filter((s) =>
    isReadSideSchemaAppliedIn(s, f.consumerCorpus, f.contractCorpus),
  );
  if (nowApplied.length > 0) {
    return (
      "名单里的 " +
      nowApplied.length +
      " 枚读侧 schema 现在【已】有应用点了（" +
      nowApplied.join(" , ") +
      "）⇒ 接线/传递强制落地了，请把这一格从名单里摘掉并同步 docs 里那条主张（双向判的另一半）"
    );
  }

  return "";
}
