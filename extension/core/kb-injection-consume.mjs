/*
 * kb-injection-consume.mjs — adapter 消费 injection-policy 投影的纯映射（零 I/O，可复用）
 * @module skills-def/kb/extension/core/kb-injection-consume
 *
 * 把 `injection-policy --adapter <host> --json` 的 kinds.staleness 有效策略，
 * 映射成 kb-debt-core.evaluateKbDebt 需要的 reducer 输入。纯函数、供各 adapter 共用。
 * 见 docs/design/2026-07-20-injection-policy-topologization-design.md §五。
 */

/**
 * 投影 staleness → reducer config：仅在 arm/hard/cooldown 为有限数时设入，
 * 否则留空让 evaluateKbDebt 用 DEFAULT_CONFIG 兜底（避免用 undefined 覆盖默认）。
 * @param {object|null|undefined} staleness - 投影的 kinds.staleness（含 thresholds:{volumeUnit,arm,hard,cooldown}）。
 * @returns {{ thresholds?: number[], cooldown?: number }}
 */
export function stalenessReducerConfig(staleness) {
  const cfg = {};
  const t = (staleness && staleness.thresholds) || {};
  if (Number.isFinite(t.arm) && Number.isFinite(t.hard)) cfg.thresholds = [t.arm, t.hard];
  if (Number.isFinite(t.cooldown)) cfg.cooldown = t.cooldown;
  return cfg;
}

/**
 * 按投影 volumeUnit 把 adapter 算出的「字节体量」折算成 reducer 的 volume：
 * turns→每回合恒 1（未同步回合 +1，与字节无关）；bytes/缺省→原字节量。
 * @param {object|null|undefined} staleness - 投影的 kinds.staleness。
 * @param {number} byteVolume - adapter 扫出的字节体量。
 * @returns {number}
 */
export function stalenessVolume(staleness, byteVolume) {
  const unit = staleness && staleness.thresholds && staleness.thresholds.volumeUnit;
  return unit === 'turns' ? 1 : byteVolume;
}
