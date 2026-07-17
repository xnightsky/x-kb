#!/usr/bin/env node

import assert from 'node:assert/strict';
import {
  buildBootstrapMessage,
  buildPreToolDecision,
  isFlowNextCommand,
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

console.log(`\nkimi-hook-events test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
