#!/usr/bin/env node
/**
 * @file kb-topology-attention.mjs — hook 载荷决策入口（attention 动词）
 * @module skills-def/kb/cli/commands/kb-topology-attention
 *
 * 三态：
 *   1) 载入当前会话活跃 flow 实例
 *   2) 存在「僵住」实例（自上次更新 mtime 起超过停滞阈值）→ 催办 pump
 *   3) 否则 → 场景菜单
 *
 * 设计依据：docs/design/2026-07-06-kb-node-engine.md §①（组件与职责表 attention 行）与 §③（数据流）。
 * 属只读，不写 sync 标记。
 *
 * 用法:
 *   node cli/kb-cli.mjs attention [--status] [--json]
 */

import { listActiveInstances } from '../domain/kb-flow.mjs';
import { loadTopology } from '../lib/kb-topology.mjs';
import { runScenariosCli } from './kb-topology-scenarios.mjs';

/**
 * CLI 侧 mtime 代理停滞阈值。
 * 与 hook 侧 debt-core 的检查点停滞语义互补——前者基于知识债漂移累加判定需要再入，
 * 此处单纯以 flow 实例文件的 mtime 超时作为「AI 可能忘了推进」的代理信号。
 */
export const ATTENTION_STALL_MS = 30 * 60 * 1000; // 30 分钟

/**
 * attention 子命令 CLI 入口（hook 载荷决策）。
 *
 * @param {string[]} args — CLI 参数（--status 已被外层过滤，不在此处理）
 * @param {{ wantJson?: boolean, topologyPath?: string }} opts
 * @returns {number} 退出码
 */
export function runAttentionCli(args, opts = {}) {
  const wantJson = opts.wantJson ?? false;
  const now = Date.now();

  // 1) 载入当前会话活跃 flow 实例
  const instances = listActiveInstances().filter((i) => i.mine);
  const stalled = instances.filter((i) => now - i.mtimeMs > ATTENTION_STALL_MS);

  // 2) 存在「僵住」实例 → nudge 模式
  if (stalled.length > 0) {
    if (wantJson) {
      console.log(JSON.stringify({
        mode: 'nudge',
        instances: stalled.map((i) => ({
          session: i.session,
          name: i.name,
          mtimeMs: i.mtimeMs,
        })),
      }));
    } else {
      console.log(`⚠ KB flow 实例停滞超过 ${Math.round(ATTENTION_STALL_MS / 60000)} 分钟，需推进：`);
      for (const i of stalled) {
        console.log(`  · ${i.session}/${i.name}  提示: kb-cli flow next/amend 推进`);
      }
    }
    return 0;
  }

  // 3) 空闲 → menu 模式（复用 scenarios 菜单构造）
  if (wantJson) {
    const loaded = loadTopology(opts.topologyPath);
    const scenarios = loaded.ok && loaded.data ? (loaded.data.scenarios ?? []) : [];
    console.log(JSON.stringify({
      mode: 'menu',
      menu: scenarios.map((s) => ({ id: s.id, signal: s.signal })),
    }));
  } else {
    // 非 JSON 直接委托 scenarios CLI 输出，复用其 id+signal 格式
    return runScenariosCli([], opts);
  }

  return 0;
}
