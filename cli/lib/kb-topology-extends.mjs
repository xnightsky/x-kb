/**
 * @file kb-topology-extends.mjs — topology extends 继承的合并与展开纯逻辑
 * @module cli/lib/kb-topology-extends
 *
 * 合并语义逐段写死（见 docs/design/2026-07-10-topology-extends-inheritance.md）：
 * 迁移期同时保留 legacy 段合并，并维护双桶字段，避免 extends 展开丢失 upconvert 结果。
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { parse as parseYaml } from 'yaml';

const MAX_EXTENDS_DEPTH = 5;

/**
 * 将 legacy 根级 topology 加法式转换为 `skills` / `cli` 双桶。
 * legacy 键存在时以其为迁移期权威源刷新对应桶；完全无 legacy 键时不改写。
 *
 * @param {object} data 待转换 topology
 * @returns {object} 转换后的 topology
 */
export function upconvertLegacy(data) {
  if (!data || typeof data !== 'object') return data;
  let out = data;
  if (data.nodes) {
    const skills = structuredClone(data.nodes);
    for (const gate of data.human_gates ?? []) {
      if (!skills[gate.skill]) continue;
      skills[gate.skill].gates ??= [];
      skills[gate.skill].gates.push({ sub_mode: gate.stage, enforce: gate.enforce, note: gate.note });
    }
    out = { ...out, skills };
  }
  const legacyCliKeys = ['router', 'render', 'edges', 'chains', 'scenarios', 'l0_short_circuit'];
  if (legacyCliKeys.some((key) => key in data)) {
    const chains = structuredClone(data.chains ?? []);
    const scenarios = (data.scenarios ?? []).map((scenario) => {
      const converted = { ...scenario };
      const hops = Array.isArray(converted.chain) ? converted.chain : [];
      delete converted.chain;
      if (hops.length === 1) converted.route_to = hops[0];
      if (hops.length > 1) {
        const baseId = `legacy-scenario-${converted.id}`;
        const sameHops = (chain) => Array.isArray(chain.hops)
          && chain.hops.length === hops.length
          && chain.hops.every((hop, index) => hop === hops[index]);
        let id = baseId;
        const existing = chains.find((chain) => chain.id === id);
        if (existing && !sameHops(existing)) {
          let suffix = 2;
          while (chains.some((chain) => chain.id === `${baseId}-${suffix}`)) suffix++;
          id = `${baseId}-${suffix}`;
        }
        if (!chains.some((chain) => chain.id === id)) chains.push({ id, hops: [...hops] });
        converted.route_to = id;
      }
      return converted;
    });
    for (const shortCircuit of data.l0_short_circuit ?? []) {
      const { detection: _detection, ...scenario } = shortCircuit;
      scenarios.push({ ...scenario, category: '短路型', route_to: 'skip' });
    }
    out = {
      ...out,
      cli: {
        router: data.router,
        ...(data.render === undefined ? {} : { render: structuredClone(data.render) }),
        flow: {
          graph: (data.edges ?? []).map(({ payload_fields: _payloadFields, ...edge }) => ({ ...edge })),
          chains,
        },
        scenarios,
      },
    };
  }
  return out;
}

/** 去重保序合并两个数组。 */
function dedupe(a = [], b = []) {
  const out = [];
  const seen = new Set();
  for (const v of [...a, ...b]) {
    const k = typeof v === 'object' ? JSON.stringify(v) : v;
    if (!seen.has(k)) { seen.add(k); out.push(v); }
  }
  return out;
}

const NODE_ARRAY_FIELDS = ['entry_signals', 'sub_modes'];

function mergeNodes(base = {}, derived = {}) {
  const out = { ...base };
  for (const [id, dn] of Object.entries(derived)) {
    if (!out[id]) { out[id] = dn; continue; }
    const merged = { ...out[id], ...dn };
    for (const f of NODE_ARRAY_FIELDS) {
      if (Array.isArray(out[id][f]) || Array.isArray(dn[f])) {
        merged[f] = dedupe(out[id][f] || [], dn[f] || []);
      }
    }
    out[id] = merged;
  }
  return out;
}

/** 逐字段判定两个 gate 是否内容完全相同（sub_mode + enforce + note 全等）。 */
function gatesEqual(a, b) {
  return a.sub_mode === b.sub_mode && a.enforce === b.enforce && (a.note ?? null) === (b.note ?? null);
}

/**
 * `skills.<id>.gates` 治理锁：同 `sub_mode` 且内容完全相同（sub_mode+enforce+note 全等）
 * → 视为共享祖先经 diamond 多路径到达同一声明，静默幂等 no-op（保留 base 那份，不报错不重复追加）；
 * 同 `sub_mode` 但内容不同 → 视为真实覆盖冲突，报错。新 `sub_mode` 的 gate 可追加。
 * 没有 soft/hook 强弱排序——gate 没有可覆盖的概念，不为旧 `overridable` 语义开特例。
 */
