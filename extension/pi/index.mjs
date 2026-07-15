/*
 * index.mjs — KB 路由债再同步注入 · Pi adapter（进程内 extension：agent_end 检查点 + context 注入 + appendEntry 持久化）
 * @module skills-def/kb/extension/pi/index
 * 设计依据 skills-def/kb/docs/design/2026-06-16-kb-routing-hook-resync-injection.md
 *
 * 除注入外还担两件（契约见 docs/architecture/injection-contract.md「另一条投递面：slash command」）：
 *   ① slash 命令（交互态）：registerCommand 端 CC 的 /kb-* → /kb-status(flow list --mine) + /kb-on|off|trace-on|trace-off，直跑 x-kb 直印。
 *   ② pi 会话键：session_start 注 KB_FLOW_SESSION=pi-<getSessionId()>（尊重外部值），令 flow 状态真按 pi 会话隔离（否则全塌 'default' 桶）。
 *
 * 与 Claude adapter 同一份纯核心（../core/kb-debt-core.mjs）；差别只在「接 I/O」：
 *   Claude = 进程外子进程 + 解析 transcript jsonl；Pi = 进程内 extension + 直接拿 in-memory 事件/messages
 *
 * ── 它在 Pi 里怎么接进交互流程（S0 spike 实证：pi -p headless 下事件真 fire）──
 *
 *   粒度铁律：检查点用 agent_end（一次用户回应=一次 agent loop=fire 一次），**不是** turn_end
 *     实证：一条用户提示词跑 3 个工具 → turn_end fire 4 次（每 LLM 往返）、agent_end 只 fire 1 次
 *     turn_end 太细 = 每个工具轮后都触发 = 噪、会中途打断；agent_end 才是 CC「Stop」的等价物
 *
 *   agent_end（每次用户回应末，给全量 messages）
 *        └─► 检查点：扫自上次以来的新 messages → 量体量 volume + 认 kbSync → 调 core → 命中记 pending
 *   context（每次 LLM 调用前，给可改 messages 数组）
 *        └─► 注入点：有 pending 就塞一条 <system-reminder>（注一次即清）
 *   session_start / appendEntry：state 经 pi.appendEntry 持久化、session_start 时从 getEntries 重建
 *        └─► 跨 --continue / resume 线程化（pi -p 每次是新进程，闭包不跨进程，故须持久化）
 *
 *   pi 消息形态（实证，与 CC transcript 不同，故 Pi 侧自有解析）：
 *     assistant.content = [{type:'text',text}, {type:'toolCall', name:'read', arguments:{…}}]
 *     toolResult 是独立 message：{role:'toolResult', toolName, content:[{type:'text',text}], isError}
 *   kbSync 只扫 assistant message（text 里的 **[kb-*]** / toolCall 读 kb skill·调 kb-* skill），
 *   绝不扫 toolResult / user（文件内容里的 marker 不算新鲜同步）——与 CC 侧 role/type-aware 同理
 *
 *   arm 语义（core）：计数器休眠到首个 kbSync 才开启——没 engage 过 KB 就没有可漂移的基准、不提醒
 *   观测 seam：每次注入追加一行到 KB_DEBT_LOG（缺省 <tmpdir>/kb-debt/pi-inject.log）
 *   调试 seam：KB_DEBT_DEBUG 置任意值 → 把每个检查点决策写进 KB_DEBT_LOG
 *   demo/标定 seam：KB_DEBT_THRESHOLDS="L1,L2"（字节，调低即易触发）
 *
 * @behavior 粗粒度检查点
 *   Given 一次用户回应（含多工具轮）When agent_end fire（仅一次）Then 扫全量新 messages 做一次判定
 * @behavior 同步归零（arm/re-arm）
 *   Given 新 messages 的 assistant 含 **[kb-*]** / 读 kb skill When 检查点 Then arm/归零、不注入
 * @behavior 跨进程持久
 *   Given pi -p --continue / resume When session_start Then 从 getEntries 重建 state（闭包不跨进程靠它兜）
 * @behavior 注入
 *   Given 债越阈触发 When 下一次 context fire Then 往 messages 塞一条 <system-reminder>（注一次即清）
 * @behavior 永不破环
 *   Given 任意异常 When 任一事件 Then 吞错，不打断 agent loop
 */

