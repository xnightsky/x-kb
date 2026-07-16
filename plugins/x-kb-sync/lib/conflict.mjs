/**
 * @file conflict.mjs — 三方（base/local/remote）冲突分析与 push/pull 决策。纯函数。
 * 入参均为内容 hash（string）或 null（缺失）。见 docs/design/2026-07-16-cli-sync-plugin.md。
 */

/** @param {{ base: string|null, local: string|null, remote: string|null }} h @returns {string} verdict */
export function analyze({ base, local, remote }) {
  if (remote == null) {
    if (local == null) return 'empty';
    return base == null ? 'first-push' : 'remote-missing';
  }
  if (local == null) return 'remote-only';
  if (local === remote) return 'in-sync';
  if (base == null) return 'first-contact';
  const localChanged = local !== base;
  const remoteChanged = remote !== base;
  if (localChanged && !remoteChanged) return 'local-ahead';
  if (!localChanged && remoteChanged) return 'remote-ahead';
  return 'diverged';
}

/** @returns {'noop'|'create'|'push'|'conflict'} */
export function decidePush(verdict, force) {
  switch (verdict) {
    case 'in-sync': return 'noop';
    case 'first-push': return 'create';
    case 'local-ahead': return 'push';
    case 'remote-missing': return force ? 'create' : 'conflict';
    case 'remote-ahead':
    case 'diverged':
    case 'first-contact': return force ? 'push' : 'conflict';
    default: return 'conflict';
  }
}

/** @returns {'noop'|'pull'|'conflict'|'error'} */
export function decidePull(verdict, force) {
  switch (verdict) {
    case 'in-sync': return 'noop';
    case 'remote-ahead':
    case 'remote-only': return 'pull';
    case 'local-ahead':
    case 'diverged':
    case 'first-contact': return force ? 'pull' : 'conflict';
    default: return 'error'; // first-push / remote-missing / empty：无远端可拉
  }
}
