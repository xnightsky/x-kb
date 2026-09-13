/**
 * @file kb-injection-policy.mjs — 注入策略投影 + 交叉校验（纯逻辑）
 * @module cli/lib/kb-injection-policy
 *
 * 把拓扑的 `cli.hook.injection` 配置块，按运行时身份 (host, model, situation) 投影成每个 adapter
 * 必须遵守的「有效策略」：per-kind {mode, events, 已解析阈值/scope}。纯函数：注入 topology + capability，
 * 零 IO、确定性可测（同拓扑+同能力矩阵 → 同输出）。见
 * docs/design/2026-07-20-injection-policy-topologization-design.md §五 与
 * docs/design/2026-07-20-overrides-target-selector.md §六（最具体者胜）。
 */
import {
  INJECTION_KINDS,
  STATEFUL_KINDS,
  INJECTION_HOSTS,
  INJECTION_CAPABILITY,
} from '../../extension/core/injection-capability.mjs';

/** 读注入配置块（cli.hook.injection）；缺失返回 {}。 */
export function getInjectionConfig(topology) {
  return topology?.cli?.hook?.injection ?? {};
}

/** 深合并：plain object 递归合并（右覆盖左）；数组与标量整体替换。 */
function deepMerge(base, over) {
  if (over === undefined) return base;
  if (base === undefined) return over;
  const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!isPlain(base) || !isPlain(over)) return over;
  const out = { ...base };
  for (const k of Object.keys(over)) out[k] = deepMerge(base[k], over[k]);
  return out;
}

/** 一维是否命中：省略或 '*' 匹配任意；否则须等于运行时值。 */
function dimMatches(whenVal, runtimeVal) {
  if (whenVal === undefined || whenVal === '*') return true;
  return whenVal === runtimeVal;
}

/** override.when 是否命中 target；命中返回 specificity（非 * 维数），否则 -1。 */
function matchSpecificity(when = {}, target) {
  let spec = 0;
  for (const d of ['host', 'model', 'situation']) {
    if (!dimMatches(when?.[d], target[d])) return -1;
    if (when?.[d] !== undefined && when[d] !== '*') spec += 1;
  }
  return spec;
}

/**
 * 带轨迹的 kind 投影：返回 baseline（不含 override）、命中的 override（按 specificity 升序、含 when/spec/then）、
 * 及深合并后的 eff。供 --explain 渲染与 resolveKindConfig 复用。
 */
export function resolveKindConfigTraced(kindCfg = {}, target = {}) {
  const { override, ...baseline } = kindCfg ?? {};
  const hits = [];
  (Array.isArray(override) ? override : []).forEach((o, i) => {
    const spec = matchSpecificity(o?.when, target);
    // oxlint-disable-next-line no-thenable -- then 是 override 规约的数据字段名，非 thenable
    if (spec >= 0) hits.push({ when: o?.when ?? {}, spec, then: o?.then ?? {}, i });
  });
  hits.sort((a, b) => (a.spec - b.spec) || (a.i - b.i));
  let eff = baseline;
  for (const h of hits) eff = deepMerge(eff, h.then);
  return { baseline, hits, eff };
}

/** 某 kind 的有效字段（不含 override）—— resolveKindConfigTraced 的 eff 投影。 */
export function resolveKindConfig(kindCfg = {}, target = {}) {
  return resolveKindConfigTraced(kindCfg, target).eff;
}

/** enabled × supported × 有无状态 → 三态动作 mode。 */
function deriveMode(kind, enabled, supported) {
  if (!supported) return 'off';
  if (enabled) return 'emit';
  return STATEFUL_KINDS.has(kind) ? 'shadow' : 'off';
}

/** 状态 → 字形（与 docs/architecture/injection-config-driven-status.md 图例一致）。 */
export const INJECTION_STATUS_GLYPH = Object.freeze({
  'config-driven': '⚙', hardcoded: '🔒', todo: '🚧', unverified: '🚧°', degraded: '🚧°', infeasible: '—',
});

/**
 * 派生每个 (host, kind) 在生命周期阶梯的状态：
 * supported → 'config-driven'（读投影）｜'hardcoded'（硬编码）；!supported → roadmap（'todo'/'unverified'/'degraded'/'infeasible'）。
 * @param {object} [capability=INJECTION_CAPABILITY]
 * @returns {Record<string, Record<string, string>>}
 */
