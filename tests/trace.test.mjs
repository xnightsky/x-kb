#!/usr/bin/env node
/**
 * @file trace.test.mjs — 召回 trace（cli/lib/kb-trace.mjs）纯函数 + 落盘确定性测试
 * @module tests/trace
 *
 * 用法: node tests/trace.test.mjs  （或 pnpm run test:trace）
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { traceRecall, resolveTracePath, localIsoWithOffset, TRACE_FILENAME } from '../cli/lib/kb-trace.mjs';
import { topologyPath } from '../cli/lib/kb-topology.mjs';
import { findRepoRoot } from '../cli/lib/kb-paths.mjs';

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

/** 读一个 JSONL 文件的所有行为对象数组。 */
const readLines = (f) => readFileSync(f, 'utf-8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));

/** 在临时清空的 env 下跑 fn，跑完恢复（隔离 X_KB_SOURCE/X_KB_EVENT 归因）。 */
function withEnv(overrides, fn) {
  const saved = {};
  for (const k of Object.keys(overrides)) { saved[k] = process.env[k]; if (overrides[k] === undefined) delete process.env[k]; else process.env[k] = overrides[k]; }
  try { return fn(); }
  finally { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
}

// 1. 默认关：trace.enable 缺省 / false → traceRecall no-op，绝不建文件
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbtrace-off-'));
  const file = join(dir, 't.jsonl');
  traceRecall({ cli: {} }, { verb: 'scenarios', count: 1 });                        // 无 trace 段
  traceRecall({ cli: { trace: { enable: false, path: file } } }, { verb: 'scenarios' }); // 显式 false
  traceRecall(null, { verb: 'scenarios' });                                          // null 拓扑
  assert.equal(existsSync(file), false, '关闭态不应写任何文件');
  rmSync(dir, { recursive: true, force: true });
  ok('trace 默认关：enable 缺省/false/null 拓扑均 no-op');
} catch (e) { bad('trace disabled no-op', e); }

// 2. 开启 → 追加一行 JSONL，含 ts/source/event/verb 等字段；缺 env 时 source=manual
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbtrace-on-'));
  const file = join(dir, 't.jsonl');
  const topo = { cli: { trace: { enable: true, path: file } } };
  withEnv({ X_KB_SOURCE: undefined, X_KB_EVENT: undefined }, () => {
    traceRecall(topo, { verb: 'scenarios', count: 3, ids: ['a', 'b', 'c'] });
  });
  const lines = readLines(file);
  assert.equal(lines.length, 1, '应恰好一行');
  const rec = lines[0];
  assert.equal(rec.source, 'manual', '缺 X_KB_SOURCE → manual（主动）');
  assert.equal(rec.host, null, '缺 X_KB_HOST → null');
  assert.equal(rec.event, null, '缺 X_KB_EVENT → null');
  assert.equal(rec.repo, findRepoRoot(process.cwd()), 'repo 记仓根而非 cwd');
  assert.equal(rec.verb, 'scenarios');
  assert.equal(rec.count, 3);
  assert.deepEqual(rec.ids, ['a', 'b', 'c']);
  assert.ok(typeof rec.ts === 'string' && rec.ts.includes('T'), 'ts 应为 ISO 字符串');
  assert.match(rec.ts, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$/, 'ts 应为本地时间 + offset（如 2026-08-07T14:02:40.441+08:00）');
  rmSync(dir, { recursive: true, force: true });
  ok('trace 开启：追加一行、缺 env → source=manual');
} catch (e) { bad('trace enabled manual', e); }

// 3. 归因：X_KB_SOURCE=hook / X_KB_EVENT=... → source/event 落 hook 归因；多次 append 累加
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbtrace-hook-'));
  const file = join(dir, 't.jsonl');
  const topo = { cli: { trace: { enable: true, path: file } } };
  withEnv({ X_KB_SOURCE: 'hook', X_KB_HOST: 'claude', X_KB_EVENT: 'UserPromptSubmit' }, () => {
    traceRecall(topo, { verb: 'scenarios', count: 0 });
    traceRecall(topo, { verb: 'attention', mode: 'gate' });
  });
  const lines = readLines(file);
  assert.equal(lines.length, 2, 'append 累加两行');
  assert.equal(lines[0].source, 'hook');
  assert.equal(lines[0].host, 'claude');
  assert.equal(lines[0].event, 'UserPromptSubmit');
  assert.equal(lines[1].verb, 'attention');
  assert.equal(lines[1].mode, 'gate');
  rmSync(dir, { recursive: true, force: true });
  ok('trace 归因：X_KB_SOURCE/X_KB_EVENT → hook 被动归因，多次 append 累加');
} catch (e) { bad('trace hook attribution', e); }

