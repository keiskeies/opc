/**
 * 契约读侧（视图/响应）schema「校验落没落地」守卫（0102）—— 0100 请求侧尺子的镜像：
 * 一份声明在共享契约、以「唯一真源」身份从 barrel 重导出的【视图/响应】schema，若
 * packages/hub/src 里没有任何一处 `.parse`/`.safeParse` 它（且它也没被某个已落地的
 * 父 schema 传递强制），就是一份静默未强制的输出校验器。判据与「为什么连别名与
 * 传递强制一起认、为什么那几枚具名保留」写在 read-side-view-schema.ts 头部。
 *
 * 四段（照 contract-request-schema / event-kind-producer 的形状）：
 *  ① 取材面非空（barrel 采得出 27 枚读侧 schema；消费语料与契约声明语料非空——
 *     漏扫会让 ② 恒绿或恒红）。
 *  ② 今天 hub/src 里除具名保留那几枚外全部已应用（checkRoster 返回 ""），且未落地集合
 *     【逐枚】钉死（②-c 的 toEqual）。
 *     ⚠ 段名与用例名【不写死条数】：名单条数随「哪条读路径接上了闸」而动，写死的数字
 *       会在别人接线之后变成假主张——0102 落地时这份文件头写「6 枚」而名单只有 5 枚，
 *       隔了三十六轮都没红（round444 摘掉 roleViewSchema 时才对上）。条数只在 ②-c
 *       那份逐枚清单里钉一次，它一红就去改清单，改不到叙述文字上。
 *  ③ 判据承重（合成：新的未落地 schema 必须报；直接/别名/传递强制落地必须放过；
 *     未落地父 schema 不能传递；名单内已落地必须红；名单外没理由/不在取材面必须红）。
 *  ④ 反向自证（把具名保留那枚「接上」应用点 ⇒ 判据当场判它已落地 ⇒ 名单那一格红）。
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CONTRACT_BARREL,
  CONTRACT_SRC_ROOT,
  checkRoster,
  collectDeclaredReadSideSchemas,
  findUnappliedReadSideSchemas,
  HUB_SRC_ROOT,
  isReadSideSchemaAppliedIn,
  UNAPPLIED_READ_SIDE_ROSTER,
} from "./read-side-view-schema.js";
import { isRuntimeFixture } from "./run-fixtures.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** 取材面：契约 barrel 里重导出的全部读侧视图/响应 schema。 */
const declaredSchemas = (): Set<string> =>
  collectDeclaredReadSideSchemas(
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

/**
 * 契约声明侧语料：packages/contracts/src 全部源码——传递强制判定要读「某 schema 被组合
 * 进哪个 const 定义」，那份信息住在声明侧不在消费侧。
 */
const contractCorpus = (): string => {
  const parts: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "dist") continue;
        walk(full);
      } else if (/\.(js|ts|tsx|mjs)$/.test(entry.name)) {
        parts.push(readFileSync(full, "utf8"));
      }
    }
  };
  walk(join(REPO_ROOT, CONTRACT_SRC_ROOT));
  return parts.join("\n");
};

describe("① 取材面非空（漏扫会让 ② 恒绿或恒红）", () => {
  it("barrel 采得出 27 枚读侧 *View/*Response/*Item/*Frame/*Detail schema（体量有下限，且确含一枚具名保留那枚 + 一枚已落地的对照）", () => {
    const declared = declaredSchemas();
    expect(declared.size).toBeGreaterThanOrEqual(27);
    // 一枚具名保留的读侧 schema 必须在取材面里（否则 ② 的 0 是假绿）。
    expect(
      declared,
      "具名保留的那枚必须在取材面里（否则 ② 的 0 是假绿）",
    ).toContain("assetViewSchema");
    // 正控制组：一枚【确实】被 hub/src 直接应用的读侧 schema 也在取材面里（判据不是一边倒）。
    expect(declared).toContain("taskViewSchema");
  });

  it("消费语料非空（空语料会把 27 枚全判成未落地 = 假红一片）", () => {
    expect(consumerCorpus().length).toBeGreaterThan(100_000);
  });

  it("契约声明语料非空（传递强制判定要读它；空了会把传递强制那根线一并剪断）", () => {
    expect(contractCorpus().length).toBeGreaterThan(10_000);
  });
});

