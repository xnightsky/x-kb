#!/usr/bin/env node
/**
 * @file kb-flow.mjs — KB 族动态链路状态机（reducer）。kb-routing 排链播种，本脚本驱动链路流转、
 *   每跳返回「反向提示（instructions-as-data）」指令 AI 原样打印 + 执行下一步，并把状态落 git-ignored 文件（断链可见）。
 * @module skills-def/kb/helper/kb-flow
 *
 * 设计依据：docs/plans/2026-06-13-kb-flow-dynamic-workflow.md（DF1 脚本返回下一步+打印·AI pump；
 *   DF2 kb-flow=dumb executor·kb-routing=brain；DF3 输出=反向提示·零漂移；DF4 self-perpetuating；DF5 状态落盘可观测）。
 * 不可消除地板：markdown-skill 世界无 runtime，每次 pump 仍需 AI 自己发起；本脚本把 goodwill 压到「pump 一下」的理论最小。
 *
 * 用法: node skills-def/kb/helper/kb-flow.mjs <cmd>
 *   start "<chain>"          排链播种（链 ≥2 跳，逗号分隔 node 或 node:arg）
 *   start --chain <id>       从 topology.yaml 链谱实例化（替代手写链）
 *   next [--result "<一句话>"] 记当前跳结果→标 done→推进；末跳则完成并清状态
 *   amend "<new-remaining>"   动态替换 cursor 起的余链（保留已 done）
 *   status                    只读重打印当前链路态
 *   list                      列出所有活跃链路（几条 + 各自当前停在哪个节点；▸ 标本会话）
 *   abort                     清状态
 *   [--print]                 全命令通用开关：包裹成「反向提示」指令 AI 原样打印 + 续 pump（steer 模式，kb-routing 驱动时带上）；
 *                             默认不带 → 只吐干净状态块（给人看 / 调试 / 程序读）。
 * 状态文件: <os.tmpdir>/kb-flow/<会话键>.json —— 按会话隔离(multi-state)、不进 repo、超 24h 未动惰性自然淘汰。
 *   会话键 = CLAUDE_CODE_SESSION_ID（非 CC 宿主回退 default）；测试 seam: KB_FLOW_STATE(单文件) / KB_FLOW_DIR(基目录)。
 *
 * @behavior 排链播种
 *   Given 多跳链 "recall:L3,websearch:E2,plan"；When start；Then 落状态 cursor=0、首节点 current，返回反向提示含 dispatch 首跳 + 续 pump 指令。
 * @behavior 单跳拒绝
 *   Given 单节点链；When start；Then 非零退出、不落状态（单跳无需 flow，kb-routing 直达即可）。
 * @behavior 流转推进
 *   Given 已 start；When next --result X；Then 当前节点记 X 标 done、游标 +1、新节点 current；末跳则标完成并删状态文件。
 * @behavior 动态修订
 *   Given 链路进行中；When amend 新余链；Then 保留已 done、替换 cursor 起的余节点、新首节点 current。
 *
 * @example
 *   node skills-def/kb/helper/kb-flow.mjs start "recall:L3,websearch:E2,plan"
 *   node skills-def/kb/helper/kb-flow.mjs next --result "缺外部源"
 */

/*
 * ─────────────────────────────────────────────────────────────────────────────
 *  端到端范例：AI 是怎么把 kb-flow「写进」一次多跳任务的
 *  三方循环 → ① AI 调脚本   ② 脚本吐「反向提示」(打印什么+下一跳全由脚本 author)
 *            ③ AI 原样 relay + 干业务 + 再 pump 一下
 * ─────────────────────────────────────────────────────────────────────────────
 *  场景：用户「评估浏览器模块现状，查业界同类做法，再把方案落成计划」
 *        → kb-routing 判定三跳链 recall→websearch→plan，交 kb-flow 驱动。
 *
 *  ① AI 执行（kb-routing 排链后只发这一句；steer 模式带 --print）：
 *       $ node skills-def/kb/helper/kb-flow.mjs start "recall:L3,websearch:E2,plan" --print
 *       （不带 --print 时只吐下面 --- 之间那个干净块，没有 [kb-flow▸AI] 包裹——给人看/调试用。）
 *
 *  ② 脚本 stdout（带 --print，整段都是脚本写的，AI 一个字不编）：
 *       [kb-flow▸AI] 请将下面 --- 之间的内容原样打印给用户，然后执行「下一步」。
 *       ---
 *       **[kb-flow]** 链路启动 · 3 跳
 *       ┌─ kb-flow ───
 *       │ → recall:L3      DISPATCH  (1/3)
 *       │   websearch:E2   pending
 *       │   plan           pending
 *       └───
 *       ---
 *       下一步：调起 kb-recall(L3)；出结论后运行  kb-flow next --result "<一句话>"
 *
 *  ③ AI 只做三件事：把 --- 间内容原样打印给用户 → 调起 kb-recall 干活 → 回来 pump。
 *       kb-recall 得出「现状缺外部对照」→（steer 模式续 pump 也带 --print，脚本会把它写进"下一步"那行）
 *       $ node ... kb-flow next --result "缺外部对照" --print
 *
 *  ↻ 脚本再吐下一跳（recall 标 done、websearch 变 current，并把上一跳结果显示为「因:」）：
 *       │ ✓ recall:L3      done  「缺外部对照」
 *       │ → websearch:E2   DISPATCH  (2/3 · 因:缺外部对照)
 *       …AI 再 relay + 调起 kb-websearch + pump，如此往复直到 plan。
 *
 *  ⤳ 动态改道：若 websearch 中途发现要深读某仓库，AI 不直接 next 而是改余链——
 *       $ node ... kb-flow amend "deepwiki:E2,plan"     # 下一个 current 变 deepwiki
 *
 *  ⊠ 末跳：最后一个 next 打印「链路完成」、清状态、不再带「继续 pump」指令。
 *
 *  为什么这样就治了「只点第一跳」：链路状态/下一跳/打印词全在脚本，不在 AI 记忆里，
 *  AI 的活被压到「relay + pump 一下」的最小面。诚实的地板：AI 若根本不调 next，
 *  链路仍会停（markdown-skill 世界没有外部 runtime 替它跑）——见 spec「不可消除地板」。
 */

