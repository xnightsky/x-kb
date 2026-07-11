#!/usr/bin/env node
/**
 * @file kb-topology-scenarios.mjs — 场景菜单（scenarios）与单场景定位（scenario）
 * @module cli/commands/kb-topology-scenarios
 *
 * scenarios 子命令：遍历 topology.scenarios，仅输出 id + signal（省 token 轻菜单，供 hook 注入）。
 * scenario <id> 子命令：按 id 精确取一个 scenario，吐其编排链（node 序列，每种 kind 标注披露/执行）。
 */

import { loadTopology, getRouterId } from '../lib/kb-topology.mjs';

/**
 * scenarios 子命令 CLI 入口（场景菜单）。
 *
 * @param {string[]} args
 * @param {{ wantJson?: boolean, topologyPath?: string }} opts
 * @returns {number} 退出码
 */
export function runScenariosCli(args, opts = {}) {
  const wantJson = opts.wantJson ?? false;
  const loaded = loadTopology(opts.topologyPath);
  if (!loaded.ok || !loaded.data) {
    if (wantJson) {
      console.log(JSON.stringify({ ok: false, errors: loaded.errors }, null, 2));
    } else {
      for (const e of loaded.errors) console.error(`✗ ${e}`);
    }
    return 1;
  }

  const scenarios = loaded.data.scenarios ?? [];

  if (wantJson) {
    console.log(JSON.stringify(scenarios.map((s) => ({ id: s.id, signal: s.signal })), null, 2));
    return 0;
  }

  for (const s of scenarios) {
    console.log(`${s.id}\t${s.signal}`);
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
  const wantJson = opts.wantJson ?? false;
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
  const scenarioId = args.find((a) => !a.startsWith('--'));
  const scenarios = topology.scenarios ?? [];
  const scenario = scenarios.find((s) => s.id === scenarioId);

  if (!scenario) {
    const ids = scenarios.map((s) => s.id);
    if (wantJson) {
      console.log(JSON.stringify({ ok: false, error: `未找到场景: ${scenarioId}`, available_ids: ids }, null, 2));
    } else {
      console.error(`✗ 未找到场景「${scenarioId}」。可用场景: ${ids.join(', ')}`);
    }
    return 1;
  }

  const chain = scenario.chain ?? [];
  const nodes = topology.nodes ?? {};

  /** 为 chain 中每节点标注 kind 及模式（披露/执行）。 */
  const chainInfo = chain.map((nodeId) => {
    const node = nodes[nodeId] ?? {};
    const kind = node.kind ?? '?';
    const mode = kind === 'script' ? '执行' : '披露';
    return { id: nodeId, kind, mode };
  });

  if (wantJson) {
    console.log(JSON.stringify({
      id: scenario.id,
      label: scenario.label,
      signal: scenario.signal,
      chain: chainInfo,
    }, null, 2));
    return 0;
  }

  // 人类可读
  console.log(`场景: ${scenario.id}`);
  console.log(`标签: ${scenario.label ?? '—'}`);
  console.log(`信号: ${scenario.signal}`);
  console.log(`编排链 (${chainInfo.length} 跳):`);
  for (let i = 0; i < chainInfo.length; i++) {
    const c = chainInfo[i];
    console.log(`  ${i + 1}. ${c.id}  [${c.kind} · ${c.mode}]`);
  }

  if (wantPrint) {
    // steer 模式：包裹成反向提示
    const lines = chainInfo.map((c, i) =>
      `  ${i + 1}. ${c.id}  [${c.kind} · ${c.mode}]`
    ).join('\n');
    console.log(`\n**[${getRouterId(loaded.data)}]** 场景「${scenario.id}」编排链如下，请逐跳执行：\n${lines}\n请打印以上链节并继续。`);
  }

  return 0;
}
