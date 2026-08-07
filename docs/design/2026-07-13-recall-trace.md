---
status: approved
date: 2026-07-13
---

# 召回 trace（cli.trace · 默认关 · 区分 hook/manual）（设计）

## 一句话
hooks 的自动召回（`SessionStart`/`UserPromptSubmit` 注入场景菜单、`PreToolUse` 决策 gate）与主动召回（`x-kb scenarios`/`scenario`/skills）目前**全无留痕**，无法回看「hook 触发了几次、surface 了什么、主动 vs 被动各多少」。加一个**默认关**、`x-kb trace-on/trace-off` 一键切换的召回 trace：每次召回向一个 JSONL 文件追加一行，明确标注 `source: hook | manual`，方便事后 `tail` 看效果。

## 核心设计
- **单点埋在 CLI，覆盖两条路**：hook 只是 `spawnSync` 召回 CLI 的子进程，主动/被动都收敛在 `runScenariosCli`/`runScenarioCli`/`runAttentionCli` → 在这三面各埋一处 `traceRecall` 即全覆盖，无需碰 hook 的注入决策路径（与既有 `inject.log` 解耦、无重叠）。
- **来源归因走 env（确定性）**：hook 适配器 spawn 子进程时置 `X_KB_SOURCE=hook` + `X_KB_HOST=<宿主名>` + `X_KB_EVENT=<宿主事件名>`（「宿主 > 事件」二维归因，不建跨宿主抽象映射表）；直接调 CLI 无此 env → `manual`。hook 子进程临时、env 不泄漏给别的调用，故 hook/manual 天然可分（不再依赖不可靠的 `--json`/`--status` 探针约定去猜来源）。
- **落盘贴拓扑、可配置**：缺省 = 运行时拓扑文件同目录的 `recall-trace.jsonl`（消费方 `X_KB_DIR=.tmp/.x-kb` → 落 `.tmp/.x-kb/recall-trace.jsonl`）；`cli.trace.path` 可覆盖，支持 `${REPO_ROOT}`/`${X_KB_HOME}` 插值。
- **best-effort，绝不影响召回**：`traceRecall` 全程 try/catch 吞错、绝不抛（仿 `writeSyncMarker`/`logInjection`）。默认关时纯 no-op。

## 配置形态（运行时 `.kb-topology.yaml` 的 `cli` 段）
```yaml
cli:
  trace:
    enable: false        # 默认关（缺省即 false，与 cli.enable 默认 true 相反）
    path: <可选>         # 缺省 = 运行时拓扑文件同目录/recall-trace.jsonl；可用 ${REPO_ROOT}/${X_KB_HOME}
    maxBytes: <可选>     # 轮转阈值，缺省 1 MiB；append 前文件超阈值 → 整文件改名 <file>.1（单备份）；0 = 关闭轮转
```

体积控制：心跳去重（新条目与文件末行仅 ts 不同 → 跳过不写，压住 attention 菜单轮询类心跳）+ 单备份轮转。

trace 条目（一行一条 JSONL）：`{ts, source, host, event, session, repo, verb, ...}`——
`scenarios`→`{count, ids}`；`scenario`→`{id, matched, hops}`；`attention`→`{mode}`；
`flow`→`{action: start|next|abort, instance, hops?}`（`next` 另带 `{node, pos, completed}`，`completed=true` 即消费完成信号）；
`run-node`→`{id, ok}`。`flow` 条目的 `session` 落 flow 桶键（env 缺省时为 `default`）。
`ts` 为本地时间 + 时区 offset（如 `2026-08-07T14:02:40.441+08:00`）；`repo` 记宿主仓根（`findRepoRoot(cwd)`），不记 cwd。

## 判据 / 落盘 helper
- `isTraceEnabled(topology)` → `topology?.cli?.trace?.enable === true`（`cli/lib/kb-topology.mjs`，**默认关**）。
- `resolveTracePath(topology)` / `traceRecall(topology, entry)`（新模块 `cli/lib/kb-trace.mjs`）。

## 埋点（CLI 召回三面 + 消费两面）
| 命令 | 埋点 | trace 字段 |
|---|---|---|
| `scenarios` | 算完菜单后（disabled 分支另记） | `verb:'scenarios', count, ids` / `disabled:true` |
| `scenario <id>` | 定位后（disabled/未命中/命中） | `verb:'scenario', id, matched, hops` |
| `attention` | 各 mode 分支（JSON 探针为主，human menu 委托 scenarios 不重复） | `verb:'attention', mode` |
| `flow start/next/abort` | 状态机写盘/清盘成功后（`cli/domain/kb-flow.mjs`，手写 flow 无拓扑时 no-op） | `verb:'flow', action, instance, hops / node, pos, completed` |
| `run-node <id>` | 执行完拿到退出码后 | `verb:'run-node', id, ok` |

## 校验（schema，`validateTopologySchema`）
`cli.trace` 若存在须为对象；`cli.trace.enable` 须布尔；`cli.trace.path` 须字符串。默认省略向后兼容。

## extends 存活（易漏坑，同 `cli.enable` 教训 `5c6e948`）
`mergeCli`（`kb-topology-extends.mjs`）须显式保留 `cli.trace`（子段浅合并 `{...base.trace, ...derived.trace}`），否则消费方运行时文件只写 `trace.enable:true` 会被 extends 展开静默清除、`trace-on/off` 对其失效。

## 开关动词（复用 enable/disable 的安全写路径）
`runToggleCli` 参数化 `keyPath`（默认 `['cli','enable']`，trace 传 `['cli','trace','enable']`）+ `label`：`yaml.parseDocument` 定点改键（深路径缺失时先 `createNode({})` 补建中间 map，不清空已有 `path`）、安全写+备份、展开 `extends` 后重校验、失败回滚。`kb-cli.mjs` 加 `trace-on`/`trace-off` 分发（**不写 sync 标记**——观测配置变更不是召回）。Claude slash：`.claude/commands/kb-trace-on.md`/`kb-trace-off.md`。

## Pi
Pi 适配器只做进程内 debt-resync 注入，**不 spawn 召回 CLI**（无场景菜单注入）→ 无需改动。

## 与 debt `inject.log` 的关系
`KB_DEBT_LOG`/`inject.log` 记的是「路由债再同步注入」（hook 何时催「再入 KB」）；召回 trace 记的是「召回本身何时发生、surface 了什么、hook/manual」。故意选名 `trace` 而非 `log`，避免词面混淆。

## 测试
`kb-trace` 单测（默认关 no-op / 开启 append / env 归因 / 缺省路径贴拓扑 / EISDIR best-effort 不抛）· schema（trace 对象/enable 布尔/path 字符串正负例）· `isTraceEnabled` 真值表 · `mergeCli` 存活（extends 展开后 trace.enable 反映、子段浅合并保 path）· `trace-on/off` 动词 round-trip · CLI 子进程 E2E（manual vs hook 归因 + 关闭态不写）。

## 范围外
pi slash 暂无（follow-up）；trace 只记 CLI 侧召回事件，不记 hook 端最终注入决策（那由既有 `inject.log` 覆盖）。
