---
status: approved
date: 2026-07-19
---

# Codex hooks 原生适配设计

## 一句话

在现有 `extension/` 多宿主包根增加 Codex plugin manifest、Codex hooks manifest 与一层薄协议适配器：复用已经验证的 Claude Code bootstrap、flow gate 和路由债计算，只把 Codex 不同的 `Stop` 输出转换成一次有界 continuation。

## 背景

x-kb 当前有三类宿主适配器：

- Claude Code：`SessionStart` 注入 bootstrap，`PreToolUse(Bash)` 执行 flow 硬闸，`Stop` 检查路由债与停滞实例。
- Pi：首个 `context` 注入 bootstrap，`agent_end` 计算路由债。
- Kimi Code：首个 `UserPromptSubmit` 注入 bootstrap，`PreToolUse(Bash)` 执行 flow 硬闸。

Codex 过去被放在 CLI-only 接入页，不是因为 Codex 没有 hooks，而是 x-kb 尚未提供 adapter。Codex 当前已经提供与 Claude Code 高度兼容的 `SessionStart`、`PreToolUse` 和 `Stop` 事件，也能从 plugin manifest 加载 hooks。

本设计开启此前 `docs/design/2026-07-14-cli-host-setup-guides.md` 明确暂缓的下一阶段：把 Codex 从 x-kb 的 CLI-only 宿主迁移为原生适配宿主。

## 目标

1. Codex 新线程自动获得 CLI 当前 core 与候选场景 bootstrap。
2. Codex 执行标准 `x-kb flow next` 前受现有 hook gate 保护。
3. Codex 回合结束时计算路由债与 flow 停滞；有提醒时只 continuation 一次。
4. `bin/setup-extension.mjs` 支持 Codex 安装、刷新、卸载和 worktree 联调说明。
5. Codex、Claude Code 共享成熟行为，不复制整份约 400 行进程外 adapter。
6. 所有新增可执行机制有确定性测试，并纳入 `pnpm run check`。

## 非目标

- 不改变 CLI、topology、flow 或 skill 的职责边界。
- 不把任何下游消费者名称、路径或专属配置写入 x-kb。
- 不把 hooks 自动写入消费仓 `.codex/hooks.json`，避免覆盖用户已有 Codex 配置。
- 不为 Codex 增加 Claude Code 式项目级 plugin scope；Codex CLI 当前没有该能力。
- 不在本任务顺带修复与 Codex 无关的 Windows `HOME` 测试隔离问题。
- 不承诺 hooks 是完整安全边界；仍遵循 Codex 官方“guardrail 而非完整 enforcement boundary”的限制。

## 总体结构

它是什么：`extension/` 继续是一份多宿主包，Codex 只增加自己的 manifest、事件纯函数和薄 wrapper。

为什么这样做：Claude adapter 已经覆盖 CLI 定位、bootstrap、gate、债务状态、transcript 增量扫描和停滞判定；Codex 只在 plugin 元数据与 `Stop` 输出协议上不同，复制或重写整套逻辑都会扩大漂移面。

```text
extension/
├── .claude-plugin/
│   ├── marketplace.json
│   └── plugin.json
├── .codex-plugin/
│   └── plugin.json
├── claude/
│   ├── hooks/hooks.json
│   ├── kb-hook-events.mjs
│   └── kb-debt-hook.mjs
├── codex/
│   ├── hooks/hooks.json
│   ├── kb-codex-events.mjs
│   └── kb-codex-hook.mjs
├── core/
│   ├── kb-debt-core.mjs
│   ├── kb-gate.mjs
│   ├── kb-menu.mjs
│   └── kb-tag.mjs
├── kimi/
└── pi/
```

### 文件职责

| 文件 | 职责 | 不负责 |
|---|---|---|
| `.codex-plugin/plugin.json` | 声明 Codex plugin 名称、版本、描述和 hooks 路径 | 不承载运行逻辑 |
| `codex/hooks/hooks.json` | 注册 `SessionStart`、`PreToolUse(Bash)`、`Stop` | 不判断场景或 gate |
| `codex/kb-codex-events.mjs` | 纯函数判断是否委托、转换 `Stop` 输出、防循环 | 不读文件、不启动进程 |
| `codex/kb-codex-hook.mjs` | 读 stdin、调用现有 adapter、规范化 stdout/stderr、恒零退出 | 不复制债务算法 |
| `claude/kb-debt-hook.mjs` | 保持现有成熟进程逻辑和 Claude 输出契约 | 不感知 Codex plugin 安装 |

