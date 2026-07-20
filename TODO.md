# TODO / 工作记录 — feat/recall-batch-carrier

> 运行态记录：真机验证发现 + 待办。正式测试报告见 `docs/report/`。

---

## 工作记录 — 注入策略拓扑化（override 形态 + 配置驱动状态 + P-Pi pilot）

> 状态截至 2026-07-21。分支 `main`。全量校验 **`pnpm run check`**（自 `db5b6bd` 起测试不再依赖调用方环境，**旧口诀 `X_KB_DIR=` 前缀已不需要**，且该前缀在 Windows cmd 下本就不可用）。

### 已完成（均已提交、全量 check 绿、零 adapter 运行时改动）

- **override `{when, then}` 形态 + 按-when 合并**：条目收敛 `{when, then}`；extends 按 when 键合并（同 when 整项替换 / 新 when 追加 / base 独有保留）；`injection-policy --explain`；schema 拒平铺残留护栏。设计 `docs/design/2026-07-20-override-when-then-merge.md`。
- **注入配置驱动状态基建**：能力矩阵加 `configDriven`（supported 格）/`roadmap`（unsupported 格）字段；`deriveInjectionStatus()`；投影输出 `configDriven`；`injection-policy --explain`/`--status` 显阶梯（`— / 🚧 / 🔒 / ⚙`）；状态文档 + 表镜像测试。架构 `docs/architecture/injection-config-driven-status.md`；计划 `docs/plans/2026-07-20-injection-config-driven-status-infra.md`。
  - **当前矩阵：pi 列三格全 ⚙**（`bootstrap`/`menu`/`staleness`，迁移轨走完）；claude/kimi 已接线格仍 🔒；4 格 `🚧/🚧°`（能力有/待核、未实装）。`node cli/kb-cli.mjs injection-policy --status` 可看。

### ✅ 已完成：P-Pi pilot —— `pi.staleness` 真配置驱动（首个翻 ⚙）

计划 `docs/plans/2026-07-20-pi-staleness-config-driven.md`（已含 5 Task）：

- [x] **Task 1** 纯映射 helper `extension/core/kb-injection-consume.mjs` + 入 check 链 — 提交 `77b39d8`
- [x] **Task 2** 修 `.kb-topology.base.yaml` pi override 为忠实镜像（补 `volumeUnit:bytes`/`8192`/`24576`）+ parity 断言 — 提交 `d3d6cc0`（`injection-policy.test.mjs` 16 passed）
- [x] **Task 3** `extension/pi/index.mjs` 的 `agent_end` 改读投影（`mode`/`volumeUnit`/阈值 + env 兼容 + `KB_INJECTION_POLICY_JSON` stub seam + 投影不可用退回现状）— 提交 `6b369be`（`debt-pi.test.mjs` 9 ok）
  - **计划偏差**：计划里的 turns 用例与决策 D-M-env 自相矛盾（测试全局设 `KB_DEBT_THRESHOLDS=500,1500`，env 压过投影 → 投影 `arm:2` 被盖，turns 下 debt=2 永远够不到 500）。修法：该用例内临时 `delete` env、末尾复原。副作用是用例更强——同时证明 turns 单位与投影阈值都真驱动。
- [x] **Task 4** 翻 `pi.staleness` 格 🔒→⚙：常量 `configDriven`→`true` + 状态文档表 + 基建 Test 12 断言 — 提交 `a59c08e`（`injection-policy.test.mjs` 16 passed，含表镜像 Test 13）
- [x] **Task 5** 文档对齐（注入设计 §七 加「✅ 已闭环」行 / §十二 落差表 #7 + turns 待定；base.yaml 顶部注释）— 提交 `a76ab64`

**✅ 真机验证（2026-07-20，pi 0.80.6，`pi -e <repo>/extension -p … </dev/null`，`KB_DEBT_DEBUG=1`）**——补上「全部测试走 stub seam、真实 spawn 路径零验证」的缺口：

