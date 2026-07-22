# TODO / 工作记录 — feat/recall-batch-carrier

> 运行态记录：真机验证发现 + 待办。正式测试报告见 `docs/report/`。

---

## 工作记录 — 注入策略拓扑化（override 形态 + 配置驱动状态 + P-Pi pilot）

> 状态截至 2026-07-21。分支 `main`。全量校验 **`pnpm run check`**（自 `db5b6bd` 起测试不再依赖调用方环境，**旧口诀 `X_KB_DIR=` 前缀已不需要**，且该前缀在 Windows cmd 下本就不可用）。

### 已完成（均已提交、全量 check 绿、零 adapter 运行时改动）

- **override `{when, then}` 形态 + 按-when 合并**：条目收敛 `{when, then}`；extends 按 when 键合并（同 when 整项替换 / 新 when 追加 / base 独有保留）；`injection-policy --explain`；schema 拒平铺残留护栏。设计 `docs/design/2026-07-20-override-when-then-merge.md`。
- **注入配置驱动状态基建**：能力矩阵加 `configDriven`（supported 格）/`roadmap`（unsupported 格）字段；`deriveInjectionStatus()`；投影输出 `configDriven`；`injection-policy --explain`/`--status` 显阶梯（`— / 🚧 / 🔒 / ⚙`）；状态文档 + 表镜像测试。架构 `docs/architecture/injection-config-driven-status.md`；计划 `docs/plans/2026-07-20-injection-config-driven-status-infra.md`。
  - **当前矩阵：claude / pi / kimi 三列各五格全 ⚙**（kimi `staleness`(turns)/`nudge`(global) 于 2026-07-21 收尾，见 `docs/plans/2026-07-21-kimi-injection-migration.md`）。**全矩阵无 🔒 无 🚧**。`node cli/kb-cli.mjs injection-policy --status` 可看。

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

### ⏸ P-Pi 接线轨（`nudge` / `flowGate`）—— 按决策押后，**非能力障碍**

2026-07-20 已逐条核实所需宿主 API 在实装 pi 0.80.6 全部可用，接线无技术障碍，押后纯属优先级。
**能力证据与核实方法已归档进文档，勿再重跑调研**：

- 三项 API 的行号证据 → `docs/architecture/injection-contract.md` §已知分歧「pi 无 nudge / flow-gate」条
- 核实方法与两个坑（同名包多版本、DeepWiki 与本机不同代）→ `docs/guide/cli/extension-dev.md` §核实宿主 API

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

### ✅ P-Pi 接线轨走完：`nudge` / `flowGate` 从 🚧 直通 ⚙ — 提交 `1b273a8`+`93dc8b2`

pi 成为**首个整列 ⚙** 的 adapter。两个 kind 一轮内走完 🚧→🔒→⚙。

- **flowGate**：挂 `tool_call`，零拷贝复用 `core/kb-gate.mjs` 的 `buildPreToolDecision`（与 claude/kimi 同一份判定），命中返 `{block:true, reason}`。
- **nudge**：挂 **`agent_settled`（不是 `agent_end`）**——后者按每个 low-level run fire、`sendMessage(followUp)` 会再触发它，**挂错必自激回环**。
- **防回环两层**（结论已落 `docs/architecture/injection-contract.md` §已知分歧）：① 纯函数层 `evaluateFlowStall` 的 `staleTicks === stallTicks` **严格相等**（既有、非本次新增，**改成 `>=` 即引入回环**）；② adapter 的 `nudgeInFlight` 兜底（`persist()` 吞错时第一层失效）。与 CC 侧 `stop_hook_active` **机制不同，勿互相照搬**。
- 事件由 `base.yaml` 的 `host:pi` override 钉成 `agent_settled` / `tool_call`（默认值是 Claude 形状的 `Stop` / `PreToolUse`）。

