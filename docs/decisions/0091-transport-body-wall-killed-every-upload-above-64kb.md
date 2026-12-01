# 0091 · 三层承诺 20MB、传输层只放行 64KB：上传在浏览器与 Hub 之间就折成裸 413，抬墙又把第二枚地雷让了出来

## 1. 一句话

契约 `uploadAssetRequestSchema` 的 `data_base64` 上界是 20MB 的 base64（`packages/contracts/src/asset.ts:19`，源头 `packages/contracts/src/asset.ts:10`）、资产服务按 20MB 拒超（`packages/hub/src/assets/service.ts:115`）、界面帮助文案写「最大 20 MB。」（`packages/web/public/group.js:6501`）且客户端预检放行到 20MB（`packages/web/public/group.js:6421`）—— 而传输层 `readBody`（`packages/hub/src/http/server.ts:95`）在 schema 之前就把请求体卡死在一个与契约无关的 64KB 常量上（`packages/hub/src/http/server.ts:84` 的**现值**是本轮推导出来的，旧值 65,536 见 §4 落地一）：**超过约 48KB 的文件，三层里没有任何一层来得及表态**，用户拿到的是一串字节数的裸 413。修复 = 墙由契约推导（终值 27,966,124 = base64 上界 27,962,024 + 4KB 包裹余量）。抬墙的过程中抓到第二缺陷：base64 形状校验的递归量词正则（`packages/hub/src/http/catalog.ts:231` 的旧写法）实测 4,473,912 字符之上直接 `RangeError: Maximum call stack size exceeded` ⇒ 500 —— 旧墙把它整个遮住了，**修完第一层必须重测，500 是第二层的红探针**。

## 2. 复算：这一格是怎么被指出来的

0090 §8 把它记成「导入弹窗帮助文案写 20MB、浏览器侧真实上限远低于文案 —— 本轮不动文案（产品口径）」。round410 收尾重读这条挂账时换了轴：错位不在文案多写了几个零，而在**中间层根本没让文案的数成立过**。顺着验算：客户端预检放行的尺寸区间是 (0, 20MB]，传输层实际放行的是 (0, ~48KB] —— 两者之间那一大段每一格都是「界面说可以、按钮按得下去、进度条走完、报 413」。这一格不是字段级扫描（响应侧轴已闭）扫得出的，是**挂账重读**扫出来的：挂账写下「不动」的那一刻就该问一句「那文案说的数到底是死在谁手里」。

## 3. 病因一：上限是各层发明的，不是从契约推导的

- 旧值的注释写着「与 contracts 的 MAX_IDEA_CHARS 同量级，留足 JSON 包裹与将来字段」—— 它比的是**最便宜**的字段（一条想法的正文字符数），而请求体上限该由**最贵**的那个决定（`data_base64`：20MB 原始 → 27,962,024 字符）。同一个常量在注释里被当成「量级随意」，实际上它是整条上传能力链的**第一个判据**：它跑在 schema 与服务之前，一旦低于契约最大合法请求，那条合法请求就从来没有机会被后面的判据评价。
- 抬墙 ≠ 删墙。`readBody` 的字节上限是 OOM 守卫（body 在 `JSON.parse` 之前就能吃光进程内存），要的是**有界**而不是某个特定的数 —— 所以判据里有限数那一半（§5 结构线）与「≥ 契约上界」那一半各钉一个方向。
- 413 与 422 对用户是两种修法（「把请求变小」vs「内容不合契约」）：墙抢跑时它替 20MB 判据答了话，报错文案里那串字节数（`packages/hub/src/http/server.ts:84` 之下的 413 分支拼的就是常量本身）没有用户读得懂。

## 4. 病因二与落地：一堵墙遮着一枚地雷

