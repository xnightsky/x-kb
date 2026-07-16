/**
 * @file client.mjs — 浏览器端：fetch /api/topology → 用 maxGraph 渲染；maxGraph 不可用时降级为可读列表。
 * 渲染部分属视觉件，人工冒烟；maxGraph ESM 入口路径以实际安装为准（见下 tryLoadMaxGraph）。
 */

async function main() {
  const el = document.getElementById('graph');
  const meta = document.getElementById('meta');
  let data;
  try {
    data = await (await fetch('/api/topology')).json();
  } catch (e) {
    el.innerHTML = `<div class="note">拉取 /api/topology 失败：${e.message}</div>`;
    return;
  }
  const { projection, model } = data;
  meta.textContent = `${projection.machines.length} machine · ${projection.scenarios.length} 场景 · ${projection.nodes.length} 节点`
    + (projection.enabled ? '' : ' · 总闸关');

  const mg = await tryLoadMaxGraph();
  if (mg && mg.Graph) {
    try { renderMaxGraph(el, mg, model); return; }
    catch (e) { console.error('maxGraph 渲染失败，降级：', e); }
  }
  renderFallback(el, projection);
}

async function tryLoadMaxGraph() {
  // @maxgraph/core 浏览器 ESM 入口——路径以实际安装的包为准，装后如不符在此调整。
  for (const p of ['/assets/maxgraph/dist/esm/index.js', '/assets/maxgraph/dist/maxgraph.esm.js']) {
    try { return await import(p); } catch { /* try next */ }
  }
  return null;
}

/** maxGraph 渲染（compound：machine 为父容器，state 为子；HierarchicalLayout）。 */
function renderMaxGraph(el, { Graph, HierarchicalLayout }, model) {
  el.innerHTML = '';
  const graph = new Graph(el);
  graph.setPanning(true);
  graph.setCellsEditable(false);
  const parent = graph.getDefaultParent();
  const vById = new Map();
  graph.batchUpdate(() => {
    for (const g of model.groups) {
      vById.set(g.id, graph.insertVertex({ parent, id: g.id, value: g.label, position: [0, 0], size: [160, 40], style: { fillColor: 'none', rounded: true } }));
    }
    for (const n of model.nodes) {
      const p = n.group && vById.has(n.group) ? vById.get(n.group) : parent;
      vById.set(n.id, graph.insertVertex({ parent: p, id: n.id, value: n.label, position: [0, 0], size: [130, 34], style: styleForNode(n) }));
    }
    for (const e of model.edges) {
      const s = vById.get(e.source), t = vById.get(e.target);
      if (s && t) graph.insertEdge({ parent, source: s, target: t, value: e.label ?? '', style: { endArrow: 'classic', strokeColor: e.type === 'route' ? '#888' : undefined, dashed: e.type.startsWith('branch') } });
    }
  });
  try { new HierarchicalLayout(graph).execute(parent); } catch { /* 布局最佳努力 */ }
}

function styleForNode(n) {
  const byType = { scenario: '#4c78a8', state: '#59a14f', node: '#59a14f', virtual: '#b0b0b0', skip: '#999', terminal: '#333' };
  return { rounded: true, fillColor: byType[n.type] ?? '#777', fontColor: '#fff', dashed: !!n.isVirtual || !!n.disabled };
}

/** 降级：把模型渲染成可读列表（maxGraph 未安装/失败时页面仍有用）。 */
function renderFallback(el, projection) {
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const out = ['<div id="fallback">', '<div class="note">maxGraph 未加载，降级列表视图（安装扩展依赖后为图形视图）。</div>'];
  for (const m of projection.machines) {
    out.push(`<div class="machine"><b>${esc(m.name || m.id)} <small>(${esc(m.origin || '')})</small></b>`);
    for (const [key, st] of Object.entries(m.states)) {
      const cls = ['st', st.isVirtual ? 'virt' : ''].join(' ');
      const arrow = st.next ? ` → ${esc(st.next)}` : (st.branches ? ' ⑂ ' + st.branches.map((b) => `${esc(b.when)}→${esc(b.next || 'final')}`).join(' | ') : (st.final ? ' ∎' : ''));
      const eff = st.effectiveNode !== key ? ` [=${esc(st.effectiveNode)}]` : '';
      out.push(`<div class="${cls}">${key === m.initial ? '▸ ' : '· '}${esc(key)}${eff}${arrow}</div>`);
    }
    out.push('</div>');
  }
  out.push('<div class="machine"><b>场景 → 路由</b>');
  for (const s of projection.scenarios) out.push(`<div class="st">${esc(s.label)} → ${esc(s.routeTo)} <small>(${esc(s.routeKind)}${s.enabled ? '' : ' · 禁用'})</small></div>`);
  out.push('</div></div>');
  el.innerHTML = out.join('');
}

main();
