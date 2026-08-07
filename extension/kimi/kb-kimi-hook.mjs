#!/usr/bin/env node
/*
 * kb-kimi-hook.mjs — Kimi Code adapter：会话级 bootstrap 注入 + flow 硬闸 + Stop 路由债/催办。
 * @module extension/kimi/kb-kimi-hook
 *
 * 设计依据 docs/design/2026-07-17-kimi-code-extension-adapter.md；母设计（一份纯核心 + 每宿主一 adapter）
 * 见 docs/design/2026-06-16-kb-routing-hook-resync-injection.md。
 *
 * ── 它在 Kimi Code 里怎么接进交互流程（实读 kimi-code v0.26.0）──────────────
 *
 *   Kimi command hook（进程外子进程）
 *        │  stdin JSON（snake_case）：{hook_event_name, session_id, cwd, …事件专属}
 *        ▼
 *   kb-kimi-hook（本脚本，按 hook_event_name 分发）
 *        ├─ UserPromptSubmit → bootstrap 注入（事件**每回合 fire**，靠 session_id 键的 state 守卫**收敛成一会话一次**）
 *        │     首回合(state 无 bootstrapped) → 按 payload.cwd 定位仓库 x-kb CLI，取 core + scenarios，
 *        │        renderBootstrap（core 失败退 menu）→ 写 stdout 纯文本（Kimi 追加进上下文）→ 记 state.bootstrapped
 *        │     非首回合(state 已标记) / CLI 缺失 / 非 x-kb 仓 → 无输出（self-gating：per-user 全局插件在任意项目不破环）
 *        └─ PreToolUse(Bash) → flow 硬闸
 *              命中未过闸的 x-kb flow next → stdout 出 {hookSpecificOutput:{permissionDecision:'deny',…}}
 *              （Kimi 阻断该工具并把 reason 写回上下文）；其它留白
 *        └─ Stop → 回合末 staleness 路由债检查 + flow 停滞催办（nudge）
 *              投影驱动：staleness 默认 shadow（照记账不推）、nudge 默认 off（需 opt-in）；无投影 → 不评估不记账不发
 *              命中 → stdout 出同款 deny-JSON（Kimi 阻断 Stop 并把 reason 写回上下文让模型继续）；
 *              staleness 走 turns（Stop payload 无 transcript，每检查点恒 1）；sync 标记与 flow 实例都读
 *              default 桶（KB_FLOW_SESSION || 'default'，绝不用 session_id，见 runKbCliJson 长注释）
 *
 *   为何用 UserPromptSubmit「模拟」SessionStart 的一次性 bootstrap（关键机制，别看漏）：
 *     · Claude 的 SessionStart 一会话 fire 一次 = 天然的"注一次"落点；但 Kimi 的 SessionStart 只观察、
 *       stdout 不注入（实测），可注入事件只有 UserPromptSubmit / PreToolUse / Stop。
 *     · UserPromptSubmit 能注入，但**每个用户回合都 fire**——若每回合都注，模型每条消息都被重塞整份菜单 = 噪声/烧 token。
 *     · 模拟办法 = **per-session 幂等守卫**：state 文件 <tmpdir>/kb-kimi/<session_id>.json 记 bootstrapped。
 *       每回合先读它：已标记→静默透传；未标记(=本会话首回合)→注一次并标记。session_id 由 Kimi 每会话新发，
 *       故新会话=新 state 文件=重注一次。即「每回合事件 + session_id 键 state 守卫 = 收敛成一会话一次」，等价 SessionStart。
 *     · 与 pi「首个 context 注一次」同形；唯一差别：落点在首回合**随**首条用户消息（而非会话开始*前*），模型首轮即见、功能等价。
 *
 *   恒 exit 0（hook 绝不阻塞会话——Kimi 本就 fail-open，本脚本再兜一层）。
 *   CLI 定位：KB_CLI_PATH override 优先，再 <cwd>/cli/kb-cli.mjs 或 <cwd>/skills-def/kb/cli/kb-cli.mjs，退回全局 x-kb。
 *   spawn 带 X_KB_SOURCE=hook / X_KB_EVENT=<事件名>，供 CLI 侧 recall-trace 记「被动/hook 归因」。
 *   会话状态落盘 <tmpdir>/kb-kimi/<session>.json（bootstrap 幂等键）；测试 seam：KB_KIMI_STATE / KB_KIMI_DIR / KB_KIMI_SESSION。
 *   观测 seam：KB_KIMI_DEBUG 置任意值 → 把分发决策打到 stderr（不污染 stdout 注入契约）。
 *
 * @behavior 首轮注入
 *   Given 会话首个 UserPromptSubmit 且 CLI 可用 When 触发 Then stdout 出 <x-kb cmd=kimi …> 正文、记状态、exit 0
 * @behavior 二轮静默
 *   Given 同会话第二个 UserPromptSubmit When 触发 Then 无 stdout（状态已标记）、exit 0
 * @behavior 硬闸
 *   Given PreToolUse 的 Bash flow next 命中未过闸 When 触发 Then stdout 出 permissionDecision:deny、exit 0
 * @behavior 永不阻塞
 *   Given 任意异常（坏 JSON / 无 stdin / CLI 缺失 / 落盘失败）When 任一事件 Then 吞错、无注入、exit 0
 * @behavior 配置驱动-bootstrap 关
 *   Given injection-policy kimi.bootstrap.mode=off When UserPromptSubmit Then stdout 空（不注入）
 * @behavior 配置驱动-menu 关+core 失败
 *   Given injection-policy kimi.menu.mode=off + core 失败 When UserPromptSubmit Then stdout 空（降级支路被掐）
 * @behavior 配置驱动-menu 关但 core 正常
 *   Given injection-policy kimi.menu.mode=off + core 正常 When UserPromptSubmit Then bootstrap 仍正常注入（关 menu 不误伤主路）
 * @behavior 配置驱动-flowGate 关
 *   Given injection-policy kimi.flowGate.mode=off + 命中未过闸 flow next When PreToolUse Then 不 deny、stdout 空
 * @behavior 配置驱动-断链留痕
 *   Given injection-policy CLI 失败且能力矩阵声称配置驱动(kind) When 投影加载 Then KB_KIMI_LOG 含 WARN config-drive-broken（不受 DEBUG 门控）
 * @behavior 配置驱动-零误报
 *   Given 投影正常 When 投影加载 Then KB_KIMI_LOG 无 config-drive-broken
 * @behavior Stop-staleness 越阈阻断
 *   Given injection-policy kimi.staleness.mode=emit 且债越 arm 阈值 When Stop Then stdout 出 deny-JSON 含 <x-kb cmd=hook kind=staleness> 文案
 * @behavior Stop-staleness shadow
 *   Given kimi.staleness.mode=shadow When Stop Then 照记账（tick/kbDebt 递增）但 stdout 空
 * @behavior Stop-kbSync 归零
 *   Given default 桶 sync 标记 mtime 变化 When Stop Then armed/债归零、不注入
 * @behavior Stop-nudge 催办
 *   Given kimi.nudge.mode=emit 且 default 桶实例 mtime 连续 stallTicks 检查点未变 When Stop Then deny-JSON 含 <x-kb cmd=hook kind=nudge> 催办（严格相等只 fire 一次）
 * @behavior Stop-无投影 fallback
 *   Given 投影不可用 When Stop Then staleness/nudge 不评估不记账不发（fallback=现状无）
 * @behavior Stop-state 幂等键保留
 *   Given 会话已 bootstrap When Stop 落盘 Then state 保留 bootstrapped 键（writeState 全量覆盖须展开 prev）
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildBootstrapMessage, buildPreToolDecision, isFlowNextCommand, buildStalenessMessage, buildNudgeMessage, buildStopDecision } from './kb-kimi-events.mjs';
import { evaluateKbDebt, evaluateFlowStall } from '../core/kb-debt-core.mjs';
import { isConfigDriveBroken, stalenessReducerConfig, stalenessVolume, nudgeConfig, classifyInjectionLoad, configDriveBrokenNote, injectionModelArgs } from '../core/kb-injection-consume.mjs';

const DEBUG = !!process.env.KB_KIMI_DEBUG;

/** kimi adapter 已接线、需查配置驱动断链的 kind。 */
const KIMI_INJECTION_KINDS = Object.freeze(['bootstrap', 'menu', 'flowGate', 'staleness', 'nudge']);
/** 投影 kinds 进程内缓存：undefined=未载；null=载过但不可用→全 kind 退回现状（恒发）。 */
let injectionKinds;

