#!/usr/bin/env node
/* topology-vars.test.mjs — .kb-topology.yaml 内置变量插值（${X_KB_HOME}/${REPO_ROOT}）确定性测试 */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { parseDocument } from 'yaml';
import { buildVarMap, interpolateVars, xKbHome } from '../cli/lib/kb-topology-vars.mjs';
import { loadTopology } from '../cli/lib/kb-topology.mjs';

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

const VARS = { X_KB_HOME: '/opt/x-kb', REPO_ROOT: '/home/me/proj' };

// 1. 整串令牌替换
try {
  assert.equal(interpolateVars('${X_KB_HOME}', VARS), '/opt/x-kb');
  assert.equal(interpolateVars('${REPO_ROOT}', VARS), '/home/me/proj');
  ok('整串令牌替换');
} catch (e) { bad('whole-token', e); }

// 2. 子串嵌入替换
try {
  assert.equal(
    interpolateVars('${X_KB_HOME}/.kb-topology.base.yaml', VARS),
    '/opt/x-kb/.kb-topology.base.yaml',
  );
  // 纯字符串替换，不做路径归一：绝对值 REPO_ROOT 前的分隔符会与其前导 / 叠成 //
  assert.equal(interpolateVars('a/${REPO_ROOT}/b', VARS), 'a//home/me/proj/b');
  ok('子串嵌入替换');
} catch (e) { bad('substring', e); }

// 3. 递归：对象 + 数组 + extends 数组形态
try {
  const input = {
    extends: ['${X_KB_HOME}/base.yaml', './local.yaml'],
    skills: { s: { kind: 'script', run: 'node ${REPO_ROOT}/x.mjs' } },
  };
  const out = interpolateVars(input, VARS);
  assert.deepEqual(out.extends, ['/opt/x-kb/base.yaml', './local.yaml']);
  assert.equal(out.skills.s.run, 'node /home/me/proj/x.mjs');
  ok('递归对象/数组/extends 数组');
} catch (e) { bad('recursion', e); }

// 4. 非字符串值原样穿过
try {
  const out = interpolateVars({ enable: true, n: 3, z: null, arr: [1, false] }, VARS);
  assert.deepEqual(out, { enable: true, n: 3, z: null, arr: [1, false] });
  ok('数字/布尔/null 原样穿过');
} catch (e) { bad('non-string', e); }

// 5. 小写令牌零碰撞（skill 正文层 ${skills} 原样穿过、不报错）
try {
  assert.equal(interpolateVars('${skills}/kb-plan', VARS), '${skills}/kb-plan');
  assert.equal(interpolateVars('${plans}', VARS), '${plans}');
  ok('小写令牌原样穿过（与 DEFAULT_PATHS 零碰撞）');
} catch (e) { bad('lowercase-passthrough', e); }

// 6. 未知大写令牌 → 报错，列出可用
try {
  assert.throws(
    () => interpolateVars('${NOPE}/x', VARS),
    (e) => e.message.includes('${NOPE}') && e.message.includes('X_KB_HOME') && e.message.includes('REPO_ROOT'),
  );
  ok('未知大写令牌报错并列出可用');
} catch (e) { bad('unknown-throws', e); }

// 7. 纯函数：不改入参
try {
  const input = { extends: '${X_KB_HOME}/b.yaml' };
  const snapshot = JSON.parse(JSON.stringify(input));
  interpolateVars(input, VARS);
  assert.deepEqual(input, snapshot, '入参未被 mutate');
  ok('纯函数不改入参');
} catch (e) { bad('purity', e); }

// 8. buildVarMap：两键、绝对路径；X_KB_HOME 指向真实安装根（含 base 文件）；overrides 生效
try {
  const m = buildVarMap();
  assert.deepEqual(Object.keys(m).sort(), ['REPO_ROOT', 'X_KB_HOME']);
  assert.ok(isAbsolute(m.X_KB_HOME) && isAbsolute(m.REPO_ROOT), '均为绝对路径');
  assert.equal(m.X_KB_HOME, xKbHome);
  // 安装根应含基础真相源文件（本仓/worktree 均成立）
  assert.doesNotThrow(() => readFileSync(join(m.X_KB_HOME, '.kb-topology.base.yaml'), 'utf-8'));
  const inj = buildVarMap({ xKbHome: '/a', repoRoot: '/b' });
  assert.deepEqual(inj, { X_KB_HOME: '/a', REPO_ROOT: '/b' });
  ok('buildVarMap 两键/绝对路径/指向真实安装根/overrides');
} catch (e) { bad('buildVarMap', e); }

// 9. 端到端：跨仓 extends 用 ${X_KB_HOME} 引 base → loadTopology 展开成功
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbvars-'));
  const runtime = join(dir, 'runtime.yaml');
  // 显式传 filePath 绕过 X_KB_DIR/cwd 回退，隔离测试
  writeFileSync(runtime, 'extends: ${X_KB_HOME}/.kb-topology.base.yaml\ncli:\n  enable: true\n');
  const r = loadTopology(runtime);
  assert.ok(r.ok, `应加载成功: ${r.errors?.join('; ')}`);
  assert.ok(r.data.skills && r.data.skills['kb-recall'], 'base 成员节点已并入（证明 ${X_KB_HOME} 解析到真实安装根）');
  assert.equal(r.data.cli.enable, true, '运行时 cli.enable 存活');
  rmSync(dir, { recursive: true, force: true });
  ok('端到端 extends: ${X_KB_HOME}/base 展开成功');
} catch (e) { bad('e2e-extends', e); }

// 10. 端到端：未知变量在 extends 里 → 加载失败且报可读错误（不绕成「文件不存在」）
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbvars-'));
  const runtime = join(dir, 'runtime.yaml');
  writeFileSync(runtime, 'extends: ${X_KB_HOM}/.kb-topology.base.yaml\n');
  const r = loadTopology(runtime);
  assert.equal(r.ok, false, '应加载失败');
  assert.ok(r.errors.some((e) => e.includes('变量') && e.includes('${X_KB_HOM}')), `错误应点名未知变量: ${r.errors.join('; ')}`);
  rmSync(dir, { recursive: true, force: true });
  ok('端到端 未知变量报可读错误');
} catch (e) { bad('e2e-unknown', e); }

// 11. 写回不变式：parseDocument 定点编辑（写动词路径）不解析 ${VAR}，磁盘保留原文
try {
  const src = 'extends: ${X_KB_HOME}/.kb-topology.base.yaml\ncli:\n  enable: true\n';
  const doc = parseDocument(src);
  doc.setIn(['cli', 'enable'], false); // 模拟 kb-topology-toggle 的定点编辑
  const out = doc.toString();
  assert.ok(out.includes('${X_KB_HOME}/.kb-topology.base.yaml'), '磁盘写回仍保留 ${X_KB_HOME} 原文');
  assert.ok(out.includes('enable: false'), '定点编辑生效');
  ok('写回不变式：parseDocument 保留 ${VAR} 原文');
} catch (e) { bad('writeback-invariant', e); }

console.log(`\ntopology-vars test: ${pass} ok, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
