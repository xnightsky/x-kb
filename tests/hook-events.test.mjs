#!/usr/bin/env node

import assert from 'node:assert/strict';
import {
  buildContextOutput,
  buildPreToolDecision,
  isFlowNextCommand,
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
  const text = renderScenarioMenu(menu);
  assert.match(text, /候选场景/);
  assert.match(text, /write-plan: 用户要求写计划/, '渲染读 label 字段（非 signal）');
  assert.match(text, /skills get core/, '自包含：内联消费说明书');
  assert.match(text, /第一条 x-kb 命令.*skills get core.*不得先运行.*which.*--version.*scenarios/s, 'core 是唯一允许的首条 x-kb 命令');
  assert.match(text, /skills get core.*scenario <id>/s, '消费顺序：先 core、再 scenario');
  assert.match(text, /scenario <id> --json.*next_action/s, 'scenario 直接返回唯一下一动作');
  assert.match(text, /命中.*不等于.*消费/, '菜单命中不是消费完成信号');
  assert.match(text, /强制启动规则.*skills get core.*任务相关仓库读取/s, 'core 位于启动规则之后、任务读取之前');
  const expected = wrapTag({ cmd: 'hook', kind: 'menu', body: text });
  const session = buildContextOutput('SessionStart', menu);
  assert.equal(session.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.equal(session.hookSpecificOutput.additionalContext, expected);
  const prompt = buildContextOutput('UserPromptSubmit', menu);
  assert.equal(prompt.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.equal(prompt.hookSpecificOutput.additionalContext, expected);
  ok('菜单渲染读 label + 自包含 + 事件专属 additionalContext');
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
