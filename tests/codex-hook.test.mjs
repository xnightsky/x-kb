#!/usr/bin/env node

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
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
      debtAdapter: process.env.KB_DEBT_ADAPTER ?? null,
      kbModel: process.env.KB_MODEL ?? null,
      flowSession: process.env.KB_FLOW_SESSION ?? null,
      claudeSession: process.env.CLAUDE_CODE_SESSION_ID ?? null,
      xkbDir: process.env.X_KB_DIR ?? null,
      runtimeOnly: process.env.X_KB_RUNTIME_TOPOLOGY_ONLY ?? null,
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
import { appendFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

const command = process.argv[2];
// probe 分支先于记录：这些用例只关心 delegate 侧行为，闸门另有专测。
if (command === '__runtime-probe') {
  console.log(JSON.stringify({
    protocol: 'x-kb-runtime-probe/v1',
    ok: true,
    enabled: true,
    path: realpathSync(join(process.env.X_KB_DIR, '.kb-topology.yaml')),
    errors: [],
  }));
  process.exit(0);
}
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
} else if (command === 'injection-policy') {
  // 全 ⚙ 投影：staleness emit（阈值由用例 KB_DEBT_THRESHOLDS env 压过），其余 kind emit。
  console.log(JSON.stringify({
    ok: true,
    configPresent: true,
    policyVersion: 'fake',
    kinds: {
      bootstrap: { supported: true, configDriven: true, mode: 'emit', events: { emit: 'SessionStart' } },
      menu: { supported: true, configDriven: true, mode: 'emit', events: { emit: 'SessionStart' } },
      staleness: { supported: true, configDriven: true, mode: 'emit', thresholds: { volumeUnit: 'bytes', arm: 16384, hard: 49152, cooldown: 1 }, events: { inject: 'Stop', account: 'Stop' } },
      nudge: { supported: true, configDriven: true, mode: 'emit', stallTicks: 2, scope: 'session', events: { check: 'Stop' } },
      flowGate: { supported: true, configDriven: true, mode: 'emit', events: { gate: 'PreToolUse' } },
    },
  }));
} else {
  process.exit(1);
}
`);

const baseTopologyPath = resolve(here, '..', '.kb-topology.base.yaml');
const realCliPath = resolve(here, '..', 'cli', 'kb-cli.mjs');
const probeCliPath = join(workDir, 'fake-probe-cli.mjs');

// 可控探针 CLI：只回答 __runtime-probe，用于协议偏差、超时与线性化点用例。
writeFileSync(probeCliPath, `
import { realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

if (process.argv[2] !== '__runtime-probe') process.exit(1);
if (process.env.FAKE_PROBE_MARKER) writeFileSync(process.env.FAKE_PROBE_MARKER, 'probed');
const mode = process.env.FAKE_PROBE_MODE || 'ok';
if (mode === 'hang') setInterval(() => {}, 1_000);
else if (mode === 'legacy') process.exit(2);
else if (mode === 'garbage') { console.log('not json at all'); process.exit(0); }
else {
  const topology = join(process.env.X_KB_DIR, '.kb-topology.yaml');
  const canonical = realpathSync(topology);
  if (mode === 'slow') {
    const until = Date.now() + Number(process.env.FAKE_PROBE_DELAY_MS || 0);
    while (Date.now() < until) { /* 忙等，模拟慢 preflight */ }
  }
  const body = {
    protocol: mode === 'wrong-protocol' ? 'x-kb-runtime-probe/v0' : 'x-kb-runtime-probe/v1',
    ok: mode !== 'not-ok',
    enabled: mode !== 'not-enabled',
    path: mode === 'wrong-path' ? canonical + '.other' : canonical,
    errors: [],
  };
  console.log(JSON.stringify(body));
  // 线性化点用例：授权成功之后立刻删除运行时 topology。
  if (mode === 'ok-then-delete') rmSync(topology, { force: true });
  process.exit(0);
}
`);

const VALID_TOPOLOGY = `extends: ${JSON.stringify(baseTopologyPath)}\nversion: 2\nskills: {}\ncli:\n  flow:\n    machines: []\n  scenarios: []\n`;
const DISABLED_TOPOLOGY = `extends: ${JSON.stringify(baseTopologyPath)}\nversion: 2\nskills: {}\ncli:\n  enable: false\n  flow:\n    machines: []\n  scenarios: []\n`;
const INVALID_TOPOLOGY = 'version: invalid\n';

let repoIndex = 0;
/**
 * 建一个带真实 `.git` 标记的临时仓；kind 决定仓内运行时 topology 形态。
 * kind: valid | disabled | invalid | example-only | missing
 */
function createRepo(kind, label = 'repo') {
  const root = join(workDir, `${label}-${repoIndex++}`);
  mkdirSync(join(root, '.git'), { recursive: true });
  if (kind === 'valid') writeFileSync(join(root, '.kb-topology.yaml'), VALID_TOPOLOGY);
  else if (kind === 'disabled') writeFileSync(join(root, '.kb-topology.yaml'), DISABLED_TOPOLOGY);
  else if (kind === 'invalid') writeFileSync(join(root, '.kb-topology.yaml'), INVALID_TOPOLOGY);
  else if (kind === 'example-only') writeFileSync(join(root, '.kb-topology.example.yaml'), VALID_TOPOLOGY);
  return root;
}

/** 默认接入仓：既有正例继续经硬闸进入 delegate。 */
const defaultRepo = createRepo('valid', 'default-repo');

/** 递归列出目录内相对路径，用于断言负例未新建任何文件。 */
function listTree(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name).slice(dir.length + 1))
    .sort();
}

/** 逐文件比较 bytes 与 mtime。 */
function snapshotFiles(files) {
  const out = {};
  for (const [key, path] of Object.entries(files)) {
    out[key] = { content: readFileSync(path, 'utf8'), mtimeMs: statSync(path).mtimeMs };
  }
  return out;
}

const FROZEN_MTIME = new Date('2020-01-02T03:04:05.000Z');

/**
 * 在未接入仓里预埋共享 default flow 桶的残留：sync marker、停滞实例、债务状态与 trace。
 * 负例必须在读取这些状态之前就静默。
 */
function seedResidue(root) {
  const flowDir = join(root, 'flow');
  const debtDir = join(root, 'debt');
  mkdirSync(join(flowDir, 'default'), { recursive: true });
  mkdirSync(debtDir, { recursive: true });
  const files = {
    sync: join(flowDir, 'default.sync'),
    instance: join(flowDir, 'default', 'main.json'),
    debt: join(debtDir, 'codex-negative.json'),
    trace: join(root, 'recall-trace.jsonl'),
  };
  writeFileSync(files.sync, 'pre-existing-sync\n');
  writeFileSync(files.instance, JSON.stringify({ chain: [] }));
  writeFileSync(files.debt, JSON.stringify({
    tick: 3, armed: true, kbDebt: 0, reminderLevel: 0, lastLines: 0, lastMarkerMtime: 0, flowSeen: {},
  }));
  writeFileSync(files.trace, '{"existing":"trace"}\n');
  for (const path of Object.values(files)) utimesSync(path, FROZEN_MTIME, FROZEN_MTIME);
  return {
    flowDir,
    debtDir,
    files,
    snapshot: snapshotFiles(files),
    flowTree: listTree(flowDir),
    debtTree: listTree(debtDir),
  };
}

/** 断言负例既没有产生新文件，也没有改动任何预埋文件。 */
function assertResidueUntouched(residue) {
  assert.deepEqual(snapshotFiles(residue.files), residue.snapshot, '预埋文件的内容与 mtime 必须逐字节不变');
  assert.deepEqual(listTree(residue.flowDir), residue.flowTree, 'flow 目录不得新增条目');
  assert.deepEqual(listTree(residue.debtDir), residue.debtTree, 'debt 目录不得新增条目');
}

after(() => rmSync(workDir, { recursive: true, force: true }));

const ISOLATED_ENV_KEYS = [
  'KB_DEBT_ADAPTER',
  'KB_MODEL',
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
  'X_KB_DIR',
  'X_KB_RUNTIME_TOPOLOGY_ONLY',
  'CLAUDE_CODE_SESSION_ID',
  'FAKE_ATTENTION_MODE',
  'FAKE_PROBE_DELAY_MS',
  'FAKE_PROBE_MARKER',
  'FAKE_PROBE_MODE',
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
    cwd: defaultRepo,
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
  const result = runHook(JSON.stringify({ cwd: defaultRepo, ...payload }), {
    KB_CLI_PATH: realCliPath,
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
  const gated = { cwd: defaultRepo, hook_event_name: 'SessionStart' };
  assertSilentSuccess(runHook(JSON.stringify(gated), {
    KB_CLI_PATH: realCliPath,
    KB_CODEX_DELEGATE_PATH: join(workDir, 'missing-delegate.mjs'),
  }));
  assertSilentSuccess(runHook(JSON.stringify(gated), {
    KB_CLI_PATH: realCliPath,
    KB_CODEX_DELEGATE_PATH: delegatePath,
    FAKE_MODE: 'nonzero',
  }));
  assertSilentSuccess(runHook(JSON.stringify(gated), {
    KB_CLI_PATH: realCliPath,
    KB_CODEX_DELEGATE_PATH: delegatePath,
    FAKE_MODE: 'invalid',
  }));
});

test('delegate stderr 默认丢弃，仅 KB_DEBT_DEBUG 非空时转发', () => {
  const gated = JSON.stringify({ cwd: defaultRepo, hook_event_name: 'SessionStart' });
  const quiet = runHook(gated, {
    KB_CLI_PATH: realCliPath,
    KB_CODEX_DELEGATE_PATH: delegatePath,
    FAKE_STDERR: 'delegate diagnostic',
  });
  assert.equal(quiet.status, 0);
  assert.equal(quiet.stderr, '');
  assert.notEqual(quiet.stdout, '');

  const debug = runHook(gated, {
    KB_CLI_PATH: realCliPath,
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
  const result = runHook(JSON.stringify({ cwd: defaultRepo, hook_event_name: 'SessionStart' }), {
    KB_CLI_PATH: probeCliPath,
    KB_CODEX_DELEGATE_PATH: delegatePath,
    KB_CODEX_DELEGATE_TIMEOUT_MS: '800',
    FAKE_MODE: 'hang',
  });
  assertSilentSuccess(result);
  assert.ok(Date.now() - startedAt < 3_000, '共享预算应有界终止挂起的 delegate');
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

test('wrapper 固定下发 KB_DEBT_ADAPTER=codex，KB_DEBT_EMIT 全事件原样透传', () => {
  // 2026-08-03 起 codex 在 DSL 单列：分叉由 KB_DEBT_ADAPTER 承载，Stop 不再强开 KB_DEBT_EMIT；
  // 用户手动设的 KB_DEBT_EMIT 原样透传，仍在 delegate 内压过投影。
  const stop = runRecorded({
    hook_event_name: 'Stop',
    session_id: 'stop',
  }, { KB_DEBT_EMIT: '0' });
  assert.equal(stop.record.env.debtAdapter, 'codex');
  assert.equal(stop.record.env.debtEmit, '0', 'Stop 不再强开 emit，ambient 值透传');

  const absent = runRecorded({ hook_event_name: 'SessionStart' });
  assert.equal(absent.record.env.debtAdapter, 'codex');
  assert.equal(absent.record.env.debtEmit, null);

  const ambient = runRecorded({ hook_event_name: 'PreToolUse' }, {
    KB_DEBT_EMIT: 'ambient',
  });
  assert.equal(ambient.record.env.debtAdapter, 'codex');
  assert.equal(ambient.record.env.debtEmit, 'ambient');
});

test('wrapper 把 payload.model 喂入 KB_MODEL（显式 env 优先，无 model 不置位）', () => {
  // model 维统一档（when:{host:'*',model:...}）经通用层 KB_MODEL seam 生效；
  // codex 官方 hooks payload 公共字段含 model，wrapper 负责喂入，显式 KB_MODEL 不覆盖。
  const fed = runRecorded({ hook_event_name: 'Stop', session_id: 'm1', model: 'deepseek-v4-flash' });
  assert.equal(fed.record.env.kbModel, 'deepseek-v4-flash', 'payload.model 喂入 KB_MODEL');

  const explicit = runRecorded({ hook_event_name: 'Stop', session_id: 'm2', model: 'deepseek-v4-flash' }, {
    KB_MODEL: 'my-explicit-model',
  });
  assert.equal(explicit.record.env.kbModel, 'my-explicit-model', '显式 KB_MODEL 优先，不被 payload.model 覆盖');

  const absent = runRecorded({ hook_event_name: 'SessionStart' });
  assert.equal(absent.record.env.kbModel, null, 'payload 无 model → KB_MODEL 不置位');
});

test('真实 delegate 的 SessionStart 输出完整 bootstrap、menu-only 并在 CLI 双失败时留白', () => {
  const payload = {
    hook_event_name: 'SessionStart',
    session_id: 'codex-bootstrap',
    cwd: defaultRepo,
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
    model: 'deepseek-v4-flash',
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

  const policyCalls = readCliRecords(fixture).filter((record) => record.command === 'injection-policy');
  assert.ok(policyCalls.length > 0, 'delegate 应查询 injection-policy 投影');
  assert.deepEqual(
    policyCalls[0].args,
    ['injection-policy', '--adapter', 'codex', '--model', 'deepseek-v4-flash', '--json'],
    'codex wrapper 应让 delegate 读 host:codex 投影（KB_DEBT_ADAPTER=codex），并透传 model 维（payload.model→KB_MODEL）',
  );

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

// ---------------------------------------------------------------------------
// 激活硬闸：未维护运行时 topology 的仓库必须完全静默
// ---------------------------------------------------------------------------

const GATE_EVENTS = ['SessionStart', 'PreToolUse', 'Stop'];

/** 构造一次带残留、带哨兵的 hook 调用，返回结果与可断言的零 I/O 上下文。 */
function runGated(repo, event, env = {}, payloadExtra = {}) {
  const residue = seedResidue(repo);
  const sentinel = join(repo, `delegate-sentinel-${event}.json`);
  const payload = {
    cwd: repo,
    hook_event_name: event,
    session_id: 'codex-negative',
    transcript_path: join(repo, 'transcript.jsonl'),
    ...(event === 'PreToolUse'
      ? { tool_name: 'Bash', tool_input: { command: 'x-kb flow next --on main' } }
      : {}),
    ...payloadExtra,
  };
  writeFileSync(join(repo, 'transcript.jsonl'), '');
  const result = runHook(JSON.stringify(payload), {
    KB_CLI_PATH: realCliPath,
    KB_CODEX_DELEGATE_PATH: delegatePath,
    FAKE_RECORD_PATH: sentinel,
    KB_FLOW_DIR: residue.flowDir,
    KB_DEBT_DIR: residue.debtDir,
    KB_DEBT_THRESHOLDS: '1,2',
    ...env,
  });
  return { result, residue, sentinel };
}

for (const kind of ['missing', 'example-only', 'invalid', 'disabled']) {
  test(`未接入仓（${kind}）三事件全部静默且零持久 I/O`, () => {
    for (const event of GATE_EVENTS) {
      const repo = createRepo(kind, `gate-${kind}-${event}`);
      const { result, residue, sentinel } = runGated(repo, event);
      assertSilentSuccess(result);
      assert.equal(existsSync(sentinel), false, `${kind}/${event} 不得启动 delegate`);
      assertResidueUntouched(residue);
    }
  });
}

test('有效且启用的仓内 topology 保留既有三事件行为', () => {
  for (const event of GATE_EVENTS) {
    const repo = createRepo('valid', `gate-valid-${event}`);
    const { result, sentinel } = runGated(repo, event);
    assert.equal(result.status, 0);
    assert.equal(existsSync(sentinel), true, `${event} 应进入 delegate`);
    const record = JSON.parse(readFileSync(sentinel, 'utf8'));
    assert.equal(
      realpathSync(record.env.xkbDir),
      realpathSync(repo),
      'delegate 应收到钉死的仓内 X_KB_DIR',
    );
    assert.equal(
      realpathSync(join(record.env.xkbDir, '.kb-topology.yaml')),
      realpathSync(join(repo, '.kb-topology.yaml')),
      '钉死目录必须正好含被授权的 canonical topology',
    );
    assert.equal(record.env.runtimeOnly, '1', 'delegate 必须处于严格运行时解析模式');
  }
});

test('.git 为文件（linked worktree / submodule）时仍能定位仓根', () => {
  const root = join(workDir, 'gitfile-repo');
  const sub = join(root, 'src', 'nested');
  mkdirSync(sub, { recursive: true });
  // linked worktree 的 .git 是文件而非目录，内容为 `gitdir: <path>`。
  writeFileSync(join(root, '.git'), 'gitdir: /elsewhere/.git/worktrees/x\n');
  writeFileSync(join(root, '.kb-topology.yaml'), VALID_TOPOLOGY);
  const { result, sentinel } = runGated(sub, 'SessionStart');
  assert.equal(result.status, 0);
  assert.equal(existsSync(sentinel), true, '.git 为文件时也应向上定位到仓根并授权');
  assert.equal(
    realpathSync(JSON.parse(readFileSync(sentinel, 'utf8')).env.xkbDir),
    realpathSync(root),
  );
});

test('payload 缺 cwd 时回退进程自身 cwd', () => {
  const repo = createRepo('valid', 'gate-no-cwd');
  const sentinel = join(repo, 'delegate-sentinel-nocwd.json');
  // 不带 cwd 字段；以仓目录作为 hook 子进程的 cwd 启动。
  const activated = runHook(
    JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'no-cwd' }),
    { KB_CLI_PATH: realCliPath, KB_CODEX_DELEGATE_PATH: delegatePath, FAKE_RECORD_PATH: sentinel },
    { cwd: repo },
  );
  assert.equal(activated.status, 0);
  assert.equal(existsSync(sentinel), true, '进程 cwd 在已接入仓内时应授权');

  const plain = join(workDir, 'no-cwd-not-a-repo');
  mkdirSync(plain, { recursive: true });
  const plainSentinel = join(plain, 'sentinel.json');
  const silent = runHook(
    JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'no-cwd' }),
    { KB_CLI_PATH: realCliPath, KB_CODEX_DELEGATE_PATH: delegatePath, FAKE_RECORD_PATH: plainSentinel },
    { cwd: plain },
  );
  assertSilentSuccess(silent);
  assert.equal(existsSync(plainSentinel), false, '进程 cwd 非 Git 仓时应静默');
});

test('非 Git 目录不启动 preflight 也不 delegate', () => {
  const plain = join(workDir, 'not-a-git-repo');
  mkdirSync(plain, { recursive: true });
  writeFileSync(join(plain, '.kb-topology.yaml'), VALID_TOPOLOGY);
  for (const event of GATE_EVENTS) {
    const { result, residue, sentinel } = runGated(plain, event);
    assertSilentSuccess(result);
    assert.equal(existsSync(sentinel), false);
    assertResidueUntouched(residue);
  }
});

test('仓内相对与绝对 X_KB_DIR 优先于仓根 runtime', () => {
  for (const style of ['relative', 'absolute']) {
    const repo = createRepo('invalid', `gate-override-${style}`);
    const configDir = join(repo, '.x-kb');
    mkdirSync(configDir, { recursive: true });
    writeFileSync(join(configDir, '.kb-topology.yaml'), VALID_TOPOLOGY);
    const { result, sentinel } = runGated(repo, 'SessionStart', {
      X_KB_DIR: style === 'relative' ? '.x-kb' : configDir,
    });
    assert.equal(result.status, 0);
    assert.equal(existsSync(sentinel), true, `${style} 覆盖应被授权`);
    const record = JSON.parse(readFileSync(sentinel, 'utf8'));
    assert.equal(
      realpathSync(record.env.xkbDir),
      realpathSync(configDir),
      `${style} 覆盖应钉死到覆盖目录`,
    );
  }
});

test('X_KB_DIR 缺失 topology 时回退仓根 runtime', () => {
  const repo = createRepo('valid', 'gate-override-empty');
  const emptyDir = join(repo, 'empty-config');
  mkdirSync(emptyDir, { recursive: true });
  const { result, sentinel } = runGated(repo, 'SessionStart', { X_KB_DIR: emptyDir });
  assert.equal(result.status, 0);
  assert.equal(existsSync(sentinel), true);
  assert.equal(
    realpathSync(JSON.parse(readFileSync(sentinel, 'utf8')).env.xkbDir),
    realpathSync(repo),
  );
});

test('仓外绝对 X_KB_DIR 不能激活 hooks', () => {
  const outside = join(workDir, 'outside-config');
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, '.kb-topology.yaml'), VALID_TOPOLOGY);
  const repo = createRepo('missing', 'gate-outside');
  for (const event of GATE_EVENTS) {
    const { result, residue, sentinel } = runGated(repo, event, { X_KB_DIR: outside });
    assertSilentSuccess(result);
    assert.equal(existsSync(sentinel), false);
    assertResidueUntouched(residue);
  }
});

test('sibling-prefix 目录不算仓内', () => {
  const repo = join(workDir, 'sib');
  const sibling = join(workDir, 'sib-evil');
  mkdirSync(join(repo, '.git'), { recursive: true });
  mkdirSync(sibling, { recursive: true });
  writeFileSync(join(sibling, '.kb-topology.yaml'), VALID_TOPOLOGY);
  const { result, residue, sentinel } = runGated(repo, 'SessionStart', { X_KB_DIR: sibling });
  assertSilentSuccess(result);
  assert.equal(existsSync(sentinel), false);
  assertResidueUntouched(residue);
});

test('symlink/junction 逃逸出仓的 topology 不能激活 hooks', () => {
  const outside = join(workDir, 'escape-target');
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, '.kb-topology.yaml'), VALID_TOPOLOGY);

  // 目录 junction 在 Windows 上无需管理员权限，覆盖真实 worktree 的链接形态。
  const junctionRepo = createRepo('missing', 'gate-junction');
  const junctionDir = join(junctionRepo, '.x-kb');
  symlinkSync(outside, junctionDir, process.platform === 'win32' ? 'junction' : 'dir');
  const viaJunction = runGated(junctionRepo, 'SessionStart', { X_KB_DIR: '.x-kb' });
  assertSilentSuccess(viaJunction.result);
  assert.equal(existsSync(viaJunction.sentinel), false, 'junction 逃逸不得授权');
  assertResidueUntouched(viaJunction.residue);

  const fileRepo = createRepo('missing', 'gate-symlink');
  try {
    symlinkSync(join(outside, '.kb-topology.yaml'), join(fileRepo, '.kb-topology.yaml'), 'file');
  } catch {
    return; // 无文件符号链接权限时，junction 分支已覆盖逃逸语义
  }
  const viaFile = runGated(fileRepo, 'SessionStart');
  assertSilentSuccess(viaFile.result);
  assert.equal(existsSync(viaFile.sentinel), false, '仓根 topology 符号链接逃逸不得授权');
  assertResidueUntouched(viaFile.residue);
});

test('旧 CLI 与协议偏差的探针输出一律静默', () => {
  for (const mode of ['legacy', 'garbage', 'wrong-protocol', 'not-ok', 'not-enabled', 'wrong-path']) {
    const repo = createRepo('valid', `gate-proto-${mode}`);
    const { result, residue, sentinel } = runGated(repo, 'Stop', {
      KB_CLI_PATH: probeCliPath,
      FAKE_PROBE_MODE: mode,
    });
    assertSilentSuccess(result);
    assert.equal(existsSync(sentinel), false, `${mode} 不得进入 delegate`);
    assertResidueUntouched(residue);
  }
});

test('preflight 挂起被同一预算有界终止', () => {
  const repo = createRepo('valid', 'gate-preflight-hang');
  const startedAt = Date.now();
  const { result, residue, sentinel } = runGated(repo, 'Stop', {
    KB_CLI_PATH: probeCliPath,
    FAKE_PROBE_MODE: 'hang',
    KB_CODEX_DELEGATE_TIMEOUT_MS: '400',
  });
  assertSilentSuccess(result);
  assert.equal(existsSync(sentinel), false);
  assertResidueUntouched(residue);
  assert.ok(Date.now() - startedAt < 3_000, '挂起的 preflight 必须被有界终止');
});

test('preflight 与 delegate 共享同一预算，不串联两个完整超时', () => {
  const repo = createRepo('valid', 'gate-shared-deadline');
  const budgetMs = 3_000;
  const probeDelayMs = 2_000;
  const probeMarker = join(repo, 'probe-marker');
  const startedAt = Date.now();
  const result = runHook(JSON.stringify({
    cwd: repo,
    hook_event_name: 'SessionStart',
    session_id: 'codex-deadline',
  }), {
    KB_CLI_PATH: probeCliPath,
    FAKE_PROBE_MODE: 'slow',
    FAKE_PROBE_DELAY_MS: String(probeDelayMs),
    FAKE_PROBE_MARKER: probeMarker,
    KB_CODEX_DELEGATE_PATH: delegatePath,
    KB_CODEX_DELEGATE_TIMEOUT_MS: String(budgetMs),
    FAKE_MODE: 'hang',
  });
  const elapsed = Date.now() - startedAt;
  assertSilentSuccess(result);
  assert.equal(existsSync(probeMarker), true, 'preflight 必须真的执行过探针');
  assert.ok(elapsed >= probeDelayMs, `preflight 应真的消耗预算，实测 ${elapsed}ms`);
  assert.ok(
    elapsed < budgetMs + 1_200,
    `总耗时应受单一预算约束，实测 ${elapsed}ms（串联两个完整超时会达到约 ${probeDelayMs + budgetMs}ms）`,
  );
});

test('preflight 成功后删除 topology 不撤销本次授权，且 delegate 仍严格解析', () => {
  const repo = createRepo('valid', 'gate-linearization');
  const topology = join(repo, '.kb-topology.yaml');
  const { result, sentinel } = runGated(repo, 'SessionStart', {
    KB_CLI_PATH: probeCliPath,
    FAKE_PROBE_MODE: 'ok-then-delete',
  });
  assert.equal(result.status, 0);
  assert.equal(existsSync(topology), false, '探针应已删除运行时 topology');
  assert.equal(existsSync(sentinel), true, '授权线性化点之后本次事件继续');
  assert.equal(JSON.parse(readFileSync(sentinel, 'utf8')).env.runtimeOnly, '1');
});

test('continuation 与未知事件在 topology 判定之前短路', () => {
  const repo = createRepo('valid', 'gate-shortcircuit');
  for (const payloadExtra of [
    { hook_event_name: 'Stop', stop_hook_active: true },
    { hook_event_name: 'Unknown' },
  ]) {
    const { result, residue, sentinel } = runGated(repo, 'Stop', {
      KB_CLI_PATH: probeCliPath,
      FAKE_PROBE_MODE: 'hang',
      KB_CODEX_DELEGATE_TIMEOUT_MS: '20000',
    }, payloadExtra);
    assertSilentSuccess(result);
    assert.equal(existsSync(sentinel), false);
    assertResidueUntouched(residue);
  }
});
