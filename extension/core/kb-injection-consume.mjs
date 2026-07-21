/*
 * kb-injection-consume.mjs — adapter 消费 injection-policy 投影的纯映射（零 I/O，可复用）
 * @module skills-def/kb/extension/core/kb-injection-consume
 *
 * 把 `injection-policy --adapter <host> --json` 的 kinds.staleness 有效策略，
 * 映射成 kb-debt-core.evaluateKbDebt 需要的 reducer 输入。纯函数、供各 adapter 共用。
 * 见 docs/design/2026-07-20-injection-policy-topologization-design.md §五。
 */

import { INJECTION_CAPABILITY } from './injection-capability.mjs';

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

/**
 * 投影 nudge → stall 配置：提取 stallTicks，仅在有限正数时设入，
 * 否则留空用 evaluateFlowStall 的 DEFAULT_CONFIG 兜底。
 * @param {object|null|undefined} nudge - 投影的 kinds.nudge（含 stallTicks, scope）。
 * @returns {{ stallTicks?: number }}
 */
export function nudgeConfig(nudge) {
  const cfg = {};
  if (nudge && typeof nudge.stallTicks === 'number' && nudge.stallTicks > 0) cfg.stallTicks = nudge.stallTicks;
  return cfg;
}

/**
 * 配置驱动断链检测：能力矩阵声称 `<host>.<kind>` 已配置驱动（⚙），但实际无配置可驱动
 * → 该点正**静默**退回硬编码，矩阵在撒谎。
 *
 * 为什么需要它：adapter 载投影失败一律吞错退回硬编码（永不破环），于是「配置驱动在生产里
 * 彻底失效」与「一切正常」在可观测面上**不可区分**——单测因 stub 了 spawn 而全绿、
 * `injection-policy --status` 照样显示 ⚙、adapter 行为看似正常。本谓词把这条静默失效
 * 变成可判定事实，供各 adapter 自行喊（日志/警告通道；本函数零 I/O）。
 * 真机佐证见 TODO「P-Pi pilot 真机验证」。
 *
 * 断链有两种成因：
 * ① policy 缺失（投影加载失败，adapter 没拿到策略数据）；
 * ② configPresent === false（拓扑根本没有 cli.hook.injection 块——投影虽能加载空配置、
 *    各 kind 全算出 off/shadow，但 ⚙ 格声称配置驱动却无配置可驱动）。
 *
 * 后者把「拓扑漏配」从「显式 enabled:false」中区分出来，避免断链守卫静默放过。
 *
 * @param {string} host - 宿主 id（INJECTION_CAPABILITY 的键，如 'pi'）。
 * @param {string} kind - 注入 kind（如 'staleness'）。
 * @param {object|null|undefined} policy - adapter 实际载到的该 kind 有效策略（null=没载到）。
 * @param {boolean} [configPresent=true] - 拓扑是否有 injection 配置块。不传时默认 true，
 *   保持向后兼容：仅 policy 缺失触发断链，与旧行为一致。
 * @returns {boolean} true=⚙ 格断链（条件① policy 缺失 或 ② configPresent===false）；
 *   非 ⚙ 格、未知 host/kind 一律 false（不炸不误报）。
 */
export function isConfigDriveBroken(host, kind, policy, configPresent = true) {
  const byHost = INJECTION_CAPABILITY[host];
  const cap = byHost && byHost[kind];
  if (cap && cap.configDriven === true) {
    if (!policy) return true;
    if (configPresent === false) return true;
  }
  return false;
}
