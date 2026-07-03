#!/usr/bin/env node
/**
 * @file kb-cli.mjs — 拓扑 CLI 统一入口（validate / render / resolve / flow）
 * @module skills-def/kb/helper/kb-cli
 *
 * 选型说明：kb-flow 已收编为内部 reducer 库，flow 子命令直接 import 调用；
 * kb-resolve.mjs 已占用 manifest 路径解析名。本 CLI 聚合拓扑动词，并统一写 sync 标记给 hook。
 *
 * 用法:
 *   node helper/kb-cli.mjs validate [--json]
 *   node helper/kb-cli.mjs render [--stdout]
 *   node helper/kb-cli.mjs resolve [--json] [--text "..."] [--depth L1] [--session-recall-done]
 *   node helper/kb-cli.mjs flow <start|next|...> [...]  （直接驱动 kb-flow 多实例状态机）
 *   node helper/kb-cli.mjs chains [--text "..."] [--status] [--json]  （路由目录与活跃实例态）
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTopology, topologyPath } from './kb-topology.mjs';
import { validateTopologyExtended } from './kb-topology-validate.mjs';
import { renderTopologyArtifacts } from './kb-topology-render.mjs';
import { runFlowCli, writeSyncMarker } from './kb-flow.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');

const [cmd, ...rest] = process.argv.slice(2);
const wantJson = rest.includes('--json');
const filteredRest = rest.filter((a) => a !== '--json');

if (!cmd || cmd === '--help' || cmd === '-h') {
  console.log(`用法: node helper/kb-cli.mjs <validate|render|resolve|flow|chains|chain> [options]

  validate   拓扑 schema + 结构约束（无环/跳数/成员/闸门）
  render     topology.yaml → Mermaid 生成物（默认写 kb-routing/references/）
  resolve    场景特征确定性匹配（无命中输出留白）
  flow       链路状态机（多实例：--as/--on）
  chains     路由目录（链谱/成员/L0/活跃实例；--text 附命中建议；--status 只吐实例态）
  chain      配置链谱模板（add/edit/rm；写 topology.yaml → 自动 validate → 自动 render）`);
  process.exit(0);
}

if (cmd === 'validate') {
  writeSyncMarker();
  const loaded = loadTopology(topologyPath);
  const errors = loaded.ok && loaded.data
    ? validateTopologyExtended(loaded.data)
    : loaded.errors;
  const ok = errors.length === 0;
  if (wantJson) {
    console.log(JSON.stringify({ ok, errors, path: topologyPath }, null, 2));
  } else {
    if (ok) console.log(`✓ topology.yaml 校验通过 (${topologyPath})`);
    else for (const e of errors) console.error(`✗ ${e}`);
  }
  process.exit(ok ? 0 : 1);
}

if (cmd === 'render') {
  writeSyncMarker();
  const loaded = loadTopology(topologyPath);
  if (!loaded.ok || !loaded.data) {
    for (const e of loaded.errors) console.error(`✗ ${e}`);
    process.exit(1);
  }
  const extErrors = validateTopologyExtended(loaded.data);
  if (extErrors.length > 0) {
    for (const e of extErrors) console.error(`✗ ${e}`);
    process.exit(1);
  }
  const artifacts = renderTopologyArtifacts(loaded.data);
  const toStdout = filteredRest.includes('--stdout');
  for (const [relPath, content] of Object.entries(artifacts)) {
    if (toStdout) {
      console.log(`--- ${relPath} ---\n${content}`);
    } else {
      const abs = join(kbRoot, relPath);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content, 'utf-8');
      console.log(`✓ 写入 ${relPath}`);
    }
  }
  process.exit(0);
}

if (cmd === 'resolve') {
  writeSyncMarker();
  const { runResolveCli } = await import('./kb-topology-resolve.mjs');
  process.exit(runResolveCli(filteredRest, { wantJson, topologyPath }));
}

if (cmd === 'flow') {
  writeSyncMarker();
  process.exit(runFlowCli(filteredRest));
}

if (cmd === 'chain') {
  writeSyncMarker();
  const { runChainConfigCli } = await import('./kb-topology-config.mjs');
  process.exit(runChainConfigCli(rest));
}

if (cmd === 'chains') {
  const isStatusProbe = filteredRest.includes('--status');
  // --status 是 hook 的机器探针，绝不能写 sync 标记；否则 hook 注入会自己归零债形成假同步回路。
  if (!isStatusProbe) writeSyncMarker();
  const { runChainsCli } = await import('./kb-topology-chains.mjs');
  process.exit(runChainsCli(filteredRest, { wantJson, topologyPath }));
}

console.error(`[kb-cli] 未知子命令: ${cmd}；可用: validate / render / resolve / flow / chains / chain`);
process.exit(1);