/** 主流程：恒 exit 0，任何异常静默吞掉。 @returns {void} */
function main() {
  try {
    const payload = readStdinJson();
    if (!payload) return done();
    const event = payload.hook_event_name || '';
    dbg(`event=${event} cwd=${payload.cwd || ''} session=${payload.session_id || ''}`);

    if (event === 'UserPromptSubmit') return handleUserPromptSubmit(payload);
    if (event === 'PreToolUse') return handlePreToolUse(payload);
    if (event === 'Stop') return handleStop(payload);
    // 其它事件（含只观察的 SessionStart）→ 留白放行
  } catch (e) {
    dbg('error ' + (e && e.stack ? e.stack : e));
  }
  done();
}

/**
 * UserPromptSubmit：**每回合 fire**，靠 session_id 键的 state 守卫收敛成「一会话注一次」bootstrap ——
 * 即用「每回合事件」模拟 Claude「SessionStart 一会话一次」（Kimi 的 SessionStart 只观察、不注入，见文件头）。
 * @param {{cwd?:string, session_id?:string}} payload
 * @returns {void}
 */
function handleUserPromptSubmit(payload) {
  // 会话桶键：Kimi 每会话新发 session_id → 天然一会话一个 state 文件；缺省/测试 seam 兜底。
  const sessionId = payload.session_id || process.env.KB_KIMI_SESSION || 'default';
  const stateFile = resolveStateFile(sessionId);
  // 幂等守卫：非首回合（state 已标记 bootstrapped）→ 静默透传，绝不重注（否则每条用户消息都被重塞整份菜单）。
  // 投影加载放在守卫**之后**：UserPromptSubmit 每回合 fire，守卫前加载等于每回合都 spawn，白费。
  if (readState(stateFile)?.bootstrapped) { dbg('bootstrap already done, skip'); return done(); }

  // 首回合：先落 state.bootstrapped=true（语义是「已尝试一次」，非「已成功注入」）——即便本次没真注入
  // （CLI 缺失/非 x-kb 仓），也不再每回合重探 CLI（省 spawn + 让全局插件在无关仓自然静默）。
  writeState(stateFile, { bootstrapped: true });

  // 配置驱动：投影关 bootstrap → 整段跳过（包括 bootstrap 主路和 menu 降级支路）
  if (!shouldEmit(payload.cwd, 'bootstrap', 'UserPromptSubmit')) { dbg('bootstrap off by policy'); return done(); }

  const core = runKbCliJson(payload.cwd, ['skills', 'get', 'core', '--json'], 'UserPromptSubmit');
  const menu = runKbCliJson(payload.cwd, ['scenarios', '--json'], 'UserPromptSubmit');
  // 配置驱动：menu 投影关 → 降级支路被掐；bootstrap 主路不受影响（语义不对称，见 injection-contract 不变量 4）
  const message = buildBootstrapMessage({ core, menu, allowMenu: shouldEmit(payload.cwd, 'menu', 'UserPromptSubmit') });
  if (message) {
    process.stdout.write(message); // Kimi 把 UserPromptSubmit hook 的 stdout 追加进上下文（外层包 <hook_result>）
    dbg('bootstrap injected');
  } else {
    dbg('no bootstrap payload (CLI absent / non-x-kb repo / kind=gated)');
  }
  done();
}

