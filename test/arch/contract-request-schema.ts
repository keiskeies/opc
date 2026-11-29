/**
 * 契约请求/查询 schema 的「输入校验落没落地」守卫（round420，0100）。
 *
 * 0092–0099 那族守的是【死字节】（写了一个没人读的类名 / data-键 / DOM id / symbol /
 * 注释指针）。这一发是另一格——守的不是字节死没死，是【校验覆盖有没有落下来】：
 * 一份在共享契约里声明、并以「唯一真源」身份从 barrel 重导出的请求/查询 schema
 * （`*RequestSchema` / `*QuerySchema`），如果 packages/hub/src 里【没有任何一处】
 * 真的 `.parse` / `.safeParse` 它，那么这条输入校验器就是一份静默未强制的纸面契约：
 * 它看着是「请求的形状」，其实没有一个 HTTP 路由或 service 拿它拦过请求体。
 *
 * 判据刻意只建模本仓真实的配平关系（别读成更强的东西）：
 *   · 取材面（要证伪的声明）＝ 契约 barrel `packages/contracts/src/index.ts` 里重导出的
 *     全部 `*RequestSchema` / `*QuerySchema` 名（今天 52 枚；声明侧与 barrel 一一对应，
 *     没有「声明了却没重导出」的暗格）。
 *   · 消费者语料＝ packages/hub/src 全部源码（js/ts/tsx/mjs，不含 node_modules 与 dist）：
 *     只要某个 schema 的【导出名】或某个本地别名在语料里出现过一次 `.parse(` /
 *     `.safeParse(`，就算它落地了。
 *
 * 为什么应用判定要连别名一起认：消费侧不一定按导出名取用——backlog/service.ts 把
 * `reprioritizeBacklogRequestSchema` 先 `const reprioritizeBacklogSchema = …` 起个别名再
 * `safeParse`。只认导出名会把那枚已落地的 schema 误判成未落地（假红＝本仓反复栽的那
 * 族）。别名只有两种产生形状：`const A = Name;`（本地起别名）与 `import { Name as A }`，
 * 本仓 hub/src 里没有 `.strict().parse` 这种派生形态（写死在语料里、已复核），所以
 * 「导出名 + 这两种别名」是完备的应用判定面。
 *
 * 唯一需要具名保留的格：`setRoleCharterRequestSchema`（0100）。它今天【确实】在
 * hub/src 零应用——但那是刻意的契约先行，不是漏接线：
 *   · 它对应的 service `setRoleCharter`（hub/src/roles/service.ts:681）只被【测试】调用；
 *   · HTTP 面写岗位书走的是【另一份】全局契约 `saveCharterRequestSchema` →
 *     `saveCharterVersion`（hub/src/http/charter.ts:158），落到 versioned 的
 *     `role_charters` 账本；而 `setRoleCharterRequestSchema` 的内嵌 `charter_json` 列
 *     是 roles/service.ts:187 明写的「将来 IPC 面的直连需求」，HTTP 的
 *     `updateRoleRequestSchema` strict 会先拒——所以今天没有路由该用它。
 * 故按 0096 DATA_ATTR_EXEMPT / 0097 kind- 的具名惯例登记在下面那份名单里：它是一条
 * 被点名的「契约先行」格，不是垃圾桶。哪天 IPC 面把 `setRoleCharter` 接进路由（真去
 * `.safeParse` 它了），这枚名单条目就该摘掉，守卫会自动把它当「已落地」放行。
 */

/** 契约 barrel 的取材面（要证伪的「单一真源」重导出都在这份文件里）。 */
export const CONTRACT_BARREL = "packages/contracts/src/index.ts";

/** 消费侧取材根：HTTP 路由与 service 都在 packages/hub/src 之下。 */
export const HUB_SRC_ROOT = "packages/hub/src";

/** 一条名单格：这个 schema 今天在 hub/src 零应用，且这是【有理由的】（不是漏接线）。 */
export interface UnappliedEntry {
  /** 契约里重导出的 schema 名，逐字形如 `setRoleCharterRequestSchema`。 */
  readonly schema: string;
  /** 为什么它零应用而不算缺口。空串 = 一格没理由的豁免，判据直接红。 */
  readonly reason: string;
}