import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { appendFileSync, mkdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { evaluateKbDebt, KB_MARKER_RE, isKbDoctorCommand, isKbSkillPath } from '../core/kb-debt-core.mjs';
import { wrapTag } from '../core/kb-tag.mjs';
import { renderBootstrap, renderScenarioMenu } from '../core/kb-menu.mjs';

const MAX_INJECT_CHARS = 9000;       // 与 CC 侧对齐的注入体量上限
const STATE_ENTRY_TYPE = 'kb-debt';  // appendEntry 的 customType（持久化键）

/**
 * Pi 扩展工厂：pi -e / pi install -l 加载，或 chat-server extensionPaths 装载时调用一次（每会话一次）。
 * @param {import('@earendil-works/pi-coding-agent').ExtensionAPI} pi
 * @returns {void}
 */
export default function kbRoutingHook(pi) {
  /** 本会话债状态（含 state.pending=待注入提醒；经 appendEntry 持久化，跨 --continue/resume 线程化）。 @type {object|null} */
  let state = null;
  /** 本会话（extension 实例）是否已尝试 bootstrap：首个 context 一次；新进程/resume 重开随之重试。 @type {boolean} */
  let bootstrapInjected = false;

  // pi 不给子进程注 session id（无 CLAUDE_CODE_SESSION_ID）→ flow 状态会全塌进 'default' 桶（多 pi 会话互相看到）。
  // 工厂加载时捕获外部已设值：非空则一律尊重（用户显式指定优先），否则 session_start 用 pi 稳定 sessionId 注入。
  const EXTERNAL_FLOW_SESSION = process.env.KB_FLOW_SESSION;

  dbg('extension loaded');

  // —— 跨进程/resume 持久：session_start 时重建 state + 注 KB_FLOW_SESSION（pi -p 每次新进程，闭包不跨进程）——
  pi.on('session_start', (event, ctx) => {
    try {
      // pi 会话键：单进程内 bash 工具继承 process.env，模型跑的 flow start/next 与 /kb-status 读取同键 → 真·按 pi 会话隔离。
      const sid = ctx && ctx.sessionManager && typeof ctx.sessionManager.getSessionId === 'function' ? ctx.sessionManager.getSessionId() : null;
      if (!EXTERNAL_FLOW_SESSION && sid) process.env.KB_FLOW_SESSION = `pi-${sid}`;
      state = loadState(ctx);
      dbg(`session_start reason=${event && event.reason} flowSession=${process.env.KB_FLOW_SESSION || '(none)'} restored=${state ? JSON.stringify(state) : 'none'}`);
    } catch (e) { dbg('session_start ERR ' + (e && e.message)); }
  });

  // —— 检查点（粗粒度）：每次用户回应末，扫新 messages 做一次判定 ——
  pi.on('agent_end', (event, ctx) => {
    try {
      // 实证：agent_end.messages 是**本次回应**的 messages（per-loop，非累积全史）→ 直接扫全部，不做 delta
      const msgs = Array.isArray(event && event.messages) ? event.messages : [];
      const { volume, kbSync } = scanResponse(msgs);
      const r = evaluateKbDebt(state, { volume, kbSync }, readConfig());
      state = r.nextState;
      if (r.injection) { state.pending = { level: r.injection.level }; logInjection(r.injection); } // pending 进 state 一起持久化
      persist(pi, state);                     // appendEntry 持久化（armed/debt/level/pending），供下次 --continue/resume 重建
      dbg(`agent_end msgs=${msgs.length} roles=${msgs.map((m) => m && m.role).join('/')} volume=${volume} kbSync=${kbSync} armed=${state.armed} debt=${state.kbDebt} level=${state.reminderLevel} inject=${r.injection ? 'L' + r.injection.level : 'no'}`);
    } catch (e) { dbg('agent_end ERR ' + (e && e.message)); }
  });

  // —— 注入点：下一次 LLM 调用前，把菜单（首轮）/ 债 staleness（pending）塞进可改的 messages 数组 ——
  // 契约见 docs/architecture/injection-contract.md：menu=会话开始一次（会话级、同 skills list）；staleness=回合级越阈才发。
  pi.on('context', (event) => {
    if (!event || !Array.isArray(event.messages)) return;
    try {
      let injected = false;

      // ① 首轮 bootstrap：成败都置标志，完整路径交付 CLI 当前 core + scenarios；core 失败时退到 menu-only
      if (!bootstrapInjected) {
        bootstrapInjected = true;
        const core = fetchKbJson(['skills', 'get', 'core', '--json'], 'KB_CORE_JSON');
        const scenarios = fetchKbJson(['scenarios', '--json'], 'KB_MENU_SCENARIOS');
        const body = renderBootstrap({ core, menu: scenarios });
        const hasMenu = Array.isArray(scenarios) && scenarios.some((item) =>
          item && typeof item.id === 'string' && typeof item.label === 'string');
        if (body || hasMenu) {
          const kind = body ? 'bootstrap' : 'menu';
          const inner = wrapTag({ cmd: 'pi', kind, body: body || renderScenarioMenu(scenarios) });
          event.messages.push({ role: 'user', content: [{ type: 'text', text: `<system-reminder>${inner}</system-reminder>` }] });
          injected = true;
          dbg(`context: injected ${kind}`);
        }
      }

      // ② 路由债 staleness：有 pending 就注一条（注一次即清并持久化清除，避免 --continue 重复注入）
      if (state && state.pending) {
        const lvl = state.pending.level;
        // 整段套 <x-kb cmd=pi kind=staleness> 归属边界，再进 <system-reminder>（模型识别约定、不当成用户原话）
        const inner = wrapTag({ cmd: 'pi', kind: 'staleness', body: renderInjection(state.pending) });
        event.messages.push({ role: 'user', content: [{ type: 'text', text: `<system-reminder>${inner}</system-reminder>` }] });
        state.pending = null;
        persist(pi, state);
        injected = true;
        dbg(`context: injected L${lvl}`);
      }

      // push + return 双保险：emitContext 里 event.messages 别名被返回的 currentMessages，push 已生效；return 兼顾官方 ContextEventResult 契约。
      if (injected) return { messages: event.messages };
    } catch (e) { dbg('context ERR ' + (e && e.message)); }
  });

  // —— slash 命令（交互态）：把 CC 的 /kb-* 端到 pi。registerCommand 直跑 x-kb 直印（零模型往返）。 ——
  // 契约见 docs/architecture/injection-contract.md「另一条投递面」。headless pi -p 无 `/` 输入面，命令仅交互态可点；
  // 老宿主可能无 registerCommand → guard 跳过（永不破环）。
  if (typeof pi.registerCommand === 'function') {
    for (const c of PI_COMMANDS) {
      pi.registerCommand(c.name, {
        description: c.desc,
        handler: async (_args, ctx) => {
          try {
            const { ok, out } = runKbCli(c.argv);
            notify(ctx, out || (ok ? '(无输出)' : '(命令失败)'), ok ? 'info' : 'error');
          } catch (e) {
            try { notify(ctx, `kb 命令异常：${e && e.message}`, 'error'); } catch { /* 永不破环 */ }
          }
        },
      });
    }
  }
}

// —— slash 命令表 + x-kb 执行（供 registerCommand handler） ——

/** pi slash 命令 → x-kb 子命令映射（端 CC 的 /kb:routing-status + /kb-on|off|trace-*）。 @type {{name:string,desc:string,argv:string[]}[]} */
const PI_COMMANDS = [
  { name: 'kb-status', desc: '本会话 KB 链路状态（x-kb flow list --mine）', argv: ['flow', 'list', '--mine'] },
  { name: 'kb-on', desc: '开启 KB 路由总闸（cli.enable:true）', argv: ['enable'] },
  { name: 'kb-off', desc: '关闭 KB 路由总闸（cli.enable:false）', argv: ['disable'] },
  { name: 'kb-trace-on', desc: '开启召回 trace（每次召回追加 JSONL）', argv: ['trace-on'] },
  { name: 'kb-trace-off', desc: '关闭召回 trace（回默认态）', argv: ['trace-off'] },
];

/**
 * 解析 x-kb CLI 入口：优先 KB_CLI_PATH override（存在时），再本仓 cli/kb-cli.mjs /
 * skills-def/kb/cli/kb-cli.mjs，退回全局 x-kb（Windows 走 shell）。
 * @param {string} base - 工作目录（cwd）。
 * @returns {{cmd:string, pre:string[], shell:boolean}}
 */
export function resolveKbCli(base) {
  const override = process.env.KB_CLI_PATH;  // 与 CC hook / 全局 CLI 蹦床同源：override 权威
  if (override && existsSync(override)) {
    return { cmd: process.execPath, pre: [override], shell: false };
  }
  const local = [
    resolve(base, 'cli', 'kb-cli.mjs'),
    resolve(base, 'skills-def', 'kb', 'cli', 'kb-cli.mjs'),
  ].find((p) => existsSync(p));
  return local
    ? { cmd: process.execPath, pre: [local], shell: false }
    : { cmd: 'x-kb', pre: [], shell: process.platform === 'win32' };
}

/**
 * 跑一次 x-kb 子命令，收 stdout+stderr（trim）。
 * 测试 seam：KB_CMD_STUB 置位 → 不 spawn、回显子命令（避免测试触真实副作用如 enable 写配置）。
 * @param {string[]} argv - x-kb 子命令参数（如 ['flow','list','--mine'] / ['enable']）。
 * @returns {{ok:boolean, out:string}}
 */
function runKbCli(argv) {
  if (process.env.KB_CMD_STUB !== undefined) return { ok: true, out: `[stub] ${argv.join(' ')}` };
  const base = process.cwd();
  const { cmd, pre, shell } = resolveKbCli(base);
  const r = spawnSync(cmd, [...pre, ...argv], { cwd: base, encoding: 'utf-8', timeout: 8000, shell });
  const out = `${r.stdout || ''}${r.stderr || ''}`.trim();
  return { ok: r.status === 0, out };
}

/** best-effort 通知（ctx.ui.notify 存在才调；调用点另有 try/catch 兜底永不破环）。 @param {any} ctx @param {string} text @param {'info'|'warning'|'error'} level @returns {void} */
function notify(ctx, text, level) {
  if (ctx && ctx.ui && typeof ctx.ui.notify === 'function') ctx.ui.notify(text, level);
}

/**
 * 扫本次回应的全部 messages：量体量 + 认 KB 同步。
 * **只扫 assistant message 的 text/toolCall；toolResult/user 只计体量、不认 marker**（文件内容里的 marker 不是新鲜同步）。
 * @param {any[]} messages - agent_end 给的本次回应 messages（per-loop）。
 * @returns {{volume: number, kbSync: boolean}}
 */
function scanResponse(messages) {
  let volume = 0;
  let kbSync = false;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!m) continue;
    volume += byteLen(m);
    if (m.role === 'assistant' && Array.isArray(m.content)) {
      for (const b of m.content) {
        if (!b || typeof b !== 'object') continue;
        if (b.type === 'text' && KB_MARKER_RE.test(b.text || '')) kbSync = true;
        if (b.type === 'toolCall') {
          const args = safeStringify(b.arguments);
          if (isKbDoctorCommand(args) || isKbSkillPath(args)) kbSync = true;
          if (/^kb-[a-z-]+$/.test(String(b.name || ''))) kbSync = true;
        }
      }
    }
    // role==='toolResult' / 'user' → 只累加 volume，绝不扫 marker
  }
  return { volume, kbSync };
}

