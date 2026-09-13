/**
 * @file kb-readanchor-core.mjs — 会话级已读记忆（readLog）的纯函数核：判定 + 渲染 + 采集
 * @module extension/core/kb-readanchor-core
 *
 * 设计依据 docs/design/2026-09-04-read-anchor-gate.md（P1：readLog 采集 + readanchor/readGate 双 shadow）。
 * 核心思想：「读过没有、文件变没变」由确定性机制回答，不靠模型回忆。
 * 本模块只含纯函数，不碰 pi API；adapter（extension/pi/index.mjs）负责接 I/O。
 *
 * 数据形态：
 *   readLog = { [absPath]: { mtimeMs, firstTs, lastTs, reads, gated? } }  // LRU 上限 50（upsert cap）
 *   gated=true 表示该 mtime 基准下已去重过一次（强行再读放生全文，见 decideReadGate）
 *   statFn(path) → { mtimeMs } | null | throw                     // 由 adapter 注入（statSync 包装）
 */

import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** readLog LRU 上限（state 层，设计文档「状态模型」节）。 */
export const READLOG_CAP = 50;
/** readanchor 清单上限（注入层，设计文档「readanchor 渲染」节）。 */
export const READANCHOR_MAX_ENTRIES = 20;
/** 注入体量上限（与 adapter MAX_INJECT_CHARS 对齐）。 */
export const READANCHOR_MAX_CHARS = 9000;

/**
 * readGate stub 的统一文案（成功语义、信息口吻：去重后作为 toolResult 正常返回喂模型。
 * 对齐 Claude Code 2.1.86+ dedup（「file unchanged, refer to earlier」，官方 changelog + issue #88118 实证）：
 * 重复读不拒绝调用、只去重内容——硬 block 的拒绝语义会剥夺模型决定权并产生噪点（2026-09-06 收敛）。
 */
export const READGATE_STUB_TEXT =
  'readGate 去重：本会话已读过该文件且 mtime 未变，内容与早前读取完全相同，请直接引用早前的读取结果。' +
  '需定位片段用 rg/grep 搜索；确需重读全文请带 offset/limit 参数抽样。';

/** pi read 工具 path 规范化里的 unicode 空格集（对齐 pi utils/paths.js UNICODE_SPACES）。 */
const UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;

/**
 * 规范化 read 的 path 参数——镜像 pi `resolveToCwd` 规则（~ 展开、@ 前缀剥离、
 * unicode 空格归一、file:// 转路径、相对 cwd resolve）。pi 不做 realpath：symlink 别名是
 * 已知边界（设计文档验证点 3），此处同样不解引用。
 * @param {unknown} rawPath - 模型原始输出（tool_call event.input.path 未经 resolve）。
 * @param {string} cwd
 * @returns {string|null} 规范化绝对路径；非法输入 → null
 */
export function normalizeReadPath(rawPath, cwd) {
  if (typeof rawPath !== 'string' || !rawPath) return null;
  let p = rawPath.replace(UNICODE_SPACES, ' ');
  if (p.startsWith('@')) p = p.slice(1);
  if (p === '~') p = homedir();
  else if (p.startsWith('~/')) p = join(homedir(), p.slice(2));
  if (p.startsWith('file://')) { try { p = fileURLToPath(p); } catch { return null; } }
  return isAbsolute(p) ? resolve(p) : resolve(cwd || process.cwd(), p);
}

/**
 * 扫本次回应 messages，收集 assistant toolCall read 的 *.md 路径（规范化 + 去重，保序）。
 * 只认 assistant 的 toolCall；toolResult/user 里的路径不算「读过」。
 * @param {any[]} messages - agent_end 给的本次回应 messages。
 * @param {string} cwd
 * @returns {string[]} 规范化绝对路径（.md，大小写不敏感）
 */
export function collectMdReadPaths(messages, cwd) {
  const out = [];
  const seen = new Set();
  if (!Array.isArray(messages)) return out;
  for (const m of messages) {
    if (!m || m.role !== 'assistant' || !Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (!b || b.type !== 'toolCall' || b.name !== 'read') continue;
      let args = b.arguments;
      if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = null; } }
      const abs = normalizeReadPath(args && args.path, cwd);
      if (!abs || !/\.md$/i.test(abs) || seen.has(abs)) continue;
      seen.add(abs);
      out.push(abs);
    }
  }
  return out;
}

/**
 * readLog upsert（纯函数：不污染入参，返回新对象）。
 * 新建 {mtimeMs, firstTs:ts, lastTs:ts, reads:1}；更新保留 firstTs、刷 mtimeMs/lastTs、reads+1。
 * gated 标记随 mtime 基准走：同 mtime 更新保留，mtime 变了（新基准）自动清零。
 * 超 cap 按 lastTs 最旧驱逐（LRU）。
 * @param {object} readLog
 * @param {string} path - 规范化绝对路径
 * @param {number} mtimeMs
 * @param {number} ts - 事件时间戳
 * @param {number} [cap=READLOG_CAP]
 * @returns {object} 新 readLog
 */
export function upsertReadLog(readLog, path, mtimeMs, ts, cap = READLOG_CAP) {
  const next = { ...readLog };
  const prev = next[path];
  next[path] = prev
    ? { mtimeMs, firstTs: prev.firstTs, lastTs: ts, reads: prev.reads + 1,
        ...(mtimeMs === prev.mtimeMs && prev.gated ? { gated: true } : {}) }
    : { mtimeMs, firstTs: ts, lastTs: ts, reads: 1 };
  const keys = Object.keys(next);
  if (keys.length > cap) {
    const byAge = keys.sort((a, b) => next[a].lastTs - next[b].lastTs);
    for (let i = 0; i < keys.length - cap; i++) delete next[byAge[i]];
  }
  return next;
}

