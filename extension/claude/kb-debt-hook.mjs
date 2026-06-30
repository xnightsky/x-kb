#!/usr/bin/env node
/*
 * kb-debt-hook.mjs — KB 路由债 hook（Claude Code adapter：回合末 Stop 检查点 + 状态落盘）
 * @module skills-def/kb/extension/claude/kb-debt-hook
 *
 * ── 它在 Claude Code 里怎么接进交互流程 ──────────────────────────────────
 *
 *   只挂 Stop（回合末），不在每个工具后跑——漂移注入本来也只在回合边界落，且少打断工具链
 *   每个回合结束 CC 起一个新子进程跑本脚本、喂 stdin JSON（含 transcript_path）
 *
 *     CC 回合末
 *          │  stdin JSON: {session_id, transcript_path, cwd, ...}
 *          ▼
 *     kb-debt-hook（本脚本，新子进程）
 *          │  ① 读状态（上次的债 + 已处理行数 lastLines）
 *          │  ② 解析 transcript 自 lastLines 起的增量条目：量 volume + 按 role/type 认 KB 同步 kbSync
 *          │  ③ 调纯核心 evaluateKbDebt({volume, kbSync})  ④ 回写状态（含新 lastLines）
 *          ▼
 *     命中注入？
 *      ├─ 否 ─► 无输出（恒 exit 0）
 *      └─ 是 ─► （仅当 EMIT_STALENESS；默认关）stdout {hookSpecificOutput:{additionalContext}}
 *               CC 包成 system-reminder 塞进「下一回合」——聊天界面看不见、模型看得见，即「再链接」落点
 *               kb-debt 的 staleness 提醒默认静默（路由本身照常活）→ 默认 EMIT_STALENESS=false：恒走「否」分支静默透传、零附加；置 KB_DEBT_EMIT=1 复活
 *
 *   kbSync（同步/被触发）只认增量里这三类确定性信号，按 role/type 判、绝不裸扫文本（杜绝读文档/注入回显误归零）：
 *     ① assistant 角色新发的 **[kb-*]** 宣告头   ② Bash 跑 kb-doctor/kb-resolve   ③ Read 读 kb-* skill   ④ Skill 工具调起 kb-* skill（input.skill）
 *
 *   arm 语义（core）：计数器休眠到首个 kbSync（KB 路由被触发过一次）才开启——没 engage 过 KB 就没有可漂移的基准、不提醒；
 *   之后每次 kbSync 都再同步归零、再武装；漂移按回合体量累加，到点提醒「离开 KB 已久、建议再入」
 *
 *   恒 exit 0（hook 绝不阻塞会话）
 *   状态落盘仿 kb-flow.mjs：<os.tmpdir>/kb-debt/<session_id>.json，按会话隔离、TTL 自然淘汰
 *   测试 seam：KB_DEBT_STATE（单文件）/ KB_DEBT_DIR（基目录）/ KB_DEBT_SESSION（会话键）
 *   demo/标定 seam：KB_DEBT_THRESHOLDS="L1,L2"（字节，调低即易触发，如 `KB_DEBT_THRESHOLDS=2048 claude`）
 *   观测 seam：KB_DEBT_DEBUG（stderr 打决策）；每次注入追加一行到 <stateDir>/inject.log（走查 tail 它）
 *
 *   官方硬约束（实读 CC hooks 文档）：additionalContext ≤10,000 字符；必须陈述句不可命令式；
 *   mid-session resume 会 replay 旧文本 → 文案不放会过期的 tick/timestamp、用定性措辞
 *   跨缓存稳健：本脚本随插件复制到 ~/.claude/plugins/cache/，../core 在插件根（extension/）内随之到位；
 *   kb-doctor.mjs 在插件根外，L2 贴 digest 按 payload.cwd 相对路径定位（hook 跑在仓库里）
 *
 * @behavior 命中注入
 *   Given 债越阈且过冷却 When 回合末触发 Then stdout 出 hookSpecificOutput.additionalContext（陈述句）、exit 0
 * @behavior 归零不注入
 *   Given 本回合增量里检出 KB 同步 When 触发 Then 债清零、无 stdout 注入、exit 0
 * @behavior 永不阻塞
 *   Given 任意异常（坏 JSON / 读写失败 / 无 stdin / 无 transcript）When 触发 Then 吞错、无注入、exit 0
 */