/**
 * PreToolUse：仅拦未过闸的标准 x-kb flow next；其它工具/命令留白。
 * @param {{cwd?:string, session_id?:string, tool_name?:string, tool_input?:{command?:string}}} payload
 * @returns {void}
 */
function handlePreToolUse(payload) {
  if (payload.tool_name !== 'Bash' || !isFlowNextCommand(payload.tool_input?.command)) return done();
  // 配置驱动：投影关 flowGate → 不 deny、stdout 空（退回放行），投影加载放在命中之后避免普通 Bash 调用触发 spawn
  if (!shouldEmit(payload.cwd, 'flowGate', 'PreToolUse')) { dbg('flowGate off by policy'); return done(); }
  const attention = runKbCliJson(payload.cwd, ['attention', '--status', '--json'], 'PreToolUse');
  const decision = buildPreToolDecision(payload, attention);
  if (decision) {
    process.stdout.write(JSON.stringify(decision)); // Kimi 读 hookSpecificOutput.permissionDecision==='deny' 阻断该工具
    dbg('flow gate deny');
  }
  done();
}

/**
 * Stop：回合末 staleness 检查（turns 路径）+ flow 实例停滞催办（nudge，scope=global）。
 * Kimi Stop 可阻断：stdout 出 deny-JSON（buildStopDecision）即把文案塞回上下文让模型继续，
 * 与 flowGate 在 PreToolUse 的已验证用法同款；无命中则留白。
 *
 * fallback 方向（关键，与 bootstrap/menu/flowGate 相反）：无投影 → 不评估不记账不发。
 * kimi 此前根本没有 staleness/nudge，「现状」= 无；退回「恒发」会在投影失效时凭空打开新注入。
 * 无 env 压制开关（pi 轨同款 minimal，拓扑是唯一旋钮；不引入 claude 的 KB_DEBT_EMIT/KB_FLOW_NUDGE 三态）。
 *
 * @param {{cwd?:string, session_id?:string}} payload
 * @returns {void}
 */
