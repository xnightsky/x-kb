---
title: 注入策略拓扑化 —— 把 hook 投递策略抬到 .kb-topology.yaml（设计文档）
status: draft（仅设计 + 缺口路线图，实现拆后续 plan；implementation: not-started）
date: 2026-07-20
---

> 本文设计「把投递层的注入策略从 adapter 硬编码抬到拓扑配置」。
> 何点注何物的架构真相源见 [`docs/architecture/injection-contract.md`](../architecture/injection-contract.md)；
> 为什么要选择性、靠近决策点投递见 [`docs/research/instruction-decay-reinjection.md`](../research/instruction-decay-reinjection.md)；
> 策略参数与实验臂标定见 [`docs/research/recall/calibration.md`](../research/recall/calibration.md)。
> 本文只定 schema 形状、投影契约、反推闭环与缺口路线图，**不含实现**。

## 一句话

投递层的注入策略（哪个事件发哪一类 kind、发不发、阈值/冷却/停滞几跳）是当前**唯一还硬编码在 `extension/claude|pi|kimi` 代码 + 环境变量里**的东西。把它抬成 `.kb-topology.yaml` 的 `hook.injection` 配置块，让「调强弱」变成改 yaml + `validate`，让 adapter 退化成**纯策略解释器**；再把配置的 `policyVersion` 盖进 recall-trace，就能「**改一版参数 → 分桶观察 → 倒推死点/刷屏点/钝阈值**」。这完全顺着 x-kb「AI 做语义选择、CLI 只做确定性计算」的立身之本——投递策略也纳入同一确定性配置面。

配置块本身就是一张**策略总表**：`enabled: true/false` 即「现状 × 应然 × 缺口」三栏的合并。散落问题从根上消解——`injection-contract.md` 退回只讲**语义**（这个 knob 是什么意思），配置块讲**取值**。

## 二、动机：现状是「散 + 硬编码」

- **散**：hook 点策略事实上已在 2026-07-19 那批收敛过三层真相源（架构=injection-contract / 研究=instruction-decay+calibration / 索引=recall/README），但没有一处把「每个 hook 点 → 当前策略 + 应然 + 缺口」摆成一张连贯、可调的图。
- **硬编码**：`8KB/24KB` 体量阈值、`KB_DEBT_EMIT` 默认关、cooldown、`stallTicks`、哪个事件绑哪一类 kind——全散在各 adapter 代码里，改强弱要动代码、逐 adapter 改。
- **不可反推**：调了参数无法系统归因效果，calibration.md 已要求参数绑定 `host + model + policyVersion`，但 `policyVersion` 目前没有物理载体。

拓扑化一次性解决这三点：散 → 配置块即总表；硬编码 → 配置驱动；不可反推 → `policyVersion` 落到拓扑、盖进 trace。

## 三、配置 schema：`.kb-topology.yaml` 的 `hook.injection` 块

根键选 `hook.injection`（嵌在 `hook:` 下，给未来别的 hook 配置留位），不是顶层 `injection:`。

