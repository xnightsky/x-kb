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

## 三、配置 schema：`.kb-topology.yaml` 的 `cli.hook.injection` 块

根键选 `cli.hook.injection`（嵌在 `cli.hook` 下，给未来别的 hook 配置留位），不是顶层 `injection:`。

> **实现落差（D1，v1 已落地）**：本块最终落在 `cli.hook.injection`（嵌 `cli:` 下），**非本节下方示例所画的根级 `hook:`**。原因：`cli/lib/kb-topology-extends.mjs` 的 `mergeTopology` 只保留根级 `version/skills/cli` 三键，任何根级新键经派生文件 `extends` 展开后会被静默丢弃；且既有跨切面配置 `cli.trace`/`cli.enable` 也都住 `cli` 下。实际形态（v1）：
>
> ```yaml
> cli:
>   hook:
>     injection:
>       policyVersion: 2026-07-20.a
>       # …（其余同下方示例，整体在 cli.hook.injection 下）
> ```
>
> 下方详解示例为省缩进把 `hook:` 画在最外层，语义等价——把 `hook:` 子树整体缩进两格移到 `cli:` 下即为实际形态。真相源以 `.kb-topology.base.yaml` 与本节表格为准。详见 `docs/plans/2026-07-20-injection-policy-cli-infra.md` 决策 D1。

```yaml
# .kb-topology.yaml（下方 hook: 实际嵌在 cli: 下 → cli.hook.injection，见上方 D1 说明）
hook:                                  # hook 域总键（实际挂 cli 下）；未来别的 hook 配置也挂这下面
  injection:                           # 注入策略子块
    policyVersion: 2026-07-20.a        # 实验臂 ID；任何策略改动都升它，盖进 recall-trace 供分桶归因
    # 每个 kind 直接挂 adapter 中立基线；per-(host/model/situation) 变化写在该 kind 自己的
    # override —— 本地字段、兄弟于基线、只改本 kind。override 选择器语义（host×model×situation、
    # 省略=*、最具体者胜、可检测性门控）见 overrides 标准：2026-07-20-overrides-target-selector.md
    bootstrap:                         # 会话级启动上下文（core + 场景菜单 + 首动作）
      enabled: true                    # true=发；false=该会话零披露（无状态，无 shadow）
    menu:                              # bootstrap 降级：仅 core 获取失败时的场景菜单
      enabled: true                    # true=core 失败降级发菜单；false=core 失败也静默
    staleness:                         # 路由债再同步（飘离 KB 太久，建议再入 kb-routing）
      enabled: false                   # 强弱总闸；false=shadow（reducer 照算、记 inject.log、不推），见 §3.1
      volumeUnit: turns                # 漂移度量：turns（v1 默认，可能解锁 Kimi）｜bytes；见 §3.1
      armThreshold: 6                  # L1 阈：turns 时=离开 KB 满 6 回合（bytes 模式默认 8192≈8KB）
      hardThreshold: 15                # L2 阈：turns 时=满 15 回合（bytes 模式默认 24576≈24KB）
      cooldownTurns: 1                 # 冷却：两次注入至少隔几个 Stop 检查点
      override:                        # 本地条件覆盖（兄弟于上面基线，只改 staleness 自己）
        - when: { host: claude }       # Claude v1 冻结现状
          then:
            volumeUnit: bytes          #   当前实现按字节（迁移后再随默认切 turns）
            events: { inject: Stop }   #   Stop 单事件完成扫描+评估+注入+记账
        - when: { host: pi }           # Pi 默认开、跨两事件
          then:
            enabled: true
            events: { inject: context, account: agent_end }
        - when: { host: claude, model: claude-haiku-4-5 }
          then:
            enabled: true              #   弱模型：开路由再同步
      # Kimi staleness 暂不支持（Stop 无 transcript）；见 §四 能力矩阵 / §七 P3
    nudge:                             # flow 实例停滞催办（挂着未推进）
      enabled: true                    # true=发；false=shadow（照测、记日志、不推），见 §3.1
      stallTicks: 2                    # 停滞连续几个 Stop 检查点（.json mtime 未变）才发；精确第 N 跳
      scope: session                   # session=按会话隔离（精确）｜global=降级
      events: { check: Stop }          # 停滞检查落点
      override:
        - when: { host: kimi }         # Kimi 降级
          then:
            enabled: false             #   默认关，须显式 opt-in
            scope: global              #   default 桶无法隔离 → dump 全局 + caveat 交 AI 过滤
      # Pi nudge 暂不支持（能力有、adapter 未接），见 §四 / §七 P1
    flowGate:                          # 未过闸的标准 flow next 硬闸
      enabled: true                    # true=拦；false=不拦、退回软约束（无状态，无 shadow）
      events: { gate: PreToolUse }     # 硬闸落点（Claude / Kimi 同，继承此基线）
      # Pi flowGate 暂不支持（能力有、adapter 未接），见 §四 / §七 P1
```

字段收敛（v1）：

