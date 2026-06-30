#!/usr/bin/env node
/**
 * @file kb-trigger-rate.mjs — 路由自发率粗测（Phase 1 观察件）。扫会话 transcript，统计「出现知识动作
 *   （Read/Bash/web 等）却附近没有 kb 路由宣告」的候选 miss，给出粗自发率。只读、手动跑。
 * @module skills-def/kb/helper/kb-trigger-rate
 *
 * 设计依据：docs/plans/2026-06-15-kb-routing-prompt-enforcement-phase1.md（Phase 1：纯提示词强制 + 可复跑观察）。
 *
 * ⚠️ 诚实地板（硬要求，首行打印）：「该不该路由」是语义判断；本脚本用工具名 + 窗口启发式只 **surface 候选、
 *   不下判决**——Read/Bash 也用于非知识动作（建构/测试/编辑），候选 miss ≠ 确定 miss，须人/AI 复核。
 *
 * 启发式（窗口式，避免把 KB skill 内部的批读误判为 miss）：
 *   逐 assistant 消息走；含 `**[kb-` 宣告标记的消息把「距上次宣告」计数器归零，否则 +1。
 *   一条「知识动作」消息（调用了 Read/Bash/WebSearch/WebFetch/Grep/Glob）若距上次宣告 ≤ WINDOW → 记为已覆盖；
 *   否则记一条候选 miss。连续 miss 折叠成一个 miss 簇（一段无路由的知识工作 = 1 簇）。
 *   粗自发率 = 已覆盖知识动作 / 知识动作总数。
 *
 * 用法:
 *   node skills-def/kb/helper/kb-trigger-rate.mjs [<file.jsonl|dir>] [--n <最近N会话>] [--window <W>]
 *   - 不传路径 → 默认定位 `~/.claude/projects/<编码后的 cwd>/`，扫最近 N 个会话（默认 N=5）。
 *   - 传 .jsonl → 只扫该文件；传目录 → 扫目录内最近 N 个 .jsonl。
 *   - --window 默认 5（宣告后 5 条 assistant 消息内的知识动作算已覆盖）。
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, join, basename } from 'node:path';

const KNOWLEDGE_TOOLS = new Set(['Read', 'Bash', 'WebSearch', 'WebFetch', 'Grep', 'Glob']);
const ANNOUNCE_RE = /\*\*\[kb-/; // kb-routing / kb-<成员> / kb-flow / kb-doctor 任一宣告头

/** @param {string[]} argv @returns {{path: string|null, n: number, window: number}} */
function parseArgs(argv) {
  let path = null, n = 5, window = 5;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--n') n = Number(argv[++i]) || n;
    else if (a === '--window') window = Number(argv[++i]) || window;
    else if (!a.startsWith('--')) path = a;
  }
  return { path, n, window };
}

/** cwd → ~/.claude/projects 下的编码目录名（分隔符与冒号转 `-`）。 @param {string} cwd @returns {string} */
const encodeCwd = (cwd) => cwd.replace(/[:\\/]/g, '-');

/** 解析要扫的 .jsonl 文件列表。 @param {{path: string|null, n: number}} a @returns {string[]} */
function resolveFiles({ path, n }) {
  let dir;
  if (path) {
    if (path.endsWith('.jsonl')) return existsSync(path) ? [resolve(path)] : [];
    dir = resolve(path);
  } else {
    dir = join(homedir(), '.claude', 'projects', encodeCwd(process.cwd()));
  }
  if (!existsSync(dir)) {
    console.error(`[kb-trigger-rate] 找不到 transcript 目录：${dir}\n  传一个 .jsonl 路径或目录作参数（如 ~/.claude/projects/<proj>/<id>.jsonl）。`);
    process.exit(1);
  }
  return readdirSync(dir)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => join(dir, f))
    .map((p) => ({ p, m: statSync(p).mtimeMs }))
    .sort((a, b) => b.m - a.m)
    .slice(0, n)
    .map((x) => x.p);
}

/**
 * 扫一个会话文件，返回统计 + 候选 miss 簇。
 * @param {string} file @param {number} window @returns {{kActions: number, covered: number, missClusters: object[], assistantMsgs: number, announced: number}}
 */
function scanFile(file, window) {
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  let sinceAnnounce = Infinity, kActions = 0, covered = 0, assistantMsgs = 0, announced = 0, turn = 0;
  const missClusters = [];
  let inMissCluster = false;
  for (const ln of lines) {
    let d; try { d = JSON.parse(ln); } catch { continue; }
    if (d.type !== 'assistant' || !d.message || !Array.isArray(d.message.content)) continue;
    assistantMsgs++; turn++;
    const tools = d.message.content.filter((c) => c.type === 'tool_use');
    const texts = d.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    const hasAnnounce = ANNOUNCE_RE.test(texts);
    if (hasAnnounce) { sinceAnnounce = 0; announced++; } else { sinceAnnounce++; }
    const kTools = tools.filter((t) => KNOWLEDGE_TOOLS.has(t.name));
    if (kTools.length === 0) { inMissCluster = false; continue; }
    kActions++;
    if (sinceAnnounce <= window) { covered++; inMissCluster = false; continue; }
    // 候选 miss：附近窗口内无宣告
    if (inMissCluster) {
      missClusters[missClusters.length - 1].count++;
    } else {
      const t0 = kTools[0];
      const target = t0.name === 'Bash' ? (t0.input?.command || '').slice(0, 50)
        : (t0.input?.file_path || t0.input?.path || t0.input?.pattern || t0.input?.query || t0.input?.url || '').toString().slice(0, 50);
      missClusters.push({ turn, tools: kTools.map((t) => t.name).join('+'), target, count: 1 });
      inMissCluster = true;
    }
  }
  return { kActions, covered, missClusters, assistantMsgs, announced };
}

// --- main ---
const args = parseArgs(process.argv.slice(2));
const files = resolveFiles(args);

console.log('⚠️  「该不该路由」是语义判断；本脚本用工具名+窗口启发式只 surface 候选、不下判决。');
console.log('    Read/Bash 也用于建构/测试/编辑等非知识动作 → 候选 miss ≠ 确定 miss，须人/AI 复核。\n');

if (files.length === 0) { console.error('[kb-trigger-rate] 没有可扫的 .jsonl。'); process.exit(1); }

let totK = 0, totCov = 0;
for (const f of files) {
  const r = scanFile(f, args.window);
  totK += r.kActions; totCov += r.covered;
  const rate = r.kActions ? `${r.covered}/${r.kActions} = ${(100 * r.covered / r.kActions).toFixed(0)}%` : 'n/a（无知识动作）';
  const missTotal = r.missClusters.reduce((s, c) => s + c.count, 0);
  console.log(`▸ ${basename(f)}`);
  console.log(`  assistant 消息 ${r.assistantMsgs} ｜ 带宣告 ${r.announced} ｜ 知识动作 ${r.kActions} ｜ 已覆盖 ${r.covered} ｜ 候选 miss ${missTotal}（${r.missClusters.length} 簇）｜ 粗自发率 ${rate}`);
  for (const c of r.missClusters) {
    console.log(`    miss turn#${c.turn}  ${c.tools}${c.count > 1 ? ` ×${c.count}` : ''}  «${c.target}»`);
  }
}
if (files.length > 1) {
  const rate = totK ? `${(100 * totCov / totK).toFixed(0)}%` : 'n/a';
  console.log(`\n合计（${files.length} 会话, window=${args.window}）：知识动作 ${totK} ｜ 已覆盖 ${totCov} ｜ 粗自发率 ${rate}`);
}
