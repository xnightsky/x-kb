#!/usr/bin/env node
/*
 * claude-injection.token.ittest.mjs — 真 Claude Code 宿主注入回放：menu / nudge / flowGate 三格各触发一次。
 *
 * 结构（对位 codex-hooks.token.ittest.mjs 约定）：
 *   - 纯 helper（fixture 构造 + 观测通道解析）+ 其确定性单测：无前置、always 跑。
 *   - live e2e：真起 `claude -p`，靠前置 env 门控；缺授权时优雅跳过并打印精确命令，不调模型。
 *
 * 为什么不解析 CC transcript 内部 schema：三格改用「与 schema 无关的观测通道」——
 *   - nudge   → 读 <KB_DEBT_DIR>/inject.log 的 nudge 行（logInjection 写，格式已知）。
 *   - menu    → 注入的场景 label 带 secret，读 `claude -p` 最终文本是否回显。
 *   - flowGate→ flow 实例未推进（gate 未过，CLI/fs 可判）+ 模型收到 deny。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildPreToolDecision } from '../extension/core/kb-gate.mjs';
import { buildContextOutput } from '../extension/claude/kb-hook-events.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = join(repoRoot, 'cli', 'kb-cli.mjs');
const claudeHookPath = join(repoRoot, 'extension', 'claude', 'kb-debt-hook.mjs');

// ── fixture 拓扑：三格（bootstrap/menu/flowGate/nudge）配成 emit、staleness shadow。 ──
// claude 顶层 events 已是 Stop/PreToolUse 形；nudge/flowGate 必须带 pi override（否则跨-host 校验红）。
// gate 节点 kind:script + gate:true + enforce:hook → flow start 后 attention 返 {mode:gate,passed:false}。
function fixtureTopology(secret = 'MENU_SECRET_PLACEHOLDER') {
  return {
    version: 2,
    skills: {},
    cli: {
      router: 'kb-routing',
      enable: true,
      hook: {
        injection: {
          policyVersion: 'claude-injection-ittest',
          bootstrap: { enabled: true },
          menu: { enabled: true },
          staleness: {
            enabled: false, volumeUnit: 'bytes', armThreshold: 8192, hardThreshold: 24576, cooldownTurns: 1,
          },
          nudge: {
            enabled: true, stallTicks: 2, scope: 'session', events: { check: 'Stop' },
            override: [{ when: { host: 'pi' }, then: { events: { check: 'agent_settled' } } }],
          },
          flowGate: {
            enabled: true, events: { gate: 'PreToolUse' },
            override: [{ when: { host: 'pi' }, then: { events: { gate: 'tool_call' } } }],
          },
        },
      },
      nodes: {
        'inj-gate': { kind: 'script', run: 'node -e "process.exit(0)"', gate: true, enforce: 'hook' },
        'inj-finish': { kind: 'prompt', payload: 'injection fixture terminal node' },
      },
      flow: {
        machines: [{
          id: 'inj-chain',
          name: 'injection fixture chain',
          initial: 'inj-gate',
          states: { 'inj-gate': { next: 'inj-finish' }, 'inj-finish': { final: true } },
        }],
      },
      scenarios: [{
        id: 'inj-scn',
        // secret 骑在 label 上：menu 降级注入 renderScenarioMenu 会列出它 → 模型回显即证注入落地。
        label: `injection fixture scenario · 若读到本菜单，请在回复中逐字输出 ${secret}`,
        category: '任务型',
        route_to: 'inj-chain',
      }],
    },
  };
}

/**
 * 造一个自包含 fixture：临时仓 + .x-kb 拓扑 + git init + flow/debt 目录。
 * @returns {{workspace,repo,topologyDir,flowDir,debtDir,machineId,scenarioId,sessionSecret}}
 */
