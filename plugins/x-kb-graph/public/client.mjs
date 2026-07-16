/**
 * @file client.mjs — 浏览器端：fetch /api/topology → maxGraph 渲染。
 * 默认「折叠视图」：只看场景 + machine 折叠框（不显内部节点）；勾选「展开 machine 细节」显示 states/转移。
 * 交互：滚轮缩放、左键拖画布平移、toolbar（缩放/适应/1:1）。maxGraph 不可用时降级可读列表。
 * 渲染属视觉件，人工冒烟。
 */
let MG = null;     // maxGraph 模块
let GRAPH = null;  // 当前 Graph 实例
let DATA = null;   // { projection, model }
const filters = { detail: false };

async function main() {
  const el = document.getElementById('graph');
  const meta = document.getElementById('meta');
  try {
    DATA = await (await fetch('/api/topology')).json();
  } catch (e) {
    el.innerHTML = `<div class="note">拉取 /api/topology 失败：${e.message}</div>`;
    return;
  }
  const p = DATA.projection;
  meta.textContent = `${p.machines.length} machine · ${p.scenarios.length} 场景 · ${p.nodes.length} 节点`
    + (p.enabled ? '' : ' · 总闸关');

  MG = await tryLoadMaxGraph();
  if (!MG || !MG.Graph) { renderFallback(el, p); return; }
  setupToolbar();
  render();
}

async function tryLoadMaxGraph() {
  for (const path of ['/assets/maxgraph/lib/esm/index.js']) {
    try { return await import(path); } catch (e) { console.warn('maxGraph 加载失败：', path, e); }
  }
  return null;
}

function setupToolbar() {
  const tb = document.getElementById('toolbar');
  tb.hidden = false;
  const detail = document.getElementById('f-detail');
  detail.checked = filters.detail;
  detail.onchange = () => { filters.detail = detail.checked; render(); };
  tb.querySelectorAll('button[data-act]').forEach((b) => {
    b.onclick = () => {
      if (!GRAPH) return;
      const a = b.dataset.act;
      if (a === 'zoomin') GRAPH.zoomIn();
      else if (a === 'zoomout') GRAPH.zoomOut();
      else if (a === 'fit') GRAPH.getPlugin('fit')?.fitCenter({ margin: 20 });
      else if (a === 'actual') GRAPH.zoomActual();
    };
  });
}

function render() {
  const el = document.getElementById('graph');
  el.innerHTML = '';
  const graph = new MG.Graph(el);
  GRAPH = graph;
  graph.setCellsEditable(false);
  setupInteractions(graph, el);

  const parent = graph.getDefaultParent();
  const disp = displayModel(DATA.model, filters);
  const vById = new Map();
  graph.batchUpdate(() => {
    for (const g of disp.groups) {
      vById.set(g.id, graph.insertVertex({ parent, id: g.id, value: g.label, position: [0, 0], size: [180, 40], style: g.style }));
    }
    for (const n of disp.nodes) {
      const p = n.group && vById.has(n.group) ? vById.get(n.group) : parent;
      vById.set(n.id, graph.insertVertex({ parent: p, id: n.id, value: n.label, position: [0, 0], size: [n.w || 140, n.h || 34], style: n.style }));
    }
    for (const e of disp.edges) {
      const s = vById.get(e.source); const t = vById.get(e.target);
      if (!s || !t) continue;
      // 两端同组 → 边归入该组（组内层级布局才把它算进去）；跨组边留顶层。
      const sp = s.getParent(); const ep = (sp && sp === t.getParent() && sp !== parent) ? sp : parent;
      graph.insertEdge({ parent: ep, source: s, target: t, value: e.label || '', style: e.style });
    }
  });

  doLayout(graph, parent, disp, vById);
  try { graph.getPlugin('fit')?.fitCenter({ margin: 20 }); } catch (e) { console.warn('fit 失败：', e); }
}

