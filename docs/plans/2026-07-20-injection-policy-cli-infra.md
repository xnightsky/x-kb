# 注入策略拓扑化（CLI 基建切片）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. 本轮执行者替换为 `/dev:pi`（把每个 task 交接给 pi CLI 落地，段间由主 agent 复核）。

**Goal:** 把 hook 投递层的注入策略从 adapter 硬编码/环境变量，抬成拓扑配置 `cli.hook.injection` 的**确定性投影基建**——让 `validate` 能校验它、`x-kb injection-policy` 能投影它、`policyVersion` 能盖进 recall-trace 供反推。本轮**只做 CLI 侧**，不改任何 adapter 运行时行为。

**Architecture:** 遵循 x-kb「CLI 做确定性计算、AI/adapter 只执行」的分工。新增一份 adapter×kind **能力矩阵常量**（地面真相，住代码）+ 一个**纯投影解析器**（`resolveInjectionPolicy`：baseline 深合并命中的 override，再与能力矩阵求交，吐每 kind 的 `{mode, events, 阈值/scope}`）+ 一个薄 CLI 包装动词。校验、投影、trace 三者复用同一份纯解析器与常量。此结构 1:1 镜像既有 `lib/inspect.mjs`（纯 `projectTopology` + IO 包装 `inspectTopology`）。

**Tech Stack:** Node ESM（`.mjs`）、`yaml` 解析、手写 schema 校验（push 中文错误串到数组、空数组=通过）、纯 `node:assert/strict` 测试（每文件 `ok/bad` 计数器，`node tests/X.test.mjs` 直跑）。无测试框架、无 JSON-schema 库。

**真相源文档：**
- 设计（本 plan 的 spec）：`docs/design/2026-07-20-injection-policy-topologization-design.md`
- override 选择器标准：`docs/design/2026-07-20-overrides-target-selector.md`
- 架构·何点注何物：`docs/architecture/injection-contract.md`

---

## 决策（执行前请审阅；与设计文档的偏离都记在此）

**D1 — 配置块落 `cli.hook.injection`（非设计字面的根级 `hook:`）。**
设计 §3 把 `hook:` 放在**根级**。但代码地面真相：`cli/lib/kb-topology-extends.mjs` 的 `mergeTopology`（:184-199）把 extends 合并结果**硬编码为 `{version, skills, cli}`**，任何根级新键在派生文件 `extends base` 展开后会被**静默丢弃**；且既有的跨切面配置 `cli.trace` / `cli.enable` 全部住 `cli` 下、`resolveTracePath`/`isTraceEnabled` 也读 `topology.cli.trace.*`。为不动「根级只有三段」这一处处被断言的承重不变量、并与既有约定一致，本 plan 落 `cli.hook.injection`，**完整保留设计 §3 的 `injection` 子块形状与语义**。若你坚持根级 `hook:`，需额外改 `mergeTopology`＋根键校验＋多处 header 注释——成本更高、对弱模型执行者风险更大。**默认走 `cli.hook`。**

**D2 — 能力矩阵常量落 `extension/core/injection-capability.mjs`**（设计 §四明列此路径，与纯 reducer `kb-debt-core.mjs` 同层的 host-agnostic 共享内核）。CLI 侧经相对路径 `../../extension/core/injection-capability.mjs` import 这份**零依赖冻结常量**。它是 v1 唯一 adapter→CLI 方向的 import，语义正当（capability=共享内核真相）。

**D3 — 能力矩阵按 adapter 当前**已接线**代码写实**（v1）：`pi nudge/flowGate` = 未接（P1）、`kimi staleness/nudge` = 未接（P3）。后续 adapter 迁移接线后再翻正对应条目。本 plan **不改 adapter 运行时**——`kb-debt-core.mjs` 的 `DEFAULT_CONFIG`、`kb-debt-hook.mjs` 的 `KB_DEBT_EMIT`/`KB_FLOW_NUDGE` 等一律不动。

**D4 — schema 形状遵循注入设计 §3**：各 kind 直接挂 `injection:` 下、`policyVersion` 为兄弟标量、每 kind 内联 `override:` 列表。**不采用** overrides 文档 §10 草图里的 `defaults:` 包一层（两文档此处不一致，以注入设计 §3 的详表为准）。

**D5 — `situation` 维**：解析器三维（host/model/situation）对称实现，但 overrides §八 的「situation 可检测性矩阵 + validate 拦测不到的 situation」属 overrides 通用标准的实现，**本 plan 不含**（v1 base 块也不用 situation）。`when.situation` 结构上被接受、参与合并，可检测性不强校验。

---

## File Structure

**新建：**
- `extension/core/injection-capability.mjs` — 能力矩阵常量 `INJECTION_CAPABILITY` + `INJECTION_KINDS` / `STATEFUL_KINDS` / `INJECTION_HOSTS`。唯一职责：adapter×kind 地面真相。
- `cli/lib/kb-injection-policy.mjs` — 纯逻辑：`resolveInjectionPolicy`（投影）+ `validateInjectionPolicy`（4 条交叉校验）+ 内部 `resolveKindConfig`/`deepMerge`/`matchSpecificity`。零 IO、可注入、确定性可测。
- `cli/commands/kb-injection-policy.mjs` — CLI 动词包装 `runInjectionPolicyCli(args, opts)`（解析 `--adapter/--model/--situation`、load 拓扑、调纯解析器、输出 JSON/人读）。
- `tests/injection-policy.test.mjs` — 覆盖能力矩阵、解析器、交叉校验、CLI 动词。

**修改：**
- `cli/lib/kb-topology.mjs` — `validateTopologySchema` 增 `cli.hook` **结构形状**校验（类型/键，紧跟 `cli.trace` 块之后）。
- `cli/lib/kb-topology-extends.mjs` — `mergeCli` 增 `cli.hook` 深合并（让配置块经 extends 存活）+ 局部 `deepMergePlain` 助手。
- `cli/domain/kb-topology-validate.mjs` — `validateTopologyExtended` 尾部调 `validateInjectionPolicy`（**语义**交叉校验）。
- `cli/lib/kb-trace.mjs` — `traceRecall` 记录体加 `policyVersion`（读 `topology.cli.hook.injection.policyVersion`）。
- `.kb-topology.base.yaml` — `cli:` 下加 `hook.injection` 块（v1 真相源，须过 validate）+ 头注释。
- `package.json` — 加 `test:injection-policy` 脚本并挂进 `check` 链。
- `tests/topology.test.mjs` / `tests/trace.test.mjs` / `tests/cli.test.mjs` — 各补少量断言（见对应 task）。

**任务依赖顺序**：Task 1（矩阵）→ Task 2（解析器，依赖矩阵）→ Task 3（schema 结构）→ Task 4（extends 合并）→ Task 5（交叉校验，依赖 2）→ Task 6（动词，依赖 2）→ Task 7（trace）→ Task 8（base 块，依赖 3/4/5）→ Task 9（挂 check、全绿）。

---

## Task 1: 能力矩阵常量

**Files:**
- Create: `extension/core/injection-capability.mjs`
- Test: `tests/injection-policy.test.mjs`（新建，本 task 起头）

- [ ] **Step 1: 写失败测试（新建测试文件头 + 矩阵断言）**

创建 `tests/injection-policy.test.mjs`：

