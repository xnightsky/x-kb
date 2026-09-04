---
status: completed（Task 1-5 已落地，以 git b15be04 与 design 文档为准；Task 6 真样本未做，属后置非阻塞）
date: 2026-07-10
---

# Resync 静态重放标定 runner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 落地 Phase 5 标定框架的「静态那半」——一个确定性、无真模型的静态重放 runner，对基线 + 可标定候选跑合成 transcript，输出「注入触发时机」分布指标对比报告，供人工选参。

**Architecture:** 复用 `extension/core/kb-debt-core.mjs` 的纯函数 `evaluateKbDebt`（现有 `tests/debt.test.mjs` 的 `seq()` 手法即雏形）。新增 `tools/resync-calibration/` 下三个单元：`config.mjs`（候选空间单一真相，`plan.mjs` 与 `replay.mjs` 共享）、`synth.mjs`（合成场景生成器）、`replay.mjs`（重放 + 分布指标 + 对比报告）。效果类指标（误路由/掉分）与绝对判定门**不在本计划**，留待后续真模型抽样。

**Tech Stack:** Node.js ESM、自研测试 harness（`node:assert/strict`，仿现有 `tests/*.test.mjs` 的 `ok/bad` 风格，非 vitest）。

## Global Constraints

- **不真跑模型、不调网络/子进程**：runner 全程确定性静态计算。
- **不改运行时代码**：`extension/core/kb-debt-core.mjs` 只读复用，不修改。
- **只静态标定「触发时机」旋钮**：`l1Threshold` / `l2Threshold` / `cooldown` / `weightCurve`（体量整形）。其余候选（volumeUnit / l2Snapshot / selfPacedBudget / stallTicks）**必须显式打印 skip 原因**，禁止静默丢弃（no silent cap）。
- **无绝对判定门 / 无命中率标注**：首期只做「候选 vs 基线」相对比较。
- **真实样本入仓必须脱敏**：去除本机绝对路径、token、邮箱、手机号（Task 6，后置非阻塞）。
- **宿主无关**：不引入任何消费者项目名、目录约定或外部锚点。
- **AI 默认不自行 `git commit`**；每步 `git commit` = 备好该提交点待人落锤；commit message **无 `Co-Authored-By` 尾巴**（本仓约定）。

---

## File Structure

- `tools/resync-calibration/config.mjs` — **新建**。候选空间单一真相：`BASELINE` / `CANDIDATES` / `KNOB_MATRIX` / `METRICS` / `GATES` + `TIMING_FIELDS` / `NON_TIMING_SKIP` + `makeCandidate` / `diffParams` / `formatDiffs`。
- `tools/resync-calibration/plan.mjs` — **改**。从 `config.mjs` import 上述常量/工具，删除本地重复定义；适配 `diffParams` 的结构化返回。
- `tools/resync-calibration/synth.mjs` — **新建**。`synthScenarios()` 确定性产出覆盖各触发路径的 `{volume,kbSync}` 序列。
- `tools/resync-calibration/replay.mjs` — **新建**。`shapeVolume` / `paramsToConfig` / `replayScenario` / `computeMetrics` / `classifyCandidate` + `main()` 对比报告（支持 `--json`）。
- `tests/calibration.test.mjs` — **新建**。TDD：合成已知序列断言精确分布指标 + 候选分类。
- `tools/resync-calibration/fixtures/` — **新建**（Task 6，后置）。真实脱敏事件序列 + 分布校准。
- `package.json` — **改**。新增 `test:calibration`，插入 `check` 聚合链。
- `docs/design/2026-07-10-resync-behavior-replay-calibration.md` — **改**。status `framework-only` → `static-calibration-landed`；§7 补 `replay.mjs` 用法。

---

## Task 1: 抽 `config.mjs` 共享候选空间，改 `plan.mjs` 复用

**Files:**
- Create: `tools/resync-calibration/config.mjs`
- Modify: `tools/resync-calibration/plan.mjs`

**Interfaces:**
- Produces: `BASELINE`（对象）、`CANDIDATES`（`{label, ...overrides}[]`）、`KNOB_MATRIX`、`METRICS`、`GATES`、`TIMING_FIELDS`（`string[]`）、`NON_TIMING_SKIP`（`{[field]:string}`）、`makeCandidate(label, overrides) -> 完整参数对象`、`diffParams(baseline, candidate) -> {key,from,to}[]`、`formatDiffs(diffs) -> string[]`。

- [ ] **Step 1: 写 `config.mjs`**