describe("② 今天除具名保留那几枚外全部已应用（未落地集合逐枚钉死）", () => {
  it("⭐ checkRoster 返回空串（名单与今天的读数自洽）", () => {
    expect(
      checkRoster({
        declared: declaredSchemas(),
        consumerCorpus: consumerCorpus(),
        contractCorpus: contractCorpus(),
        roster: UNAPPLIED_READ_SIDE_ROSTER,
      }),
    ).toBe("");
  });

  it("具名保留的每一枚今天确实 hub/src 零【直接】应用（名单格不是无主装饰）", () => {
    const consumer = consumerCorpus();
    for (const entry of UNAPPLIED_READ_SIDE_ROSTER) {
      expect(
        findUnappliedReadSideSchemas(
          new Set([entry.schema]),
          consumer,
          contractCorpus(),
        ),
        entry.schema + " 若已落地（直接或传递），名单格已过期",
      ).toEqual([entry.schema]);
    }
  });

  it("已应用的读数非平凡（未落地集合与名单逐枚相等，不多不少）", () => {
    const unapplied = findUnappliedReadSideSchemas(
      declaredSchemas(),
      consumerCorpus(),
      contractCorpus(),
    );
    expect(unapplied).toEqual([
      "approvalDetailResponseSchema",
      "assetViewSchema",
      "dispatchRuleListResponseSchema",
      "feedItemSchema",
    ]);
  });
});

