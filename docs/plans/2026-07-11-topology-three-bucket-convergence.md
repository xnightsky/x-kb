# Topology 三桶收敛 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `.kb-topology.base.yaml` 顶层从 8 段收敛为 `nodes / flow / scenarios` 三桶 + `version/router/render` 三标量，删除所有重复镜像、退化字段、零消费装饰，行为不变。

**Architecture:** 硬切、无向后兼容。`edges`→`flow.graph`、`chains`→`flow.chains`、`l0_short_circuit`→`scenarios`（`category:短路型` + `route_to:skip`）、`human_gates`→`nodes[].gates`、`virtual_nodes`→从 flow 推导。`route_to` 升级为三态（节点 id / `flow.chains` 链 id / `skip`）。单元函数先用内联新形态 fixture TDD，末尾统一翻真实 base/example + 重渲染 + 对账。

**Tech Stack:** Node.js ESM（`.mjs`）、`yaml`@2.9、`node:test` + `node:assert`。

## Global Constraints

- 顶层三桶 + 三标量：`version / router / render / nodes / flow / scenarios`，不得再出现 `edges / chains / l0_short_circuit / human_gates / virtual_nodes`（拼写逐字）。
- `version` 恒为 `2`。
- `route_to` 三态：`nodes` 成员 id ∨ `flow.chains` 链 id ∨ 字面 `skip`。
- 短路型场景：`category: 短路型` ⟺ `route_to: skip`（双向锁）；短路型**不带** `signal`、不进 `x-kb scenarios` 菜单、不进 README 速查表。
- 路由型场景保留 `signal`（单数，人读）、`sub_mode`、`default_depth` 三字段（含显式 `null`，供 README 逐列对账）。
- 人批闸门 `overridable: false` 恒定，写死进校验与 extends 治理锁，不入 yaml。
- 虚拟节点集 = `flow.graph`(from/to) ∪ `flow.chains`(hops) − `nodes` 成员 − `router` − 保留词 `skip`/`nodes`，再并入 `router`。
- 提交信息结尾附：`Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`
- 验收门：`node cli/kb-check-topology.mjs` 全绿 + `node --test tests/` 全绿 + `x-kb render` 后 `git diff` 生成物仅等价迁移。

---

## 文件结构

| 文件 | 职责 | 本计划动作 |
|---|---|---|
| `cli/lib/kb-topology.mjs` | 解析入口 + schema + 派生器 | 改 `REQUIRED_TOP_LEVEL_KEYS`、`getVirtualNodes`、`validateTopologySchema`；删 `DEFAULT_VIRTUAL_NODES` |
| `cli/domain/kb-topology-resolve.mjs` | 确定性路由 | `route_to` 三态分发、短路型过滤匹配 |
| `cli/domain/kb-topology-validate.mjs` | 扩展校验 + 派生查询 | flow 引用校验、`getSpectrumChainIds`/`getL0Ids`/`getRequiredHumanGates` 数据源 |
| `cli/lib/kb-topology-extends.mjs` | extends 合并 | `mergeTopology` 合并表：flow 子段、nodes.gates 治理锁；删旧段分支 |
| `cli/render/kb-topology-render.mjs` | Mermaid 生成 | 四图数据源迁移 |
| `cli/kb-check-topology.mjs` | 文档对账 | scenarios 对账过滤短路型 |
| `cli/commands/kb-topology-scenarios.mjs` | scenarios 菜单 | 过滤短路型 |
| `.kb-topology.base.yaml` | 生产真相源 | 重写为三桶形态 |
| `.kb-topology.example.yaml` | 派生演示 | 改新形态 |
| `tests/topology.test.mjs` | schema 单测 | fixtures `chain`→`route_to`、flow/gates 用例 |
| `tests/topology-extends.test.mjs` | 合并单测 | 删 virtual_nodes 用例、加 flow/gates 用例 |
| `tests/cli.test.mjs` | 集成单测 | resolve chain_template、scenarios 菜单断言 |
| `tests/flow.test.mjs` | 排链单测 | 数据源随迁移核查 |

---

## Task 1: schema 顶层键 + getVirtualNodes 推导（lib/kb-topology.mjs）

**Files:**
- Modify: `cli/lib/kb-topology.mjs`（`DEFAULT_VIRTUAL_NODES` 19-28、`getVirtualNodes` 35-39、`REQUIRED_TOP_LEVEL_KEYS` 76-84、`validateTopologySchema` scenarios 段 171-191 与 human_gates 段 202-212）
- Test: `tests/topology.test.mjs`

**Interfaces:**
- Produces: `getVirtualNodes(topology) → Set<string>`（含 router）；`validateTopologySchema(data) → string[]`；`REQUIRED_TOP_LEVEL_KEYS = ['version','nodes','flow','scenarios']`。

- [ ] **Step 1: 写失败测试**（追加到 `tests/topology.test.mjs` 末尾）

```js
// === 三桶收敛：schema + getVirtualNodes ===
import { getVirtualNodes } from '../cli/lib/kb-topology.mjs';

const THREE_BUCKET_FIXTURE = {
  version: 2,
  router: 'kb-routing',
  nodes: {
    'kb-recall': { kind: 'prompt', path: 'p', sub_modes: ['history-trace'] },
    'kb-curate': {
      kind: 'prompt', path: 'p', sub_modes: ['scan', 'propose'],
      gates: [{ sub_mode: 'propose', enforce: 'soft', note: 'x' }],
    },
  },
  flow: {
    graph: [{ from: 'kb-recall', to: 'external-sources', kind: 'handoff' }],
    chains: [{ id: 'c1', name: 'C1', hops: ['kb-recall', 'external-sources'] }],
  },
  scenarios: [
    { id: 'fix-bug', category: '任务型', label: '修', signal: 'x', signals: ['bug'], route_to: 'kb-recall', sub_mode: null, default_depth: 'L1' },
    { id: 'mechanical', category: '短路型', label: '机械', signals: ['rename'], route_to: 'skip' },
  ],
};

try {
  const errs = validateTopologySchema(THREE_BUCKET_FIXTURE);
  assert.deepEqual(errs, [], `三桶 fixture 应过 schema，实得: ${errs.join(' | ')}`);
  ok('三桶 fixture 过 schema');
} catch (e) { bad('三桶 schema', e); }

try {
  const vs = getVirtualNodes(THREE_BUCKET_FIXTURE);
  assert.ok(vs.has('external-sources'), '应从 flow 推导出 external-sources');
  assert.ok(vs.has('kb-routing'), '虚拟集应含 router');
  assert.ok(!vs.has('kb-recall'), '成员不算虚拟节点');
  ok('getVirtualNodes 从 flow 推导');
} catch (e) { bad('getVirtualNodes 推导', e); }

try {
  const bad1 = { ...THREE_BUCKET_FIXTURE, scenarios: [
    { id: 'x', category: '任务型', label: 'x', signal: 's', signals: ['a'], route_to: 'skip', sub_mode: null, default_depth: 'L1' },
  ] };
  const errs = validateTopologySchema(bad1);
  assert.ok(errs.some((e) => e.includes('route_to: skip')), 'route_to:skip 非短路型应报错');
  ok('route_to:skip↔短路型 双向锁');
} catch (e) { bad('skip 双向锁', e); }
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test tests/topology.test.mjs`
Expected: FAIL —— `getVirtualNodes` 仍读 `virtual_nodes`、schema 仍要求旧段。

