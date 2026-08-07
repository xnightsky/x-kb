#!/usr/bin/env node
/*
 * kb-debt-hook.mjs — Claude Code adapter：bootstrap 注入、flow 硬闸与 Stop 路由债检查。
 * @module extension/claude/kb-debt-hook
 *
 * ── 它在 Claude Code 里怎么接进交互流程 ──────────────────────────────────
 *
 *   SessionStart 注入 CLI 当前 core + 候选场景 bootstrap（会话级、一次）；AI/调用方仍负责选择。
 *   PreToolUse(Bash) 只在未通过 hook gate 时阻止标准 flow next，不拦诊断、修复或其它工具。
 *   Stop 在回合末检查路由债与停滞实例，延续既有状态落盘协议。
 *
 *     CC hook 事件
 *          │  stdin JSON: {session_id, transcript_path, cwd, ...}
 *          ▼
 *     kb-debt-hook（本脚本，新子进程，按 hook_event_name 分发）
 *          │  ① 读状态（上次的债 + 已处理行数 lastLines + 上次 sync marker mtime）
 *          │  ② 解析 transcript 自 lastLines 起的增量条目：只量 volume
 *          │  ③ 读 CLI 同步标记（<KB_FLOW_DIR 或 tmpdir()/kb-flow>/<会话键>.sync）的 mtime 作为 kbSync 信号
 *          │  ④ 调纯核心 evaluateKbDebt({volume, kbSync}) 算漂移；调 evaluateFlowStall 看是否有实例挂着未推进
 *          │  ⑤ 回写状态（含新 lastLines / lastMarkerMtime / flowSeen）
 *          ▼
 *     命中注入？
 *      ├─ 否 ─► 无输出（恒 exit 0）
 *      └─ 是 ─► stdout {hookSpecificOutput:{additionalContext}}（staleness 受 EMIT_STALENESS 闸门；催办默认开）
 *               CC 包成 system-reminder 塞进「下一回合」——聊天界面看不见、模型看得见，即「再链接」落点
 *
 *   kbSync（同步/被触发）只认一个确定性来源：
 *     ① CLI 调用时写的 sync 标记（.sync 文件）mtime 变化。
 *   原 transcript role/type 探针已退役：2026-06-16 实测全仓 81 处 **[kb-*]** 文档字面量导致误归零；
 *   根治放在 CLI 侧——每次真实 KB 动作写 sync 标记，hook 只看 mtime 变化，不再扫 transcript 文本。
 *
 *   arm 语义（core）：计数器休眠到首个 kbSync（KB 路由被触发过一次）才开启——没 engage 过 KB 就没有可漂移的基准、不提醒；
 *   之后每次 marker mtime 变化都再同步归零、再武装；漂移按回合体量累加，到点提醒「离开 KB 已久、建议再入」。
 *
 *   催办：扫描 <KB_FLOW_DIR>/<会话键>/<实例>.json 的 mtime，连续 stallTicks 个 Stop 检查点未变则提醒「实例挂着未推进」，
 *   默认启用（KB_FLOW_NUDGE=0 关闭）。精度高：只针对真活跃的链路，不骚扰无 flow 的普通会话。
 *
 *   恒 exit 0（hook 绝不阻塞会话）
 *   状态落盘仿 kb-flow.mjs：<os.tmpdir>/kb-debt/<session_id>.json，按会话隔离、TTL 自然淘汰
 *   测试 seam：KB_DEBT_STATE（单文件）/ KB_DEBT_DIR（基目录）/ KB_DEBT_SESSION（会话键）
 *   demo/标定 seam：KB_DEBT_THRESHOLDS="L1,L2"（字节，调低即易触发，如 `KB_DEBT_THRESHOLDS=2048 claude`）
 *   adapter seam：KB_DEBT_ADAPTER（缺省 'claude'）——本脚本同时是 Codex 的 delegate
 *   （extension/codex/kb-codex-hook.mjs 委托本文件并下发 KB_DEBT_ADAPTER=codex），
 *   投影查询（injection-policy --adapter）与断链告警归属列（WARN <adapter>.<kind>）都跟随该值。
 *   观测 seam：KB_DEBT_DEBUG（stderr 打决策）；每次注入追加一行到 <stateDir>/inject.log（走查 tail 它）
 *
 *   官方硬约束（实读 CC hooks 文档）：additionalContext ≤10,000 字符；必须陈述句不可命令式；
 *   mid-session resume 会 replay 旧文本 → 文案不放会过期的 tick/timestamp、用定性措辞
 *   跨缓存稳健：本脚本随插件复制到 ~/.claude/plugins/cache/，../core 在插件根（extension/）内随之到位；
 *   x-kb 在插件根外，L2 贴状态 / 催办按 payload.cwd 相对路径定位（hook 跑在仓库里）
 *
 * @behavior 命中注入
 *   Given 债越阈且过冷却 或 有实例停滞 When 回合末触发 Then stdout 出 hookSpecificOutput.additionalContext（陈述句）、exit 0
 * @behavior 归零不注入
 *   Given 本回合 sync 标记 mtime 变化 When 触发 Then 债清零、无 stdout 注入、exit 0
 * @behavior 催办触发
 *   Given 活跃 flow 实例 mtime 连续 stallTicks 检查点未变 When 触发 Then 提醒挂着未推进、建议 pump/abort
 * @behavior 永不阻塞
 *   Given 任意异常（坏 JSON / 读写失败 / 无 stdin / 无 transcript）When 触发 Then 吞错、无注入、exit 0
 */