## 生命周期与数据流

它是什么：Codex wrapper 把宿主事件原样交给现有 adapter，只在输出边界转换 Codex 与 Claude Code 的协议差异。

为什么这样做：`SessionStart.additionalContext` 与 `PreToolUse.permissionDecision` 在两个宿主中兼容；`Stop` 才是唯一必须分叉的行为。

```text
Codex
  │ stdin JSON
  ▼
codex/kb-codex-hook.mjs
  │
  ├─ Stop + stop_hook_active=true ───────────────► 留白、exit 0
  │
  └─ 其他受支持事件
       │ clone payload：
       │   debt session = 原始 Codex session_id
       │   delegate session_id =
       │     KB_FLOW_SESSION || CLAUDE_CODE_SESSION_ID || "default"
       │   KB_DEBT_STATE = <codex debt dir>/<debt session>.json
       ▼
     claude/kb-debt-hook.mjs
       │
       ├─ 无 stdout ─────────────────────────────► 留白、exit 0
       ├─ SessionStart / PreToolUse JSON ─────────► 原样透传
       └─ Stop additionalContext
              │
              ▼
          { decision: "block", reason: text }
              │
              ▼
          Codex 只 continuation 一次
```

### `SessionStart`

Codex wrapper 委托现有 adapter：

1. 调用 `x-kb skills get core --json`。
2. 调用 `x-kb scenarios --json`。
3. 用共享 `renderBootstrap` 生成 `<x-kb cmd="hook" kind="bootstrap">`。
4. 原样输出：

```json
{
  "hookSpecificOutput": {
    "hookEventName": "SessionStart",
    "additionalContext": "<x-kb ...>...</x-kb>"
  }
}
```

Codex 将 `additionalContext` 作为额外 developer context 交给模型。core 失败但菜单可用时沿用 menu-only 降级；两者都失败时留白。

### `PreToolUse(Bash)`

Codex wrapper 委托现有 flow gate：

1. 非 Bash 或不是命令位置的标准 `x-kb flow next`：留白。
2. 没有未通过的 `gate:true + enforce:hook` 节点：留白。
3. 当前实例 gate 未通过：原样输出 deny。

```json
{
  "hookSpecificOutput": {
    "hookEventName": "PreToolUse",
    "permissionDecision": "deny",
    "permissionDecisionReason": "当前 flow 节点 ... 是未通过的硬闸；先运行 run-node ..."
  }
}
```

Codex 官方当前支持这一 deny 形态，因此不再造第二套 gate 逻辑。

### `Stop`

Claude Code 的现有 adapter 在需要提醒时输出 `hookSpecificOutput.additionalContext`。Codex 的 `Stop` 要继续 agent loop，使用的是：

```json
{
  "decision": "block",
  "reason": "<x-kb cmd=\"hook\" kind=\"staleness\">...</x-kb>"
}
```

Codex 会把 `reason` 自动创建成新的 continuation prompt。该 `block` 不表示本回合失败，而是要求模型再执行一个有界回合。

现有 Claude adapter 为了保持 Claude Code 的默认体验，只在 `KB_DEBT_EMIT=1` 时输出路由债，停滞实例提醒则始终启用。Codex 的原生适配目标明确包含两类提醒，因此 wrapper 只在委托 `Stop` 时给子进程注入 `KB_DEBT_EMIT=1`；这不是用户配置面，而是 Codex adapter 的固定宿主策略。`SessionStart` 与 `PreToolUse` 不注入该变量。这样既复用同一套债务计算，也不会把 Claude Code 的默认行为一并改变。

转换规则：

| 输入状态 | wrapper 输出 | 结果 |
|---|---|---|
| `stop_hook_active=true` | 空 | 防止 continuation 再触发 continuation |
| adapter 无 stdout | 空 | 正常结束 |
| adapter 返回合法 Stop `additionalContext` | `decision:block + reason` | continuation 一次 |
| adapter 返回坏 JSON、未知形态或空提醒 | 空 | 静默放行 |
| adapter 异常、超时或非零退出 | 空 | 静默放行 |

