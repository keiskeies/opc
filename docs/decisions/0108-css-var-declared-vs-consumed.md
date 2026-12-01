# 0108 · CSS 消费的 `var(--x)` 与真声明的 `--x` 没对账（消费没声明的 = 整条声明按无效丢弃、像素静默变形；声明零消费的 = 无人解释的死 token）

## 1. 一句话

0107 守「端点模板声明的 `:param` ⟺ handler 真读的名字」；这一发换到**样式符号面**，开的是 `var(--x)` 这道名字此前没被任何守卫对过账的那片取材面：**CSS 里被消费的 token 集合 与 真声明了的 token 集合 对不对得上**。

承重链条同样是浏览器不报错的那种：未分层手写 CSS 是本站唯一渲染真相（`packages/web/public/tw.css` 产物 149B、theme 层空转），组件拿 token 全靠逐处手打 `var(--x)`。消费一枚没声明的 `--x` 时浏览器【不报任何错】——那条声明按「无效」整条丢弃：`width: var(--gone)` 让盒子退回 auto，`color: var(--gone)` 直接不画。症状是像素级的**静默变形**，与 0107 的 `params.id ?? ""` 同族：拼错的那一下不炸、不红、不进控制台，只让某一枚控件在别人眼里长得不对。本站没有 CSS 类型系统，Tailwind 只编译自己那份输入（`packages/web/styles/tw-input.css:148` 那种 `--color-rail: var(--rail-bg);` 是编译期桥，运行时不查），tsc 更看不见 `.css`——这条真空只有对账守卫能拦。

失守分四支：

- **B（硬线）**：消费一枚任何声明面都不存在的 token ⇒ 该条声明按无效丢弃。无豁免（带兜底 `var(--x, …)` 的唯一豁免是它本来就不变形）。
- **作用域臂**：`.admin-root` 局部独有的 token 被局部外的 CSS 消费（三栏拿不到它），或一枚只在 `@media` 里声明的 token 被块外消费（断点外拿不到它）。
- **暗面 parity（硬线）**：暗块「重定义」一枚浅色声明面根本没有的名字。`packages/web/public/group.css:290` 的注释明写「只重定义『值』，不新增/删任何属性」——这条散文承诺此前无人对账，本条把它变成判据。
- **A 名单线（双向）**：全局声明却运行时零消费、tw 右侧也不消费 ⇒ 死 token，有意保留才进名单带原因；名单条目重新被消费 ⇒ 名单过期红。

今天的真实读数：**242 条声明（global 130 / dark 73 / media 5 / admin-local 17 / dark-admin 17）、1,055 次消费、运行时 distinct 139 枚 = 声明 distinct 139 枚，四臂全零**——逐枚消费有声明、逐枚声明有消费。修复 = **零生产改动** + 新守卫 `test/arch/css-var-pairing.ts`（取材器 `extractVarDecls` 在 `test/arch/css-var-pairing.ts:166`、消费取材 `extractVarUses` 在 `test/arch/css-var-pairing.ts:183`、JS/HTML 面 `extractVarUsesJsHtml` 在 `test/arch/css-var-pairing.ts:207`、B 判据 `findUndeclaredUses` 在 `test/arch/css-var-pairing.ts:236`、作用域臂 `findScopeViolations` 在 `test/arch/css-var-pairing.ts:253`、暗面 parity `findDarkOnlyTokens` 在 `test/arch/css-var-pairing.ts:284`、死 token 线 `findDeclaredButNeverUsed` 在 `test/arch/css-var-pairing.ts:302`、名单双向半边 `findStaleRoster` 在 `test/arch/css-var-pairing.ts:318`、主判据 `checkCssVarPairing` 在 `test/arch/css-var-pairing.ts:343`、产物哨兵 `extractThemeLayer` 在 `test/arch/css-var-pairing.ts:441`）。

## 2. 复算：这一格是怎么被指出的

