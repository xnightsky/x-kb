#!/usr/bin/env node

import assert from 'node:assert/strict';
import {
  buildDelegatePayload,
  resolveFlowSession,
  shouldDelegate,
  transformDelegateOutput,
} from '../extension/codex/kb-codex-events.mjs';

let pass = 0;
let fail = 0;
const ok = (name) => { pass++; console.log(`OK   ${name}`); };
const bad = (name, error) => { fail++; console.log(`FAIL ${name}: ${error.message}`); };

try {
  assert.equal(shouldDelegate(undefined), false, 'undefined payload 不委托');
  assert.equal(shouldDelegate(null), false, 'null payload 不委托');
  assert.equal(shouldDelegate({ hook_event_name: 'SessionStart' }), true, 'SessionStart 委托');
  assert.equal(shouldDelegate({ hook_event_name: 'PreToolUse' }), true, 'PreToolUse 委托');
  assert.equal(shouldDelegate({ hook_event_name: 'Stop' }), true, '首次 Stop 委托');
  assert.equal(
    shouldDelegate({ hook_event_name: 'Stop', stop_hook_active: false }),
    true,
    '显式非活跃 Stop 委托',
  );
  assert.equal(
    shouldDelegate({ hook_event_name: 'Stop', stop_hook_active: true }),
    false,
    '活跃 Stop 不重复委托',
  );
  assert.equal(shouldDelegate({ hook_event_name: 'UnknownEvent' }), false, '未知事件不委托');
  ok('委托事件白名单 + Stop 防重入');
} catch (error) { bad('shouldDelegate', error); }

try {
  assert.equal(resolveFlowSession({}), 'default', '无环境变量使用 default');
  assert.equal(
    resolveFlowSession({ CLAUDE_CODE_SESSION_ID: 'claude-session' }),
    'claude-session',
    'Claude session 作为 fallback',
  );
  assert.equal(
    resolveFlowSession({
      KB_FLOW_SESSION: 'flow-session',
      CLAUDE_CODE_SESSION_ID: 'claude-session',
    }),
    'flow-session',
    'KB_FLOW_SESSION 优先',
  );
  assert.equal(
    resolveFlowSession({
      KB_FLOW_SESSION: '',
      CLAUDE_CODE_SESSION_ID: 'claude-session',
    }),
    'claude-session',
    '空字符串继续 fallback',
  );
  assert.equal(
    resolveFlowSession({
      KB_FLOW_SESSION: '   ',
      CLAUDE_CODE_SESSION_ID: 'claude-session',
    }),
    '   ',
    '空白字符串保持 truthy 且不 trim',
  );
  ok('flow session 严格按环境变量或表达式解析');
} catch (error) { bad('resolveFlowSession', error); }

try {
  const nested = { command: 'x-kb flow next' };
  const input = {
    hook_event_name: 'PreToolUse',
    session_id: 'codex-session',
    tool_input: nested,
  };
  const payload = buildDelegatePayload(input, {
    KB_FLOW_SESSION: 'flow-session',
    CLAUDE_CODE_SESSION_ID: 'claude-session',
  });

  assert.notEqual(payload, input, '返回新对象');
  assert.deepEqual(payload, {
    hook_event_name: 'PreToolUse',
    session_id: 'flow-session',
    tool_input: nested,
  });
  assert.equal(payload.tool_input, nested, '嵌套对象保持同一引用，确认仅浅拷贝');
  assert.equal(input.session_id, 'codex-session', '不修改原输入');
  ok('委托载荷浅拷贝并替换 session_id');
} catch (error) { bad('buildDelegatePayload', error); }

try {
  const session = ' \n{"hookSpecificOutput":{"hookEventName":"SessionStart"}}\t ';
  const preTool = '\n{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny"}}\n';

  assert.equal(
    transformDelegateOutput('SessionStart', session),
    session.trim(),
    'SessionStart 合法 JSON trim 后原样透传',
  );
  assert.equal(
    transformDelegateOutput('PreToolUse', preTool),
    preTool.trim(),
    'PreToolUse 合法 JSON trim 后原样透传',
  );
  ok('上下文与工具事件透传合法 JSON');
} catch (error) { bad('transformDelegateOutput passthrough', error); }

try {
  const output = JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'Stop',
      additionalContext: ' 先完成 flow gate ',
    },
  });
  assert.deepEqual(
    JSON.parse(transformDelegateOutput('Stop', output)),
    { decision: 'block', reason: ' 先完成 flow gate ' },
    '非空 reason 保留原文，不 trim',
  );
  ok('Stop additionalContext 转 Codex block 决策');
} catch (error) { bad('transformDelegateOutput stop', error); }

try {
  const emptyReason = JSON.stringify({
    hookSpecificOutput: { hookEventName: 'Stop', additionalContext: '' },
  });
  const whitespaceReason = JSON.stringify({
    hookSpecificOutput: { hookEventName: 'Stop', additionalContext: '   ' },
  });
  const wrongHook = JSON.stringify({
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'context' },
  });

  assert.equal(transformDelegateOutput('Stop', ''), '', '空 stdout 留白');
  assert.equal(transformDelegateOutput('Stop', '   '), '', '纯空白 stdout 留白');
  assert.equal(transformDelegateOutput('Stop', '{bad json'), '', '坏 JSON 留白');
  assert.equal(transformDelegateOutput('Stop', '{}'), '', '未知 JSON 形态留白');
  assert.equal(transformDelegateOutput('Stop', wrongHook), '', '非 Stop hookSpecificOutput 留白');
  assert.equal(transformDelegateOutput('Stop', emptyReason), '', '空 reason 留白');
  assert.equal(transformDelegateOutput('Stop', whitespaceReason), '', '纯空白 reason 留白');
  assert.equal(
    transformDelegateOutput('UnknownEvent', '{"decision":"block"}'),
    '',
    '未知事件留白',
  );
  ok('空、坏 JSON、未知形态与空 reason 均留白');
} catch (error) { bad('transformDelegateOutput blank', error); }

console.log(`\ncodex-hook-events test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
