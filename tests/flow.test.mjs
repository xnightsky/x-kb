#!/usr/bin/env node
/**
 * @file flow.test.mjs — kb-flow.mjs 链路状态机的确定性测试（reducer over 状态文件）。
 * @module skills-def/kb/tests/flow.test
 *
 * 非动态/非 LLM：纯脚本断言。状态文件经 KB_FLOW_STATE 环境变量隔离到临时路径，互不污染。
 * 用法: node tests/flow.test.mjs  （或 pnpm -F @skill/kb run test:flow）
 *
 * @behavior 退出码契约
 *   Given 跑完全部断言；When 任一断言抛错；Then exit 1，全部通过则 exit 0。
 * @behavior 状态隔离
 *   Given KB_FLOW_STATE 指向临时文件；When CLI 读写状态；Then 不触碰 repo-root 真状态文件。
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, rmSync, mkdtempSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const flowCli = resolve(__dirname, '..', 'helper', 'kb-flow.mjs');
const stateFile = join(mkdtempSync(join(tmpdir(), 'kbflow-')), 'state.json');

let pass = 0;
let fail = 0;
/** 记一条断言通过。 @param {string} n - 用例名。 @returns {void} */
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
/** 记一条断言失败（累加 fail，决定非零退出码）。 @param {string} n - 用例名。 @param {Error} e - 捕获的断言错误。 @returns {void} */
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

/** 清掉临时状态文件，保证每个场景从干净态开始。 @returns {void} */
const reset = () => { if (existsSync(stateFile)) rmSync(stateFile); };
/**
 * 跑一次 kb-flow CLI。
 * @param {string[]} args - CLI 参数。
 * @param {{expectFail?: boolean}} [opt] - expectFail=true 时断言非零退出并返回 {status,stdout}。
 * @returns {{stdout: string, status: number}}
 */
const run = (args, opt = {}) => {
  try {
    const stdout = execFileSync(process.execPath, [flowCli, ...args], {
      encoding: 'utf-8', stdio: 'pipe', env: { ...process.env, KB_FLOW_STATE: stateFile },
    });
    return { stdout, status: 0 };
  } catch (err) {
    if (opt.expectFail) return { stdout: err.stdout?.toString() ?? '', status: err.status ?? 1 };
    throw new Error(`CLI 非预期失败 (status=${err.status}): ${err.stderr?.toString() || err.message}`);
  }
};
/** 读当前状态文件为对象。 @returns {{chain: any[], cursor: number}} */
const readState = () => JSON.parse(readFileSync(stateFile, 'utf-8'));

// 1. start 排链播种（默认输出=干净块，无反向提示包裹）
// Given 三跳链；When start（不带 --print）；Then 状态 cursor=0、3 节点、首节点 current；输出含 dispatch kb-recall + 续 pump，但不含 [kb-flow▸AI] 包裹。
try {
  reset();
  const { stdout } = run(['start', 'recall:L3,websearch:E2,plan']);
  const s = readState();
  assert.equal(s.chain.length, 3, 'chain 应 3 节点');
  assert.equal(s.cursor, 0, 'cursor 应为 0');
  assert.equal(s.chain[0].status, 'current', '首节点应 current');
  assert.equal(s.chain[1].status, 'pending');
  assert.match(stdout, /kb-recall/, '应 dispatch 首跳 kb-recall');
  assert.match(stdout, /kb-flow.*next/s, '应有 self-perpetuating 续 pump 指令');
  assert.doesNotMatch(stdout, /\[kb-flow▸AI\]/, '默认（无 --print）不应有反向提示包裹');
  ok('start 默认=干净块 + dispatch + self-perpetuating（无反向提示）');
} catch (e) { bad('start default', e); }

// 1b. 反向提示仅 --print 触发（instructions-as-data 显式开关）
// Given 同链；When start --print；Then 输出含 [kb-flow▸AI] 包裹 + “原样打印”指令，仍含 dispatch。
try {
  reset();
  const { stdout } = run(['start', 'recall:L3,websearch:E2,plan', '--print']);
  assert.match(stdout, /\[kb-flow▸AI\]/, '--print 应触发反向提示包裹头');
  assert.match(stdout, /原样打印/, '--print 反向提示应指令 AI 原样打印');
  assert.match(stdout, /kb-recall/, '仍含 dispatch 首跳');
  ok('--print 显式触发反向提示');
} catch (e) { bad('start --print', e); }

// 2. 单跳拒绝：flow 是给多跳链的，单跳无需 flow
// Given 单节点链；When start；Then 非零退出且不创建状态文件。
try {
  reset();
  const { status } = run(['start', 'recall:L3'], { expectFail: true });
  assert.ok(status !== 0, '单跳 start 应非零退出');
  assert.ok(!existsSync(stateFile), '单跳不应创建状态文件');
  ok('单跳 start 被拒绝且不落状态');
} catch (e) { bad('start single rejected', e); }

