#!/usr/bin/env node
/**
 * replay.mjs — pi 会话存档的「md 重读画像 + readGate 拦截重放」一次性分析工具。
 *
 * 用途：对 pi 会话 jsonl 目录做确定性统计，产出两类数字：
 *   A. 重读画像：同会话同 md 的重复全文读取（失忆型重读）规模、间隔分布、compaction 相关性、类别分化；
 *   B. readGate 重放：若 extension 拦截「读过且读间无 edit/write」的重复全文 read，可省多少真实 toolResult 字节。
 *
 * 输入无关性：不内嵌任何宿主/仓库路径，会话目录经 argv 传入；类别判定只看路径形态。
 * 判定义（两口径统一）：
 *   - 全文读 = read 且不带 offset>1（分块续读）且不带 limit（抽样）——二者豁免，不算重读也不当首读；
 *   - 重读   = 同会话同 path 的第 2+ 次全文读；
 *   - readGate 放行 = 距上次全文读之间出现同 path 的 edit/write（变更复核，理性重读）；
 *   - 字节数取当时 toolResult 真实大小（不依赖文件现状）。
 * 已知上界偏差：变更检测只见 edit/write 工具调用，bash/git/外部改动不可见 → block 数为上界。
 *
 * 用法：node tools/md-reread-profile/replay.mjs <pi sessions 目录>
 * 证据：docs/report/2026-09-04-pi-md-reread-profile.md 的全部数字由本脚本产出。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) { console.error('usage: node replay.mjs <sessions-dir>'); process.exit(1); }
const byteLen = (s) => Buffer.byteLength(s || '', 'utf-8');

/** 路径形态分类（只看形态，不含任何具体仓库信息）。 */
const catOf = (p) =>
  p.includes('/skills-def/skills/') ? 'kb-skill'
  : (p.includes('/.agents/skills/') || p.includes('/.pi/')) ? 'host-skill'
  : /\/AGENTS[^/]*\.md$/.test(p) ? 'rules'
  : p.includes('/.tmp/') ? 'tmp-plan'
  : p.includes('/docs/') ? 'docs'
  : /\/(TODO|README)[^/]*\.md$/.test(p) ? 'todo-readme' : 'other';

const GAP_LABELS = ['lt2m', 'm2_10', 'm10_60', 'gt1h'];
const gapOf = (ms) => ms < 2 * 60e3 ? 'lt2m' : ms < 10 * 60e3 ? 'm2_10' : ms < 60 * 60e3 ? 'm10_60' : 'gt1h';

const sessions = readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
const agg = {
  sessions: sessions.length,
  fullReads: 0, rereads: 0, rereadBytes: 0,
  afterCompaction: 0, noCompaction: 0,
  gaps: Object.fromEntries(GAP_LABELS.map((k) => [k, 0])),
  gate: { block: 0, saved: 0, releasedChanged: 0 },
  cats: {},   // cat -> {first, reread, rereadBytes, gateBlock, gateSaved, shortGap}
  maxSameFile: 0,
  compactionSessions: 0,
};
const catAgg = (c) => (agg.cats[c] = agg.cats[c] || { first: 0, reread: 0, rereadBytes: 0, gateBlock: 0, gateSaved: 0, shortGap: 0 });

for (const f of sessions) {
  let content; try { content = readFileSync(join(dir, f), 'utf-8'); } catch { continue; }
  const pending = new Map();            // toolCallId -> {path, offset, limit, ts}
  const readState = new Map();          // path -> {changed, lastTs, reads}
  let lastCompactTs = -Infinity;        // 本会话最近一次 compaction 的时间戳
  let hadCompaction = false;

  for (const line of content.split('\n')) {
    if (!line) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e.type === 'compaction') { hadCompaction = true; lastCompactTs = Date.parse(e.timestamp) || lastCompactTs; continue; }
    if (e.type !== 'message') continue;
    const m = e.message; if (!m) continue;
    if (m.role === 'assistant' && Array.isArray(m.content)) {
      for (const b of m.content) {
        if (!b || b.type !== 'toolCall') continue;
        const a = b.arguments || {};
        if (b.name === 'read' && typeof a.path === 'string' && a.path.endsWith('.md'))
          pending.set(b.id, { path: a.path, offset: a.offset || 0, limit: a.limit || 0, ts: Date.parse(e.timestamp) });
        else if ((b.name === 'edit' || b.name === 'write') && typeof (a.path || a.file_path) === 'string') {
          const st = readState.get(a.path || a.file_path);
          if (st) st.changed = true;
        }
      }
      continue;
    }
    if (m.role !== 'toolResult') continue;
    const call = pending.get(m.toolCallId);
    if (!call) continue;
    pending.delete(m.toolCallId);
    if (call.offset > 1 || call.limit > 0) continue;          // 分块/抽样：豁免
    const bytes = (m.content || []).reduce((s, c) => s + byteLen(c && c.text), 0);
    const cat = catOf(call.path);
    const st = readState.get(call.path);
    agg.fullReads++;
    if (!st) {                                                 // 首读
      readState.set(call.path, { changed: false, lastTs: call.ts, reads: 1 });
      catAgg(cat).first++;
      continue;
    }
    // —— 重读 ——
    st.reads++; agg.maxSameFile = Math.max(agg.maxSameFile, st.reads);
    agg.rereads++; agg.rereadBytes += bytes;
    const g = gapOf(call.ts - st.lastTs); agg.gaps[g]++;
    if (g === 'lt2m' || g === 'm2_10') catAgg(cat).shortGap++;
    catAgg(cat).reread++; catAgg(cat).rereadBytes += bytes;
    // compaction 相关性：上次全文读与该次重读之间发生过 compaction
    const prevTs = st.lastTs;
    if (lastCompactTs > prevTs) agg.afterCompaction++; else agg.noCompaction++;
    st.lastTs = call.ts;
    // —— readGate 判定 ——
    if (st.changed) { agg.gate.releasedChanged++; st.changed = false; }
    else { agg.gate.block++; agg.gate.saved += bytes; catAgg(cat).gateBlock++; catAgg(cat).gateSaved += bytes; }
  }
  if (hadCompaction) agg.compactionSessions++;
}

const pct = (a, b) => (b ? (a / b * 100).toFixed(1) : '0.0');
console.log(JSON.stringify({ ...agg, rereadRate: pct(agg.rereads, agg.fullReads) + '%' }, null, 2));
