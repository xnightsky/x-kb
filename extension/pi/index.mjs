/*
 * index.mjs — KB 路由债再同步注入 · Pi adapter（进程内 extension：agent_end 检查点 + context 注入 + appendEntry 持久化）
 * @module skills-def/kb/extension/pi/index
 * 设计依据 skills-def/kb/docs/design/2026-06-16-kb-routing-hook-resync-injection.md
 *
 * 除注入外还担一件（契约见 docs/architecture/injection-contract.md）：
 *   ① pi 会话键：session_start 注 KB_FLOW_SESSION=pi-<getSessionId()>（尊重外部值），令 flow 状态真按 pi 会话隔离（否则全塌 'default' 桶）。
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
import { resolve, dirname, basename } from 'node:path';
import { appendFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { evaluateKbDebt, evaluateFlowStall, KB_MARKER_RE, isKbDoctorCommand, isKbSkillPath } from '../core/kb-debt-core.mjs';
import { stalenessReducerConfig, stalenessVolume, nudgeConfig, isConfigDriveBroken, classifyInjectionLoad, configDriveBrokenNote, injectionModelArgs } from '../core/kb-injection-consume.mjs';
import { buildPreToolDecision } from '../core/kb-gate.mjs';
import { wrapTag } from '../core/kb-tag.mjs';
import { renderBootstrap, renderScenarioMenu } from '../core/kb-menu.mjs';
import { normalizeReadPath, collectMdReadPaths, upsertReadLog, markReadGated, decideReadGate, renderReadAnchor } from '../core/kb-readanchor-core.mjs';

const MAX_INJECT_CHARS = 9000;       // 与 CC 侧对齐的注入体量上限
/** pi adapter 已接线、需查配置驱动断链的 kind。 */
const PI_INJECTION_KINDS = Object.freeze(['bootstrap', 'menu', 'staleness', 'nudge', 'flowGate', 'readanchor', 'readGate']);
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
  /** 本会话缓存的注入投影 kinds（undefined=未载；null=载过但不可用→全 kind 退回现状）。 @type {object|null|undefined} */
  let injectionKinds;
  /**
   * 取某 kind 的有效策略；会话内只 spawn 一次并缓存（含 null）。
   * @param {string} kind - bootstrap | menu | staleness
   * @returns {object|null} 该 kind 的有效策略；null=投影不可用或未含该 kind（调用方退回现状）
   */
  const kindPolicy = (kind) => {
    if (injectionKinds === undefined) injectionKinds = loadInjectionKinds();
    return (injectionKinds && injectionKinds[kind]) || null;
  };
  /** 该 kind 是否应真发：无投影=现状（恒发）；有投影=仅 mode==='emit'。 */
  const shouldEmit = (kind) => { const p = kindPolicy(kind); return !p || p.mode === 'emit'; };
  /** 新增 kind（readanchor/readGate）的三态：fallback=off（投影失效时悄悄开启才是惊喜，设计「配置开关」节）。 */
  const newKindMode = (kind) => { const p = kindPolicy(kind); return p ? p.mode : 'off'; };

  // pi 不给子进程注 session id（无 CLAUDE_CODE_SESSION_ID）→ flow 状态会全塌进 'default' 桶（多 pi 会话互相看到）。
  // 工厂加载时捕获外部已设值：非空则一律尊重（用户显式指定优先），否则 session_start 用 pi 稳定 sessionId 注入。
  const EXTERNAL_FLOW_SESSION = process.env.KB_FLOW_SESSION;

  dbg('extension loaded');

  // —— 跨进程/resume 持久：session_start 时重建 state + 注 KB_FLOW_SESSION（pi -p 每次新进程，闭包不跨进程）——
  pi.on('session_start', (event, ctx) => {
    try {
      // pi 会话键：单进程内 bash 工具继承 process.env，模型跑的 flow start/next 与 x-kb flow list --mine 读取同键 → 真·按 pi 会话隔离。
      const sid = ctx && ctx.sessionManager && typeof ctx.sessionManager.getSessionId === 'function' ? ctx.sessionManager.getSessionId() : null;
      if (!EXTERNAL_FLOW_SESSION && sid) process.env.KB_FLOW_SESSION = `pi-${sid}`;
      state = loadState(ctx);
      dbg(`session_start reason=${event && event.reason} flowSession=${process.env.KB_FLOW_SESSION || '(none)'} restored=${state ? JSON.stringify(state) : 'none'}`);
    } catch (e) { dbg('session_start ERR ' + (e && e.message)); }
  });

  // —— session_compact：compaction 后置位，readanchor 在下一次 context 注「已读指针清单」（注一次即清）——
  pi.on('session_compact', (_event) => {
    try {
      if (newKindMode('readanchor') === 'off') { dbg('session_compact: readanchor off'); return; }
      state = state || {};
      state.compactedPending = true;
      persist(pi, state);
      dbg('session_compact: compactedPending=true');
    } catch (e) { dbg('session_compact ERR ' + (e && e.message)); }
  });

  // —— 检查点（粗粒度）：每次用户回应末，扫新 messages 做一次判定 ——
  pi.on('agent_end', (event, _ctx) => {
    try {
      // —— readLog 采集（readanchor/readGate 数据地基；与 staleness 判定独立，off 才跳过）——
      if (newKindMode('readanchor') !== 'off' || newKindMode('readGate') !== 'off') {
        const msgs = Array.isArray(event && event.messages) ? event.messages : [];
        const paths = collectMdReadPaths(msgs, process.cwd());
        if (paths.length) {
          state = state || {};
          const now = Date.now();
          let log = state.readLog || {};
          for (const p of paths) {
            const st = statMtime(p);
            if (st) log = upsertReadLog(log, p, st.mtimeMs, now);
          }
          state.readLog = log;
          persist(pi, state);
          dbg(`agent_end readLog +=${paths.length} size=${Object.keys(log).length}`);
        }
      }
      const stalenessPolicy = kindPolicy('staleness');   // 会话内载一次并缓存（含 null）
      // 投影关（off）→ 整段跳过，不评估、不累债、不持久化
      if (stalenessPolicy && stalenessPolicy.mode === 'off') { dbg('agent_end: staleness off（投影关）'); return; }
      // 实证：agent_end.messages 是**本次回应**的 messages（per-loop，非累积全史）→ 直接扫全部，不做 delta
      const msgs = Array.isArray(event && event.messages) ? event.messages : [];
      const { volume: byteVolume, kbSync } = scanResponse(msgs);
      // 投影可用→按其 volumeUnit/阈值；否则退回现状（字节 + env/DEFAULT）。env(KB_DEBT_THRESHOLDS) 过渡期仍压过投影。
      const volume = stalenessPolicy ? stalenessVolume(stalenessPolicy, byteVolume) : byteVolume;
      const cfg = stalenessPolicy ? { ...stalenessReducerConfig(stalenessPolicy), ...readConfig() } : readConfig();
      const r = evaluateKbDebt(state, { volume, kbSync }, cfg);
      state = r.nextState;
      const emit = !stalenessPolicy || stalenessPolicy.mode === 'emit'; // 无投影=现状(恒 emit)；有投影=按 mode（shadow 照算不推）
      if (r.injection && emit) { state.pending = { level: r.injection.level }; logInjection(r.injection); } // pending 进 state 一起持久化
      persist(pi, state);                     // appendEntry 持久化（armed/debt/level/pending），供下次 --continue/resume 重建
      dbg(`agent_end msgs=${msgs.length} volume=${volume} kbSync=${kbSync} mode=${stalenessPolicy ? stalenessPolicy.mode : 'fallback'} armed=${state.armed} debt=${state.kbDebt} level=${state.reminderLevel} inject=${r.injection && emit ? 'L' + r.injection.level : 'no'}`);
    } catch (e) { dbg('agent_end ERR ' + (e && e.message)); }
  });

  // —— 注入点：下一次 LLM 调用前，把菜单（首轮）/ 债 staleness（pending）塞进可改的 messages 数组 ——
  // 契约见 docs/architecture/injection-contract.md：menu=会话开始一次（会话级、同 skills list）；staleness=回合级越阈才发。
  pi.on('context', (event) => {
    if (!event || !Array.isArray(event.messages)) return;
    try {
      let injected = false;

      // ① 首轮 bootstrap：成败都置标志，完整路径交付 CLI 当前 core + scenarios；core 失败时退到 menu-only
      // 配置驱动：bootstrap/menu 各有独立开关，且**语义不对称**——bootstrap 是主路，menu 只是「core 失败」时的
      // 降级支路（契约 injection-contract 不变量 4）。故关 menu 只掐降级、不影响主路；关 bootstrap 则整段不注。
      // 二者无「记账」语义，故不存在 shadow 态：非 emit 即不发。
      if (!bootstrapInjected && shouldEmit('bootstrap')) {
        bootstrapInjected = true;
        const core = fetchKbJson(['skills', 'get', 'core', '--json'], 'KB_CORE_JSON', 'context');
        const scenarios = fetchKbJson(['scenarios', '--json'], 'KB_MENU_SCENARIOS', 'context');
        const body = renderBootstrap({ core, menu: scenarios });
        const hasMenu = Array.isArray(scenarios) && scenarios.some((item) =>
          item && typeof item.id === 'string' && typeof item.label === 'string')
          && shouldEmit('menu');                    // 降级支路单独受控；关掉则 core 失败时静默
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

      // ③ readanchor：compaction 后注「已读指针清单」（注一次即清）。shadow=照算照记不注；off 不会置位（session_compact 已拦）。
      if (state && state.compactedPending) {
        const mode = newKindMode('readanchor');
        const policy = kindPolicy('readanchor');
        const body = renderReadAnchor(state.readLog || {}, statMtime, { maxEntries: (policy && policy.maxEntries) || undefined });
        if (body && mode === 'emit') {
          const inner = wrapTag({ cmd: 'pi', kind: 'readanchor', body });
          event.messages.push({ role: 'user', content: [{ type: 'text', text: `<system-reminder>${inner}</system-reminder>` }] });
          injected = true;
        }
        writeLog(`${new Date().toISOString()} [pi] readanchor ${mode} chars=${body ? body.length : 0}`);  // shadow 照记（不受 DEBUG 门控）
        state.compactedPending = false;
        persist(pi, state);
        dbg(`context: readanchor ${mode} body=${body ? body.length : 'null'}`);
      }

      // push + return 双保险：emitContext 里 event.messages 别名被返回的 currentMessages，push 已生效；return 兼顾官方 ContextEventResult 契约。
      if (injected) return { messages: event.messages };
    } catch (e) { dbg('context ERR ' + (e && e.message)); }
  });

  // —— nudge：agent_settled（回合格彻底安定后）flow 催办 ——
  // agent_settled 在 "no automatic retry, compaction, or queued continuation will run" 后 fire，
  // 是发起 followUp 续跑的安全时机。
  pi.on('agent_settled', (_event) => {
    try {
      // 第二层防回环：上一轮刚发了 nudge，这次直接清位并跳过后续评估
      if (state && state.nudgeInFlight) {
        state.nudgeInFlight = false;
        persist(pi, state);
        dbg('agent_settled: nudgeInFlight cleared, skip');
        return;
      }

      if (!shouldEmit('nudge')) { dbg('agent_settled: nudge off（投影关）'); return; }

      const sessionKey = process.env.KB_FLOW_SESSION;
      if (!sessionKey) { dbg('agent_settled: no KB_FLOW_SESSION'); return; }

      const nudgePolicy = kindPolicy('nudge');
      const instances = readFlowInstances(sessionKey);
      const stall = evaluateFlowStall(state && state.flowSeen, instances, nudgePolicy ? { ...nudgeConfig(nudgePolicy), ...readConfig() } : readConfig());

      state = state || {};
      state.flowSeen = stall.nextSeen;

      if (stall.stalled.length > 0) {
        const names = stall.stalled.join(', ');
        const nudgeText = `事实：KB 链路实例 ${names} 已连续停留在同一个节点未推进（可能断链）。可运行 x-kb flow status 查看当前状态，通过 flow next 推进链路，或 flow abort 清链。`;
        const body = clip(nudgeText, 9000);
        const wrapped = wrapTag({ cmd: 'pi', kind: 'nudge', v: '1', body });

        state.nudgeInFlight = true;
        persist(pi, state);

        if (typeof pi.sendMessage === 'function') {
          pi.sendMessage(
            { customType: 'kb-nudge', content: wrapped, display: { title: 'KB Nudge' } },
            { deliverAs: 'followUp' },
          );
        }
        dbg(`agent_settled: nudge for ${names}`);
      } else {
        state.nudgeInFlight = false;
        persist(pi, state);
      }
    } catch (e) {
      dbg('agent_settled ERR ' + (e && e.message));
    }
  });

  // —— readGate：重复全文 read 且文件未变 → tool_result 去重（stub 替换全文，对齐 CC 2.1.86+ dedup 软语义：
  //    不拒绝调用、只去重内容；同一 mtime 基准去重一次即放生（gated + retry-release）；shadow=照算照记不替换不标记）——
  pi.on('tool_result', (event) => {
    try {
      if (event.toolName !== 'read') return;
      const mode = newKindMode('readGate');
      if (mode === 'off') return;
      const abs = normalizeReadPath(event.input && event.input.path, process.cwd());
      // paths 作用域：'${REPO_ROOT}' 等已在 topology 加载态展开为绝对路径；'*' = 全量不过滤；
      // 裸相对路径兑底按会话 cwd resolve（不推荐，文档建议 ${REPO_ROOT} 写法）。
      const rawPaths = ((kindPolicy('readGate') || {}).paths || []);
      const roots = rawPaths.includes('*') ? [] : rawPaths.map((e) => resolve(process.cwd(), e));
      const decision = decideReadGate((state && state.readLog) || {}, { ...event.input, path: abs }, statMtime, roots.length ? { scope: roots } : undefined);
      if (decision.update && abs) {
        state = state || {};
        if (decision.update.gated) {
          // 去重一次标记：仅 emit 持久化（shadow 不标记，每次 would-stub 都照记，保测量真值）
          if (mode === 'emit') {
            state.readLog = markReadGated(state.readLog || {}, abs);
            persist(pi, state);
          }
        } else {                                                  // mtime 已变：更新记录（变更复核后新基准，gated 自动清零）
          state.readLog = upsertReadLog(state.readLog || {}, abs, decision.update.mtimeMs, Date.now());
          persist(pi, state);
        }
      }
      if (decision.action === 'stub') {
        writeLog(`${new Date().toISOString()} [pi] readGate ${mode} stub path=${abs}`);  // shadow 照记（不受 DEBUG 门控）
        if (mode === 'emit' && !event.isError) return { content: [{ type: 'text', text: decision.stub }] };
      } else {
        dbg(`tool_result readGate allow why=${decision.why} path=${abs}`);
      }
    } catch (e) { dbg('tool_result ERR ' + (e && e.message)); }
  });

  // —— flow 硬闸：tool_call 时拦未过闸的 x-kb flow next ——
  pi.on('tool_call', (event) => {
    try {
      if (!shouldEmit('flowGate')) return;
      // 只处理 Bash/Shel 工具调用
      if (event.toolName !== 'bash') return;
      // 适配 buildPreToolDecision 期望的 payload 形状
      const payload = { tool_name: 'Bash', tool_input: { command: event.input.command } };
      const attention = fetchKbJson(['attention', '--status', '--json'], 'KB_ATTENTION_JSON', 'tool_call');
      const decision = buildPreToolDecision(payload, attention);
      if (decision) {
        return { block: true, reason: decision.hookSpecificOutput.permissionDecisionReason };
      }
    } catch (e) { dbg('tool_call ERR ' + (e && e.message)); }
  });


}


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
 * spawn 时带 X_KB_SOURCE=hook / X_KB_HOST=pi / X_KB_EVENT=<调用方所在的真实 pi 事件名>，
 * 供 recall-trace 记 source:hook（被动注入归因，与 CC 对齐）。
 * 测试 seam 由 stubEnv 指定；环境变量给定 JSON 时直接用、跳过 spawn。
 * 任何失败/异常 → null（调用方降级为不注入，永不破环）。
 *
 * @param {string[]} args CLI 参数。
 * @param {string} stubEnv 测试 seam 环境变量名。
 * @param {string} event 调用方所在的真实 pi 事件名（context/tool_call/…），落 X_KB_EVENT 归因。
 * @returns {unknown|null}
 */
