/**
 * @file kb-flow.mjs — KB 族动态链路状态机（reducer）。已收编于 x-kb，作为内部库使用；
 *   多实例语义：同一会话可并发多条链（主链 + 再入支链），状态按 `<会话>/<实例名>.json` 两级落盘。
 * @module cli/domain/kb-flow
 *
 * 设计依据：docs/_archive/plan/2026-06-13-kb-flow-dynamic-workflow.md（DF1 脚本返回下一步+打印·AI pump；
 *   DF2 kb-flow=dumb executor·kb-routing=brain；DF3 输出=反向提示·零漂移；DF4 self-perpetuating；DF5 状态落盘可观测）。
 * 不可消除地板：markdown-skill 世界无 runtime，每次 pump 仍需 AI 自己发起；本脚本把 goodwill 压到「pump 一下」的理论最小。
 *
 * 用法: node cli/kb-cli.mjs flow <cmd>
 *   start "<chain>" [--as <名>]       排链播种（链 ≥2 跳，逗号分隔 node 或 node:arg）
 *   start --chain <id> [--as <名>]    从拓扑文件链谱实例化（替代手写链）
 *   next [--on <名>] [--result "<一句话>"] 记当前跳结果→标 done→推进；末跳则完成并清状态
 *   amend [--on <名>] "<new-remaining>" 动态替换 cursor 起的余链（保留已 done）
 *   status [--on <名>]                只读重打印当前链路态
 *   list [--mine]                      列出活跃链路（默认跨会话，▸ 标本会话；--mine 只列本会话）
 *   abort [--on <名>]                 清状态
 *   [--print]                         全命令通用开关：包裹成「反向提示」指令 AI 原样打印 + 续 pump（steer 模式，kb-routing 驱动时带上）；
 *                                     默认不带 → 只吐干净状态块（给人看 / 调试 / 程序读）。
 * 状态文件: <KB_FLOW_DIR 或 tmpdir()/kb-flow>/<会话键>/<实例名>.json —— 两级隔离、不进 repo、超 24h 未动惰性自然淘汰。
 *   会话键 = KB_FLOW_SESSION 或 CLAUDE_CODE_SESSION_ID 或 "default"；测试 seam: KB_FLOW_DIR（基目录）。
 *
 * @behavior 排链播种
 *   Given 多跳链 "kb-recall:L3,kb-websearch:E2,kb-plan"；When start；Then 落状态 cursor=0、首节点 current，返回反向提示含 dispatch 首跳 + 续 pump 指令。
 * @behavior 单跳拒绝
 *   Given 单节点链；When start；Then 非零退出、不落状态（单跳无需 flow，kb-routing 直达即可）。
 * @behavior 流转推进
 *   Given 已 start；When next --result X；Then 当前节点记 X 标 done、游标 +1、新节点 current；末跳则标完成并删状态文件。
 * @behavior 动态修订
 *   Given 链路进行中；When amend 新余链；Then 保留已 done、替换 cursor 起的余节点、新首节点 current。
 * @behavior 多实例隔离
 *   Given 同会话已存在实例 A；When start --as A；Then 报错列出现有实例名并非零退出；When start --as B；Then 独立落盘、互不影响。
 *
 * @example
 *   node cli/kb-cli.mjs flow start "kb-recall:L3,kb-websearch:E2,kb-plan"
 *   node cli/kb-cli.mjs flow next --on main --result "缺外部源"
 */

import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, basename, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTopology } from '../lib/kb-topology.mjs';
import { traceRecall } from '../lib/kb-trace.mjs';
import { instantiateChainFromTopology } from './kb-topology-flow.mjs';

const STATE_TTL_MS = 24 * 60 * 60 * 1000; // 24h 未改动即自然淘汰（OS temp 周期清理为二道保险）
const KB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** 会话键/实例名消毒：非白名单字符全替 _，空串兜底 default。 */
export const sanitize = (s) => String(s ?? '').replace(/[^a-zA-Z0-9_.-]/g, '_') || 'default';

/** 基础目录：调用时读取 env，不在模块加载时固化。 @returns {string} */
const flowDir = () => process.env.KB_FLOW_DIR || resolve(tmpdir(), 'kb-flow');

/** 当前会话键：调用时读取 env，不在模块加载时固化。 @returns {string} */
const sessionKey = () => process.env.KB_FLOW_SESSION || process.env.CLAUDE_CODE_SESSION_ID || 'default';