export function deriveInjectionStatus(capability = INJECTION_CAPABILITY) {
  const out = {};
  for (const host of Object.keys(capability)) {
    out[host] = {};
    for (const kind of INJECTION_KINDS) {
      const cap = capability[host]?.[kind] ?? {};
      out[host][kind] = cap.supported === true
        ? (cap.configDriven === true ? 'config-driven' : 'hardcoded')
        : (cap.roadmap ?? 'infeasible');
    }
  }
  return out;
}

/**
 * 投影：对每个 kind 求有效策略。
 * @param {object} topology
 * @param {{host:string, model?:string, situation?:string}} target
 * @param {object} [capability=INJECTION_CAPABILITY]
 * @returns {{configPresent:boolean, policyVersion:(string|null), kinds:Record<string,object>}}
 *   configPresent — topology 中是否存在 cli.hook.injection 配置块（有键即 true）。
 *   用于区分「拓扑无 injection 块」与「显式 enabled:false」：前者投影各 kind 全是 off/shadow，
 *   但 configPresent=false 可让调用方感知到配置缺失，而非将其误认为刻意关闭。
 */
export function resolveInjectionPolicy(topology, target, capability = INJECTION_CAPABILITY) {
  const cfg = getInjectionConfig(topology);
  const hostCap = capability[target.host] ?? {};
  const kinds = {};
  for (const kind of INJECTION_KINDS) {
    const eff = resolveKindConfig(cfg[kind], target);
    const cap = hostCap[kind] ?? { supported: false, allowedEvents: {} };
    const supported = cap.supported === true;
    const out = { supported, configDriven: cap.configDriven === true, mode: deriveMode(kind, eff.enabled === true, supported) };
    if (eff.events !== undefined) out.events = eff.events;
    if (kind === 'staleness') {
      out.thresholds = {
        volumeUnit: eff.volumeUnit ?? 'turns',
        arm: eff.armThreshold,
        hard: eff.hardThreshold,
        cooldown: eff.cooldownTurns ?? 1,
      };
    }
    if (kind === 'nudge') {
      out.stallTicks = eff.stallTicks ?? 2;
      out.scope = eff.scope ?? 'session';
    }
    if (kind === 'readanchor') {
      out.maxEntries = eff.maxEntries ?? 20;
    }
    if (kind === 'readGate' && eff.paths !== undefined) {
      out.paths = eff.paths;          // 去重作用域白名单（相对会话 cwd resolve；缺省/空 = 全量）
    }
    kinds[kind] = out;
  }
  return { configPresent: Object.keys(cfg).length > 0, policyVersion: cfg.policyVersion ?? null, kinds };
}

/** 枚举需跑 R2/R3/R4 的校验目标：host 基线 + 各 override 声明的 (host, model) 元组（去重）。
 *  闭合 model 维盲区（藏在 when.model 背后的坏值也被投影校验）；when.host='*' 且带 model 时展开全已知 host；
 *  situation 维照 D5 缓做，不枚举。 */
function collectValidationTargets(cfg) {
  const seen = new Set();
  const targets = [];

  function add(host, model) {
    const key = `${host}::${model ?? '*'}`;
    if (seen.has(key)) return;
    seen.add(key);
    targets.push({ host, model });
  }

  // 基线：已知 host 都跑（不指定 model）
  for (const host of INJECTION_HOSTS) add(host);

  // override 声明的 (host, model) 元组
  for (const kind of INJECTION_KINDS) {
    const kc = cfg[kind];
    for (const o of (Array.isArray(kc?.override) ? kc.override : [])) {
      const h = o?.when?.host;
      const m = o?.when?.model;
      if (h !== undefined && h !== '*') { add(h, m); continue; }
      // host:'*' + model：展开全已知 host 校验（统一档的坏 events/阈值藏在通配背后也跑投影校验，闭合 I1 盲区）
      if (h === '*' && m !== undefined) for (const known of INJECTION_HOSTS) add(known, m);
    }
  }
  return targets;
}

