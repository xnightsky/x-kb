#!/usr/bin/env node
/**
 * @file x-kb-version.mjs — x-kb version 外部子命令插件。
 * @module plugins/x-kb-version
 *
 * 报告本插件版本 + apiVersion + 运行环境（Node / 平台 / 架构）；支持 --json 与
 * 可选自诊断 --x-kb-plugin-manifest。独立进程、零依赖；宿主 x-kb 不 import 本文件。
 * 版本号取自本包 package.json（单一真相源，不硬编码）。
 * 真实插件（如未来的 x-kb-graph）沿用本骨架：独立 npm 包 + bin 暴露 x-kb-<name>。
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API_VERSION = 1;
const pkgPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));

const argv = process.argv.slice(2);

// 可选自诊断：供人工诊断与版本协商；宿主 v1 不消费（不要求、不扫描）。
if (argv.includes('--x-kb-plugin-manifest')) {
  process.stdout.write(JSON.stringify({
    name: 'version', version: pkg.version, apiVersion: API_VERSION, capabilities: ['version:report'],
  }) + '\n');
  process.exit(0);
}

if (argv.includes('--help') || argv.includes('-h')) {
  process.stdout.write(
    '用法: x-kb version [--json] [--x-kb-plugin-manifest]\n' +
    '  报告 x-kb-version 插件版本与运行环境（Node / 平台 / 架构）。\n',
  );
  process.exit(0);
}

const info = {
  plugin: 'x-kb-version',
  version: pkg.version,
  apiVersion: API_VERSION,
  node: process.version,
  platform: process.platform,
  arch: process.arch,
};

if (argv.includes('--json')) {
  process.stdout.write(JSON.stringify(info) + '\n');
} else {
  process.stdout.write(
    `x-kb-version ${info.version}  (apiVersion ${info.apiVersion})\n` +
    `  node ${info.node}  ·  ${info.platform}/${info.arch}\n`,
  );
}
process.exit(0);