round428 侦察先排除了六条候选轴（逐条取证见 §8），锁定 CSS 变量轴后用 `.workbuddy/round428-scout/` 的探针做最终测量，阳性对照（合成 rogue / 合成死 token / 合成暗面孤儿）与阴性对照（真树四臂全零）各过一遍才动手。判据形状（0068「零命中必须先过控制组」）：

- **取材**：运行时三份手写 CSS（`test/arch/css-var-pairing.ts:53`）+ 五份非 vendor JS/HTML（`test/arch/css-var-pairing.ts:60`，实测只有 `packages/web/public/app.js:1842` 那处 `out.style.color = ok ? "var(--green)" : "";` 与同文件 :2554 的内联 `style="color:var(--ink)"` 两处真运行时消费）。CSS 先洗块注释【但保行数】——本仓 CSS 注释爱复述 token 名（`packages/web/public/group.css:292` 那一行就是散文体复述 `--rail-bg`），不洗会采出 3 条假阳，正是 round425/426 踩过的那一坑。
- **声明分域**：按【顶层块】花括号配平切块（`splitTopLevelBlocks` 在 `test/arch/css-var-pairing.ts:121`），prelude 归成 global / admin-local / dark / dark-admin / media 五域。实测五域计数 130/73/5/17/17。
- **B 判据**：消费的 token 不在「三份 CSS 声明 ∪ tw-input 右侧引用」⇒ 红，无豁免。tw-input 那半边是编译期桥（`--color-rail: var(--rail-bg);` 引的 `--rail-bg` 在 `:root` 就声明着），它是 B 的**声明侧输入**、不是消费面——`packages/web/public/tw.css` 的 theme 层今天 0 字节，所以 @theme token 一个都不进运行时声明面；守卫给产物装了哨兵（`checkCssVarPairing` 那支「theme 层开始发射」），哪天编译开始发射 `--token`，判据先红要求重钉声明面边界。
- **作用域臂**：只在 **CSS 使用点**判。JS/HTML 发射的那串字符串最终挂在 `.admin-root` 里还是三栏里由挂载点决定，静态判不了 ⇒ 判不了就不装判得了（0107 `forwardsParams` 同款显式盲区）。今天 media 域 3 枚 token（`--rail-width` / `--list-width` / `--fs-watermark`）**全是全局 token 的断点覆盖**（每枚都在 `:root` 另有一份），media-only token 0 枚；局部独有 10 枚（`--card` `--blue` `--blue-ink` `--on-blue` `--gray` `--chip` `--chip-active` `--err` `--pill-red` `--err-soft`）在 `.admin-root` 外消费 0 处。两支判据今天零命中，承重全在合成判据 ②.3/②.4 与反向自证 ④.3。
- **暗面 parity**：暗面（含暗 admin）重定义 82 枚 distinct，孤儿 0——「只重定义值」那条散文承诺今天是**成立**的，本条第一次让它可判。
- **A 死 token 线**：全局声明 ∩ 运行时零消费 ∩ tw RHS 不消费 = 0 枚。侦察期朴素尺子（不收 tw RHS 豁免、且把 `--text-xs--line-height` 这种复合名错拆成 `--line-height`）报过「48 枚死 token」，逐条考古 47 枚是 tw-input `@theme` 编译期桥、1 枚是解析假象——这就是 twRhsTokens 必须做成显式豁免输入的原因（假红比假绿贵，0007 §4.1）。

## 3. 病因：token 名分家书写，全链路没有一环会报错