```yaml
# .kb-topology.yaml
hook:                                  # hook 域总键；未来别的 hook 配置也挂这下面
  injection:                           # 注入策略子块
    policyVersion: 2026-07-20.a        # 实验臂 ID；任何策略改动都升它，盖进 recall-trace 供分桶归因
    defaults:                          # adapter 中立基线；下面 adapters 逐项覆盖，缺省即继承这里
      bootstrap:                       # 会话级启动上下文（core + 场景菜单 + 首动作）
        enabled: true                  # true=发；false=该会话零披露（无状态，无 shadow）
      menu:                            # bootstrap 降级：仅 core 获取失败时的场景菜单
        enabled: true                  # true=core 失败时降级发菜单；false=core 失败也静默（无状态，无 shadow）
      staleness:                       # 路由债再同步（飘离 KB 太久，建议再入 kb-routing）
        enabled: false                 # 强弱总闸；false=shadow（reducer 照算、记 inject.log、不推模型），见 §3.1
        volumeUnit: turns              # 漂移度量：turns=按未同步回合数（v1 默认，好标定/无假触发/可能解锁 Kimi）｜bytes=按新增 transcript 字节
        armThreshold: 6                # L1 阈：turns 时=离开 KB 满 6 回合发 L1（bytes 模式当前默认 8192≈8KB）
        hardThreshold: 15              # L2 阈：turns 时=满 15 回合发 L2（bytes 模式当前默认 24576≈24KB）
        cooldownTurns: 1               # 冷却：两次注入至少隔几个 Stop 检查点；当前默认 1
      nudge:                           # flow 实例停滞催办（挂着未推进）
        enabled: true                  # true=发；false=shadow（照测停滞、记日志、不推模型），见 §3.1
        stallTicks: 2                  # 停滞连续几个 Stop 检查点（.json mtime 未变）才催办；精确第 N 跳发一次
        scope: session                 # session=按会话隔离实例（精确）｜global=降级：dump 全局实例 + caveat 交 AI 自行过滤（宿主无法隔离时用，须显式开）
      flowGate:                        # 未过闸的标准 flow next 硬闸
        enabled: true                  # true=拦；false=不拦、退回软约束（无状态，无 shadow）
    adapters:                          # 逐 adapter 覆盖 + 事件绑定；只写要改的字段，其余继承 defaults
      claude:                          # Claude Code adapter —— v1 不迁移，保持当前硬编码（bytes 8192/24576）；下方仅回显现状
        staleness:                     # —
          enabled: false               # CC 侧默认关（原 KB_DEBT_EMIT=1 才开 → 配置化）
          volumeUnit: bytes            # 冻结现状：Claude 当前实现按字节计（迁移后再随默认切 turns）
          events:                      # 角色 → 宿主事件；受能力矩阵 allowedEvents 约束
            inject: Stop               # CC 的 Stop 单事件里一并完成扫描+评估+注入+记账（inject=account 同源）
        flowGate:                      # —
          events:                      # —
            gate: PreToolUse           # CC 硬闸挂在 PreToolUse(Bash)
      pi:                              # Pi extension adapter
        staleness:                     # —
          enabled: true                # Pi 侧默认开（arm 后越阈即注）
          events:                      # 两层：角色 → 宿主事件（pi staleness 跨两个事件，各司其职）
            inject: context            # 注入落点：context（每次 LLM 调用前，pi 唯一能注 messages 的点）
            account: agent_end         # 记账落点：agent_end（user 回应末记 tick/债，本身不注入）
        nudge:                         # —
          supported: false             # 注释性回显：能力已核实、adapter 未接（见 §七 P1）；真值以代码能力矩阵为准
        flowGate:                      # —
          supported: false             # 同上：Pi 可挂 tool_call* 硬闸但未接（见 §七 P1）
      kimi:                            # Kimi Code adapter
        staleness:                     # —
          supported: false             # bytes 模式不支持（Stop 无 transcript）；volumeUnit:turns 或可解锁，待核载体（见 §七 P3）
          volumeUnit: turns            # 回显：若解锁只能走 turns（不依赖 transcript）
        nudge:                         # —
          enabled: false               # 降级模式，默认关；须显式 opt-in（见 scope 与 §七 P3）
          scope: global                # default 桶无法按会话隔离 → 只能 global 降级：dump 全局实例 + 提示 AI 自行过滤
          events:                      # —
            check: Stop                # 停滞检查落点（scope:global 下 dump 全局实例）
        flowGate:                      # —
          events:                      # —
            gate: PreToolUse           # Kimi 硬闸挂在 PreToolUse(Bash)
```

字段收敛（v1）：

| 层级 | 字段 | 含义 |
| --- | --- | --- |
| 顶层 | `policyVersion` (string) | 实验臂 ID；任何策略改动都应升它 |
| 每 kind 通用 | `enabled` (bool) | 强弱总闸；有状态 kind 的 `false`=shadow（照算不推），无状态 kind 的 `false`=off，见 §3.1 |
| 每 kind 通用 | `events` (role→宿主事件 map) | **两层：角色→宿主事件**；单职责 kind 一条（如 `gate: PreToolUse`），跨事件 kind 多条（如 pi staleness `inject: context` + `account: agent_end`）。各事件受能力矩阵 `allowedEvents` 约束 |
| `staleness` 专属 | `volumeUnit`(turns[默认]｜bytes) / `armThreshold` / `hardThreshold` / `cooldownTurns`(默认 1) | 漂移单位（turns=未同步回合数，bytes=字节）、L1 阈、L2 阈、冷却检查点数（见 §3.1） |
| `nudge` 专属 | `stallTicks`(默认 2) / `scope`(session[默认]｜global) | 停滞连续几个 Stop 检查点才催办；`scope` 见 §3.1（global=降级、须显式开） |