import { readFileSync, writeFileSync, appendFileSync, existsSync, rmSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { evaluateKbDebt, evaluateFlowStall } from '../core/kb-debt-core.mjs';
import {
  buildContextOutput,
  buildPreToolDecision,
  isFlowNextCommand,
} from './kb-hook-events.mjs';
import { wrapTag } from '../core/kb-tag.mjs';
import { isConfigDriveBroken, stalenessReducerConfig, stalenessVolume, nudgeConfig, classifyInjectionLoad, configDriveBrokenNote, injectionModelArgs } from '../core/kb-injection-consume.mjs';

const DEBUG = !!process.env.KB_DEBT_DEBUG;     // 置任意值 → 把内部决策/异常打到 stderr（不影响 stdout 注入契约）
const STATE_TTL_MS = 24 * 60 * 60 * 1000;      // 24h 未改动即惰性淘汰（仿 kb-flow）
const MAX_INJECT_CHARS = 9000;                 // 压在 additionalContext 10k 硬上限内
const TAG_OVERHEAD = 64;                        // <x-kb …>\n … \n</x-kb> 标签脚手架预留：先 clip body 再包，保闭合 tag 不被截
// kb-debt 的 staleness 提醒由投影 mode + env 共同决定（三态），见 Staleness 分支里 stalenessEmit 的具体判定。
// 本次 hook 事件名——spawn 召回 CLI 子进程时随 env 下发，给 CLI 侧 trace 打「被动/hook 归因」。
// 模块级而非层层传参：两个 spawn 助手（runKbCliJson / runChainsStatus）都要读，且只在 main 内一次性置值。
let HOOK_EVENT = null;

/** 本 delegate 服务的注入 adapter：claude 宿主直跑缺省 'claude'；codex wrapper 下发 'codex'。 */
const DEBT_ADAPTER = process.env.KB_DEBT_ADAPTER || 'claude';
/** 本 delegate（claude 直跑 / codex 委托共用）已接、需查配置驱动断链的 kind。 */
const DELEGATE_INJECTION_KINDS = Object.freeze(['bootstrap', 'menu', 'flowGate', 'staleness', 'nudge']);
/** 投影 kinds 进程内缓存：undefined=未载；null=载过但不可用→全 kind 退回现状（恒发）。 */
let injectionKinds;

/** 主流程：恒 exit 0，任何异常静默吞掉。 @returns {void} */
function main() {
  try {
    const payload = readStdinJson();            // CC 回合末喂的 stdin JSON：{session_id, transcript_path, cwd, ...}
    if (!payload) return done();                // 无 stdin / 坏 JSON → 静默 exit 0（健壮性：永不阻塞会话）
    const eventName = payload.hook_event_name || 'Stop';
    HOOK_EVENT = eventName;                      // 供 spawn 助手给召回 CLI 子进程打 X_KB_SOURCE=hook / X_KB_EVENT

    if (eventName === 'SessionStart') {           // bootstrap 只在会话开始注一次；UPS 不再重注
      // 配置驱动：投影关 bootstrap → 整段跳过（含 bootstrap 主路和 menu 降级支路）
      if (!shouldEmit(payload.cwd, 'bootstrap', payload.session_id)) return done();
      const core = runKbCliJson(payload.cwd, ['skills', 'get', 'core', '--json'], payload.session_id);
      const menu = runKbCliJson(payload.cwd, ['scenarios', '--json'], payload.session_id);
      const output = buildContextOutput(eventName, { core, menu, allowMenu: shouldEmit(payload.cwd, 'menu', payload.session_id) });
      if (output) process.stdout.write(JSON.stringify(output));
      return done();
    }

    if (eventName === 'PreToolUse') {
      if (payload.tool_name === 'Bash' && isFlowNextCommand(payload.tool_input?.command)) {
        if (!shouldEmit(payload.cwd, 'flowGate', payload.session_id)) return done();
        const attention = runKbCliJson(payload.cwd, ['attention', '--status', '--json'], payload.session_id);
        const decision = buildPreToolDecision(payload, attention);
        if (decision) process.stdout.write(JSON.stringify(decision));
      }
      return done();
    }

    if (eventName !== 'Stop') return done();

    const sessionId = payload.session_id || process.env.KB_DEBT_SESSION || 'default'; // 会话隔离键：真实跑用 CC 的 session_id；测试用 env 覆盖
    const stateFile = resolveStateFile(sessionId); // ① 该会话的债状态落盘路径（<tmpdir>/kb-debt/<sid>.json）
    pruneStale(stateFile);                      // 顺手惰性淘汰「其它」会话的过期状态文件（TTL，不阻塞）

    const prev = readState(stateFile) || {};    // 上次状态 {tick, armed, kbDebt, reminderLevel, lastLines, lastMarkerMtime, flowSeen}；首次为 {} → core 用 DEFAULT_STATE 兜底
    const fromLine = typeof prev.lastLines === 'number' ? prev.lastLines : 0; // 增量游标 = 上次已处理到的 transcript 行号
    const { volume, lineCount } = scanTranscript(payload.transcript_path, fromLine); // ② 只扫「新增行」：量体量 volume

    const { kbSync, markerMtime } = detectSyncMarker(sessionId, prev.lastMarkerMtime); // ③ 读 CLI sync 标记 mtime 作为同步信号

    // ── staleness 模式判定（配置驱动 + env 压制） ──
    const stalePolicy = kindPolicy(payload.cwd, 'staleness', payload.session_id);
    // 无投影 → staleMode 为 null：既不等于 'off'（故记账照跑，与迁移前一致），也不等于 'emit'（故不发）。
    // 「退回现状」对本 kind 不是「恒发」：claude 的 staleness **迁移前默认关**
    // （原 EMIT_STALENESS = KB_DEBT_EMIT === '1'），与 bootstrap/menu/flowGate 那三个默认开的 kind 相反。
    // 若这里 fallback 到 'emit'，断链时反会把关了很久的 staleness 悄悄打开——恰在投影已失效、
    // 最不该有惊喜的场景。用例 19 钉死这条。
    const staleMode = (stalePolicy && stalePolicy.mode) || null;
    const envEmit = process.env.KB_DEBT_EMIT;
    // 三态 env：=== '1' 强制发；有定义但不等于 '1' 强制不发；未定义跟随投影模式（无投影即不发）
    const stalenessEmit = envEmit === '1' ? true : envEmit !== undefined ? false : staleMode === 'emit';

    let nextState;
    let injection = null;

    if (staleMode === 'off') {
      // off：不评估、不记账、不发；tick 不递增（缺失时用 0，与 DEFAULT_STATE 一致）；但 lastLines 游标仍推进（I/O 事实非记账语义）
      nextState = { ...prev, tick: prev.tick ?? 0 };
      injection = null;
    } else {
      // emit / shadow：评估 + 记账
      const staleCfg = { ...stalenessReducerConfig(stalePolicy), ...readConfig() }; // 投影阈值优先 env 压过
      const adjustedVolume = stalenessVolume(stalePolicy, volume); // 按投影 volumeUnit 折算
      const result = evaluateKbDebt(prev, { volume: adjustedVolume, kbSync }, staleCfg);
      nextState = result.nextState;
      injection = result.injection;
    }
    nextState.lastLines = lineCount;            // 推进增量游标（下回合从这行续扫，不重扫历史）
    if (markerMtime != null) nextState.lastMarkerMtime = markerMtime; // 记录本次 marker mtime 供下回合比较

    // 催办：扫描本会话 flow 实例目录，看是否有链路挂着未推进（不受 staleness mode 影响）
    const parts = [];                           // 本回合要注入的文本段（staleness + 催办可拼接）
    let stalled = [];                           // 声明在分支外：DEBUG 日志与两个分支都要读（块内 const 曾致 DEBUG 开启即 ReferenceError 静默吞注入）

    // ── nudge 模式判定（配置驱动 + env 压制） ──
    const nudgePolicy = kindPolicy(payload.cwd, 'nudge', payload.session_id);
    const nudgePolicyMode = (nudgePolicy && nudgePolicy.mode) || null;
    const envNudge = process.env.KB_FLOW_NUDGE;
    // 三态 env：=== '0' → 强制不发且不评估；有定义但不等于 '0' → 强制评估且发；未定义 → 跟随投影 mode
    // fallback 方向与 staleness 相反：迁移前默认开，故无投影时退回「评估且发」
    let nudgeActive = false;  // 是否评估（调 evaluateFlowStall + 写 flowSeen）
    let nudgeEmit = false;    // 是否把催办文本推给模型

    if (envNudge === '0') {
      // 强制不发且不评估（保持迁移前行为：整段跳过）
      nudgeActive = false;
      nudgeEmit = false;
    } else if (envNudge !== undefined) {
      // 有定义但不等于 '0' → 强制评估且发，压过投影
      nudgeActive = true;
      nudgeEmit = true;
    } else {
      // 未定义 → 跟随投影 mode；无投影时退回 emit（迁移前默认开）
      const nudgeMode = nudgePolicyMode || 'emit';
      nudgeActive = nudgeMode !== 'off';
      nudgeEmit = nudgeMode === 'emit';
    }

    if (nudgeActive) {
      const nudgeCfg = { ...nudgeConfig(nudgePolicy), ...readConfig() };
      const instances = readFlowInstances(sessionId);
      const stall = evaluateFlowStall(prev.flowSeen, instances, nudgeCfg);
      stalled = stall.stalled;
      nextState.flowSeen = stall.nextSeen;

      // 注意 logInjection 与 renderNudge 同受 nudgeEmit 门控：inject.log 的语义是
      // 「每次**真注入**追加一行」（见文件头观测 seam）。shadow 态照常评估记账、但没推给模型，
      // 若此处只看 stalled 就会往审计日志写下并未发生的注入。与 staleness 侧
      // （injection && stalenessEmit 双条件）保持对称。
      if (nudgeEmit && stalled.length > 0) {
        parts.push(renderNudge(stalled, payload));
        logInjection(stateFile, { level: 'nudge', tick: nextState.tick, kbDebt: 0, ticksSinceSync: nextState.tick - nextState.lastKbSyncTick }, sessionId);
      }
    }

    writeState(stateFile, nextState);         // 两条路径都必须调用 writeState——staleness 的记账不能因为 nudge 关掉而丢

    if (injection && stalenessEmit) {
      parts.push(renderInjection(injection, payload)); // 渲染 L1（定性提醒）/ L2（贴 chains --status 真状态）陈述句文案
      logInjection(stateFile, injection, sessionId);
    }

    if (DEBUG) {                                // 观测 seam：KB_DEBT_DEBUG 置任意值 → 把本回合决策打到 stderr（不污染 stdout 注入契约）
      console.error('[kb-debt] lines=%d→%d volume=%d kbSync=%s | tick=%d armed=%s debt=%d level=%d inject=%s stalled=%j',
        fromLine, lineCount, volume, kbSync, nextState.tick, nextState.armed, nextState.kbDebt, nextState.reminderLevel,
        injection ? `L${injection.level}` : 'no', stalled || []);
    }

    if (parts.length > 0) {
      const text = clip(parts.join('\n\n'), MAX_INJECT_CHARS);
      // 唯一一处 stdout：CC 收到此 JSON 后包成 system-reminder 塞进「下一回合」——聊天界面看不见、模型看得见
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'Stop', additionalContext: text } }));
    }
  } catch (e) {
    if (DEBUG) console.error('[kb-debt] error:', e && e.stack ? e.stack : e); // 任何异常都吞掉（仅 DEBUG 打印）——@behavior 永不阻塞
  }
  done();                                       // 无论命中与否，恒 exit 0
}

