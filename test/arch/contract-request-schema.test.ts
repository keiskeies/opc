/**
 * 契约请求/查询 schema「输入校验有没有落地」守卫（0100）—— 0092–0099 死字节族的另一格：
 * 一份声明在共享契约、以「唯一真源」身份从 barrel 重导出的请求/查询 schema，若
 * packages/hub/src 里没有任何一处 `.parse`/`.safeParse`，就是静默未强制的纸面契约。
 * 判据与「为什么连别名一起认、为什么具名保留 setRoleCharterRequestSchema」写在
 * contract-request-schema.ts 头部。
 *
 * 四段（照 css-rule-dead / icon-orphan 的形状）：
 *  ① 取材面非空（barrel 采得出 52 枚；消费语料非空——漏扫会让 ② 恒绿）。
 *  ② 今天 hub/src 里 51/52 已落地，唯一零应用的是具名保留的那一枚（checkRoster 返回 ""）。
 *  ③ 判据承重（合成：新的未落地 schema 必须报；已落地/别名落地必须放过；
 *     名单内已落地必须红；名单外没理由/不在取材面必须红）。
 *  ④ 反向自证（把具名保留那枚「接上」应用点 ⇒ 判据当场判它已落地 ⇒ 名单那一格红）。
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CONTRACT_BARREL,
  checkRoster,
  collectDeclaredRequestSchemas,
  findUnappliedRequestSchemas,
  HUB_SRC_ROOT,
  isSchemaAppliedIn,
  UNAPPLIED_REQUEST_SCHEMA_ROSTER,
} from "./contract-request-schema.js";
import { isRuntimeFixture } from "./run-fixtures.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** 取材面：契约 barrel 里重导出的全部 *RequestSchema/*QuerySchema。 */
const declaredSchemas = (): Set<string> =>
  collectDeclaredRequestSchemas(
    readFileSync(join(REPO_ROOT, CONTRACT_BARREL), "utf8"),
  );

/**
 * 消费侧语料：packages/hub/src 全部源码（js/ts/tsx/mjs，不含 node_modules 与 dist）。
 * 这是 hub/src 那一格 ⇒ 必须在 walk 里排掉运行期夹具（BOUNDARY_PROBE，见 run-fixtures.ts
 * 与 production-deps 的 NEEDS 格），否则 dependency-boundary 并发写进来的越界探针会被
 * 当成一个 schema 应用点。
 */
const consumerCorpus = (): string => {
  const parts: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "dist") continue;
        walk(full);
      } else if (
        /\.(js|ts|tsx|mjs)$/.test(entry.name) &&
        !isRuntimeFixture(entry.name)
      ) {
        parts.push(readFileSync(full, "utf8"));
      }
    }
  };
  walk(join(REPO_ROOT, HUB_SRC_ROOT));
  return parts.join("\n");
};

describe("① 取材面非空（漏扫会让 ② 恒绿）", () => {
  it("barrel 采得出 52 枚 *RequestSchema/*QuerySchema（体量有下限，且确含具名保留那枚）", () => {
    const declared = declaredSchemas();
    expect(declared.size).toBeGreaterThanOrEqual(52);
    expect(
      declared,
      "具名保留的那枚必须在取材面里（否则 ② 的 0 是假绿）",
    ).toContain("setRoleCharterRequestSchema");
    // 正控制组：一枚【确实】被 hub/src 应用的 schema 也在取材面里（判据不是只认保留格）。
    expect(declared).toContain("saveCharterRequestSchema");
  });

  it("消费语料非空（空语料会把 52 枚全判成未落地 = 假红一片）", () => {
    expect(consumerCorpus().length).toBeGreaterThan(100_000);
  });

  it("确有一枚 schema 是被 hub/src 应用的（判据能判出『已落地』，不是一边倒）", () => {
    expect(
      isSchemaAppliedIn("saveCharterRequestSchema", consumerCorpus()),
    ).toBe(true);
  });
});

describe("② 今天 51/52 已落地，唯一零应用的是具名保留那枚", () => {
  it("⭐ checkRoster 返回空串（名单与今天的读数自洽）", () => {
    expect(
      checkRoster({
        declared: declaredSchemas(),
        consumerCorpus: consumerCorpus(),
        roster: UNAPPLIED_REQUEST_SCHEMA_ROSTER,
      }),
    ).toBe("");
  });

  it("具名保留那一枚今天确实 hub/src 零应用（名单格不是无主装饰）", () => {
    expect(
      isSchemaAppliedIn("setRoleCharterRequestSchema", consumerCorpus()),
      "具名保留的那枚若已有应用点，名单格已过期",
    ).toBe(false);
  });

  it("51 枚已落地的读数非平凡（不是 52 全报，也不是 0 报）", () => {
    const unapplied = findUnappliedRequestSchemas(
      declaredSchemas(),
      consumerCorpus(),
    );
    expect(unapplied).toEqual(["setRoleCharterRequestSchema"]);
  });
});