/** 渲染注入文案（与 CC adapter 同口径）。 */
function renderInjection(injection) {
  const base =
    '事实：自上次显式同步 KB 路由状态以来，已流过较多与 KB 无关的上下文，路由状态可能已过期。' +
    '若接下来要依赖仓库的规则/计划/决策/路由，建议先再入 kb-routing 同步当前状态';
  const tail = injection.level >= 2 ? '（已多次提示仍未同步，强烈建议先同步再继续）。' : '。';
  return clip(base + tail, MAX_INJECT_CHARS);
}

/**
 * 读取 x-kb CLI JSON：优先本仓 CLI（cli/kb-cli.mjs / skills-def/kb/cli/kb-cli.mjs），退回全局 x-kb。
 * spawn 时带 X_KB_SOURCE=hook + X_KB_EVENT=context，供 recall-trace 记 source:hook（被动注入归因，与 CC 对齐）。
 * 测试 seam 由 stubEnv 指定；环境变量给定 JSON 时直接用、跳过 spawn。
 * 任何失败/异常 → null（调用方降级为不注入，永不破环）。
 *
 * @param {string[]} args CLI 参数。
 * @param {string} stubEnv 测试 seam 环境变量名。
 * @returns {unknown|null}
 */
function fetchKbJson(args, stubEnv) {
  try {
    const stub = process.env[stubEnv];
    if (stub !== undefined) return JSON.parse(stub);
    const base = process.cwd();                    // pi 跑在仓库里，cwd = 仓根
    const env = { ...process.env, X_KB_SOURCE: 'hook', X_KB_EVENT: 'context' };
    const { cmd, pre, shell } = resolveKbCli(base); // 与命令 handler 共用同一解析（cli/kb-cli.mjs → 全局 x-kb）
    const r = spawnSync(cmd, [...pre, ...args], { cwd: base, encoding: 'utf-8', timeout: 8000, env, shell });
    if (r.status !== 0 || !r.stdout || !r.stdout.trim()) return null;
    return JSON.parse(r.stdout);
  } catch { return null; }
}