- [ ] **Step 3: 改 REQUIRED_TOP_LEVEL_KEYS**（`cli/lib/kb-topology.mjs:76-84`）

```js
/** schema 要求的顶层段（三桶 + version） */
export const REQUIRED_TOP_LEVEL_KEYS = [
  'version',
  'nodes',
  'flow',
  'scenarios',
];
```

- [ ] **Step 4: 删 DEFAULT_VIRTUAL_NODES、重写 getVirtualNodes**（替换 `cli/lib/kb-topology.mjs:19-39`）

```js
/** @param {object} topology @returns {string} 调度器节点 id */
export function getRouterId(topology) {
  return topology?.router ?? 'kb-routing'; // boundary-allow
}

/**
 * 虚拟 hop 节点集从 flow 推导：flow.graph(from/to) ∪ flow.chains(hops)，
 * 减去成员、router、保留词（skip / nodes），再并入 router（沿用「含调度器 id」约定，供 hop 合法性判断）。
 * @param {object} topology @returns {Set<string>}
 */
export function getVirtualNodes(topology) {
  const router = getRouterId(topology);
  const members = new Set(Object.keys(topology?.nodes ?? {}));
  const reserved = new Set([router, 'skip', 'nodes']);
  const out = new Set();
  const flow = topology?.flow ?? {};
  for (const e of flow.graph ?? []) {
    for (const h of [e?.from, e?.to]) {
      if (h && !members.has(h) && !reserved.has(h)) out.add(h);
    }
  }
  for (const c of flow.chains ?? []) {
    for (const h of c?.hops ?? []) {
      if (h && !members.has(h) && !reserved.has(h)) out.add(h);
    }
  }
  out.add(router);
  return out;
}
```

- [ ] **Step 5: 重写 scenarios 校验段**（替换 `cli/lib/kb-topology.mjs:171-191`）

```js
  if (Array.isArray(root.scenarios)) {
    const allNodeIds = new Set(Object.keys(/** @type {Record<string,unknown>} */ (root.nodes || {})));
    const allChainIds = new Set((root.flow?.chains || []).map((c) => c?.id).filter(Boolean));

    for (const s of root.scenarios) {
      const sid = s?.id ?? '?';
      const isShort = s?.category === '短路型';
      // 短路型 ⟺ route_to:skip 双向锁
      if (isShort && s?.route_to !== 'skip') {
        errors.push(`scenarios.${sid} 短路型须 route_to: skip`);
      }
      if (!isShort && s?.route_to === 'skip') {
        errors.push(`scenarios.${sid} route_to: skip 须 category: 短路型`);
      }
      // signal 仅路由型必填
      if (!isShort && (!s?.signal || typeof s.signal !== 'string' || String(s.signal).trim() === '')) {
        errors.push(`scenarios.${sid} 路由型 signal 必须为非空字符串`);
      }
      // route_to 合法性
      const route = s?.route_to;
      if (route && route !== 'skip' && !allNodeIds.has(route) && !allChainIds.has(route)) {
        errors.push(`scenarios.${sid} route_to 未声明: ${route}（须为节点 id、flow.chains 链 id 或 skip）`);
      }
    }
  }
```

- [ ] **Step 6: 加 flow 段校验 + node.gates 校验、删 human_gates 段**

在 `cli/lib/kb-topology.mjs` 的 nodes 循环内（`166` 附近 gate 校验后）追加 gates 校验：

```js
      // node.gates（承接 human_gates 下沉）：sub_mode 须在本节点 sub_modes 内，enforce∈{soft,hook}
      if ('gates' in entry) {
        const gates = Array.isArray(entry.gates) ? entry.gates : [];
        const subModes = new Set(Array.isArray(entry.sub_modes) ? entry.sub_modes : []);
        for (const g of gates) {
          if (!g || !subModes.has(g.sub_mode)) {
            errors.push(`nodes.${id} gates.sub_mode 未在 sub_modes 内: ${g?.sub_mode}`);
          }
          if (!g?.enforce || !['soft', 'hook'].includes(String(g.enforce))) {
            errors.push(`nodes.${id} gates enforce 缺失或非法（须 soft 或 hook）: ${g?.sub_mode}`);
          }
        }
      }
```

在 scenarios 段后、原 chains 段（193-200）前，新增 flow 校验并**替换**原 `root.chains` 段为 `root.flow?.chains`：

```js
  const flow = root.flow;
  if (!flow || typeof flow !== 'object') {
    errors.push('缺少或非法顶层段: flow');
  } else {
    for (const e of flow.graph ?? []) {
      if (!e?.from || !e?.to || !e?.kind) {
        errors.push(`flow.graph 条目须含 from/to/kind: ${JSON.stringify(e)}`);
      }
    }
    const seenChainIds = new Set();
    for (const c of flow.chains ?? []) {
      if (!c?.id) errors.push('flow.chains 条目缺少 id');
      else if (seenChainIds.has(c.id)) errors.push(`flow.chains 链 id 重复: ${c.id}`);
      else seenChainIds.add(c.id);
      if (!Array.isArray(c?.hops) || c.hops.length < 2) {
        errors.push(`flow.chains.${c?.id ?? '?'} hops 必须 ≥2 跳`);
      }
    }
  }
```

删除原 `if (Array.isArray(root.chains))`（193-200）与 `if (Array.isArray(root.human_gates))`（202-212）两段。

- [ ] **Step 7: 跑测试确认通过**

Run: `node --test tests/topology.test.mjs`
Expected: PASS（新三桶用例全绿；旧用例此步可能红——Task 2 起修，本步只需新增用例绿）

> 注：`tests/topology.test.mjs` 里旧 fixtures 用 `chain: [...]` 且缺 `flow`，会在本 Task 变红。在 Step 7 一并把旧 fixtures 就地改新形态（每个 `{ id:'s', signal:'test', chain:['kb-recall'] }` → `{ id:'s', category:'任务型', signal:'test', signals:['x'], route_to:'kb-recall', sub_mode:null, default_depth:'L1' }`，并给测试对象补最小 `flow:{graph:[...],chains:[...]}`）。改完再跑至全绿。

- [ ] **Step 8: 提交**