| 场景 | base.yaml pi override | `agent_end` dbg 行 | 结论 |
| --- | --- | --- | --- |
| 原样 | `enabled: true` | `volume=862 mode=emit … inject=no` | **spawn 真通**（非 `mode=fallback`）；单位确为 bytes，与 Task 2 镜像一致 |
| 临时改 | `enabled: false` | `volume=2297 mode=shadow … inject=no` | **改 yaml 真改行为**（emit→shadow），零代码改动；CLI 投影同步 `"mode":"shadow"` / `"configDriven":true` |

（第二次为一次性实验，已 `git checkout` 还原，工作树已复核干净。）

> **为什么必须真机验**：`loadStalenessPolicy()` 失败时按设计吞错返 `null` → 完全退回硬编码。**该失败完全静默**——单元测试因 stub 了 spawn 而全绿、`--status` 照样显示 ⚙、pi 行为看似正常。即「配置驱动在生产里彻底失效」与「一切正常」在可观测面上不可区分，只有真机 `mode=` 字段能分辨。后续 adapter 迁移（P-CC / P-Kimi-mig）**必须各自补这一条**，不可靠单测结论。→ 已由下方断链告警把这条静默失效变成可观测。

### ✅ P-Pi 迁移轨走完：`bootstrap` / `menu` 也翻 ⚙ — 提交 `aabed52`

`injection-policy --status` 的 pi 列现已**无 🔒**（`bootstrap`/`menu`/`staleness` 全 ⚙）。

- 加载器由 staleness 专用改为**缓存整份投影 kinds + `kindPolicy(kind)`**（`loadStalenessPolicy` → `loadInjectionKinds`，会话内仍只 spawn 一次）；断链守卫随之覆盖三格。
- **语义不对称（易写错，已落成断言）**：`bootstrap` 是主路、`menu` 只是 core 失败时的降级支路（injection-contract 不变量 4）——关 menu 只掐降级、**不得误伤主路**；二者无记账语义故**无 shadow 态**，非 emit 即不发。
- base.yaml **无需改**：baseline `enabled:true` 投影到 pi 即 `emit`，与现状天然一致（不同于 staleness 曾静默继承错值）。
- 真机：A 组正常注入零告警；B 组改 yaml 关 bootstrap → `injected 计数 0`（投影 `mode=off`），已还原。
- **守卫首次真抓到东西**：翻格后 `断链不误报` 用例红——其 stub 只给一个 kind，守卫如实报另两格断链。**守卫对、fixture 不真实**（真实投影总是全给），修的是 fixture。

### ⏸ P-Pi 接线轨（`nudge` / `flowGate`）—— 按决策押后，但**前置已清、勿再调研**

2026-07-20 核实：**三项 API 在实装 pi 0.80.6 全部可用**，接线无技术障碍，押后纯属优先级：

| 能力 | 证据（实装 0.80.6） | 用途 |
| --- | --- | --- |
| `agent_settled` | `dist/core/extensions/types.d.ts:858` 可 `pi.on()` 订阅 | nudge 正确触发点（`agent_end` 会被 followUp 反复触发→回环） |
| `ToolCallEventResult.block` | 同文件 `:766-769` | flowGate 硬闸 |
| `sendMessage` `deliverAs:"followUp"` | 同文件 `:290-292` | nudge 续跑 |

> **两个踩过的坑，别重蹈**：
> ① 机器上存在**多份** `@earendil-works/pi-coding-agent`——`@capyup/pi-goal` 等包各自嵌套 **0.74.0**，实装的 0.80.6 在 `<nvm>/node_modules/` 顶层。查 API 前先按 version 排序定位，否则会误判「新 API 不存在」（本轮就误判过一次）。
> ② **DeepWiki 在此题上答错**（称 `agent_settled` 未经 `pi.on` 暴露）——它索引仓库 main，与本地实装版本可能不同代。涉及「这台机器上能不能用」时，**本地类型定义是更高权威**。
>
> 接线时纯核心已现成、宿主无关：flowGate 用 `core/kb-gate.mjs` 的 `isFlowNextCommand`/`buildPreToolDecision`（claude/kimi 在用）；nudge 用 `kb-debt-core.mjs` 的 `evaluateFlowStall`（claude 在用）。pi 只缺 I/O 接线。