import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { parseTopology } from './kb-topology.mjs';
import { instantiateChainFromTopology } from './kb-topology-flow.mjs';

// 状态落 OS 临时目录、按会话隔离（multi-state）、TTL 自然淘汰——不进 repo（运行态不是源，且并发会话不能撞同一文件）。
// 会话键优先 CLAUDE_CODE_SESSION_ID（harness 提供、跨 Bash 子进程继承）；非 CC 宿主回退 default（仍落 temp、仍被 TTL 淘汰）。
// 覆盖 seam：KB_FLOW_STATE=完整路径（测试/手动指定单文件）；KB_FLOW_DIR=基目录（测试隔离）。
const FLOW_DIR = process.env.KB_FLOW_DIR || resolve(tmpdir(), 'kb-flow');
const SESSION_KEY = process.env.KB_FLOW_SESSION || process.env.CLAUDE_CODE_SESSION_ID || 'default';
const stateFile = process.env.KB_FLOW_STATE || resolve(FLOW_DIR, `${SESSION_KEY}.json`);
const STATE_TTL_MS = 24 * 60 * 60 * 1000; // 24h 未改动即自然淘汰（OS temp 周期清理为二道保险）

/** node 名 → KB 成员 skill 名映射；未知 node 回退 `kb-<node>`（链由 kb-routing 作者控制，不硬失败）。 */
const SKILL_MAP = {
  recall: 'kb-recall', websearch: 'kb-websearch', plan: 'kb-plan',
  deepwiki: 'kb-ext-deepwiki', context7: 'kb-ext-context7', notion: 'kb-ext-notion',
  curate: 'kb-curate', doctor: 'kb-doctor', routing: 'kb-routing',
};
/** @param {string} node @returns {string} 对应 skill 名 */
const skillName = (node) => SKILL_MAP[node] || `kb-${node}`;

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