/**
 * 标记「该路径在当前 mtime 基准下已去重过一次」（纯函数）。entry 不存在则原样返回。
 * 仅 emit 档由 adapter 调用持久化；shadow 档不标记（每次 would-stub 都照记，保测量真值）。
 * @param {object} readLog
 * @param {string} path
 * @returns {object} 新 readLog
 */
export function markReadGated(readLog, path) {
  const rec = (readLog || {})[path];
  if (!rec) return readLog || {};
  return { ...readLog, [path]: { ...rec, gated: true } };
}

/**
 * readGate 判定（设计文档「判定矩阵」硬语义，shadow/emit 通用——mode 由 adapter 决定怎么落地）。
 * 力度与频率（2026-09-06/07 融合）：同一 mtime 基准只去重一次——首次重复全文读返回 stub 并标记 gated
 * （adapter 在 tool_result 替换全文为 stub，不拒绝调用）；模型强行再读（gated 已置位且 mtime 仍未变）
 * → 放生全文。文件变更（mtime 变）后基准刷新，gated 清零。
 * @param {object} readLog
 * @param {{path?:string, offset?:number, limit?:number}} args - path 须已规范化（adapter 先过 normalizeReadPath）
 * @param {(path:string)=>{mtimeMs:number}|null} statFn - 取当前 mtime；返回 null/抛错 = 取不到
 * @param {{scope?:string[]}} [opts] - scope = 规范化绝对路径前缀白名单；缺省/空 = 全量（adapter 按 cwd resolve 后传入）
 * @returns {{action:'allow'|'stub', why:string, stub?:string, update?:{mtimeMs?:number, gated?:boolean}}}
 *   why: no-path | sampled | non-md | out-of-scope | unread | stat-fail | unchanged(stub) | retry-release | changed
 */
export function decideReadGate(readLog, args, statFn, opts = {}) {
  const allow = (why, extra) => ({ action: 'allow', why, ...extra });
  const path = args && typeof args.path === 'string' ? args.path : null;
  if (!path) return allow('no-path');
  if (args.offset != null || args.limit != null) return allow('sampled');   // 抽样豁免（逃生口）
  if (!/\.md$/i.test(path)) return allow('non-md');
  const roots = Array.isArray(opts.scope) ? opts.scope : [];
  if (roots.length && !roots.some((r) => {
    const rel = relative(r, path);
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));       // relative 判定，防 /repo 与 /repo2 前缀撞名
  })) return allow('out-of-scope');                                         // 作用域外不 gate（paths 配置）
  const rec = (readLog || {})[path];
  if (!rec) return allow('unread');                                          // 首读合法
  let cur = null;
  try { cur = statFn(path); } catch { cur = null; }
  if (!cur || typeof cur.mtimeMs !== 'number') return allow('stat-fail');    // 取不到不拦（让 read 自己报错）
  if (cur.mtimeMs === rec.mtimeMs) {
    if (rec.gated) return allow('retry-release');                            // 去重过一次仍强行再读：放生全文
    return { action: 'stub', why: 'unchanged', stub: READGATE_STUB_TEXT, update: { gated: true } };
  }
  return allow('changed', { update: { mtimeMs: cur.mtimeMs } });             // 变更复合理性，带回新 mtime
}

/**
 * readanchor 渲染：compaction 后的「已读指针清单」，注入前 mtime 巡检分两组——
 * 「已读未变（勿全文重读）」/「读后有变更（需要可重读）」。只注指针不注全文。
 * @param {object} readLog
 * @param {(path:string)=>{mtimeMs:number}|null} statFn
 * @param {{maxEntries?:number, maxChars?:number}} [opts]
 * @returns {string|null} 清单正文；无可注条目 → null
 */
export function renderReadAnchor(readLog, statFn, opts = {}) {
  const maxEntries = opts.maxEntries ?? READANCHOR_MAX_ENTRIES;
  const maxChars = opts.maxChars ?? READANCHOR_MAX_CHARS;
  const keys = Object.keys(readLog || {});
  if (!keys.length) return null;
  const recent = keys.sort((a, b) => readLog[b].lastTs - readLog[a].lastTs).slice(0, maxEntries);
  const unchanged = [];
  const changed = [];
  for (const p of recent) {
    let cur = null;
    try { cur = statFn(p); } catch { cur = null; }
    if (!cur || typeof cur.mtimeMs !== 'number') continue;                   // stat 不到的跳过
    (cur.mtimeMs === readLog[p].mtimeMs ? unchanged : changed).push(p);
  }
  if (!unchanged.length && !changed.length) return null;
  const lines = ['本会话已读文件锚点（compaction 后巡检，按当前 mtime 分组）：'];
  if (unchanged.length) {
    lines.push('【已读未变 · 勿全文重读】（需片段用 rg 定位，确需全文带 offset/limit 抽样）');
    for (const p of unchanged) lines.push(`- ${p}`);
  }
  if (changed.length) {
    lines.push('【读后有变更 · 需要可重读】');
    for (const p of changed) lines.push(`- ${p}`);
  }
  const body = lines.join('\n');
  return body.length <= maxChars ? body : body.slice(0, maxChars);
}