function handleStop(payload) {
  const sessionId = payload.session_id || process.env.KB_KIMI_SESSION || 'default';
  const stateFile = resolveStateFile(sessionId);
  const prev = readState(stateFile) || {};

  const stalePolicy = kindPolicy(payload.cwd, 'staleness', 'Stop');
  const staleMode = (stalePolicy && stalePolicy.mode) || null; // 无投影 → 不评估不记账不发
  const nudgePolicy = kindPolicy(payload.cwd, 'nudge', 'Stop');
  const nudgeMode = (nudgePolicy && nudgePolicy.mode) || null; // 无投影 → 不评估不记账不发（同 staleness）

  let nextState = null;  // null=本回合无 active kind → 不落盘（off/无投影均不记账）
  const parts = [];      // 本回合要注入的文本段（staleness/nudge 可拼接）

  if (staleMode === 'emit' || staleMode === 'shadow') {
    const { kbSync, markerMtime } = detectSyncMarker(prev.lastMarkerMtime);
    // turns 路径：Kimi Stop payload 无 transcript（官方基础字段仅 hook_event_name/session_id/cwd），
    // volume 每检查点恒 1——stalenessVolume 对 volumeUnit=turns 内建折算，此处传 0 字节即可。
    const result = evaluateKbDebt(prev, { volume: stalenessVolume(stalePolicy, 0), kbSync }, stalenessReducerConfig(stalePolicy));
    nextState = { ...prev, ...result.nextState }; // writeState 全量覆盖：展开 prev 保住 bootstrapped 幂等键
    if (markerMtime != null) nextState.lastMarkerMtime = markerMtime;
    if (result.injection && staleMode === 'emit') {
      const digest = result.injection.level >= 2 ? runChainsStatus(payload.cwd) : ''; // L2 贴 chains 真状态
      parts.push(buildStalenessMessage({ ...result.injection, digest }));
    }
  }

  // nudge：扫描 default 桶 flow 实例目录，连续 stallTicks 个 Stop 检查点 mtime 未变则催办。
  // 回环防护复用 reducer 语义：严格 staleTicks === stallTicks 只 fire 一次。
  if (nudgeMode === 'emit' || nudgeMode === 'shadow') {
    const stall = evaluateFlowStall(prev.flowSeen, readFlowInstances(), nudgeConfig(nudgePolicy));
    nextState = nextState || { ...prev };
    nextState.flowSeen = stall.nextSeen;
    if (nudgeMode === 'emit' && stall.stalled.length > 0) {
      parts.push(buildNudgeMessage({ stalled: stall.stalled, digest: runChainsStatus(payload.cwd) }));
    }
  }

  if (nextState) writeState(stateFile, nextState);
  if (parts.length > 0) {
    process.stdout.write(JSON.stringify(buildStopDecision(parts.join('\n\n')))); // Stop 阻断：deny + reason 写回上下文
    dbg('stop injected');
  }
  done();
}

