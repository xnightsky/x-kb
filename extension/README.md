# x-kb extension —— 候选场景注入、flow 硬闸与路由债提醒

一项给开发 Agent 使用的宿主扩展。Claude Code 侧在会话开始时注入 CLI 当前 core + 候选场景 bootstrap、在标准 flow 推进点执行 hook gate、回合末检查路由债与停滞实例。Pi 侧用首个 context 投递同一 bootstrap，并继续提供既有路由债提醒。Kimi Code 侧用首轮 `UserPromptSubmit` 投递同一 bootstrap（其 `SessionStart` 只观察·不注入）、在 `PreToolUse` 执行同一 flow 硬闸（路由债延后）。AI/调用方仍负责场景选择；CLI 只做确定性计算。

> 不是 chat-server 端用户的运行时特性，**不接 chat-server**。设计与真测见 `../docs/design/2026-06-16-kb-routing-hook-resync-injection.md`；Kimi adapter 见 `../docs/design/2026-07-17-kimi-code-extension-adapter.md`。

## 结构（一份纯核心 + 三个 adapter）

```
extension/
├── core/kb-debt-core.mjs   # 纯函数 evaluateKbDebt({volume,kbSync})：harness 共用的「债的数学」（休眠→arm→漂移→提醒）
├── core/kb-menu.mjs        # 启动 bootstrap / menu 降级渲染（多 adapter 共用纯函数）
├── core/kb-gate.mjs        # flow 硬闸判定 isFlowNextCommand / buildPreToolDecision（claude+kimi 共用；输出对两宿主契约兼容）
├── core/kb-tag.mjs         # <x-kb> 归属边界包裹
├── claude/                 # Claude Code adapter = 项目级插件（菜单事件 + PreToolUse + Stop）
│   ├── .claude-plugin/plugin.json + ../.claude-plugin/marketplace.json
│   ├── hooks/hooks.json    # SessionStart / PreToolUse(Bash) / Stop
│   ├── kb-hook-events.mjs  # 菜单纯函数（gate 判定再导出自 core/kb-gate）
│   └── kb-debt-hook.mjs    # 进程外 adapter：按 hook_event_name 分发
├── pi/index.mjs            # pi CLI adapter = Pi extension（进程内：agent_end 检查点 + context 注入 + appendEntry 持久化）
├── kimi/                   # Kimi Code adapter = Kimi 插件（进程外 command hook：UserPromptSubmit 首轮 bootstrap + PreToolUse(Bash) 硬闸）
│   ├── kb-kimi-events.mjs  # bootstrap 消息渲染纯函数（复用 core）+ gate 判定再导出
│   └── kb-kimi-hook.mjs    # 进程外 adapter：按 hook_event_name 分发
├── kimi.plugin.json        # Kimi 插件 manifest（hooks；与 .claude-plugin/ 共存于同一 extension 根）
└── package.json            # pi.extensions 入口（包根=extension/ 使 core 随包入缓存）
```

路由债核心语义：计数器休眠到 CLI sync marker 首次出现才 arm；之后每个 Stop 检查点按上下文体量累加，marker mtime 变化即归零再武装。文本中的 `**[kb-*]**`、Skill 调用或文档示例不会触发归零，避免回显误判。staleness 注入默认关闭（`KB_DEBT_EMIT=1` 可开启），停滞 flow 催办默认开启。

---

## 安装 / 卸载

`.claude/settings.json` 与 `.pi/settings.json` 都是 **gitignored**（per-machine），所以两侧都是**每台机装一次**（项目级、不入 git）。

**推荐一键装**：`node /path/to/x-kb/bin/setup-extension.mjs`（自知 x-kb 根、自动拼绝对 `extension` 路径、探测 `claude`/`pi`、缺失即跳过，并创建/校验 per-repo topology；选项见 `--help`）。下面是它内部对应的手工命令，排障或只想单跑某一步时参考。

### Claude Code（CC 插件，需 `claude` CLI）

