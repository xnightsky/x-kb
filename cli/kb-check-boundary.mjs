#!/usr/bin/env node
/**
 * @file kb-check-boundary.mjs — opaque-id 防火墙静态守卫。
 * 扫 cli 目录下所有 .mjs（递归）：CLI 源码不得出现 kb-* skill 名字面量。
 * 真相源边界见 docs/design/2026-07-08-skill-ai-cli-topology-boundary.md。
 *
 * 禁止 id 集不再硬编码 alternation：从 `skills-def/skills/` 派生——含 `SKILLS.md` 的子目录名即 skill id
 * （kb-recall/kb-plan/.../kb-routing/kb-memory/kb-ext-*），未来新增/删除 skill 自动同步，不会漂移。
 *
 * 关键洞察：`kb-recall` 等带连字符，在 .mjs 里不是合法 JS 标识符，只可能出现在字符串字面量或
 * 注释里；因此只需把「纯注释行」与「行内 `//` 尾注释」过滤掉，剩余出现的 id 子串必然在字符串
 * 字面量里 —— 无需像旧版那样要求引号紧邻，也就不会漏检「嵌在更长字符串/路径里」的 skill 名。
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { resolve, join, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** 唯一豁免：单点回退默认值等正当例外，行内标记。 */
const ALLOW_MARK = 'boundary-allow';

/** 纯注释行（`//...` / `* ...` / `/* ...`），整行豁免扫描。 */
const COMMENT_LINE = /^\s*(\/\/|\/\*|\*)/;

/** @param {string} s @returns {string} 转义正则特殊字符 */
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 从 `skills-def/skills/` 派生禁止 id 集：子目录含 `SKILLS.md` 即视为一个 skill id。
 * @param {string} kbRoot 宿主仓库根
 * @returns {string[]}
 */
function deriveForbiddenIds(kbRoot) {
  const skillsDefDir = resolve(kbRoot, 'skills-def', 'skills');
  if (!existsSync(skillsDefDir)) return [];
  const ids = [];
  for (const name of readdirSync(skillsDefDir)) {
    const dir = join(skillsDefDir, name);
    if (statSync(dir).isDirectory() && existsSync(join(dir, 'SKILLS.md'))) ids.push(name);
  }
  return ids;
}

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

/**
 * 扫描 cli 源码目录，返回击穿 opaque-id 防火墙的 skill 字面量出现位置。
 *
 * @param {string} cliRoot cli 源码目录（本文件所在目录）
 * @returns {{file:string,line:number,token:string}[]}
 */
export function scanBoundaryViolations(cliRoot) {
  const kbRoot = resolve(cliRoot, '..');
  const forbiddenIds = deriveForbiddenIds(kbRoot);
  if (forbiddenIds.length === 0) return [];
  const literalRe = new RegExp(forbiddenIds.map(escapeRegExp).join('|'), 'g');

  const violations = [];
  for (const file of walkMjs(cliRoot)) {
    const lines = readFileSync(file, 'utf-8').split('\n');
    lines.forEach((line, i) => {
      if (line.includes(ALLOW_MARK)) return; // 行内豁免标记
      if (COMMENT_LINE.test(line)) return; // 纯注释行
      const commentIdx = line.indexOf('//');
      const codePart = commentIdx >= 0 ? line.slice(0, commentIdx) : line; // 剥掉行尾注释
      for (const m of codePart.matchAll(literalRe)) {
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
