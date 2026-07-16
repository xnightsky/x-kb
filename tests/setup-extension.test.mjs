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
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  XKB_HOME,
  applyDisablement,
  applyEnablement,
  bootstrapTopologyContent,
  buildPlan,
  devCommand,
  ensureEnablement,
  hasCommand,
  hostSteps,
  hostUninstallSteps,
  parseArgs,
  parseWorktreeList,
  removeEnablement,
  renderCmd,
  resolveTopologyTarget,
  shouldGuardClaudeProjectInstall,
} from '../bin/setup-extension.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const script = join(kbRoot, 'bin', 'setup-extension.mjs');

// 会话环境可能带 X_KB_DIR（消费方约定）。topology 落盘断言须与之解耦，
// 用清掉 X_KB_DIR 的 env 测「默认落仓根」，另用显式 env 测「X_KB_DIR 被尊重」。
const cleanEnv = { ...process.env };
delete cleanEnv.X_KB_DIR;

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
  assert.equal(resolveTopologyTarget('/repo', '.tmp/.x-kb'), join('/repo/.tmp/.x-kb', '.kb-topology.yaml'));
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
  const cliArgs = steps.filter((s) => s.cmd && /kb-cli\.mjs$/.test(s.cmd.args[0] ?? '')).flatMap((s) => s.cmd.args);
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
  assert.ok(steps[0].cmd.args.includes('/opt/x-kb/extension'));
  assert.ok(steps[0].cmd.args.includes('-l'));
  assert.equal(steps[0].allowFail, true);
});

test('hostUninstallSteps pi scope=user 不带 -l', () => {
  const steps = hostUninstallSteps('pi', '/opt/x-kb', '/work/target', 'user');
  assert.ok(!steps[0].cmd.args.includes('-l'));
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

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