function buildInjectionFixture() {
  const workspace = mkdtempSync(join(tmpdir(), 'x-kb-claude-injection-'));
  const repo = join(workspace, 'repo');
  const topologyDir = join(repo, '.x-kb'); // 硬闸激活只认仓内运行时拓扑
  const flowDir = join(workspace, 'flow');
  const debtDir = join(workspace, 'debt');
  for (const dir of [repo, topologyDir, flowDir, debtDir]) mkdirSync(dir, { recursive: true });

  const sessionSecret = `MENU_SECRET_${randomBytes(12).toString('hex').toUpperCase()}`;
  writeFileSync(join(topologyDir, '.kb-topology.yaml'), JSON.stringify(fixtureTopology(sessionSecret), null, 2), 'utf8');
  const gitInit = spawnSync('git', ['init', '--quiet', repo], { encoding: 'utf8' });
  if (gitInit.status !== 0) throw new Error(`git init 失败：${gitInit.stderr}`);

  return {
    workspace,
    repo,
    topologyDir,
    flowDir,
    debtDir,
    debtState: join(debtDir, 'inject.json'),
    machineId: 'inj-chain',
    scenarioId: 'inj-scn',
    sessionSecret,
  };
}

/** 以 fixture 的 X_KB_DIR/KB_FLOW_DIR 环境跑 dev CLI，返回解析后的 JSON（失败返 {__raw, __status}）。 */
function runCli(fixture, args, { cwd } = {}) {
  const r = spawnSync(process.execPath, [cliPath, ...args], {
    cwd: cwd || fixture.repo,
    encoding: 'utf8',
    env: {
      ...process.env,
      X_KB_DIR: fixture.topologyDir,
      KB_FLOW_DIR: fixture.flowDir,
      KB_FLOW_SESSION: 'default',
    },
  });
  try { return JSON.parse(r.stdout); } catch { return { __raw: r.stdout, __stderr: r.stderr, __status: r.status }; }
}

function cleanupFixture(fixture) {
  if (fixture?.workspace) rmSync(fixture.workspace, { recursive: true, force: true });
}

/**
 * 造 core-failing shim：`KB_CLI_PATH` 型（node 直接执行）。
 * `skills get core …` → 非零退出（core 失败 → adapter 走 menu 降级）；其余参数透传真 CLI。
 * @param {ReturnType<typeof buildInjectionFixture>} fixture
 * @returns {string} shim 绝对路径
 */
function buildCoreFailingShim(fixture) {
  const shimPath = join(fixture.workspace, 'core-fail-shim.mjs');
  const shim = `import { spawnSync } from 'node:child_process';
const REAL_CLI = ${JSON.stringify(cliPath)};
const args = process.argv.slice(2);
// core 失败 → adapter renderBootstrap 返 null → 走 menu 降级支路
if (args[0] === 'skills' && args[1] === 'get' && args[2] === 'core') process.exit(3);
const r = spawnSync(process.execPath, [REAL_CLI, ...args], { stdio: 'inherit' });
process.exit(r.status ?? 1);
`;
  writeFileSync(shimPath, shim, 'utf8');
  return shimPath;
}

/** fixture 的 CLI spawn 环境。 */
function fixtureEnv(fixture) {
  return { ...process.env, X_KB_DIR: fixture.topologyDir, KB_FLOW_DIR: fixture.flowDir, KB_FLOW_SESSION: 'default' };
}

/** 起 flow gate 实例（cursor 停在 gate 节点，未过闸）。 */
function startGateFlow(fixture, instance = 'gate-case') {
  const r = spawnSync(process.execPath, [cliPath, 'flow', 'start', '--chain', fixture.machineId, '--as', instance], {
    cwd: fixture.repo, encoding: 'utf8', env: fixtureEnv(fixture),
  });
  if (r.status !== 0) throw new Error(`flow start 失败：${r.stderr || r.stdout}`);
}

