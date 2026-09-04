---
status: done
date: 2026-07-10
---

> **2026-07-10 全部落地**：6 Task 完成，`pnpm run check` exit 0。额外扩展：`extends` 支持 `str | list[str]`（多 base 折叠合并 + diamond 环检测隔离）；生成物真相源随对账一并切 base（`kb-cli render` 无参默认渲染 base）。

# Topology `extends` 继承机制 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 实现 topology 的 `extends` yaml 继承（生产真相源抽到 `.kb-topology.base.yaml`、example 瘦身为 `extends + 演示`，616 行 → 约 40 行），并把 base 里 9 个 kb-* 成员节点从 `kind:skill`（依赖安装+harness 激活）**退化为 `kind:prompt + path`**（相对路径读 `SKILLS.md` 提示词，不依赖 KB 安装）。

**Architecture:** 新增纯函数模块 `cli/lib/kb-topology-extends.mjs`（`mergeTopology` 六段合并 + `expandExtends` 递归展开）；`loadTopology` 在 `parseYaml` 后、`validateTopologySchema` 前插入展开，使强制段（`REQUIRED_TOP_LEVEL_KEYS` / `MEMBER_IDS`）在展开后校验。对账真相源从 example 切到 base。成员退化用形态 B（保 `sub_modes`、删纯描述字段）——`MEMBER_IDS` 只查存在故 schema 不改、`kind:skill` 分支保留给消费者、`sub_modes` 对账不破。

**Tech Stack:** Node.js ESM、`yaml` 包、自研测试 harness（`node:assert/strict`，`ok/bad` 风格）。

**Truth sources:** `docs/design/2026-07-10-topology-extends-inheritance.md`（本计划的设计真相源，含合并语义字段级表）。

## Global Constraints

- **合并语义逐段写死**（照设计文档表，不靠类型猜测）：
  - `nodes`（键 `id`）：`entry_signals`/`sub_modes` 去重追加；其余标量派生覆盖；新 id 追加。
  - `edges`（键 `from`+`to`+`kind`）：`payload_fields` 去重追加；新键追加。
  - `chains`（键 `id`）：`hops` 整体替换（顺序敏感）；其余覆盖；新 id 追加。
  - `l0_short_circuit`（键 `id`）：`signals` 去重追加；`detection`/`label` 覆盖；新 id 追加。
  - `scenarios`（键 `id`）：整体覆盖并保持原位置；新 id 追加末尾（顺序=匹配优先级）。
  - `human_gates`（键 `skill`+`stage`）：`overridable:false` 被派生覆盖 → **报错**；否则覆盖；新键追加。
  - 顶层 `version`：base 与派生不一致 → 报错。
- **展开时机**：`loadTopology` 的 `parseYaml` 之后、`validateTopologySchema` 之前；无 `extends` 的文件走原路径不变（向后兼容）。
- **深度上限 5**，环/自引用/base 不存在 → 报错。
- **迁移无损**：`.kb-topology.example.yaml` 展开后与旧 616 行完整文件在 nodes/edges/chains/l0/scenarios/human_gates 上集合等价。
- **对账真相源** = `.kb-topology.base.yaml`（README/SKILL 镜像对 base）。
- **不改 schema 的 6 段结构**（extends 是分层不是融合）。
- **成员节点退化（形态 B）**：base 的 9 个 `MEMBER_IDS` 节点用 `kind:prompt` + `path: skills-def/<id>/SKILLS.md`（9 路径已验证存在）+ 保留原 `sub_modes`（对账依赖；无 sub_modes 的成员则不带此键）；删 `ref`/`responsibility`/`io`/`constraint_dimension`/`entry_signals`（退化后由 SKILLS.md 文件承载）。**不删** schema 的 `kind:skill` 分支（消费者仍可用）；`MEMBER_IDS` 只查节点存在故不改。
- AI 默认不自行 `git commit`；commit message **无 `Co-Authored-By` 尾巴**。宿主无关，不引入消费者名称/路径。

