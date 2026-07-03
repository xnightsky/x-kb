/**
 * @file kb-topology-config.mjs — topology.yaml 链谱配置动词族（add / edit / rm）
 * @module skills-def/kb/helper/kb-topology-config
 *
 * 使用 yaml.parseDocument 做文档级编辑，保留 topology.yaml 中的全部注释与格式。
 * 本模块只导出库函数，不直接调用 process.exit。
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml, parseDocument, isSeq } from 'yaml';
import { topologyPath, validateTopologySchema } from './kb-topology.mjs';
import { validateTopologyExtended } from './kb-topology-validate.mjs';
import { renderTopologyArtifacts } from './kb-topology-render.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * 从命令行参数中解析某个 --flag 的下一个非 -- 值。
 *
 * @param {string[]} args
 * @param {string} flag
 * @returns {string|undefined}
 */
function parseOption(args, flag) {
  const idx = args.indexOf(flag);
  if (idx < 0) return undefined;
  const value = args[idx + 1];
  if (value === undefined || value.startsWith('--')) return undefined;
  return value;
}

/**
 * 将逗号分隔的 hops 字符串解析为数组。
 *
 * @param {string} hopsStr
 * @returns {string[]}
 */
function parseHops(hopsStr) {
  return String(hopsStr)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * 运行 chain 配置子命令（add / edit / rm）。
 *
 * 流程：内存中编辑 YAML 文档 → 转字符串 → 解析 + 双重校验 → 通过才落盘并重新渲染生成物。
 * 失败时只向 stderr 输出错误，不写入 topology.yaml，返回非零退出码。
 *
 * @param {string[]} args - 子命令及其参数，如 ['add', 'id', '--name', '名', '--hops', 'a,b']
 * @param {{ topologyPath?: string, kbRoot?: string }} [opts]
 * @returns {number} 退出码（0 成功，1 失败）
 */
export function runChainConfigCli(args, opts = {}) {
  const topologyFile = opts.topologyPath ?? topologyPath;
  const kbRoot = opts.kbRoot ?? resolve(__dirname, '..');

  const [subCmd, id] = args;
  if (!subCmd || !['add', 'edit', 'rm'].includes(subCmd)) {
    console.error('[kb-cli chain] 未知子命令；可用: add / edit / rm');
    return 1;
  }

  let raw;
  try {
    raw = readFileSync(topologyFile, 'utf-8');
  } catch (e) {
    console.error(`[kb-cli chain] 读取 topology.yaml 失败: ${/** @type {Error} */ (e).message}`);
    return 1;
  }

  const doc = parseDocument(raw);
  const chains = doc.get('chains');
  if (!chains || !isSeq(chains)) {
    console.error('[kb-cli chain] topology.yaml 缺少 chains 序列');
    return 1;
  }

  if (subCmd === 'add') {
    if (!id) {
      console.error('[kb-cli chain add] 需要 <id>');
      return 1;
    }
    const name = parseOption(args, '--name');
    const hopsStr = parseOption(args, '--hops');
    const source = parseOption(args, '--source') ?? 'kb-cli chain add';

    if (!name) {
      console.error('[kb-cli chain add] 需要 --name <名>');
      return 1;
    }
    if (!hopsStr) {
      console.error('[kb-cli chain add] 需要 --hops "<hop1,hop2,...>"');
      return 1;
    }
    const hops = parseHops(hopsStr);

    if (chains.items.some((node) => node.get('id') === id)) {
      console.error(`[kb-cli chain add] id 已存在: ${id}`);
      return 1;
    }

    const newChain = doc.createNode({ id, name, source, hops });
    chains.add(newChain);
  } else if (subCmd === 'edit') {
    if (!id) {
      console.error('[kb-cli chain edit] 需要 <id>');
      return 1;
    }
    const idx = chains.items.findIndex((node) => node.get('id') === id);
    if (idx < 0) {
      console.error(`[kb-cli chain edit] id 不存在: ${id}`);
      return 1;
    }
    const name = parseOption(args, '--name');
    const hopsStr = parseOption(args, '--hops');
    const source = parseOption(args, '--source');
    if (name === undefined && hopsStr === undefined && source === undefined) {
      console.error('[kb-cli chain edit] 至少需要 --name / --hops / --source 之一');
      return 1;
    }
    const chainNode = chains.items[idx];
    if (name !== undefined) chainNode.set('name', name);
    if (source !== undefined) chainNode.set('source', source);
    if (hopsStr !== undefined) {
      const hops = parseHops(hopsStr);
      chainNode.set('hops', doc.createNode(hops));
    }
  } else if (subCmd === 'rm') {
    if (!id) {
      console.error('[kb-cli chain rm] 需要 <id>');
      return 1;
    }
    const idx = chains.items.findIndex((node) => node.get('id') === id);
    if (idx < 0) {
      console.error(`[kb-cli chain rm] id 不存在: ${id}`);
      return 1;
    }
    chains.items.splice(idx, 1);
  }

  const candidate = doc.toString();

  /** @type {object} */
  let topologyData;
  try {
    topologyData = /** @type {object} */ (parseYaml(candidate));
  } catch (e) {
    console.error(`[kb-cli chain] 生成的 YAML 解析失败: ${/** @type {Error} */ (e).message}`);
    return 1;
  }

  const errors = [...validateTopologySchema(topologyData), ...validateTopologyExtended(topologyData)];
  if (errors.length > 0) {
    for (const e of errors) console.error(`✗ ${e}`);
    return 1;
  }

  try {
    writeFileSync(topologyFile, candidate, 'utf-8');
  } catch (e) {
    console.error(`[kb-cli chain] 写入 topology.yaml 失败: ${/** @type {Error} */ (e).message}`);
    return 1;
  }

  const artifacts = renderTopologyArtifacts(topologyData);
  for (const [relPath, content] of Object.entries(artifacts)) {
    const abs = join(kbRoot, relPath);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf-8');
    console.log(`✓ 写入 ${relPath}`);
  }

  return 0;
}
