#!/usr/bin/env node
/**
 * @file flow.test.mjs — kb-cli flow 子命令的确定性测试（经 kb-cli 入口驱动内部 reducer）。
 * @module skills-def/kb/tests/flow
 *
 * 非动态/非 LLM：纯脚本断言。每次调用 `execFileSync` 跑 `node cli/kb-cli.mjs flow ...`，
 * 状态隔离到 `KB_FLOW_DIR/<KB_FLOW_SESSION>/<instance>.json` 临时目录，互不污染。
 * 用法: node tests/flow.test.mjs  （或 pnpm -F @skill/kb run test:flow）
 *
 * @behavior 退出码契约
 *   Given 跑完全部断言；When 任一断言抛错；Then exit 1，全部通过则 exit 0。
 * @behavior 状态隔离
 *   Given KB_FLOW_DIR 指向临时目录；When CLI 读写状态；Then 不触碰 repo-root 真状态文件。
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, rmSync, mkdtempSync, utimesSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordGatePass } from '../cli/domain/kb-flow.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbCli = resolve(__dirname, '..', 'cli', 'kb-cli.mjs');

let pass = 0;
let fail = 0;
/** 记一条断言通过。 @param {string} n - 用例名。 @returns {void} */
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
/** 记一条断言失败（累加 fail，决定非零退出码）。 @param {string} n - 用例名。 @param {Error} e - 捕获的断言错误。 @returns {void} */
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

/** 创建独立临时环境。 @returns {{dir: string, session: string, env: NodeJS.ProcessEnv}} */
const mkEnv = () => {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-'));
  const session = `sess-${Math.random().toString(36).slice(2, 8)}`;
  return { dir, session, env: { ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: session } };
};

/**
 * 跑一次 kb-cli flow。
 * @param {string[]} args - flow 子命令参数。
 * @param {NodeJS.ProcessEnv} env - 环境变量。
 * @param {{expectFail?: boolean}} [opt] - expectFail=true 时断言非零退出并返回 {status,stdout,stderr}。
 * @returns {{stdout: string, stderr: string, status: number}}
 */
const run = (args, env, opt = {}) => {
  try {
    const stdout = execFileSync(process.execPath, [kbCli, 'flow', ...args], {
      encoding: 'utf-8', stdio: 'pipe', env,
    });
    return { stdout, stderr: '', status: 0 };
  } catch (err) {
    if (opt.expectFail) {
      return { stdout: err.stdout?.toString() ?? '', stderr: err.stderr?.toString() ?? '', status: err.status ?? 1 };
    }
    throw new Error(`CLI 非预期失败 (status=${err.status}): ${err.stderr?.toString() || err.message}`);
  }
};

/** 计算状态文件路径。 @returns {string} */
const statePath = (dir, session, name = 'main') => join(dir, session, `${name}.json`);
/** 读状态文件。 */
const readState = (p) => JSON.parse(readFileSync(p, 'utf-8'));

// 1. start 排链播种（默认实例 main，默认输出=干净块，无反向提示包裹）
// Given 三跳链；When start（不带 --print）；Then 状态 <dir>/<session>/main.json 存在、cursor=0、3 节点、首节点 current；
// 输出含 dispatch kb-recall + 续 pump /flow next/，但不含 [kb-flow▸AI] 包裹。
try {
  const { dir, session, env } = mkEnv();
  const { stdout } = run(['start', 'kb-recall:L3,kb-websearch:E2,kb-plan'], env);
  const s = readState(statePath(dir, session));
  assert.equal(s.chain.length, 3, 'chain 应 3 节点');
  assert.equal(s.cursor, 0, 'cursor 应为 0');
  assert.equal(s.chain[0].status, 'current', '首节点应 current');
  assert.equal(s.chain[1].status, 'pending');
  assert.match(stdout, /kb-recall/, '应 dispatch 首跳 kb-recall');
  assert.match(stdout, /flow next/, '应有 self-perpetuating 续 pump 指令');
  assert.doesNotMatch(stdout, /\[kb-flow▸AI\]/, '默认（无 --print）不应有反向提示包裹');
  rmSync(dir, { recursive: true, force: true });
  ok('start 默认=干净块 + dispatch + self-perpetuating（无反向提示）');
} catch (e) { bad('start default', e); }