/** 本会话实例目录。 @returns {string} */
const instanceDir = () => resolve(flowDir(), sanitize(sessionKey()));

/** 指定实例的状态文件路径。 @param {string} name @returns {string} */
const stateFile = (name) => resolve(instanceDir(), `${sanitize(name)}.json`);

/** 指定会话的 sync 标记文件路径；缺省本会话。 @param {string} [session] @returns {string} */
export const syncMarkerPath = (session) => resolve(flowDir(), `${sanitize(session ?? sessionKey())}.sync`);

/**
 * 写 sync 标记（给 hook 的确定性 KB 同步信号）。
 * 整体 try/catch 静默，失败不阻塞主流程。
 * @returns {void}
 */
export function writeSyncMarker() {
  try {
    const p = syncMarkerPath();
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, new Date().toISOString(), 'utf-8');
  } catch { /* best-effort */ }
}

/**
 * 解析链字符串为节点数组。
 * @param {string} str - 逗号分隔，每项 `node` 或 `node:arg`。
 * @returns {{node: string, arg: string|null, status: string, result: string|null}[]}
 */
export function parseChain(str) {
  return String(str || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((spec) => {
      const i = spec.indexOf(':');
      const node = (i < 0 ? spec : spec.slice(0, i)).trim();
      const arg = i < 0 ? null : spec.slice(i + 1).trim() || null;
      return { node, arg, status: 'pending', result: null };
    });
}

const readStateFile = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf-8')) : null);
const writeStateFile = (p, s) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(s, null, 2), 'utf-8'); };
const clearStateFile = (p) => { if (existsSync(p)) rmSync(p); };

/**
 * flow 消费留痕（best-effort）：手写 flow / 无拓扑时 parseTopology 抛 → topology=null →
 * isTraceEnabled(null)=false 纯 no-op。session 覆盖为 flow 桶键（env 缺省时为 'default'，
 * 比 null 更能把 start/next/abort 串到同一桶）。traceRecall 本身全程吞错，绝不回流影响主流程。
 * @param {object} entry
 * @returns {void}
 */
function traceFlow(entry) {
  let topology = null;
  try { topology = parseTopology(); } catch { /* 手写 flow / 拓扑不可用 → trace 关闭态 no-op */ }
  traceRecall(topology, { session: sessionKey(), ...entry });
}

/**
 * 给指定 flow 实例的当前节点记录一次 gate 通过凭据。
 * 仅节点 id 精确匹配时写入，避免把一次成功误授予其它节点或后续节点。
 *
 * @param {string} instanceName - flow 实例名。
 * @param {string} nodeId - 已通过的 gate 节点 id。
 * @returns {boolean} 是否成功写入凭据。
 */
export function recordGatePass(instanceName, nodeId) {
  const file = stateFile(instanceName);
  const state = readStateFile(file);
  const current = state?.chain?.[state.cursor];
  if (!current || current.node !== nodeId) return false;
  current.gatePassed = true;
  current.gatePassedNode = nodeId;
  writeStateFile(file, state);
  return true;
}

/**
 * 跨会话扫描所有活跃实例。
 * @returns {{session:string, name:string, state:object, mine:boolean, mtimeMs:number}[]}
 */
export function listActiveInstances() {
  const root = flowDir();
  const mySession = sanitize(sessionKey());
  const out = [];
  try {
    if (!existsSync(root)) return out;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const session = entry.name;
      const dir = resolve(root, session);
      for (const f of readdirSync(dir)) {
        if (!f.endsWith('.json')) continue;
        const p = resolve(dir, f);
        try {
          const state = readStateFile(p);
          if (state && Array.isArray(state.chain) && state.chain.length) {
            out.push({ session, name: basename(f, '.json'), state, mine: session === mySession, mtimeMs: statSync(p).mtimeMs });
          }
        } catch { /* 跳过坏 JSON */ }
      }
    }
  } catch { /* best-effort */ }
  return out.sort((a, b) => a.session.localeCompare(b.session) || a.name.localeCompare(b.name));
}

/**
 * 本会话实例名列表。
 * @returns {{name:string, path:string}[]}
 */
const myInstances = () => {
  const dir = instanceDir();
  const out = [];
  try {
    if (!existsSync(dir)) return out;
    for (const f of readdirSync(dir)) {
      if (f.endsWith('.json')) out.push({ name: basename(f, '.json'), path: resolve(dir, f) });
    }
  } catch { /* best-effort */ }
  return out.sort((a, b) => a.name.localeCompare(b.name));
};

