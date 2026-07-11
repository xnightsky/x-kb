import assert from 'node:assert/strict';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanBoundaryViolations } from '../cli/kb-check-boundary.mjs';

const kbRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// 前 7 个 Task 清理后，CLI 源码应零 skill 字面量
try {
  const v = scanBoundaryViolations(join(kbRoot, 'cli'));
  assert.deepEqual(v, [], '残留 skill 字面量:\n' + v.map(x => `  ${x.file}:${x.line} ${x.token}`).join('\n'));
  ok('CLI 源码零 skill 字面量');
} catch (e) { bad('boundary clean', e); }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