/** 恒零退出。 @returns {never} */
function done() { process.exit(0); }

// ── 配置驱动投影（进程内缓存：每次 hook 触发都是全新进程，模块级变量即为一次调用缓存）─────

/**
 * 载入 injection-policy 投影 kinds：spawn `injection-policy --adapter <DEBT_ADAPTER> --json` 取投影。
 * adapter 列由 env KB_DEBT_ADAPTER 决定（缺省 'claude'；codex wrapper 下发 'codex'）。
 * 加载后遍历 DELEGATE_INJECTION_KINDS，对每个 isConfigDriveBroken 为 true 的写一行断链告警到日志（不受 DEBUG 门控）。
 * 断链告警区分两种成因：投影不可用（kinds 缺失）与拓扑无 injection 配置块（configPresent===false）。
 * 告警归属列跟随 DEBT_ADAPTER（WARN <adapter>.<kind>），不再一律记为 claude.*。
 * @param {string|undefined} cwd
 * @param {string|undefined} sessionId - CC 会话 id。注意：本 adapter 的 runKbCliJson 第三参是
 *   **sessionId**（→ KB_FLOW_SESSION），与 kimi adapter 的同名函数（第三参是 event）语义不同，
 *   照抄会给子进程捏造出假的 flow 桶键。事件归因由模块级 HOOK_EVENT → X_KB_EVENT 自动承担，无需传参。
 * @returns {object|null} 投影的 kinds 或 null（null → 调用方退回硬编码现状，永不破环）
 */
