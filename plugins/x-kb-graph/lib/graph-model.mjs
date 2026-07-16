/**
 * @file graph-model.mjs — 投影 → 绘图模型（纯函数，浏览器无关）。
 * @module plugins/x-kb-graph/lib/graph-model
 *
 * 把 `@skill/kb/inspect` 的投影对象映射成 {groups, nodes, edges}，供 maxGraph（或任意渲染器）建图。
 * 关键：machine 每个 state = 一个 view 节点（`state:<m>/<key>`），别名重访/多场景共享**不折叠**；
 * next/branch(带 when)/final 成边（final → 每 machine 的 terminal 汇点）；scenario 按 routeKind 连目标。
 * 纯函数、无 IO、无 DOM——可在 Node 确定性测。设计见 docs/design/2026-07-16-topology-graph-extension.md。
 */

/**
 * @param {object} projection - inspectTopology/projectTopology 的返回
 * @returns {{groups:object[], nodes:object[], edges:object[]}}
 */
export function buildGraphModel(projection) {
  const groups = [];
  const nodesMap = new Map();
  const edges = [];
  let seq = 0;
  const addNode = (n) => { if (!nodesMap.has(n.id)) nodesMap.set(n.id, n); return n.id; };
  const addEdge = (source, target, type, extra = {}) => {
    edges.push({ id: `e${seq++}:${type}`, source, target, type, ...extra });
  };

  const domainById = new Map((projection.nodes ?? []).map((n) => [n.id, n]));
  const machineById = new Map((projection.machines ?? []).map((m) => [m.id, m]));
  const ensureTerminal = (mId) =>
    addNode({ id: `terminal:${mId}`, type: 'terminal', label: '✓', machine: mId, group: `machine:${mId}` });

  // machines → groups + state view 节点
  for (const m of projection.machines ?? []) {
    groups.push({ id: `machine:${m.id}`, label: m.name ?? m.id, type: 'machine', origin: m.origin });
    for (const [key, st] of Object.entries(m.states ?? {})) {
      const domain = st.isVirtual ? null : domainById.get(st.effectiveNode);
      addNode({
        id: `state:${m.id}/${key}`,
        group: `machine:${m.id}`,
        type: 'state',
        label: key,
        machine: m.id,
        stateKey: key,
        effectiveNode: st.effectiveNode,
        isVirtual: !!st.isVirtual,
        kind: st.isVirtual ? 'virtual' : (domain?.kind ?? '?'),
        isInitial: m.initial === key,
        isFinal: st.final === true,
        gate: domain?.gate,
        enforce: domain?.enforce,
        origin: domain?.origin,
      });
    }
    // 转移边（在全部 state 节点建好后）
    for (const [key, st] of Object.entries(m.states ?? {})) {
      const sid = `state:${m.id}/${key}`;
      if (st.next !== undefined) addEdge(sid, `state:${m.id}/${st.next}`, 'next');
      if (st.isFinal ?? (st.final === true)) addEdge(sid, ensureTerminal(m.id), 'final');
      for (const b of st.branches ?? []) {
        if (b.next !== undefined) addEdge(sid, `state:${m.id}/${b.next}`, 'branch', { label: b.when });
        else if (b.final === true) addEdge(sid, ensureTerminal(m.id), 'branch-final', { label: b.when });
      }
    }
  }

  // scenarios → scenario 节点 + 路由边
  const ensureSkip = () => addNode({ id: 'skip', type: 'skip', label: 'skip' });
  const ensureStandaloneNode = (id) => {
    const d = domainById.get(id);
    return addNode({ id: `node:${id}`, type: 'node', label: id, kind: d?.kind ?? '?', origin: d?.origin });
  };
  const ensureVirtual = (id) => addNode({ id: `virtual:${id}`, type: 'virtual', label: id });

  for (const s of projection.scenarios ?? []) {
    const sid = `scenario:${s.id}`;
    addNode({
      id: sid, type: 'scenario', label: s.label ?? s.id,
      category: s.category, routeKind: s.routeKind, disabled: !s.enabled, origin: s.origin,
    });
    let target = null;
    if (s.routeKind === 'machine') {
      const m = machineById.get(s.routeTo);
      if (m) target = `state:${m.id}/${m.initial}`;
    } else if (s.routeKind === 'node') target = ensureStandaloneNode(s.routeTo);
    else if (s.routeKind === 'virtual') target = ensureVirtual(s.routeTo);
    else if (s.routeKind === 'skip') target = ensureSkip();
    if (target) addEdge(sid, target, 'route', { routeKind: s.routeKind });
  }

  return { groups, nodes: [...nodesMap.values()], edges };
}
