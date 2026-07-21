# Claude Code 注入回放 harness：menu / nudge / flowGate 三格

> 日期 2026-07-21。分支 `test/claude-injection-e2e`。目标：给 TODO「P-CC 的 `menu`/`nudge`/`flowGate` 三格在真 CC 宿主被真实触发一次」一条可复现的验证路径。
> 产物：`integration-tests/claude-injection.token.ittest.mjs`（入口 `pnpm run ittest:token:claude-injection`）。

## 为什么「不好测」，以及破法

三格各需一个**特定运行时状态**才 fire，不像 bootstrap/staleness 挂 `SessionStart`/`Stop` 会无条件触发——所以 `--resume` 回放旧 transcript 复现不出。破法两点：

1. **hook 挂在宿主事件上、不看模型是否聪明** → 确定性地把触发所需状态摆出来，不守株待兔。
2. **用与 CC transcript schema 无关的观测通道**（避开未文档化的 transcript 结构）：
   - `nudge` → 读 `<KB_DEBT_DIR>/inject.log` 的 `nudge` 行（`logInjection` 写，格式确定）。
   - `menu` → 注入的场景 label 埋 secret，读 `claude -p --output-format json` 的 `.result` 是否回显。
   - `flowGate` → deny 生效的确定性证据 = flow 实例**未推进**（`attention` 仍 `gate`/未过）。

## 结构（对位 `codex-hooks.token.ittest.mjs`）

同文件两层：**确定性子测**（无前置、always 跑）证「注入逻辑」；**live 子测**（门控）证「CC 管道」。逻辑与管道分离，使绝大部分正确性无需 token 即可回归。

## 已验证（确定性，`node --test` = 7/7 绿）

| 子测 | 证了什么 |
| --- | --- |
| `parseInjectLog ×2` | nudge/staleness 审计行解析（含 `sinceSync=NaN` 不丢行） |
| fixture validate + 投影 | fixture 拓扑 `validate ok`，`injection-policy --adapter claude` 投影 `menu/nudge/flowGate/bootstrap` 全 `emit` |
| core-fail shim | `skills get core` 非零退出、其余透传真 CLI |
| **menu 逻辑** | 真 fixture `scenarios` 喂真 `buildContextOutput({core:null,…})` → `kind="menu"` 且正文含场景 label 里的 secret |
| **flowGate 逻辑** | 真 `flow start` → 真 `attention`（`gate`/未过）→ 真 `buildPreToolDecision` 返 `deny` + `run-node inj-gate --on gate-case` |
| **nudge 逻辑** | **直喂真 `kb-debt-hook.mjs` 的 spawn 路径** 3+1 次：前 2 个 Stop 不发、第 3 个恰好一次 nudge（`staleTicks` 0→1→2 严格相等）、第 4 个不重复；且 `parseInjectLog` 读的正是真 hook 写的（闭环） |

即三格的**注入判定逻辑**已全部用真 adapter 代码坐实，只差「CC 真的调 hook 并把注入送进模型」这一层管道。

## 未验证（live，需真 CC 宿主 + 授权 + token）

三条 `live · *` 子测已写就但**尚未在真 CC 执行**（本环境无 CC 授权/token）。correct-by-construction，依据已确认事实：`--output-format json` 的 `.result` = 最终文本、`--plugin-dir` 加载插件 hooks、`--resume` 累积 Stop、`payload.session_id` 决定 flow 桶。首跑可能撞两个未知：

1. **`--plugin-dir` 的 hook 是否需信任放行**（headless 下是否免 `/hooks` 交互信任）。
2. **`--resume` 是否稳定复用同一 `session_id`**（nudge/flowGate 的 flow 桶对齐依赖它）。

二者一旦成立，断言即生效；跑通前不得把 live 块当已验证证据。

## 复现命令

```bash
# 确定性（无 token，always 应绿）
pnpm run ittest:token:claude-injection

# live（真调模型）
export ANTHROPIC_API_KEY=sk-ant-...
export CLAUDE_INJECTION_E2E=1
pnpm run ittest:token:claude-injection   # 三条 live 子测转为实跑
```

## 机制发现（读码 + 探针实证，归档避免重挖）

- **无 `cli.hook.injection` 块 → claude 投影全 `off`**（`bootstrap/menu/flowGate:off`、`staleness/nudge:shadow`），三格根本不 fire。故 fixture **必须带 injection 块**把三格钉 `emit`，不能靠「无块回落 emit」（那是错的）。对应 TODO「注入配置缺失=全 kind off」条。
- **claude 顶层 events 已是 `Stop`/`PreToolUse` 形**，但 `nudge`/`flowGate` 仍须带 `when:{host:pi}` override（`agent_settled`/`tool_call`），否则跨-host 校验红。
- **flow 桶对齐**：Stop 路径的 `readFlowInstances` 与 PreToolUse 的 `attention` 都按 `payload.session_id`（CC 原生）定桶，而 `flow start` 按 `KB_FLOW_SESSION`。live 里必须先拿 `session_id`、再以它作 `KB_FLOW_SESSION` 播种 flow、再 `--resume`。
- **stallTicks=2 → 第 3 个 Stop 才 fire**：`evaluateFlowStall` 的 `staleTicks` 首见=0、每同 mtime +1、`=== stallTicks` 才触发且只触发一次。