/**
 * 交叉校验注入配置块（设计 §四 4 条规则）。纯函数、返回中文错误串数组（空=通过）。
 * R1：override 显式把 enabled:true 写到不支持点 → 报错；
 * R2：已接点有效 events 各角色映射须在 allowedEvents 白名单内；
 * R3：staleness 阈值边界（arm≥0、hard≥arm）、nudge stallTicks≥1；
 * R4：nudge scope 须在 allowedScopes 内。
 * I1：投影校验覆盖 override 声明的 (host, model) 元组，闭合 model 维盲区。
 * M2：未知 host 拒绝（即便无 enabled:true）。
 * @param {object} topology
 * @param {object} [capability=INJECTION_CAPABILITY]
 * @returns {string[]}
 */
export function validateInjectionPolicy(topology, capability = INJECTION_CAPABILITY) {
  const cfg = getInjectionConfig(topology);
  const errors = [];
  if (!cfg || Object.keys(cfg).length === 0) return errors; // 无块 → 无可校验

  // R1：显式 override 碰不支持点（中立基线 host=* 不算「碰」，能力求交自然 off）。
  for (const kind of INJECTION_KINDS) {
    const kc = cfg[kind];
    for (const o of (Array.isArray(kc?.override) ? kc.override : [])) {
      const h = o?.when?.host;
      if (h === undefined || h === '*') continue;
      const cap = capability[h]?.[kind];
      if ((!cap || cap.supported !== true) && o?.then?.enabled === true) {
        errors.push(`hook.injection.${kind}.override when.host=${h} 试图 enabled:true 一个不支持点 (${h}, ${kind})`);
      }
    }
  }

  // 收集校验目标（host 基线 + override 所有 (host, model)），去重
  const targets = collectValidationTargets(cfg);

  // R2/R3/R4：对每个目标投影校验（I1：model 维 override 也被投影，M2：未知 host 拒绝）
  for (const { host, model } of targets) {
    // M2：未知/拼错 host 拒绝
    if (!INJECTION_HOSTS.includes(host)) {
      errors.push(`hook.injection override 的 when.host=${host} 不是已知 host [${INJECTION_HOSTS.join(', ')}]`);
      continue;
    }

    const label = model != null ? `${host}/${model}` : host;
    const target = { host, ...(model != null ? { model } : {}) };
    const policy = resolveInjectionPolicy(topology, target, capability);
    for (const kind of INJECTION_KINDS) {
      const cap = capability[host][kind];
      if (!cap || cap.supported !== true) continue; // 不支持点不校验 events/阈值/scope
      const eff = policy.kinds[kind];
      // R2
      for (const [role, evt] of Object.entries(eff.events ?? {})) {
        const allowed = cap.allowedEvents?.[role] ?? [];
        if (!allowed.includes(evt)) {
          errors.push(`hook.injection.${kind} 在 ${label} 的 events.${role}=${evt} 不在允许集 [${allowed.join(', ')}]`);
        }
      }
      // R3
      if (kind === 'staleness') {
        const { arm, hard } = eff.thresholds;
        if (arm != null && arm < 0) errors.push(`hook.injection.staleness 在 ${label} 的 armThreshold 不可为负: ${arm}`);
        if (arm != null && hard != null && hard < arm) {
          errors.push(`hook.injection.staleness 在 ${label} 的 hardThreshold(${hard}) < armThreshold(${arm})`);
        }
      }
      if (kind === 'nudge') {
        if (eff.stallTicks != null && eff.stallTicks < 1) {
          errors.push(`hook.injection.nudge 在 ${label} 的 stallTicks 须 ≥1: ${eff.stallTicks}`);
        }
        // R4
        const scopes = cap.allowedScopes ?? [];
        if (eff.scope != null && scopes.length > 0 && !scopes.includes(eff.scope)) {
          errors.push(`hook.injection.nudge 在 ${label} 的 scope=${eff.scope} 不在允许集 [${scopes.join(', ')}]`);
        }
      }
      if (kind === 'readGate' && eff.paths !== undefined
        && (!Array.isArray(eff.paths) || eff.paths.some((p) => typeof p !== 'string' || !p))) {
        errors.push(`hook.injection.readGate 在 ${label} 的 paths 须为字符串数组（路径前缀白名单）`);
      }
    }
  }
  return errors;
}
