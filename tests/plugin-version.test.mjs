#!/usr/bin/env node
/**
 * @file plugin-version.test.mjs — x-kb-version 外部子命令插件：
 *   manifest / --json 结构 / 版本单一真相源 / 文本模式 / 经宿主真跑分发（argv 剥名）。
 * 用法: node tests/plugin-version.test.mjs （或 pnpm run test:plugin-version）
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const realCli = join(kbRoot, 'cli', 'kb-cli.mjs');
const pluginDir = join(kbRoot, 'plugins', 'x-kb-version');
const pluginBin = join(pluginDir, 'bin', 'x-kb-version.mjs');
const pkgVersion = JSON.parse(readFileSync(join(pluginDir, 'package.json'), 'utf-8')).version;

let pass = 0;
let fail = 0;
const test = (n, fn) => {
  try { fn(); pass++; console.log(`OK   ${n}`); }
  catch (e) { fail++; console.log(`FAIL ${n}: ${e.message}`); }
};
const runNode = (args) => spawnSync(process.execPath, [pluginBin, ...args], { encoding: 'utf-8' });

test('插件：--x-kb-plugin-manifest → JSON manifest（name=version, apiVersion=1, 版本同包）', () => {
  const r = runNode(['--x-kb-plugin-manifest']);
  assert.equal(r.status, 0);
  const m = JSON.parse(r.stdout);
  assert.equal(m.name, 'version');
  assert.equal(m.apiVersion, 1);
  assert.equal(m.version, pkgVersion);
  assert.ok(Array.isArray(m.capabilities));
});

test('插件：--json → 结构化版本/环境信息', () => {
  const r = runNode(['--json']);
  assert.equal(r.status, 0);
  const info = JSON.parse(r.stdout);
  assert.equal(info.plugin, 'x-kb-version');
  assert.equal(info.node, process.version);
  assert.equal(info.platform, process.platform);
  assert.equal(info.arch, process.arch);
});

test('插件：版本单一真相源——输出版本 == 自身 package.json', () => {
  const info = JSON.parse(runNode(['--json']).stdout);
  assert.equal(info.version, pkgVersion);
});

test('插件：文本模式 → 含标识与版本号', () => {
  const r = runNode([]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /x-kb-version/);
  assert.ok(r.stdout.includes(pkgVersion), '文本应含版本号');
});

// 经真宿主分发：symlink 成无扩展名 x-kb-version 放临时 PATH，x-kb version 应命中它（git 剥名）
if (process.platform !== 'win32') {
  test('e2e：x-kb version --json → 宿主分发到真实插件（argv 剥名，无 "version"）', () => {
    const work = mkdtempSync(join(tmpdir(), 'kb-version-'));
    try {
      chmodSync(pluginBin, 0o755);
      symlinkSync(pluginBin, join(work, 'x-kb-version'));
      const r = spawnSync(process.execPath, [realCli, 'version', '--json'], {
        encoding: 'utf-8',
        env: { ...process.env, PATH: `${work}:${process.env.PATH}`, KB_CLI_PATH: '' },
      });
      assert.equal(r.status, 0);
      const info = JSON.parse(r.stdout);
      assert.equal(info.plugin, 'x-kb-version');
      assert.equal(info.version, pkgVersion);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
