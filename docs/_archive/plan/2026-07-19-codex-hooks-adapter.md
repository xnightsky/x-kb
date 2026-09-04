---
status: completed
date: 2026-07-19
type: plan
title: Codex Hooks 原生适配实施计划
---

# Codex Hooks 原生适配 Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在现有多宿主 `extension/` 中加入可安装、可刷新、可卸载、可验证的 Codex 原生 hooks adapter，并在安装前后明确提示用户审查和信任 hooks。

**Architecture:** 保留 `extension/` 共根包结构，用 `.codex-plugin/plugin.json` 与 `codex/hooks/hooks.json` 声明 Codex plugin；薄 wrapper 把 Codex 三类事件委托给既有 Claude adapter，仅转换 Stop 输出、启用 Codex 路由债策略并隔离债务状态。安装器继续只做确定性编排，Codex 的用户级 scope、信任边界和 dev 隔离流程通过显式步骤与提示表达。

**Tech Stack:** Node.js ESM、Codex CLI plugin/hooks、`node:test`/现有微型测试 harness、PowerShell、pnpm。

对应设计：[`docs/design/2026-07-19-codex-hooks-adapter.md`](../design/2026-07-19-codex-hooks-adapter.md)

---

## 全局执行约束

- 在 linked worktree `D:\workspace\project\x-kb\.worktrees\codex-hooks`、分支 `feat/codex-hooks` 中执行。
- `.tmp` 与 `node_modules` 已是指向主 checkout 的 Junction；保留，不覆盖、不修复。
- 不修改历史设计 `docs/design/2026-07-14-cli-host-setup-guides.md`，不顺带修复 Windows `HOME` 基线。
- 不在仓库写任何下游消费者专属项目名、目录、规则名或外部锚点。
- 所有可执行行为先写失败测试，再写最小实现；每个任务完成后单独提交。
- 修改 `bin/setup-extension.mjs` 的 JSDoc 时遵循 `code-documentation`：同步参数/返回类型，不新增 `@example`。
- `.codex-plugin/plugin.json` 的 `hooks` 字段以 2026-07-19 同日 Codex manual 与本机 Codex CLI 为真相源。`plugin-creator` 自带规范样例也列出该字段，但其正文/validator 的“hooks 不支持”备注已漂移；本任务不用该旧 validator 判定 manifest，而以隔离 `CODEX_HOME` 的 `codex plugin add` 为权威验收。
- Codex token 真机回放不进入 `pnpm run check`；缺认证、配额或人工 `/hooks` 信任证据时必须报告 skip，不能包装成通过。

## 文件职责地图

| 文件 | 动作 | 单一职责 |
|---|---|---|
| `extension/codex/kb-codex-events.mjs` | 新增 | 纯函数解析事件、判断是否委托、转换 delegate stdout |
| `extension/codex/kb-codex-hook.mjs` | 新增 | stdin/子进程/环境/超时边界，恒零退出 |
| `extension/codex/hooks/hooks.json` | 新增 | 注册 SessionStart、PreToolUse(Bash)、Stop |
| `extension/.codex-plugin/plugin.json` | 新增 | Codex plugin 元数据与 hooks 路径 |
| `tests/codex-hook-events.test.mjs` | 新增 | 纯协议矩阵 |
| `tests/codex-hook.test.mjs` | 新增 | wrapper 进程、状态隔离、manifest 确定性测试 |
| `bin/setup-extension.mjs` | 修改 | Codex 探测、安装/刷新/卸载/dev/broadcast 与双提示 |
| `tests/setup-extension.test.mjs` | 修改 | 安装器 Codex 纯逻辑与 dry-run 回归 |
| `extension/package.json` | 修改 | 将 `codex`、`.codex-plugin` 纳入包文件 |
| `extension/.claude-plugin/marketplace.json` | 修改 | 描述改为宿主中性；source 仍为 `./` |
| `package.json` | 修改 | 新测试脚本与聚合 check |
| `integration-tests/codex-plugin.ittest.mjs` | 新增 | 隔离 `CODEX_HOME` 的无 token add/list/cache/remove |
| `integration-tests/codex-hooks.token.ittest.mjs` | 新增 | 已安装、已信任 plugin 的真实三事件回放 |
| `extension/README.md` | 修改 | 四宿主结构、Codex 安装与运行时差异 |
| `docs/guide/cli/setup.md` | 修改 | Codex 从 CLI-only 迁移为原生 adapter |
| `docs/guide/cli/setup/codex.md` | 新增 | Codex 安装、信任、验证、刷新、卸载、排障 |
| `docs/guide/cli/setup/cli-only.md` | 修改 | 删除 Codex 专属提示词，仅保留其他宿主 |
| `docs/guide/cli/extension-dev.md` | 修改 | 隔离 `CODEX_HOME` 的开发/刷新 loop |
| `README.md` | 修改 | 宿主清单、目录树与测试入口 |

## Chunk 1: Codex 运行时协议与 Plugin

### Task 1: 用纯函数锁定事件转换协议

**Files:**
- Create: `tests/codex-hook-events.test.mjs`
- Create: `extension/codex/kb-codex-events.mjs`
- Modify: `package.json:25-29`

- [ ] **Step 1: 写 `shouldDelegate` 与 `transformDelegateOutput` 的失败测试**

测试至少覆盖：

```js
assert.equal(shouldDelegate({ hook_event_name: 'SessionStart' }), true);
assert.equal(shouldDelegate({ hook_event_name: 'PreToolUse' }), true);
assert.equal(shouldDelegate({ hook_event_name: 'Stop' }), true);
assert.equal(shouldDelegate({ hook_event_name: 'Stop', stop_hook_active: true }), false);
assert.equal(shouldDelegate({ hook_event_name: 'Unknown' }), false);

assert.equal(resolveFlowSession({}), 'default');
assert.equal(resolveFlowSession({ CLAUDE_CODE_SESSION_ID: 'claude-fallback' }), 'claude-fallback');
assert.equal(resolveFlowSession({
  KB_FLOW_SESSION: 'explicit',
  CLAUDE_CODE_SESSION_ID: 'claude-fallback',
}), 'explicit');
assert.equal(resolveFlowSession({ KB_FLOW_SESSION: '', CLAUDE_CODE_SESSION_ID: 'fallback' }), 'fallback');
assert.equal(resolveFlowSession({ KB_FLOW_SESSION: ' ' }), ' ');
assert.deepEqual(
  buildDelegatePayload({ session_id: 'codex-original', hook_event_name: 'PreToolUse' }, {}),
  { session_id: 'default', hook_event_name: 'PreToolUse' },
);

assert.equal(
  transformDelegateOutput('SessionStart', sessionJson),
  sessionJson.trim(),
);
assert.equal(
  transformDelegateOutput('PreToolUse', denyJson),
  denyJson.trim(),
);
assert.deepEqual(
  JSON.parse(transformDelegateOutput('Stop', stopJson)),
  { decision: 'block', reason: '<x-kb>提醒</x-kb>' },
);
assert.equal(transformDelegateOutput('Stop', ''), '');
assert.equal(transformDelegateOutput('Stop', '{bad'), '');
assert.equal(transformDelegateOutput('Stop', '{"unexpected":true}'), '');
```

- [ ] **Step 2: 先注册脚本并确认测试因模块缺失而失败**

在 `package.json` 增加：

```json
"test:codex-events": "node tests/codex-hook-events.test.mjs"
```

Run: `pnpm run test:codex-events`

Expected: FAIL，错误指向 `extension/codex/kb-codex-events.mjs` 不存在或导出缺失。

- [ ] **Step 3: 写最小纯函数实现**

目标接口：