`supported` **不进配置**——它是代码事实，来源见 §四。配置里出现 `supported: false` 只是**注释性回显**（写给读者看「这点没接」），真值以代码为准，`validate` 以代码为准裁决。

**合并语义**：adapter 有效策略 = `defaults[kind]` 深合并 `adapters[<a>][kind]`，再和能力矩阵求交。缺省即继承 defaults。

## 3.1 字段的运行时语义（触发机制）

> 本节把每个 kind「什么条件下才真的发出来」钉死，对齐真实现 [`extension/core/kb-debt-core.mjs`](../../extension/core/kb-debt-core.mjs)（纯 reducer）与 [`extension/claude/kb-debt-hook.mjs`](../../extension/claude/kb-debt-hook.mjs)（CC 编排）。配置字段只有落到这些谓词上才有意义。以下以 CC adapter 为准，Pi/Kimi 事件面不同但状态机同源。

**`bootstrap`** — 触发：仅 `SessionStart`，**一会话一次**（由宿主事件天然保证，非计数器）。跑 `skills get core --json` + `scenarios --json` 拼一次注入。三 adapter「一次」机制不同：CC 靠 SessionStart 天然一次；Kimi 用首个 `UserPromptSubmit` + `session_id` 状态守卫；Pi 用首个 `context`。`enabled:false` = 该会话零披露。

**`menu`** — 触发：寄生在 SessionStart 分支；仅当 `core` 取回失败(null) 且 `scenarios` 成功时注入菜单降级。`enabled:false` = core 失败也不降级、彻底静默。

**`staleness`** — 触发：每个 `Stop`（回合末）。每回合算两输入喂 `evaluateKbDebt`：
- `volume` = 本回合漂移增量，随 `volumeUnit`：`turns` 时恒为 `1`（每未同步回合 +1，v1 默认）；`bytes` 时为 `scanTranscript` 从游标 `lastLines` 起新增 transcript 行的**字节数**（`Buffer.byteLength`）；
- `kbSync` = `.sync` 标记 mtime 是否变化（= 这回合有无发生真实 KB CLI 调用）。

reducer 三条道：
1. `kbSync=true` → `armed=true, kbDebt=0, reminderLevel=0`，刷新 `lastKbSyncTick`，**本步不发**（arm / re-arm 归零）。
2. `kbSync=false && !armed` → **休眠**（首次路由前的死区：无「上次同步」基准，债不涨、永不发）。
3. `kbSync=false && armed` → `kbDebt += volume`；当 **`reminderLevel<maxLevel(2)` 且 `kbDebt≥thresholds[reminderLevel]` 且 `tick-lastInjectTick≥cooldown`** 三谓词全真 → 发 `L(reminderLevel+1)`、`reminderLevel++`。L1=定性提醒「建议再入 kb-routing」；L2=把 `chains --status` 真状态贴到高注意力位；L2 封顶，直到下次 `kbSync` 归零重来。

```text
每回合 Stop 各算一次；kbSync = 本回合发生真实 KB 调用（.sync mtime 变化）

  [休眠 dormant] ──首个 kbSync──▶ [armed·累加] ──debt≥arm阈 & 过冷却──▶ [L1 定性提醒]
   未 arm：                        每回合 debt+=volume                        │
   债不涨、永不注入                 （做别的事债照涨）              debt≥hard阈 & 过冷却
        ▲                              ▲                                      ▼
        │                        kbSync=true                          [L2 贴真状态·封顶]
        └──(从不 arm 就一直休眠)   debt=0,level=0 ◀────── re-arm 归零 ──────────┘

注：以上是 reducer「算」的部分；算出注入后还要过 emit 闸（enabled:false=shadow：只算、记 inject.log、不推模型）。
```

