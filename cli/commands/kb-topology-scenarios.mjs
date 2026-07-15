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
import { loadTopology, getRouterId, isKbEnabled, getEnabledScenarios } from '../lib/kb-topology.mjs';
import { resolveChainTemplate } from '../domain/kb-topology-resolve.mjs';
import { wrapTag } from '../lib/kb-format.mjs';
import { traceRecall } from '../lib/kb-trace.mjs';

const KB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** 非短路型（13 路由场景）过滤：菜单/详情只关心可路由场景，短路型走 L0 短路面另计。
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
  const loaded = loadTopology(opts.topologyPath);
  if (!loaded.ok || !loaded.data) {
    if (wantJson) {
      console.log(JSON.stringify({ ok: false, errors: loaded.errors }, null, 2));
    } else {
      for (const e of loaded.errors) console.error(`✗ ${e}`);
    }
    return 1;
  }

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
  const loaded = loadTopology(opts.topologyPath);
  if (!loaded.ok || !loaded.data) {
    if (wantJson) {
      console.log(JSON.stringify({ ok: false, errors: loaded.errors }, null, 2));
    } else {
      for (const e of loaded.errors) console.error(`✗ ${e}`);
    }
    return 1;
  }

  const topology = loaded.data;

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
  const first = chainInfo[0];
  const firstNode = nodes[first.id] ?? {};
  let nextAction;
  if (chainInfo.length >= 2) {
    nextAction = {
      type: 'flow_start',
      command: `x-kb flow start --chain ${scenario.route_to} --as ${scenario.id} --print`,
    };
  } else if (first.kind === 'script') {
    nextAction = { type: 'run_node', command: `x-kb run-node ${first.id}` };
  } else {
    nextAction = {
      type: 'consume_node',
      node: {
        id: first.id,
        kind: first.kind,
        ...('payload' in firstNode ? { payload: firstNode.payload } : {}),
        ...('path' in firstNode ? { path: firstNode.path } : {}),
        ...('path' in firstNode ? {
          resolved_path: isAbsolute(firstNode.path) ? firstNode.path : resolve(KB_ROOT, firstNode.path),
        } : {}),
        ...('ref' in firstNode ? { ref: firstNode.ref } : {}),
      },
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
  const n = na.node ?? {};
  if (n.resolved_path) return `消费节点 ${n.id}：读取 ${n.resolved_path}`;
  if (n.payload) return `消费节点 ${n.id}：执行其内联 prompt`;
  return `消费节点 ${n.id}`;
}
