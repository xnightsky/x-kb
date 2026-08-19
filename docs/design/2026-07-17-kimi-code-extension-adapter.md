---
title: Kimi Code extension adapter —— x-kb 宿主扩展接入第三个 harness（设计文档）
status: building（选项一·两件套：UserPromptSubmit bootstrap + PreToolUse flow 硬闸[已修桶对齐]；路由债/催办撤回，见 §五-补 flow 桶隔离限制）
date: 2026-07-17
---

> 本文是 Kimi Code adapter 的仓内设计真相源。母设计（一份纯核心 + 每宿主一 adapter + 项目级装卸闸）见
> `docs/design/2026-06-16-kb-routing-hook-resync-injection.md`；注入契约见 `docs/architecture/injection-contract.md`。
> 所有 Kimi 机制均实读 kimi-code v0.26.0 二进制与源码（`/path/to/kimi-code`）核实，非臆测。

## 一句话

Kimi Code CLI（Moonshot，`~/.kimi-code/bin/kimi`，架构与 Claude Code 同源、基于 pi 包）暴露 **command hooks + plugins + skills** 三条扩展缝。
把 x-kb 宿主 extension 作为**第三个宿主 adapter** 接入：新增 `extension/kimi/` + 一份 `kimi.plugin.json`，并把 `bin/setup-extension.mjs`
的 `KNOWN_HOSTS` 扩到 `kimi`。**首批只落两件干净直映的功能**——会话开始的候选场景 bootstrap 注入、以及标准 flow 推进点的硬闸；
**路由债/停滞催办延后**（Kimi 的 `Stop` 事件不下发 transcript，需另写会话档 volume 读取器）。

- 服务对象与 claude/pi 一致：在 Kimi Code 里干活的开发者。装完即自动工作，AI/调用方仍负责选场景，CLI 只做确定性计算。
- 复用**同一份纯核心**（`extension/core/*`）；差别只在「接 I/O」——事件名、注入字段与安装机制。

---

## 二、实测：Kimi Code 的扩展契约（三条缝，逐条核实）

### 2.1 Command hooks（`config.toml [[hooks]]` 或插件 manifest `hooks`）

- **stdin JSON**（snake_case）：基础 `{hook_event_name, session_id, cwd}` + 事件专属字段。
- **hook 条目字段**：`event`（必）、`matcher`（正则，选，匹配"目标"）、`command`（必，shell）、`timeout`（选，1–600s，默认 30）。
- **返回**：exit `0`=放行（**stdout 文本可被追加进上下文**）；exit `2`=阻断（stderr 作为原因）；其它非零/超时=fail-open 放行。
  也可 stdout 输出 JSON `{hookSpecificOutput:{permissionDecision:"deny", permissionDecisionReason}}` 阻断。
- **可注入/可阻断事件仅三个**：`UserPromptSubmit`、`PreToolUse`、`Stop`。其余（含 **`SessionStart`**）是**只观察**——
  fire-and-forget，返回值不影响主流程，**stdout 不注入**。
- 事件专属字段（实测 trigger 现场）：
  - `PreToolUse` → `{tool_name, tool_input, tool_call_id}`，matcher 匹配**工具名**。✅ 拿得到 `tool_input.command`。
  - `UserPromptSubmit` → 用户提交的文本；matcher 匹配该文本；返回文本追加进上下文。
  - `Stop` → `{stop_hook_active}`（**无 transcript_path、无 messages**）；matcher 为空串；阻断则可 append 一条让模型续跑。
  - `SessionStart` → `{source}`（`startup`/`resume`），只观察。

### 2.2 Plugins（`kimi.plugin.json`，本次打包形态）

- manifest 位于 `<root>/kimi.plugin.json`（优先）或 `<root>/.kimi-plugin/plugin.json`。
- 字段：`name`（必，`[a-z0-9][a-z0-9_-]{0,63}`，即插件 id/命名空间）、`skills`、`sessionStart.skill`、`hooks`、`commands`、
  `mcpServers`、`interface`、`skillInstructions`、元数据。**是 Claude 插件的超集**。
- 插件 `hooks` 与全局 `[[hooks]]` 同字段（`event/matcher/command/timeout`）；额外区别：cwd=插件根；进程额外拿
  `KIMI_CODE_HOME` 与 `KIMI_PLUGIN_ROOT` 两个 env；仅插件 **enabled** 时生效。