```js
#!/usr/bin/env node
/**
 * @file injection-policy.test.mjs — 注入策略投影基建（能力矩阵 + 纯解析器 + 交叉校验 + CLI 动词）确定性测试
 * @module tests/injection-policy
 *
 * 用法: node tests/injection-policy.test.mjs  （或 pnpm run test:injection-policy）
 */

import assert from 'node:assert/strict';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  INJECTION_CAPABILITY,
  INJECTION_KINDS,
  STATEFUL_KINDS,
  INJECTION_HOSTS,
} from '../extension/core/injection-capability.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const cli = join(kbRoot, 'cli', 'kb-cli.mjs');

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// 1. 能力矩阵形状：三 host、五 kind；v1 已接线断言写死
try {
  assert.deepEqual(INJECTION_KINDS, ['bootstrap', 'menu', 'staleness', 'nudge', 'flowGate']);
  assert.deepEqual(INJECTION_HOSTS, ['claude', 'pi', 'kimi']);
  assert.equal(STATEFUL_KINDS.has('staleness'), true);
  assert.equal(STATEFUL_KINDS.has('nudge'), true);
  assert.equal(STATEFUL_KINDS.has('bootstrap'), false);
  // v1 已接线真相（设计 §四 + D3）
  assert.equal(INJECTION_CAPABILITY.claude.nudge.supported, true);
  assert.deepEqual(INJECTION_CAPABILITY.claude.nudge.allowedScopes, ['session']);
  assert.equal(INJECTION_CAPABILITY.pi.staleness.supported, true);
  assert.equal(INJECTION_CAPABILITY.pi.nudge.supported, false);      // P1 未接
  assert.equal(INJECTION_CAPABILITY.pi.flowGate.supported, false);   // P1 未接
  assert.equal(INJECTION_CAPABILITY.kimi.staleness.supported, false); // P3 未接
  assert.equal(INJECTION_CAPABILITY.kimi.flowGate.supported, true);
  assert.deepEqual(INJECTION_CAPABILITY.pi.staleness.allowedEvents, { inject: ['context'], account: ['agent_end'] });
  ok('能力矩阵形状与 v1 已接线真相');
} catch (e) { bad('能力矩阵形状', e); }
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/injection-policy.test.mjs`
Expected: FAIL —— `Cannot find module '../extension/core/injection-capability.mjs'`。

- [ ] **Step 3: 写能力矩阵常量**

创建 `extension/core/injection-capability.mjs`：

```js
/**
 * @file injection-capability.mjs — 注入能力矩阵（adapter × kind 地面真相）
 * @module extension/core/injection-capability
 *
 * 反映各 adapter 代码「真能做什么」：哪个 (host, kind) 已接线、允许哪些宿主事件（角色→事件白名单）、
 * 允许哪些 scope。这是配置改不动的地面真相——代码变它变、配置只读；与 `cli.hook.injection` 配置的
 * 「取值意图」正交（supported=能力事实、enabled=意图）。见
 * docs/design/2026-07-20-injection-policy-topologization-design.md §四。
 *
 * v1 只写实各 adapter 当前已接线的能力（pi nudge/flowGate 未接、kimi staleness/nudge 未接）；
 * 后续 adapter 迁移接线后同步翻正对应条目。纯常量、零依赖、Object.freeze 冻结。
 */

/** 注入 kind 全集（顺序即投影输出顺序）。 */
export const INJECTION_KINDS = Object.freeze([
  'bootstrap', 'menu', 'staleness', 'nudge', 'flowGate',
]);

/** 有状态 kind（enabled:false → shadow：reducer 照算记账、不 emit）。其余为无状态（false → off）。 */
export const STATEFUL_KINDS = Object.freeze(new Set(['staleness', 'nudge']));

/**
 * adapter × kind → 能力条目：
 * - supported: adapter 代码当前是否已接该 kind；
 * - allowedEvents: 角色 → 允许的宿主事件白名单（配置 events 须为其子集）；
 * - allowedScopes: 仅 nudge 有意义，允许的 scope 集。
 */
export const INJECTION_CAPABILITY = Object.freeze({
  claude: {
    bootstrap: { supported: true, allowedEvents: { emit: ['SessionStart'] } },
    menu: { supported: true, allowedEvents: { emit: ['SessionStart'] } },
    staleness: { supported: true, allowedEvents: { inject: ['Stop'], account: ['Stop'] } },
    nudge: { supported: true, allowedEvents: { check: ['Stop'] }, allowedScopes: ['session'] },
    flowGate: { supported: true, allowedEvents: { gate: ['PreToolUse'] } },
  },
  pi: {
    bootstrap: { supported: true, allowedEvents: { emit: ['context'] } },
    menu: { supported: true, allowedEvents: { emit: ['context'] } },
    staleness: { supported: true, allowedEvents: { inject: ['context'], account: ['agent_end'] } },
    nudge: { supported: false, allowedEvents: {} },   // P1：能力有、adapter 未接
    flowGate: { supported: false, allowedEvents: {} }, // P1：能力有、adapter 未接
  },
  kimi: {
    bootstrap: { supported: true, allowedEvents: { emit: ['UserPromptSubmit'] } },
    menu: { supported: true, allowedEvents: { emit: ['UserPromptSubmit'] } },
    staleness: { supported: false, allowedEvents: {} }, // P3：Stop 无 transcript，turns 待解锁
    nudge: { supported: false, allowedEvents: {} },     // P3：Stop 未接、global 降级待接
    flowGate: { supported: true, allowedEvents: { gate: ['PreToolUse'] } },
  },
});

/** 投影/校验支持的 adapter（host）全集 = 能力矩阵 keys。 */
export const INJECTION_HOSTS = Object.freeze(Object.keys(INJECTION_CAPABILITY));
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node tests/injection-policy.test.mjs`
Expected: `OK   能力矩阵形状与 v1 已接线真相`，末尾 `1 passed, 0 failed`（脚本收尾计数见 Task 6 Step 补的 summary 行；本 task 先只看无 FAIL）。

- [ ] **Step 5: Commit**

```bash
git add extension/core/injection-capability.mjs tests/injection-policy.test.mjs
git commit -m "feat(injection): adapter×kind 能力矩阵常量（地面真相）"
```

---

## Task 2: 纯投影解析器 `resolveInjectionPolicy`

**Files:**
- Create: `cli/lib/kb-injection-policy.mjs`
- Test: `tests/injection-policy.test.mjs`（追加）

- [ ] **Step 1: 写失败测试（解析器行为）**

在 `tests/injection-policy.test.mjs` 末尾追加 import 与用例。先在文件顶部 import 段补：

```js
import { resolveInjectionPolicy, resolveKindConfig } from '../cli/lib/kb-injection-policy.mjs';
```

再在末尾追加：

