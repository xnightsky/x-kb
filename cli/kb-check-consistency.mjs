#!/usr/bin/env node
/**
 * @file kb-check-consistency.mjs — KB 体系一致性检测。
 * @module x-kb/cli/kb-check-consistency
 *
 * 用法: node cli/kb-check-consistency.mjs
 * 检测项：
 *   1. TODO.md 中声明的归档文档是否存在
 *   2. plans/ 内文件的 status 与 TODO.md 是否一致
 *   3. plans/ 内 superseded_by 指向的文件是否存在
 *
 * @behavior 退出码契约
 *   Given 跑完全部检测项；When 存在任一 fail；Then exit 1（warn 不影响退出码），否则 exit 0。
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { repoRoot } from './lib/kb-paths.mjs';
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
const plansDir = join(repoRoot, 'docs', 'plans');
if (existsSync(plansDir)) {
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
      if (statusMatch[1] === 'archived' && todoContent.includes(file)) {
        fail(`${file}: status=archived but still in TODO.md`);
      }
    } else {
      missingStatus.push(file);
    }

    if (supersededMatch) {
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
    warn(`${missingStatus.length} 个计划缺 status frontmatter: ${missingStatus.slice(0, 4).join(', ')}${missingStatus.length > 4 ? ` …(+${missingStatus.length - 4})` : ''}`);
  }
} else {
  pass('docs/plans/: not found (OK)');
}

// --- Summary ---
console.log('');
console.log(`Checks: ${checks}, Errors: ${errors}, Warnings: ${warnings}`);
process.exit(errors > 0 ? 1 : 0);
