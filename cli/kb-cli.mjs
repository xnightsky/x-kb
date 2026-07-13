#!/usr/bin/env node
/**
 * @file kb-cli.mjs — 拓扑 CLI 统一入口（validate / render / flow / chains）
 * @module cli/kb-cli
 *
 * 选型说明：kb-flow 已收编为内部 reducer 库，flow 子命令直接 import 调用；
 * kb-resolve.mjs 保留给默认路径别名解析。本 CLI 聚合拓扑动词，并统一写 sync 标记给 hook。
 *
 * 用法:
 *   node cli/kb-cli.mjs validate [--json]
 *   node cli/kb-cli.mjs render [--stdout]
 *   node cli/kb-cli.mjs flow <start|next|...> [...]  （直接驱动 kb-flow 多实例状态机）
 *   node cli/kb-cli.mjs chains [--status] [--json]  （路由目录与活跃实例态）
 *   node cli/kb-cli.mjs scenarios [--json]                        （场景菜单，仅 id+signal 省 token）
 *   node cli/kb-cli.mjs scenario <id> [--json] [--print]          （单场景定位→吐编排链）
 *   node cli/kb-cli.mjs run-node <id>                              （执行族节点执行器）
 *   node cli/kb-cli.mjs attention [--status] [--json]                  （hook 载荷决策入口）
 */

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
// runValidateCli/runChainsCli 等子命令内部使用 loadTopology() 默认回退策略，不再传 topologyPath
import { runFlowCli, writeSyncMarker } from './domain/kb-flow.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');

const [cmd, ...rest] = process.argv.slice(2);
const wantJson = rest.includes('--json');
const filteredRest = rest.filter((a) => a !== '--json');

if (!cmd || cmd === '--help' || cmd === '-h') {
  console.log(`用法: x-kb <validate|render|flow|chains|chain|scenarios|scenario|run-node|enable|disable> [options]

  validate   拓扑 schema + 结构约束（无环/跳数/成员/闸门）
  render     .kb-topology.yaml → Mermaid 生成物（默认写 topology.render.output_dir 指定目录）
  flow       链路状态机（多实例：--as/--on）
  chains     路由目录（链谱/成员/L0/活跃实例；--status 只吐实例态）
  chain      配置链谱模板（add/edit/rm；写 .kb-topology.yaml → 自动 validate → 自动 render）
  node       配置节点模板（add/edit/rm；写 .kb-topology.yaml → 自动 validate → 自动 render）
  scenarios  场景菜单（仅 id+label，省 token；供 hook 注入）
  scenario   按 id 精确取一个场景，吐编排链（每节点标注 kind 及披露/执行）
  run-node   执行族节点：以 shell 跑其 run 命令，输出结果与 pass/fail：以 shell 跑其 run 命令，输出结果与 pass/fail
  attention   hook 载荷决策入口：空闲→场景菜单 / 有实例僵住→催办 pump（只读，不写 sync）
  skills     kb-cli 自说明书召回（list / get <topic>；怎么用 kb-cli，只读）
  enable     开启 KB 路由总闸（写运行时 cli.enable:true）
  disable    关闭 KB 路由总闸（cli.enable:false → 不再召回场景）`);
  process.exit(0);
}

if (cmd === 'validate') {
  writeSyncMarker();
  const { runValidateCli } = await import('./commands/validate.mjs');
  process.exit(runValidateCli(filteredRest, { wantJson }));
}

if (cmd === 'render') {
  writeSyncMarker();
  const { runRenderCli } = await import('./commands/render.mjs');
  process.exit(runRenderCli(filteredRest, { kbRoot }));
}

if (cmd === 'flow') {
  writeSyncMarker();
  process.exit(runFlowCli(filteredRest));
}

if (cmd === 'chain') {
  writeSyncMarker();
  const { runChainConfigCli } = await import('./commands/kb-topology-config.mjs');
  process.exit(runChainConfigCli(rest));
}

if (cmd === 'node') {
  writeSyncMarker();
  const { runNodeConfigCli } = await import('./commands/kb-topology-config.mjs');
  process.exit(runNodeConfigCli(rest));
}

if (cmd === 'chains') {
  const isStatusProbe = filteredRest.includes('--status');
  // --status 是 hook 的机器探针，绝不能写 sync 标记；否则 hook 注入会自己归零债形成假同步回路。
  if (!isStatusProbe) writeSyncMarker();
  const { runChainsCli } = await import('./commands/kb-topology-chains.mjs');
  process.exit(runChainsCli(filteredRest, { wantJson }));
}

if (cmd === 'scenarios') {
  // 场景菜单属只读，不写 sync 标记
  const { runScenariosCli } = await import('./commands/kb-topology-scenarios.mjs');
  process.exit(runScenariosCli(filteredRest, { wantJson }));
}

if (cmd === 'scenario') {
  writeSyncMarker();
  const { runScenarioCli } = await import('./commands/kb-topology-scenarios.mjs');
  process.exit(runScenarioCli(filteredRest, { wantJson }));
}

if (cmd === 'run-node') {
  writeSyncMarker();
  const { runNodeCli } = await import('./commands/kb-topology-run-node.mjs');
  process.exit(runNodeCli(filteredRest));
}

if (cmd === 'attention') {
  // attention 属只读，不写 sync 标记
  const { runAttentionCli } = await import('./commands/kb-topology-attention.mjs');
  const statusFiltered = filteredRest.filter((a) => a !== '--status');
  process.exit(runAttentionCli(statusFiltered, { wantJson }));
}

if (cmd === 'skills') {
  // 自说明书召回属只读，不写 sync 标记
  const { runSkillsCli } = await import('./commands/kb-topology-skills.mjs');
  process.exit(runSkillsCli(filteredRest, { wantJson }));
}

if (cmd === 'enable' || cmd === 'disable') {
  writeSyncMarker();
  const { runToggleCli } = await import('./commands/kb-topology-toggle.mjs');
  process.exit(runToggleCli(cmd === 'enable', {}));
}

console.error(`[kb-cli] 未知子命令: ${cmd}；可用: validate / render / flow / chains / chain / node / scenarios / scenario / run-node / attention / skills / enable / disable`);
process.exit(1);
