---
status: completed
date: 2026-07-10
---

# Hook 菜单注入与 flow 硬闸闭环 Implementation Plan

> **For agentic workers:** REQUIRED: Use `superpowers:subagent-driven-development` (if explicitly authorized) or `superpowers:executing-plans` to implement this plan. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 在 Claude Code 插件中补齐场景菜单注入，并阻止标准 `flow next` 越过尚未通过的 `enforce:hook` script 节点。

**Architecture:** AI/调用方仍负责选择场景；hook 只注入 topology 菜单。`run-node <id> --on <instance>` 成功后把一次通过凭据写到当前 flow 节点；`attention --json` 先于 menu/nudge 暴露 gate 状态；`PreToolUse(Bash)` 仅对 `flow next` 且 gate 未通过的调用返回 deny。CLI 不可用或 hook 不可用时明确退化为软披露，不阻断其他工具。

**Tech Stack:** Node.js ESM、Claude Code command hooks、现有自研测试 harness、YAML topology。

**Truth sources:**

- `docs/design/2026-07-08-skill-ai-cli-topology-boundary.md`
- `docs/design/2026-07-06-kb-node-engine.md` §3、§5、§8
- Claude Code Hooks Reference（2026-07-10 校准）：`SessionStart`/`UserPromptSubmit` 使用 `additionalContext`；`PreToolUse` 使用 `hookSpecificOutput.permissionDecision`。

**Scope boundary:**

- 只保证标准 `x-kb flow next` / `node ...kb-cli.mjs flow next` 不越过当前 gate。
- 不拦诊断、修复、`run-node`、`flow status`、`flow abort` 或其他业务工具。
- 不引入消费者名称、路径约定或真实下游业务链。
- 本项属于 KB 自身维护，沿用既有约定不创建根 `TODO.md`；本文 `status` 是执行状态源。

---

## Chunk 1: Flow gate 凭据与 CLI 状态

### Task 1: 为当前 flow 节点记录 gate 通过凭据

**Files:**

- Modify: `cli/domain/kb-flow.mjs`
- Modify: `tests/flow.test.mjs`

- [x] **Step 1: 写失败测试**

在 `tests/flow.test.mjs` 增加两组用例：

1. `recordGatePass('main', 'health-check')` 仅在实例当前节点等于 `health-check` 时写入：

```js
assert.equal(recordGatePass('main', 'health-check'), true);
assert.equal(readState('sA', 'main').chain[0].gatePassed, true);
assert.equal(readState('sA', 'main').chain[0].gatePassedNode, 'health-check');
```

2. 节点不匹配或实例不存在时返回 `false` 且不改状态。

- [x] **Step 2: 运行测试确认 RED**

Run: `node tests/flow.test.mjs`

Expected: FAIL，原因是 `recordGatePass` 尚未导出。

- [x] **Step 3: 实现最小 flow API**

在 `cli/domain/kb-flow.mjs` 导出：

```js
export function recordGatePass(instanceName, nodeId) {
  const file = stateFile(instanceName);
  const state = readStateFile(file);
  const current = state?.chain?.[state.cursor];
  if (!current || current.node !== nodeId) return false;
  current.gatePassed = true;
  current.gatePassedNode = nodeId;
  writeStateFile(file, state);
  return true;
}
```

`amend` 生成的新节点沿用 `parseChain` 的无凭据初态；`next` 推进后凭据只随已完成节点留档，不复制到下一节点。

- [x] **Step 4: 运行测试确认 GREEN**

Run: `node tests/flow.test.mjs`

Expected: 全部通过，无 `FAIL`。

### Task 2: `run-node` 成功后写凭据，`attention` 暴露 gate 模式

**Files:**

- Modify: `cli/commands/kb-topology-run-node.mjs`
- Modify: `cli/commands/kb-topology-attention.mjs`
- Modify: `tests/cli.test.mjs`

- [x] **Step 1: 写 `run-node --on` 失败测试**

新增临时 flow 实例，当前节点为 `test-hook-gate`；topology 中该节点为：

```js
{ kind: 'script', run: 'node -e "process.exit(0)"', gate: true, enforce: 'hook' }
```

调用 `runNodeCli(['test-hook-gate', '--on', 'main'], { topologyPath, cwd })`，断言当前节点出现 `gatePassed:true`。另测脚本失败时不写凭据。

- [x] **Step 2: 运行测试确认 RED**

Run: `node tests/cli.test.mjs`

Expected: FAIL，当前 `run-node` 忽略 `--on`。

- [x] **Step 3: 实现 `--on` 与凭据写入**

