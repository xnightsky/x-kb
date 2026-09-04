#!/usr/bin/env node
/**
 * @file kb-topology.mjs — `.kb-topology.yaml` 的唯一解析入口
 * @module cli/lib/kb-topology
 *
 * 作为 topology 的唯一解析入口：其余消费方（doctor / check / 测试）共享此模块，不重复实现解析。
 * Phase 1 只做加载 + schema 校验；resolve/flow 属 Phase 2。
 *
 * 加载策略：env `X_KB_DIR`（其下 `.kb-topology.yaml` 存在则）覆盖 → 宿主根 `.kb-topology.yaml`（运行时实体）
 * → 回退 `.kb-topology.example.yaml`（提交模板）。
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve, join, dirname, isAbsolute } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { findRepoRoot, repoRoot } from './kb-paths.mjs';
import { expandExtends } from './kb-topology-extends.mjs';
import { buildVarMap, interpolateVars } from './kb-topology-vars.mjs';
import { INJECTION_KINDS } from '../../extension/core/injection-capability.mjs';

/** @param {object} topology @returns {string} 调度器节点 id */
export function getRouterId(topology) {
  return topology?.cli?.router ?? 'kb-routing'; // boundary-allow
}

/** KB 路由是否启用（总闸；cli.enable 默认 true，仅显式 false 关闭）。 */
export function isKbEnabled(topology) {
  return topology?.cli?.enable !== false;
}

/** 召回 trace 是否启用（观测开关；cli.trace.enable 默认 false，仅显式 true 开启——与总闸默认相反）。 */
export function isTraceEnabled(topology) {
  return topology?.cli?.trace?.enable === true;
}

/** 启用中的场景（per-scenario enable 默认 true，仅显式 false 剔除）。 */
export function getEnabledScenarios(topology) {
  return (topology?.cli?.scenarios ?? []).filter((s) => s?.enable !== false);
}

/** @param {object} topology @returns {Set<string>} 虚拟 hop 节点集（含调度器 id，供 hop 合法性判断） */
export function getVirtualNodes(topology) {
  // concrete 节点集 = cli.nodes 段（节点注册表）；states 里 effective node 落在此集外的即虚拟 hop。
  const nodeSet = new Set(Object.keys(topology?.cli?.nodes ?? {}));
  const router = getRouterId(topology);
  const nodes = new Set();
  for (const machine of topology?.cli?.flow?.machines ?? []) {
    for (const [key, st] of Object.entries(machine?.states ?? {})) {
      // effective node = state.node ?? key：state 是流程位置（key 唯一），node 是它运行的目标。
      // 别名 state（如 kb-plan-reprise:{node:kb-plan}）计入的是 kb-plan（随后被下方过滤剔除），
      // 别名 key 本身不污染虚拟集；无 node 的真正虚拟 state key（如 external-sources）仍照常计入。
      nodes.add((st && typeof st === 'object' && st.node) ? st.node : key);
    }
  }
  // 快照副本：循环体内会 nodes.delete(id)，不能直接迭代原 Set
  // oxlint-disable-next-line no-useless-spread
  for (const id of [...nodes]) {
    if (!id || nodeSet.has(id) || id === router || id === 'skip' || id === 'nodes' || id === 'skills') nodes.delete(id);
  }
  nodes.add(router);
  return nodes;
}

/** 运行时拓扑实体文件名（config 目录内的固定入口；未来可在同目录追加更多配置文件）。 */
export const TOPOLOGY_FILENAME = '.kb-topology.yaml';

/** 提交模板文件名（消费方 copy 为 TOPOLOGY_FILENAME 后扩展；也是无运行时实体时的最后回退）。 */
export const EXAMPLE_TOPOLOGY_FILENAME = '.kb-topology.example.yaml';