- CSS 变量的「消费即依赖」在语言层面是**弱声明**：`var(--x)` 不需要预声明，未声明就整条丢弃。TypeScript、biome、Tailwind 编译、浏览器控制台四层全部沉默，tsc 根本不收 `.css`。
- 声明面与消费面物理分离：`packages/web/public/group.css:329` 的暗面 `--rail-bg` 与 `packages/web/public/group.css:589` 那条 `.nav-rail { background: var(--rail-bg); … }` 隔着 260 行，改名 diff 落在不同 hunk，人眼对账靠不住。
- 管理视图那 10 枚局部独有 token 又是一层：`packages/web/public/admin.css:67` 声明、消费同样在 `.admin-root` 树里（`packages/web/public/admin.css:73` 那一族规则）；哪天有人把 `var(--chip-active)` 抄进三栏的 `.rail-*` 规则，那格就静默拿不到值。
- 反向的「声明了没人用」同样无人守：`renderer-criteria` / `color-scale` 钉的是落点与对比度，全都预设 token 存在。死 token 不只是字节浪费——它是「改名改了一半」的化石，下一个人会照着它写出一条拿不到值的消费。

## 4. 落地：零生产改动，外加守卫与判据

- **修复**：无（今天四臂全零，无缺口可修；守卫只登记「消费 ⟺ 声明」的咬合关系，不擅动生产代码）。
- **守卫**：新增 `test/arch/css-var-pairing.ts`（两份取材器 + 四支判据 + 名单双向 + 产物哨兵）与 `test/arch/css-var-pairing.test.ts`（四段 22 发，真实树主判据那发在 `test/arch/css-var-pairing.test.ts:114`）。
- **名单**：`INTENTIONAL_UNUSED_VAR_ROSTER` 在 `test/arch/css-var-pairing.ts:230`，今天空（无死 token）；判据对它双向——命中必须在名单、条目重新被消费或不再是全局声明 ⇒ 过期红。

## 5. 判据：四段二十二发，钉「消费 ⊆ 声明，且各作用域只在拿得到它的地方消费」

`test/arch/css-var-pairing.test.ts`（① 取材面 + 真实读数 5 发、② 判据承重 8 发、③ 取材器自身的牙 5 发、④ 反向自证 4 发，共 22 发）：

| 段 | 判据 | 在最终字节上 |
| --- | --- | --- |
| ①.1 | 242 条声明按域 130/73/5/17/17 | 绿 |
| ①.2 | 消费 1,055 次 / distinct 消费 139 = distinct 声明 139 / tw RHS 49 枚 / theme 层空 | 绿 |
| ①.3 | ⭐ 四臂全零且 `checkCssVarPairing` 返回空串（轴自身闭合） | 绿 |
| ①.4 | 名单结构在场且今天为空（要豁免就得写原因） | 绿 |
| ①.5 | 三份 CSS 逐份采到声明与消费、JS 面恰 2 处（`packages/web/public/app.js:1842` 那两枚） | 绿 |
| ②.1 | ⭐ B 硬线：合成消费一枚不存在的 token ⇒ 红并点名 | 绿 |
| ②.2 | 兜底豁免：`var(--x, #fff)` 两臂都不红（兜底生效、不是变形） | 绿 |
| ②.3 | ⭐ 作用域臂·admin：局部独有 token 局部外红、`.admin-root` 内绿 | 绿 |
| ②.4 | ⭐ 作用域臂·media：media-only token 块外红、块内绿（真树 0 枚 ⇒ 全靠这发承重） | 绿 |
| ②.5 | ⭐ 暗面 parity：暗块重定义浅色没有的名字 ⇒ 红并点名 | 绿 |
| ②.6 | ⭐ 死 token 线：全局零消费且 tw 不消费 ⇒ 点名；进名单⇒绿；tw 消费⇒绿 | 绿 |
| ②.7 | ⭐ 名单双向：重新被消费 ⇒ 过期红；压根不是全局声明 ⇒ 过期红 | 绿 |
| ②.8 | 取材断了：声明面空 / 消费面空 / 产物 theme 层开始发射 ⇒ 各红在该处而非放全 | 绿 |
| ③.1 | ⭐ 注释里的假声明与假消费都不是事实，且洗注释后声明/消费行号逐行对齐 | 绿 |
| ③.2 | ⭐ JS 面整行 `//` 注释里的 var 不计、字符串/模板串里的真消费才计 | 绿 |
| ③.3 | ⭐ 显式盲区：JS 面发射的局部 token 不进作用域判据，同一 token 的 CSS 使用点照样红 | 绿 |
| ③.4 | 兜底形态识别：`var(--x, 0)` 记 hasFallback、`var(--x)` 不记 | 绿 |
| ③.5 | 顶层块归属：`@media` 内记 inMedia、含 `.admin-root` 的选择器记 inAdminScope | 绿 |
| ④.1 | ⭐ 真树抹掉 `--rail-bg` 两份真声明 ⇒ B 立刻点名它的消费线 | 绿 |
| ④.2 | ⭐ 真消费改拼 `--rail-bgg` ⇒ B 点名拼错的那个 | 绿 |
| ④.3 | ⭐ 真局部独有 `--chip-active` 拿去全局块消费 ⇒ 作用域臂点名 | 绿 |
| ④.4 | ⭐ 暗块塞一枚浅色没有的名字 ⇒ 暗面臂点名；`:root` 塞一枚零消费 ⇒ 死 token 臂点名 | 绿 |

