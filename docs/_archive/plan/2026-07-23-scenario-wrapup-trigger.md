---
type: plan
title: 在「特定结尾」触发场景 —— finish/topology-evolve 收尾自触发（仅做 ①+②）
description: 让 topology-evolve（finish 场景）在任务收尾点被模型自评估触发，复刻 superpowers 的 description 软触发机制。范围只改上游 x-kb 的 host skill description（②，主触发器）与 example 的 finish 场景 label（①，路由落点）；不做 Stop hook（③）。
status: completed（② host description 已落地；① ③ 暂缓；三条原理已提炼至 architecture/injection-contract.md 与 design/2026-07-15-scenario-consume-form.md）
date: 2026-07-23
scope: 上游 x-kb —— skills-def/cli/x-kb/SKILLS.md 的 description（②）+ .kb-topology.example.yaml 的 finish 场景 label（①）。不动 base、不动 Stop hook、不留下游痕迹。
related:
  - ../report/2026-07-20-skill-trigger-hook-points.md
  - ../../skills-data/topology-evolve/SKILLS.md
---

# 在「特定结尾」触发场景 —— finish/topology-evolve 收尾自触发（仅做 ①+②）

> **落地实况（2026-07-23，提交时更新）**
> - **② host skill description ✅ 已实现并提交**（`skills-def/cli/x-kb/SKILLS.md`，实际措辞见 §4）。它是**装出来的持久面**：改源后需 `node bin/setup-skills.mjs -g` re-sync + 新会话方 live。
> - **① example finish label ⏸ 暂缓**：只是 SessionStart 注一次的菜单文案、非触发器（见 §2），本次未改上游 example。
> - **③ Stop 注入 ⏸ 暂缓**。**机制更正**（初稿 §1「Stop 无收尾态」不够准）：Stop/agent_end 上确有 `staleness`（路由债）+ `nudge`（flow 停滞）注入、且为 ⚙ 配置驱动；但 `menu` kind 在 `.kb-topology.base.yaml` **无 `events:` 映射** → 跨 claude/pi/kimi **场景菜单只在 SessionStart 注、Stop 不重发、不点名 finish**。故「Stop 已有场景 list 召回」不成立，收尾触发目前仅由 ② 软性承担；将来 ③ = 给 `menu` 的 allowedEvents 加 Stop 或加新 kind（adapter 小改 + 配置驱动），成本可控。

## 1. 背景与目标

**现象**：`finish`（拓扑自进化）场景「长任务收尾后几乎 0 触发」。

**根因（已实证）**：`finish` 只是**开局菜单里的一行**，由 SessionStart 的 bootstrap 注入一次（`extension/claude/kb-debt-hook.mjs:94` 原注释「bootstrap 只在会话开始注一次；UPS 不再重注」），长任务里沉到上下文最底；且没有任何 flow 以它收尾、Stop/attention 也无「收尾」态。所以收尾点没有任何东西把它顶回眼前。

**参照物**：
- **superpowers**：收尾 skill（`finishing-a-development-branch`）靠**常驻 host skill 的 description**（工具定义，模型每轮可重扫）+「1% 规则」在收尾语境下被模型自匹配触发；`hooks.json` 只有 SessionStart，**无 Stop**。
- **tanweai/pua**：反过来走 **Stop hook**（`hooks.json` 注册 `Stop`，`pua-loop-hook.sh`/`stop-feedback.sh` 每回合 fire + 扫 transcript 信号 + 频率限流）来 feed。

**目标**：让模型在**任务收尾点**自评估「本会话有没有该固化回拓扑的结构性收获」，有才提议进化 —— 复刻 superpowers 的 description 软触发路径，**不引入 hook**。

## 2. 通用原理：如何在「特定结尾」触发一个场景

x-kb 有**三个注入面**，只有能「每回合重扫」的面才可能在收尾点触发：

| 杠杆 | 注入面 | 能否每回合重评 | 参照 |
| --- | --- | --- | --- |
| ① scenario `label` | SessionStart 注一次，之后沉底 | **否** | —— |
| ② host skill `description` | 常驻宿主 skill 列表（工具定义） | **是（软触发）** | superpowers |
| ③ Stop hook 注入 | 每回合 Stop 由 hook 主动注入 | 是（确定性） | pua |