```js
/** 构造一份最小含 cli.hook.injection 的拓扑对象（仅解析器所需字段）。 */
function topoWith(injection) {
  return { cli: { hook: { injection } } };
}

const BASE_INJECTION = {
  policyVersion: '2026-07-20.a',
  bootstrap: { enabled: true },
  menu: { enabled: true },
  staleness: {
    enabled: false, volumeUnit: 'turns', armThreshold: 6, hardThreshold: 15, cooldownTurns: 1,
    override: [
      { when: { host: 'claude' }, volumeUnit: 'bytes', armThreshold: 8192, hardThreshold: 24576, events: { inject: 'Stop', account: 'Stop' } },
      { when: { host: 'claude', model: 'claude-haiku-4-5' }, enabled: true },
      { when: { host: 'pi' }, enabled: true, events: { inject: 'context', account: 'agent_end' } },
    ],
  },
  nudge: { enabled: true, stallTicks: 2, scope: 'session', events: { check: 'Stop' } },
  flowGate: { enabled: true, events: { gate: 'PreToolUse' } },
};

// 2. mode 三态：enabled×supported×有无状态
try {
  const p = resolveInjectionPolicy(topoWith(BASE_INJECTION), { host: 'claude' }, INJECTION_CAPABILITY);
  assert.equal(p.policyVersion, '2026-07-20.a');
  assert.equal(p.kinds.bootstrap.mode, 'emit');                 // enabled:true & supported
  assert.equal(p.kinds.staleness.mode, 'shadow');               // enabled:false & 有状态 & supported
  assert.equal(p.kinds.staleness.thresholds.volumeUnit, 'bytes'); // claude override 生效
  assert.equal(p.kinds.staleness.thresholds.arm, 8192);
  assert.equal(p.kinds.staleness.thresholds.hard, 24576);
  assert.deepEqual(p.kinds.staleness.events, { inject: 'Stop', account: 'Stop' });
  assert.equal(p.kinds.nudge.mode, 'emit');
  assert.equal(p.kinds.nudge.scope, 'session');
  ok('解析器 claude：mode 三态 + override 深合并');
} catch (e) { bad('解析器 claude', e); }

// 3. 能力求交：不支持点 → mode off（无论 enabled）
try {
  const pPi = resolveInjectionPolicy(topoWith(BASE_INJECTION), { host: 'pi' }, INJECTION_CAPABILITY);
  assert.equal(pPi.kinds.staleness.mode, 'emit');               // pi override enabled:true & supported
  assert.deepEqual(pPi.kinds.staleness.events, { inject: 'context', account: 'agent_end' });
  assert.equal(pPi.kinds.nudge.mode, 'off');                    // pi nudge 未接 → off（虽 baseline enabled:true）
  assert.equal(pPi.kinds.nudge.supported, false);
  assert.equal(pPi.kinds.flowGate.mode, 'off');                 // pi flowGate 未接
  const pKimi = resolveInjectionPolicy(topoWith(BASE_INJECTION), { host: 'kimi' }, INJECTION_CAPABILITY);
  assert.equal(pKimi.kinds.staleness.mode, 'off');              // kimi staleness 未接（有状态但 unsupported → off）
  assert.equal(pKimi.kinds.flowGate.mode, 'emit');              // kimi flowGate 已接
  ok('解析器：能力求交，不支持点 → off');
} catch (e) { bad('解析器能力求交', e); }

// 4. 最具体者胜：model 维覆盖 host 维
try {
  const p = resolveInjectionPolicy(topoWith(BASE_INJECTION), { host: 'claude', model: 'claude-haiku-4-5' }, INJECTION_CAPABILITY);
  assert.equal(p.kinds.staleness.mode, 'emit');                 // haiku override enabled:true（1 维 host + 2 维 host×model，后者更具体）
  assert.equal(p.kinds.staleness.thresholds.volumeUnit, 'bytes'); // host:claude 的 volumeUnit 仍被继承（haiku 未覆盖）
  ok('解析器：最具体者胜（model 维叠加 host 维）');
} catch (e) { bad('解析器最具体者胜', e); }

// 5. resolveKindConfig 纯合并单元：省略维=*、按 specificity 升序
try {
  const kc = {
    enabled: false,
    override: [
      { when: {}, enabled: true },                       // 0 维：匹配任意
      { when: { host: 'pi' }, stallTicks: 9 },           // 1 维
    ],
  };
  const eff = resolveKindConfig(kc, { host: 'pi' });
  assert.equal(eff.enabled, true);                       // 0 维 override 命中
  assert.equal(eff.stallTicks, 9);                       // 1 维 override 命中
  const effClaude = resolveKindConfig(kc, { host: 'claude' });
  assert.equal(effClaude.enabled, true);
  assert.equal(effClaude.stallTicks, undefined);         // host:pi 不命中 claude
  ok('resolveKindConfig：省略维=*、specificity 升序合并');
} catch (e) { bad('resolveKindConfig', e); }
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/injection-policy.test.mjs`
Expected: FAIL —— `Cannot find module '../cli/lib/kb-injection-policy.mjs'`。

- [ ] **Step 3: 写纯解析器**

创建 `cli/lib/kb-injection-policy.mjs`：

```js
/**
 * @file kb-injection-policy.mjs — 注入策略投影 + 交叉校验（纯逻辑）
 * @module cli/lib/kb-injection-policy
 *
 * 把拓扑的 `cli.hook.injection` 配置块，按运行时身份 (host, model, situation) 投影成每个 adapter
 * 必须遵守的「有效策略」：per-kind {mode, events, 已解析阈值/scope}。纯函数：注入 topology + capability，
 * 零 IO、确定性可测（同拓扑+同能力矩阵 → 同输出）。见
 * docs/design/2026-07-20-injection-policy-topologization-design.md §五 与
 * docs/design/2026-07-20-overrides-target-selector.md §六（最具体者胜）。
 */
import {
  INJECTION_KINDS,
  STATEFUL_KINDS,
  INJECTION_HOSTS,
  INJECTION_CAPABILITY,
} from '../../extension/core/injection-capability.mjs';

/** 读注入配置块（cli.hook.injection）；缺失返回 {}。 */
export function getInjectionConfig(topology) {
  return topology?.cli?.hook?.injection ?? {};
}

/** 深合并：plain object 递归合并（右覆盖左）；数组与标量整体替换。 */
function deepMerge(base, over) {
  if (over === undefined) return base;
  if (base === undefined) return over;
  const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!isPlain(base) || !isPlain(over)) return over;
  const out = { ...base };
  for (const k of Object.keys(over)) out[k] = deepMerge(base[k], over[k]);
  return out;
}

/** 一维是否命中：省略或 '*' 匹配任意；否则须等于运行时值。 */
function dimMatches(whenVal, runtimeVal) {
  if (whenVal === undefined || whenVal === '*') return true;
  return whenVal === runtimeVal;
}

/** override.when 是否命中 target；命中返回 specificity（非 * 维数），否则 -1。 */
function matchSpecificity(when = {}, target) {
  let spec = 0;
  for (const d of ['host', 'model', 'situation']) {
    if (!dimMatches(when?.[d], target[d])) return -1;
    if (when?.[d] !== undefined && when[d] !== '*') spec += 1;
  }
  return spec;
}

/**
 * 把某 kind 的 baseline 深合并所有命中的 override（按 specificity 升序、同 spec 声明靠后者胜）。
 * @param {object} kindCfg - injection[kind]（含 override 列表）
 * @param {{host?:string, model?:string, situation?:string}} target
 * @returns {object} 有效字段（不含 override）
 */
export function resolveKindConfig(kindCfg = {}, target = {}) {
  const { override, ...baseline } = kindCfg ?? {};
  const hits = [];
  (Array.isArray(override) ? override : []).forEach((o, i) => {
    const spec = matchSpecificity(o?.when, target);
    if (spec >= 0) hits.push({ o, spec, i });
  });
  hits.sort((a, b) => (a.spec - b.spec) || (a.i - b.i));
  let eff = baseline;
  for (const { o } of hits) {
    const { when, ...fields } = o;
    eff = deepMerge(eff, fields);
  }
  return eff;
}

/** enabled × supported × 有无状态 → 三态动作 mode。 */
function deriveMode(kind, enabled, supported) {
  if (!supported) return 'off';
  if (enabled) return 'emit';
  return STATEFUL_KINDS.has(kind) ? 'shadow' : 'off';
}

/**
 * 投影：对每个 kind 求有效策略。
 * @param {object} topology
 * @param {{host:string, model?:string, situation?:string}} target
 * @param {object} [capability=INJECTION_CAPABILITY]
 * @returns {{policyVersion:(string|null), kinds:Record<string,object>}}
 */
export function resolveInjectionPolicy(topology, target, capability = INJECTION_CAPABILITY) {
  const cfg = getInjectionConfig(topology);
  const hostCap = capability[target.host] ?? {};
  const kinds = {};
  for (const kind of INJECTION_KINDS) {
    const eff = resolveKindConfig(cfg[kind], target);
    const cap = hostCap[kind] ?? { supported: false, allowedEvents: {} };
    const supported = cap.supported === true;
    const out = { supported, mode: deriveMode(kind, eff.enabled === true, supported) };
    if (eff.events !== undefined) out.events = eff.events;
    if (kind === 'staleness') {
      out.thresholds = {
        volumeUnit: eff.volumeUnit ?? 'turns',
        arm: eff.armThreshold,
        hard: eff.hardThreshold,
        cooldown: eff.cooldownTurns ?? 1,
      };
    }
    if (kind === 'nudge') {
      out.stallTicks = eff.stallTicks ?? 2;
      out.scope = eff.scope ?? 'session';
    }
    kinds[kind] = out;
  }
  return { policyVersion: cfg.policyVersion ?? null, kinds };
}

/**
 * 交叉校验注入配置块（设计 §四 4 条规则）。纯函数、返回中文错误串数组（空=通过）。
 * R1：override 显式把 enabled:true 写到不支持点 → 报错；
 * R2：已接点有效 events 各角色映射须在 allowedEvents 白名单内；
 * R3：staleness 阈值边界（arm≥0、hard≥arm）、nudge stallTicks≥1；
 * R4：nudge scope 须在 allowedScopes 内。
 * @param {object} topology
 * @param {object} [capability=INJECTION_CAPABILITY]
 * @returns {string[]}
 */
export function validateInjectionPolicy(topology, capability = INJECTION_CAPABILITY) {
  const cfg = getInjectionConfig(topology);
  const errors = [];
  if (!cfg || Object.keys(cfg).length === 0) return errors; // 无块 → 无可校验

  // R1：显式 override 碰不支持点（中立基线 host=* 不算「碰」，能力求交自然 off）。
  for (const kind of INJECTION_KINDS) {
    const kc = cfg[kind];
    for (const o of (Array.isArray(kc?.override) ? kc.override : [])) {
      const h = o?.when?.host;
      if (h === undefined || h === '*') continue;
      const cap = capability[h]?.[kind];
      if ((!cap || cap.supported !== true) && o?.enabled === true) {
        errors.push(`hook.injection.${kind}.override when.host=${h} 试图 enabled:true 一个不支持点 (${h}, ${kind})`);
      }
    }
  }

  // R2/R3/R4：对每个已接 (host, kind) 解析有效策略再校验。
  for (const host of INJECTION_HOSTS) {
    const policy = resolveInjectionPolicy(topology, { host }, capability);
    for (const kind of INJECTION_KINDS) {
      const cap = capability[host][kind];
      if (!cap || cap.supported !== true) continue; // 不支持点不校验 events/阈值/scope
      const eff = policy.kinds[kind];
      // R2
      for (const [role, evt] of Object.entries(eff.events ?? {})) {
        const allowed = cap.allowedEvents?.[role] ?? [];
        if (!allowed.includes(evt)) {
          errors.push(`hook.injection.${kind} 在 ${host} 的 events.${role}=${evt} 不在允许集 [${allowed.join(', ')}]`);
        }
      }
      // R3
      if (kind === 'staleness') {
        const { arm, hard } = eff.thresholds;
        if (arm != null && arm < 0) errors.push(`hook.injection.staleness 在 ${host} 的 armThreshold 不可为负: ${arm}`);
        if (arm != null && hard != null && hard < arm) {
          errors.push(`hook.injection.staleness 在 ${host} 的 hardThreshold(${hard}) < armThreshold(${arm})`);
        }
      }
      if (kind === 'nudge') {
        if (eff.stallTicks != null && eff.stallTicks < 1) {
          errors.push(`hook.injection.nudge 在 ${host} 的 stallTicks 须 ≥1: ${eff.stallTicks}`);
        }
        // R4
        const scopes = cap.allowedScopes ?? [];
        if (eff.scope != null && scopes.length > 0 && !scopes.includes(eff.scope)) {
          errors.push(`hook.injection.nudge 在 ${host} 的 scope=${eff.scope} 不在允许集 [${scopes.join(', ')}]`);
        }
      }
    }
  }
  return errors;
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node tests/injection-policy.test.mjs`
Expected: 用例 2-5 全 `OK`，无 `FAIL`。

