/**
 * @file kb-topology-extends.mjs — topology extends 继承的合并与展开纯逻辑
 * @module cli/lib/kb-topology-extends
 *
 * 合并语义逐段写死（见 docs/design/2026-07-10-topology-extends-inheritance.md）：
 * 根级只有 `version` / `skills` / `cli` 双桶，逐段合并（`mergeSkills` / `mergeCli`），无遗留旧结构镜像。
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { buildVarMap, interpolateVars } from './kb-topology-vars.mjs';

const MAX_EXTENDS_DEPTH = 5;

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

/** 递归合并 plain object（右覆盖左）；数组与标量整体替换。供 cli.hook 等自由嵌套配置经 extends 存活。 */
function deepMergePlain(base, over) {
  if (over === undefined) return base;
  if (base === undefined) return over;
  const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!isPlain(base) || !isPlain(over)) return over;
  const out = { ...base };
  for (const k of Object.keys(over)) out[k] = deepMergePlain(base[k], over[k]);
  return out;
}

const SKILL_ARRAY_FIELDS = ['entry_signals', 'sub_modes'];

/** 逐字段判定两个 gate 是否内容完全相同（sub_mode + enforce + note 全等）。 */
function gatesEqual(a, b) {
  return a.sub_mode === b.sub_mode && a.enforce === b.enforce && (a.note ?? null) === (b.note ?? null);
}

/**
 * `skills.<id>.gates` 治理锁：同 `sub_mode` 且内容完全相同（sub_mode+enforce+note 全等）
 * → 视为共享祖先经 diamond 多路径到达同一声明，静默幂等 no-op（保留 base 那份，不报错不重复追加）；
 * 同 `sub_mode` 但内容不同 → 视为真实覆盖冲突，报错。新 `sub_mode` 的 gate 可追加。
 * 没有 soft/hook 强弱排序——gate 没有可覆盖的概念，不为「是否可覆盖」的旧语义开特例。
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
 * 层① `skills` 桶合并（skill 配置层，无 kind）：`entry_signals`/`sub_modes` 去重追加；
 * `gates` 按 `sub_mode` 治理锁合并；其余标量派生覆盖。skill 配置是自由形态，无 kind-lock。
 *
 * @returns {{ skills: object, errors: string[] }}
 */