**结论**：单靠 ① 改 label **不可能**收尾触发（它注一次就沉底）。真正的触发器是 **②**：把「收尾→评估拓扑进化」写进常驻的 host skill description，模型在收尾语境自匹配 → 调起 x-kb skill → 跑 `x-kb scenarios` → 落到 `finish`。① 的角色是把 `finish` 的 label 写成清晰的收尾/进化落点，让 ② 触发后路由能准确命中它。**①② 是一对**：② 负责「收尾时被想起」，① 负责「想起后落对场景」。

## 3. 决策：只做 ①+②（Decision Log）

| 决策 | 选择 | 理由 |
| --- | --- | --- |
| 主触发器 | **② host skill description** | 复刻 superpowers 唯一被验证的软触发路径；模型自己判断「是否在收尾」（它擅长），不需要 hook 去猜 |
| 路由落点 | **① finish 场景 label** | ② 触发后要落对场景；label 需 wrap-up 措辞 + 与 stage-summary 消歧 |
| 不做 ③ Stop hook | **本轮排除** | Stop hook 判断不了「真收尾」（每回合 fire）；pua 靠 agent 自吐 `<loop-*>` 显式信号，x-kb 今天没有该信号，需新定义 + 限流，成本远大于 ①② |
| 落点 | **上游 x-kb**，不改任何消费者运行时 | description 是全消费者继承面；符合「不维护下游信息」硬约束 |

## 4. 实施步骤

### ② 改 host skill description（主触发器 · ✅ 已落地）

**文件**：`skills-def/cli/x-kb/SKILLS.md` frontmatter 第 3–9 行。

**现状**（触发条件枚举，缺「收尾→拓扑进化」一条）：

```text
  ... do
  risk / confidence assessment, a stage summary / retrospective, or a doc health
  check. Skip only if `x-kb scenarios` errors or the command is absent ...
```

**已落地措辞**（实际提交到 `skills-def/cli/x-kb/SKILLS.md`）：

```text
  ... do
  risk / confidence assessment, a stage summary / retrospective, a doc health
  check, or — as a task wraps up (before handoff or commit) — weigh whether this
  session exposed structural gaps worth evolving back into the topology itself
  (拓扑自进化; distinct from a stage summary, which accounts for content and never
  rewrites routing). Skip only if `x-kb scenarios` errors or the command is absent ...
```

要点：
- 用「evaluate whether … worth」措辞，保住既有设计「评估→有才提议」，不是每次收尾都强改拓扑。
- 显式点出与 stage-summary 的区别（改路由 vs 只结账内容），避免收尾意图被 stage-summary 吞掉。
- 关键词带上「拓扑自进化」，与 finish 场景的独有触发词「拓扑/进化/自进化」对齐，保证路由落点正确。

### ① 改 finish 场景 label（路由落点 · ⏸ 暂缓：非触发器，本次未改上游 example）

**文件**：`.kb-topology.example.yaml` 第 80–83 行（route_to 与上方注释块不动，只改 label）。

**现状**：

```yaml
    - id: finish
      label: 拓扑自进化 · 回扫本次会话给增量提议
      category: 维护型
      route_to: topology-evolve
```

**改后草案**（label 编码收尾触发条件 + 与 stage-summary 消歧）：

```yaml
    - id: finish
      label: 拓扑自进化 · 任务告一段落/交接/提交前，评估本会话结构性收获、要才固化回拓扑（非收口结账）
      category: 维护型
      route_to: topology-evolve
```

> 上方已有的注释块（example 第 77–79 行）已解释「触发词拓扑/进化、刻意不叫收口、放末尾最低优先级」，保留不动。

### 下游同步（各消费者自理，不在本仓改）

已 copy 了 finish 场景的消费者，其运行时拓扑的 finish label 可按同一措辞自行同步（改前留 `.bak` 快照）。**本仓不碰任何消费者文件、不记录消费者名/路径**。② 的 description 改动随插件升级自动传播到所有消费者，无需逐仓改。

## 5. 冲突提示 / 边界（执行前必读）

**[冲突提示] ② 通用、finish 场景 opt-in —— 未 copy 的消费者会触发但无落点**
- **冲突点**：② 的 description 是上游通用面，装了插件就生效；但 `finish` 场景只在 `.kb-topology.example.yaml`，**不在 base**（刻意，避免每会话进菜单耗 token）。未把 finish copy 进自己运行时拓扑的消费者，收尾时模型会去 `x-kb scenarios` 找 finish 却找不到。
- **要求的降级**：这是**优雅 no-op**（`scenarios` 不列 finish → 路由无落点 → 模型不做任何进化），不是报错。执行时确认 x-kb skill / kb-routing 在「触发但无匹配场景」时静默退出、不猜动词、不硬造。若发现会报错或硬猜，需在 kb-routing 侧补一条「无匹配即静默」。
- **建议**：description 措辞已含「evaluate whether … worth」，天然允许「评估后发现没有 → 不做」，与无落点降级一致。

