#!/usr/bin/env node
/**
 * @file kb-topology-scenarios.mjs — 场景菜单（scenarios）与单场景定位（scenario）
 * @module cli/commands/kb-topology-scenarios
 *
 * scenarios 子命令：遍历 topology.cli.scenarios（过滤短路型），仅输出 id + label（省 token 轻菜单，供 hook 注入）。
 * scenario <id> 子命令：按 id 精确取一个 scenario，吐其编排链；JSON 另给唯一 next_action。
 */

import { resolve, dirname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTopology, resolveTopologyPath, exampleFallbackNote, getRouterId, isKbEnabled, getEnabledScenarios } from '../lib/kb-topology.mjs';
import { findRepoRoot } from '../lib/kb-paths.mjs';
import { resolveChainTemplate } from '../domain/kb-topology-resolve.mjs';
import { wrapTag } from '../lib/kb-format.mjs';
import { traceRecall } from '../lib/kb-trace.mjs';

const KB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * 无运行时拓扑、静默落回 example 模板时向 **stderr** 留一行准确 WARN（保 stdout/JSON 纯净）。
 * 仅在**未显式传 topologyPath**（走回退链解析）时判定：显式路径是调用方/测试的选择，非静默落回。
 * 让「给未接入的仓喂 x-kb 自家场景/知识」这条静默降级变可观测——与注入路径的断链 WARN 同族。
 * @param {{ topologyPath?: string }} opts @param {string} activePath - 当前生效拓扑绝对路径
 * @returns {void}
 */
function emitExampleFallbackWarn(opts, activePath) {
  if (opts.topologyPath) return;
  const note = exampleFallbackNote({ activePath, hostRoot: findRepoRoot(), kbRoot: KB_ROOT });
  if (note) console.error(note);
}

/** 非短路型路由场景过滤：菜单/详情只关心可路由场景，短路型走 L0 短路面另计。
 * 先经 getEnabledScenarios 剔除 per-scenario enable:false 的场景。
 * @param {object} topology @returns {object[]} */
function getRoutedScenarios(topology) {
  return getEnabledScenarios(topology).filter((s) => s.category !== '短路型');
}

/**
 * scenarios 子命令 CLI 入口（场景菜单）。
 *
 * @param {string[]} args
 * @param {{ wantJson?: boolean, topologyPath?: string }} opts
 * @returns {number} 退出码
 */
export function runScenariosCli(args, opts = {}) {
  const format = opts.format ?? (opts.wantJson ? 'json' : 'raw');
  const wantJson = format === 'json';
  const activePath = opts.topologyPath ?? resolveTopologyPath();
  const loaded = loadTopology(activePath);
  if (!loaded.ok || !loaded.data) {
    if (wantJson) {
      console.log(JSON.stringify({ ok: false, errors: loaded.errors }, null, 2));
    } else {
      for (const e of loaded.errors) console.error(`✗ ${e}`);
    }
    return 1;
  }

  // 降级可观测：无运行时拓扑、静默落回 example（外部消费仓）时留 stderr WARN，stdout 菜单不受污染。
  emitExampleFallbackWarn(opts, activePath);

  // 总闸：cli.enable:false 时零场景召回（human 无输出；json 打印空数组）。
  if (!isKbEnabled(loaded.data)) {
    traceRecall(loaded.data, { verb: 'scenarios', disabled: true });
    if (wantJson) console.log(JSON.stringify([], null, 2));
    return 0;
  }

  const scenarios = getRoutedScenarios(loaded.data);
  traceRecall(loaded.data, { verb: 'scenarios', count: scenarios.length, ids: scenarios.map((s) => s.id) });

  if (wantJson) {
    console.log(JSON.stringify(scenarios.map((s) => ({ id: s.id, label: s.label })), null, 2));
    return 0;
  }

  if (format === 'tag') {
    const body = scenarios.map((s) => `${s.id}\t${s.label}`).join('\n');
    console.log(wrapTag({ cmd: 'scenarios', kind: 'menu', body }));
    return 0;
  }
  for (const s of scenarios) {
    console.log(`${s.id}\t${s.label}`);
  }
  return 0;
}

/**
 * scenario <id> 子命令 CLI 入口（单场景定位→吐编排链）。
 *
 * @param {string[]} args
 * @param {{ wantJson?: boolean, topologyPath?: string }} opts
 * @returns {number} 退出码
 */
