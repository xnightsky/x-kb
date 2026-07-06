#!/usr/bin/env node
/**
 * @file kb-doctor.mjs — KB 体系聚合诊断（确定性脚本，无 LLM）。
 * @module skills-def/kb/cli/kb-doctor
 *
 * 聚合多类检查并按风险分级输出（人类可读，`**[kb-doctor]**` 警示头）：
 *   1. consistency — 委托 kb-check-consistency.mjs（链接/status/superseded/manifest 路径）
 *   2. routing     — 委托 kb-check-routing.mjs（触发词互斥/子模式覆盖/级联闭合）
 *   3. topology    — 委托 kb-check-topology.mjs（.kb-topology.example.yaml ↔ README 单向对账）
 *   4. probe       — external_sources 注册表 cli:<bin> 源的 PATH 探测
 *                    （mcp:<server> 是会话态，脚本探不到，标注「由 Agent 调度时探测」）
 *   5. install     — skills-def 各 skill 在 .claude/skills / .agents/skills 的安装链接齐全性
 *
 * 风险分级（与 kb-doctor SKILL.md / kb-curate 联动协议一致）：
 *   低 = 纯机械可自动修（本脚本 --fix 范围：仅补装缺失的 skill 安装链接）
 *   中 = 建议联动 kb-curate scan（只读出候选清单）
 *   高 = 仅口头建议，人批后才可动（propose/execute 闸门不变）
 *
 * 检查分两档（触发频率控制，2026-06-07 用户拍板）：
 *   fast（默认 / hook 每 session）：consistency / routing / topology / probe / install / C2-状态倒挂 / C3-废弃未标
 *     5. C2-状态倒挂 — TODO active 区块 ↔ 其归档计划 frontmatter status 对账（计划已完结/被取代仍挂面板记 mid）
 *     6. C3-废弃未标 — 计划声明 superseded_by 但自身 status 非 superseded（取代关系已声明未收口，记 mid）
 *       （C2/C3 = 核心冲突结构传感，GC 电路自动触发判据；设计见 docs/design/2026-06-09-kb-gc-compaction-circuit.md。
 *        仅 doc↔doc 结构对账；doc↔代码语义账实差归 N1、「该废而无人声明」归 N3，均非核心、不在本脚本。）
 *   deep（--deep 才跑；建议阶段收口或每周一次）：
 *     7. bloat  — AGENTS*.md 臃肿代理指标（>150 行或 >15KB 记 mid，语义判断归 curate scan，脚本只叫人）
 *     8. naming — skills-def 顶层 skill 命名前缀规范（kb-/debug-/biz-；存量白名单豁免）
 *   「是否要定制业务 skill」属语义涌现判断，脚本无数据源（session 历史是宿主域），
 *   归 kb-doctor SKILL.md 的 Agent 侧深诊断清单 + kb-plan retrospective，不在本脚本。
 *
 * 用法:
 *   node skills-def/kb/cli/kb-doctor.mjs            # fast 档诊断，人类可读
 *   node skills-def/kb/cli/kb-doctor.mjs --deep     # fast + deep 全量
 *   node skills-def/kb/cli/kb-doctor.mjs --digest   # 只输出问题摘要（SessionStart hook 用；恒 exit 0 不阻塞会话）
 *   node skills-def/kb/cli/kb-doctor.mjs --json     # 机器可读
 *   node skills-def/kb/cli/kb-doctor.mjs --fix      # 自动修复「低」级项（当前仅补装安装链接），其余照常报告
 *
 * @behavior 退出码契约
 *   Given 跑完全部检查；When 存在任一 error 级发现且非 --digest 模式；Then exit 1，否则 exit 0（--digest 恒 0，hook 不得阻塞会话）。
 * @behavior --fix 边界
 *   Given --fix 传入；When 发现可修项；Then 只修「低」级清单内动作（补链接），修复后重检并报告；绝不触碰文档内容（那是 kb-curate 人批域）。
 */

import { readFileSync, existsSync, readdirSync, lstatSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  manifestPath,
  repoRoot,
  EXTERNAL_SOURCE_DEFAULTS,
  parseManifestExternalSources,
} from './lib/kb-manifest.mjs';
import { ok as okPrint } from './lib/output.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');

const args = new Set(process.argv.slice(2));
const MODE = args.has('--json') ? 'json' : args.has('--digest') ? 'digest' : 'full';
const FIX = args.has('--fix');
const DEEP = args.has('--deep');

/** @type {{level:'low'|'mid'|'high', check:string, msg:string, fixable?:boolean, fixed?:boolean}[]} */
const findings = [];
const okLines = [];

