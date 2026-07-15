#!/usr/bin/env node
/**
 * @file cli-redirect.test.mjs — KB_CLI_PATH 蹦床：决策/编排单测 + 真跑集成测 + pi resolveKbCli override
 * 用法: node tests/cli-redirect.test.mjs （或 pnpm run test:cli-redirect）
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decideRedirect, maybeRedirectCli, REDIRECT_SENTINEL } from '../cli/lib/kb-cli-redirect.mjs';
import { resolveKbCli } from '../extension/pi/index.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const realCli = join(kbRoot, 'cli', 'kb-cli.mjs');

const work = mkdtempSync(join(tmpdir(), 'kb-redirect-'));
const selfFile = join(work, 'self.mjs');
writeFileSync(selfFile, '// self', 'utf-8');
const targetFile = join(work, 'target.mjs');
writeFileSync(targetFile, '// target', 'utf-8');
const subdir = join(work, 'adir');
mkdirSync(subdir);

let pass = 0;
let fail = 0;
const test = (n, fn) => {
  try { fn(); pass++; console.log(`OK   ${n}`); }
  catch (e) { fail++; console.log(`FAIL ${n}: ${e.message}`); }
};

// ---- decideRedirect（纯决策）----
test('decideRedirect：KB_CLI_PATH 未设/空 → run', () => {
  assert.deepEqual(decideRedirect({}, selfFile), { kind: 'run' });
  assert.deepEqual(decideRedirect({ KB_CLI_PATH: '' }, selfFile), { kind: 'run' });
  assert.deepEqual(decideRedirect({ KB_CLI_PATH: '   ' }, selfFile), { kind: 'run' });
});

test('decideRedirect：哨兵已置（已是被重定向的子进程）→ run（绝不链式）', () => {
  const env = { KB_CLI_PATH: targetFile, [REDIRECT_SENTINEL]: '1' };
  assert.deepEqual(decideRedirect(env, selfFile), { kind: 'run' });
});

test('decideRedirect：目标缺失 → warn', () => {
  const d = decideRedirect({ KB_CLI_PATH: join(work, 'nope.mjs') }, selfFile);
  assert.equal(d.kind, 'warn');
  assert.match(d.message, /KB_CLI_PATH/);
});

test('decideRedirect：目标是目录（非文件）→ warn', () => {
  assert.equal(decideRedirect({ KB_CLI_PATH: subdir }, selfFile).kind, 'warn');
});

test('decideRedirect：目标 realpath == 自身 → run（worktree CLI 被重执后不再跳）', () => {
  assert.deepEqual(decideRedirect({ KB_CLI_PATH: selfFile }, selfFile), { kind: 'run' });
});

test('decideRedirect：合法且异于自身 → redirect(target)', () => {
  const d = decideRedirect({ KB_CLI_PATH: targetFile }, selfFile);
  assert.equal(d.kind, 'redirect');
  assert.equal(d.target, targetFile);
});

// ---- maybeRedirectCli（编排，注入 spawn/warn）----
test('maybeRedirectCli：redirect → spawn(node,[target,...argv])、置哨兵、转发退出码', () => {
  let seen = null;
  const spawn = (bin, argv, opts) => { seen = { bin, argv, opts }; return { status: 7 }; };
  const r = maybeRedirectCli({ selfPath: selfFile, argv: ['scenario', 'x', '--json'], env: { KB_CLI_PATH: targetFile }, spawn, warn: () => {} });
  assert.deepEqual(r, { handled: true, status: 7 });
  assert.equal(seen.bin, process.execPath);
  assert.deepEqual(seen.argv, [targetFile, 'scenario', 'x', '--json']);
  assert.equal(seen.opts.stdio, 'inherit');
  assert.equal(seen.opts.env[REDIRECT_SENTINEL], '1');
});

test('maybeRedirectCli：run → handled=false，不 spawn', () => {
  let spawned = false;
  const r = maybeRedirectCli({ selfPath: selfFile, argv: [], env: {}, spawn: () => { spawned = true; return {}; }, warn: () => {} });
  assert.deepEqual(r, { handled: false });
  assert.equal(spawned, false);
});

test('maybeRedirectCli：warn（目标坏）→ 告警 + handled=false（回退跑自身）', () => {
  let warned = '';
  const r = maybeRedirectCli({ selfPath: selfFile, argv: [], env: { KB_CLI_PATH: join(work, 'nope.mjs') }, spawn: () => ({}), warn: (m) => { warned = m; } });
  assert.deepEqual(r, { handled: false });
  assert.match(warned, /KB_CLI_PATH/);
});

test('maybeRedirectCli：spawn 报错 → 告警 + handled=false（回退跑自身）', () => {
  let warned = '';
  const spawn = () => ({ error: new Error('ENOENT') });
  const r = maybeRedirectCli({ selfPath: selfFile, argv: [], env: { KB_CLI_PATH: targetFile }, spawn, warn: (m) => { warned = m; } });
  assert.deepEqual(r, { handled: false });
  assert.match(warned, /失败/);
});

// ---- 真跑集成：重定向生效（不可伪造的 tell）----
const stubCli = join(work, 'stub-cli.mjs');
writeFileSync(stubCli, `console.log('[STUB-DEV-CLI] argv=' + JSON.stringify(process.argv.slice(2))); process.exit(Number(process.env.STUB_EXIT || 0));`, 'utf-8');

test('集成：KB_CLI_PATH→桩 → 真 CLI 蹦床命中桩（sentinel + argv 透传）', () => {
  const r = spawnSync(process.execPath, [realCli, 'scenario', 'demo', '--json'], {
    encoding: 'utf-8', env: { ...process.env, KB_CLI_PATH: stubCli },
  });
  assert.match(r.stdout, /\[STUB-DEV-CLI\]/, '应命中桩 CLI（重定向生效）');
  assert.match(r.stdout, /"scenario","demo","--json"/, 'argv 原样透传');
  assert.equal(r.status, 0);
});

test('集成：退出码原样转发', () => {
  const r = spawnSync(process.execPath, [realCli, 'x'], {
    encoding: 'utf-8', env: { ...process.env, KB_CLI_PATH: stubCli, STUB_EXIT: '3' },
  });
  assert.equal(r.status, 3, '桩退出 3 → 蹦床进程退出 3');
});

test('集成：防环——KB_CLI_PATH 指向真 CLI 自身 → 只跑一次（--help 正常退出 0）', () => {
  const r = spawnSync(process.execPath, [realCli, '--help'], {
    encoding: 'utf-8', env: { ...process.env, KB_CLI_PATH: realCli }, timeout: 8000,
  });
  assert.equal(r.status, 0, '自比命中 → 跑自身，不 fork');
  assert.match(r.stdout, /用法: x-kb/, '真的是自身在跑');
});

test('集成：变量指错 → stderr 告警 + 回退跑自身 + stdout 干净（--json 仍可解析）', () => {
  const r = spawnSync(process.execPath, [realCli, 'scenarios', '--json'], {
    encoding: 'utf-8', env: { ...process.env, KB_CLI_PATH: join(work, 'ghost.mjs') },
  });
  assert.match(r.stderr, /KB_CLI_PATH/, 'stderr 有醒目告警');
  assert.doesNotThrow(() => JSON.parse(r.stdout), 'stdout 是干净 JSON（告警没污染 stdout）');
});

// ---- pi resolveKbCli 认 KB_CLI_PATH override ----
test('pi resolveKbCli：KB_CLI_PATH 有效 → 指向 override（node <override>）', () => {
  const saved = process.env.KB_CLI_PATH;
  process.env.KB_CLI_PATH = targetFile; // 存在的文件
  try {
    assert.deepEqual(resolveKbCli(work), { cmd: process.execPath, pre: [targetFile], shell: false });
  } finally {
    if (saved === undefined) delete process.env.KB_CLI_PATH; else process.env.KB_CLI_PATH = saved;
  }
});

test('pi resolveKbCli：KB_CLI_PATH 缺失 → 回退全局 x-kb（不因坏变量卡住）', () => {
  const saved = process.env.KB_CLI_PATH;
  process.env.KB_CLI_PATH = join(work, 'ghost.mjs');
  try {
    const r = resolveKbCli(work); // work 里无 cli/kb-cli.mjs → 回退全局
    assert.equal(r.cmd, 'x-kb');
  } finally {
    if (saved === undefined) delete process.env.KB_CLI_PATH; else process.env.KB_CLI_PATH = saved;
  }
});

rmSync(work, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
