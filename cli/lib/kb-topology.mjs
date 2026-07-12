#!/usr/bin/env node
/**
 * @file kb-topology.mjs — `.kb-topology.yaml` 的唯一解析入口
 * @module cli/lib/kb-topology
 *
 * 作为 topology 的唯一解析入口：其余消费方（doctor / check / 测试）共享此模块，不重复实现解析。
 * Phase 1 只做加载 + schema 校验；resolve/render/flow 属 Phase 2。
 *
 * 加载策略：env `X_KB_CONFIG`（存在则）覆盖 → 宿主根 `.kb-topology.yaml`（运行时实体）
 * → 回退 `.kb-topology.example.yaml`（提交模板）。
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve, join, dirname, isAbsolute } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { findRepoRoot, repoRoot } from './kb-paths.mjs';
import { expandExtends } from './kb-topology-extends.mjs';

/** @param {object} topology @returns {string} 调度器节点 id */
export function getRouterId(topology) {
  return topology?.cli?.router ?? 'kb-routing'; // boundary-allow
}

/** @param {object} topology @returns {Set<string>} 虚拟 hop 节点集（含调度器 id，供 hop 合法性判断） */
export function getVirtualNodes(topology) {
  const skills = new Set(Object.keys(topology?.skills ?? {}));
  const router = getRouterId(topology);
  const nodes = new Set();
  for (const chain of topology?.cli?.flow?.chains ?? []) {
    for (const hop of chain?.hops ?? []) nodes.add(hop);
  }
  for (const machine of topology?.cli?.flow?.machines ?? []) {
    for (const [key, st] of Object.entries(machine?.states ?? {})) {
      // effective node = state.node ?? key：state 是流程位置（key 唯一），node 是它运行的 skill。
      // 别名 state（如 kb-plan-reprise:{node:kb-plan}）计入的是 kb-plan（随后被下方过滤剔除），
      // 别名 key 本身不污染虚拟集；无 node 的真正虚拟 state key（如 external-sources）仍照常计入。
      nodes.add((st && typeof st === 'object' && st.node) ? st.node : key);
    }
  }
  for (const id of [...nodes]) {
    if (!id || skills.has(id) || id === router || id === 'skip' || id === 'skills') nodes.delete(id);
  }
  nodes.add(router);
  return nodes;
}

/**
 * 调用方上下文覆盖：env `X_KB_CONFIG` 指定运行时拓扑文件位置（相对路径按宿主根解析）。
 * 返回覆盖的绝对路径；未设置返回 null。属通用 caller-context 覆盖（AGENTS.md 允许「外侧覆盖」），
 * 只承载「文件在哪」，不含任何宿主专属语义。参照 x-basalt 的 `X_BASALT_DIR`。
 *
 * @param {string} [root=repoRoot]
 * @returns {string|null}
 */
export function envTopologyOverride(root = repoRoot) {
  const override = process.env.X_KB_CONFIG;
  if (!override || override.trim() === '') return null;
  return isAbsolute(override) ? override : resolve(root, override);
}

/** `.kb-topology.yaml`（运行时实体，gitignored）绝对路径；env `X_KB_CONFIG` 覆盖优先（写动词的默认落盘目标）。 */
export const topologyPath = envTopologyOverride() ?? resolve(repoRoot, '.kb-topology.yaml');

/** `.kb-topology.example.yaml`（提交模板，消费方可 copy 为 topologyPath 后扩展） */
export const exampleTopologyPath = resolve(repoRoot, '.kb-topology.example.yaml');

/** `.kb-topology.base.yaml`（基础生产真相源，被 example 与运行时实体通过 extends 继承） */
export const baseTopologyPath = resolve(repoRoot, '.kb-topology.base.yaml');

/**
 * 成员 skill 的 canonical id 列表 —— 从加载后的 topology skills 段派生（唯一真相源）。
 * skills 段只含成员节点；调度器与虚拟 hop 不在其中。
 *
 * @param {object} topology
 * @returns {string[]}
 */
export function getMemberIds(topology) {
  return Object.keys(topology?.skills ?? {});
}

/** schema 要求的顶层段 */
export const REQUIRED_TOP_LEVEL_KEYS = [
  'version',
  'skills',
  'cli',
];

/**
 * @typedef {object} TopologyLoadResult
 * @property {boolean} ok
 * @property {object|null} data - 解析成功时的拓扑对象
 * @property {string[]} errors - 解析或 schema 校验错误
 * @property {boolean} [missing] - 文件不存在
 * @property {boolean} [malformed] - YAML 解析失败
 */

