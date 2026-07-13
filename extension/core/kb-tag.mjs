/**
 * @file kb-tag.mjs — extension 内共享的 <x-kb> 薄边界包裹（claude + pi 两 adapter 共用）
 * @module extension/core/kb-tag
 *
 * 格式契约与 cli/lib/kb-format.mjs 的 wrapTag 一致（v=1）；因打包时 extension 不带 cli/、
 * 无法 import，故在 extension 侧留一份最小副本。改格式请两处同步（cli/lib/kb-format.mjs 为准）。
 */

/** 转义 XML 属性值。 @param {string} s @returns {string} */
function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * 薄包裹：单 root <x-kb …>，body 逐字不变。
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
