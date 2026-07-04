#!/usr/bin/env node
/**
 * @file artifacts.mjs — shared topology artifact writer
 * @module skills-def/kb/cli/lib/artifacts
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * 将渲染产物批量写盘，并逐个打印 `✓ 写入 <relPath>`。
 *
 * @param {string} kbRoot
 * @param {Record<string, string>} artifacts — relativePath → content
 * @returns {string[]} 写入的相对路径数组
 */
export function writeArtifacts(kbRoot, artifacts) {
  const written = [];
  for (const [relPath, content] of Object.entries(artifacts)) {
    const abs = join(kbRoot, relPath);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf-8');
    console.log(`✓ 写入 ${relPath}`);
    written.push(relPath);
  }
  return written;
}
