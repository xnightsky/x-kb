#!/usr/bin/env node
/*
 * pi-commands.test.mjs — Pi adapter 的 slash 命令（pi.registerCommand）+ KB_FLOW_SESSION 会话键注入 的确定性测试
 * @module skills-def/kb/tests/pi-commands
 *
 * 非动态/非 LLM：mock pi（捕获 registerCommand / on 处理器）+ mock ctx（捕获 ui.notify、给 getSessionId），不花 token。
 * 守护：① 注册齐 5 条命令 ② 各命令映射到正确 kb-cli 子命令 ③ session_start 注入 pi-<sid> 且不覆盖外部值 ④ handler 吞错永不破环。
 * 用法 node tests/pi-commands.test.mjs （或 pnpm -F @skill/kb run test:pi-commands）
 *
 * KB_CMD_STUB seam：命令 handler 不真 spawn kb-cli（enable/disable 会写配置），置位即回显子命令 → 断言映射不触碰真实副作用。
 */

import assert from 'node:assert/strict';

process.env.KB_CMD_STUB = '1';       // 命令不真 spawn，回显子命令供断言
process.env.KB_MENU_SCENARIOS = '[]'; // 关菜单注入，不干扰
delete process.env.KB_FLOW_SESSION;   // 从干净态验证会话键注入

const { default: kbRoutingHook } = await import('../extension/pi/index.mjs');

let pass = 0;
let fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

/** mock pi：捕获 pi.on 处理器 + pi.registerCommand 命令表。 */
const makePi = () => {
  const handlers = {};
  const commands = {};
  const pi = {
    on: (ev, h) => { handlers[ev] = h; },
    registerCommand: (name, opts) => { commands[name] = opts; },
    appendEntry: () => {},
  };
  return { pi, handlers, commands };
};
/** mock ctx：捕获 ui.notify + 给一个 session id。 */
const makeCtx = (sid) => {
  const notified = [];
  const ctx = {
    ui: { notify: (msg, type) => notified.push({ msg, type }) },
    sessionManager: { getSessionId: () => sid, getEntries: () => [] },
  };
  return { ctx, notified };
};

const CMD_NAMES = ['kb-status', 'kb-on', 'kb-off', 'kb-trace-on', 'kb-trace-off'];

// 1. 注册齐 5 条命令，各有 handler + 非空描述
try {
  const { pi, commands } = makePi();
  kbRoutingHook(pi);
  for (const name of CMD_NAMES) {
    assert.ok(commands[name], `应注册 /${name}`);
    assert.equal(typeof commands[name].handler, 'function', `/${name} 应有 handler`);
    assert.ok(commands[name].description && commands[name].description.length > 0, `/${name} 应有描述`);
  }
  ok('注册 5 条 slash 命令（kb-status / on / off / trace-on / trace-off）');
} catch (e) { bad('register commands', e); }

// 2. 各命令映射到正确 kb-cli 子命令（经 KB_CMD_STUB 回显），并 notify 一次
try {
  const { pi, commands } = makePi();
  kbRoutingHook(pi);
  const cases = [
    ['kb-status', /flow list --mine/],
    ['kb-on', /(^|\s)enable(\s|$)/],
    ['kb-off', /(^|\s)disable(\s|$)/],
    ['kb-trace-on', /trace-on/],
    ['kb-trace-off', /trace-off/],
  ];
  for (const [name, re] of cases) {
    const { ctx, notified } = makeCtx('s1');
    await commands[name].handler('', ctx);
    assert.equal(notified.length, 1, `/${name} 应 notify 一次`);
    assert.match(notified[0].msg, re, `/${name} 应映射到正确子命令`);
  }
  ok('5 命令映射到正确 kb-cli 子命令');
} catch (e) { bad('command subcommand mapping', e); }

// 3. session_start 注入 KB_FLOW_SESSION=pi-<sid>（无外部值时）→ pi 会话真隔离
try {
  delete process.env.KB_FLOW_SESSION;
  const { pi, handlers } = makePi();
  kbRoutingHook(pi);
  const { ctx } = makeCtx('abc123');
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  assert.equal(process.env.KB_FLOW_SESSION, 'pi-abc123', 'session_start 应注入 pi-<sid>');
  ok('session_start 注入 KB_FLOW_SESSION=pi-<sid>');
} catch (e) { bad('inject KB_FLOW_SESSION', e); } finally { delete process.env.KB_FLOW_SESSION; }

// 4. 外部已设 KB_FLOW_SESSION → 不覆盖（尊重用户显式指定）
try {
  process.env.KB_FLOW_SESSION = 'ext-set';
  const { pi, handlers } = makePi();
  kbRoutingHook(pi); // 工厂内捕获 EXTERNAL=ext-set
  const { ctx } = makeCtx('abc123');
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  assert.equal(process.env.KB_FLOW_SESSION, 'ext-set', '外部 KB_FLOW_SESSION 不被覆盖');
  ok('外部 KB_FLOW_SESSION 不被覆盖');
} catch (e) { bad('external not overridden', e); } finally { delete process.env.KB_FLOW_SESSION; }

// 5. session_start 无 getSessionId（ctx 残缺）→ 不崩、不注入（永不破环）
try {
  delete process.env.KB_FLOW_SESSION;
  const { pi, handlers } = makePi();
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, { sessionManager: { getEntries: () => [] } });
  assert.equal(process.env.KB_FLOW_SESSION, undefined, '拿不到 sid 时不注入');
  ok('session_start 无 sid 不崩不注入');
} catch (e) { bad('session_start missing sid', e); } finally { delete process.env.KB_FLOW_SESSION; }

// 6. handler 吞错永不破环：ui.notify 抛错也不冒泡
try {
  const { pi, commands } = makePi();
  kbRoutingHook(pi);
  const throwingCtx = { ui: { notify: () => { throw new Error('ui boom'); } }, sessionManager: { getSessionId: () => 'x' } };
  await assert.doesNotReject(
    async () => { await commands['kb-status'].handler('', throwingCtx); },
    'handler 不得因 ui 抛错而破环',
  );
  ok('handler 吞错永不破环');
} catch (e) { bad('never break loop', e); }

console.log(`\npi-commands test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
