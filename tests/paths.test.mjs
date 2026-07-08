#!/usr/bin/env node
/**
 * @file paths.test.mjs — 默认路径别名解析确定性测试。
 * @module x-kb/tests/paths
 *
 * 用法: node tests/paths.test.mjs  （或 pnpm -F @skill/kb run test:paths）
 *
 * 验证范围：
 *   1. DEFAULT_PATHS 覆盖全部 8 个默认路径键
 *   2. kb-resolve CLI 解析 paths 键
 *   3. kb-resolve CLI 对未知键非零退出
 */

import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { DEFAULT_PATHS } from '../cli/lib/kb-paths.mjs';

const resolveCli = resolve(import.meta.dirname, '../cli/kb-resolve.mjs');

let pass = 0;
let fail = 0;
function ok(msg) { pass++; console.log(`  ✓ ${msg}`); }
function bad(msg, err) { fail++; console.error(`  ✗ ${msg}: ${err?.message ?? err}`); }

// 1. DEFAULT_PATHS 覆盖全部默认路径键
{
  const required = ['rules', 'panel', 'plans', 'research', 'roadmap', 'guides', 'skills', 'memory'];
  const missing = required.filter(k => !(k in DEFAULT_PATHS));
  if (missing.length === 0) {
    ok('DEFAULT_PATHS 覆盖全部 8 个默认路径键');
  } else {
    bad('DEFAULT_PATHS 缺失键: ' + missing.join(', '));
  }
}

// 2. kb-resolve CLI 解析 paths 键（默认值保证恒有值）
try {
  const out = execFileSync(process.execPath, [resolveCli, 'plans'], { encoding: 'utf-8' }).trim();
  ok(`kb-resolve plans -> ${out}`);
} catch (e) { bad('resolve cli plans', e); }

// 3. kb-resolve 对未知键非零退出
try {
  execFileSync(process.execPath, [resolveCli, 'nonexistent_key'], { encoding: 'utf-8' });
  bad('kb-resolve 未知键应非零退出', new Error('exit was 0'));
} catch (e) {
  const exited = e.status;
  if (exited !== 0) {
    ok('kb-resolve 未知键非零退出');
  } else {
    bad('kb-resolve 未知键非零退出', e);
  }
}

console.log(`\npaths test: ${pass} ok, ${fail} fail${fail ? ' — FAIL' : ' — PASS'}`);
process.exit(fail > 0 ? 1 : 0);