### ✅ 配置驱动断链告警（承上：把静默失效变可观测）— 提交 `2c2669e`

- **纯谓词** `isConfigDriveBroken(host, kind, policy)`（`extension/core/kb-injection-consume.mjs`，零 I/O，各 adapter 复用）：矩阵声称该格 ⚙ 却没载到投影 → true；非 ⚙ 格 / 未知 host/kind 一律 false（不误报、不炸）。
- **pi 接线**：断链时 `writeLog` 一行 `WARN config-drive-broken pi.staleness …`（含排查命令）。**刻意不走 `dbg()`**——`dbg` 由 `KB_DEBT_DEBUG` 门控、生产默认关，走它等于没喊。
- 测试：`injection-consume` 5 ok（谓词真值表）、`debt-pi` 11 ok（含「必须留痕且不被 DEBUG 门控」「投影正常零告警」两例）。

**真机三组（2026-07-20，pi 0.80.6）**：

| 组 | 条件 | 结果 |
| --- | --- | --- |
| A | 仓内正常 | `mode=emit`，**零告警**（不误报） |
| B | 仓外跑（无本仓 CLI/拓扑 = spawn 失败等价物）+ DEBUG 开 | `mode=fallback` + **WARN 出现** |
| C | 同 B，但 `KB_DEBT_DEBUG` 未设（生产默认） | 全部 dbg 行消失，**日志只剩 WARN 一行** —— 既证不被门控，也证信噪比 |

**给后续 adapter 迁移的现成配方**：迁完调 `isConfigDriveBroken(<host>, <kind>, policy)` + 无条件留痕，并照 A/B/C 三组补真机（B 组制造断链的最省事法：仓外目录跑宿主）。

**pilot 结论**：config→投影→adapter 闭环已跑通（含真机）。pi 的 staleness 强弱/单位/阈值现由 `.kb-topology.base.yaml` 的 `cli.hook.injection.staleness` 驱动，改 yaml 即改行为，无需动代码。`KB_DEBT_THRESHOLDS` env 过渡期仍压过投影（后续单独一版再删）。

> **遗留（非阻塞）**：`docs/design/2026-07-20-override-when-then-merge.md:200` 的非目标段仍写「adapter 仍走各自硬编码默认」——那是该设计自身的范围声明（写作时为真），未随 pi 迁移更新。故意不改：逐份回溯历史设计文档正是本仓靠「代码=真相 + 镜像测试」要避免的文档跑步机。

### ▶ 下一条线：Kimi（2026-07-21 起）

pi 列已收干净，切 Kimi。该列现状 `bootstrap 🔒 · menu 🔒 · staleness 🚧° · nudge 🚧° · flowGate 🔒`，分两轨：

- **迁移轨（🔒→⚙）P-Kimi-mig**：`bootstrap` / `menu` / `flowGate` 三格。复用 `kb-injection-consume.mjs` + `isConfigDriveBroken` 守卫；照 P-Pi 的形状走（**含 A/B/C 真机三组，不可只靠单测**）。注意 kimi 是 **command hook**（进程外、恒 exit 0），不是 pi 那种进程内 extension，I/O 形态不同。
- **待核轨（🚧°）**：`staleness`(turns 路径能否解锁) / `nudge`(global 降级)，需先核实载体，非纯接线。

另有两项 Kimi 真机欠账（见下方「待办」）：path 节点消费行为、flow 硬闸端到端 live。

### Backlog（未排期）