`stop_hook_active=true` 时不调用下游 adapter，也不推进债务 tick。反例：如果仍委托 adapter，continuation 自己产生的 transcript 增量可能再次累加路由债，并形成重复续跑。

## 状态隔离

它是什么：Codex 默认使用独立的债务状态子目录，但继续使用现有 flow 会话目录和 CLI sync marker。

为什么这样做：不同宿主的 session id 理论上可能碰撞；债务状态包含 transcript 行游标，跨宿主复用会造成错误增量。

默认状态：

```text
<tmpdir>/kb-debt/
├── <claude-session>.json
└── codex/
    └── <codex-session>.json
```

Codex wrapper 先保存原始 payload 的 `session_id` 作为 debt session；payload 缺失时才退到 `KB_DEBT_SESSION`，再退到 `default`。如果调用方没有显式 `KB_DEBT_STATE`，wrapper 使用显式 `KB_DEBT_DIR` 或默认 `<tmpdir>/kb-debt/codex`，按原始 debt session 生成并注入单文件 `KB_DEBT_STATE`。显式 `KB_DEBT_STATE` 仍为最高优先 seam。

### Flow 桶桥接

它是什么：Codex hook 的宿主会话 ID 与模型执行的普通 CLI 命令不是同一个环境契约，wrapper 必须把 delegate 查询的 flow 桶对齐到普通 CLI。

为什么这样做：x-kb CLI 当前按 `KB_FLOW_SESSION || CLAUDE_CODE_SESSION_ID || "default"` 选择 flow 桶。Codex 官方把 `session_id` 放在 hook stdin，但没有公开把同一个值注入模型 shell 的稳定环境变量。如果直接把 Codex `session_id` 交给 Claude delegate，模型运行的 `x-kb flow start/next` 默认写 `default`，delegate 却查询 `<codex-session>`，PreToolUse gate 与 Stop 停滞检查都会看错桶。

对齐规则：

1. wrapper 与 CLI 使用完全相同的 JavaScript truthiness 优先链：`KB_FLOW_SESSION || CLAUDE_CODE_SESSION_ID || "default"`。不要 trim 或自造空白判定；payload 进入既有 delegate 后继续使用其现有 sanitizer。
2. wrapper 浅拷贝 payload，把交给 Claude delegate 的 `session_id` 改为该 flow session。
3. 原始 Codex `session_id` 只用于前述 `KB_DEBT_STATE` 文件名，不因 payload 改写而丢失。
4. `stop_hook_active=true` 在任何 payload 改写和 delegate 调用前短路。

默认 flow 状态：

```text
<tmpdir>/kb-flow/default/<instance>.json
```

如果操作者以 `KB_FLOW_SESSION=my-bucket codex` 启动 Codex，模型 shell 与 hook wrapper 都继承该值，flow 状态改落 `<tmpdir>/kb-flow/my-bucket/`。这是与 Kimi adapter 相同的“继承 ambient、不合成宿主会话”策略；代价是未显式设置时多个 Codex 会话乃至不同仓库共享 `default` flow 桶，但 gate 至少与模型实际 CLI 状态一致。债务状态仍按原始 Codex session 隔离。

## 错误与输出协议

它是什么：adapter 失败不能破坏用户的 Codex 会话。

为什么这样做：x-kb hook 是知识辅助和有限 gate，不应因 CLI 缺失、坏 topology 或临时文件不可读而锁死宿主。

- wrapper 对空 stdin、坏 JSON、未知事件、子进程异常和超时恒 `exit 0`。
- stdout 只允许空字符串或一个合法 JSON 对象。
- 子 adapter 的 stderr 只在 `KB_DEBT_DEBUG` 开启时转发到 wrapper stderr。
- 任何诊断都不得写入 stdout。
- `codex/hooks/hooks.json` timeout 设为 20 秒，覆盖 `SessionStart` 两次 CLI 查询与 wrapper 进程开销。
- 继续沿用现有 `MAX_INJECT_CHARS=9000` 裁剪；Codex 当前对单条模型可见 hook 输出限制约 2,500 token，超限时宿主仍会保存全文并给模型预览。

## Plugin 打包

它是什么：Codex 在同一 `extension/` 包根读取自己的 manifest，Claude Code 继续读取原 manifest。