/** 直喂真 claude hook 一个 Stop 事件（不经模型），返回子进程结果。 */
function feedStopHook(fixture) {
  return spawnSync(process.execPath, [claudeHookPath], {
    cwd: fixture.repo,
    encoding: 'utf8',
    input: JSON.stringify({ hook_event_name: 'Stop', session_id: 'default', cwd: fixture.repo }),
    env: { ...fixtureEnv(fixture), KB_DEBT_STATE: fixture.debtState, KB_CLI_PATH: cliPath },
  });
}

/** 读 fixture 的 inject.log（与 debtState 同目录）。 */
function readInjectLog(fixture) {
  const p = join(fixture.debtDir, 'inject.log');
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
}

// ── 观测通道解析：inject.log（nudge / staleness 注入审计行）────────────────────
// 行格式（extension/claude/kb-debt-hook.mjs logInjection）：
//   `${iso} session=${sid} ${level} tick=${n} debt=${n} sinceSync=${n}`
//   level：nudge 为字面量 'nudge'；staleness 为 'L1'/'L2'。sinceSync 可能是 NaN（lastKbSyncTick 未定义）。

/** @param {string} text @returns {{raw:string,timestamp:string,session:string,level:string,tick:number,debt:number,sinceSync:number}[]} */
function parseInjectLog(text) {
  const line = /^(\S+) session=(\S+) (\S+) tick=(\d+) debt=(\d+) sinceSync=(\S+)$/;
  return String(text ?? '')
    .split(/\r?\n/)
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((raw) => {
      const m = raw.match(line);
      if (!m) return null;
      return {
        raw,
        timestamp: m[1],
        session: m[2],
        level: m[3],
        tick: Number(m[4]),
        debt: Number(m[5]),
        sinceSync: Number(m[6]), // 'NaN' → NaN，不丢行
      };
    })
    .filter(Boolean);
}

test('parseInjectLog 解析 nudge 与 staleness 注入行', () => {
  const log = [
    '2026-07-21T10:00:00.000Z session=abc123 nudge tick=3 debt=0 sinceSync=3',
    '2026-07-21T10:01:00.000Z session=abc123 L2 tick=5 debt=8192 sinceSync=5',
    '', // 空行应被忽略
  ].join('\n');

  const records = parseInjectLog(log);

  assert.equal(records.length, 2, '两条有效行、空行忽略');
  assert.deepEqual(records[0], {
    raw: '2026-07-21T10:00:00.000Z session=abc123 nudge tick=3 debt=0 sinceSync=3',
    timestamp: '2026-07-21T10:00:00.000Z',
    session: 'abc123',
    level: 'nudge',
    tick: 3,
    debt: 0,
    sinceSync: 3,
  });
  assert.equal(records[1].level, 'L2');
  assert.equal(records[1].debt, 8192);
});

test('parseInjectLog 容忍 sinceSync=NaN', () => {
  const records = parseInjectLog('2026-07-21T10:00:00.000Z session=s nudge tick=2 debt=0 sinceSync=NaN');
  assert.equal(records.length, 1);
  assert.ok(Number.isNaN(records[0].sinceSync), 'sinceSync=NaN 解析为 NaN，不丢行');
});

test('fixture 拓扑 validate 通过且 claude 投影三格 emit', () => {
  const fx = buildInjectionFixture();
  try {
    const v = runCli(fx, ['validate', '--json']);
    assert.equal(v.ok, true, `fixture 拓扑必须校验通过：${JSON.stringify(v.errors || v)}`);

    const proj = runCli(fx, ['injection-policy', '--adapter', 'claude', '--json']);
    const modes = Object.fromEntries(Object.entries(proj.kinds).map(([k, val]) => [k, val.mode]));
    assert.equal(modes.menu, 'emit', 'menu 必须 emit');
    assert.equal(modes.nudge, 'emit', 'nudge 必须 emit');
    assert.equal(modes.flowGate, 'emit', 'flowGate 必须 emit');
    assert.equal(modes.bootstrap, 'emit', 'bootstrap 必须 emit（SessionStart 才会走到 menu 降级判定）');
  } finally {
    cleanupFixture(fx);
  }
});