**emit 闸**：reducer 即使算出注入，还要过 `enabled`（原 `KB_DEBT_EMIT`）才推模型。`enabled:false` = **shadow**：reducer 照跑、`arm/累加/归零` 全记账、写 `inject.log`，但**不推模型**——正好用来先观测「这套阈值会发几次、发在哪」，达标再真开（对齐 calibration.md「先 shadow 标定」）。

**`nudge`** — 触发：每个 `Stop`（`enabled` 即原 `KB_FLOW_NUDGE` 闸）。`evaluateFlowStall` 扫本会话 flow 实例 `.json` 的 mtime：与上回合相同则 `staleTicks++`、变了（被 pump）归零；**`staleTicks === stallTicks` 时精确发一次**（`===` 非 `>=`，第 N+1 跳不再重复刷屏）。只盯真存在的活跃实例，无 flow 的会话完全不打扰。`enabled:false` = shadow（照测停滞、记日志、不推）。

**`flowGate`** — 触发：`PreToolUse(Bash)` 且命令是 flow next 类（`isFlowNextCommand`）；跑 `attention --status --json`，未过 gate → deny，其它工具/命令一律不拦。`enabled:false` = 不拦、退回软约束。

**`enabled` 语义总纲**：**有状态**的 kind（`staleness` / `nudge`）`false` = **shadow**（照算、记 `inject.log`、不 emit）；**无状态**的 kind（`bootstrap` / `menu` / `flowGate`）`false` = **off**（直接不做，无可 shadow）。投影动词须把该语义解析成 adapter 的三态动作 `emit | shadow | off`（见 §五）。

### 信号 × 机制 × 状态（逐 adapter 权威速查）

同一个 kind 换宿主就换信号，reducer/gate 机制共享。这是「每个配置项按什么信号、什么机制」的权威表：

**bootstrap**（会话启动披露）

| adapter | 信号 | 机制 |
| --- | --- | --- |
| Claude | `SessionStart` | 事件天然一会话一次；跑 core+scenarios 拼一次注入 |
| Pi | 首个 `context` | context 是 pi 唯一能注 messages 的点，首轮注一次 |
| Kimi | 首个 `UserPromptSubmit` + `session_id` 守卫 | SessionStart 只观察，改用首个 UPS，幂等 |

**menu**：信号同 bootstrap，触发条件加「core 取回失败」。

**staleness**（路由再同步）

| adapter | 信号 | 机制 | 状态 |
| --- | --- | --- | --- |
| Claude | `Stop` | 每回合算 volume(`turns`\|`bytes`) + kbSync(`.sync` mtime) → reducer 累债越阈发 L1/L2，过 emit 闸 | 支持（默认 shadow） |
| Pi | `context`(注入) + `agent_end`(记账) | 同 reducer，注入落 context | 支持 |
| Kimi | —（`turns` 单位或可解锁，见 P3） | `bytes` 靠 Stop transcript，Kimi 拿不到；`turns` 不依赖 transcript | 不支持（可降级） |

**nudge**（停滞催办）

| adapter | 信号 | 机制 | 状态 |
| --- | --- | --- | --- |
| Claude | `Stop` | 扫 flow 实例 `.json` mtime，连续 `stallTicks` 未变 → 精确发一次 | 支持 |
| Pi | `agent_settled`（若接） | `sendMessage(followUp)` → `agent.continue()` 续跑 | 能力有、没接（P1） |
| Kimi | `Stop`（`scope:global` 降级） | `default` 桶无法隔离 → dump 全局实例 + caveat 交 AI 过滤；默认关须显式开 | 降级可支持（P3） |

**flowGate**（硬闸）

| adapter | 信号 | 机制 | 状态 |
| --- | --- | --- | --- |
| Claude | `PreToolUse(Bash)` | flow-next 未过 gate → deny | 支持 |
| Pi | `tool_call`*（若接） | `ToolCallEventResult.block` | 能力有、没接（P1） |
| Kimi | `PreToolUse(Bash)` | 复用 `buildPreToolDecision` → deny | 支持 |

