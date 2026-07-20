---
type: report
title: 勾住 skill 每次触发：可行性与钩子落点分析
description: 验证「skill 每次被触发（非首次加载）时勾住它做自己的事」这一脑洞——拆解触发的三种实际形态，给出三层钩子落点及其仓内证据，标注已验证/未验证边界。
tags:
  - hook
  - skill-trigger
  - kimi
  - flow
  - feasibility
status: partial
date: 2026-07-20
scope: 机制可行性分析（无代码改动）；宿主语境 Kimi Code，证据全部来自本仓源码/设计文档/确定性测试
related:
  - ../design/2026-07-17-kimi-code-extension-adapter.md
  - ../design/2026-06-16-kb-routing-hook-resync-injection.md
  - ../design/2026-07-13-recall-trace.md
  - 2026-07-15-consume-nodes-form.md
timestamp: 2026-07-20T00:03:09Z
sha256: 0f19904774aa460be731b0e47718fbb9b05053ffbee9d5b575b0d3dd457cbb8b
---

# 勾住 skill 每次触发：可行性与钩子落点分析

> 脑洞：一个 skill 被触发时勾住它做自己的事；反复触发时也每次都勾住。
> 结论：**能**。且「每次都勾住」恰是 hook 层的默认形态——真正需要设计的只有两件事：勾哪一层（取决于触发形态）、状态怎么管（第几次 / 累积量）。

## 摘要

| 子问题 | 一句话答案 | 状态 |
| --- | --- | --- |
| 每次触发都能勾住吗？ | hook 每事件必 fire、无记忆，反复触发天然每次都勾 | 已验证（机制层） |
| 勾在哪？ | 三层落点：编排层 flow script 节点 / 宿主 PreToolUse hook / 旁路 trace·debt·attention | 见 §5 判定表 |
| 「触发后」能勾吗？ | Kimi 无可注入的 PostToolUse；只能靠编排层下一跳或 Stop | 已验证（事件清单） |
| 能知道「第几次」吗？ | hook 不记数，需自管状态，三种模板均在仓内 | 已验证（模板存在） |

两个硬边界（先于一切方案选型）：

1. **consume_nodes 批量披露型触发零工具调用**——hook 层原理性看不见，只有编排层勾得住。
2. **Kimi 可注入/可阻断事件仅 `UserPromptSubmit` / `PreToolUse` / `Stop`**——没有工具级「事后」落点。

## 1. 语义对齐：「每次触发」是默认，「只勾首次」才是机关

宿主 hook 像门铃：每按必响，本身没有记忆。因此脑洞里「反复触发时也能勾住吗」不需要额外争取——它是默认行为；反过来，「只在首次触发时勾一次」才需要额外机关。

具体例子（仓内现成的「收敛机关」）：Kimi 的 `UserPromptSubmit` **每个用户回合都 fire**,x-kb 用 `<tmpdir>/kb-kimi/<session_id>.json` 记 `bootstrapped`，每回合先读状态、已标记则静默透传，把「每回合事件」收敛成「一会话注一次」（`extension/kimi/kb-kimi-hook.mjs:79-99`；行为契约 `@behavior 二轮静默`，测试 `tests/kimi-hook.test.mjs`)。同一个模式反过来用——不收敛、改计数——就是「每次触发都勾且知道第几次」。

## 2. 「skill 被触发」的三种实际形态

直觉句：在 x-kb 语境下，skill 主要不是被「调用」，而是被「披露」——base topology 的 9 个 kb-* 成员全部登记为 `kind: prompt, path: ...SKILLS.md`(`.kb-topology.base.yaml:79-87`)。触发形态决定钩子落点：