- **validate 的 inert / 未实装 INFO 提示**（基建非目标；需给 `validateInjectionPolicy` 加独立 notices 通道、勿污染 errors[]）。状态文档 §六 末项 `- [ ]`。
- **其余 adapter 迁移轨**（🔒→⚙）：P-CC（claude 全 kind，冻结后迁）。P-Kimi-mig 已提为当前线，见上。复用 `kb-injection-consume.mjs`。
- **接新行为轨**（🚧→🔒）：pi nudge/flowGate 接线、kimi staleness(turns)/nudge(global) 降级接线、Codex 整机。见注入设计 §七 P1/P3/P4。
- **pi turns 切换**：pilot 只镜像 bytes 现状；切 turns 是独立调优（迁移完成后一次 yaml 编辑）。

---

## 工作记录 — feat/cli-sync-plugin（x-kb-sync 拓扑云同步插件）

> 状态截至 2026-07-16（收工存档）。设计 `docs/design/2026-07-16-cli-sync-plugin.md`；计划 `docs/plans/2026-07-16-cli-sync-plugin.md`（14 Task，每步含完整可跑代码，照做即可）。worktree `.worktrees/feat-cli-sync-plugin`。

**目标**：外部子命令插件 `x-kb-sync`，把当前库 `.kb-topology.yaml` 经 `gh` push/pull 同步到私有 gist，push/pull 前跑三方冲突分析，冲突可 `--force` 或物化交任意外挂分析。

### 已完成（代码，`node tests/plugin-sync.test.mjs` = 25 passed，均已提交）
- **Batch A**：插件骨架（manifest/help/裸调）+ 接进 `check`；`util`（sha256/原子写/备份）；`locate`（X_KB_DIR/仓根定位）。
- **Batch B**：`conflict`（三方 `analyze` + `decidePush`/`decidePull` 纯函数）；`state`（sidecar `.kb-sync/` state.json + base.yaml 缓存）。review 加固：sidecar 原子写、`readBaseCache` 容错、决策全 verdict×force 用例。
- **Batch C**：`gh` 缝（`runGh`/`GhError`/`ensureOk`）；`gist` provider（create/edit + `gh api` pull/describe + webUrl）；providers 注册表；`repo-id`（repo-url 派生精简 id）。review 修 Task 6 edit 分支去二次 `api()`（原计划自撞测试）。
- **两处设计追加（已并进代码+设计+计划）**：
  1. push/pull **三方冲突分析闸**（五态判定；冲突 `exit 3` + 物化 `.remote`/`.base` + `--json` 契约）；冲突除 `--force` 外可 `--analyze <cmd>` 交任意外挂。
  2. gist 文件名 = `kb-topology.gh-<repoId>.yaml`（`gh-`=provider 标签；`<repoId>` 由 repo-url 派生：自识别 / 防拉错仓 / 一 gist 多仓前向兼容；非点名顺带绕开 dotfile 坑）。

### 待办（下次继续，按计划 Task 顺序；两段审查已切「一次性到底 + 末尾终审」档）
- [ ] Task 7 `materialize`（冲突物化 + `--analyze` 钩子）
- [ ] Task 8 `status` 命令
- [ ] Task 9 `push` 命令（核心）
- [ ] Task 10 `pull` 命令（核心：备份 + 原子写 + `x-kb validate`）
- [ ] Task 11 `open` / `unlink` 命令
- [ ] Task 12 bin 分发接线（含 repo-id → defaultFilename 线程化）+ 经宿主 e2e
- [ ] Task 13 `.gitignore` 工作文件 + 插件 README + `docs/guide/cli/sync-plugin.md`
- [ ] Task 14 真机核 `gh gist create/edit-from-stdin` 语义（需 `gh auth`）+ `pnpm run check` 全绿
- [ ] 整分支终审（Batch C code-review 未跑，并入终审）+ 合并决策 `feat/cli-sync-plugin` → main

### 恢复方式
- 跑测试：`node tests/plugin-sync.test.mjs`（当前 25 passed）；全量：`pnpm run check`。
- 已落模块：`plugins/x-kb-sync/{package.json,bin/x-kb-sync.mjs,lib/{util,locate,conflict,state,gh,repo-id}.mjs,lib/providers/{gist,index}.mjs}`；待落：`lib/materialize.mjs`、`lib/commands/{status,push,pull,open,unlink}.mjs`、bin 真分发。