**两条线**：`bootstrap/menu` = 会话开始事件（静态、一次）；`staleness/nudge` = `Stop`/回合末（动态、每回合）；`flowGate` = `PreToolUse`/工具前。

```text
会话时间轴 ───────────────────────────────────────────────────────▶
   SessionStart      turn 末        turn 末     [Bash 前]     turn 末
        │              │              │            │            │
会话级   ▼              ·              ·            ·            ·
 一次   bootstrap
       (core 失败→menu)
                       │              │                         │
回合级                 ▼              ▼                         ▼
 每 Stop           staleness/     staleness/                staleness/
                   nudge          nudge                     nudge
                                              │
工具前                                        ▼
 命中才发                                  flowGate deny

互不抢活：会话级=启动上下文一次；回合级=飘远/挂住动态补；工具前=硬闸命中才拦。
```

### 载体边界：这些机制都不写系统提示词（为什么还需要召回）

以上 hook **全部注入会话上下文**（系统提示词**之下**：CC `additionalContext`→system-reminder、Pi `context`→messages、Kimi UPS stdout→上下文），**没有一个改写系统提示词本身**——所以它们都受近因/衰减支配，这正是需要动态再注入的根由。

- **唯一能动态触及 wire-level payload（含 system prompt）的**是 pi 的 `before_provider_request`（改发往 provider 的 payload）；底层、有风险，x-kb 未用。
- **持久纪律层**（`CLAUDE.md`、Codex `AGENTS.md`、Kimi `sessionStart.skill`）是**另一条静态载体**，确实进系统/持久层。**尤其：宿主会把所有已安装 skill 的名字+描述汇成 catalog 注入系统提示词本身**——x-kb 入口 skill 的描述就天然待在其中（**由宿主放置、非 x-kb 的 hook 所为**），这是 x-kb 唯一已在系统提示里的立足点。**但「在系统提示里」≠「被采纳」**，且这是最强的持久放置：Kimi 自然会话报告实测，该 skill 就在系统提示 catalog 里、还带「匹配必须调用(MUST)」约束，模型仍**零调用**（指令稀释 + 曾经加载≠当前影响采样）——连系统提示级 + MUST 都救不回来，更说明召回得靠决策点动态注入。
- **分工**：持久层放**最小稳定纪律**（「永远先路由」），动态注入放**即时具体知识**（靠近决策点）。把一切塞系统提示会触发稀释、也不保证遵从——系统提示能减轻、代替不了召回。
- **与 P2 相通**：宿主原生持久载体（`CLAUDE.md`/`AGENTS.md`）比 system-reminder 更可信，列为 §七 P2「换可信载体」候选。

## 四、能力矩阵：`supported` 的唯一地面真相（住 CLI 代码）

在 CLI 代码里维护一份常量（如 `core/injection-capability.mjs`）：

```
adapter × kind → { supported: bool, allowedEvents: [...], allowedScopes?: [...] }
```

它反映 adapter 代码**真能做什么**，是配置改不动的地面真相。**决策：住代码，不住 yaml**——`supported` 是代码能力事实、`enabled` 才是配置意图；两者同源会互相污染（用户既不该也不能「调」能力）。代码变它变，配置只读。

`x-kb validate` 交叉校验：

1. 配置想 `enabled: true` 一个 `supported: false` 的 `(adapter, kind)` → **报错**（不让「调强弱」去碰没接的点）。
2. `events` 里**任一角色**映射的宿主事件不在该 `(adapter, kind)` 的 `allowedEvents` → **报错**（角色本身也受 kind 约束：`staleness` 认 `inject`/`account`，`nudge` 认 `check`/`deliver`，`flowGate` 认 `gate`，`bootstrap/menu` 认 `emit`）。
3. `staleness/nudge` 的数值阈值越界（如负数、hard < arm）→ 报错。
4. `nudge.scope` 不在该 `(adapter, kind)` 的 `allowedScopes` → **报错**。某些点仅在**降级 scope** 下 supported（如 Kimi nudge 仅 `global`），此时精确 `session` 视为不支持——降级模式默认 `enabled:false`，须显式 opt-in。

