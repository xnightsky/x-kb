/**
 * @file kb-topology-write.mjs — 拓扑运行时文件统一安全写
 * @module cli/lib/kb-topology-write
 *
 * 所有经 CLI 改写 `.kb-topology.yaml` 的动词（chain/node add|edit|rm、enable/disable）
 * 都应经此落盘。备份规则：
 *   - 目标已 git 托管 → 直接写（git 已有历史，不拿 .bak 污染工作区）；
 *   - 非 git 托管（gitignored/未跟踪/不在 git 仓）→ 若旧文件存在，覆盖前先快照
 *     `<path>.bak-<时间戳>`，再写新内容。
 * 本仓 `.gitignore` 默认 ignore `.kb-topology.yaml`，故默认走「非托管 → 备份」分支。
 */
import { writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';

/**
 * 判定文件是否受 git 托管（已被 git 跟踪）。
 * 不在 git 仓 / 未跟踪 / 被 ignore 均视为「非托管」。
 *
 * @param {string} filePath
 * @returns {boolean}
 */
export function isGitTracked(filePath) {
  const r = spawnSync('git', ['ls-files', '--error-unmatch', filePath], {
    cwd: dirname(filePath),
    stdio: 'ignore',
  });
  return r.status === 0;
}

/**
 * 生成 `YYYYMMDD-HHmmss` 本地时间戳（用于备份文件名）。
 *
 * @returns {string}
 */
export function backupTimestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
    `-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

/**
 * 安全写运行时拓扑文件：非 git 托管时覆盖前快照 .bak-<时间戳>。
 *
 * @param {string} filePath - 目标文件绝对/相对路径
 * @param {string} content - 待写入内容
 * @returns {string|null} 生成的备份路径（未备份时为 null）
 */
export function writeTopologySafely(filePath, content) {
  let backup = null;
  if (existsSync(filePath) && !isGitTracked(filePath)) {
    backup = `${filePath}.bak-${backupTimestamp()}`;
    copyFileSync(filePath, backup);
    console.error(`[kb-cli] 非 git 托管，已备份旧拓扑 → ${backup}`);
  }
  writeFileSync(filePath, content, 'utf-8');
  return backup;
}
