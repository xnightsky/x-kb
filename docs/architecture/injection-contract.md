---
title: 注入契约 —— 投递层「何事件注入何物」跨 adapter 校准
date: 2026-07-13
status: active
---

> 本文固化 extension（投递层）的**注入契约**：注入分几类、两个 adapter（Claude Code hooks / pi extension）各用哪个事件承载哪一类、两边都必须守的不变量。
> 投递层的定位见 [`skill-ai-cli-topology-boundary.md`](skill-ai-cli-topology-boundary.md)：**hooks 是架在 CLI 上的可选增强，把 CLI 输出送进对话，不依赖任何具体 skill**。本文是那句话的细则。

## 一句话

投递层有**两个 adapter**——Claude Code 走**进程外子进程**（`hooks.json` 声明、stdout 出 JSON），pi 走**进程内 extension**（`pi.on(event, handler)`）。**事件面不同，但注入语义必须一致**。注入只有**四类 + 一个闸**；每个 adapter 各维护一张事件表，随各自宿主版本就地校准。

投递层曾有一条 **slash command 面**（用户敲 `/kb-*` 主动 pull 动作），已于 2026-07 全部移除，改为 CLI 动词直接调用（见下文[「已移除：slash command」](#已移除slash-command)）。本体讲注入（push）。

## 注入的四类 + 一个闸（adapter 中立）

| kind | 是什么 | 节奏 | 心智类比 |
| --- | --- | --- | --- |
| `bootstrap` | CLI 当前 core + 场景菜单 + 下一动作过渡 | **每会话一次·会话开始** | 会话级启动协议 |
| `menu` | core 获取失败时的场景菜单降级 | **仅 bootstrap 降级** | 不宣称首动作可靠 |
| `staleness` | 路由债再同步（飘离 KB 太久，建议再入 kb-routing） | 回合级动态·arm 后越阈才发 | 动态提醒 |
| `nudge` | flow 实例停滞催办（挂着未推进） | 回合级·停滞才发 | 动态提醒 |
| flow-gate `deny` | 拦未过闸的标准 flow next | 命中才发 | 硬闸 |

**两条线互不抢活**：`bootstrap`（或失败时的 `menu`）是会话级启动上下文；`staleness`/`nudge` 是「你飘远了 / 链路挂住了」（回合级、动态、按债与停滞判）。**启动上下文不得每回合重注**——那是 staleness 该管的事。

```text
   会话级（静态，开局一份）          回合级（动态，按需补）
  ┌───────────────────────┐      ┌───────────────────────────┐
  │  bootstrap（menu 降级）│      │  staleness / nudge         │
  │  一次·会话开始          │      │  arm 后越阈 / 停滞才发       │
  └───────────────────────┘      └───────────────────────────┘
         互不抢活；启动注入不替 staleness 兜「飘远」
```

## Claude Code adapter 事件表

进程外子进程（`extension/claude/kb-debt-hook.mjs`），`hooks.json` 声明；stdout 出 `{hookSpecificOutput:{additionalContext}}`（CC 包成 system-reminder 塞下一回合）或 `{permissionDecision}`；**恒 exit 0**（绝不阻塞会话）。

| CC 事件 | 注入什么（kind） | 出口 | 默认 |
| --- | --- | --- | --- |
| `SessionStart` | `bootstrap`；core 失败时 `menu` 降级 | additionalContext | 常开 |
| `PreToolUse`(Bash) | flow-gate `deny`（仅命中未过闸 flow next） | permissionDecision | 命中才发 |
| `Stop` | `staleness` / `nudge` | additionalContext | staleness 默认**关**（`KB_DEBT_EMIT=1` 开）；nudge 默认开 |

## pi adapter 事件表

进程内 extension（`extension/pi/index.mjs`），`pi.on(event, handler)`。**校准依据：本机 `@earendil-works/pi-coding-agent@0.80.6` 的 `dist/core/extensions/types.d.ts`、`package-manager.js` 与 `resource-loader.js`（S1 真身）**——非 DeepWiki 摘要（S2，实测其事件 registry 不全、误导）。

`*` = 带 Result 类型（可 influence/改）。**全事件里只有 `context` 能注入 messages**（`ContextEventResult.messages`）；`session_start`/`agent_end` 无 Result，不能靠返回值注 messages（但 `agent_end` 仍可命令式调 `ExtensionActions.sendMessage(deliverAs:"followUp")` 入队续跑，非纯观测——见下「已知分歧」）。

| 组 | pi 事件 | 何时 fire | 能注入/改？ | x-kb 用途 |
| --- | --- | --- | --- | --- |
| 会话 | `session_start` | 启动/reload/new/resume/fork | ✗ | 重建 state |
| | `session_info_changed`·`session_shutdown`·`session_compact`·`session_tree` | 元数据/关闭/压缩/树 | ✗ | — |
| | `session_before_switch`*·`_before_fork`*·`_before_compact`*·`_before_tree`* | 各动作**前** | ✓ 可拦 | — |
| 资源 | `project_trust`* | 信任决策 | ✓ | — |
| | `resources_discover`* | session_start 后 | ✓ **返回 skillPaths/promptPaths/themePaths** | 不注册：Pi 已自动发现 `~/.agents/skills`，重复返回 x-kb 路径只会去重 |
| **上下文** | **`context`*** | **每次 LLM 调用前（组装上下文）** | ✓ **返回/改 messages ← 唯一注入口** | 首轮 bootstrap / menu 降级；后续 staleness |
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

## 会话键来源（`--mine` 按哪个变量隔离本会话）

flow 状态按会话键存于 `tmpdir/kb-flow/<会话键>/`；`x-kb flow list --mine` 等按会话过滤的读取，会话键解析优先级（`cli/domain/kb-flow.mjs` `sessionKey`）：

`KB_FLOW_SESSION` › `CLAUDE_CODE_SESSION_ID` › `'default'`

| 宿主 | 提供的会话键变量 | 谁设、设成什么 |
| --- | --- | --- |
| Claude Code | `CLAUDE_CODE_SESSION_ID` | 宿主**原生**注入（总在 env，与插件无关） |
| pi | `KB_FLOW_SESSION` | pi 扩展 `session_start` 设为 `pi-<sessionId>`（`extension/pi/index.mjs`；尊重外部已设值） |

该变量在 `process.env` 里、被宿主的 bash 工具继承，故模型手敲 `x-kb flow list --mine` 与宿主内部读到的是同一会话键、同一份 flow 状态。

> caveat：pi 的键由**扩展**在 `session_start` 写入，非 pi 二进制原生；裸 pi（未加载 x-kb 扩展）无此键，flow 全塌进 `'default'` 桶（多会话互相可见）。Claude 的 `CLAUDE_CODE_SESSION_ID` 是宿主原生。

## 契约不变量（两 adapter 都必须守）

1. **启动上下文 = 每会话一份**，两 adapter 一致；**不得每回合重注**。CC 用 `SessionStart`，Pi 用首个 `context`；resume / 新进程重开随之重注。
2. 正常路径分别读取 `x-kb skills get core --json` 与 `x-kb scenarios --json`，由 `core/kb-menu.mjs` 的共享纯函数生成同一正文；两个 adapter 只允许外层 `cmd` 不同。
3. 完整 `bootstrap` 已包含 CLI 当前 core，第一条主动 x-kb 命令直接是 `x-kb scenario <id> --json`，不得重复探测 `which` / `--version` / `scenarios` / `skills get core`；随后原样执行 `next_action`。
4. core 失败但 scenarios 成功时才注入 `kind=menu` 降级并要求模型主动取 core；scenarios 失败时静默。降级不宣称首动作可靠。
5. adapter 召回带 `X_KB_SOURCE=hook`，recall-trace 记 `source:hook`；core 与 scenarios 都遵守该归因。
6. **归属 tag**：整段套 `<x-kb cmd=hook|pi kind=bootstrap|menu|staleness|nudge>…</x-kb>`；body ≤ 9,000 字符，外层 tag 后加且必须闭合。
7. **pi 注入 `push` + `return` 双保险**：`emitContext` 里 `event.messages` 别名被返回的 `currentMessages`，原地 `push` 已生效；同时返回 `{ messages }`。
8. **恒不破环**：任何异常吞掉、不阻塞会话（CC 恒 exit 0；pi 吞错不破 agent loop）。

## kind × adapter 对齐矩阵

| kind | Claude Code | pi |
| --- | --- | --- |
| `bootstrap` | `SessionStart` | 首个 `context` 一次 |
| `menu`（降级） | `SessionStart` core 失败 | 首个 `context` core 失败 |
| `staleness` | `Stop`（EMIT 默认关） | `context`（arm 后越阈；`agent_end` 记账） |
| `nudge` | `Stop` ✅ | 无（已知分歧） |
| flow-gate | `PreToolUse` ✅ | 无（已知分歧） |

## 已移除：slash command

`/kb-*` slash 命令（Claude 的 `.claude/commands/` 与插件命令 `/kb:routing-status`、pi 的 `registerCommand`）**已全部移除**。

| 宿主 | 原 slash 命令 | 替换为 |
| --- | --- | --- |
| Claude Code（插件） | `/kb:routing-status` | `x-kb flow list` |
| Claude Code（仓本地 dev） | `/kb-on`·`/kb-off`·`/kb-trace-on`·`/kb-trace-off` | `x-kb enable`·`disable`·`trace-on`·`trace-off` |
| Pi | `/kb-status`·`/kb-on`·`/kb-off`·`/kb-trace-on`·`/kb-trace-off` | `x-kb flow list --mine`·`enable`·`disable`·`trace-on`·`trace-off` |

所有开关与状态查询改用对应 CLI 动词直接调用（`x-kb enable` / `disable` / `trace-on` / `trace-off` / `flow list --mine`）。详情见 [`docs/guide/cli/commands.md`](../guide/cli/commands.md)。

## 已知分歧 & 演进

- **staleness 默认开关不对称**：CC 侧 `Stop` staleness 受 `KB_DEBT_EMIT` 闸门、**默认关**；pi 侧 `context` staleness `evaluateKbDebt` 命中即注、**默认开**（arm 后越阈）。本次不动，记此差异。
- **pi 无 `nudge` / flow-gate（指当前 adapter 未实现，非能力缺失）**：x-kb pi adapter 目前不发停滞催办、无硬闸。**能力上 pi 具备**：硬闸可挂 `tool_call`*（`ToolCallEventResult.block`）；停滞催办 / 强制续跑可从 `agent_end`（更准是 `agent_settled`，续跑后才 fire）命令式调 `ExtensionActions.sendMessage(deliverAs:"followUp")` → pi `agent.continue()` 起新一轮（S1：`dist/core/extensions/types.d.ts@0.80.7`；runtime `_handlePostAgentRun`→`agent.continue()` 经 deepwiki 佐证）。但两宿主都无法替模型发起 tool call，续跑仍是「续命+重注」非「保证 pump」——力度取舍见 [scenario-consume-form](../design/2026-07-15-scenario-consume-form.md)。均属后续增量。
- **Pi skill 发现已核实，不是根治点**：0.80.6 的 package manager 会同时自动发现 `~/.pi/agent/skills` 与用户级 `~/.agents/skills`，resource loader 还会按真实路径去重。x-kb 入口已安装到 `~/.agents/skills` 时，再用 `resources_discover` 返回同一路径没有新增语义；行为回放也证明“skill 已可见”不等于弱模型会加载。根治切口应放在 `scenario --json` 的确定性 `next_action` 与 flow dispatch，而不是复制或重复挂载 skill。

## 当前落地

1. `renderBootstrap` 与 `renderScenarioMenu` 位于 `core/kb-menu.mjs`，Claude/Pi 共用。
2. Claude `SessionStart` 与 Pi 首个 `context` 都读取 core + scenarios；Pi 保留 push+return 双保险。
3. `menu` 只作为 core 获取失败的可观测降级，不等价于完整支持。
4. `UserPromptSubmit` 不注册启动上下文，避免每轮重注。

## 血缘

- 边界总纲：[`skill-ai-cli-topology-boundary.md`](skill-ai-cli-topology-boundary.md)
- staleness 半的定点设计：[`../design/2026-06-16-kb-routing-hook-resync-injection.md`](../design/2026-06-16-kb-routing-hook-resync-injection.md)、[`../design/2026-07-10-resync-behavior-replay-calibration.md`](../design/2026-07-10-resync-behavior-replay-calibration.md)
- pi 事件校准源：`@earendil-works/pi-coding-agent@0.80.3` `dist/core/extensions/types.d.ts` + `runner.js`
- pi slash command 校准源：同包 `dist/core/slash-commands.d.ts`（`SlashCommandSource`）+ `extensions/types.d.ts`（`registerCommand` / `ResourcesDiscoverResult.promptPaths`）；DeepWiki 仅粗描述、不作准