/** 记一条发现。 @param {'low'|'mid'|'high'} level 风险级 @param {string} check 检查名 @param {string} msg 描述 @param {boolean} [fixable] 是否在 --fix 低风险清单内 @returns {void} */
function finding(level, check, msg, fixable = false) { findings.push({ level, check, msg, fixable }); }
/** 记一条通过项（full 模式展示）。 @param {string} msg 描述 @returns {void} */
function ok(msg) { okLines.push(msg); }

// --- 1/2. 委托既有检查器 ---
// Given 两个检查器各自维护退出码契约；When spawnSync 收集 exit + stdout；
// Then exit!=0 记 mid 级发现（文档账面问题默认走 curate scan 联动），exit=0 记通过。
for (const [name, script] of [
  ['consistency', 'kb-check-consistency.mjs'],
  ['routing', 'kb-check-routing.mjs'],
  ['topology', 'kb-check-topology.mjs'],
]) {
  const r = spawnSync(process.execPath, [join(__dirname, script)], { encoding: 'utf-8' });
  if (r.status === 0) {
    ok(`${name}: 通过（${script}）`);
  } else {
    const failLines = (r.stdout || '').split('\n').filter((l) => l.startsWith('✗'));
    finding('mid', name, `${script} exit=${r.status}：${failLines.join(' / ') || '见单独运行输出'}`);
  }
}

// --- 3. probe：外部源注册表 cli 探测 + 字段契约校验 ---
// Given 注册表（manifest 实写按源整体覆盖默认）；When 校验字段取值并对 cli:<bin> 做 PATH 探测；
// Then 字段非法记 mid（账面问题）；cli 探测不过记 mid（提示装回或关源，不自动改注册表）；mcp 源标注由 Agent 探测。
let sources = { ...EXTERNAL_SOURCE_DEFAULTS };
if (existsSync(manifestPath)) {
  try {
    const written = parseManifestExternalSources(readFileSync(manifestPath, 'utf-8'));
    for (const [name, fields] of Object.entries(written)) sources[name] = fields;
  } catch (e) {
    finding('mid', 'probe', `manifest 解析失败: ${e.message}`);
  }
}
const FIELD_RULES = {
  enabled: (v) => v === 'true' || v === 'false',
  probe: (v) => v === 'builtin' || /^(mcp|cli):[\w@/-]+$/.test(v),
  recall: (v) => v === 'research-first' || v === 'none',
  source_grade: (v) => /^S\d(-S\d)?$/.test(v),
};
for (const [name, f] of Object.entries(sources)) {
  for (const [field, rule] of Object.entries(FIELD_RULES)) {
    if (f[field] !== undefined && !rule(f[field])) {
      finding('mid', 'probe', `源 ${name} 字段 ${field}="${f[field]}" 不符合契约（见 .kb-manifest.example.yaml）`);
    }
  }
  if (f.enabled !== 'true') { ok(`probe ${name}: ⛔禁用（enabled:${f.enabled ?? 'false'}），跳过探测`); continue; }
  const probe = f.probe ?? '';
  if (probe === 'builtin') { ok(`probe ${name}: builtin 恒可用`); continue; }
  if (probe.startsWith('mcp:')) { ok(`probe ${name}: ${probe} 会话态，由 Agent 调度时探测`); continue; }
  if (probe.startsWith('cli:')) {
    const bin = probe.slice(4);
    const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', [bin], { encoding: 'utf-8' });
    if (which.status === 0) ok(`probe ${name}: cli:${bin} 在 PATH ✓`);
    else finding('mid', 'probe', `源 ${name} 启用但 cli:${bin} 不在 PATH——装回该 CLI，或本地注册表把该源 enabled:false`);
  }
}