- **落地一（墙）**：`packages/hub/src/http/server.ts:84` 由 `MAX_ASSET_BYTES` 推导（`Math.ceil(MAX_ASSET_BYTES / 3) * 4 + 4 * 1024`），注释写明推导规则与旧值错在哪。行数 330 → 343（+13，注释占 14 行、代码 1→1）。413 分支本身一字未动 —— 它守的格子还在，只是格子挪到了契约之外。
- **落地二（地雷）**：`packages/hub/src/http/catalog.ts:231` 形状校验换成线性正则（字符集 + 至多两枚尾部 `=`）。旧写法 `(?:[A-Za-z0-9+/]{4})*` 的量词组每 4 字符递归一层，二分实测阈值 4,473,912 字符（≈3.2MB 原始），之上 `.test()` 直接 RangeError —— 在 HTTP 侧就是那条「每个请求一个 try/catch」接住的 500。**「是不是规范 base64」从来不需要正则说了算**：紧跟其后的往返判定（`packages/hub/src/http/catalog.ts:235`，decode→re-encode 逐字节比）才是判据，形状这一关只负责把带空白/怪字符的挡在解码之前。线性化后 28MB 最坏输入实测 31ms。
- **落地三（MB 档复活）**：`fmtBytes` 补回 MB 档（`packages/web/public/group.js:9804` 的函数、`packages/web/public/group.js:9807` 的新分支）。0090 删 MB 档的死格判据原文是「传输层 64KB 墙让 MB 档成为出不去的死格」—— 前提随落地一作废，档位必须跟着回来，否则 5MB 报成「5120 KB」。**死格判据的寿命 = 它前提的寿命**。
- UI 文案与客户端预检一字未动 —— 它们本来就是对的，错的是中间层；这正是 0090 §8 那条挂账「不动文案」的正确解法：改代码让文案成真。

## 5. 判据：五发单测 + 一发两线 e2e，每根判自己那一次动作

单测（真 TCP、真 WriteQueue、真路由，describe 在 `packages/hub/test/http/transport-cap.test.ts:109`）：

| 发 | 判据 |
| --- | --- |
| 结构（`packages/hub/test/http/transport-cap.test.ts:110`） | 墙 ≥ base64 上界 + 4096 包裹余量，且仍是**有限数**（两半各钉一个方向：不抢跑契约 / 不退化无界） |
| 真 TCP（`packages/hub/test/http/transport-cap.test.ts:121`） | 200KB 原始字节（base64 后 266KB，旧墙之外、契约之内）⇒ 201 且 `size_bytes` 真写 —— 修复前这一发折在 `readBody`，裸 413 |
| 1.2MB（`packages/hub/test/http/transport-cap.test.ts:142`） | MB 级日常尺寸过墙、入库、读数原样 —— 替「上传不再有隐藏小文件上限」挣一个日常目击者，也是 MB 档的传输侧前提 |
| base64 双门（`packages/hub/test/http/transport-cap.test.ts:160`） | 「AAAA AAAA / AAAA== / AAAA!」三种坏法各挡在自己的那道：形状档与往返档 ⇒ 422，不是 500（正则非线性化的目击者）也不是 413（墙的判据不越界） |
| 20MB+1（`packages/hub/test/http/transport-cap.test.ts:177`） | 先自证 body 在墙内，再由服务端判 422：墙与判据各守各门 —— 也是线性正则的活体尺寸（27,962,028 字符 ≫ 4,473,912 阈值） |

e2e 一发两线（`test/e2e/group-workbench.spec.ts:5607`，全程真 UI 导入 1.19MB markdown）：

| 线 | 判据 | 位置 |
| --- | --- | --- |
| 线 1 | 过旧墙尺寸的真上传端到端 201 + `created` + `size_bytes` == 原始字节数 + import 那发 201（两条 wait 都注册在动作前） | `test/e2e/group-workbench.spec.ts:5624`（注释在注册行之前，round410 家法） |
| 线 2 | 回执按 MB 档渲染「文档已导入（1.2 MB）」—— MB 分支复活后的新目击者（`packages/web/public/group.js:9807`） | `test/e2e/group-workbench.spec.ts:5655` |

四处口径先于判据本身：