// —— 持久化（appendEntry / getEntries）——

/** appendEntry 持久化 state（best-effort，绝不抛）。 @param {any} pi @param {object} state @returns {void} */
function persist(pi, state) {
  try { if (typeof pi.appendEntry === 'function') pi.appendEntry(STATE_ENTRY_TYPE, state); }
  catch (e) { dbg('persist ERR ' + (e && e.message)); }
}

/** 从 session entries 重建 state：取最后一条本扩展的持久条目。 @param {any} ctx @returns {object|null} */
function loadState(ctx) {
  try {
    const sm = ctx && ctx.sessionManager;
    const entries = sm && typeof sm.getEntries === 'function' ? sm.getEntries() : null;
    if (!Array.isArray(entries)) return null;
    // 兼容两种条目形态：{customType,data} 或 {type:'custom',customType,data}
    for (let i = entries.length - 1; i >= 0; i--) {
      const e = entries[i];
      if (e && e.customType === STATE_ENTRY_TYPE && e.data) return e.data;
    }
    return null;
  } catch (e) { dbg('loadState ERR ' + (e && e.message)); return null; }
}

// —— 观测 / 配置 / 工具 ——

/** 读 env 阈值覆盖（demo/标定）；缺省走 core 默认。 @returns {{thresholds?: number[]}} */
function readConfig() {
  const cfg = {};
  const t = process.env.KB_DEBT_THRESHOLDS;
  if (t) {
    const arr = String(t).split(',').map((x) => Number(x.trim())).filter((n) => Number.isFinite(n) && n > 0);
    if (arr.length) cfg.thresholds = arr;
  }
  return cfg;
}