---

## File Structure

- `cli/lib/kb-topology-extends.mjs` — **新建**。`mergeTopology(base, derived)`、`expandExtends(data, baseDir, depth?, seen?)`、内部 `dedupe` 与六个段 merge 辅助。
- `cli/lib/kb-topology.mjs` — **改**。`loadTopology` import 并接线 `expandExtends`；新增 `.kb-topology.base.yaml` 常量。
- `cli/kb-check-topology.mjs` — **改**。对账真相源指向 base。
- `.kb-topology.base.yaml` — **新建**。迁入现 example 全部生产内容。
- `.kb-topology.example.yaml` — **改**。瘦成 `extends` + 演示。
- `tests/topology-extends.test.mjs` — **新建**。merge + expand 单测。
- `tests/topology.test.mjs`、`tests/cli.test.mjs` — **改**。适配展开与节点数。
- `package.json` — **改**。`test:topology-extends` 入 check。
- `docs/design/2026-07-10-topology-extends-inheritance.md` — **改**。status draft → implemented。

---

## Task 1: `mergeTopology` 六段合并纯函数

**Files:**
- Create: `cli/lib/kb-topology-extends.mjs`
- Create: `tests/topology-extends.test.mjs`

**Interfaces:**
- Produces: `mergeTopology(base, derived) -> { data: object, errors: string[] }`（`errors` 非空表示治理锁/version 冲突）。

- [ ] **Step 1: 写失败测试**

创建 `tests/topology-extends.test.mjs`：