// 1b. 反向提示仅 --print 触发（instructions-as-data 显式开关）
// Given 同链；When start --print；Then 输出含 [kb-flow▸AI] 包裹 + “原样打印”指令，仍含 dispatch。
try {
  const { dir, session, env } = mkEnv();
  const { stdout } = run(['start', 'kb-recall:L3,kb-websearch:E2,kb-plan', '--print'], env);
  assert.match(stdout, /\[kb-flow▸AI\]/, '--print 应触发反向提示包裹头');
  assert.match(stdout, /原样打印/, '--print 反向提示应指令 AI 原样打印');
  assert.match(stdout, /同一回应/, '--print 应要求同一回应继续执行');
  assert.match(stdout, /不得等待.*确认/, '--print 应禁止打印后等待用户确认');
  assert.match(stdout, /kb-recall/, '仍含 dispatch 首跳');
  rmSync(dir, { recursive: true, force: true });
  ok('--print 显式触发反向提示');
} catch (e) { bad('start --print', e); }

// 2. 单跳拒绝：flow 是给多跳链的，单跳无需 flow
// Given 单节点链；When start；Then 非零退出且不创建默认状态文件。
try {
  const { dir, session, env } = mkEnv();
  const { status } = run(['start', 'kb-recall:L3'], env, { expectFail: true });
  assert.ok(status !== 0, '单跳 start 应非零退出');
  assert.ok(!existsSync(statePath(dir, session)), '单跳不应创建默认状态文件');
  rmSync(dir, { recursive: true, force: true });
  ok('单跳 start 被拒绝且不落状态');
} catch (e) { bad('start single rejected', e); }

// 3. next 推进 + 记 result：上一跳结果记录并作为下一跳的「因」
// Given 已 start 三跳；When next --result "缺外部"；Then cursor=1、节点0 done+result、节点1 current；
// 输出展示 done「缺外部」+ → websearch + 因 + dispatch kb-websearch。
try {
  const { dir, session, env } = mkEnv();
  run(['start', 'kb-recall:L3,kb-websearch:E2,kb-plan'], env);
  const { stdout } = run(['next', '--result', '缺外部'], env);
  const s = readState(statePath(dir, session));
  assert.equal(s.cursor, 1);
  assert.equal(s.chain[0].status, 'done');
  assert.equal(s.chain[0].result, '缺外部', '应记录上一跳 result');
  assert.equal(s.chain[1].status, 'current');
  assert.match(stdout, /缺外部/, '应展示上一跳结果');
  assert.match(stdout, /kb-websearch/, '应 dispatch 下一跳 kb-websearch');
  assert.match(stdout, /flow next/, '非终态应续 pump');
  rmSync(dir, { recursive: true, force: true });
  ok('next 推进游标 + 记 result + dispatch 下一跳');
} catch (e) { bad('next advances', e); }

// 4. next 到末跳：完成并清状态，不再续 pump
// Given 三跳全走完；When 第三个 next；Then 输出含完成标记、状态文件被删。
try {
  const { dir, session, env } = mkEnv();
  run(['start', 'kb-recall:L3,kb-websearch:E2,kb-plan'], env);
  run(['next'], env);
  run(['next'], env);
  const { stdout } = run(['next'], env);
  assert.match(stdout, /完成|结束/, '末跳应标完成/结束');
  assert.ok(!existsSync(statePath(dir, session)), '末跳后应清状态文件');
  rmSync(dir, { recursive: true, force: true });
  ok('末跳完成并清状态');
} catch (e) { bad('next terminal', e); }

// 5. amend 替换余链（动态）：保留已 done，替换 cursor 起的余节点
// Given start 后 next 到 cursor=1；When amend "deepwiki:E2,plan"；Then 节点0 仍 done、节点1 变 deepwiki/current；
// 输出 dispatch kb-ext-deepwiki。
try {
  const { dir, session, env } = mkEnv();
  run(['start', 'kb-recall:L3,kb-websearch:E2,kb-plan'], env);
  run(['next', '--result', '改道'], env);
  const { stdout } = run(['amend', 'kb-ext-deepwiki:E2,kb-plan'], env);
  const s = readState(statePath(dir, session));
  assert.equal(s.chain[0].status, 'done', '已 done 的应保留');
  assert.equal(s.chain[1].node, 'kb-ext-deepwiki', '余链首节点应被替换为 kb-ext-deepwiki');
  assert.equal(s.chain[1].status, 'current');
  assert.match(stdout, /kb-ext-deepwiki/, 'amend 后应 dispatch kb-ext-deepwiki');
  rmSync(dir, { recursive: true, force: true });
  ok('amend 动态替换余链 + 保留已 done');
} catch (e) { bad('amend', e); }