import { readFileSync, writeFileSync, appendFileSync, existsSync, rmSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { evaluateKbDebt, KB_MARKER_RE, isKbDoctorCommand, isKbSkillPath } from '../core/kb-debt-core.mjs';

const DEBUG = !!process.env.KB_DEBT_DEBUG;     // 置任意值 → 把内部决策/异常打到 stderr（不影响 stdout 注入契约）
const STATE_TTL_MS = 24 * 60 * 60 * 1000;      // 24h 未改动即惰性淘汰（仿 kb-flow）
const MAX_INJECT_CHARS = 9000;                 // 压在 additionalContext 10k 硬上限内
// kb-debt 的 staleness 提醒默认静默（路由本身照常活）→ 默认不再自造 staleness 注入：钩子照常挂载、吃 stdin、记账（arm/累加/归零照跑），
// 但「没有真东西要注入」时静默透传、零 stdout 附加，不向模型推任何 KB 提示。机制完整保留可复活：
// 置 KB_DEBT_EMIT=1 即恢复按债注入（测试用它验证底层数学仍完好）。
const EMIT_STALENESS = process.env.KB_DEBT_EMIT === '1';

/** 主流程：恒 exit 0，任何异常静默吞掉。 @returns {void} */
function main() {
  try {
    const payload = readStdinJson();            // CC 回合末喂的 stdin JSON：{session_id, transcript_path, cwd, ...}
    if (!payload) return done();                // 无 stdin / 坏 JSON → 静默 exit 0（健壮性：永不阻塞会话）

    const sessionId = payload.session_id || process.env.KB_DEBT_SESSION || 'default'; // 会话隔离键：真实跑用 CC 的 session_id；测试用 env 覆盖
    const stateFile = resolveStateFile(sessionId); // ① 该会话的债状态落盘路径（<tmpdir>/kb-debt/<sid>.json）
    pruneStale(stateFile);                      // 顺手惰性淘汰「其它」会话的过期状态文件（TTL，不阻塞）

    const prev = readState(stateFile) || {};    // 上次状态 {tick, armed, kbDebt, reminderLevel, lastLines}；首次为 {} → core 用 DEFAULT_STATE 兜底
    const fromLine = typeof prev.lastLines === 'number' ? prev.lastLines : 0; // 增量游标 = 上次已处理到的 transcript 行号（无需基线 hack：未 arm 时 core 自会休眠）
    const { volume, kbSync, lineCount } = scanTranscript(payload.transcript_path, fromLine); // ② 只扫「新增行」：量体量 volume + 按 role/type 认 KB 同步 kbSync

    const { nextState, injection } = evaluateKbDebt(prev, { volume, kbSync }, readConfig()); // ③ 纯核心 reducer：算债 + 决定是否注入（零 I/O、可单测）
    nextState.lastLines = lineCount;            // 推进增量游标（下回合从这行续扫，不重扫历史）
    writeState(stateFile, nextState);           // ④ 回写状态（best-effort，失败不抛）

    if (DEBUG) {                                // 观测 seam：KB_DEBT_DEBUG 置任意值 → 把本回合决策打到 stderr（不污染 stdout 注入契约）
      console.error('[kb-debt] lines=%d→%d volume=%d kbSync=%s | tick=%d armed=%s debt=%d level=%d inject=%s',
        fromLine, lineCount, volume, kbSync, nextState.tick, nextState.armed, nextState.kbDebt, nextState.reminderLevel,
        injection ? `L${injection.level}` : 'no');
    }

    // 注入闸门：命中注入(injection 非空) 且 EMIT_STALENESS 开。kb-debt staleness 默认静默（路由本身照常活）→ 默认 EMIT_STALENESS=false
    // → 本块整体跳过、恒走「无 stdout」路径 = 静默透传（记账照常已在上面落盘，只是不向模型推提示）。
    if (injection && EMIT_STALENESS) {
      const text = renderInjection(injection, payload); // 渲染 L1（定性提醒）/ L2（贴 kb-doctor 真状态）陈述句文案
      if (text) {                                       // 文案非空才输出（防贴出悬空内容）
        // 唯一一处 stdout：CC 收到此 JSON 后包成 system-reminder 塞进「下一回合」——聊天界面看不见、模型看得见
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'Stop', additionalContext: text } }));
        logInjection(stateFile, injection, sessionId);  // 观测：把这次注入追加一行到 <stateDir>/inject.log
      }
    }
  } catch (e) {
    if (DEBUG) console.error('[kb-debt] error:', e && e.stack ? e.stack : e); // 任何异常都吞掉（仅 DEBUG 打印）——@behavior 永不阻塞
  }
  done();                                       // 无论命中与否，恒 exit 0
}