```js
#!/usr/bin/env node
/* topology-extends.test.mjs — extends 合并/展开纯函数确定性测试 */
import assert from 'node:assert/strict';
import { mergeTopology } from '../cli/lib/kb-topology-extends.mjs';

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// 1. nodes：数组字段去重追加、标量覆盖、新 id 追加
try {
  const base = {
    version: 2,
    nodes: { a: { kind: 'skill', ref: 'a', io: 'read-only', entry_signals: ['x', 'y'], sub_modes: ['m1'] } },
    edges: [], chains: [], l0_short_circuit: [], scenarios: [], human_gates: [],
  };
  const derived = {
    nodes: {
      a: { io: 'write-constructive', entry_signals: ['y', 'z'] },
      b: { kind: 'prompt', payload: 'hi' },
    },
  };
  const { data, errors } = mergeTopology(base, derived);
  assert.equal(errors.length, 0, '无错误');
  assert.equal(data.nodes.a.io, 'write-constructive', '标量派生覆盖');
  assert.deepEqual(data.nodes.a.entry_signals, ['x', 'y', 'z'], '数组去重追加');
  assert.deepEqual(data.nodes.a.sub_modes, ['m1'], '派生未提供的数组保留 base');
  assert.equal(data.nodes.b.payload, 'hi', '新 id 追加');
  ok('nodes 合并');
} catch (e) { bad('nodes', e); }

// 2. scenarios：整体覆盖保持位置 + 新增追加末尾
try {
  const base = {
    version: 2, nodes: {}, edges: [], chains: [], l0_short_circuit: [], human_gates: [],
    scenarios: [{ id: 's1', signal: 'a', chain: ['x'] }, { id: 's2', signal: 'b', chain: ['y'] }],
  };
  const derived = { scenarios: [{ id: 's1', signal: 'A2', chain: ['z'] }, { id: 's3', signal: 'c', chain: ['w'] }] };
  const { data } = mergeTopology(base, derived);
  assert.equal(data.scenarios[0].signal, 'A2', 's1 原位整体覆盖');
  assert.equal(data.scenarios.length, 3, 's3 追加');
  assert.equal(data.scenarios[2].id, 's3', '新场景在末尾');
  ok('scenarios 合并');
} catch (e) { bad('scenarios', e); }

// 3. human_gates：overridable:false 被覆盖 → 报错
try {
  const base = {
    version: 2, nodes: {}, edges: [], chains: [], l0_short_circuit: [], scenarios: [],
    human_gates: [{ skill: 'kb-curate', stage: 'execute', overridable: false, enforce: 'soft' }],
  };
  const derived = { human_gates: [{ skill: 'kb-curate', stage: 'execute', enforce: 'hook' }] };
  const { errors } = mergeTopology(base, derived);
  assert.ok(errors.some((e) => e.includes('kb-curate') && e.includes('execute')), '治理锁报错');
  ok('human_gates 治理锁');
} catch (e) { bad('gates', e); }

// 4. chains：hops 整体替换；version 冲突报错
try {
  const base = {
    version: 2, nodes: {}, edges: [], l0_short_circuit: [], scenarios: [], human_gates: [],
    chains: [{ id: 'c1', hops: ['a', 'b'] }],
  };
  const { data } = mergeTopology(base, { chains: [{ id: 'c1', hops: ['x', 'y', 'z'] }] });
  assert.deepEqual(data.chains[0].hops, ['x', 'y', 'z'], 'hops 整体替换');
  const { errors } = mergeTopology(base, { version: 3 });
  assert.ok(errors.some((e) => e.includes('version')), 'version 冲突报错');
  ok('chains + version');
} catch (e) { bad('chains', e); }

console.log(`\ntopology-extends test: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
```

- [ ] **Step 2: 运行确认 RED**

Run: `node tests/topology-extends.test.mjs`
Expected: FAIL——`kb-topology-extends.mjs` 不存在。

- [ ] **Step 3: 实现 `mergeTopology`**

创建 `cli/lib/kb-topology-extends.mjs`：

```js
/**
 * @file kb-topology-extends.mjs — topology extends 继承的合并与展开纯逻辑
 * @module cli/lib/kb-topology-extends
 *
 * 合并语义逐段写死（见 docs/design/2026-07-10-topology-extends-inheritance.md）：
 * 数组字段去重追加、标量派生覆盖、hops/scenario 整体替换、human_gates overridable:false 锁死。
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { parse as parseYaml } from 'yaml';

const MAX_EXTENDS_DEPTH = 5;

/** 去重保序合并两个数组。 */
function dedupe(a = [], b = []) {
  const out = [];
  const seen = new Set();
  for (const v of [...a, ...b]) {
    const k = typeof v === 'object' ? JSON.stringify(v) : v;
    if (!seen.has(k)) { seen.add(k); out.push(v); }
  }
  return out;
}

const NODE_ARRAY_FIELDS = ['entry_signals', 'sub_modes'];

function mergeNodes(base = {}, derived = {}) {
  const out = { ...base };
  for (const [id, dn] of Object.entries(derived)) {
    if (!out[id]) { out[id] = dn; continue; }
    const merged = { ...out[id], ...dn };
    for (const f of NODE_ARRAY_FIELDS) {
      if (Array.isArray(out[id][f]) || Array.isArray(dn[f])) {
        merged[f] = dedupe(out[id][f] || [], dn[f] || []);
      }
    }
    out[id] = merged;
  }
  return out;
}

/** 通用「按键 upsert 数组」：同键 → 覆盖标量 + 指定数组字段去重追加；新键追加。 */
function mergeKeyedList(base = [], derived = [], keyOf, arrayFields = []) {
  const map = new Map(base.map((x) => [keyOf(x), x]));
  const order = base.map((x) => keyOf(x));
  for (const d of derived) {
    const k = keyOf(d);
    if (map.has(k)) {
      const merged = { ...map.get(k), ...d };
      for (const f of arrayFields) {
        if (Array.isArray(map.get(k)[f]) || Array.isArray(d[f])) {
          merged[f] = dedupe(map.get(k)[f] || [], d[f] || []);
        }
      }
      map.set(k, merged);
    } else { map.set(k, d); order.push(k); }
  }
  return order.map((k) => map.get(k));
}