/**
 * 调用方上下文覆盖：env `X_KB_DIR` 指定运行时配置**目录**（相对路径按宿主根解析），
 * 拓扑实体取该目录下的 `.kb-topology.yaml`。返回覆盖的绝对文件路径；未设置返回 null。
 * 属通用 caller-context 覆盖（AGENTS.md 允许「外侧覆盖」），只承载「配置在哪」，不含任何宿主专属语义。
 * 目录语义（而非单文件）便于将来在同目录内放置更多配置/更新。参照 x-basalt 的 `X_BASALT_DIR`。
 *
 * @param {string} [root=repoRoot]
 * @returns {string|null}
 */
export function envTopologyOverride(root = repoRoot) {
  const dir = process.env.X_KB_DIR;
  if (!dir || dir.trim() === '') return null;
  const absDir = isAbsolute(dir) ? dir : resolve(root, dir);
  return join(absDir, TOPOLOGY_FILENAME);
}

/** `.kb-topology.yaml`（运行时实体，gitignored）绝对路径；env `X_KB_DIR` 覆盖优先（写动词的默认落盘目标）。 */
export const topologyPath = envTopologyOverride() ?? resolve(repoRoot, TOPOLOGY_FILENAME);

/** `.kb-topology.example.yaml`（提交模板，消费方可 copy 为 topologyPath 后扩展） */
export const exampleTopologyPath = resolve(repoRoot, EXAMPLE_TOPOLOGY_FILENAME);

/** `.kb-topology.base.yaml`（基础生产真相源，被 example 与运行时实体通过 extends 继承） */
export const baseTopologyPath = resolve(repoRoot, '.kb-topology.base.yaml');

/**
 * 成员 skill 的 canonical id 列表 —— 从加载后的 topology root skills 段派生（skill 配置层）。
 * root skills 是 kb-* 成员的配置注册表（sub_modes/gates 等）；调度器与虚拟 hop 不在其中。
 * 别名 `getSkillIds`（语义更准）。
 *
 * @param {object} topology
 * @returns {string[]}
 */
export function getMemberIds(topology) {
  return Object.keys(topology?.skills ?? {});
}

/** @see getMemberIds —— skill 配置 id（root skills 段 keys）。 */
export const getSkillIds = getMemberIds;

/**
 * 可路由节点 id 列表 —— cli.nodes 段 keys（节点注册表；flow.states 与 scenarios.route_to 可引用的具体 hop）。
 * 与 getSkillIds 正交：base 里两者恰好都=9 个 kb-*，但派生文件的业务节点只进 cli.nodes、不进 root skills。
 *
 * @param {object} topology
 * @returns {string[]}
 */