function mergeSkillGates(id, base = [], derived = []) {
  const bySubMode = new Map(base.map((g) => [g.sub_mode, g]));
  const errors = [];
  const out = [...base];
  for (const dg of derived) {
    const existing = bySubMode.get(dg.sub_mode);
    if (existing) {
      if (gatesEqual(existing, dg)) continue; // diamond 幂等：同一祖先声明经多路径到达，静默 no-op
      errors.push(`skills.${id}.gates sub_mode ${dg.sub_mode} 重复声明且内容冲突（治理锁：同 sub_mode 不同内容禁止再声明）`);
      continue;
    }
    out.push(dg);
    bySubMode.set(dg.sub_mode, dg);
  }
  return { gates: out, errors };
}

/**
 * `skills` 桶合并（新结构）：`kind` 不可跨继承改变（冲突则报错、拒绝该 id 的派生覆盖）；
 * `entry_signals`/`sub_modes` 去重追加；`gates` 按 `sub_mode` 治理锁合并；其余标量派生覆盖。
 * 派生造成的节点形态混合（如 payload+path 并存）不在此重复实现 schema，由最终
 * `validateTopologySchema` 兜底报错。
 *
 * @returns {{ skills: object, errors: string[] }}
 */
function mergeSkills(base = {}, derived = {}) {
  const out = { ...base };
  const errors = [];
  for (const [id, dn] of Object.entries(derived)) {
    const bn = out[id];
    if (!bn) { out[id] = dn; continue; }
    if (bn.kind !== undefined && dn.kind !== undefined && bn.kind !== dn.kind) {
      errors.push(`skills.${id} kind 不可跨继承改变（base=${bn.kind} derived=${dn.kind}）`);
      continue;
    }
    const merged = { ...bn, ...dn };
    for (const f of NODE_ARRAY_FIELDS) {
      if (Array.isArray(bn[f]) || Array.isArray(dn[f])) {
        merged[f] = dedupe(bn[f] || [], dn[f] || []);
      }
    }
    if (Array.isArray(bn.gates) || Array.isArray(dn.gates)) {
      const { gates, errors: gateErrors } = mergeSkillGates(id, bn.gates || [], dn.gates || []);
      merged.gates = gates;
      errors.push(...gateErrors);
    }
    out[id] = merged;
  }
  return { skills: out, errors };
}

/** 通用「按键 upsert 数组」：同键 → 覆盖标量 + 指定数组字段去重追加；新键追加。 */
function mergeKeyedList(base = [], derived = [], keyOf, arrayFields = []) {
  const map = new Map(base.map((x) => [keyOf(x), x]));
  const order = base.map((x) => keyOf(x));
  for (const d of derived) {
    const k = keyOf(d);
    if (map.has(k)) {
      const merged = { ...map.get(k), ...d };
      for (const f of arrayFields) {
        if (Array.isArray(map.get(k)[f]) || Array.isArray(d[f])) {
          merged[f] = dedupe(map.get(k)[f] || [], d[f] || []);
        }
      }
      map.set(k, merged);
    } else { map.set(k, d); order.push(k); }
  }
  return order.map((k) => map.get(k));
}

/** scenarios：整体覆盖保持原位置，新增追加末尾。 */
function mergeScenarios(base = [], derived = []) {
  const out = [...base];
  const idx = new Map(base.map((s, i) => [s.id, i]));
  for (const ds of derived) {
    if (idx.has(ds.id)) out[idx.get(ds.id)] = ds;
    else out.push(ds);
  }
  return out;
}

/**
 * `cli` 桶合并：禁止整体 spread 覆盖，逐子段分别合并——
 * `router` 标量派生覆盖；`render` 对象浅合并；`flow.graph`/`flow.chains` 按键 upsert；
 * `scenarios` 同 id 整项替换、新 id 追加末尾。
 */
function mergeCli(base = {}, derived = {}) {
  return {
    router: derived.router ?? base.router,
    render: { ...(base.render ?? {}), ...(derived.render ?? {}) },
    flow: {
      graph: mergeKeyedList(base.flow?.graph, derived.flow?.graph, (e) => `${e.from}|${e.to}|${e.kind}`),
      chains: mergeKeyedList(base.flow?.chains, derived.flow?.chains, (c) => c.id),
    },
    scenarios: mergeScenarios(base.scenarios, derived.scenarios),
  };
}

function mergeGates(base = [], derived = []) {
  const key = (g) => `${g.skill}|${g.stage}`;
  const map = new Map(base.map((g) => [key(g), g]));
  const order = base.map((g) => key(g));
  const errors = [];
  for (const dg of derived) {
    const k = key(dg);
    if (map.has(k)) {
      if (map.get(k).overridable === false) {
        errors.push(`human_gate ${dg.skill}/${dg.stage} 不可覆盖（overridable:false，治理锁）`);
        continue;
      }
      map.set(k, { ...map.get(k), ...dg });
    } else { map.set(k, dg); order.push(k); }
  }
  return { gates: order.filter((k) => map.has(k)).map((k) => map.get(k)), errors };
}