function loadInjectionKinds(cwd, sessionId) {
  const probe = loadInjectionProbe(cwd, ['injection-policy', '--adapter', DEBT_ADAPTER, ...injectionModelArgs(), '--json'], sessionId);
  const loadKind = classifyInjectionLoad(probe);
  const kinds = (probe.parsed && probe.parsed.kinds) || null;
  const configPresent = probe.parsed ? probe.parsed.configPresent !== false : true;
  const note = configDriveBrokenNote(loadKind);  // null when 'ok'
  for (const kind of DELEGATE_INJECTION_KINDS) {
    if (isConfigDriveBroken(DEBT_ADAPTER, kind, kinds && kinds[kind], configPresent)) {
      const message = note ? note.message : configDriveBrokenNote('projection-partial').message;
      writeLog(`${new Date().toISOString()} [${DEBT_ADAPTER}] WARN config-drive-broken ${DEBT_ADAPTER}.${kind} — ${message}。查：x-kb injection-policy --adapter ${DEBT_ADAPTER} --json`);
    }
  }
  return kinds;
}

/**
 * 载入 injection-policy 的**原始信号**（供 classifyInjectionLoad 分成因桶）。
 * 与 runKbCliJson 不同：exit≠0 时**保留** stdout body（CLI 的 `{ok:false, errors}` 就在里面），
 * 才能把「此 cwd 无拓扑」（CLI 报「拓扑文件不存在」exit 1）与「CLI 真不可达」分开——否则二者
 * 都塌成 proj===null、只能报「投影不可用·改 .kb-topology.yaml」（该文件根本不存在，误导）。
 * CLI 解析与 runKbCliJson 同源（KB_CLI_PATH 覆盖 → 本仓 candidates → 全局 x-kb）。
 * @param {string|undefined} cwd
 * @param {string[]} args
 * @param {string|undefined} sessionId
 * @returns {{spawnThrew?:boolean, status?:number|null, parsed:object|null}}
 */
