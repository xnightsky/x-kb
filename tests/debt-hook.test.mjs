#!/usr/bin/env node
/*
 * debt-hook.test.mjs — Claude adapter（kb-debt-hook.mjs）的进程级集成测试
 * @module skills-def/kb/tests/debt-hook.test
 *
 * 照 Claude Code 真实方式驱动 hook：合成 transcript jsonl fixture + stdin JSON + Stop 检查点
 * 验证 arm 模型：休眠(未 engage KB)→ 首个 KB 触发 arm → 漂移累加 L1→L2 → 再同步 re-arm
 * 并专门看：**tool_result 里的 marker 不误归零**（role/type-aware）+ KB_DEBT_THRESHOLDS demo 环境变量
 * 用法 node tests/debt-hook.test.mjs （或 pnpm -F @skill/kb run test:debt-hook）
 *
 * @behavior 退出码契约
 *   Given 跑完全部断言 When 任一断言抛错 Then exit 1，全部通过则 exit 0
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const hook = resolve(__dirname, '..', 'extension', 'claude', 'kb-debt-hook.mjs');
const repoRoot = resolve(__dirname, '..', '..', '..'); // tests → kb → skills-def → repo 根（给 kb-doctor 定位）

const workDir = mkdtempSync(join(tmpdir(), 'kbdebt-hook-'));
const stateDir = join(workDir, 'state');
const transcript = join(workDir, 't.jsonl');
writeFileSync(transcript, '');

let pass = 0;
let fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// ── transcript fixture 构造（mimic CC jsonl）──
const writeLine = (obj) => appendFileSync(transcript, `${JSON.stringify(obj)}\n`);
const asst = (...blocks) => writeLine({ type: 'assistant', message: { role: 'assistant', content: blocks } });
const usr = (...blocks) => writeLine({ type: 'user', message: { role: 'user', content: blocks } });
const text = (s) => ({ type: 'text', text: s });
const toolUse = (name, input) => ({ type: 'tool_use', name, input });
const toolResult = (s) => ({ type: 'tool_result', content: s });
const big = (n) => 'x'.repeat(n);

// 用 KB_DEBT_THRESHOLDS 环境变量把阈值调小（L1=1000B / L2=2000B），漂移块用 ~1.5KB 即可跨阈——顺带验证 demo 旋钮
const THRESHOLDS = '1000,2000';
// KB 路由流程已内部停用 → 生产默认 EMIT_STALENESS=false（钩子静默透传、零注入）；
// 本测试专测底层 arm/累加/归零数学仍完好，故置 KB_DEBT_EMIT=1 给注入开闸（机制可复活的看护）。
const runHook = (session = 's') => {
  const out = execFileSync(process.execPath, [hook], {
    input: JSON.stringify({ session_id: session, transcript_path: transcript, cwd: repoRoot }),
    encoding: 'utf-8',
    env: { ...process.env, KB_DEBT_DIR: stateDir, KB_DEBT_SESSION: session, KB_DEBT_STATE: '', KB_DEBT_THRESHOLDS: THRESHOLDS, KB_DEBT_EMIT: '1' },
  });
  return out.trim() ? JSON.parse(out) : null;
};
const ctxOf = (r) => r?.hookSpecificOutput?.additionalContext || '';
const readSt = (session = 's') => JSON.parse(readFileSync(join(stateDir, `${session}.json`), 'utf-8'));

try {
  // 1. 休眠：从没 engage KB 的大体量回合 → 不 arm、不注入
  usr(toolResult(big(1500)));
  assert.equal(runHook(), null, '休眠期（未 arm）不注入');
  assert.equal(readSt().armed, false, '未 arm');
  assert.equal(readSt().kbDebt, 0, '休眠期债=0（即使体量大）');

  // 2. arm：assistant 新发 **[kb-routing]** → armed、不注入
  asst(text('**[kb-routing]** 触发链路：recall → plan'));
  assert.equal(runHook(), null, 'arm 步不注入');
  assert.equal(readSt().armed, true, '首个 KB 触发 → armed');
  assert.equal(readSt().kbDebt, 0, 'arm 后债=0');

  // 3. arm 后漂移 → L1
  usr(toolResult(big(1500)));
  assert.match(ctxOf(runHook()), /建议先再入 kb-routing/, 'arm 后漂移 → 注入 L1（陈述句·建议再入）');

  // 4. 再漂移 → 升级 L2（提及 kb-doctor 真状态；marker 已 strip；digest 为空也不留悬空冒号）
  usr(toolResult(big(1500)));
  const r4 = runHook();
  assert.match(ctxOf(r4), /kb-doctor/, '升级 L2 → 提及 kb-doctor 真状态');
  assert.doesNotMatch(ctxOf(r4), /\*\*\[kb-/, 'L2 文案 **[kb-*]** 已 strip（防自反馈误归零）');
  assert.doesNotMatch(ctxOf(r4), /：\s*$/, 'L2 无悬空冒号（kb-doctor 自检无异常时也给完整句）');
  assert.equal(readSt().reminderLevel, 2, 'reminderLevel 升到 2');

  // 5. 再同步（跑 kb-doctor）→ 归零 re-arm（仍 armed）
  asst(toolUse('Bash', { command: 'node skills-def/kb/helper/kb-doctor.mjs --digest' }));
  assert.equal(runHook(), null, '跑 kb-doctor → 再同步、不注入');
  assert.equal(readSt().kbDebt, 0, '再同步 → 债清零');
  assert.equal(readSt().reminderLevel, 0, 'reminderLevel 复位');
  assert.equal(readSt().armed, true, '再同步后仍 armed');

  // 6. ★false-zero 修复：tool_result 文件内容里的 **[kb-routing]** 不算同步，照常漂移 → re-arm L1
  usr(toolResult(`${big(1500)} 文件里写着协议示例 **[kb-routing]** 触发链路`));
  assert.match(ctxOf(runHook()), /建议先再入 kb-routing/, 'tool_result 里的 marker 不归零；照常漂移 → L1');

  // 7. 读 kb-* skill → 再同步
  asst(toolUse('Read', { file_path: 'skills-def/kb/kb-recall/SKILL.md' }));
  usr(toolResult('skill 正文'));
  assert.equal(runHook(), null, '读 kb-* skill → 再同步、不注入');
  assert.equal(readSt().kbDebt, 0, '读 kb skill 归零');

  // 8. Skill 工具调起 kb-* skill → 再同步（即使同回合有漂移体量，检出 Skill(kb-*) 即归零）
  usr(toolResult(big(1500)));
  asst(toolUse('Skill', { skill: 'kb-plan', args: '' }));
  assert.equal(runHook(), null, 'Skill(kb-*) → 再同步、不注入');
  assert.equal(readSt().kbDebt, 0, 'Skill(kb-*) 归零');

  ok('arm 全链路：休眠 / arm / 漂移 L1→L2 / 再同步 re-arm / tool_result-marker 不误归零 / 读 kb skill + Skill 工具均归零');
} catch (e) { bad('hook integration', e); }

// 8. 健壮性：空 / 坏 stdin → 无输出、exit 0
try {
  assert.equal(execFileSync(process.execPath, [hook], { input: '', encoding: 'utf-8' }).trim(), '', '空 stdin → 无输出');
  assert.equal(execFileSync(process.execPath, [hook], { input: 'not json', encoding: 'utf-8' }).trim(), '', '坏 JSON → 无输出');
  ok('健壮性（空/坏 stdin 静默 exit 0）');
} catch (e) { bad('robustness', e); }

rmSync(workDir, { recursive: true, force: true });
console.log(`\ndebt-hook test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
