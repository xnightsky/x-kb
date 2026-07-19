#!/usr/bin/env node

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after } from 'node:test';

const here = dirname(fileURLToPath(import.meta.url));
const hookPath = resolve(here, '..', 'extension', 'codex', 'kb-codex-hook.mjs');
const extensionPath = resolve(here, '..', 'extension');
const codexPluginPath = join(extensionPath, '.codex-plugin', 'plugin.json');
const codexHooksPath = join(extensionPath, 'codex', 'hooks', 'hooks.json');
const claudePluginPath = join(extensionPath, '.claude-plugin', 'plugin.json');
const marketplacePath = join(extensionPath, '.claude-plugin', 'marketplace.json');
const packagePath = join(extensionPath, 'package.json');
const workDir = mkdtempSync(join(tmpdir(), 'kb-codex-hook-'));
const delegatePath = join(workDir, 'fake-delegate.mjs');
const realDelegateCliPath = join(workDir, 'fake-kb-cli.mjs');

writeFileSync(delegatePath, `
import { readFileSync, writeFileSync } from 'node:fs';

const raw = readFileSync(0, 'utf8');
const payload = JSON.parse(raw);
if (process.env.FAKE_RECORD_PATH) {
  writeFileSync(process.env.FAKE_RECORD_PATH, JSON.stringify({
    payload,
    env: {
      debtState: process.env.KB_DEBT_STATE ?? null,
      debtDir: process.env.KB_DEBT_DIR ?? null,
      debtSession: process.env.KB_DEBT_SESSION ?? null,
      debtEmit: process.env.KB_DEBT_EMIT ?? null,
      flowSession: process.env.KB_FLOW_SESSION ?? null,
      claudeSession: process.env.CLAUDE_CODE_SESSION_ID ?? null,
    },
  }));
}
if (process.env.FAKE_STDERR) process.stderr.write(process.env.FAKE_STDERR);
if (process.env.FAKE_MODE === 'nonzero') process.exit(7);
if (process.env.FAKE_MODE === 'hang') setInterval(() => {}, 1_000);
else if (process.env.FAKE_MODE === 'invalid') process.stdout.write('{bad');
else if (payload.hook_event_name === 'Stop') {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'Stop',
      additionalContext: '<x-kb>delegate stop</x-kb>',
    },
  }));
} else {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: payload.hook_event_name,
      additionalContext: 'delegate ok',
    },
  }));
}
`);

writeFileSync(realDelegateCliPath, `
import { appendFileSync } from 'node:fs';

const command = process.argv[2];
if (process.env.FAKE_CLI_RECORD_PATH) {
  appendFileSync(process.env.FAKE_CLI_RECORD_PATH, JSON.stringify({
    command,
    args: process.argv.slice(2),
    flowSession: process.env.KB_FLOW_SESSION ?? null,
    debtState: process.env.KB_DEBT_STATE ?? null,
  }) + '\\n');
}
if (command === 'scenarios') {
  if (process.env.FAKE_SCENARIOS_FAIL === '1') process.exit(1);
  console.log(JSON.stringify([
    { id: 'write-plan', label: '用户要求写计划' },
    { id: 'fix-bug', label: '用户报告 bug' },
  ]));
} else if (command === 'skills' && process.argv[3] === 'get' && process.argv[4] === 'core') {
  if (process.env.FAKE_CORE_FAIL === '1') process.exit(1);
  console.log(JSON.stringify({
    id: 'core',
    description: 'CLI usage',
    body: '# 怎么用 x-kb\\n\\nCLI 当前权威协议。',
  }));
} else if (command === 'attention') {
  const mode = process.env.FAKE_ATTENTION_MODE || 'menu';
  const matchesFlow = process.env.KB_FLOW_SESSION === process.env.FAKE_EXPECT_FLOW_SESSION;
  if ((mode === 'gate' || mode === 'approved') && matchesFlow) {
    console.log(JSON.stringify({
      mode: 'gate',
      instance: 'main',
      node: 'health-check',
      passed: mode === 'approved',
    }));
  } else {
    console.log(JSON.stringify({ mode: 'menu', menu: [] }));
  }
} else if (command === 'chains' && process.argv[3] === '--status') {
  console.log('[fake-chains] active: main@health-check');
} else {
  process.exit(1);
}
`);

after(() => rmSync(workDir, { recursive: true, force: true }));