- **安装 = 纯文件操作，无 shell 子命令**：TUI 里 `/plugins install <path>`（会 `cp` 到
  `$KIMI_CODE_HOME/plugins/managed/<id>/`，之后改源无效、须重装）；顶层 `kimi --help` **无 `plugin` 子命令**。
  注册表 `$KIMI_CODE_HOME/plugins/installed.json` = `{version:1, plugins:[{id, root, source, enabled, installedAt, ...}]}`
  （`readInstalled` 只校验 `plugins` 是数组，逐条不深校；但 REST `listPlugins` 输出须过 `pluginSummarySchema`，
  `source` 是字符串枚举 `"local-path"|"zip-url"|"github"`，旧对象格式 `{kind,path}` 会让 install/list 校验失败）。**故 setup 可用文件操作直接注册，但记录必须写字符串枚举 + `originalSource`**。
- **仅 per-user 全局，无项目级 scope**；变更须 `/reload` 或新会话生效。

### 2.3 Skills（本次不动）

- 自动发现 user/project skills 目录，或 `--skills-dir` 指定；`SKILL.md` 格式与 Claude 同。入口/kb-* skills 沿用既有
  `bin/setup-skills.mjs` 路径（Kimi 自动发现即可），**不纳入本设计**。

---

## 三、架构：复用什么，新增什么

### 3.1 复用（零改动）

| 文件 | 复用点 |
|---|---|
| `extension/core/kb-debt-core.mjs` | 债数学（本批不触发，但随包到位供后续增量） |
| `extension/core/kb-menu.mjs` | `renderBootstrap` / `renderScenarioMenu`（bootstrap 正文） |
| `extension/core/kb-tag.mjs` | `wrapTag`（`<x-kb cmd kind v>` 归属边界） |
| `extension/claude/kb-hook-events.mjs` | `isFlowNextCommand`、**`buildPreToolDecision`（输出已 Kimi 兼容）** |

关键复用洞见：`buildPreToolDecision` 产出 `{hookSpecificOutput:{hookEventName, permissionDecision:'deny', permissionDecisionReason}}`
——Kimi 只读 `permissionDecision`/`permissionDecisionReason`，多出的 `hookEventName` 被 looseObject 忽略。**故硬闸判定逻辑逐字复用**。

### 3.2 新增

```text
extension/
├── core/                         # 复用
├── claude/  pi/                  # 现有
├── kimi/
│   ├── kb-kimi-hook.mjs          # 进程外 adapter：按 hook_event_name 分发（UserPromptSubmit + PreToolUse）
│   └── kb-kimi-events.mjs        # 纯逻辑：bootstrap 消息渲染（复用 core）+ 首轮判定（可单测，无 I/O）
├── kimi.plugin.json              # Kimi 插件 manifest（只带 hooks；与 .claude-plugin/ 共存于同一 extension 根）
└── ...
```

`extension/` 一根**同时是** Claude 插件（`.claude-plugin/`）、pi extension（`pi/index.mjs` via `package.json`）与 Kimi 插件
（`kimi.plugin.json`）——三宿主各读各的清单，互不干扰。

### 3.3 adapter 行为（`kb-kimi-hook.mjs`，恒 exit 0，任何异常静默吞掉）

读 stdin JSON，按 `hook_event_name` 分发：

- **`UserPromptSubmit`**（Kimi **每个用户回合都 fire**）→ **bootstrap 注入，靠 `session_id` 键的 state 守卫收敛成「一会话一次」**（模拟 SessionStart，见下方「为何」）
  1. 会话桶键 = `payload.session_id`（Kimi 每会话新发）。**幂等守卫**：读 `<tmpdir>/kb-kimi/<session_id>.json`，
     已标记 `bootstrapped`（= 非首回合）→ **静默透传、无输出**（否则每条用户消息都被重塞整份菜单 = 噪声/烧 token）。
  2. 首回合：**先**写 `state.bootstrapped=true`（语义是「已尝试一次」，**非**「已成功注入」——即便下面没真注入也不再每回合重探 CLI）。
  3. 按 `payload.cwd` 定位 x-kb CLI（`KB_CLI_PATH` override 优先，再 `cli/kb-cli.mjs`
     / `skills-def/kb/cli/kb-cli.mjs`，退回全局 `x-kb`），spawn `skills get core --json` 与 `scenarios --json`
     （带 `X_KB_SOURCE=hook` / `X_KB_EVENT=UserPromptSubmit` 归因 env）。
  4. `renderBootstrap` 成功 → `wrapTag({cmd:'kimi', kind:'bootstrap', body})`；core 失败但有场景 → 退 `kind:'menu'`；
     都无 → 无输出。有正文则**写 stdout 纯文本**（Kimi 追加进上下文，外层包 `<hook_result hook_event="UserPromptSubmit">`）。
  5. CLI 缺失/异常/非 x-kb 仓 → 无输出、放行（self-gating：per-user 全局插件在任意项目都不破环；且 step 2 已标记，无关仓不每回合重探）。

