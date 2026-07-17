#!/usr/bin/env node
/**
 * @file x-kb-sync.mjs — x-kb 拓扑云同步插件入口。
 * @module plugins/x-kb-sync
 *
 * 子命令：push / pull / status / open / unlink。独立进程、零依赖；宿主不 import 本文件。
 * 认证依赖外部 `gh`（GitHub CLI）；gh 报错原样透传，不自造 preflight。
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API_VERSION = 1;
const pkgPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));

const HELP = `用法: x-kb sync <命令> [选项]

命令:
  push [--force] [--write-conflict] [--analyze <cmd>] [--provider gist|repo] [--json]
                                              上传本地 .kb-topology.yaml 到远端
  pull [<gist-id|url>] [--force] [--write-conflict] [--analyze <cmd>] [--provider gist|repo] [--json]
                                              从远端下载并覆盖本地（覆盖前自动备份）
  status [--json]                             显示本地/远端同步态（只读）
  open   [--json]                             浏览器打开已关联 gist
  unlink [--json]                             解除本地与远端的关联（不删远端数据）

--provider gist|repo: 选择远端后端，默认 repo（首推后记入 state，之后自动沿用，无需重复指定）。
                       gist：私有 gist，随机 id，需 gh 的 gist scope。
                       repo：可算的稳定指针（owner/store 仓/kb-topology-<repoId>.yaml），
                             丢失本地 state 也能重算收敛；需 gh 的 repo scope（建仓+写 contents，权限高于 gist）。

认证: 复用 gh 登录态（gh auth login）。gh 报错会原样透传。
隐私: private gist 只是不公开、并不加密——有 URL 即可读，别把密钥放进拓扑再同步。
`;

const argv = process.argv.slice(2);

if (argv.includes('--x-kb-plugin-manifest')) {
  process.stdout.write(JSON.stringify({
    name: 'sync', version: pkg.version, apiVersion: API_VERSION,
    capabilities: ['topology:push', 'topology:pull', 'topology:status'],
  }) + '\n');
  process.exit(0);
}

if (argv.includes('--help') || argv.includes('-h')) {
  process.stdout.write(HELP);
  process.exit(0);
}

const sub = argv[0];
if (!sub || sub.startsWith('-')) {
  process.stdout.write(HELP);
  process.exit(2);
}

import { spawnSync } from 'node:child_process';
import { locateTopology } from '../lib/locate.mjs';
import { runGh, GhError } from '../lib/gh.mjs';
import { getProvider } from '../lib/providers/index.mjs';
import { deriveRepoId, topologyFilename } from '../lib/repo-id.mjs';
import { readState } from '../lib/state.mjs';
import { runPush } from '../lib/commands/push.mjs';
import { runPull } from '../lib/commands/pull.mjs';
import { runStatus } from '../lib/commands/status.mjs';
import { runOpen } from '../lib/commands/open.mjs';
import { runUnlink } from '../lib/commands/unlink.mjs';

// —— flag 解析（极简，够用）——
const rest = argv.slice(1);
const has = (f) => rest.includes(f);
const valOf = (f) => { const i = rest.indexOf(f); return i >= 0 ? rest[i + 1] : null; };
const json = has('--json');
const force = has('--force');
const analyzeCmd = valOf('--analyze');
const conflictOption = has('--write-conflict') || has('--analyze');
const writeConflict = has('--write-conflict') || analyzeCmd != null;
const argProvider = valOf('--provider');
const positional = rest.filter((a, i) => !a.startsWith('-') && rest[i - 1] !== '--analyze' && rest[i - 1] !== '--provider');

function optionError(error, message) {
  if (json) process.stdout.write(JSON.stringify({ error, message }) + '\n');
  else process.stderr.write(message + '\n');
  process.exit(2);
}

if (conflictOption && sub !== 'push' && sub !== 'pull') {
  optionError('option-not-allowed', '--write-conflict/--analyze 仅可用于 push 或 pull');
}
if (force && writeConflict) {
  optionError('option-conflict', '--force 不能与 --write-conflict/--analyze 同时使用');
}
if (has('--analyze') && (analyzeCmd == null || analyzeCmd.startsWith('-'))) {
  optionError('option-missing-value', '--analyze 缺少命令参数');
}

const { dir: topoDir, path: topoPath } = locateTopology({ env: process.env, cwd: process.cwd() });
// provider 选择：已关联（state.provider）> --provider flag > 默认 repo（可算稳定指针）。已关联后 --provider 不再生效（防误切后端）。
const preState = readState(topoDir);
const providerName = preState?.provider ?? argProvider ?? 'repo';
const provider = getProvider(providerName, { runGh, env: process.env });
// repo-url 派生精简 id → 默认远端定位符（gist:文件名 / repo:provider 内部另算 path；首推时落 state，之后以 state 记录为准）。
const { id: repoId, url: repoUrl } = deriveRepoId({ cwd: process.cwd() });
const defaultFilename = topologyFilename(repoId);
const now = () => new Date().toISOString();
// x-kb validate 缝：继承 cwd/env（内置动词，不受递归哨兵限制）。
const validate = () => {
  const r = spawnSync('x-kb', ['validate'], { encoding: 'utf-8', cwd: process.cwd(), env: process.env });
  return { status: r.error ? 1 : (r.status ?? 1), stderr: (r.stderr ?? '') + (r.error ? String(r.error.message) : '') };
};

function emit(result) {
  if (json) process.stdout.write(JSON.stringify(result.json) + '\n');
  else for (const l of result.lines) { if (l) process.stdout.write(l + '\n'); }
  process.exit(result.exitCode);
}

try {
  switch (sub) {
    case 'push':   emit(runPush({ topoDir, topoPath, provider, force, writeConflict, analyzeCmd, validate, now, json, defaultFilename, repoId, repoUrl })); break;
    case 'pull':   emit(runPull({ topoDir, topoPath, provider, gistArg: positional[0] ?? null, force, writeConflict, analyzeCmd, validate, now, json, defaultFilename, repoId, repoUrl })); break;
    case 'status': emit(runStatus({ topoDir, topoPath, provider, json, defaultFilename, repoId, repoUrl })); break;
    case 'open':   emit(runOpen({ topoDir, provider, runGh, json })); break;
    case 'unlink': emit(runUnlink({ topoDir, json })); break;
    default:
      process.stderr.write(`未知 sync 子命令: ${sub}\n${HELP}`);
      process.exit(2);
  }
} catch (e) {
  if (e instanceof GhError) {
    if (e.stderr) process.stderr.write(e.stderr.endsWith('\n') ? e.stderr : e.stderr + '\n');
    process.stderr.write('（如未登录: gh auth login）\n');
    process.exit(e.status || 1);
  }
  process.stderr.write(`x-kb sync 失败: ${e.message}\n`);
  process.exit(1);
}