/** 恒零退出。 @returns {never} */
function done() { process.exit(0); }

// ── 配置驱动投影（进程内缓存：每次 hook 触发都是全新进程，模块级变量即为一次调用缓存）─────

/**
 * 载入 injection-policy 投影 kinds：spawn `injection-policy --adapter kimi --json` 取投影。
 * 加载后遍历 KIMI_INJECTION_KINDS，对每个 isConfigDriveBroken 为 true 的写一行断链告警到日志（不受 DEBUG 门控）。
 * 断链告警区分两种成因：投影不可用（kinds 缺失）与拓扑无 injection 配置块（configPresent===false）。
 * @param {string|undefined} cwd
 * @param {string} event - 触发本次加载的 hook 事件名（落 X_KB_EVENT 归因；两条路径都会加载，写死会记错事件）
 * @returns {object|null} 投影的 kinds 或 null（null → 调用方退回硬编码现状，永不破环）
 */
function loadInjectionKinds(cwd, event) {
  const probe = loadInjectionProbe(cwd, ['injection-policy', '--adapter', 'kimi', ...injectionModelArgs(), '--json'], event);
  const loadKind = classifyInjectionLoad(probe);
  const kinds = (probe.parsed && probe.parsed.kinds) || null;
  const configPresent = probe.parsed ? probe.parsed.configPresent !== false : true;
  const note = configDriveBrokenNote(loadKind);  // null when 'ok'
  for (const kind of KIMI_INJECTION_KINDS) {
    if (isConfigDriveBroken('kimi', kind, kinds && kinds[kind], configPresent)) {
      const message = note ? note.message : configDriveBrokenNote('projection-partial').message;
      writeLog(`${new Date().toISOString()} [kimi] WARN config-drive-broken kimi.${kind} — ${message}。查：x-kb injection-policy --adapter kimi --json`);
    }
  }
  return kinds;
}

/**
 * 载入 injection-policy 的**原始信号**（供 classifyInjectionLoad 分成因桶）。
 * 与 runKbCliJson 不同：exit≠0 时**保留** stdout body（CLI 的 `{ok:false, errors}` 就在里面），
 * 才能把「此 cwd 无拓扑」（CLI 报「拓扑文件不存在」exit 1）与「CLI 真不可达」分开——否则二者
 * 都塌成 proj===null、只能报「投影不可用·改 .kb-topology.yaml」（该文件根本不存在，误导）。
 * CLI 解析与 runKbCliJson 同源（KB_CLI_PATH 覆盖 → 会话项目目录 candidates → 全局 x-kb）。
 * @param {string|undefined} cwd
 * @param {string[]} args
 * @param {string} event - 本次 hook 事件名（落 X_KB_EVENT 归因）。
 * @returns {{spawnThrew?:boolean, status?:number|null, parsed:object|null}}
 */