- **`PreToolUse`**（manifest matcher=`Bash`）→ **flow 硬闸**
  1. 仅当 `tool_input.command` 命中 `isFlowNextCommand` 才动作；否则留白。
  2. spawn `attention --status --json`，交 `buildPreToolDecision(payload, attention)`。
  3. 命中未过闸 → stdout 输出该 JSON（`permissionDecision:'deny'`）→ Kimi 阻断该工具调用并把 reason 写回上下文；否则无输出、放行。

- 其它事件 → 无输出、放行。

**为何用 `UserPromptSubmit`「模拟」SessionStart 的一次性 bootstrap（关键机制）**：

```text
Claude： SessionStart ──(会话开始 fire 一次)──► 注 bootstrap            ← 天然一次，无需守卫
════════════════════════════════════════════════════════════════════════════════════════
Kimi：   SessionStart 只观察·stdout 不注入 ✗   →   改用 UserPromptSubmit（**每个用户回合都 fire**）
         靠 <tmpdir>/kb-kimi/<session_id>.json 的守卫，把「每回合事件」收敛成「一会话一次」：

  会话 S1 ┃ 回合1  UPS ─► 读 S1.json：无 bootstrapped ─► 注 bootstrap ＋ 写 {bootstrapped:true}   ★ 注一次
          ┃ 回合2  UPS ─► 读 S1.json：已标记          ─► 静默（无 stdout）
          ┃ 回合3  UPS ─► 读 S1.json：已标记          ─► 静默
          ┃  ⋮                                        （事件每回合都来，守卫让只有首回合注）
  ────────╂───────────────────────────────────────────────────────────────────────────────
  会话 S2 ┃ 回合1  UPS ─► 读 S2.json：无 bootstrapped ─► 注 bootstrap ＋ 写                       ★ 又注一次
 (新 sid) ┃          （新 session_id = 新 state 文件 = 重新来一次）

  UPS = UserPromptSubmit；state「已标记」= 已尝试一次（即便没真注入也标记，无关仓不每回合重探 CLI）
```

- Claude 的 `SessionStart` 一会话 fire 一次 = 天然的「注一次」落点；但 Kimi 的 `SessionStart` **只观察、stdout 不注入**（实测），可注入事件只有 `UserPromptSubmit` / `PreToolUse` / `Stop`。
- `UserPromptSubmit` 能注入，却**每个用户回合都 fire**——直接每回合注 = 每条消息重塞整份菜单（噪声/烧 token）。
- **模拟办法 = per-session 幂等守卫**：`session_id` 键的 state 文件记 `bootstrapped`，每回合先读，只在「本会话首回合」注一次并标记。即 **「每回合事件 + `session_id` 键 state 守卫 = 收敛成一会话一次」**，等价 SessionStart。
- 与 pi「首个 context 注一次」同形；**唯一差别**：落点在首回合**随**首条用户消息（而非会话开始*前*）——模型首轮即见、功能等价。
**会话 status 文件（`bootstrapped` flag 的落点，收敛成一次的唯一状态）**：