- [ ] **Step 5: Commit**

```bash
git add cli/lib/kb-injection-policy.mjs tests/injection-policy.test.mjs
git commit -m "feat(injection): 纯投影解析器 resolveInjectionPolicy + validateInjectionPolicy"
```

---

## Task 3: `cli.hook.injection` 结构 schema 校验

**Files:**
- Modify: `cli/lib/kb-topology.mjs`（`validateTopologySchema` 内，`cli.trace` 块之后 :258）
- Test: `tests/injection-policy.test.mjs`（追加）

- [ ] **Step 1: 写失败测试（结构 schema）**

在 `tests/injection-policy.test.mjs` 顶部 import 段补：

```js
import { validateTopologySchema } from '../cli/lib/kb-topology.mjs';
```

末尾追加。构造一份**结构合法的完整 topology**（复用既有 example 最小骨架 + hook 块）比较繁琐，这里改为**直接单测 `validateTopologySchema` 只关心 hook 段报错**——它对 hook 段独立报错、不依赖其它段是否齐全（其它段的缺失错误一并返回，我们只断言 hook 相关错误的有/无）：

```js
/** 断言 errors 里有含 substr 的条目。 */
const hasErr = (errors, substr) => errors.some((e) => e.includes(substr));

// 6. hook 段结构 schema：类型/未知 kind/override 形状
try {
  const good = validateTopologySchema({ version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, flow: { machines: [] }, scenarios: [], hook: { injection: { policyVersion: 'v', staleness: { enabled: false, override: [{ when: { host: 'pi' } }] } } } } });
  assert.equal(hasErr(good, 'hook.injection'), false, 'hook 段结构合法不应报 hook 错误');

  const badType = validateTopologySchema({ version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, flow: { machines: [] }, scenarios: [], hook: { injection: 'nope' } } });
  assert.equal(hasErr(badType, 'cli.hook.injection 必须是对象'), true);

  const badKind = validateTopologySchema({ version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, flow: { machines: [] }, scenarios: [], hook: { injection: { frobnicate: {} } } } });
  assert.equal(hasErr(badKind, '未知 kind: frobnicate'), true);

  const badEnabled = validateTopologySchema({ version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, flow: { machines: [] }, scenarios: [], hook: { injection: { staleness: { enabled: 'yes' } } } } });
  assert.equal(hasErr(badEnabled, 'staleness.enabled 必须是布尔'), true);

  const badOverride = validateTopologySchema({ version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, flow: { machines: [] }, scenarios: [], hook: { injection: { nudge: { override: [{ stallTicks: 3 }] } } } } });
  assert.equal(hasErr(badOverride, 'override 条目缺少 when'), true);
  ok('hook.injection 结构 schema：类型/未知 kind/enabled/override 形状');
} catch (e) { bad('hook 结构 schema', e); }
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/injection-policy.test.mjs`
Expected: FAIL —— `hasErr(..., 'cli.hook.injection 必须是对象')` 为 false（尚无校验）。

- [ ] **Step 3: 加结构 schema 校验**

在 `cli/lib/kb-topology.mjs` 的 `validateTopologySchema` 内，紧跟 `cli.trace` 校验块（当前 :250-258）之后、`if (!cli.router)`（:259）之前，插入：