const ISOLATED_ENV_KEYS = [
  'KB_DEBT_DEBUG',
  'KB_CODEX_DELEGATE_PATH',
  'KB_CODEX_DELEGATE_TIMEOUT_MS',
  'KB_DEBT_DIR',
  'KB_DEBT_EMIT',
  'KB_DEBT_SESSION',
  'KB_DEBT_STATE',
  'KB_DEBT_STALL_TICKS',
  'KB_DEBT_THRESHOLDS',
  'KB_FLOW_DIR',
  'KB_FLOW_NUDGE',
  'KB_FLOW_SESSION',
  'KB_CLI_PATH',
  'CLAUDE_CODE_SESSION_ID',
  'FAKE_ATTENTION_MODE',
  'FAKE_CLI_RECORD_PATH',
  'FAKE_CORE_FAIL',
  'FAKE_EXPECT_FLOW_SESSION',
  'FAKE_MODE',
  'FAKE_RECORD_PATH',
  'FAKE_SCENARIOS_FAIL',
  'FAKE_STDERR',
];

function isolatedEnv(overrides = {}) {
  const env = { ...process.env };
  for (const key of ISOLATED_ENV_KEYS) delete env[key];
  return Object.assign(env, overrides);
}

function runHook(input, env = {}, options = {}) {
  return spawnSync(process.execPath, [hookPath], {
    input,
    encoding: 'utf8',
    env: isolatedEnv(env),
    windowsHide: true,
    ...options,
  });
}

function assertSilentSuccess(result) {
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '');
}

let realFixtureIndex = 0;
function createRealFixture(label) {
  const root = join(workDir, `real-${realFixtureIndex++}-${label}`);
  const debtDir = join(root, 'debt');
  const flowDir = join(root, 'flow');
  const transcriptPath = join(root, 'transcript.jsonl');
  const cliRecordPath = join(root, 'cli-record.jsonl');
  mkdirSync(flowDir, { recursive: true });
  writeFileSync(transcriptPath, '');
  return { root, debtDir, flowDir, transcriptPath, cliRecordPath };
}

function runRealDelegate(payload, fixture, env = {}) {
  const result = runHook(JSON.stringify({
    cwd: workDir,
    transcript_path: fixture.transcriptPath,
    ...payload,
  }), {
    KB_CLI_PATH: realDelegateCliPath,
    KB_DEBT_DIR: fixture.debtDir,
    KB_FLOW_DIR: fixture.flowDir,
    FAKE_CLI_RECORD_PATH: fixture.cliRecordPath,
    ...env,
  });
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  return result;
}