/**
 * 解析 --on 参数；缺省时按本会话活跃实例数推断。
 * 0 个 → 按各命令原行为处理（调用方需另行报错）。
 * 1 个 → 返回该实例名。
 * ≥2 个 → stderr 列出实例名，返回 null（调用方应 return 1）。
 * @param {string[]} args
 * @param {string} verb - 命令名，用于报错文案。
 * @returns {string|null}
 */
const resolveInstanceName = (args, verb) => {
  const idx = args.indexOf('--on');
  if (idx >= 0) {
    const name = args[idx + 1];
    if (name && !name.startsWith('--')) return name;
    console.error(`[kb-flow] --on 需要实例名`);
    return null;
  }
  const instances = myInstances();
  if (instances.length === 0) return null; // 调用方按原行为处理
  if (instances.length === 1) return instances[0].name;
  console.error(`[kb-flow] ${verb} 需要指定 --on <实例名>：本会话存在 ${instances.length} 个活跃实例：`);
  for (const { name } of instances) console.error(`  - ${name}`);
  return null;
};

/** 惰性自然淘汰：删会话目录/根层旧文件中超 TTL 未改动的条目；绝不删本会话目录内文件与本会话 .sync。 @returns {void} */
function pruneStale() {
  try {
    const root = flowDir();
    const mySession = sanitize(sessionKey());
    if (!existsSync(root)) return;
    const now = Date.now();
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      const p = resolve(root, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === mySession) continue; // 绝不删本会话目录
        try {
          for (const f of readdirSync(p)) {
            if (!f.endsWith('.json')) continue;
            const fp = resolve(p, f);
            try { if (now - statSync(fp).mtimeMs > STATE_TTL_MS) rmSync(fp); } catch { /* ignore */ }
          }
          // 目录空了则顺手删除
          if (readdirSync(p).length === 0) rmSync(p);
        } catch { /* ignore */ }
      } else if (entry.name.endsWith('.json') || entry.name.endsWith('.sync')) {
        // 根层遗留的旧扁平文件按 TTL 淘汰，但绝不删本会话 .sync
        if (entry.name === `${mySession}.sync`) continue;
        try { if (now - statSync(p).mtimeMs > STATE_TTL_MS) rmSync(p); } catch { /* ignore */ }
      }
    }
  } catch { /* best-effort */ }
}

/**
 * 画链路状态框（纯从节点 status/result 渲染，与 cursor 解耦）。
 * @param {{chain: any[]}} state @returns {string}
 */
function box(state) {
  const total = state.chain.length;
  const lines = state.chain.map((n, i) => {
    const label = (n.arg ? `${n.node}:${n.arg}` : n.node).padEnd(16);
    if (n.status === 'done') return `│ ✓ ${label} done${n.result ? `   「${n.result}」` : ''}`;
    if (n.status === 'current') {
      const prev = state.chain[i - 1];
      const reason = prev && prev.result ? ` · 因:${prev.result}` : '';
      return `│ → ${label} DISPATCH  (${i + 1}/${total}${reason})`;
    }
    return `│   ${label} pending`;
  });
  return ['┌─ kb-flow ───────────────────────────', ...lines, '└────────────────────────────────────'].join('\n');
}

/**
 * 从 topology 真相源披露当前节点的确定性动作；任意解析异常都降级为旧式“调起节点”，不破坏手写 flow。
 * @param {string} nodeId
 * @returns {string}
 */
function nodeActionLine(nodeId) {
  try {
    const node = parseTopology().cli?.nodes?.[nodeId];
    if (!node) return `下一步：调起 ${nodeId}`;
    if (node.kind === 'prompt' && typeof node.payload === 'string') {
      return `当前节点指令：${node.payload}`;
    }
    if (node.kind === 'prompt' && typeof node.path === 'string') {
      const path = isAbsolute(node.path) ? node.path : resolve(KB_ROOT, node.path);
      return `当前节点动作：读取并执行 ${path}`;
    }
    if (node.kind === 'script') {
      return `当前节点动作：x-kb run-node ${nodeId}`;
    }
    if (node.kind === 'skill' && typeof node.ref === 'string') {
      return `当前节点动作：调起 skill ${node.ref}`;
    }
  } catch { /* 手写 flow / 拓扑不可用时保留旧式降级 */ }
  return `下一步：调起 ${nodeId}`;
}

