#!/usr/bin/env node

import assert from 'node:assert/strict';
import {
  buildContextOutput,
  buildPreToolDecision,
  isFlowNextCommand,
  renderBootstrap,
  renderScenarioMenu,
} from '../extension/claude/kb-hook-events.mjs';
import { wrapTag } from '../extension/core/kb-tag.mjs';

let pass = 0;
let fail = 0;
const ok = (name) => { pass++; console.log(`OK   ${name}`); };
const bad = (name, error) => { fail++; console.log(`FAIL ${name}: ${error.message}`); };

try {
  assert.equal(isFlowNextCommand('x-kb flow next --on main --result ok'), true);
  assert.equal(isFlowNextCommand('node cli/kb-cli.mjs flow next --on main'), true);
  assert.equal(isFlowNextCommand('node "C:/repo/cli/kb-cli.mjs" flow next'), true);
  assert.equal(isFlowNextCommand('x-kb flow status --on main'), false);
  assert.equal(isFlowNextCommand('Write-Output "x-kb flow next"'), false);
  assert.equal(isFlowNextCommand('echo flow next'), false);
  ok('只识别命令位置的标准 flow next');
} catch (e) { bad('flow next command detection', e); }

try {
  const menu = [
    { id: 'write-plan', label: '用户要求写计划' },
    { id: 'fix-bug', label: '用户报告 bug' },
  ];
  const core = { id: 'core', description: 'CLI usage', body: '# 怎么用 x-kb\n\n权威协议正文。' };
  const text = renderScenarioMenu(menu);
  assert.match(text, /候选场景/);
  assert.match(text, /write-plan: 用户要求写计划/, '渲染读 label 字段（非 signal）');
  assert.match(text, /skills get core/, '自包含：内联消费说明书');
  assert.match(text, /第一条 x-kb 命令.*skills get core.*不得先运行.*which.*--version.*scenarios/s, 'core 是唯一允许的首条 x-kb 命令');
  assert.match(text, /skills get core.*scenario <id>/s, '消费顺序：先 core、再 scenario');
  assert.match(text, /scenario <id> --json.*next_action/s, 'scenario 直接返回唯一下一动作');
  assert.match(text, /命中.*不等于.*消费/, '菜单命中不是消费完成信号');
  assert.match(text, /强制启动规则.*skills get core.*任务相关仓库读取/s, 'core 位于启动规则之后、任务读取之前');
  const bootstrap = renderBootstrap({ core, menu });
  assert.match(bootstrap, /^# 怎么用 x-kb/);
  assert.match(bootstrap, /write-plan: 用户要求写计划/);
  assert.match(bootstrap, /core 已由当前 adapter 从 x-kb CLI 披露/);
  assert.match(bootstrap, /下一条主动 x-kb 命令.*x-kb scenario <id> --json/s);
  assert.match(bootstrap, /原样执行.*next_action.*明确完成/s);
  assert.doesNotMatch(bootstrap, /x-kb skills get core/);
  assert.equal(renderBootstrap({ core: null, menu }), null, 'core 坏输入不伪装完整 bootstrap');
  assert.equal(renderBootstrap({ core, menu: [] }), null, '空菜单不产生 bootstrap');
  assert.equal(renderBootstrap({ core: { body: 'x'.repeat(9000) }, menu }), null, 'core 固定内容超预算时降级');

  const largeMenu = Array.from({ length: 200 }, (_, i) => ({ id: `scenario-${i}`, label: '长标签'.repeat(20) }));
  const clipped = renderBootstrap({ core, menu: largeMenu });
  assert.ok(clipped.length <= 9000, `bootstrap 长度 ${clipped.length} 应不超过 9000`);
  assert.match(clipped, /scenario-0:/, '预算内保留靠前场景');
  assert.doesNotMatch(clipped, /scenario-199:/, '按完整条目裁剪场景');
  assert.match(clipped, /原样执行.*next_action.*明确完成/s, '裁剪后仍保留 transition hint');

  const expected = wrapTag({ cmd: 'hook', kind: 'bootstrap', body: bootstrap });
  const session = buildContextOutput('SessionStart', { core, menu });
  assert.equal(session.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.equal(session.hookSpecificOutput.additionalContext, expected);
  const prompt = buildContextOutput('UserPromptSubmit', { core, menu });
  assert.equal(prompt.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.equal(prompt.hookSpecificOutput.additionalContext, expected);
  const degraded = buildContextOutput('SessionStart', { core: null, menu });
  assert.match(degraded.hookSpecificOutput.additionalContext, /^<x-kb cmd="hook" kind="menu" v="1">/);
  assert.equal(buildContextOutput('SessionStart', { core, menu: [] }), null);
  ok('共享 bootstrap 预算 + menu 降级 + 事件专属 additionalContext');
} catch (e) { bad('context output', e); }

try {
  const attention = { mode: 'gate', instance: 'main', node: 'health-check', passed: false };
  const denied = buildPreToolDecision({
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command: 'x-kb flow next --on main' },
  }, attention);
  assert.equal(denied.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(denied.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(denied.hookSpecificOutput.permissionDecisionReason, /health-check/);
  assert.match(denied.hookSpecificOutput.permissionDecisionReason, /run-node health-check --on main/);
  assert.equal(buildPreToolDecision({ tool_name: 'Bash', tool_input: { command: 'x-kb flow status' } }, attention), null);
  assert.equal(buildPreToolDecision({ tool_name: 'Read', tool_input: {} }, attention), null);
  assert.equal(buildPreToolDecision({ tool_name: 'Bash', tool_input: { command: 'x-kb flow next' } }, { mode: 'menu' }), null);
  assert.equal(buildPreToolDecision({
    tool_name: 'Bash', tool_input: { command: 'x-kb flow next --on side' },
  }, attention), null, '不得用 main 的 gate 误拦 side 实例');
  ok('仅未通过 gate 的 Bash flow next 被 deny');
} catch (e) { bad('pre tool decision', e); }

console.log(`\nhook-events test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