function mergeSkills(base = {}, derived = {}) {
  const out = { ...base };
  const errors = [];
  for (const [id, dn] of Object.entries(derived)) {
    const bn = out[id];
    if (!bn) { out[id] = dn; continue; }
    const merged = { ...bn, ...dn };
    for (const f of SKILL_ARRAY_FIELDS) {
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

/**
 * 层② `cli.nodes` 桶合并（节点注册表）：`kind` 不可跨继承改变（冲突则报错、拒绝该 id 的派生覆盖）；
 * `args` 参数袋浅合并；其余标量派生覆盖。派生造成的节点形态混合（如 payload+path 并存）不在此
 * 重复实现 schema，由最终 `validateTopologySchema` 兜底报错。
 *
 * @returns {{ nodes: object, errors: string[] }}
 */
function mergeNodes(base = {}, derived = {}) {
  const out = { ...base };
  const errors = [];
  for (const [id, dn] of Object.entries(derived)) {
    const bn = out[id];
    if (!bn) { out[id] = dn; continue; }
    if (bn.kind !== undefined && dn.kind !== undefined && bn.kind !== dn.kind) {
      errors.push(`cli.nodes.${id} kind 不可跨继承改变（base=${bn.kind} derived=${dn.kind}）`);
      continue;
    }
    const merged = { ...bn, ...dn };
    if (bn.args || dn.args) {
      merged.args = { ...bn.args, ...dn.args };
    }
    out[id] = merged;
  }
  return { nodes: out, errors };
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

/** 规范化 when 指纹为合并键：维序固定、省略维即 '*'（与 overrides「省略=*」自洽）。 */
function whenKey(when = {}) {
  return ['host', 'model', 'situation'].map((d) => when?.[d] ?? '*').join('|');
}

/** injection.<kind>.override 按 when 键合并：同 when 整项替换（原位）、新 when 追加、base 独有保留。 */
function mergeInjectionOverrides(base = [], derived = []) {
  const out = [...base];
  const idx = new Map(base.map((o, i) => [whenKey(o?.when), i]));
  for (const d of derived) {
    const k = whenKey(d?.when);
    if (idx.has(k)) out[idx.get(k)] = d;
    else { idx.set(k, out.length); out.push(d); }
  }
  return out;
}

/**
 * cli.hook 结构感知合并：先通用深合并（policyVersion/各 kind 基线标量等），
 * 再把 injection.<kind>.override 数组改用按-when 键合并（覆盖 deepMergePlain 的整列表替换）。
 * 浅拷贝 injection map 与被改 kind 对象，避免就地改写输入（deepMergePlain 对单侧键返回原引用）。
 */
function mergeHook(base, derived) {
  if (derived === undefined) return base;
  if (base === undefined) return derived;
  const merged = deepMergePlain(base, derived);
  const bInj = base.injection, dInj = derived.injection;
  if (bInj || dInj) {
    const injOut = { ...merged.injection };
    for (const kind of Object.keys(injOut)) {
      const bOv = bInj?.[kind]?.override, dOv = dInj?.[kind]?.override;
      if (Array.isArray(bOv) || Array.isArray(dOv)) {
        injOut[kind] = { ...injOut[kind], override: mergeInjectionOverrides(bOv ?? [], dOv ?? []) };
      }
    }
    merged.injection = injOut;
  }
  return merged;
}

/**
 * `cli` 桶合并：禁止整体 spread 覆盖，逐子段分别合并——
 * `enable` 标量派生覆盖（总闸经 extends 展开须存活，否则运行时文件的 cli.enable 被丢）；
 * `router` 标量派生覆盖；`nodes` 按 id 合并（kind-lock + args 浅合并）；`flow.machines` 按键 upsert；
 * `scenarios` 同 id 整项替换、新 id 追加末尾。
 *
 * @returns {{ cli: object, errors: string[] }}
 */
function mergeCli(base = {}, derived = {}) {
  const errors = [];
  const flow = {};
  // 仅当 base 或 derived 任一方实际声明了 machines 才产出该键，
  // 避免在两侧皆无 machines 时给 flow 平白添出一个空数组键（破坏既有 deepEqual 断言）。
  if (Array.isArray(base.flow?.machines) || Array.isArray(derived.flow?.machines)) {
    flow.machines = mergeKeyedList(base.flow?.machines, derived.flow?.machines, (m) => m.id);
  }
  const merged = {
    router: derived.router ?? base.router,
    flow,
    scenarios: mergeScenarios(base.scenarios, derived.scenarios),
  };
  // cli.nodes（节点注册表）合并：仅当任一侧声明才产出该键（保持既有 deepEqual 断言不被平白加键破坏）。
  if (base.nodes !== undefined || derived.nodes !== undefined) {
    const { nodes, errors: nodeErrors } = mergeNodes(base.nodes, derived.nodes);
    merged.nodes = nodes;
    errors.push(...nodeErrors);
  }
  // cli.enable（总闸）经 extends 展开须存活：派生覆盖 base（`??` 保留显式 false），
  // 两侧皆无则省略该键（默认启用），保持既有 deepEqual 断言不被平白加键破坏。
  const enable = derived.enable ?? base.enable;
  if (enable !== undefined) merged.enable = enable;
  // cli.trace（召回观测开关）同理须经 extends 存活：子段浅合并，
  // 消费方运行时文件只写 trace.enable:true 也能继承 base 的 trace.path；两侧皆无则省略该键（默认关）。
  if (base.trace !== undefined || derived.trace !== undefined) {
    merged.trace = { ...base.trace, ...derived.trace };
  }
  // cli.hook（注入策略等 hook 域配置）经 extends 存活：结构感知合并——
  // injection.<kind>.override 数组按 when 键合并（同 when 整项替换、新 when 追加、base 独有保留，
  // 对齐 mergeScenarios），其余子段深合并；两侧皆无则省略该键。
  if (base.hook !== undefined || derived.hook !== undefined) {
    merged.hook = mergeHook(base.hook, derived.hook);
  }
  return { cli: merged, errors };
}

/**
 * 合并 base 与派生 topology（派生为覆盖端）。
 * 末态根级只有 `version` / `skills` / `cli`，逐段合并，不整体 spread base/derived（避免带出非法键）。
 * @returns {{ data: object, errors: string[] }}
 */
export function mergeTopology(base, derived) {
  const errors = [];
  if (derived.version !== undefined && base.version !== undefined && derived.version !== base.version) {
    errors.push(`extends version 冲突：base=${base.version} derived=${derived.version}`);
  }
  const { skills, errors: skillErrors } = mergeSkills(base.skills, derived.skills);
  errors.push(...skillErrors);
  const { cli, errors: cliErrors } = mergeCli(base.cli, derived.cli);
  errors.push(...cliErrors);
  const data = {
    version: base.version ?? derived.version,
    skills,
    cli,
  };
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
 * 变量插值（`${X_KB_HOME}`/`${REPO_ROOT}`）：入参 `data` 假定调用方（loadTopology）已插值；
 * 本函数只对**自己读入的每个 base** 在 parseYaml 后就地插值（其 `extends` 路径亦可含变量）。
 * `vars` 缺省取 `buildVarMap()`，便于本函数独立调用时内置变量仍可用。
 *
 * @param {object} data - 已 parseYaml（且已插值）的对象
 * @param {string} baseDir - data 所在目录（用于解析相对 extends 路径）
 * @param {number} [depth]
 * @param {Set<string>} [seen] - 当前继承路径上已访问的 base 绝对路径（环检测）
 * @param {Record<string, string>} [vars] - 变量表；缺省取内置 run-global 常量
 * @returns {object} 展开后的完整 topology
 */
export function expandExtends(data, baseDir, depth = 0, seen = new Set(), vars = buildVarMap()) {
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
    const baseRaw = interpolateVars(parseYaml(readFileSync(basePath, 'utf-8')), vars);
    const baseExpanded = expandExtends(baseRaw, dirname(basePath), depth + 1, branchSeen, vars);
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
