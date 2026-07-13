/**
 * @file kb-topology-config.mjs — `.kb-topology.yaml` 链谱配置动词族（add / edit / rm）
 * @module cli/commands/kb-topology-config
 *
 * 使用 yaml.parseDocument 做文档级编辑，保留 `.kb-topology.yaml` 中的全部注释与格式。
 * 本模块只导出库函数，不直接调用 process.exit。
 */

import { readFileSync } from 'node:fs';
import { parse as parseYaml, parseDocument, isSeq, isMap } from 'yaml';
import { topologyPath, validateTopologySchema, getNodeIds, parseTopology, baseTopologyPath } from '../lib/kb-topology.mjs';
import { validateTopologyExtended } from '../domain/kb-topology-validate.mjs';
import { writeTopologySafely } from '../lib/kb-topology-write.mjs';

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
 * 把线性 hops 数组建成 machine 的 `initial` + `states`。
 * 重复 hop 用别名 state（`<hop>-<n>`，`node: <hop>`）承载，与手迁 base/example 一致：
 * state key 是流程位置（唯一），可选 node 是它运行的 skill（缺省 = key）。
 *
 * @param {string[]} hops
 * @returns {{ initial: string, states: Record<string, object> }}
 */
function hopsToMachineFields(hops) {
  const seen = new Map();
  const keyed = hops.map((h) => {
    const c = (seen.get(h) ?? 0) + 1;
    seen.set(h, c);
    return c === 1 ? { key: h, node: null } : { key: `${h}-${c}`, node: h };
  });
  const states = {};
  keyed.forEach((k, i) => {
    const st = {};
    if (k.node) st.node = k.node;
    if (i < keyed.length - 1) st.next = keyed[i + 1].key;
    else st.final = true;
    states[k.key] = st;
  });
  return { initial: keyed[0].key, states };
}

/**
 * 运行 chain 配置子命令（add / edit / rm）。
 *
 * 流程：内存中编辑 YAML 文档 → 转字符串 → 解析 + 双重校验 → 通过才落盘。
 * 失败时只向 stderr 输出错误，不写入拓扑文件，返回非零退出码。
 *
 * @param {string[]} args - 子命令及其参数，如 ['add', 'id', '--name', '名', '--hops', 'a,b']
 * @param {{ topologyPath?: string }} [opts]
 * @returns {number} 退出码（0 成功，1 失败）
 */
export function runChainConfigCli(args, opts = {}) {
  const topologyFile = opts.topologyPath ?? topologyPath;

  const [subCmd, id] = args;
  if (!subCmd || !['add', 'edit', 'rm'].includes(subCmd)) {
    console.error('[kb-cli chain] 未知子命令；可用: add / edit / rm');
    return 1;
  }

  let raw;
  try {
    raw = readFileSync(topologyFile, 'utf-8');
  } catch (e) {
    console.error(`[kb-cli chain] 读取拓扑文件失败: ${/** @type {Error} */ (e).message}`);
    return 1;
  }

  const doc = parseDocument(raw);
  const machines = doc.getIn(['cli', 'flow', 'machines']);
  if (!machines || !isSeq(machines)) {
    console.error('[kb-cli chain] 拓扑文件缺少 cli.flow.machines 序列');
    return 1;
  }

  if (subCmd === 'add') {
    if (!id) {
      console.error('[kb-cli chain add] 需要 <id>');
      return 1;
    }
    const name = parseOption(args, '--name');
    const hopsStr = parseOption(args, '--hops');

    if (!name) {
      console.error('[kb-cli chain add] 需要 --name <名>');
      return 1;
    }
    if (!hopsStr) {
      console.error('[kb-cli chain add] 需要 --hops "<hop1,hop2,...>"');
      return 1;
    }
    const hops = parseHops(hopsStr);
    if (hops.length < 2) {
      console.error('[kb-cli chain add] --hops 至少需要 2 跳');
      return 1;
    }

    if (machines.items.some((node) => node.get('id') === id)) {
      console.error(`[kb-cli chain add] id 已存在: ${id}`);
      return 1;
    }

    const { initial, states } = hopsToMachineFields(hops);
    const newMachine = doc.createNode({ id, name, initial, states });
    machines.add(newMachine);
  } else if (subCmd === 'edit') {
    if (!id) {
      console.error('[kb-cli chain edit] 需要 <id>');
      return 1;
    }
    const idx = machines.items.findIndex((node) => node.get('id') === id);
    if (idx < 0) {
      console.error(`[kb-cli chain edit] id 不存在: ${id}`);
      return 1;
    }
    const name = parseOption(args, '--name');
    const hopsStr = parseOption(args, '--hops');
    if (name === undefined && hopsStr === undefined) {
      console.error('[kb-cli chain edit] 至少需要 --name / --hops 之一');
      return 1;
    }
    const machineNode = machines.items[idx];
    if (name !== undefined) machineNode.set('name', name);
    if (hopsStr !== undefined) {
      const hops = parseHops(hopsStr);
      if (hops.length < 2) {
        console.error('[kb-cli chain edit] --hops 至少需要 2 跳');
        return 1;
      }
      const { initial, states } = hopsToMachineFields(hops);
      machineNode.set('initial', initial);
      machineNode.set('states', doc.createNode(states));
    }
  } else if (subCmd === 'rm') {
    if (!id) {
      console.error('[kb-cli chain rm] 需要 <id>');
      return 1;
    }
    const idx = machines.items.findIndex((node) => node.get('id') === id);
    if (idx < 0) {
      console.error(`[kb-cli chain rm] id 不存在: ${id}`);
      return 1;
    }
    machines.items.splice(idx, 1);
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
    // 安全写：非 git 托管时覆盖前自动备份 .bak-<时间戳>。
    writeTopologySafely(topologyFile, candidate);
  } catch (e) {
    console.error(`[kb-cli chain] 写入拓扑文件失败: ${/** @type {Error} */ (e).message}`);
    return 1;
  }

  return 0;
}

