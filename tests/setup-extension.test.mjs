#!/usr/bin/env node
/**
 * @file setup-extension.test.mjs — bin/setup-extension 纯逻辑 + dry-run 端到端确定性测试
 * @module x-kb/tests/setup-extension
 *
 * 用法: node tests/setup-extension.test.mjs  （或 pnpm run test:setup-extension）
 *
 * 不真装宿主：dry-run 断言「计划正确、绝对路径正确、零副作用」；
 * topology 改写走纯函数 + 一次真写（隔离 temp 仓）。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  XKB_HOME,
  applyDisablement,
  applyEnablement,
  bootstrapTopologyContent,
  buildPlan,
  codexDevSteps,
  codexWriteWarningStep,
  detectHosts,
  devCommand,
  ensureEnablement,
  executePlan,
  hasCommand,
  hostSteps,
  hostUninstallSteps,
  kimiInstallStep,
  kimiInstalledPath,
  kimiManagedRoot,
  parseArgs,
  parseWorktreeList,
  removeEnablement,
  removeKimiRecord,
  renderCmd,
  resolveKimiHome,
  resolveTopologyTarget,
  shouldGuardClaudeProjectInstall,
  upsertKimiRecord,
} from '../bin/setup-extension.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const script = join(kbRoot, 'bin', 'setup-extension.mjs');

// 会话环境可能带 X_KB_DIR（消费方约定）。topology 落盘断言须与之解耦，
// 用清掉 X_KB_DIR 的 env 测「默认落仓根」，另用显式 env 测「X_KB_DIR 被尊重」。
const cleanEnv = { ...process.env };
delete cleanEnv.X_KB_DIR;

const CODEX_SCOPE_WARNING = '⚠ Codex plugin 当前为用户级安装；--scope 对 codex 不生效。';
const CODEX_TRUST_WARNING = '⚠ Codex 不会自动信任新安装或已变更的 hooks。安装后请在 Codex 中运行 /hooks，审查并信任 kb hooks。';
const CODEX_INSTALL_SUCCESS = '✓ Codex plugin 已安装。下一步：在 Codex 中运行 /hooks，审查并信任 kb hooks；随后新开线程验证 SessionStart bootstrap。';

function createFakeCodex(root) {
  const binDir = join(root, 'bin');
  const marker = join(root, 'codex-calls.jsonl');
  const helper = join(root, 'fake-codex.mjs');
  mkdirSync(binDir);
  writeFileSync(
    helper,
    [
      "import { appendFileSync } from 'node:fs';",
      'const args = process.argv.slice(2);',
      "appendFileSync(process.env.FAKE_CODEX_MARKER, JSON.stringify(args) + '\\n');",
      "if (args[0] === 'plugin' && args[1] === 'marketplace') process.exit(Number(process.env.FAKE_CODEX_MARKETPLACE_EXIT ?? 0));",
      "if (args[0] === 'plugin' && args[1] === 'add') process.exit(Number(process.env.FAKE_CODEX_ADD_EXIT ?? 0));",
      "if (args[0] === 'plugin' && args[1] === 'remove') process.exit(Number(process.env.FAKE_CODEX_REMOVE_EXIT ?? 0));",
      'process.exit(0);',
      '',
    ].join('\n'),
  );
  const executable = join(binDir, process.platform === 'win32' ? 'codex.cmd' : 'codex');
  if (process.platform === 'win32') {
    writeFileSync(executable, `@echo off\r\n"${process.execPath}" "${helper}" %*\r\nexit /b %ERRORLEVEL%\r\n`);
  } else {
    writeFileSync(executable, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(helper)} "$@"\n`);
    chmodSync(executable, 0o755);
  }
  return { binDir, marker };
}

function fakeCodexEnv(binDir, marker, overrides = {}) {
  const env = { ...cleanEnv };
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path');
  const currentPath = pathKey ? env[pathKey] : '';
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === 'path') delete env[key];
  }
  return {
    ...env,
    PATH: `${binDir}${process.platform === 'win32' ? ';' : ':'}${currentPath}`,
    FAKE_CODEX_MARKER: marker,
    ...overrides,
  };
}

function readFakeCodexCalls(marker) {
  if (!existsSync(marker)) return [];
  return readFileSync(marker, 'utf-8').trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

function createGitWorktreeFamily(root) {
  const main = join(root, 'main');
  const linked = join(root, 'linked');
  mkdirSync(main);
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: main }).status, 0);
  writeFileSync(join(main, 'README.md'), 'fixture\n');
  assert.equal(spawnSync('git', ['add', 'README.md'], { cwd: main }).status, 0);
  const commit = spawnSync(
    'git',
    ['-c', 'user.name=x-kb-test', '-c', 'user.email=x-kb-test@example.invalid', 'commit', '-qm', 'fixture'],
    { cwd: main, encoding: 'utf-8' },
  );
  assert.equal(commit.status, 0, commit.stderr);
  const add = spawnSync('git', ['worktree', 'add', '-q', '-b', 'fixture-linked', linked], { cwd: main, encoding: 'utf-8' });
  assert.equal(add.status, 0, add.stderr);
  return { main, linked };
}

function resolveGitOnlyPath() {
  const lookup = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['git'], { encoding: 'utf-8' });
  assert.equal(lookup.status, 0, lookup.stderr);
  const gitExecutable = lookup.stdout.split(/\r?\n/).find(Boolean);
  assert.ok(gitExecutable, '测试环境必须能定位 git');
  return dirname(gitExecutable);
}

let pass = 0;
let fail = 0;
const test = (n, fn) => {
  try {
    fn();
    pass++;
    console.log(`OK   ${n}`);
  } catch (e) {
    fail++;
    console.log(`FAIL ${n}: ${e.message}`);
  }
};

// ---- bootstrapTopologyContent ----
test('extends 相对路径改写为 ${X_KB_HOME}（跨仓可移植）', () => {
  const out = bootstrapTopologyContent('extends: .kb-topology.base.yaml\ncli:\n  enable: true\n');
  assert.match(out, /^extends: \$\{X_KB_HOME\}\/\.kb-topology\.base\.yaml$/m);
  assert.doesNotMatch(out, /^extends: \.kb-topology\.base\.yaml$/m);
});

test('bootstrap 改写不动 extends 之外的行', () => {
  const src = 'extends: .kb-topology.base.yaml\ncli:\n  enable: true\n';
  const out = bootstrapTopologyContent(src);
  assert.ok(out.includes('cli:\n  enable: true\n'));
});

test('真实 example 被改写为 ${X_KB_HOME} 且仍含 base 引用', () => {
  const example = readFileSync(join(kbRoot, '.kb-topology.example.yaml'), 'utf-8');
  const out = bootstrapTopologyContent(example);
  assert.match(out, /extends: \$\{X_KB_HOME\}\/\.kb-topology\.base\.yaml/);
});

// ---- resolveTopologyTarget ----
test('无 X_KB_DIR → 目标仓根 .kb-topology.yaml', () => {
  assert.equal(resolveTopologyTarget('/repo', undefined), join('/repo', '.kb-topology.yaml'));
  assert.equal(resolveTopologyTarget('/repo', ''), join('/repo', '.kb-topology.yaml'));
});

test('X_KB_DIR 相对 → 按目标仓解析；绝对 → 原样', () => {
  assert.equal(resolveTopologyTarget('/repo', '.tmp/.x-kb'), join(resolve('/repo/.tmp/.x-kb'), '.kb-topology.yaml'));
  assert.equal(resolveTopologyTarget('/repo', '/abs/x-kb'), join('/abs/x-kb', '.kb-topology.yaml'));
});

// ---- hostSteps：绝对路径、免 cd 舞 ----
test('claude 步骤用绝对 <home>/extension 且 cwd=目标仓', () => {
  const steps = hostSteps('claude', '/opt/x-kb', '/work/target');
  const add = steps.find((s) => s.cmd.args.includes('add'));
  assert.ok(add.cmd.args.includes(join('/opt/x-kb', 'extension')));
  assert.equal(add.cmd.cwd, '/work/target');
  assert.equal(add.allowFail, true, 'marketplace add 已存在应良性失败');
  const install = steps.find((s) => s.cmd.args.includes('install'));
  assert.ok(install.cmd.args.includes('kb@x-kb'));
  assert.ok(!install.allowFail, 'install 必须成功');
});

test('pi 步骤 = install <home>/extension -l，cwd=目标仓', () => {
  const steps = hostSteps('pi', '/opt/x-kb', '/work/target');
  assert.equal(steps.length, 1);
  assert.deepEqual(steps[0].cmd.args, ['install', join('/opt/x-kb', 'extension'), '-l']);
  assert.equal(steps[0].cmd.cwd, '/work/target');
});

// ---- hostSteps --refresh：先 busting 缓存再 install ----
test('claude --refresh：首步 disable(allowFail) → install，不再 marketplace add', () => {
  const steps = hostSteps('claude', '/opt/x-kb', '/work/target', 'project', true);
  assert.equal(steps.length, 2);
  assert.ok(steps[0].cmd.args.includes('disable'), '首步应 disable busting 缓存');
  assert.equal(steps[0].allowFail, true, 'disable 未装应良性失败');
  assert.ok(!steps.some((s) => s.cmd.args.includes('add')), 'refresh 不再 marketplace add');
  const install = steps.find((s) => s.cmd.args.includes('install'));
  assert.ok(install && !install.allowFail, 'install 必须成功');
});

test('pi --refresh：首步 remove(allowFail) → install', () => {
  const steps = hostSteps('pi', '/opt/x-kb', '/work/target', 'project', true);
  assert.equal(steps.length, 2);
  assert.ok(steps[0].cmd.args.includes('remove'), '首步应 remove 清缓存拷贝');
  assert.equal(steps[0].allowFail, true, 'remove 未装应良性失败');
  assert.deepEqual(steps[1].cmd.args, ['install', join('/opt/x-kb', 'extension'), '-l']);
});

// ---- hostSteps scope=user：claude --scope user / pi 全局(无 -l) ----
test('claude scope=user：install 带 --scope user，marketplace add 也 user', () => {
  const steps = hostSteps('claude', '/opt/x-kb', '/work/target', 'user');
  const install = steps.find((s) => s.cmd.args.includes('install'));
  assert.deepEqual(install.cmd.args, ['plugin', 'install', 'kb@x-kb', '--scope', 'user']);
  const add = steps.find((s) => s.cmd.args.includes('add'));
  assert.ok(add.cmd.args.includes('--scope') && add.cmd.args.includes('user'));
});

test('pi scope=user：install 无 -l（全局）', () => {
  const steps = hostSteps('pi', '/opt/x-kb', '/work/target', 'user');
  assert.deepEqual(steps[0].cmd.args, ['install', join('/opt/x-kb', 'extension')]);
  assert.ok(!steps[0].cmd.args.includes('-l'), 'user 级不带 -l');
});

// ---- Codex 插件生命周期 ----
test('parseArgs 接受 --host codex；非法宿主提示含 codex', () => {
  assert.equal(parseArgs(['--host', 'codex']).host, 'codex');
  assert.match(parseArgs(['--host', 'bogus']).error, /codex/);
});

test('codex 常规安装：marketplace add(allowFail) → plugin add，且不传 --scope', () => {
  const steps = hostSteps('codex', '/opt/x-kb', '/work/target');
  assert.deepEqual(steps[0], codexWriteWarningStep());
  assert.deepEqual(steps[0].title.split('\n'), [
    '⚠ Codex plugin 当前为用户级安装；--scope 对 codex 不生效。',
    '⚠ Codex 不会自动信任新安装或已变更的 hooks。安装后请在 Codex 中运行 /hooks，审查并信任 kb hooks。',
  ]);
  const commands = steps.filter((step) => step.cmd);
  assert.deepEqual(commands.map((step) => step.cmd.args), [
    ['plugin', 'marketplace', 'add', join('/opt/x-kb', 'extension')],
    ['plugin', 'add', 'kb@x-kb'],
  ]);
  assert.equal(commands[0].allowFail, true);
  assert.notEqual(commands[1].allowFail, true);
  assert.ok(commands.every((step) => !step.cmd.args.includes('--scope')));
});

test('codex refresh：warning → plugin remove(必须成功) → marketplace add(allowFail) → plugin add，且不传 --scope', () => {
  const steps = hostSteps('codex', '/opt/x-kb', '/work/target', 'user', true);
  assert.deepEqual(steps[0], codexWriteWarningStep());
  const commands = steps.filter((step) => step.cmd);
  assert.deepEqual(commands.map((step) => step.cmd.args), [
    ['plugin', 'remove', 'kb@x-kb'],
    ['plugin', 'marketplace', 'add', join('/opt/x-kb', 'extension')],
    ['plugin', 'add', 'kb@x-kb'],
  ]);
  assert.notEqual(commands[0].allowFail, true, 'Codex remove 对未知非零必须硬失败');
  assert.equal(commands[1].allowFail, true, 'marketplace 已注册时 add 是良性失败');
  assert.notEqual(commands[2].allowFail, true);
  assert.ok(commands.every((step) => !step.cmd.args.includes('--scope')));
});

test('codex dev：仅打印同一隔离 CODEX_HOME 的说明/命令，不借用真实 auth.json', () => {
  const steps = codexDevSteps('/opt/x-kb');
  assert.ok(steps.every((step) => step.kind === 'note' || step.kind === 'dev'));
  const output = steps.map((step) => [step.title, step.display ?? (step.cmd && renderCmd(step.cmd))].filter(Boolean).join('\n')).join('\n');
  assert.match(output, /CODEX_HOME 必须预先存在/);
  assert.match(output, /先创建隔离 CODEX_HOME/);
  assert.match(output, /codex login/);
  assert.match(output, /\/hooks/);
  assert.match(output, /不得复制真实 auth\.json/);
  const commands = steps.filter((step) => step.cmd);
  assert.equal(commands.length, 4, 'marketplace add / plugin add / login / 启动');
  assert.deepEqual(commands.map((step) => step.cmd.args), [
    ['plugin', 'marketplace', 'add', join('/opt/x-kb', 'extension')],
    ['plugin', 'add', 'kb@x-kb'],
    ['login'],
    [],
  ]);
  assert.ok(commands.every((step) => step.kind === 'dev'), '所有命令都只能回显，不得执行');
  assert.ok(commands.every((step) => step.cmd.env?.CODEX_HOME === '<隔离-CODEX_HOME>'));
  if (process.platform === 'win32') {
    assert.match(
      output,
      /\$env:CODEX_HOME = '<隔离-CODEX_HOME>'; & 'codex' 'plugin' 'marketplace' 'add'/,
      'Windows 应打印可复制的 PowerShell 环境赋值与调用语法',
    );
    assert.ok(commands.every((step) => step.display.startsWith("$env:CODEX_HOME = '<隔离-CODEX_HOME>'; & 'codex'")));
  }
});

test('buildPlan dev+codex：追加 codexDevSteps，不走普通安装命令', () => {
  const steps = buildPlan({
    xkbHome: '/opt/x-kb',
    targetRepo: '/work/target',
    hosts: [{ host: 'codex', present: true }],
    topology: { dest: '/work/target/.kb-topology.yaml', exists: true },
    dev: true,
  });
  assert.ok(steps.some((step) => step.cmd?.args.includes('marketplace') && step.kind === 'dev'));
  assert.ok(steps.some((step) => step.cmd?.args.includes('login') && step.kind === 'dev'));
  assert.ok(!steps.some((step) => step.cmd?.bin === 'codex' && !['dev'].includes(step.kind)));
});

// ---- devCommand：会话级加载 ----
test('devCommand：claude/pi 会话命令带 env KB_CLI_PATH=<xkbHome>/cli/kb-cli.mjs（重定向 dev CLI）', () => {
  assert.deepEqual(devCommand('claude', '/opt/x-kb'), {
    bin: 'claude', args: ['--plugin-dir', join('/opt/x-kb', 'extension')],
    env: { KB_CLI_PATH: join('/opt/x-kb', 'cli', 'kb-cli.mjs') },
  });
  assert.deepEqual(devCommand('pi', '/opt/x-kb'), {
    bin: 'pi', args: ['-e', join('/opt/x-kb', 'extension', 'pi', 'index.mjs')],
    env: { KB_CLI_PATH: join('/opt/x-kb', 'cli', 'kb-cli.mjs') },
  });
});

// ---- buildPlan：编排顺序与开关 ----
const basePlanOpts = {
  xkbHome: '/opt/x-kb',
  targetRepo: '/work/target',
  hosts: [{ host: 'claude', present: true }, { host: 'pi', present: false }],
  topology: { dest: '/work/target/.kb-topology.yaml', exists: false },
};

test('计划：topology → validate → 宿主，缺失宿主降为 note，不含 skill/enable', () => {
  const steps = buildPlan(basePlanOpts);
  // 越权项已剔除：无全局 skill、无 enable
  assert.ok(!steps.some((s) => /全局入口 skill/.test(s.title)), '不应含全局 skill 步骤');
  const cliArgs = steps.filter((s) => s.cmd && (s.cmd.args[0] ?? '').endsWith('kb-cli.mjs')).flatMap((s) => s.cmd.args);
  assert.ok(cliArgs.includes('validate'));
  assert.ok(!cliArgs.includes('enable'), '不应自动 enable（尊重用户既有总闸）');
  // 顺序：topology 在 validate 之前
  const iTopo = steps.findIndex((s) => s.kind === 'topology');
  const iVal = steps.findIndex((s) => s.cmd && s.cmd.args.includes('validate'));
  assert.ok(iTopo >= 0 && iVal > iTopo, 'topology 应先于 validate');
  // claude 装、pi 缺失 → note
  assert.ok(steps.some((s) => s.cmd && s.cmd.bin === 'claude'));
  assert.ok(steps.some((s) => s.kind === 'note' && /pi/.test(s.title)));
});

test('topology 已存在 → skip 标记，不写', () => {
  const steps = buildPlan({ ...basePlanOpts, topology: { dest: '/x/.kb-topology.yaml', exists: true } });
  const topo = steps.find((s) => s.kind === 'topology');
  assert.equal(topo.skip, true);
  assert.match(topo.title, /已存在.*保留不覆盖/);
});

test('buildPlan refresh=true：宿主步骤走 busting-缓存 变体（claude 首步 disable）', () => {
  const steps = buildPlan({ ...basePlanOpts, refresh: true });
  assert.ok(steps.some((s) => s.cmd && s.cmd.args.includes('disable')), 'refresh 应注入 disable 步骤');
  assert.ok(!steps.some((s) => s.cmd && s.cmd.args.includes('add')), 'refresh 不再 marketplace add');
});

test('buildPlan scope=user：claude 步骤带 --scope user', () => {
  const steps = buildPlan({ ...basePlanOpts, scope: 'user' });
  const install = steps.find((s) => s.cmd && s.cmd.args.includes('install') && s.cmd.bin === 'claude');
  assert.ok(install.cmd.args.includes('user') && install.cmd.args.includes('--scope'));
});

test('buildPlan dev=true：仍 topology+validate，但宿主换成 kind:dev（不装、不碰 marketplace）', () => {
  const steps = buildPlan({ ...basePlanOpts, dev: true });
  assert.ok(steps.some((s) => s.kind === 'topology'), 'dev 仍建 topology');
  assert.ok(steps.some((s) => s.cmd && s.cmd.args.includes('validate')), 'dev 仍 validate');
  const dev = steps.find((s) => s.kind === 'dev');
  assert.ok(dev, '应有 dev 步骤');
  assert.deepEqual(dev.cmd.args, ['--plugin-dir', join('/opt/x-kb', 'extension')], 'claude dev = --plugin-dir');
  assert.ok(!steps.some((s) => s.cmd && (s.cmd.args.includes('marketplace') || (s.cmd.bin === 'claude' && s.cmd.args.includes('install')))), 'dev 不碰 marketplace/install');
});

// ---- shouldGuardClaudeProjectInstall：worktree + claude 持久 project 装拦截判定 ----
const claudePresent = [{ host: 'claude', present: true }];
test('拦截：worktree + project + claude 在 PATH → true', () => {
  assert.equal(shouldGuardClaudeProjectInstall({ isWorktree: true, dev: false, scope: 'project', hosts: claudePresent }), true);
});
test('不拦：主 checkout（isWorktree=false） → false', () => {
  assert.equal(shouldGuardClaudeProjectInstall({ isWorktree: false, dev: false, scope: 'project', hosts: claudePresent }), false);
});
test('不拦：--scope user（全局本就跨 worktree） → false', () => {
  assert.equal(shouldGuardClaudeProjectInstall({ isWorktree: true, dev: false, scope: 'user', hosts: claudePresent }), false);
});
test('不拦：--dev（会话加载不持久） → false', () => {
  assert.equal(shouldGuardClaudeProjectInstall({ isWorktree: true, dev: true, scope: 'project', hosts: claudePresent }), false);
});
test('不拦：claude 不在 PATH → false', () => {
  assert.equal(shouldGuardClaudeProjectInstall({ isWorktree: true, dev: false, scope: 'project', hosts: [{ host: 'claude', present: false }] }), false);
});
test('不拦：只有 pi（防守只针对 claude） → false', () => {
  assert.equal(shouldGuardClaudeProjectInstall({ isWorktree: true, dev: false, scope: 'project', hosts: [{ host: 'pi', present: true }] }), false);
});

// ---- parseWorktreeList：porcelain 解析（首条 = 主 checkout） ----
test('parseWorktreeList：多 worktree，首条 isMain=true 余 false', () => {
  const txt = 'worktree /repo/main\nHEAD abc\nbranch refs/heads/a\n\nworktree /repo/wt2\nHEAD def\nbranch refs/heads/b\n';
  assert.deepEqual(parseWorktreeList(txt), [
    { path: '/repo/main', isMain: true },
    { path: '/repo/wt2', isMain: false },
  ]);
});
test('parseWorktreeList：空/无输入 → []', () => {
  assert.deepEqual(parseWorktreeList(''), []);
  assert.deepEqual(parseWorktreeList(undefined), []);
});

// ---- parseArgs --broadcast 与互斥 ----
test('parseArgs --broadcast → broadcast=true', () => {
  assert.equal(parseArgs(['--broadcast']).broadcast, true);
  assert.equal(parseArgs([]).broadcast, false);
});
test('parseArgs --broadcast + --dev → error（互斥）', () => {
  assert.match(parseArgs(['--broadcast', '--dev']).error ?? '', /--broadcast 与 --dev 互斥/);
});
test('parseArgs --broadcast + --scope user → error（仅 project）', () => {
  assert.match(parseArgs(['--broadcast', '--scope', 'user']).error ?? '', /--broadcast 仅用于 --scope project/);
});

// ---- parseArgs ----
test('parseArgs 默认全开，target 可选，scope=project、dev=false', () => {
  const o = parseArgs([]);
  assert.deepEqual(
    { dryRun: o.dryRun, host: o.host, scope: o.scope, refresh: o.refresh, dev: o.dev, target: o.target },
    { dryRun: false, host: 'all', scope: 'project', refresh: false, dev: false, target: undefined },
  );
});

test('parseArgs -s/--scope + --dev；非法 scope 报错', () => {
  assert.equal(parseArgs(['-s', 'user']).scope, 'user');
  assert.equal(parseArgs(['--scope', 'project']).scope, 'project');
  assert.equal(parseArgs(['--dev']).dev, true);
  assert.match(parseArgs(['--scope', 'global']).error, /--scope/);
});

test('parseArgs 位置参数 + 长开关', () => {
  const o = parseArgs(['../target', '--dry-run', '--host', 'pi', '--refresh']);
  assert.equal(o.target, '../target');
  assert.equal(o.dryRun, true);
  assert.equal(o.host, 'pi');
  assert.equal(o.refresh, true);
});

test('parseArgs 短参数 -n / -H / -r 等价长参数', () => {
  const o = parseArgs(['-n', '-H', 'claude', '-r']);
  assert.equal(o.dryRun, true);
  assert.equal(o.host, 'claude');
  assert.equal(o.refresh, true);
});

test('parseArgs 非法 --host / 未知选项 → error', () => {
  assert.match(parseArgs(['--host', 'zsh']).error, /--host/);
  assert.match(parseArgs(['--nope']).error, /未知选项/);
});

// ---- renderCmd ----
test('renderCmd：execPath 显示为 node，含空格加引号', () => {
  const s = renderCmd({ bin: process.execPath, args: [join(XKB_HOME, 'cli', 'kb-cli.mjs'), 'validate'] });
  assert.match(s, /^node /);
  assert.equal(renderCmd({ bin: 'pi', args: ['install', '/a b/extension', '-l'] }), 'pi install "/a b/extension" -l');
});

test('renderCmd：cmd.env → 渲染成可复制的 KEY=val 前缀', () => {
  const s = renderCmd({ bin: 'claude', args: ['--plugin-dir', '/x/extension'], env: { KB_CLI_PATH: '/x/cli/kb-cli.mjs' } });
  assert.equal(s, 'KB_CLI_PATH=/x/cli/kb-cli.mjs claude --plugin-dir /x/extension');
});

// ---- hasCommand ----
test('hasCommand：绝对不存在的命令 → false', () => {
  assert.equal(hasCommand('definitely-not-a-real-cli-xyz-000'), false);
});

test('executePlan：真实 .cmd/.bat 保真 argv/流/cwd/退出码，且不执行注入 marker', () => {
  const root = mkdtempSync(join(tmpdir(), 'kb exec-safe-'));
  const cwd = join(root, 'cwd with space');
  const binDir = join(root, 'bin');
  const markerPath = join(cwd, 'INJECTED marker.txt');
  const helperPath = join(root, 'record args.mjs');
  const runnerPath = join(root, 'run execute plan.mjs');
  mkdirSync(cwd);
  mkdirSync(binDir);
  try {
    writeFileSync(
      helperPath,
      [
        "import { writeFileSync } from 'node:fs';",
        'const chunks = [];',
        'for await (const chunk of process.stdin) chunks.push(chunk);',
        'writeFileSync(process.env.FAKE_RECEIVED, JSON.stringify({',
        "  args: process.argv.slice(2), cwd: process.cwd(), stdin: Buffer.concat(chunks).toString('utf-8'),",
        '}));',
        "process.stdout.write('HOST_STDOUT\\n');",
        "process.stderr.write('HOST_STDERR\\n');",
        'process.exit(Number(process.env.FAKE_EXIT ?? 0));',
        '',
      ].join('\n'),
    );
    const expectedArgs = ['plain', 'with space', 'SAFE&echo PWNED', 'semi;arg', 'comma,arg', 'equal=arg', ''];
    const extensions = process.platform === 'win32' ? ['.cmd', '.bat'] : [''];
    for (const extension of extensions) {
      const fakeHost = join(binDir, `fake-host${extension}`);
      if (process.platform === 'win32') {
        writeFileSync(fakeHost, `@echo off\r\n"${process.execPath}" "${helperPath}" %*\r\nexit /b %ERRORLEVEL%\r\n`);
      } else {
        writeFileSync(fakeHost, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(helperPath)} "$@"\n`);
        chmodSync(fakeHost, 0o755);
      }
      const receivedPath = join(root, `received${extension || '.posix'}.json`);
      writeFileSync(
        runnerPath,
        [
          `import { executePlan } from ${JSON.stringify(pathToFileURL(script).href)};`,
          `const ok = executePlan([{ title: '安全执行 fake host', cmd: ${JSON.stringify({
            bin: fakeHost,
            args: expectedArgs,
            cwd,
            env: { FAKE_RECEIVED: receivedPath, FAKE_EXIT: '0' },
          })} }], { dryRun: false });`,
          "console.log('__EXEC_RESULT__=' + ok);",
          '',
        ].join('\n'),
      );
      const success = spawnSync(process.execPath, [runnerPath], { encoding: 'utf-8', input: 'STDIN_PAYLOAD' });
      assert.equal(success.status, 0, success.stderr);
      assert.match(success.stdout, /HOST_STDOUT/);
      assert.match(success.stdout, /__EXEC_RESULT__=true/);
      assert.match(success.stderr, /HOST_STDERR/);
      assert.doesNotMatch(success.stdout, /(?:^|\r?\n)PWNED(?:\r?\n|$)/);
      assert.deepEqual(JSON.parse(readFileSync(receivedPath, 'utf-8')), {
        args: expectedArgs,
        cwd,
        stdin: 'STDIN_PAYLOAD',
      });
      assert.equal(existsSync(markerPath), false, `${extension || 'POSIX'} 不得生成注入 marker`);

      writeFileSync(
        runnerPath,
        [
          `import { executePlan } from ${JSON.stringify(pathToFileURL(script).href)};`,
          `const ok = executePlan([{ title: '透传非零退出', cmd: ${JSON.stringify({
            bin: fakeHost,
            args: ['plain'],
            cwd,
            env: { FAKE_RECEIVED: receivedPath, FAKE_EXIT: '7' },
          })} }], { dryRun: false });`,
          "console.log('__EXEC_RESULT__=' + ok);",
          '',
        ].join('\n'),
      );
      const failure = spawnSync(process.execPath, [runnerPath], { encoding: 'utf-8', input: 'FAIL_STDIN' });
      assert.equal(failure.status, 0, failure.stderr);
      assert.match(failure.stdout, /HOST_STDOUT/);
      assert.match(failure.stdout, /__EXEC_RESULT__=false/);
      assert.match(failure.stderr, /HOST_STDERR/);
      assert.deepEqual(JSON.parse(readFileSync(receivedPath, 'utf-8')), {
        args: ['plain'],
        cwd,
        stdin: 'FAIL_STDIN',
      });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('executePlan：win32 npm shim 布局（无扩展名 shim + .cmd 兄弟）优先 .cmd，不踩 spawn ENOENT', () => {
  if (process.platform !== 'win32') return; // 仅 Windows 复现
  const root = mkdtempSync(join(tmpdir(), 'kb exec-shim-'));
  const cwd = join(root, 'cwd');
  const binDir = join(root, 'bin');
  const helperPath = join(root, 'record-args.mjs');
  mkdirSync(cwd);
  mkdirSync(binDir);
  try {
    writeFileSync(
      helperPath,
      [
        "import { writeFileSync } from 'node:fs';",
        'writeFileSync(process.env.FAKE_RECEIVED, JSON.stringify({ args: process.argv.slice(2) }));',
        '',
      ].join('\n'),
    );
    // npm 全局 shim 布局：无扩展名 POSIX shim 与 .cmd 兄弟同目录。
    // spawn(shell:false) 无法执行无扩展名 shim（ENOENT），必须解析到 .cmd 走 ComSpec 桥。
    writeFileSync(join(binDir, 'fake-host'), '#!/bin/sh\nexit 0\n');
    writeFileSync(join(binDir, 'fake-host.cmd'), `@echo off\r\n"${process.execPath}" "${helperPath}" %*\r\nexit /b %ERRORLEVEL%\r\n`);
    const receivedPath = join(root, 'received.json');
    const ok = executePlan([{ title: 'npm shim 布局解析', cmd: {
      bin: 'fake-host',
      args: ['plain', 'with space'],
      cwd,
      env: { PATH: `${binDir};${process.env.PATH}`, FAKE_RECEIVED: receivedPath },
    } }], { dryRun: false });
    assert.equal(ok, true, '应解析到 .cmd 兄弟并执行成功');
    assert.deepEqual(JSON.parse(readFileSync(receivedPath, 'utf-8')), { args: ['plain', 'with space'] });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- ensureEnablement ----
test('ensureEnablement：空对象 → 补齐且 changed=true', () => {
  const { settings, changed } = ensureEnablement({}, '/opt/x-kb/extension');
  assert.equal(changed, true);
  assert.equal(settings.extraKnownMarketplaces['x-kb'].source.source, 'directory');
  assert.equal(settings.extraKnownMarketplaces['x-kb'].source.path, '/opt/x-kb/extension');
  assert.equal(settings.enabledPlugins['kb@x-kb'], true);
});

test('ensureEnablement：已齐全 → changed=false（幂等）', () => {
  const obj = {
    extraKnownMarketplaces: { 'x-kb': { source: { source: 'directory', path: '/opt/x-kb/extension' } } },
    enabledPlugins: { 'kb@x-kb': true },
  };
  const { settings, changed } = ensureEnablement(obj, '/opt/x-kb/extension');
  assert.equal(changed, false);
  assert.deepEqual(settings, obj);
});

test('ensureEnablement：保留其它键', () => {
  const obj = { foo: 1, extraKnownMarketplaces: { other: 2 }, enabledPlugins: { other: true } };
  const { settings, changed } = ensureEnablement(obj, '/opt/x-kb/extension');
  assert.equal(changed, true);
  assert.equal(settings.foo, 1);
  assert.equal(settings.extraKnownMarketplaces.other, 2);
  assert.equal(settings.enabledPlugins.other, true);
});

// ---- removeEnablement ----
test('removeEnablement：含 kb 开关 → 删掉且 changed=true', () => {
  const obj = {
    extraKnownMarketplaces: { 'x-kb': { source: { source: 'directory', path: '/opt/x-kb/extension' } }, other: 1 },
    enabledPlugins: { 'kb@x-kb': true, other: false },
    foo: 1,
  };
  const { settings, changed } = removeEnablement(obj);
  assert.equal(changed, true);
  assert.equal('x-kb' in settings.extraKnownMarketplaces, false);
  assert.equal(settings.extraKnownMarketplaces.other, 1);
  assert.equal('kb@x-kb' in settings.enabledPlugins, false);
  assert.equal(settings.enabledPlugins.other, false);
  assert.equal(settings.foo, 1);
});

test('removeEnablement：不含 kb 开关 → changed=false', () => {
  const obj = { foo: 1, extraKnownMarketplaces: {}, enabledPlugins: {} };
  const { settings, changed } = removeEnablement(obj);
  assert.equal(changed, false);
  assert.deepEqual(settings, obj);
});

// ---- parseArgs --uninstall ----
test('parseArgs --uninstall → uninstall=true', () => {
  assert.equal(parseArgs(['--uninstall']).uninstall, true);
  assert.equal(parseArgs([]).uninstall, false);
});

test('parseArgs --uninstall + --dev → error（互斥）', () => {
  assert.match(parseArgs(['--uninstall', '--dev']).error ?? '', /--uninstall 与 --dev 互斥/);
});

// ---- applyEnablement / applyDisablement IO 包装 ----
test('applyEnablement dry-run：settings 不存在则创建且打印 dry-run 信息', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-enable-dry-'));
  try {
    const settingsPath = join(dir, '.claude', 'settings.json');
    const changed = applyEnablement(dir, '/ext', { dryRun: true });
    assert.equal(changed, true, 'dry-run 认为 changed=true');
    // 不写文件
    assert.equal(existsSync(settingsPath), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('applyDisablement：settings 不存在 → changed=false，不写文件', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-disable-noop-'));
  try {
    const changed = applyDisablement(dir, { dryRun: false });
    assert.equal(changed, false);
    assert.equal(readdirSync(dir).length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- hostUninstallSteps ----
test('hostUninstallSteps claude 以 allowFail=true 返回', () => {
  const steps = hostUninstallSteps('claude', '/opt/x-kb', '/work/target');
  assert.equal(steps.length, 1);
  assert.ok(steps[0].cmd.args.includes('uninstall'));
  assert.equal(steps[0].allowFail, true);
  assert.equal(steps[0].cmd.cwd, '/work/target');
});

test('hostUninstallSteps pi 含 extension 路径与 scope 标志', () => {
  const steps = hostUninstallSteps('pi', '/opt/x-kb', '/work/target', 'project');
  assert.equal(steps.length, 1);
  assert.ok(steps[0].cmd.args.includes('remove'));
  assert.ok(steps[0].cmd.args.includes(join('/opt/x-kb', 'extension')));
  assert.ok(steps[0].cmd.args.includes('-l'));
  assert.equal(steps[0].allowFail, true);
});

test('hostUninstallSteps pi scope=user 不带 -l', () => {
  const steps = hostUninstallSteps('pi', '/opt/x-kb', '/work/target', 'user');
  assert.ok(!steps[0].cmd.args.includes('-l'));
});

test('hostUninstallSteps codex：warning → 必须成功的 remove，且不传 --scope', () => {
  const steps = hostUninstallSteps('codex', '/opt/x-kb', '/work/target');
  assert.deepEqual(steps[0], codexWriteWarningStep());
  const remove = steps.find((step) => step.cmd);
  assert.deepEqual(remove.cmd.args, ['plugin', 'remove', 'kb@x-kb']);
  assert.notEqual(remove.allowFail, true, 'Codex remove 对未知非零必须硬失败');
  assert.ok(!remove.cmd.args.includes('--scope'));
});

// ---- 更新 help 包含 --uninstall ----
test('--help 含 --uninstall 说明', () => {
  const r = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf-8' });
  assert.ok(r.stdout.includes('--uninstall'), 'help 应包含 --uninstall');
});

// ---- dry-run 端到端：零副作用 ----
test('dry-run：不建 topology、不调宿主、退出 0，且打印绝对 extension 路径', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-setup-dry-'));
  try {
    const r = spawnSync(process.execPath, [script, dir, '--dry-run', '--host', 'claude'], { encoding: 'utf-8', env: cleanEnv });
    assert.equal(r.status, 0, r.stderr);
    // 零副作用：目标仓没有被写入 topology
    assert.equal(existsSync(join(dir, '.kb-topology.yaml')), false);
    assert.equal(readdirSync(dir).length, 0);
    // 计划里出现绝对 extension 路径（免 cd 舞的核心）
    assert.ok(r.stdout.includes(join(XKB_HOME, 'extension')), 'dry-run 应打印绝对 extension 路径');
    assert.match(r.stdout, /dry-run/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dry-run：--host none 时不产出任何宿主命令', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-setup-dry-'));
  try {
    const r = spawnSync(process.execPath, [script, dir, '--dry-run', '--host', 'none'], { encoding: 'utf-8', env: cleanEnv });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!r.stdout.includes('plugin install'));
    assert.ok(!/\bpi install\b/.test(r.stdout));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dry-run --refresh：计划出现 disable busting 缓存，且零副作用', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-setup-dry-'));
  try {
    const r = spawnSync(process.execPath, [script, dir, '--dry-run', '--host', 'claude', '--refresh'], { encoding: 'utf-8', env: cleanEnv });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /plugin disable kb@x-kb/);
    assert.match(r.stdout, /refresh/);
    assert.equal(readdirSync(dir).length, 0, '零副作用');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dry-run --scope user --host pi：pi install 无 -l（全局），零副作用', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-setup-dry-'));
  try {
    const r = spawnSync(process.execPath, [script, dir, '--dry-run', '--scope', 'user', '--host', 'pi'], { encoding: 'utf-8', env: cleanEnv });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /pi install /);
    assert.ok(!/pi install .* -l/.test(r.stdout), 'user 级不应带 -l');
    assert.match(r.stdout, /user/);
    assert.equal(readdirSync(dir).length, 0, '零副作用');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dry-run --dev --host claude：吐 --plugin-dir 会话命令，不出现 marketplace/install', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-setup-dry-'));
  try {
    const r = spawnSync(process.execPath, [script, dir, '--dry-run', '--dev', '--host', 'claude'], { encoding: 'utf-8', env: cleanEnv });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /claude --plugin-dir/);
    assert.match(r.stdout, /KB_CLI_PATH=\S*cli.kb-cli\.mjs claude --plugin-dir/, 'dev 命令带可复制 KB_CLI_PATH= 前缀');
    assert.ok(!/plugin install|marketplace add/.test(r.stdout), 'dev 不碰 marketplace/install');
    assert.match(r.stdout, /dev/);
    assert.equal(readdirSync(dir).length, 0, '零副作用');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--help → exit 0，打印用法与 --refresh/--scope/--dev', () => {
  const r = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf-8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /用法:/);
  assert.match(r.stdout, /--refresh/);
  assert.match(r.stdout, /--scope/);
  assert.match(r.stdout, /--dev/);
});

test('--help：host 含 codex，并说明用户级安装与隔离 CODEX_HOME', () => {
  const r = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf-8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /all\|claude\|pi\|kimi\|codex\|none/);
  assert.match(r.stdout, /Codex.*用户级/);
  assert.match(r.stdout, /隔离 CODEX_HOME/);
});

test('fake PATH 仅 codex：detectHosts 与 --dry-run --host all 均原生发现 Codex', () => {
  const fakeBin = mkdtempSync(join(tmpdir(), 'kb-codex-path-'));
  const repo = mkdtempSync(join(tmpdir(), 'kb-codex-dry-'));
  const oldPath = process.env.PATH;
  try {
    const fakeCodex = join(fakeBin, process.platform === 'win32' ? 'codex.cmd' : 'codex');
    writeFileSync(fakeCodex, process.platform === 'win32' ? '@echo off\r\nexit /b 0\r\n' : '#!/bin/sh\nexit 0\n');
    if (process.platform !== 'win32') chmodSync(fakeCodex, 0o755);

    process.env.PATH = fakeBin;
    const detected = detectHosts('all');
    assert.deepEqual(detected.find((entry) => entry.host === 'codex'), { host: 'codex', present: true });
    assert.deepEqual(detected.filter((entry) => entry.present), [{ host: 'codex', present: true }]);

    const r = spawnSync(process.execPath, [script, repo, '--dry-run', '--host', 'all'], {
      encoding: 'utf-8',
      env: { ...cleanEnv, PATH: fakeBin },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /codex✓/);
    assert.ok(r.stdout.includes('⚠ Codex plugin 当前为用户级安装；--scope 对 codex 不生效。'));
    assert.ok(r.stdout.includes('⚠ Codex 不会自动信任新安装或已变更的 hooks。安装后请在 Codex 中运行 /hooks，审查并信任 kb hooks。'));
    assert.match(r.stdout, /codex plugin marketplace add/);
    assert.match(r.stdout, /codex plugin add kb@x-kb/);
  } finally {
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
    rmSync(fakeBin, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

test('Codex dry-run：project/user 均先打印双 warning，且不调用宿主或冒充安装成功', () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-codex-warning-dry-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  const { binDir, marker } = createFakeCodex(root);
  try {
    for (const scope of ['project', 'user']) {
      const r = spawnSync(process.execPath, [script, repo, '--dry-run', '--host', 'codex', '--scope', scope], {
        encoding: 'utf-8',
        env: fakeCodexEnv(binDir, marker),
      });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout.split(CODEX_SCOPE_WARNING).length - 1, 1);
      assert.equal(r.stdout.split(CODEX_TRUST_WARNING).length - 1, 1);
      assert.ok(r.stdout.indexOf(CODEX_TRUST_WARNING) < r.stdout.indexOf('codex plugin marketplace add'));
      assert.doesNotMatch(r.stdout, /codex plugin .*--scope/);
      assert.ok(!r.stdout.includes(CODEX_INSTALL_SUCCESS));
      assert.equal(existsSync(marker), false, 'dry-run 不得启动 fake Codex');
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Codex refresh/uninstall dry-run：双 warning 均早于首个写命令，命令不含 --scope', () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-codex-warning-variants-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  const { binDir, marker } = createFakeCodex(root);
  try {
    for (const args of [
      ['--dry-run', '--host', 'codex', '--refresh'],
      ['--dry-run', '--host', 'codex', '--uninstall'],
    ]) {
      const r = spawnSync(process.execPath, [script, repo, ...args], {
        encoding: 'utf-8',
        env: fakeCodexEnv(binDir, marker),
      });
      assert.equal(r.status, 0, r.stderr);
      const firstWrite = r.stdout.indexOf('codex plugin remove');
      assert.ok(firstWrite >= 0, r.stdout);
      assert.ok(r.stdout.indexOf(CODEX_SCOPE_WARNING) < firstWrite);
      assert.ok(r.stdout.indexOf(CODEX_TRUST_WARNING) < firstWrite);
      assert.doesNotMatch(r.stdout, /codex plugin .*--scope/);
      assert.ok(!r.stdout.includes(CODEX_INSTALL_SUCCESS));
      assert.equal(existsSync(marker), false, 'dry-run 不得启动 fake Codex');
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Codex 非 dry-run 安装成功：打印精确 hooks 信任后续提示', () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-codex-success-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  spawnSync('git', ['init', '-q'], { cwd: repo });
  const { binDir, marker } = createFakeCodex(root);
  try {
    const r = spawnSync(process.execPath, [script, repo, '--host', 'codex'], {
      encoding: 'utf-8',
      env: fakeCodexEnv(binDir, marker, { FAKE_CODEX_MARKETPLACE_EXIT: '7' }),
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.split(CODEX_INSTALL_SUCCESS).length - 1, 1);
    assert.deepEqual(readFakeCodexCalls(marker), [
      ['plugin', 'marketplace', 'add', join(XKB_HOME, 'extension')],
      ['plugin', 'add', 'kb@x-kb'],
    ], 'marketplace add 良性失败后仍继续 plugin add');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Codex plugin add 非零：安装器失败，且不得打印安装成功提示', () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-codex-failure-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  spawnSync('git', ['init', '-q'], { cwd: repo });
  const { binDir, marker } = createFakeCodex(root);
  try {
    const r = spawnSync(process.execPath, [script, repo, '--host', 'codex'], {
      encoding: 'utf-8',
      env: fakeCodexEnv(binDir, marker, { FAKE_CODEX_MARKETPLACE_EXIT: '7', FAKE_CODEX_ADD_EXIT: '9' }),
    });
    assert.equal(r.status, 1, r.stdout);
    assert.deepEqual(readFakeCodexCalls(marker).map((args) => args.slice(0, 2)), [
      ['plugin', 'marketplace'],
      ['plugin', 'add'],
    ]);
    assert.ok(!r.stdout.includes(CODEX_INSTALL_SUCCESS));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Codex refresh remove 非零：安装器失败，不执行 plugin add 且无安装成功提示', () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-codex-refresh-remove-failure-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  spawnSync('git', ['init', '-q'], { cwd: repo });
  const { binDir, marker } = createFakeCodex(root);
  try {
    const r = spawnSync(process.execPath, [script, repo, '--host', 'codex', '--refresh'], {
      encoding: 'utf-8',
      env: fakeCodexEnv(binDir, marker, { FAKE_CODEX_REMOVE_EXIT: '9' }),
    });
    assert.equal(r.status, 1, r.stdout);
    assert.deepEqual(readFakeCodexCalls(marker), [['plugin', 'remove', 'kb@x-kb']]);
    assert.ok(!r.stdout.includes('codex plugin add kb@x-kb'), 'remove 失败后不得继续 plugin add');
    assert.ok(!r.stdout.includes(CODEX_INSTALL_SUCCESS));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Codex 普通 uninstall：只 remove 一次，并在成功后打印精确卸载提示', () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-codex-uninstall-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  spawnSync('git', ['init', '-q'], { cwd: repo });
  const { binDir, marker } = createFakeCodex(root);
  const success = '✓ Codex plugin 已卸载。已加载的 hooks 将在新开线程或重新加载 Codex 后消失。';
  try {
    const r = spawnSync(process.execPath, [script, repo, '--host', 'codex', '--uninstall'], {
      encoding: 'utf-8',
      env: fakeCodexEnv(binDir, marker),
    });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readFakeCodexCalls(marker), [['plugin', 'remove', 'kb@x-kb']]);
    assert.ok(r.stdout.indexOf(CODEX_TRUST_WARNING) < r.stdout.indexOf('codex plugin remove'));
    assert.equal(r.stdout.split(success).length - 1, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Codex 普通 uninstall remove 非零：退出失败且不打印卸载成功提示', () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-codex-uninstall-failure-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  spawnSync('git', ['init', '-q'], { cwd: repo });
  const { binDir, marker } = createFakeCodex(root);
  const success = '✓ Codex plugin 已卸载。已加载的 hooks 将在新开线程或重新加载 Codex 后消失。';
  try {
    const r = spawnSync(process.execPath, [script, repo, '--host', 'codex', '--uninstall'], {
      encoding: 'utf-8',
      env: fakeCodexEnv(binDir, marker, { FAKE_CODEX_REMOVE_EXIT: '9' }),
    });
    assert.equal(r.status, 1, r.stdout);
    assert.deepEqual(readFakeCodexCalls(marker), [['plugin', 'remove', 'kb@x-kb']]);
    assert.ok(!r.stdout.includes(success));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Codex broadcast：每 worktree 保留 topology/validate，但用户级 add/remove 只在主 checkout 各一次', () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-codex-broadcast-'));
  const { main } = createGitWorktreeFamily(root);
  const { binDir, marker } = createFakeCodex(root);
  const uninstallSuccess = '✓ Codex plugin 已卸载。已加载的 hooks 将在新开线程或重新加载 Codex 后消失。';
  try {
    const install = spawnSync(process.execPath, [script, main, '--host', 'codex', '--broadcast'], {
      encoding: 'utf-8',
      env: fakeCodexEnv(binDir, marker),
    });
    assert.equal(install.status, 0, install.stderr);
    assert.equal(install.stdout.split('校验合并后的 topology').length - 1, 2, '每个 worktree 都保留 validate');
    assert.equal(install.stdout.split('创建运行时 topology').length - 1, 2, '每个 worktree 都保留 topology 步骤');
    assert.equal(install.stdout.split(CODEX_SCOPE_WARNING).length - 1, 1, 'Codex warning 只随主 checkout 写操作出现一次');
    assert.ok(install.stdout.indexOf(CODEX_TRUST_WARNING) < install.stdout.indexOf('codex plugin marketplace add'));
    assert.equal(install.stdout.split(CODEX_INSTALL_SUCCESS).length - 1, 1);
    assert.deepEqual(readFakeCodexCalls(marker), [
      ['plugin', 'marketplace', 'add', join(XKB_HOME, 'extension')],
      ['plugin', 'add', 'kb@x-kb'],
    ]);

    rmSync(marker, { force: true });
    const uninstall = spawnSync(process.execPath, [script, main, '--host', 'codex', '--uninstall', '--broadcast'], {
      encoding: 'utf-8',
      env: fakeCodexEnv(binDir, marker),
    });
    assert.equal(uninstall.status, 0, uninstall.stderr);
    assert.ok(uninstall.stdout.indexOf(CODEX_TRUST_WARNING) < uninstall.stdout.indexOf('codex plugin remove'));
    assert.deepEqual(readFakeCodexCalls(marker), [['plugin', 'remove', 'kb@x-kb']]);
    assert.equal(uninstall.stdout.split(uninstallSuccess).length - 1, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Codex broadcast uninstall remove 非零：只调用主 checkout 一次，退出失败且无卸载成功提示', () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-codex-broadcast-uninstall-failure-'));
  const { main } = createGitWorktreeFamily(root);
  const { binDir, marker } = createFakeCodex(root);
  const success = '✓ Codex plugin 已卸载。已加载的 hooks 将在新开线程或重新加载 Codex 后消失。';
  try {
    const r = spawnSync(process.execPath, [script, main, '--host', 'codex', '--uninstall', '--broadcast'], {
      encoding: 'utf-8',
      env: fakeCodexEnv(binDir, marker, { FAKE_CODEX_REMOVE_EXIT: '9' }),
    });
    assert.equal(r.status, 1, r.stdout);
    assert.deepEqual(readFakeCodexCalls(marker), [['plugin', 'remove', 'kb@x-kb']]);
    assert.ok(!r.stdout.includes(success));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Codex broadcast plugin add 非零：主 checkout 失败即中止，非主不重复调用且无成功提示', () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-codex-broadcast-failure-'));
  const { main, linked } = createGitWorktreeFamily(root);
  const { binDir, marker } = createFakeCodex(root);
  const mainDisplay = main.replaceAll('\\', '/');
  const linkedDisplay = linked.replaceAll('\\', '/');
  try {
    const r = spawnSync(process.execPath, [script, main, '--host', 'codex', '--broadcast'], {
      encoding: 'utf-8',
      env: fakeCodexEnv(binDir, marker, { FAKE_CODEX_MARKETPLACE_EXIT: '7', FAKE_CODEX_ADD_EXIT: '9' }),
    });
    assert.equal(r.status, 1, r.stdout);
    assert.deepEqual(readFakeCodexCalls(marker), [
      ['plugin', 'marketplace', 'add', join(XKB_HOME, 'extension')],
      ['plugin', 'add', 'kb@x-kb'],
    ], '主 checkout marketplace add 良性失败后 plugin add 失败；非主 worktree 零 Codex 调用');
    assert.ok(r.stdout.includes(`codex plugin add kb@x-kb   (cwd: ${mainDisplay})`), 'plugin add 只在主 checkout');
    assert.ok(!r.stdout.includes(`codex plugin add kb@x-kb   (cwd: ${linkedDisplay})`), '非主 worktree 不得重复 plugin add');
    assert.ok(!r.stdout.includes(CODEX_INSTALL_SUCCESS), '失败路径不得打印精确安装成功提示');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('broadcast 未选中或未发现 Codex：安装/卸载总结不声称用户级一次性处理，且 topology 数不减', () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-codex-broadcast-summary-'));
  const { main } = createGitWorktreeFamily(root);
  const gitOnlyPath = resolveGitOnlyPath();
  const pathKey = Object.keys(cleanEnv).find((key) => key.toLowerCase() === 'path');
  const isolatedEnv = { ...cleanEnv };
  if (pathKey) delete isolatedEnv[pathKey];
  isolatedEnv.PATH = gitOnlyPath;
  try {
    for (const { host, env } of [
      { host: 'none', env: cleanEnv },
      { host: 'codex', env: isolatedEnv },
    ]) {
      for (const uninstall of [false, true]) {
        const args = [script, main, '--host', host, '--broadcast', '--dry-run'];
        if (uninstall) args.push('--uninstall');
        const r = spawnSync(process.execPath, args, { encoding: 'utf-8', env });
        assert.equal(r.status, 0, r.stderr);
        assert.ok(!r.stdout.includes('codex 用户级只装一次'), `${host}/${uninstall ? 'uninstall' : 'install'} 不得误报 Codex 安装`);
        assert.ok(!r.stdout.includes('codex 用户级 plugin'), `${host}/${uninstall ? 'uninstall' : 'install'} 不得误报 Codex 卸载`);
        if (!uninstall) {
          assert.equal(r.stdout.split('创建运行时 topology').length - 1, 2);
          assert.equal(r.stdout.split('校验合并后的 topology').length - 1, 2);
        }
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- 真写 topology：隔离 temp 仓，走完整 topology + validate ----
test('真跑 --host none：创建 topology（extends ${X_KB_HOME}）并通过 validate', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-setup-real-'));
  try {
    spawnSync('git', ['init', '-q'], { cwd: dir });
    const r = spawnSync(
      process.execPath,
      [script, dir, '--host', 'none'],
      { encoding: 'utf-8', env: cleanEnv },
    );
    assert.equal(r.status, 0, r.stderr);
    const topo = join(dir, '.kb-topology.yaml');
    assert.ok(existsSync(topo), 'topology 应被创建');
    assert.match(readFileSync(topo, 'utf-8'), /extends: \$\{X_KB_HOME\}\/\.kb-topology\.base\.yaml/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('X_KB_DIR 被尊重：topology 落到 <目标仓>/<X_KB_DIR>/ 而非仓根', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-setup-xdir-'));
  try {
    spawnSync('git', ['init', '-q'], { cwd: dir });
    const r = spawnSync(
      process.execPath,
      [script, dir, '--host', 'none'],
      { encoding: 'utf-8', env: { ...cleanEnv, X_KB_DIR: '.tmp/.x-kb' } },
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(existsSync(join(dir, '.kb-topology.yaml')), false, '不应落在仓根');
    assert.ok(existsSync(join(dir, '.tmp', '.x-kb', '.kb-topology.yaml')), '应落在 X_KB_DIR 下');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('二次运行：topology 已存在则保留不覆盖（幂等）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-setup-idem-'));
  try {
    spawnSync('git', ['init', '-q'], { cwd: dir });
    const run = () => spawnSync(process.execPath, [script, dir, '--host', 'none'], { encoding: 'utf-8', env: cleanEnv });
    run();
    const r2 = run();
    assert.equal(r2.status, 0, r2.stderr);
    assert.match(r2.stdout, /已存在.*保留不覆盖/);
    // 没有生成 .bak（未覆盖）
    assert.equal(readdirSync(dir).filter((n) => n.includes('.bak-')).length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- kimi 宿主：纯逻辑 ----
test('parseArgs 接受 --host kimi；非法宿主仍报错', () => {
  assert.equal(parseArgs(['--host', 'kimi']).host, 'kimi');
  assert.match(parseArgs(['--host', 'bogus']).error, /all\|claude\|pi\|kimi\|codex\|none/);
});

test('resolveKimiHome：KIMI_CODE_HOME 覆盖优先，缺省 ~/.kimi-code', () => {
  assert.equal(resolveKimiHome({ KIMI_CODE_HOME: '/x/y' }, '/home/u'), '/x/y');
  assert.equal(resolveKimiHome({}, '/home/u'), join('/home/u', '.kimi-code'));
  assert.equal(resolveKimiHome({ KIMI_CODE_HOME: '  ' }, '/home/u'), join('/home/u', '.kimi-code'));
});

test('upsertKimiRecord：新记录 installedAt=now、无 updatedAt、root=managed、enabled=true', () => {
  const out = upsertKimiRecord({ version: 1, plugins: [] }, { xkbHome: '/x', kimiHome: '/k', dev: false, now: 'T0' });
  assert.equal(out.version, 1);
  assert.equal(out.plugins.length, 1);
  const r = out.plugins[0];
  assert.equal(r.id, 'x-kb');
  assert.equal(r.root, kimiManagedRoot('/k'));
  assert.equal(r.source, 'local-path', 'source 为字符串枚举（Kimi pluginSummarySchema 要求）');
  assert.equal(r.originalSource, join('/x', 'extension'), 'originalSource 记录源路径');
  assert.equal(r.enabled, true);
  assert.equal(r.installedAt, 'T0');
  assert.equal(r.updatedAt, undefined);
});

test('upsertKimiRecord --dev：root=源目录（免拷贝）', () => {
  const out = upsertKimiRecord(null, { xkbHome: '/x', kimiHome: '/k', dev: true, now: 'T0' });
  assert.equal(out.plugins[0].root, join('/x', 'extension'));
});

test('upsertKimiRecord：已存在则保 installedAt、置 updatedAt、留 enabled，且不重复 id、保别的插件', () => {
  const prev = {
    version: 1,
    plugins: [
      { id: 'other', root: '/o', enabled: true },
      { id: 'x-kb', root: '/old', source: { kind: 'local', path: '/old' }, enabled: false, installedAt: 'T_OLD' },
    ],
  };
  const out = upsertKimiRecord(prev, { xkbHome: '/x', kimiHome: '/k', dev: false, now: 'T1' });
  assert.equal(out.plugins.length, 2, 'id 去重、不新增第二条 x-kb');
  assert.ok(out.plugins.some((p) => p.id === 'other'), '保留别的插件');
  const r = out.plugins.find((p) => p.id === 'x-kb');
  assert.equal(r.installedAt, 'T_OLD', '保留原 installedAt');
  assert.equal(r.updatedAt, 'T1', '置 updatedAt');
  assert.equal(r.enabled, false, '尊重用户先前 disable');
  assert.equal(r.source, 'local-path', '旧对象格式脏记录被 upsert 修正为字符串枚举');
  assert.equal(r.originalSource, join('/x', 'extension'), 'originalSource 重写为当前源路径');
});

test('removeKimiRecord：删 x-kb 记录、changed 语义、保别的插件', () => {
  const withKb = { version: 1, plugins: [{ id: 'other' }, { id: 'x-kb' }] };
  const r1 = removeKimiRecord(withKb);
  assert.equal(r1.changed, true);
  assert.deepEqual(r1.installed.plugins, [{ id: 'other' }]);
  const noKb = { version: 1, plugins: [{ id: 'other' }] };
  assert.equal(removeKimiRecord(noKb).changed, false, '未注册 → changed=false');
});

test('kimiInstallStep：dev/refresh/常规 三态标题与 flags', () => {
  assert.match(kimiInstallStep({ xkbHome: '/x', kimiHome: '/k' }).title, /常规 · copy→managed/);
  assert.match(kimiInstallStep({ xkbHome: '/x', kimiHome: '/k', refresh: true }).title, /refresh · 重拷 managed/);
  const dev = kimiInstallStep({ xkbHome: '/x', kimiHome: '/k', dev: true });
  assert.equal(dev.kind, 'kimi-install');
  assert.equal(dev.dev, true);
  assert.match(dev.title, /免拷贝/);
});

test('buildPlan：kimi 在场 → 出 kimi-install 步骤；缺席 → note 跳过', () => {
  const present = buildPlan({
    xkbHome: XKB_HOME, targetRepo: '/repo', kimiHome: '/k',
    hosts: [{ host: 'kimi', present: true }],
    topology: { dest: '/repo/.kb-topology.yaml', exists: true },
  });
  assert.ok(present.some((s) => s.kind === 'kimi-install'), '含 kimi-install');
  assert.ok(!present.some((s) => s.cmd?.bin === 'kimi'), 'kimi 非 spawn 命令');
  const absent = buildPlan({
    xkbHome: XKB_HOME, targetRepo: '/repo', kimiHome: '/k',
    hosts: [{ host: 'kimi', present: false }],
    topology: { dest: '/repo/.kb-topology.yaml', exists: true },
  });
  assert.ok(absent.some((s) => s.kind === 'note' && /跳过 kimi/.test(s.title)), 'note 跳过 kimi');
});

// ---- kimi 宿主：dry-run + 真装/真卸端到端（隔离 KIMI_CODE_HOME）----
test('dry-run --host kimi：打印 upsert 计划，零副作用（不写 installed.json）', () => {
  const repo = mkdtempSync(join(tmpdir(), 'kb-kimi-dry-repo-'));
  const kimiHome = mkdtempSync(join(tmpdir(), 'kb-kimi-dry-home-'));
  try {
    spawnSync('git', ['init', '-q'], { cwd: repo });
    const r = spawnSync(process.execPath, [script, repo, '--host', 'kimi', '-n'], {
      encoding: 'utf-8', env: { ...cleanEnv, KIMI_CODE_HOME: kimiHome },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /upsert .*installed\.json/);
    assert.match(r.stdout, /\/reload 或新开会话/);
    assert.equal(existsSync(kimiInstalledPath(kimiHome)), false, 'dry-run 不写注册表');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(kimiHome, { recursive: true, force: true });
  }
});

test('真装 --host kimi：copy→managed + 注册 installed.json；再 --uninstall 删记录、留 managed', () => {
  const repo = mkdtempSync(join(tmpdir(), 'kb-kimi-repo-'));
  const kimiHome = mkdtempSync(join(tmpdir(), 'kb-kimi-home-'));
  try {
    spawnSync('git', ['init', '-q'], { cwd: repo });
    const env = { ...cleanEnv, KIMI_CODE_HOME: kimiHome };
    const install = spawnSync(process.execPath, [script, repo, '--host', 'kimi'], { encoding: 'utf-8', env });
    assert.equal(install.status, 0, install.stderr);

    // 注册表就位、结构正确
    const installed = JSON.parse(readFileSync(kimiInstalledPath(kimiHome), 'utf-8'));
    assert.equal(installed.version, 1);
    const rec = installed.plugins.find((p) => p.id === 'x-kb');
    assert.ok(rec, '含 x-kb 记录');
    assert.equal(rec.enabled, true);
    assert.equal(rec.root, kimiManagedRoot(kimiHome), 'root=managed 拷贝');
    assert.equal(rec.source, 'local-path', 'source 为字符串枚举（Kimi pluginSummarySchema 要求）');
    assert.equal(rec.originalSource, join(XKB_HOME, 'extension'), 'originalSource 记录源路径');
    // managed 拷贝含 manifest 与 adapter
    assert.ok(existsSync(join(kimiManagedRoot(kimiHome), 'kimi.plugin.json')), 'managed 含 manifest');
    assert.ok(existsSync(join(kimiManagedRoot(kimiHome), 'kimi', 'kb-kimi-hook.mjs')), 'managed 含 adapter');
    assert.ok(existsSync(join(kimiManagedRoot(kimiHome), 'core', 'kb-gate.mjs')), 'managed 含共享 core');

    // 卸载：删记录、保留 managed 拷贝
    const un = spawnSync(process.execPath, [script, repo, '--host', 'kimi', '--uninstall'], { encoding: 'utf-8', env });
    assert.equal(un.status, 0, un.stderr);
    const after = JSON.parse(readFileSync(kimiInstalledPath(kimiHome), 'utf-8'));
    assert.equal(after.plugins.some((p) => p.id === 'x-kb'), false, '卸后无 x-kb 记录');
    assert.ok(existsSync(kimiManagedRoot(kimiHome)), 'managed 拷贝保留（与 Kimi 官方一致）');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(kimiHome, { recursive: true, force: true });
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