function setupInteractions(graph, el) {
  try {
    graph.setPanning(true);
    const ph = graph.getPlugin('PanningHandler');
    if (ph) { ph.useLeftButtonForPanning = true; ph.ignoreCell = false; } // 空白左键拖动=平移；节点上左键=选中
  } catch (e) { console.warn('panning:', e); }
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.deltaY < 0) graph.zoomIn(); else graph.zoomOut();
  }, { passive: false });
}

/** 布局：detail 模式每 machine 组内层级 + 组框自适应 + 顶层网格打包；折叠模式全局层级（少节点、连通，收拢多 root）。 */
function doLayout(graph, parent, disp, vById) {
  const { HierarchicalLayout } = MG;
  try {
    if (disp.groups.length) {
      graph.batchUpdate(() => {
        for (const g of disp.groups) {
          try {
            const l = new HierarchicalLayout(graph, 'north');
            l.intraCellSpacing = 22; l.interRankCellSpacing = 40;
            l.execute(vById.get(g.id));
          } catch { /* skip */ }
        }
      });
      try { graph.updateGroupBounds(disp.groups.map((g) => vById.get(g.id)), 20); } catch { /* skip */ }
      gridPack(graph, parent);
    } else {
      new HierarchicalLayout(graph, 'north').execute(parent);
    }
  } catch (e) { console.warn('layout 失败：', e); }
}

function gridPack(graph, parent) {
  const model = graph.getDataModel();
  let cells = [];
  try { cells = graph.getChildCells(parent, true, false); } catch { cells = []; }
  let x = 0; let y = 0; let rowH = 0;
  const GAP = 44; const MAXW = 2200;
  graph.batchUpdate(() => {
    for (const c of cells) {
      const geo = c.getGeometry(); if (!geo) continue;
      const g = geo.clone();
      if (x > 0 && x + g.width > MAXW) { x = 0; y += rowH + GAP; rowH = 0; }
      g.x = x; g.y = y; model.setGeometry(c, g);
      x += g.width + GAP; rowH = Math.max(rowH, g.height);
    }
  });
}

// ── 显示模型：按 filter 决定画哪些 cell/edge ──
const C = {
  scenario: { rounded: true, fillColor: '#d97b34', fontColor: '#fff', strokeColor: '#a85a1c' },
  scenarioOff: { rounded: true, fillColor: '#8a8a8a', fontColor: '#eee', dashed: true, strokeColor: '#666' },
  machineBox: { rounded: true, fillColor: '#2f5c86', fontColor: '#fff', strokeColor: '#4c78a8', fontStyle: 1 },
  group: { rounded: true, fillColor: 'none', strokeColor: '#4c78a8', verticalAlign: 'top', fontStyle: 1 },
  node: { rounded: true, fillColor: '#3f7d46', fontColor: '#fff', strokeColor: '#2e5d33' },
  script: { fillColor: '#7a5da8', fontColor: '#fff', strokeColor: '#5b4180' },
  virtual: { rounded: true, fillColor: '#9aa0a6', fontColor: '#fff', dashed: true, strokeColor: '#6b7176' },
  skip: { rounded: true, fillColor: '#666', fontColor: '#eee' },
  terminal: { ellipse: true, fillColor: '#333', fontColor: '#fff', strokeColor: '#111' },
  cluster: { rounded: true, fillColor: 'none', strokeColor: '#8883', dashed: true },
};
function nodeStyle(n) {
  if (n.type === 'scenario') return n.disabled ? C.scenarioOff : C.scenario;
  if (n.type === 'state') { const base = n.isVirtual ? C.virtual : (n.kind === 'script' ? C.script : C.node); return n.gate ? { ...base, strokeWidth: 3, strokeColor: '#e6b800' } : base; }
  if (n.type === 'node') return n.kind === 'script' ? C.script : C.node;
  return C[n.type] || C.node;
}
function edgeStyle(type) {
  const base = { endArrow: 'classic', rounded: true };
  if (type === 'route') return { ...base, strokeColor: '#888', dashed: true };
  if (type === 'branch' || type === 'branch-final') return { ...base, strokeColor: '#c99', dashed: true };
  if (type === 'final') return { ...base, strokeColor: '#777' };
  return base;
}

