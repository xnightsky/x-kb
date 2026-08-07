#!/usr/bin/env node
/**
 * @file kb-topology-run-node.mjs — 执行族节点执行器（run-node）
 * @module cli/commands/kb-topology-run-node
 *
 * 取 topology.cli.nodes[id]（须 kind===script），以 shell 跑其 run 命令，捕获
 * stdout/stderr 与退出码。gate:true 且失败时强披露「闸未过，别往下」并以非零码退出。
 */

import { spawnSync } from 'node:child_process';
import { loadTopology } from '../lib/kb-topology.mjs';
import { repoRoot } from '../lib/kb-paths.mjs';
import { traceRecall } from '../lib/kb-trace.mjs';
import { recordGatePass } from '../domain/kb-flow.mjs';

/**
 * run-node 子命令 CLI 入口。
 *
 * @param {string[]} args
 * @param {{ topologyPath?: string, cwd?: string }} opts
 * @returns {number} 退出码
 */
export function runNodeCli(args, opts = {}) {
  const nodeId = args.find((a) => !a.startsWith('--'));
  const onIndex = args.indexOf('--on');
  const instanceName = onIndex >= 0 && args[onIndex + 1] && !args[onIndex + 1].startsWith('--')
    ? args[onIndex + 1]
    : null;
  if (!nodeId) {
    console.error('✗ 用法: x-kb run-node <id>');
    return 1;
  }

  const loaded = loadTopology(opts.topologyPath);
  if (!loaded.ok || !loaded.data) {
    for (const e of loaded.errors) console.error(`✗ ${e}`);
    return 1;
  }

  const topology = loaded.data;
  const nodes = topology.cli?.nodes ?? {};
  const node = nodes[nodeId];

  if (!node) {
    console.error(`✗ 未找到节点: ${nodeId}`);
    return 1;
  }

  if (node.kind !== 'script') {
    console.error(`✗ 节点「${nodeId}」kind 为 ${node.kind}，仅 script 节点可执行`);
    return 1;
  }

  const runCmd = node.run;
  if (!runCmd) {
    console.error(`✗ 节点「${nodeId}」缺少 run 命令`);
    return 1;
  }

  // 执行
  const result = spawnSync(runCmd, [], {
    shell: true,
    cwd: opts.cwd ?? repoRoot,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const passed = result.status === 0;
  traceRecall(topology, { verb: 'run-node', id: nodeId, ok: passed });

  // 输出结果
  if (result.stdout) console.log(result.stdout.replace(/\n$/, ''));
  if (result.stderr) console.error(result.stderr.replace(/\n$/, ''));
  console.log(`退出码: ${result.status}`);
  console.log(passed ? '✓ PASS' : '✗ FAIL');

  // enforce:hook：成功时尝试把通过凭据绑定到指定 flow 实例的当前节点。
  if (node.enforce === 'hook') {
    if (passed && instanceName && recordGatePass(instanceName, nodeId)) {
      console.log(`✓ 已记录 hook gate 通过凭据（instance=${instanceName} node=${nodeId}）`);
    } else if (passed) {
      console.warn('⚠ gate 已通过，但未写入 flow 凭据；enforce:hook 未形成闭环');
    }
    console.log('⚠ 硬闸物理拦截需 hook(PreToolUse)，本命令只做确定性计算与凭据记录');
  }

  // gate:true 且失败 → 强披露
  if (node.gate === true && result.status !== 0) {
    console.error(`闸未过，别往下（node=${nodeId} code=${result.status}）`);
    return 1;
  }

  return passed ? 0 : 1;
}