> `./extension` 仅在 **CWD = x-kb 仓根**时成立（`--scope project` 绑当前目录）。装进**别的仓**：先 `cd /path/to/x-kb && XKB=$(pwd)`，再 `cd 目标仓`，把 `./extension` 换成 `"$XKB/extension"`。

```bash
# 装（项目级；setup-extension 在 x-kb 仓根已自动做这步）
claude plugin marketplace add ./extension --scope project     # 别的仓：改用 "$XKB/extension"
claude plugin install kb@x-kb --scope project

# 关 / 开 / 卸
claude plugin disable   kb@x-kb
claude plugin enable    kb@x-kb
claude plugin uninstall kb@x-kb   # 项目级需先 disable

# 改了 extension 源后刷新缓存（install 对已装版本是 no-op）
claude plugin disable kb@x-kb && claude plugin install kb@x-kb --scope project
```

插件改动需重启 CC 会话或 `/reload-plugins` 生效。

### pi CLI（Pi extension）

```bash
# 装（项目级 → .pi/settings.json；别的仓同样改用 "$XKB/extension"）
pi install ./extension -l

# 卸（路径与装时一致；别的仓用 "$XKB/extension"）
pi remove ./extension -l

# 临时加载（不安装、单次会话）
pi -p -e extension/pi/index.mjs "你的提示词"
```

### Kimi Code（Kimi 插件，需 `kimi` CLI）

Kimi 插件**仅 per-user 全局**（无项目级 scope），且无 shell 安装子命令（TUI 里 `/plugins install`）。`setup-extension` 用原生文件操作注册（copy `extension` → `$KIMI_CODE_HOME/plugins/managed/x-kb/` + upsert `installed.json`）。装完须在 Kimi 里 **`/reload` 或新开会话**生效。

```bash
# 装（全局；--scope 对 kimi 无效、恒全局）
node bin/setup-extension.mjs --host kimi

# dev（免拷贝·注册 root=源目录，改源即时生效，测 worktree/dev 版）
node bin/setup-extension.mjs --host kimi --dev

# 改了 extension 源后强刷 managed 拷贝
node bin/setup-extension.mjs --host kimi --refresh

# 卸（删 installed.json 记录；managed 拷贝保留，与 Kimi 官方一致）
node bin/setup-extension.mjs --host kimi --uninstall
```

> 手工等价：把 `extension/` 拷到 `$KIMI_CODE_HOME/plugins/managed/x-kb/`，在 `$KIMI_CODE_HOME/plugins/installed.json` 的 `plugins[]` 里加/改一条 `{id:"x-kb", root:<managed>, source:{kind:"local",path:<源>}, enabled:true, installedAt:<ISO>}`，再 `/reload`。

---

## 怎么用（装完即自动工作，无需手动调用）

你照常在 harness 里干活，本件在后台累加「路由债」，到点把再同步提醒注入模型。要点：

1. **启动 bootstrap**：会话开始注一份 CLI 当前 core + 候选场景（会话级、只一次）——CC 侧走 `SessionStart`，Pi 侧走首个 `context`；adapter 分别读取 `skills get core --json` 与 `scenarios --json`，共享正文渲染。完整路径下模型直接运行 `x-kb scenario <id> --json` 并执行 `next_action`；core 失败时才退为 `kind=menu`。场景仍由 AI/调用方选择，不由 CLI 自动路由。契约见 [`docs/architecture/injection-contract.md`](../docs/architecture/injection-contract.md)。
2. **flow 硬闸**：当前节点为 `gate:true + enforce:hook` 时，先运行 `x-kb run-node <node> --on <instance>`。成功后凭据写入当前 flow 节点；未通过时 `PreToolUse(Bash)` deny 标准 `x-kb flow next`。
3. **有限阻断**：硬闸不拦诊断、修复、重跑 gate、`flow status`、`flow abort` 或其他业务工具，避免全局锁死。它保护标准 flow 推进，不承诺抵御恶意篡改状态文件。
4. **路由债提醒**：Stop 侧先 arm，再按上下文体量累加；达到阈值或实例停滞时注入陈述句提醒。
5. **降级**：core 失败但场景可用时投递 menu-only；场景失败时启动注入静默。任何失败不破坏宿主，skill 仍按自身协议独立工作。