**真机五组**（pi 0.80.6，`--dev` 会话加载 + `KB_CLI_PATH` 重定向）：A 仓内零告警 / B 仓外断链出 **5** 条 WARN（新增 `pi.nudge`·`pi.flowGate`）/ C 关 DEBUG 仍出 5 条且 dbg 归零 / **D 真拦一次 `tool_call`**（模型收到硬闸原文）/ **E 真发一次 nudge**（`staleTicks` 0→1→2 触发，第 4 轮 `nudgeInFlight cleared, skip`，5 轮总触发 = 1，两层防回环live 验证）。

> 欠账（非阻塞）：D 组的 attention 走 `KB_ATTENTION_JSON` seam，`tool_call` 内那次 attention CLI spawn 的活体路径未单独覆盖（与已覆盖路径同为 `fetchKbJson`）。

### ▶ 下一条线：Kimi（2026-07-21 起，当日收完）

pi 列已收干净，切 Kimi。该列原状 `bootstrap 🔒 · menu 🔒 · staleness 🚧° · nudge 🚧° · flowGate 🔒`，分两轨：

- ~~**迁移轨（🔒→⚙）P-Kimi-mig**~~ → 已走完（三格已翻 ⚙，见 `injection-policy --status`）。遗留两项转下方「待办」。
- ~~**待核轨（🚧°→⚙）**~~ → 已走完（2026-07-21，`docs/plans/2026-07-21-kimi-injection-migration.md`）：`staleness` 走 turns 解锁（Stop deny-JSON 注入/记账同落 Stop，默认 shadow）；`nudge` 以 `scope:global` 降级接线（默认 `enabled:false`=shadow 不推，须显式 opt-in）。kimi 列五格全 ⚙。

两项 Kimi 真机欠账已于 2026-07-21 验完（flow 硬闸端到端 live、path 节点消费行为）；剩余只是把 path 节点场景补进 evals 种子库，见下方「待办」。

### Backlog（未排期）

- **validate 的 inert / 未实装 INFO 提示**（基建非目标；需给 `validateInjectionPolicy` 加独立 notices 通道、勿污染 errors[]）。状态文档 §六 末项 `- [ ]`。
- ~~**其余 adapter 迁移轨**（🔒→⚙）~~ → 已走完：P-Pi、P-Kimi-mig、P-CC 三轨均已落地，已接线格无 🔒 剩余。遗留项转下方「待办」。
- **接新行为轨**（🚧→🔒）：~~pi nudge/flowGate 接线~~（已走完，见下「P-Pi 接线轨」）、~~kimi staleness(turns)/nudge(global) 降级接线~~（已走完，⚙ 直翻——矩阵翻格与接线同计划落地）、Codex 整机。见注入设计 §七 P3/P4。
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
  - 补证据（2026-07-21，claude 真实会话 `--resume 25ce1ed5` 回放）：**漂移不止弱模型**——claude 机制执行全对（bootstrap 一次性、直奔 `scenario --json`、`consume_node` 全消费、单跳正确地未起 flow），但审计行自报 `recall=flow`，实际单跳无 flow、应写 `recall=single`。优化点：审计行 recall 档位（none/single/flow）的自报准确率。