创建 `tools/resync-calibration/config.mjs`，内容如下（`BASELINE`/`CANDIDATES`/`KNOB_MATRIX`/`METRICS`/`GATES` 逐字来自现 `plan.mjs`，`diffParams` 改为结构化返回）：

```js
/**
 * tools/resync-calibration/config.mjs
 *
 * Phase 5 标定候选空间与共享工具（单一真相）。plan.mjs（dry-run 计划器）与
 * replay.mjs（静态重放 runner）共用；默认值必须与 extension/core/kb-debt-core.mjs
 * DEFAULT_CONFIG 及设计文档一致。
 */

export const KNOB_MATRIX = [
  { name: 'volumeUnit', defaultValue: 'bytes', scanRange: ['bytes', 'log2'], impact: '决定 transcript 增量如何映射到漂移体量；log2 会压缩超大消息。' },
  { name: 'weightCurve', defaultValue: 'linear', scanRange: ['linear', 'piecewise-1.5x', 'cap-64KB'], impact: '控制 drift 随上下文体量的增长斜率与封顶。' },
  { name: 'l1Threshold', defaultValue: 8192, scanRange: [4096, 8192, 12288, 16384], impact: '首次建议再入 KB 的触发点。' },
  { name: 'l2Threshold', defaultValue: 24576, scanRange: [16384, 24576, 32768, 49152], impact: '贴真状态（强提醒）的触发点。' },
  { name: 'cooldown', defaultValue: 1, scanRange: [1, 2, 3, 4], impact: '两次注入间最少间隔的检查点（回合）数。' },
  { name: 'l2Snapshot', defaultValue: 'off', scanRange: ['off', 'topology-only', 'topology+lastSync'], impact: 'L2 空发现时是否用 KB 健康态快照替代。' },
  { name: 'selfPacedBudget', defaultValue: 'off', scanRange: ['off', 'soft-hint', 'hard-clamp'], impact: '模型自报 budget 是否参与阈值计算。' },
  { name: 'stallTicks', defaultValue: 2, scanRange: [2, 3, 4], impact: 'KB flow 实例停滞判定所需的连续检查点数。' },
];

export const BASELINE = {
  volumeUnit: 'bytes',
  weightCurve: 'linear',
  l1Threshold: 8192,
  l2Threshold: 24576,
  cooldown: 1,
  l2Snapshot: 'off',
  selfPacedBudget: 'off',
  stallTicks: 2,
};

export const CANDIDATES = [
  { label: '低阈值下探', l1Threshold: 4096, l2Threshold: 16384 },
  { label: '高阈值上抬', l1Threshold: 12288, l2Threshold: 32768 },
  { label: '保守冷却窗', cooldown: 2 },
  { label: '更保守冷却窗', cooldown: 3 },
  { label: 'log2 压缩体量', volumeUnit: 'log2', weightCurve: 'linear' },
  { label: '分段加速权重', weightCurve: 'piecewise-1.5x' },
  { label: '64KB 封顶', weightCurve: 'cap-64KB' },
  { label: 'L2 健康态快照', l2Snapshot: 'topology-only' },
  { label: 'L2 快照+最近同步', l2Snapshot: 'topology+lastSync' },
  { label: 'self-paced 软提示', selfPacedBudget: 'soft-hint' },
  { label: 'self-paced 硬 clamp', selfPacedBudget: 'hard-clamp' },
  { label: 'stallTicks=3', stallTicks: 3 },
];

export const METRICS = ['misrouteRate', 'noiseRate', 'dropDelta', 'hitRate', 'stormRate'];

export const GATES = [
  { name: 'validity', rule: 'L1 < L2 且 cooldown >= 1' },
  { name: 'noise', rule: 'noiseRate <= baseline_noiseRate + 5%' },
  { name: 'misroute', rule: 'misrouteRate <= baseline_misrouteRate + 3%' },
  { name: 'drop', rule: 'dropDelta >= 0（候选不劣于基线）' },
  { name: 'hit', rule: 'hitRate >= baseline_hitRate（或 >= 70%）' },
  { name: 'storm', rule: 'stormRate <= 5%' },
];

/** 影响债注入「触发时机」、且 core 当前可确定性静态标定的参数字段。 */
export const TIMING_FIELDS = ['l1Threshold', 'l2Threshold', 'cooldown', 'weightCurve'];

/** 非触发时机字段被候选改动时的跳过原因（no silent cap：runner 必打印）。 */
export const NON_TIMING_SKIP = {
  volumeUnit: '单位变换需阈值配套缩放，首期不静态标定（体量整形改用 weightCurve）',
  l2Snapshot: '仅影响 L2 注入内容而非触发时机，分布指标无差异',
  selfPacedBudget: 'core DEFAULT_CONFIG 未接入该旋钮，需先扩展 core 才能标定',
  stallTicks: '属催办链 evaluateFlowStall，非债注入分布指标',
};

/** 候选参数的完整对象（未覆盖字段继承基线）。 */
export function makeCandidate(label, overrides) {
  return { label, ...BASELINE, ...overrides };
}

/** 候选与基线的差异字段（结构化）。 */
export function diffParams(baseline, candidate) {
  const diffs = [];
  for (const key of Object.keys(baseline)) {
    if (baseline[key] !== candidate[key]) diffs.push({ key, from: baseline[key], to: candidate[key] });
  }
  return diffs;
}

/** 结构化 diff → 人类可读字符串数组（plan.mjs 打印用）。 */
export function formatDiffs(diffs) {
  return diffs.map((d) => `${d.key}: ${d.from} -> ${d.to}`);
}
```