/** scenarios：整体覆盖保持原位置，新增追加末尾。 */
function mergeScenarios(base = [], derived = []) {
  const out = [...base];
  const idx = new Map(base.map((s, i) => [s.id, i]));
  for (const ds of derived) {
    if (idx.has(ds.id)) out[idx.get(ds.id)] = ds;
    else out.push(ds);
  }
  return out;
}

function mergeGates(base = [], derived = []) {
  const key = (g) => `${g.skill}|${g.stage}`;
  const map = new Map(base.map((g) => [key(g), g]));
  const order = base.map((g) => key(g));
  const errors = [];
  for (const dg of derived) {
    const k = key(dg);
    if (map.has(k)) {
      if (map.get(k).overridable === false) {
        errors.push(`human_gate ${dg.skill}/${dg.stage} 不可覆盖（overridable:false，治理锁）`);
        continue;
      }
      map.set(k, { ...map.get(k), ...dg });
    } else { map.set(k, dg); order.push(k); }
  }
  return { gates: order.filter((k) => map.has(k)).map((k) => map.get(k)), errors };
}

/**
 * 合并 base 与派生 topology（派生为覆盖端）。
 * @returns {{ data: object, errors: string[] }}
 */
export function mergeTopology(base, derived) {
  const errors = [];
  if (derived.version !== undefined && base.version !== undefined && derived.version !== base.version) {
    errors.push(`extends version 冲突：base=${base.version} derived=${derived.version}`);
  }
  const { gates, errors: gateErrors } = mergeGates(base.human_gates, derived.human_gates);
  errors.push(...gateErrors);
  const data = {
    ...base,
    ...derived,
    version: base.version ?? derived.version,
    nodes: mergeNodes(base.nodes, derived.nodes),
    edges: mergeKeyedList(base.edges, derived.edges, (e) => `${e.from}|${e.to}|${e.kind}`, ['payload_fields']),
    chains: mergeKeyedList(base.chains, derived.chains, (c) => c.id, []),
    l0_short_circuit: mergeKeyedList(base.l0_short_circuit, derived.l0_short_circuit, (x) => x.id, ['signals']),
    scenarios: mergeScenarios(base.scenarios, derived.scenarios),
    human_gates: gates,
  };
  delete data.extends;
  return { data, errors };
}

export { MAX_EXTENDS_DEPTH, dedupe };
```

- [ ] **Step 4: 运行确认 GREEN**

Run: `node tests/topology-extends.test.mjs`
Expected: `4 ok, 0 failed`。

- [ ] **Step 5: Commit**

```bash
git add cli/lib/kb-topology-extends.mjs tests/topology-extends.test.mjs
git commit -m "feat(topology): extends 六段合并纯函数 mergeTopology + 测试"
```

---

## Task 2: `expandExtends` 递归展开

**Files:**
- Modify: `cli/lib/kb-topology-extends.mjs`
- Modify: `tests/topology-extends.test.mjs`

**Interfaces:**
- Consumes: `mergeTopology`（Task 1）。
- Produces: `expandExtends(data, baseDir, depth?, seen?) -> object`（无 `extends` 原样返回；否则读 base→递归展开→合并；深度/环/缺失/治理锁 → throw）。

- [ ] **Step 1: 写失败测试**

在 `tests/topology-extends.test.mjs` 顶部 import 追加 `expandExtends`，并在 chains 块后插入（用临时文件构造 base）：

```js
import { expandExtends } from '../cli/lib/kb-topology-extends.mjs';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// 5. expandExtends 端到端：派生 extends base，合并后含 base 节点 + 派生节点
try {
  const dir = mkdtempSync(join(tmpdir(), 'ext-'));
  writeFileSync(join(dir, 'base.yaml'),
    'version: 2\nnodes:\n  a:\n    kind: skill\n    ref: a\n    io: read-only\nedges: []\nchains: []\nl0_short_circuit: []\nscenarios: []\nhuman_gates: []\n');
  const derived = { extends: './base.yaml', nodes: { b: { kind: 'prompt', payload: 'hi' } } };
  const expanded = expandExtends(derived, dir);
  assert.ok(expanded.nodes.a && expanded.nodes.b, '含 base.a 与 derived.b');
  assert.equal(expanded.extends, undefined, '展开后 extends 键被移除');
  // 环检测
  writeFileSync(join(dir, 'loop.yaml'), "extends: './loop.yaml'\nversion: 2\n");
  assert.throws(() => expandExtends({ extends: './loop.yaml' }, dir), /环|depth|上限/, '环或深度报错');
  rmSync(dir, { recursive: true, force: true });
  ok('expandExtends 端到端 + 环检测');
} catch (e) { bad('expandExtends', e); }
```

- [ ] **Step 2: 运行确认 RED**

Run: `node tests/topology-extends.test.mjs`
Expected: FAIL——`expandExtends` 未导出。

- [ ] **Step 3: 实现 `expandExtends`**

在 `kb-topology-extends.mjs` 追加：

```js
/**
 * 递归展开 extends：无 extends 原样返回；否则读 base 文件、递归展开、合并。
 * @param {object} data - 已 parseYaml 的对象
 * @param {string} baseDir - data 所在目录（用于解析相对 extends 路径）
 * @param {number} [depth]
 * @param {Set<string>} [seen] - 已访问的 base 绝对路径（环检测）
 * @returns {object} 展开后的完整 topology
 */
