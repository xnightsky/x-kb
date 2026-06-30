#!/usr/bin/env node
/**
 * @file policy.test.mjs — .kb-manifest.yaml `policy:` 段解析 + 解析出口的确定性测试。
 * @module skills-def/kb/tests/policy.test
 *
 * 非动态/非 LLM：纯脚本断言（档位配置化属脚本层，按既定机制用确定性检查）。
 * 用法: node tests/policy.test.mjs  （或 pnpm -F @skill/kb run test:policy）
 *
 * @behavior 退出码契约
 *   Given 跑完全部断言；When 任一断言抛错；Then exit 1，全部通过则 exit 0。
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseManifestPolicy, POLICY_DEFAULTS } from '../helper/kb-manifest.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const resolveCli = resolve(__dirname, '..', 'helper', 'kb-resolve.mjs');

let pass = 0;
let fail = 0;
/** 记一条断言通过。 @param {string} n - 用例名。 @returns {void} */
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
/** 记一条断言失败（累加 fail，决定非零退出码）。 @param {string} n - 用例名。 @param {Error} e - 捕获的断言错误。 @returns {void} */
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// 1. 解析显式 policy 段：只返回实写键（与 parseManifestPaths 同语义）
// Given policy 段写了带行内注释的 scan_decisions 与 default_depth；
// When parseManifestPolicy 解析；Then 读出两键且行内注释被剥离，不吞进值。
try {
  const p = parseManifestPolicy(
    'version: 1\npaths:\n  plans: "docs/plans"\npolicy:\n  scan_decisions: lazy   # always|lazy|off\n  default_depth: L0\n',
  );
  assert.equal(p.scan_decisions, 'lazy');   // 行内注释必须被剥离，不能吞进值
  assert.equal(p.default_depth, 'L0');
  ok('parseManifestPolicy 读出显式 policy 键并剥离行内注释');
} catch (e) { bad('parse explicit', e); }

// 2. 无 policy 段时返回 {}（消费方再与 POLICY_DEFAULTS 合并）
// Given manifest 只有 paths 段、无 policy 段；When 解析 policy；Then 返回 {}，把合并默认值的责任留给消费方。
try {
  const p = parseManifestPolicy('version: 1\npaths:\n  plans: "docs/plans"\n');
  assert.deepEqual(p, {});
  ok('parseManifestPolicy 无 policy 段返回 {}');
} catch (e) { bad('parse empty', e); }

// 3. POLICY_DEFAULTS 覆盖核心档位旋钮
// Given POLICY_DEFAULTS 缺省表；When 检查核心旋钮键；Then default_depth/scan_decisions/cascade 必须都在，保证回退恒有值。
try {
  for (const k of ['default_depth', 'scan_decisions', 'cascade']) {
    assert.ok(k in POLICY_DEFAULTS, `缺省缺失: ${k}`);
  }
  ok('POLICY_DEFAULTS 覆盖核心旋钮');
} catch (e) { bad('defaults', e); }

// 4. kb-resolve CLI 解析 policy.<key>（缺省回退保证恒有值）
// Given 通过 CLI 查 policy.scan_decisions；When 执行 kb-resolve；Then stdout 非空（命中实写或缺省回退）。
try {
  const out = execFileSync(process.execPath, [resolveCli, 'policy.scan_decisions'], {
    encoding: 'utf-8',
  }).trim();
  assert.ok(out.length > 0, '输出为空');
  ok(`kb-resolve policy.scan_decisions -> ${out}`);
} catch (e) { bad('resolve cli policy.scan_decisions', e); }

// 5. kb-resolve 对未知 policy 键非零退出（不静默吐空串当路径）
// Given 查一个不存在的 policy.bogus_knob；When 执行 kb-resolve；Then 进程非零退出，绝不静默吐空串被误当路径。
try {
  let exited = 0;
  try {
    execFileSync(process.execPath, [resolveCli, 'policy.bogus_knob'], { encoding: 'utf-8', stdio: 'pipe' });
  } catch (err) { exited = err.status ?? 1; }
  assert.ok(exited !== 0, '未知 policy 键应非零退出');
  ok('kb-resolve 未知 policy 键非零退出');
} catch (e) { bad('resolve cli unknown policy', e); }

console.log(`\npolicy test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