/**
 * 从命令行参数中检测某布尔 flag 是否存在（--flag 即 true）。
 *
 * @param {string[]} args
 * @param {string} flag
 * @returns {boolean}
 */
function hasFlag(args, flag) {
  return args.includes(flag);
}

/**
 * 运行 node 配置子命令（add / edit / rm）。
 *
 * cli.nodes 是 mapping（非 seq），处理与 chains 不同。
 * 流程同 chain：内存中编辑 YAML 文档 → 转字符串 → 双重校验 → 通过才落盘。
 *
 * @param {string[]} args - 子命令及其参数，如 ['add', 'my-node', '--kind', 'prompt', '--payload', '...']
 * @param {{ topologyPath?: string }} [opts]
 * @returns {number} 退出码（0 成功，1 失败）
 */
export function runNodeConfigCli(args, opts = {}) {
  const topologyFile = opts.topologyPath ?? topologyPath;

  const [subCmd, id] = args;
  if (!subCmd || !['add', 'edit', 'rm'].includes(subCmd)) {
    console.error('[kb-cli node] 未知子命令；可用: add / edit / rm');
    return 1;
  }

  if (!id) {
    console.error(`[kb-cli node ${subCmd}] 需要 <id>`);
    return 1;
  }

  let raw;
  try {
    raw = readFileSync(topologyFile, 'utf-8');
  } catch (e) {
    console.error(`[kb-cli node] 读取拓扑文件失败: ${/** @type {Error} */ (e).message}`);
    return 1;
  }

  const doc = parseDocument(raw);
  const cli = doc.get('cli');
  if (!cli || !isMap(cli)) {
    console.error('[kb-cli node] 拓扑文件缺少 cli 映射');
    return 1;
  }
  // 节点注册表落 cli.nodes；派生文件若尚无 cli.nodes 则就地建空映射（首个节点也能 add）。
  let nodes = cli.get('nodes');
  if (nodes === undefined) {
    cli.set('nodes', doc.createNode({}));
    nodes = cli.get('nodes');
  }
  if (!isMap(nodes)) {
    console.error('[kb-cli node] cli.nodes 不是映射');
    return 1;
  }

  if (subCmd === 'add') {
    if (nodes.has(id)) {
      console.error(`[kb-cli node add] id 已存在: ${id}`);
      return 1;
    }
    const kind = parseOption(args, '--kind');
    if (!kind) {
      console.error('[kb-cli node add] 需要 --kind <skill|prompt|script>');
      return 1;
    }
    const knownKinds = ['skill', 'prompt', 'script'];
    if (!knownKinds.includes(kind)) {
      console.error(`[kb-cli node add] kind 非法: ${kind}（合法值: ${knownKinds.join(', ')}）`);
      return 1;
    }

    /** @type {Record<string, unknown>} */
    const entry = { kind };

    if (kind === 'prompt') {
      const payload = parseOption(args, '--payload');
      const path = parseOption(args, '--path');
      if ((payload === undefined) === (path === undefined)) {
        console.error('[kb-cli node add] kind:prompt 需 --payload 或 --path 其一（不可同时给）');
        return 1;
      }
      if (payload !== undefined) entry.payload = payload;
      else entry.path = path;
    } else if (kind === 'script') {
      const run = parseOption(args, '--run');
      if (!run) {
        console.error('[kb-cli node add] kind:script 需要 --run "<命令>"');
        return 1;
      }
      entry.run = run;
      if (hasFlag(args, '--gate')) {
        entry.gate = true;
        const enforce = parseOption(args, '--enforce');
        if (enforce) entry.enforce = enforce;
      }
    } else if (kind === 'skill') {
      const ref = parseOption(args, '--ref');
      if (!ref) {
        console.error('[kb-cli node add] kind:skill 需要 --ref <id>');
        return 1;
      }
      entry.ref = ref;
    }

    nodes.set(id, doc.createNode(entry));
  } else if (subCmd === 'edit') {
    if (!nodes.has(id)) {
      console.error(`[kb-cli node edit] id 不存在: ${id}`);
      return 1;
    }
    const kind = parseOption(args, '--kind');
    const payload = parseOption(args, '--payload');
    const path = parseOption(args, '--path');
    const run = parseOption(args, '--run');
    const ref = parseOption(args, '--ref');
    const enforce = parseOption(args, '--enforce');
    const hasGate = hasFlag(args, '--gate');

    if (
      kind === undefined &&
      payload === undefined &&
      path === undefined &&
      run === undefined &&
      ref === undefined &&
      !hasGate &&
      enforce === undefined
    ) {
      console.error('[kb-cli node edit] 至少需要 --kind / --payload / --path / --run / --ref / --gate / --enforce 之一');
      return 1;
    }

    const node = nodes.get(id);
    if (kind !== undefined) node.set('kind', kind);
    if (payload !== undefined) node.set('payload', payload);
    if (path !== undefined) node.set('path', path);
    if (run !== undefined) node.set('run', run);
    if (ref !== undefined) node.set('ref', ref);
    if (hasGate) {
      node.set('gate', true);
    }
    if (enforce !== undefined) node.set('enforce', enforce);
  } else if (subCmd === 'rm') {
    if (!nodes.has(id)) {
      console.error(`[kb-cli node rm] id 不存在: ${id}`);
      return 1;
    }
    /** 必需节点（生产真相源 = .kb-topology.base.yaml 的 cli.nodes 段，不受当前编辑文件影响） */
    let baseNodeSet;
    try {
      baseNodeSet = new Set(getNodeIds(parseTopology(baseTopologyPath)));
    } catch (e) {
      console.error(`[kb-cli node rm] 读取基础拓扑文件失败: ${/** @type {Error} */ (e).message}`);
      return 1;
    }
    if (baseNodeSet.has(id)) {
      console.error(`[kb-cli node rm] 拒绝删除必需节点: ${id}（会破坏校验）`);
      return 1;
    }
    nodes.delete(id);
  }

  const candidate = doc.toString();

  /** @type {object} */
  let topologyData;
  try {
    topologyData = /** @type {object} */ (parseYaml(candidate));
  } catch (e) {
    console.error(`[kb-cli node] 生成的 YAML 解析失败: ${/** @type {Error} */ (e).message}`);
    return 1;
  }

  const errors = [...validateTopologySchema(topologyData), ...validateTopologyExtended(topologyData)];
  if (errors.length > 0) {
    for (const e of errors) console.error(`✗ ${e}`);
    return 1;
  }

  try {
    // 安全写：非 git 托管时覆盖前自动备份 .bak-<时间戳>。
    writeTopologySafely(topologyFile, candidate);
  } catch (e) {
    console.error(`[kb-cli node] 写入拓扑文件失败: ${/** @type {Error} */ (e).message}`);
    return 1;
  }

  return 0;
}