describe("③ 判据承重：合成各种改法，各自红在该红的那一格上", () => {
  it("一枚新声明、从未应用的读侧 schema ⇒ 判据报出它（缺口不能静默入库）", () => {
    const declared = new Set(["liveViewSchema", "ghostViewSchema"]);
    const consumer =
      "import { liveViewSchema } from '@opc/contracts';\n" +
      "const p = liveViewSchema.safeParse(row);\n";
    expect(findUnappliedReadSideSchemas(declared, consumer, "")).toEqual([
      "ghostViewSchema",
    ]);
  });

  it("被直接 .safeParse 过的 schema ⇒ 不报（导出名直接应用线承重）", () => {
    const consumer =
      "import { taskViewSchema } from '@opc/contracts';\n" +
      "const p = taskViewSchema.safeParse(row);\n";
    expect(
      findUnappliedReadSideSchemas(new Set(["taskViewSchema"]), consumer, ""),
    ).toEqual([]);
  });

  it("只被本地别名应用（const A = Name）的 schema ⇒ 不报（const 别名线承重）", () => {
    const consumer =
      "import { roleViewSchema } from '@opc/contracts';\n" +
      "const roleView = roleViewSchema;\n" +
      "const p = roleView.safeParse(row);\n";
    expect(
      findUnappliedReadSideSchemas(new Set(["roleViewSchema"]), consumer, ""),
    ).toEqual([]);
  });

  it("经 import { Name as A } 起别名的 schema ⇒ 不报（import 别名线承重）", () => {
    const consumer =
      "import { assetViewSchema as av } from '@opc/contracts';\n" +
      "const p = av.parse(row);\n";
    expect(
      findUnappliedReadSideSchemas(new Set(["assetViewSchema"]), consumer, ""),
    ).toEqual([]);
  });

  it("被已落地父 schema 组合（z.array(X)）的 schema ⇒ 不报（传递强制线承重）", () => {
    const contract =
      "export const childViewSchema = z.object({ a: z.string() });\n" +
      "export const parentViewSchema = z.object({ tools: z.array(childViewSchema) });\n";
    const consumer =
      "import { parentViewSchema } from '@opc/contracts';\n" +
      "const p = parentViewSchema.safeParse(row);\n";
    expect(
      findUnappliedReadSideSchemas(
        new Set(["parentViewSchema", "childViewSchema"]),
        consumer,
        contract,
      ),
    ).toEqual([]);
  });

  it("被组合进一个【未落地】父 schema 的 schema ⇒ 仍报（传递强制不成立）", () => {
    const contract =
      "export const childViewSchema = z.object({ a: z.string() });\n" +
      "export const parentViewSchema = z.object({ tools: z.array(childViewSchema) });\n";
    const consumer = "const t = 1;\n"; // 父 schema 也没被应用
    expect(
      findUnappliedReadSideSchemas(
        new Set(["childViewSchema"]),
        consumer,
        contract,
      ),
    ).toEqual(["childViewSchema"]);
  });

  it("⭐ 名单里的 schema 一旦（直接 or 传递）落地 ⇒ checkRoster 红（双向判的另一半：接了线要摘掉主张）", () => {
    // declared 覆盖整份名单，让 ② 那一格先过；consumerCorpus 里 assetViewSchema 有了应用点，
    // 于是 ④（名单内已落地）那根线才会亮。
    const declared = new Set(UNAPPLIED_READ_SIDE_ROSTER.map((e) => e.schema));
    const msg = checkRoster({
      declared,
      consumerCorpus: "const p = assetViewSchema.safeParse(row);\n",
      contractCorpus: "",
      roster: UNAPPLIED_READ_SIDE_ROSTER,
    });
    expect(msg).toContain("现在【已】有应用点");
    expect(msg).toContain("assetViewSchema");
  });

  it("⭐ 名单外出现未落地 schema ⇒ checkRoster 红（新缺口不能静默入库）", () => {
    const msg = checkRoster({
      declared: new Set(["ghostViewSchema"]),
      consumerCorpus: "const p = someOther.parse(row);\n",
      contractCorpus: "",
      roster: [],
    });
    expect(msg).toContain("名单外");
    expect(msg).toContain("ghostViewSchema");
  });

  it("名单格空理由 ⇒ 红（没理由的登记等于把缺口登记成豁免）", () => {
    const msg = checkRoster({
      declared: new Set(["ghostViewSchema"]),
      consumerCorpus: "const p = someOther.parse(row);\n",
      contractCorpus: "",
      roster: [{ schema: "ghostViewSchema", reason: "   " }],
    });
    expect(msg).toContain("没有理由");
  });

  it("同名 schema 登记两次 ⇒ 红", () => {
    const msg = checkRoster({
      declared: new Set(["ghostViewSchema"]),
      consumerCorpus: "const p = someOther.parse(row);\n",
      contractCorpus: "",
      roster: [
        { schema: "ghostViewSchema", reason: "【排期】甲" },
        { schema: "ghostViewSchema", reason: "【排期】乙" },
      ],
    });
    expect(msg).toContain("登记了两次");
  });
});

describe("④ 反向自证：把具名保留那枚接上应用点，判据当场改判它已落地", () => {
  it("给 assetViewSchema 加一个 .safeParse ⇒ 它从『未落地』变『已落地』", () => {
    const corpus =
      "import { assetViewSchema } from '@opc/contracts';\n" +
      "const p = assetViewSchema.safeParse(row);\n";
    expect(isReadSideSchemaAppliedIn("assetViewSchema", corpus, "")).toBe(true);
    // 对照：不接应用点时它确实未落地（这发是 ② 那条保留格的反面自证，两发互为正/反控制组）。
    expect(
      isReadSideSchemaAppliedIn("assetViewSchema", "const t = 1;\n", ""),
    ).toBe(false);
  });

  it("当前真实语料里没有为它造出的应用点（保留格是『今天确实没人接』，不是误判）", () => {
    const consumer = consumerCorpus();
    const contract = contractCorpus();
    expect(
      isReadSideSchemaAppliedIn("assetViewSchema", consumer, contract),
      "若 hub/src 已真接上（直接或传递），具名保留格就过期了（应摘掉，见 ③ 那发）",
    ).toBe(false);
  });
});