function loadInjectionProbe(cwd, args, sessionId) {
  try {
    const base = cwd || process.cwd();
    const env = hookSpawnEnv(sessionId);
    const override = process.env.KB_CLI_PATH;
    let result;
    if (override) {
      if (!existsSync(override)) return { spawnThrew: true, status: null, parsed: null };
      result = spawnSync(process.execPath, [override, ...args], { cwd: base, encoding: 'utf-8', timeout: 8000, env });
    } else {
      const candidates = [
        resolve(base, 'cli', 'kb-cli.mjs'),
        resolve(base, 'skills-def', 'kb', 'cli', 'kb-cli.mjs'),
      ];
      const localCli = candidates.find((candidate) => existsSync(candidate));
      result = localCli
        ? spawnSync(process.execPath, [localCli, ...args], { cwd: base, encoding: 'utf-8', timeout: 8000, env })
        : spawnSync('x-kb', args, { cwd: base, encoding: 'utf-8', timeout: 8000, env, shell: process.platform === 'win32' });
    }
    let parsed = null;
    try { parsed = result.stdout && result.stdout.trim() ? JSON.parse(result.stdout) : null; } catch { parsed = null; }
    return { spawnThrew: false, status: result.status, parsed };
  } catch {
    return { spawnThrew: true, status: null, parsed: null };
  }
}

/**
 * 取某 kind 的有效策略；进程内只 spawn 一次（模块级变量缓存，含 null）。
 * @param {string|undefined} cwd
 * @param {string} kind - bootstrap | menu
 * @param {string|undefined} sessionId - CC 会话 id（透传给 runKbCliJson，见 loadInjectionKinds 注意事项）。
 * @returns {object|null} 该 kind 的有效策略；null=投影不可用或未含该 kind（调用方退回现状）
 */
function kindPolicy(cwd, kind, sessionId) {
  if (injectionKinds === undefined) injectionKinds = loadInjectionKinds(cwd, sessionId);
  return (injectionKinds && injectionKinds[kind]) || null;
}

/**
 * 该 kind 是否应真发：无投影 → true（退回现状，永不破环）；有投影 → 仅 policy.mode === 'emit'。
 * @param {string|undefined} cwd
 * @param {string} kind
 * @param {string|undefined} sessionId - CC 会话 id（透传给 runKbCliJson，见 loadInjectionKinds 注意事项）。
 * @returns {boolean}
 */
function shouldEmit(cwd, kind, sessionId) {
  const p = kindPolicy(cwd, kind, sessionId);
  return !p || p.mode === 'emit';
}

/**
 * 追加写一行到日志文件（best-effort，绝不抛），不受 DEBUG 门控，用于断链告警等无条件留痕。
 * @param {string} line
 * @returns {void}
 */
function writeLog(line) {
  try {
    const f = process.env.KB_DEBT_LOG || resolve(tmpdir(), 'kb-debt', 'claude-inject.log');
    mkdirSync(dirname(f), { recursive: true });
    appendFileSync(f, line + '\n');
  } catch { /* ignore */ }
}