function fetchKbJson(args, stubEnv, event) {
  try {
    const stub = process.env[stubEnv];
    if (stub !== undefined) return JSON.parse(stub);
    const base = process.cwd();                    // pi 跑在仓库里，cwd = 仓根
    const env = { ...process.env, X_KB_SOURCE: 'hook', X_KB_HOST: 'pi', X_KB_EVENT: event || '' };
    const { cmd, pre, shell } = resolveKbCli(base); // 与命令 handler 共用同一解析（cli/kb-cli.mjs → 全局 x-kb）
    const r = spawnSync(cmd, [...pre, ...args], { cwd: base, encoding: 'utf-8', timeout: 8000, env, shell });
    if (r.status !== 0 || !r.stdout || !r.stdout.trim()) return null;
    return JSON.parse(r.stdout);
  } catch { return null; }
}

/**
 * 载入 injection-policy 的**原始信号**（供 classifyInjectionLoad 分成因桶）。
 * 与 fetchKbJson 不同：exit≠0 时**保留** stdout body（CLI 的 `{ok:false, errors}` 就在里面），
 * 才能把「此 cwd 无拓扑」（CLI 报「拓扑文件不存在」exit 1）与「CLI 真不可达」分开——否则二者
 * 在守卫层都塌成 proj===null、只能报「投影不可用·改 .kb-topology.yaml」（该文件根本不存在，误导）。
 * 测试 seam：KB_INJECTION_PROBE_JSON 直喂原始信号；兼容既有 KB_INJECTION_POLICY_JSON（投影 stub → 包成信号）。
 * @param {string[]} args
 * @returns {{spawnThrew?:boolean, status?:number|null, parsed:object|null}}
 */