## 6. 变异机：18 发逐线点名 + 1 控制组，判据与取材器各抹各的

对守卫**模块**抹真字节、每发单跑守卫测试（22 发）、**快照字节**回滚（不碰 git——两个新文件本轮还没提交，`git checkout --` 会把模块整个抹掉，0093–0107 反复踩的同一坑）。`.workbuddy/round428-var-mutations.mjs`：

| 发 | 变异 | 杀死的线 | 实测 |
| --- | --- | --- | --- |
| M1 | B 硬线 `rogue.length > 0` 永假 | ②.1 ④.1 ④.2 | KILLED |
| M2 | B 臂兜底 `continue` 改 `void 0` | ②.2 | KILLED |
| M2b | 作用域臂兜底 `continue` 改 `void 0` | ②.2 的 media 半边 | KILLED |
| M3 | admin 局部分支永假 | ②.3 ③.3 ④.3 | KILLED |
| M4 | media 分支永假 | ②.4 | KILLED |
| M5 | 浅色面 filter 变全集（暗面臂失明） | ②.5 ④.4 | KILLED |
| M6 | 死 token 硬线永假 | ②.6 ④.4 | KILLED |
| M6b | 名单豁免失效（一律判未入册） | ②.6 | KILLED |
| M7a | 名单「不再是全局声明」分支永假 | ②.7 | KILLED |
| M7b | 名单「已被消费」分支永假 | ②.7 | KILLED |
| M8 | 声明取材自证永假 | ②.8 | KILLED |
| M9 | 消费取材自证永假 | ②.8 | KILLED |
| M10 | 产物 theme 层哨兵永假 | ②.8 | KILLED |
| M11 | 声明行号 `+1` 偏移 | ③.1 | KILLED |
| M11b | 消费行号 `+1` 偏移 | ③.1 | KILLED |
| M12 | JS 整行注释不洗 | ③.2 | KILLED |
| M13 | `@media` 归类失效 | ①.1 ②.4 ③.5 | KILLED |
| M14 | admin-local 归类失效 | ①.1 ①.3 ④.4 | KILLED |
| K1 | 只改判据措辞「admin 局部独有」→「专属」（测试不读它） | 无 | SURVIVED（控制组如预期） |

