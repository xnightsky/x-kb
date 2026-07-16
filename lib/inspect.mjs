/**
 * @file inspect.mjs — x-kb 拓扑只读投影（公开导出）。
 * @module lib/inspect
 *
 * 供扩展（如 x-kb-graph）import 拿绘图数据；扩展**不解析 YAML、不复制 extends/schema 语义**——
 * 全靠复用 x-kb 内部（`loadTopology` 展开 extends、`getRouterId` 等）。
 * `projectTopology`：纯投影（注入式，确定性可测）；`inspectTopology`：load→project 的 IO 包装。
 * 设计见 docs/design/2026-07-16-topology-graph-extension.md。经 package.json exports 暴露 `@skill/kb/inspect`。
 */
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTopology, resolveTopologyPath, getRouterId } from '../cli/lib/kb-topology.mjs';
import { findRepoRoot } from '../cli/lib/kb-paths.mjs';

const RESERVED = new Set(['skip', 'nodes', 'skills']);

/** x-kb 安装根（本模块 lib/ 上溯一级）——用于 resolvedPath 指向 x-kb 自身文件，与目标仓 cwd 无关。 */
function xkbRoot() {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..');
}

/** effective node = state.node ?? key（领域身份）；key = 流程位置（视图身份）。 */
function effectiveNodeOf(key, st) {
  return (st && typeof st === 'object' && st.node) ? st.node : key;
}

/**
 * 纯投影：把已加载拓扑对象投成绘图向结构。不做 IO。
 * @param {object} topology - loadTopology(...).data
 * @param {{ baseIds?: {nodes:Set<string>,machines:Set<string>,scenarios:Set<string>}, kbRoot?: string, diagnostics?: object[] }} [opts]
 * @returns {object}
 */
export function projectTopology(topology, opts = {}) {
  const cli = topology?.cli ?? {};
  const router = getRouterId(topology);
  const nodeIds = new Set(Object.keys(cli.nodes ?? {}));
  const kbRoot = opts.kbRoot ?? '';
  const baseIds = opts.baseIds ?? { nodes: new Set(), machines: new Set(), scenarios: new Set() };
  const skills = topology?.skills ?? {};
  const originOf = (set, id) => (set.has(id) ? 'base' : 'local');

  const nodes = Object.entries(cli.nodes ?? {}).map(([id, n]) => {
    const out = { id, kind: n.kind, origin: originOf(baseIds.nodes, id) };
    if (n.payload !== undefined) out.payload = n.payload;
    if (n.path !== undefined) {
      out.path = n.path;
      out.resolvedPath = isAbsolute(n.path) ? n.path : resolve(kbRoot, n.path);
    }
    if (n.ref !== undefined) out.ref = n.ref;
    if (n.gate !== undefined) out.gate = n.gate;
    if (n.enforce !== undefined) out.enforce = n.enforce;
    if (n.args !== undefined) out.args = n.args;
    if (n.responsibility !== undefined) out.responsibility = n.responsibility;
    const entry = skills[id]?.entry_signals ?? n.entry_signals;
    if (entry !== undefined) out.entrySignals = entry;
    return out;
  });

  const isVirtual = (effId) => !!effId && !nodeIds.has(effId) && effId !== router && !RESERVED.has(effId);
  const virtualRefs = new Map();
  const machines = (cli.flow?.machines ?? []).map((m) => {
    const states = {};
    for (const [key, st] of Object.entries(m.states ?? {})) {
      const effectiveNode = effectiveNodeOf(key, st);
      const virt = isVirtual(effectiveNode);
      const s = { effectiveNode, isVirtual: virt };
      if (st && typeof st === 'object') {
        if (Array.isArray(st.branches)) s.branches = st.branches.map((b) => ({ ...b }));
        else if (st.final === true) s.final = true;
        if (st.next !== undefined) s.next = st.next;
      }
      states[key] = s;
      if (virt) {
        if (!virtualRefs.has(effectiveNode)) virtualRefs.set(effectiveNode, new Set());
        virtualRefs.get(effectiveNode).add(`${m.id}/${key}`);
      }
    }
    const out = { id: m.id, name: m.name, initial: m.initial, states, origin: originOf(baseIds.machines, m.id) };
    if (m.spectrum !== undefined) out.spectrum = m.spectrum;
    return out;
  });

  const machineIds = new Set(machines.map((m) => m.id));
  const routeKindOf = (rt) => {
    if (rt === 'skip') return 'skip';
    if (nodeIds.has(rt)) return 'node';
    if (machineIds.has(rt)) return 'machine';
    return 'virtual';
  };
  const scenarios = (cli.scenarios ?? []).map((s) => ({
    id: s.id, label: s.label, category: s.category,
    routeTo: s.route_to, routeKind: routeKindOf(s.route_to),
    enabled: s.enable !== false, origin: originOf(baseIds.scenarios, s.id),
  }));

  const virtualNodes = [...virtualRefs.entries()].map(([id, refs]) => ({ id, referencedBy: [...refs] }));
  const enabled = cli.enable !== false;
  const l0 = enabled
    ? scenarios.filter((s) => s.enabled && s.category === '短路型').map((s) => ({ id: s.id, label: s.label }))
    : [];

  return { enabled, nodes, machines, scenarios, virtualNodes, l0, diagnostics: opts.diagnostics ?? [] };
}

/** 从 x-kb 自身 base 拓扑取 id 集（判 origins）；base 缺失则空集（origins 全 local）。 */
function computeBaseIds() {
  const basePath = resolve(xkbRoot(), '.kb-topology.base.yaml');
  if (!existsSync(basePath)) return { nodes: new Set(), machines: new Set(), scenarios: new Set() };
  const base = loadTopology(basePath);
  const d = base.data ?? {};
  return {
    nodes: new Set(Object.keys(d.cli?.nodes ?? {})),
    machines: new Set((d.cli?.flow?.machines ?? []).map((m) => m.id)),
    scenarios: new Set((d.cli?.scenarios ?? []).map((s) => s.id)),
  };
}

/**
 * IO 包装：按 cwd 定位并加载目标仓拓扑，投成绘图结构。扩展消费此函数。
 * @param {{ cwd?: string, topologyPath?: string }} [o]
 * @returns {object}
 */
export function inspectTopology(o = {}) {
  const cwd = o.cwd ?? process.cwd();
  const root = findRepoRoot(cwd);
  const path = o.topologyPath ?? resolveTopologyPath(cwd);
  const loaded = loadTopology(path);
  const diagnostics = loaded.ok ? [] : (loaded.errors ?? []).map((message) => ({ level: 'error', code: 'load', message }));
  const topology = loaded.data ?? { cli: {} };
  const proj = projectTopology(topology, { baseIds: computeBaseIds(), kbRoot: xkbRoot(), diagnostics });
  proj.repo = { root, topologyPath: path, extends: [] };
  return proj;
}
