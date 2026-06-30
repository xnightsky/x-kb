#!/usr/bin/env node
/**
 * @file kb-resolve.mjs — 从 .kb-manifest.yaml 解析路径映射 + 召回档位 policy 的 CLI。
 * @module skills-def/kb/helper/kb-resolve
 *
 * 用法: node skills-def/kb/helper/kb-resolve.mjs <key>
 *   path  键: plans / research / ... → 输出路径
 *   policy 键: policy.scan_decisions / policy.default_depth / ... → 输出档位值
 *   外部源键: external_sources → 逐源一行（人类可读）；external_sources.<源>[.<字段>] → 字段值
 * 输出: stdout 打印值，exit 0；未知 key 走 stderr + exit 1
 * manifest 不存在时回退到硬编码默认值（外部源默认见 EXTERNAL_SOURCE_DEFAULTS，与 example yaml 一致）
 *
 * @behavior 路径解析
 *   Given manifest 存在且声明了 `plans`；When 执行 `kb-resolve plans`；Then stdout 打印其路径并 exit 0。
 * @behavior policy 解析
 *   Given 调用 `kb-resolve policy.<knob>`；When manifest 缺该旋钮；Then 回退 {@link POLICY_DEFAULTS} 保证恒有值。
 * @behavior 未知 key
 *   Given 传入 manifest 与默认表都没有的 key；When 解析失败；Then 不向 stdout 写任何可被误当作路径的内容，错误走 stderr 并 exit 1。
 *
 * @example
 *   node skills-def/kb/helper/kb-resolve.mjs plans            # → docs/plans
 *   node skills-def/kb/helper/kb-resolve.mjs policy.cascade   # → auto
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  manifestPath,
  repoRoot,
  DEFAULTS,
  POLICY_DEFAULTS,
  EXTERNAL_SOURCE_DEFAULTS,
  parseManifestPaths,
  parseManifestPolicy,
  parseManifestExternalSources,
} from './kb-manifest.mjs';

// --- main ---
const key = process.argv[2];
if (!key) {
  console.error('Usage: node skills-def/kb/helper/kb-resolve.mjs <key | policy.<knob>>');
  process.exit(1);
}

// --- policy 档位查询：policy.<knob> ---（值不是路径，不做 existsSync 检查）
// Given key 以 'policy.' 前缀；When 在合并后的 policy 表里查 knob；
// Then 命中输出值并 exit 0，未命中走 stderr 列出可用键并 exit 1。
if (key.startsWith('policy.')) {
  const knob = key.slice('policy.'.length);
  let policy = POLICY_DEFAULTS;
  if (existsSync(manifestPath)) {
    try {
      policy = { ...POLICY_DEFAULTS, ...parseManifestPolicy(readFileSync(manifestPath, 'utf-8')) };
    } catch (e) {
      console.error(`[kb-resolve] manifest 解析失败: ${e.message}`);
    }
  }
  const val = policy[knob];
  if (val === undefined) {
    console.error(`[kb-resolve] 未知 policy 键: ${knob}，可用: ${Object.keys(policy).join(', ')}`);
    process.exit(1);
  }
  console.log(val);
  process.exit(0);
}

// --- 外部 KB 注册表查询：external_sources / external_sources.<源>.<字段> ---
// Given key 为 'external_sources' 或带 '.<源>.<字段>' 后缀；
// When 把 manifest 实写条目按源整体覆盖（写了源名即整源以实写为准）合并到 EXTERNAL_SOURCE_DEFAULTS；
// Then 列表查询输出人类可读的逐源一行（名称/enabled/probe/recall/grade），字段查询输出裸值；未知源或字段走 stderr + exit 1。
if (key === 'external_sources' || key.startsWith('external_sources.')) {
  let sources = { ...EXTERNAL_SOURCE_DEFAULTS };
  if (existsSync(manifestPath)) {
    try {
      const written = parseManifestExternalSources(readFileSync(manifestPath, 'utf-8'));
      // 按源整体覆盖：本地写了某源即以本地为准（避免字段级混血产生半本地半默认的幽灵配置）
      for (const [name, fields] of Object.entries(written)) sources[name] = fields;
    } catch (e) {
      console.error(`[kb-resolve] manifest 解析失败: ${e.message}`);
    }
  }
  if (key === 'external_sources') {
    for (const [name, f] of Object.entries(sources)) {
      console.log(`${name}\tenabled=${f.enabled ?? 'false'}\tprobe=${f.probe ?? '-'}\trecall=${f.recall ?? 'none'}\tgrade=${f.source_grade ?? '-'}`);
    }
    process.exit(0);
  }
  const [, name, field] = key.split('.');
  const src = sources[name];
  if (!src) {
    console.error(`[kb-resolve] 未知外部源: ${name}，可用: ${Object.keys(sources).join(', ')}`);
    process.exit(1);
  }
  if (!field) {
    for (const [k, v] of Object.entries(src)) console.log(`${k}=${v}`);
    process.exit(0);
  }
  const val = src[field];
  if (val === undefined) {
    console.error(`[kb-resolve] 源 ${name} 无字段: ${field}，可用: ${Object.keys(src).join(', ')}`);
    process.exit(1);
  }
  console.log(val);
  process.exit(0);
}

let paths = DEFAULTS;

if (existsSync(manifestPath)) {
  try {
    const content = readFileSync(manifestPath, 'utf-8');
    const parsed = parseManifestPaths(content);
    if (Object.keys(parsed).length > 0) paths = { ...DEFAULTS, ...parsed };
  } catch (e) {
    console.error(`[kb-resolve] manifest 解析失败: ${e.message}`);
  }
} else {
  console.error('[kb-resolve] .kb-manifest.yaml 不存在，使用默认值');
}

// Given 路径表 paths 已就绪；When 按 key 取值；
// Then 命中且路径存在→打印；命中但路径不存在→打印值但 stderr 告警；未命中→exit 1（见下）。
const result = paths[key];
if (!result) {
  // 未知 key 必须以非零退出码失败：调用方会把 stdout 拼进 `${key}/foo.md`，
  // 若这里输出空串并 exit 0，会渲染成根目录绝对路径（如 `/foo.md`），属隐形地雷。
  // 因此不向 stdout 写任何可被误当作路径的内容，错误信息走 stderr，并 exit 1 触发降级。
  console.error(`[kb-resolve] 未知 key: ${key}，可用 keys: ${Object.keys(paths).join(', ')}`);
  process.exit(1);
}

// 检查解析出的路径是否存在
const resolved = resolve(repoRoot, result);
if (!existsSync(resolved)) {
  console.error(`[kb-resolve] 警告: 路径不存在 ${result}`);
}

console.log(result);