- [ ] 设计取舍：path 节点是否 resolve 成内联以抗挑食（token 权衡）
- [x] ~~**P-Kimi-mig 遗留**：`tests/kimi-hook.test.mjs` 假投影的 `configDriven` 仍写 `false`~~ → 已修（bootstrap/menu/flowGate 翻 `true`，staleness/nudge 本就 🚧° 保持 `false`）。
- [x] ~~**P-CC 遗留（同上同类）**：`tests/claude-hook.test.mjs:76` 假投影里 `flowGate.configDriven` 仍写 `false`~~ → 已修（翻 `true`）。两条一并清账：kimi-hook 13 ok、claude-hook 29 ok、全量 `pnpm run check` 绿。
- [x] **P-CC 真宿主端到端五格全绿（2026-07-21）**：claude 五格配置驱动的真宿主端到端已双证。
  - bootstrap + staleness(shadow)：`--resume 25ce1ed5` 真实会话回放坐实（窗口内 `claude-inject.log` 零 WARN → 投影真被读取非 fallback；bootstrap 注入真进模型上下文且被遵守；staleness 无注入且 debt 状态文件会话末在记账）。
  - menu / nudge / flowGate：harness `integration-tests/claude-injection.token.ittest.mjs`（`pnpm run ittest:token:claude-injection`，分支 `test/claude-injection-e2e`）**逻辑（确定性 7/7）+ 管道（live 3/3，真 CC 2.1.206 OAuth）双证**：menu 51s（回显 secret）/ flowGate 48s（deny→flow 未推进）/ nudge 39s（停滞 3 turn→inject.log 出 nudge 行）。两个首跑未知均证成立：`--plugin-dir` headless 免信任 fire hook、`--resume` 稳定复用 session_id。live 修正：`--output-format json` 是**事件数组**非顶层对象（取 `result` 事件）；授权走 `~/.claude/.credentials.json` 无需 `ANTHROPIC_API_KEY`。报告 `docs/report/2026-07-21-claude-injection-real-host-harness.md`。
- [x] ~~**210-WARN 断链首抓待排查**~~ → 已排查+修（2026-07-22，分支 `fix/injection-notopo-warn-label`）。**根因**：`/tmp/kb-debt/claude-inject.log` 全 395 行皆断链**①**（另有 05:34 一段 185 行），零成功注入 = 某 claude 会话把全局装的扩展跑在**无可达 x-kb 拓扑的 cwd**（消费仓未接 x-kb / 非 wired 目录）；本机全局 `x-kb` 正常，排除 CLI 不可达。**守卫工作正常**（把 100% 静默退回硬编码变可观测，首抓成功）。**标签缺陷**：`runKbCliJson`/`fetchKbJson` 在 `status!==0` 一律返 null，把 CLI 的 exit-1 body（`{ok:false, 拓扑文件不存在}`）丢掉 → 「无拓扑」与「真 CLI 失败」塌成同一 proj===null、都报①的误导文案「改 `.kb-topology.yaml` 不会生效」（该文件根本不存在）。**修法**：core 加纯函数 `classifyInjectionLoad`（5 桶：ok / no-topology / cli-error / cli-unreachable / no-injection-block）+ `configDriveBrokenNote`（成因→准确文案，替代三宿主各自硬编码）；三宿主加 `loadInjectionProbe`（保留 exit-1 body）。**真机双证**：claude + kimi 真 hook + dev CLI 在真无拓扑 cwd → 5 行皆「未接入 x-kb 拓扑」、0 行「改 .kb-topology.yaml」；健康仓零误报。`pnpm run check` 全绿。
  - **欠账（非阻塞，本次故意延后）**：① 投影级失败仍按 ⚙ 每格刷 ×5（未塌成 ×1）、跨触发未 session-dedup（×42）——`kimi-hook.test.mjs:358-359`/`debt-pi.test.mjs:270` 依赖 `<host>.<kind>` 标签，塌行需重排语义，作独立降噪项。② pi 真 spawn 路径未单独 standalone 真机驱（probe 与 claude/kimi 同一份代码 + 单测绿 + claude/kimi 真机，pi 单测走 parsed-stub）。