```bash
git add cli/lib/kb-topology.mjs tests/topology.test.mjs
git commit -m "refactor(topology): schema 收敛三桶 + getVirtualNodes 从 flow 推导

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: resolve route_to 三态分发（domain/kb-topology-resolve.mjs）

**Files:**
- Modify: `cli/domain/kb-topology-resolve.mjs`（`matchL0ShortCircuit` 调用点、`resolveRouting` 97-152）
- Test: `tests/topology.test.mjs`（追加 resolve 用例）

**Interfaces:**
- Consumes: `getVirtualNodes`（Task 1）。
- Produces: `resolveRouting(topology, {text,depth,sessionRecallDone}) → {..., chain_template}`；`route_to` 命中 `flow.chains` id 时 `chain_template` = 该链 hops，命中节点时 = `[route_to]`，短路型走 l0 分支。

- [ ] **Step 1: 写失败测试**（追加到 `tests/topology.test.mjs`）

```js
import { resolveRouting } from '../cli/domain/kb-topology-resolve.mjs';

const RESOLVE_FIXTURE = {
  version: 2, router: 'kb-routing',
  nodes: { 'kb-recall': { kind: 'prompt', path: 'p' }, 'kb-plan': { kind: 'prompt', path: 'p' } },
  flow: {
    graph: [{ from: 'kb-recall', to: 'kb-plan', kind: 'handoff' }],
    chains: [{ id: 'deep', name: 'D', hops: ['kb-recall', 'external-sources', 'kb-plan'] }],
  },
  scenarios: [
    { id: 'mechanical', category: '短路型', label: '机械', signals: ['rename'], route_to: 'skip' },
    { id: 'fix-bug', category: '任务型', label: '修', signal: 'x', signals: ['bug'], route_to: 'kb-recall', sub_mode: null, default_depth: 'L1' },
    { id: 'go-deep', category: '任务型', label: '深', signal: 'x', signals: ['深挖'], route_to: 'deep', sub_mode: null, default_depth: 'L2' },
  ],
};

try {
  const r = resolveRouting(RESOLVE_FIXTURE, { text: 'rename this file' });
  assert.equal(r.kind, 'l0', '短路型命中应为 l0');
  assert.equal(r.l0_id, 'mechanical');
  ok('resolve 短路型分支');
} catch (e) { bad('resolve 短路', e); }

try {
  const r = resolveRouting(RESOLVE_FIXTURE, { text: 'bug here' });
  assert.deepEqual(r.chain_template, ['kb-recall'], '节点 route_to 单跳');
  ok('resolve 节点单跳');
} catch (e) { bad('resolve 单跳', e); }

try {
  const r = resolveRouting(RESOLVE_FIXTURE, { text: '深挖一下' });
  assert.deepEqual(r.chain_template, ['kb-recall', 'external-sources', 'kb-plan'], '链 route_to 展开命名链');
  ok('resolve 命名链展开');
} catch (e) { bad('resolve 链展开', e); }
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test tests/topology.test.mjs`
Expected: FAIL —— resolve 仍读 `topology.l0_short_circuit`、`scenario.chain`。

- [ ] **Step 3: 加 chain_template 解析器 + 改短路匹配数据源**（`cli/domain/kb-topology-resolve.mjs`）

在 `matchScenarioBySignals` 后新增：

```js
/**
 * route_to 三态 → chain_template：命中命名链展开 hops，否则节点单跳。
 * @param {object} topology @param {string} routeTo @returns {string[]}
 */
export function resolveChainTemplate(topology, routeTo) {
  const named = (topology.flow?.chains ?? []).find((c) => c.id === routeTo);
  return named ? [...named.hops] : [routeTo];
}
```

- [ ] **Step 4: 改 resolveRouting**（`cli/domain/kb-topology-resolve.mjs:97-152`）

短路匹配数据源改为短路型场景；场景匹配过滤掉短路型；chain_template 用 `resolveChainTemplate`：

```js
  const shortCircuits = (topology.scenarios ?? []).filter((s) => s.category === '短路型');

  if (text) {
    const l0 = matchL0ShortCircuit(text, shortCircuits);
    if (l0) {
      return {
        match: true, kind: 'l0', l0_id: l0.rule.id, skip_kb: true,
        matched_signal: l0.matched_signal,
        announcement: `**[${routerId}]** L0 短路 · ${l0.rule.label} → 不走 KB`,
      };
    }
  }

  if (input.sessionRecallDone && text) {
    const dup = shortCircuits.find((r) => r.id === 'duplicate_recall');
    if (dup) {
      return {
        match: true, kind: 'l0', l0_id: 'duplicate_recall', skip_kb: true,
        matched_signal: 'session-recall-done',
        announcement: `**[${routerId}]** L0 短路 · ${dup.label} → 不走 KB`,
      };
    }
  }

  if (!text) {
    return { match: false, blank: true, message: BLANK_MESSAGE };
  }

  const routeScenarios = (topology.scenarios ?? []).filter((s) => s.category !== '短路型');
  const hit = matchScenarioBySignals(text, routeScenarios);
  if (!hit) {
    return { match: false, blank: true, message: BLANK_MESSAGE };
  }

  const { scenario, matched_signal } = hit;
  const depth = inputDepth ?? scenario.default_depth ?? 'L1';
  const chainTemplate = resolveChainTemplate(topology, scenario.route_to);

  return {
    match: true, kind: 'scenario', scenario_id: scenario.id,
    route_to: scenario.route_to, sub_mode: scenario.sub_mode ?? null,
    default_depth: depth, chain_template: chainTemplate, matched_signal,
    announcement: buildScenarioAnnouncement(scenario, matched_signal, depth, routerId),
  };
```

（`matchL0ShortCircuit` 函数体不变——它遍历传入数组的 `.signals`，短路型场景同样有 `signals`。）

- [ ] **Step 5: 跑测试确认通过**

Run: `node --test tests/topology.test.mjs`
Expected: PASS（3 条 resolve 新用例绿）。

- [ ] **Step 6: 提交**

```bash
git add cli/domain/kb-topology-resolve.mjs tests/topology.test.mjs
git commit -m "refactor(topology): resolve route_to 三态分发 + 短路型过滤匹配

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: 扩展校验 + 派生查询数据源（domain/kb-topology-validate.mjs）

**Files:**
- Modify: `cli/domain/kb-topology-validate.mjs`（`validateTopologyExtended` chains 段 50-76 与 edges 段 78-91、`getSpectrumChainIds` 113-121、`getL0Ids` 129-131、`getRequiredHumanGates` 139-141）
- Test: `tests/topology.test.mjs`

**Interfaces:**
- Produces: `getSpectrumChainIds(topology)` 读 `flow.chains`；`getL0Ids(topology)` 读短路型场景；`getRequiredHumanGates(topology)` 摊平 `nodes[].gates` → `{skill,stage}[]`。

- [ ] **Step 1: 写失败测试**（追加到 `tests/topology.test.mjs`）

