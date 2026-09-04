# Pi staleness 改配置驱动（adapter 读投影 pilot）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 Pi adapter 的 staleness 强弱/阈值/单位由 `cli.hook.injection` 投影驱动，而非硬编码/env——去掉 `extension/pi/index.mjs` 里写死的字节阈值与「恒 emit」，改读 `injection-policy --adapter pi --json`；**行为零变化**（config 先修成忠实镜像），只是控制权从代码交给拓扑。这是「adapter 改读投影」的首个 pilot，跑通即证明 config→投影→adapter 闭环。

**Architecture:** pi 会话内 spawn 一次 `x-kb injection-policy --adapter pi --json`（复用既有 `fetchKbJson` + stub seam）、缓存 staleness 有效策略；`agent_end` 按投影的 `mode`（emit/shadow/off）+ `volumeUnit`（turns/bytes）+ 阈值执行；投影不可用则安全退回现状。纯映射逻辑抽到 `extension/core/kb-injection-consume.mjs`（供后续 CC/Kimi 迁移复用）。**不碰 CC/Kimi adapter、不碰能力矩阵。**

**Tech Stack:** Node ESM（`.mjs`）、`node:assert/strict` 手写断言、mock pi ExtensionAPI（`tests/debt-pi.test.mjs` 范式）、`pnpm run check` 聚合。

**测试环境脆性：** 跑聚合校验一律 `X_KB_DIR= pnpm run check`；单测 `X_KB_DIR= node tests/<f>.test.mjs`。看到 `test:topology` 假红先补 `X_KB_DIR=` 前缀再判。

**范围硬约束：** 只碰 `extension/pi/index.mjs` + 新 `extension/core/kb-injection-consume.mjs` + `.kb-topology.base.yaml` + 相关测试 + 文档。**不改 `extension/claude|kimi|codex`、不改 `extension/core/injection-capability.mjs`、不改 `kb-debt-core.mjs` reducer 数学。** 每 Task 前 `git diff --stat` 守边界。提交信息不加 Co-authored-by。

---

## 决策（实现前定死，贯穿全计划）

- **D-M（读投影机制）**：pi 会话内 **spawn `injection-policy --adapter pi --json` 一次、缓存**，复用既有 `fetchKbJson(args, stubEnv)`（含 `timeout`/降级/`X_KB_SOURCE=hook`）。理由：pi 本就 spawn x-kb（bootstrap/recall-trace），契约边界干净（adapter 只认 CLI 动词、不反向 import `cli/lib`），零新耦合。stub seam = `KB_INJECTION_POLICY_JSON`（测试注入投影、免真 spawn）。
- **D-M-env（env 兼容·过渡期）**：`{ ...投影映射, ...readConfig() }` —— `KB_DEBT_THRESHOLDS`(env) **仍压过投影**（既有部署/测试零突变）；投影不可用（null）→ 完全退回现状（字节 + `DEFAULT_CONFIG` + 恒 emit）。后续单独一版再删 env。
- **D-M-target**：只传 `--adapter pi`（不带 `--model`/`--situation`）→ 命中 host 级 override。model 维留后续。
- **D-parity（镜像修正，关键）**：**base.yaml 的 pi override 当前不忠实**——只写 `enabled/events`、漏 `volumeUnit/阈值`，**误继承 baseline 的 `turns/6/15`**；而 pi 代码真实是 **`bytes` + `[8192,24576]`（`DEFAULT_CONFIG`）+ 恒 emit**。本 pilot 先把 pi override 补成 `bytes/8192/24576`（Task 2），使「pi 读投影」= 现状 → **零行为变化的迁移**。
  - **[冲突提示]** pi 的 v1 目标单位「是否该是 turns」（baseline 默认、`可能解锁 Kimi`）是**独立调优决策，不在本 pilot**。本 pilot 只做「镜像现状 + 交出控制权」。迁移完成后，把 pi 切 turns 就只是一次 yaml 编辑——**那正是本 loop 要证明的价值**。此点须在 Task 4 文档写明，避免被误读成「pilot 冻结 pi 于 bytes」。

---

## File Structure