### 观测与调参（环境变量）

| 变量 | 作用 |
|---|---|
| `KB_DEBT_THRESHOLDS="L1,L2"` | 覆盖触发阈值（字节，默认 `8192,24576`）。演示时调低即易触发，如 `KB_DEBT_THRESHOLDS=2048` |
| `KB_DEBT_DEBUG=1` | 把每个检查点的决策（volume/kbSync/armed/debt/level/inject）打到日志，便于排查 |
| `KB_DEBT_LOG=<path>` | 注入/调试日志文件路径 |

**看它何时触发**：tail 注入日志——
- CC：`<tmpdir>/kb-debt/inject.log`（Windows：`%TEMP%\kb-debt\inject.log`）
- pi：`<tmpdir>/kb-debt/pi-inject.log`

每次注入记一行 `L1/L2 tick=… debt=… sinceSync=…`。

> 以上是**路由债再同步注入**日志（hook 何时催你「再入 KB」），与下面的**召回 trace** 是两回事。

### 召回 trace（区分 hook / manual）

上面的 `inject.log` 记的是「注入决策」；若想回看**召回本身**（`scenarios`/`scenario`/`attention` 每次触发、surface 了什么、是 hook 被动还是主动调用），开 CLI 侧的召回 trace：`x-kb trace-on`（默认关；详见 `docs/guide/cli/commands.md` 的 `trace-on`/`trace-off` 一节）。

本 hook 适配器 spawn 召回 CLI 子进程时会自动打两个归因 env，供 CLI 侧 trace 记来源：

| 变量 | 作用 |
|---|---|
| `X_KB_SOURCE=hook` | 标记这次召回由 hook 子进程触发（被动）；直接调 CLI 无此 env → 记为 `manual`（主动） |
| `X_KB_EVENT=<CC事件名>` | 触发的 CC 事件（`SessionStart`/`PreToolUse`/`Stop`），落 trace 的 `event` 字段 |

trace 文件缺省落运行时拓扑文件同目录的 `recall-trace.jsonl`（消费方 `X_KB_DIR=.tmp/.x-kb` → `.tmp/.x-kb/recall-trace.jsonl`），或由 `cli.trace.path` 指定。

### 三 harness 差异（同一份 core、不同 I/O）

| | Claude Code | pi CLI | Kimi Code |
|---|---|---|---|
| 形态 | 进程外子进程 hook | 进程内 extension | 进程外 command hook |
| bootstrap 检查点 | `SessionStart` | 首个 `context` | 首个 `UserPromptSubmit`（`SessionStart` 只观察·不注入） |
| flow 硬闸 | `PreToolUse(Bash)` | —（暂无） | `PreToolUse(Bash)` |
| 路由债检查点 | `Stop`（解析 `transcript_path`） | `agent_end`（in-memory messages） | 延后（`Stop` 无 transcript，需另写会话档 volume 读取器） |
| 状态 | `<tmpdir>/kb-debt/<session>.json` | `pi.appendEntry` + `session_start` 重建 | `<tmpdir>/kb-kimi/<session>.json`（bootstrap 幂等键） |
| 注入 | stdout `additionalContext`（CC 包成 system-reminder） | `context` 事件改 messages 塞 `<system-reminder>` | UserPromptSubmit hook 的 stdout 文本（Kimi 包成 `<hook_result>`） |
| 装法 | `claude plugin`（项目级/全局） | `pi install`（项目级/全局） | `installed.json` 注册（**仅 per-user 全局**）+ `/reload` |

---

## 测试

```bash
pnpm run check     # 含 hook-events 纯逻辑、debt-hook 进程级、flow/CLI 凭据与 gate 状态测试
```

三重真测见设计文档 §六：确定性测试 + 交互走查（arm/L1/L2/留白）+ `claude -p` / `pi -p` headless 自验（注入真到达模型）。