---

## 真机验证记录

### pi · N=1 · 2026-07-15（「前端单元测试要注意什么？」→ consumer-fe-unittest）

- **环境**：`KB_CLI_PATH=<worktree>` 重定向 + `pi -e <worktree>/extension` + consumer 拓扑；`resolved_path` 带 worktree 前缀，确认跑的是**新码**（非全局旧 main）。
- **结果**：`next_action = consume_nodes`，4 节点全给（不再 flow_start）。
- ✅ **赢**：019f6436 丢的 `xbasalt-recall` / `business-fe-unittest`（**内联 payload**）自动落进 JSON、被消费；consumer 测试规范（`npm run test:jest` 坑、`__tests__/` 收口）进了答案，`[by=consumer]`。
- ⚠️ **残留**：2 个 **path 节点**（`kb-recall` / `kb-plan`，resolved_path 型）只拿路径没 `read`（挑食，违「不得只挑子集」）；`xbasalt-recall` 的「跑 x-basalt」动作只看不做；仍猜动词（`x-kb run`、漏 `--json`）；无 `[kb-routing]` 审计行。
- **结论（N=1，方向性、非稳定率）**：**批量对内联 payload 有效、对 path 仍漏。**

### cc（Claude Code / sonnet）· N=1 · 2026-07-15

- **环境**：同 pi + `--plugin-dir <worktree>/extension` + `--add-dir /path/to/x-kb`；`resolved_path` worktree 前缀确认**新码**。
- **结果**：`consume_nodes`，**仅 3 个工具调用，干净利落**：
  1. `x-kb scenario frontend-unit-test --json`（**直奔正解，零猜动词**）
  2. `Read …/kb-recall/SKILLS.md` ✅
  3. `Read …/kb-plan/SKILLS.md` ✅
- ✅ **全消费**：2 个 path 节点都 `read`（**pi 跳过的**）、`business` 内联 payload 消费、**执行了 x-basalt 动作**（pi 没做）、**打了 `[kb-routing]` 审计行**、**零猜动词**。
- **结论**：前沿模型（sonnet）对 `consume_nodes` **完整照做**。

### 跨模型结论（各 N=1）

- `consume_nodes` 机制两宿主都通（新码经 worktree 前缀确认）。
- **019f6436 的漂移（丢 `xbasalt`+`business`）已修** —— 两模型都消费了这俩**内联 payload**。
- **前沿（cc/sonnet）**：全消费 + 审计行 + 零 fumble。**弱模型（pi）**：内联 payload 消费（核心修复），但 path 节点仍跳、无审计、猜动词 —— 残留弱模型漂移。
- 正好印证 deep-research：**弱模型漂移、需更多信号/强制；前沿模型更服从**。批量披露对**内联**普遍有效；**path 型**在弱模型上仍靠自觉。

## 待办