/** 同步读 stdin 全文并解析 JSON；无输入/坏 JSON → null。 @returns {object|null} */
function readStdinJson() {
  let raw = '';
  try { raw = readFileSync(0, 'utf-8'); } catch { return null; } // fd 0 = stdin；无管道/读失败 → null（不抛）
  if (!raw.trim()) return null;                                  // 空输入 → null（CC 偶发空喂时静默退出）
  try { return JSON.parse(raw); } catch { return null; }         // 坏 JSON → null（绝不让解析异常冒泡）
}

/**
 * 读 env 覆盖（demo/标定用）；缺省则 core 默认。
 * KB_DEBT_THRESHOLDS="40960,81920" 调低可让演示一两步即触发（如 `KB_DEBT_THRESHOLDS=2048 claude`）。
 * @returns {{thresholds?: number[], stallTicks?: number}}
 */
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

/**
 * 读 CLI 同步标记的 mtime，作为 KB 同步信号。
 * 标记存在且 mtime 与上次记录不同（或首次见到）→ kbSync=true；随后把 mtime 写回状态。
 * 标记不存在 → kbSync=false；任何异常都当无标记处理。
 *
 * @param {string} sessionId
 * @param {number|undefined} lastMtime
 * @returns {{kbSync:boolean, markerMtime:number|null}}
 */
function detectSyncMarker(sessionId, lastMtime) {
  const markerPath = resolve(process.env.KB_FLOW_DIR || resolve(tmpdir(), 'kb-flow'), `${sanitize(sessionId)}.sync`);
  try {
    const st = statSync(markerPath);
    const mtimeMs = st.mtimeMs;
    if (lastMtime == null || mtimeMs !== lastMtime) {
      return { kbSync: true, markerMtime: mtimeMs };
    }
    return { kbSync: false, markerMtime: mtimeMs };
  } catch { /* 标记不存在或不可读 → 不同步 */ }
  return { kbSync: false, markerMtime: null };
}

/**
 * 解析 transcript 自 fromLine 起的增量条目：只量上下文体量。
 * 原 role/type 同步探针已退役；同步信号改由 CLI sync 标记提供。
 * fromLine=null（首次）→ 只立基线（volume 0），返回当前总行数。
 * @param {string} path - transcript_path（jsonl）。
 * @param {number|null} fromLine - 上次已处理到的行数。
 * @returns {{volume:number, lineCount:number}}
 */
function scanTranscript(path, fromLine) {
  if (!path) return { volume: 0, lineCount: fromLine }; // 无 transcript 路径 → 零增量、游标原地不动
  let lines;
  // jsonl 按行切（兼容 CRLF）、滤空行；读失败（文件尚未落盘/被占用）→ 零增量，不抛
  try { lines = readFileSync(path, 'utf-8').split(/\r?\n/).filter(Boolean); } catch { return { volume: 0, lineCount: fromLine }; }
  const lineCount = lines.length;
  if (lineCount <= fromLine) return { volume: 0, lineCount }; // 无新增行（游标已到末尾）→ 零增量
  let volume = 0;    // 本回合新增上下文体量（字节累加）
  for (let i = fromLine; i < lineCount; i++) {  // 只遍历 fromLine..end 的「新增」行——增量扫描，绝不重扫历史
    const raw = lines[i];
    volume += Buffer.byteLength(raw, 'utf-8'); // 增量字节 = 上下文距离（漂移体量的度量；用字节而非字符，跨多字节稳定）
  }
  return { volume, lineCount };
}

/** 渲染 staleness 注入文案：整段套 <x-kb cmd=hook kind=staleness>。L2 贴 x-kb chains --status 真状态（raw，marker 由外层边界圈住）。 */
function renderInjection(injection, payload) {
  const budget = MAX_INJECT_CHARS - TAG_OVERHEAD; // 先 clip body 再包 tag，保闭合 tag 不被截
  let body;
  if (injection.level >= 2) {                  // L2 = 升级档：不只提醒，还把当前链路状态贴到高注意力位
    const digest = runChainsStatus(payload.cwd); // raw：整段已被外层 <x-kb> 圈住，不再 stripMarkers
    body = digest
      // 有活跃链路状态 → 把真状态贴到高注意力位
      ? clip(
        '事实：自上次显式同步 KB 路由状态以来，已流过较多与 KB 无关的上下文，路由状态可能已过期。' +
        '以下是当前 KB 链路目录与活跃实例态（x-kb chains --status）：\n\n' + digest,
        budget,
      )
      // digest 为空（当前无活跃链路）→ 给完整陈述句，不留悬空冒号
      : clip(
        '事实：自上次显式同步 KB 路由状态以来，已流过较多与 KB 无关的上下文，路由状态可能已过期' +
        '（x-kb chains --status 当前无输出）。若接下来要依赖仓库的规则/计划/决策/路由，建议先再入 kb-routing 同步当前状态。',
        budget,
      );
  } else {
    body = clip(
      '事实：自上次显式同步 KB 路由状态以来，已流过较多与 KB 无关的上下文，路由状态可能已过期。' +
      '若接下来要依赖仓库的规则/计划/决策/路由，建议先再入 kb-routing 同步当前状态。',
      budget,
    );
  }
  return wrapTag({ cmd: 'hook', kind: 'staleness', body });
}