`runNodeCli` 解析 `--on`；仅当 `gate:true`、`enforce:'hook'` 且脚本退出码为 0 时调用 `recordGatePass(instance, nodeId)`。缺 `--on` 或当前节点不匹配时保持脚本结果，但输出明确降级警告：

```text
⚠ gate 已通过，但未写入 flow 凭据；enforce:hook 未形成闭环
```

- [x] **Step 4: 写 `attention mode=gate` 失败测试**

构造当前 flow 节点为未通过的 hook gate，调用：

```js
runAttentionCli([], { wantJson: true, topologyPath });
```

断言 JSON：

```json
{"mode":"gate","instance":"main","node":"test-hook-gate","passed":false}
```

写入凭据后再次调用，断言不再返回 `mode:"gate"`。

- [x] **Step 5: 实现 gate 优先级**

`runAttentionCli` 加载 topology 后，按 `gate > nudge > menu` 排序：扫描本会话实例的 current 节点；命中 `gate:true + enforce:'hook' + gatePassed!==true` 时返回 gate JSON/人类文案。不得在 CLI 内替 AI 选择场景。

- [x] **Step 6: 运行专项测试确认 GREEN**

Run: `node tests/flow.test.mjs && node tests/cli.test.mjs`

Expected: 两组全绿。

---

## Chunk 2: Claude hook 事件接线

### Task 3: 抽出可测试的 hook 事件纯逻辑

**Files:**

- Create: `extension/claude/kb-hook-events.mjs`
- Create: `tests/hook-events.test.mjs`
- Modify: `package.json`

- [x] **Step 1: 写纯逻辑失败测试**

覆盖：

- `isFlowNextCommand` 命中 `x-kb flow next` 与 `node ...kb-cli.mjs flow next`，不命中 `flow status`、普通命令和参数文本里的假阳性。
- `buildContextOutput('SessionStart', menu)` 与 `buildContextOutput('UserPromptSubmit', menu)` 返回对应 `hookEventName + additionalContext`。
- `buildPreToolDecision(payload, {mode:'gate'})` 对 Bash flow-next 返回 `permissionDecision:'deny'`；其他工具/命令返回 `null`。

- [x] **Step 2: 运行测试确认 RED**

Run: `node tests/hook-events.test.mjs`

Expected: FAIL，模块不存在。

- [x] **Step 3: 实现纯函数模块**

导出：

```js
export function isFlowNextCommand(command) { /* 仅识别命令位置的标准 CLI 形态 */ }
export function renderScenarioMenu(menu) { /* 陈述句 + id/signal；≤9000 chars */ }
export function buildContextOutput(eventName, menu) { /* hookSpecificOutput.additionalContext */ }
export function buildPreToolDecision(payload, attention) { /* gate + Bash + flow next 才 deny */ }
```

deny 输出使用当前官方结构：

```json
{
  "hookSpecificOutput": {
    "hookEventName": "PreToolUse",
    "permissionDecision": "deny",
    "permissionDecisionReason": "当前 flow 节点 <id> 是未通过的硬闸；先运行 run-node <id> --on <instance>。"
  }
}
```

- [x] **Step 4: 将测试纳入总闸**

在 `package.json` 增加 `test:hook-events`，并插入 `pnpm run check` 聚合链。

- [x] **Step 5: 运行测试确认 GREEN**

Run: `pnpm run test:hook-events`

Expected: 全部通过。

### Task 4: 接线 SessionStart / UserPromptSubmit / PreToolUse

**Files:**

- Modify: `extension/claude/kb-debt-hook.mjs`
- Modify: `extension/claude/hooks/hooks.json`
- Modify: `tests/debt-hook.test.mjs`

- [x] **Step 1: 写进程级失败测试**

给 hook adapter 增加 `KB_CLI_PATH` 测试 seam，使用临时 fake CLI：

- `scenarios --json` 返回两条菜单；SessionStart/UserPromptSubmit stdout 可解析且包含菜单。
- `attention --json` 返回 gate；PreToolUse 的 Bash flow-next 输出 deny。
- attention 返回 menu、CLI 缺失或坏 JSON时静默允许。
- 原 Stop 债与催办测试保持不变。

- [x] **Step 2: 运行测试确认 RED**

Run: `node tests/debt-hook.test.mjs`

Expected: 新事件用例失败，原 Stop 用例仍绿。

- [x] **Step 3: 将 adapter 改成按事件分发**

读取一次 stdin 后按 `payload.hook_event_name` 分派：

