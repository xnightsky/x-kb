#!/usr/bin/env node
/**
 * @file kb-check-routing.mjs — KB 路由结构静态校验（无 LLM）。
 * @module cli/kb-check-routing
 *
 * 【诚实定位】只做静态结构检查，不调用 LLM、不验证 Agent 真实行为。检查三件事：
 *   A. 触发词互斥：同一 skill 内，没有两个子模式声明了相同的触发词（否则路由二义）。
 *   B. 子模式覆盖：frontmatter 声明的每个子模式，至少有一个 .recall/ 队列 case 覆盖
 *      （case 的 decision.answer_mode.eq 即该 case 验证的子模式；否则无人验证）。
 *   C. 级联引用闭合：Cascade Protocol 里引用的子模式标识，必须是某 skill 真实声明过的
 *      （否则是悬空引用——人肉抓到的「风险评估→方案评估」就是这类）。
 *
 * 它【不能】证明 Agent 真的会按触发词路由——那需要 LLM-as-Judge（T2，独立后续项）。
 * 通过只代表“路由规格自洽”，不代表“路由行为正确”。
 *
 * 用法: node cli/kb-check-routing.mjs
 *
 * @behavior 退出码契约
 *   Given 跑完 A/B/C 三组检查；When 任一项 fail；Then exit 1，否则 exit 0（纯静态，不挡在 LLM 行为之前）。
 */

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { ok as okPrint, fail as failPrint } from './lib/output.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');                 // 仓库根 (x-kb)

/**
 * 约定发现：skills-def/skills/ 下含 SKILLS.md 的目录即一个 skill（oh-my-zsh 式约定发现，零硬编码）。
 *
 * @behavior
 *   Given skillsRoot 下若干子目录；When 某子目录含 SKILLS.md 文件；
 *   Then 该目录名计入结果，按字母序排列；否则跳过。
 *
 * @param {string} skillsRoot - skills-def/skills/ 的绝对路径。
 * @returns {string[]} skill 目录名列表（按字母序）。
 */
export function discoverSkillDirs(skillsRoot) {
  return readdirSync(skillsRoot)
    .filter((d) => {
      const p = join(skillsRoot, d);
      return statSync(p).isDirectory() && existsSync(join(p, 'SKILLS.md'));
    })
    .sort();
}

/**
 * 解析 SKILL.md frontmatter 的 `sub_modes: [a, b, c]` 行。
 *
 * @behavior
 *   Given SKILL.md 文本；When 匹配 frontmatter 的 sub_modes 行内数组；
 *   Then 返回子模式标识数组，缺该行时返回空数组。
 *
 * @param {string} content - SKILL.md 的完整文本。
 * @returns {string[]} 子模式标识列表。
 */
function parseSubModes(content) {
  const m = content.match(/^sub_modes:\s*\[([^\]]*)\]/m);
  return m ? m[1].split(',').map(s => s.trim()).filter(Boolean) : [];
}

/**
 * 解析 `## Sub-modes` 表，取每个子模式「触发信号」列里引号内的 token（全/半角引号都认）。
 *
 * @behavior
 *   Given SKILL.md 含一张以「子模式 / 触发」为表头的 Sub-modes 表；
 *   When 定位表头、识别两列下标并逐行抽取触发列引号内 token；
 *   Then 返回 `{ 子模式: [触发词...] }`；找不到段落或表头时返回 `{}`。
 *
 * @param {string} content - SKILL.md 的完整文本。
 * @returns {Record<string, string[]>} 子模式到其触发词数组的映射。
 */