export function expandExtends(data, baseDir, depth = 0, seen = new Set()) {
  if (!data || typeof data !== 'object' || data.extends === undefined) return data;
  if (depth >= MAX_EXTENDS_DEPTH) {
    throw new Error(`extends 继承深度超过上限 ${MAX_EXTENDS_DEPTH}`);
  }
  const basePath = resolve(baseDir, String(data.extends));
  if (seen.has(basePath)) throw new Error(`extends 检测到环：${basePath}`);
  seen.add(basePath);
  if (!existsSync(basePath)) throw new Error(`extends base 文件不存在：${basePath}`);
  const baseRaw = parseYaml(readFileSync(basePath, 'utf-8'));
  const baseExpanded = expandExtends(baseRaw, dirname(basePath), depth + 1, seen);
  const { data: merged, errors } = mergeTopology(baseExpanded, data);
  if (errors.length > 0) throw new Error(`extends 合并冲突：${errors.join('; ')}`);
  return merged;
}
```

- [ ] **Step 4: 运行确认 GREEN**

Run: `node tests/topology-extends.test.mjs`
Expected: `5 ok, 0 failed`。

- [ ] **Step 5: Commit**

```bash
git add cli/lib/kb-topology-extends.mjs tests/topology-extends.test.mjs
git commit -m "feat(topology): expandExtends 递归展开（深度上限+环检测）"
```

---

## Task 3: `loadTopology` 接线展开

**Files:**
- Modify: `cli/lib/kb-topology.mjs`
- Modify: `tests/topology-extends.test.mjs`

**Interfaces:**
- Consumes: `expandExtends`。
- Produces: `loadTopology` 对含 `extends` 的文件先展开再校验；`baseTopologyPath` 常量。

- [ ] **Step 1: 写失败测试**

在 `tests/topology-extends.test.mjs` chains/expand 块后插入（用 loadTopology 端到端）：

```js
import { loadTopology } from '../cli/lib/kb-topology.mjs';