function loadInjectionProbe(cwd, args, event) {
  try {
    const base = cwd || process.cwd();
    const env = { ...process.env, X_KB_SOURCE: 'hook', X_KB_HOST: 'kimi', X_KB_EVENT: event || '' };
    const override = process.env.KB_CLI_PATH;
    let r;
    if (override) {
      if (!existsSync(override)) return { spawnThrew: true, status: null, parsed: null };
      r = spawnSync(process.execPath, [override, ...args], { cwd: base, encoding: 'utf-8', timeout: 8000, env });
    } else {
      const local = [
        resolve(base, 'cli', 'kb-cli.mjs'),
        resolve(base, 'skills-def', 'kb', 'cli', 'kb-cli.mjs'),
      ].find((p) => existsSync(p));
      r = local
        ? spawnSync(process.execPath, [local, ...args], { cwd: base, encoding: 'utf-8', timeout: 8000, env })
        : spawnSync('x-kb', args, { cwd: base, encoding: 'utf-8', timeout: 8000, env, shell: process.platform === 'win32' });
    }
    let parsed = null;
    try { parsed = r.stdout && r.stdout.trim() ? JSON.parse(r.stdout) : null; } catch { parsed = null; }
    return { spawnThrew: false, status: r.status, parsed };
  } catch { return { spawnThrew: true, status: null, parsed: null }; }
}

/**
 * 取某 kind 的有效策略；进程内只 spawn 一次（模块级变量缓存，含 null）。
 * @param {string|undefined} cwd
 * @param {string} kind - bootstrap | menu | flowGate | staleness | nudge
 * @param {string} event - 触发本次加载的 hook 事件名（仅首次真加载时用于归因）
 * @returns {object|null} 该 kind 的有效策略；null=投影不可用或未含该 kind（调用方退回现状）
 */
function kindPolicy(cwd, kind, event) {
  if (injectionKinds === undefined) injectionKinds = loadInjectionKinds(cwd, event);
  return (injectionKinds && injectionKinds[kind]) || null;
}

/**
 * 该 kind 是否应真发：无投影 → true（退回现状，永不破环）；有投影 → 仅 policy.mode === 'emit'。
 * @param {string|undefined} cwd
 * @param {string} kind
 * @param {string} event - 触发本次加载的 hook 事件名（落 X_KB_EVENT 归因）
 * @returns {boolean}
 */
function shouldEmit(cwd, kind, event) {
  const p = kindPolicy(cwd, kind, event);
  return !p || p.mode === 'emit';
}

/**
 * 追加写一行到日志文件（best-effort，绝不抛），不受 DEBUG 门控，用于断链告警等无条件留痕。
 * @param {string} line
 * @returns {void}
 */
function writeLog(line) {
  try {
    const f = process.env.KB_KIMI_LOG || resolve(tmpdir(), 'kb-debt', 'kimi-inject.log');
    mkdirSync(dirname(f), { recursive: true });
    appendFileSync(f, line + '\n');
  } catch { /* ignore */ }
}