// 6. status 只读重打印：不改状态
// Given 已 start；When status；Then 输出含当前链、cursor 不变。
try {
  const { dir, session, env } = mkEnv();
  run(['start', 'kb-recall:L3,kb-websearch:E2,kb-plan'], env);
  const { stdout } = run(['status'], env);
  const s = readState(statePath(dir, session));
  assert.equal(s.cursor, 0, 'status 不应改 cursor');
  assert.match(stdout, /recall/, 'status 应重打印当前链');
  rmSync(dir, { recursive: true, force: true });
  ok('status 只读重打印不改状态');
} catch (e) { bad('status', e); }

// 7. abort 清状态
// Given 已 start；When abort；Then 状态文件被删、输出含中止。
try {
  const { dir, session, env } = mkEnv();
  run(['start', 'kb-recall:L3,kb-websearch:E2,kb-plan'], env);
  const { stdout } = run(['abort'], env);
  assert.ok(!existsSync(statePath(dir, session)), 'abort 应删状态文件');
  assert.match(stdout, /中止|终止|abort/i, 'abort 应有中止提示');
  rmSync(dir, { recursive: true, force: true });
  ok('abort 清状态');
} catch (e) { bad('abort', e); }

// 8. 无活跃链路时 status 不崩：明说无链路
// Given 无状态文件；When status；Then 输出明说无活跃链路（不抛栈）。
try {
  const { dir, session, env } = mkEnv();
  const { stdout } = run(['status'], env);
  assert.match(stdout, /无活跃链路|无链路|no active/i, '无链路应明说');
  rmSync(dir, { recursive: true, force: true });
  ok('无活跃链路 status 明说不崩');
} catch (e) { bad('status empty', e); }

// 9. 多会话：不同 KB_FLOW_SESSION 各自按 <dir>/<session>/main.json 落盘，互不覆盖
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-multi-'));
  const envOf = (key) => ({ ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: key });
  run(['start', 'kb-recall,kb-plan'], envOf('sessA'));
  run(['start', 'kb-recall,kb-websearch,kb-plan'], envOf('sessB'));
  const a = readState(statePath(dir, 'sessA'));
  const b = readState(statePath(dir, 'sessB'));
  assert.equal(a.chain.length, 2, 'sessA 应独立 2 跳');
  assert.equal(b.chain.length, 3, 'sessB 应独立 3 跳');
  rmSync(dir, { recursive: true, force: true });
  ok('多会话状态隔离（按 <dir>/<session>/main.json 落盘）');
} catch (e) { bad('multi-session isolation', e); }

// 10. 自然淘汰：根层遗留扁平旧文件 + 其他会话目录内超期实例被清理，本会话文件不受影响
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-ttl-'));
  const session = 'fresh';
  const staleFile = join(dir, 'old-session.json');
  writeFileSync(staleFile, '{"chain":[],"cursor":0}');
  const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  utimesSync(staleFile, old, old);
  // 其他会话目录内超期实例
  const otherSession = join(dir, 'other-session');
  mkdirSync(otherSession, { recursive: true });
  const otherInstance = join(otherSession, 'side.json');
  writeFileSync(otherInstance, '{"chain":[{"node":"plan","status":"current"}],"cursor":0}');
  utimesSync(otherInstance, old, old);
  // 本会话正常实例
  const mine = statePath(dir, session);
  run(['start', 'kb-recall,kb-plan'], { ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: session });
  assert.ok(existsSync(mine), '本会话实例应已创建');
  // 再触发一次任意命令以执行 prune
  run(['status'], { ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: session });
  assert.ok(!existsSync(staleFile), '根层超期旧文件应被惰性淘汰');
  assert.ok(!existsSync(otherInstance), '其他会话目录内超期实例应被删');
  assert.ok(existsSync(mine), '本会话文件不受影响');
  rmSync(dir, { recursive: true, force: true });
  ok('TTL 自然淘汰旧状态 + 本会话不受影响');
} catch (e) { bad('ttl eviction', e); }

// 11. list 空态：目录无活跃链路 → 明说无（不崩、exit 0）
try {
  const { dir, session, env } = mkEnv();
  const { stdout } = run(['list'], env);
  assert.match(stdout, /无活跃 KB 链路/, '空目录 list 应明说无活跃链路');
  rmSync(dir, { recursive: true, force: true });
  ok('list 空态明说无活跃链路');
} catch (e) { bad('list empty', e); }