- [ ] **Step 2: 改 `plan.mjs` 复用 config**

在 `plan.mjs` 顶部注释后加 import，删除本地的 `KNOB_MATRIX` / `BASELINE` / `CANDIDATES` / `METRICS` / `GATES` / `makeCandidate` / `diffParams` 定义（第 12-129 行整块），改为：

```js
import {
  KNOB_MATRIX, BASELINE, CANDIDATES, METRICS, GATES,
  makeCandidate, diffParams, formatDiffs,
} from './config.mjs';
```

在 `buildPlanItem`（原第 134 行起）中，`diffs` 现在是结构化数组——把它传给打印的地方改用 `formatDiffs`。即 `buildPlanItem` 内 `const diffs = diffParams(BASELINE, candidate);` 保留，但 `return { ... diffs, ... }` 改为 `diffs: formatDiffs(diffs)`，使 `main()` 里 `for (const d of plan.diffs) console.log(\`    - ${d}\`)`（原第 191-192 行）无需再改。

- [ ] **Step 3: 验证 plan.mjs 仍 dry-run 正常**

Run: `node tools/resync-calibration/plan.mjs`
Expected: 输出与改动前一致——`Total candidates: 12`、12 个 `Run #N` 带 `diffs`（如 `l1Threshold: 8192 -> 4096`）、exit 0。

- [ ] **Step 4: 语法自检**

Run: `node --check tools/resync-calibration/config.mjs && node --check tools/resync-calibration/plan.mjs`
Expected: 无输出、exit 0。

- [ ] **Step 5: Commit**

```bash
git add tools/resync-calibration/config.mjs tools/resync-calibration/plan.mjs
git commit -m "refactor(calibration): 抽 config.mjs 共享候选空间，plan.mjs 复用"
```

---

## Task 2: 合成场景生成器 `synth.mjs`

**Files:**
- Create: `tools/resync-calibration/synth.mjs`
- Create: `tests/calibration.test.mjs`

**Interfaces:**
- Consumes: 无（自包含常量序列）。
- Produces: `synthScenarios() -> {name:string, events:{volume:number,kbSync:boolean}[]}[]`。体量值经过设计使其在基线阈值（L1=8192 / L2=24576）下触发预期档位。

- [ ] **Step 1: 写失败测试**

创建 `tests/calibration.test.mjs`：