```js
  if ('hook' in cli) {
    const hook = cli.hook;
    if (!hook || typeof hook !== 'object' || Array.isArray(hook)) {
      errors.push('cli.hook 必须是对象');
    } else if ('injection' in hook) {
      const inj = hook.injection;
      if (!inj || typeof inj !== 'object' || Array.isArray(inj)) {
        errors.push('cli.hook.injection 必须是对象');
      } else {
        // policyVersion 为兄弟标量；其余键须是已知 kind。
        if ('policyVersion' in inj && typeof inj.policyVersion !== 'string') {
          errors.push('cli.hook.injection.policyVersion 必须是字符串');
        }
        const KNOWN_KINDS = ['bootstrap', 'menu', 'staleness', 'nudge', 'flowGate'];
        for (const k of Object.keys(inj)) {
          if (k === 'policyVersion') continue;
          if (!KNOWN_KINDS.includes(k)) { errors.push(`cli.hook.injection 未知 kind: ${k}`); continue; }
          const kc = inj[k];
          if (!kc || typeof kc !== 'object' || Array.isArray(kc)) {
            errors.push(`cli.hook.injection.${k} 必须是对象`); continue;
          }
          if ('enabled' in kc && typeof kc.enabled !== 'boolean') {
            errors.push(`cli.hook.injection.${k}.enabled 必须是布尔`);
          }
          if ('override' in kc && !Array.isArray(kc.override)) {
            errors.push(`cli.hook.injection.${k}.override 必须是数组`);
          }
          for (const o of (Array.isArray(kc.override) ? kc.override : [])) {
            if (!o || typeof o !== 'object' || Array.isArray(o)) {
              errors.push(`cli.hook.injection.${k}.override 条目必须是对象`); continue;
            }
            if (!o.when || typeof o.when !== 'object' || Array.isArray(o.when)) {
              errors.push(`cli.hook.injection.${k}.override 条目缺少 when 对象`);
            }
          }
        }
      }
    }
  }
```

> 说明：本块只做**结构形状**校验（类型/键/形状），语义交叉校验（supported/events 白名单/阈值边界）在 Task 5 的 `validateInjectionPolicy` 里（对齐既有 schema 层 vs extended 层分工）。

- [ ] **Step 4: 跑测试确认通过**

Run: `node tests/injection-policy.test.mjs`
Expected: 用例 6 `OK`。

- [ ] **Step 5: 回归既有 schema 测试**

Run: `node tests/topology.test.mjs`
Expected: 全绿（未引入回归；新增分支仅在 `'hook' in cli` 时进入）。

- [ ] **Step 6: Commit**

```bash
git add cli/lib/kb-topology.mjs tests/injection-policy.test.mjs
git commit -m "feat(injection): cli.hook.injection 结构 schema 校验"
```

---

## Task 4: extends 合并保留 `cli.hook`

**Files:**
- Modify: `cli/lib/kb-topology-extends.mjs`（`mergeCli` :148-177 + 新增 `deepMergePlain`）
- Test: `tests/injection-policy.test.mjs`（追加）

- [ ] **Step 1: 写失败测试（合并存活）**

在 `tests/injection-policy.test.mjs` 顶部 import 段补：

```js
import { mergeTopology } from '../cli/lib/kb-topology-extends.mjs';
```

末尾追加：

```js
// 7. extends 合并：cli.hook 经 mergeTopology 存活 + 深合并（派生只写 policyVersion 也保留 base 块）
try {
  const base = { version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, scenarios: [], hook: { injection: { policyVersion: 'a', nudge: { enabled: true, stallTicks: 2 } } } } };
  const derived = { version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, scenarios: [], hook: { injection: { policyVersion: 'b' } } } };
  const { data, errors } = mergeTopology(base, derived);
  assert.deepEqual(errors, []);
  assert.equal(data.cli.hook.injection.policyVersion, 'b', '派生覆盖 policyVersion');
  assert.equal(data.cli.hook.injection.nudge.enabled, true, 'base 的 nudge 块深合并存活');
  assert.equal(data.cli.hook.injection.nudge.stallTicks, 2);

  // 两侧皆无 hook → 不平白加 hook 键（保护既有 deepEqual 断言）
  const plain = mergeTopology(
    { version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, scenarios: [] } },
    { version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, scenarios: [] } },
  );
  assert.equal('hook' in plain.data.cli, false, '两侧无 hook 时不产出该键');
  ok('extends：cli.hook 深合并存活 + 缺省不加键');
} catch (e) { bad('extends cli.hook 合并', e); }
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/injection-policy.test.mjs`
Expected: FAIL —— `data.cli.hook` 为 `undefined`（`mergeCli` 丢弃 hook）。

- [ ] **Step 3: 改 `mergeCli` 带上 `cli.hook`**

在 `cli/lib/kb-topology-extends.mjs`，`dedupe`（:16-24）附近或文件靠上处，新增局部深合并助手：

```js
/** 递归合并 plain object（右覆盖左）；数组与标量整体替换。供 cli.hook 等自由嵌套配置经 extends 存活。 */
function deepMergePlain(base, over) {
  if (over === undefined) return base;
  if (base === undefined) return over;
  const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!isPlain(base) || !isPlain(over)) return over;
  const out = { ...base };
  for (const k of Object.keys(over)) out[k] = deepMergePlain(base[k], over[k]);
  return out;
}
```

然后在 `mergeCli` 里、`cli.trace` 合并块（:173-175）之后、`return { cli: merged, errors }`（:176）之前，插入：

```js
  // cli.hook（注入策略等 hook 域配置）经 extends 存活：深合并子段（injection 块含 kind/override/policyVersion）；
  // 两侧皆无则省略该键（保持既有 deepEqual 断言不被平白加键破坏）。数组（如 override 列表）整体替换。
  if (base.hook !== undefined || derived.hook !== undefined) {
    merged.hook = deepMergePlain(base.hook, derived.hook);
  }
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node tests/injection-policy.test.mjs`
Expected: 用例 7 `OK`。

- [ ] **Step 5: 回归 extends 测试**

Run: `node tests/topology-extends.test.mjs`
Expected: 全绿（`hook` 仅在任一侧声明时才产出，不破坏既有无 hook 的 deepEqual 断言）。

- [ ] **Step 6: Commit**

```bash
git add cli/lib/kb-topology-extends.mjs tests/injection-policy.test.mjs
git commit -m "feat(injection): extends 合并保留 cli.hook（深合并存活）"
```

---

## Task 5: `validate` 语义交叉校验接线

**Files:**
- Modify: `cli/domain/kb-topology-validate.mjs`（`validateTopologyExtended` :39-157）
- Test: `tests/injection-policy.test.mjs`（追加）

- [ ] **Step 1: 写失败测试（交叉校验经 validateTopologyExtended 生效）**

在 `tests/injection-policy.test.mjs` 顶部 import 段补：

```js
import { validateTopologyExtended } from '../cli/domain/kb-topology-validate.mjs';
```

末尾追加。构造**结构合法的最小完整 topology**（含必填段），只变化 hook 块：

```js
/** 最小结构合法 topology + 给定 injection 块。 */
function fullTopo(injection) {
  return {
    version: 2, skills: {},
    cli: {
      router: 'kb-routing', nodes: {}, flow: { machines: [] }, scenarios: [],
      hook: { injection },
    },
  };
}

// 8. 交叉校验经 validateTopologyExtended 生效：R1 不支持点 enabled:true
try {
  const bad1 = validateTopologyExtended(fullTopo({ nudge: { enabled: true, override: [{ when: { host: 'pi' }, enabled: true }] } }));
  assert.equal(hasErr(bad1, '不支持点 (pi, nudge)'), true, 'R1：pi nudge 未接却 override enabled:true');

  // R2：已接点 events 越白名单
  const bad2 = validateTopologyExtended(fullTopo({ flowGate: { enabled: true, override: [{ when: { host: 'kimi' }, events: { gate: 'Stop' } }] } }));
  assert.equal(hasErr(bad2, 'events.gate=Stop 不在允许集'), true, 'R2：kimi flowGate 只允许 PreToolUse');

  // R3：hard < arm
  const bad3 = validateTopologyExtended(fullTopo({ staleness: { enabled: false, armThreshold: 20, hardThreshold: 5, override: [{ when: { host: 'claude' }, events: { inject: 'Stop', account: 'Stop' } }] } }));
  assert.equal(hasErr(bad3, 'hardThreshold(5) < armThreshold(20)'), true, 'R3：hard<arm');

  // R4：nudge scope 越 allowedScopes
  const bad4 = validateTopologyExtended(fullTopo({ nudge: { enabled: true, scope: 'global', events: { check: 'Stop' } } }));
  assert.equal(hasErr(bad4, 'scope=global 不在允许集'), true, 'R4：claude nudge 仅 session');

  // 合法块不报 hook 错误
  const good = validateTopologyExtended(fullTopo({ staleness: { enabled: false, override: [{ when: { host: 'claude' }, events: { inject: 'Stop', account: 'Stop' } }, { when: { host: 'pi' }, enabled: true, events: { inject: 'context', account: 'agent_end' } }] } }));
  assert.equal(good.some((e) => e.includes('hook.injection')), false, '合法块无 hook 交叉校验错误');
  ok('validate 交叉校验：R1/R2/R3/R4 + 合法放行');
} catch (e) { bad('validate 交叉校验', e); }
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/injection-policy.test.mjs`
Expected: FAIL —— `hasErr(..., '不支持点 (pi, nudge)')` 为 false（尚未接线）。