为什么这样做：现有 `.claude-plugin/marketplace.json` 的 `source: "./"` 已指向整个 `extension/`，Codex 官方也兼容读取 repo 中的 legacy Claude marketplace。

`.codex-plugin/plugin.json` 至少包含：

```json
{
  "name": "kb",
  "version": "0.4.2",
  "description": "x-kb 的 Codex 插件：候选场景注入、标准 flow-next hook gate 与 Stop 路由债/停滞提醒。",
  "hooks": "./codex/hooks/hooks.json"
}
```

约束：

- `name` 与 marketplace 条目保持 `kb`。
- Codex 与 Claude manifest 版本逐字一致。
- marketplace 描述改为宿主中性表述，不再只写“Claude Code 插件”。
- `extension/package.json` 的 `files` 增加 `codex` 与 `.codex-plugin`。

## 安装、刷新与卸载

它是什么：`setup-extension` 把 Codex 纳入宿主探测与一键安装，但明确 Codex plugin 当前只有用户级语义。

为什么这样做：Codex CLI 的 `plugin add/remove` 没有 `--scope`；静默假装 project scope 会误导用户。

### 安装前提示

在执行任何 Codex marketplace 或 plugin 写操作前，必须先输出醒目但非交互式的提示：

```text
⚠ Codex plugin 当前为用户级安装；--scope 对 codex 不生效。
⚠ Codex 不会自动信任新安装或已变更的 hooks。安装后请在 Codex 中运行 /hooks，审查并信任 kb hooks。
```

提示不要求 stdin 确认，避免破坏脚本、CI 和 `--broadcast` 的非交互契约。`--dry-run` 同样打印提示，使用户在真正落盘前能看到影响范围。

### 常规安装

```text
codex plugin marketplace add <absolute-extension-path>
codex plugin add kb@x-kb
```

- marketplace add 允许“已存在”良性失败。
- plugin add 失败则本宿主安装失败。
- `--scope project|user` 对 Codex 都打印“用户级”提示，不把 scope 参数传给 Codex。

### 刷新

```text
codex plugin remove kb@x-kb
codex plugin add kb@x-kb
```

本地 marketplace 保留，remove/add 用于刷新 plugin cache。

### 卸载

```text
codex plugin remove kb@x-kb
```

与现有 Claude 策略一致：卸载 plugin，不自动删除 marketplace source。这样同一 marketplace 仍可服务其他组件，也避免误删用户主动添加的来源。

Codex CLI 对“插件已不存在”的 remove 原生返回成功，因此 refresh/uninstall 不需要 `allowFail`。未知非零代表真实故障，必须中止且不得打印卸载成功提示。

### 安装后提示

安装成功后必须输出：

```text
✓ Codex plugin 已安装。下一步：在 Codex 中运行 /hooks，审查并信任 kb hooks；随后新开线程验证 SessionStart bootstrap。
```

卸载成功后提示 hooks 将在新线程或宿主重新加载后消失。

### `--host all` 与 `--broadcast`

- `KNOWN_HOSTS` 增加 `codex`，`--host all` 按 PATH 自动探测。
- Codex plugin 是用户级安装；`--broadcast` 只在主 checkout 安装一次。
- 各 worktree 的 topology 仍按原逻辑分别准备。

### `--dev`

Codex 没有 Claude Code 的 `--plugin-dir`。`--dev --host codex` 不触碰真实用户配置，只打印隔离联调步骤：

1. 创建一个独立 `CODEX_HOME`。
2. 在该 `CODEX_HOME` 下 add 本 worktree 的 marketplace。
3. add `kb@x-kb`。
4. 用同一 `CODEX_HOME` 启动 Codex。

`CODEX_HOME` 必须预先存在，这是 Codex 官方当前约束。若隔离 home 没有认证状态，用户需在该 home 登录；setup 不复制真实 `auth.json`，避免凭据扩散。

## 测试设计

它是什么：把纯协议、进程边界、manifest、安装器和真宿主加载分层验证。

为什么这样做：单测只能证明转换函数，不能证明 Codex CLI 真能发现并安装 plugin；真机 token 回放又不适合纳入无 token 聚合检查。

### 确定性测试

新增 `tests/codex-hook-events.test.mjs`：