export function runScenarioCli(args, opts = {}) {
  const format = opts.format ?? (opts.wantJson ? 'json' : 'raw');
  const wantJson = format === 'json';
  const wantPrint = args.includes('--print');
  const activePath = opts.topologyPath ?? resolveTopologyPath();
  const loaded = loadTopology(activePath);
  if (!loaded.ok || !loaded.data) {
    if (wantJson) {
      console.log(JSON.stringify({ ok: false, errors: loaded.errors }, null, 2));
    } else {
      for (const e of loaded.errors) console.error(`✗ ${e}`);
    }
    return 1;
  }

  const topology = loaded.data;

  // 降级可观测：无运行时拓扑、静默落回 example（外部消费仓）时留 stderr WARN，stdout/JSON 不受污染。
  emitExampleFallbackWarn(opts, activePath);

  // 总闸：cli.enable:false 时单场景定位不可用。
  if (!isKbEnabled(topology)) {
    traceRecall(topology, { verb: 'scenario', disabled: true });
    if (wantJson) {
      console.log(JSON.stringify({ ok: false, disabled: true }, null, 2));
    } else {
      console.error('✗ KB 路由已禁用（cli.enable:false）');
    }
    return 1;
  }

  const scenarioId = args.find((a) => !a.startsWith('--'));
  const scenarios = getRoutedScenarios(topology);
  const scenario = scenarios.find((s) => s.id === scenarioId);

  if (!scenario) {
    traceRecall(topology, { verb: 'scenario', id: scenarioId ?? null, matched: false });
    const ids = scenarios.map((s) => s.id);
    if (wantJson) {
      console.log(JSON.stringify({ ok: false, error: `未找到场景: ${scenarioId}`, available_ids: ids }, null, 2));
    } else {
      console.error(`✗ 未找到场景「${scenarioId}」。可用场景: ${ids.join(', ')}`);
    }
    return 1;
  }

  // scenario.chain 字段已在双桶迁移中废除：多跳编排链改由 route_to 指向 cli.flow.machines 的命名链 id，
  // 单跳则 route_to 本身即末跳；resolveChainTemplate 统一展开两态（与 resolve 命令共享同一取链逻辑）。
  const chain = resolveChainTemplate(topology, scenario.route_to);
  const nodes = topology.cli?.nodes ?? {};

  /** 为 chain 中每节点标注 kind 及模式（披露/执行）。 */
  const chainInfo = chain.map((nodeId) => {
    const node = nodes[nodeId] ?? {};
    const kind = node.kind ?? '?';
    const mode = kind === 'script' ? '执行' : '披露';
    return { id: nodeId, kind, mode };
  });

  traceRecall(topology, { verb: 'scenario', id: scenario.id, matched: true, hops: chainInfo.length });

  // next_action 统一在分支外计算：--json 直接吐，raw 人读渲染成「下一步」引导（两路同源）。
  // 消除模型漏 --json 时拿不到下一步、转而猜动词或直接手扫仓库的契约漂移。
  // 形态判据：单跳直达；多跳含 script/gate/branches（hook 节点）只能流式 flow_start；
  // 多跳纯 prompt（无 hook）批量披露 consume_nodes，让消费方当轮读完、不强制起 flow。
  let nextAction;
  if (chainInfo.length === 1) {
    const first = chainInfo[0];
    nextAction = first.kind === 'script'
      ? { type: 'run_node', command: `x-kb run-node ${first.id}` }
      : { type: 'consume_node', node: discloseNode(first.id, nodes[first.id] ?? {}) };
  } else if (isFlowRequired(topology, scenario.route_to, chainInfo, nodes)) {
    nextAction = {
      type: 'flow_start',
      command: `x-kb flow start --chain ${scenario.route_to} --as ${scenario.id} --print`,
    };
  } else {
    nextAction = {
      type: 'consume_nodes',
      nodes: chainInfo.map((c) => discloseNode(c.id, nodes[c.id] ?? {})),
    };
  }

  if (wantJson) {
    console.log(JSON.stringify({
      id: scenario.id,
      label: scenario.label,
      route_to: scenario.route_to,
      chain: chainInfo,
      next_action: nextAction,
    }, null, 2));
    return 0;
  }

  // steer 反向提示块：DRY——tag steer 分支与 raw --print 共用。
  const steerLines = chainInfo
    .map((c, i) => `  ${i + 1}. ${c.id}  [${c.kind} · ${c.mode}]`)
    .join('\n');
  const steerBlock = `**[${getRouterId(loaded.data)}]** 场景「${scenario.id}」编排链如下，请逐跳执行：\n${steerLines}\n请打印以上链节并继续。`;

  if (format === 'tag') {
    if (wantPrint) {
      console.log(wrapTag({ cmd: 'scenario', id: scenario.id, kind: 'steer', body: steerBlock }));
    } else {
      const detail = [
        `场景: ${scenario.id}`,
        `标签: ${scenario.label ?? '—'}`,
        `编排链 (${chainInfo.length} 跳):`,
        ...chainInfo.map((c, i) => `  ${i + 1}. ${c.id}  [${c.kind} · ${c.mode}]`),
      ].join('\n');
      console.log(wrapTag({ cmd: 'scenario', id: scenario.id, kind: 'disclose', body: detail }));
    }
    return 0;
  }

  // 人类可读（raw）
  console.log(`场景: ${scenario.id}`);
  console.log(`标签: ${scenario.label ?? '—'}`);
  console.log(`编排链 (${chainInfo.length} 跳):`);
  for (let i = 0; i < chainInfo.length; i++) {
    const c = chainInfo[i];
    console.log(`  ${i + 1}. ${c.id}  [${c.kind} · ${c.mode}]`);
  }
  // 确定性下一步（与 --json 的 next_action 同源）：漏 --json 也不至于无下一步而漂移。
  console.log(`\n下一步: ${renderNextStep(nextAction)}`);

  if (wantPrint) {
    console.log(`\n${steerBlock}`);
  }

  return 0;
}