- **边界值是算出来的，不是随手取的**：schema 量 base64 的**字符数**（`Math.ceil(20MB/3)*4` = 27,962,024），服务量解码后的**字节数**（20MB）—— 两把尺子之间正好差出那一格：`MAX_ASSET_BYTES + 1` 是「合 schema 但超服务」的**唯一**尺寸。测试开发时先随手取了 21MB，它的 base64 是 29.36M 字符、合法地被墙挡下 413 —— 判据当场红在自证上。**量错边界比没有边界更糟**：它让「422」这个词出现在一个 413 的世界里。
- **自证在判据之前**：20MB+1 那发先 `expect(body字节数).toBeLessThanOrEqual(墙)` 再等 422 —— 少了这句，「422」可能只是「压根没喂到」的另一种写法。同理 e2e 先 `expect(bigMd.length).toBeGreaterThan(64*1024)` 再上传。
- **harness 的 500 先与产品的 500 分家**：新测试文件的 `serveReal()` 少了 `migrate()` 时 POST `/assets` 也报 500（表不存在）—— 与正则炸栈的 500 同形。`buildHubDeps` 不建表，建表是各测试世界自己的事（domain-routes 的 `world()` 就自己 migrate）。两条 500 靠堆栈一眼分家，别拿一个 500 去证另一个。
- **本轮不需要注入**：0090 的 `page.route` 注入拆的是「读 `file.size` 还是读响应那一枚」的等价；本轮 e2e 判的是**尺寸能到**与**档位渲染**，来源等价轴已由 0090 的线守着 —— 判据各管各的轴，不重复开刀。

## 6. 变异机：11 根真线全杀，两发内嵌的就是两个缺陷的红探针

`.workbuddy/round411-wire-mutations.mjs`，剪线跨四个文件（server.ts / catalog.ts / group.js / assets/service.ts），锚点各命中 1 次、真抹字节、sha256 自还原；预热 = 14 根锚点恰好命中 + 未变异单测/e2e 双绿才开工。

- 墙（S1–S3）：S1 剪回 `64 * 1024` ⇒ 结构/真TCP/1.2MB/20MB+1 四发红 —— **这一发就是缺陷 1 的红探针**；S2 剪掉 +4KB 余量 ⇒ 结构 + 20MB+1（body 自证先红，余量真有用）；S3 剪成 `POSITIVE_INFINITY` ⇒ 只红有限数那半句（≥ 与 ≤ 对无穷恒真 —— 那半句存在的全部理由）。
- 尺寸读数（S4）：视图层不读那一列 ⇒ 真TCP + 1.2MB 的 `size_bytes` 断言红（0090 的口径在传输侧同样承重）。
- base64 双门（B1–B3、R1）：B1 往返整段剪 ⇒ base64-422 线红（"AAAA==" 作为规范数据 201 入库）；B2 往返极性翻转 ⇒ 四发红（规范被拒、不规范放行，两面同时塌）；B3 形状档剪严（去掉尾部 `=` 许可）⇒ 真TCP + 1.2MB 红（**合法上传被 422 误杀** —— 形状档对合法路径的承重）；R1 剪回旧递归正则 ⇒ 20MB+1 线红（RangeError ⇒ 500 等不来 422）—— **这一发就是缺陷 2 的红探针**。
- 渲染侧（E1/F1/E2）：E1 墙剪回 64KB（e2e 尺子）⇒ 线 1；F1 MB 档抹掉 ⇒ 线 2（1.19MB 落空返回 `undefined`，回执念出「文档已导入（undefined）」）；E2 播报不挂进 `#toastRegion` ⇒ 线 2（锚不是装饰）。
- 控制组 3 根如预期存活：K1 弹窗帮助文案、K2 413 文案中段（判据认状态码；`not.toMatch` 对缺失文案恒真是预期内的冗余，承重的是 422/201 两枚码）；**K3 整段删形状档也存活** —— 这是**重叠守卫**：往返判定逐字节独立兜底，删形状档后三种坏法仍全 422。形状档的独立证人不在这条 422，在 B3（过严误杀合法上传）与 R1（非线性炸栈）。家法补一句：**控制组的「应存活」要说清存活的是判据还是守卫 —— K3 存活不证明形状档没用，只证明这条判据不单独数它。**
- 逐线点名（`.workbuddy/round411-machine2.log`，格式化追补后的最终字节重跑；首趟在 machine.log）：7 根线各有目击者（结构 ← S1/S2/S3；真TCP ← S1/S4/B2/B3；1.2MB ← 同；base64-422 ← B1/B2；20MB+1 ← S1/S2/B2/R1；e2e 线 1 ← E1；线 2 ← F1/E2），真线存活 0、无目击者的线 0；11/11 KILLED 与两控制组如预期存活在最终字节上复验一致。