```js
const SUPPORTED_EVENTS = new Set(['SessionStart', 'PreToolUse', 'Stop']);

export function shouldDelegate(payload) {
  if (!payload || !SUPPORTED_EVENTS.has(payload.hook_event_name)) return false;
  return !(payload.hook_event_name === 'Stop' && payload.stop_hook_active === true);
}

export function resolveFlowSession(env = {}) {
  return env.KB_FLOW_SESSION || env.CLAUDE_CODE_SESSION_ID || 'default';
}

export function buildDelegatePayload(payload, env = {}) {
  return { ...payload, session_id: resolveFlowSession(env) };
}

export function transformDelegateOutput(eventName, stdout) {
  const text = typeof stdout === 'string' ? stdout.trim() : '';
  if (!text) return '';

  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return '';
  }

  if (eventName === 'SessionStart' || eventName === 'PreToolUse') return text;
  if (eventName !== 'Stop') return '';

  const reason = value?.hookSpecificOutput?.hookEventName === 'Stop'
    ? value.hookSpecificOutput.additionalContext
    : '';
  return typeof reason === 'string' && reason.trim()
    ? JSON.stringify({ decision: 'block', reason })
    : '';
}
```

- [ ] **Step 4: 运行纯协议测试**

Run: `pnpm run test:codex-events`

Expected: PASS，SessionStart/PreToolUse 透传、Stop 转换和防循环矩阵全部通过。

- [ ] **Step 5: 提交**

```text
git add package.json tests/codex-hook-events.test.mjs extension/codex/kb-codex-events.mjs
git commit -m "feat(codex-hooks): 添加事件协议转换"
```

### Task 2: 用进程测试驱动薄 wrapper

**Files:**
- Create: `tests/codex-hook.test.mjs`
- Create: `extension/codex/kb-codex-hook.mjs`
- Reference: `extension/claude/kb-debt-hook.mjs:73-78,88-164,392`

- [ ] **Step 1: 建立 wrapper 测试 harness 并写失败用例**

测试 helper 用 `spawnSync(process.execPath, [hookPath], { input, env, encoding: 'utf8' })` 启动真实 wrapper；每例断言 `status === 0`。

失败矩阵：

- 空 stdin、坏 JSON、未知事件：stdout/stderr 都为空。
- `Stop + stop_hook_active=true`：即使 delegate seam 指向“写 marker”的脚本，也不启动 delegate。
- delegate 不存在、非零退出、坏 JSON：静默放行。
- delegate stderr 默认丢弃；`KB_DEBT_DEBUG` 为任意非空值时才转发 stderr。
- `KB_CODEX_DELEGATE_TIMEOUT_MS=50` 时，挂起 delegate 被有界终止且 stdout 为空。
- 未显式设置 `KB_DEBT_STATE/KB_DEBT_DIR` 时，delegate 观察到的 `KB_DEBT_STATE` 位于 `kb-debt/codex` 下。
- 显式 `KB_DEBT_STATE` 原样保留；显式 `KB_DEBT_DIR` 下按原始 Codex session 派生单文件。
- payload 缺 `session_id` 时 debt session 依次回退 `KB_DEBT_SESSION`、`default`。
- 原始 session 中的路径穿越字符按现有白名单 sanitizer 变成 `_`；`a/b` 与 `a?b` 这类消毒碰撞有显式测试并记录共享风险。
- 两个不同 Codex `session_id` 委托到同一 flow 桶时，delegate payload 都看到同一 flow key，但 `KB_DEBT_STATE` 路径不同。
- Stop delegate 总是观察到 `KB_DEBT_EMIT=1`；SessionStart/PreToolUse 不新增、不删除也不改写调用方已有的 `KB_DEBT_EMIT`。
- `stop_hook_active=true` 在任何 payload/state 派生前短路，测试断言债务目录和文件均未创建或修改。

另用默认真实 `extension/claude/kb-debt-hook.mjs`（不是 fake delegate）覆盖规格验收：

- SessionStart：fake `KB_CLI_PATH` 同时返回 core/scenarios 时 stdout 含完整 bootstrap；core 失败但 scenarios 成功时得到 menu-only；两者都失败时留白。
- PreToolUse：最小 fake CLI/flow fixture 只在 `KB_FLOW_SESSION=default` 时返回未过闸状态；发送原始 `session_id=codex-uuid` 后仍得到 deny，证明 wrapper 映射了 flow 桶。另测显式 `KB_FLOW_SESSION` 与 `CLAUDE_CODE_SESSION_ID` 两档优先级；已过闸与无关 Bash 命令留白。
- Stop 无提醒：真实 delegate 在路由债未达阈值且没有停滞实例时 stdout 留白。
- Stop 路由债：复用 `tests/debt-hook.test.mjs` 的 sync marker/transcript fixture 推过阈值，断言输出 `{decision:'block', reason}` 且 reason 含 staleness tag。
- Stop 停滞：复用 flow state mtime fixture 连续检查至 stall 阈值，断言只提醒一次。
- continuation：记录 Stop 前后债务 state/tick，发送 `stop_hook_active=true` 后断言文件内容逐字节不变、stdout 为空。

- [ ] **Step 2: 运行测试确认红灯**

Run: `node tests/codex-hook.test.mjs`

Expected: FAIL，wrapper 文件不存在。

- [ ] **Step 3: 写 wrapper 最小实现**

实现结构：

```js
#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDelegatePayload,
  shouldDelegate,
  transformDelegateOutput,
} from './kb-codex-events.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const delegate = process.env.KB_CODEX_DELEGATE_PATH
  || resolve(here, '..', 'claude', 'kb-debt-hook.mjs');
const timeout = Number(process.env.KB_CODEX_DELEGATE_TIMEOUT_MS) || 18_000;

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function main() {
  try {
    const raw = await readStdin();
    let payload;
    try { payload = JSON.parse(raw); } catch { return; }
    if (!shouldDelegate(payload)) return;

    const env = { ...process.env };
    const debtSession = payload.session_id || env.KB_DEBT_SESSION || 'default';
    if (!env.KB_DEBT_STATE) {
      const debtDir = env.KB_DEBT_DIR || join(tmpdir(), 'kb-debt', 'codex');
      env.KB_DEBT_STATE = join(debtDir, `${sanitize(debtSession)}.json`);
    }
    if (payload.hook_event_name === 'Stop') env.KB_DEBT_EMIT = '1';
    const delegatePayload = buildDelegatePayload(payload, env);

    const child = spawnSync(process.execPath, [delegate], {
      input: JSON.stringify(delegatePayload),
      encoding: 'utf8',
      timeout,
      env,
      windowsHide: true,
    });
    if (process.env.KB_DEBT_DEBUG && child.stderr) {
      process.stderr.write(child.stderr);
    }
    if (child.error || child.status !== 0) return;
    const output = transformDelegateOutput(payload.hook_event_name, child.stdout);
    if (output) process.stdout.write(output);
  } catch {
    // Hook 是辅助 guardrail；所有 wrapper 故障均静默放行。
  }
}

function sanitize(value) {
  return String(value).replace(/[^a-zA-Z0-9_.-]/g, '_') || 'default';
}

await main();
```

实现时保持文件聚焦；不要把 Claude adapter 的债务算法复制进来。

- [ ] **Step 4: 运行 wrapper 边界测试**

Run: `node tests/codex-hook.test.mjs`

Expected: PASS，错误降级、状态隔离、Stop 策略与超时均通过。

- [ ] **Step 5: 提交**

```text
git add tests/codex-hook.test.mjs extension/codex/kb-codex-hook.mjs
git commit -m "feat(codex-hooks): 添加薄进程适配器"
```

### Task 3: 注册 Codex plugin 与三类 hooks

**Files:**
- Create: `extension/.codex-plugin/plugin.json`
- Create: `extension/codex/hooks/hooks.json`
- Modify: `extension/package.json`
- Modify: `extension/.claude-plugin/marketplace.json`
- Modify: `tests/codex-hook.test.mjs`

- [ ] **Step 1: 先写 manifest 失败测试**

断言：