function loadInjectionProbe(args) {
  const rawStub = process.env.KB_INJECTION_PROBE_JSON;
  if (rawStub !== undefined) { try { return JSON.parse(rawStub); } catch { return { spawnThrew: true, parsed: null }; } }
  const projStub = process.env.KB_INJECTION_POLICY_JSON;
  if (projStub !== undefined) {
    let parsed = null; try { parsed = JSON.parse(projStub); } catch {}
    return parsed === null ? { status: 1, parsed: null } : { status: 0, parsed };
  }
  try {
    const base = process.cwd();                    // pi 跑在仓库里，cwd = 仓根
    const env = { ...process.env, X_KB_SOURCE: 'hook', X_KB_HOST: 'pi', X_KB_EVENT: 'context' };
    const { cmd, pre, shell } = resolveKbCli(base);
    const r = spawnSync(cmd, [...pre, ...args], { cwd: base, encoding: 'utf-8', timeout: 8000, env, shell });
    let parsed = null; try { parsed = r.stdout && r.stdout.trim() ? JSON.parse(r.stdout) : null; } catch {}
    return { spawnThrew: false, status: r.status, parsed };
  } catch { return { spawnThrew: true, status: null, parsed: null }; }
}

/**
 * 载入 injection-policy 投影 kinds，并把加载失败按成因桶留痕（不受 DEBUG 门控）。
 * 成因：no-topology（此 cwd 未接入 x-kb）/ cli-unreachable（CLI 跑不起来）/ cli-error（CLI 报错）/
 * no-injection-block（有拓扑无 injection 块，②）/ projection-partial（投影缺某格）——各出准确文案。
 * @returns {object|null} 投影的 kinds 或 null（null → 调用方退回现状硬编码，永不破环）
 */
