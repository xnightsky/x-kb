#!/usr/bin/env node
/**
 * @file kb-check-boundary.mjs — opaque-id 防火墙静态守卫。
 * 扫 cli 目录下所有 .mjs（递归）：CLI 源码不得出现 kb-* skill 名字面量。
 * 真相源边界见 docs/design/2026-07-08-skill-ai-cli-topology-boundary.md。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve, join, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** kb 成员/调度器 skill 名的字面量模式（wiring 词汇如 external-sources 不在内）。 */
const SKILL_LITERAL = /['"`]kb-(recall|plan|websearch|ext-[a-z0-9]+|curate|doctor|memory|routing)['"`]/g;

/** 唯一豁免：getRouterId 的向后兼容默认值（单点，注释标记）。 */
const ALLOW_MARK = 'boundary-allow';

/** @param {string} dir @returns {string[]} */
function walkMjs(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walkMjs(p));
    else if (name.endsWith('.mjs')) out.push(p);
  }
  return out;
}

/** @param {string} cliRoot @returns {{file:string,line:number,token:string}[]} */
export function scanBoundaryViolations(cliRoot) {
  const violations = [];
  for (const file of walkMjs(cliRoot)) {
    const lines = readFileSync(file, 'utf-8').split('\n');
    lines.forEach((line, i) => {
      if (line.includes(ALLOW_MARK)) return;
      for (const m of line.matchAll(SKILL_LITERAL)) {
        violations.push({ file: relative(cliRoot, file), line: i + 1, token: m[0] });
      }
    });
  }
  return violations;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const cliRoot = resolve(dirname(fileURLToPath(import.meta.url)));
  const v = scanBoundaryViolations(cliRoot);
  if (v.length === 0) { console.log('✓ CLI 源码零 skill 字面量（opaque-id 防火墙）'); process.exit(0); }
  console.error('✗ 击穿防火墙的 skill 字面量：');
  for (const x of v) console.error(`  ${x.file}:${x.line}  ${x.token}`);
  process.exit(1);
}
