---
title: 注入契约 —— 投递层「何事件注入何物」跨 adapter 校准
date: 2026-07-13
status: active
---

> 本文固化 extension（投递层）的**注入契约**：注入分几类、两个 adapter（Claude Code hooks / pi extension）各用哪个事件承载哪一类、两边都必须守的不变量。
> 投递层的定位见 [`skill-ai-cli-topology-boundary.md`](skill-ai-cli-topology-boundary.md)：**hooks 是架在 CLI 上的可选增强，把 CLI 输出送进对话，不依赖任何具体 skill**。本文是那句话的细则。

## 一句话

投递层有**两个 adapter**——Claude Code 走**进程外子进程**（`hooks.json` 声明、stdout 出 JSON），pi 走**进程内 extension**（`pi.on(event, handler)`）。**事件面不同，但注入语义必须一致**。注入只有**三类 + 一个闸**；每个 adapter 各维护一张事件表，随各自宿主版本就地校准。

## 注入的三类 + 一个闸（adapter 中立）

| kind | 是什么 | 节奏 | 心智类比 |
| --- | --- | --- | --- |
| `menu` | 场景菜单（候选编排入口清单） | **每会话一次·会话开始** | **= skills list**（会话级事实） |
| `staleness` | 路由债再同步（飘离 KB 太久，建议再入 kb-routing） | 回合级动态·arm 后越阈才发 | 动态提醒 |
| `nudge` | flow 实例停滞催办（挂着未推进） | 回合级·停滞才发 | 动态提醒 |
| flow-gate `deny` | 拦未过闸的标准 flow next | 命中才发 | 硬闸 |

**两条线互不抢活**：`menu` 是「本仓有哪些场景」（会话级、静态、像 skills list 开局喂一份）；`staleness`/`nudge` 是「你飘远了 / 链路挂住了」（回合级、动态、按债与停滞判）。**menu 不得每回合重注**——那是 staleness 该管的事。

```text
   会话级（静态，开局一份）          回合级（动态，按需补）
  ┌───────────────────────┐      ┌───────────────────────────┐
  │  menu  = skills list   │      │  staleness / nudge         │
  │  一次·会话开始          │      │  arm 后越阈 / 停滞才发       │
  └───────────────────────┘      └───────────────────────────┘
         互不抢活；menu 不替 staleness 兜「飘远」
```

## Claude Code adapter 事件表

进程外子进程（`extension/claude/kb-debt-hook.mjs`），`hooks.json` 声明；stdout 出 `{hookSpecificOutput:{additionalContext}}`（CC 包成 system-reminder 塞下一回合）或 `{permissionDecision}`；**恒 exit 0**（绝不阻塞会话）。

| CC 事件 | 注入什么（kind） | 出口 | 默认 |
| --- | --- | --- | --- |
| `SessionStart` | `menu` | additionalContext | 常开 |
| `UserPromptSubmit` | `menu`（同一份） | additionalContext | 常开 → **本次固化：删**（见落地清单） |
| `PreToolUse`(Bash) | flow-gate `deny`（仅命中未过闸 flow next） | permissionDecision | 命中才发 |
| `Stop` | `staleness` / `nudge` | additionalContext | staleness 默认**关**（`KB_DEBT_EMIT=1` 开）；nudge 默认开 |

## pi adapter 事件表

进程内 extension（`extension/pi/index.mjs`），`pi.on(event, handler)`。**校准依据：本机 `@earendil-works/pi-coding-agent@0.80.3` `dist/core/extensions/types.d.ts`（S1 真身）**——非 DeepWiki 摘要（S2，实测其事件 registry 不全、误导）。

`*` = 带 Result 类型（可 influence/改）。**全事件里只有 `context` 能注入 messages**（`ContextEventResult.messages`）；`session_start`/`agent_end` 无 Result，只能观测不能注。

| 组 | pi 事件 | 何时 fire | 能注入/改？ | x-kb 用途 |
| --- | --- | --- | --- | --- |
| 会话 | `session_start` | 启动/reload/new/resume/fork | ✗ | 重建 state |
| | `session_info_changed`·`session_shutdown`·`session_compact`·`session_tree` | 元数据/关闭/压缩/树 | ✗ | — |
| | `session_before_switch`*·`_before_fork`*·`_before_compact`*·`_before_tree`* | 各动作**前** | ✓ 可拦 | — |
| 资源 | `project_trust`* | 信任决策 | ✓ | — |
| | `resources_discover`* | session_start 后 | ✓ **返回 skillPaths/promptPaths/themePaths** | —（见演进） |
| **上下文** | **`context`*** | **每次 LLM 调用前（组装上下文）** | ✓ **返回/改 messages ← 唯一注入口** | staleness（**本次补 menu**） |
| provider | `before_provider_request`* | 发 provider 请求前 | ✓ 改 payload | — |
| | `after_provider_response` | 收到响应后 | ✗ | — |
| agent 循环 | `before_agent_start`* | loop 起步前 | ✓ | — |
| | `agent_start` | loop 开始 | ✗ | — |
| | **`agent_end`** | **一次用户回应末（每 loop 一次）** | ✗ | 记账检查点 |
| | `turn_start`·`turn_end` | 每 LLM 往返（细粒度） | ✗ | ✗（弃用：太细，每工具轮都触发） |
| 消息流 | `message_start`·`message_update`·`message_end`* | 助手消息流 | end 带 Result | — |
| 工具 | `tool_execution_start`·`_update`·`_end` | 工具执行 | ✗ | — |
| | `tool_call`*·`tool_result`* | 工具调用/结果 | ✓ 可改 | — |
| 输入 | `model_select`·`thinking_level_select` | 选型 | ✗ | — |
| | `user_bash`*·`input`* | 用户 bash/输入 | ✓ | — |