```js
#!/usr/bin/env node
/*
 * calibration.test.mjs — resync 静态重放标定 runner 的确定性测试
 * 非动态/非 LLM：纯函数直接 import，无子进程、无真模型。
 * 用法 node tests/calibration.test.mjs
 */
import assert from 'node:assert/strict';
import { synthScenarios } from '../tools/resync-calibration/synth.mjs';

let pass = 0;
let fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// 1. 合成场景基本形态
try {
  const scenarios = synthScenarios();
  assert.ok(Array.isArray(scenarios) && scenarios.length >= 7, '至少 7 个场景');
  for (const sc of scenarios) {
    assert.ok(typeof sc.name === 'string' && sc.name.length > 0, '场景有名字');
    assert.ok(Array.isArray(sc.events) && sc.events.length > 0, `${sc.name} 有事件`);
    for (const e of sc.events) {
      assert.equal(typeof e.kbSync, 'boolean', 'event.kbSync 是布尔');
      if (e.kbSync) assert.equal(e.volume, 0, 'kbSync 事件 volume=0');
    }
  }
  const names = scenarios.map((s) => s.name);
  for (const need of ['dormant', 'arm-drift-l1-l2', 're-arm', 'storm', 'healthy']) {
    assert.ok(names.includes(need), `覆盖场景 ${need}`);
  }
  ok('合成场景基本形态与覆盖');
} catch (e) { bad('synth scenarios', e); }

console.log(`\ncalibration test: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
```

- [ ] **Step 2: 运行测试确认 RED**

Run: `node tests/calibration.test.mjs`
Expected: FAIL——`synth.mjs` 不存在，import 报错。

- [ ] **Step 3: 写 `synth.mjs`**

创建 `tools/resync-calibration/synth.mjs`：

```js
/**
 * tools/resync-calibration/synth.mjs
 *
 * 合成 transcript 场景生成器：确定性产出覆盖各触发路径的 {volume,kbSync} 事件序列。
 * 无随机、无 I/O。体量值针对基线阈值（L1=8192 / L2=24576）设计，使各场景触发预期档位。
 *   - 9000 > 8192 → arm 后一步触发 L1
 *   - L1 后累计 9000+20000=29000 > 24576 → 触发 L2
 */

const SYNC = Object.freeze({ volume: 0, kbSync: true });
const D = (v) => Object.freeze({ volume: v, kbSync: false });