```mermaid
flowchart TD
  subgraph 触发形态
    A["形态 A：宿主 Skill 工具调起<br/>（编排链 ref kind:skill / 宿主自带 skills）"]
    B1["形态 B1：披露型 · 经 Read<br/>（kind: prompt, path: ...）"]
    B2["形态 B2：披露型 · consume_nodes 批量<br/>（payload 随 scenario --json 直接进上下文）"]
  end
  A -->|"每次触发 = 一次 Skill 工具调用"| P1["PreToolUse matcher 匹 'Skill'<br/>每次 fire · 可注入 / deny"]
  B1 -->|"每次触发 = 一次 Read 工具调用"| P2["PreToolUse matcher 匹 'Read' + 路径正则<br/>每次 fire"]
  B2 -->|"零工具调用"| X["hook 层无事件 · 不可见"]
  A & B1 & B2 --> F["编排层：flow 下一跳 script 节点<br/>x-kb run-node 确定性执行 · 全形态覆盖"]
```

- 形态 B2 的协议依据：`next_action.type: consume_nodes` 把多跳纯 prompt 链的 `payload` / `resolved_path` 批量直接披露（`x-kb skills get core`；形态分析见 [2026-07-15-consume-nodes-form.md](2026-07-15-consume-nodes-form.md))。

## 3. 三层钩子落点

### 3.1 编排层（官方机制，唯一覆盖全形态）

直觉句：把「skill 节点 → 我的 script 节点」编进同一条 flow，做事就是链上的下一跳，由状态机保证必达。

- 机制：节点 `kind: script` 带 `run: <shell>`(`.kb-topology.example.yaml:40-44`);flow 状态机串联节点（同文件 56-63);flow dispatch 走到 script 节点时吐 `x-kb run-node <id>` 确定性执行，AI 不自行拼路径。
- 具体例子：example 里的 `doc-health-check` 链——`doc-review`(prompt)→ `health-check`(script，跑 `node cli/kb-check-topology.mjs`，带 `gate: true`)。
- 硬闸保证：`gate: true + enforce` 未过时，`PreToolUse(Bash)` deny 标准 `x-kb flow next`(`extension/kimi/kb-kimi-hook.mjs:107-116`；判定逻辑 `extension/core/kb-gate.mjs`；测试 `tests/kimi-hook.test.mjs`、`tests/flow.test.mjs`)。
- 反复触发：flow 支持多实例（`--as/--on`)，每次触发一条实例、游标独立（`x-kb skills get core` flow 动词表）。

### 3.2 宿主 PreToolUse hook（触发前，按工具名拦截）

直觉句：Kimi 的 hook 是进程外子进程，stdin 收事件 JSON、stdout 回注入或 deny——matcher 是匹配工具名的正则，拦 `Bash` 已实证，拦 `Skill`/`Read` 是同机制推断。

- 机制：hook 条目字段 `event / matcher / command / timeout`;`PreToolUse` 载荷 `{tool_name, tool_input, tool_call_id}`,matcher 匹配**工具名**(`docs/design/2026-07-17-kimi-code-extension-adapter.md` §2)。
- 已实证：`matcher: "Bash"` 拦未过闸的 `x-kb flow next`(`extension/kimi.plugin.json:12-17`)。
- 推断（未实证）:`matcher: "Skill"`（形态 A)、`matcher: "Read"` + 路径正则（形态 B1）同源可挂；hook 内可做任意副作用（写文件、通知、调外部），契约是恒 exit 0 fail-open(`extension/kimi/kb-kimi-hook.mjs:56-71` 吞错范式）。
- 解锁方式（可复现最小实验）：挂一个 `matcher: "Skill"` 的 hook，命令只把 stdin JSON 追加写日志；触发一次 skill，看 `tool_input` 字段形态。

### 3.3 旁路观察层（留痕与累积，零侵入）

直觉句：不改链、不拦工具，也能在每次召回/检查点留下自己的痕迹或累积数学。

- **召回 trace**:`x-kb trace-on` 后每次召回（`scenarios`/`scenario`/`attention`）追加一行 JSONL，区分 `source: hook | manual`(`.kb-topology.example.yaml:25-32`；设计 `docs/design/2026-07-13-recall-trace.md`；测试 `tests/trace.test.mjs`)。
- **attention 决策点**:hook 载荷每回合决策——空闲→菜单 / 僵住→催办 / gate 未过→提示（`x-kb skills get core` 动词表）。
- **debt reducer**:「勾住每次检查点做累积数学」的现成模板——arm → 按体量累加 → 阈值 + 冷却 → 分级注入 L1/L2(`extension/core/kb-debt-core.mjs:60-80`；测试 `tests/debt.test.mjs`、`tests/debt-hook.test.mjs`)。

## 4. 「第几次」的状态管理模板

hook 本身无状态，三种仓内现成模板按需抄：

| 模板 | 记什么 | 证据 |
| --- | --- | --- |
| session 键 state 文件 | 任意计数/标记（bootstrap 守卫的反向用法） | `extension/kimi/kb-kimi-hook.mjs:169-182`（读写助手 + sanitize) |
| flow 多实例游标 | 每次触发一条实例，各记各的进度与 gate 凭据 | `x-kb skills get core`(flow `--as/--on`);`tests/flow.test.mjs` |
| debt reducer | tick / 阈值 / 冷却 / maxLevel 分级 | `extension/core/kb-debt-core.mjs:34-51`(DEFAULT_STATE / DEFAULT_CONFIG) |

