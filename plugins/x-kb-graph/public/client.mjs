/**
 * @internal
 * @module plugins/x-kb-graph/public/client
 *
 * Purpose: x-kb-graph 的浏览器端——fetch /api/topology → maxGraph 渲染拓扑图（只读可视化）。
 * Architecture: 无构建单文件模块；server.mjs 提供 /api/topology（投影 + 图模型）与静态资源；
 *   本文件把图模型映射为 maxGraph cell（displayModel），并自建交互层（选择/搜索/聚焦/面板/皮肤）。
 * Dependencies: @maxgraph/core（经 /assets/maxgraph/ 运行时动态加载，失败降级 renderFallback 列表）；无其他运行时依赖。
 * Consumers: 仅 index.html 以 <script type="module"> 加载。
 *
 * Maintainer Notes（maxGraph 0.24 契约，改动前必读）:
 * - 富文本标签：style `html:true` 是 mxGraph 遗留、maxGraph 无效；isForceHtml = isHtmlLabel(cell) || isNode(value)。
 *   本文件传 DOM 节点值（rich()），并覆盖 convertValueToString 原样返回 DOM——默认实现会把节点转成
 *   nodeName（标签显示成 "DIV"）。
 * - getCellAt(x, y) 吃「容器像素」坐标（参照 EventsMixin 内部用法：convertPoint 后直接传入），不是模型坐标。
 * - 阴影默认 SHADOWCOLOR gray / SHADOW_OPACITY 1（不透明灰），会透过半透明填充把节点洗花；
 *   render() 按皮肤重设 StyleDefaultsConfig。
 * - 组内子节点需两次点击才选中（maxGraph 组选择语义：首击选父组、再击选子节点）。
 *
 * Common modification scenarios:
 * - 新增节点类型/配色：改 colorPalette 调色板 + nodeStyle/nodeView/tipOf + buildLegend。
 * - 新增交互：DOM 事件挂 setupGlobalInteractions（启动时只挂一次）；graph 级事件挂 setupGraphEvents（每次 render 重挂）。
 * - 改布局：doLayout（组内层级）/ gridPack（顶层打包）；focus 过滤在 filterModel。
 *
 * Known limitations:
 * - 渲染属视觉件：确定性验证只有无头冒烟（.tmp/graph-client-smoke.mjs 驱动纯逻辑），像素靠人工冒烟。
 * - 细节视图的场景→machine 路由边跨画布，节点多时偏密（route 边已半透明降噪）。
 */

let MG = null;     // maxGraph 模块（tryLoadMaxGraph 加载）
let GRAPH = null;  // 当前 Graph 实例（每次 render 重建）
let DATA = null;   // /api/topology 返回：{ projection, model }
let PAL = null;    // 当前调色板（皮肤 × 深浅色）
const ui = { detail: false, focus: 'all', theme: 'color' };  // 视图开关：细节 / 聚焦 / 皮肤
let cellIndex = new Map();              // cellId -> { cell, plain, searchable, tip, eref }，每次 render 重建
const hl = { hover: null, search: [], near: [] };            // CellHighlight 实例：悬停 / 搜索 / 选中邻居
const mq = matchMedia('(prefers-color-scheme: dark)');
const dom = {};                                            // 启动时按 id 缓存的 DOM 引用（camelCase 键）

const THEME_KEY = 'xkb-graph-theme';

/**
 * @internal
 * 读取记忆的皮肤。
 * @returns {'color'|'night'} 皮肤名；localStorage 不可用或值为旧版（mono）时回落 'color'。
 */
function loadTheme() {
  try { return localStorage.getItem(THEME_KEY) === 'night' ? 'night' : 'color'; } catch { return 'color'; }
}

/**
 * @internal
 * 记忆当前皮肤（best-effort，隐私模式写失败时静默跳过）。
 */
function saveTheme() {
  try { localStorage.setItem(THEME_KEY, ui.theme); } catch { /* skip */ }
}

// ── 启动 ──

/**
 * @internal
 * 启动序列：缓存 DOM → 读皮肤并应用外壳 → 拉 /api/topology → 动态加载 maxGraph →
 * 显示工具栏/图例/缩放指示 → 挂交互（只挂一次）→ 首次 render()。
 * maxGraph 加载失败时整页降级为 renderFallback 可读列表。
 */