| 文件 | 职责 | 改动 |
| --- | --- | --- |
| `extension/core/kb-injection-consume.mjs` | **新增**：投影 staleness → reducer 输入的纯映射（可复用） | Task 1 |
| `.kb-topology.base.yaml` | pi override 补成忠实镜像 | Task 2 |
| `extension/pi/index.mjs` | agent_end 读投影 mode/volumeUnit/阈值 + 缓存 + env 兼容 | Task 3 |
| `tests/injection-consume.test.mjs` | **新增**：纯映射单测 | Task 1 |
| `tests/injection-policy.test.mjs` | pi 投影 parity 断言（bytes/8192/24576） | Task 2 |
| `tests/debt-pi.test.mjs` | 既有 6 例加 stub seam 保行为不变 + 新增 mode/turns 用例 | Task 3 |
| `package.json` | 注册 `test:injection-consume` 进 check 链 | Task 1 |
| 文档 ×2-3 | 注入设计 §七/§十二 记 pi 迁移；base.yaml 注释 | Task 4 |

序：Task 1（纯映射）→ Task 2（镜像修正，**必须在 3 之前**否则 pi 行为漂移）→ Task 3（接线）→ Task 4（翻配置驱动格 🔒→⚙，**依赖 3**）→ Task 5（文档）。

---

## Task 1: 纯映射 helper `kb-injection-consume.mjs`

**Files:**
- Create: `extension/core/kb-injection-consume.mjs`
- Test: `tests/injection-consume.test.mjs`
- Modify: `package.json`（check 链加 `test:injection-consume`）

- [ ] **Step 1: 写失败测试**

Create `tests/injection-consume.test.mjs`:

```js
#!/usr/bin/env node
/* injection-consume.test.mjs — 投影 staleness → reducer 输入的纯映射单测 */
import assert from 'node:assert/strict';
import { stalenessReducerConfig, stalenessVolume } from '../extension/core/kb-injection-consume.mjs';

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// 1. 完整阈值 → [arm,hard] + cooldown
try {
  const cfg = stalenessReducerConfig({ mode: 'emit', thresholds: { volumeUnit: 'bytes', arm: 8192, hard: 24576, cooldown: 1 } });
  assert.deepEqual(cfg, { thresholds: [8192, 24576], cooldown: 1 });
  ok('stalenessReducerConfig：完整阈值映射');
} catch (e) { bad('reducerConfig 完整', e); }

// 2. 缺 arm/hard → 不设 thresholds（留 DEFAULT_CONFIG 兜底）；缺 cooldown 同理
try {
  assert.deepEqual(stalenessReducerConfig({ thresholds: { volumeUnit: 'turns' } }), {});
  assert.deepEqual(stalenessReducerConfig({}), {});
  assert.deepEqual(stalenessReducerConfig(null), {});
  assert.deepEqual(stalenessReducerConfig({ thresholds: { arm: 5, hard: 10 } }), { thresholds: [5, 10] });
  ok('stalenessReducerConfig：缺字段留空兜底');
} catch (e) { bad('reducerConfig 缺字段', e); }

// 3. volumeUnit 折算：turns→恒 1；bytes/缺省→原字节量
try {
  assert.equal(stalenessVolume({ thresholds: { volumeUnit: 'turns' } }, 9999), 1);
  assert.equal(stalenessVolume({ thresholds: { volumeUnit: 'bytes' } }, 9999), 9999);
  assert.equal(stalenessVolume({ thresholds: {} }, 9999), 9999);
  assert.equal(stalenessVolume(null, 42), 42);
  ok('stalenessVolume：turns→1 / bytes→原量');
} catch (e) { bad('stalenessVolume', e); }

console.log(`\ninjection-consume test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
```

- [ ] **Step 2: 跑测试确认失败**

Run: `X_KB_DIR= node tests/injection-consume.test.mjs`
Expected: FAIL —— `Cannot find module .../kb-injection-consume.mjs`。

- [ ] **Step 3: 写实现**

Create `extension/core/kb-injection-consume.mjs`:

```js
/*
 * kb-injection-consume.mjs — adapter 消费 injection-policy 投影的纯映射（零 I/O，可复用）
 * @module skills-def/kb/extension/core/kb-injection-consume
 *
 * 把 `injection-policy --adapter <host> --json` 的 kinds.staleness 有效策略，
 * 映射成 kb-debt-core.evaluateKbDebt 需要的 reducer 输入。纯函数、供各 adapter 共用。
 * 见 docs/design/2026-07-20-injection-policy-topologization-design.md §五。
 */