/**
 * 把 next_action 渲染成一行人读「下一步」引导——非 json 路径专用，与 --json 的 next_action 同源。
 * 消除模型漏 --json 时拿不到下一步、转而猜动词或直接手扫仓库的漂移。
 * @param {{type:string, command?:string, node?:object}} na
 * @returns {string}
 */
function renderNextStep(na) {
  if (na.type === 'flow_start' || na.type === 'run_node') return `运行 \`${na.command}\``;
  if (na.type === 'consume_nodes') {
    return `批量消费 ${na.nodes.length} 个节点（本轮全部读完）：${na.nodes.map((n) => n.id).join(' → ')}`;
  }
  const n = na.node ?? {};
  if (n.resolved_path) return `消费节点 ${n.id}：读取 ${n.resolved_path}`;
  if (n.payload) return `消费节点 ${n.id}：执行其内联 prompt`;
  return `消费节点 ${n.id}`;
}

/**
 * 披露单节点为确定性载荷：内联 payload / 已解析 path / ref（consume_node 与 consume_nodes 共用）。
 * @param {string} nodeId @param {object} node - topology.cli.nodes[nodeId]
 * @returns {{id:string, kind:string, payload?:string, path?:string, resolved_path?:string, ref?:string}}
 */
function discloseNode(nodeId, node) {
  return {
    id: nodeId,
    kind: node.kind ?? '?',
    ...('payload' in node ? { payload: node.payload } : {}),
    ...('path' in node ? { path: node.path } : {}),
    ...('path' in node ? {
      resolved_path: isAbsolute(node.path) ? node.path : resolve(KB_ROOT, node.path),
    } : {}),
    ...('ref' in node ? { ref: node.ref } : {}),
  };
}

/**
 * flow_required：多跳链是否**只能流式**（不可一次性批量披露）。
 * 判据 = 链含任一 script/gate/enforce:hook 节点（有副作用/闸门/凭据，须按序执行），
 * 或 route_to 指向的 machine 含 branches 状态（运行时 AI 选路，无法预先展开全枝）。
 * 纯 prompt 线性链（无上述）→ false → 可批量 consume_nodes。仅对多跳链调用。
 *
 * @param {object} topology @param {string} routeTo @param {{id:string}[]} chainInfo @param {Record<string,object>} nodes
 * @returns {boolean}
 */
function isFlowRequired(topology, routeTo, chainInfo, nodes) {
  const hasHookNode = chainInfo.some((c) => {
    const n = nodes[c.id] ?? {};
    return n.kind === 'script' || n.gate === true || n.enforce === 'hook';
  });
  if (hasHookNode) return true;
  const machine = (topology.cli?.flow?.machines ?? []).find((m) => m.id === routeTo);
  return machine
    ? Object.values(machine.states ?? {}).some((s) => s && typeof s === 'object' && Array.isArray(s.branches))
    : false;
}
