/**
 * @file kb-topology-toggle.mjs — cli.enable 总闸开关动词（enable / disable）
 * @module cli/commands/kb-topology-toggle
 *
 * 用 yaml.parseDocument 文档级编辑运行时 `.kb-topology.yaml`：设 `cli.enable` → 落盘 →
 * 用 `loadTopology`（展开 extends 后）确认 ok，不 ok 则回滚写回原文并报错。
 * 运行时文件靠 `extends: .kb-topology.base.yaml` 才完整，落盘前只能做「cli 段存在」的
 * 结构性检查；对裸候选对象直接 `validateTopologySchema` 会因缺 router/flow 假失败。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseDocument } from 'yaml';
import { topologyPath, loadTopology } from '../lib/kb-topology.mjs';
import { writeTopologySafely } from '../lib/kb-topology-write.mjs';

/**
 * 设置 cli.enable 总闸。
 *
 * @param {boolean} enabled
 * @param {{ topologyPath?: string }} [opts]
 * @returns {number} 退出码（0 成功 / 1 失败）
 */
export function runToggleCli(enabled, opts = {}) {
  const topologyFile = opts.topologyPath ?? topologyPath;
  const verb = enabled ? 'enable' : 'disable';

  let raw;
  try {
    raw = readFileSync(topologyFile, 'utf-8');
  } catch (e) {
    console.error(`[kb-cli ${verb}] 读取拓扑文件失败: ${/** @type {Error} */ (e).message}`);
    return 1;
  }

  const doc = parseDocument(raw);
  if (doc.get('cli') === undefined) {
    console.error('[kb-cli] 拓扑文件缺少 cli 段');
    return 1;
  }
  doc.setIn(['cli', 'enable'], enabled);
  const candidate = doc.toString();

  try {
    // 安全写：非 git 托管时覆盖前自动备份 .bak-<时间戳>。
    writeTopologySafely(topologyFile, candidate);
  } catch (e) {
    console.error(`[kb-cli] 写入拓扑文件失败: ${/** @type {Error} */ (e).message}`);
    return 1;
  }

  // 展开 extends 后校验：运行时文件靠 extends 才完整，裸候选对象校验会假失败。
  const result = loadTopology(topologyFile);
  if (!result.ok) {
    try {
      writeFileSync(topologyFile, raw, 'utf-8');
    } catch (e) {
      console.error(`[kb-cli] 回滚写入失败: ${/** @type {Error} */ (e).message}`);
    }
    for (const e of result.errors) console.error(`✗ ${e}`);
    return 1;
  }

  console.log(`✓ KB 路由已${enabled ? '启用' : '禁用'}（cli.enable: ${enabled}）→ ${topologyFile}`);
  return 0;
}