export function getNodeIds(topology) {
  return Object.keys(topology?.cli?.nodes ?? {});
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

  // 层① root skills = skill 配置（自由形态，不遵守 node 规范）：只轻校验 sub_modes/gates 形状，
  // 不校验 kind/载入（那是 cli.nodes 的事）。未知字段放行（前向兼容）。gate.sub_mode 须落在同条 sub_modes 内。
  const skills = root.skills;
  if (skills !== undefined && (typeof skills !== 'object' || Array.isArray(skills))) {
    errors.push('skills 必须是对象');
  } else if (skills && typeof skills === 'object') {
    const skillMap = /** @type {Record<string, unknown>} */ (skills);
    for (const id of Object.keys(skillMap)) {
      const s = skillMap[id];
      if (!s || typeof s !== 'object' || Array.isArray(s)) {
        errors.push(`skills.${id} 必须是对象`);
        continue;
      }
      /** @type {Record<string, unknown>} */
      const entry = /** @type {Record<string, unknown>} */ (s);
      if ('sub_modes' in entry && !Array.isArray(entry.sub_modes)) {
        errors.push(`skills.${id}.sub_modes 必须是数组`);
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

  // 层② cli.nodes = 节点注册表（遵守 node 规范：kind + 载入目标 + args + gate）。
  const nodes = cli.nodes;
  if (nodes === undefined || typeof nodes !== 'object' || Array.isArray(nodes)) {
    errors.push('cli.nodes 必填且须为对象');
  } else {
    const knownKinds = ['skill', 'prompt', 'script'];
    const nodeMap = /** @type {Record<string, unknown>} */ (nodes);
    for (const id of Object.keys(nodeMap)) {
      const n = nodeMap[id];
      if (!n || typeof n !== 'object') continue;
      /** @type {Record<string, unknown>} */
      const entry = /** @type {Record<string, unknown>} */ (n);
      if (!('kind' in entry)) {
        errors.push(`cli.nodes.${id} 缺少字段: kind`);
        continue;
      }
      const kind = String(entry.kind);
      if (!knownKinds.includes(kind)) {
        errors.push(`cli.nodes.${id} kind 非法: ${kind}（合法值: ${knownKinds.join(', ')}）`);
        continue;
      }
      if (kind === 'skill') {
        // 安装式：引用已装 skill；ref 须等于自身 id（职责/IO 等元数据归 root skills 配置，不在节点上）。
        if (entry.ref !== id) {
          errors.push(`cli.nodes.${id} ref 必须等于自身 id（期望 ${id}，当前: ${String(entry.ref)}）`);
        }
      } else if (kind === 'prompt') {
        const hasPayload = entry.payload !== undefined && String(entry.payload).trim() !== '';
        const hasPath = entry.path !== undefined && String(entry.path).trim() !== '';
        if (!hasPayload && !hasPath) {
          errors.push(`cli.nodes.${id} kind:prompt 需 payload 或 path 其一非空`);
        } else if (hasPayload && hasPath) {
          errors.push(`cli.nodes.${id} kind:prompt 的 payload 与 path 不可同时给出`);
        }
      } else if (kind === 'script') {
        if (!entry.run || String(entry.run).trim() === '') {
          errors.push(`cli.nodes.${id} kind:script 缺少或为空: run`);
        }
      }
      if ('args' in entry && (typeof entry.args !== 'object' || entry.args === null || Array.isArray(entry.args))) {
        errors.push(`cli.nodes.${id}.args 必须是对象`);
      }
      // gate 仅 script 可带
      if ('gate' in entry && kind !== 'script') {
        errors.push(`cli.nodes.${id} gate 仅允许 kind:script，当前 kind:${kind}`);
      }
      if (entry.gate === true) {
        if (!entry.enforce || !['soft', 'hook'].includes(String(entry.enforce))) {
          errors.push(`cli.nodes.${id} gate:true 但 enforce 缺失或非法（须为 soft 或 hook）`);
        }
      }
    }
  }

  if ('enable' in cli && typeof cli.enable !== 'boolean') {
    errors.push('cli.enable 必须是布尔');
  }
  if ('trace' in cli) {
    const trace = cli.trace;
    if (!trace || typeof trace !== 'object' || Array.isArray(trace)) {
      errors.push('cli.trace 必须是对象');
    } else {
      if ('enable' in trace && typeof trace.enable !== 'boolean') errors.push('cli.trace.enable 必须是布尔');
      if ('path' in trace && typeof trace.path !== 'string') errors.push('cli.trace.path 必须是字符串');
      if ('maxBytes' in trace && (typeof trace.maxBytes !== 'number' || trace.maxBytes < 0)) errors.push('cli.trace.maxBytes 必须是非负数值（0 = 关闭轮转）');
    }
  }
  if ('hook' in cli) {
    const hook = cli.hook;
    if (!hook || typeof hook !== 'object' || Array.isArray(hook)) {
      errors.push('cli.hook 必须是对象');
    } else if ('injection' in hook) {
      const inj = hook.injection;
      if (!inj || typeof inj !== 'object' || Array.isArray(inj)) {
        errors.push('cli.hook.injection 必须是对象');
      } else {
        // policyVersion 为兄弟标量；其余键须是已知 kind。
        if ('policyVersion' in inj && typeof inj.policyVersion !== 'string') {
          errors.push('cli.hook.injection.policyVersion 必须是字符串');
        }
        // kind 枚举以能力矩阵为唯一真相源（不再另维护硬编码清单）。
        const KNOWN_KINDS = INJECTION_KINDS;
        for (const k of Object.keys(inj)) {
          if (k === 'policyVersion') continue;
          if (!KNOWN_KINDS.includes(k)) { errors.push(`cli.hook.injection 未知 kind: ${k}`); continue; }
          const kc = inj[k];
          if (!kc || typeof kc !== 'object' || Array.isArray(kc)) {
            errors.push(`cli.hook.injection.${k} 必须是对象`); continue;
          }
          if ('enabled' in kc && typeof kc.enabled !== 'boolean') {
            errors.push(`cli.hook.injection.${k}.enabled 必须是布尔`);
          }
          if ('override' in kc && !Array.isArray(kc.override)) {
            errors.push(`cli.hook.injection.${k}.override 必须是数组`);
          }
          for (const o of (Array.isArray(kc.override) ? kc.override : [])) {
            if (!o || typeof o !== 'object' || Array.isArray(o)) {
              errors.push(`cli.hook.injection.${k}.override 条目必须是对象`); continue;
            }
            if (!o.when || typeof o.when !== 'object' || Array.isArray(o.when)) {
              errors.push(`cli.hook.injection.${k}.override 条目缺少 when 对象`);
            }
            if ('then' in o && (!o.then || typeof o.then !== 'object' || Array.isArray(o.then))) {
              errors.push(`cli.hook.injection.${k}.override 条目的 then 必须是对象`);
            }
            const allowedOverrideKeys = ['when', 'then'];
            for (const key of Object.keys(o)) {
              if (!allowedOverrideKeys.includes(key)) {
                errors.push(`cli.hook.injection.${k}.override 条目不明的顶层键 "${key}"（疑似平铺残留；应将字段移入 then）`);
              }
            }
          }
        }
      }
    }
  }
  if (!cli.router) errors.push('cli.router 必填');
  if (!cli.flow || !Array.isArray(cli.flow.machines)) {
    errors.push('cli.flow.machines 必填且须为数组');
  }
  if (!Array.isArray(cli.scenarios)) errors.push('cli.scenarios 必填且须为数组');
  const nodeIds = new Set(Object.keys(/** @type {Record<string, unknown>} */ (cli.nodes ?? {})));
  const router = getRouterId(root);
  const reserved = new Set([router, 'skip', 'nodes', 'skills']);
  for (const id of nodeIds) if (reserved.has(id)) errors.push(`cli.nodes id ${id} 为保留 id`);
  const virtual = getVirtualNodes(root);
  virtual.delete(router);
  const directHops = new Set([...nodeIds, ...virtual]);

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
    if (scenario && typeof scenario === 'object' && 'enable' in scenario && typeof scenario.enable !== 'boolean') {
      errors.push(`cli.scenarios.${name} enable 必须是布尔`);
    }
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
      && !machineIds.has(scenario?.route_to)
    ) {
      errors.push(`cli.scenarios.${name} route_to ${String(scenario?.route_to)} 未声明`);
    }
  }

  return errors;
}

/**
 * 按 cwd 定位宿主根并返回拓扑路径。
 * 默认优先运行时实体，缺失时回退 example；`X_KB_RUNTIME_TOPOLOGY_ONLY=1`
 * 时仅返回 override 或宿主根运行时实体路径，不回退 example。
 *
 * @param {string} [start=process.cwd()]
 * @param {{runtimeOnly?: boolean}} [opts] - 显式严格模式；环境变量为授权后 delegate 的等价入口。
 *   只认布尔 `true`，`'true'` 等非布尔真值不生效（误用会退化为可回退 example）。
 * @returns {string}
 */
export function resolveTopologyPath(start = process.cwd(), opts = {}) {
  const root = findRepoRoot(start);
  const runtimeOnly = opts.runtimeOnly === true || process.env.X_KB_RUNTIME_TOPOLOGY_ONLY === '1';
  // 普通模式下 env 覆盖仅当目标存在才采用：全局 $PROFILE 里的 X_KB_DIR 会对所有仓库生效，
  // 存在性守卫让无实体的覆盖目录自然回退。runtime-only 模式则保留显式缺失目标供 probe 报错。
  const override = envTopologyOverride(root);
  if (override && (runtimeOnly || existsSync(override))) return override;
  const livePath = join(root, TOPOLOGY_FILENAME);
  if (runtimeOnly || existsSync(livePath)) return livePath;
  return join(root, EXAMPLE_TOPOLOGY_FILENAME);
}

/**
 * 「无运行时拓扑、静默落回 example 模板」降级态检测 → 准确 WARN 文案（纯函数、零 I/O）。
 *
 * 为什么需要它：消费仓有 `.git` + `.kb-topology.example.yaml`（extends x-kb base）但无运行时
 * `.kb-topology.yaml` 时，`resolveTopologyPath()` 静默落回 example，`scenario`/`scenarios` 照样
 * exit 0 吐 x-kb 自家 base 场景、`resolved_path` 直指 x-kb 安装根——消费方以为在用本仓拓扑，实则
 * 召回的是 x-kb 自己的场景/知识，且零告警（比注入路径的断链更隐蔽：那个至少留 WARN）。本谓词把
 * 这条静默落回变成可判定事实，供 scenario/scenarios CLI 向 stderr 留一行准确 WARN（保 stdout 纯净）。
 * 与注入路径的 {@link classifyInjectionLoad}/`configDriveBrokenNote` 同族——「让静默变可观测」。
 *
 * 仅当 activePath 正是宿主根的 example 回退、且宿主根 ≠ x-kb 安装根（真外部消费仓）时告警：
 * x-kb 自身仓落回自带 example 是正常 dev 态（base 场景就是它自己的），不告警。
 *
 * @param {{activePath?:string, hostRoot?:string, kbRoot?:string}} [p]
 * @param {string} [p.activePath] - 当前生效拓扑文件绝对路径（resolveTopologyPath 的返回值）。
 * @param {string} [p.hostRoot] - 宿主仓根（findRepoRoot(cwd)）。
 * @param {string} [p.kbRoot] - x-kb 安装根（判定「是否外部消费仓」）。
 * @returns {string|null} 降级态 → WARN 文案；非降级态或缺参 → null（绝不抛错）。
 */
export function exampleFallbackNote({ activePath, hostRoot, kbRoot } = {}) {
  if (!activePath || !hostRoot) return null;
  // 生效拓扑不是「宿主根的 example 回退」→ 走的是运行时/override 实体，非降级。
  if (resolve(activePath) !== resolve(hostRoot, EXAMPLE_TOPOLOGY_FILENAME)) return null;
  // x-kb 自身仓落回自带 example：base 场景即它自己的知识，正常 dev 态，不告警。
  if (kbRoot && resolve(hostRoot) === resolve(kbRoot)) return null;
  return `⚠ [x-kb] 此 cwd（${hostRoot}）无运行时 ${TOPOLOGY_FILENAME}，正静默落回 x-kb 自带模板 ${EXAMPLE_TOPOLOGY_FILENAME}（extends x-kb base）——本次召回的是 x-kb 自己的场景/知识，非本仓拓扑。若本仓已接入 x-kb，请在此建 ${TOPOLOGY_FILENAME}；若本仓未接入 x-kb，请忽略本次召回结果`;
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
  // 变量插值须在 extends 展开之前：`extends` 路径本身可含 ${X_KB_HOME}（跨仓引 base），
  // 且无 extends 的运行时文件其 path:/run: 里的 ${REPO_ROOT} 也要在此就地解析。
  // 变量为 run-global 常量，故顶层文件在此替换、各 base 在 expandExtends 内替换，覆盖全部。
  const vars = buildVarMap();
  try {
    data = interpolateVars(data, vars);
  } catch (e) {
    return {
      ok: false,
      data: null,
      errors: [`拓扑变量插值失败: ${/** @type {Error} */ (e).message}`],
      malformed: true,
    };
  }
  // extends 展开须在 schema 校验之前：派生文件可只写 extends + 扩展，展开后才满足强制段
  try {
    data = expandExtends(data, dirname(activePath), 0, new Set(), vars);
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