/**
 * 校验 topology 对象 schema（枚举性结构，不含运行时 resolve）。
 *
 * @param {unknown} data
 * @returns {string[]} 错误列表；空数组表示通过
 */
export function validateTopologySchema(data) {
  const errors = [];
  if (!data || typeof data !== 'object') {
    errors.push('topology 根节点必须是对象');
    return errors;
  }
  /** @type {Record<string, unknown>} */
  const root = /** @type {Record<string, unknown>} */ (data);

  for (const key of REQUIRED_TOP_LEVEL_KEYS) {
    if (!(key in root)) errors.push(`缺少顶层键: ${key}`);
  }

  if (root.version !== 2) {
    errors.push(`version 必须为 2，当前: ${String(root.version)}`);
  }

  const skills = root.skills;
  if (skills && typeof skills === 'object') {
    const knownKinds = ['skill', 'prompt', 'script'];
    const nodeMap = /** @type {Record<string, unknown>} */ (skills);
    for (const id of Object.keys(nodeMap)) {
      const n = nodeMap[id];
      if (!n || typeof n !== 'object') continue;
      /** @type {Record<string, unknown>} */
      const entry = /** @type {Record<string, unknown>} */ (n);
      if (!('kind' in entry)) {
        errors.push(`skills.${id} 缺少字段: kind`);
        continue;
      }
      const kind = String(entry.kind);
      if (!knownKinds.includes(kind)) {
        errors.push(`skills.${id} kind 非法: ${kind}（合法值: ${knownKinds.join(', ')}）`);
        continue;
      }

      if (kind === 'skill') {
        if (entry.ref !== id) {
          errors.push(`skills.${id} ref 必须等于自身 id（期望 ${id}，当前: ${String(entry.ref)}）`);
        }
        for (const field of ['responsibility', 'io', 'constraint_dimension', 'entry_signals']) {
          if (!(field in entry)) errors.push(`skills.${id} 缺少字段: ${field}`);
        }
      } else if (kind === 'prompt') {
        const hasPayload = entry.payload !== undefined && String(entry.payload).trim() !== '';
        const hasPath = entry.path !== undefined && String(entry.path).trim() !== '';
        if (!hasPayload && !hasPath) {
          errors.push(`skills.${id} kind:prompt 需 payload 或 path 其一非空`);
        } else if (hasPayload && hasPath) {
          errors.push(`skills.${id} kind:prompt 的 payload 与 path 不可同时给出`);
        }
      } else if (kind === 'script') {
        if (!entry.run || String(entry.run).trim() === '') {
          errors.push(`skills.${id} kind:script 缺少或为空: run`);
        }
      }

      // gate 仅 script 可带
      if ('gate' in entry && kind !== 'script') {
        errors.push(`skills.${id} gate 仅允许 kind:script，当前 kind:${kind}`);
      }
      if (entry.gate === true) {
        if (!entry.enforce || !['soft', 'hook'].includes(String(entry.enforce))) {
          errors.push(`skills.${id} gate:true 但 enforce 缺失或非法（须为 soft 或 hook）`);
        }
      }
      if (entry.gates !== undefined && !Array.isArray(entry.gates)) {
        errors.push(`skills.${id}.gates 必须为数组`);
      } else {
        for (const gate of entry.gates ?? []) {
          if (!gate || typeof gate !== 'object' || Array.isArray(gate)) {
            errors.push(`skills.${id}.gate 必须是对象`);
            continue;
          }
          if (!Array.isArray(entry.sub_modes) || !entry.sub_modes.includes(gate.sub_mode)) {
            errors.push(`skills.${id}.gates sub_mode ${String(gate.sub_mode)} 不在 sub_modes 中`);
          }
          if (!['soft', 'hook'].includes(String(gate.enforce))) {
            errors.push(`skills.${id}.gates enforce 缺失或非法（须为 soft 或 hook）`);
          }
        }
      }
    }
  }

  const cli = /** @type {Record<string, any>} */ (root.cli ?? {});
  if (!cli.router) errors.push('cli.router 必填');
  const hasChainsArray = Array.isArray(cli.flow?.chains);
  const hasMachinesArray = Array.isArray(cli.flow?.machines);
  if (!cli.flow || (!hasChainsArray && !hasMachinesArray)) {
    // 并存期：chains 或 machines 至少一个为数组即可；两者都缺/都非数组才报错。
    errors.push('cli.flow 须含 chains 或 machines 数组');
  }
  if (!Array.isArray(cli.scenarios)) errors.push('cli.scenarios 必填且须为数组');
  const chainIds = new Set();
  for (const c of cli.flow?.chains ?? []) {
      if (!c?.id) errors.push('cli.flow.chains 条目缺少 id');
      else if (chainIds.has(c.id)) errors.push(`cli.flow.chains id 重复: ${c.id}`);
      else chainIds.add(c.id);
      if (!Array.isArray(c?.hops) || c.hops.length < 2) {
        errors.push(`cli.flow.chains.${c?.id ?? '?'} hops 必须 ≥2 跳`);
      }
  }
  const skillIds = new Set(Object.keys(/** @type {Record<string, unknown>} */ (skills ?? {})));
  const router = getRouterId(root);
  const reserved = new Set([router, 'skip', 'skills']);
  for (const id of skillIds) if (reserved.has(id)) errors.push(`skills id ${id} 为保留 id`);
  const virtual = getVirtualNodes(root);
  virtual.delete(router);
  const directHops = new Set([...skillIds, ...virtual]);
  for (const id of chainIds) {
    if (reserved.has(id)) errors.push(`chain id ${id} 为保留 id`);
    if (directHops.has(id)) errors.push(`chain id ${id} 与直接 hop id 碰撞`);
  }

  // machines（statechart）结构校验——本层只查结构形状（三态互斥/非空/引用形状），
  // 不做可达性/终止性/引用目标存在性深层校验（Task 1.2 负责）。
  const machineIds = new Set();
  for (const m of cli.flow?.machines ?? []) {
    if (!m?.id) { errors.push('cli.flow.machines 条目缺少 id'); continue; }
    const mid = m.id;
    if (machineIds.has(mid)) errors.push(`cli.flow.machines id 重复: ${mid}`);
    else machineIds.add(mid);
    if (reserved.has(mid)) errors.push(`machine id ${mid} 为保留 id`);
    if (directHops.has(mid)) errors.push(`machine id ${mid} 与直接 hop id 碰撞`);
    if (chainIds.has(mid)) errors.push(`machine id ${mid} 与 chain id 重复`);

    const hasInitial = typeof m.initial === 'string' && m.initial.trim() !== '';
    if (!hasInitial) errors.push(`machines.${mid} 缺少 initial`);

    const states = m.states;
    const statesOk = !!states && typeof states === 'object' && !Array.isArray(states);
    if (!statesOk) {
      errors.push(`machines.${mid} states 必须是对象`);
      continue;
    }
    if (hasInitial && !(m.initial in states)) {
      errors.push(`machines.${mid} initial ${m.initial} 不在 states 中`);
    }
    for (const key of Object.keys(states)) {
      const st = /** @type {Record<string, unknown>} */ (states[key]);
      const stOk = !!st && typeof st === 'object' && !Array.isArray(st);
      const hasNext = stOk && 'next' in st;
      const hasBranches = stOk && 'branches' in st;
      const isFinal = stOk && st.final === true;
      const n = (hasNext ? 1 : 0) + (hasBranches ? 1 : 0) + (isFinal ? 1 : 0);
      // node 与 next/branches/final 正交（不参与三态互斥计数）：state key 是流程位置，
      // node 是它运行的 skill（缺省 = key）。仅校验「若给出则须是非空字符串」。
      if (stOk && 'node' in st && (typeof st.node !== 'string' || st.node.trim() === '')) {
        errors.push(`machines.${mid}.states.${key} node 必须是非空字符串`);
      }
      if (!stOk || n !== 1) {
        errors.push(`machines.${mid}.states.${key} 须恰为 next / branches / final 之一`);
        continue;
      }
      if (hasNext) {
        if (typeof st.next !== 'string' || st.next.trim() === '') {
          errors.push(`machines.${mid}.states.${key} next 必须是非空字符串`);
        }
      } else if (hasBranches) {
        if (!Array.isArray(st.branches) || st.branches.length === 0) {
          errors.push(`machines.${mid}.states.${key} branches 必须是非空数组`);
        } else {
          st.branches.forEach((br, i) => {
            const whenOk = br && typeof br.when === 'string' && br.when.trim() !== '';
            if (!whenOk) errors.push(`machines.${mid}.states.${key} branches[${i}] 缺少 when`);
            const brHasNext = !!br && typeof br.next === 'string' && br.next.trim() !== '';
            const brIsFinal = !!br && br.final === true;
            const brN = (brHasNext ? 1 : 0) + (brIsFinal ? 1 : 0);
            if (brN !== 1) errors.push(`machines.${mid}.states.${key} branches[${i}] 须恰有 next 或 final`);
          });
        }
      }
    }
  }

  for (const scenario of cli.scenarios ?? []) {
    const name = scenario?.id ?? '?';
    if (!scenario?.label) errors.push(`cli.scenarios.${name} 缺少 label`);
    if (scenario?.category === '短路型' && scenario?.route_to !== 'skip') {
      errors.push(`cli.scenarios.${name} 短路型必须 route_to: skip`);
    }
    if (scenario?.route_to === 'skip' && scenario?.category !== '短路型') {
      errors.push(`cli.scenarios.${name} route_to: skip 仅允许短路型`);
    }
    if (
      scenario?.route_to !== 'skip'
      && !directHops.has(scenario?.route_to)
      && !chainIds.has(scenario?.route_to)
      && !machineIds.has(scenario?.route_to)
    ) {
      errors.push(`cli.scenarios.${name} route_to ${String(scenario?.route_to)} 未声明`);
    }
  }

  return errors;
}

