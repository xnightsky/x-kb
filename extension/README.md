# kb —— KB skill 族 CC 插件（`/kb:*` 命令 + 路由债再同步注入钩子）

一项**给开发 Agent 的人用的通用 KB 开发工具**：KB 路由是纯提示词层协议，随会话变长被注意力偏差（lost-in-the-middle / context rot）冲淡后没有 runtime 兜底自愈。本件在**两个开发 harness**（Claude Code、pi CLI）里到点注入一条 `<system-reminder>`「KB 状态可能已过期、建议再入 kb-routing 同步」——**留白：只建议、不强制**，你可判断后忽略。

> 不是 chat-server 端用户的运行时特性，**不接 chat-server**。设计与真测见 `../docs/design/2026-06-16-kb-routing-hook-resync-injection.md`。

## 结构（一份纯核心 + 两个 adapter）

```
extension/
├── core/kb-debt-core.mjs   # 纯函数 evaluateKbDebt({volume,kbSync})：两 harness 共用的「债的数学」（休眠→arm→漂移→提醒）
├── claude/                 # Claude Code adapter = 正式项目级 CC 插件（PostToolUse 否、只挂 Stop 检查点）
│   ├── .claude-plugin/plugin.json + ../.claude-plugin/marketplace.json
│   ├── commands/routing-status.md  # /kb:routing-status（plugin.json 的 commands 字段指到这）
│   ├── hooks/hooks.json    # Stop hook
│   └── kb-debt-hook.mjs    # 进程外子进程：读 stdin → 解析 transcript → 调 core → stdout additionalContext
├── pi/index.mjs            # pi CLI adapter = Pi extension（进程内：agent_end 检查点 + context 注入 + appendEntry 持久化）
└── package.json            # pi.extensions 入口（包根=extension/ 使 core 随包入缓存）
```

核心语义：**计数器休眠到 KB 路由首次被触发（arm）才开始量漂移**；之后每检查点按上下文体量累加，越阈注入；检出 KB 同步（打 `**[kb-*]**` 宣告头 / 读 `kb-*` skill / 跑 `kb-doctor`）即归零再武装。**升级换杠杆**：L1 建议再读 → L2 贴 `kb-doctor` 真状态。

---

## 安装 / 卸载

`.claude/settings.json` 与 `.pi/settings.json` 都是 **gitignored**（per-machine），所以两侧都是**每台机装一次**（项目级、不入 git）；推荐统一由 `bin/setup-skills.*` 跑。

### Claude Code（CC 插件，需 `claude` CLI）

```bash
# 装（项目级；setup-skills 已自动做这步）
claude plugin marketplace add ./skills-def/kb/extension --scope project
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
# 装（项目级 → .pi/settings.json）
pi install ./skills-def/kb/extension -l

# 卸
pi remove ./skills-def/kb/extension -l

# 临时加载（不安装、单次会话）
pi -p -e skills-def/kb/extension/pi/index.mjs "你的提示词"
```

---

## 怎么用（装完即自动工作，无需手动调用）

你照常在 harness 里干活，本件在后台累加「路由债」，到点把再同步提醒注入模型。要点：

1. **先 arm 才会提醒**：本会话里**第一次 engage KB**（打 `**[kb-routing]**` 宣告头 / 读某个 `kb-*` skill / 跑 `kb-doctor`）后才开始计数——纯机械、从不碰 KB 的会话**不会被打扰**（没有可漂移的基准）。
2. **漂移到点才注入**：arm 后，离开 KB 流过的上下文体量越阈 → 注入 L1（建议再入 kb-routing）；仍不理 → 升级 L2（贴 `kb-doctor` 真状态）。再 engage 一次 KB 即归零。
3. **留白**：注入是**陈述句建议**，不是命令；你判断当前无需依赖仓库知识时，可以忽略（CC 侧文案受 prompt-injection 防御约束，本就只能陈述不能命令）。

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

### 两 harness 差异（同一份 core、不同 I/O）

| | Claude Code | pi CLI |
|---|---|---|
| 形态 | 进程外子进程 hook | 进程内 extension |
| 检查点 | `Stop`（每次回应末） | `agent_end`（每次回应末；**不是** turn_end，那个每 LLM 往返都 fire 太细） |
| 信号来源 | 解析 `transcript_path`（jsonl，按 role/type） | in-memory messages（pi 的 `toolCall`/`toolResult` 形态） |
| 状态 | 落盘 `<tmpdir>/kb-debt/<session>.json` | `pi.appendEntry` 持久化 + `session_start` 重建 |
| 注入 | stdout `additionalContext`（CC 包成 system-reminder） | `context` 事件改 messages 数组塞 `<system-reminder>` |

---

## 测试

```bash
pnpm -F @skill/kb run check     # 含 test:debt（核心）/ test:debt-hook（CC 进程级）/ test:debt-pi（Pi mock）
```

三重真测见设计文档 §六：确定性测试 + 交互走查（arm/L1/L2/留白）+ `claude -p` / `pi -p` headless 自验（注入真到达模型）。