// 3. next 推进 + 记 result：上一跳结果记录并作为下一跳的「因」
// Given 已 start 三跳；When next --result "缺外部"；Then cursor=1、节点0 done+result、节点1 current；输出展示 done「缺外部」+ → websearch + 因 + dispatch kb-websearch。
try {
  reset();
  run(['start', 'recall:L3,websearch:E2,plan']);
  const { stdout } = run(['next', '--result', '缺外部']);
  const s = readState();
  assert.equal(s.cursor, 1);
  assert.equal(s.chain[0].status, 'done');
  assert.equal(s.chain[0].result, '缺外部', '应记录上一跳 result');
  assert.equal(s.chain[1].status, 'current');
  assert.match(stdout, /缺外部/, '应展示上一跳结果');
  assert.match(stdout, /kb-websearch/, '应 dispatch 下一跳 kb-websearch');
  assert.match(stdout, /kb-flow.*next/s, '非终态应续 pump');
  ok('next 推进游标 + 记 result + dispatch 下一跳');
} catch (e) { bad('next advances', e); }

// 4. next 到末跳：完成并清状态，不再续 pump
// Given 三跳全走完；When 第三个 next；Then 输出含完成标记、状态文件被删。
try {
  reset();
  run(['start', 'recall:L3,websearch:E2,plan']);
  run(['next']);
  run(['next']);
  const { stdout } = run(['next']);
  assert.match(stdout, /完成|结束/, '末跳应标完成/结束');
  assert.ok(!existsSync(stateFile), '末跳后应清状态文件');
  ok('末跳完成并清状态');
} catch (e) { bad('next terminal', e); }

// 5. amend 替换余链（动态）：保留已 done，替换 cursor 起的余节点
// Given start 后 next 到 cursor=1；When amend "deepwiki:E2,plan"；Then 节点0 仍 done、节点1 变 deepwiki/current；输出 dispatch kb-ext-deepwiki。
try {
  reset();
  run(['start', 'recall:L3,websearch:E2,plan']);
  run(['next', '--result', '改道']);
  const { stdout } = run(['amend', 'deepwiki:E2,plan']);
  const s = readState();
  assert.equal(s.chain[0].status, 'done', '已 done 的应保留');
  assert.equal(s.chain[1].node, 'deepwiki', '余链首节点应被替换为 deepwiki');
  assert.equal(s.chain[1].status, 'current');
  assert.match(stdout, /kb-ext-deepwiki/, 'amend 后应 dispatch kb-ext-deepwiki');
  ok('amend 动态替换余链 + 保留已 done');
} catch (e) { bad('amend', e); }

// 6. status 只读重打印：不改状态
// Given 已 start；When status；Then 输出含当前链、cursor 不变。
try {
  reset();
  run(['start', 'recall:L3,websearch:E2,plan']);
  const { stdout } = run(['status']);
  const s = readState();
  assert.equal(s.cursor, 0, 'status 不应改 cursor');
  assert.match(stdout, /recall/, 'status 应重打印当前链');
  ok('status 只读重打印不改状态');
} catch (e) { bad('status', e); }

// 7. abort 清状态
// Given 已 start；When abort；Then 状态文件被删、输出含中止。
try {
  reset();
  run(['start', 'recall:L3,websearch:E2,plan']);
  const { stdout } = run(['abort']);
  assert.ok(!existsSync(stateFile), 'abort 应删状态文件');
  assert.match(stdout, /中止|终止|abort/i, 'abort 应有中止提示');
  ok('abort 清状态');
} catch (e) { bad('abort', e); }

// 8. 无活跃链路时 next/status 不崩：明说无链路
// Given 无状态文件；When status；Then 输出明说无活跃链路（不抛栈）。
try {
  reset();
  const { stdout } = run(['status']);
  assert.match(stdout, /无活跃链路|无链路|no active/i, '无链路应明说');
  ok('无活跃链路 status 明说不崩');
} catch (e) { bad('status empty', e); }

