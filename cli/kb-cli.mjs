#!/usr/bin/env node
/**
 * @file kb-cli.mjs — 拓扑 CLI 统一入口（validate / flow / chains）
 * @module cli/kb-cli
 *
 * 选型说明：kb-flow 已收编为内部 reducer 库，flow 子命令直接 import 调用；
 * kb-resolve.mjs 保留给默认路径别名解析。本 CLI 聚合拓扑动词，并统一写 sync 标记给 hook。
 *
 * 用法:
 *   node cli/kb-cli.mjs validate [--json]
 *   node cli/kb-cli.mjs flow <start|next|...> [...]  （直接驱动 kb-flow 多实例状态机）
 *   node cli/kb-cli.mjs chains [--status] [--json]  （路由目录与活跃实例态）
 *   node cli/kb-cli.mjs scenarios [--json]                        （场景菜单，仅 id+signal 省 token）
 *   node cli/kb-cli.mjs scenario <id> [--json] [--print]          （单场景定位→吐编排链；JSON 含 next_action）
 *   node cli/kb-cli.mjs run-node <id>                              （执行族节点执行器）
 *   node cli/kb-cli.mjs attention [--status] [--json]                  （hook 载荷决策入口）
 */

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
// runValidateCli/runChainsCli 等子命令内部使用 loadTopology() 默认回退策略，不再传 topologyPath
import { runFlowCli, writeSyncMarker } from './domain/kb-flow.mjs';
import { parseFormat, TAG_VERBS } from './lib/kb-format.mjs';
import { maybeRedirectCli } from './lib/kb-cli-redirect.mjs';

const __rawArgv = process.argv.slice(2);
if (__rawArgv[0] === '__runtime-probe') {
  if (__rawArgv.length !== 2 || __rawArgv[1] !== '--json') process.exit(2);
  const { runRuntimeProbeCli } = await import('./commands/kb-runtime-probe.mjs');
  process.exit(runRuntimeProbeCli([], { wantJson: true, rawArgs: ['--json'] }));
}

// 全局 x-kb 蹦床：KB_CLI_PATH 指向异于自身的 CLI 时 re-exec 到它（覆盖模型 bash 里敲的 x-kb）。
// 透传 stdio、转发退出码；未设变量时零开销。除私有探针参数闸门外，早于普通 argv 解析与子命令副作用。
const __redirect = maybeRedirectCli({
  selfPath: fileURLToPath(import.meta.url),
  argv: __rawArgv,
  env: process.env,
});
if (__redirect.handled) process.exit(__redirect.status);

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');

const [cmd, ...rest] = __rawArgv;
const parsedFormat = parseFormat(rest);
if (!parsedFormat.ok) {
  console.error(parsedFormat.error);
  process.exit(1);
}
const format = parsedFormat.format;
// tag 仅限披露/get verb；非披露 verb 对 --format tag 显式报错，不静默忽略。
if (format === 'tag' && !TAG_VERBS.has(cmd)) {
  console.error(`[x-kb] 命令「${cmd}」不支持 --format tag（仅 ${[...TAG_VERBS].join(' / ')} 支持）`);
  process.exit(1);
}
const wantJson = format === 'json';
const filteredRest = parsedFormat.rest;

if (!cmd || cmd === '--help' || cmd === '-h') {
  console.log(`用法: x-kb <validate|flow|chains|chain|node|scenarios|scenario|run-node|attention|injection-policy|skills|plugins|enable|disable|trace-on|trace-off> [options]

  validate   拓扑 schema + 结构约束（无环/跳数/成员/闸门）
  flow       链路状态机（多实例：--as/--on）
  chains     路由目录（链谱/成员/L0/活跃实例；--status 只吐实例态）
  chain      配置链谱模板（add/edit/rm；写 .kb-topology.yaml → 自动 validate）
  node       配置节点模板（add/edit/rm；写 .kb-topology.yaml → 自动 validate）
  scenarios  场景菜单（仅 id+label，省 token；供 hook 注入）
  scenario   按 id 精确取一个场景，吐编排链（JSON 含唯一 next_action）
  run-node   执行族节点：以 shell 跑其 run 命令，输出结果与 pass/fail：以 shell 跑其 run 命令，输出结果与 pass/fail
  attention   hook 载荷决策入口：空闲→场景菜单 / 有实例僵住→催办 pump（只读，不写 sync）
  injection-policy  按 (adapter/model/situation) 投影 cli.hook.injection → 有效策略（只读；--adapter 必填）
  skills     x-kb 自说明书召回（list / get <topic>；怎么用 x-kb，只读）
  plugins    外部插件工具（list；显式扫描 PATH，普通 help 不扫描）
  enable     开启 KB 路由总闸（写运行时 cli.enable:true）
  disable    关闭 KB 路由总闸（cli.enable:false → 不再召回场景）
  trace-on   开启召回 trace（写 cli.trace.enable:true；召回追加 JSONL 留痕，区分 hook/manual）
  trace-off  关闭召回 trace（cli.trace.enable:false → 默认态，不再留痕）

运行 \`x-kb plugins list\` 查看当前 PATH 可发现的外部插件。`);
  process.exit(0);
}