// 6. loadTopology 展开后过 schema（派生文件本身缺强制段，展开后满足）
try {
  const dir = mkdtempSync(join(tmpdir(), 'load-'));
  // base 用仓库真实 base（Task 4 会建）——此步先用最小合法 base 验证接线
  const fs2 = await import('node:fs');
  const realBase = fs2.readFileSync('.kb-topology.base.yaml', 'utf-8');
  writeFileSync(join(dir, 'base.yaml'), realBase);
  writeFileSync(join(dir, 'derived.yaml'), "extends: './base.yaml'\n");
  const res = loadTopology(join(dir, 'derived.yaml'));
  assert.equal(res.ok, true, `派生展开后过 schema（errors: ${res.errors.join(';')}）`);
  rmSync(dir, { recursive: true, force: true });
  ok('loadTopology 展开后校验');
} catch (e) { bad('loadTopology', e); }
```

> 注：本步依赖 Task 4 的 `.kb-topology.base.yaml`。执行顺序上 Task 4 建 base 后本测试才绿；实现 Step 3 接线后先跑 Task 1/2 用例确认不回归，Task 4 完成后再回归本用例。

- [ ] **Step 2: 运行确认 RED**

Run: `node tests/topology-extends.test.mjs`
Expected: 前 5 块仍绿；第 6 块 FAIL（base 文件未建 / 未接线）。

- [ ] **Step 3: 接线 `loadTopology`**

`cli/lib/kb-topology.mjs`：顶部 import 加 `import { expandExtends } from './kb-topology-extends.mjs';` 与 `import { dirname } from 'node:path';`；新增常量 `export const baseTopologyPath = resolve(repoRoot, '.kb-topology.base.yaml');`。

在 `loadTopology` 的 `data = parseYaml(raw);` 成功之后、`validateTopologySchema(data)` 之前插入：

```js
  try {
    data = expandExtends(data, dirname(activePath));
  } catch (e) {
    return {
      ok: false, data: null,
      errors: [`extends 展开失败: ${/** @type {Error} */ (e).message}`],
      malformed: true,
    };
  }
```

- [ ] **Step 4: 运行专项确认前 5 块不回归**

Run: `node tests/topology-extends.test.mjs`
Expected: 前 5 块 `OK`；第 6 块仍 FAIL（待 Task 4 建 base）。

- [ ] **Step 5: Commit**

```bash
git add cli/lib/kb-topology.mjs tests/topology-extends.test.mjs
git commit -m "feat(topology): loadTopology 接线 extends 展开（展开后校验）"
```

---

## Task 4: 建 base + 瘦身 example（迁移无损）

**Files:**
- Create: `.kb-topology.base.yaml`
- Modify: `.kb-topology.example.yaml`

**Interfaces:**
- Consumes: `expandExtends` / `loadTopology`（Task 2-3）。

- [ ] **Step 1: 建 `.kb-topology.base.yaml`（含成员退化 · 形态 B）**

把当前 `.kb-topology.example.yaml` 的生产内容迁入 `.kb-topology.base.yaml`：`version` + `edges` + 13 `chains` + `l0_short_circuit` + 13 生产 `scenarios` + `human_gates` **原样**；但 9 个 `MEMBER_IDS` 节点**退化为形态 B**——每个从 `kind:skill`（含 ref/responsibility/io/constraint_dimension/entry_signals）改为 `kind:prompt` + `path` + 保留原 `sub_modes`，例如：

```yaml
  kb-recall:
    kind: prompt
    path: skills-def/kb-recall/SKILLS.md
    sub_modes:
      - boundary-sense
      - confidence-check
      - history-trace
      - domain-understand
```

无 `sub_modes` 的成员（kb-websearch、kb-ext-deepwiki、kb-ext-context7、kb-ext-notion）退化后只有 `kind:prompt` + `path`。删除全部 ref/responsibility/io/constraint_dimension/entry_signals。**不含**三个演示节点与两个演示场景（留在 example）。顶部注释：「基础生产真相源；成员节点以相对 `path` 读 SKILLS.md（不依赖 KB 安装）；被 example 与运行时 `.kb-topology.yaml` 通过 extends 继承」。

- [ ] **Step 2: 瘦身 `.kb-topology.example.yaml`**

整个文件替换为：

```yaml
# topology 派生示例：演示如何用 extends 继承基础真相源并扩展自己的节点/场景。
# 生产 9 skill、链谱、场景、闸门全部继承自 .kb-topology.base.yaml，此处只写扩展。
# 消费者可 copy 为 .kb-topology.yaml 后按需增删下面的演示节点与场景。