/** 同步读 stdin 全文并解析 JSON；无输入/坏 JSON → null。 @returns {object|null} */
function readStdinJson() {
  let raw = '';
  try { raw = readFileSync(0, 'utf-8'); } catch { return null; }
  if (!raw.trim()) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

/**
 * 定位 x-kb CLI 并读取 JSON 输出。KB_CLI_PATH override 优先（测试与宿主覆盖）。
 * spawn 带 X_KB_SOURCE=hook / X_KB_EVENT=UserPromptSubmit，供 recall-trace 记被动归因（与 claude/pi 对齐）。
 * 任何失败/异常 → null（调用方降级为不注入，永不破环）。
 *
 * flow 桶对齐（关键）：**绝不**在此合成 `KB_FLOW_SESSION`。x-kb CLI 的 flow 桶键 =
 * `KB_FLOW_SESSION || CLAUDE_CODE_SESSION_ID || 'default'`（cli/domain/kb-flow.mjs）。Kimi 的 Bash 工具
 * 不给命令注入任何 session id（deepwiki 实证），故模型跑的 `x-kb flow start/next` 落 `default` 桶；
 * 而 Kimi hook 进程外、无法给模型将来的 bash 设 env（不像 pi 进程内可注 env）。若这里合成 `kimi-<sid>`，
 * hook 的 `attention --status` 会读 `kimi-<sid>` 桶（恒空）→ 与模型的 `default` 桶错位 → **硬闸永不 fire**。
 * 解法：继承 process.env（= 模型 bash 同款）→ 两边同算 sessionKey → 读同一桶。代价：Kimi 无 per-session/仓
 * flow 隔离（default 桶跨会话跨仓共享，Kimi 无 env 注入配置可解，见设计文档）；想隔离须手动 `KB_FLOW_SESSION=xxx kimi`。
 *
 * @param {string|undefined} cwd - hook payload 里的会话项目目录（**非** process.cwd，后者是插件根）。
 * @param {string[]} args - CLI 参数。
 * @param {string} event - 本次 hook 事件名（落 X_KB_EVENT 归因）。
 * @returns {unknown|null}
 */
function runKbCliJson(cwd, args, event) {
  try {
    const base = cwd || process.cwd();
    // env 继承 process.env（含模型 bash 同款 KB_FLOW_SESSION，通常未设→default 桶）；只加归因标记，**不碰 KB_FLOW_SESSION**。
    const env = { ...process.env, X_KB_SOURCE: 'hook', X_KB_HOST: 'kimi', X_KB_EVENT: event || '' };
    const override = process.env.KB_CLI_PATH;
    if (override) {
      if (!existsSync(override)) return null;
      const r = spawnSync(process.execPath, [override, ...args], { cwd: base, encoding: 'utf-8', timeout: 8000, env });
      return r.status === 0 && r.stdout?.trim() ? JSON.parse(r.stdout) : null;
    }
    const local = [
      resolve(base, 'cli', 'kb-cli.mjs'),
      resolve(base, 'skills-def', 'kb', 'cli', 'kb-cli.mjs'),
    ].find((p) => existsSync(p));
    const r = local
      ? spawnSync(process.execPath, [local, ...args], { cwd: base, encoding: 'utf-8', timeout: 8000, env })
      : spawnSync('x-kb', args, { cwd: base, encoding: 'utf-8', timeout: 8000, env, shell: process.platform === 'win32' });
    return r.status === 0 && r.stdout?.trim() ? JSON.parse(r.stdout) : null;
  } catch { return null; }
}

/**
 * 读 CLI sync 标记的 mtime，作为 kbSync 信号（同 claude detectSyncMarker 逻辑）。
 * 标记存在且 mtime 与上次记录不同（或首次见到）→ kbSync=true；随后把 mtime 写回状态。
 *
 * 桶键铁律：标记路径 = <KB_FLOW_DIR|tmpdir/kb-flow>/<KB_FLOW_SESSION||'default'>.sync，
 * **绝不**用 payload.session_id——模型 bash 的 x-kb flow 操作与本 hook 同落 default 桶
 * （理由见 runKbCliJson 长注释），用 session_id 会读到恒不存在的 kimi 私有标记 → 永不 arm。
 *
 * @param {number|undefined} lastMtime
 * @returns {{kbSync:boolean, markerMtime:number|null}}
 */
function detectSyncMarker(lastMtime) {
  const bucket = process.env.KB_FLOW_SESSION || 'default';
  const markerPath = resolve(process.env.KB_FLOW_DIR || resolve(tmpdir(), 'kb-flow'), `${sanitize(bucket)}.sync`);
  try {
    const mtimeMs = statSync(markerPath).mtimeMs;
    if (lastMtime == null || mtimeMs !== lastMtime) return { kbSync: true, markerMtime: mtimeMs };
    return { kbSync: false, markerMtime: mtimeMs };
  } catch { /* 标记不存在或不可读 → 不同步 */ }
  return { kbSync: false, markerMtime: null };
}

/**
 * 读 flow 实例目录，返回每个 .json 文件的实例名与 mtimeMs（同 claude readFlowInstances 逻辑）。
 * 桶键铁律同 detectSyncMarker：目录 = <KB_FLOW_DIR|tmpdir/kb-flow>/<KB_FLOW_SESSION||'default'>/，
 * 绝不用 payload.session_id（kimi 无 per-session flow 隔离，模型 bash 同落 default 桶 → scope=global）。
 * 坏文件/读失败直接跳过。
 * @returns {{name:string, mtimeMs:number}[]}
 */
function readFlowInstances() {
  const instances = [];
  const bucket = process.env.KB_FLOW_SESSION || 'default';
  const dir = resolve(process.env.KB_FLOW_DIR || resolve(tmpdir(), 'kb-flow'), sanitize(bucket));
  try {
    if (!existsSync(dir)) return instances;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        instances.push({ name: basename(f, '.json'), mtimeMs: statSync(resolve(dir, f)).mtimeMs });
      } catch { /* 单个文件失败跳过 */ }
    }
  } catch { /* 目录读失败 → 返回空 */ }
  return instances;
}