async function main() {
  for (const id of ['graph', 'meta', 'toolbar', 'f-search', 'search-count', 'f-focus', 'f-detail', 'f-theme',
    'diag', 'legend', 'legend-body', 'zoominfo', 'tooltip', 'panel', 'panel-title', 'panel-body',
    'panel-locate', 'panel-close']) {
    dom[id.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = document.getElementById(id);
  }
  ui.theme = loadTheme();
  applyChromeTheme();
  try {
    DATA = await (await fetch('/api/topology')).json();
  } catch (e) {
    dom.graph.innerHTML = `<div class="note">拉取 /api/topology 失败：${escHtml(e.message)}</div>`;
    return;
  }
  buildChrome();

  MG = await tryLoadMaxGraph();
  if (!MG || !MG.Graph) { renderFallback(dom.graph, DATA.projection); return; }
  dom.toolbar.hidden = false;
  dom.legend.hidden = false;
  dom.zoominfo.hidden = false;
  setupToolbar();
  setupGlobalInteractions();
  render();
}

/**
 * @internal
 * 动态加载 maxGraph ESM 构建（由 server.mjs 从扩展 node_modules 吐静态文件）。
 * @returns {Promise<object|null>} maxGraph 模块命名空间；加载失败返回 null。
 */
async function tryLoadMaxGraph() {
  try { return await import('/assets/maxgraph/lib/esm/index.js'); }
  catch (e) { console.warn('maxGraph 加载失败：', e); return null; }
}

// ── 头部（meta / 诊断条 / focus 选项）──

/**
 * @internal
 * 刷新头部三件套：meta 计数（machine/场景/节点 + 总闸状态）、诊断条、focus 下拉选项。
 */
function buildChrome() {
  const p = DATA.projection;
  dom.meta.textContent = `${p.machines.length} machine · ${p.scenarios.length} 场景 · ${p.nodes.length} 节点`
    + (p.enabled ? '' : ' · 总闸关');
  renderDiag(p);
  rebuildFocusOptions(p);
}

/**
 * @internal
 * 渲染拓扑诊断条：diagnostics 非空时显示可展开列表（含 error 红色 / 仅 warn 黄色），否则隐藏。
 * @param {object} p - 拓扑投影（含 diagnostics: [{ level, code, message }]）。
 */
function renderDiag(p) {
  const ds = p.diagnostics ?? [];
  if (!ds.length) { dom.diag.hidden = true; return; }
  const errs = ds.filter((d) => d.level === 'error').length;
  dom.diag.className = errs ? 'err' : 'warn';
  dom.diag.innerHTML = `<details><summary>⚠ ${ds.length} 条拓扑诊断${errs ? `（${errs} 条 error）` : ''}</summary><ul>${
    ds.map((d) => `<li><b>${escHtml(d.level)}</b> <span class="mono">${escHtml(d.code ?? '')}</span> ${escHtml(d.message ?? '')}</li>`).join('')
  }</ul></details>`;
  dom.diag.hidden = false;
}

/**
 * @internal
 * 重建 focus 下拉选项（全部拓扑 / 按场景 / 按 machine）；当前选择在数据刷新后仍存在则保留，否则回落 'all'。
 * @param {object} p - 拓扑投影（含 scenarios / machines）。
 */
function rebuildFocusOptions(p) {
  const cur = ui.focus;
  const opts = ['<option value="all">全部拓扑</option>', '<optgroup label="按场景">'];
  for (const s of p.scenarios) opts.push(`<option value="scenario:${escHtml(s.id)}">${escHtml(s.label ?? s.id)}</option>`);
  opts.push('</optgroup><optgroup label="按 machine">');
  for (const m of p.machines) opts.push(`<option value="machine:${escHtml(m.id)}">${escHtml(m.name ?? m.id)}</option>`);
  opts.push('</optgroup>');
  dom.fFocus.innerHTML = opts.join('');
  dom.fFocus.value = cur;
  if (dom.fFocus.value !== cur) dom.fFocus.value = 'all';
  ui.focus = dom.fFocus.value;
}

/**
 * @internal
 * 把控件显示状态同步回 ui 值（双击 machine 框钻进细节等程序化改 ui 的路径调用）。
 */
function syncToolbar() {
  dom.fDetail.checked = ui.detail;
  dom.fFocus.value = ui.focus;
  dom.fTheme.value = ui.theme;
}

// ── 工具栏 + 全局交互（只挂一次）──

/**
 * @internal
 * 工具栏接线：细节开关、focus/皮肤下拉、搜索框（Enter 定位、Esc 清空）、缩放按钮组、刷新、
 * 缩放指示点击回 1:1、面板关闭。只在启动时调用一次；重渲染不影响 DOM 控件。
 */
function setupToolbar() {
  dom.fDetail.checked = ui.detail;
  dom.fDetail.onchange = () => { ui.detail = dom.fDetail.checked; render(); };
  dom.fFocus.onchange = () => { ui.focus = dom.fFocus.value; render(); };
  dom.fTheme.value = ui.theme;
  dom.fTheme.onchange = () => { ui.theme = dom.fTheme.value; saveTheme(); applyChromeTheme(); render(); };
  dom.fSearch.addEventListener('input', () => applySearch());
  dom.fSearch.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const m = applySearch(); if (m.length) fitCells(m); }
    else if (e.key === 'Escape') { dom.fSearch.value = ''; applySearch(); dom.fSearch.blur(); }
  });
  dom.toolbar.querySelectorAll('button[data-act]').forEach((b) => {
    b.onclick = () => {
      const a = b.dataset.act;
      if (a === 'zoomin') GRAPH?.zoomIn();
      else if (a === 'zoomout') GRAPH?.zoomOut();
      else if (a === 'fit') fitGraph();
      else if (a === 'actual') { GRAPH?.zoomActual(); updateZoomInfo(); }
      else if (a === 'refresh') reload(b);
    };
  });
  dom.zoominfo.onclick = () => { GRAPH?.zoomActual(); updateZoomInfo(); };
  dom.panelClose.onclick = () => { GRAPH?.getSelectionModel().clear(); showPanel(null); };
}

/**
 * @internal
 * 重新拉取 /api/topology 并重渲染（服务端每请求重读拓扑 → 改 YAML 后免浏览器刷新）。
 * @param {HTMLButtonElement} btn - 刷新按钮，期间置灰防重入。
 */
async function reload(btn) {
  btn.disabled = true;
  try {
    DATA = await (await fetch('/api/topology')).json();
    buildChrome();
    render();
  } catch (e) {
    dom.meta.textContent = `刷新失败：${e.message}`;
  } finally { btn.disabled = false; }
}

/**
 * @internal
 * 全局 DOM 交互，只在启动时挂一次（graph 级事件见 setupGraphEvents，每次 render 重挂）。
 * 覆盖：滚轮缩放、悬停 tooltip/高亮、快捷键、窗口 resize 自动 refit、跟随系统深浅色。
 *
 * @remarks
 * - 滚轮缩放以光标为锚：光标处图坐标 g = p/s - t（t 为 translate，模型单位），
 *   缩放后保持 g 不动 → t' = t + p/s2 - p/s1；scale 钳制 [0.15, 2.5]。
 * - 拖拽（e.buttons 非 0）中不弹 tooltip，mouseleave/mousedown 即隐藏。
 * - 快捷键（输入控件聚焦时豁免）：/ 聚焦搜索 · + - 缩放 · 0 适应 · 1 实际大小 · Esc 清空搜索与选中。
 */
function setupGlobalInteractions() {
  const el = dom.graph;
  // 滚轮：以光标为中心平滑缩放
  el.addEventListener('wheel', (e) => {
    if (!GRAPH) return;
    e.preventDefault();
    hideTip();
    const view = GRAPH.getView();
    const s1 = view.scale;
    const s2 = Math.min(2.5, Math.max(0.15, s1 * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    if (s2 === s1) return;
    const r = el.getBoundingClientRect();
    const px = e.clientX - r.left; const py = e.clientY - r.top;
    const t = view.translate;
    view.scaleAndTranslate(s2, t.x + px / s2 - px / s1, t.y + py / s2 - py / s1);
  }, { passive: false });

  // 悬停：tooltip + 轮廓高亮（拖拽中不触发）
  el.addEventListener('mousemove', (e) => {
    if (!GRAPH || e.buttons) { hideTip(); return; }
    const cell = cellAtEvent(e);
    const entry = cell ? cellIndex.get(cell.getId()) : null;
    if (hl.hover) {
        try { hl.hover.highlight(cell && cell.isVertex() && entry && !entry.eref ? GRAPH.getView().getState(cell) : null); } catch { /* skip */ }
    }
    if (entry && entry.tip) { showTip(entry.tip, e); } else hideTip();
  });
  el.addEventListener('mouseleave', hideTip);
  el.addEventListener('mousedown', hideTip);

  // 双击空白适应窗口由 graph 事件处理；快捷键：
  document.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
    if (e.ctrlKey || e.metaKey || e.altKey || !GRAPH) return;
    if (e.key === '/') { e.preventDefault(); dom.fSearch.focus(); }
    else if (e.key === '+' || e.key === '=') { GRAPH.zoomIn(); }
    else if (e.key === '-') { GRAPH.zoomOut(); }
    else if (e.key === '0') fitGraph();
    else if (e.key === '1') { GRAPH.zoomActual(); updateZoomInfo(); }
    else if (e.key === 'Escape') {
      dom.fSearch.value = ''; applySearch();
      GRAPH.getSelectionModel().clear(); showPanel(null);
    }
  });

  let rt = 0;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(fitGraph, 160); });
  mq.addEventListener('change', () => render());
}