- `stop_hook_active=true` 不委托、不输出。
- delegate payload 按 `KB_FLOW_SESSION || CLAUDE_CODE_SESSION_ID || "default"` 映射 `session_id`，三档优先级、空字符串与 sanitizer 碰撞边界均有用例。
- SessionStart 与 PreToolUse 输出原样透传。
- Stop `additionalContext` 转为 `decision:block + reason`。
- 空输出、坏 JSON、未知形态留白。

新增 `tests/codex-hook.test.mjs`：

- 坏 stdin、未知事件和 delegate 不可用恒零退出。
- SessionStart bootstrap 到达 stdout。
- PreToolUse 默认读取 `default` flow 桶，只阻断其中未过闸的标准 flow next。
- 显式 `KB_FLOW_SESSION` 时模型 CLI 与 hook delegate 读取同一命名桶。
- Stop 无提醒留白。
- Stop 达到路由债阈值时输出一次 continuation，证明 wrapper 的 Stop 委托固定启用 `KB_DEBT_EMIT=1`。
- Stop 有停滞实例提醒时只输出一次 continuation。
- continuation Stop 不推进状态 tick。
- 两个不同 Codex `session_id` 委托到同一 flow 桶时，债务状态文件仍按原始 session 分离。
- 显式 `KB_DEBT_STATE` 原样保留且为最高优先；显式 `KB_DEBT_DIR` 按原始 Codex session 派生单文件。
- payload 缺 `session_id` 时 debt session 依次回退 `KB_DEBT_SESSION`、`default`。
- `stop_hook_active=true` 不委托，也不创建或修改任何债务状态目录/文件。
- stdout/stderr 隔离和超时降级。
- Codex hooks manifest 只注册三项事件，并指向 Codex wrapper。

扩展 `tests/setup-extension.test.mjs`：

- `parseArgs` 接受 `codex`。
- 常规安装、刷新、卸载命令正确。
- Codex 不携带 scope 参数，且提示用户级影响。
- `all` 探测、`broadcast` 只装一次。
- `--dev` 只打印隔离 `CODEX_HOME` 联调步骤。
- `--dry-run` 不写用户配置但仍显示安装提示。

扩展 manifest/version 测试：

- `.codex-plugin/plugin.json` 可解析。
- Codex 与 Claude plugin `name/version` 一致。
- marketplace source 指向双 manifest 包根。

`package.json` 新增：

```text
test:codex-events
test:codex-hook
```

两项纳入 `pnpm run check`，不留孤儿测试。

### Codex CLI 无 token实测

在临时且已创建的 `CODEX_HOME` 中运行：

```text
codex plugin marketplace add <worktree>/extension
codex plugin add kb@x-kb
codex plugin list
codex plugin remove kb@x-kb
```

验收点：

- marketplace 被发现为 `x-kb`。
- `kb@x-kb` 安装成功。
- plugin cache 中包含 `.codex-plugin/plugin.json`、Codex hooks、Codex wrapper、Claude delegate 和共享 core。
- 卸载后 plugin 不再出现在已安装列表。
- 不读取或写入真实 `CODEX_HOME`。

### 可选 token 真机回放与人工信任验收

新增 `integration-tests/codex-hooks.token.ittest.mjs`，不纳入 `pnpm run check`：

- 在临时且已创建的 `CODEX_HOME` 中从本 worktree marketplace 安装 `kb@x-kb`，测试不得创建项目级 hooks manifest，也不得直接指向 worktree wrapper。
- 测试启动前，由操作者用同一 `CODEX_HOME` 进入交互 Codex，运行 `/hooks` 审查并信任 `kb` 的三项 hooks；验收记录至少包含时间、`CODEX_HOME`、已安装 plugin id、`codex plugin list` 输出和 `/hooks` 已信任确认。
- token 测试先断言 hooks 命令解析到该 `CODEX_HOME` 的已安装 plugin cache，而不是 worktree 源目录。
- 用同一 `CODEX_HOME` 和真实认证上下文运行普通 `codex exec`，不得使用 `--dangerously-bypass-hook-trust`。
- 验证 `SessionStart` bootstrap 真进入模型。
- 构造未过 hook gate 的 flow，验证标准 `flow next` 真被 deny。
- 构造 Stop 提醒，验证只 continuation 一次。