- [ ] **Step 3: 接线交叉校验**

在 `cli/domain/kb-topology-validate.mjs` 顶部 import 段（:9-10 附近）补：

```js
import { validateInjectionPolicy } from '../lib/kb-injection-policy.mjs';
```

在 `validateTopologyExtended` 的 `return errors;`（当前 :156）之前，插入：

```js
  // 注入策略块（cli.hook.injection）语义交叉校验（supported / events 白名单 / 阈值 / scope）。
  // 结构形状已由 validateTopologySchema 兜底；此处只做「能力求交」层面的语义检查。
  errors.push(...validateInjectionPolicy(root));
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node tests/injection-policy.test.mjs`
Expected: 用例 8 `OK`。

- [ ] **Step 5: 回归**

Run: `node tests/topology.test.mjs`
Expected: 全绿（既有拓扑无 hook 块 → `validateInjectionPolicy` 早返回空数组，零影响）。

- [ ] **Step 6: Commit**

```bash
git add cli/domain/kb-topology-validate.mjs tests/injection-policy.test.mjs
git commit -m "feat(injection): validate 接入注入策略语义交叉校验（§四 4 规则）"
```

---

## Task 6: `x-kb injection-policy` 投影动词

**Files:**
- Create: `cli/commands/kb-injection-policy.mjs`
- Modify: `cli/kb-cli.mjs`（dispatch :114-118 之后 + help :61-79 + 未知列表 :175）
- Test: `tests/injection-policy.test.mjs`（追加 + 补脚本收尾计数行）

- [ ] **Step 1: 写失败测试（CLI 动词端到端）**

在 `tests/injection-policy.test.mjs` 末尾追加（`spawnSync` 真跑 CLI，仿 `tests/cli.test.mjs` 风格；用 `X_KB_DIR` 隔离到一个只含 hook 块的临时拓扑目录）：

```js
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

/** 在临时目录写一份运行时拓扑（extends 仓库 base），spawn CLI 并回收。 */
function runInjectionCli(cliArgs) {
  const dir = mkdtempSync(join(tmpdir(), 'kb-inj-'));
  // 直接写完整 example 的副本太重；改为 extends 仓库 base（base 自带 hook 块，Task 8 后成立）。
  writeFileSync(join(dir, '.kb-topology.yaml'), `extends: ${join(kbRoot, '.kb-topology.base.yaml')}\n`);
  const res = spawnSync(process.execPath, [cli, ...cliArgs], {
    encoding: 'utf-8',
    env: { ...process.env, X_KB_DIR: dir, X_KB_RUNTIME_TOPOLOGY_ONLY: '1' },
  });
  rmSync(dir, { recursive: true, force: true });
  return res;
}

// 9. CLI 动词：--adapter 必填校验 + JSON 投影输出
try {
  const miss = spawnSync(process.execPath, [cli, 'injection-policy', '--json'], { encoding: 'utf-8' });
  assert.equal(miss.status, 1, '缺 --adapter 退出 1');

  const res = runInjectionCli(['injection-policy', '--adapter', 'pi', '--json']);
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.adapter, 'pi');
  assert.equal(out.policyVersion, '2026-07-20.a');       // 来自 base 块（Task 8）
  assert.equal(out.kinds.staleness.mode, 'emit');        // pi override enabled:true
  assert.equal(out.kinds.nudge.mode, 'off');             // pi nudge 未接
  ok('CLI injection-policy：--adapter 校验 + JSON 投影');
} catch (e) { bad('CLI injection-policy', e); }

// —— 脚本收尾计数（本行放文件最末，替代此前无 summary 的临时约定）——
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
```

> 注：用例 9 依赖 Task 8 的 base 块（`policyVersion`/pi override）。若在 Task 8 之前单跑本 task，用例 9 会因 base 无 hook 块而 `mode` 为默认值/`policyVersion` 为 null 失败——**这是预期顺序**，Task 8 完成后转绿。可先只验证「缺 --adapter 退出 1」这半条，其余留 Task 9 全绿门槛统一确认。

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/injection-policy.test.mjs`
Expected: FAIL —— 未知子命令 `injection-policy`（CLI 尚未接）。

- [ ] **Step 3: 写动词命令模块**

创建 `cli/commands/kb-injection-policy.mjs`：

```js
#!/usr/bin/env node
/**
 * @file kb-injection-policy.mjs — injection-policy 投影动词（只读）
 * @module cli/commands/kb-injection-policy
 *
 * 按 (host, model, situation) 把 cli.hook.injection 配置投影成 adapter 必须遵守的有效策略。
 * 确定性：同拓扑 + 同能力矩阵 → 同输出（见设计 §五）。薄 IO 包装：解析 args → loadTopology → 纯解析器。
 */
import { loadTopology } from '../lib/kb-topology.mjs';
import { resolveInjectionPolicy } from '../lib/kb-injection-policy.mjs';
import { INJECTION_CAPABILITY, INJECTION_HOSTS } from '../../extension/core/injection-capability.mjs';

/** 取 `--key value` 或 `--key=value`；未给返回 undefined。 */
function getOpt(args, name) {
  const eq = args.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = args.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < args.length) return args[i + 1];
  return undefined;
}

/**
 * injection-policy CLI 入口。
 * @param {string[]} args
 * @param {{ wantJson?: boolean, topologyPath?: string }} opts
 * @returns {number} 退出码
 */
export function runInjectionPolicyCli(args, opts = {}) {
  const wantJson = opts.wantJson ?? false;
  const host = getOpt(args, 'adapter');
  const model = getOpt(args, 'model');
  const situation = getOpt(args, 'situation');
  if (!host || !INJECTION_HOSTS.includes(host)) {
    const msg = `--adapter 必填且须为 ${INJECTION_HOSTS.join(' / ')}（当前: ${host ?? '缺失'}）`;
    if (wantJson) console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    else console.error(`✗ ${msg}`);
    return 1;
  }
  const loaded = loadTopology(opts.topologyPath);
  if (!loaded.ok || !loaded.data) {
    if (wantJson) console.log(JSON.stringify({ ok: false, errors: loaded.errors }, null, 2));
    else for (const e of loaded.errors) console.error(`✗ ${e}`);
    return 1;
  }
  const policy = resolveInjectionPolicy(loaded.data, { host, model, situation }, INJECTION_CAPABILITY);
  const result = { adapter: host, model: model ?? null, situation: situation ?? null, ...policy };
  if (wantJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`adapter: ${host}  model: ${model ?? '*'}  situation: ${situation ?? '*'}  policyVersion: ${policy.policyVersion ?? '—'}`);
    for (const kind of Object.keys(policy.kinds)) {
      const k = policy.kinds[kind];
      const extra = kind === 'staleness'
        ? `  thresholds=${JSON.stringify(k.thresholds)}`
        : kind === 'nudge' ? `  scope=${k.scope} stallTicks=${k.stallTicks}` : '';
      console.log(`  ${kind}\t${k.mode}\t${k.supported ? 'supported' : 'unsupported'}${extra}`);
    }
  }
  return 0;
}
```

- [ ] **Step 4: 接 dispatch + help + 未知列表**

在 `cli/kb-cli.mjs` 的 `scenarios` 块（:114-118）之后插入：

```js
if (cmd === 'injection-policy') {
  // 投影动词属只读，不写 sync 标记。
  const { runInjectionPolicyCli } = await import('./commands/kb-injection-policy.mjs');
  process.exit(runInjectionPolicyCli(filteredRest, { wantJson }));
}
```

help 文案：在 `--help` 的用法首行动词列表（:61）里 `attention` 之后加 `injection-policy`，并在下方逐条说明区（`attention` 说明行之后）加一行：

```
  injection-policy  按 (adapter/model/situation) 投影 cli.hook.injection → 有效策略（只读；--adapter 必填）