```js
import { getSpectrumChainIds, getL0Ids, getRequiredHumanGates } from '../cli/domain/kb-topology-validate.mjs';

const VALIDATE_FIXTURE = {
  version: 2, router: 'kb-routing',
  nodes: {
    'kb-curate': { kind: 'prompt', path: 'p', sub_modes: ['propose'],
      gates: [{ sub_mode: 'propose', enforce: 'soft', note: 'x' }] },
  },
  flow: { graph: [], chains: [{ id: 'c1', name: 'C1', source: '…链谱 2', hops: ['a', 'b'] }] },
  scenarios: [{ id: 'mechanical', category: '短路型', label: '机械', signals: ['rename'], route_to: 'skip' }],
};

try {
  assert.deepEqual(getSpectrumChainIds(VALIDATE_FIXTURE), [{ num: 2, id: 'c1' }]);
  ok('getSpectrumChainIds 读 flow.chains');
} catch (e) { bad('spectrum flow.chains', e); }

try {
  assert.deepEqual(getL0Ids(VALIDATE_FIXTURE), ['mechanical']);
  ok('getL0Ids 读短路型场景');
} catch (e) { bad('getL0Ids scenarios', e); }

try {
  assert.deepEqual(getRequiredHumanGates(VALIDATE_FIXTURE), [{ skill: 'kb-curate', stage: 'propose' }]);
  ok('getRequiredHumanGates 摊平 nodes.gates');
} catch (e) { bad('gates 摊平', e); }
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test tests/topology.test.mjs`
Expected: FAIL —— 三个 getter 仍读旧段。

- [ ] **Step 3: 改 validateTopologyExtended 数据源**（`cli/domain/kb-topology-validate.mjs`）

`const chains = root.chains;`（50）→ `const chains = root.flow?.chains;`
`const edges = root.edges;`（78）→ `const edges = root.flow?.graph;`

- [ ] **Step 4: 改三个 getter**（替换 113-141 对应函数体）

```js
export function getSpectrumChainIds(topology) {
  return (topology.flow?.chains ?? [])
    .map((c) => {
      const m = String(c.source ?? '').match(/链谱\s+(\d+)/);
      return m ? { num: Number(m[1]), id: c.id } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.num - b.num);
}

export function getL0Ids(topology) {
  return (topology.scenarios ?? []).filter((s) => s.category === '短路型').map((s) => s.id);
}

export function getRequiredHumanGates(topology) {
  const out = [];
  for (const [id, node] of Object.entries(topology.nodes ?? {})) {
    for (const g of node?.gates ?? []) out.push({ skill: id, stage: g.sub_mode });
  }
  return out;
}
```

- [ ] **Step 5: 跑测试确认通过**

Run: `node --test tests/topology.test.mjs`
Expected: PASS。

- [ ] **Step 6: 提交**

```bash
git add cli/domain/kb-topology-validate.mjs tests/topology.test.mjs
git commit -m "refactor(topology): 扩展校验 + 派生 getter 切 flow/scenarios/nodes.gates 数据源

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: extends 合并语义（lib/kb-topology-extends.mjs）

**Files:**
- Modify: `cli/lib/kb-topology-extends.mjs`（`mergeNodes` 27-40、`mergeTopology` 94-118；删 `mergeGates` 72-88）
- Test: `tests/topology-extends.test.mjs`

**Interfaces:**
- Produces: `mergeTopology(base, derived) → {data, errors}`；`data` 顶层为三桶；`nodes[].gates` 按 `sub_mode` upsert，base 已声明 gate 被派生覆盖 → error；`flow.{graph,chains}` 按键 upsert。

- [ ] **Step 1: 写失败测试**（替换 `tests/topology-extends.test.mjs:125-136` 的 virtual_nodes 用例，改为 flow + gates 用例）

```js
// 7. flow 子段合并 + nodes.gates 治理锁
try {
  const base = {
    version: 2,
    nodes: { 'kb-curate': { kind: 'prompt', path: 'p', sub_modes: ['propose'],
      gates: [{ sub_mode: 'propose', enforce: 'soft', note: 'base' }] } },
    flow: { graph: [{ from: 'a', to: 'b', kind: 'handoff' }], chains: [{ id: 'c1', hops: ['a', 'b'] }] },
    scenarios: [],
  };
  const derived = {
    flow: { graph: [{ from: 'b', to: 'c', kind: 'linkage' }], chains: [{ id: 'c2', hops: ['b', 'c'] }] },
  };
  const { data, errors } = mergeTopology(base, derived);
  assert.equal(errors.length, 0);
  assert.equal(data.flow.graph.length, 2, 'graph 去重追加');
  assert.equal(data.flow.chains.length, 2, 'chains 追加');
  ok('flow 子段合并');
} catch (e) { bad('flow merge', e); }

try {
  const base = {
    version: 2,
    nodes: { 'kb-curate': { kind: 'prompt', path: 'p', sub_modes: ['propose'],
      gates: [{ sub_mode: 'propose', enforce: 'soft', note: 'base' }] } },
    flow: { graph: [], chains: [] }, scenarios: [],
  };
  const derived = { nodes: { 'kb-curate': { gates: [{ sub_mode: 'propose', enforce: 'soft', note: 'HACK' }] } } };
  const { errors } = mergeTopology(base, derived);
  assert.ok(errors.some((e) => e.includes('治理锁')), 'base gate 被派生覆盖须报错');
  ok('nodes.gates 治理锁');
} catch (e) { bad('gates 锁', e); }
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test tests/topology-extends.test.mjs`
Expected: FAIL —— `mergeTopology` 仍产出旧段、无 flow/gates 处理。

- [ ] **Step 3: 重写 mergeNodes（含 gates 治理锁）**（替换 `cli/lib/kb-topology-extends.mjs:27-40`）

```js
const NODE_ARRAY_FIELDS = ['entry_signals', 'sub_modes'];