| 层级 | 字段 | 含义 |
| --- | --- | --- |
| 顶层 | `policyVersion` (string) | 实验臂 ID；任何策略改动都应升它 |
| 每 kind 通用 | `enabled` (bool) | 强弱总闸；有状态 kind 的 `false`=shadow（照算不推），无状态 kind 的 `false`=off，见 §3.1 |
| 每 kind 通用 | `events` (role→宿主事件 map) | **两层：角色→宿主事件**；单职责 kind 一条（如 `gate: PreToolUse`），跨事件 kind 多条（如 pi staleness `inject: context` + `account: agent_end`）。各事件受能力矩阵 `allowedEvents` 约束 |
| `staleness` 专属 | `volumeUnit`(turns[默认]｜bytes) / `armThreshold` / `hardThreshold` / `cooldownTurns`(默认 1) | 漂移单位（turns=未同步回合数，bytes=字节）、L1 阈、L2 阈、冷却检查点数（见 §3.1） |
| `nudge` 专属 | `stallTicks`(默认 2) / `scope`(session[默认]｜global) | 停滞连续几个 Stop 检查点才催办；`scope` 见 §3.1（global=降级、须显式开） |
| 每 kind 通用 | `override` (list) | **本地条件覆盖**，兄弟于基线、**只改本 kind**；每条 `when:{host,model,situation}` + 要改的字段。选择器语义见 [overrides 标准](2026-07-20-overrides-target-selector.md) |

`supported` **不进配置**——它是代码事实（§四 能力矩阵）。某 `(host, kind)` 不支持时**不在配置里写回显**，直接以 §四 为准；`validate` 拦「给不支持点写 `enabled`/`override`」。

**合并语义**：某 kind 有效策略 = 该 kind 基线 深合并 命中的 `override`（`when` 最具体者胜），再与能力矩阵求交。`override` 是**本地字段**（兄弟于基线、只改本 kind），不是中央表；`host/model/situation` 与解析规则见 [overrides 标准](2026-07-20-overrides-target-selector.md)。

> **2026-07-20 修订（已实现）**：`override` 条目形态从平铺 `{when, ...字段}` 收敛为 `{when, then}`（`then` 为载荷收敛键），避免 `when` 与载荷字段命名碰撞并让选择器/载荷边界显式——见 [`2026-07-20-override-when-then-merge.md`](2026-07-20-override-when-then-merge.md)。`override` 列表经 `extends` 继承时按 when 键合并（同 when 整项替换、新 when 追加、base 独有保留），对齐 `scenarios` 的同 id 合并策略，补齐之前缺失的列表合并策略。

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
x-kb injection-policy --adapter <claude|pi|kimi> [--model <id>] [--situation <s>] [--json]
```

CLI 按当前 `(host, model, situation)`，对每个 kind 取**基线深合并命中的 `override`**（`when` 最具体者胜，见 [overrides 标准](2026-07-20-overrides-target-selector.md)），再和能力矩阵求交，吐出**该 adapter 必须遵守的有效策略**：每 kind 的 `{mode, events, 已解析阈值}`（`events` 为角色→宿主事件的两层映射），其中 `mode` 是把 `enabled` × 有无状态解析出的三态动作——`emit`（照发）/ `shadow`（有状态 kind 关闭时照算记账、不推模型）/ `off`（无状态 kind 关闭时直接不做）。adapter 退化成**纯策略解释器**——不再自己硬编码 `8KB/24KB`、不再读 `KB_DEBT_EMIT` / `KB_FLOW_NUDGE` 环境变量，按 `mode` 执行、阈值从投影取值。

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

trace 记录形状（每条新增 `policyVersion` 做归因锚；`knobsHash` 为 v2 理想项，**v1 未实现**——只盖 `policyVersion` 字符串，见 §十一）：

```json
{ "ts": "…", "source": "hook", "event": "Stop", "kind": "staleness",
  "level": 1, "host": "claude", "model": "…",
  "policyVersion": "2026-07-20.a" }
