#!/usr/bin/env node
/**
 * @file cli-subcmd.test.mjs — 外部子命令插件分发：命名校验 / 解析器（纯，注入 platform+probe）
 *   / 编排（注入 spawn+warn）/ 真跑集成（stub 插件 + 内置优先 + 递归拒绝）。
 * 用法: node tests/cli-subcmd.test.mjs （或 pnpm run test:cli-subcmd）
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, win32, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isValidSubcommandName,
  listPluginExecutables,
  resolvePluginExecutable,
  maybeDispatchSubcommand,
  SUBCMD_SENTINEL,
  MAX_SUBCMD_DEPTH,
} from '../cli/lib/kb-cli-subcmd.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');

let pass = 0;
let fail = 0;
const test = (n, fn) => {
  try { fn(); pass++; console.log(`OK   ${n}`); }
  catch (e) { fail++; console.log(`FAIL ${n}: ${e.message}`); }
};

// ---- isValidSubcommandName（纯，防路径/大小写污染解析面）----
test('命名：合法小写/数字/连字符 → true', () => {
  for (const ok of ['graph', 'x-y-z', '9lives', 'a', 'a1-b2']) {
    assert.equal(isValidSubcommandName(ok), true, ok);
  }
});
test('命名：大写/路径分隔/点/空白/前导连字符/空 → false', () => {
  for (const bad of ['Graph', 'a/b', 'a\\b', '../evil', '.hidden', 'a b', '-lead', '', 'a.b']) {
    assert.equal(isValidSubcommandName(bad), false, bad);
  }
});

// ---- resolvePluginExecutable（纯决策，注入 env/platform/probe）----
test('解析 POSIX：PATH 命中目录 → found(绝对路径, args=[])', () => {
  const env = { PATH: ['/opt/a', '/opt/b'].join(':') };
  const hit = posix.join('/opt/b', 'x-kb-graph');
  const r = resolvePluginExecutable('graph', { env, platform: 'linux', probe: (p) => p === hit });
  assert.deepEqual(r, { kind: 'found', cmd: hit, args: [] });
});

test('解析 POSIX：空 PATH 元素（=cwd）被跳过，绝不探相对路径（防劫持）', () => {
  const probed = [];
  const env = { PATH: ['', '/opt/bin', ''].join(':') }; // 前后各一个空元素
  const r = resolvePluginExecutable('graph', {
    env, platform: 'linux', probe: (p) => { probed.push(p); return false; },
  });
  assert.equal(r.kind, 'none');
  for (const p of probed) assert.ok(p.startsWith('/opt/bin/'), `不应探非绝对路径: ${p}`);
});

test('解析 POSIX：无命中 → none', () => {
  const r = resolvePluginExecutable('graph', { env: { PATH: '/x:/y' }, platform: 'linux', probe: () => false });
  assert.deepEqual(r, { kind: 'none' });
});

test('解析：非法名 → invalid，且不探 PATH', () => {
  let probedAny = false;
  const r = resolvePluginExecutable('../evil', {
    env: { PATH: '/x' }, platform: 'linux', probe: () => { probedAny = true; return true; },
  });
  assert.deepEqual(r, { kind: 'invalid' });
  assert.equal(probedAny, false);
});

test('编排：下划线私有动词不进入外部分发，外部命令哨兵不执行', () => {
  let externalProbeCount = 0;
  let externalSpawnCount = 0;
  const r = maybeDispatchSubcommand({
    cmd: '__runtime-probe',
    args: ['--json'],
    env: { PATH: '/sentinel/bin' },
    resolve: (name, { env }) => resolvePluginExecutable(name, {
      env,
      platform: 'linux',
      probe: () => { externalProbeCount++; return true; },
    }),
    spawn: () => { externalSpawnCount++; return { status: 0 }; },
    warn: () => {},
  });
  assert.deepEqual(r, { handled: false });
  assert.equal(externalProbeCount, 0, '非法私有名不得探测 PATH 上的外部命令哨兵');
  assert.equal(externalSpawnCount, 0, '外部命令哨兵不得执行');
});

test('解析 win32：命中 .CMD → 走 cmd.exe /c <file>（按 PATHEXT 顺序）', () => {
  const dir = 'C:\\bin';
  const cand = win32.join(dir, 'x-kb-graph.CMD');
  const env = { PATH: dir, PATHEXT: '.COM;.EXE;.CMD;.PS1' };
  const r = resolvePluginExecutable('graph', { env, platform: 'win32', probe: (p) => p === cand });
  assert.deepEqual(r, { kind: 'found', cmd: 'cmd.exe', args: ['/c', cand] });
});

test('解析 win32：命中 .PS1 → 走 powershell -File <file>', () => {
  const dir = 'C:\\bin';
  const cand = win32.join(dir, 'x-kb-graph.PS1');
  const env = { PATH: dir, PATHEXT: '.EXE;.PS1' };
  const r = resolvePluginExecutable('graph', { env, platform: 'win32', probe: (p) => p === cand });
  assert.equal(r.kind, 'found');
  assert.equal(r.cmd, 'powershell.exe');
  assert.deepEqual(r.args, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', cand]);
});

test('解析 win32：命中 .EXE → 直启（cmd=文件, args=[]）', () => {
  const dir = 'C:\\bin';
  const cand = win32.join(dir, 'x-kb-graph.EXE');
  const env = { PATH: dir, PATHEXT: '.EXE;.CMD' };
  const r = resolvePluginExecutable('graph', { env, platform: 'win32', probe: (p) => p === cand });
  assert.deepEqual(r, { kind: 'found', cmd: cand, args: [] });
});

// ---- listPluginExecutables（显式 PATH 扫描；不执行插件）----
test('发现 POSIX：按 PATH 顺序列出有效插件，并标记跨目录同名遮蔽', () => {
  const files = new Map([
    ['/opt/a', ['x-kb-graph', 'x-kb-sync', 'other']],
    ['/opt/b', ['x-kb-graph']],
  ]);
  const executable = new Set(['/opt/a/x-kb-graph', '/opt/b/x-kb-graph']);
  const r = listPluginExecutables({
    env: { PATH: '/opt/a:/opt/b' }, platform: 'linux',
    readDir: (dir) => files.get(dir) ?? [], probe: (path) => executable.has(path),
  });
  assert.deepEqual(r.plugins, [
    { name: 'graph', path: '/opt/a/x-kb-graph', status: 'available' },
    { name: 'graph', path: '/opt/b/x-kb-graph', status: 'shadowed', shadowedBy: '/opt/a/x-kb-graph' },
  ]);
  assert.equal(r.warnings.some((w) => w.code === 'not-executable' && w.name === 'sync'), true);
  assert.equal(r.warnings.some((w) => w.code === 'shadowed' && w.name === 'graph'), true);
});

test('发现 POSIX：忽略空 PATH 元素，不读取当前目录', () => {
  const read = [];
  listPluginExecutables({
    env: { PATH: ':/opt/bin:' }, platform: 'linux',
    readDir: (dir) => { read.push(dir); return []; }, probe: () => false,
  });
  assert.deepEqual(read, ['/opt/bin']);
});

test('发现 win32：同目录多 shim 按 PATHEXT 归并，跨目录副本标记遮蔽', () => {
  const files = new Map([
    ['C:\\a', ['x-kb-graph.CMD', 'x-kb-graph.PS1', 'x-kb-sync.EXE']],
    ['C:\\b', ['x-kb-graph.CMD']],
  ]);
  const r = listPluginExecutables({
    env: { PATH: 'C:\\a;C:\\b', PATHEXT: '.EXE;.CMD;.PS1' }, platform: 'win32',
    readDir: (dir) => files.get(dir) ?? [], probe: () => true,
  });
  assert.deepEqual(r.plugins, [
    { name: 'graph', path: 'C:\\a\\x-kb-graph.CMD', status: 'available' },
    { name: 'sync', path: 'C:\\a\\x-kb-sync.EXE', status: 'available' },
    { name: 'graph', path: 'C:\\b\\x-kb-graph.CMD', status: 'shadowed', shadowedBy: 'C:\\a\\x-kb-graph.CMD' },
  ]);
});

test('发现：与内置命令重名的插件标记 blocked-by-builtin', () => {
  const r = listPluginExecutables({
    env: { PATH: '/bin' }, platform: 'linux', readDir: () => ['x-kb-scenarios'], probe: () => true,
    builtinNames: new Set(['scenarios']),
  });
  assert.deepEqual(r.plugins, [
    { name: 'scenarios', path: '/bin/x-kb-scenarios', status: 'blocked-by-builtin' },
  ]);
  assert.equal(r.warnings[0].code, 'blocked-by-builtin');
});

// ---- maybeDispatchSubcommand（编排，注入 resolve/spawn/warn）----
const foundGraph = { kind: 'found', cmd: '/p/x-kb-graph', args: [] };

test('编排：found → spawn(剥名 argv=passthrough) + 置深度哨兵=1 + stdio inherit', () => {
  let seen = null;
  const r = maybeDispatchSubcommand({
    cmd: 'graph', args: ['--open', 'x'], env: {},
    resolve: () => foundGraph,
    spawn: (cmd, argv, opts) => { seen = { cmd, argv, opts }; return { status: 0 }; },
    warn: () => {},
  });
  assert.deepEqual(r, { handled: true, status: 0, signal: null });
  assert.equal(seen.cmd, '/p/x-kb-graph');
  assert.deepEqual(seen.argv, ['--open', 'x']);        // git 剥名：无 'graph'
  assert.equal(seen.opts.stdio, 'inherit');
  assert.equal(seen.opts.env[SUBCMD_SENTINEL], '1');
});

test('编排：win 前缀 found → spawn(cmd, resolvedArgs.concat(passthrough))', () => {
  let seen = null;
  maybeDispatchSubcommand({
    cmd: 'graph', args: ['--open'], env: {},
    resolve: () => ({ kind: 'found', cmd: 'cmd.exe', args: ['/c', 'C:\\bin\\x-kb-graph.cmd'] }),
    spawn: (cmd, argv) => { seen = { cmd, argv }; return { status: 0 }; },
    warn: () => {},
  });
  assert.equal(seen.cmd, 'cmd.exe');
  assert.deepEqual(seen.argv, ['/c', 'C:\\bin\\x-kb-graph.cmd', '--open']);
});

test('编排：退出码转发（桩退 7 → status 7）', () => {
  const r = maybeDispatchSubcommand({
    cmd: 'graph', args: [], env: {}, resolve: () => foundGraph,
    spawn: () => ({ status: 7 }), warn: () => {},
  });
  assert.equal(r.status, 7);
});

test('编排：被信号打死 → 返回 signal 供上层同信号自杀', () => {
  const r = maybeDispatchSubcommand({
    cmd: 'graph', args: [], env: {}, resolve: () => foundGraph,
    spawn: () => ({ status: null, signal: 'SIGTERM' }), warn: () => {},
  });
  assert.equal(r.handled, true);
  assert.equal(r.signal, 'SIGTERM');
});

test('编排：递归——深度已达上限 → 拒绝且不 spawn（warn 含递归）', () => {
  let spawned = false;
  let warned = '';
  const r = maybeDispatchSubcommand({
    cmd: 'graph', args: [], env: { [SUBCMD_SENTINEL]: '1' },
    resolve: () => foundGraph,
    spawn: () => { spawned = true; return { status: 0 }; },
    warn: (m) => { warned = m; },
  });
  assert.deepEqual(r, { handled: true, status: 1 });
  assert.equal(spawned, false);
  assert.match(warned, /递归/);
});

test('编排：none → handled=false（回落硬失败），不 spawn 不 warn', () => {
  let spawned = false;
  let warned = false;
  const r = maybeDispatchSubcommand({
    cmd: 'nope', args: [], env: {}, resolve: () => ({ kind: 'none' }),
    spawn: () => { spawned = true; return {}; }, warn: () => { warned = true; },
  });
  assert.deepEqual(r, { handled: false });
  assert.equal(spawned, false);
  assert.equal(warned, false);
});

test('编排：invalid → handled=false，不 spawn', () => {
  let spawned = false;
  const r = maybeDispatchSubcommand({
    cmd: 'Bad', args: [], env: {}, resolve: () => ({ kind: 'invalid' }),
    spawn: () => { spawned = true; return {}; }, warn: () => {},
  });
  assert.deepEqual(r, { handled: false });
  assert.equal(spawned, false);
});

test('编排：spawn 报错 → 告警 + handled=false（回退硬失败）', () => {
  let warned = '';
  const r = maybeDispatchSubcommand({
    cmd: 'graph', args: [], env: {}, resolve: () => foundGraph,
    spawn: () => ({ error: new Error('ENOENT') }), warn: (m) => { warned = m; },
  });
  assert.deepEqual(r, { handled: false });
  assert.match(warned, /失败/);
});

test('编排：哨兵为垃圾值 → 视为深度 0（照常 spawn，子进程哨兵=1）', () => {
  let childDepth = null;
  maybeDispatchSubcommand({
    cmd: 'graph', args: [], env: { [SUBCMD_SENTINEL]: 'abc' },
    resolve: () => foundGraph,
    spawn: (_c, _a, opts) => { childDepth = opts.env[SUBCMD_SENTINEL]; return { status: 0 }; },
    warn: () => {},
  });
  assert.equal(childDepth, '1');
});

// ---- 真跑集成：stub 插件 + 内置优先 + 未知提示 + 递归 + 不写 sync 标记（POSIX）----
const realCli = join(kbRoot, 'cli', 'kb-cli.mjs');
const iwork = mkdtempSync(join(tmpdir(), 'kb-subcmd-'));
const binDir = join(iwork, 'bin');
mkdirSync(binDir);
const writeStub = (name, body) => {
  const p = join(binDir, name);
  writeFileSync(p, `#!/usr/bin/env node\n${body}\n`, 'utf-8');
  chmodSync(p, 0o755);
};
writeStub('x-kb-echo', `console.log('[X-KB-ECHO] argv=' + JSON.stringify(process.argv.slice(2))); process.exit(Number(process.env.ECHO_EXIT || 0));`);
writeStub('x-kb-scenarios', `console.log('PLUGIN-SCENARIOS'); process.exit(0);`);

const baseEnv = { ...process.env, PATH: `${binDir}:${process.env.PATH}`, KB_CLI_PATH: '' };
delete baseEnv._X_KB_SUBCMD_DEPTH;
const runCli = (args, extraEnv = {}) =>
  spawnSync(process.execPath, [realCli, ...args], { encoding: 'utf-8', env: { ...baseEnv, ...extraEnv } });

if (process.platform !== 'win32') {
  test('集成：x-kb echo --foo bar → 命中桩插件、argv 剥名、退出 0', () => {
    const r = runCli(['echo', '--foo', 'bar']);
    assert.match(r.stdout, /\[X-KB-ECHO\]/, '应命中桩插件');
    assert.match(r.stdout, /"--foo","bar"/, '透传参数');
    assert.doesNotMatch(r.stdout, /"echo"/, 'git 剥名：argv 不含子命令名');
    assert.equal(r.status, 0);
  });

  test('集成：插件退出码原样转发（ECHO_EXIT=5 → 5）', () => {
    assert.equal(runCli(['echo'], { ECHO_EXIT: '5' }).status, 5);
  });

  test('集成：内置优先——x-kb scenarios 走内置，同名插件不执行', () => {
    const r = runCli(['scenarios', '--json']);
    assert.doesNotMatch(r.stdout + r.stderr, /PLUGIN-SCENARIOS/, '内置 scenarios 必须压过同名插件');
  });

  test('集成：未知且无插件 → 硬失败 + 扩展的插件提示', () => {
    const r = runCli(['totallyunknownverb']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /未知子命令/);
    assert.match(r.stderr, /x-kb-totallyunknownverb/, '提示应指向对应插件名');
  });

  test('集成：递归哨兵——depth=1 + 插件存在 → 拒绝、不执行插件', () => {
    const r = runCli(['echo'], { _X_KB_SUBCMD_DEPTH: '1' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /递归/);
    assert.doesNotMatch(r.stdout, /\[X-KB-ECHO\]/, '深度超限，桩不得被 spawn');
  });

  test('集成：插件分发不写 sync 标记（内置 flow 写、echo 不写）', () => {
    const flowDir = join(iwork, 'flow');
    const markEnv = { KB_FLOW_DIR: flowDir, KB_FLOW_SESSION: 'sess1' };
    const marker = join(flowDir, 'sess1.sync');
    runCli(['flow'], markEnv); // 正控：内置 flow 写标记（即便 flow 子命令随后报错，标记先写）
    assert.ok(existsSync(marker), '正控：内置 flow 应写 sync 标记（证明路径可观测）');
    rmSync(marker, { force: true });
    runCli(['echo'], markEnv); // 负控：插件分发不写
    assert.equal(existsSync(marker), false, '插件分发不得写 sync 标记');
  });
}

rmSync(iwork, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