// 4. resolveTracePath：配置 path 原样返回；缺省 = 运行时拓扑文件同目录/recall-trace.jsonl
try {
  assert.equal(resolveTracePath({ cli: { trace: { path: '/x/y.jsonl' } } }), '/x/y.jsonl', '配置 path 原样');
  assert.equal(resolveTracePath({ cli: { trace: { path: '  ' } } }), resolve(dirname(topologyPath), TRACE_FILENAME), '空白 path 退回缺省');
  assert.equal(resolveTracePath({ cli: {} }), resolve(dirname(topologyPath), TRACE_FILENAME), '缺省贴拓扑文件同目录');
  assert.equal(resolveTracePath(null), resolve(dirname(topologyPath), TRACE_FILENAME), 'null 拓扑退回缺省');
  ok('resolveTracePath：配置优先，缺省贴运行时拓扑文件同目录');
} catch (e) { bad('resolveTracePath', e); }

// 5. best-effort：落盘失败（path 指向一个目录 → EISDIR）绝不抛，不影响主流程
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbtrace-err-'));
  // path 指向已存在的目录本身 → appendFileSync EISDIR，应被 traceRecall 吞掉
  assert.doesNotThrow(() => traceRecall({ cli: { trace: { enable: true, path: dir } } }, { verb: 'scenarios' }));
  rmSync(dir, { recursive: true, force: true });
  ok('trace 落盘失败（EISDIR）best-effort 吞错、绝不抛');
} catch (e) { bad('trace best-effort no throw', e); }

// N. policyVersion：记录体盖上 cli.hook.injection.policyVersion；缺则 null
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbtrace-pv-'));
  const file = join(dir, 't.jsonl');
  const topoWithPv = { cli: { trace: { enable: true, path: file }, hook: { injection: { policyVersion: '2026-07-20.a' } } } };
  traceRecall(topoWithPv, { verb: 'scenarios', count: 1 });
  const topoNoPv = { cli: { trace: { enable: true, path: file } } };
  traceRecall(topoNoPv, { verb: 'scenarios', count: 2 });
  const lines = readLines(file);
  assert.equal(lines[0].policyVersion, '2026-07-20.a', '有块 → 盖 policyVersion');
  assert.equal(lines[1].policyVersion, null, '无块 → null');
  rmSync(dir, { recursive: true, force: true });
  ok('trace 盖 policyVersion（有块盖值、无块 null）');
} catch (e) { bad('trace policyVersion', e); }

// N+1. localIsoWithOffset：本地时分秒 + 本机 offset（确定性，跟随运行环境时区）
try {
  const d = new Date(2026, 7, 7, 14, 2, 40, 441);        // 本地时间 2026-08-07 14:02:40.441
  const s = localIsoWithOffset(d);
  const pad = (n) => String(n).padStart(2, '0');
  const offMin = -d.getTimezoneOffset();
  const expect = `2026-08-07T14:02:40.441${offMin >= 0 ? '+' : '-'}${pad(Math.floor(Math.abs(offMin) / 60))}:${pad(Math.abs(offMin) % 60)}`;
  assert.equal(s, expect, '本地墙钟 + 本机 offset');
  assert.match(localIsoWithOffset(), /[+-]\d{2}:\d{2}$/, '默认当前时间也带 offset，不再以 Z 结尾');
  ok('localIsoWithOffset：本地时间 + offset 格式确定');
} catch (e) { bad('localIsoWithOffset', e); }

// N+2. 心跳去重：连续条目仅 ts 不同 → 跳过；任一字段变化照常写
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbtrace-dedup-'));
  const file = join(dir, 't.jsonl');
  const topo = { cli: { trace: { enable: true, path: file } } };
  traceRecall(topo, { verb: 'attention', mode: 'menu', count: 13 });
  traceRecall(topo, { verb: 'attention', mode: 'menu', count: 13 }); // 仅 ts 不同 → 去重
  traceRecall(topo, { verb: 'attention', mode: 'menu', count: 14 }); // 内容变化 → 写
  const lines = readLines(file);
  assert.equal(lines.length, 2, '连续重复心跳应被去重成 1 条');
  assert.equal(lines[1].count, 14, '字段变化的条目不丢');
  rmSync(dir, { recursive: true, force: true });
  ok('trace 心跳去重：连续重复（仅 ts 不同）跳过，字段变化不丢');
} catch (e) { bad('trace dedup', e); }

// N+3. 轮转：append 前文件 ≥ maxBytes → 整文件改名 <file>.1（单备份）；maxBytes=0 关闭轮转
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbtrace-rotate-'));
  const file = join(dir, 't.jsonl');
  writeFileSync(file, 'x'.repeat(300) + '\n', 'utf-8');            // 预置超阈值内容
  const topo = { cli: { trace: { enable: true, path: file, maxBytes: 100 } } };
  traceRecall(topo, { verb: 'scenarios', count: 1 });
  assert.equal(readFileSync(`${file}.1`, 'utf-8'), 'x'.repeat(300) + '\n', '旧内容整体进 .1 备份');
  assert.equal(readLines(file).length, 1, '新文件只含新行');
  const topoNoRot = { cli: { trace: { enable: true, path: file, maxBytes: 0 } } };
  traceRecall(topoNoRot, { verb: 'scenarios', count: 2 });
  assert.equal(readLines(file).length, 2, 'maxBytes=0 关闭轮转、继续追加');
  rmSync(dir, { recursive: true, force: true });
  ok('trace 轮转：超阈值整文件改名 .1；maxBytes=0 关闭');
} catch (e) { bad('trace rotation', e); }

console.log(`\ntrace test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
