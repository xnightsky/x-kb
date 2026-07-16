#!/usr/bin/env node
/**
 * @file x-kb-graph.mjs — x-kb 拓扑图可视化扩展入口。
 * @module plugins/x-kb-graph/bin
 *
 * 起本地 HTTP 服务，浏览器里用 maxGraph 渲染当前仓库的有效拓扑。经 `x-kb graph`（外部子命令分发）调起，
 * 或直接 `x-kb-graph`。数据来自 import `@skill/kb/inspect`（不解析 YAML）。前台常驻，Ctrl+C 停。
 */
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGraphServer } from '../lib/server.mjs';
import { parseArgs, manifest, DEFAULT_PORT } from '../lib/cli.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf-8'));

function openBrowser(url) {
  const isWin = process.platform === 'win32';
  const cmd = process.platform === 'darwin' ? 'open' : isWin ? 'cmd' : 'xdg-open';
  const args = isWin ? ['/c', 'start', '', url] : [url];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).unref(); } catch { /* best-effort */ }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.manifest) { process.stdout.write(JSON.stringify(manifest(pkg.version)) + '\n'); return; }
  if (opts.help) {
    process.stdout.write(
      `用法: x-kb graph [--port <n>] [--open] [--host <h>]\n` +
      `  起本地 HTTP 服务，用 maxGraph 渲染当前仓库的有效拓扑（默认 http://127.0.0.1:${DEFAULT_PORT}）。\n` +
      `  --open 自动开浏览器；改 .kb-topology.yaml 后刷新即见新图；Ctrl+C 停。\n`,
    );
    return;
  }
  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) {
    console.error(`[x-kb-graph] 非法 --port：${opts.port}`);
    process.exit(1);
  }

  const { inspectTopology } = await import('@skill/kb/inspect');
  const server = createGraphServer({ cwd: process.cwd(), inspect: inspectTopology });
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') console.error(`[x-kb-graph] 端口 ${opts.port} 被占用——换 --port <其它端口>`);
    else console.error(`[x-kb-graph] 服务错误：${e.message}`);
    process.exit(1);
  });
  server.listen(opts.port, opts.host, () => {
    const url = `http://${opts.host}:${opts.port}`;
    console.log(`[x-kb-graph] 拓扑图服务：${url}  （Ctrl+C 停）`);
    if (opts.open) openBrowser(url);
  });
  const shutdown = () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 500).unref(); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main();