function parseTriggerTokens(content) {
  const lines = content.split('\n');
  const start = lines.findIndex(l => /^##\s+Sub-modes\b/.test(l));
  if (start < 0) return {};
  let header = -1;
  for (let j = start + 1; j < lines.length; j++) {
    if (/^#{2,3}\s/.test(lines[j])) break;
    if (lines[j].includes('|') && lines[j].includes('子模式') && lines[j].includes('触发')) { header = j; break; }
  }
  if (header < 0) return {};
  const cols = lines[header].split('|').map(c => c.trim());
  const subIdx = cols.findIndex(c => c === '子模式');
  const trigIdx = cols.findIndex(c => c.includes('触发'));
  if (subIdx < 0 || trigIdx < 0) return {};

  const result = {};
  for (let j = header + 2; j < lines.length; j++) {       // +2 跳过分隔行
    const line = lines[j];
    if (/^#{2,3}\s/.test(line) || !line.trim().startsWith('|')) break;
    const cells = line.split('|').map(c => c.trim());
    const sub = cells[subIdx];
    if (!sub || sub === '---') continue;
    const tokens = [];
    for (const m of (cells[trigIdx] || '').matchAll(/[“"]([^“”"]+)[”"]/g)) tokens.push(m[1].trim());
    result[sub] = tokens;
  }
  return result;
}

// 仅作为主模块执行时才跑 CLI：顶层 process.exit 会把静态 import 本文件的测试进程无声杀死（exit 0 假绿），
// 与 kb-check-topology.mjs 的 isMain 闸门同一动机——库用途（如测试里 import discoverSkillDirs）必须走此闸门。
const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) runCheckRoutingCli();

/** check-routing CLI 主流程（A/B/C 三组静态检查，错误数决定退出码）。 @returns {void} */
function runCheckRoutingCli() {
const SKILLS = discoverSkillDirs(join(kbRoot, 'skills-def', 'skills'));

let errors = 0, checks = 0;
/** 记一项通过：累加 checks 并打印 ✓。 @param {string} m - 描述。 @returns {void} */
const ok = (m) => { checks++; okPrint(m); };
/** 记一项失败：累加 checks 与 errors（决定非零退出码）并打印 ✗。 @param {string} m - 描述。 @returns {void} */
const fail = (m) => { checks++; errors++; failPrint(m); };

// 载入三个 skill 定义
const defs = {};
for (const s of SKILLS) {
  const content = readFileSync(join(kbRoot, 'skills-def', 'skills', s, 'SKILLS.md'), 'utf-8');
  defs[s] = { content, subModes: parseSubModes(content), triggers: parseTriggerTokens(content) };
}
const globalSubModes = new Set(Object.values(defs).flatMap(d => d.subModes));

// 载入子模式覆盖：新结构下各成员的 .recall/*.yaml，
// case 的 decision.answer_mode.eq 即该 case 验证的子模式（迁移自旧 fixture 的 sub_mode 字段）。
// answer_mode.eq=none 是「L0 短路/不触发」对照项，不计入子模式覆盖。
const coverage = {};
for (const s of SKILLS) {
  const dir = join(kbRoot, 'skills-def', 'skills', s, '.recall');
  let files;
  try { files = readdirSync(dir).filter(f => f.endsWith('.yaml')); } catch { continue; }
  for (const f of files) {
    const data = parseYaml(readFileSync(join(dir, f), 'utf-8'));
    for (const c of data?.cases || []) {
      const mode = c?.expected?.decision?.answer_mode?.eq;
      if (mode && mode !== 'none') (coverage[s] ||= new Set()).add(mode);
    }
  }
}

console.log('KB Routing Check (静态结构，无 LLM)');
console.log('='.repeat(50));

// === A. 触发词互斥 ===
// Given 同一 skill 内各子模式各自声明触发词；When 发现同一触发词被两个子模式认领；
// Then fail（路由二义），全互斥则 pass。
console.log('\n[A] 子模式触发词互斥');
for (const s of SKILLS) {
  const owner = new Map();
  let conflict = false;
  for (const [sub, tokens] of Object.entries(defs[s].triggers)) {
    for (const t of tokens) {
      if (owner.has(t) && owner.get(t) !== sub) {
        fail(`${s}: 触发词 "${t}" 同时属于 ${owner.get(t)} 和 ${sub}（路由二义）`);
        conflict = true;
      } else owner.set(t, sub);
    }
  }
  if (!conflict) ok(`${s}: ${owner.size} 个触发词无重叠`);
}

// === B. 子模式覆盖 ===
// Given skill 声明了 N 个子模式；When 比对 .recall/ 队列实际覆盖到的子模式集合（answer_mode.eq）；
// Then 存在未被任何 case 覆盖的子模式即 fail（无人验证），全覆盖则 pass。
console.log('\n[B] 子模式 .recall/ 队列覆盖');
for (const s of SKILLS) {
  const covered = coverage[s] || new Set();
  const missing = defs[s].subModes.filter(m => !covered.has(m));
  if (missing.length === 0) ok(`${s}: ${defs[s].subModes.length} 个子模式全部有队列 case 覆盖`);
  else fail(`${s}: 子模式无 .recall/ 队列覆盖: ${missing.join(', ')}`);
}

// === C. 级联引用闭合 ===
// Given 某 skill 的 Cascade Protocol 段引用了带连字符的子模式标识；
// When 抽取这些 kebab 标识并比对全局已声明子模式集合；
// Then 存在未被任何 skill 声明的悬空引用即 fail；无 Cascade 段则跳过(pass)。
console.log('\n[C] Cascade 子模式引用闭合');
const IGNORE = new Set(['sub-mode', 'sub-modes']);
for (const s of SKILLS) {
  const content = defs[s].content;
  const idx = content.search(/^##\s+Cascade Protocol\b/m);
  if (idx < 0) { ok(`${s}: 无 Cascade 段（跳过）`); continue; }
  // 注意：段落自身以「## 」开头，故按 \n## 边界截到下一段，否则首段会被切成空串
  const seg = content.slice(idx).split(/\n##\s/)[0];
  // 只校验带连字符的 kebab 标识（boundary-sense 这类，绝不会是散文）。
  // 单词型子模式（comparison/roadmap/retrieve/persist）与普通英文词（skill）无法区分，故不查——
  // 宁可漏查单词型引用，也不在散文上误报。这是 Check C 的已知边界。
  const refs = new Set();
  for (const m of seg.matchAll(/\b([a-z]+-[a-z][a-z-]*)\b/g)) {
    const tok = m[1];
    if (tok.startsWith('kb-') || IGNORE.has(tok)) continue;
    refs.add(tok);
  }
  const dangling = [...refs].filter(r => !globalSubModes.has(r));
  if (dangling.length === 0) ok(`${s}: 级联引用全部闭合（${refs.size} 个标识）`);
  else fail(`${s}: 级联悬空引用（未在任何 skill 声明）: ${dangling.join(', ')}`);
}

console.log('');
console.log(`Checks: ${checks}, Errors: ${errors}`);
console.log('提醒：通过只代表路由规格自洽，不代表 Agent 路由行为正确（后者需 T2 LLM-as-Judge）。');
process.exit(errors > 0 ? 1 : 0);
}