效果：**缺口从此是被校验的声明式事实**——「关着」(`enabled:false`) vs 「没接」(`supported:false`) vs 「降级可用」(`allowedScopes` 限定)一眼可辨，且配置无法对没接的点撒谎。这把 injection-contract「已知分歧」里的能力缺口，从散文变成机器可校验的矩阵。

## 五、投影契约：adapter 怎么读

新动词（实现进后续 plan）：

```
x-kb injection-policy --adapter <claude|pi|kimi> [--json]
```

CLI 把 `defaults` + 该 adapter 覆盖合并，再和能力矩阵求交，吐出**该 adapter 必须遵守的有效策略**：每 kind 的 `{mode, events, 已解析阈值}`（`events` 为角色→宿主事件的两层映射），其中 `mode` 是把 `enabled` × 有无状态解析出的三态动作——`emit`（照发）/ `shadow`（有状态 kind 关闭时照算记账、不推模型）/ `off`（无状态 kind 关闭时直接不做）。adapter 退化成**纯策略解释器**——不再自己硬编码 `8KB/24KB`、不再读 `KB_DEBT_EMIT` / `KB_FLOW_NUDGE` 环境变量，按 `mode` 执行、阈值从投影取值。

这保持 x-kb 分工不变：**CLI 做确定性计算（合并+求交+解析），adapter 只执行**。投影是确定性的：同一份拓扑 + 同一份能力矩阵 → 同一份有效策略。

> 注：`KB_DEBT_EMIT`、体量阈值等环境变量/常量在实现期从 adapter 迁走后，应保留一版兼容/迁移说明，避免既有部署突然行为漂移——这条留给 plan。

## 六、反推闭环：怎么「倒过来发现问题」

这是本设计的核心价值，且基建已就绪（`trace-on` 已在往 JSONL 追加召回 trace、区分 hook/manual）。

```text
   ┌───────────────── 下一实验臂：改旋钮，重复 ─────────────────┐
   │                                                            │
   ▼                                                            │
 hook.injection 改旋钮 + 升 policyVersion                        │
   │  x-kb injection-policy --adapter <a>                       │
   ▼                                                            │
 有效策略 {mode, events, 阈值} ─▶ adapter 按 mode 执行           │
                                    │  (emit / shadow / off)    │
                                    ▼  运行时注入 & inject.log   │
                             recall-trace（每条盖 policyVersion）│
                                    │                           │
                                    ▼  按 policyVersion 分桶     │
                          倒推：死点 / 刷屏点 / 钝阈值 ───────────┘
```

trace 记录形状（每条新增 `policyVersion` 做归因锚，理想再带有效旋钮 hash）：

```json
{ "ts": "…", "source": "hook", "event": "Stop", "kind": "staleness",
  "level": 1, "host": "claude", "model": "…",
  "policyVersion": "2026-07-20.a", "knobsHash": "…" }
```

1. 让 recall-trace 每条记录盖上当前 `policyVersion`（理想再带有效旋钮值的 hash，便于精确分桶）。
2. 于是「改一版参数」自动成为 calibration.md 的**实验臂**（`host + model + policyVersion`）——拓扑块从此就是**实验臂的定义处**。
3. 闭环：**改 `hook.injection` → 升 `policyVersion` → 跑若干会话 → 按 version 分桶看 trace → 倒推**：
   - 某 hook 点**从不命中** → 死点（策略太保守 or 事件绑错）；
   - 某 hook 点**高频低采纳** → 刷屏点（强弱调过头，指令稀释）；
   - 某阈值**跨会话与真实陈旧风险相关性差** → 钝阈值（换信号或封顶）。

判分不以单次 CLI 调用率代替召回效果——沿用 calibration.md 的分层信号（投递/注意力/路由/消费/采用），本设计只负责让「臂」可被拓扑定义、可被 trace 归因。

## 七、缺口路线图（闭环转起来后按数据排期）

**v1 落地优先级：先做 Pi 与 Kimi。** 它们跑**弱模型**，注入把关的**边际价值最大**（强模型自我遵从较好，晚做无妨）。因此实现顺序按「Pi 先行（能力已核实、接一下即有）→ Kimi（走降级路径先解锁）→ Claude 迁移（现状已 work，冻结）→ Codex（整体未接）」。**Claude v1 不迁移**，保持当前硬编码，配置块仅回显其现状。