function loadInjectionKinds() {
  const probe = loadInjectionProbe(['injection-policy', '--adapter', 'pi', ...injectionModelArgs(), '--json']);
  const loadKind = classifyInjectionLoad(probe);
  const kinds = (probe.parsed && probe.parsed.kinds) || null;
  const configPresent = probe.parsed ? probe.parsed.configPresent !== false : true;
  const note = configDriveBrokenNote(loadKind);  // null when 'ok'
  // 走 writeLog 而非 dbg：dbg 由 KB_DEBT_DEBUG 门控（生产默认关），那样等于没喊。
  for (const kind of PI_INJECTION_KINDS) {
    if (isConfigDriveBroken('pi', kind, kinds && kinds[kind], configPresent)) {
      const message = note ? note.message : configDriveBrokenNote('projection-partial').message;
      writeLog(`${new Date().toISOString()} [pi] WARN config-drive-broken pi.${kind} — ${message}。查：x-kb injection-policy --adapter pi --json`);
    }
  }
  return kinds;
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

/** 读 env 阈值覆盖（demo/标定）；缺省走 core 默认。 @returns {{thresholds?: number[], stallTicks?: number}} */
function readConfig() {
  const cfg = {};
  const t = process.env.KB_DEBT_THRESHOLDS;
  if (t) {
    const arr = String(t).split(',').map((x) => Number(x.trim())).filter((n) => Number.isFinite(n) && n > 0);
    if (arr.length) cfg.thresholds = arr;
  }
  const s = process.env.KB_DEBT_STALL_TICKS;
  if (s) {
    const n = Number(s);
    if (Number.isFinite(n) && n > 0) cfg.stallTicks = n;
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

/**
 * 读取当前会话的 flow 实例目录，返回每个 .json 文件的实例名和 mtimeMs。
 * 坏文件 / 目录不存在 / 读失败均跳过（永不破环）。
 * @param {string} sessionKey
 * @returns {{name:string, mtimeMs:number}[]}
 */
function readFlowInstances(sessionKey) {
  const instances = [];
  const dir = resolve(process.env.KB_FLOW_DIR || resolve(tmpdir(), 'kb-flow'), sanitize(sessionKey));
  try {
    if (!existsSync(dir)) return instances;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      const p = resolve(dir, f);
      try {
        const st = statSync(p);
        instances.push({ name: basename(f, '.json'), mtimeMs: st.mtimeMs });
      } catch { /* 单个文件失败跳过 */ }
    }
  } catch { /* 目录读失败 → 返回空 */ }
  return instances;
}

/** 会话键消毒（防路径穿越/非法文件名）。 @param {string} s @returns {string} */
const sanitize = (s) => String(s).replace(/[^a-zA-Z0-9_.-]/g, '_') || 'default';

/** 安全 JSON 序列化（防环）。 @param {unknown} v @returns {string} */
function safeStringify(v) { try { return JSON.stringify(v); } catch { return String(v); } }
/** 取文件 mtimeMs（readLog/readGate 的 statFn；取不到 → null，绝不抛）。 @param {string} p @returns {{mtimeMs:number}|null} */
function statMtime(p) { try { return { mtimeMs: statSync(p).mtimeMs }; } catch { return null; } }
/** 任意值的 UTF-8 字节长度（量上下文体量）。 @param {unknown} v @returns {number} */
function byteLen(v) { try { return Buffer.byteLength(safeStringify(v), 'utf-8'); } catch { return 0; } }
/** 截断到 n 字符。 @param {string} s @param {number} n @returns {string} */
function clip(s, n) { return s.length <= n ? s : s.slice(0, n); }