- **是什么**：每个 Kimi 会话一个**临时 JSON 文件** `<tmpdir>/kb-kimi/<session_id>.json`，内容就一个布尔 flag——`{"bootstrapped": true}`。它记录「本会话是否已尝试过 bootstrap」，是把「每回合 fire 的 UserPromptSubmit」收敛成「一会话一次」的**唯一持久状态**（进程外 hook 每次是新进程、闭包不跨进程，故必须落盘）。
- **读写时机**：每回合 UserPromptSubmit 先 `readState` 查 flag；**不存在**（本会话首回合）→ 先 `writeState({bootstrapped:true})` 再注入；**已存在** → 静默。
- **语义是「已尝试」非「已成功」**：flag 在 CLI 调用**前**就写；即便本次没真注入（CLI 缺失/非 x-kb 仓）也标记，故无关仓不会每回合重探 CLI。
- **键 = `session_id`**（Kimi 每会话新发；缺省/测试兜底 `KB_KIMI_SESSION`→`'default'`）。新会话=新 `session_id`=新文件=重新注一次。
- **生命周期**：极小文件、不主动 prune，靠 OS tmpdir 清理（**不同于** kb-debt 的 24h TTL）。
- **测试 seam**：`KB_KIMI_STATE`（钉死单文件路径）/ `KB_KIMI_DIR`（改基目录）/ `KB_KIMI_SESSION`（改会话键）。
- **边界**：此文件**只管 bootstrap 幂等**，与 flow 桶（§五-补，`default` 桶）是**两套独立 key**、互不相干——一个记「这会话注没注过菜单」，另一个是「flow 实例落哪个桶」。

> 代码：`resolveStateFile()` / `readState()` / `writeState()` in `extension/kimi/kb-kimi-hook.mjs`。

### 3.4 manifest（`extension/kimi.plugin.json`）

```json
{
  "name": "x-kb",
  "version": "0.1.0",
  "description": "x-kb 候选场景注入与 flow 硬闸（Kimi Code adapter）",
  "hooks": [
    { "event": "UserPromptSubmit", "command": "node ./kimi/kb-kimi-hook.mjs", "timeout": 10 },
    { "event": "PreToolUse", "matcher": "Bash", "command": "node ./kimi/kb-kimi-hook.mjs", "timeout": 10 }
  ],
  "interface": { "displayName": "x-kb", "shortDescription": "候选场景注入 + flow 硬闸" }
}
```

hook cwd=插件根（copy 后的 managed 根），`./kimi/kb-kimi-hook.mjs` 内 `import '../core/...'` 在同根到位；x-kb CLI 不在插件根内，
靠 `payload.cwd`（会话项目目录）定位——与 Claude adapter 同法。

## 四、安装编排（`bin/setup-extension.mjs` 扩 `kimi`）

`KNOWN_HOSTS = ['claude', 'pi', 'kimi']`。因 Kimi 无 shell 安装子命令，`kimi` 步骤是**原生文件操作**（新 step 种类，
类比现有 `kind:'topology'`），非 `{bin,args}` spawn：

- **探测**：`hasCommand('kimi')`。
- **装**（`kind:'kimi-install'`）：
  1. `cp -r <xkbHome>/extension` → `$KIMI_CODE_HOME/plugins/managed/x-kb/`（原子：staging 目录 + rename，仿官方 `copyPluginToManagedRoot`）。
  2. upsert `installed.json` 记录：`{id:'x-kb', root:<managedRoot>, source:'local-path', originalSource:<extension 源>, enabled:true, installedAt:<ISO>}`
     （ISO 时间由脚本运行时取，dry-run 不落）。
  3. 打印「已注册；在 Kimi 里 `/reload` 或新开会话生效」。
- **`--dev`**（会话级/免拷贝，dev 迭代）：直接 upsert 记录 `root=<extension 源绝对路径>`（跳过 copy → 改源即时生效），
  与 claude/pi 的 `--dev`（`--plugin-dir` / `-e` 会话加载）语义对齐——都是"用 dev 版、不进正式缓存"。
- **`--refresh`**：重跑 copy 覆盖 managed 根（busting 缓存拷贝），不改 `installedAt`。
- **卸**（`--uninstall`）：从 `installed.json` 删 `id:'x-kb'` 记录；不删 managed 拷贝（与 Kimi 官方"removing 只删记录"一致），不删 topology。
- **scope**：Kimi 无项目级 scope。`--scope project` 对 kimi 等同全局，装时打印一行说明；`--broadcast` 对 kimi 跳过（无 worktree 传播语义）。

topology 建/校验步骤与现有一致（kimi 也需要 per-repo `.kb-topology.yaml` 才能 `scenarios`/`attention`）。

## 五、刻意不做（首批边界）

