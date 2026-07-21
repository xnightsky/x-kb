#!/usr/bin/env node
/**
 * @file kb-injection-policy.mjs — injection-policy 投影动词（只读）
 * @module cli/commands/kb-injection-policy
 *
 * 按 (host, model, situation) 把 cli.hook.injection 配置投影成 adapter 必须遵守的有效策略。
 * 确定性：同拓扑 + 同能力矩阵 → 同输出（见设计 §五）。薄 IO 包装：解析 args → loadTopology → 纯解析器。
 */
import { loadTopology } from '../lib/kb-topology.mjs';
import { resolveInjectionPolicy, resolveKindConfigTraced, getInjectionConfig, deriveInjectionStatus, INJECTION_STATUS_GLYPH } from '../lib/kb-injection-policy.mjs';
import { INJECTION_CAPABILITY, INJECTION_HOSTS, INJECTION_KINDS } from '../../extension/core/injection-capability.mjs';

/** 取 `--key value` 或 `--key=value`；未给返回 undefined。 */
function getOpt(args, name) {
  const eq = args.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = args.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < args.length) return args[i + 1];
  return undefined;
}

/**
 * injection-policy CLI 入口。
 * @param {string[]} args
 * @param {{ wantJson?: boolean, topologyPath?: string }} opts
 * @returns {number} 退出码
 */
export function runInjectionPolicyCli(args, opts = {}) {
  const wantJson = opts.wantJson ?? false;
  const host = getOpt(args, 'adapter');
  const model = getOpt(args, 'model');
  const situation = getOpt(args, 'situation');
  const wantExplain = args.includes('--explain');
  if (args.includes('--status')) {
    const status = deriveInjectionStatus();
    console.log('注入配置驱动状态（⚙ config-driven · 🔒 hardcoded · 🚧 todo · 🚧° 待核/降级 · — 不可行）');
    console.log(['kind\\host', ...INJECTION_HOSTS].join('\t'));
    for (const kind of INJECTION_KINDS) {
      console.log([kind, ...INJECTION_HOSTS.map((h) => INJECTION_STATUS_GLYPH[status[h][kind]])].join('\t'));
    }
    // --status 人读路径额外提示：当前拓扑是否有 injection 块
    const loaded = loadTopology(opts.topologyPath);
    if (loaded.ok && loaded.data) {
      const cfg = getInjectionConfig(loaded.data);
      if (Object.keys(cfg).length === 0) {
        console.log('\n⚠ 当前拓扑无 cli.hook.injection 块，所有 kind 按缺省投影（bootstrap/menu/flowGate 为 off、staleness/nudge 为 shadow），注入与硬闸实际不生效；若非本意，请 extends 基线拓扑或补该配置块。');
      }
    }
    return 0;
  }
  if (!host || !INJECTION_HOSTS.includes(host)) {
    const msg = `--adapter 必填且须为 ${INJECTION_HOSTS.join(' / ')}（当前: ${host ?? '缺失'}）`;
    if (wantJson) console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    else console.error(`✗ ${msg}`);
    return 1;
  }
  const loaded = loadTopology(opts.topologyPath);
  if (!loaded.ok || !loaded.data) {
    if (wantJson) console.log(JSON.stringify({ ok: false, errors: loaded.errors }, null, 2));
    else for (const e of loaded.errors) console.error(`✗ ${e}`);
    return 1;
  }
  const policy = resolveInjectionPolicy(loaded.data, { host, model, situation }, INJECTION_CAPABILITY);

  if (wantExplain && !wantJson) {
    const cfg = getInjectionConfig(loaded.data);
    const target = { host, model, situation };
    const statusMatrix = deriveInjectionStatus();
    console.log(`adapter: ${host}  model: ${model ?? '*'}  situation: ${situation ?? '*'}  policyVersion: ${policy.policyVersion ?? '—'}`);
    for (const kind of INJECTION_KINDS) {
      const k = policy.kinds[kind];
      const { baseline, hits } = resolveKindConfigTraced(cfg[kind], target);
      const stt = statusMatrix[host][kind];
      console.log(`\n${kind}  ${INJECTION_STATUS_GLYPH[stt]} ${stt}${stt === 'hardcoded' ? '（yaml 旋钮 inert：adapter 未读投影）' : ''}`);
      console.log(`  baseline           ${JSON.stringify(baseline)}`);
      for (const h of hits) {
        const dims = ['host', 'model', 'situation']
          .filter((d) => h.when?.[d] !== undefined && h.when[d] !== '*')
          .map((d) => `${d}:${h.when[d]}`).join(',');
        console.log(`  ← when{${dims}} [spec ${h.spec}]  ${JSON.stringify(h.then)}`);
      }
      const effStr = kind === 'staleness' ? JSON.stringify(k.thresholds)
        : kind === 'nudge' ? `scope=${k.scope} stallTicks=${k.stallTicks}`
        : (k.events ? JSON.stringify(k.events) : '');
      console.log(`  = effective        mode=${k.mode.toUpperCase()}  ${effStr}`);
    }
    // --explain 人读路径额外提示：当前拓扑是否有 injection 块
    if (Object.keys(cfg).length === 0) {
      console.log('\n⚠ 当前拓扑无 cli.hook.injection 块，所有 kind 按缺省投影（bootstrap/menu/flowGate 为 off、staleness/nudge 为 shadow），注入与硬闸实际不生效；若非本意，请 extends 基线拓扑或补该配置块。');
    }
    return 0;
  }

  const result = { adapter: host, model: model ?? null, situation: situation ?? null, ...policy };
  if (wantJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`adapter: ${host}  model: ${model ?? '*'}  situation: ${situation ?? '*'}  policyVersion: ${policy.policyVersion ?? '—'}`);
    for (const kind of Object.keys(policy.kinds)) {
      const k = policy.kinds[kind];
      const extra = kind === 'staleness'
        ? `  thresholds=${JSON.stringify(k.thresholds)}`
        : kind === 'nudge' ? `  scope=${k.scope} stallTicks=${k.stallTicks}` : '';
      console.log(`  ${kind}\t${k.mode}\t${k.supported ? 'supported' : 'unsupported'}${extra}`);
    }
  }
  return 0;
}