/** 恒零退出。 @returns {never} */
function done() { process.exit(0); }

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
 * @returns {{thresholds?: number[]}}
 */
function readConfig() {
  const cfg = {};
  const t = process.env.KB_DEBT_THRESHOLDS;
  if (t) {
    const arr = String(t).split(',').map((x) => Number(x.trim())).filter((n) => Number.isFinite(n) && n > 0);
    if (arr.length) cfg.thresholds = arr;
  }
  return cfg;
}

/**
 * 解析 transcript 自 fromLine 起的增量条目：量上下文体量 + 按 role/type 认 KB 同步。
 * fromLine=null（首次）→ 只立基线（volume 0、不判同步），返回当前总行数。
 * @param {string} path - transcript_path（jsonl）。
 * @param {number|null} fromLine - 上次已处理到的行数。
 * @returns {{volume:number, kbSync:boolean, lineCount:number}}
 */
function scanTranscript(path, fromLine) {
  if (!path) return { volume: 0, kbSync: false, lineCount: fromLine }; // 无 transcript 路径 → 零增量、游标原地不动
  let lines;
  // jsonl 按行切（兼容 CRLF）、滤空行；读失败（文件尚未落盘/被占用）→ 零增量，不抛
  try { lines = readFileSync(path, 'utf-8').split(/\r?\n/).filter(Boolean); } catch { return { volume: 0, kbSync: false, lineCount: fromLine }; }
  const lineCount = lines.length;
  if (lineCount <= fromLine) return { volume: 0, kbSync: false, lineCount }; // 无新增行（游标已到末尾）→ 零增量
  let volume = 0;    // 本回合新增上下文体量（字节累加）
  let kbSync = false; // 本回合是否检出 KB 同步/被触发
  for (let i = fromLine; i < lineCount; i++) {  // 只遍历 fromLine..end 的「新增」行——增量扫描，绝不重扫历史
    const raw = lines[i];
    volume += Buffer.byteLength(raw, 'utf-8'); // 增量字节 = 上下文距离（漂移体量的度量；用字节而非字符，跨多字节稳定）
    let o;
    try { o = JSON.parse(raw); } catch { continue; } // 单行坏 JSON 跳过，不影响整体体量与其它行
    if (detectSync(o)) kbSync = true;          // 检出同步即置位，但「不 break」——仍要把本回合全部新增行的 volume 累加完整
  }
  return { volume, kbSync, lineCount };
}

/**
 * 单条 transcript 条目里是否含 KB 同步信号。**绝不扫 tool_result（文件内容）/ user / system**，避免误归零。
 * @param {any} entry - 一条 jsonl 解析后的对象。
 * @returns {boolean}
 */