// --- 4. install：skills-def → 安装目录链接齐全性（唯一的「低」级可自动修项）---
// Given skills-def 顶层与 kb/ 子层的每个含 SKILL.md 目录都应在两个安装目录有同名链接；
// When 逐个检查 .claude/skills/<name> 与 .agents/skills/<name> 是否存在；
// Then 缺失记 low 级（--fix 用 junction/symlink 补装；junction 对 Windows 免提权）。
const skillDirs = [];
for (const entry of readdirSync(resolve(repoRoot, 'skills-def'), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  if (existsSync(join(repoRoot, 'skills-def', entry.name, 'SKILL.md'))) skillDirs.push({ name: entry.name, src: `skills-def/${entry.name}` });
}
for (const entry of readdirSync(kbRoot, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  if (existsSync(join(kbRoot, entry.name, 'SKILL.md'))) skillDirs.push({ name: entry.name, src: `skills-def/kb/${entry.name}` });
}
const INSTALL_DIRS = ['.claude/skills', '.agents/skills'];
const missingLinks = [];
for (const { name, src } of skillDirs) {
  for (const dir of INSTALL_DIRS) {
    const linkPath = join(repoRoot, dir, name);
    // lstat 而非 stat：junction/symlink 本身存在即算装上（目标活性由源目录保证）
    let exists = false;
    try { lstatSync(linkPath); exists = true; } catch { /* 缺失 */ }
    if (!exists) missingLinks.push({ name, src, dir });
  }
}
if (missingLinks.length === 0) {
  ok(`install: ${skillDirs.length} 个 skill 在 ${INSTALL_DIRS.join(' + ')} 链接齐全`);
} else {
  for (const m of missingLinks) finding('low', 'install', `${m.dir}/${m.name} 缺失（源 ${m.src}）`, true);
}

// --- 5/6. 核心冲突结构传感（GC 电路自动触发判据，fast 档）---
// 设计真相源：docs/design/2026-06-09-kb-gc-compaction-circuit.md。C2/C3 均「中」级 → 联动 kb-curate scan。
{
  const plansDir = join(repoRoot, 'docs', 'plans');
  // 读 plans frontmatter：status + superseded_by（解析语义与 kb-check-consistency.mjs 一致）
  /** @type {Map<string,{status:string|null, supersededBy:string[]}>} */
  const planMeta = new Map();
  if (existsSync(plansDir)) {
    for (const f of readdirSync(plansDir).filter((n) => n.endsWith('.md') && n !== 'INDEX.md')) {
      const c = readFileSync(join(plansDir, f), 'utf-8');
      const st = c.match(/^status:\s*(\w+)/m);
      const sb = c.match(/^superseded_by:\s*(.+)/m);
      const targets = sb
        ? sb[1].trim().replace(/["']/g, '').replace(/^\[|\]$/g, '').split(',').map((t) => t.trim()).filter((t) => t && t !== '~' && t.toLowerCase() !== 'null')
        : [];
      planMeta.set(f, { status: st ? st[1] : null, supersededBy: targets });
    }
  }

  // 5. C2-状态倒挂：TODO active 区块 ↔ 其归档计划 frontmatter status。
  // Given TODO.md 按 `## ` 分区块、每区块带 状态：<v> 与 归档文档行的 docs/plans 链接；
  // When 区块声明 active 但其归档计划 status 已 done/completed/superseded/archived；
  // Then 记 mid（账面倒挂）。只对「归档文档行」主计划判（避免历史指针引用误报）；doc↔代码语义差归 N1，不在此。
  const CLOSED = new Set(['done', 'completed', 'superseded', 'archived']);
  const todoPath2 = join(repoRoot, 'TODO.md');
  if (existsSync(todoPath2)) {
    const sections = readFileSync(todoPath2, 'utf-8').split(/^## /m).slice(1);
    let c2hits = 0;
    for (const sec of sections) {
      const title = sec.split('\n', 1)[0].trim();
      const statusM = sec.match(/状态[：:]\s*(\w+)/);
      if (!statusM || statusM[1] !== 'active') continue;
      const archM = sec.match(/归档文档[：:][^\n]*?`docs\/plans\/([^`]+\.md)`/);
      if (!archM) continue;
      const meta = planMeta.get(archM[1]);
      if (meta && meta.status && CLOSED.has(meta.status)) {
        c2hits++;
        finding('mid', 'C2-状态倒挂', `TODO「${title}」声明 active，但归档计划 ${archM[1]} 已 status=${meta.status}——账面倒挂，建议 kb-curate scan 核账后下面板/改状态`);
      }
    }
    if (c2hits === 0) ok('C2 状态倒挂: TODO 活跃区块与其归档计划 status 无倒挂');
  }

  // 6. C3-废弃未标：计划声明 superseded_by 指针，但自身 status 仍非 superseded。
  // Given 某 plan frontmatter 带非空 superseded_by；When 其 status != superseded；
  // Then 记 mid（取代关系已声明但状态未收口）。「该废而无人声明」属语义、归 N3（非核心），不在此结构判据。
  let c3hits = 0;
  for (const [f, meta] of planMeta) {
    if (meta.supersededBy.length > 0 && meta.status !== 'superseded') {
      c3hits++;
      finding('mid', 'C3-废弃未标', `${f} 声明 superseded_by→${meta.supersededBy.join(',')} 但 status=${meta.status ?? '缺失'}（非 superseded）——建议 kb-curate scan 标 superseded 收口`);
    }
  }
  if (planMeta.size > 0 && c3hits === 0) ok('C3 废弃未标: 声明取代关系的计划 status 均已标 superseded');
}

// --- 7/8. deep 档（--deep 才跑：低频检查，频率控制）---
if (DEEP) {
  // 5. bloat：AGENTS*.md 臃肿代理指标。
  // Given 根目录 AGENTS*.md；When 行数 >150 或字节 >15KB；Then 记 mid（建议 kb-curate scan 按修剪协议逐行评估）。
  const BLOAT_LINES = 150;
  const BLOAT_BYTES = 15 * 1024;
  for (const f of readdirSync(repoRoot).filter((n) => /^AGENTS.*\.md$/.test(n))) {
    const content = readFileSync(join(repoRoot, f), 'utf-8');
    const lines = content.split('\n').length;
    const bytes = Buffer.byteLength(content, 'utf-8');
    if (lines > BLOAT_LINES || bytes > BLOAT_BYTES) {
      finding('mid', 'bloat', `${f} ${lines} 行 / ${(bytes / 1024).toFixed(1)}KB 超阈值（${BLOAT_LINES} 行 / 15KB）——建议 kb-curate scan 按「逐行问删了会犯错吗」修剪协议评估`);
    } else {
      ok(`bloat ${f}: ${lines} 行 / ${(bytes / 1024).toFixed(1)}KB 在阈值内`);
    }
  }
  // 6. naming：skill 命名前缀 + 目录放置规范。
  // Given skills-def 全部 skill（含 kb/ 子层）；When 校验前缀（kb-/debug-/biz-，存量白名单豁免）
  // 与放置（kb/ 目录保留给 kb- 族；biz- 等业务 skill 必须在 skills-def 顶层）；
  // Then 违规记 mid（提示改名/挪目录或入白名单，绝不自动改——破坏性动作归人批）。
  const PREFIXES = ['kb-', 'debug-', 'biz-'];
  const LEGACY_WHITELIST = new Set(['bootstrap-worktree', 'agent-browser-recipes']);
  for (const { name, src } of skillDirs) {
    const inKbDir = src.startsWith('skills-def/kb/');
    if (inKbDir && !name.startsWith('kb-')) {
      finding('mid', 'naming', `${src}：skills-def/kb/ 目录保留给 kb- 族，业务 skill（biz-）放 skills-def 顶层`);
      continue;
    }
    if (!inKbDir && name.startsWith('kb-')) {
      finding('mid', 'naming', `${src}：kb- 族 skill 应放在 skills-def/kb/ 目录下`);
      continue;
    }
    if (PREFIXES.some((p) => name.startsWith(p)) || LEGACY_WHITELIST.has(name)) {
      ok(`naming ${name}: 前缀与放置符合规范`);
    } else {
      finding('mid', 'naming', `skill "${name}" 不符合前缀规范（kb-/debug-/biz-）且不在存量白名单——业务定制 skill 用 biz- 前缀、放 skills-def 顶层`);
    }
  }
}

// --- --fix：仅低级清单（补装链接）---
if (FIX && missingLinks.length > 0) {
  for (const m of missingLinks) {
    const link = join(repoRoot, m.dir, m.name);
    const target = join(repoRoot, m.src);
    const r = process.platform === 'win32'
      ? spawnSync('cmd', ['/c', 'mklink', '/J', link, target], { encoding: 'utf-8' })
      : spawnSync('ln', ['-s', target, link], { encoding: 'utf-8' });
    const fi = findings.find((x) => x.check === 'install' && x.msg.includes(`${m.dir}/${m.name}`));
    if (r.status === 0 && fi) fi.fixed = true;
  }
}

// --- 输出 ---
const errorCount = findings.filter((f) => !f.fixed).length;
if (MODE === 'json') {
  console.log(JSON.stringify({ ok: errorCount === 0, findings, passed: okLines }, null, 2));
} else if (MODE === 'digest') {
  // hook 注入用：无问题零输出（不占上下文）；有问题输出紧凑警示块
  if (errorCount > 0) {
    console.log('**[kb-doctor]** KB 需要处理（SessionStart 自检）：');
    for (const f of findings.filter((x) => !x.fixed)) {
      console.log(`- [${f.level === 'low' ? '低·可自动修' : f.level === 'mid' ? '中·建议 curate scan' : '高·需人批'}] ${f.check}: ${f.msg}`);
    }
    console.log('处理：低→`node skills-def/kb/cli/kb-doctor.mjs --fix`；中→kb-routing 分发 kb-curate scan；高→口头建议等人批。');
  }
} else {
  console.log('**[kb-doctor]** 诊断报告');
  for (const l of okLines) okPrint(l);
  for (const f of findings) {
    const tag = f.fixed ? '✓已修' : f.level === 'low' ? '低·可自动修' : f.level === 'mid' ? '中·建议 curate scan' : '高·需人批';
    console.log(`${f.fixed ? '✓' : '✗'} [${tag}] ${f.check}: ${f.msg}`);
  }
  console.log('');
  console.log(`通过: ${okLines.length}，发现: ${findings.length}（未处理 ${errorCount}）`);
}
process.exit(MODE === 'digest' ? 0 : errorCount > 0 ? 1 : 0);
