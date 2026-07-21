#!/usr/bin/env node
/*
 * kb-kimi-hook.mjs — Kimi Code adapter：会话级 bootstrap 注入 + flow 硬闸。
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
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildBootstrapMessage, buildPreToolDecision, isFlowNextCommand } from './kb-kimi-events.mjs';
import { isConfigDriveBroken } from '../core/kb-injection-consume.mjs';

const DEBUG = !!process.env.KB_KIMI_DEBUG;

/** kimi adapter 已接线、需查配置驱动断链的 kind（staleness/nudge 未接，不在此列）。 */
const KIMI_INJECTION_KINDS = Object.freeze(['bootstrap', 'menu', 'flowGate']);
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
  const proj = runKbCliJson(cwd, ['injection-policy', '--adapter', 'kimi', '--json'], event);
  const kinds = (proj && proj.kinds) || null;
  const configPresent = proj ? proj.configPresent !== false : true;
  for (const kind of KIMI_INJECTION_KINDS) {
    if (isConfigDriveBroken('kimi', kind, kinds && kinds[kind], configPresent)) {
      const cause = configPresent === false
        ? '能力矩阵声称配置驱动(⚙)，但拓扑没有 cli.hook.injection 配置块，该格无配置可驱动，注入与硬闸按缺省全部不生效'
        : '能力矩阵声称配置驱动(⚙)，但 injection-policy 投影不可用，本次退回硬编码默认（改 .kb-topology.yaml 不会生效）';
      writeLog(`${new Date().toISOString()} [kimi] WARN config-drive-broken kimi.${kind} — ${cause}。查：x-kb injection-policy --adapter kimi --json`);
    }
  }
  return kinds;
}

/**
 * 取某 kind 的有效策略；进程内只 spawn 一次（模块级变量缓存，含 null）。
 * @param {string|undefined} cwd
 * @param {string} kind - bootstrap | menu | flowGate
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
    const env = { ...process.env, X_KB_SOURCE: 'hook', X_KB_EVENT: event || '' };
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