/** @param {{chain: any[], cursor: number}} state @param {string} instanceName @param {boolean} [print] steer 模式下续 pump 指令也带 --print @returns {string} 下一步 dispatch（含 self-perpetuating） */
function dispatchLine(state, instanceName, print) {
  const cur = state.chain[state.cursor];
  const flag = print ? ' --print' : '';
  return [
    nodeActionLine(cur.node),
    '取得本跳可观察结果后运行',
    `  x-kb flow next --on ${instanceName} --result "<一句话>"${flag}`,
  ].join('\n');
}

/**
 * 渲染一次流转输出。默认 = 干净状态块（人/程序可读）；带 `--print` 才包裹成
 * **反向提示（instructions-as-data）**——指令 AI 原样打印状态块 + 执行下一步（steer 模式）。
 * @param {string} title @param {{chain: any[], cursor: number}} state @param {string} instanceName @param {{terminal?: boolean, print?: boolean}} [opt]
 * @returns {string}
 */
function render(title, state, instanceName, opt = {}) {
  const body = [`**[kb-flow]** ${title}`, box(state)].join('\n');
  const dispatch = opt.terminal ? '' : dispatchLine(state, instanceName, opt.print);
  if (!opt.print) return opt.terminal ? body : `${body}\n${dispatch}`; // 默认：无反向提示包裹
  if (opt.terminal) {
    return `[kb-flow▸AI] 请将下面 --- 之间的内容原样打印给用户。链路已结束，无需再 pump。\n---\n${body}\n---`;
  }
  return `[kb-flow▸AI] 请在同一回应中先将下面 --- 之间的内容原样打印给用户，随后立即执行「下一步」；不得等待用户确认或结束回应。\n---\n${body}\n---\n${dispatch}`;
}

/**
 * 内部 reducer 主入口：解析参数、执行命令、返回退出码。
 * 库内绝不调用 process.exit，只返回退出码供 x-kb 使用。
 * @param {string[]} args
 * @returns {number}
 */
