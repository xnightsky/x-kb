#!/usr/bin/env node
/**
 * @file scenario-fallback.test.mjs — scenario/scenarios 无运行时拓扑静默落回 example 的可观测性（真 spawn）
 * @module skills-def/kb/tests/scenario-fallback
 *
 * 用法: node tests/scenario-fallback.test.mjs  （或 pnpm run test:scenario-fallback）
 *
 * 背景：消费仓有 `.git` + `.kb-topology.example.yaml`（extends x-kb base）但无运行时
 *   `.kb-topology.yaml` 时，`resolveTopologyPath()` 会静默落回 example，`x-kb scenario`
 *   照样 exit 0 吐 x-kb 自家 base 场景，`resolved_path` 直指 x-kb 安装根——零告警。
 *   本套用真 spawn（非 stub）验证：该降级态现在向 **stderr** 留一行准确 WARN，且
 *   **stdout（尤其 --json）保持纯净**；x-kb 自身仓落回自带 example 不告警（正常 dev 态）。
 *
 * ★真 spawn 时清掉 X_KB_DIR：否则子进程会覆盖到调用方运行时目录，劫持「默认回退」断言。
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const realCli = join(kbRoot, 'cli', 'kb-cli.mjs');

// 跨仓消费者的 example：取真 example 模板，把同仓相对 extends 改成 ${X_KB_HOME}/base（跨仓形态，base 可达）。
const exampleSrc = readFileSync(join(kbRoot, '.kb-topology.example.yaml'), 'utf-8')
  .replace(/^extends: \.kb-topology\.base\.yaml$/m, 'extends: ${X_KB_HOME}/.kb-topology.base.yaml');

let pass = 0;
let fail = 0;
/** @param {string} n */
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
/** @param {string} n @param {Error} e */
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

/** 造一个临时 git 仓 fixture，写入指定拓扑文件；返回目录路径。
 * @param {Record<string,string>} files - 文件名 → 内容
 * @returns {string} */
function makeRepo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'kb-scenario-fallback-'));
  mkdirSync(join(dir, '.git'), { recursive: true }); // 仅需 .git 标记让 findRepoRoot 停在此
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}

/** 在指定 cwd 真 spawn CLI（清掉 X_KB_DIR）。
 * @param {string} cwd @param {string[]} args @returns {{status:number|null, stdout:string, stderr:string}} */
function runCli(cwd, args) {
  const env = { ...process.env };
  delete env.X_KB_DIR;
  const r = spawnSync(process.execPath, [realCli, ...args], { cwd, env, encoding: 'utf-8' });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

const WARN_RE = /无运行时 \.kb-topology\.yaml/;

// 1. 外部消费仓仅 example（无 runtime）：scenario --json 静默落回 → stderr 出准确 WARN，stdout 纯 JSON
try {
  const dir = makeRepo({ '.kb-topology.example.yaml': exampleSrc });
  const r = runCli(dir, ['scenario', 'root-cause', '--json']);
  assert.equal(r.status, 0, `期望 exit 0，实得 ${r.status}；stderr=${r.stderr}`);
  // stdout 必须是纯净 JSON（WARN 不得污染 stdout）
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.id, 'root-cause', 'stdout 应是 root-cause 场景 JSON');
  // stderr 必须含准确 WARN，且点名本 cwd
  assert.match(r.stderr, WARN_RE, `stderr 应含无运行时拓扑 WARN；实得 stderr=${r.stderr}`);
  assert.ok(r.stderr.includes(dir), 'WARN 应点名具体消费仓 cwd');
  rmSync(dir, { recursive: true, force: true });
  ok('外部仓仅 example：scenario --json 出 stderr WARN，stdout 为纯净 JSON');
} catch (e) { bad('foreign example → scenario json warn', e); }

// 2. 外部消费仓已有 runtime .kb-topology.yaml：走运行时拓扑 → 不出 WARN
try {
  const dir = makeRepo({
    '.kb-topology.example.yaml': exampleSrc,
    '.kb-topology.yaml': exampleSrc, // 运行时实体（同样 extends base，合法可加载）
  });
  const r = runCli(dir, ['scenario', 'root-cause', '--json']);
  assert.equal(r.status, 0, `期望 exit 0，实得 ${r.status}；stderr=${r.stderr}`);
  JSON.parse(r.stdout); // stdout 仍是纯 JSON
  assert.doesNotMatch(r.stderr, WARN_RE, `有运行时拓扑不应出 WARN；实得 stderr=${r.stderr}`);
  rmSync(dir, { recursive: true, force: true });
  ok('外部仓有 runtime 拓扑：scenario --json 不出 WARN');
} catch (e) { bad('foreign runtime → no warn', e); }

// 3. 外部消费仓仅 example：scenarios 菜单同样出 WARN，stdout 仍纯净 JSON 数组
try {
  const dir = makeRepo({ '.kb-topology.example.yaml': exampleSrc });
  const r = runCli(dir, ['scenarios', '--json']);
  assert.equal(r.status, 0, `期望 exit 0，实得 ${r.status}；stderr=${r.stderr}`);
  const arr = JSON.parse(r.stdout);
  assert.ok(Array.isArray(arr) && arr.length > 0, 'scenarios --json 应是非空数组');
  assert.match(r.stderr, WARN_RE, `scenarios 菜单也应出 WARN；实得 stderr=${r.stderr}`);
  rmSync(dir, { recursive: true, force: true });
  ok('外部仓仅 example：scenarios 菜单出 stderr WARN，stdout 为纯净 JSON 数组');
} catch (e) { bad('foreign example → scenarios warn', e); }

// 4. x-kb 自身仓（cwd=kbRoot，无 X_KB_DIR）落回自带 example → 不告警（hostRoot === kbRoot）
try {
  const r = runCli(kbRoot, ['scenario', 'root-cause', '--json']);
  assert.equal(r.status, 0, `期望 exit 0，实得 ${r.status}；stderr=${r.stderr}`);
  JSON.parse(r.stdout);
  assert.doesNotMatch(r.stderr, WARN_RE, `x-kb 自身仓落回自带 example 不应告警；实得 stderr=${r.stderr}`);
  ok('x-kb 自身仓 example 回退：scenario --json 不出 WARN');
} catch (e) { bad('self-repo → no warn', e); }

console.log(`\nscenario-fallback test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