```

未知子命令兜底（:175）的可用列表末尾追加 `injection-policy`。

- [ ] **Step 5: 跑测试确认通过**

Run: `node tests/injection-policy.test.mjs`
Expected: 「缺 --adapter 退出 1」通过；用例 9 完整转绿依赖 Task 8（此刻 base 无 hook 块，`policyVersion` 为 null / staleness mode 非 emit）。本 step 只要求 CLI 已可被 dispatch（不再报未知子命令）、缺参校验生效。

- [ ] **Step 6: 冒烟人读输出**

Run: `node cli/kb-cli.mjs injection-policy --adapter claude`
Expected: 打印 `adapter: claude ...` 表格（此刻无 base 块 → 各 kind 走能力矩阵默认，mode 由 enabled 缺省=false 推导）。确认不报错、退出 0。

- [ ] **Step 7: Commit**

```bash
git add cli/commands/kb-injection-policy.mjs cli/kb-cli.mjs tests/injection-policy.test.mjs
git commit -m "feat(injection): x-kb injection-policy 投影动词 + CLI 接线"
```

---

## Task 7: `policyVersion` 盖进 recall-trace

**Files:**
- Modify: `cli/lib/kb-trace.mjs`（`traceRecall` 记录体 :51-58）
- Test: `tests/trace.test.mjs`（追加一条）

- [ ] **Step 1: 写失败测试（trace 记录含 policyVersion）**

在 `tests/trace.test.mjs` 末尾（现有用例之后、脚本收尾之前）追加一条：

```js
// N. policyVersion：记录体盖上 cli.hook.injection.policyVersion；缺则 null
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbtrace-pv-'));
  const file = join(dir, 't.jsonl');
  const topoWithPv = { cli: { trace: { enable: true, path: file }, hook: { injection: { policyVersion: '2026-07-20.a' } } } };
  traceRecall(topoWithPv, { verb: 'scenarios', count: 1 });
  const topoNoPv = { cli: { trace: { enable: true, path: file } } };
  traceRecall(topoNoPv, { verb: 'scenarios', count: 2 });
  const lines = readLines(file);
  assert.equal(lines[0].policyVersion, '2026-07-20.a', '有块 → 盖 policyVersion');
  assert.equal(lines[1].policyVersion, null, '无块 → null');
  rmSync(dir, { recursive: true, force: true });
  ok('trace 盖 policyVersion（有块盖值、无块 null）');
} catch (e) { bad('trace policyVersion', e); }
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/trace.test.mjs`
Expected: FAIL —— `lines[0].policyVersion` 为 `undefined`。

- [ ] **Step 3: 记录体加 policyVersion**

在 `cli/lib/kb-trace.mjs` 的 `record` 字面量（:51-58）里，`repo: process.cwd(),`（:56）之后、`...entry,`（:57）之前，插入一行：

```js
      policyVersion: topology?.cli?.hook?.injection?.policyVersion ?? null, // 实验臂锚点：按 version 分桶归因
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node tests/trace.test.mjs`
Expected: 新用例 `OK`，其余全绿。

- [ ] **Step 5: Commit**

```bash
git add cli/lib/kb-trace.mjs tests/trace.test.mjs
git commit -m "feat(injection): recall-trace 每条盖 policyVersion（反推分桶锚点）"
```

---

## Task 8: 落 `.kb-topology.base.yaml` 注入策略块（v1 真相源）

**Files:**
- Modify: `.kb-topology.base.yaml`（`cli:` 下加 `hook.injection` + 头注释）
- Test: `tests/injection-policy.test.mjs`（追加 base 块 validate-passes 断言）

- [ ] **Step 1: 写失败测试（base 块存在且过 validate）**

在 `tests/injection-policy.test.mjs` 顶部 import 段补：

```js
import { loadTopology, baseTopologyPath } from '../cli/lib/kb-topology.mjs';
```

（若 `loadTopology` 已在 Task 8 前 import 则并入；`baseTopologyPath` 首次引入。）在**脚本收尾计数行之前**追加：

```js
// 10. base 拓扑自带 hook.injection 块且过 validateTopologyExtended（含交叉校验）
try {
  const loaded = loadTopology(baseTopologyPath);
  assert.equal(loaded.ok, true, (loaded.errors || []).join('; '));
  const inj = loaded.data.cli.hook.injection;
  assert.equal(inj.policyVersion, '2026-07-20.a');
  assert.equal(inj.staleness.override.length, 3);
  const errs = validateTopologyExtended(loaded.data);
  assert.equal(errs.some((e) => e.includes('hook.injection')), false, `base 块交叉校验须通过: ${errs.join('; ')}`);
  ok('base .kb-topology.base.yaml 自带合法 hook.injection 块');
} catch (e) { bad('base hook 块', e); }
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/injection-policy.test.mjs`
Expected: FAIL —— `loaded.data.cli.hook` 为 `undefined`（base 尚无块）。

- [ ] **Step 3: 加 base 块**

在 `.kb-topology.base.yaml` 里，`cli:` 段的 `router: kb-routing`（当前 :74）之后、`# 层②:节点注册表` 注释（:77）之前，插入（缩进两格，与 `router`/`nodes` 同层）：

```yaml
  # 注入策略配置块（hook 投递层的确定性旋钮；语义见 injection-contract，取值见此）。
  # v1 只作 validate / injection-policy 投影 / policyVersion→trace 的真相源，adapter 尚未改读投影
  # （adapter 迁移见后续 plan）。override 选择器语义见 docs/design/2026-07-20-overrides-target-selector.md。
  # supported 是代码事实（extension/core/injection-capability.mjs），不进本块；validate 拦「给不支持点写 enabled」。
  hook:
    injection:
      policyVersion: 2026-07-20.a
      bootstrap:
        enabled: true
      menu:
        enabled: true
      staleness:
        enabled: false            # Claude 默认 shadow（reducer 照算不推）
        volumeUnit: turns         # v1 默认单位（每未同步回合 +1）
        armThreshold: 6
        hardThreshold: 15
        cooldownTurns: 1
        override:
          - when: { host: claude }          # Claude 冻结现状：按字节
            volumeUnit: bytes
            armThreshold: 8192
            hardThreshold: 24576
            events: { inject: Stop, account: Stop }
          - when: { host: claude, model: claude-haiku-4-5 }  # 弱模型：开路由再同步
            enabled: true
          - when: { host: pi }              # Pi 默认开、跨两事件
            enabled: true
            events: { inject: context, account: agent_end }
      nudge:
        enabled: true
        stallTicks: 2
        scope: session
        events: { check: Stop }
      flowGate:
        enabled: true
        events: { gate: PreToolUse }
```

同时更新 base 文件**头注释**：第 13 行「根级只有三段：version / skills / cli」保持不变（本块在 `cli` 下、非根级，与 D1 一致），无需改；但第 4-6 行的「本文件承载全部生产枚举内容」概述可在末尾补一句：`+ cli.hook.injection 注入策略块`（可选，保持文档准确）。