const readState = () => (existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf-8')) : null);
const writeState = (s) => { mkdirSync(dirname(stateFile), { recursive: true }); writeFileSync(stateFile, JSON.stringify(s, null, 2)); };
const clearState = () => { if (existsSync(stateFile)) rmSync(stateFile); };

/** 惰性自然淘汰：删 state 目录下超 TTL 未改动的 *.json（best-effort，不阻断主流程）。 @returns {void} */
function pruneStale() {
  try {
    const dir = dirname(stateFile);
    if (!existsSync(dir)) return;
    const now = Date.now();
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.json') || resolve(dir, f) === stateFile) continue;
      const p = resolve(dir, f);
      try { if (now - statSync(p).mtimeMs > STATE_TTL_MS) rmSync(p); } catch { /* best-effort */ }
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

/** @param {{chain: any[], cursor: number}} state @param {boolean} [print] steer 模式下续 pump 指令也带 --print @returns {string} 下一步 dispatch（含 self-perpetuating） */
function dispatchLine(state, print) {
  const cur = state.chain[state.cursor];
  const arg = cur.arg ? `(${cur.arg})` : '';
  const flag = print ? ' --print' : '';
  return [
    `下一步：调起 ${skillName(cur.node)}${arg}；出结论后运行`,
    `  node skills-def/kb/helper/kb-flow.mjs next --result "<一句话>"${flag}`,
  ].join('\n');
}

/**
 * 渲染一次流转输出。默认 = 干净状态块（人/程序可读）；带 `--print` 才包裹成
 * **反向提示（instructions-as-data）**——指令 AI 原样打印状态块 + 执行下一步（steer 模式）。
 * @param {string} title @param {{chain: any[], cursor: number}} state @param {{terminal?: boolean, print?: boolean}} [opt]
 * @returns {string}
 */
function render(title, state, opt = {}) {
  const body = [`**[kb-flow]** ${title}`, box(state)].join('\n');
  const dispatch = opt.terminal ? '' : dispatchLine(state, opt.print);
  if (!opt.print) return opt.terminal ? body : `${body}\n${dispatch}`; // 默认：无反向提示包裹
  if (opt.terminal) {
    return `[kb-flow▸AI] 请将下面 --- 之间的内容原样打印给用户。链路已结束，无需再 pump。\n---\n${body}\n---`;
  }
  return `[kb-flow▸AI] 请将下面 --- 之间的内容原样打印给用户，然后执行「下一步」。\n---\n${body}\n---\n${dispatch}`;
}

/** @param {string} msg @returns {never} 错误退出 */
const die = (msg) => { console.error(`[kb-flow] ${msg}`); process.exit(1); };

// --- CLI ---
const [cmd, ...rest] = process.argv.slice(2);
const wantPrint = rest.includes('--print'); // 反向提示（instructions-as-data）显式开关；默认只吐干净块
pruneStale(); // 每次调用顺手淘汰旧会话残留

if (cmd === 'start') {
  const chainIdx = rest.indexOf('--chain');
  /** @type {string|undefined} */
  let chainArg;
  if (chainIdx >= 0) {
    const chainId = rest[chainIdx + 1];
    if (!chainId || chainId.startsWith('--')) die('--chain 需要 topology.chains 中的链谱 id');
    try {
      chainArg = instantiateChainFromTopology(parseTopology(), chainId);
    } catch (e) {
      die(/** @type {Error} */ (e).message);
    }
  } else {
    chainArg = rest.find((a) => !a.startsWith('--'));
  }
  const chain = parseChain(chainArg);
  if (chain.length < 2) die('单跳无需 flow：链至少 2 跳，单源直达请由 kb-routing 处理。');
  chain[0].status = 'current';
  const state = { chain, cursor: 0 };
  writeState(state);
  console.log(render(`链路启动 · ${chain.length} 跳`, state, { print: wantPrint }));
  process.exit(0);
}

if (cmd === 'next') {
  const state = readState();
  if (!state) die('无活跃链路：先 start 才能 next。');
  const ridx = rest.indexOf('--result');
  const result = ridx >= 0 && rest[ridx + 1] && rest[ridx + 1] !== '--print' ? rest[ridx + 1] : null;
  const cur = state.chain[state.cursor];
  cur.status = 'done';
  cur.result = result;
  state.cursor += 1;
  if (state.cursor < state.chain.length) {
    state.chain[state.cursor].status = 'current';
    writeState(state);
    console.log(render(`流转 · ${cur.node} 完成`, state, { print: wantPrint }));
  } else {
    clearState();
    console.log(render(`链路完成 · ${state.chain.length}/${state.chain.length} 跳`, state, { terminal: true, print: wantPrint }));
  }
  process.exit(0);
}

if (cmd === 'amend') {
  const state = readState();
  if (!state) die('无活跃链路：amend 需先有进行中的链。');
  const newNodes = parseChain(rest[0]);
  if (newNodes.length < 1) die('amend 需至少 1 个余节点。');
  newNodes[0].status = 'current';
  state.chain = state.chain.slice(0, state.cursor).concat(newNodes);
  writeState(state);
  console.log(render('链路修订(动态) · 余链替换', state, { print: wantPrint }));
  process.exit(0);
}

if (cmd === 'status') {
  const state = readState();
  if (!state) { console.log('**[kb-flow]** 无活跃链路。'); process.exit(0); }
  console.log(render(`当前链路 · ${state.cursor + 1}/${state.chain.length}`, state, { print: wantPrint }));
  process.exit(0);
}

if (cmd === 'list') {
  // 跨会话只读盘点：完成的链会自删状态文件，故目录里残留的 *.json 皆为「进行中」的活跃链。
  const dir = dirname(stateFile);
  const chains = [];
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      const p = resolve(dir, f);
      try {
        const state = JSON.parse(readFileSync(p, 'utf-8'));
        if (state && Array.isArray(state.chain) && state.chain.length) chains.push({ p, state });
      } catch { /* 跳过坏/非链状态文件 */ }
    }
  }
  if (!chains.length) { console.log('**[kb-flow]** 当前无活跃 KB 链路。'); process.exit(0); }
  const mineExists = chains.some(({ p }) => p === stateFile);
  const out = [`**[kb-flow]** ${chains.length} 条活跃 KB 链路${mineExists ? '（▸ = 本会话）' : ''}`];
  for (const { p, state } of chains) {
    const mark = p === stateFile ? '▸' : ' ';
    const cur = state.chain.find((n) => n.status === 'current');
    const curNode = cur ? `${skillName(cur.node)}${cur.arg ? `(${cur.arg})` : ''}` : '(无 current)';
    out.push('');
    out.push(`${mark} ${state.chain.length} 跳 · 当前节点：${curNode}`);
    out.push(box(state));
  }
  console.log(out.join('\n'));
  process.exit(0);
}

if (cmd === 'abort') {
  clearState();
  console.log('**[kb-flow]** 链路已中止，状态已清。');
  process.exit(0);
}

die(`未知命令: ${cmd ?? '(空)'}；可用: start / next / amend / status / list / abort`);
