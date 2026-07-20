#!/usr/bin/env node
/**
 * @file kb-injection-policy.mjs — injection-policy 投影动词（只读）
 * @module cli/commands/kb-injection-policy
 *
 * 按 (host, model, situation) 把 cli.hook.injection 配置投影成 adapter 必须遵守的有效策略。
 * 确定性：同拓扑 + 同能力矩阵 → 同输出（见设计 §五）。薄 IO 包装：解析 args → loadTopology → 纯解析器。
 */
import { loadTopology } from '../lib/kb-topology.mjs';
import { resolveInjectionPolicy } from '../lib/kb-injection-policy.mjs';
import { INJECTION_CAPABILITY, INJECTION_HOSTS } from '../../extension/core/injection-capability.mjs';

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
