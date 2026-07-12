#!/usr/bin/env node
/**
 * @file kb-topology-resolve.mjs — 场景特征确定性匹配（规则快路径，无 LLM）
 * @module cli/domain/kb-topology-resolve
 */

import { loadTopology, getRouterId } from '../lib/kb-topology.mjs';

const BLANK_MESSAGE = '留白：交 AI 判断';

/**
 * 文本是否命中信号词（英文大小写不敏感，中文原样）。
 *
 * @param {string} text
 * @param {string} signal
 * @returns {boolean}
 */
export function signalMatches(text, signal) {
  if (!text || !signal) return false;
  if (/^[a-zA-Z0-9_-]+$/.test(signal)) {
    return text.toLowerCase().includes(signal.toLowerCase());
  }
  return text.includes(signal);
}

/**
 * 在 scenarios 中找首个命中（按 scenarios 数组顺序，先声明者优先）。
 *
 * @param {string} text
 * @param {object[]} scenarios
 * @returns {{ scenario: object, matched_signal: string } | null}
 */
export function matchScenarioBySignals(text, scenarios) {
  for (const s of scenarios) {
    for (const sig of s.signals ?? []) {
      if (signalMatches(text, sig)) return { scenario: s, matched_signal: sig };
    }
  }
  return null;
}

/**
 * L0 短路判据匹配（优先于场景）。
 *
 * @param {string} text
 * @param {object[]} l0Rules
 * @returns {{ rule: object, matched_signal: string } | null}
 */
export function matchL0ShortCircuit(text, l0Rules) {
  for (const rule of l0Rules) {
    for (const sig of rule.signals ?? []) {
      if (signalMatches(text, sig)) return { rule, matched_signal: sig };
    }
  }
  return null;
}

/**
 * 构建宣告行建议。
 *
 * @param {object} scenario
 * @param {string} matchedSignal
 * @param {string|null} depth
 * @param {string} routerId
 * @returns {string}
 */
export function buildScenarioAnnouncement(scenario, matchedSignal, depth, routerId) {
  const route = scenario.route_to;
  const parts = [route];
  if (scenario.sub_mode) parts.push(scenario.sub_mode);
  if (depth) parts.push(depth);
  const target = parts.length === 1 ? parts[0] : `${parts[0]}(${parts.slice(1).join('·')})`;
  return `**[${routerId}]** 信号「${matchedSignal}」→ ${target}`;
}

/**
 * 三态展开 route_to → chain_template：命中命名链 id 则展开其 hops；否则回退为单跳 `[routeTo]`。
 *
 * @param {object} topology
 * @param {string} routeTo
 * @returns {string[]}
 */
export function resolveChainTemplate(topology, routeTo) {
  const chain = (topology.cli?.flow?.chains ?? []).find((item) => item.id === routeTo);
  return chain ? [...chain.hops] : [routeTo];
}

/**
 * 确定性 resolve（规则级联：L0 → 会话标记 → 场景信号词）。
 *
 * 单子模式路由时 `chain_template` 仅含 `route_to`；多跳链由 kb-routing 排链或
 * `flow --chain` 另行实例化（不在此函数内展开 sub_mode）。
 *
 * depth 回退优先级：`input.depth` → `scenario.default_depth` → `'L1'`。
 *
 * 短路与普通场景均只读 `topology.cli.scenarios`：短路型（`category:'短路型'`）判据优先，
 * 普通信号词匹配须过滤掉短路型（避免短路项被当作普通场景重复命中）。
 *
 * @param {object} topology
 * @param {{ text?: string, depth?: string, sessionRecallDone?: boolean }} input
 * @returns {object}
 */