## 7. 红探针与坐标

- **红探针在最终测试字节上**（`.workbuddy/round411-red-probe.mjs`）：三个产品文件（server.ts / catalog.ts / group.js）退回 `git show HEAD:` 字节。读数：单测 **4 failed | 1 passed**（红 = 结构/真TCP/1.2MB/20MB+1；**绿的那发是 base64-422 线，且它在 HEAD 上照绿是如实读数** —— 三种坏法的 body 都小得过量不过旧墙、旧正则对小输入同样判 422；它钉的是抬墙后**新守的门**，承重由 B1/B2/B3/R1 提供，不由红探针冒充）；e2e exit=1，断言红行 5632 与 5646（都在 `test/e2e/group-workbench.spec.ts:5624` 注释管的线 1 段内：前者是 `imported` 那发 `waitForResponse` 等不到响应、后者是 201 断言 —— HEAD 墙上 1.19MB 折成裸 413）。格式化后的最终字节上重跑复取，读数一致（machine2/redprobe2，§9）。还原按 sha256 前缀逐字节核对一致：server.ts 的 sha256 `4fe54e03f76a09ee`、catalog.ts 的 sha256 `4a746d02543d1f5f`、group.js 的 sha256 `047ecafbcd45bf57`。
- **重钉**（`.workbuddy/round411-repin.mjs`）：四文件分档 —— server.ts 改写两格（import 行 + 墙行，之下 +13）、catalog.ts 改写 226–230（之下 +1）、group.js 改写 9754/9755/9758（两段各 +1，合计 +2）、spec 纯追加 +62 恒等。门 0 三文件映射自证 0 行不符。**门 0.5 点名 6 处**：0090 台账三处、INDEX 入口行一处、SNAP 键两枚 —— 全部指向 server.ts 旧墙那一行的坐标引用，而那一行本轮被抹掉、它承载的主张（「请求体被 64KB 卡死」）本身被 0091 作废。这种坐标**不搬、不重钉**（重钉只搬键、永不改值——改了值就是给旧主张换新标签）：台账三处改成非坐标散文并加 0091 追记、INDEX 括注同改、SNAP 两枚键删除。门 1 真搬运只有一处：`packages/web/public/group.js:9804`（fmtBytes 声明行随 +1 上移，docs 与 SNAP 面合计 5 处搬运）；catalog 的 4 个被引坐标全在改写段之前、恒等。**格式化在重钉之后还追补过一次**：biome 把 spec 一行字符串拆成两行（纯追加段内部 +1），重钉分档随之从 +61 修到 +62、机器与探针在最终字节上重跑（§9）。
- **SNAP**：新键由 `.workbuddy/round411-snap-append.mjs` 按目标行 `.trim()` 原文生成；旧 server.ts 墙行的两枚键删除后新键集合 = 守卫从 0091 台账与 INDEX 入口行真能抠出的那一组。机械数见 §9。

## 8. 记下来但没动的

- **上传仍是 JSON base64**（体积 +33%，20MB 文件的请求体 27.96MB）—— multipart 流式上传是产品口径，本轮只让既有承诺成真。
- **墙现在由 `data_base64` 这「最贵字段」推导**：将来契约里出现更贵的字段时，`packages/hub/src/http/server.ts:84` 的推导式与结构线的 `b64Max` 都要跟着换源头 —— 注释里写了推导规则，别改回魔数。
- **413 的既有测试侥幸没挡路**：server.test.ts 那两发用的是 `MAX_BODY_BYTES + 4096` 符号尺寸，抬墙后自动在 ~28MB 上重跑并保持绿 —— 若当初写死 `65536 + 1`，本轮会先被自家测试红一手。写判据时【引用常量而不是复述它的值】在这轮挣到了利息，记一笔。
- **浏览器侧超大 body 的 OOM 场景仍由有界墙挡**（S3 杀有限数那半句）；「墙抬到 27.9MB 后单请求内存上限也抬到 27.9MB」是这次修复的直接代价，契约没有更便宜的合法请求，墙就不能更低。
- GET `/api/v1/assets/:id` 直接吐 BLOB、不走这堵墙（它没有请求体）—— 与本轮无关，记录免得下轮找错门。

