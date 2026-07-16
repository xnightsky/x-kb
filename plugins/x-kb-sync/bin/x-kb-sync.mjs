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
  push [--force] [--analyze <cmd>] [--json]   上传本地 .kb-topology.yaml 到私有 gist
  pull [<gist-id|url>] [--force] [--analyze <cmd>] [--json]
                                              从 gist 下载并覆盖本地（覆盖前自动备份）
  status [--json]                             显示本地/远端同步态（只读）
  open   [--json]                             浏览器打开已关联 gist
  unlink [--json]                             解除本地与 gist 的关联（不删远端）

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

// 子命令分发在 Task 12 接入；此处占位。
process.stderr.write(`未知 sync 子命令: ${sub}\n`);
process.exit(2);