/** 日志文件路径（KB_DEBT_LOG 覆盖，缺省 <tmpdir>/kb-debt/pi-inject.log）。 @returns {string} */
function logFile() { return process.env.KB_DEBT_LOG || resolve(tmpdir(), 'kb-debt', 'pi-inject.log'); }
/** 注入记录追加到日志（观测 seam，best-effort）。 @param {object} injection @returns {void} */
function logInjection(injection) {
  writeLog(`${new Date().toISOString()} [pi] L${injection.level} tick=${injection.tick} debt=${injection.kbDebt} sinceSync=${injection.ticksSinceSync}`);
}
/** DEBUG 决策日志（仅 KB_DEBT_DEBUG 置位时）。 @param {string} m @returns {void} */
function dbg(m) { if (process.env.KB_DEBT_DEBUG) writeLog(`${new Date().toISOString()} [pi:dbg] ${m}`); }
/** 写一行到日志文件（best-effort，绝不抛）。 @param {string} line @returns {void} */
function writeLog(line) {
  try { const f = logFile(); mkdirSync(dirname(f), { recursive: true }); appendFileSync(f, line + '\n'); }
  catch { /* ignore */ }
}

/** 安全 JSON 序列化（防环）。 @param {unknown} v @returns {string} */
function safeStringify(v) { try { return JSON.stringify(v); } catch { return String(v); } }
/** 任意值的 UTF-8 字节长度（量上下文体量）。 @param {unknown} v @returns {number} */
function byteLen(v) { try { return Buffer.byteLength(safeStringify(v), 'utf-8'); } catch { return 0; } }
/** 截断到 n 字符。 @param {string} s @param {number} n @returns {string} */
function clip(s, n) { return s.length <= n ? s : s.slice(0, n); }