/**
 * 按 payload.cwd 定位 CLI 跑 `chains --status` 取活跃链路状态（staleness L2 贴真状态用；raw 文本）。
 * 与 runKbCliJson 同源定位（KB_CLI_PATH override 优先），只是取裸文本而非 JSON；
 * 找不到/异常 → 空串（调用方降级文案）。
 * @param {string|undefined} cwd
 * @returns {string}
 */
function runChainsStatus(cwd) {
  try {
    const base = cwd || process.cwd();
    const env = { ...process.env, X_KB_SOURCE: 'hook', X_KB_HOST: 'kimi', X_KB_EVENT: 'Stop' };
    const override = process.env.KB_CLI_PATH;
    const cli = override
      ? (existsSync(override) ? override : null)
      : [resolve(base, 'cli', 'kb-cli.mjs'), resolve(base, 'skills-def', 'kb', 'cli', 'kb-cli.mjs')].find((p) => existsSync(p)) ?? null;
    if (!cli) return '';
    const r = spawnSync(process.execPath, [cli, 'chains', '--status'], { cwd: base, encoding: 'utf-8', timeout: 8000, env });
    return (r.stdout || '').trim();
  } catch { return ''; }
}

// ── 会话 bootstrap 状态（幂等键，仿 kb-debt 落盘）──────────────────────────

/** 解析状态文件路径（测试 seam 优先）。 @param {string} sessionId @returns {string} */
function resolveStateFile(sessionId) {
  if (process.env.KB_KIMI_STATE) return process.env.KB_KIMI_STATE;
  const dir = process.env.KB_KIMI_DIR || resolve(tmpdir(), 'kb-kimi');
  return resolve(dir, `${sanitize(sessionId)}.json`);
}
/** 会话键消毒（防路径穿越/非法文件名）。 @param {string} s @returns {string} */
const sanitize = (s) => String(s).replace(/[^a-zA-Z0-9_.-]/g, '_') || 'default';
/** 读状态；缺省/坏文件 → null。 @param {string} f @returns {object|null} */
const readState = (f) => { try { return existsSync(f) ? JSON.parse(readFileSync(f, 'utf-8')) : null; } catch { return null; } };
/** 写状态（best-effort，失败不抛）。 @param {string} f @param {object} s @returns {void} */
const writeState = (f, s) => { try { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(s)); } catch { /* ignore */ } };

/** DEBUG 决策日志（仅 KB_KIMI_DEBUG 置位时打 stderr）。 @param {string} m @returns {void} */
function dbg(m) { if (DEBUG) console.error('[kb-kimi] ' + m); }

// 入口放文件末尾：top-level const 助手非提升，main 须在其初始化后才跑（避免 TDZ）。
main();