## 5. 判定表（每条挂证据）

| 判定问题 | 结果 | 证据 |
| --- | --- | --- |
| 反复触发时每次都 fire? | 通过 | UserPromptSubmit 每回合 fire + state 守卫实证：`extension/kimi/kb-kimi-hook.mjs:79-99`;`tests/kimi-hook.test.mjs` |
| 事前勾（形态 A/B1)? | 未验（推断） | matcher 机制同源：`docs/design/2026-07-17-kimi-code-extension-adapter.md` §2；实证仅 `Bash`:`extension/kimi.plugin.json:12-17` |
| 事前勾（形态 B2)? | 失败（原理性） | consume_nodes 批量披露零工具调用：`x-kb skills get core`;[2026-07-15-consume-nodes-form.md](2026-07-15-consume-nodes-form.md) |
| 事后勾（编排层）? | 通过 | script 节点 + flow 串联：`.kb-topology.example.yaml:40-44, 56-63`;`tests/flow.test.mjs` |
| 事后勾（Kimi 工具级）? | 失败（无事件） | 可注入/可阻断仅三事件、无 PostToolUse:`docs/design/2026-07-17-kimi-code-extension-adapter.md:31` |
| 阻断 skill 触发？ | 部分 | PreToolUse deny 已实证于 Bash:`extension/kimi/kb-kimi-hook.mjs:107-116` + `tests/kimi-hook.test.mjs`;Skill matcher deny 未实证 |
| 知道「第几次」? | 通过（需自管） | 三种模板均在仓内：见 §4 |

## 6. 剩余风险

- **形态误判风险**：要勾的 skill 若是 B2 消费形态，hook 方案做出来会发现一个事件都收不到——动手前先确认消费形态（§2 图）。
- **flow 桶共享**:Kimi 无 per-session env 注入，flow 状态落 `default` 桶跨会话跨仓共享（`extension/kimi/kb-kimi-hook.mjs:134-141`)；多会话并发勾同一 flow 会串，隔离需手动 `KB_FLOW_SESSION=xxx`。
- **fail-open 约束**:hook 必须恒 exit 0，自定义逻辑里的异常/阻塞会拖垮交互；照 `kb-kimi-hook.mjs` 的吞错范式写。
- **Kimi 专属边界**：本报告宿主语境是 Kimi Code;Claude/Codex 另有 `SessionStart`/`Stop` 全套与债务提醒（`extension/README.md`)，不在本报告验证范围。

## 非目标

- 不实现任何 hook / flow 原型；`matcher: "Skill"` 的最小实证实验留作后续动作。
- 不复述 x-kb 路由协议与 debt 语义本身（分别见 `x-kb skills get core` 与 [2026-06-16-kb-routing-hook-resync-injection.md](../design/2026-06-16-kb-routing-hook-resync-injection.md))。
- 不评估「勾住之后做什么」的业务设计，只验证「能不能勾、勾在哪」。
