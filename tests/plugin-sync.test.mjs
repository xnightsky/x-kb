#!/usr/bin/env node
/**
 * @file plugin-sync.test.mjs — x-kb-sync 插件：骨架 / 定位 / 冲突判定 / 状态 /
 *   provider / 物化 / push·pull·status·open·unlink / 经宿主分发。
 * 用法: node tests/plugin-sync.test.mjs （或 pnpm run test:plugin-sync）
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const pluginDir = join(kbRoot, 'plugins', 'x-kb-sync');
const pluginBin = join(pluginDir, 'bin', 'x-kb-sync.mjs');
const pkgVersion = JSON.parse(readFileSync(join(pluginDir, 'package.json'), 'utf-8')).version;

let pass = 0;
let fail = 0;
const test = (n, fn) => {
  try { fn(); pass++; console.log(`OK   ${n}`); }
  catch (e) { fail++; console.log(`FAIL ${n}: ${e.message}`); }
};
const runNode = (args, opts = {}) => spawnSync(process.execPath, [pluginBin, ...args], { encoding: 'utf-8', ...opts });

test('骨架：--x-kb-plugin-manifest → JSON（name=sync, apiVersion=1, 版本同包）', () => {
  const r = runNode(['--x-kb-plugin-manifest']);
  assert.equal(r.status, 0);
  const m = JSON.parse(r.stdout);
  assert.equal(m.name, 'sync');
  assert.equal(m.apiVersion, 1);
  assert.equal(m.version, pkgVersion);
  assert.ok(Array.isArray(m.capabilities));
});

test('骨架：--help → exit 0，含子命令与隐私告示', () => {
  const r = runNode(['--help']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /push/);
  assert.match(r.stdout, /pull/);
  assert.match(r.stdout, /不加密|private/);
});

test('骨架：裸调 → 打印用法，exit 2', () => {
  const r = runNode([]);
  assert.equal(r.status, 2);
  assert.match(r.stdout + r.stderr, /用法|usage/i);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