- **路由债/staleness 注入**：Kimi `Stop` 无 transcript → volume 信号缺源。留作增量：写「Kimi 会话档 volume 读取器」
  （从 `session_id` 定位 `~/.kimi-code/sessions/<workspace>/session_<id>`，摸清落盘格式、增量量体量），再复用 `evaluateKbDebt`。
- **flow 停滞催办**：~~曾评为"性价比最高"~~——**撤回**。它扫 flow 实例桶找停滞，但见下「flow 桶隔离限制」：Kimi 只能落
  `default` 桶（跨会话跨仓共享），催办无法过滤出「本会话/本仓」的实例，会对别的仓/会话的 flow 误报。除非用户手动
  `KB_FLOW_SESSION=xxx kimi` 隔离,否则 default-on 即噪声 → **暂不做**（不是难，是当前 Kimi 机制下做不对）。
- **skills 打包 / slash commands / sessionStart.skill**：本批不碰（kb-* 领域 skill 经 `resolved_path` 就地消费、不装宿主；入口 skill 走 `setup-skills -a agents`，`~/.agents/skills` 即 Kimi 扫描目录）。

## 五-补、flow 桶隔离限制（gate 修订 · 2026-07-17，deepwiki 校验）

**背景 bug**：首版 adapter 在 hook spawn CLI 时合成 `KB_FLOW_SESSION=kimi-<sid>`，让 `attention --status` 读 `kimi-<sid>` 桶。
但 x-kb CLI 的 flow 桶键 = `KB_FLOW_SESSION || CLAUDE_CODE_SESSION_ID || 'default'`（`cli/domain/kb-flow.mjs:56`），而
**Kimi 的 Bash 工具不给命令注入任何 session id**（deepwiki 实证），故模型跑的 `x-kb flow start/next` 落 **`default` 桶**。
两边错位 → `attention` 的 `mine` 过滤（`kimi-<sid>` 桶）恒空 → **flow 硬闸永不 fire**（真机 demo：buggy 读 kimi-abc→menu、fixed 读 default→nudge）。

**修复**：hook spawn CLI **继承 `process.env`、绝不合成 `KB_FLOW_SESSION`**（= 模型 bash 同款），两边同算 `sessionKey` → 读同一 `default` 桶。

**根因限制（无法在 x-kb 侧根治）**：Kimi hook 进程外，**不能给模型将来的 bash 设 env**（不像 pi 进程内可注 env）；且 Kimi
**无通用 `[env]` 配置向 tool/hook 注入变量**（deepwiki：env 仅来自启动 kimi 的 shell）。故 Kimi 上：

- flow 状态**只落 `default` 桶**，**无自动 per-session/per-仓隔离**；并发 Kimi 会话、裸 CLI、多仓共享同一 `default` 桶。
- **gate**：可用（`--on <name>` 按实例名精确匹配，contamination 需另一上下文在 default 里有同名 gated 实例，较窄）；已修桶对齐。
- **停滞催办**：扫全桶 → 必然含外来实例、无从过滤 → 故 §五 暂不做。
- 想要隔离：用户手动 `KB_FLOW_SESSION=<每仓唯一> kimi` 启动（文档化建议）。

## 六、测试计划（仿仓内既有 *.test.mjs 纯逻辑 + 进程级）

- `tests/kimi-hook-events.test.mjs`：纯逻辑——bootstrap 消息渲染（core 有/无、退 menu、都无→null）；首轮/非首轮判定；
  复用 `buildPreToolDecision` 的 Kimi 兼容断言。
- `tests/kimi-hook.test.mjs`：进程级——喂各事件 stdin JSON（stub CLI via `KB_CLI_PATH` 或 `KB_*` env seam），
  断言 `UserPromptSubmit` 首轮出 stdout 正文、二轮静默；`PreToolUse` 命中未过闸出 deny JSON、其它留白；恒 exit 0。
- `tests/setup-extension.test.mjs`：补 `kimi` 分支——`detectHosts` 含 kimi；`buildPlan` 产出 `kind:'kimi-install'`；
  installed.json upsert 纯函数（幂等、`--dev` root=源、`--uninstall` 删记录）。
- 纳入 `package.json` 的 `check` 聚合脚本。
- 收尾真测：`kimi -p` headless 自验 bootstrap 注入真到达模型（仿设计 §六 claude -p / pi -p）。