extends: .kb-topology.base.yaml

nodes:
  # 演示三种非 skill kind：prompt（内联 payload）、script（带 gate）、prompt（path 引用）
  doc-review:
    kind: prompt
    payload: "请根据项目规范审查以下文档：检查一致性、术语统一性、格式规范。"

  health-check:
    kind: script
    run: node cli/kb-check-topology.mjs
    gate: true
    enforce: soft

  fragment-recall:
    kind: prompt
    path: docs/fragments/recall-cheatsheet.md

scenarios:
  - id: doc-health-check
    label: 文档健康检查（示例）
    category: 维护型
    signal: 用户说「文档体检/健康检查/文档质量」
    signals:
      - 文档体检
      - 文档健康
      - 文档质量
    route_to: health-check
    chain:
      - doc-review
      - health-check
    sub_mode: null
    default_depth: L1

  - id: fragment-consume
    label: 片段化消费（示例）
    category: 感知型
    signal: 用户说「片段召回/正文片段」
    signals:
      - 片段召回
      - 正文片段
    route_to: fragment-recall
    chain:
      - fragment-recall
    sub_mode: null
    default_depth: L1
```

- [ ] **Step 3: 验证迁移无损（展开等价）**

Run:

```bash
node -e "
import('./cli/lib/kb-topology.mjs').then(async (m) => {
  const ex = m.parseTopology('.kb-topology.example.yaml');
  const members = m.MEMBER_IDS;
  const asPrompt = members.every((id) => ex.nodes[id]?.kind === 'prompt' && String(ex.nodes[id]?.path || '').includes(id));
  const subModesKept = ex.nodes['kb-recall'].sub_modes?.length === 4;
  const demoNodes = ['doc-review','health-check','fragment-recall'].every((id) => ex.nodes[id]);
  const demoScen = ex.scenarios.filter((s) => ['doc-health-check','fragment-consume'].includes(s.id)).length === 2;
  console.log('9 成员退化 prompt+path:', asPrompt, '| sub_modes 保留:', subModesKept, '| 3 演示节点:', demoNodes, '| 2 演示场景:', demoScen, '| 节点数:', Object.keys(ex.nodes).length, '| 场景数:', ex.scenarios.length);
});
"
```

Expected: `9 成员退化 prompt+path: true | sub_modes 保留: true | 3 演示节点: true | 2 演示场景: true | 节点数: 12 | 场景数: 15`。

- [ ] **Step 4: 回归 Task 3 第 6 块**

Run: `node tests/topology-extends.test.mjs`
Expected: 全 6 块 `OK`，`6 ok, 0 failed`。

- [ ] **Step 5: Commit**

```bash
git add .kb-topology.base.yaml .kb-topology.example.yaml
git commit -m "refactor(topology): 生产内容迁入 base，example 瘦身为 extends+演示"
```

---

## Task 5: 对账真相源切 base + tests 适配

**Files:**
- Modify: `cli/kb-check-topology.mjs`
- Modify: `tests/topology.test.mjs`
- Modify: `tests/cli.test.mjs`

**Interfaces:**
- Consumes: `baseTopologyPath`、展开后的 example。

- [ ] **Step 1: kb-check-topology 对账源指向 base**

`cli/kb-check-topology.mjs`：把读取/对账 `.kb-topology.example.yaml` 的路径改为 `.kb-topology.base.yaml`（README/SKILL 镜像的 9 skill、13 scenario、链谱均在 base）。mermaid 生成物若从 example 渲染，一并改为从 base 渲染。保留注释说明「对账真相源 = base；example 是继承演示，不参与生产对账」。

- [ ] **Step 2: topology.test 节点数适配**

`tests/topology.test.mjs`：硬编码节点数断言的对象改为 base（9 skill，无演示节点 → 9）或改为「读展开后的 example 断言 12」。二选一取与该测试语义一致的：若该测试断言的是「生产成员齐全」用 base=9；若断言的是「example 完整拓扑」用展开后=12。按测试原意选择并注释。

- [ ] **Step 3: cli.test fixture 展开路径修复**

`tests/cli.test.mjs`：凡 copy `.kb-topology.example.yaml` 到临时目录当 fixture 的用例，改为**同时 copy `.kb-topology.base.yaml` 到同一临时目录**（使 `extends: .kb-topology.base.yaml` 相对路径可解析）；或若该用例只需生产拓扑，直接 copy base。逐个 fixture 用例核对展开后节点/场景断言仍成立。

- [ ] **Step 4: 跑受影响测试**

Run: `node tests/topology.test.mjs && node tests/cli.test.mjs && node cli/kb-check-topology.mjs`
Expected: 三者均通过（topology.test 断言与所选真相源一致、cli.test fixture 展开成功、check-topology 对账 base 无漂移）。

- [ ] **Step 5: Commit**

```bash
git add cli/kb-check-topology.mjs tests/topology.test.mjs tests/cli.test.mjs
git commit -m "refactor(topology): 对账真相源切 base + tests 适配 extends"
```

---

## Task 6: check 集成 + 文档收尾

**Files:**
- Modify: `package.json`
- Modify: `docs/design/2026-07-10-topology-extends-inheritance.md`

- [ ] **Step 1: test:topology-extends 入 check**

`package.json` scripts 加 `"test:topology-extends": "node tests/topology-extends.test.mjs"`，并插入 `check` 聚合链（`test:topology` 之后）。

- [ ] **Step 2: 跑全量 check**

Run: `pnpm run check`
Expected: exit 0；含 `topology-extends test: 6 ok`；既有各测试不变差。

- [ ] **Step 3: 更新设计文档 status**

`docs/design/2026-07-10-topology-extends-inheritance.md` frontmatter status `draft` → `implemented（2026-07-10 落地：base+example 分层、六段合并、展开后校验、对账切 base）`。

- [ ] **Step 4: 宿主无关扫描**

Run: `git diff --check`，确认新增内容不含消费者项目名、目录约定或本机绝对路径。

- [ ] **Step 5: Commit**

```bash
git add package.json docs/design/2026-07-10-topology-extends-inheritance.md
git commit -m "feat(topology): test:topology-extends 入 check + 设计文档收尾"
```

---

## Self-Review

**Spec coverage：** 文件结构→Task 4；extends 语法/深度/环→Task 2；六段合并语义→Task 1（Global Constraints 逐段）；展开时机→Task 3；对账真相源变更→Task 5 Step 1；影响面 tests→Task 5 Step 2-3；验收锚点（迁移无损/治理锁/深度环）→Task 4 Step 3 + Task 1 Step 1 用例 + Task 2 Step 1 用例。

**Placeholder scan：** 无 TBD/TODO；merge/expand 全代码给出；Task 3 Step 1 与 Task 4 的执行顺序依赖已显式标注（base 建成后回归）。

**Type consistency：** `mergeTopology` 全程返回 `{data, errors}`（Task 1 定义、expandExtends 消费一致）；`expandExtends(data, baseDir, depth?, seen?)` 签名跨 Task 2/3 一致；`mergeKeyedList(base, derived, keyOf, arrayFields)` 复用于 edges/chains/l0；节点总数 12 / 场景 15（Task 4 Step 3）与 topology.test 适配（Task 5 Step 2）呼应。

**决策备注：** cli.test fixture 展开路径是最易踩的坑（相对 extends 在 tmpdir 找不到 base）——Task 5 Step 3 显式要求同 copy base。topology.test 节点数断言按「生产成员(9) vs 完整 example(12)」二选一，交实现者按测试原意定，不预设。