// 12. list 跨会话盘点：报「几条」+ 各自当前节点 + ▸ 标本会话 + session/name 格式
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-list-'));
  const envOf = (key) => ({ ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: key });
  run(['start', 'kb-recall:L3,kb-websearch:E2,kb-plan'], envOf('sA'));
  run(['next', '--result', '缺外部源'], envOf('sA'));
  run(['start', 'kb-ext-deepwiki:E2,kb-plan'], envOf('sB'));
  const { stdout } = run(['list'], envOf('sA'));
  assert.match(stdout, /2 条活跃 KB 链路/, 'list 应报 2 条活跃链路');
  assert.match(stdout, /▸/, 'list 应有本会话 ▸ 标记');
  assert.match(stdout, /sA\/main/, 'list 应显示 sA/main 实例');
  assert.match(stdout, /sB\/main/, 'list 应显示 sB/main 实例');
  assert.match(stdout, /当前节点：kb-websearch/, 'list 应显示 sA 当前停在 kb-websearch');
  assert.match(stdout, /当前节点：kb-ext-deepwiki/, 'list 应显示 sB 当前停在 kb-ext-deepwiki');
  rmSync(dir, { recursive: true, force: true });
  ok('list 跨会话报数 + 当前节点 + ▸ 标本会话');
} catch (e) { bad('list multi', e); }

// 12b. list --mine 只列本会话链路（滤掉他会话噪声）：供 pi /kb-status 精准取本会话态
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-mine-'));
  const envOf = (key) => ({ ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: key });
  run(['start', 'kb-recall:L3,kb-plan'], envOf('mineA'));
  run(['start', 'kb-ext-deepwiki:E2,kb-plan'], envOf('otherB'));
  const { stdout } = run(['list', '--mine'], envOf('mineA'));
  assert.match(stdout, /mineA\/main/, 'list --mine 应含本会话 mineA/main');
  assert.doesNotMatch(stdout, /otherB\/main/, 'list --mine 不应含他会话 otherB/main');
  assert.match(stdout, /1 条活跃/, 'list --mine 只数本会话（1 条）');
  rmSync(dir, { recursive: true, force: true });
  ok('list --mine 只列本会话链路');
} catch (e) { bad('list --mine', e); }

// 12c. list --mine 本会话无链路 → 明说本会话空（不误报/泄露他会话）
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-mine0-'));
  const envOf = (key) => ({ ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: key });
  run(['start', 'kb-recall,kb-plan'], envOf('otherOnly'));
  const { stdout } = run(['list', '--mine'], envOf('meEmpty'));
  assert.match(stdout, /本会话无活跃 KB 链路/, '本会话无链路应明说');
  assert.doesNotMatch(stdout, /otherOnly/, 'list --mine 不应泄露他会话实例');
  rmSync(dir, { recursive: true, force: true });
  ok('list --mine 本会话空态明说');
} catch (e) { bad('list --mine empty', e); }

// 13. flow --chain 实例化 spike（websearch→plan）
try {
  const { dir, session, env } = mkEnv();
  const { stdout } = run(['start', '--chain', 'spike'], env);
  const s = readState(statePath(dir, session));
  assert.equal(s.chain.length, 2);
  assert.equal(s.chain[0].node, 'kb-websearch');
  assert.equal(s.chain[1].node, 'kb-plan');
  assert.match(stdout, /2 跳/);
  assert.match(stdout, /kb-websearch/);
  rmSync(dir, { recursive: true, force: true });
  ok('start --chain spike 实例化 2 跳');
} catch (e) { bad('start --chain', e); }

// 新增 a. 同会话 start --as side 双实例互不干扰
try {
  const { dir, session, env } = mkEnv();
  run(['start', 'kb-recall:L3,kb-websearch:E2,kb-plan'], env); // main
  run(['start', '--as', 'side', 'kb-ext-deepwiki:E2,kb-plan'], env); // side
  const before = readState(statePath(dir, session, 'side'));
  run(['next', '--on', 'main', '--result', 'main 推进'], env);
  const after = readState(statePath(dir, session, 'side'));
  assert.deepEqual(before, after, 'next --on main 不应改动 side 实例');
  rmSync(dir, { recursive: true, force: true });
  ok('同会话双实例互不干扰');
} catch (e) { bad('multi-instance isolation', e); }

// 新增 b. 双实例时 next 缺 --on → 非零退出且 stderr 列出现有实例名
try {
  const { dir, session, env } = mkEnv();
  run(['start', 'kb-recall:L3,kb-websearch:E2,kb-plan'], env); // main
  run(['start', '--as', 'side', 'kb-ext-deepwiki:E2,kb-plan'], env); // side
  const { status, stderr } = run(['next', '--result', 'x'], env, { expectFail: true });
  assert.notEqual(status, 0, '缺 --on 应非零退出');
  assert.match(stderr, /main/, 'stderr 应列出 main');
  assert.match(stderr, /side/, 'stderr 应列出 side');
  rmSync(dir, { recursive: true, force: true });
  ok('双实例 next 缺 --on 报错并列出实例');
} catch (e) { bad('next needs --on', e); }