`/hooks` 是交互式信任边界，不能由安装器代替用户点击，也不伪造成全自动测试。自动化测试若找不到同一隔离 home 的已安装 plugin 或人工信任证据，必须 skip 并说明前置条件；认证、配额或产品策略不可用时同样报告环境缺口，不把“未运行”包装成通过。

## 文档更新

- `extension/README.md`：结构从三 adapter 改为四 adapter；补 Codex 安装、提示、能力矩阵和日志位置。
- `docs/guide/cli/setup.md`：能力矩阵增加 Codex 原生适配。
- 新增 `docs/guide/cli/setup/codex.md`：安装、`/hooks` 信任、刷新、卸载、验证和排障。
- `docs/guide/cli/setup/cli-only.md`：移除 Codex 专属模板，仅保留尚未原生适配的其他 CLI 宿主。
- `docs/guide/cli/extension-dev.md`：补隔离 `CODEX_HOME` 联调流程。
- `README.md`：extension 宿主清单与测试命令增加 Codex。

历史设计 `docs/design/2026-07-14-cli-host-setup-guides.md` 保持不改；它记录的是当时阶段决策，不应被回写成新事实。

## 验收标准

1. 新 Codex plugin manifest 与 hooks manifest 可被 Codex CLI 从本地 marketplace 发现并安装。
2. `SessionStart` 完整 bootstrap、menu-only 降级和全失败留白均有进程测试。
3. `PreToolUse(Bash)` 复用现有 gate，未过闸 deny、已通过或无关命令留白。
4. `Stop` 固定启用路由债输出；路由债或停滞实例达到提醒条件时只 continuation 一次，`stop_hook_active=true` 不再委托。
5. Codex flow gate/停滞检查与模型 CLI 默认同读 `default` 桶，显式 `KB_FLOW_SESSION` 时同读指定桶；债务状态仍按原始 Codex session 与 Claude 隔离。
6. 安装前明确提示用户级 scope 与 `/hooks` 信任要求；安装后再次提示验证动作。
7. 安装器支持 `codex|all`、refresh、uninstall、broadcast、dry-run，并诚实处理 scope/dev 差异。
8. 所有新增确定性测试进入 `pnpm run check`。
9. Codex CLI 在隔离 `CODEX_HOME` 中完成 add/list/remove 闭环。
10. 可选真机验收从隔离 `CODEX_HOME` 的已安装 plugin 加载 hooks，留存 `/hooks` 人工信任证据，并且不使用 trust bypass。
11. 文档不再把 Codex 归类为 x-kb CLI-only 宿主。

## 2026-07-20 增补：无运行时 topology 时全局插件完全静默

Codex plugin 是用户级安装，但 x-kb 的知识配置仍属于各仓。因而全局 plugin 只能在当前仓明确维护了有效、启用中的运行时 topology 时生效，不能因为安装在用户级就把别的仓拉进 x-kb。

```text
Codex hook event
      │
      ▼
解析输入 → 事件/continuation 短路 → 严格定位 Git 根
      │
      ▼
定位仓根内实际运行时 .kb-topology.yaml
      │
      ▼
无副作用 __runtime-probe 私有握手（单一 deadline 内）
      │
      ├─ 缺失 / 无效 / cli.enable:false
      │      └─ 立即 exit 0：零 stdout、零 delegate、零持久 debt/flow/log I/O
      │
      └─ 有效且启用
             └─ 既有 SessionStart / PreToolUse / Stop 链路
```

### 方案选择

| 方案 | 优点 | 问题 | 结论 |
|---|---|---|---|
| wrapper 只检查 `.kb-topology.yaml` 是否存在 | 快、改动小 | 无效或 `cli.enable:false` 仍会进入 Stop 状态机 | 不采用 |
| wrapper 先定位运行时文件，再调用 CLI 私有 `__runtime-probe` 握手；delegate 使用严格运行时解析 | 复用 CLI schema/extends 真相源；probe 不写 sync；旧 CLI 无副作用失败关闭；缺失、无效、禁用均静默 | 每个 hook 多一个短进程 | **采用** |
| 全局删除 CLI 的 example fallback | 所有调用天然严格 | 会改变开发、演示和其他宿主的既有行为，范围过大 | 不采用 |

### 判定协议