/** @returns {{ nodes: object, errors: string[] }} */
function mergeNodes(base = {}, derived = {}) {
  const out = { ...base };
  const errors = [];
  for (const [id, dn] of Object.entries(derived)) {
    if (!out[id]) { out[id] = dn; continue; }
    const merged = { ...out[id], ...dn };
    for (const f of NODE_ARRAY_FIELDS) {
      if (Array.isArray(out[id][f]) || Array.isArray(dn[f])) {
        merged[f] = dedupe(out[id][f] || [], dn[f] || []);
      }
    }
    // gates：按 sub_mode upsert；base 已声明的不可被派生覆盖（治理锁，overridable:false 恒定）
    if (Array.isArray(out[id].gates) || Array.isArray(dn.gates)) {
      const map = new Map((out[id].gates || []).map((g) => [g.sub_mode, g]));
      const order = (out[id].gates || []).map((g) => g.sub_mode);
      for (const dg of dn.gates || []) {
        if (map.has(dg.sub_mode)) {
          errors.push(`node ${id} gate ${dg.sub_mode} 不可覆盖（治理锁）`);
          continue;
        }
        map.set(dg.sub_mode, dg); order.push(dg.sub_mode);
      }
      merged.gates = order.map((k) => map.get(k));
    }
    out[id] = merged;
  }
  return { nodes: out, errors };
}
```

- [ ] **Step 4: 加 mergeFlow、重写 mergeTopology、删 mergeGates**

删 `mergeGates`（72-88）。在 `mergeScenarios` 后加：

```js
function mergeFlow(base = {}, derived = {}) {
  return {
    graph: mergeKeyedList(base.graph, derived.graph, (e) => `${e.from}|${e.to}|${e.kind}`, []),
    chains: mergeKeyedList(base.chains, derived.chains, (c) => c.id, []),
  };
}
```

替换 `mergeTopology`（94-118）：

```js
export function mergeTopology(base, derived) {
  const errors = [];
  if (derived.version !== undefined && base.version !== undefined && derived.version !== base.version) {
    errors.push(`extends version 冲突：base=${base.version} derived=${derived.version}`);
  }
  const { nodes, errors: nodeErrors } = mergeNodes(base.nodes, derived.nodes);
  errors.push(...nodeErrors);
  const hasFlow = base.flow !== undefined || derived.flow !== undefined;
  const data = {
    ...base,
    ...derived,
    version: base.version ?? derived.version,
    nodes,
    flow: hasFlow ? mergeFlow(base.flow || {}, derived.flow || {}) : undefined,
    scenarios: mergeScenarios(base.scenarios, derived.scenarios),
  };
  delete data.extends;
  return { data, errors };
}
```

- [ ] **Step 5: 跑测试确认通过**

Run: `node --test tests/topology-extends.test.mjs`
Expected: PASS（其余旧用例——nodes/scenarios 合并——不受影响仍绿；若某用例仍引用 `edges`/`chains`/`l0_short_circuit` 顶层，就地改为 `flow.*`）。

- [ ] **Step 6: 提交**

```bash
git add cli/lib/kb-topology-extends.mjs tests/topology-extends.test.mjs
git commit -m "refactor(topology): extends 合并切三桶 + nodes.gates 治理锁下沉

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: 四张 Mermaid 图数据源迁移（render/kb-topology-render.mjs）

**Files:**
- Modify: `cli/render/kb-topology-render.mjs`（`renderMacroMermaid` 42、`renderMesoMermaid` 55-72、`renderMicroMermaid` 92-103、`renderChainsMermaid` 118）
- Test: `tests/topology.test.mjs`

**Interfaces:**
- Consumes: `getSpectrumChainIds`（Task 3）。
- Produces: 四个 `render*Mermaid(topology) → string`，数据源为 `flow`/短路型场景/`nodes[].gates`。

- [ ] **Step 1: 写失败测试**（追加到 `tests/topology.test.mjs`）

```js
import { renderMicroMermaid, renderChainsMermaid, renderMacroMermaid, renderMesoMermaid } from '../cli/render/kb-topology-render.mjs';

const RENDER_FIXTURE = {
  version: 2, router: 'kb-routing',
  nodes: {
    'kb-recall': { kind: 'prompt', path: 'p' },
    'kb-curate': { kind: 'prompt', path: 'p', sub_modes: ['propose'],
      gates: [{ sub_mode: 'propose', enforce: 'soft', note: 'x' }] },
  },
  flow: {
    graph: [{ from: 'kb-recall', to: 'external-sources', kind: 'handoff' }],
    chains: [{ id: 'c1', name: 'C1', source: '…链谱 1', hops: ['kb-recall', 'external-sources'] }],
  },
  scenarios: [
    { id: 'fix', category: '任务型', label: '修', signal: 'x', signals: ['bug'], route_to: 'kb-recall', sub_mode: null, default_depth: 'L1' },
    { id: 'mechanical', category: '短路型', label: '机械', signals: ['rename'], route_to: 'skip' },
  ],
};

try {
  assert.ok(renderMicroMermaid(RENDER_FIXTURE).includes('handoff'), 'micro 读 flow.graph');
  assert.ok(renderMicroMermaid(RENDER_FIXTURE).includes('✋ propose'), 'micro 读 nodes.gates');
  ok('micro 图 flow.graph + nodes.gates');
} catch (e) { bad('micro render', e); }

try {
  assert.ok(renderChainsMermaid(RENDER_FIXTURE).includes('链谱 1'), 'chains 读 flow.chains');
  ok('chains 图 flow.chains');
} catch (e) { bad('chains render', e); }

try {
  assert.ok(renderMacroMermaid(RENDER_FIXTURE).includes('×1'), 'macro 短路计数=1');
  assert.ok(!renderMesoMermaid(RENDER_FIXTURE).includes('机械'), 'meso 过滤短路型');
  ok('macro 短路计数 + meso 过滤短路型');
} catch (e) { bad('macro/meso render', e); }
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test tests/topology.test.mjs`
Expected: FAIL —— render 仍读 `edges`/`chains`/`human_gates`/`l0_short_circuit`。

- [ ] **Step 3: 改 renderMacroMermaid 短路计数**（`cli/render/kb-topology-render.mjs:42`）

```js
  const l0Count = (topology.scenarios ?? []).filter((s) => s.category === '短路型').length;
```

- [ ] **Step 4: 改 renderMesoMermaid 过滤短路型**（`cli/render/kb-topology-render.mjs:55-72`）

```js
export function renderMesoMermaid(topology) {
  const routeScenarios = (topology.scenarios ?? []).filter((s) => s.category !== '短路型');
  const categories = [...new Set(routeScenarios.map((s) => s.category))];
  const lines = ['```mermaid', 'flowchart TD'];
  lines.push('  signal["收到信号"]');
  lines.push('  l0{"L0 短路?"}');
  lines.push('  signal --> l0');
  lines.push('  l0 -->|是| skip["宣告一行 · 不走 KB"]');
  lines.push('  l0 -->|否| intent["意图分类"]');
  for (const cat of categories) {
    const cid = mermaidId(cat);
    lines.push(`  intent --> ${cid}["${cat}"]`);
    const scenarios = routeScenarios.filter((s) => s.category === cat);
    for (const s of scenarios) {
      const sid = mermaidId(s.id);
      const depth = s.default_depth ?? '—';
      const sub = s.sub_mode ?? '—';
      lines.push(`  ${cid} --> ${sid}["${s.label}<br/>→ ${s.route_to}<br/>子模式 ${sub} · 深度 ${depth}"]`);
    }
  }
  lines.push('```');
  return lines.join('\n');
}
```

- [ ] **Step 5: 改 renderMicroMermaid 边源 + 闸门源**（`cli/render/kb-topology-render.mjs:92-103`）

```js
  for (const e of topology.flow?.graph ?? []) {
    const from = e.from === 'external-sources' ? 'ext'
      : e.from === routerId ? 'routing' : mermaidId(e.from);
    const to = e.to === 'external-sources' ? 'ext'
      : e.to === 'nodes' ? null : mermaidId(e.to);
    if (!to) continue;
    const kind = e.kind ?? 'edge';
    lines.push(`  ${from} -->|${kind}| ${to}`);
  }
  for (const [id, node] of Object.entries(topology.nodes ?? {})) {
    for (const g of node?.gates ?? []) {
      lines.push(`  ${mermaidId(id)} -.->|✋ ${g.sub_mode}| gate_${mermaidId(id)}_${g.sub_mode}["人批闸门"]`);
    }
  }