```js
const codexPlugin = JSON.parse(readFileSync(codexPluginPath, 'utf8'));
const claudePlugin = JSON.parse(readFileSync(claudePluginPath, 'utf8'));
assert.equal(codexPlugin.name, claudePlugin.name);
assert.equal(codexPlugin.version, claudePlugin.version);
assert.equal(codexPlugin.hooks, './codex/hooks/hooks.json');

const hooks = JSON.parse(readFileSync(codexHooksPath, 'utf8')).hooks;
assert.deepEqual(Object.keys(hooks).sort(), ['PreToolUse', 'SessionStart', 'Stop']);
assert.equal(hooks.PreToolUse[0].matcher, 'Bash');
for (const group of Object.values(hooks)) {
  assert.equal(group[0].hooks[0].type, 'command');
  assert.equal(group[0].hooks[0].timeout, 20);
  assert.match(group[0].hooks[0].command, /\$\{PLUGIN_ROOT\}\/codex\/kb-codex-hook\.mjs/);
}
```

同时断言 `extension/package.json.files` 包含 `codex` 与 `.codex-plugin`，marketplace `source` 仍为 `./` 且描述不再限定 Claude Code。

- [ ] **Step 2: 确认 manifest 测试红灯**

Run: `node tests/codex-hook.test.mjs`

Expected: FAIL，缺少 `.codex-plugin/plugin.json` 或 Codex hooks manifest。

- [ ] **Step 3: 添加 manifest 与打包清单**

`extension/.codex-plugin/plugin.json`：

```json
{
  "name": "kb",
  "version": "0.4.2",
  "description": "x-kb 的 Codex 插件：候选场景注入、标准 flow-next hook gate 与 Stop 路由债/停滞提醒。",
  "author": { "name": "x-kb" },
  "hooks": "./codex/hooks/hooks.json"
}
```

`extension/codex/hooks/hooks.json` 使用完整 command hook schema：

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"${PLUGIN_ROOT}/codex/kb-codex-hook.mjs\"",
            "timeout": 20
          }
        ]
      }
    ],
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "node \"${PLUGIN_ROOT}/codex/kb-codex-hook.mjs\"",
            "timeout": 20
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"${PLUGIN_ROOT}/codex/kb-codex-hook.mjs\"",
            "timeout": 20
          }
        ]
      }
    ]
  }
}
```

三项 `type` 固定为 `command`，timeout 固定为 20；PreToolUse matcher 固定为 `Bash`。

- [ ] **Step 4: 运行 runtime 与既有 Claude 回归**

Run:

```text
pnpm run test:codex-events
node tests/codex-hook.test.mjs
pnpm run test:hook-events
pnpm run test:debt-hook
```

Expected: 全部 PASS；Claude manifest/事件行为不变。

- [ ] **Step 5: 提交**

```text
git add extension/.codex-plugin extension/codex/hooks extension/package.json extension/.claude-plugin/marketplace.json tests/codex-hook.test.mjs
git commit -m "feat(codex-hooks): 注册 Codex 插件与 hooks"
```

## Chunk 2: 安装器与用户提示

### Task 4: 用纯逻辑测试驱动 Codex 安装步骤

**Files:**
- Modify: `tests/setup-extension.test.mjs:20-40,94-159,397-426,559-561`
- Modify: `bin/setup-extension.mjs:32-63,83-145,298-312,360-434,468-475,640-665,740-769`

- [ ] **Step 1: 写 host/参数/dev 的失败测试**

新增断言：

```js
assert.equal(parseArgs(['--host', 'codex']).host, 'codex');
assert.match(parseArgs(['--host', 'bogus']).error, /codex/);

assert.deepEqual(
  hostSteps('codex', '/opt/x-kb', '/work/target', 'project', false)
    .filter((step) => step.cmd)
    .map((step) => step.cmd.args),
  [
    ['plugin', 'marketplace', 'add', join('/opt/x-kb', 'extension')],
    ['plugin', 'add', 'kb@x-kb'],
  ],
);
{
  const [marketplace, install] = hostSteps('codex', '/opt/x-kb', '/work/target')
    .filter((step) => step.cmd);
  assert.equal(marketplace.allowFail, true);
  assert.notEqual(install.allowFail, true);
}