**Kimi 的两条降级路径**（同一范式：宿主料不够 → CLI dump 粗状态 + AI 补语义 + 显式开关）：
- `staleness`：`bytes` 靠 Stop transcript（拿不到）→ 改 `volumeUnit: turns`（每回合 +1，不依赖 transcript）或可解锁，待核 Kimi Stop/UPS 能否承载债注入。
- `nudge`：`default` 桶无法按会话隔离 → `scope: global` 降级（dump 全局实例 + caveat「可能含其他会话，自行判断」交 AI 过滤），**默认关、须显式 opt-in**，并发多会话有误催风险。

| 优先级 | 缺口 | 状态 | 前置 / 备注 |
| --- | --- | --- | --- |
| P1 | Pi `flowGate` / `nudge` | 能力已核实（`tool_call`* 挂硬闸；`agent_end`/`agent_settled` 命令式 `sendMessage(deliverAs:"followUp")` → `agent.continue()` 续跑），adapter 未接 | **弱模型优先**：接一下即有，v1 首批 |
| P1 | Kimi `staleness`(turns) / `nudge`(global 降级) | 走上述两条降级路径解锁 | **弱模型优先**：staleness 待核 Stop 载体；nudge 默认关须 opt-in |
| P2 | CC bootstrap 被判 prompt injection 拒执行 | **定性故障，非强弱**（2026-07-14 设计文档记录真机验收失败：模型把 additionalContext 里「必须/不得」判为注入而拒绝执行 scenario） | 换宿主原生可信载体（候选：`CLAUDE.md` / Codex `AGENTS.md` 等持久层，见 §3.1 载体边界）or 降 best-effort disclosure，需独立调研；**强弱旋钮治不了**，单列已知分歧 |
| P3 | Claude 迁移到配置驱动 | 现状硬编码已 work | 冻结现状，闭环在 Pi/Kimi 验证后再迁，避免动成熟路径 |
| P4 | Codex 整体 adapter | 未接（injection-contract 整节标「adapter 未实现」） | 宿主 hook trust、model-visible 输出上限、工具覆盖、会话键、transcript 边界均需独立核实 |

## 八、顺带登记的漂移（实现期修，本设计不动手）

交给后续 plan 的 checklist：

- [ ] injection-contract 血缘补全：补列 `2026-07-14-cli-sourced-bootstrap-injection.md`、`2026-07-15-scenario-consume-form.md`（现仅正文行内引用、清单未收）。
- [ ] CC bootstrap 真机验收失败（模型拒执行）写进 injection-contract「已知分歧」——现无对应条目，易让人误以为 bootstrap 在 CC 上已验证生效。
- [ ] `2026-06-16-kb-routing-hook-resync-injection.md` 标历史快照（status 仍停「收尾中」，无 nudge/Kimi/`KB_DEBT_EMIT` 记录），提示「只追溯不当现状核对」。

## 九、非目标（YAGNI）

- **不配置语义 classifier**——目标变化/职责边界/不确定/结论形成等语义判定当前无 classifier，配置面只收**确定性旋钮**（事件绑定、kind 开关、漂移单位/阈值、冷却、停滞跳数、nudge scope）。
- **本轮（本设计文档）不写实现**——P1–P4 只登记与排序；实现按 §七 优先级（Pi/Kimi 先）拆到后续 plan。
- **不引入权重曲线/高级旋钮**——v1 只上 `enabled` + `volumeUnit`(turns\|bytes) + `staleness` 阈值 + `nudge.stallTicks/scope`；trace 真喊「钝了」再加。
- **强弱轴不碰载体级定性故障**（P2）——那是「发了被拒」，不是「发不发/多频」。
- **降级 scope 默认关**——`global` 等牺牲精度换可用性的降级模式一律 `enabled:false` 起步，由用户按部署（单会话安全 / 并发有误催风险）显式 opt-in。

## 十、验收（本设计文档的完成判据）