export function runFlowCli(args) {
  pruneStale(); // 每次调用顺手淘汰旧残留
  const [cmd, ...rest] = args;
  const wantPrint = rest.includes('--print'); // 反向提示（instructions-as-data）显式开关；默认只吐干净块

  if (cmd === 'start') {
    const chainIdx = rest.indexOf('--chain');
    let chainArg;
    if (chainIdx >= 0) {
      const chainId = rest[chainIdx + 1];
      if (!chainId || chainId.startsWith('--')) {
        console.error('[kb-flow] --chain 需要 topology.cli.flow.machines 中的链谱 id');
        return 1;
      }
      try {
        chainArg = instantiateChainFromTopology(parseTopology(), chainId);
      } catch (e) {
        console.error(`[kb-flow] ${/** @type {Error} */ (e).message}`);
        return 1;
      }
    }
    const asIdx = rest.indexOf('--as');
    const instanceName = (asIdx >= 0 && rest[asIdx + 1] && !rest[asIdx + 1].startsWith('--')) ? rest[asIdx + 1] : 'main';
    if (chainIdx < 0) {
      const positional = rest.filter((a, i) => !a.startsWith('--') && (asIdx < 0 || i !== asIdx + 1));
      chainArg = positional[0];
    }
    const file = stateFile(instanceName);
    if (existsSync(file)) {
      console.error(`[kb-flow] 实例 "${instanceName}" 已存在，请换 --as <名> 或先 abort。本会话现有实例：`);
      for (const { name } of myInstances()) console.error(`  - ${name}`);
      return 1;
    }
    const chain = parseChain(chainArg);
    if (chain.length < 2) {
      console.error('[kb-flow] 单跳无需 flow：链至少 2 跳，单源直达请交由路由调度器处理。');
      return 1;
    }
    chain[0].status = 'current';
    const state = { chain, cursor: 0 };
    writeStateFile(file, state);
    traceFlow({ verb: 'flow', action: 'start', instance: instanceName, hops: chain.length });
    console.log(render(`链路启动 · ${chain.length} 跳（实例：${instanceName}）`, state, instanceName, { print: wantPrint }));
    return 0;
  }

  if (cmd === 'next') {
    const name = resolveInstanceName(rest, 'next');
    if (!name) {
      if (!rest.includes('--on') && myInstances().length === 0) console.error('[kb-flow] 无活跃链路：先 start 才能 next。');
      return 1;
    }
    const file = stateFile(name);
    const state = readStateFile(file);
    if (!state) { console.error('[kb-flow] 无活跃链路：先 start 才能 next。'); return 1; }
    const ridx = rest.indexOf('--result');
    const result = ridx >= 0 && rest[ridx + 1] && rest[ridx + 1] !== '--print' ? rest[ridx + 1] : null;
    const cur = state.chain[state.cursor];
    cur.status = 'done';
    cur.result = result;
    state.cursor += 1;
    traceFlow({ verb: 'flow', action: 'next', instance: name, node: cur.node, pos: state.cursor, hops: state.chain.length, completed: state.cursor >= state.chain.length });
    if (state.cursor < state.chain.length) {
      state.chain[state.cursor].status = 'current';
      writeStateFile(file, state);
      console.log(render(`流转 · ${cur.node} 完成（实例：${name}）`, state, name, { print: wantPrint }));
    } else {
      clearStateFile(file);
      console.log(render(`链路完成 · ${state.chain.length}/${state.chain.length} 跳（实例：${name}）`, state, name, { terminal: true, print: wantPrint }));
    }
    return 0;
  }

  if (cmd === 'amend') {
    const name = resolveInstanceName(rest, 'amend');
    if (!name) {
      if (!rest.includes('--on') && myInstances().length === 0) console.error('[kb-flow] 无活跃链路：amend 需先有进行中的链。');
      return 1;
    }
    const file = stateFile(name);
    const state = readStateFile(file);
    if (!state) { console.error('[kb-flow] 无活跃链路：amend 需先有进行中的链。'); return 1; }
    const onIdx = rest.indexOf('--on');
    const positional = rest.filter((a, i) => !a.startsWith('--') && (onIdx < 0 || i !== onIdx + 1));
    const newNodes = parseChain(positional[0]);
    if (newNodes.length < 1) { console.error('[kb-flow] amend 需至少 1 个余节点。'); return 1; }
    newNodes[0].status = 'current';
    state.chain = state.chain.slice(0, state.cursor).concat(newNodes);
    writeStateFile(file, state);
    console.log(render(`链路修订(动态) · 余链替换（实例：${name}）`, state, name, { print: wantPrint }));
    return 0;
  }

  if (cmd === 'status') {
    const name = resolveInstanceName(rest, 'status');
    if (!name) {
      // 本会话无活跃实例时：按原行为打印无活跃链路，return 0
      console.log('**[kb-flow]** 无活跃链路。');
      return 0;
    }
    const file = stateFile(name);
    const state = readStateFile(file);
    if (!state) { console.log('**[kb-flow]** 无活跃链路。'); return 0; }
    console.log(render(`当前链路 · ${state.cursor + 1}/${state.chain.length}（实例：${name}）`, state, name, { print: wantPrint }));
    return 0;
  }

  if (cmd === 'list') {
    const mineOnly = rest.includes('--mine'); // 只列本会话：滤掉他会话/他 repo 噪声（供 pi /kb-status 精准取本会话态）
    let instances = listActiveInstances();
    if (mineOnly) instances = instances.filter((i) => i.mine);
    if (!instances.length) { console.log(mineOnly ? '**[kb-flow]** 本会话无活跃 KB 链路。' : '**[kb-flow]** 当前无活跃 KB 链路。'); return 0; }
    const out = [`**[kb-flow]** ${instances.length} 条活跃 KB 链路（▸ = 本会话）`];
    for (const { session, name, state } of instances) {
      const mark = session === sanitize(sessionKey()) ? '▸' : ' ';
      const cur = state.chain.find((n) => n.status === 'current');
      const curNode = cur ? `${cur.node}${cur.arg ? `(${cur.arg})` : ''}` : '(无 current)';
      out.push('');
      out.push(`${mark} ${session}/${name} · ${state.chain.length} 跳 · 当前节点：${curNode}`);
      out.push(box(state));
    }
    console.log(out.join('\n'));
    return 0;
  }

  if (cmd === 'abort') {
    const name = resolveInstanceName(rest, 'abort');
    if (!name) {
      // 本会话无活跃实例时：按原行为打印无可中止，return 0
      console.log('**[kb-flow]** 无可中止的链路。');
      return 0;
    }
    const file = stateFile(name);
    clearStateFile(file);
    traceFlow({ verb: 'flow', action: 'abort', instance: name });
    console.log(`**[kb-flow]** 实例 "${name}" 链路已中止，状态已清。`);
    return 0;
  }

  console.error(`[kb-flow] 未知命令: ${cmd ?? '(空)'}；可用: start / next / amend / status / list / abort`);
  return 1;
}