/**
 * 投影 staleness → reducer config：仅在 arm/hard/cooldown 为有限数时设入，
 * 否则留空让 evaluateKbDebt 用 DEFAULT_CONFIG 兜底（避免用 undefined 覆盖默认）。
 * @param {object|null|undefined} staleness - 投影的 kinds.staleness（含 thresholds:{volumeUnit,arm,hard,cooldown}）。
 * @returns {{ thresholds?: number[], cooldown?: number }}
 */
export function stalenessReducerConfig(staleness) {
  const cfg = {};
  const t = (staleness && staleness.thresholds) || {};
  if (Number.isFinite(t.arm) && Number.isFinite(t.hard)) cfg.thresholds = [t.arm, t.hard];
  if (Number.isFinite(t.cooldown)) cfg.cooldown = t.cooldown;
  return cfg;
}

/**
 * 按投影 volumeUnit 把 adapter 算出的「字节体量」折算成 reducer 的 volume：
 * turns→每回合恒 1（未同步回合 +1，与字节无关）；bytes/缺省→原字节量。
 * @param {object|null|undefined} staleness - 投影的 kinds.staleness。
 * @param {number} byteVolume - adapter 扫出的字节体量。
 * @returns {number}
 */
export function stalenessVolume(staleness, byteVolume) {
  const unit = staleness && staleness.thresholds && staleness.thresholds.volumeUnit;
  return unit === 'turns' ? 1 : byteVolume;
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `X_KB_DIR= node tests/injection-consume.test.mjs`
Expected: PASS —— `3 ok, 0 failed`。

- [ ] **Step 5: 注册进 check 链**

`package.json`：找到 `test:injection-policy` 那条 script 与聚合 `check`/`test` 里对它的引用，照同样方式加一条 `test:injection-consume`：

```json
"test:injection-consume": "node tests/injection-consume.test.mjs",
```

并在聚合脚本（跑各 `test:*` 的那条，如 `check` 或 `test:all`）里把 `test:injection-consume` 接到 `test:injection-policy` 之后（照该文件既有串联写法，pnpm `-F`/`&&`/`run -r` 依现状）。

- [ ] **Step 6: 聚合校验 + 提交**

Run: `X_KB_DIR= pnpm run check`（EXIT=0，含新 test:injection-consume）；`git diff --stat`（仅 `extension/core/kb-injection-consume.mjs`、`tests/injection-consume.test.mjs`、`package.json`）

```bash
git add extension/core/kb-injection-consume.mjs tests/injection-consume.test.mjs package.json
git commit -m "feat(injection): 新增 adapter 消费投影的纯映射 kb-injection-consume"
```

---

## Task 2: 修正 base.yaml pi override 为忠实镜像（parity 前提）

**Files:**
- Modify: `.kb-topology.base.yaml`（pi override `then` 补 volumeUnit/arm/hard）
- Test: `tests/injection-policy.test.mjs`（pi 投影 parity 断言）

- [ ] **Step 1: 写失败断言**

`tests/injection-policy.test.mjs` 测试 9（`runInjectionCli(['injection-policy','--adapter','pi','--json'])` 那段，当前断言 `out.kinds.staleness.mode==='emit'` 之后）追加：

```js
  assert.equal(out.kinds.staleness.thresholds.volumeUnit, 'bytes', 'pi override 镜像 adapter 现状：bytes');
  assert.equal(out.kinds.staleness.thresholds.arm, 8192, 'pi 镜像 DEFAULT_CONFIG L1=8192');
  assert.equal(out.kinds.staleness.thresholds.hard, 24576, 'pi 镜像 DEFAULT_CONFIG L2=24576');
```

- [ ] **Step 2: 跑测试确认失败**

Run: `X_KB_DIR= node tests/injection-policy.test.mjs`
Expected: FAIL —— pi override 现漏 volumeUnit/阈值、继承 baseline → 投影得 `volumeUnit:'turns'`、`arm:6`，断言不符。

- [ ] **Step 3: 修 base.yaml pi override**

`.kb-topology.base.yaml`，pi override（当前）：

```yaml
          - when: { host: pi }              # Pi 默认开、跨两事件
            then:
              enabled: true
              events: { inject: context, account: agent_end }
```

改为：

```yaml
          - when: { host: pi }              # Pi 默认开、跨两事件；镜像 adapter 现状：bytes + DEFAULT_CONFIG 阈值
            then:
              enabled: true
              volumeUnit: bytes             #   pi 代码按字节量漂移（scanResponse byteLen）
              armThreshold: 8192            #   = DEFAULT_CONFIG L1（pi 现状）
              hardThreshold: 24576          #   = DEFAULT_CONFIG L2（pi 现状）
              events: { inject: context, account: agent_end }
```

> 说明：pi override 现在显式声明 bytes/8192/24576，与 `extension/core/kb-debt-core.mjs` 的 `DEFAULT_CONFIG` 一致 → Task 3 接线后 pi 行为不变（parity）。turns 化是后续独立调优，不在本 pilot。

- [ ] **Step 4: 同步 test 里的合成 fixture（保持真实感，非必须但避免误导）**

`tests/injection-policy.test.mjs` 的 `BASE_INJECTION.staleness.override` 中 pi 那条（当前 `{ when: { host: 'pi' }, then: { enabled: true, events: {...} } }`）改为：

```js
      { when: { host: 'pi' }, then: { enabled: true, volumeUnit: 'bytes', armThreshold: 8192, hardThreshold: 24576, events: { inject: 'context', account: 'agent_end' } } },
```

（测试 3 对 pi 的既有断言只查 mode/events，不受影响；此步仅让合成 fixture 与 base 一致。）

- [ ] **Step 5: 跑测试确认全绿**

Run: `X_KB_DIR= node tests/injection-policy.test.mjs`
Expected: PASS —— `13 passed, 0 failed`（含新 pi parity 断言）。

- [ ] **Step 6: 聚合校验 + 提交**

Run: `X_KB_DIR= pnpm run check`（EXIT=0；base.yaml 过 validate：`hard>arm`、events 在白名单）；`git diff --stat`（仅 `.kb-topology.base.yaml`、`tests/injection-policy.test.mjs`）

```bash
git add .kb-topology.base.yaml tests/injection-policy.test.mjs
git commit -m "fix(injection): base pi override 补全为 adapter 现状忠实镜像（bytes/8192/24576）"
```

---

## Task 3: pi adapter 读投影驱动 staleness

**Files:**
- Modify: `extension/pi/index.mjs`（import helper；缓存变量；`loadStalenessPolicy`；agent_end 改造）
- Test: `tests/debt-pi.test.mjs`（env 加 stub seam 保既有；新增 mode/turns 用例）

- [ ] **Step 1: 写失败测试 —— shadow/off/turns 三新用例 + 既有加 stub seam**

`tests/debt-pi.test.mjs`：

(a) env 初始化段（当前 `process.env.KB_CORE_JSON = 'null';` 那行之后）追加，让既有 6 例默认「无投影→退回现状」、零 spawn：

```js
process.env.KB_INJECTION_POLICY_JSON = 'null'; // 默认无投影 → pi 退回现状硬编码（既有 6 例行为不变、零 spawn）
```

(b) 在 `rmSync(workDir …)` 之前追加三个新用例：

```js
// 7. 投影 mode=shadow：reducer 照算记账（level 照升），但不设 pending（不推模型）
try {
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  process.env.KB_INJECTION_POLICY_JSON = JSON.stringify({ kinds: { staleness: { mode: 'shadow', thresholds: { volumeUnit: 'bytes', arm: 500, hard: 1500, cooldown: 1 } } } });
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  handlers.agent_end(agentEnd([userMsg('读 kb'), asstToolCall('read', { file_path: 'skills-def/kb-recall/SKILLS.md' }), toolResult('x'), asstText('done')]), ctx);
  handlers.agent_end(agentEnd([userMsg('读大文件'), asstToolCall('read', { file_path: 'pnpm-lock.yaml' }), toolResult(big(3000)), asstText('done')]), ctx);
  process.env.KB_INJECTION_POLICY_JSON = 'null';
  const s = lastState(entries);
  assert.equal(s.reminderLevel, 1, 'shadow：reducer 照算（level 照升）');
  assert.equal(s.pending == null, true, 'shadow：不设 pending（不推）');
  ok('投影 mode=shadow：照算记账、不推');
} catch (e) { process.env.KB_INJECTION_POLICY_JSON = 'null'; bad('shadow mode', e); }

// 8. 投影 mode=off：agent_end 早退，不评估、无任何持久化
try {
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  process.env.KB_INJECTION_POLICY_JSON = JSON.stringify({ kinds: { staleness: { mode: 'off', thresholds: { volumeUnit: 'bytes', arm: 500, hard: 1500, cooldown: 1 } } } });
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  handlers.agent_end(agentEnd([userMsg('读 kb'), asstToolCall('read', { file_path: 'skills-def/kb-recall/SKILLS.md' }), toolResult('x'), asstText('done')]), ctx);
  handlers.agent_end(agentEnd([userMsg('读大文件'), asstToolCall('read', { file_path: 'pnpm-lock.yaml' }), toolResult(big(3000)), asstText('done')]), ctx);
  process.env.KB_INJECTION_POLICY_JSON = 'null';
  assert.equal(lastState(entries), null, 'off：agent_end 早退，无持久化（entries 空）');
  ok('投影 mode=off：整段跳过');
} catch (e) { process.env.KB_INJECTION_POLICY_JSON = 'null'; bad('off mode', e); }

// 9. 投影 volumeUnit=turns：每回合体量恒 1，两漂移回合越 arm=2 → L1（与字节无关）
try {
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  process.env.KB_INJECTION_POLICY_JSON = JSON.stringify({ kinds: { staleness: { mode: 'emit', thresholds: { volumeUnit: 'turns', arm: 2, hard: 5, cooldown: 1 } } } });
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  handlers.agent_end(agentEnd([userMsg('读 kb'), asstToolCall('read', { file_path: 'skills-def/kb-recall/SKILLS.md' }), toolResult('x'), asstText('done')]), ctx); // arm
  handlers.agent_end(agentEnd([userMsg('a'), asstText('小回合无 KB')]), ctx);   // +1
  handlers.agent_end(agentEnd([userMsg('b'), asstText('又一小回合')]), ctx);     // +1 → debt=2≥arm
  process.env.KB_INJECTION_POLICY_JSON = 'null';
  const s = lastState(entries);
  assert.equal(s.reminderLevel, 1, 'turns：两漂移回合各 +1 越 arm=2 → L1（与字节无关）');
  ok('投影 volumeUnit=turns：按回合计量驱动');
} catch (e) { process.env.KB_INJECTION_POLICY_JSON = 'null'; bad('turns volumeUnit', e); }
```

- [ ] **Step 2: 跑测试确认失败**

Run: `X_KB_DIR= node tests/debt-pi.test.mjs`
Expected: FAIL —— pi 未读投影，`shadow` 仍设 pending（用例 7 断言 `pending==null` 失败）、`off` 仍评估持久化（用例 8 断言 `lastState==null` 失败）、`turns` 仍按字节（用例 9 两小回合字节量 < arm 无法 L1）。既有 1–6 仍绿（stub='null'→退回现状）。

- [ ] **Step 3: 接线 —— import helper + 缓存变量 + loadStalenessPolicy**

`extension/pi/index.mjs`：

(a) import 段（当前 `import { evaluateKbDebt, … } from '../core/kb-debt-core.mjs';` 之后）加：

```js
import { stalenessReducerConfig, stalenessVolume } from '../core/kb-injection-consume.mjs';
```

(b) 工厂内状态声明（当前 `let bootstrapInjected = false;` 之后）加：

```js
  /** 本会话缓存的 staleness 有效策略（undefined=未载；null=载过但不可用→退回现状）。 @type {object|null|undefined} */
  let stalenessPolicy;
```

(c) 在 `fetchKbJson` 函数之后加载载器：

```js
/**
 * 载注入投影的 staleness 有效策略：KB_INJECTION_POLICY_JSON stub 优先（测试 seam），
 * 否则 spawn `injection-policy --adapter pi --json`。返回 kinds.staleness 或 null
 * （null → 调用方退回现状硬编码；spawn 失败/无拓扑同样 null，永不破环）。
 * @returns {object|null}
 */
function loadStalenessPolicy() {
  const proj = fetchKbJson(['injection-policy', '--adapter', 'pi', '--json'], 'KB_INJECTION_POLICY_JSON');
  return proj && proj.kinds && proj.kinds.staleness ? proj.kinds.staleness : null;
}
```

- [ ] **Step 4: 接线 —— 改造 agent_end 按投影执行**

`extension/pi/index.mjs` 的 `pi.on('agent_end', …)`（当前 L88-99 整块）替换为：

```js
  pi.on('agent_end', (event, ctx) => {
    try {
      if (stalenessPolicy === undefined) stalenessPolicy = loadStalenessPolicy(); // 会话内载一次并缓存（含 null）
      // 投影关（off）→ 整段跳过，不评估、不累债、不持久化
      if (stalenessPolicy && stalenessPolicy.mode === 'off') { dbg('agent_end: staleness off（投影关）'); return; }
      const msgs = Array.isArray(event && event.messages) ? event.messages : [];
      const { volume: byteVolume, kbSync } = scanResponse(msgs);
      // 投影可用→按其 volumeUnit/阈值；否则退回现状（字节 + env/DEFAULT）。env(KB_DEBT_THRESHOLDS) 过渡期仍压过投影。
      const volume = stalenessPolicy ? stalenessVolume(stalenessPolicy, byteVolume) : byteVolume;
      const cfg = stalenessPolicy ? { ...stalenessReducerConfig(stalenessPolicy), ...readConfig() } : readConfig();
      const r = evaluateKbDebt(state, { volume, kbSync }, cfg);
      state = r.nextState;
      const emit = !stalenessPolicy || stalenessPolicy.mode === 'emit'; // 无投影=现状(恒 emit)；有投影=按 mode（shadow 照算不推）
      if (r.injection && emit) { state.pending = { level: r.injection.level }; logInjection(r.injection); }
      persist(pi, state);
      dbg(`agent_end msgs=${msgs.length} volume=${volume} kbSync=${kbSync} mode=${stalenessPolicy ? stalenessPolicy.mode : 'fallback'} armed=${state.armed} debt=${state.kbDebt} level=${state.reminderLevel} inject=${r.injection && emit ? 'L' + r.injection.level : 'no'}`);
    } catch (e) { dbg('agent_end ERR ' + (e && e.message)); }
  });
```

- [ ] **Step 5: 跑测试确认全绿**

Run: `X_KB_DIR= node tests/debt-pi.test.mjs`
Expected: PASS —— `9 ok, 0 failed`（既有 1–6 不变 + 新 7/8/9）。

- [ ] **Step 6: 全量校验 + 确认无越界 + 提交**

Run: `X_KB_DIR= pnpm run check`（EXIT=0）；`git diff --stat`（仅 `extension/pi/index.mjs`、`tests/debt-pi.test.mjs`；**确认无 `extension/claude|kimi|codex`、无 `injection-capability.mjs`、无 `kb-debt-core.mjs`**）

```bash
git add extension/pi/index.mjs tests/debt-pi.test.mjs
git commit -m "feat(pi): staleness 改读 injection-policy 投影驱动（mode/volumeUnit/阈值），env 兼容降级"
```

---

## Task 4: 翻 pi.staleness 配置驱动格（🔒→⚙）+ 同步矩阵/文档/测试

> **依赖 Task 3**（pi 真读投影后，`pi.staleness` 才事实上配置驱动）。本 Task 把这事实翻进能力矩阵常量、状态文档表、基建 Test 12——否则矩阵撒谎（说 🔒 实为 ⚙），或 Test 12 / 镜像 Test 13 红。本 Task **只翻声明，不碰 adapter 运行时**（pi 接线在 Task 3 已提交）。

**Files:**
- Modify: `tests/injection-policy.test.mjs`（基建 Test 12 的 pi.staleness 断言）
- Modify: `extension/core/injection-capability.mjs`（pi.staleness `configDriven` false→true）
- Modify: `docs/architecture/injection-config-driven-status.md`（§三 表 pi staleness 🔒→⚙）

- [ ] **Step 1: 改基建 Test 12 断言（先红）**

`tests/injection-policy.test.mjs`（约 L320-321，`configDriven/roadmap 不变量` 那块内）：

FIND:

```js
  assert.equal(cells.includes('config-driven'), false, '现状：一格 ⚙ 都没有');
  assert.equal(st.pi.staleness, 'hardcoded', 'pi staleness = 🔒');
```

REPLACE:

```js
  assert.equal(st.pi.staleness, 'config-driven', 'pi staleness = ⚙（pilot 已迁配置驱动）');
  assert.equal(cells.filter((c) => c === 'config-driven').length, 1, '仅 pi staleness 一格 ⚙');
```

- [ ] **Step 2: 跑测试确认失败**

Run: `X_KB_DIR= node tests/injection-policy.test.mjs`
Expected: FAIL —— 常量 `pi.staleness.configDriven` 仍 false → `deriveInjectionStatus` 得 'hardcoded'，新断言 `st.pi.staleness==='config-driven'` 不符。

- [ ] **Step 3: 翻常量 configDriven**

`extension/core/injection-capability.mjs` pi 块的 staleness 那行：

FIND:

```js
    staleness: { supported: true, configDriven: false, allowedEvents: { inject: ['context'], account: ['agent_end'] } },
```

REPLACE:

```js
    staleness: { supported: true, configDriven: true, allowedEvents: { inject: ['context'], account: ['agent_end'] } }, // ⚙ pilot 已迁配置驱动
```

- [ ] **Step 4: 更新状态文档表 pi staleness 格**

`docs/architecture/injection-config-driven-status.md` §三 表：

FIND: `| \`staleness\` | 🔒 | 🔒 | 🚧° ¹ |`
REPLACE: `| \`staleness\` | 🔒 | ⚙ | 🚧° ¹ |`

并把 §三 末尾这句：

FIND: `**现状：所有已接线格全 🔒，一格 ⚙ 都没有——配置块目前对所有 adapter 零驱动。**`
REPLACE: `**现状：pi \`staleness\` 已翻 ⚙（首个配置驱动格，pilot）；其余已接线格仍 🔒。**`

- [ ] **Step 5: 跑测试确认全绿**

Run: `X_KB_DIR= node tests/injection-policy.test.mjs`
Expected: PASS —— Test 12（pi.staleness='config-driven'、仅一格 ⚙）+ Test 13（镜像：文档 ⚙ == 常量派生 'config-driven'→⚙）绿。

- [ ] **Step 6: 全量 + 提交**

Run: `X_KB_DIR= pnpm run check`（EXIT=0）；`git diff --stat`（仅 `injection-capability.mjs`、`injection-policy.test.mjs`、状态文档；**无 adapter 运行时**）

```bash
git add extension/core/injection-capability.mjs tests/injection-policy.test.mjs docs/architecture/injection-config-driven-status.md
git commit -m "feat(injection): pi.staleness 翻配置驱动格 🔒→⚙（pilot 迁移完成）"
```

---

## Task 5: 文档对齐（纯文档，不走 TDD）

> 依 `AGENTS.ai.md`：只改 Markdown，不造契约测试。

**Files:**
- Modify: `docs/design/2026-07-20-injection-policy-topologization-design.md`（§七 路线图 + §十二 落差）
- Modify: `.kb-topology.base.yaml`（pi override 注释已在 Task 2 写；此处补顶部块注释：pi 已配置驱动）

- [ ] **Step 1: 注入设计 §七 记 pi staleness 已迁**

`docs/design/2026-07-20-injection-policy-topologization-design.md` §七缺口路线图表：为 **Pi staleness** 增/改一行，状态记「**已配置驱动**（pilot：`extension/pi/index.mjs` 读 `injection-policy --adapter pi` 投影，见 `docs/plans/2026-07-20-pi-staleness-config-driven.md`）」；并注明 base pi override 已从「继承 baseline turns/6/15」修正为「忠实镜像 bytes/8192/24576」。

- [ ] **Step 2: §十二 落差表加行 + turns 待定说明**

同文件 §十二 v1 落差表加一行：「Pi staleness adapter 迁移」——本设计原述「adapter 未接投影、走硬编码」→ 实际「Pi staleness 已 pilot 迁移到投影驱动（env 过渡兼容）」，依据本 plan。并明确 **[未定]**：pi 目标 volumeUnit 是否由 bytes 切 turns 留独立调优（本 pilot 只镜像现状、交出控制权，切换是一次 yaml 编辑）。

- [ ] **Step 3: base.yaml 顶部块注释补一句**

`.kb-topology.base.yaml` 注入块顶部注释（当前「v1 只作 validate / injection-policy 投影 / policyVersion→trace 的真相源，adapter 尚未改读投影」那句）改为点明 **pi staleness 已改读投影**（其余 kind/adapter 仍硬编码），指向本 plan。

- [ ] **Step 4: 一致性检查 + 提交**

Run: `rg -n "adapter 尚未改读投影|未接投影" docs/ .kb-topology.base.yaml`（确认无残留「全未接」的过时表述与 pi 现状冲突）

```bash
git add docs/design/2026-07-20-injection-policy-topologization-design.md .kb-topology.base.yaml
git commit -m "docs(injection): 记 Pi staleness 已迁配置驱动 + turns 切换待定"
```

---

## Self-Review

- **Spec 覆盖**：D-M（spawn+缓存+stub seam，Task 3 Step 3-4）✓；D-M-env（`{...投影,...readConfig()}` + null 降级，Task 3 Step 4）✓；D-M-target（`--adapter pi` 无 model，`loadStalenessPolicy`）✓；D-parity（Task 2 修镜像 + Task 4 记 turns 待定）✓；纯映射复用（Task 1）✓。
- **行为对等**：既有 debt-pi 6 例经 `KB_INJECTION_POLICY_JSON='null'` 走 fallback = 现状（字节 + env 阈值 + 恒 emit），零改行为、零 spawn；新 7/8/9 证明投影真驱动（shadow 不推 / off 早退 / turns 计量）。
- **类型一致**：`stalenessReducerConfig`→`{thresholds?:[arm,hard],cooldown?}`、`stalenessVolume`→number，Task 1 定义、Task 3 消费一致；`loadStalenessPolicy`→`kinds.staleness|null`，与投影输出（`resolveInjectionPolicy` 的 `kinds.staleness.{mode,thresholds:{volumeUnit,arm,hard,cooldown}}`）字段对齐。
- **Placeholder 扫描**：除 Task 1 Step 5（`package.json` 照既有 `test:*` 串联写法接线，因该文件聚合脚本形态需就地对齐）与 Task 4（纯文档散文对齐）外，每步给确定命令与预期红绿。
- **边界**：每 Task Step 6 `git diff --stat` 守「不碰 CC/Kimi/Codex adapter、能力矩阵、reducer 数学」。
- **风险**：spawn 失败/无拓扑 → `loadStalenessPolicy` 返 null → 完全退回现状（永不破环）；缓存 null 避免每回合 spawn（≤1 次/会话）。

## 血缘

- 让本 config 生效的动机链：`docs/design/2026-07-20-injection-policy-topologization-design.md` §五（投影契约）/§七（路线图）
- 纯核心 reducer：`extension/core/kb-debt-core.mjs`（`evaluateKbDebt` / `DEFAULT_CONFIG`）
- pi adapter I/O：`extension/pi/index.mjs`
- override 形态与合并（前置切片）：`docs/design/2026-07-20-override-when-then-merge.md`