assert.deepEqual(
  hostSteps('codex', '/opt/x-kb', '/work/target', 'user', true)
    .filter((step) => step.cmd)
    .map((step) => step.cmd.args),
  [
    ['plugin', 'remove', 'kb@x-kb'],
    ['plugin', 'add', 'kb@x-kb'],
  ],
);
{
  const [remove, install] = hostSteps('codex', '/opt/x-kb', '/work/target', 'user', true)
    .filter((step) => step.cmd);
  assert.notEqual(remove.allowFail, true);
  assert.notEqual(install.allowFail, true);
}
assert.deepEqual(
  hostUninstallSteps('codex', '/opt/x-kb', '/work/target')
    .find((step) => step.cmd).cmd.args,
  ['plugin', 'remove', 'kb@x-kb'],
);
assert.equal(
  hostUninstallSteps('codex', '/opt/x-kb', '/work/target')
    .find((step) => step.cmd).allowFail,
  undefined,
);
```

所有 Codex 命令都断言不含 `--scope`。`hostSteps('codex')` 与 `hostUninstallSteps('codex')` 的第一项都断言为同一个 warning note，内容是设计规定的两行安装范围/信任提示。为 `codexDevSteps(xkbHome)` 写测试，要求只产生说明/待运行命令，不触碰真实 `CODEX_HOME`，并包含“先创建隔离 CODEX_HOME”“marketplace add”“plugin add”“/hooks”。

`codexDevSteps` 的输出还要逐字断言：

- `CODEX_HOME 必须预先存在`。
- marketplace add、plugin add、登录和启动命令都明确使用同一个 `<隔离-CODEX_HOME>`。
- 缺认证时在该 home 中运行 `codex login`。
- `不得复制真实 auth.json`。

另做 platform-aware fake PATH 测试：只把 fake `codex` 放入 PATH；先断言 `detectHosts('all')` 返回 `{host:'codex', present:true}`，再运行 `--dry-run --host all`，断言输出包含 `codex✓`、两行用户级/信任提示和 Codex normal 安装命令。

- [ ] **Step 2: 运行安装器测试确认红灯**

Run: `pnpm run test:setup-extension`

Expected: FAIL，`codex` 尚未被接受或 `hostSteps` 报未知宿主。

- [ ] **Step 3: 添加最小安装步骤与同步 JSDoc**

修改点：

- `KNOWN_HOSTS = ['claude', 'pi', 'kimi', 'codex']`。
- HELP 的 host 合法值加入 `codex`；scope/dev 说明明确 Codex 用户级与隔离 home。
- 新增 `codexWriteWarningStep()`，其 note 固定包含设计规定的两行提示。
- `hostSteps('codex')` 实现 normal 与 refresh，并把 warning 作为第一步。
- `hostUninstallSteps('codex')` 同样先返回 warning，再返回必须成功的 remove。
- normal 的 marketplace add 是 `allowFail:true`；refresh 与 uninstall 的 remove、plugin add 都不允许失败。Codex CLI 对“插件已不存在”的 remove 原生返回成功，未知非零必须视为真实故障。
- 新增并导出 `codexDevSteps(xkbHome)`；`buildPlan` 在 `dev && host==='codex'` 时追加这些打印步骤。所有示例命令共享一个 `<隔离-CODEX_HOME>`，明确 home 需预创建、缺认证时在该 home 登录且不复制真实 `auth.json`。
- 所有受影响的 `@param` host union 同步加入 `codex`，不新增 `@example`。

- [ ] **Step 4: 运行纯逻辑测试确认绿灯**

Run: `pnpm run test:setup-extension`

Expected: 新增 host/refresh/uninstall/dev 测试通过，既有 Claude/Pi/Kimi 测试不回退。

- [ ] **Step 5: 提交**

```text
git add bin/setup-extension.mjs tests/setup-extension.test.mjs
git commit -m "feat(setup-extension): 编排 Codex 插件生命周期"
```

### Task 5: 锁定安装前后提示与 broadcast 一次性语义

**Files:**
- Modify: `tests/setup-extension.test.mjs:426-505`
- Modify: `bin/setup-extension.mjs:790-900,919-1006`

- [ ] **Step 1: 写 dry-run、常规安装与 broadcast 失败测试**

用 dry-run 端到端断言精确提示：

```text
⚠ Codex plugin 当前为用户级安装；--scope 对 codex 不生效。
⚠ Codex 不会自动信任新安装或已变更的 hooks。安装后请在 Codex 中运行 /hooks，审查并信任 kb hooks。
```

并断言：

- `--dry-run --host codex --scope project` 和 `--scope user` 都出现两行安装前提示。
- 输出的 Codex 命令都不含 `--scope`。
- fake Codex executable 会写调用 marker；dry-run 后 marker 不存在，证明没有启动任何 Codex 子进程。
- normal、refresh、普通 uninstall 与 broadcast uninstall 的计划/输出都断言两行 warning 早于 marketplace add/remove/plugin add，证明任一路径都先提示再做 Codex 写操作。
- dry-run 不出现“Codex plugin 已安装”。
- 非 dry-run 的成功路径出现：

```text
✓ Codex plugin 已安装。下一步：在 Codex 中运行 /hooks，审查并信任 kb hooks；随后新开线程验证 SessionStart bootstrap。
```

- fake Codex 对 marketplace add 返回允许失败、对 plugin add 返回非零时，安装器退出失败且不得打印“Codex plugin 已安装”。
- `--broadcast` 只在主 checkout 计划一次 Codex add/remove，不在每个 worktree 重复。
- `--broadcast` 的每个 worktree 仍分别出现 topology/validate 步骤；过滤用户级 Codex 不得减少 per-worktree topology 数。
- 普通 `--host codex --uninstall` 与 `--uninstall --broadcast` 都只执行各自应有的一次 Codex remove，并精确输出：

```text
✓ Codex plugin 已卸载。已加载的 hooks 将在新开线程或重新加载 Codex 后消失。
```

测试不得调用真实 Codex；通过 fake executable/PATH 或导出的纯辅助函数观察命令。

- [ ] **Step 2: 确认提示/broadcast 测试红灯**

Run: `pnpm run test:setup-extension`

Expected: FAIL，缺少 Codex 双提示或 broadcast 仍重复。

- [ ] **Step 3: 写最小提示与 broadcast 实现**

实现约束：

- 安装前两行由 `codexWriteWarningStep()` 统一生成，并由 `hostSteps('codex')`、`hostUninstallSteps('codex')` 置于各自第一项；normal、refresh、普通 uninstall 与 broadcast uninstall 因而共享且不会绕过。
- 安装后提示只在 `executePlan` 成功、非 dry-run、非 dev、Codex present 时打印。
- `runBroadcast` 的非主 worktree host 过滤同时排除 `codex`；主 checkout 成功后只打印一次安装后提示。
- `runUninstallBroadcast` 增加 `wantCodex`，在主 checkout 语义区执行一次 `hostUninstallSteps('codex', ...)`。
- 普通 uninstall 成功分支和 broadcast uninstall 成功分支都在 Codex remove 成功后打印同一条精确卸载提示；dry-run 与失败分支不打印。
- normal 与 broadcast 的失败分支都在成功提示之前返回/退出；plugin add 失败不得落入成功文案。
- 总结行从“claude/pi/kimi 固定文案”改为包含 Codex 用户级一次性语义，但不做跨模块重构。

- [ ] **Step 4: 运行安装器完整回归**

Run: `pnpm run test:setup-extension`

Expected: PASS；安装前提示在 dry-run 可见，安装成功提示不在 dry-run 冒充成功。

- [ ] **Step 5: 提交**

```text
git add bin/setup-extension.mjs tests/setup-extension.test.mjs
git commit -m "feat(setup-extension): 增加 Codex 安装信任提示"
```

## Chunk 3: 真机闭环、文档与总验收

### Task 6: 接入聚合测试并验证隔离 Codex CLI 安装

**Files:**
- Modify: `package.json:9-51`
- Create: `integration-tests/codex-plugin.ittest.mjs`

- [ ] **Step 1: 将确定性 Codex 测试纳入 check**

在 `package.json` 增加：

```json
"test:codex-events": "node tests/codex-hook-events.test.mjs",
"test:codex-hook": "node tests/codex-hook.test.mjs",
"ittest:codex-plugin": "node --test integration-tests/codex-plugin.ittest.mjs"
```

把 `test:codex-events`、`test:codex-hook` 放到 `test:debt-hook` 之后；`ittest:codex-plugin` 不放入 `check`，因为它依赖本机真实 Codex CLI。

- [ ] **Step 2: 写无 token 真 CLI 测试**

测试必须：

1. `mkdtempSync(join(tmpdir(), 'x-kb-codex-plugin-'))` 后显式创建 `CODEX_HOME`。
2. 所有 Codex 子进程只传入该 `CODEX_HOME`；记录真实 home 关键文件的测试前后状态，不写真实 home。
3. 依次运行：

```text
codex plugin marketplace add <absolute-worktree>/extension
codex plugin add kb@x-kb
codex plugin list
codex plugin remove kb@x-kb
```

4. add 后在隔离 home 中找到 plugin cache，断言包含 `.codex-plugin/plugin.json`、`codex/hooks/hooks.json`、`codex/kb-codex-hook.mjs`、`claude/kb-debt-hook.mjs`、`core/`。
5. `codex plugin marketplace list` 或 marketplace add 的结构化输出明确包含 marketplace 名 `x-kb`。
6. `codex plugin list` 包含 `kb@x-kb`；remove 后不再标为 installed。
7. `finally` 只删除自己创建的临时目录。

若 `codex --version` 不可运行，测试用明确 skip；若 CLI 存在而 manifest/schema 安装失败，则必须 FAIL。

- [ ] **Step 3: 先运行真实 CLI 测试并观察任何 schema 失败**

Run: `pnpm run ittest:codex-plugin`

Expected: PASS；若 `hooks` 字段被实际 CLI 拒绝，立即停止实现并回到设计冲突，而不是删除 hooks 规避。

- [ ] **Step 4: 运行新增聚合片段**

Run:

```text
pnpm run test:codex-events
pnpm run test:codex-hook
pnpm run test:setup-extension
```

Expected: 全部 PASS。

- [ ] **Step 5: 提交**

```text
git add package.json integration-tests/codex-plugin.ittest.mjs
git commit -m "test(codex-hooks): 验证隔离插件安装闭环"
```

### Task 7: 提供已安装且已信任的 token 真机回放

**Files:**
- Create: `integration-tests/codex-hooks.token.ittest.mjs`
- Modify: `package.json`

- [ ] **Step 1: 写严格前置条件与证据校验**

新增脚本：

```json
"ittest:token:codex-hooks": "node --test integration-tests/codex-hooks.token.ittest.mjs"
```

测试读取：

- `CODEX_E2E_HOME`：操作者明确创建的隔离 home。
- `CODEX_E2E_TRUST_EVIDENCE`：JSON 证据文件，至少含 `reviewed_at`、`codex_home`、`plugin_id: "kb@x-kb"`、`hooks_trusted: true`、`plugin_list`（实际 `codex plugin list` 输出）。

缺任一前置条件时用 test skip 输出完整准备命令；不得读取或复制真实 `auth.json`。证据中的 `codex_home` 与 `CODEX_E2E_HOME` 都经 `realpath`/规范化绝对路径后逐字比较，不接受指向另一 home 的旧证据。

- [ ] **Step 2: 验证测试只从已安装 plugin 启动**

测试先运行 `codex plugin list` 并定位隔离 home 的 plugin cache，然后断言：

- `hooks.json` command 指向 `${PLUGIN_ROOT}/codex/kb-codex-hook.mjs`。
- 解析出的 plugin root 位于 `CODEX_E2E_HOME`；对 plugin root 与 worktree `extension/` 都运行 `realpath`，断言 cache 不是指向 worktree 的链接，也不回落到源目录。
- 临时仓不存在 `.codex/hooks.json`，测试也不创建 inline `[hooks]` 配置；三事件只能来自已安装 plugin。
- 启动参数不含 `--dangerously-bypass-hook-trust`。

- [ ] **Step 3: 实现三事件真实回放**

在临时 git 仓准备最小 topology/flow fixture，并执行以下边界准备：

- 创建 platform-aware `x-kb` shim，指向 worktree 的 `cli/kb-cli.mjs`，把临时 bin 前置到 PATH；hook 同时设置 `KB_CLI_PATH=<worktree>/cli/kb-cli.mjs`。
- 设置独立 `X_KB_DIR`、`KB_FLOW_DIR`，不读取共享 `.tmp`。
- 先以 `KB_FLOW_SESSION=default` 运行真实 CLI 启动含 `gate:true + enforce:hook` 的测试 flow，断言 state 落在 `<KB_FLOW_DIR>/default/`。
- Stop 用例设置独立 `KB_DEBT_STATE`、`KB_DEBT_THRESHOLDS=1,2`，预置 `{tick:0, armed:true, kbDebt:0, reminderLevel:0, lastLines:0, lastMarkerMtime:0, flowSeen:{}}`，让真实 Codex transcript 增量跨过阈值。

每一用例都以相同隔离环境运行普通命令：

```text
codex exec --json -C <temp-repo> "<fixture prompt>"
```

不得添加项目级 hooks manifest，不得设置 `KB_CODEX_DELEGATE_PATH`，不得使用 trust bypass。通过 JSONL 事件、hook state 和 fixture marker 验证：

- 新线程的 SessionStart bootstrap 进入模型上下文。
- 未过 hook gate 的标准 `x-kb flow next` 被 PreToolUse deny。
- 达到 Stop 路由债或停滞阈值时只 continuation 一次。
- continuation 输入的 `stop_hook_active=true` 不推进债务状态。

断言依据使用结构化 transcript/测试 marker；只按行与字节处理 transcript，不把 Codex transcript schema 写成稳定公共契约。

- [ ] **Step 4: 运行或诚实记录环境缺口**

准备阶段：

下列 `<隔离目录>` 与 `<worktree>` 是执行前必须替换的路径 token；测试 skip 信息应打印已按当前仓库解析好的可复制命令，不把尖括号占位原样交给 shell。

```powershell
$env:CODEX_E2E_HOME = '<隔离目录>'
$env:CODEX_E2E_TRUST_EVIDENCE = Join-Path $env:CODEX_E2E_HOME 'kb-hooks-trust-evidence.json'
New-Item -ItemType Directory -Force -Path $env:CODEX_E2E_HOME | Out-Null
$env:CODEX_HOME = $env:CODEX_E2E_HOME
codex plugin marketplace add '<worktree>/extension'
codex plugin add kb@x-kb
$pluginList = codex plugin list | Out-String
codex
```

在交互 Codex 中运行 `/hooks`，审查并信任三项 kb hooks。退出后由操作者明确确认并生成证据：

```powershell
[ordered]@{
  reviewed_at = (Get-Date).ToString('o')
  codex_home = (Resolve-Path $env:CODEX_E2E_HOME).Path
  plugin_id = 'kb@x-kb'
  hooks_trusted = $true
  plugin_list = $pluginList
} | ConvertTo-Json | Set-Content -LiteralPath $env:CODEX_E2E_TRUST_EVIDENCE -Encoding utf8
```

Run: `pnpm run ittest:token:codex-hooks`

Expected: 有认证/配额/信任证据时 PASS；否则 SKIP，并把缺口写入本计划 Evidence。

- [ ] **Step 5: 提交**

```text
git add package.json integration-tests/codex-hooks.token.ittest.mjs
git commit -m "test(codex-hooks): 添加真实宿主回放入口"
```

### Task 8: 更新用户与维护者文档

**Files:**
- Modify: `extension/README.md`
- Modify: `docs/guide/cli/setup.md`
- Create: `docs/guide/cli/setup/codex.md`
- Modify: `docs/guide/cli/setup/cli-only.md`
- Modify: `docs/guide/cli/extension-dev.md`
- Modify: `README.md`

- [ ] **Step 1: 更新四宿主结构与能力矩阵**

`extension/README.md` 和根 `README.md` 加入 Codex：

- `node bin/setup-extension.mjs <目标仓> --host codex` 安装入口与安装前后提示。
- SessionStart bootstrap。
- PreToolUse(Bash) flow gate。
- Stop `decision:block` continuation 与防循环。
- 债务状态默认在 `<tmp>/kb-debt/codex`。
- inject/debug 日志位置及默认/显式 flow 桶位置。
- plugin 只有用户级，安装后必须 `/hooks`。
- 根 README 的测试清单增加 `test:codex-events`、`test:codex-hook`、`ittest:codex-plugin` 与可选 token 回放入口。

- [ ] **Step 2: 新增 Codex 专属接入指南**

`docs/guide/cli/setup/codex.md` 必须包含：

```text
node bin/setup-extension.mjs <目标仓> --host codex
node bin/setup-extension.mjs <目标仓> --host codex --refresh
node bin/setup-extension.mjs <目标仓> --host codex --uninstall
```

并按顺序说明：

1. 安装影响用户级 Codex plugin。
2. 运行 `/hooks` 审查三类 hook 并信任。
3. 新开线程验证 SessionStart。
4. 用未过 gate 的测试 flow 验证 deny。
5. 刷新后 hooks 变化需要重新审查。
6. 卸载后新线程/重新加载生效。
7. 排障章节覆盖 CLI 未发现、marketplace 冲突、hooks 未信任、plugin cache 未刷新、`CODEX_HOME` 不存在和默认 flow 桶共享。

- [ ] **Step 3: 清理 CLI-only 旧入口并补开发 loop**

- `docs/guide/cli/setup.md` 的矩阵把 Codex 列为原生 adapter。
- `docs/guide/cli/setup/cli-only.md` 删除 Codex 全局/项目提示词模板和 Codex 标题，只保留未适配宿主。
- `docs/guide/cli/extension-dev.md` 增加隔离 `CODEX_HOME` add/remove/refresh 与 `/hooks` 步骤。
- 不回写历史设计文档。

- [ ] **Step 4: 做文档一致性搜索**

Run:

```text
rg -n "Codex.*CLI-only|Codex 与其他 CLI-only|Codex 当前属于" README.md extension docs/guide
rg -n "Codex|/hooks|CODEX_HOME|stop_hook_active" README.md extension/README.md docs/guide/cli
```

Expected: 第一条无现行文档命中（命令只扫 `docs/guide`，不扫历史 `docs/design`）；第二条在新指南和维护文档命中。

- [ ] **Step 5: 提交**

```text
git add README.md extension/README.md docs/guide/cli/setup.md docs/guide/cli/setup/codex.md docs/guide/cli/setup/cli-only.md docs/guide/cli/extension-dev.md
git commit -m "docs(codex-hooks): 添加原生接入与信任指南"
```

### Task 9: 总验证、复审与计划收口

**Files:**
- Modify: `docs/plans/2026-07-19-codex-hooks-adapter.md`

- [x] **Step 1: 运行格式与目标测试**

Run:

```text
git diff --check
pnpm run test:codex-events
pnpm run test:codex-hook
pnpm run test:hook-events
pnpm run test:debt-hook
pnpm run test:setup-extension
pnpm run ittest:codex-plugin
```

Expected: 全部 PASS；`ittest:codex-plugin` 只允许因 Codex CLI 缺失而 SKIP。

- [x] **Step 2: 运行聚合 check 并区分既有基线**

在 PowerShell：

```text
$env:X_KB_DIR='./.tmp/.codex-hooks-check-missing'
pnpm run check
```

Expected:

- 本次新增 `test:codex-events`、`test:codex-hook` 与相关回归通过。
- 若仍停在既有 Windows `test:setup-skills` HOME/USERPROFILE 断言，记录准确通过范围与失败证据；不得宣称全绿。
- 若在本次新增项失败，必须修复后重跑，不能归因基线。

- [x] **Step 3: 运行独立代码审查**

使用 `superpowers:requesting-code-review`，审查：

- 与批准设计和本计划逐项一致。
- Stop 只 continuation 一次，且 Codex 固定启用路由债。
- 安装前后提示完整，dry-run 不冒充成功。
- broadcast 不重复用户级 Codex 安装。
- 没有下游消费者专属信息。
- 没有未纳入脚本的孤儿确定性测试。

发现问题先修复、重跑相关测试，再重新审查。

- [x] **Step 4: 更新计划 Evidence、Verify 与状态**

把下方 checkbox、命令输出摘要、commit SHA、token ittest 的 PASS/SKIP 原因更新为事实。token 回放可以因认证/配额/人工信任缺口而 SKIP；无 token `ittest:codex-plugin` 是必要验收，Codex CLI 缺失或该测试 SKIP 时计划必须保持 `active`，不得标为 `completed`。只有全部必要项通过后才能把 frontmatter `status` 改为 `completed`。

- [x] **Step 5: 提交收口记录**

```text
git add docs/plans/2026-07-19-codex-hooks-adapter.md
git commit -m "docs(codex-hooks): 记录原生适配验收证据"
```

## Chunk 4: 2026-07-20 未接入仓静默修正

对应设计增补：[`docs/design/2026-07-19-codex-hooks-adapter.md`](../design/2026-07-19-codex-hooks-adapter.md#2026-07-20-增补无运行时-topology-时全局插件完全静默)

### Task 10: 私有 runtime probe 与严格解析

**Files:**
- Create: `cli/commands/kb-runtime-probe.mjs`
- Modify: `cli/kb-cli.mjs`
- Modify: `cli/lib/kb-topology.mjs`
- Test: `tests/cli.test.mjs`
- Test: `tests/cli-subcmd.test.mjs`

- [x] **Step 1: 写 CLI RED**

在 `tests/cli.test.mjs` 增加：

- `__runtime-probe --json` 返回固定 `protocol`、`ok`、`enabled`、canonical `path`；
- probe 前后 `<KB_FLOW_DIR>/<session>.sync` 与既有 trace 文件的内容／mtime 不变；
- invalid 与 `cli.enable:false` 分别返回 `ok:false`、`enabled:false`；
- `X_KB_RUNTIME_TOPOLOGY_ONLY=1` 时缺失 runtime 文件不回退 example；
- 普通 `validate --json` 仍可回退 example。
- `tests/cli-subcmd.test.mjs` 增加下划线私有动词不进入外部子命令分发的回归，并放置外部命令哨兵证明没有执行。

Run: `pnpm run test:cli`
Expected: FAIL，`__runtime-probe` 仍落入未知子命令。

- [x] **Step 2: 实现最小私有 probe**

`cli/commands/kb-runtime-probe.mjs` 只调用既有 topology loader/extended validator：

```js
export const RUNTIME_PROBE_PROTOCOL = 'x-kb-runtime-probe/v1';