- [ ] **Codex 复用 claude 列未真机验**：已决策「codex 不单列、注入策略即 `host:claude` 投影」并写进 `injection-contract` §Codex；但 Codex 侧未跑隔离 `CODEX_HOME` 的端到端。风险点：`kb-codex-hook.mjs:57` 在 Stop 强开 `KB_DEBT_EMIT`，本轮已确认该 env 压过投影、故 Codex staleness 语义保住，但该结论来自读码 + claude 侧真机，非 Codex 真机。
- [ ] **claude staleness 仍 shadow**：`base.yaml` 的 `host:claude` override 是 `enabled:false`（记账不推），与 pi 的默认开不对称。迁移只做了「配置驱动」不改取值，是否要开是独立的调优决策（现在改一行 yaml 即可，无需动码）。
- [ ] **P-Kimi-mig 未验证**：配置驱动五格（2026-07-21 由三格扩为五格，+staleness/nudge）未经真 Kimi 宿主端到端。已验的是直喂 hook 的真实 spawn 路径（A/B/C/D 四组，含「只改 yaml 即改行为」）与进程级测试（fake CLI seam）；「Kimi 真把 hook stdout 追加进上下文」沿用既有结论，未随本轮重测。**Stop deny-JSON 的「阻断 Stop、reason 写回上下文让模型继续」真机语义未验**（文档契约与 PreToolUse 已验证用法同款，但 Stop 上是否等同 CC block 继续未实测）。
- [ ] **kimi staleness 开量与 nudge opt-in 是独立调优决策**：staleness 骑 baseline `enabled:false`=shadow（照记账不推）、nudge 加 kimi override `enabled:false`=shadow（照测不推）。开量（改 `enabled:true`）是后续独立调优，现在改一行 yaml 即可，无需动码（同 claude staleness 条目口径）。
- [ ] **evals 种子库补 `resolved_path` path 节点专用场景**（`README` 标「待补 path-挑食」，现有种子全是内联 payload）。
  - 已知（2026-07-21 临时 fixture，**N=1**）：Kimi k3 对 path 节点**落 cc 档·完整 read**，非 pi 档挑食——探针文件埋校验码 + 标题计数，模型两项都答对。但那是 scratchpad 一次性 fixture，未进种子库、无 N=5 打分。
  - 与「path 节点是否 resolve 成内联以抗挑食」取舍联动决策。
- [x] ~~**注入配置缺失 = 全 kind `off`（语义待定）**~~ → 已决策（2026-07-22）：**缺配置一律 `off`、不回落 baseline `enabled:true`**。理由：全局装的扩展绝不能往「从没接入 x-kb」的仓注入 x-kb 场景/硬闸，「无配置即 off」是安全默认。配套修可观测性（见上「210-WARN」条）：`no-topology`（无拓扑 cwd）与 `no-injection-block`（②，有拓扑无 injection 块）现各出准确文案、不再误导。手写拓扑漏 injection 块 = 成因②，守卫留痕不静默。
  - **仍未决（独立项）**：同族观察里的另一路——消费仓**完全无 `.kb-topology.yaml`** 时 `scenario --json` 的 `resolved_path` 静默落回 x-kb 自家拓扑（召回不到宿主知识且无告警）。这是 **CLI/scenario 路径**、非 injection-policy 路径，本次未动；本次只把 injection-policy 路径的无拓扑态变可观测（no-topology 桶）。
- [ ] N1 `tracked` carrier / 渐进批量（宿主探测 + `kb_ref` + tracked+flow 共存）
- [ ] 定义「x-kb → x-basalt chat」明确触发流程：拓扑加召回节点（`script`/`run-node` 跑 `x-basalt chat --quiet`），让 `xbasalt-recall` 从「只看不做」变确定性执行，不靠模型猜动词
- [ ] 端到端验证 AI-call `x-basalt chat --quiet` / `--json` 只回摘要、隐藏 plan→act→observe 过程：x-basalt 层已确定性证实（`--quiet` → 0 过程行、stderr 空、纯答案，保留 no-recall/exhausted 限定）；缺 pi/agent 经 x-kb 触发这条链路的 e2e，确认吞进模型上下文的 tool 结果纯净（pi bash 合并 stdout+stderr，故必须靠 `--quiet` 而非 stderr 分流）
- [ ] 提交/合并决策：`feat/recall-batch-carrier` → main
