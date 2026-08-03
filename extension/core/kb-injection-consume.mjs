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
 * 通用 model 维 seam：显式 `KB_MODEL` env → injection-policy 的 `--model` 参数片段。
 * 四 adapter（claude delegate / codex wrapper 委托 / pi / kimi）共用同一约定：
 * `KB_MODEL` 置位即拼 `--model <slug>`（显式 env 压过宿主原生探测，与 KB_DEBT_EMIT 等
 * env 优先哲学一致）；未置位返回空数组 → 投影退回 host-only，与 model 维接通前行为一致。
 * 宿主原生喂入（如 codex wrapper 把 payload.model 写入 KB_MODEL）发生在各自薄层，
 * 通用层只认 env；model slug 归一（别名表）后续独立做。
 * @param {NodeJS.ProcessEnv} [env=process.env]
 * @returns {string[]} `['--model', slug]` 或 `[]`
 */
export function injectionModelArgs(env = process.env) {
  const slug = env.KB_MODEL;
  return slug ? ['--model', String(slug)] : [];
}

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

/**
 * 把 `injection-policy --adapter <host> --json` 的一次加载**原始信号**分成断链成因桶。
 *
 * 为什么需要它：加载失败时 `runKbCliJson`/`fetchKbJson` 一律在 `status !== 0` 返 null，
 * 于是「此 cwd 根本没接入 x-kb 拓扑」（CLI 跑通但报「拓扑文件不存在」exit 1）与
 * 「CLI 真不可达/超时」在守卫层**塌成同一个 `proj===null`**，只能报断链①、且文案叫人
 * 「改 .kb-topology.yaml」——但那个文件根本不存在。本函数吃保留下来的 exit-1 body，
 * 把两者分开（210-WARN 首抓暴露的标签缺陷根因；见 TODO）。
 *
 * @param {object} raw - 加载原始信号。
 * @param {boolean} [raw.spawnThrew] - spawnSync 抛错（ENOENT/超时等）→ CLI 真不可达。
 * @param {number} [raw.status] - 子进程退出码。
 * @param {object|null} [raw.parsed] - stdout 解析出的 JSON（**含 exit≠0 时的 `{ok:false}` body**），无则 null。
 * @returns {'ok'|'no-topology'|'cli-error'|'cli-unreachable'|'no-injection-block'}
 *   - `cli-unreachable`：spawn 抛错，或 exit≠0 且无可解析 body（CLI 真跑不起来）；
 *   - `no-topology`：exit≠0 且 body 为 `{ok:false}` 且错误含「拓扑文件不存在」（此 cwd 未接入 x-kb）；
 *   - `cli-error`：exit≠0 且 body 为其它 `{ok:false}`（schema 校验失败等，CLI 跑通但报错）；
 *   - `no-injection-block`：exit0 且投影有效但 `configPresent===false`（有拓扑、无 injection 块）；
 *   - `ok`：exit0 且投影有效、`configPresent` 非 false（正常配置驱动）。
 */
export function classifyInjectionLoad({ spawnThrew, status, parsed } = {}) {
  if (spawnThrew) return 'cli-unreachable';
  if (parsed && parsed.ok === false) {
    const errs = (parsed.errors || []).join(' ');
    return /拓扑文件不存在/.test(errs) ? 'no-topology' : 'cli-error';
  }
  if (status !== 0 || !parsed) return 'cli-unreachable';
  return parsed.configPresent === false ? 'no-injection-block' : 'ok';
}

/**
 * 成因桶 → 断链告警文案 + 是否投影级（供各 adapter 生成准确 WARN，替代三宿主各自硬编码的文案）。
 *
 * `projectionLevel: true` 表示整份投影加载失败（非某一格的事）——adapter 应**塌成一行** WARN，
 * 而非按 ⚙ 每格各刷一行（210-WARN 里同一次触发 ×5 的噪声来源）。
 * `no-injection-block` 是唯一按格报的成因（列出各 ⚙ 格分别丢了配置，信息量在于枚举）。
 *
 * @param {string} loadKind - {@link classifyInjectionLoad} 的返回值。
 * @returns {{ message: string, projectionLevel: boolean }|null} `ok` → null（无告警）。
 */
export function configDriveBrokenNote(loadKind) {
  return CONFIG_DRIVE_NOTES[loadKind] || null;
}

const CONFIG_DRIVE_NOTES = {
  'no-topology': {
    projectionLevel: true,
    message: '能力矩阵声称配置驱动(⚙)，但此 cwd 未接入 x-kb 拓扑（injection-policy 报「拓扑文件不存在」）——注入与硬闸在此目录全部不生效。若非预期，检查是否在未接入 x-kb 的目录启用了扩展',
  },
  'cli-unreachable': {
    projectionLevel: true,
    message: '能力矩阵声称配置驱动(⚙)，但 injection-policy 无法执行（CLI 不可达或超时），本次退回硬编码默认',
  },
  'cli-error': {
    projectionLevel: true,
    message: '能力矩阵声称配置驱动(⚙)，但 injection-policy 执行报错（非拓扑缺失），本次退回硬编码默认',
  },
  'no-injection-block': {
    projectionLevel: false,
    message: '能力矩阵声称配置驱动(⚙)，但拓扑没有 cli.hook.injection 配置块，该格无配置可驱动，注入与硬闸按缺省全部不生效',
  },
  // 投影已加载成功，但独缺该 ⚙ 格的策略（正常投影总是全给；缺格多为 fixture/投影不完整）——按格兜底。
  'projection-partial': {
    projectionLevel: false,
    message: '能力矩阵声称配置驱动(⚙)，但投影已加载却缺该格策略（投影不完整），本次退回硬编码默认',
  },
};
