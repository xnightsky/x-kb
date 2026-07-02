#!/usr/bin/env node
/**
 * @file kb-cli.mjs — 拓扑 CLI 统一入口（validate / render / resolve / flow）
 * @module skills-def/kb/helper/kb-cli
 *
 * 选型说明：不升级 kb-flow 本体为总入口——kb-flow 是链路状态机 reducer，职责单一；
 * kb-resolve.mjs 已占用 manifest 路径解析名。本 CLI 聚合拓扑动词，flow 子命令委托 kb-flow.mjs。
 *
 * 用法:
 *   node helper/kb-cli.mjs validate [--json]
 *   node helper/kb-cli.mjs render [--stdout]
 *   node helper/kb-cli.mjs resolve [--json] [--text "..."] [--depth L1] [--session-recall-done]
 *   node helper/kb-cli.mjs flow <start|next|...> [...]  （透传 kb-flow）
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadTopology, topologyPath } from './kb-topology.mjs';
import { validateTopologyExtended } from './kb-topology-validate.mjs';
import { renderTopologyArtifacts } from './kb-topology-render.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const flowCli = join(__dirname, 'kb-flow.mjs');

const [cmd, ...rest] = process.argv.slice(2);
const wantJson = rest.includes('--json');
const filteredRest = rest.filter((a) => a !== '--json');

if (!cmd || cmd === '--help' || cmd === '-h') {
  console.log(`用法: node helper/kb-cli.mjs <validate|render|resolve|flow> [options]

  validate   拓扑 schema + 结构约束（无环/跳数/成员/闸门）
  render     topology.yaml → Mermaid 生成物（默认写 kb-routing/references/）
  resolve    场景特征确定性匹配（无命中输出留白）
  flow       委托 kb-flow.mjs（支持 start --chain <id>）`);
  process.exit(0);
}

if (cmd === 'validate') {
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
  const { runResolveCli } = await import('./kb-topology-resolve.mjs');
  process.exit(runResolveCli(filteredRest, { wantJson, topologyPath }));
}

if (cmd === 'flow') {
  const r = spawnSync(process.execPath, [flowCli, ...filteredRest], {
    encoding: 'utf-8',
    stdio: 'inherit',
  });
  process.exit(r.status ?? 1);
}

console.error(`[kb-cli] 未知子命令: ${cmd}；可用: validate / render / resolve / flow`);
process.exit(1);
