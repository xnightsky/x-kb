---
title: 注入契约 —— 投递层「何事件注入何物」跨 adapter 校准
date: 2026-07-13
updated: 2026-09-04
status: active
---

> 本文固化 extension（投递层）的**注入契约**：注入分几类、四个已实现 adapter（Claude Code hooks / pi extension / Kimi Code hooks / Codex hooks）各用哪个事件承载哪一类、所有 adapter 必须守的不变量。
> 投递层的定位见 [`skill-ai-cli-topology-boundary.md`](skill-ai-cli-topology-boundary.md)：**hooks 是架在 CLI 上的可选增强，把 CLI 输出送进对话，不依赖任何具体 skill**。本文是那句话的细则。

## 一句话

投递层有**四个已实现 adapter**——Claude Code 走进程外 command hook，Pi 走进程内 extension，Kimi Code 走插件内进程外 command hook，Codex 走薄 wrapper 复用 Claude adapter（用户级 plugin，`SessionStart` / `PreToolUse(Bash)` / `Stop` 已覆盖）。各宿主可以共享 `bootstrap / staleness / nudge / flow-gate` 这组**策略词汇**，不能据此宣称它们观察到相同事实、理解相同语义；宿主“能做”与 x-kb“已做”必须分栏记录。

投递层曾有一条 **slash command 面**（用户敲 `/kb-*` 主动 pull 动作），已于 2026-07 全部移除，改为 CLI 动词直接调用（见下文[「已移除：slash command」](#已移除slash-command)）。本体讲注入（push）。

## 适配的是宿主，不是模型名

x-kb 对接的是 AI coding **宿主事件契约**：会话何时开始、何时提交 prompt、何时调用工具、何时压缩、何时结束回合，以及输出如何进入下一次模型请求。hook 属于宿主运行时，不属于“AI 语言”；模型差异不应复制成另一套事件 adapter。

| 层 | 负责什么 | 变化时怎么处理 |
| --- | --- | --- |
| 策略词汇 | bootstrap、staleness、nudge、flow-gate | 可跨宿主共享名称和日志字段，不共享事实结论 |
| 宿主原始事件 | 事件名、输入字段、注入角色、阻断方式、状态位置 | 每个宿主单独适配、逐版本真测 |
| adapter 确定性派生 | 首次事件、路径变化、工具失败、flow 状态、体量和停滞 | 只用可复算谓词，记录缺失与覆盖盲区 |
| 语义分类 | 目标变化、职责边界、知识需求、不确定性、结论和影响度 | 独立 classifier/规则/人工标注；概率输出，不属于 hook 契约 |
| 模型策略 | 线索显式度、提醒措辞、阈值、是否采用 | 在同一 adapter 上分别标定 |

因此“Codex 如何召回”首先是 Codex CLI/App 载体问题，不等同于某个 OpenAI 模型的能力判断；同理，Pi 可以挂不同 provider，事件面仍由 Pi 决定。

### hook 能力硬边界

```text
宿主原始事件 → adapter 确定性派生 → 可选语义 classifier → policy → 宿主投递/阻断
     hook             adapter              非 hook 真值          x-kb         hook
```

- `UserPromptSubmit` 只证明收到新文本，不证明目标或阶段改变。
- 路径参数只证明访问或写入某路径，不证明跨越模块职责边界。
- 工具失败只证明调用失败，不证明需要历史知识或外部调研。
- `Stop` / `agent_end` 只证明一轮即将结束，不证明正在形成高价值结论。
- resume、compact、model-select 只在宿主真实暴露时成立，也不自动等于注意力已衰减。
- hook 可以调用规则或模型做语义分类，但判定来自 classifier，必须记录版本、置信度和误判；不能改名为“hook 已识别边界”。

本仓当前三个 adapter 都没有目标变化、职责边界、不确定性或结论形成 classifier。它们实现的是一次性 bootstrap、确定性 flow-gate、体量债和 mtime 停滞判断。

## 注入的四类 + 一个闸 + 已读记忆双格（adapter 中立）

| kind | 是什么 | 节奏 | 心智类比 |
| --- | --- | --- | --- |
| `bootstrap` | CLI 当前 core + 场景菜单 + 下一动作过渡 | **每会话一次·会话开始** | 会话级启动协议 |
| `menu` | core 获取失败时的场景菜单降级 | **仅 bootstrap 降级** | 不宣称首动作可靠 |
| `staleness` | 路由债再同步（飘离 KB 太久，建议再入 kb-routing） | 回合级动态·arm 后越阈才发 | 动态提醒 |
| `nudge` | flow 实例停滞催办（挂着未推进） | 回合级·停滞才发 | 动态提醒 |
| flow-gate `deny` | 拦未过闸的标准 flow next | 命中才发 | 硬闸 |
| `readanchor` | compaction 后重注「已读文件锚点」指针清单（已读未变/已变两组，只注指针不注全文） | **compaction 后一次** | 失忆补偿（pi-only，P1 shadow） |
| `readGate` | 去重「本会话已读且文件未变」的重复全文 read（mtime 判定，stub 替换全文，不拒绝调用；同一 mtime 基准去重一次即放生；`paths` 白名单限定作用域，出厂 `${REPO_ROOT}`） | 命中才发 | 软闸（pi-only，P1 shadow；2026-09-06 起 block → 软 stub 对齐 CC dedup，2026-09-07 融合 gated/retry-release + paths 作用域） |

**已读记忆双格（2026-09-04，pi-only）**：`readanchor`/`readGate` 共享同一份会话级 `readLog`（path → mtime/ts，LRU 50），由确定性机制回答「读过没有、文件变没变」——重读主因是 compaction 失忆（53.6% 重读紧跟 compaction），不靠模型回忆。硬语义：`offset/limit` 抽样豁免（逃生口）、mtime 已变放行（变更复合理性）、fallback=off（投影失效不悄悄开）、`paths` 作用域白名单（出厂 `${REPO_ROOT}` 仅当前仓，`'*'` 全量）。判定矩阵、分期与验证点见 [`../design/2026-09-04-read-anchor-gate.md`](../design/2026-09-04-read-anchor-gate.md)；P1 现状 = 双 shadow（照算照记、不注不替换）。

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
| | `session_info_changed`·`session_shutdown`·`session_compact`·`session_tree` | 元数据/关闭/压缩/树 | ✗ | `session_compact` → readanchor 置位 |
| | `session_before_switch`*·`_before_fork`*·`_before_compact`*·`_before_tree`* | 各动作**前** | ✓ 可拦 | — |
| 资源 | `project_trust`* | 信任决策 | ✓ | — |
| | `resources_discover`* | session_start 后 | ✓ **返回 skillPaths/promptPaths/themePaths** | 不注册：Pi 已自动发现 `~/.agents/skills`，重复返回 x-kb 路径只会去重 |
| **上下文** | **`context`*** | **每次 LLM 调用前（组装上下文）** | ✓ **返回/改 messages ← 唯一注入口** | 首轮 bootstrap / menu 降级；后续 staleness；compaction 后 readanchor |
| provider | `before_provider_request`* | 发 provider 请求前 | ✓ 改 payload（**含 system prompt**） | **未用**：三 adapter 里唯一能动态改系统提示词的口子；底层/风险高，**暂不启用**（其余 hook 只注会话上下文，不触系统提示） |
| | `after_provider_response` | 收到响应后 | ✗ | — |
| agent 循环 | `before_agent_start`* | loop 起步前 | ✓ | — |
| | `agent_start` | loop 开始 | ✗ | — |
| | **`agent_end`** | **一次用户回应末（每 loop 一次）** | ✗ | staleness 记账检查点；readLog 采集 |
| | **`agent_settled`** | **agent run 彻底安定后**（官方：no automatic retry, compaction, or queued continuation will run） | ✗（无 Result；可命令式调 `sendMessage`） | **nudge 触发点**（见下「pi nudge 为何必须挂 `agent_settled`」） |
| | `turn_start`·`turn_end` | 每 LLM 往返（细粒度） | ✗ | ✗（弃用：太细，每工具轮都触发） |
| 消息流 | `message_start`·`message_update`·`message_end`* | 助手消息流 | end 带 Result | — |
| 工具 | `tool_execution_start`·`_update`·`_end` | 工具执行 | ✗ | — |
| | **`tool_call`***·`tool_result`* | 工具调用/结果 | ✓ 可改；`ToolCallEventResult.block` 可拦 | **flow-gate 硬闸**（`tool_call`）+ **readGate 软闸**（`tool_result` stub 替换） |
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

## Kimi Code adapter 事件表

进程外 command hook（`extension/kimi/kb-kimi-hook.mjs`），由 `extension/kimi.plugin.json` 声明。Kimi 当前只有 `UserPromptSubmit`、`PreToolUse`、`Stop` 的返回值能影响主流程；其他生命周期事件只观察。本文不写死事件总数，避免随宿主新增事件产生无意义漂移。

| Kimi 事件 | 宿主能力 | x-kb 当前用途 | 当前是否注入/阻断 |
| --- | --- | --- | --- |
| `SessionStart` | 只观察；hook stdout 不进入主流程 | 未注册 | 否 |
| `UserPromptSubmit` | stdout 可追加到上下文，也可阻断 prompt | 依 `session_id` 状态守卫，把首回合事件收敛为每会话一次 `bootstrap` / `menu` | 首回合注入 |
| `PreToolUse(Bash)` | 可 deny 工具调用并反馈原因 | flow-gate `deny` | 命中未过闸才阻断 |
| `Stop` | 可阻止停止并让模型继续 | 未注册；没有 transcript/messages，暂不做 volume debt | 否 |
| `PostCompact` 等观察事件 | 可更新外部状态，返回值不影响主流程 | 未注册 | 否 |

Kimi 插件另有 `sessionStart.skill` 静态载体，可在会话开始加载一份 skill 文本，但它**只注入文本、不执行 CLI**。因此：

- 若只需要稳定召回纪律，可用 `sessionStart.skill`；
- x-kb 的动态 bootstrap 必须读取当前 core 与 scenarios，当前仍由首个 `UserPromptSubmit` command hook 执行；
- “Kimi 的 `SessionStart` hook 不能动态注入”不能写成“Kimi 宿主没有会话开始载体”。

## Codex 宿主能力与 adapter 覆盖

Codex 当前支持用户级/项目级 `hooks.json`、`config.toml` inline hooks，以及插件随包 hooks；项目级 hooks 只在可信项目中加载，非托管 hook 还需用户审阅并信任。x-kb Codex adapter 以**用户级 plugin** 形式交付，用薄 wrapper 复用 Claude adapter，已覆盖 `SessionStart` / `PreToolUse(Bash)` / `Stop` 三类事件；其余载体仍是可映射能力而非已交付行为：

| 研究目标 | Codex 原始载体 | 载体能硬证明 | 不能推出 | x-kb 当前状态 |
| --- | --- | --- | --- | --- |
| 稳定召回纪律 | 全局、仓库及目录级 `AGENTS.md` / `AGENTS.override.md` | 指令进入持久规则层 | 模型一定采用 | 已有 CLI-only 指南；依赖模型遵从 |
| 会话 bootstrap | `SessionStart(startup\|resume\|clear\|compact)` 的 model-visible additional context | thread/start source 到达 | 目标变化或记忆丢失 | **已实现** |
| 用户输入候选 | `UserPromptSubmit` | 新 prompt 文本到达 | 目标/阶段发生变化 | adapter 未实现 |
| 工具前 gate | `PreToolUse` | 被覆盖的本地工具名与参数 | 动作高影响或缺知识；hosted tools 可绕过 | **已实现**（matcher `Bash`） |
| 工具后候选 | `PostToolUse` | 被覆盖工具已返回 | 结果构成需召回的失败 | adapter 未实现 |
| compaction 刷新 | `PreCompact` / `PostCompact` | manual/auto compaction 生命周期 | 注意力已经衰减到某程度 | adapter 未实现 |
| 回合末提醒/续跑 | `Stop` | turn scope 即将结束 | 正在形成结论或任务真正完成 | **已实现**（转成一次 `decision:block` continuation，`stop_hook_active` 防循环） |

Codex 每条 model-visible hook 输出约有 2,500 token 限制，超出时会落文件并只给模型预览；这再次约束 bootstrap/reminder 必须精简。transcript 路径虽可读，但官方明确其格式不是稳定 hook 接口，不能直接照搬 Claude adapter 的 transcript parser。Codex 本地 tool hook 也不是完整执行边界：hosted tools 不经过该路径，部分特殊工具路径可以退出默认 hook path。

## 会话键来源（`--mine` 按哪个变量隔离本会话）

flow 状态按会话键存于 `tmpdir/kb-flow/<会话键>/`；`x-kb flow list --mine` 等按会话过滤的读取，会话键解析优先级（`cli/domain/kb-flow.mjs` `sessionKey`）：

`KB_FLOW_SESSION` › `CLAUDE_CODE_SESSION_ID` › `'default'`

| 宿主 | 提供的会话键变量 | 谁设、设成什么 |
| --- | --- | --- |
| Claude Code | `CLAUDE_CODE_SESSION_ID` | 宿主**原生**注入（总在 env，与插件无关） |
| pi | `KB_FLOW_SESSION` | pi 扩展 `session_start` 设为 `pi-<sessionId>`（`extension/pi/index.mjs`；尊重外部已设值） |
| Kimi Code | 无自动键 | hook 与模型 Bash 都继承启动环境；未手动设置 `KB_FLOW_SESSION` 时共同落入 `default` 桶 |
| Codex | 无自动键 | adapter 用 `KB_FLOW_SESSION` › `CLAUDE_CODE_SESSION_ID` › `default` 解析 flow 桶；债务状态另按原始 Codex `session_id` 隔离。未设 `KB_FLOW_SESSION` 时同样共享 `default` 桶 |

对已经建立会话键的 adapter，该值位于 `process.env` 并由宿主 Bash 工具继承，故模型运行 `x-kb flow list --mine` 与 adapter 内部读取的是同一会话键、同一份 flow 状态。Kimi 与 Codex 的例外见上表和下方 caveat。

> caveat：pi 的键由**扩展**在 `session_start` 写入，非 pi 二进制原生；裸 pi（未加载 x-kb 扩展）无此键，flow 全塌进 `'default'` 桶。Kimi adapter 不能给模型未来的 Bash 设置环境变量，故默认同样跨会话共享 `default`；需要隔离时由用户以 `KB_FLOW_SESSION=<唯一值> kimi` 启动。Claude 的 `CLAUDE_CODE_SESSION_ID` 是宿主原生。

## 契约不变量（所有 adapter 都必须守）

1. **启动上下文 = 每个逻辑会话最多一份**；**不得每回合重注**。CC 用 `SessionStart`，Pi 用首个 `context`，Kimi 用首个 `UserPromptSubmit` + `session_id` 幂等状态。
2. 正常路径分别读取 `x-kb skills get core --json` 与 `x-kb scenarios --json`，由 `core/kb-menu.mjs` 的共享纯函数生成同一正文；adapter 只允许外层 `cmd` 与宿主包装不同。
3. 完整 `bootstrap` 已包含 CLI 当前 core，第一条主动 x-kb 命令直接是 `x-kb scenario <id> --json`，不得重复探测 `which` / `--version` / `scenarios` / `skills get core`；随后原样执行 `next_action`。
4. core 失败但 scenarios 成功时才注入 `kind=menu` 降级并要求模型主动取 core；scenarios 失败时静默。降级不宣称首动作可靠。
5. adapter 召回带 `X_KB_SOURCE=hook`，recall-trace 记 `source:hook`；core 与 scenarios 都遵守该归因。
6. **归属 tag**：整段套 `<x-kb cmd=hook|pi|kimi kind=<kind>…</x-kb>`（kind 全集见上表，含 `readanchor`/`readGate`）；body ≤ 9,000 字符，外层 tag 后加且必须闭合。
7. **pi 注入 `push` + `return` 双保险**：`emitContext` 里 `event.messages` 别名被返回的 `currentMessages`，原地 `push` 已生效；同时返回 `{ messages }`。
8. **恒不破环**：任何异常吞掉、不阻塞会话（CC/Kimi command hook 恒 exit 0；Pi 吞错不破 agent loop）。flow-gate 的 deny 是有证据命中后的业务决定，不是 adapter 崩溃。
9. **不伪造语义事实**：任何新增的时机决策日志必须区分原始事件、确定性派生和 classifier 输出；没有 classifier 时，目标变化、职责边界、知识需求、不确定性和结论形成一律记为未知。现有 adapter 未产出这些语义字段，不要求伪补。
10. **新 kind 的 fallback=off**：投影加载失败时，存量 kind 退回各自冻结现状（bootstrap/menu 恒发、staleness/nudge 按 adapter 现状），**新增 kind 一律 off**——投影失效时悄悄开启才是惊喜（readanchor/readGate 即此例）。

## 注入信封协议（`<x-kb>` envelope）

所有注入/拦截文本的统一外壳与措辞契约（模型可识别、会话存档可归因）：

1. **信封**：`<system-reminder><x-kb cmd="<host>" kind="<kind>" v="1">…</x-kb></system-reminder>`。`cmd` = 宿主投递通道；`kind` = kind 全集；`v` = **该 kind 的正文协议版本**——改任一 kind 的正文结构（分组、字段、动作语义）必须递增 v 并回改本节登记，让会话存档可按 `kind@v` 精确归因。
2. **正文自包含**：注入体必须携带执行所需的全部指令（动作要求 + 替代路径），不假设模型读过任何协议文档——compaction 后模型只剩信封里的内容。
3. **拦截 reason 的口吻 = 指令/错误**：`tool_call` block 的 reason 会作为 toolResult 直接喂模型（2026-09-04 探针实测：写得像文件内容会被当成读到的内容转述）。统一以「<kind> 拦截：…」开头（flowGate 适用；readGate 2026-09-06 起改走 `tool_result` 软 stub，用信息口吻的 `READGATE_STUB_TEXT`，不再 block）。
4. **体量**：body ≤ 9,000 字符（不变量 6）；清单类 kind 另加条目 LRU cap（readanchor 默认 20）。

## kind × adapter 对齐矩阵

| kind | Claude Code | Pi | Kimi Code | Codex |
| --- | --- | --- | --- | --- |
| `bootstrap` | `SessionStart` ⚙ | 首个 `context` 一次 | 首个 `UserPromptSubmit` 一次 | `SessionStart` ⚙（薄 wrapper 委托 claude adapter，`KB_DEBT_ADAPTER=codex`） |
| `menu`（降级） | `SessionStart` core 失败 ⚙ | 首个 `context` core 失败 | 首个 `UserPromptSubmit` core 失败 | `SessionStart` core 失败 ⚙（同上） |
| `staleness` | `Stop` ⚙ | `context` 注入；`agent_end` 记账 | 无 | `Stop` ⚙ |
| `nudge` | `Stop` ⚙ | `agent_settled` ✅（`sendMessage` deliverAs:`followUp`） | 无 | `Stop` ⚙ |
| flow-gate | `PreToolUse` ⚙ | `tool_call` ✅（`block`） | `PreToolUse(Bash)` ✅ | `PreToolUse` ⚙ |
| `readanchor` | —（留口，P4 另案） | `session_compact` 置位 → `context` 注入 ⚙（P1 shadow） | — | — |
| `readGate` | —（留口，P4 另案） | `tool_result`（stub 替换）⚙（P1 shadow） | — | — |

> **claude 列已整列 ⚙**（2026-07-21，P-CC 迁移轨走完）：五个 kind 全部读 `injection-policy --adapter claude --json` 投影，改 `.kb-topology.yaml` 即改行为、无需动码。pi 是首个整列 ⚙ 的 adapter，claude 是第二个。
> **codex 列 2026-08-03 单列**：五格 ⚙ 复用 claude 的事件面与 delegate，策略读 `injection-policy --adapter codex --json` 投影（见下 §Codex）。

### staleness 策略投影

上表只描述 adapter 的接线能力；staleness 的开关、计量和阈值由下表按 `host + model` 维度投影。表中 `—` 表示继承较低具体度结果；命中的 override 按具体度升序深合并，因此 `host:* + model:X` 可与 `host:Y + model:*` 组合，`host:Y + model:X` 最后覆盖。

| `when.host` | `when.model` | `enabled` | `volumeUnit` | `armThreshold` | `hardThreshold` | `cooldownTurns` | events |
| --- | --- | --- | --- | ---: | ---: | ---: | --- |
| 基线 | 基线 | `false` | `turns` | 6 | 15 | 1 | — |
| `claude` | `*` | — | `bytes` | 8192 | 24576 | — | `Stop/Stop` |
| `claude` | `claude-haiku-4-5` | `true` | — | — | — | — | — |
| `pi` | `*` | `true` | `bytes` | 8192 | 24576 | — | `context/agent_end` |
| `kimi` | `*` | — | — | — | — | — | `Stop/Stop` |
| `codex` | `*` | `true` | `bytes` | 16384 | 49152 | — | `Stop/Stop` |
| `*` | `deepseek-v4-flash` | `true` | — | 16384 | 49152 | — | — |
| `kimi` | `deepseek-v4-flash` | — | — | 6 | 15 | — | — |
| `codex` | `gpt-5.6-sol` | `true` | — | 65536 | 196608 | 3 | — |

## 已移除：slash command

`/kb-*` slash 命令（Claude 的 `.claude/commands/` 与插件命令 `/kb:routing-status`、pi 的 `registerCommand`）**已全部移除**。

| 宿主 | 原 slash 命令 | 替换为 |
| --- | --- | --- |
| Claude Code（插件） | `/kb:routing-status` | `x-kb flow list` |
| Claude Code（仓本地 dev） | `/kb-on`·`/kb-off`·`/kb-trace-on`·`/kb-trace-off` | `x-kb enable`·`disable`·`trace-on`·`trace-off` |
| Pi | `/kb-status`·`/kb-on`·`/kb-off`·`/kb-trace-on`·`/kb-trace-off` | `x-kb flow list --mine`·`enable`·`disable`·`trace-on`·`trace-off` |
| Kimi Code / Codex | 未提供 x-kb slash command | 直接运行对应 `x-kb` CLI 动词 |

所有开关与状态查询改用对应 CLI 动词直接调用（`x-kb enable` / `disable` / `trace-on` / `trace-off` / `flow list --mine`）。详情见 [`docs/guide/cli/commands.md`](../guide/cli/commands.md)。

## Codex 的注入策略来源：已单列 `host:codex`（2026-08-03，反悔条件触发）

2026-07-21 曾决策「不给 codex 单列、Codex 注入策略就是 `host:claude` 列的投影」，并写下反悔条件：
当 Codex 需要**第二个**与 claude 不同的策略维度时给它单列。2026-08-03 该条件触发——behavior-replay
标定要求 Codex 按当前最弱基准模型档（Flash）对 staleness **降频**（arm 16384 / hard 49152），
而 claude 列保持 8192/24576 不动。env 单点分叉（只能压开关、表达不了第二组阈值）不再够用，codex
正式单列：

1. **DSL 列生效**：`codex` 已进入 `INJECTION_HOSTS`（`extension/core/injection-capability.mjs`，
   五格 ⚙，allowedEvents/allowedScopes 与 claude 列一致），`x-kb injection-policy --adapter codex`
   存在；`.kb-topology.yaml` 写 `when:{host:codex}` override 只影响 Codex，改 claude 列不再影响
   Codex——配置层彻底分列。
2. **adapter 机制**：Codex 仍是薄 wrapper 委托 claude adapter（`extension/codex/kb-codex-hook.mjs`
   → `extension/claude/kb-debt-hook.mjs`），wrapper 在 delegate env 固定下发 `KB_DEBT_ADAPTER=codex`；
   delegate 读该 env（缺省 `claude`）决定投影查询列与断链告警归属。共享的是执行代码，分开的是策略列。
3. **env 强开退役**：原 `kb-codex-hook.mjs:57` 的 `if (Stop) env.KB_DEBT_EMIT = '1'` 已删除——
   Codex staleness 的「开」改由 base.yaml `when:{host:codex}` override 的 `enabled:true`（+ 降频阈值）
   表达。**用户手动设置的 `KB_DEBT_EMIT` 原样透传，仍在 delegate 内压过投影**（env 优先契约不变）。
4. **断链守卫**（`isConfigDriveBroken`）按 `host='codex'` 查——Codex 会话的断链告警记为
   `codex.<kind>`，不再混入 `claude.<kind>`。

何时再演进：Codex 需要与 claude 不同的事件面（而非同一事件面上的不同取值）时，才考虑脱离
delegate 复用、自立 adapter 文件。

## 已知分歧 & 演进

- **staleness 默认开关不对称**：CC 侧 `base.yaml` 的 `host:claude` override 是 `enabled:false` → 投影 `shadow`（记账不推）；pi 侧 `enabled:true` → `emit`（arm 后越阈即注）。P-CC 迁移只把这条差异从**硬编码**变成**配置**，未改取值；现在要对齐只需改一行 yaml。
- **env 与投影的优先级（P-CC 定，两个 adapter 共用心智）**：`KB_DEBT_EMIT` / `KB_FLOW_NUDGE` / `KB_DEBT_THRESHOLDS` / `KB_DEBT_STALL_TICKS` 这些 env **已置位时一律压过投影**，未置位才跟随投影。env 优先曾是 Codex 唯一的分叉手段；2026-08-03 codex 单列后分叉已迁 DSL 列，env 优先仍保留为**用户手动压投影**的覆盖面（见上 §Codex）。
- **model 维经通用层 `KB_MODEL` seam 生效（2026-08-03）**：`when:{host:'*',model:...}` 统一档的合并完全发生在 CLI 投影层（`dimMatches` 通配免费），adapter 只在 `injection-policy` 调用上多传 `--model <slug>`（`injectionModelArgs()`，四 adapter 同构），`*` 不透到参数面。slug 来源优先级：显式 `KB_MODEL` env > 宿主原生喂入；目前只有 **codex wrapper 已喂入**（官方 hooks payload 公共字段 `model` → `KB_MODEL`，已设不覆盖），claude/pi/kimi 原生探测待接（见 TODO）——未喂入的宿主 model 维规则运行时惰性，只在手动 `--model` 投影可见。model slug 归一（别名表）亦待做。校验侧 `host:'*'`+model 的 override 已展开全已知 host 跑投影校验（I1 闭合）。
- **fallback 方向按 kind 而异，不可统一**：投影加载失败时「退回现状」对 `bootstrap`/`menu`/`flowGate`/`nudge` 是**恒发**（四者迁移前默认开），对 `staleness` 是**不发**（迁移前默认关，原 `EMIT_STALENESS = KB_DEBT_EMIT === '1'`）。若给 staleness 也 fallback 到 emit，断链时反会把关了很久的提醒悄悄打开——恰在投影已失效、最不该有惊喜的场景。
- **claude `nudge` 防回环与 pi 不同源，禁止互相移植**：claude 挂 `Stop`、用 `decision:block` 强制续跑，靠宿主给的 `stop_hook_active` 标志防循环；pi 挂 `agent_settled`、靠 `evaluateFlowStall` 的 `staleTicks === stallTicks` **严格相等**（`kb-debt-core.mjs:121`）。两者机制不同、各自成立。该严格相等是共享纯函数里的红线：改成 `>=` 会让同一次停滞每拍都触发。`tests/claude-hook.test.mjs` 用例 27 为回归守卫（mtime 不变连跑 4 拍，催办有且只有一次）。
- **pi `nudge` / flow-gate 已接线（🔒），尚未配置驱动（⚙）**：2026-07-21 接线完成。所依据的三项宿主 API（实装 pi 0.80.6，读 `<nvm>/node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/types.d.ts`）：

  | 能力 | 证据（0.80.6 行号） | 落点 |
  | --- | --- | --- |
  | `on(event:"agent_settled", …)` | `:858` | nudge 触发点（**不是** `agent_end`，理由见下） |
  | `ToolCallEventResult.block` | `:766-769` | flow 硬闸；`BashToolCallEvent.toolName === "bash"` `:643`、`input.command` 见 `dist/core/tools/bash.js:29-32` |
  | `sendMessage(…, {deliverAs:"followUp"})` | `:895-898` | 强制续跑 → pi 起新一轮 |

  纯核心宿主无关、零拷贝复用：flowGate 用 `core/kb-gate.mjs` 的 `buildPreToolDecision`（与 claude/kimi 同一份判定），nudge 用 `kb-debt-core.mjs` 的 `evaluateFlowStall`（与 claude 同源）。adapter 只做 payload 形状适配与 I/O。

  **已到 ⚙（配置驱动）**：`PI_INJECTION_KINDS` 已含这两个 kind（断链守卫覆盖），能力矩阵翻 `supported:true, configDriven:true`；nudge 的 `stallTicks` 经 `nudgeConfig()` 从投影读取，事件由 `base.yaml` 的 `host:pi` override 钉成 `agent_settled` / `tool_call`。改 `.kb-topology.yaml` 即改行为，无需动代码。

  ### pi nudge 为何必须挂 `agent_settled`，以及防回环

  `agent_end` 按**每个 low-level run** fire，而 `sendMessage(deliverAs:"followUp")` 会再起一轮 run → **挂 `agent_end` 必然自激回环**。`agent_settled` 的官方语义是「no automatic retry, compaction, or queued continuation will run」之后才 fire，是发起 followUp 的唯一安全时机。

  但挂对事件**不等于**免疫回环：followUp 起的那一轮结束后仍会再产生一次 settled。防回环由两层承担：

  1. **纯函数层（已存在，非本次新增）**——`evaluateFlowStall` 用 `staleTicks === stallTicks` **严格相等**（`kb-debt-core.mjs:121`），不是 `>=`。同一次停滞在整条时间线上只命中一次：followUp 引发的下一次 settled 让 `staleTicks` 变 3 ≠ 2，自然不再 fire；若模型真推进了 flow，实例 mtime 变化使 `staleTicks` 归零、重新计数。**改成 `>=` 即引入回环**，任何重构须守住这点。
  2. **adapter 显式兜底**——`state.nudgeInFlight`：发 followUp 前置 true，下一次 `agent_settled` 见到即清位并**直接 return、不做任何评估**。理由：`persist()` 是 best-effort 吞错的，`flowSeen` 落盘失败会让 `staleTicks` 从头重算，届时第一层失效。

  与 CC 侧 `stop_hook_active` 的关系：CC 的 `Stop` 用 `decision:block` 强制续跑，没有严格相等这层保护，故必须靠 `stop_hook_active` 标志位；pi 侧第 1 层已承担该职责，第 2 层是冗余兜底而非等价移植——**两者机制不同，不要互相照搬**。

  力度边界不变：两宿主都无法替模型发起 tool call，续跑仍是「续命+重注」非「保证 pump」——取舍见 [scenario-consume-form](../design/2026-07-15-scenario-consume-form.md)。

  > 核实方法与两个易踩的坑（多版本共存、DeepWiki 与本地不同代）见 [`../guide/cli/extension-dev.md`](../guide/cli/extension-dev.md) §核实宿主 API。
- **Kimi 注入面（2026-07-21 迁移后）**：`Stop` 可阻断、deny-JSON 是官方阻断契约——staleness/nudge 已挂 `Stop` 并配置驱动（⚙，见 `injection-config-driven-status.md`）；staleness 用 turns 计量（`Stop` 不下发 transcript/messages，bytes 不可行），nudge 以 `scope=global` 降级实现（无会话隔离注入手段，模型与 hook 同落 `default` 桶）；volume debt 不实现。`sessionStart.skill` 可承载静态纪律，但不能替动态 CLI bootstrap。
- **Codex adapter 有额外的激活前置**：plugin 是用户级安装，但每个事件都要先确认当前 Git 仓维护着有效且启用的**仓内**运行时 topology，否则在读取 flow/债务状态、写日志与委托之前静默退出。因此「已安装」不等于「处处生效」，且它依赖命令行 `x-kb` 与 plugin 同代（旧 CLI 会 fail-closed 使其在所有仓静默）。hook trust 仍由用户在 `/hooks` 中完成，安装器不能代劳。
- **Pi skill 发现已核实，不是根治点**：0.80.6 的 package manager 会同时自动发现 `~/.pi/agent/skills` 与用户级 `~/.agents/skills`，resource loader 还会按真实路径去重。x-kb 入口已安装到 `~/.agents/skills` 时，再用 `resources_discover` 返回同一路径没有新增语义；行为回放也证明“skill 已可见”不等于弱模型会加载。根治切口应放在 `scenario --json` 的确定性 `next_action` 与 flow dispatch，而不是复制或重复挂载 skill。
- **三注入面与「特定结尾触发」（2026-09-04 提炼自已归档的 2026-07-23 收尾触发计划）**：x-kb 有三个注入面——① scenario `label`（SessionStart 注一次即沉底，不能每回合重评）、② host skill `description`（常驻工具定义、模型每轮可重扫，软触发）、③ Stop hook 注入（每回合确定性注入）。「在任务收尾点触发某场景」只有 ②③ 可能；② 是当前唯一已落地的收尾软触发（finish/topology-evolve）。机制事实：`menu` kind 在 base `cli.hook.injection` **无 `events:` 映射**（只有 staleness/nudge/flowGate 带 events）→ 场景菜单跨 claude/pi/kimi 只在 SessionStart 注、Stop 不重发菜单；将来要在收尾点做确定性注入 = 给 menu 加 Stop event 或加新 kind（adapter 小改 + 配置驱动）。

## 当前落地

1. `renderBootstrap` 与 `renderScenarioMenu` 位于 `core/kb-menu.mjs`，Claude/Pi/Kimi 共用。
2. Claude `SessionStart`、Pi 首个 `context` 与 Kimi 首个 `UserPromptSubmit` 都读取 core + scenarios；Pi 保留 push+return 双保险，Kimi 以临时 state 守每会话一次。
3. `menu` 只作为 core 获取失败的可观测降级，不等价于完整支持。
4. Claude/Pi 不用 `UserPromptSubmit` 注册启动上下文；Kimi 因 `SessionStart` 只观察而例外，但必须用 `session_id` 守卫避免每轮重注。
5. Codex 经薄 wrapper 复用 Claude adapter，只转换 `Stop` 输出协议并隔离债务状态；注入策略经 `KB_DEBT_ADAPTER=codex` 读 `host:codex` 投影（staleness 通用阈值 16384/49152；`gpt-5.6-sol` 模型级覆盖为 65536/196608、cooldown 3），接入、信任与激活条件以 [Codex 接入指南](../guide/cli/setup/codex.md)为准。

## 新 kind 落地 checklist

新增注入/拦截 kind 的全部改动点（2026-09-04 readanchor/readGate 实证路径）：

1. `extension/core/injection-capability.mjs`：`INJECTION_KINDS` 追加（顺序即投影输出顺序）；有状态 kind 加 `STATEFUL_KINDS`（enabled:false → shadow）；已接线 host 写 `INJECTION_CAPABILITY` 条目（allowedEvents 白名单），未接线 host 不写（validate 自动拦「给不支持点写 enabled」）。
2. adapter：`PI_INJECTION_KINDS`（或对应 adapter 常量）追加——config-drive-broken 告警自动覆盖；事件挂点接线；fallback 方向按不变量 10。
3. `.kb-topology.base.yaml`：`cli.hook.injection` 加配置块（新 kind 默认 `enabled:false` 进 shadow）+ `policyVersion` 递增。
4. 状态镜像：`injection-config-driven-status.md` §三 表加行（测试镜像常量派生，忘改即红）。
5. 测试：core 纯函数测试 + adapter stub 测试入聚合 `check`；`tests/injection-policy.test.mjs` 的 kind 全集/计数断言同步。
6. 验证点先行：新事件挂点/拦截路径先实证（范式见 read-anchor-gate 设计文档「验证点」节——子代理隔离、tool_call 拦截、path 规范化三例），再动代码。

## 血缘

- 边界总纲：[`skill-ai-cli-topology-boundary.md`](skill-ai-cli-topology-boundary.md)
- staleness 半的定点设计：[`../design/2026-06-16-kb-routing-hook-resync-injection.md`](../design/2026-06-16-kb-routing-hook-resync-injection.md)、[`../design/2026-07-10-resync-behavior-replay-calibration.md`](../design/2026-07-10-resync-behavior-replay-calibration.md)
- Kimi adapter：[`../design/2026-07-17-kimi-code-extension-adapter.md`](../design/2026-07-17-kimi-code-extension-adapter.md)
- readanchor/readGate（已读记忆双格）：[`../design/2026-09-04-read-anchor-gate.md`](../design/2026-09-04-read-anchor-gate.md)
- Codex 官方载体：[Hooks](https://developers.openai.com/codex/hooks)、[AGENTS.md](https://developers.openai.com/codex/guides/agents-md)
- Kimi 官方载体：[Hooks](https://moonshotai.github.io/kimi-code/en/customization/hooks)、[Plugins](https://moonshotai.github.io/kimi-code/en/customization/plugins.html)
- Claude Code 官方载体：[Hooks](https://code.claude.com/docs/en/hooks)
- Pi 官方载体：[Extensions](https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/extensions.md)
- pi 事件校准源：`@earendil-works/pi-coding-agent@0.80.6` `dist/core/extensions/types.d.ts` + `runner.js`
- pi slash command 校准源：同包 `dist/core/slash-commands.d.ts`（`SlashCommandSource`）+ `extensions/types.d.ts`（`registerCommand` / `ResourcesDiscoverResult.promptPaths`）；DeepWiki 仅粗描述、不作准
