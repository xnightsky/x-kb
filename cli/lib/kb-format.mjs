#!/usr/bin/env node
/**
 * @file kb-format.mjs — 输出形态轴（--format raw|json|tag）解析 + tag 边界包裹
 * @module cli/lib/kb-format
 *
 * 形态轴统一：--format 是唯一输出形态选择器；--json 为 --format json 的别名；
 * --print/--status 属正交的内容/模式修饰符，不在本轴。
 * tag = 薄边界包裹（单 root <x-kb …>，body 逐字不变），只用于披露/get 类 verb。
 */

/** 支持 --format tag 的披露/get 类动词集合。 */
export const TAG_VERBS = new Set(['scenarios', 'scenario', 'chains', 'skills']);

/** 合法形态值。 */
const VALID_FORMATS = new Set(['raw', 'json', 'tag']);

/** 默认形态。阶段三切默认时改这里为 'tag'。 */
export const DEFAULT_FORMAT = 'raw';

/**
 * 从 argv 解析输出形态，并返回剥除形态 token 后的剩余参数。
 *
 * @param {string[]} argv
 * @returns {{ ok: true, format: string, rest: string[] } | { ok: false, error: string }}
 */
export function parseFormat(argv) {
  let format = null;
  let sawJson = false;
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') { sawJson = true; continue; }
    if (a === '--format') {
      const v = argv[i + 1];
      if (v === undefined || !VALID_FORMATS.has(v)) {
        return { ok: false, error: `[kb-cli] --format 需要值 raw|json|tag，收到: ${v ?? '(空)'}` };
      }
      if (format !== null && format !== v) {
        return { ok: false, error: '[kb-cli] --format 指定了多个不同值' };
      }
      format = v;
      i++; // 吃掉值 token
      continue;
    }
    if (a.startsWith('--format=')) {
      const v = a.slice('--format='.length);
      if (!VALID_FORMATS.has(v)) {
        return { ok: false, error: `[kb-cli] --format 非法值: ${v}（需 raw|json|tag）` };
      }
      if (format !== null && format !== v) {
        return { ok: false, error: '[kb-cli] --format 指定了多个不同值' };
      }
      format = v;
      continue;
    }
    rest.push(a);
  }
  if (sawJson && format !== null && format !== 'json') {
    return { ok: false, error: '[kb-cli] --json 与 --format 冲突，请只用其一' };
  }
  if (sawJson) format = 'json';
  return { ok: true, format: format ?? DEFAULT_FORMAT, rest };
}

/** 转义 XML 属性值（受控 slug 亦做最小防御）。 @param {string} s @returns {string} */
function escapeAttr(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 薄包裹：单 root <x-kb …> 承载机器元数据属性，body 逐字不变。
 *
 * @param {{ cmd: string, id?: string, kind: string, body: string, v?: string }} spec
 * @returns {string}
 */
export function wrapTag({ cmd, id, kind, body, v = '1' }) {
  const attrs = [
    `cmd="${escapeAttr(cmd)}"`,
    id ? `id="${escapeAttr(id)}"` : null,
    `kind="${escapeAttr(kind)}"`,
    `v="${escapeAttr(v)}"`,
  ].filter(Boolean).join(' ');
  return `<x-kb ${attrs}>\n${body}\n</x-kb>`;
}