function displayModel(model, { detail }) {
  const groups = []; const nodes = []; const edges = [];
  const scenarioTargets = new Set(model.edges.filter((e) => e.type === 'route').map((e) => e.target));

  if (detail) {
    for (const g of model.groups) groups.push({ id: g.id, label: g.label, style: C.group });
    for (const n of model.nodes) nodes.push({ id: n.id, group: n.group, label: n.label, style: nodeStyle(n), w: nodeW(n) });
    for (const e of model.edges) edges.push({ source: e.source, target: e.target, label: e.label || '', style: edgeStyle(e.type) });
    return { groups, nodes, edges };
  }

  // 折叠视图（场景中心）：按 route 目标聚簇——每簇 = 一个目标（machine 折叠框/独立节点）+ 指向它的场景（场景在上、目标在下）。
  void scenarioTargets;
  const machineName = new Map(model.groups.map((g) => [g.id, g.label]));
  const nodeById = new Map(model.nodes.map((n) => [n.id, n]));
  const clusters = new Map(); // targetId -> { label, style, w, h, scenarioIds:Set }
  for (const e of model.edges) {
    if (e.type !== 'route') continue;
    let tid = e.target; let label; let style; let w = 170; let h = 42;
    const mm = /^state:([^/]+)\//.exec(e.target);
    if (mm) { tid = `machine:${mm[1]}`; label = machineName.get(tid) || mm[1]; style = C.machineBox; }
    else { const sn = nodeById.get(e.target); label = sn?.label || e.target; style = nodeStyle(sn || { type: 'node' }); w = nodeW(sn || { label }); h = 34; }
    if (!clusters.has(tid)) clusters.set(tid, { label, style, w, h, scenarioIds: new Set() });
    clusters.get(tid).scenarioIds.add(e.source);
  }
  let ci = 0;
  for (const [tid, cl] of clusters) {
    const gid = `cluster:${ci++}`;
    groups.push({ id: gid, label: '', style: C.cluster });
    nodes.push({ id: tid, group: gid, label: cl.label, style: cl.style, w: cl.w, h: cl.h });
    for (const sid of cl.scenarioIds) {
      const sn = nodeById.get(sid);
      nodes.push({ id: sid, group: gid, label: sn?.label || sid, style: nodeStyle(sn || { type: 'scenario' }), w: nodeW(sn || { label: sid }) });
      edges.push({ source: sid, target: tid, label: '', style: edgeStyle('route') });
    }
  }
  return { groups, nodes, edges };
}
function nodeW(n) { return Math.max(90, Math.min(220, String(n.label || n.id).length * 9 + 24)); }

// ── 降级列表（maxGraph 不可用）──
function renderFallback(el, projection) {
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const out = ['<div id="fallback">', '<div class="note">maxGraph 未加载，降级列表视图。</div>', '<div class="machine"><b>场景 → 路由</b>'];
  for (const s of projection.scenarios) out.push(`<div class="st">${esc(s.label)} → ${esc(s.routeTo)} <small>(${esc(s.routeKind)}${s.enabled ? '' : ' · 禁用'})</small></div>`);
  out.push('</div>');
  for (const m of projection.machines) {
    out.push(`<div class="machine"><b>${esc(m.name || m.id)}</b>`);
    for (const [key, st] of Object.entries(m.states)) {
      const arrow = st.next ? ` → ${esc(st.next)}` : (st.branches ? ' ⑂' : (st.final ? ' ∎' : ''));
      out.push(`<div class="st${st.isVirtual ? ' virt' : ''}">${key === m.initial ? '▸ ' : '· '}${esc(key)}${arrow}</div>`);
    }
    out.push('</div>');
  }
  out.push('</div>');
  el.innerHTML = out.join('');
}

main();