1. wrapper 先完成 JSON、事件白名单与 `stop_hook_active` 短路，再处理 topology。未知事件、continuation、坏 `cwd` 和非 Git 目录不启动 preflight。
2. wrapper 从 `payload.cwd` 向上找到真实 `.git` 标记，得到当前宿主仓根；找不到时静默。不能采用 `findRepoRoot()` 的“找不到就回退起点”语义。
3. Codex 的 `X_KB_DIR` 只接受仓根内路径：其 `.kb-topology.yaml` 存在时优先；否则检查仓根 `.kb-topology.yaml`。选出最终候选后，统一比较 `realpath(repoRoot)` 与 `realpath(candidate)` 的路径 segment，拒绝仓外路径、根 topology 的 symlink/junction 逃逸和 sibling-prefix 伪命中。
4. `.kb-topology.example.yaml` 永远不能激活 Codex hooks。它只是模板，不是“本仓已接入”的证据。
5. 找到运行时文件后，wrapper 用与 delegate 相同的 CLI 解析优先级执行私有 `__runtime-probe`。新 CLI 返回带固定协议版本的 `{protocol,ok,enabled,path}`，不写 sync marker、不写 trace，也不进入外部插件分发。wrapper 只接受协议、`ok:true`、`enabled:true` 与 canonical path 全部匹配。
6. 私有动词故意包含下划线且不进入公开 help：旧 CLI 不认识它，而外部子命令命名规则也拒绝它，因此版本偏差只会无副作用非零退出。wrapper 对缺协议或旧输出一律静默，不得回退 `validate`。
7. wrapper 给 preflight 与 delegate 固定传入该 topology 所在目录，并置严格运行时解析标记。即使文件在 preflight 后被删除，后续 CLI 也只能报告运行时文件缺失，不能竞态回退 example。
8. preflight 成功是本 hook 事件的授权线性化点：该时刻存在一份有效且启用的运行时 topology，随后本事件允许进入既有链路。文件在之后删除或替换不撤销已经开始的事件，但严格解析保证后续 CLI 不会改读 example；下一事件会重新 preflight。
9. CLI 严格解析标记只由调用方上下文启用；普通人工 CLI 仍保留现有 `.kb-topology.example.yaml` fallback，不改变其他宿主和开发流程。
10. wrapper 以宿主 20 秒上限为外边界，内部使用不超过 18 秒的单一 deadline。preflight 先取得有界子预算，delegate 只能使用剩余时间；任一阶段挂起或超时都静默结束，不能把两个独立 timeout 串成超过宿主上限。

具体例子：

- 仓库只有 `.kb-topology.example.yaml`：三个 Codex 事件全部静默。
- 仓库有畸形 `.kb-topology.yaml`：validate 失败，三个事件全部静默。
- 仓库 topology 为 `cli.enable:false`：validate 成功但 `enabled:false`，三个事件全部静默。
- 进程继承了指向另一个仓的绝对 `X_KB_DIR`：该路径不在当前仓根内，不能激活 hooks。
- 未接入仓库遇到共享 `default` flow 桶中其他仓的 sync marker、gate 或停滞实例：仍在任何 debt/flow 状态读取前短路，不产生 continuation。
- preflight 通过后 topology 被删除：本事件已经授权，可继续；后续 CLI 严格报告运行时文件缺失而不回退 example，下一事件重新判定为静默。

### 验收增量

12. 缺失、example-only、畸形或 `cli.enable:false` 的运行时 topology 均使三事件静默。
13. 静默必须发生在债务路径派生、delegate spawn、flow 读取和日志写入之前；允许的 preflight 只有 topology/CLI 只读与子进程生命周期，不得改 sync marker、trace 或调用外部子命令。
14. 负例 fixture 预埋共享 `default` flow 残留，仍不得 deny、continuation 或创建 debt 文件。
15. 有效且启用的运行时 topology 保持现有 bootstrap、gate 与 Stop 行为。
16. 仓外 `X_KB_DIR`、根 topology symlink 逃逸、sibling-prefix、非 Git cwd、旧 CLI、preflight hang 和 delegate hang 均有确定性静默回归；总耗时受单一 deadline 约束。
17. preflight→delegate 删除竞态按授权线性化点验收，且严格模式不得回退 example。

