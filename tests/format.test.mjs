#!/usr/bin/env node
/**
 * @file format.test.mjs — --format 形态轴解析 + tag 包裹 确定性测试
 * @module tests/format
 *
 * 用法: node tests/format.test.mjs  （或 pnpm run test:format）
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFormat, wrapTag, TAG_VERBS, DEFAULT_FORMAT } from '../cli/lib/kb-format.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const cli = join(kbRoot, 'cli', 'kb-cli.mjs');

let pass = 0;
let fail = 0;
const test = (n, fn) => {
  try { fn(); pass++; console.log(`OK   ${n}`); }
  catch (e) { fail++; console.log(`FAIL ${n}: ${e.message}`); }
};
const runCli = (args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf-8' });

// ---- parseFormat ----
test('parseFormat 默认 raw，rest 保留非形态参数', () => {
  const r = parseFormat(['fix-bug', '--print']);
  assert.equal(r.ok, true);
  assert.equal(r.format, 'raw');
  assert.deepEqual(r.rest, ['fix-bug', '--print']);
});

test('parseFormat --json = json 别名，rest 剥除 --json', () => {
  const r = parseFormat(['fix-bug', '--json']);
  assert.equal(r.format, 'json');
  assert.deepEqual(r.rest, ['fix-bug']);
});

test('parseFormat --format tag（空格式）剥除两 token', () => {
  const r = parseFormat(['--format', 'tag', 'fix-bug']);
  assert.equal(r.format, 'tag');
  assert.deepEqual(r.rest, ['fix-bug']);
});

test('parseFormat --format=json（等号式）', () => {
  const r = parseFormat(['--format=json', 'fix-bug']);
  assert.equal(r.format, 'json');
  assert.deepEqual(r.rest, ['fix-bug']);
});

test('parseFormat 非法值报错', () => {
  const r = parseFormat(['--format', 'bogus']);
  assert.equal(r.ok, false);
  assert.match(r.error, /raw\|json\|tag|非法/);
});

test('parseFormat --format 缺值报错', () => {
  const r = parseFormat(['--format']);
  assert.equal(r.ok, false);
});

test('parseFormat --json 与 --format 冲突报错', () => {
  const r = parseFormat(['--json', '--format', 'tag']);
  assert.equal(r.ok, false);
  assert.match(r.error, /冲突/);
});

test('DEFAULT_FORMAT 为 raw；TAG_VERBS 含 4 披露 verb', () => {
  assert.equal(DEFAULT_FORMAT, 'raw');
  assert.deepEqual([...TAG_VERBS].sort(), ['chains', 'scenario', 'scenarios', 'skills']);
});

// ---- wrapTag ----
test('wrapTag 带 id：属性齐全、body 逐字', () => {
  const s = wrapTag({ cmd: 'scenario', id: 'fix-bug', kind: 'steer', body: '正文行' });
  assert.equal(s, '<x-kb cmd="scenario" id="fix-bug" kind="steer" v="1">\n正文行\n</x-kb>');
});

test('wrapTag 无 id：省略 id 属性', () => {
  const s = wrapTag({ cmd: 'scenarios', kind: 'menu', body: 'a\tb' });
  assert.equal(s, '<x-kb cmd="scenarios" kind="menu" v="1">\na\tb\n</x-kb>');
});

test('wrapTag 转义 id 中的特殊字符', () => {
  const s = wrapTag({ cmd: 'scenario', id: 'a<b&"c', kind: 'disclose', body: 'x' });
  assert.match(s, /id="a&lt;b&amp;&quot;c"/);
});

// ---- dispatcher：别名 / 冲突 / 非披露 verb 守卫 ----
test('CLI --json 仍工作（别名），与旧输出一致', () => {
  const a = runCli(['scenarios', '--json']);
  const b = runCli(['scenarios', '--format', 'json']);
  assert.equal(a.status, 0);
  assert.equal(b.status, 0);
  assert.equal(b.stdout, a.stdout);
  JSON.parse(a.stdout); // 可解析
});

test('CLI --format raw 与默认逐字节相同（回归锁）', () => {
  const def = runCli(['scenarios']);
  const raw = runCli(['scenarios', '--format', 'raw']);
  assert.equal(raw.stdout, def.stdout);
});

test('CLI 非法 --format → exit 非 0', () => {
  const r = runCli(['scenarios', '--format', 'bogus']);
  assert.notEqual(r.status, 0);
});

test('CLI --json + --format 冲突 → exit 非 0', () => {
  const r = runCli(['scenario', 'fix-bug', '--json', '--format', 'tag']);
  assert.notEqual(r.status, 0);
});

test('CLI 非披露 verb 对 --format tag 报错（validate）', () => {
  const r = runCli(['validate', '--format', 'tag']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /不支持|tag/);
});

// ---- scenarios / scenario tag ----
test('scenarios --format tag：<x-kb cmd=scenarios kind=menu> 包裹菜单', () => {
  const r = runCli(['scenarios', '--format', 'tag']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^<x-kb cmd="scenarios" kind="menu" v="1">\n/);
  assert.match(r.stdout, /\n<\/x-kb>\n?$/);
  assert.match(r.stdout, /fix-bug\t/); // body 逐字含菜单行
});

test('scenario <id> --format tag：kind=disclose 带 id', () => {
  const r = runCli(['scenario', 'fix-bug', '--format', 'tag']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^<x-kb cmd="scenario" id="fix-bug" kind="disclose" v="1">\n/);
  assert.match(r.stdout, /场景: fix-bug/);
});

test('scenario <id> --print --format tag：kind=steer，body 为反向提示', () => {
  const r = runCli(['scenario', 'fix-bug', '--print', '--format', 'tag']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^<x-kb cmd="scenario" id="fix-bug" kind="steer" v="1">\n/);
  assert.match(r.stdout, /请打印以上链节并继续。/);
  assert.doesNotMatch(r.stdout, /场景: fix-bug/); // steer 只含反向提示，不含人读详情
});

test('scenario --format raw 与默认逐字节相同（回归锁）', () => {
  const def = runCli(['scenario', 'fix-bug']);
  const raw = runCli(['scenario', 'fix-bug', '--format', 'raw']);
  assert.equal(raw.stdout, def.stdout);
  const defP = runCli(['scenario', 'fix-bug', '--print']);
  const rawP = runCli(['scenario', 'fix-bug', '--print', '--format', 'raw']);
  assert.equal(rawP.stdout, defP.stdout);
});

// ---- chains tag ----
test('chains --format tag：kind=catalog 包裹目录', () => {
  const r = runCli(['chains', '--format', 'tag']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^<x-kb cmd="chains" kind="catalog" v="1">\n/);
  assert.match(r.stdout, /链谱模板/); // body 逐字
});

test('chains --format raw 与默认逐字节相同（回归锁）', () => {
  const def = runCli(['chains']);
  const raw = runCli(['chains', '--format', 'raw']);
  assert.equal(raw.stdout, def.stdout);
});

// ---- skills tag ----
test('skills list --format tag：kind=menu', () => {
  const r = runCli(['skills', 'list', '--format', 'tag']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^<x-kb cmd="skills" kind="menu" v="1">\n/);
  assert.match(r.stdout, /core\t/);
});

test('skills get core --format tag：kind=disclose 带 id=core', () => {
  const r = runCli(['skills', 'get', 'core', '--format', 'tag']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^<x-kb cmd="skills" id="core" kind="disclose" v="1">\n/);
  assert.match(r.stdout, /动词全集/); // 正文逐字
});

test('skills get core --format raw 与默认逐字节相同（回归锁）', () => {
  const def = runCli(['skills', 'get', 'core']);
  const raw = runCli(['skills', 'get', 'core', '--format', 'raw']);
  assert.equal(raw.stdout, def.stdout);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