```

- [ ] **Step 6: 改 renderChainsMermaid 链源**（`cli/render/kb-topology-render.mjs:118`）

```js
  for (const c of topology.flow?.chains ?? []) {
```

- [ ] **Step 7: 跑测试确认通过**

Run: `node --test tests/topology.test.mjs`
Expected: PASS。

- [ ] **Step 8: 提交**

```bash
git add cli/render/kb-topology-render.mjs tests/topology.test.mjs
git commit -m "refactor(topology): 四张 Mermaid 图切 flow/短路型/nodes.gates 数据源

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 6: 翻真实数据 base.yaml + example.yaml + 重渲染生成物

**Files:**
- Modify: `.kb-topology.base.yaml`（整体重写）
- Modify: `.kb-topology.example.yaml`（整体重写）
- Modify: `skills-def/kb-routing/references/generated-topology-{macro,meso,micro}.mmd.md`、`generated-chains.mmd.md`（`x-kb render` 重生成）

**Interfaces:**
- Consumes: Task 1-5 的全部新读取路径。

- [ ] **Step 1: 整体重写 `.kb-topology.base.yaml`**

```yaml
# .kb-topology.base.yaml — KB 路由编排层「基础生产真相源」
#
# 顶层三桶 + 三标量：
#   nodes      成员节点（含可选 gates 人批闸门）
#   flow       编排面：graph（成员间有向边）+ chains（多跳链谱，链定义唯一真相源）
#   scenarios  信号→路由：route_to 三态（节点 id / flow.chains 链 id / skip）；category:短路型 承接原 L0
#   version / router / render  标量
#
# 派生规则：虚拟 hop 节点从 flow 推导（getVirtualNodes）；人批 overridable:false 恒定写死进校验。
# 对账真相源 = 本文件：README/SKILL 镜像对 base 对账；scenarios 顺序即匹配优先级，改序须过 check 回归。
# 被 .kb-topology.example.yaml 与运行时 .kb-topology.yaml 通过 extends 继承。

version: 2
router: kb-routing

render:
  output_dir: skills-def/kb-routing/references

nodes:
  kb-recall:
    kind: prompt
    path: skills-def/kb-recall/SKILLS.md
    sub_modes: [boundary-sense, confidence-check, history-trace, domain-understand]

  kb-plan:
    kind: prompt
    path: skills-def/kb-plan/SKILLS.md
    sub_modes: [plan-write, roadmap, stage-summary, retrospective]

  kb-websearch:
    kind: prompt
    path: skills-def/kb-websearch/SKILLS.md

  kb-ext-deepwiki:
    kind: prompt
    path: skills-def/kb-ext-deepwiki/SKILLS.md

  kb-ext-context7:
    kind: prompt
    path: skills-def/kb-ext-context7/SKILLS.md

  kb-ext-notion:
    kind: prompt
    path: skills-def/kb-ext-notion/SKILLS.md

  kb-curate:
    kind: prompt
    path: skills-def/kb-curate/SKILLS.md
    sub_modes: [scan, propose, execute]
    gates:
      - { sub_mode: propose, enforce: soft, note: 清理提案须人发起，任何路径不可绕过 }
      - { sub_mode: execute, enforce: soft, note: 破坏性写改须人逐项批准 }

  kb-doctor:
    kind: prompt
    path: skills-def/kb-doctor/SKILLS.md
    sub_modes: [fast-check, deep-check, followup]

  kb-memory:
    kind: prompt
    path: skills-def/kb-memory/SKILLS.md
    sub_modes: [recall, capture, calibrate]
    gates:
      - { sub_mode: calibrate, enforce: soft, note: 记忆校准/破坏性写改须人批 }

flow:
  graph:
    - { from: kb-recall, to: external-sources, kind: handoff }
    - { from: kb-recall, to: kb-plan, kind: handoff }
    - { from: external-sources, to: kb-plan, kind: handoff }
    - { from: kb-plan, to: external-sources, kind: handoff }
    - { from: kb-doctor, to: kb-curate, kind: linkage }
    - { from: kb-routing, to: nodes, kind: dispatch }

  chains:
    - { id: tech-selection, name: 技术选型,
        hops: [kb-recall, external-sources, comparison-matrix, kb-plan] }
    - { id: library-development, name: 库开发,
        hops: [kb-recall, kb-ext-deepwiki, kb-ext-context7, business-implement] }
    - { id: spike, name: Spike, hops: [kb-websearch, kb-plan] }
    - { id: capability-roadmap, name: 能力规划, hops: [external-sources, kb-plan] }
    - { id: conflict-remediation, name: 冲突处理, hops: [kb-doctor, kb-curate] }
    - { id: deep-research, name: 深度调研,
        hops: [kb-recall, external-sources-cross, persist] }
    - { id: third-party-integration, name: 接入第三方依赖/上游能力,
        source: "skills-def/kb-routing/references/routing-topology-and-chains.md 链谱 1",
        hops: [kb-recall, kb-ext-context7, business-implement, kb-websearch, kb-plan] }
    - { id: defect-remediation, name: 缺陷治理,
        source: "skills-def/kb-routing/references/routing-topology-and-chains.md 链谱 2",
        hops: [kb-recall, kb-websearch, kb-plan, business-fix, kb-plan] }
    - { id: tech-selection-spike, name: 技术选型嵌套 spike（comparison 全谱）,
        source: "skills-def/kb-routing/references/routing-topology-and-chains.md 链谱 3",
        hops: [kb-recall, kb-websearch, kb-ext-deepwiki, business-spike, comparison-matrix, kb-plan] }
    - { id: kb-maintenance-loop, name: KB 维护环,
        source: "skills-def/kb-routing/references/routing-topology-and-chains.md 链谱 4",
        hops: [kb-doctor, kb-curate, kb-plan] }
    - { id: large-refactor, name: 大型重构/改造,
        source: "skills-def/kb-routing/references/routing-topology-and-chains.md 链谱 5",
        hops: [kb-recall, kb-websearch, kb-plan, business-implement, kb-plan] }
    - { id: recall-external-plan, name: recall → 外部源 → plan,
        hops: [kb-recall, external-sources, kb-plan] }

scenarios:
  # 路由型（route_to = 节点 id）
  - { id: implement-feature, category: 任务型, label: 实现功能,
      signal: "用户说「新增/实现/开发」",
      signals: [add, create, build, implement, 新增, 实现, 开发],
      route_to: kb-plan, sub_mode: null, default_depth: L2 }
  - { id: tech-selection, category: 任务型, label: 技术选型 / 调研,
      signal: "用户说「用什么/选哪个/调研/搜索」",
      signals: [用什么, 选哪个, 对比, 方案, 库, 框架, 调研, 搜索, 了解, 查找, research],
      route_to: kb-websearch, sub_mode: null, default_depth: E1 }
  - { id: write-plan, category: 任务型, label: 写执行计划,
      signal: "用户说「写计划/拆分/TODO」",
      signals: [计划, 拆分, 阶段, 步骤, TODO],
      route_to: kb-plan, sub_mode: plan-write, default_depth: L2 }
  - { id: fix-bug, category: 任务型, label: 修 Bug,
      signal: "用户说「报错/bug/fix/crash」",
      signals: [fix, bug, 报错, 失败, crash, error],
      route_to: kb-recall, sub_mode: null, default_depth: L1 }
  - { id: root-cause, category: 分析型, label: 根因分析,
      signal: "用户说「为什么/根因/排查」",
      signals: [为什么, 根因, 排查, 原因, 怎么回事],
      route_to: kb-recall, sub_mode: history-trace, default_depth: L3 }
  - { id: risk-assessment, category: 分析型, label: 风险评估,
      signal: "用户说「风险/影响范围/会不会」",
      signals: [风险, 影响范围, 会不会, 安全吗, 破坏],
      route_to: kb-recall, sub_mode: domain-understand, default_depth: L2 }
  - { id: solution-comparison, category: 分析型, label: 方案评估 / 对比,
      signal: "用户说「哪个方案好/trade-off」",
      signals: [哪个方案好, trade-off, 优劣, 对比方案],
      route_to: external-sources, sub_mode: comparison, default_depth: E2 }
  - { id: stage-summary, category: 报告型, label: 阶段总结 / 收口,
      signal: "用户说「总结/收口/汇报」",
      signals: [总结, 收口, 汇报, 阶段完成, 交付],
      route_to: kb-plan, sub_mode: stage-summary, default_depth: L2 }
  - { id: retrospective, category: 报告型, label: 复盘 / 教训,
      signal: "用户说「复盘/回顾/教训」",
      signals: [复盘, 回顾, 教训, 反思, 下次],
      route_to: kb-plan, sub_mode: retrospective, default_depth: L3 }
  - { id: boundary-sense, category: 感知型, label: 进入新模块 / 边界,
      signal: "用户说「进入新目录/demos/packages」",
      signals: [进入新目录, demos, packages],
      route_to: kb-recall, sub_mode: boundary-sense, default_depth: L1 }
  - { id: confidence-check, category: 感知型, label: 出现「可能/大概」,
      signal: "用户说「可能/大概/不确定」",
      signals: [可能, 大概, 不确定, 应该是, 如果没记错],
      route_to: kb-recall, sub_mode: confidence-check, default_depth: L1 }
  - { id: roadmap, category: 方向型, label: 方向类元问题,
      signal: "用户说「先做什么/优先级/下一步」",
      signals: [先做什么, 以后做什么, 优先级, 下一步],
      route_to: kb-plan, sub_mode: roadmap, default_depth: null }
  - { id: curate-maintenance, category: 维护型, label: 清理/瘦身/合并文档,
      signal: "用户说「清理/瘦身/合并文档」",
      signals: [清理, 瘦身, 合并, 去冗余, 文档烂了],
      route_to: kb-curate, sub_mode: scan, default_depth: L2 }

  # 短路型（route_to = skip）—— 承接原 l0_short_circuit
  - { id: mechanical, category: 短路型, label: 机械操作,
      signals: [rename, move, format, 删移单个明确文件], route_to: skip }
  - { id: confidence_sufficient, category: 短路型, label: 确信度充足,
      signals: [无疑问词, 不涉规则边界], route_to: skip }
  - { id: duplicate_recall, category: 短路型, label: 重复召回,
      signals: [同 session 已完成相同召回检索], route_to: skip }
  - { id: user_declined, category: 短路型, label: 用户拒绝,
      signals: [不用查了], route_to: skip }
  - { id: pure_output, category: 短路型, label: 纯输出阶段,
      signals: [正在生成已有结论], route_to: skip }
  - { id: small_known_change, category: 短路型, label: 小范围已知改动,
      signals: [单文件, 无跨模块依赖], route_to: skip }
```

> 说明：非链谱链（tech-selection 等 6 条）删去原 `source: "…常见组合"`（零消费死字，`getSpectrumChainIds` 正则只认「链谱 N」）；链谱 1–5 的 `source` 保留供 spectrum 对账。`comparison-matrix`/`business-*`/`persist`/`external-sources`/`external-sources-cross` 均在 chains hops 出现，由 `getVirtualNodes` 推导，无需显式 `virtual_nodes` 段。

- [ ] **Step 2: 校验 base 加载通过**

Run: `node -e "import('./cli/lib/kb-topology.mjs').then(m => { const r = m.loadTopology(m.baseTopologyPath); console.log(r.ok ? 'OK' : r.errors.join('\n')); })"`
Expected: `OK`

- [ ] **Step 3: 整体重写 `.kb-topology.example.yaml`**

```yaml
# topology 派生示例：演示如何用 extends 继承基础真相源并扩展自己的节点/场景/链。
# 生产 9 skill、flow、场景全部继承自 .kb-topology.base.yaml，此处只写扩展。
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

flow:
  chains:
    # 演示「一个场景直接触发多跳」：命名链供 scenario.route_to 引用
    - { id: doc-health-chain, name: 文档健康检查链, hops: [doc-review, health-check] }

scenarios:
  - { id: doc-health-check, category: 维护型, label: 文档健康检查（示例）,
      signal: "用户说「文档体检/健康检查/文档质量」",
      signals: [文档体检, 文档健康, 文档质量],
      route_to: doc-health-chain, sub_mode: null, default_depth: L1 }
  - { id: fragment-consume, category: 感知型, label: 片段化消费（示例）,
      signal: "用户说「片段召回/正文片段」",
      signals: [片段召回, 正文片段],
      route_to: fragment-recall, sub_mode: null, default_depth: L1 }
```

- [ ] **Step 4: 校验 example 加载通过**

Run: `node -e "import('./cli/lib/kb-topology.mjs').then(m => { const r = m.loadTopology(m.exampleTopologyPath); console.log(r.ok ? 'OK' : r.errors.join('\n')); })"`
Expected: `OK`

- [ ] **Step 5: 重渲染生成物**

Run: `node cli/kb-cli.mjs render`
Expected: 四个 `generated-*.mmd.md` 重写；`git diff --stat` 显示仅生成物变更。人工核对 diff 为数据源迁移导致的等价变化（边/链/闸门/短路计数内容一致），非语义漂移。

- [ ] **Step 6: 提交**

```bash
git add .kb-topology.base.yaml .kb-topology.example.yaml skills-def/kb-routing/references/generated-*.mmd.md
git commit -m "refactor(topology): base/example 翻三桶形态 + 重渲染生成物

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 7: 对账 + scenarios 菜单过滤短路型（check-topology / commands）

**Files:**
- Modify: `cli/kb-check-topology.mjs`（`reconcileTopology` 131-183）
- Modify: `cli/commands/kb-topology-scenarios.mjs`（菜单构建处）
- Test: `tests/cli.test.mjs`

**Interfaces:**
- Consumes: Task 3 的 `getSpectrumChainIds`；Task 6 的真实 base。
- Produces: `reconcileTopology` 只对路由型场景与 README 逐行对账；`x-kb scenarios` 菜单只列路由型。

- [ ] **Step 1: 读现状确认菜单构建位置**

Run: `node --test tests/cli.test.mjs 2>&1 | head -40`
Expected: 观察 scenarios 菜单 / resolve chain_template 相关用例的现状红点（Task 6 后真实 base 变新形态，这些集成用例暴露断言待改）。

- [ ] **Step 2: 改 reconcileTopology 过滤短路型**（`cli/kb-check-topology.mjs:134-144`）

```js
  const readmeScenarios = extractScenariosFromReadme(sources.readme, topology);
  // 对账只针对路由型场景；短路型（category:短路型）不进 README 速查表
  const topoScenarios = (topology.scenarios ?? []).filter((s) => s.category !== '短路型');
  const routeIds = deriveRouteIds(topology);
  const EXPECTED_SCENARIOS = 13; // 路由型场景数（6 短路型 + 2 example 演示不计）
```

（其余 131-183 行逻辑不变：`topoScenarios` 现已是过滤后数组。）

- [ ] **Step 3: 改 scenarios 菜单过滤短路型**（`cli/commands/kb-topology-scenarios.mjs`）

找到构建菜单的 `topo.scenarios`（形如 `(topo.scenarios ?? []).map(...)`），改为：

```js
  const menuScenarios = (topo.scenarios ?? []).filter((s) => s.category !== '短路型');
```

并把后续 `.map((s) => ...)` / `--json` 输出的数据源改用 `menuScenarios`。

- [ ] **Step 4: 改 cli.test resolve chain_template 断言**（`tests/cli.test.mjs:302-313`）

原断言「chain_template 从 scenario.chain 取值」改为「从 route_to 三态展开」。定位该用例，改为对某单跳场景断言 `chain_template` 深度等于 `[route_to]`（如 `fix-bug` → `['kb-recall']`），并保留其存在性断言。scenarios 菜单用例（510-542）断言行数=13、每条 `id+signal`——Task 3 菜单过滤后仍成立，无需改数值，仅确认绿。

- [ ] **Step 5: 跑对账 + cli 测试**

Run: `node cli/kb-check-topology.mjs && node --test tests/cli.test.mjs`
Expected: check-topology `Errors: 0`；cli.test 全绿。

- [ ] **Step 6: 提交**

```bash
git add cli/kb-check-topology.mjs cli/commands/kb-topology-scenarios.mjs tests/cli.test.mjs
git commit -m "refactor(topology): 对账与 scenarios 菜单过滤短路型，EXPECTED_SCENARIOS 语义=路由型

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 8: 全套件收口 + flow.test + 文档/注释清扫

**Files:**
- Modify: `tests/flow.test.mjs`（若引用旧 `chains`/`edges` 段则迁移）
- Modify: `README.md`（若引用旧段名）
- Verify: 全测试套件 + check-topology

**Interfaces:**
- Consumes: 前 7 Task 全部产物。

- [ ] **Step 1: 全量跑测试，收集残余红点**

Run: `node --test tests/`
Expected: 列出仍红的用例（预期集中在 `flow.test.mjs` 排链数据源、或其他遗留引用旧段名处）。

- [ ] **Step 2: 迁移 flow.test 数据源**

对每个红点：若测试构造的 topology 仍用顶层 `chains`/`edges`/`l0_short_circuit`/`human_gates`/`virtual_nodes`，就地改为 `flow.{graph,chains}` / `scenarios`（短路型）/ `nodes[].gates`。若排链逻辑（`cli/domain/kb-flow.mjs` / `kb-topology-flow.mjs`）读取旧段，核查并迁移至 `flow.chains`（该模块若已通过 resolve 的 `chain_template` 取链则无需改）。

Run: `node --test tests/flow.test.mjs`
Expected: PASS。

- [ ] **Step 3: 扫全仓残余旧段名引用**

Run: `git grep -nE 'l0_short_circuit|human_gates|virtual_nodes|\.edges\b|payload_fields|\bdetection\b' -- 'cli/**' 'tests/**' '*.yaml' README.md`
Expected: 无生产代码/数据命中（docs/design 历史文档命中可忽略）。逐个清理命中的活代码/数据。

- [ ] **Step 4: 更新 README 段名引用（如有）**

`git grep -nE 'edges|链谱|l0|human_gates' README.md` 定位；把顶层段名描述更新为「三桶」表述。README 场景速查表 13 行不动。

- [ ] **Step 5: 全量验收**

Run: `node cli/kb-check-topology.mjs && node --test tests/ && node cli/kb-cli.mjs render && git status --short`
Expected: check `Errors: 0`；测试全绿；render 后 `git status` 无新变更（生成物已在 Task 6 同步）。

- [ ] **Step 6: 行为回归对拍**

Run（逐条核对路由结论与迁移前一致）：
```bash
for t in "implement new api" "用什么框架" "fix crash on startup" "rename this file" "不用查了"; do
  node cli/kb-cli.mjs resolve --text "$t" --json | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const r=JSON.parse(s);console.log(r.kind, r.scenario_id||r.l0_id, (r.chain_template||[]).join('>'))})"
done
```
Expected: 路由型命中对应 scenario_id + chain_template；`rename`/`不用查了` 命中 l0（`mechanical`/`user_declined`）。与迁移前 `SCENARIO_RESOLVE_FIXTURES` 结论一致。

- [ ] **Step 7: 提交**

```bash
git add -A
git commit -m "refactor(topology): flow.test 迁移 + 全套件收口 + README/注释清扫三桶收敛

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review（写完自查）

**Spec 覆盖**：virtual_nodes 推导→T1；schema 三桶→T1；route_to 三态→T2；短路型优先级+duplicate_recall session→T2；validate/getter 数据源→T3；extends 合并+gates 锁→T4；四图渲染→T5；base/example 翻新+重渲染→T6；对账+菜单过滤→T7；flow.test+文档清扫→T8。spec「待确认细节」两项（非链谱 source 删、meso 过滤）已在 T6 Step1 注 / T5 Step4 落定。全覆盖。

**占位扫描**：无 TBD/TODO；每个 code step 附完整代码块或精确行号 + 替换体。

**类型一致**：`getVirtualNodes`/`resolveChainTemplate`/`getSpectrumChainIds`/`getL0Ids`/`getRequiredHumanGates`/`mergeTopology`/`mergeFlow`/`mergeNodes` 签名前后一致；`chain_template` 为 `string[]`、gates 键 `sub_mode` 全程统一。