// 新增 c. main 已存在再 start → 非零退出、stderr 含「已存在」
try {
  const { dir, session, env } = mkEnv();
  run(['start', 'kb-recall:L3,kb-websearch:E2,kb-plan'], env);
  const { status, stderr } = run(['start', 'kb-ext-deepwiki:E2,kb-plan'], env, { expectFail: true });
  assert.notEqual(status, 0, '重复 start main 应非零退出');
  assert.match(stderr, /已存在/, 'stderr 应含「已存在」');
  rmSync(dir, { recursive: true, force: true });
  ok('main 已存在再 start 报错');
} catch (e) { bad('start duplicate main', e); }

// 新增 d. abort --on side 只删 side.json，main.json 仍在
try {
  const { dir, session, env } = mkEnv();
  run(['start', 'kb-recall:L3,kb-websearch:E2,kb-plan'], env); // main
  run(['start', '--as', 'side', 'kb-ext-deepwiki:E2,kb-plan'], env); // side
  const { stdout } = run(['abort', '--on', 'side'], env);
  assert.ok(existsSync(statePath(dir, session)), 'abort --on side 不应删 main.json');
  assert.ok(!existsSync(statePath(dir, session, 'side')), 'abort --on side 应删 side.json');
  assert.match(stdout, /side.*已中止/, 'abort 输出应确认 side 实例');
  rmSync(dir, { recursive: true, force: true });
  ok('abort --on side 只清 side 实例');
} catch (e) { bad('abort single instance', e); }

// 新增 e. 任意 kb-cli 调用后 <dir>/<session>.sync 存在
try {
  const { dir, session, env } = mkEnv();
  run(['status'], env);
  const syncFile = join(dir, `${session}.sync`);
  assert.ok(existsSync(syncFile), 'kb-cli 调用后应写 sync 标记');
  const ts = readFileSync(syncFile, 'utf-8');
  assert.ok(Date.parse(ts) > 0, 'sync 标记应写入合法 ISO 时间');
  rmSync(dir, { recursive: true, force: true });
  ok('任意 kb-cli flow 调用后写 sync 标记');
} catch (e) { bad('sync marker', e); }

// 14. hook gate 通过凭据只写入匹配的当前节点
try {
  const { dir, session, env } = mkEnv();
  run(['start', 'health-check,plan'], env);
  const prevDir = process.env.KB_FLOW_DIR;
  const prevSession = process.env.KB_FLOW_SESSION;
  process.env.KB_FLOW_DIR = dir;
  process.env.KB_FLOW_SESSION = session;
  try {
    assert.equal(recordGatePass('main', 'health-check'), true, '匹配当前节点应写入凭据');
    const state = readState(statePath(dir, session));
    assert.equal(state.chain[0].gatePassed, true);
    assert.equal(state.chain[0].gatePassedNode, 'health-check');
  } finally {
    if (prevDir === undefined) delete process.env.KB_FLOW_DIR; else process.env.KB_FLOW_DIR = prevDir;
    if (prevSession === undefined) delete process.env.KB_FLOW_SESSION; else process.env.KB_FLOW_SESSION = prevSession;
  }
  rmSync(dir, { recursive: true, force: true });
  ok('gate pass 凭据写入匹配的当前节点');
} catch (e) { bad('record gate pass', e); }

// 15. hook gate 凭据拒绝节点不匹配和不存在实例
try {
  const { dir, session, env } = mkEnv();
  run(['start', 'health-check,plan'], env);
  const prevDir = process.env.KB_FLOW_DIR;
  const prevSession = process.env.KB_FLOW_SESSION;
  process.env.KB_FLOW_DIR = dir;
  process.env.KB_FLOW_SESSION = session;
  try {
    assert.equal(recordGatePass('main', 'other-node'), false, '节点不匹配应拒绝');
    assert.equal(recordGatePass('missing', 'health-check'), false, '实例不存在应拒绝');
    const state = readState(statePath(dir, session));
    assert.equal(state.chain[0].gatePassed, undefined, '拒绝时不得改状态');
  } finally {
    if (prevDir === undefined) delete process.env.KB_FLOW_DIR; else process.env.KB_FLOW_DIR = prevDir;
    if (prevSession === undefined) delete process.env.KB_FLOW_SESSION; else process.env.KB_FLOW_SESSION = prevSession;
  }
  rmSync(dir, { recursive: true, force: true });
  ok('gate pass 凭据拒绝不匹配节点与实例');
} catch (e) { bad('reject gate pass', e); }

console.log(`\nflow test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