/** 渲染催办文案：整段套 <x-kb cmd=hook kind=nudge>；有 chains --status 输出则附后（raw）。 */
function renderNudge(stalled, payload) {
  const budget = MAX_INJECT_CHARS - TAG_OVERHEAD;
  const names = stalled.join(', ');
  const digest = runChainsStatus(payload.cwd); // raw：被外层 <x-kb> 圈住
  const base =
    `事实：KB 链路实例 ${names} 已连续多个回合停在同一节点未推进（可能断链）。` +
    '可运行 node skills-def/kb/cli/kb-cli.mjs flow status 查看并 pump（next/amend），或 abort 清链。';
  const body = clip(digest ? base + '\n\n' + digest : base, budget);
  return wrapTag({ cmd: 'hook', kind: 'nudge', body });
}

/**
 * 按 payload.cwd 定位 kb-cli.mjs 并跑 `chains --status` 取活跃链路状态。
 * 先探测 <cwd>/skills-def/kb/cli/kb-cli.mjs（本仓开发布局），再探测 <cwd>/cli/kb-cli.mjs；
 * 找不到/异常返回空串（调用方降级文案）。
 * @returns {string}
 */
function runChainsStatus(cwd) {
  try {
    const base = cwd || process.cwd();         // 按 payload.cwd（hook 跑在仓库里）定位，对插件缓存路径稳健
    const override = process.env.KB_CLI_PATH;   // 与 runKbCliJson / 全局 CLI 蹦床同源：override 权威
    let cli;
    if (override) {
      cli = existsSync(override) ? override : null; // 坏 override → 降级空摘要，不回退候选
    } else {
      cli = [
        resolve(base, 'skills-def', 'kb', 'cli', 'kb-cli.mjs'),
        resolve(base, 'cli', 'kb-cli.mjs'),
      ].find((p) => existsSync(p)) ?? null;
    }
    if (!cli) return '';                       // 找不到 CLI（非本仓/路径变动）→ 空摘要，调用方自会降级文案
    const r = spawnSync(process.execPath, [cli, 'chains', '--status'], { cwd: base, encoding: 'utf-8', timeout: 8000, env: hookSpawnEnv() }); // 8s 超时兜底，绝不卡回合
    return (r.stdout || '').trim();
  } catch { return ''; }                       // 任何 spawn 异常 → 空摘要（不抛）
}

/**
 * 构造 spawn 召回 CLI 子进程的 env：在继承 process.env 之上加「被动/hook 归因」标记，
 * 供 CLI 侧 kb-trace 把该次召回记为 source=hook（缺此标记的直接调用即 manual/主动）。
 * @param {string} [sessionId] - 传入则一并置 KB_FLOW_SESSION（定位对应 flow 实例）。
 * @returns {NodeJS.ProcessEnv}
 */
function hookSpawnEnv(sessionId) {
  const env = { ...process.env, X_KB_SOURCE: 'hook', X_KB_HOST: 'claude' };
  if (HOOK_EVENT) env.X_KB_EVENT = HOOK_EVENT;
  if (sessionId) env.KB_FLOW_SESSION = sessionId;
  return env;
}

/**
 * 定位 x-kb CLI 并读取 JSON 输出。显式 KB_CLI_PATH 优先，便于测试与宿主覆盖。
 *
 * @param {string|undefined} cwd - hook payload 中的仓库工作目录。
 * @param {string[]} args - CLI 参数。
 * @param {string|undefined} sessionId - Claude 会话 id，用于定位对应 flow 实例。
 * @returns {unknown|null} 可解析 JSON；不可用或失败时返回 null。
 */