- [ ] **Step 4: 跑测试确认通过**

Run: `node tests/injection-policy.test.mjs`
Expected: 用例 10 `OK`；此时用例 9（Task 6 的 CLI 端到端）也应转绿（base 块提供 `policyVersion` 与 pi override）。

- [ ] **Step 5: 回归 base 相关测试（可能需更新 deepEqual 断言）**

Run: `node tests/topology.test.mjs && node tests/topology-extends.test.mjs && node tests/inspect.test.mjs`
Expected: 全绿。**若失败**：`tests/topology-extends.test.mjs` 或 `tests/inspect.test.mjs` 可能有对「example/base 合并后完整对象」的 `deepEqual` 断言，因新增 `cli.hook` 而不符——按 systematic-debugging 定位该断言，把新增的 `hook` 子树补进期望值（这是**预期的镜像更新**，非 bug）。`lib/inspect.mjs` 的 `projectTopology` 不读 `cli.hook`，故 `inspect` 投影输出不变、通常无需改；重点检查 extends 的整对象比较。

- [ ] **Step 6: Commit**

```bash
git add .kb-topology.base.yaml tests/injection-policy.test.mjs tests/topology-extends.test.mjs tests/inspect.test.mjs
git commit -m "feat(injection): base 拓扑落 cli.hook.injection 块（v1 策略真相源）"
```

---

## Task 9: 挂进测试脚本与 `check` 链，全绿收口

**Files:**
- Modify: `package.json`（`scripts`）
- Test: 全量 `check`

- [ ] **Step 1: 加测试脚本**

在 `package.json` 的 `scripts` 里，`test:trace`（当前存在）附近加一行：

```json
    "test:injection-policy": "node tests/injection-policy.test.mjs",
```

- [ ] **Step 2: 挂进 `check` 聚合链**

在 `package.json` 的 `check` 脚本长链里，`pnpm run test:trace` 之后插入 `&& pnpm run test:injection-policy`。

- [ ] **Step 3: 单跑新脚本**

Run: `pnpm run test:injection-policy`
Expected: 末行 `N passed, 0 failed`，退出 0。

- [ ] **Step 4: 跑全量 check（含拓扑测试的 X_KB_DIR 隔离）**

Run: `X_KB_DIR= pnpm run check`
Expected: 全部子测试通过。

> ⚠️ **X_KB_DIR 脆性**（本仓已知）：本机若有真 `.tmp` 且 `X_KB_DIR` 指向它，`tests/topology.test.mjs` 会加载真拓扑而非 example → 假红。故用 `X_KB_DIR=` 前缀清空该 env 再跑 check。本 worktree 的 `.tmp` 是指向主 checkout 的软链，尤需注意。

- [ ] **Step 5: 端到端冒烟三 adapter**

Run:
```bash
node cli/kb-cli.mjs injection-policy --adapter claude --json | head -30
node cli/kb-cli.mjs injection-policy --adapter pi --json | head -30
node cli/kb-cli.mjs injection-policy --adapter kimi --json | head -30
```
Expected: 三份确定性 JSON。抽验：`claude.staleness.thresholds.volumeUnit==="bytes"`、`pi.staleness.mode==="emit"`、`pi.nudge.mode==="off"`、`kimi.flowGate.mode==="emit"`、`kimi.staleness.mode==="off"`，三者 `policyVersion==="2026-07-20.a"`。

> 注：无 `.kb-topology.yaml`（运行时实体）时，默认加载 `.kb-topology.example.yaml`（extends base）→ 继承 base 的 hook 块。若你的 checkout 有运行时实体覆盖，请确认其 extends base 或自带 hook 块。

- [ ] **Step 6: 「改 yaml 即调强弱」可观测性验证（本 plan 的成功信号）**

临时把 `.kb-topology.base.yaml` 里 `staleness` baseline 的 `armThreshold: 6` 改成 `armThreshold: 99`，跑：
```bash
node cli/kb-cli.mjs injection-policy --adapter pi --json | grep -A6 staleness
```
Expected: pi 的 `thresholds.arm` 从 `6` 变 `99`（证明「改 yaml → 投影输出随之变」）。**验证后 `git checkout .kb-topology.base.yaml` 还原**，勿把临时改动带进提交。

- [ ] **Step 7: Commit**

```bash
git add package.json
git commit -m "chore(injection): test:injection-policy 挂进 check 聚合链"
```

---

## Self-Review（作者自查，已核对 spec）

**Spec 覆盖（设计 §十 可落地判据）：**
- `hook.injection` schema 进 `validate` → Task 3（结构）+ Task 5（语义交叉校验）。✅
- 能力矩阵常量落地 → Task 1（`extension/core/injection-capability.mjs`）。✅
- `x-kb injection-policy` 投影动词 → Task 6。✅
- adapter 改读投影去硬编码 → **本 plan 明确不含**（D3 + 范围切片：CLI-only）；留后续 adapter 迁移 plan。⛔（有意 deferred）
- `policyVersion` 盖进 trace → Task 7。✅
- 成功信号「改 yaml 即可调强弱 + 按 version 分桶可反推」→ Task 9 Step 6（投影随 yaml 变）+ Task 7（trace 盖 version）。CLI 侧闭环齐；adapter 端「行为随之变」待迁移 plan。✅（CLI 层面）

**类型/命名一致性核对：**
- `resolveInjectionPolicy` / `validateInjectionPolicy` / `resolveKindConfig` / `getInjectionConfig` 全程同名。✅
- 能力矩阵导出名 `INJECTION_CAPABILITY` / `INJECTION_KINDS` / `STATEFUL_KINDS` / `INJECTION_HOSTS` 跨 Task 1/2/6 一致。✅
- 配置路径 `topology.cli.hook.injection.*` 在解析器、schema、trace、merge 全程一致（D1）。✅
- mode 三态 `emit` / `shadow` / `off` 定义（`deriveMode`）与设计 §五、§3.1 `enabled` 语义总纲一致（有状态 false→shadow、无状态 false→off、unsupported→off）。✅
- events 角色集：staleness=`inject`/`account`、nudge=`check`、flowGate=`gate`、bootstrap/menu=`emit`——矩阵 `allowedEvents` 与 base 块 `events` 与 R2 校验三处一致。✅

**占位符扫描：** 无 TBD/TODO/"类似 Task N"；每个改动步骤含完整代码或精确插入锚点（file:line）。测试用例含真实断言。✅

**已知执行风险（交执行者留意）：**
1. Task 8 Step 5 的 `deepEqual` 镜像更新是**预期**的、非 bug——别当回归乱改逻辑。
2. Task 6 用例 9 依赖 Task 8 的 base 块，顺序敏感——若乱序执行会误红。
3. 全量 check 必须 `X_KB_DIR=` 前缀（worktree `.tmp` 软链脆性）。
4. `cli/lib/kb-injection-policy.mjs` import `../../extension/core/...` 是唯一 cli→extension 跨目录 import（D2），路径别写错。

---

## Execution Handoff

**执行方式（用户已选）：superpowers subagent-driven-development，执行者替换为 `/dev:pi`。**

- REQUIRED SUB-SKILL：`superpowers:subagent-driven-development`——每个 Task 起一个新执行单元、段间两阶段复核。
- 执行者替换：不派默认 Claude 子代理写码，而是把**每个 Task**（含其完整步骤与代码）交接给 `/dev:pi`（走 `dev-run` 编排，pi CLI 落地）。主 agent 负责：拼交接、`git diff` 段间复核、跑该 Task 的测试命令确认红转绿、再放行下一 Task。
- pi 交接护栏（见 dev backends.md）：`pi -p ... </dev/null` 不可省。任务文本含大段代码时用 heredoc、勿硬塞双引号。
- 全程在 worktree `.worktrees/injection-policy-topology`（已建、已链 node_modules/.tmp、基线绿）。
