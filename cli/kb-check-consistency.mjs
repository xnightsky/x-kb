#!/usr/bin/env node
/**
 * @file kb-check-consistency.mjs — KB 体系一致性检测。
 * @module skills-def/kb/cli/kb-check-consistency
 *
 * 用法: node skills-def/kb/cli/kb-check-consistency.mjs
 * 检测项：
 *   1. TODO.md 中声明的归档文档是否存在
 *   2. plans/ 内文件的 status 与 TODO.md 是否一致
 *   3. plans/ 内 superseded_by 指向的文件是否存在
 *   4. .kb-manifest.yaml 中声明的路径是否存在
 *
 * @behavior 退出码契约
 *   Given 跑完全部检测项；When 存在任一 fail；Then exit 1（warn 不影响退出码），否则 exit 0。
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { parseManifestPaths, repoRoot } from './lib/kb-manifest.mjs';
import { ok as okPrint, fail as failPrint, warn as warnPrint } from './lib/output.mjs';

let errors = 0;
let checks = 0;
let warnings = 0;

/** 记一项通过：累加 checks 并打印 ✓。 @param {string} msg - 通过描述。 @returns {void} */
function pass(msg) { checks++; okPrint(msg); }
/** 记一项失败：累加 checks 与 errors（决定非零退出码）并打印 ✗。 @param {string} msg - 失败描述。 @returns {void} */
function fail(msg) { checks++; errors++; failPrint(msg); }
/** 记一项告警：只累加 warnings，不影响退出码，打印 ⚠。 @param {string} msg - 告警描述。 @returns {void} */
function warn(msg) { warnings++; warnPrint(msg); }

// --- Check 1: TODO.md 引用的 plan 路径是否存在 ---
// Given TODO.md 用 markdown 链接或反引号引用了 docs/plans 路径；
// When 收集这两种格式的全部引用并逐个 existsSync；
// Then 引用的文件缺失即 fail，全部存在则 pass，无引用也算 pass。
// 两种格式都收集：markdown 链接 [text](docs/plans/...) 与反引号包裹 `docs/plans/...`。
// TODO.md 实际用反引号格式，旧版只匹配 markdown 链接，导致 5 个归档引用被静默漏检（假绿灯）。
const todoPath = join(repoRoot, 'TODO.md');
if (existsSync(todoPath)) {
  const todo = readFileSync(todoPath, 'utf-8');
  const refs = new Set();
  for (const m of todo.matchAll(/\[.*?\]\((docs\/plans\/[^)]+)\)/g)) refs.add(m[1]);
  for (const m of todo.matchAll(/`(docs\/plans\/[^`]+)`/g)) refs.add(m[1]);

  let linkCount = 0;
  let linkExists = 0;
  for (const ref of refs) {
    linkCount++;
    const target = join(repoRoot, ref);
    if (existsSync(target)) { linkExists++; }
    else { fail(`TODO.md 引用了不存在的 plan 路径: ${ref}`); }
  }

  if (linkCount === 0) {
    pass('TODO.md: 未引用 plan 路径 (OK)');
  } else if (linkCount === linkExists) {
    pass(`TODO.md plan 引用: ${linkExists}/${linkCount} 存在`);
  }
} else {
  pass('TODO.md: not present (no active panel)');
}

// --- Check 2 & 3: plans/ status + superseded_by ---
// Check 2 — Given 某 plan 的 status=archived；When 它仍出现在 TODO.md；Then fail（已归档却没下面板）。
// Check 3 — Given 某 plan 声明了 superseded_by；When 解析出非空目标文件名；Then 目标存在 pass、缺失 fail；空数组/null 视为无引用不查。
const plansDir = join(repoRoot, 'docs', 'plans');
if (existsSync(plansDir)) {
  // INDEX.md 是计划目录索引，不是计划本身，不计入 status 覆盖。
  const planFiles = readdirSync(plansDir).filter(f => f.endsWith('.md') && f !== 'INDEX.md');
  let statusCount = 0;
  const missingStatus = [];
  const todoContent = existsSync(todoPath) ? readFileSync(todoPath, 'utf-8') : '';

  for (const file of planFiles) {
    const content = readFileSync(join(plansDir, file), 'utf-8');
    const statusMatch = content.match(/^status:\s*(\w+)/m);
    const supersededMatch = content.match(/^superseded_by:\s*(.+)/m);

    if (statusMatch) {
      statusCount++;
      // archived = 已从执行面板移除；若仍在 TODO.md 即矛盾。done 可作历史指针保留，不报。
      if (statusMatch[1] === 'archived' && todoContent.includes(file)) {
        fail(`${file}: status=archived but still in TODO.md`);
      }
    } else {
      missingStatus.push(file);
    }

    if (supersededMatch) {
      // 值可能是空数组 []、空值（~/null）、单个文件名，或 YAML 行内数组 [a.md, b.md]。
      // 去引号后剥掉外层方括号再按逗号拆分；空数组/空值视为「无引用」，不当成文件名去查存在性。
      const raw = supersededMatch[1].trim().replace(/["']/g, '');
      const targets = raw.replace(/^\[|\]$/g, '').split(',')
        .map(t => t.trim()).filter(t => t && t !== '~' && t.toLowerCase() !== 'null');
      for (const target of targets) {
        const targetPath = join(plansDir, target);
        if (!existsSync(targetPath)) {
          fail(`${file}: superseded_by -> missing: ${target}`);
        } else {
          pass(`${file}: superseded_by -> ${target} exists`);
        }
      }
    }
  }
  pass(`plans/ status 覆盖: ${statusCount}/${planFiles.length}（不含 INDEX.md）`);
  if (missingStatus.length) {
    warn(`${missingStatus.length} 个计划缺 status frontmatter（Freshness Protocol 对其失效）: ${missingStatus.slice(0, 4).join(', ')}${missingStatus.length > 4 ? ` …(+${missingStatus.length - 4})` : ''}`);
  }
} else {
  pass('docs/plans/: not found (OK)');
}

// --- Check 4: .kb-manifest.yaml paths ---
// Given .kb-manifest.yaml 的 paths 段声明了若干路径；When 逐个 resolve 到仓库根并 existsSync；
// Then 任一路径不存在即 fail；manifest 文件本身缺失也 fail（KB 路由失去锚点）。
const manifestPath = join(repoRoot, '.kb-manifest.yaml');
if (existsSync(manifestPath)) {
  const manifest = readFileSync(manifestPath, 'utf-8');
  // 复用共享 parser，不再手写 inPaths 状态机（与 kb-resolve 保持同一解析语义）
  const paths = parseManifestPaths(manifest);
  const entries = Object.entries(paths);
  let pathExists = 0;

  for (const [key, value] of entries) {
    const resolved = resolve(repoRoot, value);
    if (existsSync(resolved)) { pathExists++; }
    else { fail(`manifest path ${key}: "${value}" does not exist`); }
  }

  if (entries.length > 0 && entries.length === pathExists) {
    pass(`manifest paths: ${pathExists}/${entries.length} exist`);
  }
} else {
  // manifest 是宿主根下的可选本地配置（gitignored）；缺失 = 各消费方回退默认值，属正常态，
  // 不当 fail（独立仓 x-kb 自检时本就无本地 manifest，只有 .example 模板）。
  pass('.kb-manifest.yaml not present (defaults apply)');
}

// --- Summary ---
console.log('');
console.log(`Checks: ${checks}, Errors: ${errors}, Warnings: ${warnings}`);
process.exit(errors > 0 ? 1 : 0);