测试矩阵至少覆盖 `SessionStart / PreToolUse / Stop` × `missing / example-only / invalid / disabled`，并对 fake delegate 启动哨兵、`.sync` 内容和 mtime、预埋 gate/stalled flow、debt/log 目录做前后快照。路径另覆盖仓内相对／绝对 `X_KB_DIR`、仓外绝对路径、缺失覆盖、根 topology symlink 逃逸、sibling-prefix 和非 Git cwd；兼容性覆盖旧 CLI 不写 marker 且不分发外部插件；超时另覆盖 preflight hang 与 delegate hang。

## 已知基线与剩余风险

### 已知基线

新 worktree 在任何实现改动前运行 `pnpm run check`：

- 共享 `.tmp` 中的运行时 topology 会覆盖 example，导致 topology 基线数量断言失败；用不存在的进程级 `X_KB_DIR` 覆盖后，`test:topology` 为 66/66。
- 完整聚合随后停在既有 Windows `test:setup-skills`：测试只重定向 `HOME`，而 Windows Node `os.homedir()` 优先 `USERPROFILE`。该问题与 Codex 无关，本任务不修改这项评分资产。

实现验收必须区分“本次新增测试和相关回归”与“已记录的无关 Windows 基线缺陷”，不得把后者隐藏成全绿。

### 风险

| 风险 | 缓解 |
|---|---|
| `Stop` continuation 循环 | `stop_hook_active` 在 wrapper 最外层短路 |
| Codex hook session 与模型 CLI flow 桶错位 | wrapper 按 CLI 的完整优先链 `KB_FLOW_SESSION || CLAUDE_CODE_SESSION_ID || default` 映射 delegate payload，原始 session 继续钉债务状态 |
| 多个 Codex 会话/仓库默认共享 `default` flow 桶 | 与模型 CLI 的真实默认行为保持一致；共享 sync marker 可能让一个会话的 KB 动作重置其他会话的债务观察，共享停滞实例也可能被多会话提醒；需要隔离时以 `KB_FLOW_SESSION=<bucket>` 启动 Codex |
| wrapper 多一层 Node 子进程 | 20 秒 hook timeout；异常/超时静默放行；确定性进程测试 |
| Codex plugin 只有用户级 scope | 安装前后双提示；scope 不透传 |
| hooks 安装后未自动信任 | 安装后明确要求 `/hooks` 审查；真机测试使用隔离配置、已安装 plugin 和人工信任证据，不使用 trust bypass |
| plugin cache 未刷新 | refresh 使用 remove/add，并比较 cache 内容 |
| transcript 格式不是稳定接口 | 只按行计字节，不解析 Codex transcript schema；缺 transcript 时零增量 |
| token 真机回放受认证/配额限制 | 与无 token 确定性验收分离，诚实报告未验证项 |

## 决策记录

| 日期 | 决策 |
|---|---|
| 2026-07-19 | 选择“共根双 manifest + Codex 薄适配层”，不复制 Claude adapter，不做大规模 core 重构。 |
| 2026-07-19 | Codex `Stop` 使用 `decision:block + reason`，以 `stop_hook_active` 保证最多 continuation 一次。 |
| 2026-07-19 | Codex plugin 诚实标为用户级；安装前后均提示 `/hooks` 信任要求，不增加交互确认。 |
| 2026-07-19 | 不写消费仓 `.codex/hooks.json`；dev 联调用隔离 `CODEX_HOME`。 |
| 2026-07-19 | Codex delegate 的 flow session 使用与 CLI 相同的 `KB_FLOW_SESSION || CLAUDE_CODE_SESSION_ID || default`；债务状态继续使用原始 Codex session，避免 gate 桶错位。 |
| 2026-07-19 | 不借功能任务修改无关 Windows `HOME` 测试基线。 |
| 2026-07-20 | Codex wrapper 以真实运行时 topology 为激活闸门；example、缺失、无效和禁用均完全静默。 |

## 官方事实来源

- [Codex Hooks](https://developers.openai.com/codex/hooks)：事件、输入输出、`stop_hook_active`、trust、输出限制。
- [Build Codex plugins](https://developers.openai.com/codex/plugins/build)：`.codex-plugin/plugin.json`、hooks 路径、legacy marketplace 兼容和 `PLUGIN_ROOT`。
- [Codex environment variables](https://developers.openai.com/codex/config-reference#environment-variables)：`CODEX_HOME` 隔离语义。