/**
 * 按 cwd 定位宿主根并返回拓扑实体路径（优先 `.kb-topology.yaml`，缺失回退 `.kb-topology.example.yaml`）。
 *
 * @param {string} [start=process.cwd()]
 * @returns {string}
 */
export function resolveTopologyPath(start = process.cwd()) {
  const root = findRepoRoot(start);
  // env 覆盖优先，但仅当目标存在才采用：全局 $PROFILE 里的 X_KB_CONFIG 会对所有仓库生效，
  // 存在性守卫让没有该实体的仓库自然回退到自身根 `.kb-topology.yaml` / example（防外部 env 污染）。
  const override = envTopologyOverride(root);
  if (override && existsSync(override)) return override;
  const livePath = join(root, '.kb-topology.yaml');
  if (existsSync(livePath)) return livePath;
  return join(root, '.kb-topology.example.yaml');
}

/**
 * 从指定路径加载并校验拓扑文件。
 * 不传 filePath 时优先读宿主根 `.kb-topology.yaml`，缺失则回退 `.kb-topology.example.yaml`。
 *
 * @param {string} [filePath]
 * @returns {TopologyLoadResult}
 */
export function loadTopology(filePath) {
  const activePath = filePath ?? resolveTopologyPath();
  if (!existsSync(activePath)) {
    return { ok: false, data: null, errors: [`拓扑文件不存在: ${activePath}`], missing: true };
  }
  let raw;
  try {
    raw = readFileSync(activePath, 'utf-8');
  } catch (e) {
    return {
      ok: false,
      data: null,
      errors: [`读取拓扑文件失败: ${/** @type {Error} */ (e).message}`],
      malformed: true,
    };
  }
  let data;
  try {
    data = parseYaml(raw);
  } catch (e) {
    return {
      ok: false,
      data: null,
      errors: [`拓扑文件 YAML 解析失败: ${/** @type {Error} */ (e).message}`],
      malformed: true,
    };
  }
  // extends 展开须在 schema 校验之前：派生文件可只写 extends + 扩展，展开后才满足强制段
  try {
    data = expandExtends(data, dirname(activePath));
  } catch (e) {
    return {
      ok: false,
      data: null,
      errors: [`extends 展开失败: ${/** @type {Error} */ (e).message}`],
      malformed: true,
    };
  }
  const schemaErrors = validateTopologySchema(data);
  if (schemaErrors.length > 0) {
    return { ok: false, data: /** @type {object} */ (data), errors: schemaErrors, malformed: true };
  }
  return { ok: true, data: /** @type {object} */ (data), errors: [] };
}

/**
 * 解析拓扑文件（便捷入口：成功返回 data，失败抛错）。
 * 不传 filePath 时使用 resolveTopologyPath() 的优先→回退策略。
 *
 * @param {string} [filePath]
 * @returns {object}
 */
export function parseTopology(filePath) {
  const result = loadTopology(filePath);
  if (!result.ok) {
    throw new Error(result.errors.join('; '));
  }
  return /** @type {object} */ (result.data);
}