if (cmd === 'validate') {
  writeSyncMarker();
  const { runValidateCli } = await import('./commands/validate.mjs');
  process.exit(runValidateCli(filteredRest, { wantJson }));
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
  process.exit(runChainsCli(filteredRest, { format, wantJson }));
}

if (cmd === 'scenarios') {
  // 场景菜单属只读，不写 sync 标记
  const { runScenariosCli } = await import('./commands/kb-topology-scenarios.mjs');
  process.exit(runScenariosCli(filteredRest, { format, wantJson }));
}

if (cmd === 'injection-policy') {
  // 投影动词属只读，不写 sync 标记。
  const { runInjectionPolicyCli } = await import('./commands/kb-injection-policy.mjs');
  process.exit(runInjectionPolicyCli(filteredRest, { wantJson }));
}

if (cmd === 'scenario') {
  writeSyncMarker();
  const { runScenarioCli } = await import('./commands/kb-topology-scenarios.mjs');
  process.exit(runScenarioCli(filteredRest, { format, wantJson }));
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
  process.exit(runSkillsCli(filteredRest, { format, wantJson }));
}

if (cmd === 'plugins') {
  // 插件发现属只读诊断，不执行插件、不写 sync 标记。
  const { runPluginsCli } = await import('./commands/kb-plugins.mjs');
  process.exit(runPluginsCli(filteredRest, { wantJson }));
}

if (cmd === 'enable' || cmd === 'disable') {
  writeSyncMarker();
  const { runToggleCli } = await import('./commands/kb-topology-toggle.mjs');
  process.exit(runToggleCli(cmd === 'enable', {}));
}

if (cmd === 'trace-on' || cmd === 'trace-off') {
  // 观测配置变更不是召回动作，不写 sync 标记（避免污染 hook 的债归零信号）。
  const { runToggleCli } = await import('./commands/kb-topology-toggle.mjs');
  process.exit(runToggleCli(cmd === 'trace-on', { keyPath: ['cli', 'trace', 'enable'], label: 'KB 召回 trace' }));
}

// 外部子命令插件回退（Git 式）：内置全未命中时，才尝试 PATH 上的 x-kb-<cmd>。
// 仅显式触发、不启动扫 PATH、不 import 插件、不写 KB sync 标记；递归/信号/退出码保真见 kb-cli-subcmd.mjs。
// rest = 子命令名之后的原始参数（git 剥名透传）。命中即透传退出，未命中回落下方硬失败。
{
  const { maybeDispatchSubcommand } = await import('./lib/kb-cli-subcmd.mjs');
  const dispatched = maybeDispatchSubcommand({ cmd, args: rest, env: process.env });
  if (dispatched.handled) {
    if (dispatched.signal) process.kill(process.pid, dispatched.signal); // 被信号打死 → 同信号自杀，退出态忠实
    process.exit(dispatched.status ?? 1);
  }
}

console.error(`[x-kb] 未知子命令: ${cmd}；可用: validate / flow / chains / chain / node / scenarios / scenario / run-node / attention / skills / plugins / enable / disable / trace-on / trace-off / injection-policy`);
console.error(`提示：若为外部插件，请确认已安装名为 x-kb-${cmd} 的可执行体并在 PATH 中（Git 式外部子命令）。`);
console.error('提示：知识召回请先运行 `x-kb scenario <id> --json`，再原样执行返回的 next_action（不要猜动词）。');
process.exit(1);