- [x] 出稳定率 ✅（隔离自动化实跑 pi/deepseek-v4-flash · N=5 → **2/5**）：consume **5/5**（批量披露铁稳）、routingHit 4/5、!verbFumble 3/5、**auditLine 2/5（最弱）**。→ 核心 consume 机制稳，拖稳定率的是 `[kb-routing]` 审计行注入力度（下一个该动的杠杆）。
- [ ] 设计取舍：path 节点是否 resolve 成内联以抗挑食（token 权衡）
- [ ] **Kimi 宿主：`kind:prompt`+`path` 节点（resolved_path）消费幂等性验证**（补 pi/cc path 节点矩阵的缺失宿主）
  - 机制已证**构造上幂等·宿主无关**：`scenario --json` 的 `consume_node.node.resolved_path` 是**绝对路径**（实测 kb-plan → `/path/to/x-kb/skills-def/skills/kb-plan/SKILLS.md`），消费=模型读该文件（纯 read、无副作用→幂等；任何带 Read 工具的宿主皆可）。kb-recall/kb-plan 等 kb-* 领域 skill 均此形，**不装宿主 skill**（`skills-def/skills/INSTALL.md`：就地披露消费；且 Kimi 恰扫 `~/.agents/skills` / `.agents/skills`，入口 skill 用现有 `setup-skills -a agents` 即覆盖）。
  - 待验（**行为**，非机制）：Kimi 模型是否**真照 resolved_path 去 read 并消费**——落在 pi 档（挑食·只拿路径不 read，见上文 §pi N=1）还是 cc/sonnet 档（完整 read，见 §cc N=1）。Kimi adapter 已合 main（`docs/design/2026-07-17-kimi-code-extension-adapter.md`），bootstrap 真机验过，但 path 节点消费行为**尚无 Kimi 数据点**。
  - **evals**：external-evals 加 **kimi host target**（现只有 pi/ds N=5），跑 consume / path-node-read / auditLine 打分，把 Kimi 补进 pi/cc 矩阵；与上一条「path→内联」取舍联动决策。
  - ✅ **harness 已建 + 首个数据点（2026-07-17）**：external-evals `feat/kimi-host` 加 `DRIVERS.kimi`（解析 `-p --output-format stream-json` 的 stdout；kimi 无 session-dir）；注入靠全局 managed 插件。种子 `routing/frontend-unit-test`（**内联 payload**，非 path 节点）Kimi k3 **N=5 → pass 3/5**：routingHit **5/5** · auditLine **5/5** · !verbFumble **5/5** · flowClear 5/5 · **consume 3/5（瓶颈）**。与 pi/ds（2/5；consume 5/5、audit 2/5）**呈反相**：Kimi 路由/审计铁稳、**内联 payload 消费复述丢 marker**。report：`external-evals/reports/2026-07-17T07-31-35-069Z.json`。
  - ⚠ **仍缺**：`resolved_path` **path 节点专用场景**（种子库无，`README` 标"待补 path-挑食"）——(d) 的 path 挑食问题要新场景才有 Kimi 数据；本次测的是内联 payload。
- [ ] **Kimi 宿主：flow 硬闸端到端 live（gate 真 deny）** —— at evals（挂同一 kimi host target），承接桶对齐修复 `508fa5e`
  - 已验：**桶对齐**（真 `attention`：buggy `kimi-<sid>`→menu、fixed `default`→nudge，见 `docs/design/…kimi-code-extension-adapter.md` §五-补）+ **deny 逻辑单测**（`tests/kimi-hook.test.mjs`）。**缺**：端到端——模型真跳一个未过闸 `gate:true`+`enforce:hook` 节点 → hook 真 `permissionDecision:deny`。
  - fixture：base 拓扑无 gate 节点 → external-evals 需备一个含 gate 节点的最小拓扑 + 起一个 default 桶 gate 实例，再经 Kimi 跑 `x-kb flow next` 观察是否被拦。
  - 注：Kimi flow **只落 `default` 桶、无隔离**（设计 §五-补）——evals fixture 须单会话/单仓，或手动 `KB_FLOW_SESSION=<唯一> kimi` 隔离，避免跨 case 串桶。
- [ ] N1 `tracked` carrier / 渐进批量（宿主探测 + `kb_ref` + tracked+flow 共存）
- [ ] 定义「x-kb → x-basalt chat」明确触发流程：拓扑加召回节点（`script`/`run-node` 跑 `x-basalt chat --quiet`），让 `xbasalt-recall` 从「只看不做」变确定性执行，不靠模型猜动词
- [ ] 端到端验证 AI-call `x-basalt chat --quiet` / `--json` 只回摘要、隐藏 plan→act→observe 过程：x-basalt 层已确定性证实（`--quiet` → 0 过程行、stderr 空、纯答案，保留 no-recall/exhausted 限定）；缺 pi/agent 经 x-kb 触发这条链路的 e2e，确认吞进模型上下文的 tool 结果纯净（pi bash 合并 stdout+stderr，故必须靠 `--quiet` 而非 stderr 分流）
- [ ] 提交/合并决策：`feat/recall-batch-carrier` → main
