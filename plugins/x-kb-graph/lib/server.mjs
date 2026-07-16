/**
 * @file server.mjs — x-kb-graph 本地 HTTP 服务（Node 内置 http，零框架依赖）。
 * @module plugins/x-kb-graph/lib/server
 *
 * 路由：GET /api/topology（每请求重算 inspect→model）· GET /（HTML 外壳）· GET /assets/*（客户端 + maxGraph）。
 * inspect 由调用方注入（bin 传 @skill/kb/inspect 的 inspectTopology；测试传本仓的）——server 本身不 import @skill/kb，
 * 便于免装链接测试。设计见 docs/design/2026-07-16-topology-graph-extension.md。
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGraphModel } from './graph-model.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, '..');                    // plugins/x-kb-graph
const publicDir = join(pkgRoot, 'public');
const maxgraphDir = join(pkgRoot, 'node_modules', '@maxgraph', 'core');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
};
const mime = (p) => MIME[extname(p)] ?? 'application/octet-stream';

function sendJson(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function send404(res) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found'); }
function sendFile(res, filePath) {
  if (!filePath || !existsSync(filePath) || !statSync(filePath).isFile()) return send404(res);
  // no-cache：开发态改 client.mjs/index.html 后普通刷新即生效（本地服务，perf 无虞）。
  res.writeHead(200, { 'content-type': mime(filePath), 'cache-control': 'no-cache' });
  res.end(readFileSync(filePath));
}
/** 防目录穿越：解析后须仍在 baseDir 内。 */
function safeJoin(baseDir, rel) {
  const p = normalize(join(baseDir, rel));
  return (p === baseDir || p.startsWith(baseDir + sep)) ? p : null;
}

/**
 * 建服务（不 listen；调用方 .listen(port, host)）。
 * @param {{ cwd?: string, inspect: (o:{cwd:string})=>object }} o
 * @returns {import('node:http').Server}
 */
export function createGraphServer({ cwd = process.cwd(), inspect } = {}) {
  if (typeof inspect !== 'function') throw new Error('createGraphServer 需要注入 inspect 函数');
  return createServer((req, res) => {
    try {
      const p = new URL(req.url, 'http://127.0.0.1').pathname;
      if (p === '/api/topology') {
        const projection = inspect({ cwd });          // 每请求重读 → 改 YAML 刷新即见新图
        return sendJson(res, 200, { projection, model: buildGraphModel(projection) });
      }
      if (p === '/' || p === '/index.html') return sendFile(res, join(publicDir, 'index.html'));
      if (p.startsWith('/assets/maxgraph/')) return sendFile(res, safeJoin(maxgraphDir, p.slice('/assets/maxgraph/'.length)));
      if (p.startsWith('/assets/')) return sendFile(res, safeJoin(publicDir, p.slice('/assets/'.length)));
      return send404(res);
    } catch (e) {
      sendJson(res, 500, { error: String(e?.message ?? e) });
    }
  });
}