function runKbCliJson(cwd, args, sessionId) {
  try {
    const base = cwd || process.cwd();
    const env = hookSpawnEnv(sessionId);
    const override = process.env.KB_CLI_PATH;
    if (override) {
      if (!existsSync(override)) return null;
      const result = spawnSync(process.execPath, [override, ...args], {
        cwd: base, encoding: 'utf-8', timeout: 8000, env,
      });
      if (result.status !== 0 || !result.stdout?.trim()) return null;
      return JSON.parse(result.stdout);
    }

    const candidates = [
      resolve(base, 'cli', 'kb-cli.mjs'),
      resolve(base, 'skills-def', 'kb', 'cli', 'kb-cli.mjs'),
    ];
    const localCli = candidates.find((candidate) => existsSync(candidate));
    const result = localCli
      ? spawnSync(process.execPath, [localCli, ...args], { cwd: base, encoding: 'utf-8', timeout: 8000, env })
      : spawnSync('x-kb', args, { cwd: base, encoding: 'utf-8', timeout: 8000, env, shell: process.platform === 'win32' });
    if (result.status !== 0 || !result.stdout?.trim()) return null;
    return JSON.parse(result.stdout);
  } catch {
    return null;
  }
}

/**
 * 读取本会话的 flow 实例目录，返回每个 .json 文件的实例名和 mtimeMs。
 * 坏文件/读失败直接跳过。
 * @param {string} sessionId
 * @returns {{name:string, mtimeMs:number}[]}
 */
function readFlowInstances(sessionId) {
  const instances = [];
  const dir = resolve(process.env.KB_FLOW_DIR || resolve(tmpdir(), 'kb-flow'), sanitize(sessionId));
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

// ── 状态文件 I/O（仿 kb-flow.mjs：tmpdir 隔离 + TTL 淘汰 + 测试 seam）────────────────

/** 解析状态文件路径（测试 seam 优先）。 @param {string} sessionId @returns {string} */
function resolveStateFile(sessionId) {
  if (process.env.KB_DEBT_STATE) return process.env.KB_DEBT_STATE; // 测试 seam 最优先：单文件直接钉死路径
  const dir = process.env.KB_DEBT_DIR || resolve(tmpdir(), 'kb-debt'); // 次选 KB_DEBT_DIR；缺省落 <tmpdir>/kb-debt
  return resolve(dir, `${sanitize(sessionId)}.json`); // 每会话一个 <sid>.json，互不串扰
}
/** 会话键消毒（防路径穿越/非法文件名）。 @param {string} s @returns {string} */
const sanitize = (s) => String(s).replace(/[^a-zA-Z0-9_.-]/g, '_') || 'default'; // 非白名单字符全替 _（挡 ../ 穿越）；空串兜底 default
/** 读状态；缺省/坏文件 → null。 @param {string} f @returns {object|null} */
const readState = (f) => { try { return existsSync(f) ? JSON.parse(readFileSync(f, 'utf-8')) : null; } catch { return null; } }; // 坏 JSON 也吞成 null → 当首次跑（自愈）
/** 写状态（best-effort，失败不抛）。 @param {string} f @param {object} s @returns {void} */
const writeState = (f, s) => { try { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(s)); } catch { /* ignore */ } }; // 落盘失败（权限/磁盘）不阻塞会话

/** 追加一条注入记录到 <stateDir>/inject.log（观测 seam，best-effort，绝不抛）。 @returns {void} */
function logInjection(stateFile, injection, sessionId) {
  try {
    // 一行一条注入审计：时间 + 会话 + 档位 + tick + 债值 + 距上次同步的回合数（走查时 tail 这个文件）
    const level = typeof injection.level === 'number' ? `L${injection.level}` : injection.level;
    const line = `${new Date().toISOString()} session=${sessionId} ${level} tick=${injection.tick} debt=${injection.kbDebt} sinceSync=${injection.ticksSinceSync}\n`;
    appendFileSync(resolve(dirname(stateFile), 'inject.log'), line); // 与状态文件同目录；append 不覆盖
  } catch { /* ignore */ }                      // 审计失败绝不影响主流程
}

/** 惰性自然淘汰：删 state 目录下超 TTL 未改动的其他会话文件（best-effort）。 @returns {void} */
function pruneStale(stateFile) {
  try {
    const dir = dirname(stateFile);
    if (!existsSync(dir)) return;              // 目录还没建（首次跑）→ 无可淘汰
    const now = Date.now();
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;      // 只看状态文件，跳过 inject.log 等
      const p = resolve(dir, f);
      if (p === stateFile) continue;           // 绝不删「本会话」自己的状态文件
      try { if (now - statSync(p).mtimeMs > STATE_TTL_MS) rmSync(p); } catch { /* ignore */ } // 超 24h 未改动 → 删；单个失败不影响其余
    }
  } catch { /* ignore */ }                      // 整体 best-effort，淘汰失败不阻塞
}

/** 截断到 n 字符。 @param {string} s @param {number} n @returns {string} */
const clip = (s, n) => (s.length <= n ? s : s.slice(0, n));

// 入口放文件末尾：top-level const 助手（sanitize/readState/…）非提升，main 须在它们初始化后才跑（避免 TDZ）
main();