export function resolveRouting(topology, input = {}) {
  const text = String(input.text ?? '').trim();
  const inputDepth = input.depth ?? null;
  const routerId = getRouterId(topology);
  const scenarios = topology.cli?.scenarios ?? [];
  const shortCircuits = scenarios.filter((s) => s.category === '短路型');
  const normalScenarios = scenarios.filter((s) => s.category !== '短路型');

  if (!text && !input.sessionRecallDone) {
    return { match: false, blank: true, message: BLANK_MESSAGE };
  }

  if (text) {
    const l0 = matchL0ShortCircuit(text, shortCircuits);
    if (l0) {
      return {
        match: true,
        kind: 'l0',
        l0_id: l0.rule.id,
        skip_kb: true,
        matched_signal: l0.matched_signal,
        announcement: `**[${routerId}]** L0 短路 · ${l0.rule.label} → 不走 KB`,
      };
    }
  }

  if (input.sessionRecallDone && text) {
    const dup = shortCircuits.find((r) => r.id === 'duplicate_recall');
    if (dup) {
      return {
        match: true,
        kind: 'l0',
        l0_id: 'duplicate_recall',
        skip_kb: true,
        matched_signal: 'session-recall-done',
        announcement: `**[${routerId}]** L0 短路 · ${dup.label} → 不走 KB`,
      };
    }
  }

  if (!text) {
    return { match: false, blank: true, message: BLANK_MESSAGE };
  }

  const hit = matchScenarioBySignals(text, normalScenarios);
  if (!hit) {
    return { match: false, blank: true, message: BLANK_MESSAGE };
  }

  const { scenario, matched_signal } = hit;
  const depth = inputDepth ?? scenario.default_depth ?? 'L1';
  const chainTemplate = resolveChainTemplate(topology, scenario.route_to);

  return {
    match: true,
    kind: 'scenario',
    scenario_id: scenario.id,
    route_to: scenario.route_to,
    sub_mode: scenario.sub_mode ?? null,
    default_depth: depth,
    chain_template: chainTemplate,
    matched_signal,
    announcement: buildScenarioAnnouncement(scenario, matched_signal, depth, routerId),
  };
}

/**
 * resolve 子命令 CLI 入口。
 *
 * @param {string[]} args
 * @param {{ wantJson?: boolean, topologyPath?: string }} opts
 * @returns {number} exit code
 */
export function runResolveCli(args, opts = {}) {
  const wantJson = opts.wantJson ?? false;
  const textIdx = args.indexOf('--text');
  const depthIdx = args.indexOf('--depth');
  const text = textIdx >= 0 ? args[textIdx + 1] : args.find((a) => !a.startsWith('--'));
  const depth = depthIdx >= 0 ? args[depthIdx + 1] : undefined;
  const sessionRecallDone = args.includes('--session-recall-done');

  // depth 回退优先级：--depth → scenario.default_depth → 内置 L1
  const policyDepth = depth;

  const loaded = loadTopology(opts.topologyPath);
  if (!loaded.ok || !loaded.data) {
    if (wantJson) console.log(JSON.stringify({ ok: false, errors: loaded.errors }, null, 2));
    else for (const e of loaded.errors) console.error(`✗ ${e}`);
    return 1;
  }

  const result = resolveRouting(loaded.data, {
    text: text ?? '',
    depth: policyDepth,
    sessionRecallDone,
  });

  if (wantJson) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.blank) {
    console.log(result.message);
  } else {
    console.log(result.announcement);
    if (result.chain_template?.length) {
      console.log(`链路模板: ${result.chain_template.join(' → ')}`);
    }
  }
  return 0;
}

/** 13 场景 fixture：每场景取「不被先声明场景抢走」的信号词——scenarios 顺序即优先级，
 * 文案含先声明场景的信号词即误路由（如「哪个方案好」含 tech-selection 的「方案」、
 * 「阶段完成总结」含 write-plan 的「阶段」，2026-07-04 假绿修复时实测坐实）。 */
export const SCENARIO_RESOLVE_FIXTURES = [
  { scenario_id: 'implement-feature', text: 'implement new api' },
  { scenario_id: 'tech-selection', text: '用什么框架' },
  { scenario_id: 'write-plan', text: '拆分任务步骤' },
  { scenario_id: 'fix-bug', text: 'fix crash on startup' },
  { scenario_id: 'root-cause', text: '根因是什么' },
  { scenario_id: 'risk-assessment', text: '会不会破坏现有功能' },
  { scenario_id: 'solution-comparison', text: 'trade-off' },
  { scenario_id: 'stage-summary', text: '总结' },
  { scenario_id: 'retrospective', text: '复盘这次迭代' },
  { scenario_id: 'boundary-sense', text: '进入新目录 packages' },
  { scenario_id: 'confidence-check', text: '可能不对' },
  { scenario_id: 'roadmap', text: '先做什么' },
  { scenario_id: 'curate-maintenance', text: '文档烂了要清理' },
];