/**
 * @internal
 * 鼠标事件 → 指针下的 cell（无则 null）。
 * @param {MouseEvent} e - DOM 鼠标事件。
 * @returns {object|null} maxGraph Cell。
 *
 * @remarks getCellAt 吃「容器像素」坐标（maxGraph 自身在 EventsMixin 中 convertPoint 后直接传入），
 * 不要自行除以 scale 换算成模型坐标。
 */
function cellAtEvent(e) {
  const r = dom.graph.getBoundingClientRect();
  try { return GRAPH.getCellAt(e.clientX - r.left, e.clientY - r.top); } catch { return null; }
}

// ── tooltip ──

/**
 * @internal
 * 在光标旁显示 tooltip，并钳制在画布内（右/下溢出时回收到边缘）。
 * @param {string} text - 纯文本（white-space: pre-line，\n 分行）。
 * @param {MouseEvent} e - 触发事件（定位依据）。
 */
function showTip(text, e) {
  const tip = dom.tooltip;
  tip.textContent = text;
  tip.hidden = false;
  const r = dom.graph.getBoundingClientRect();
  let x = e.clientX - r.left + 14; let y = e.clientY - r.top + 16;
  if (x + tip.offsetWidth > r.width - 8) x = Math.max(8, r.width - tip.offsetWidth - 8);
  if (y + tip.offsetHeight > r.height - 8) y = Math.max(8, r.height - tip.offsetHeight - 8);
  tip.style.left = `${x}px`; tip.style.top = `${y}px`;
}

/**
 * @internal
 * 隐藏 tooltip 并清掉悬停高亮。
 */
function hideTip() { dom.tooltip.hidden = true; if (hl.hover) { try { hl.hover.highlight(null); } catch { /* skip */ } } }

// ── 渲染 ──

/**
 * @internal
 * 整体重渲染：调软阴影 → 销毁旧 Graph → 新建 Graph 并锁定只读 → 按 ui（detail/focus/theme）
 * 经 filterModel → displayModel 建 cell → 布局 → 挂 graph 事件 → 图例 → 适应窗口 → 重挂搜索高亮。
 * 每次调用重建 cellIndex；面板与选中随旧 Graph 一并丢弃。
 *
 * @remarks
 * - 覆盖 convertValueToString：maxGraph 默认把 DOM 节点值转成 nodeName（标签变 "DIV"），
 *   原样返回 DOM 元素后 TextShape 会以其 outerHTML 渲染富文本标签。
 * - 阴影：maxGraph 默认不透明灰阴影（SHADOWCOLOR gray / OPACITY 1）会透过半透明填充洗花节点，
 *   按皮肤全局调软（StyleDefaultsConfig）。
 */
function render() {
  if (!MG) return;
  PAL = palette();
  MG.StyleDefaultsConfig.shadowColor = PAL.dark ? '#000000' : '#475569';
  MG.StyleDefaultsConfig.shadowOpacity = PAL.dark ? 0.45 : 0.2;
  clearHighlights();
  try { GRAPH?.destroy?.(); } catch { /* skip */ }
  const el = dom.graph;
  el.innerHTML = '';
  const graph = new MG.Graph(el);
  GRAPH = graph;
  cellIndex = new Map();
  const origConvert = graph.convertValueToString.bind(graph);
  graph.convertValueToString = (cell) => {
    const v = cell?.getValue?.();
    return v && typeof v === 'object' && typeof v.nodeType === 'number' ? v : origConvert(cell);
  };
  graph.setCellsEditable(false);
  graph.setCellsMovable(false);
  graph.setCellsResizable(false);
  graph.setCellsDeletable(false);
  try { graph.setConnectable(false); } catch { /* skip */ }
  setupPanning(graph);

  const disp = displayModel(filterModel(DATA.model, ui.focus), machineInfo(), { detail: ui.detail });
  const parent = graph.getDefaultParent();
  const vById = new Map();
  graph.batchUpdate(() => {
    for (const g of disp.groups) {
      const c = graph.insertVertex({ parent, id: g.id, value: g.label, position: [0, 0], size: [40, 24], style: g.style });
      vById.set(g.id, c);
      cellIndex.set(g.id, { cell: c, plain: g.plain, searchable: g.searchable, tip: g.tip });
    }
    for (const n of disp.nodes) {
      const p = n.group && vById.has(n.group) ? vById.get(n.group) : parent;
      const c = graph.insertVertex({ parent: p, id: n.id, value: n.label, position: [0, 0], size: [n.size.w, n.size.h], style: n.style });
      vById.set(n.id, c);
      cellIndex.set(n.id, { cell: c, plain: n.plain, searchable: true, tip: n.tip });
    }
    for (const e of disp.edges) {
      const s = vById.get(e.source); const t = vById.get(e.target);
      if (!s || !t) continue;
      // 两端同组 → 边归入该组（组内层级布局才把它算进去）；跨组边留顶层。
      const sp = s.getParent(); const ep = (sp && sp === t.getParent() && sp !== parent) ? sp : parent;
      const c = graph.insertEdge({ parent: ep, id: e.id, source: s, target: t, value: e.label, style: e.style });
      cellIndex.set(e.id, { cell: c, plain: '', searchable: false, tip: e.tip, eref: e.eref });
    }
  });

  doLayout(graph, parent, disp, vById);
  setupGraphEvents(graph);
  buildLegend();
  showPanel(null);
  fitGraph();
  applySearch();
}

/**
 * @internal
 * 平移设置：空白处左键拖动 = 平移画布；节点上左键 = 选中（ignoreCell=false 保留节点命中）。
 * @param {object} graph - maxGraph Graph 实例。
 */
function setupPanning(graph) {
  try {
    graph.setPanning(true);
    const ph = graph.getPlugin('PanningHandler');
    if (ph) { ph.useLeftButtonForPanning = true; ph.ignoreCell = false; }
  } catch (e) { console.warn('panning:', e); }
}

/**
 * @internal
 * graph 级事件（每次 render 重挂，随 Graph 实例销毁）：
 * 选中变化 → 详情面板 + 邻居高亮；双击 machine 框 → 折叠态钻进该机细节 / 细节态适配该组，
 * 双击空白 → 适应窗口；视图缩放 → 更新缩放指示；并建悬停用 CellHighlight。
 * @param {object} graph - maxGraph Graph 实例。
 */
function setupGraphEvents(graph) {
  const IE = MG.InternalEvent;
  graph.getSelectionModel().addListener(IE.CHANGE, () => {
    const cell = graph.getSelectionCell();
    showPanel(cell ? cell.getId() : null);
    highlightNeighbors(cell);
  });
  graph.addListener(IE.DOUBLE_CLICK, (_s, evt) => {
    const cell = evt.getProperty('cell');
    if (!cell) { fitGraph(); return; }
    const id = cell.getId() || '';
    if (id.startsWith('machine:')) {
      if (!ui.detail) { ui.detail = true; ui.focus = id; syncToolbar(); render(); }
      else fitCells([cell]);
    }
  });
  const view = graph.getView();
  view.addListener(IE.SCALE, updateZoomInfo);
  view.addListener(IE.SCALE_AND_TRANSLATE, updateZoomInfo);
  if (MG.CellHighlight) hl.hover = new MG.CellHighlight(graph, PAL.hover, 2);
}