/**
 * 合并 base 与派生 topology（派生为覆盖端）。
 * @returns {{ data: object, errors: string[] }}
 */
export function mergeTopology(base, derived) {
  const errors = [];
  if (derived.version !== undefined && base.version !== undefined && derived.version !== base.version) {
    errors.push(`extends version 冲突：base=${base.version} derived=${derived.version}`);
  }
  const { gates, errors: gateErrors } = mergeGates(base.human_gates, derived.human_gates);
  errors.push(...gateErrors);
  const { skills, errors: skillErrors } = mergeSkills(base.skills, derived.skills);
  errors.push(...skillErrors);
  const data = {
    ...base,
    ...derived,
    version: base.version ?? derived.version,
    skills,
    cli: mergeCli(base.cli, derived.cli),
    // legacy 字段仅在输入真实拥有时继续合并，避免纯双桶展开制造 stale 镜像。
    ...(('virtual_nodes' in base || 'virtual_nodes' in derived) ? { virtual_nodes: dedupe(base.virtual_nodes, derived.virtual_nodes) } : {}),
    ...(('nodes' in base || 'nodes' in derived) ? { nodes: mergeNodes(base.nodes, derived.nodes) } : {}),
    ...(('edges' in base || 'edges' in derived) ? { edges: mergeKeyedList(base.edges, derived.edges, (e) => `${e.from}|${e.to}|${e.kind}`, ['payload_fields']) } : {}),
    ...(('chains' in base || 'chains' in derived) ? { chains: mergeKeyedList(base.chains, derived.chains, (c) => c.id, []) } : {}),
    ...(('l0_short_circuit' in base || 'l0_short_circuit' in derived) ? { l0_short_circuit: mergeKeyedList(base.l0_short_circuit, derived.l0_short_circuit, (x) => x.id, ['signals']) } : {}),
    ...(('scenarios' in base || 'scenarios' in derived) ? { scenarios: mergeScenarios(base.scenarios, derived.scenarios) } : {}),
    ...(('human_gates' in base || 'human_gates' in derived) ? { human_gates: gates } : {}),
  };
  delete data.extends;
  return { data, errors };
}

/**
 * 递归展开 extends：无 extends 原样返回；否则读 base 文件、递归展开、合并。
 *
 * `extends` 支持单串或串数组：
 * - 字符串 `extends: ./base.yaml` —— 单一 base。
 * - 数组 `extends: [./a.yaml, ./b.yaml]` —— 多 base，从左到右折叠合并（后者覆盖前者），
 *   最后派生文件本身覆盖全部 base。空数组视作无 extends。
 *
 * 环检测按继承路径分支隔离（每个 base 传入 seen 的副本）：允许 diamond（多 base 共享同一祖先），
 * 仍能拦截真正的自引用/回环。
 *
 * @param {object} data - 已 parseYaml 的对象
 * @param {string} baseDir - data 所在目录（用于解析相对 extends 路径）
 * @param {number} [depth]
 * @param {Set<string>} [seen] - 当前继承路径上已访问的 base 绝对路径（环检测）
 * @returns {object} 展开后的完整 topology
 */
export function expandExtends(data, baseDir, depth = 0, seen = new Set()) {
  data = upconvertLegacy(data);
  if (!data || typeof data !== 'object' || data.extends === undefined) return data;
  if (depth >= MAX_EXTENDS_DEPTH) {
    throw new Error(`extends 继承深度超过上限 ${MAX_EXTENDS_DEPTH}`);
  }
  const refs = Array.isArray(data.extends) ? data.extends : [data.extends];
  if (refs.length === 0) {
    const out = { ...data };
    delete out.extends;
    return out;
  }
  let accumulated = null;
  for (const ref of refs) {
    const basePath = resolve(baseDir, String(ref));
    if (seen.has(basePath)) throw new Error(`extends 检测到环：${basePath}`);
    if (!existsSync(basePath)) throw new Error(`extends base 文件不存在：${basePath}`);
    const branchSeen = new Set(seen);
    branchSeen.add(basePath);
    const baseRaw = upconvertLegacy(parseYaml(readFileSync(basePath, 'utf-8')));
    const baseExpanded = expandExtends(baseRaw, dirname(basePath), depth + 1, branchSeen);
    if (accumulated === null) {
      accumulated = baseExpanded;
    } else {
      const { data: merged, errors } = mergeTopology(accumulated, baseExpanded);
      if (errors.length > 0) throw new Error(`extends 合并冲突：${errors.join('; ')}`);
      accumulated = merged;
    }
  }
  const { data: merged, errors } = mergeTopology(accumulated, data);
  if (errors.length > 0) throw new Error(`extends 合并冲突：${errors.join('; ')}`);
  return merged;
}

export { MAX_EXTENDS_DEPTH, dedupe };
