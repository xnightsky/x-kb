#!/usr/bin/env node
/**
 * @file skills.test.mjs — kb-cli skills 召回 + 安全写备份确定性测试
 * @module skills-def/kb/tests/skills
 *
 * 用法: node tests/skills.test.mjs  （或 pnpm run test:skills）
 */
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeTopologySafely, isGitTracked } from '../cli/lib/kb-topology-write.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const cli = join(kbRoot, 'cli', 'kb-cli.mjs');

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
const runCli = (args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf-8' });

// ---- skills list ----
test('skills 无参 = list，含 core / topology', () => {
  const r = runCli(['skills']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^core\t/m);
  assert.match(r.stdout, /^topology\t/m);
});

test('skills list 输出 id + 描述', () => {
  const r = runCli(['skills', 'list']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /core\t.+/);
});

test('skills list --json 形态', () => {
  const r = runCli(['skills', 'list', '--json']);
  assert.equal(r.status, 0);
  const arr = JSON.parse(r.stdout);
  assert.ok(Array.isArray(arr));
  const ids = arr.map((x) => x.id);
  assert.ok(ids.includes('core') && ids.includes('topology'));
  for (const x of arr) assert.equal(typeof x.description, 'string');
});

// ---- skills get ----
test('skills get core 吐正文含锚点、不含 frontmatter', () => {
  const r = runCli(['skills', 'get', 'core']);
  assert.equal(r.status, 0);
  assert.ok(r.stdout.length > 100);
  assert.match(r.stdout, /动词全集/);
  assert.doesNotMatch(r.stdout, /^name:\s*core/m); // frontmatter 已剥离
});

test('skills get core 不注入 dev 相对路径 node cli/kb-cli.mjs（消费方照抄会 Cannot find module）', () => {
  const r = runCli(['skills', 'get', 'core']);
  assert.equal(r.status, 0);
  // bootstrap 注入的是同一份 core：消费方 cwd 下没有 cli/kb-cli.mjs，给了它就会被逐字照抄并报错
  assert.doesNotMatch(r.stdout, /node cli\/kb-cli\.mjs/);
  assert.match(r.stdout, /x-kb <动词>/); // 只披露全局 binary 形式
});

test('skills get core 披露执行连续性与场景消费闭环', () => {
  const r = runCli(['skills', 'get', 'core']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /inline\s*\|\s*tracked\s*\|\s*resumable/);
  assert.match(r.stdout, /Task\/todo.*不是.*权威/);
  assert.match(r.stdout, /命中场景.*不等于.*消费/);
  assert.match(r.stdout, /唯一的 `next_action`/);
  assert.match(r.stdout, /flow_start.*原样运行.*command/s);
  assert.match(r.stdout, /run_node.*不得绕过.*run-node/s);
  assert.match(r.stdout, /flow next --on <name> --result/);
  assert.match(r.stdout, /不得重新扫描 `chains --json`.*猜 chain id/s);
  assert.match(r.stdout, /consume_nodes/); // 批量披露类型
  assert.match(r.stdout, /消费.*nodes\[\].*全部节点/s); // hook-free 多跳批量、必全消费（不锁 inline）
  assert.match(r.stdout, /不得只挑子集/); // 必消费全部披露节点（堵回丢节点）
  assert.match(r.stdout, /script\/gate\/branches.*才走 flow/s); // 仅含 hook 才 flow
  assert.match(r.stdout, /payload.*resolved_path/s);
  assert.match(r.stdout, /dispatch.*run-node <id>/s);
});

test('x-kb 入口 skill 把注入菜单作为 core 召回触发信号', () => {
  const entry = readFileSync(join(kbRoot, 'skills-def', 'cli', 'x-kb', 'SKILLS.md'), 'utf-8');
  assert.match(entry, /kind=["']menu/);
  assert.match(entry, /菜单.*强制启动规则.*skills get core.*任务相关仓库读取/s);
});

test('skills get topology 含备份规则与 X_KB_DIR', () => {
  const r = runCli(['skills', 'get', 'topology']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /备份/);
  assert.match(r.stdout, /X_KB_DIR/);
});

test('skills get --json 形态', () => {
  const r = runCli(['skills', 'get', 'core', '--json']);
  assert.equal(r.status, 0);
  const obj = JSON.parse(r.stdout);
  assert.equal(obj.id, 'core');
  assert.ok(obj.body.length > 100);
});

test('skills get 未命中 → exit 1 + 可用主题', () => {
  const r = runCli(['skills', 'get', '不存在xyz']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /未找到主题/);
  assert.match(r.stderr, /core/);
});

test('skills get 未命中 --json → ok:false + available_ids', () => {
  const r = runCli(['skills', 'get', 'nope', '--json']);
  assert.equal(r.status, 1);
  const obj = JSON.parse(r.stdout);
  assert.equal(obj.ok, false);
  assert.ok(obj.available_ids.includes('core'));
});

// ---- writeTopologySafely 两分支 ----
const gitInit = (dir) => {
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 't@t.dev'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'tester'], { cwd: dir });
};

test('安全写：非 git 托管 → 覆盖前快照 .bak，内容 == 旧', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-safewrite-'));
  try {
    gitInit(dir);
    const f = join(dir, '.kb-topology.yaml');
    writeFileSync(f, 'OLD\n', 'utf-8'); // 未 git add → 未跟踪
    assert.equal(isGitTracked(f), false);
    const bak = writeTopologySafely(f, 'NEW\n');
    assert.ok(bak, '非托管应返回备份路径');
    assert.equal(readFileSync(f, 'utf-8'), 'NEW\n');
    assert.equal(readFileSync(bak, 'utf-8'), 'OLD\n');
    assert.equal(readdirSync(dir).filter((n) => n.includes('.bak-')).length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('安全写：已 git 托管 → 不备份，直接写', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-safewrite-'));
  try {
    gitInit(dir);
    const f = join(dir, '.kb-topology.yaml');
    writeFileSync(f, 'OLD\n', 'utf-8');
    execFileSync('git', ['add', '.kb-topology.yaml'], { cwd: dir });
    execFileSync('git', ['commit', '-qm', 'init'], { cwd: dir });
    assert.equal(isGitTracked(f), true);
    const bak = writeTopologySafely(f, 'NEW\n');
    assert.equal(bak, null, '托管不应备份');
    assert.equal(readFileSync(f, 'utf-8'), 'NEW\n');
    assert.equal(readdirSync(dir).filter((n) => n.includes('.bak-')).length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('安全写：新文件（无旧）→ 不备份', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-safewrite-'));
  try {
    gitInit(dir);
    const f = join(dir, '.kb-topology.yaml');
    const bak = writeTopologySafely(f, 'FRESH\n');
    assert.equal(bak, null);
    assert.equal(readFileSync(f, 'utf-8'), 'FRESH\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