- `Stop`：调用现有债逻辑，行为不变。
- `SessionStart` / `UserPromptSubmit`：运行 `scenarios --json`，构造 `additionalContext`；CLI 不可用时无输出、exit 0。
- `PreToolUse`：仅 Bash flow-next 时运行 `attention --json`；mode=gate 输出 deny，其余无输出、exit 0。

CLI 定位顺序：`KB_CLI_PATH` → `<cwd>/cli/kb-cli.mjs` → 当前 PATH 的 `x-kb`。所有 spawn 设置超时并吞异常。

- [x] **Step 4: 注册三个事件**

`hooks.json` 保留 Stop，并新增：

```json
"SessionStart": [{ "hooks": [{ "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}/claude/kb-debt-hook.mjs\"", "timeout": 10 }] }],
"UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}/claude/kb-debt-hook.mjs\"", "timeout": 10 }] }],
"PreToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}/claude/kb-debt-hook.mjs\"", "timeout": 10 }] }]
```

- [x] **Step 5: 运行进程级测试确认 GREEN**

Run: `node tests/debt-hook.test.mjs`

Expected: 原 Stop 与新三事件测试全绿。

---

## Chunk 3: 文档与总验收

### Task 5: 同步文档并执行全量验证

**Files:**

- Modify: `extension/README.md`
- Modify: `docs/design/2026-07-06-kb-node-engine.md`
- Modify: `docs/plans/2026-07-10-kb-hook-gate-closure.md`

- [x] **Step 1: 更新插件文档**

记录三个新 hook、硬闸只阻止标准 flow-next、CLI 缺失降级、`run-node --on` 用法；删除“只挂 Stop”的旧断言。

- [x] **Step 2: 运行结构与专项验证**

Run:

```powershell
node -e "JSON.parse(require('fs').readFileSync('extension/claude/hooks/hooks.json','utf8')); console.log('hooks json ok')"
pnpm run test:hook-events
pnpm run test:debt-hook
pnpm run test:flow
pnpm run test:cli
```

Expected: JSON 可解析；所有专项测试 0 failed。

- [x] **Step 3: 运行仓库总闸**

Run: `pnpm run check`

Expected: exit 0；允许既有的两个历史计划缺 `status` 警告，不新增 warning/error。

- [x] **Step 4: 做宿主无关扫描**

Run: `git diff --check`，并检查新增内容不含任何消费者项目名、消费者目录约定或专属外部锚点。

- [x] **Step 5: 更新 Evidence 与状态**

将本文 `status` 改为 `completed`，勾选步骤并记录实际测试计数、未验证项（真实 Claude Code 交互走查）与剩余风险。

## Kill conditions

- 必须拦截所有 Bash/工具才能成立 → 停止；这会造成不可恢复死锁并越出本期语义。
- 需要把消费者 topology 或真实业务链提交到 x-kb → 停止；配置留在消费者仓库。
- 无法用确定性凭据区分“gate 成功”与“仅运行过” → 停止，不用 mtime 或自然语言猜测。

## Evidence

- `hooks.json` 可解析；新增四事件注册测试通过。
- `node --check`：hook 纯逻辑、Claude adapter、attention、run-node、flow 模块均通过。
- `pnpm run check`：topology 18/18、CLI 51/51、paths 3/3、flow 21/21、debt 10/10、hook-events 3/3、debt-hook 7/7、debt-pi 5/5。
- TDD 记录：凭据 API、run-node/attention、hook 纯逻辑、进程事件接线、hooks 注册、会话键传递和多实例误拦均先观察到预期 RED，再实现 GREEN。
- 真实宿主：Claude Code `2.1.206` 使用 `claude -p --plugin-dir ./extension --output-format stream-json --include-hook-events` 验证通过；SessionStart/UserPromptSubmit 均返回候选菜单，未通过的 `health-check` gate 拒绝 `flow next`，`run-node --on live-gate` 记录凭据后成功推进到 `kb-plan`。
- 安装态走查：使用独立临时本地 marketplace 将插件安装到当前项目，不带 `--plugin-dir` 运行 `claude -p`；SessionStart/UserPromptSubmit、未通过 gate 的 deny、凭据记录与通过后推进全部通过。随后删除 marketplace 源目录做严格缓存测试，init 插件列表中不再出现该插件，证明本地目录 marketplace 运行时依赖源目录，不能作为 cache 独立加载证据。远端/打包 marketplace 缓存验证待分支可获取后补；临时插件、marketplace、live topology 与 flow 状态均已清理。
- 既有 warning：`2026-06-19-kb-memory.md`、`2026-06-23-n1-doc-code-reconciliation.md` 缺 `status` frontmatter；本次未扩大范围处理。
