#!/usr/bin/env node
/**
 * @file artifacts.mjs — shared topology artifact writer
 * @module cli/lib/artifacts
 */

import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * 将渲染产物批量写盘，并逐个打印 `✓ 写入 <relPath>`。
 * 目标目录不存在时不强行创建：`console.warn` 提示并 skip 该文件（优雅降级，不 throw），
 * 供未安装该 skill 的消费方运行拓扑命令时不因缺目录中断。
 *
 * @param {string} kbRoot
 * @param {Record<string, string>} artifacts — relativePath → content
 * @returns {{ written: string[], skipped: string[] }} 写入 / 跳过的相对路径
 */
export function writeArtifacts(kbRoot, artifacts) {
  const written = [];
  const skipped = [];
  for (const [relPath, content] of Object.entries(artifacts)) {
    const abs = join(kbRoot, relPath);
    if (!existsSync(dirname(abs))) {
      console.warn(`⚠ 跳过写入 ${relPath}（目录不存在）`);
      skipped.push(relPath);
      continue;
    }
    writeFileSync(abs, content, 'utf-8');
    console.log(`✓ 写入 ${relPath}`);
    written.push(relPath);
  }
  return { written, skipped };
}