## 9. 实跑读数

以下读数对应的字节 = 最终提交字节（格式化、导入重排、SNAP 与文档定稿后重跑）：

- 红探针对 HEAD 版三产品文件（`.workbuddy/round411-redprobe2.log`）：单测 **4 failed | 1 passed**（绿的那发是 base64-422 线，如实读数见 §7）；e2e exit=1，断言红行 5632 与 5646（都在线 1 段内）；三文件还原后 sha256 与开工逐字节一致；
- 变异机（机器 = 最终字节重跑，`.workbuddy/round411-machine2.log`）：预热 14 根锚点各命中 1 次 + 未变异单测/e2e 双绿；**11/11 真线 KILLED** + 3 控制组如预期存活；逐线点名 7 根线各有目击者、真线存活 0、无目击者的线 0；四文件收尾 SHA 与开工一致；
- 重钉：三门读数见 §7；真搬运 **5 处**（同一坐标 `packages/web/public/group.js:9804` 在 docs 与 SNAP 面的 5 个出现点）、门 0.5 六处去坐标化、旧坐标残留 0（格式化后在最终字节上复跑重钉 = 待改写 0 处）；
- doc-refs 守卫 **2 passed**：SNAP **641 键 / 0 重复**（615 → 插 28 − 删 2；台账侧 20 键 / INDEX 侧 9 键，其中 INDEX 侧那枚 `fmtBytes` 声明行的键 0090 那轮已在册）；
- `tsc -b` + `tsc -p tsconfig.test.json --noEmit` 双双 exit 0；`docs/review/check-gate.mjs` **不符项 0**；`node docs/review/verify-open-invariants.mjs` **SUCCESS**（豁免 **50** 处 / 腐烂 **0** / 采集面 760 token、718 个文件 —— 提交引用 511 条、摘要 11 条，悬空引用 36 处只报不红）；响应侧扫描 **30 schema / 226 字段 / 候选 11**（与 0090 收尾同数 —— 本轮补的是能力链中间的墙，不在这条「响应里有、界面里没」的轴上）；
- lint：全量 `pnpm lint` **exit 0 / 115 warnings**（0 error）；逐条对照法（HEAD 树临时 worktree 与工作树各跑 `biome lint . --max-diagnostics=99999`，按「文件+规则」多重集比，`.workbuddy/round411-lint-diff.mjs`）读数 **HEAD 114 / 工作树 115**，净新增一条 = `test/arch/doc-refs.test.ts lint/suspicious/noTemplateCurlyInString`，落点唯一：0091 新 SNAP 键值逐字抄了 `packages/web/public/group.js:9807`（MB 档那行本身含 `${`），产品侧规则计数与基线逐条一致；新测试文件曾被 `organizeImports` 判一条 error（import 顺序），已按整理器改序、行号不受影响（25/26 两行互换，doc-refs 复跑证坐标未动）；
- 全量 vitest **206 文件全绿 / 4262 passed | 6 skipped**；全量 e2e **76 passed**（基线可从 spec 面自证：HEAD 侧 `test(` 声明 75 条 + 本轮新加 1 条 = 76）。⚠ 前两趟全量各红 1–2 发，**两趟都是我自己造的红、不是产品回归**：第一趟我在套件跑动中途 `git checkout` 那个会被探针逐条变异的守卫脚本（round408 家法点名的动作），第二趟我为了抓那发红写了个循环探针、把 verify 的输出重定向进采集面内的 `.txt`（round346 语料自污染的复发）—— 归因证据与家法见 memory，收口读数在【无任何并行 verify 派生物】的静态树上重跑取得；
- 台账、INDEX、spec、新单测、doc-refs、0090 台账六文件 U+FFFD **0**。