function readCliRecords(fixture) {
  if (!existsSync(fixture.cliRecordPath)) return [];
  return readFileSync(fixture.cliRecordPath, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

let recordIndex = 0;
function runRecorded(payload, env = {}) {
  const recordPath = join(workDir, `record-${recordIndex++}.json`);
  const result = runHook(JSON.stringify(payload), {
    KB_CODEX_DELEGATE_PATH: delegatePath,
    FAKE_RECORD_PATH: recordPath,
    ...env,
  });
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.equal(existsSync(recordPath), true, 'delegate 应写入调用记录');
  return { result, record: JSON.parse(readFileSync(recordPath, 'utf8')) };
}

test('Codex plugin manifest 注册三类 command hooks 并纳入扩展包', () => {
  const codexPlugin = JSON.parse(readFileSync(codexPluginPath, 'utf8'));
  const claudePlugin = JSON.parse(readFileSync(claudePluginPath, 'utf8'));
  assert.equal(codexPlugin.name, claudePlugin.name);
  assert.equal(codexPlugin.version, claudePlugin.version);
  assert.equal(codexPlugin.hooks, './codex/hooks/hooks.json');

  const hooks = JSON.parse(readFileSync(codexHooksPath, 'utf8')).hooks;
  assert.deepEqual(Object.keys(hooks).sort(), ['PreToolUse', 'SessionStart', 'Stop']);
  assert.equal(hooks.PreToolUse[0].matcher, 'Bash');
  for (const group of Object.values(hooks)) {
    assert.equal(group[0].hooks[0].type, 'command');
    assert.equal(group[0].hooks[0].timeout, 20);
    assert.match(group[0].hooks[0].command, /\$\{PLUGIN_ROOT\}\/codex\/kb-codex-hook\.mjs/);
  }

  const packageManifest = JSON.parse(readFileSync(packagePath, 'utf8'));
  assert.equal(packageManifest.files.includes('codex'), true);
  assert.equal(packageManifest.files.includes('.codex-plugin'), true);

  const marketplace = JSON.parse(readFileSync(marketplacePath, 'utf8'));
  assert.equal(marketplace.plugins[0].source, './');
  assert.doesNotMatch(marketplace.plugins[0].description, /Claude Code/);
});

test('空、坏 JSON 与未知事件均静默且 exit 0', () => {
  for (const input of ['', '{bad', JSON.stringify({ hook_event_name: 'Unknown' })]) {
    assertSilentSuccess(runHook(input, { KB_CODEX_DELEGATE_PATH: delegatePath }));
  }
});

test('Stop active 在状态派生和 delegate 前立即返回', () => {
  const recordPath = join(workDir, 'stop-active-marker.json');
  const debtDir = join(workDir, 'stop-active-debt');
  const result = runHook(JSON.stringify({
    hook_event_name: 'Stop',
    stop_hook_active: true,
    session_id: '../must-not-derive',
  }), {
    KB_CODEX_DELEGATE_PATH: delegatePath,
    FAKE_RECORD_PATH: recordPath,
    KB_DEBT_DIR: debtDir,
  });
  assertSilentSuccess(result);
  assert.equal(existsSync(recordPath), false, 'Stop active 不调用 delegate');
  assert.equal(existsSync(debtDir), false, 'Stop active 不创建债务目录或文件');
});

test('合法 delegate 输出经 wrapper 转换后返回', () => {
  const session = runRecorded({ hook_event_name: 'SessionStart' });
  assert.deepEqual(JSON.parse(session.result.stdout), {
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: 'delegate ok',
    },
  });

  const stop = runRecorded({ hook_event_name: 'Stop' });
  assert.deepEqual(JSON.parse(stop.result.stdout), {
    decision: 'block',
    reason: '<x-kb>delegate stop</x-kb>',
  });
});

test('delegate 缺失、非零与无效 stdout 均静默放行', () => {
  assertSilentSuccess(runHook(JSON.stringify({ hook_event_name: 'SessionStart' }), {
    KB_CODEX_DELEGATE_PATH: join(workDir, 'missing-delegate.mjs'),
  }));
  assertSilentSuccess(runHook(JSON.stringify({ hook_event_name: 'SessionStart' }), {
    KB_CODEX_DELEGATE_PATH: delegatePath,
    FAKE_MODE: 'nonzero',
  }));
  assertSilentSuccess(runHook(JSON.stringify({ hook_event_name: 'SessionStart' }), {
    KB_CODEX_DELEGATE_PATH: delegatePath,
    FAKE_MODE: 'invalid',
  }));
});

test('delegate stderr 默认丢弃，仅 KB_DEBT_DEBUG 非空时转发', () => {
  const quiet = runHook(JSON.stringify({ hook_event_name: 'SessionStart' }), {
    KB_CODEX_DELEGATE_PATH: delegatePath,
    FAKE_STDERR: 'delegate diagnostic',
  });
  assert.equal(quiet.status, 0);
  assert.equal(quiet.stderr, '');
  assert.notEqual(quiet.stdout, '');

  const debug = runHook(JSON.stringify({ hook_event_name: 'SessionStart' }), {
    KB_CODEX_DELEGATE_PATH: delegatePath,
    KB_DEBT_DEBUG: '1',
    FAKE_STDERR: 'delegate diagnostic',
  });
  assert.equal(debug.status, 0);
  assert.equal(debug.stderr, 'delegate diagnostic');
  assert.notEqual(debug.stdout, '');
});

test('delegate 超时被有界终止并静默放行', () => {
  const startedAt = Date.now();
  const result = runHook(JSON.stringify({ hook_event_name: 'SessionStart' }), {
    KB_CODEX_DELEGATE_PATH: delegatePath,
    KB_CODEX_DELEGATE_TIMEOUT_MS: '50',
    FAKE_MODE: 'hang',
  });
  assertSilentSuccess(result);
  assert.ok(Date.now() - startedAt < 2_000, '50ms seam 应有界终止 delegate');
});

test('显式 KB_DEBT_STATE 原样保留', () => {
  const explicitState = join(workDir, 'exact', '..', 'explicit-state.json');
  const { record } = runRecorded({
    hook_event_name: 'SessionStart',
    session_id: 'original',
  }, { KB_DEBT_STATE: explicitState });
  assert.equal(record.env.debtState, explicitState);
});

test('显式 KB_DEBT_DIR 按原始 session 派生状态路径', () => {
  const debtDir = join(workDir, 'explicit-debt-dir');
  const { record } = runRecorded({
    hook_event_name: 'SessionStart',
    session_id: 'codex-session',
  }, { KB_DEBT_DIR: debtDir });
  assert.equal(record.env.debtState, join(debtDir, 'codex-session.json'));
});

test('默认债务状态落在 tmp/kb-debt/codex', () => {
  const { record } = runRecorded({
    hook_event_name: 'SessionStart',
    session_id: 'codex-session',
  });
  assert.equal(
    record.env.debtState,
    join(tmpdir(), 'kb-debt', 'codex', 'codex-session.json'),
  );
});

test('payload 缺 session_id 时 debt session 回退环境再回退 default', () => {
  const ambient = runRecorded({ hook_event_name: 'SessionStart' }, {
    KB_DEBT_SESSION: 'ambient-session',
  });
  assert.equal(
    ambient.record.env.debtState,
    join(tmpdir(), 'kb-debt', 'codex', 'ambient-session.json'),
  );

  const fallback = runRecorded({ hook_event_name: 'SessionStart' });
  assert.equal(
    fallback.record.env.debtState,
    join(tmpdir(), 'kb-debt', 'codex', 'default.json'),
  );
});

test('debt session sanitizer 阻止路径穿越，并明确保留已知碰撞风险', () => {
  const slash = runRecorded({
    hook_event_name: 'SessionStart',
    session_id: 'a/b',
  });
  const question = runRecorded({
    hook_event_name: 'SessionStart',
    session_id: 'a?b',
  });
  assert.equal(slash.record.env.debtState, join(tmpdir(), 'kb-debt', 'codex', 'a_b.json'));
  assert.equal(question.record.env.debtState, slash.record.env.debtState);
});

test('flow key 按 KB_FLOW_SESSION、Claude session、default 三档解析', () => {
  const explicit = runRecorded({
    hook_event_name: 'PreToolUse',
    session_id: 'codex-original',
  }, {
    KB_FLOW_SESSION: 'explicit-flow',
    CLAUDE_CODE_SESSION_ID: 'claude-flow',
  });
  assert.equal(explicit.record.payload.session_id, 'explicit-flow');

  const claude = runRecorded({
    hook_event_name: 'PreToolUse',
    session_id: 'codex-original',
  }, {
    CLAUDE_CODE_SESSION_ID: 'claude-flow',
  });
  assert.equal(claude.record.payload.session_id, 'claude-flow');

  const fallback = runRecorded({
    hook_event_name: 'PreToolUse',
    session_id: 'codex-original',
  });
  assert.equal(fallback.record.payload.session_id, 'default');
});

test('相同 flow 桶不合并不同原始 Codex session 的债务状态', () => {
  const first = runRecorded({
    hook_event_name: 'PreToolUse',
    session_id: 'codex-one',
  }, { KB_FLOW_SESSION: 'shared-flow' });
  const second = runRecorded({
    hook_event_name: 'PreToolUse',
    session_id: 'codex-two',
  }, { KB_FLOW_SESSION: 'shared-flow' });
  assert.equal(first.record.payload.session_id, 'shared-flow');
  assert.equal(second.record.payload.session_id, 'shared-flow');
  assert.notEqual(first.record.env.debtState, second.record.env.debtState);
});

test('Stop 强制 emit，非 Stop 完整保留 ambient emit', () => {
  const stop = runRecorded({
    hook_event_name: 'Stop',
    session_id: 'stop',
  }, { KB_DEBT_EMIT: '0' });
  assert.equal(stop.record.env.debtEmit, '1');

  const absent = runRecorded({ hook_event_name: 'SessionStart' });
  assert.equal(absent.record.env.debtEmit, null);

  const ambient = runRecorded({ hook_event_name: 'PreToolUse' }, {
    KB_DEBT_EMIT: 'ambient',
  });
  assert.equal(ambient.record.env.debtEmit, 'ambient');
});

test('真实 delegate 的 SessionStart 输出完整 bootstrap、menu-only 并在 CLI 双失败时留白', () => {
  const payload = {
    hook_event_name: 'SessionStart',
    session_id: 'codex-bootstrap',
    cwd: workDir,
  };
  const baseEnv = { KB_CLI_PATH: realDelegateCliPath };

  const full = runHook(JSON.stringify(payload), baseEnv);
  assert.equal(full.status, 0);
  assert.equal(full.stderr, '');
  const fullOutput = JSON.parse(full.stdout);
  assert.equal(fullOutput.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(fullOutput.hookSpecificOutput.additionalContext, /^<x-kb cmd="hook" kind="bootstrap" v="1">/);
  assert.match(fullOutput.hookSpecificOutput.additionalContext, /CLI 当前权威协议/);
  assert.match(fullOutput.hookSpecificOutput.additionalContext, /write-plan/);

  const menuOnly = runHook(JSON.stringify(payload), {
    ...baseEnv,
    FAKE_CORE_FAIL: '1',
  });
  assert.equal(menuOnly.status, 0);
  assert.equal(menuOnly.stderr, '');
  const menuOutput = JSON.parse(menuOnly.stdout);
  assert.match(menuOutput.hookSpecificOutput.additionalContext, /^<x-kb cmd="hook" kind="menu" v="1">/);
  assert.match(menuOutput.hookSpecificOutput.additionalContext, /skills get core/);

  const unavailable = runHook(JSON.stringify(payload), {
    ...baseEnv,
    FAKE_CORE_FAIL: '1',
    FAKE_SCENARIOS_FAIL: '1',
  });
  assertSilentSuccess(unavailable);

  const missingCli = runHook(JSON.stringify(payload), {
    KB_CLI_PATH: join(workDir, 'missing-real-cli.mjs'),
  });
  assertSilentSuccess(missingCli);
});

test('真实 delegate 的 PreToolUse 按 flow 优先级阻断且债务状态按原始 Codex session 隔离', () => {
  const cases = [
    {
      name: 'default',
      originalSession: 'codex-default',
      expectedFlow: 'default',
      env: {},
    },
    {
      name: 'explicit',
      originalSession: 'codex-explicit',
      expectedFlow: 'explicit-flow',
      env: {
        KB_FLOW_SESSION: 'explicit-flow',
        CLAUDE_CODE_SESSION_ID: 'claude-flow',
      },
    },
    {
      name: 'claude',
      originalSession: 'codex-claude',
      expectedFlow: 'claude-flow',
      env: { CLAUDE_CODE_SESSION_ID: 'claude-flow' },
    },
  ];

  for (const item of cases) {
    const fixture = createRealFixture(`pretool-${item.name}`);
    const result = runRealDelegate({
      hook_event_name: 'PreToolUse',
      session_id: item.originalSession,
      tool_name: 'Bash',
      tool_input: { command: 'x-kb flow next --on main' },
    }, fixture, {
      FAKE_ATTENTION_MODE: 'gate',
      FAKE_EXPECT_FLOW_SESSION: item.expectedFlow,
      ...item.env,
    });
    const output = JSON.parse(result.stdout);
    assert.equal(output.hookSpecificOutput.hookEventName, 'PreToolUse');
    assert.equal(output.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(output.hookSpecificOutput.permissionDecisionReason, /health-check/);

    const attention = readCliRecords(fixture).find((record) => record.command === 'attention');
    assert.equal(attention.flowSession, item.expectedFlow, `${item.name} 应把 flow key 传给真实 delegate`);
    assert.equal(
      attention.debtState,
      join(fixture.debtDir, `${item.originalSession}.json`),
      `${item.name} 的债务状态应按原始 Codex session 隔离`,
    );
  }
});

test('真实 delegate 的 PreToolUse 对已过闸和无关工具静默放行', () => {
  const approvedFixture = createRealFixture('pretool-approved');
  const approved = runRealDelegate({
    hook_event_name: 'PreToolUse',
    session_id: 'codex-approved',
    tool_name: 'Bash',
    tool_input: { command: 'x-kb flow next --on main' },
  }, approvedFixture, {
    FAKE_ATTENTION_MODE: 'approved',
    FAKE_EXPECT_FLOW_SESSION: 'approved-flow',
    KB_FLOW_SESSION: 'approved-flow',
  });
  assertSilentSuccess(approved);

  for (const [label, payload] of [
    ['unrelated-command', {
      hook_event_name: 'PreToolUse',
      session_id: 'codex-unrelated-command',
      tool_name: 'Bash',
      tool_input: { command: 'x-kb flow status --on main' },
    }],
    ['unrelated-tool', {
      hook_event_name: 'PreToolUse',
      session_id: 'codex-unrelated-tool',
      tool_name: 'Read',
      tool_input: { command: 'x-kb flow next --on main' },
    }],
  ]) {
    const fixture = createRealFixture(`pretool-${label}`);
    const result = runRealDelegate(payload, fixture, {
      FAKE_ATTENTION_MODE: 'gate',
      FAKE_EXPECT_FLOW_SESSION: 'default',
    });
    assertSilentSuccess(result);
    assert.deepEqual(readCliRecords(fixture), [], `${label} 不应调用 attention`);
  }
});

test('真实 delegate 的 Stop 在无债务和无停滞时静默但推进原始 session 状态', () => {
  const fixture = createRealFixture('stop-quiet');
  const result = runRealDelegate({
    hook_event_name: 'Stop',
    session_id: 'codex-quiet',
  }, fixture, {
    KB_FLOW_SESSION: 'quiet-flow',
  });
  assertSilentSuccess(result);

  const originalState = join(fixture.debtDir, 'codex-quiet.json');
  assert.equal(existsSync(originalState), true);
  assert.equal(JSON.parse(readFileSync(originalState, 'utf8')).tick, 1);
  assert.equal(existsSync(join(fixture.debtDir, 'quiet-flow.json')), false);
});

test('真实 delegate 的 Stop 路由债提醒转换为 Codex block 且状态仍按原始 session 隔离', () => {
  const fixture = createRealFixture('stop-staleness');
  const flowSession = 'staleness-flow';
  writeFileSync(join(fixture.flowDir, `${flowSession}.sync`), 'sync');
  const payload = {
    hook_event_name: 'Stop',
    session_id: 'codex-staleness',
  };
  const env = {
    KB_FLOW_SESSION: flowSession,
    KB_FLOW_NUDGE: '0',
    KB_DEBT_THRESHOLDS: '100,200',
  };

  assertSilentSuccess(runRealDelegate(payload, fixture, env));
  appendFileSync(fixture.transcriptPath, `${JSON.stringify({
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text: 'x'.repeat(300) }] },
  })}\n`);
  const reminder = runRealDelegate(payload, fixture, env);
  const output = JSON.parse(reminder.stdout);
  assert.equal(output.decision, 'block');
  assert.match(output.reason, /^<x-kb cmd="hook" kind="staleness" v="1">/);
  assert.match(output.reason, /kb-routing/);

  assert.equal(existsSync(join(fixture.debtDir, 'codex-staleness.json')), true);
  assert.equal(existsSync(join(fixture.debtDir, `${flowSession}.json`)), false);
});

test('真实 delegate 的 Stop 停滞只阻断一次，continuation 不推进状态', () => {
  const fixture = createRealFixture('stop-nudge');
  const flowSession = 'nudge-flow';
  const instanceDir = join(fixture.flowDir, flowSession);
  mkdirSync(instanceDir, { recursive: true });
  writeFileSync(join(instanceDir, 'main.json'), JSON.stringify({ chain: [] }));
  const payload = {
    hook_event_name: 'Stop',
    session_id: 'codex-nudge',
  };
  const env = {
    KB_FLOW_SESSION: flowSession,
    KB_DEBT_THRESHOLDS: '999999,1999999',
  };

  assertSilentSuccess(runRealDelegate(payload, fixture, env));
  assertSilentSuccess(runRealDelegate(payload, fixture, env));
  const stalled = runRealDelegate(payload, fixture, env);
  const output = JSON.parse(stalled.stdout);
  assert.equal(output.decision, 'block');
  assert.match(output.reason, /^<x-kb cmd="hook" kind="nudge" v="1">/);
  assert.match(output.reason, /main/);

  const statePath = join(fixture.debtDir, 'codex-nudge.json');
  const beforeContinuation = readFileSync(statePath, 'utf8');
  const continuation = runRealDelegate({
    ...payload,
    stop_hook_active: true,
  }, fixture, env);
  assertSilentSuccess(continuation);
  assert.equal(readFileSync(statePath, 'utf8'), beforeContinuation);

  assertSilentSuccess(runRealDelegate(payload, fixture, env));
  assert.equal(JSON.parse(readFileSync(statePath, 'utf8')).tick, 4);
});