本文只到「设计 + 路线图」。可落地判据留给后续 plan：`hook.injection` schema 进 `validate`、能力矩阵常量落地、`x-kb injection-policy` 投影动词、adapter 改读投影去硬编码、`policyVersion` 盖进 trace。届时以「改 yaml 即可调强弱 + 按 version 分桶可反推」为可观察成功信号。

## 十一、待定 / 开放问题（交后续 plan 或标定）

- **turns 默认 6 / 15 未经标定**——是占位候选、不是定律，真值由 behavior-replay 在 Pi/Kimi 上跑出（bytes 的 8192/24576 同样待标）。
- **Kimi `Stop`/`UserPromptSubmit` 能否承载 staleness 注入**——`turns` 只解决「量得到」，注入载体仍需实测（Kimi `Stop` 只观察、首个 UPS 已用于 bootstrap）。
- **能力矩阵是否需 per-role `allowedEvents`**——当前按 kind 约束角色 + 与 `allowedEvents` 求交；若同 kind 不同角色允许的事件集不同，可能要细到 per-role。
- **`policyVersion` 是否自动 hash 有效旋钮值**——防「改了旋钮忘升 version」导致 trace 归因串臂；倾向 CLI 投影时算 `knobsHash` 一并盖入。
- **`global` 降级的 caveat 文案与 AI 过滤成功率未验证**——并发多会话下误催率需实测，达标前恒 `enabled:false`。

> **脑洞（当下不做，记录备查）：把当前拓扑动态刷成一个 skill。** 若决策点动态注入长期仍拉不动采纳率，可考虑——**不是安装前/后固化的静态 skill，而是每次会话重启时从当前拓扑重新生成、自动进入系统提示 skill catalog 的一份 skill**。它把「系统提示级持久放置」（catalog 天然在系统提示里，见 §3.1 载体边界）与「拓扑新鲜度」（内容随 `scenarios`/`core` 实时重生）结合，规避静态 skill 内容固化的老问题。
>
> 需解决的坑：① **刷新时机 vs 宿主 catalog 装配顺序**（重启时谁先跑——hook 刷新是否赶得上 catalog 组装）；② 仍受「**在系统提示里≠被采纳**」约束（Kimi 实测 catalog 里带 MUST 仍零调用）——故它是**值得一试的方向、非银弹**，且只该承载稳定纪律 + 当前菜单，不塞每决策点的具体知识。

## 血缘

- 架构·何点注何物：[`docs/architecture/injection-contract.md`](../architecture/injection-contract.md)
- 架构·边界总纲：[`docs/architecture/skill-ai-cli-topology-boundary.md`](../architecture/skill-ai-cli-topology-boundary.md)
- 研究·为什么（选择性/靠近决策点）：[`docs/research/instruction-decay-reinjection.md`](../research/instruction-decay-reinjection.md)
- 研究·参数与实验臂：[`docs/research/recall/calibration.md`](../research/recall/calibration.md)
- 研究·三层索引：[`docs/research/recall/README.md`](../research/recall/README.md)
- 设计·债机制起源（历史快照）：[`docs/design/2026-06-16-kb-routing-hook-resync-injection.md`](2026-06-16-kb-routing-hook-resync-injection.md)
- 设计·标定框架（参数候选真相源）：[`docs/design/2026-07-10-resync-behavior-replay-calibration.md`](2026-07-10-resync-behavior-replay-calibration.md)
- 设计·bootstrap 机制（含 CC 验收失败记录）：[`docs/design/2026-07-14-cli-sourced-bootstrap-injection.md`](2026-07-14-cli-sourced-bootstrap-injection.md)
- 设计·消费形态与托管力度（未落地）：[`docs/design/2026-07-15-scenario-consume-form.md`](2026-07-15-scenario-consume-form.md)
- 设计·Kimi adapter 细节：[`docs/design/2026-07-17-kimi-code-extension-adapter.md`](2026-07-17-kimi-code-extension-adapter.md)
- pi 能力校准源（S1）：`@earendil-works/pi-coding-agent@0.80.6` `dist/core/extensions/runner.js`（`emitContext`）+ `types.d.ts`（`ContextEvent` / `ContextEventResult` / `AgentSettledEvent`）