export interface RosterFacts {
  /** 契约 barrel 里重导出的 `*RequestSchema` / `*QuerySchema` 名集合。 */
  readonly declared: ReadonlySet<string>;
  /** 消费侧语料（hub/src 全部源码拼成一份大串）。 */
  readonly consumerCorpus: string;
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
 * 取材面提取：从 barrel 文本里采出重导出的 `*RequestSchema` / `*QuerySchema` 名（去重）。
 * 只认 barrel 的 import 花括号块里的标识符——那是「单一真源」这一格的确切取材形状。
 */
export function collectDeclaredRequestSchemas(barrelText: string): Set<string> {
  const out = new Set<string>();
  for (const m of stripComments(barrelText).matchAll(
    /\b([A-Za-z_$][\w$]*(?:Request|Query)Schema)\b/gu,
  )) {
    out.add(m[1] as string);
  }
  return out;
}

/** 一个 schema 的【全部本地别名】：`const A = Name;` 与 `import { Name as A }`。 */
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

/**
 * 应用判定的承重线：一个 schema（或其任一别名）在语料里出现过一次 `.parse(` /
 * `.safeParse(` ⇒ 已落地。朝「已落地」保守方向（别名并集 + 两种调用形态）。
 */
export function isSchemaAppliedIn(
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
 * 承重谓词：报出「声明了、却没有任何一处 `.parse`/`.safeParse`」的 schema。
 * 非空 ⇒ 有静默未强制的输入校验器（缺口，或需要登记在名单里的那格）。
 */
export function findUnappliedRequestSchemas(
  declared: ReadonlySet<string>,
  consumerCorpus: string,
): string[] {
  const out: string[] = [];
  for (const name of [...declared].sort()) {
    if (!isSchemaAppliedIn(name, consumerCorpus)) out.push(name);
  }
  return out;
}

/** 名单本体。唯一一格是 0100 的契约先行格。 */
export const UNAPPLIED_REQUEST_SCHEMA_ROSTER: readonly UnappliedEntry[] = [
  {
    schema: "setRoleCharterRequestSchema",
    reason:
      "【排期】契约先行，非漏接线：它的 service setRoleCharter（hub/src/roles/service.ts:681）" +
      "今天只被测试调用；HTTP 面写岗位书走的是另一份全局契约 saveCharterRequestSchema → " +
      "saveCharterVersion（hub/src/http/charter.ts:158，落 versioned 的 role_charters 账本），" +
      "而本条的内嵌 charter_json 列是 roles/service.ts:187 明写的「将来 IPC 面直连需求」" +
      "（HTTP 的 updateRoleRequestSchema strict 会先拒）。哪天 IPC 面接进路由真去 .safeParse " +
      "它，这格就该摘掉。",
  },
];

/**
 * 双向判（照 0068 ui-caller-roster 的形状）：名单外的「未落地 schema」必须全部登记，
 * 名单内的必须【今天仍然】未落地（落地了就得回来摘掉）。返回 "" = 自洽，非空 = 人话报警。
 *
 * 检查顺序有意：先证尺子（① 取材面采得出、② 名单条目本身合法），再读工件。
 */
export function checkRoster(f: RosterFacts): string {
  // ① 取材面非空：barrel 一个 schema 都没采到 ⇒ 取材断了，「名单全对」没意义。
  if (f.declared.size === 0) {
    return "取材面 0 枚 *RequestSchema/*QuerySchema（barrel 换了写法或路径），判据的取材断了";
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
        " 不在取材面里（已不是重导出的 schema）⇒ 守的是一个不存在的东西"
      );
    }
  }

  // ③ 名单外的未落地 schema：新写/新声明的一个没人落地，不能静默入库。
  const unapplied = findUnappliedRequestSchemas(f.declared, f.consumerCorpus);
  const unlisted = unapplied.filter((s) => !seen.has(s));
  if (unlisted.length > 0) {
    return (
      "名单外出现了 hub/src 零应用的 schema " +
      unlisted.length +
      " 枚（" +
      unlisted.join(" , ") +
      "）⇒ 要么把它接进某条路由/service，要么按这份名单的口径登记「为什么零应用不算缺口」"
    );
  }

  // ④ 名单内的 schema 必须【今天仍然】未落地（落地了就回来摘掉，主张已过期）。
  const nowApplied = [...seen].filter((s) =>
    isSchemaAppliedIn(s, f.consumerCorpus),
  );
  if (nowApplied.length > 0) {
    return (
      "名单里的 " +
      nowApplied.length +
      " 枚 schema 现在【已】有应用点了（" +
      nowApplied.join(" , ") +
      "）⇒ 接线落地了，请把这一格从名单里摘掉并同步 docs 里那条主张（双向判的另一半）"
    );
  }

  return "";
}