// 9. 多状态：不同会话键各自独立落盘（KB_FLOW_DIR 基目录 + 会话键决定落点，不进 repo）
// Given 同基目录、两个会话键；When 各 start 不同长度的链；Then <dir>/<key>.json 各自独立、互不覆盖。
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-multi-'));
  const envOf = (key) => ({ ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: key, KB_FLOW_STATE: '' });
  execFileSync(process.execPath, [flowCli, 'start', 'recall,plan'], { encoding: 'utf-8', stdio: 'pipe', env: envOf('sessA') });
  execFileSync(process.execPath, [flowCli, 'start', 'recall,websearch,plan'], { encoding: 'utf-8', stdio: 'pipe', env: envOf('sessB') });
  const a = JSON.parse(readFileSync(join(dir, 'sessA.json'), 'utf-8'));
  const b = JSON.parse(readFileSync(join(dir, 'sessB.json'), 'utf-8'));
  assert.equal(a.chain.length, 2, 'sessA 应独立 2 跳');
  assert.equal(b.chain.length, 3, 'sessB 应独立 3 跳');
  rmSync(dir, { recursive: true, force: true });
  ok('多会话状态隔离（multi-state，按会话键落 temp）');
} catch (e) { bad('multi-state isolation', e); }

// 10. 自然淘汰：超 TTL 未改动的旧会话状态被惰性清理
// Given state 目录有个 30 天前的旧会话文件；When 跑任意命令；Then 旧文件被 prune，当前会话文件不受影响。
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-ttl-'));
  const stale = join(dir, 'old-session.json');
  writeFileSync(stale, '{"chain":[],"cursor":0}');
  const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  utimesSync(stale, old, old);
  execFileSync(process.execPath, [flowCli, 'status'], {
    encoding: 'utf-8', stdio: 'pipe', env: { ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: 'fresh', KB_FLOW_STATE: '' },
  });
  assert.ok(!existsSync(stale), '超 TTL 的旧会话状态应被惰性淘汰');
  rmSync(dir, { recursive: true, force: true });
  ok('TTL 自然淘汰旧会话状态');
} catch (e) { bad('ttl eviction', e); }

// 11. list 空态：目录无活跃链路 → 明说无（不崩、exit 0）
// Given 空 state 目录；When list；Then 输出明说「无活跃 KB 链路」。
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-list-empty-'));
  const stdout = execFileSync(process.execPath, [flowCli, 'list'], {
    encoding: 'utf-8', stdio: 'pipe', env: { ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: 'x', KB_FLOW_STATE: '' },
  });
  assert.match(stdout, /无活跃 KB 链路/, '空目录 list 应明说无活跃链路');
  rmSync(dir, { recursive: true, force: true });
  ok('list 空态明说无活跃链路');
} catch (e) { bad('list empty', e); }

// 12. list 跨会话盘点：报「几条」+ 各自当前节点 + ▸ 标本会话
// Given 同基目录两条活跃链（sA 走到 websearch、sB 停在 deepwiki）；When 以 sA 身份 list；Then 报 2 条、含 ▸、各链当前节点正确。
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-list-'));
  const envOf = (key) => ({ ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: key, KB_FLOW_STATE: '' });
  execFileSync(process.execPath, [flowCli, 'start', 'recall:L3,websearch:E2,plan'], { encoding: 'utf-8', stdio: 'pipe', env: envOf('sA') });
  execFileSync(process.execPath, [flowCli, 'next', '--result', '缺外部源'], { encoding: 'utf-8', stdio: 'pipe', env: envOf('sA') });
  execFileSync(process.execPath, [flowCli, 'start', 'deepwiki:E2,plan'], { encoding: 'utf-8', stdio: 'pipe', env: envOf('sB') });
  const stdout = execFileSync(process.execPath, [flowCli, 'list'], { encoding: 'utf-8', stdio: 'pipe', env: envOf('sA') });
  assert.match(stdout, /2 条活跃 KB 链路/, 'list 应报 2 条活跃链路');
  assert.match(stdout, /▸/, 'list 应有本会话 ▸ 标记');
  assert.match(stdout, /当前节点：kb-websearch/, 'list 应显示 sA 当前停在 kb-websearch');
  assert.match(stdout, /当前节点：kb-ext-deepwiki/, 'list 应显示 sB 当前停在 kb-ext-deepwiki');
  rmSync(dir, { recursive: true, force: true });
  ok('list 跨会话报数 + 当前节点 + ▸ 标本会话');
} catch (e) { bad('list multi', e); }

// 13. flow --chain 实例化 spike（websearch→plan）
try {
  reset();
  const { stdout } = run(['start', '--chain', 'spike']);
  const s = readState();
  assert.equal(s.chain.length, 2);
  assert.equal(s.chain[0].node, 'websearch');
  assert.equal(s.chain[1].node, 'plan');
  assert.match(stdout, /2 跳/);
  ok('start --chain spike 实例化 2 跳');
} catch (e) { bad('start --chain', e); }

console.log(`\nflow test: ${pass} ok, ${fail} failed`);
rmSync(dirname(stateFile), { recursive: true, force: true });
process.exit(fail > 0 ? 1 : 0);