export function runRuntimeProbeCli() {
  const path = resolveTopologyPath();
  const loaded = loadTopology(path);
  const errors = loaded.ok && loaded.data
    ? validateTopologyExtended(loaded.data)
    : loaded.errors;
  const ok = errors.length === 0;
  console.log(JSON.stringify({
    protocol: RUNTIME_PROBE_PROTOCOL,
    ok,
    enabled: ok && isKbEnabled(loaded.data),
    path,
    errors,
  }));
  return ok ? 0 : 1;
}
```

在 `cli/kb-cli.mjs` 的外部插件回退之前处理私有 `__runtime-probe`，不写 sync、不 trace、不加入公开 help；旧 CLI 因下划线不满足外部子命令命名规则而无副作用失败。`resolveTopologyPath()` 在 `X_KB_RUNTIME_TOPOLOGY_ONLY=1` 时只返回 override/runtime 路径，不回退 example。

- [x] **Step 3: 跑 GREEN 与回归**

Run:

```text
pnpm run test:cli
pnpm run test:topology
pnpm run test:cli-subcmd
```

Expected: 全部 PASS；probe 不改变 marker。

- [x] **Step 4: 提交**

```text
git add cli/commands/kb-runtime-probe.mjs cli/kb-cli.mjs cli/lib/kb-topology.mjs tests/cli.test.mjs tests/cli-subcmd.test.mjs
git commit -m "feat(codex-hooks): 添加无副作用拓扑探针"
```

### Task 11: Codex wrapper 激活硬闸

**Files:**
- Create: `extension/codex/kb-codex-topology.mjs`
- Modify: `extension/codex/kb-codex-hook.mjs`
- Test: `tests/codex-hook.test.mjs`
- Test: `integration-tests/codex-hooks.token.ittest.mjs`

- [x] **Step 1: 写三事件与路径 RED**

在 `tests/codex-hook.test.mjs` 先构造一个带 `.git` 与有效 runtime topology 的默认 fixture，保证既有正例仍进入 delegate。新增参数矩阵：

```text
SessionStart / PreToolUse / Stop
× missing / example-only / invalid / cli.enable:false
```

每个负例预埋共享 `default` flow 的 `.sync`、gate/stalled state，并断言：

- stdout/stderr 为空；
- fake delegate 哨兵不存在；
- debt/log 不创建；
- flow 目录内容、marker bytes 与 mtime 不变。

另覆盖：非 Git cwd、仓外绝对 `X_KB_DIR`、root topology symlink/junction 逃逸、sibling-prefix、旧 CLI 缺协议、preflight hang、delegate hang，以及 preflight 成功后删除 topology 的线性化点。

路径正例必须单列：

- 仓内相对 `X_KB_DIR` 优先；
- 仓内绝对 `X_KB_DIR` 优先；
- 缺失 override 回退仓根 runtime；
- 每例 probe 返回的 canonical path 都与被授权文件一致。

零 I/O 断言预置而不是只检查“不新建”：对既有 `.sync`、trace、debt state、inject log、gate/stalled flow 文件逐一比较 bytes 与 mtime；fake delegate 与外部子命令哨兵保持未触发。

Run: `pnpm run test:codex-hook`
Expected: FAIL；现 wrapper 在 Stop 负例中仍派生 debt/delegate。

- [x] **Step 2: 实现路径与 preflight 模块**

`extension/codex/kb-codex-topology.mjs` 只负责：

- 严格向上寻找真实 `.git`；
- 选择仓内 `X_KB_DIR/.kb-topology.yaml` 或仓根 runtime；
- 对最终候选做 realpath 路径段 containment；
- 用现有 CLI 解析优先级执行 `__runtime-probe`；
- 要求协议、`ok:true`、`enabled:true` 与 canonical path 全匹配；
- 返回钉死 `X_KB_DIR` 与 `X_KB_RUNTIME_TOPOLOGY_ONLY=1` 的 delegate env。

不得复制 YAML/schema 语义，也不得接受 example。

- [x] **Step 3: 在 wrapper 最外层接线单一 deadline**

顺序固定为：

```text
parse JSON
→ shouldDelegate（含 stop_hook_active）
→ strict Git/runtime path
→ bounded private probe
→ debt path/env 派生
→ delegate（只用剩余 timeout）
→ output transform
```

内部总预算默认不超过 18 秒，preflight 与 delegate 共享同一个 deadline；任一阶段超时均静默。

除两个单阶段 hang 外，增加组合 RED：preflight 先消耗一部分测试总预算后成功，delegate 再挂起；断言 delegate 获得的 timeout 只等于剩余预算，wrapper 总耗时不超过同一个预算加测试调度容差，不能出现两个完整 timeout 串联。

- [x] **Step 4: 跑 GREEN 与相关回归**

Run:

```text
pnpm run test:codex-hook
pnpm run test:codex-events
pnpm run test:hook-events
pnpm run test:debt-hook
```

Expected: 全部 PASS；未接入矩阵零持久 I/O。

- [x] **Step 5: 修正 token fixture 的仓内 topology**

把 `integration-tests/codex-hooks.token.ittest.mjs` 的 topology 从 `<workspace>/topology` 移到临时 Git 仓内部（如 `<workspace>/repo/.x-kb`），继续通过 `X_KB_DIR` 指向该目录；同步调整隔离断言，并增加 `realpath(topology)` 位于 `realpath(repo)` 内的断言。

Run: `pnpm run ittest:token:codex-hooks`
Expected: 确定性项 PASS；真实模型项仍可因人工信任证据缺失而明确 SKIP。

- [x] **Step 6: 提交**

```text
git add extension/codex/kb-codex-topology.mjs extension/codex/kb-codex-hook.mjs tests/codex-hook.test.mjs integration-tests/codex-hooks.token.ittest.mjs
git commit -m "fix(codex-hooks): 未接入仓完全静默"
```

### Task 12: 文档、真机回归与收口

**Files:**
- Modify: `extension/README.md`
- Modify: `docs/guide/cli/setup/codex.md`
- Modify: `docs/plans/2026-07-19-codex-hooks-adapter.md`

- [x] **Step 1: 更新用户契约**

写明：

- plugin 虽为用户级，只有当前 Git 仓维护有效且启用的仓内 runtime topology 才生效；
- example-only、invalid、disabled、非 Git 目录和仓外 `X_KB_DIR` 全部静默；
- Codex 若用 `X_KB_DIR`，路径必须位于当前仓内；
- 普通 CLI/其他宿主的 example fallback 不变。

- [x] **Step 2: 运行完整目标验证**

Run:

```text
git diff --check
pnpm run test:cli
pnpm run test:topology
pnpm run test:cli-subcmd
pnpm run test:codex-events
pnpm run test:codex-hook
pnpm run test:hook-events
pnpm run test:debt-hook
pnpm run test:setup-extension
pnpm run ittest:codex-plugin
pnpm run ittest:token:codex-hooks
```

Expected: 无 token 项全部 PASS；token 真模型项允许因人工 `/hooks` 证据缺失而明确 SKIP。

- [x] **Step 3: 聚合 check 与独立审查**

```powershell
$env:X_KB_DIR='./.tmp/.codex-hooks-check-missing'
pnpm run check
```

准确记录既有 Windows `test:setup-skills` HOME/USERPROFILE 基线；新增 probe/wrapper 测试必须先通过。随后请求独立代码审查。

- [x] **Step 4: 更新 Evidence、状态并提交**

把 Task 10–12 checkbox、commit、测试结果与审查结论写回本计划；必要项通过后恢复 `status: completed`。

```text
git add extension/README.md docs/guide/cli/setup/codex.md docs/plans/2026-07-19-codex-hooks-adapter.md
git commit -m "docs(codex-hooks): 记录未接入仓静默保证"
```

## Decision Log

| 日期 | 决策 | 理由 |
|---|---|---|
| 2026-07-19 | 使用共根双 manifest + Codex 薄 wrapper | 最大化复用 Claude adapter，避免复制约 400 行行为逻辑 |
| 2026-07-19 | Stop 委托固定注入 `KB_DEBT_EMIT=1` | Codex 目标明确包含路由债和停滞两类提醒，Claude 默认行为保持不变 |
| 2026-07-19 | Codex plugin 始终按用户级处理 | 当前 Codex CLI add/remove 无 scope 参数，不能伪造 project scope |
| 2026-07-19 | 安装前后都提示 `/hooks` | plugin 安装或变化不会自动获得 hook 信任 |
| 2026-07-19 | `hooks` manifest 字段由 Codex CLI 实装验收 | 最新 Codex manual 与 plugin 规范样例支持该字段；旧 helper validator 备注与之冲突 |
| 2026-07-19 | delegate flow key 复用 `KB_FLOW_SESSION || CLAUDE_CODE_SESSION_ID || default`，原始 Codex session 单独派生 debt state | 让 hook gate/停滞检查与模型 CLI 读同一 flow 桶，同时保持债务会话隔离 |
| 2026-07-19 | token 真机回放采用人工信任证据门 | `/hooks` 是用户交互安全边界，不以 bypass 或伪自动化替代 |
| 2026-07-19 | 不修复 Windows HOME 基线 | 与 Codex 功能无关，避免扩大范围和污染评分资产 |
| 2026-07-19 | refresh/uninstall 的 Codex remove 必须成功 | 隔离实测确认“插件已不存在”时 CLI 原生返回 0；吞掉未知非零会误报卸载成功 |
| 2026-07-19 | 必要无 token 验收通过后完成计划，真模型回放保留安全 SKIP | 真实 Codex CLI 生命周期已闭环；`/hooks` 人工信任是不可绕过的用户安全边界 |
| 2026-07-20 | 全局 Codex plugin 只在仓内 runtime topology 有效且启用时激活 | 用户级安装不能把未维护 topology 的仓隐式拉入 x-kb；私有 probe 让旧 CLI 无副作用失败关闭 |

## Evidence

- [x] 书面设计已批准：`docs/design/2026-07-19-codex-hooks-adapter.md`。
- [x] 初版设计规格两轮审查完成；flow 桶冲突修订提交 `8e2eeda`、`278d9b4` 并复审 Approved。
- [x] worktree：`feat/codex-hooks`，路径 `D:\workspace\project\x-kb\.worktrees\codex-hooks`。
- [x] `.tmp`、`node_modules` Junction 指向主 checkout，状态为 kept。
- [x] Codex manual 同日缓存确认 manifest 支持 `hooks`，plugin hooks 需 `/hooks` 信任。
- [x] Chunk 1 runtime commits：事件协议 `db845c7`、`f57e494`、`667ecd5`；薄 wrapper 与真实 delegate 回归 `e1113b7`、`929fec3`、`6d1c644`；plugin manifest/hooks `6416cc7`。
- [x] Chunk 2 installer commits：生命周期与 Windows 命令执行 `edcd3fe`、`249b692`、`e463428`；安装提示、broadcast 与失败语义 `f2f4ff4`、`0997ff1`、`435afb9`、`6f75c16`。
- [x] Chunk 3 integration/docs commits：隔离 CLI 闭环 `e5e06bc`、`5f50400`、`d75237d`、`9e6d156`；token 回放与回收边界 `a2bdd0b`、`a6a5660`、`0aead33`、`49c7a66`、`b120314`、`39fbe16`、`409712c`、`b7e9f4f`；用户与维护者文档 `023f323`、`5ed333b`。
- [x] 无 token Codex CLI add/list/cache/remove：Codex CLI `0.144.6`，`11/11 PASS`；installed cache 来自独立 `CODEX_HOME`，真实 `C:\Users\summe\.codex` 快照不变。
- [x] token 真机回放：确定性安全边界 `27/27 PASS`；真实三事件模型回放 `1 SKIP`，因为未提供 `CODEX_E2E_HOME` 与人工 `/hooks` 信任证据，明确未调用模型。
- [x] 独立代码审查：完整范围 `9227e0b..5ed333b` 结论 `APPROVED / READY`，无 Critical、Important 或 Minor finding。
- [x] Chunk 4 Task 10 commits：无副作用私有 probe `27e16fa`；symlink/junction 相对 `extends` 修复 `9de77d3`；私有参数闸门前置到 redirect/format 之前 `0f0c2dc`；probe 自身强制 runtime-only（不再依赖调用方 env）`ee534b9`。
- [x] Chunk 4 Task 10 独立复审：范围 `f30d2be..ee534b9` 结论 `Ready to proceed: Yes`，无 Critical / Important；上一轮「probe 未强制 runtime-only」finding 经复审确认已被 `ee534b9` 完整闭合，仅 2 条 JSDoc 措辞类 Minor，已在 `82549dd` 采纳。
- [x] Chunk 4 Task 11 commit：`39d5a8f`。新增 `extension/codex/kb-codex-topology.mjs`（严格 Git 根定位 + 仓内 canonical containment + 无副作用探针握手），wrapper 在债务派生与 delegate 之前接线单一 deadline。
- [x] Chunk 4 Task 11 测试矩阵：`SessionStart / PreToolUse / Stop` × `missing / example-only / invalid / disabled` 全部静默；另覆盖非 Git cwd、仓外绝对 `X_KB_DIR`、sibling-prefix、symlink/junction 逃逸、旧 CLI 与 5 种协议偏差、preflight hang、delegate hang、共享预算与 preflight 后删除 topology 的授权线性化点。负例零 I/O 以预埋 `.sync`／停滞实例／债务 state／trace 的 bytes+mtime 快照与目录条目等长断言，fake delegate 哨兵保持未触发。
- [x] Chunk 4 Task 11 路径正例：仓内相对 `X_KB_DIR`、仓内绝对 `X_KB_DIR` 均优先于仓根 runtime；override 缺失 topology 时回退仓根；每例断言 delegate 收到的 canonical `X_KB_DIR` 正好含被授权文件且 `X_KB_RUNTIME_TOPOLOGY_ONLY=1`。
- [x] Chunk 4 Task 11 token fixture：回放 topology 从 `<workspace>/topology` 迁入临时 Git 仓内部 `<workspace>/repo/.x-kb`，并新增 `realpath(topology)` 位于 `realpath(repo)` 内的 containment 断言。
- [x] Chunk 4 Task 11/12 独立复审：范围 `ee534b9..82549dd` 结论 `Ready to merge: Yes`，无 Critical / Important；判定协议 1–10 与验收增量 12–17 逐条核对全部「满足」，复审方独立复跑并核对了本节所有测试数字。两条可选 Minor（`.git` 为文件的 fixture、缺 `cwd` 回退分支）已补测，并对 `.git` 用例做变异检验确认非空转。
- [x] Chunk 4 真机最小验证（2026-07-20，真实 `CODEX_HOME`，模型 `gpt-5.4-mini`）：同一临时 Git 仓两次 `codex exec`。无 topology → 无注入、无债务状态文件；放入有效 topology → rollout transcript 出现 `<x-kb cmd="hook" kind="bootstrap">` 与候选场景，且债务状态文件名与该次 thread id 逐字匹配。验证后已 `codex plugin remove` + `marketplace remove`，真实 home 恢复基线。
- [x] Chunk 4 Task 12 文档 commit：`82549dd`。`docs/guide/cli/setup/codex.md` 新增「激活条件」表与「hooks 已信任但某个仓完全没反应」排障节；`extension/README.md` 补用户级安装 ≠ 处处生效的契约与目录树条目；两处 JSDoc 采纳 Task 10 复审 Minor。

## Verify

- [x] `git diff --check`
- [x] `pnpm run test:codex-events`：`6/6 PASS`
- [x] `pnpm run test:codex-hook`：`21/21 PASS`
- [x] `pnpm run test:hook-events`：`3/3 PASS`
- [x] `pnpm run test:debt-hook`：`7/7 PASS`
- [x] `pnpm run test:setup-extension`：`88/88 PASS`
- [x] `pnpm run ittest:codex-plugin`：`11/11 PASS`
- [x] `pnpm run check`：新增 Codex 与此前所有阶段均通过；在既有 Windows `test:setup-skills` HOME/USERPROFILE 基线处 `18/19` 停止。被短路的 `check:boundary`、`test:boundary`、`test:setup-extension` 已单独通过。
- [x] `pnpm run ittest:token:codex-hooks`：`27 PASS / 1 SKIP`；SKIP 原因为缺少人工 `/hooks` 信任证据，未调用模型。

### Chunk 4 复验（2026-07-20，`X_KB_DIR='./.tmp/.codex-hooks-check-missing'`）

- [x] `git diff --check`
- [x] `pnpm run test:cli`：`91/91 PASS`
- [x] `pnpm run test:topology`：`66/66 PASS`
- [x] `pnpm run test:cli-subcmd`：`23/23 PASS`
- [x] `pnpm run test:codex-events`：`6/6 PASS`
- [x] `pnpm run test:codex-hook`：`37/37 PASS`（Task 11 前为 21；新增 16 项硬闸用例）
- [x] `pnpm run test:hook-events`：`3/3 PASS`
- [x] `pnpm run test:debt-hook`：`7/7 PASS`
- [x] `pnpm run test:setup-extension`：`88/88 PASS`
- [x] `pnpm run test:kimi-hook`：`7/7 PASS`；`pnpm run test:debt-pi`：`6/6 PASS`（其他宿主未回退）
- [x] `pnpm run ittest:codex-plugin`：`11/11 PASS`，Codex CLI `0.144.6`，真实 `C:\Users\summe\.codex` 未变。
- [x] `pnpm run ittest:token:codex-hooks`：`27 PASS / 1 SKIP`，SKIP 仍为缺人工 `/hooks` 信任证据，未调用模型。
- [x] `pnpm run check`：仍在既有 Windows `test:setup-skills` HOME/USERPROFILE 基线处 `18/19` 停止；该失败与本次改动无关且未被掩盖。被短路的 `check:boundary`、`test:boundary`、`test:setup-extension` 已单独通过。

## 当前已知剩余风险

- Codex hooks 信任必须由用户在 `/hooks` 中完成，无法由安装器自动闭环。
- 未显式设置 `KB_FLOW_SESSION` 时，Codex 会话/仓库共享默认 flow 桶；sync marker 与停滞提醒也可能相互影响。
- debt session 文件名使用白名单 sanitizer，恶意路径字符不会穿越目录，但不同原值可能消毒成同名。
- token 真机回放受认证、配额与产品策略影响，可能只能记录 SKIP。
- Codex transcript 不是稳定接口，测试只能使用最小字节/marker 假设。
- worktree 共享 `.tmp` 会注入主 checkout runtime topology；聚合测试必须使用独立 `X_KB_DIR`。
- Windows `test:setup-skills` 的 `HOME`/`USERPROFILE` 隔离缺陷会阻止 `pnpm run check` 全绿，但不得掩盖本次新增测试失败。
- 硬闸给每个 Codex hook 事件增加一个短命探针进程；极端慢盘或 CLI 冷启动下，preflight 会占用共享预算，delegate 只能用剩余时间，表现为该事件静默而非报错。
- `KB_CODEX_DELEGATE_TIMEOUT_MS` 语义从「delegate 超时」扩展为「preflight + delegate 总预算」；仅用于测试与排障，未在用户文档中作为公开调参暴露。
- 硬闸只保证「本仓未维护 topology 时不生效」，不改变已接入仓的既有共享 `default` flow 桶风险。
- **plugin 与 CLI 的分发耦合**：hook 通过私有动词与命令行上的 `x-kb` 握手，因此 CLI 落后于 plugin 时，plugin 在所有仓库静默。方向是 fail-closed（安全），但对用户表现为「装了没反应」。2026-07-20 真机验证时命中该情形（全局 `@skill/kb` 不含探针）；已写入 `docs/guide/cli/setup/codex.md` 的前置条件与排障，未来若要消除，需要让安装器校验 CLI 与 plugin 同代。
