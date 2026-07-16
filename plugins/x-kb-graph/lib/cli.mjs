/**
 * @file cli.mjs — x-kb-graph 命令行参数解析（纯、可测）。
 * @module plugins/x-kb-graph/lib/cli
 */
export const DEFAULT_PORT = 4319;
export const API_VERSION = 1;

/**
 * @param {string[]} argv - process.argv.slice(2)（git 剥名后，不含 'graph'）
 * @returns {{port:number, host:string, open:boolean, help:boolean, manifest:boolean}}
 */
export function parseArgs(argv) {
  const out = { port: DEFAULT_PORT, host: '127.0.0.1', open: false, help: false, manifest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port') out.port = Number(argv[++i]);
    else if (a.startsWith('--port=')) out.port = Number(a.slice('--port='.length));
    else if (a === '--host') out.host = argv[++i];
    else if (a.startsWith('--host=')) out.host = a.slice('--host='.length);
    else if (a === '--open') out.open = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--x-kb-plugin-manifest') out.manifest = true;
  }
  return out;
}

/** @param {string} version @returns {object} 自诊断 manifest */
export function manifest(version) {
  return { name: 'graph', version, apiVersion: API_VERSION, capabilities: ['topology:read', 'graph:serve'] };
}
