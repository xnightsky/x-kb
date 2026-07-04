#!/usr/bin/env node
/**
 * @file output.mjs — shared ✓/✗/⚠ output helpers
 * @module skills-def/kb/cli/lib/output
 */

/** 打印通过标记。 @param {string} msg */
export function ok(msg) {
  console.log(`✓ ${msg}`);
}

/** 打印失败标记。 @param {string} msg */
export function fail(msg) {
  console.log(`✗ ${msg}`);
}

/** 打印告警标记。 @param {string} msg */
export function warn(msg) {
  console.log(`⚠ ${msg}`);
}

/** pass 为 ok 的别名，兼容一致性检查脚本命名。 @param {string} msg */
export const pass = ok;