```

1. 让 recall-trace 每条记录盖上当前 `policyVersion`（v1 已实现；有效旋钮值的 hash `knobsHash` 为 v2 理想项，见 §十一）。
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
| ✅ 已闭环 | Pi `staleness` 改读投影 | **已配置驱动**（pilot：`extension/pi/index.mjs` 的 `agent_end` 读 `injection-policy --adapter pi` 投影，按 `mode`/`volumeUnit`/阈值执行；见 [`docs/plans/2026-07-20-pi-staleness-config-driven.md`](../plans/2026-07-20-pi-staleness-config-driven.md)） | 首个 ⚙ 格。base 的 pi override 同步从「只写 `enabled/events`、静默继承 baseline `turns/6/15`」修正为**忠实镜像 `bytes/8192/24576`**，使迁移零行为变化。`KB_DEBT_THRESHOLDS` 过渡期仍压过投影 |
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
- **`policyVersion` 是否自动 hash 有效旋钮值**——防「改了旋钮忘升 version」导致 trace 归因串臂；倾向 CLI 投影时算 `knobsHash` 一并盖入。**（v1 未实现：trace 只盖 `policyVersion` 字符串；`knobsHash` 留 v2，见 §十二「v1 实现落差」。）**
- **`global` 降级的 caveat 文案与 AI 过滤成功率未验证**——并发多会话下误催率需实测，达标前恒 `enabled:false`。

> **脑洞（当下不做，记录备查）：把当前拓扑动态刷成一个 skill。** 若决策点动态注入长期仍拉不动采纳率，可考虑——**不是安装前/后固化的静态 skill，而是每次会话重启时从当前拓扑重新生成、自动进入系统提示 skill catalog 的一份 skill**。它把「系统提示级持久放置」（catalog 天然在系统提示里，见 §3.1 载体边界）与「拓扑新鲜度」（内容随 `scenarios`/`core` 实时重生）结合，规避静态 skill 内容固化的老问题。
>
> 需解决的坑：① **刷新时机 vs 宿主 catalog 装配顺序**（重启时谁先跑——hook 刷新是否赶得上 catalog 组装）；② 仍受「**在系统提示里≠被采纳**」约束（Kimi 实测 catalog 里带 MUST 仍零调用）——故它是**值得一试的方向、非银弹**，且只该承载稳定纪律 + 当前菜单，不塞每决策点的具体知识。

## 十二、v1 实现落差（本设计 vs 已落地 CLI 切片）

v1 CLI 基建切片（`docs/plans/2026-07-20-injection-policy-cli-infra.md`）落地时相对本设计的**有意偏差**，集中记录如下（决策依据见该 plan 决策区 D1–D5）：

| # | 本设计原述 | v1 实际 | 依据 / 性质 |
| --- | --- | --- | --- |
| 1 | 配置块挂**根级** `hook.injection`（§三） | 挂 **`cli.hook.injection`**（嵌 `cli:` 下） | **D1**：`mergeTopology` 只保根级 `version/skills/cli`，根级新键经 extends 会被静默丢弃；与既有 `cli.trace`/`cli.enable` 一致。子块形状与语义完全保留。 |
| 2 | trace 每条理想再带 `knobsHash`（§六/§十一） | 只盖 `policyVersion` 字符串 | 本就是 §十一**开放问题**（"倾向…"），非既定需求；`knobsHash` 留 **v2**。 |
| 3 | Kimi nudge 经 `scope:global` 降级可支持（P3，§三示例/§四） | 能力矩阵 `kimi.nudge` 扁平 `supported:false`；base 不含该 override | **D3**：v1 只写实各 adapter **当前已接线**能力（kimi nudge 未接）。降级-scope 的 `allowedScopes` 精细模型随 kimi nudge 接线（P3）再落。与「`supported` 不进配置」自洽。 |
| 4 | `override` 三维含 `situation`（§三/overrides 标准） | `situation` 结构上被接受、参与合并，但**可检测性不强校验** | **D5**：overrides 通用标准的 situation 可检测性矩阵本 plan 不含；v1 base 也不用 situation。 |
| 5 | `override` 条目平铺 `{when, ...字段}` | 已收敛为 `{when, then}`（2026-07-20 修订） | 本设计撰写时未定型；独立设计 [`2026-07-20-override-when-then-merge.md`](2026-07-20-override-when-then-merge.md) P1 实现。`then` 使选择器/载荷边界显式，消除命名碰撞、合并单元原子化。 |
| 6 | `override` 经 extends 被 `deepMergePlain` 整列表替换 | 已改为按 when 键合并（同 when 整项替换） | 本设计撰写时未覆盖 extends 合并策略；独立设计 P2 实现。补齐拓扑列表合并一致性缺口，对齐 `mergeScenarios`/`mergeKeyedList`。 |
| 7 | adapter 一律未接投影、走各自硬编码（§十二 原范围边界） | **Pi `staleness` 已迁投影驱动**（env 过渡兼容；其余 kind/adapter 仍硬编码） | [`docs/plans/2026-07-20-pi-staleness-config-driven.md`](../plans/2026-07-20-pi-staleness-config-driven.md) pilot。**[未定]**：pi 的目标 `volumeUnit` 是否由 `bytes` 切 `turns` 是**独立调优**，不在本 pilot——pilot 只镜像现状并交出控制权，切换后续只是一次 yaml 编辑（这正是本 loop 要证明的价值，勿读作「pilot 把 pi 冻结在 bytes」）。 |

范围边界：v1 **只做 CLI 侧**（能力矩阵 / 投影解析器 / schema+语义校验 / `injection-policy` 动词 / `policyVersion`→trace）。**adapter 改读投影去硬编码**是后续独立 plan——其首个切片（Pi `staleness`）已落地（见上表 #7），其余 kind/adapter 仍走各自硬编码默认，本设计的运行时语义（§3.1）尚未全面由投影驱动。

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
