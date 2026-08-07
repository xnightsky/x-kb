#!/usr/bin/env node
/**
 * @file kb-trace.mjs — 召回 trace（可选、默认关的观测留痕）
 * @module cli/lib/kb-trace
 *
 * 目的：把每次「召回」（scenarios/scenario/attention）追加成一行 JSONL，明确标注来源
 *   source: hook（被动，hook 子进程触发）| manual（主动，AI/人直接调 CLI），
 * 方便事后 `tail` 回看：hook 触发了几次、每次 surface 了什么、主动 vs 被动各多少。
 *
 * 默认关（cli.trace.enable 缺省即 false）；开启后落盘位置：
 *   cli.trace.path（loader 已展开 ${REPO_ROOT}/${X_KB_HOME} 插值）优先，
 *   否则缺省贴运行时拓扑文件同目录的 recall-trace.jsonl（消费方 X_KB_DIR=.tmp/.x-kb → 落 .tmp/.x-kb/）。
 *
 * 来源归因走 env：hook 适配器 spawn 子进程时置 X_KB_SOURCE=hook / X_KB_EVENT=<宿主事件名> / X_KB_HOST=<宿主名>；
 *   AI 的 Bash 工具直接调 CLI 时无此 env → 记为 manual。hook 子进程临时、env 不泄漏给别的调用。
 *
 * 落盘全程 best-effort：任何异常都吞掉、绝不抛（仿 kb-flow.writeSyncMarker / kb-debt-hook.logInjection）——
 * 观测失败绝不能影响召回本身。
 *
 * 体积控制（2026-08-07 追加）：
 *   - 心跳去重：新条目与文件末行仅 ts 不同（连续重复心跳，如 attention 菜单轮询）→ 跳过不写；
 *   - 轮转：append 前文件 ≥ cli.trace.maxBytes（缺省 1 MiB，置 0 关闭）→ 整文件改名 <file>.1（单备份、覆盖旧的）。
 */

import { appendFileSync, mkdirSync, existsSync, statSync, renameSync, openSync, readSync, closeSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { isTraceEnabled, topologyPath } from './kb-topology.mjs';
import { findRepoRoot } from './kb-paths.mjs';

/** 缺省 trace 文件名（落在运行时拓扑文件同目录）。 */
export const TRACE_FILENAME = 'recall-trace.jsonl';

/** 缺省轮转阈值（cli.trace.maxBytes 未配置时）；置 0 关闭轮转。 */
export const TRACE_DEFAULT_MAX_BYTES = 1024 * 1024; // 1 MiB

/** 心跳去重的末行读取窗口：末行超过此长度则比对失败、照常 append（fail-open，不漏记）。 */
const TAIL_READ_BYTES = 8192;

/**
 * 本地时间 ISO 字符串（带时区 offset），如 2026-08-07T14:02:40.441+08:00。
 * 人读 trace 时与本地时钟一致，offset 又保证了无歧义、可跨时区换算。
 *
 * @param {Date} [d]
 * @returns {string}
 */
export function localIsoWithOffset(d = new Date()) {
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const offMin = -d.getTimezoneOffset();                // UTC 以东为正（分钟）
  const sign = offMin >= 0 ? '+' : '-';
  const abs = Math.abs(offMin);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/**
 * 解析 trace 落盘绝对路径。
 * cli.trace.path（loader 已插值）优先；否则缺省 = 运行时拓扑文件同目录/recall-trace.jsonl。
 *
 * @param {object|null} topology
 * @returns {string}
 */
export function resolveTracePath(topology) {
  const configured = topology?.cli?.trace?.path;
  if (typeof configured === 'string' && configured.trim() !== '') return configured;
  return resolve(dirname(topologyPath), TRACE_FILENAME);
}

/**
 * 读文件最后一个非空行（只读尾部窗口，不整文件加载）；文件不存在/为空 → null。
 * @param {string} file
 * @returns {string|null}
 */
function readLastLine(file) {
  if (!existsSync(file)) return null;
  const fd = openSync(file, 'r');
  try {
    const size = statSync(file).size;
    if (size === 0) return null;
    const buf = Buffer.alloc(Math.min(size, TAIL_READ_BYTES));
    readSync(fd, buf, 0, buf.length, size - buf.length);
    const lines = buf.toString('utf-8').split('\n').filter((l) => l.trim() !== '');
    return lines.length ? lines[lines.length - 1] : null;
  } finally { closeSync(fd); }
}

/** 去掉行首的 ts 字段（record 字面量里 ts 恒为第一键）→ 用于「仅 ts 不同」的心跳判重。 */
const stripTs = (line) => line.replace(/^\{"ts":"[^"]*",/, '{');

/**
 * append 前按需轮转：文件 ≥ maxBytes → 整文件改名 <file>.1（单备份、覆盖旧的）。
 * @param {string} file @param {number} maxBytes
 * @returns {void}
 */
function rotateIfNeeded(file, maxBytes) {
  if (!(maxBytes > 0) || !existsSync(file)) return;
  if (statSync(file).size < maxBytes) return;
  renameSync(file, `${file}.1`);
}

/**
 * 追加一条召回 trace（JSONL 一行）。未开启则 no-op；任何异常都吞掉、绝不抛。
 *
 * @param {object|null} topology - 已加载的拓扑（读 cli.trace.enable / path）
 * @param {object} entry - 事件字段（如 {verb, count, ids} / {verb, id, matched, hops} / {verb, mode}）
 * @returns {void}
 */
export function traceRecall(topology, entry) {
  try {
    if (!isTraceEnabled(topology)) return;               // 默认关：未显式开启即静默
    const record = {
      ts: localIsoWithOffset(),                          // 本地时间 + offset，如 2026-08-07T14:02:40.441+08:00
      source: process.env.X_KB_SOURCE || 'manual',       // hook 子进程置 hook；缺省 manual（主动）
      host: process.env.X_KB_HOST || null,               // 宿主名（claude/pi/kimi）；manual 缺 env 为 null
      event: process.env.X_KB_EVENT || null,             // 宿主事件名（SessionStart/context/tool_call/…）；manual 为 null
      session: process.env.KB_FLOW_SESSION || process.env.CLAUDE_CODE_SESSION_ID || null,
      repo: findRepoRoot(process.cwd()),                 // 宿主仓根（worktree 各自为根），不记 cwd
      policyVersion: topology?.cli?.hook?.injection?.policyVersion ?? null, // 实验臂锚点：按 version 分桶归因
      ...entry,
    };
    const file = resolveTracePath(topology);
    mkdirSync(dirname(file), { recursive: true });        // 缺省 .tmp/.x-kb/ 可能尚不存在
    const line = JSON.stringify(record);
    const last = readLastLine(file);
    if (last !== null && stripTs(last) === stripTs(line)) return; // 连续重复心跳（仅 ts 不同）→ 跳过
    rotateIfNeeded(file, topology?.cli?.trace?.maxBytes ?? TRACE_DEFAULT_MAX_BYTES);
    appendFileSync(file, line + '\n');                    // append 不覆盖，天然可 tail
  } catch { /* 观测失败绝不影响召回主流程 */ }
}