/**
 * @internal
 * 更新右下角缩放百分比指示。
 */
function updateZoomInfo() {
  if (GRAPH) dom.zoominfo.textContent = `${Math.round(GRAPH.getView().scale * 100)}%`;
}

/**
 * @internal
 * 适应窗口：整图居中缩放至容器内（maxFitScale 防小图过度放大）。
 */
function fitGraph() {
  if (!GRAPH) return;
  const fit = GRAPH.getPlugin('fit');
  if (fit) {
    fit.maxFitScale = 1.6;
    try { fit.fitCenter({ margin: 28 }); } catch (e) { console.warn('fit 失败：', e); }
  }
  updateZoomInfo();
}

/**
 * @internal
 * 缩放平移到指定 cell 集合的外接框（四周留 70px 余量）——搜索 Enter 定位、面板「◎ 定位」用。
 * @param {object[]} cells - maxGraph Cell 数组。
 */
function fitCells(cells) {
  if (!GRAPH || !cells.length) return;
  try {
    const b = GRAPH.getBoundingBox(cells);
    if (!b) return;
    b.grow(70);
    GRAPH.zoomToRect(b);
  } catch (e) { console.warn('定位失败：', e); }
}

// ── 高亮 ──

/**
 * @internal
 * 清掉全部高亮实例（悬停/搜索/邻居）；render 前调用，实例随旧 Graph 销毁。
 */
function clearHighlights() {
  hl.hover = null;
  for (const h of hl.search) { try { h.highlight(null); } catch { /* skip */ } }
  for (const h of hl.near) { try { h.highlight(null); } catch { /* skip */ } }
  hl.search = []; hl.near = [];
}

/**
 * @internal
 * 选中节点的邻居联动高亮：相连边实线描、对端节点虚线描（hover 色）。
 * @param {object|null} cell - 当前选中 cell；非顶点或空时只清不高亮。
 */
function highlightNeighbors(cell) {
  for (const h of hl.near) { try { h.highlight(null); } catch { /* skip */ } }
  hl.near = [];
  if (!GRAPH || !MG.CellHighlight || !cell || !cell.isVertex()) return;
  let edges = [];
  try { edges = GRAPH.getEdges(cell) || []; } catch { /* skip */ }
  const add = (c, dashed) => {
    const h = new MG.CellHighlight(GRAPH, PAL.hover, 2, dashed);
    try { h.highlight(GRAPH.getView().getState(c)); hl.near.push(h); } catch { /* skip */ }
  };
  for (const e of edges) {
    add(e, false);
    const s = e.getTerminal(true); const t = e.getTerminal(false);
    if (s && s !== cell) add(s, true);
    if (t && t !== cell) add(t, true);
  }
}

/**
 * @internal
 * 应用当前搜索词：plain 文本（id + 标题 + 副标题）大小写不敏感子串匹配，
 * 命中节点挂虚线高亮（search 色），头部显示命中数；词为空只清高亮。
 * @returns {object[]} 命中的 cell 数组（Enter 键据此外接框定位）。
 */
function applySearch() {
  for (const h of hl.search) { try { h.highlight(null); } catch { /* skip */ } }
  hl.search = [];
  const q = dom.fSearch.value.trim().toLowerCase();
  dom.searchCount.textContent = '';
  if (!q || !GRAPH) return [];
  const matches = [];
  for (const { cell, plain, searchable } of cellIndex.values()) {
    if (searchable && plain.toLowerCase().includes(q)) matches.push(cell);
  }
  if (MG.CellHighlight) {
    for (const c of matches) {
      const h = new MG.CellHighlight(GRAPH, PAL.search, 3, true);
      try { h.highlight(GRAPH.getView().getState(c)); hl.search.push(h); } catch { /* skip */ }
    }
  }
  dom.searchCount.textContent = `${matches.length}`;
  return matches;
}

// ── 布局 ──

/**
 * @internal
 * 布局：有组（machine / 聚簇框）时逐组做层级布局（north）→ 组框按内容自适应 → 顶层 gridPack 打包；
 * 无组时全局层级布局。
 * @param {object} graph - maxGraph Graph 实例。
 * @param {object} parent - 默认父 cell。
 * @param {object} disp - displayModel 输出（{ groups, nodes, edges }）。
 * @param {Map} vById - cellId → Cell 映射。
 */
function doLayout(graph, parent, disp, vById) {
  const { HierarchicalLayout } = MG;
  try {
    if (disp.groups.length) {
      graph.batchUpdate(() => {
        for (const g of disp.groups) {
          try {
            const l = new HierarchicalLayout(graph, 'north');
            l.intraCellSpacing = 26; l.interRankCellSpacing = 52;
            l.execute(vById.get(g.id));
          } catch { /* skip */ }
        }
      });
      try { graph.updateGroupBounds(disp.groups.map((g) => vById.get(g.id)), 24); } catch { /* skip */ }
      gridPack(graph, parent);
    } else {
      const l = new HierarchicalLayout(graph, 'north');
      l.intraCellSpacing = 26; l.interRankCellSpacing = 52;
      l.execute(parent);
    }
  } catch (e) { console.warn('layout 失败：', e); }
}

/**
 * @internal
 * 顶层网格打包：把各组（及游离节点）按行宽 MAXW 折行排列，组间距 GAP。
 * @param {object} graph - maxGraph Graph 实例。
 * @param {object} parent - 默认父 cell。
 */