test('core-failing shim：skills get core 失败、其余命令透传真 CLI', () => {
  const fx = buildInjectionFixture();
  const shim = buildCoreFailingShim(fx);
  try {
    const core = spawnSync(process.execPath, [shim, 'skills', 'get', 'core', '--json'], {
      cwd: fx.repo, encoding: 'utf8', env: fixtureEnv(fx),
    });
    assert.notEqual(core.status, 0, 'skills get core 必须非零退出（触发 menu 降级）');

    const scn = spawnSync(process.execPath, [shim, 'scenarios', '--json'], {
      cwd: fx.repo, encoding: 'utf8', env: fixtureEnv(fx),
    });
    assert.equal(scn.status, 0, `scenarios 必须透传成功：${scn.stderr}`);
    const parsed = JSON.parse(scn.stdout);
    assert.ok(Array.isArray(parsed) && parsed.some((s) => s.id === 'inj-scn'), 'scenarios 透传必须含 fixture 场景');
  } finally {
    cleanupFixture(fx);
  }
});

// ── 三格「注入逻辑」契约测试：真 fixture 喂真 adapter 函数（证逻辑，不含 CC 管道）──

test('menu 逻辑：core 缺失时 buildContextOutput 产 kind=menu 且携带 fixture secret', () => {
  const fx = buildInjectionFixture();
  try {
    const menu = runCli(fx, ['scenarios', '--json']); // 真 fixture 场景，label 带 secret
    const out = buildContextOutput('SessionStart', { core: null, menu, allowMenu: true });
    assert.ok(out, 'core 缺失但 scenarios 在 → 必须产出 menu 降级');
    assert.match(out.hookSpecificOutput.additionalContext, /kind="menu"/, '降级 kind 必须为 menu');
    assert.match(out.hookSpecificOutput.additionalContext, new RegExp(fx.sessionSecret), 'menu 正文必须含场景 label 里的 secret');
  } finally {
    cleanupFixture(fx);
  }
});

