#!/usr/bin/env node

import assert from 'node:assert/strict';
import {
  buildBootstrapMessage,
  buildPreToolDecision,
  isFlowNextCommand,
  buildStalenessMessage,
  buildNudgeMessage,
  buildStopDecision,
} from '../extension/kimi/kb-kimi-events.mjs';

let pass = 0;
let fail = 0;
const ok = (name) => { pass++; console.log(`OK   ${name}`); };
const bad = (name, error) => { fail++; console.log(`FAIL ${name}: ${error.message}`); };

const MENU = [
  { id: 'write-plan', label: '用户要求写计划' },
  { id: 'fix-bug', label: '用户报告 bug' },
];
const CORE = { id: 'core', description: 'CLI usage', body: '# 怎么用 x-kb\n\n权威协议正文。' };

try {
  const msg = buildBootstrapMessage({ core: CORE, menu: MENU });
  assert.match(msg, /^<x-kb cmd="kimi" kind="bootstrap" v="1">/, '完整 bootstrap 被 <x-kb cmd=kimi kind=bootstrap> 包裹');
  assert.match(msg, /<\/x-kb>$/, '闭合 tag');
  assert.match(msg, /# 怎么用 x-kb/, '内含 core 正文');
  assert.match(msg, /write-plan: 用户要求写计划/, '内含候选场景');
  assert.match(msg, /下一条主动 x-kb 命令.*x-kb scenario <id> --json/s, '内含 transition hint');
  ok('bootstrap 消息完整载荷 + kimi 归属边界');
} catch (e) { bad('bootstrap message full', e); }

try {
  const degraded = buildBootstrapMessage({ core: null, menu: MENU });
  assert.match(degraded, /^<x-kb cmd="kimi" kind="menu" v="1">/, 'core 失败退到 kind=menu');
  assert.match(degraded, /候选场景/, 'menu 降级仍自包含');
  assert.equal(buildBootstrapMessage({ core: CORE, menu: [] }), null, '空菜单不产生注入');
  assert.equal(buildBootstrapMessage({ core: null, menu: [] }), null, 'core+菜单都无 → null');
  assert.equal(buildBootstrapMessage({}), null, '空输入 → null（非 x-kb 仓/CLI 缺失时静默）');
  ok('menu 降级 + 无可注入时留白');
} catch (e) { bad('bootstrap message degrade', e); }

try {
  // core/kb-gate 判定经 kimi 模块再导出，输出对 Kimi 契约兼容（Kimi 只读 permissionDecision/permissionDecisionReason）。
  const attention = { mode: 'gate', instance: 'main', node: 'health-check', passed: false };
  const denied = buildPreToolDecision(
    { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'x-kb flow next --on main' } },
    attention,
  );
  assert.equal(denied.hookSpecificOutput.permissionDecision, 'deny', 'Kimi 读的 deny 字段就位');
  assert.match(denied.hookSpecificOutput.permissionDecisionReason, /run-node health-check --on main/, 'deny 原因给出补救');
  assert.equal(isFlowNextCommand('node cli/kb-cli.mjs flow next --on main'), true, 'flow next 识别复用 core');
  assert.equal(buildPreToolDecision({ tool_name: 'Read', tool_input: {} }, attention), null, '非 Bash 留白');
  assert.equal(buildPreToolDecision({ tool_name: 'Bash', tool_input: { command: 'x-kb flow next --on side' } }, attention), null, '不误拦别的实例');
  ok('flow 硬闸判定经 kimi 模块复用且 Kimi 契约兼容');
} catch (e) { bad('pre tool decision reuse', e); }

// ── Stop 注入协议（staleness / nudge / deny-JSON）──────────────────────

try {
  const d = buildStopDecision('注入正文');
  assert.deepEqual(d, {
    hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: '注入正文' },
  }, 'Stop 阻断契约：deny + reason 原文');
  ok('buildStopDecision deny-JSON 形状');
} catch (e) { bad('stop decision shape', e); }

try {
  const l1 = buildStalenessMessage({ level: 1, kbDebt: 2, tick: 3, ticksSinceSync: 2, digest: '' });
  assert.match(l1, /^<x-kb cmd="hook" kind="staleness" v="1">/, 'L1 套 <x-kb cmd=hook kind=staleness>');
  assert.match(l1, /<\/x-kb>$/, 'L1 闭合 tag');
  assert.match(l1, /路由状态可能已过期。若接下来要依赖仓库的规则\/计划\/决策\/路由，建议先再入 kb-routing/, 'L1 陈述句文案');
  assert.doesNotMatch(l1, /chains --status/, 'L1 不贴链路状态');
  ok('staleness L1 文案');
} catch (e) { bad('staleness L1', e); }

try {
  const l2 = buildStalenessMessage({ level: 2, kbDebt: 5, tick: 6, ticksSinceSync: 5, digest: '实例 main 停在 node-x' });
  assert.match(l2, /^<x-kb cmd="hook" kind="staleness" v="1">/, 'L2 同套 staleness 边界');
  assert.match(l2, /以下是当前 KB 链路目录与活跃实例态（x-kb chains --status）：/, 'L2 引出真状态');
  assert.match(l2, /实例 main 停在 node-x/, 'L2 贴 chains digest');

  const l2Empty = buildStalenessMessage({ level: 2, kbDebt: 5, tick: 6, ticksSinceSync: 5, digest: '' });
  assert.match(l2Empty, /（x-kb chains --status 当前无输出）/, 'digest 空 → 降级完整陈述句');
  assert.doesNotMatch(l2Empty, /：\s*<\/x-kb>/, 'digest 空不留悬空冒号');
  ok('staleness L2 贴 digest / 空 digest 降级');
} catch (e) { bad('staleness L2', e); }

try {
  const n = buildNudgeMessage({ stalled: ['main', 'side'], digest: '' });
  assert.match(n, /^<x-kb cmd="hook" kind="nudge" v="1">/, 'nudge 套 <x-kb cmd=hook kind=nudge>');
  assert.match(n, /main, side/, 'nudge 列停滞实例名');
  assert.match(n, /已连续多个回合停在同一节点未推进/, 'nudge 催办文案');

  const withDigest = buildNudgeMessage({ stalled: ['main'], digest: 'DIGEST' });
  assert.match(withDigest, /DIGEST/, 'nudge 附 chains digest');
  ok('nudge 催办文案 + digest 附加');
} catch (e) { bad('nudge message', e); }

console.log(`\nkimi-hook-events test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