### `context` 注入机制（`emitContext`，runner.js）

```js
async emitContext(messages) {
  let currentMessages = structuredClone(messages);       // 给 handler 的是克隆
  for (...handlers) {
    const event = { type:"context", messages: currentMessages };  // event.messages 别名 currentMessages
    const handlerResult = await handler(event, ctx);
    if (handlerResult && handlerResult.messages)          // 认「返回值」
      currentMessages = handlerResult.messages;
  }
  return currentMessages;                                 // 这个才进 provider
}
```

- **契约口径：handler 返回 `{ messages }`。** pi 用返回值更新 `currentMessages` 并送 provider。
- 原地 `event.messages.push()` **已生效**（`event.messages` 别名 `currentMessages`、无返回时保留被改的引用；mock 测试亦守此）；本项目 **`push` + `return` 双保险**——push 满足现行行为与测试，`return { messages }` 兼顾官方 `ContextEventResult` 契约，不赌单一路径。
- handler 抛错被 `emitContext` 吞掉（`emitError`），不破 agent loop。

## 契约不变量（两 adapter 都必须守）

1. **`menu` = 每会话一份·会话开始**，两 adapter 一致；**不得每回合重注**。CC 用 `SessionStart`；pi 用**首个 `context`**（本会话未注过时注一次，closure 标志守之）。resume / 新进程重开随之重注一份——与 CC `SessionStart`（reason=resume 亦 fire）「每会话 boot 一次」同口径。
2. **`menu` 数据取自 `x-kb scenarios --json`（字段 `{id, label}`），渲染读 `label`**；**一个共享纯函数**（`core/kb-menu.mjs`）两 adapter 同用，不各写各的。
3. **`menu` 载荷「自包含」，两 adapter 一致**：除场景清单外内联一行消费说明书（`先 x-kb skills get core 看用法总纲，再 x-kb scenario <id> 展开`）。依据 boundary doc「hooks 不依赖 skill」——注入的菜单必须**脱离 x-kb Skill 也自明可用**（pi 无 skill 层，claude 的 Skill 只是冗余强化）。
4. **`menu` 注入带 `X_KB_SOURCE=hook`** → recall-trace 记 `source:hook`（观测归因，与 CC 对齐）。
5. **归属 tag**：整段套 `<x-kb cmd=hook|pi kind=menu|staleness|nudge>…</x-kb>`（cmd 标 adapter，kind 标类别）；additionalContext ≤ 10,000 字符、陈述句不可命令式。
6. **pi 注入 `push` + `return` 双保险**：`emitContext` 里 `event.messages` 别名被返回的 `currentMessages`，原地 `push` 已生效（mock 测试亦守此）；同时 `return { messages: event.messages }` 兼顾官方 `ContextEventResult` 契约，不赌单一路径。
7. **恒不破环**：任何异常吞掉、不阻塞会话（CC 恒 exit 0；pi 吞错不破 agent loop）。

## kind × adapter 对齐矩阵

| kind | Claude Code | pi |
| --- | --- | --- |
| `menu` | `SessionStart` ✅ + ~~`UserPromptSubmit` 每轮重注~~ ← **删** | ~~无~~ → **补：首个 `context` 一次** |
| `staleness` | `Stop`（EMIT 默认关） | `context`（arm 后越阈；`agent_end` 记账） |
| `nudge` | `Stop` ✅ | 无（已知分歧） |
| flow-gate | `PreToolUse` ✅ | 无（已知分歧） |

## 已知分歧 & 演进

- **staleness 默认开关不对称**：CC 侧 `Stop` staleness 受 `KB_DEBT_EMIT` 闸门、**默认关**；pi 侧 `context` staleness `evaluateKbDebt` 命中即注、**默认开**（arm 后越阈）。本次不动，记此差异。
- **pi 无 `nudge` / flow-gate**：pi 无 `Stop` 停滞催办、无 `PreToolUse` 硬闸等价物。停滞催办可挂 `agent_end`、硬闸可挂 `tool_call`*（有 Result 可拦），均属后续增量。
- **pi 无 skill 层的根治路径**：`resources_discover`* 可返回 `skillPaths/promptPaths` ——理论上 extension 能像 CC 的全局 skill 那样，给 pi 动态挂 skill/prompt 文件。这是把 x-kb Skill「怎么用 kb-cli」正文注入 pi 的正道；本次先用「自包含 menu」折中（不变量 3），根治留作演进。

## 落地清单（随 `pi-scenario-menu` 分支收敛到本契约）

1. 修 `renderScenarioMenu`：`signal` → `label`（对齐 CLI 真实输出），同步改 `hook-events.test.mjs` 夹具。
2. `renderScenarioMenu` 提到 `core/kb-menu.mjs`（纯函数），CC / pi 两 adapter 同 import；载荷加自包含消费说明书。
3. pi `context`：首个 fire 注入 `menu`（push+return 双保险、closure `menuInjected` 标志、带 `X_KB_SOURCE=hook`；resume 重开重注）。
4. CC：删 `UserPromptSubmit` 的 `menu` 注入，只留 `SessionStart`。

## 血缘

- 边界总纲：[`skill-ai-cli-topology-boundary.md`](skill-ai-cli-topology-boundary.md)
- staleness 半的定点设计：[`../design/2026-06-16-kb-routing-hook-resync-injection.md`](../design/2026-06-16-kb-routing-hook-resync-injection.md)、[`../design/2026-07-10-resync-behavior-replay-calibration.md`](../design/2026-07-10-resync-behavior-replay-calibration.md)
- pi 事件校准源：`@earendil-works/pi-coding-agent@0.80.3` `dist/core/extensions/types.d.ts` + `runner.js`