/** @returns {{name:string, events:{volume:number,kbSync:boolean}[]}[]} */
export function synthScenarios() {
  return [
    { name: 'dormant', events: [D(5000), D(5000), D(5000)] },
    { name: 'arm-drift-l1', events: [SYNC, D(9000)] },
    { name: 'arm-drift-l1-l2', events: [SYNC, D(9000), D(20000)] },
    { name: 're-arm', events: [SYNC, D(9000), SYNC, D(9000)] },
    { name: 'storm', events: [SYNC, D(9000), D(20000), SYNC, D(9000), D(20000)] },
    { name: 'healthy', events: [SYNC, D(2000), SYNC, D(2000), SYNC, D(2000)] },
    { name: 'big-file-spike', events: [SYNC, D(70000)] },
  ];
}
```

- [ ] **Step 4: 运行测试确认 GREEN**

Run: `node tests/calibration.test.mjs`
Expected: `OK   合成场景基本形态与覆盖`、`calibration test: 1 ok, 0 failed`。

- [ ] **Step 5: Commit**

```bash
git add tools/resync-calibration/synth.mjs tests/calibration.test.mjs
git commit -m "feat(calibration): 合成场景生成器 synth.mjs + 测试"
```

---

## Task 3: `replay.mjs` 体量整形与单序列重放

**Files:**
- Create: `tools/resync-calibration/replay.mjs`
- Modify: `tests/calibration.test.mjs`

**Interfaces:**
- Consumes: `evaluateKbDebt`（core）、`synthScenarios`（synth）。
- Produces: `shapeVolume(volume, weightCurve) -> number`；`paramsToConfig(params) -> {thresholds:[number,number], cooldown:number}`；`replayScenario(events, params) -> {tick:number, level:number}[]`（该场景的注入序列）。

- [ ] **Step 1: 写失败测试**

在 `tests/calibration.test.mjs` 的 `console.log(\`\ncalibration test...` 之前插入 import 补充与新块。文件顶部 import 改为：

```js
import { synthScenarios } from '../tools/resync-calibration/synth.mjs';
import { shapeVolume, paramsToConfig, replayScenario } from '../tools/resync-calibration/replay.mjs';
import { makeCandidate } from '../tools/resync-calibration/config.mjs';
```

在场景测试块之后插入：

```js
// 2. 体量整形 shapeVolume
try {
  assert.equal(shapeVolume(5000, 'linear'), 5000, 'linear 原样');
  assert.equal(shapeVolume(8192, 'piecewise-1.5x'), 8192, 'piecewise 拐点前原样');
  assert.equal(shapeVolume(8192 + 1000, 'piecewise-1.5x'), 8192 + 1500, 'piecewise 拐点后 1.5x');
  assert.equal(shapeVolume(70000, 'cap-64KB'), 65536, 'cap 封顶 64KB');
  assert.equal(shapeVolume(50000, 'cap-64KB'), 50000, 'cap 以下原样');
  ok('体量整形 shapeVolume');
} catch (e) { bad('shapeVolume', e); }

// 3. paramsToConfig 只映射 core 认的字段
try {
  const cfg = paramsToConfig(makeCandidate('x', { l1Threshold: 4096, l2Threshold: 16384, cooldown: 2 }));
  assert.deepEqual(cfg.thresholds, [4096, 16384], 'thresholds 映射');
  assert.equal(cfg.cooldown, 2, 'cooldown 映射');
  ok('paramsToConfig 字段映射');
} catch (e) { bad('paramsToConfig', e); }

// 4. replayScenario 在基线参数下的注入序列（arm-drift-l1-l2）
try {
  const base = makeCandidate('baseline', {});
  const sc = synthScenarios().find((s) => s.name === 'arm-drift-l1-l2');
  const inj = replayScenario(sc.events, base);
  assert.equal(inj.length, 2, '注入 2 次（L1 + L2）');
  assert.deepEqual(inj.map((i) => i.level), [1, 2], '先 L1 后 L2');
  assert.deepEqual(inj.map((i) => i.tick), [2, 3], 'tick=2 触发 L1、tick=3 触发 L2');
  // dormant 场景：从不 arm → 零注入
  const dorm = synthScenarios().find((s) => s.name === 'dormant');
  assert.equal(replayScenario(dorm.events, base).length, 0, 'dormant 零注入');
  ok('replayScenario 注入序列');
} catch (e) { bad('replayScenario', e); }
```

- [ ] **Step 2: 运行测试确认 RED**

Run: `node tests/calibration.test.mjs`
Expected: FAIL——`replay.mjs` 不存在。

- [ ] **Step 3: 写 `replay.mjs`（重放部分）**

创建 `tools/resync-calibration/replay.mjs`：

```js
#!/usr/bin/env node
/**
 * tools/resync-calibration/replay.mjs
 *
 * 静态重放标定 runner：对基线 + 可标定候选跑合成场景，统计「触发时机」分布指标，
 * 输出候选 vs 基线对比报告。复用 extension/core 纯函数，绝不调模型/网络/子进程。
 * 效果类指标（误路由/掉分）与绝对判定门不在本 runner 范围，留待真模型抽样。
 */
import { evaluateKbDebt } from '../../extension/core/kb-debt-core.mjs';
import {
  BASELINE, CANDIDATES, TIMING_FIELDS, NON_TIMING_SKIP, makeCandidate, diffParams,
} from './config.mjs';
import { synthScenarios } from './synth.mjs';

/** weightCurve 体量整形（保持字节单位，无阈值耦合）。 */
export function shapeVolume(volume, weightCurve) {
  const v = Math.max(0, Number(volume) || 0);
  switch (weightCurve) {
    case 'piecewise-1.5x': return v <= 8192 ? v : 8192 + (v - 8192) * 1.5;
    case 'cap-64KB': return Math.min(v, 65536);
    case 'linear':
    default: return v;
  }
}

/** 候选参数 → core config（只映射 core 认的字段：thresholds / cooldown）。 */
export function paramsToConfig(params) {
  return { thresholds: [params.l1Threshold, params.l2Threshold], cooldown: params.cooldown };
}

/** 重放单个场景，返回注入序列 [{tick, level}]。 */
export function replayScenario(events, params) {
  const cfg = paramsToConfig(params);
  let state = null;
  const injections = [];
  for (const e of events) {
    const shaped = e.kbSync ? e : { volume: shapeVolume(e.volume, params.weightCurve), kbSync: false };
    const r = evaluateKbDebt(state, shaped, cfg);
    state = r.nextState;
    if (r.injection) injections.push({ tick: r.injection.tick, level: r.injection.level });
  }
  return injections;
}
```

- [ ] **Step 4: 运行测试确认 GREEN**

Run: `node tests/calibration.test.mjs`
Expected: 新增三块（shapeVolume / paramsToConfig / replayScenario）全 `OK`，`4 ok, 0 failed`。

- [ ] **Step 5: Commit**

```bash
git add tools/resync-calibration/replay.mjs tests/calibration.test.mjs
git commit -m "feat(calibration): replay 体量整形与单序列重放 + 测试"
```

---

## Task 4: `replay.mjs` 分布指标、候选分类与对比报告

**Files:**
- Modify: `tools/resync-calibration/replay.mjs`
- Modify: `tests/calibration.test.mjs`

**Interfaces:**
- Consumes: Task 3 的 `replayScenario`。
- Produces: `computeMetrics(scenarios, params) -> {injectFreq:number, stormRate:number, levelDist:{l1:number,l2:number}, medianArmToL1:number|null}`；`classifyCandidate(candidate) -> {ok:boolean, skipReasons:string[]}`；可执行 `main()` 打印对比报告（`--json` 输出结构化）。

- [ ] **Step 1: 写失败测试**

在 `tests/calibration.test.mjs` 顶部 import 追加：

```js
import { computeMetrics, classifyCandidate } from '../tools/resync-calibration/replay.mjs';
```

在 replayScenario 测试块之后插入：

```js
// 5. computeMetrics 基线分布指标（合成样本，确定性可精确断言）
try {
  const scenarios = synthScenarios();
  const m = computeMetrics(scenarios, makeCandidate('baseline', {}));
  // storm 场景 4 次注入（>=3）→ 唯一风暴场景；7 场景 → stormRate = 1/7
  assert.ok(Math.abs(m.stormRate - 1 / 7) < 1e-6, `stormRate=1/7，实际 ${m.stormRate}`);
  assert.ok(m.levelDist.l1 > 0 && m.levelDist.l2 > 0, 'L1/L2 均有触发');
  assert.ok(m.injectFreq > 0 && m.injectFreq <= 1, 'injectFreq 在 (0,1]');
  assert.equal(m.medianArmToL1, 1, 'arm 后 1 个漂移回合即触发 L1（中位=1）');
  ok('computeMetrics 基线分布指标');
} catch (e) { bad('computeMetrics', e); }

// 6. classifyCandidate 区分可标定与需跳过
try {
  const timing = classifyCandidate(makeCandidate('低阈值下探', { l1Threshold: 4096, l2Threshold: 16384 }));
  assert.equal(timing.ok, true, '阈值候选可静态标定');
  const snap = classifyCandidate(makeCandidate('L2 健康态快照', { l2Snapshot: 'topology-only' }));
  assert.equal(snap.ok, false, 'l2Snapshot 候选需跳过');
  assert.ok(snap.skipReasons.some((r) => r.includes('l2Snapshot')), '跳过原因点名 l2Snapshot');
  const budget = classifyCandidate(makeCandidate('self-paced 软提示', { selfPacedBudget: 'soft-hint' }));
  assert.equal(budget.ok, false, 'selfPacedBudget 候选需跳过');
  ok('classifyCandidate 分类与跳过原因');
} catch (e) { bad('classifyCandidate', e); }
```

- [ ] **Step 2: 运行测试确认 RED**

Run: `node tests/calibration.test.mjs`
Expected: FAIL——`computeMetrics` / `classifyCandidate` 未导出。

- [ ] **Step 3: 补 `replay.mjs`（指标 + 分类 + main）**

在 `replay.mjs` 的 `replayScenario` 之后追加：

```js
function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** 聚合「触发时机」分布指标（无需标注、无需真模型）。 */
export function computeMetrics(scenarios, params) {
  let checkpoints = 0;
  let injects = 0;
  let l1 = 0;
  let l2 = 0;
  let stormScenarios = 0;
  const armToL1 = [];
  for (const sc of scenarios) {
    checkpoints += sc.events.length;
    const inj = replayScenario(sc.events, params);
    injects += inj.length;
    for (const i of inj) { if (i.level === 1) l1 += 1; else if (i.level === 2) l2 += 1; }
    if (inj.length >= 3) stormScenarios += 1;
    const firstL1 = inj.find((i) => i.level === 1);
    if (firstL1) {
      let armTick = 0;
      for (let t = 0; t < sc.events.length; t += 1) {
        if (sc.events[t].kbSync && t + 1 <= firstL1.tick) armTick = t + 1;
      }
      if (armTick) armToL1.push(firstL1.tick - armTick);
    }
  }
  return {
    injectFreq: checkpoints ? Number((injects / checkpoints).toFixed(4)) : 0,
    stormRate: scenarios.length ? Number((stormScenarios / scenarios.length).toFixed(6)) : 0,
    levelDist: { l1, l2 },
    medianArmToL1: median(armToL1),
  };
}

/** 候选是否只改动「触发时机」字段（可静态标定）；否则给出逐字段跳过原因。 */
export function classifyCandidate(candidate) {
  const diffs = diffParams(BASELINE, candidate);
  const skipReasons = [];
  for (const d of diffs) {
    if (!TIMING_FIELDS.includes(d.key)) {
      skipReasons.push(`${d.key}: ${NON_TIMING_SKIP[d.key] || '非触发时机字段，首期不标定'}`);
    }
  }
  return { ok: skipReasons.length === 0, skipReasons };
}

function fmt(m) {
  return `freq=${m.injectFreq} storm=${Number(m.stormRate).toFixed(3)} L1:L2=${m.levelDist.l1}:${m.levelDist.l2} armToL1=${m.medianArmToL1}`;
}

function main() {
  const wantJson = process.argv.includes('--json');
  const scenarios = synthScenarios();
  const base = computeMetrics(scenarios, makeCandidate('baseline', {}));
  const rows = [];
  const skipped = [];
  for (const spec of CANDIDATES) {
    const cand = makeCandidate(spec.label, spec);
    const { ok: okc, skipReasons } = classifyCandidate(cand);
    if (!okc) { skipped.push({ label: spec.label, skipReasons }); continue; }
    rows.push({ label: spec.label, metrics: computeMetrics(scenarios, cand) });
  }
  if (wantJson) {
    console.log(JSON.stringify({ scenarios: scenarios.length, baseline: base, candidates: rows, skipped }, null, 2));
    return;
  }
  console.log('=== Resync 静态重放标定 · 分布指标对比（合成样本）===');
  console.log(`场景数: ${scenarios.length}`);
  console.log(`\n[基线]  ${fmt(base)}`);
  console.log(`\n[可静态标定候选 vs 基线]  ${rows.length} 个`);
  for (const r of rows) console.log(`- ${r.label.padEnd(16)} ${fmt(r.metrics)}`);
  console.log(`\n[首期跳过]  ${skipped.length} 个（非触发时机 / core 未接入）`);
  for (const s of skipped) console.log(`- ${s.label}: ${s.skipReasons.join('; ')}`);
  console.log('\n注：分布指标为相对比较，无绝对判定门；效果类（误路由/掉分）留待真模型抽样。');
}

// 仅在直接执行时跑 main（被 import 时不跑）。
import { fileURLToPath } from 'node:url';
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
```

- [ ] **Step 4: 运行测试确认 GREEN**

Run: `node tests/calibration.test.mjs`
Expected: 6 块全 `OK`，`calibration test: 6 ok, 0 failed`。

- [ ] **Step 5: 手动跑 runner 看报告**

Run: `node tools/resync-calibration/replay.mjs`
Expected: 打印基线 + 6 个可标定候选（低阈/高阈/两个冷却/分段权重/64KB 封顶）的分布指标行；「首期跳过」列出 6 个（log2 / 两个 l2Snapshot / 两个 selfPaced / stallTicks），各带原因；exit 0。

Run: `node tools/resync-calibration/replay.mjs --json`
Expected: 合法 JSON，含 `baseline` / `candidates` / `skipped`。用 `node -e "JSON.parse(require('child_process').execSync('node tools/resync-calibration/replay.mjs --json').toString()); console.log('json ok')"` 验证可解析。

- [ ] **Step 6: Commit**

```bash
git add tools/resync-calibration/replay.mjs tests/calibration.test.mjs
git commit -m "feat(calibration): 分布指标聚合、候选分类与对比报告 runner"
```

---

## Task 5: 集成 `check` 聚合链 + 标定框架文档收尾

**Files:**
- Modify: `package.json`
- Modify: `docs/design/2026-07-10-resync-behavior-replay-calibration.md`

**Interfaces:**
- Consumes: `tests/calibration.test.mjs`（Task 2-4）、`replay.mjs`（Task 4）。

- [ ] **Step 1: package.json 加 `test:calibration` 并入 check**

在 `scripts` 中 `"test:cli"` 之后新增：

```json
    "test:calibration": "node tests/calibration.test.mjs",
```

并在 `"check"` 串尾（`... && pnpm run test:debt-pi` 之后）追加 ` && pnpm run test:calibration`。

- [ ] **Step 2: 跑总闸确认无回归**

Run: `pnpm run check`
Expected: exit 0；末尾出现 `calibration test: 6 ok, 0 failed`；既有各测试计数不变差。

- [ ] **Step 3: 更新标定框架文档 status 与 §7**

`docs/design/2026-07-10-resync-behavior-replay-calibration.md`：

frontmatter status 由：

```
status: framework-only（Phase 5 标定框架已定义；真跑待独立 gate 启动）
```

改为：

```
status: static-calibration-landed（静态重放标定已落地：synth+replay 出触发时机分布对比；效果类误路由/掉分仍待真模型抽样，真跑待独立 gate）
```

§7「脚手架用法」末尾追加一段：

```markdown
### 静态重放 runner（已落地 2026-07-10）

- `node tools/resync-calibration/replay.mjs`：对基线 + 可静态标定候选（阈值/冷却/weightCurve）跑合成场景（`synth.mjs`），输出注入频率 / 风暴率 / 档位分布 / arm→L1 中位间隔的候选 vs 基线对比；`--json` 输出结构化。
- 非触发时机候选（volumeUnit 单位耦合 / l2Snapshot 内容型 / selfPacedBudget core 未接入 / stallTicks 催办链）会打印跳过原因，不静默丢弃。
- 确定性、无真模型；测试见 `tests/calibration.test.mjs`（入 `pnpm run check`）。
- 效果类指标（误路由 / 掉分）仍属真跑范畴，见 §6 真跑 gate。
```

- [ ] **Step 4: 提交前扫描宿主无关 + 无残留**

Run: `git diff --check`，并确认新增内容不含消费者项目名、消费者目录约定或本机绝对路径。

- [ ] **Step 5: Commit**

```bash
git add package.json docs/design/2026-07-10-resync-behavior-replay-calibration.md
git commit -m "feat(calibration): test:calibration 入 check + 标定框架文档收尾"
```

---

## Task 6（后置·非阻塞）: 真实脱敏样本与分布校准

> 本任务把合成分布假设与真实会话对照，可在首期落地后独立进行；不阻塞前五个任务。若暂无真实会话样本，跳过并保留本节为待办。

**Files:**
- Create: `tools/resync-calibration/fixtures/README.md`
- Create: `tools/resync-calibration/fixtures/*.json`（真实脱敏事件序列）
- Modify: `tools/resync-calibration/replay.mjs`（可选：`--fixtures <dir>` 载入真实序列）

**Interfaces:**
- Consumes: `computeMetrics`（Task 4）。

- [ ] **Step 1: 采集并脱敏真实事件序列**

从本机 CC/Pi 会话导出若干 transcript，按 adapter 相同口径提取 `{volume, kbSync}` 序列（回合增量字节 + 是否 KB 同步），写成 `fixtures/<会话代号>.json`。**入仓前脱敏**：去除本机绝对路径、token、邮箱、手机号（`git diff --check` + 人工过一遍）。`fixtures/README.md` 说明采集口径与脱敏规则。

- [ ] **Step 2: 分布校准对照**

用 `computeMetrics(真实场景, baseline)` 与 `computeMetrics(合成场景, baseline)` 对照注入频率 / 风暴率 / 档位分布，判断合成假设是否贴近真实；偏差大则回 `synth.mjs` 调体量分布。记录对照结论到 `fixtures/README.md`。

- [ ] **Step 3: Commit**

```bash
git add tools/resync-calibration/fixtures
git commit -m "test(calibration): 真实脱敏样本 + 合成分布校准对照"
```

---

## Self-Review

**Spec coverage：**
- 方法论=分层静态首期 → Task 2-4（synth+replay+指标）；效果类推迟 → Global Constraints + §7 文档明示。
- 样本=混合（合成为主 + 真实校准）→ Task 2（合成）+ Task 6（真实校准，后置）。
- 产出=对比报告+人工选参、无绝对判定门/命中率 → Task 4 `main()` + 测试断言。
- core 能力边界（只 thresholds/cooldown + weightCurve 层预处理）→ `paramsToConfig` / `shapeVolume` / `classifyCandidate` 跳过逻辑（Task 3-4）。
- no silent cap → `NON_TIMING_SKIP` + `classifyCandidate` + `main()` 打印跳过（Task 1/4）+ 测试断言（Task 4 Step 1 第 6 块）。
- CI 集成 → Task 5。文档收尾 → Task 5 Step 3。

**Placeholder scan：** 无 TBD/TODO；每个改码步附完整代码或逐字 diff。Task 6 明确标注「后置·非阻塞」，非占位。

**Type consistency：** `diffParams` 全程返回 `{key,from,to}[]`（config 定义、plan 经 `formatDiffs` 打印、replay 用 `.key` 判 timing）；`replayScenario` 返回 `{tick,level}[]` 在 Task 3 定义、Task 4 `computeMetrics` 消费一致；`makeCandidate(label, overrides)` 签名跨 config/plan/replay/测试一致；`computeMetrics` 返回键 `injectFreq/stormRate/levelDist/medianArmToL1` 在 Task 4 定义与测试断言一致。

**决策依据备注：** 合成体量值（9000 触发 L1、+20000 触发 L2、storm 用两轮 re-arm 造 4 次注入）针对基线阈值 8192/24576 精算，使 Task 3/4 的指标断言可确定；`maxLevel=2` 使单 arm 周期最多 2 次注入，故 storm 场景须跨 re-arm 才达 ≥3 次风暴判据。
