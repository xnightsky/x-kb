#!/usr/bin/env node
/**
 * @file setup-skills.test.mjs — bin/setup-skills 纯逻辑 + dry-run/真拷贝 确定性测试
 * @module x-kb/tests/setup-skills
 *
 * 用法: node tests/setup-skills.test.mjs  （或 pnpm run test:setup-skills）
 *
 * 纯函数断言 agent 注册表 / 落盘解析 / argv；真拷贝隔离到 temp（project 装 temp 仓、
 * global 用 HOME 重定向），断言 SKILLS.md→SKILL.md、覆盖、零 HOME 污染。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  agentRegistry,
  buildPlan,
  discoverSkills,
  parseArgs,
  resolveAgentDest,
} from '../bin/setup-skills.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const script = join(kbRoot, 'bin', 'setup-skills.mjs');
const srcDir = join(kbRoot, 'skills-def', 'cli');

// CLAUDE_CONFIG_DIR 会改写 claude-code 全局根，测试须与会话环境解耦。
const cleanEnv = { ...process.env };
delete cleanEnv.CLAUDE_CONFIG_DIR;

let pass = 0;
let fail = 0;
const test = (n, fn) => {
  try { fn(); pass++; console.log(`OK   ${n}`); }
  catch (e) { fail++; console.log(`FAIL ${n}: ${e.message}`); }
};

// ---- agentRegistry / resolveAgentDest ----
test('注册表只收 agents / claude-code / pi', () => {
  assert.deepEqual(Object.keys(agentRegistry('/home/u')).sort(), ['agents', 'claude-code', 'pi']);
});

test('resolveAgentDest global：各 agent 的全局根', () => {
  assert.equal(resolveAgentDest('claude-code', 'global', '/x', '/home/u'), join('/home/u/.claude', 'skills'));
  assert.equal(resolveAgentDest('agents', 'global', '/x', '/home/u'), join('/home/u', '.agents', 'skills'));
  assert.equal(resolveAgentDest('pi', 'global', '/x', '/home/u'), join('/home/u', '.pi', 'agent', 'skills'));
});

test('resolveAgentDest project：落到 <目标仓>/<agent 项目根>', () => {
  assert.equal(resolveAgentDest('claude-code', 'project', '/repo', '/home/u'), join('/repo', '.claude/skills'));
  assert.equal(resolveAgentDest('agents', 'project', '/repo', '/home/u'), join('/repo', '.agents/skills'));
  assert.equal(resolveAgentDest('pi', 'project', '/repo', '/home/u'), join('/repo', '.pi/skills'));
});

test('resolveAgentDest 未知 agent → 抛错', () => {
  assert.throws(() => resolveAgentDest('cursor', 'global', '/x', '/home/u'), /未知 agent/);
});

// ---- discoverSkills ----
test('discoverSkills 真源 → 含 x-kb 入口 skill', () => {
  const skills = discoverSkills(srcDir);
  assert.ok(skills.includes('x-kb'), `应发现 x-kb，得到 ${skills.join(',')}`);
});

// ---- buildPlan：agent × skill 笛卡尔 ----
test('buildPlan：2 agent × 1 skill = 2 步，dest 正确', () => {
  const steps = buildPlan({ agents: ['agents', 'claude-code'], skills: ['x-kb'], scope: 'global', targetRepo: '/repo', srcDir: '/src', home: '/home/u' });
  assert.equal(steps.length, 2);
  assert.equal(steps[0].dest, join('/home/u', '.agents', 'skills', 'x-kb'));
  assert.equal(steps[1].dest, join('/home/u/.claude', 'skills', 'x-kb'));
  assert.equal(steps[0].src, join('/src', 'x-kb'));
});

// ---- parseArgs ----
test('parseArgs 无 scope → 强制报错（不给默认，逼显式决策）', () => {
  assert.match(parseArgs([]).error, /scope/);
  assert.match(parseArgs(['-a', 'pi']).error, /scope/);
});

test('parseArgs -p → project；-p <path> → target；agents 仍走默认', () => {
  assert.equal(parseArgs(['-p']).scope, 'project');
  const o = parseArgs(['-p', '../repo']);
  assert.equal(o.scope, 'project');
  assert.equal(o.target, '../repo');
  assert.deepEqual(o.agents, ['agents', 'claude-code']);
});

test('parseArgs 有 target 但无 scope → 仍报错（scope 必选）', () => {
  assert.match(parseArgs(['../repo']).error, /scope/);
});

test('parseArgs -g + target → error；-g -p → error', () => {
  assert.match(parseArgs(['-g', '../repo']).error, /不接受目标仓/);
  assert.match(parseArgs(['-g', '-p']).error, /互斥/);
});

test('parseArgs -a 多选：空格贪婪 + 逗号 + 去重', () => {
  assert.deepEqual(parseArgs(['-g', '-a', 'claude-code', 'pi']).agents, ['claude-code', 'pi']);
  assert.deepEqual(parseArgs(['-g', '-a', 'agents,claude-code']).agents, ['agents', 'claude-code']);
  assert.deepEqual(parseArgs(['-g', '-a', 'pi', 'pi']).agents, ['pi']);
});

test("parseArgs -a '*' → 全部 curated", () => {
  assert.deepEqual(parseArgs(['-g', '-a', '*']).agents.sort(), ['agents', 'claude-code', 'pi']);
});

test('parseArgs 未知 agent → error', () => {
  assert.match(parseArgs(['-g', '-a', 'cursor']).error, /未知 agent/);
});

test('parseArgs 短/长参等价（--global/--project/--agent/--dry-run）', () => {
  assert.equal(parseArgs(['--global']).scope, 'global');
  assert.equal(parseArgs(['--project']).scope, 'project');
  assert.deepEqual(parseArgs(['-g', '--agent', 'pi']).agents, ['pi']);
  assert.equal(parseArgs(['-g', '--dry-run']).dryRun, true);
});

// ---- 真拷贝：project 装 temp 仓 ----
test('project 真装：<temp>/.claude/skills/x-kb/SKILL.md 存在且无 SKILLS.md', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-skills-proj-'));
  try {
    const r = spawnSync(process.execPath, [script, '-p', dir, '-a', 'claude-code'], { encoding: 'utf-8', env: cleanEnv });
    assert.equal(r.status, 0, r.stderr);
    const skill = join(dir, '.claude', 'skills', 'x-kb');
    assert.ok(existsSync(join(skill, 'SKILL.md')), '产物应为 SKILL.md');
    assert.equal(existsSync(join(skill, 'SKILLS.md')), false, '不应残留 SKILLS.md');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- 真拷贝：global 用 HOME 重定向，验证零真实 HOME 污染 ----
test('global 真装（HOME 重定向）：<HOME>/.agents/skills/x-kb/SKILL.md', () => {
  const home = mkdtempSync(join(tmpdir(), 'kb-skills-home-'));
  try {
    // ★家目录重定向必须同时改 USERPROFILE：Node 的 os.homedir() 在 win32 读 USERPROFILE、**不认 HOME**，
    //   只设 HOME 时重定向在 Windows 上静默失效 —— 断言查空的临时目录而红，且安装器会真写进**真实家目录**，
    //   与本例「验证零真实 HOME 污染」的立意正好相反。两个都设，POSIX 用 HOME、win32 用 USERPROFILE。
    const r = spawnSync(process.execPath, [script, '-g', '-a', 'agents'], { encoding: 'utf-8', env: { ...cleanEnv, HOME: home, USERPROFILE: home } });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(existsSync(join(home, '.agents', 'skills', 'x-kb', 'SKILL.md')), '应装到重定向 HOME 的 .agents/skills');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// ---- dry-run：零副作用 ----
test('dry-run：打印计划、不写盘', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-skills-dry-'));
  try {
    const r = spawnSync(process.execPath, [script, '-p', dir, '-a', 'claude-code', '--dry-run'], { encoding: 'utf-8', env: cleanEnv });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /dry-run/);
    assert.match(r.stdout, /x-kb/);
    assert.equal(readdirSync(dir).length, 0, '零副作用');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--help → exit 0，打印用法与默认 agent', () => {
  const r = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf-8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /用法:/);
  assert.match(r.stdout, /agents claude-code/);
});

test('无 scope 直呼 → 退出码 2 + 提示 scope（不给默认，逼决策）', () => {
  const r = spawnSync(process.execPath, [script, '-a', 'claude-code'], { encoding: 'utf-8', env: cleanEnv });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /scope/);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
