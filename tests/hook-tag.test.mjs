#!/usr/bin/env node
/** @file hook-tag.test.mjs — extension 共享 wrapTag + 注入包裹 确定性测试 */
import assert from 'node:assert/strict';
import { wrapTag } from '../extension/core/kb-tag.mjs';
import { buildContextOutput } from '../extension/claude/kb-hook-events.mjs';

let pass = 0, fail = 0;
const test = (n, fn) => { try { fn(); pass++; console.log(`OK   ${n}`); } catch (e) { fail++; console.log(`FAIL ${n}: ${e.message}`); } };

// ---- 共享 wrapTag 与 cli 同格式 ----
test('wrapTag 带 id 同 cli 格式', () => {
  assert.equal(wrapTag({ cmd: 'hook', kind: 'menu', body: 'x' }), '<x-kb cmd="hook" kind="menu" v="1">\nx\n</x-kb>');
});
test('wrapTag 属性转义', () => {
  assert.match(wrapTag({ cmd: 'pi', id: 'a<b', kind: 'staleness', body: 'y' }), /id="a&lt;b"/);
});

// ---- CC 菜单注入包裹 ----
test('buildContextOutput 菜单被 <x-kb cmd=hook kind=menu> 包裹', () => {
  const menu = [{ id: 'fix-bug', signal: '用户报告 bug' }];
  const out = buildContextOutput('SessionStart', menu).hookSpecificOutput.additionalContext;
  assert.match(out, /^<x-kb cmd="hook" kind="menu" v="1">\n/);
  assert.match(out, /\n<\/x-kb>$/);
  assert.match(out, /fix-bug/);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