归因按 round375 / round420–427 老规矩：ANSI 剥净后逐行匹配 `×` 那行的 it 标题，18 根真实线**各自**有独立目击者。两处值得记下：**首跑有两发存活**——M2b（作用域臂的兜底豁免）与 M11（声明行号）当时没有任何一发测试给它们喂目击者；按「剪线存活 ⇒ 先怀疑测试不承重」的规矩，补的是**测试**（②.2 加 media 兜底那一格、③.1 改成逐条锁声明行号）而不是删守卫里那两行。**M5 的写法本身是教训**：把浅色面 filter 换成 `() => true` 之后，变异机在 biome 重排过格式的字节上 `from` 串命中 0 次直接 ABORT——格式改动会让变异机的锚点全部作废，重排格式后必须重跑整台机器（本轮复跑 18+1 全过才写这一节）。剪线 19 根后两文件 SHA 快照回滚核对一致，终跑 22/22 全绿。

## 7. 红探针与坐标

红探针（最终字节 + 真语料）两枚：真树抹光 `--rail-bg` 的两处声明 ⇒ B 立刻点名 `packages/web/public/group.css:589` 那条 `var(--rail-bg)` 消费（④.1 的形状）；把真局部 token `--chip-active`（`packages/web/public/admin.css:67`）拿去全局块消费 ⇒ 作用域臂立刻点名（④.3 的形状）。两种改法各自当场红，证明尺子有牙。

坐标说明：本轮**没改任何生产源文件**，只新增两个守卫文件。该守卫**不调 `readdirSync`**——取材面是模块里写死的文件清单（`RUNTIME_CSS` 三份 + `RUNTIME_JS_HTML` 五份 + 两个 tw 路径），全部锁在 `packages/web/**` 之下，走不到 `packages/hub/src` ⇒ production-deps 的 readdirSync 登记面**不命中本守卫**（它只扫调了 `readdirSync` 的 `test/arch/*.ts`），与 `color-scale` / `space-scale` / `compact-scale` 那几族 CSS 守卫同一格，无需登记。`test/arch/doc-refs.test.ts` 的 0108 SNAP 组只钉机器可查坐标（`.css` 目标 doc-refs 的取材正则不收，见 `test/arch/doc-refs.test.ts:2240` 的先例，CSS 坐标只以散文形态出现）：三份 CSS 取材边界 `test/arch/css-var-pairing.ts:53`、JS/HTML 取材边界 `test/arch/css-var-pairing.ts:60`、块切分 `test/arch/css-var-pairing.ts:121`、声明取材器 `test/arch/css-var-pairing.ts:166`、消费取材器 `test/arch/css-var-pairing.ts:183`、JS 面取材 `test/arch/css-var-pairing.ts:207`、名单 `test/arch/css-var-pairing.ts:230`、B 判据 `test/arch/css-var-pairing.ts:236`、作用域臂 `test/arch/css-var-pairing.ts:253`、暗面 parity `test/arch/css-var-pairing.ts:284`、死 token 线 `test/arch/css-var-pairing.ts:302`、名单双向半边 `test/arch/css-var-pairing.ts:318`、主判据 `test/arch/css-var-pairing.ts:343`、产物哨兵 `test/arch/css-var-pairing.ts:441`、JS 面真消费 `packages/web/public/app.js:1842`、tw 编译期桥 `packages/web/styles/tw-input.css:148`、真实消费点 `packages/web/public/group.css:589`、暗面契约注释 `packages/web/public/group.css:290`、暗面同名重声明 `packages/web/public/group.css:329`、局部声明 `packages/web/public/admin.css:67`；台账与 INDEX 各钉同一组，判据入口 `test/arch/css-var-pairing.test.ts:114`。散文里的「断点覆盖」「换皮」等指认不带坐标、不进快照。

## 8. 记下来但没动的