describe("③ 判据承重：合成各种改法，各自红在该红的那一格上", () => {
  const appliedCorpus =
    "import { saveCharterRequestSchema } from '@opc/contracts';\n" +
    "const p = saveCharterRequestSchema.safeParse(body);\n";
  const declaredTwo = new Set(["saveCharterRequestSchema", "ghostSchema"]);

  it("一枚新声明、从未应用的 schema ⇒ 判据报出它（缺口不能静默入库）", () => {
    expect(findUnappliedRequestSchemas(declaredTwo, appliedCorpus)).toEqual([
      "ghostSchema",
    ]);
  });

  it("被直接 .safeParse 过的 schema ⇒ 不报（导出名应用线承重）", () => {
    expect(
      findUnappliedRequestSchemas(
        new Set(["saveCharterRequestSchema"]),
        appliedCorpus,
      ),
    ).toEqual([]);
  });

  it("只被本地别名应用（const A = Name）的 schema ⇒ 不报（别名应用线承重）", () => {
    const aliasCorpus =
      "import { reprioritizeBacklogRequestSchema } from '@opc/contracts';\n" +
      "const reprioritizeBacklogSchema = reprioritizeBacklogRequestSchema;\n" +
      "const p = reprioritizeBacklogSchema.safeParse(body);\n";
    expect(
      findUnappliedRequestSchemas(
        new Set(["reprioritizeBacklogRequestSchema"]),
        aliasCorpus,
      ),
    ).toEqual([]);
  });

  it("经 import { Name as A } 起别名的 schema ⇒ 不报（import 别名线承重）", () => {
    const importAliasCorpus =
      "import { searchQuerySchema as sq } from '@opc/contracts';\n" +
      "const p = sq.safeParse(q);\n";
    expect(
      findUnappliedRequestSchemas(
        new Set(["searchQuerySchema"]),
        importAliasCorpus,
      ),
    ).toEqual([]);
  });

  it("⭐ 名单里的 schema 一旦落地 ⇒ checkRoster 红（双向判的另一半：接了线要摘掉主张）", () => {
    const msg = checkRoster({
      declared: new Set(["setRoleCharterRequestSchema"]),
      consumerCorpus:
        "const p = setRoleCharterRequestSchema.safeParse(body);\n",
      roster: UNAPPLIED_REQUEST_SCHEMA_ROSTER,
    });
    expect(msg).toContain("现在【已】有应用点");
  });

  it("⭐ 名单外出现未落地 schema ⇒ checkRoster 红（新缺口不能静默入库）", () => {
    const msg = checkRoster({
      declared: new Set(["ghostSchema"]),
      consumerCorpus: "const p = someOther.safeParse(body);\n",
      roster: [],
    });
    expect(msg).toContain("名单外");
    expect(msg).toContain("ghostSchema");
  });

  it("名单格空理由 ⇒ 红（没理由的登记等于把缺口登记成豁免）", () => {
    const msg = checkRoster({
      declared: new Set(["ghostSchema"]),
      consumerCorpus: "const p = someOther.safeParse(body);\n",
      roster: [{ schema: "ghostSchema", reason: "   " }],
    });
    expect(msg).toContain("没有理由");
  });

  it("名单格指向一个已不在取材面的 schema ⇒ 红（守着不存在的东西）", () => {
    const msg = checkRoster({
      declared: new Set(["liveSchema"]),
      consumerCorpus: "const p = liveSchema.parse(body);\n",
      roster: [{ schema: "goneSchema", reason: "【排期】旧格" }],
    });
    expect(msg).toContain("不在取材面里");
  });

  it("同名 schema 登记两次 ⇒ 红", () => {
    const msg = checkRoster({
      declared: new Set(["ghostSchema"]),
      consumerCorpus: "const p = someOther.safeParse(body);\n",
      roster: [
        { schema: "ghostSchema", reason: "【排期】甲" },
        { schema: "ghostSchema", reason: "【排期】乙" },
      ],
    });
    expect(msg).toContain("登记了两次");
  });

  it("取材面 0 枚（barrel 断掉）⇒ checkRoster 红在取材而非退回全对", () => {
    const msg = checkRoster({
      declared: new Set(),
      consumerCorpus: "const p = x.parse(body);\n",
      roster: [],
    });
    expect(msg).toContain("取材断了");
  });
});

describe("④ 反向自证：把具名保留那枚接上应用点，判据当场改判它已落地", () => {
  it("给 setRoleCharterRequestSchema 加一个 .safeParse ⇒ 它从『未落地』变『已落地』", () => {
    const corpus =
      "import { setRoleCharterRequestSchema } from '@opc/contracts';\n" +
      "const p = setRoleCharterRequestSchema.safeParse(body);\n";
    expect(isSchemaAppliedIn("setRoleCharterRequestSchema", corpus)).toBe(true);
    // 对照：不接应用点时它确实未落地（这发是 ② 那条保留格的反面自证，两发互为正/反控制组）。
    expect(
      isSchemaAppliedIn("setRoleCharterRequestSchema", "const t = 1;\n"),
    ).toBe(false);
  });

  it("当前真实语料里没有为它造出的应用点（保留格是『今天确实没人接』，不是误判）", () => {
    expect(
      isSchemaAppliedIn("setRoleCharterRequestSchema", consumerCorpus()),
      "若 hub/src 已真接上，具名保留格就过期了（应摘掉，见 ③ 那发）",
    ).toBe(false);
  });
});
