#!/usr/bin/env node

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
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
const workDir = mkdtempSync(join(tmpdir(), 'kb-codex-hook-'));
const delegatePath = join(workDir, 'fake-delegate.mjs');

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

after(() => rmSync(workDir, { recursive: true, force: true }));

const ISOLATED_ENV_KEYS = [
  'KB_CODEX_DEBUG',
  'KB_CODEX_DELEGATE_PATH',
  'KB_CODEX_DELEGATE_TIMEOUT_MS',
  'KB_DEBT_DIR',
  'KB_DEBT_EMIT',
  'KB_DEBT_SESSION',
  'KB_DEBT_STATE',
  'KB_FLOW_SESSION',
  'CLAUDE_CODE_SESSION_ID',
  'FAKE_MODE',
  'FAKE_RECORD_PATH',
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

test('delegate stderr 默认丢弃，仅 KB_CODEX_DEBUG 非空时转发', () => {
  const quiet = runHook(JSON.stringify({ hook_event_name: 'SessionStart' }), {
    KB_CODEX_DELEGATE_PATH: delegatePath,
    FAKE_STDERR: 'delegate diagnostic',
  });
  assert.equal(quiet.status, 0);
  assert.equal(quiet.stderr, '');
  assert.notEqual(quiet.stdout, '');

  const debug = runHook(JSON.stringify({ hook_event_name: 'SessionStart' }), {
    KB_CODEX_DELEGATE_PATH: delegatePath,
    KB_CODEX_DEBUG: '1',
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