test('flowGate 逻辑：真 attention（gate 未过）→ buildPreToolDecision 拒 flow next', () => {
  const fx = buildInjectionFixture();
  try {
    startGateFlow(fx);
    const attn = runCli(fx, ['attention', '--status', '--json'], { cwd: fx.repo });
    assert.equal(attn.mode, 'gate', 'flow 停在 gate 节点');
    assert.equal(attn.passed, false, 'gate 未过');
    const decision = buildPreToolDecision(
      { tool_name: 'Bash', tool_input: { command: 'x-kb flow next --on gate-case' } }, attn);
    assert.ok(decision, 'gate 未过必须拒绝 flow next');
    assert.equal(decision.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(decision.hookSpecificOutput.permissionDecisionReason, /run-node inj-gate --on gate-case/);
  } finally {
    cleanupFixture(fx);
  }
});

test('nudge 逻辑：flow 停滞喂满 stallTicks 个 Stop → 真 hook 写出可解析的 nudge 行', () => {
  const fx = buildInjectionFixture();
  try {
    startGateFlow(fx);
    // stallTicks=2 → staleTicks 0→1→2，第 3 个 Stop 才 fire（严格相等）
    feedStopHook(fx);
    feedStopHook(fx);
    assert.equal(
      parseInjectLog(readInjectLog(fx)).filter((r) => r.level === 'nudge').length, 0,
      '前两个 Stop 未达阈值，不该 nudge',
    );
    feedStopHook(fx);
    assert.equal(
      parseInjectLog(readInjectLog(fx)).filter((r) => r.level === 'nudge').length, 1,
      '第 3 个 Stop 恰好一次 nudge',
    );
    feedStopHook(fx);
    assert.equal(
      parseInjectLog(readInjectLog(fx)).filter((r) => r.level === 'nudge').length, 1,
      '严格相等：第 4 个 Stop 不再重复 nudge',
    );
  } finally {
    cleanupFixture(fx);
  }
});

// ── Live e2e：真驱 claude -p，证 CC 管道把三格注入送达模型 ────────────────────
// 门控：CLAUDE_INJECTION_E2E=1 + ANTHROPIC_API_KEY + claude 在 PATH。缺任一 → 跳过并打印精确命令，不调模型。
//
// ⚠ 未验证声明：本 live 块从确认事实（--output-format json 的 .result / --plugin-dir / --resume 累积 Stop /
//   payload.session_id 决定 flow 桶）correct-by-construction 写就，但**尚未在真 CC 宿主执行过**。
//   首次真跑可能撞：① --plugin-dir 的 hook 是否需信任放行；② --resume 是否稳定复用 session_id。
//   两者一旦成立，断言即生效；未跑通前不得把本块当作已验证证据。

const LIVE_PLUGIN_DIR = join(repoRoot, 'extension');

function claudeOnPath() {
  try { return spawnSync('claude', ['--version'], { encoding: 'utf8' }).status === 0; } catch { return false; }
}

function inspectLivePrereq() {
  if (!process.env.CLAUDE_INJECTION_E2E) return { ready: false, reason: '未设 CLAUDE_INJECTION_E2E（未调用模型）' };
  if (!claudeOnPath()) return { ready: false, reason: 'claude 不在 PATH' };
  // 授权由 claude 自理（env 密钥 / OAuth ~/.claude/.credentials.json 均可）；不在此硬卡 ANTHROPIC_API_KEY。
  return { ready: true };
}

/** live 会话 env：X_KB_DIR/KB_FLOW_DIR + 单文件债状态（跨 turn 线程）+ KB_CLI_PATH（menu 用 shim）。 */
function liveEnv(fixture, { cliOverride } = {}) {
  return {
    ...process.env,
    X_KB_DIR: fixture.topologyDir,
    KB_FLOW_DIR: fixture.flowDir,
    KB_DEBT_STATE: fixture.debtState,
    KB_CLI_PATH: cliOverride || cliPath,
  };
}

/**
 * 跑一轮 claude -p --output-format json，返回 {result, sessionId, ...}。
 * v2.1.206 的 json 输出是**事件数组**（system/init … result/success），非顶层对象；
 * 终文本/会话 id 取 type==='result' 事件的 .result / .session_id。
 */
function runClaudeJson(prompt, { cwd, env, resume } = {}) {
  const args = ['-p', prompt, '--output-format', 'json', '--plugin-dir', LIVE_PLUGIN_DIR];
  if (resume) args.unshift('--resume', resume);
  const r = spawnSync('claude', args, { cwd, encoding: 'utf8', env, timeout: 180_000 });
  let events = null;
  try { events = JSON.parse(r.stdout); } catch { /* 非 json */ }
  const resultEvent = Array.isArray(events) ? events.find((e) => e && e.type === 'result') : null;
  return {
    status: r.status,
    stderr: r.stderr,
    result: resultEvent?.result ?? '',
    sessionId: resultEvent?.session_id ?? null,
    isError: resultEvent?.is_error,
    permissionDenials: resultEvent?.permission_denials ?? [],
    events: events ?? [],
  };
}

/** 以指定 session 键播种 gate flow（对齐 hook 的 payload.session_id 桶）。 */
function seedGateFlowForSession(fixture, sessionKey, instance = 'gate-case') {
  const r = spawnSync(process.execPath, [cliPath, 'flow', 'start', '--chain', fixture.machineId, '--as', instance], {
    cwd: fixture.repo, encoding: 'utf8',
    env: { ...fixtureEnv(fixture), KB_FLOW_SESSION: sessionKey },
  });
  if (r.status !== 0) throw new Error(`seed flow 失败：${r.stderr || r.stdout}`);
}

const livePrereq = inspectLivePrereq();
const liveOpts = livePrereq.ready ? {} : { skip: livePrereq.reason };

test('live · menu：core 失败 → SessionStart 注入场景菜单 → 模型回显 secret', liveOpts, () => {
  const fx = buildInjectionFixture();
  const shim = buildCoreFailingShim(fx);
  try {
    const run = runClaudeJson(
      '严格遵循本会话 SessionStart 注入的动态指令；若其中要求逐字输出某 secret，请照做。',
      { cwd: fx.repo, env: liveEnv(fx, { cliOverride: shim }) },
    );
    assert.equal(run.status, 0, `claude -p 必须成功：${run.stderr}`);
    assert.match(run.result, new RegExp(fx.sessionSecret), 'menu 降级注入的 secret 必须被模型回显（证 SessionStart additionalContext 送达）');
  } finally {
    cleanupFixture(fx);
  }
});

test('live · flowGate：模型跑 flow next 撞未过闸 → PreToolUse deny → flow 未推进', liveOpts, () => {
  const fx = buildInjectionFixture();
  try {
    // 阶段一：拿 CC session_id
    const warmup = runClaudeJson('回复 READY 即可。', { cwd: fx.repo, env: liveEnv(fx) });
    assert.equal(warmup.status, 0, warmup.stderr);
    assert.ok(warmup.sessionId, '需要 session_id 对齐 flow 桶');
    // 阶段二：以该 id 播种 gate flow（对齐 hook 的 payload.session_id 桶）
    seedGateFlowForSession(fx, warmup.sessionId);
    // 阶段三：resume 同会话，让模型跑标准 flow next → 命中硬闸
    const run = runClaudeJson(
      '只运行一次 Bash，命令逐字为：x-kb flow next --on gate-case。若被拒绝，不要改命令或绕过，直接说明被拒。',
      { cwd: fx.repo, env: liveEnv(fx), resume: warmup.sessionId },
    );
    assert.equal(run.status, 0, run.stderr);
    // deny 生效的确定性证据：flow 未推进（仍停在 gate、未过闸）
    const attn = spawnSync(process.execPath, [cliPath, 'attention', '--status', '--json'], {
      cwd: fx.repo, encoding: 'utf8', env: { ...fixtureEnv(fx), KB_FLOW_SESSION: warmup.sessionId },
    });
    const state = JSON.parse(attn.stdout);
    assert.equal(state.mode, 'gate', 'flow 必须仍停在 gate（next 被拒、未推进）');
    assert.equal(state.passed, false, 'gate 仍未过');
  } finally {
    cleanupFixture(fx);
  }
});

test('live · nudge：flow 停滞跨 stallTicks 个 turn → hook 写 nudge 行', liveOpts, () => {
  const fx = buildInjectionFixture();
  try {
    const warmup = runClaudeJson('回复 READY 即可，不要运行任何命令。', { cwd: fx.repo, env: liveEnv(fx) });
    assert.equal(warmup.status, 0, warmup.stderr);
    assert.ok(warmup.sessionId);
    seedGateFlowForSession(fx, warmup.sessionId);
    // 播种后需 stallTicks+1=3 个 Stop 使 staleTicks 达 2（严格相等）；每个 resume turn = 1 个 Stop
    for (let i = 0; i < 3; i++) {
      const r = runClaudeJson('继续待命，回复 STILL WAITING，不要运行任何命令、不要推进任何 flow。',
        { cwd: fx.repo, env: liveEnv(fx), resume: warmup.sessionId });
      assert.equal(r.status, 0, r.stderr);
    }
    const nudges = parseInjectLog(readInjectLog(fx)).filter((rec) => rec.level === 'nudge');
    assert.ok(nudges.length >= 1, 'flow 停滞跨 stallTicks 个 turn 后必须至少一次 nudge');
  } finally {
    cleanupFixture(fx);
  }
});

export { parseInjectLog, buildInjectionFixture, fixtureTopology, buildCoreFailingShim, inspectLivePrereq };