**[冲突提示] 与 topology-evolve 既有设计的兼容**
- 既有设计：显式召回 · 单会话只**追加 + 软禁用候选** · 真删/调序走 topology-curate · **接受后才写**。
- ② 只改「何时被想起」，**不改「怎么写」**：收尾评估触发的仍是 topology-evolve skill 原有的「提议→接受→只追加」协议，**不得**借此把「评估完直接改拓扑」变成自动写盘。自动写仍留人闸。

**软触发非 100%**：② 依赖模型在收尾自匹配 description。本仓同时装了 superpowers（1% 规则）会显著加强重扫；纯消费者若无同类「每步重扫 skill」的宿主norm，触发率更软。这是接受的代价（superpowers 的 finish 也非 100%，它多一层「链终态」兜底，本方案不做那层）。

## 6. Evidence（证据锚点）

- 根因：`extension/claude/kb-debt-hook.mjs:94`（bootstrap 只 SessionStart 注一次）；attention 三态无收尾态 `cli/commands/kb-topology-attention.mjs`；`finish` 仅在 `.kb-topology.example.yaml:80-83`，不在 base。
- 注入投影层更正：`.kb-topology.base.yaml cli.hook.injection` 里 `menu` kind **无 `events:` 映射**（只有 `staleness`/`nudge`/`flowGate` 带 events）→ 场景菜单跨 claude/pi/kimi 仅 SessionStart 注；Stop 只承载 `staleness`（Claude 默认 shadow/关）+ `nudge`（flow 停滞催办），二者均不重发菜单、不点名 finish。`agent_end` 是 pi 的 staleness 注入位（`.kb-topology.base.yaml:111`），非 Claude、非 menu。
- superpowers 机制：`~/.claude/.../superpowers/6.1.1/hooks/hooks.json`（只 SessionStart）；`executing-plans/SKILL.md:35-36`（终态显式调 finishing skill）；deepwiki 确认「explicit invocation + 1% rule + description discovery，无 Stop hook」。
- pua 机制：deepwiki 读到其 `hooks.json` 注册 `Stop`（`pua-loop-hook.sh`/`stop-feedback.sh`），扫 `<loop-abort>`/`<loop-pause>`/`completion_promise` + 频率闸。
- ② 目标现状：`skills-def/cli/x-kb/SKILLS.md:3-9`（触发条件枚举，缺收尾分句）。
- 三层触发落点分析：`docs/report/2026-07-20-skill-trigger-hook-points.md`。

## 7. Verify（验收）

1. **静态自洽**：改完跑 `pnpm run check`（consistency/routing/paths/flow/debt）全绿——确认 description/label 改动不破坏契约与对账。
2. **路由落点**：`node cli/kb-cli.mjs scenario finish --json` 正确返回 `route_to: topology-evolve` 且 `next_action` 指向 `skills-data/topology-evolve/SKILLS.md`（① 改 label 不应改变路由）。
3. **触发率（软触发，需真机）**：用私库 external-evals 起真宿主跑「长任务收尾」场景 N 次，量化 finish 命中率（改前基线≈0 → 改后应显著上升）。这是唯一能证明 ② 生效的证据，静态测试证不了软触发。
4. **降级**：在一个**没有** finish 场景的拓扑上模拟收尾触发，确认 `scenarios` 无 finish 时路由静默 no-op、不报错、不猜动词。

## 8. 残余风险

- ② 软触发率取决于模型服从与宿主重扫强度，非确定性；要「收尾必触发」需另加 ③（本轮不做）。
- 收尾意图与 stage-summary 的边界靠措辞消歧，仍可能偶发误路由到 stage-summary；真机跑分时一并观察。
- 未 copy finish 的消费者依赖「优雅 no-op」，若 kb-routing 无匹配时的行为不是静默，需补一条（见冲突提示）。

## 非目标

- 不做 ③ Stop hook 收尾注入（pua 路线）；不新造收尾 flow 或独立 topology-evolve host skill。
- 不改 base、不改任何消费者运行时文件、不改 topology-evolve skill 的写盘协议。
- 不实现自动写拓扑：仍走「提议→人接受→只追加」。