function gridPack(graph, parent) {
  const model = graph.getDataModel();
  let cells = [];
  try { cells = graph.getChildCells(parent, true, false); } catch { cells = []; }
  let x = 0; let y = 0; let rowH = 0;
  const GAP = 56; const MAXW = 2400;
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

// ── 调色板：皮肤（彩色 color / 黑夜 night）× 系统深浅色 ──

/**
 * @internal
 * 彩色皮肤调色板：柔和浅底 + 同色描边 + 深色字（现代图表风）；machine 折叠框保留实心锚点色撑层级。
 * 深色版各填充为同色系半透明 + 亮描边 + 浅字。
 * @param {boolean} d - 是否深色模式。
 * @returns {object} 调色板：{ dark, bg, scenario, scenarioOff, machineBox, groupFill/Stroke/Font,
 *   node, script, virtual, skip, terminal, clusterFill, cluster, gate, edge, route, branch, edgeFont, hover, search }。
 */
function colorPalette(d) {
  if (d) return {
    dark: true,
    bg: '#191b1f',
    scenario: { fill: 'rgba(249,115,22,0.16)', stroke: '#fb923c', font: '#fdba74' },
    scenarioOff: { fill: 'rgba(148,163,184,0.10)', stroke: '#64748b', font: '#94a3b8' },
    machineBox: { fill: '#35679c', stroke: '#4c83bd', font: '#eaf2fb' },
    groupFill: 'rgba(80,130,190,0.08)', groupStroke: '#4a6b8f', groupFont: '#9db8d6',
    node: { fill: 'rgba(34,197,94,0.14)', stroke: '#4ade80', font: '#86efac' },
    script: { fill: 'rgba(147,51,234,0.16)', stroke: '#a855f7', font: '#d8b4fe' },
    virtual: { fill: 'rgba(148,163,184,0.12)', stroke: '#64748b', font: '#94a3b8' },
    skip: { fill: 'rgba(148,163,184,0.16)', stroke: '#64748b', font: '#cbd5e1' },
    terminal: { fill: '#e2e8f0', stroke: '#94a3b8', font: '#0f172a' },
    clusterFill: 'rgba(148,163,184,0.05)', cluster: '#475569',
    gate: '#fbbf24',
    edge: '#64748b', route: 'rgba(100,116,139,0.55)', branch: '#b47171', edgeFont: '#aab3c0',
    hover: '#60a5fa', search: '#fbbf24',
  };
  return {
    dark: false,
    bg: '#f8fafc',
    scenario: { fill: '#ffedd5', stroke: '#f97316', font: '#9a3412' },
    scenarioOff: { fill: '#f1f5f9', stroke: '#94a3b8', font: '#64748b' },
    machineBox: { fill: '#3a6ea5', stroke: '#2c5885', font: '#ffffff' },
    groupFill: 'rgba(58,110,165,0.05)', groupStroke: '#9db8d6', groupFont: '#2f5c86',
    node: { fill: '#dcfce7', stroke: '#16a34a', font: '#166534' },
    script: { fill: '#f3e8ff', stroke: '#9333ea', font: '#6b21a8' },
    virtual: { fill: '#f1f5f9', stroke: '#94a3b8', font: '#475569' },
    skip: { fill: '#e2e8f0', stroke: '#94a3b8', font: '#475569' },
    terminal: { fill: '#334155', stroke: '#0f172a', font: '#ffffff' },
    clusterFill: 'rgba(148,163,184,0.06)', cluster: '#cbd5e1',
    gate: '#f59e0b',
    edge: '#94a3b8', route: 'rgba(100,116,139,0.5)', branch: '#d98a8a', edgeFont: '#475569',
    hover: '#3b82f6', search: '#f59e0b',
  };
}

/**
 * @internal
 * 当前调色板：皮肤 = 彩色（跟随系统深浅色）/ 黑夜（强制黑色背景，不论系统设置）。
 * 黑夜即「彩色皮肤的深色版」常驻，不是灰度配色。
 * @returns {object} 调色板（结构见 colorPalette）。
 */
function palette() {
  const d = ui.theme === 'night' || mq.matches;
  return colorPalette(d);
}

/**
 * @internal
 * 黑夜皮肤连 UI 外壳（header/panel 等 CSS 变量）一起变暗：在 <html> 上挂/摘 night 类。
 */
function applyChromeTheme() {
  document.documentElement.classList.toggle('night', ui.theme === 'night');
}

const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/**
 * @internal
 * 顶点基础 style（圆角、字体、阴影、自动换行）。
 * @returns {object} maxGraph style 片段。
 */
const vertexBase = () => ({ whiteSpace: 'wrap', rounded: true, fontSize: 12, fontFamily: FONT, shadow: true, verticalAlign: 'middle', spacing: 4 });

/**
 * @internal
 * 调色板条目 → maxGraph style。
 * @param {object} c - { fill, stroke, font } 调色板条目。
 * @param {object} [extra] - 附加 style 覆盖（dashed / arcSize / 描边加粗等）。
 * @returns {object} maxGraph style。
 */
const fillStyle = (c, extra = {}) => ({ ...vertexBase(), fillColor: c.fill, strokeColor: c.stroke, fontColor: c.font, ...extra });

/**
 * @internal
 * 按图模型节点类型给样式：场景（胶囊，禁用则灰虚）/ 状态（虚拟灰虚、script 紫、gate 加粗描边）/
 * 独立节点 / 虚拟节点 / skip / 终态（圆盘）。
 * @param {object} n - 图模型节点（lib/graph-model.mjs 输出）。
 * @returns {object} maxGraph style。
 */
function nodeStyle(n) {
  if (n.type === 'scenario') return n.disabled ? fillStyle(PAL.scenarioOff, { dashed: true, arcSize: 40 }) : fillStyle(PAL.scenario, { arcSize: 40 });
  if (n.type === 'state') {
    const st = n.isVirtual ? fillStyle(PAL.virtual, { dashed: true }) : fillStyle(n.kind === 'script' ? PAL.script : PAL.node);
    return n.gate ? { ...st, strokeWidth: 3, strokeColor: PAL.gate } : st;
  }
  if (n.type === 'node') return fillStyle(n.kind === 'script' ? PAL.script : PAL.node);
  if (n.type === 'virtual') return fillStyle(PAL.virtual, { dashed: true });
  if (n.type === 'skip') return fillStyle(PAL.skip);
  if (n.type === 'terminal') return { ...fillStyle(PAL.terminal), ellipse: true, rounded: false, fontSize: 13 };
  return fillStyle(PAL.node);
}

/** @internal 折叠视图 machine 折叠框样式（实心锚点色、粗体）。 */
const machineBoxStyle = () => fillStyle(PAL.machineBox, { fontStyle: 1 });
/** @internal 细节视图 machine 组框样式（淡色晕染底 + 柔描边，标签置顶）。 */
const groupStyle = () => ({ rounded: true, fontFamily: FONT, fontSize: 13, fontStyle: 1, fillColor: PAL.groupFill, strokeColor: PAL.groupStroke, fontColor: PAL.groupFont, verticalAlign: 'top', spacingTop: 6 });
/** @internal 折叠视图聚簇虚框样式。 */
const clusterStyle = () => ({ rounded: true, fillColor: PAL.clusterFill, strokeColor: PAL.cluster, dashed: true });

/**
 * @internal
 * 按边类型给样式：next 实线 / route 半透明虚线 / branch(-final) 红虚线带 when 标签 / final 加粗。
 * @param {string} type - 边类型（graph-model 的 next/route/branch/branch-final/final）。
 * @returns {object} maxGraph style。
 */
function edgeStyle(type) {
  const base = { endArrow: 'classic', rounded: true, fontSize: 11, fontFamily: FONT, fontColor: PAL.edgeFont, labelBackgroundColor: PAL.bg, strokeColor: PAL.edge, strokeWidth: 1.2 };
  if (type === 'route') return { ...base, strokeColor: PAL.route, dashed: true };
  if (type === 'branch' || type === 'branch-final') return { ...base, strokeColor: PAL.branch, dashed: true };
  if (type === 'final') return { ...base, strokeWidth: 1.5 };
  return base;
}

/**
 * @internal
 * 富文本标签 DOM：标题（粗体）+ 可选副标题（小字淡显），样式见 index.html .cl-*。
 * 返回 DOM 节点——maxGraph 的 isForceHtml = isHtmlLabel(cell) || isNode(value)，传 DOM 节点即按 HTML 渲染。
 * @param {string} title - 标题。
 * @param {string} [sub] - 副标题（空则单行）。
 * @returns {HTMLDivElement} 标签节点。
 *
 * @remarks SECURITY: 一律 textContent 注入拓扑数据，不拼 HTML 字符串，天然防 XSS。
 */
function rich(title, sub) {
  const d = document.createElement('div');
  d.className = 'cl';
  const t = document.createElement('div');
  t.className = 'cl-t';
  t.textContent = String(title ?? '');
  d.appendChild(t);
  if (sub) {
    const s = document.createElement('div');
    s.className = 'cl-s';
    s.textContent = String(sub);
    d.appendChild(s);
  }
  return d;
}

/** @internal HTML 特殊字符转义（拼 innerHTML 的纯文本段用）。 */
const escHtml = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** @internal 文本宽度估算：CJK/全角 13px，其余 7px（用于节点尺寸，不求精确）。 */
const textW = (s) => { let w = 0; for (const ch of String(s ?? '')) w += ch.codePointAt(0) > 0x2e7f ? 13 : 7; return w; };
/** @internal 节点尺寸：宽按标题/副标题较长者 + 34 边距（钳 [minW, 264]），高 52（带副标题）/ 36。 */
const sizeFor = (title, sub, minW = 116) => ({
  w: Math.max(minW, Math.min(264, Math.max(textW(title), textW(sub || '')) + 34)),
  h: sub ? 52 : 36,
});

/**
 * @internal
 * 悬停 tooltip 文本（纯文本、\n 分行），origin 非 unknown 时附来源行。
 * @param {object} n - 图模型节点。
 * @returns {string} tooltip 文本。
 */
function tipOf(n) {
  const o = n.origin && n.origin !== 'unknown' ? `\n来源: ${n.origin}` : '';
  if (n.type === 'scenario') return `${n.label}\n场景 · ${n.category ?? '-'}${n.disabled ? ' · 已禁用' : ''}${n.routeKind ? `\nroute: ${n.routeKind}` : ''}${o}`;
  if (n.type === 'state') {
    return `${n.machine} / ${n.stateKey}\n${n.isVirtual ? '虚拟 hop' : `${n.effectiveNode} · ${n.kind ?? '?'}`}`
      + `${n.gate ? ` · ⛒ ${n.enforce ?? 'hard'}` : ''}${n.isInitial ? ' · 初态' : ''}${n.isFinal ? ' · 终态' : ''}${o}`;
  }
  if (n.type === 'node') return `${n.label}\n节点 · ${n.kind ?? '?'}${o}`;
  if (n.type === 'virtual') return `${n.label}\n虚拟节点`;
  if (n.type === 'terminal') return `终态 · ${n.machine ?? ''}`;
  return n.label || n.id;
}

/**
 * @internal
 * 图模型节点 → 视图四件套：富文本标签 / 搜索用 plain 文本 / 尺寸 / tooltip。
 * 副标题规则：场景=类别或「已禁用」；状态=kind·gate（初态加 ▸ 前缀，虚拟标「虚拟 hop」）；其余=kind。
 * @param {object} n - 图模型节点。
 * @returns {{ label: (HTMLDivElement|string), plain: string, size: { w: number, h: number }, tip: string }}
 */
function nodeView(n) {
  if (n.type === 'terminal') return { label: '✓', plain: n.id, size: { w: 30, h: 30 }, tip: tipOf(n) };
  if (n.type === 'skip') return { label: 'skip', plain: 'skip', size: { w: 76, h: 32 }, tip: tipOf(n) };
  let title = n.label; let sub = '';
  if (n.type === 'scenario') sub = n.disabled ? '已禁用' : (n.category || '');
  else if (n.type === 'state') {
    title = (n.isInitial ? '▸ ' : '') + n.label;
    sub = n.isVirtual ? '虚拟 hop' : `${n.kind ?? '?'}${n.gate ? ` · ⛒ gate${n.enforce && n.enforce !== 'hard' ? ' ' + n.enforce : ''}` : ''}`;
  } else if (n.type === 'virtual') sub = '虚拟节点';
  else sub = n.kind && n.kind !== '?' ? n.kind : '';
  return { label: rich(title, sub), plain: `${n.id} ${title} ${sub}`, size: sizeFor(title, sub), tip: tipOf(n) };
}

/**
 * @internal
 * machineId → { name, spectrum, stateCount } 汇总（折叠框副标题 / 组框 tooltip 用）。
 * @returns {Map<string, { name: string, spectrum: (string|undefined), stateCount: number }>}
 */
function machineInfo() {
  const info = new Map();
  for (const m of DATA.projection.machines ?? []) {
    info.set(m.id, { name: m.name ?? m.id, spectrum: m.spectrum, stateCount: Object.keys(m.states ?? {}).length });
  }
  return info;
}

/**
 * @internal
 * focus 预过滤：'all' 原样；'scenario:<id>' → 该场景 + 其路由目标（machine 整组 / 独立节点）；
 * 'machine:<id>' → 该机整组 + 路由进来的场景。非路由边只保留两端都在集合内的。
 * @param {object} model - 图模型 { groups, nodes, edges }。
 * @param {string} focus - ui.focus。
 * @returns {object} 过滤后的图模型（同构）。
 */
function filterModel(model, focus) {
  if (focus === 'all') return model;
  const [kind, ...rest] = focus.split(':'); const key = rest.join(':');
  const nodeIds = new Set(); const groups = []; const edges = [];
  const includeMachine = (mid) => {
    const gid = `machine:${mid}`;
    groups.push(...model.groups.filter((g) => g.id === gid));
    for (const n of model.nodes) if (n.group === gid) nodeIds.add(n.id);
  };
  if (kind === 'machine') {
    includeMachine(key);
    for (const e of model.edges) {
      if (e.type === 'route' && e.target.startsWith(`state:${key}/`)) { nodeIds.add(e.source); edges.push(e); }
    }
  } else if (kind === 'scenario') {
    const sid = `scenario:${key}`;
    nodeIds.add(sid);
    const route = model.edges.find((e) => e.type === 'route' && e.source === sid);
    if (route) {
      const mm = /^state:([^/]+)\//.exec(route.target);
      if (mm) includeMachine(mm[1]); else nodeIds.add(route.target);
      edges.push(route);
    }
  } else return model;
  for (const e of model.edges) {
    if (e.type !== 'route' && nodeIds.has(e.source) && nodeIds.has(e.target)) edges.push(e);
  }
  return { groups, nodes: model.nodes.filter((n) => nodeIds.has(n.id)), edges };
}

// ── 显示模型：按 filter 决定画哪些 cell/edge ──

/**
 * @internal
 * 图模型 → 显示模型（render 的插入原料）。
 * detail=true：machine 组框 + 全部 state 视图节点 + 全部边（含场景路由边）。
 * detail=false（折叠，场景中心）：按 route 目标聚簇——每簇 = 一个目标（machine 折叠框 / 独立节点）
 * + 指向它的场景（虚框包裹，场景在上、目标在下）。
 * @param {object} model - filterModel 后的图模型。
 * @param {Map} info - machineInfo() 汇总。
 * @param {{ detail: boolean }} o - 视图开关。
 * @returns {{ groups: object[], nodes: object[], edges: object[] }} 各元素带 label/plain/size|tip/style（边带 eref）。
 */
function displayModel(model, info, { detail }) {
  const groups = []; const nodes = []; const edges = [];

  if (detail) {
    for (const g of model.groups) {
      const mid = g.id.replace(/^machine:/, '');
      const mi = info.get(mid);
      groups.push({
        id: g.id, label: g.label, style: groupStyle(), searchable: true,
        plain: `${g.id} ${g.label}`,
        tip: `${g.label}\nmachine · ${mi?.stateCount ?? '?'} 状态${mi?.spectrum ? ` · ${mi.spectrum}` : ''}`,
      });
    }
    for (const n of model.nodes) {
      const v = nodeView(n);
      nodes.push({ id: n.id, group: n.group, label: v.label, plain: v.plain, size: v.size, tip: v.tip, style: nodeStyle(n) });
    }
    for (const e of model.edges) {
      edges.push({
        id: e.id, source: e.source, target: e.target, label: e.label || '', style: edgeStyle(e.type),
        tip: `${e.type}${e.label ? ` · ${e.label}` : ''}\n${e.source}\n→ ${e.target}`, eref: e,
      });
    }
    return { groups, nodes, edges };
  }

  const nodeById = new Map(model.nodes.map((n) => [n.id, n]));
  const clusters = new Map(); // targetId -> { label, size, tip, style, scenarioIds:Set }
  for (const e of model.edges) {
    if (e.type !== 'route') continue;
    let tid = e.target; let label; let size; let tip; let style;
    const mm = /^state:([^/]+)\//.exec(e.target);
    if (mm) {
      tid = `machine:${mm[1]}`;
      const mi = info.get(mm[1]);
      const title = mi?.name ?? mm[1];
      const sub = `${mi?.stateCount ?? '?'} 状态${mi?.spectrum ? ` · ${mi.spectrum}` : ''}`;
      label = rich(title, sub); size = sizeFor(title, sub, 150); style = machineBoxStyle();
      tip = `${title}\nmachine · ${sub}`;
    } else {
      const sn = nodeById.get(e.target);
      const v = nodeView(sn || { id: e.target, type: 'node', label: e.target });
      label = v.label; size = v.size; tip = v.tip; style = nodeStyle(sn || { type: 'node' });
    }
    if (!clusters.has(tid)) clusters.set(tid, { label, size, tip, style, scenarioIds: new Set() });
    clusters.get(tid).scenarioIds.add(e.source);
  }
  let ci = 0;
  for (const [tid, cl] of clusters) {
    const gid = `cluster:${ci++}`;
    groups.push({ id: gid, label: '', style: clusterStyle(), searchable: false, plain: '', tip: '' });
    nodes.push({ id: tid, group: gid, label: cl.label, plain: `${tid} ${cl.tip}`, size: cl.size, tip: cl.tip, style: cl.style });
    for (const sid of cl.scenarioIds) {
      const sn = nodeById.get(sid);
      const v = nodeView(sn || { id: sid, type: 'scenario', label: sid });
      nodes.push({ id: sid, group: gid, label: v.label, plain: v.plain, size: v.size, tip: v.tip, style: nodeStyle(sn || { type: 'scenario' }) });
      edges.push({
        id: `route:${sid}`, source: sid, target: tid, label: '', style: edgeStyle('route'),
        tip: `route\n${sid}\n→ ${tid}`, eref: { type: 'route', source: sid, target: tid },
      });
    }
  }
  return { groups, nodes, edges };
}

// ── 详情面板 ──

/**
 * @internal
 * 显示/隐藏详情面板：按 cellId 查 cellIndex 生成内容；无内容（聚簇虚框、空选）则隐藏。
 * @param {string|null} id - cellId；null 表示清空选择。
 */
function showPanel(id) {
  const entry = id != null ? cellIndex.get(id) : null;
  const html = entry ? panelHtml(id, entry) : '';
  if (!html) { dom.panel.hidden = true; return; }
  dom.panelBody.innerHTML = html;
  dom.panel.hidden = false;
  dom.panelLocate.onclick = () => fitCells([entry.cell]);
}

/**
 * @internal
 * 键值行拼表（空值行自动剔除）。
 * @param {Array<[string, string]>} rows - [键, 值 HTML] 对（值须已转义或是受控片段）。
 * @returns {string} table HTML。
 */
function kv(rows) {
  return `<table>${rows.filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `<tr><th>${escHtml(k)}</th><td>${v}</td></tr>`).join('')}</table>`;
}
/** @internal 等宽 id 片段（转义）。 */
const mono = (s) => `<span class="mono">${escHtml(s)}</span>`;
/** @internal 代码块片段（转义）。 */
const pre = (s) => `<pre>${escHtml(s)}</pre>`;
/** @internal 徽标条：[[class, 文本], ...]，空文本项剔除。 */
const badges = (list) => list.filter(([, t]) => t).map(([cls, t]) => `<span class="badge ${cls || ''}">${escHtml(t)}</span>`).join('');

/**
 * @internal
 * 详情面板内容：按 cellId 前缀分派（scenario:/state:/machine:/node:/virtual:/terminal:/skip/边），
 * 数据从 DATA.projection 回查（kind/gate/enforce/path/payload/args/branches/origin 等）。
 * 顺带设置面板标题；查不到对应实体返回 ''（调用方隐藏面板）。
 * @param {string} id - cellId。
 * @param {object} entry - cellIndex 条目（含 eref 时为边）。
 * @returns {string} 面板 body HTML（'' = 无内容）。
 */
function panelHtml(id, entry) {
  const p = DATA.projection;
  if (entry.eref) {
    const e = entry.eref;
    dom.panelTitle.textContent = '边';
    return kv([['类型', mono(e.type)], ['条件 when', e.label ? escHtml(e.label) : ''], ['源', mono(e.source)], ['目标', mono(e.target)]]);
  }
  const rest = (prefix) => id.slice(prefix.length);

  if (id.startsWith('scenario:')) {
    const sid = rest('scenario:');
    const s = (p.scenarios ?? []).find((x) => x.id === sid);
    if (!s) return '';
    dom.panelTitle.textContent = '场景';
    return badges([
      s.category ? ['b-cat', s.category] : [],
      s.enabled ? [] : ['b-off', '已禁用'],
    ])
      + kv([['id', mono(sid)], ['名称', escHtml(s.label ?? sid)], ['路由', `${escHtml(s.routeKind)} → ${mono(s.routeTo)}`],
        ['状态', s.enabled ? '启用' : '禁用'], ['来源', escHtml(s.origin ?? '')]]);
  }
  if (id.startsWith('state:')) {
    const mm = /^state:([^/]+)\/(.+)$/.exec(id);
    if (!mm) return '';
    const [, mid, key] = mm;
    const m = (p.machines ?? []).find((x) => x.id === mid);
    const st = m?.states?.[key];
    if (!m || !st) return '';
    const domain = st.isVirtual ? null : (p.nodes ?? []).find((n) => n.id === st.effectiveNode);
    dom.panelTitle.textContent = '状态';
    const exits = [];
    if (st.next !== undefined) exits.push(`next → ${st.next}`);
    for (const b of st.branches ?? []) exits.push(`⑂ ${b.when ?? '?'} → ${b.next ?? '∎ final'}`);
    if (st.final === true || st.isFinal) exits.push('∎ final');
    return badges([
      m.initial === key ? ['b-init', '初态'] : [],
      (st.final === true || st.isFinal) ? ['', '终态'] : [],
      st.isVirtual ? ['b-virt', '虚拟 hop'] : [],
      domain?.gate ? ['b-gate', `gate · ${domain?.enforce ?? 'hard'}`] : [],
    ]) + kv([
      ['机器', escHtml(m.name ?? mid)], ['状态', mono(key)],
      ['指向节点', st.isVirtual ? `${mono(st.effectiveNode ?? key)}（虚拟）` : mono(st.effectiveNode)],
      ['kind', escHtml(domain?.kind ?? (st.isVirtual ? 'virtual' : '?'))],
      ['来源', escHtml(domain?.origin ?? '')],
      ['path', domain?.path ? mono(domain.path) : ''],
      ['responsibility', escHtml(domain?.responsibility ?? '')],
    ]) + (exits.length ? pre(exits.join('\n')) : '')
      + (domain?.payload ? pre(domain.payload) : '')
      + (domain?.args ? pre(JSON.stringify(domain.args, null, 2)) : '');
  }
  if (id.startsWith('machine:')) {
    const mid = rest('machine:');
    const m = (p.machines ?? []).find((x) => x.id === mid);
    if (!m) return '';
    dom.panelTitle.textContent = 'machine';
    const lines = Object.entries(m.states ?? {}).map(([k, st]) => {
      let l = `${k === m.initial ? '▸' : '·'} ${k}`;
      if (st.next !== undefined) l += ` → ${st.next}`;
      else if (st.final === true || st.isFinal) l += ' ∎';
      for (const b of st.branches ?? []) l += `\n    ⑂ ${b.when ?? '?'} → ${b.next ?? '∎'}`;
      return l;
    });
    return kv([['id', mono(mid)], ['名称', escHtml(m.name ?? mid)], ['spectrum', escHtml(m.spectrum ?? '')],
      ['初态', mono(m.initial)], ['状态数', String(Object.keys(m.states ?? {}).length)], ['来源', escHtml(m.origin ?? '')]])
      + pre(lines.join('\n'));
  }
  if (id.startsWith('node:')) {
    const nid = rest('node:');
    const n = (p.nodes ?? []).find((x) => x.id === nid);
    if (!n) return '';
    dom.panelTitle.textContent = '节点';
    return badges([n.gate ? ['b-gate', `gate · ${n.enforce ?? 'hard'}`] : []]) + kv([
      ['id', mono(nid)], ['kind', escHtml(n.kind ?? '?')], ['来源', escHtml(n.origin ?? '')],
      ['path', n.path ? mono(n.path) : ''], ['responsibility', escHtml(n.responsibility ?? '')],
    ]) + (n.payload ? pre(n.payload) : '') + (n.args ? pre(JSON.stringify(n.args, null, 2)) : '');
  }
  if (id.startsWith('virtual:')) {
    const vid = rest('virtual:');
    const v = (p.virtualNodes ?? []).find((x) => x.id === vid);
    dom.panelTitle.textContent = '虚拟节点';
    return kv([['id', mono(vid)], ['说明', 'base 抽象 hop，无 cli.nodes 实体']])
      + (v?.referencedBy?.length ? pre(`被引用：\n${v.referencedBy.join('\n')}`) : '');
  }
  if (id.startsWith('terminal:')) {
    dom.panelTitle.textContent = '终态';
    return kv([['machine', mono(rest('terminal:'))], ['说明', '该 machine 的 final 汇点']]);
  }
  if (id === 'skip') {
    dom.panelTitle.textContent = 'skip';
    return kv([['说明', '路由到 skip 的场景不消费 KB 链']]);
  }
  return '';
}

// ── 图例 ──

/**
 * @internal
 * 按当前调色板重建图例；chip 与节点视觉一致（浅底 + 同色描边，虚线款对应虚拟/禁用）。
 */
function buildLegend() {
  const chip = (c, dash = false) => {
    const col = typeof c === 'string' ? { fill: c, stroke: c } : c;
    return `<span class="chip${dash ? ' dash' : ''}" style="background:${col.fill};border-color:${col.stroke}"></span>`;
  };
  dom.legendBody.innerHTML = [
    [chip(PAL.scenario), '场景'], [chip(PAL.scenarioOff, true), '禁用场景'],
    [chip(PAL.machineBox), 'machine'], [chip(PAL.node), 'prompt 节点'],
    [chip(PAL.script), 'script 节点'], [chip(PAL.virtual, true), '虚拟节点'],
    [chip(PAL.gate), '闸门 gate'], [chip(PAL.terminal), '终态'],
    ['<span class="chip edge"></span>', '分支 / 路由（虚线）'],
  ].map(([c, t]) => `<div class="lg-i">${c}${escHtml(t)}</div>`).join('');
}

// ── 降级列表（maxGraph 不可用）──

/**
 * @internal
 * maxGraph 加载失败时的纯 DOM 降级视图：场景 → 路由表 + 各 machine 的状态清单（等宽、可滚动）。
 * @param {HTMLElement} el - 容器（#graph）。
 * @param {object} projection - 拓扑投影。
 */
function renderFallback(el, projection) {
  const out = ['<div id="fallback">', '<div class="note">maxGraph 未加载，降级列表视图。</div>', '<div class="machine"><b>场景 → 路由</b>'];
  for (const s of projection.scenarios) out.push(`<div class="st">${escHtml(s.label)} → ${escHtml(s.routeTo)} <small>(${escHtml(s.routeKind)}${s.enabled ? '' : ' · 禁用'})</small></div>`);
  out.push('</div>');
  for (const m of projection.machines) {
    out.push(`<div class="machine"><b>${escHtml(m.name || m.id)}</b>`);
    for (const [key, st] of Object.entries(m.states)) {
      const arrow = st.next ? ` → ${escHtml(st.next)}` : (st.branches ? ' ⑂' : (st.final ? ' ∎' : ''));
      out.push(`<div class="st${st.isVirtual ? ' virt' : ''}">${key === m.initial ? '▸ ' : '· '}${escHtml(key)}${arrow}</div>`);
    }
    out.push('</div>');
  }
  out.push('</div>');
  el.style.overflow = 'auto';
  el.innerHTML = out.join('');
}

main();