function detectSync(entry) {
  const m = entry && entry.message;            // CC jsonl 条目结构：{type, message:{role, content}}
  if (!m) return false;                        // 无 message（纯事件行等）→ 不是同步信号
  const role = m.role;
  const content = m.content;                   // content 可能是「纯字符串」或「内容块数组」两种形态
  // 形态一·纯字符串：仅 assistant 自己发的、含 **[kb-*]** 宣告头才算（user 字符串不认）
  if (typeof content === 'string') return role === 'assistant' && KB_MARKER_RE.test(content);
  if (!Array.isArray(content)) return false;   // 既非字符串又非数组 → 不认
  for (const b of content) {                   // 形态二·遍历内容块（text / tool_use / tool_result / thinking ...）
    if (!b || typeof b !== 'object') continue;
    // ① assistant 文本块里的宣告头 **[kb-*]**（限定 assistant 角色，排除别处回显）
    if (b.type === 'text' && role === 'assistant' && KB_MARKER_RE.test(b.text || '')) return true;
    if (b.type === 'tool_use') {               // 模型发起的工具调用——按工具名+入参确定性判定
      const inp = b.input || {};
      if (b.name === 'Bash' && isKbDoctorCommand(inp.command)) return true;            // ② Bash 跑 kb-doctor/kb-resolve
      if (b.name === 'Read' && isKbSkillPath(inp.file_path || inp.path)) return true;  // ③ Read 读某个 kb-* skill 正文
      if (b.name === 'Skill' && /^kb-/.test(String(inp.skill || ''))) return true;     // ④ Skill 工具直接调起 kb-* skill
    }
    // ★ false-zero 铁律：tool_result（文件内容）/ thinking / user 一律不认——
    //   文件正文里出现的 **[kb-routing]** 只是「读到了」不是「模型新鲜同步」，认了会误归零、漏报漂移。
  }
  return false;
}

/** 渲染注入文案：L1=定性提醒（无过期值）；L2=贴 kb-doctor digest 真状态（去字面 marker 防自反馈、压在 10k 内）。 */
function renderInjection(injection, payload) {
  if (injection.level >= 2) {                  // L2 = 升级档：不只提醒，还把 kb-doctor 真状态贴到高注意力位
    const digest = stripMarkers(runDoctorDigest(payload.cwd)); // 跑 doctor 取摘要并 strip 字面 marker（防注入回显被下回合误判为同步）
    if (digest) {
      // kb-doctor 有发现 → 把真状态贴到高注意力位（杠杆 2 本体）
      return clip(
        '事实：自上次显式同步 KB 路由状态以来，已流过较多与 KB 无关的上下文，路由状态可能已过期。' +
        '以下是当前 KB 状态摘要（kb-doctor），供你判断是否先再入 kb-routing 同步后再依赖仓库知识：\n\n' + digest,
        MAX_INJECT_CHARS,
      );
    }
    // digest 为空（kb-doctor 自检无异常）→ 给完整陈述句，不留悬空冒号
    return clip(
      '事实：自上次显式同步 KB 路由状态以来，已流过较多与 KB 无关的上下文，路由状态可能已过期' +
      '（kb-doctor 自检本身无异常）。若接下来要依赖仓库的规则/计划/决策/路由，建议先再入 kb-routing 同步当前状态再继续。',
      MAX_INJECT_CHARS,
    );
  }
  return clip(
    '事实：自上次显式同步 KB 路由状态以来，已流过较多与 KB 无关的上下文，路由状态可能已过期。' +
    '若接下来要依赖仓库的规则/计划/决策/路由，建议先再入 kb-routing 同步当前状态。',
    MAX_INJECT_CHARS,
  );
}

/** 去掉文本里的字面 **[kb-*]** marker（注入回显不该被下一回合误判为模型的新鲜同步）。 @param {string} s @returns {string} */
const stripMarkers = (s) => String(s || '').replace(/\*\*\[(kb-[a-z-]+)\]\*\*/g, '[$1]');

/** 跑 kb-doctor.mjs --digest 取真状态摘要；按 cwd 定位（对插件缓存稳健）。 @returns {string} */
function runDoctorDigest(cwd) {
  try {
    const base = cwd || process.cwd();         // 按 payload.cwd（hook 跑在仓库里）定位，对插件缓存路径稳健
    const doctor = resolve(base, 'skills-def', 'kb', 'helper', 'kb-doctor.mjs'); // doctor 在插件根之外，故走仓库相对路径而非 __dirname
    if (!existsSync(doctor)) return '';        // 找不到 doctor（非本仓/路径变动）→ 空摘要，调用方自会降级文案
    const r = spawnSync(process.execPath, [doctor, '--digest'], { cwd: base, encoding: 'utf-8', timeout: 8000 }); // 8s 超时兜底，绝不卡回合
    return (r.stdout || '').trim();
  } catch { return ''; }                       // 任何 spawn 异常 → 空摘要（不抛）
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
    const line = `${new Date().toISOString()} session=${sessionId} L${injection.level} tick=${injection.tick} debt=${injection.kbDebt} sinceSync=${injection.ticksSinceSync}\n`;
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