- **本轮侦察排除的候选轴**（防重探）：① 前端字典键配对（`LABELS[kind]` 那族）——朴素 A 报 48 死键逐条考古全假（`state.hireSeed` 是先写后读的惰性初始化惯用法），朴素 B 在整个 label 族上被计算下标 `dict[kind]` 打瞎，牙不干净；② `CustomEvent` 名配对——全仓 0 枚自定义事件，取材面空；③ `process.env` 读取名（5 枚、且已过类型化 config 层）；④ `localStorage` 键（0 枚）；⑤ 依赖容器键配对（`Deps` 是 typed interface，tsc 已覆盖）；⑥ 图标/资源/表单控件语料——太薄或 0100/0099 已收。
- **`.css` 坐标不进 doc-refs**：它的取材正则只认 `ts|tsx|mts|cts|js|mjs|cjs|md|sql`，CSS 行号引用无法钉快照（先例见 §7）。所以本轮台账里 `group.css:290` / `group.css:589` 这类坐标是**散文形态**，不进 SNAP、也不该被误抄成快照键。
- **`@theme` 编译期桥刻意不算运行时消费**：tw-input 右侧 49 枚 `var(--x)` 是「把运行时 token 接进 Tailwind 工具类」的桥（`--color-rail: var(--rail-bg);`），它们引的 token 在 `:root` 都真声明着。把 49 枚算成运行时消费会把 B 灌成假阳（那 49 枚的声明侧输入语义在 `checkCssVarPairing` 的 `twRhsTokens` 形参上），把 @theme 声明算成运行时声明则会让 A 漏判。**成立条件是 `packages/web/public/tw.css` 的 theme 层还是空的**——哨兵（M10 那根线）就是钉这一条：哪天产物开始发射 `--token`，声明面边界须人工重钉。
- **作用域臂只判 CSS 使用点**：JS/HTML 面发射的 `var(--x)` 字符串挂在哪棵子树下由运行期挂载点决定，静态判不了 ⇒ 显式建模成 `fromJsHtml` 盲区（③.3 那发守它的边界：JS 面放行、同一 token 的 CSS 使用点照样红）。**给挂载点加建模不是本条的职责**——真要判「哪块 DOM 在 `.admin-root` 里」得建 DOM 树模型，那是另一条守卫的活。
- **暗面 parity 判「名字存在性」，不判「值该不该不同」**：值与色相的纪律归 `renderer-criteria` / `color-scale`（它们判对比度与落点名单）。两轴对同一枚 token 各判各的维度，取材在 `--x` 这个符号上重叠、判据面零重叠——别合并成一条，合并后「暗块换了个色相」与「暗块新增一个名字」会挤在同一发红里，归因变糊。
- **死 token 名单今天空，且不该轻易加格**：全局声明零消费的豁免门槛是解释（写清它留给谁、哪一轮接），不是加一行。哪天某枚死 token 真有了消费点，双向判另一半会红逼着把名单条目摘掉——名单不是黑洞。
- **与 0094/0095/0096/0099 的关系**：那一族对的是 **HTML 符号**（id / 类名 / data 属性 / 图标名）的「写了没人用 / 用了没人写」，本条对的是 **CSS 符号**，语料面零重叠；与 0106/0107 一样，取材可以在同一个文件上重叠，判据面必须各守一根线。

## 9. 实跑读数

全量读数（在最终字节上跑；INDEX 被 check-gate 与 verify 都读，门禁绿后再改它即作废判据）：

- vitest 全量（`--exclude "test/e2e/**"`）：本条守卫 1 文件 22 发；守卫单文件 22/22。
- 轴自身复跑：242 声明（130/73/5/17/17）/ 1,055 消费 / distinct 139 = 139 / tw RHS 49 / theme 层空 / 四臂全零 ⇒ `checkCssVarPairing` 返回空串。
- e2e 全量：76 passed（exit 0），本轮 e2e 面零改动。
- lint：两个新文件 `biome check --write` 后 0 诊断（首版 `while ((m = RE.exec(…)))` 触发 3 条基线外 `noAssignInExpressions` error，按规矩改代码成 `matchAll` 而不是登记 LINT_BASELINE），全树 biome 净新增 0 error。
- production-deps：本守卫不调 `readdirSync`，登记面不命中（§7 已写明理由）；test-type-baseline 保持 0 类型错。
