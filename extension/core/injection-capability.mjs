/**
 * @file injection-capability.mjs — 注入能力矩阵（adapter × kind 地面真相）
 * @module extension/core/injection-capability
 *
 * 反映各 adapter 代码「真能做什么」：哪个 (host, kind) 已接线、允许哪些宿主事件（角色→事件白名单）、
 * 允许哪些 scope。这是配置改不动的地面真相——代码变它变、配置只读；与 `cli.hook.injection` 配置的
 * 「取值意图」正交（supported=能力事实、enabled=意图）。见
 * docs/design/2026-07-20-injection-policy-topologization-design.md §四。
 *
 * v1 只写实各 adapter 当前已接线的能力；adapter 迁移接线后同步翻正对应条目。
 * 2026-07-21：三轨（claude/pi/kimi）× 五格全部接线且配置驱动（⚙），无 🚧/🔒 格。纯常量、零依赖、Object.freeze 冻结。
 * 2026-08-03：codex 单列（injection-contract §Codex 反悔条件触发：staleness 降频阈值与 claude 不同）。
 *   codex 是薄 wrapper 委托 claude adapter（kb-codex-hook.mjs → kb-debt-hook.mjs），宿主事件面与 claude
 *   完全一致，allowedEvents/allowedScopes 同 claude 列；分叉走 DSL `when:{host:codex}` override（delegate
 *   经 KB_DEBT_ADAPTER=codex 读投影），不再走 wrapper env 强开。
 * 2026-09-04：pi 列追加 readanchor/readGate 两格（read-anchor-gate 设计 P1；fallback=off，默认 shadow）。
 */

/** 注入 kind 全集（顺序即投影输出顺序）。 */
export const INJECTION_KINDS = Object.freeze([
  'bootstrap', 'menu', 'staleness', 'nudge', 'flowGate', 'readanchor', 'readGate',
]);

/** 有状态 kind（enabled:false → shadow：reducer 照算记账、不 emit）。其余为无状态（false → off）。 */
export const STATEFUL_KINDS = Object.freeze(new Set(['staleness', 'nudge', 'readanchor', 'readGate']));

/**
 * adapter × kind → 能力条目：
 * - supported: adapter 代码当前是否已接该 kind（🚧→🔒 轴）；
 * - configDriven: 仅 supported 时有意义——adapter 是否读投影驱动（🔒→⚙ 轴）；
 * - roadmap: 仅 !supported 时有意义——'todo'（能力已核实未接）｜'unverified'（待核）｜'degraded'（仅降级可行）｜'infeasible'（不可行）；
 * - allowedEvents: 角色 → 允许的宿主事件白名单（配置 events 须为其子集）；
 * - allowedScopes: 仅 nudge 有意义，允许的 scope 集。
 * 阶梯定义见 docs/architecture/injection-config-driven-status.md。
 */
export const INJECTION_CAPABILITY = Object.freeze({
  claude: {
    bootstrap: { supported: true, configDriven: true, allowedEvents: { emit: ['SessionStart'] } },  // ⚙ 本次迁配置驱动
    menu: { supported: true, configDriven: true, allowedEvents: { emit: ['SessionStart'] } },       // ⚙ 同上（core 失败降级支路）
    staleness: { supported: true, configDriven: true, allowedEvents: { inject: ['Stop'], account: ['Stop'] } }, // ⚙ 本次迁配置驱动
    nudge: { supported: true, configDriven: true, allowedEvents: { check: ['Stop'] }, allowedScopes: ['session'] },  // ⚙ 本次迁配置驱动
    flowGate: { supported: true, configDriven: true, allowedEvents: { gate: ['PreToolUse'] } },  // ⚙ 本次迁配置驱动
  },
  pi: {
    bootstrap: { supported: true, configDriven: true, allowedEvents: { emit: ['context'] } },  // ⚙ 已迁配置驱动
    menu: { supported: true, configDriven: true, allowedEvents: { emit: ['context'] } },       // ⚙ 同上（core 失败降级支路）
    staleness: { supported: true, configDriven: true, allowedEvents: { inject: ['context'], account: ['agent_end'] } }, // ⚙ pilot 已迁配置驱动
    nudge: { supported: true, configDriven: true, allowedEvents: { check: ['agent_settled'] }, allowedScopes: ['session'] },     // ⚙ 已迁配置驱动
    flowGate: { supported: true, configDriven: true, allowedEvents: { gate: ['tool_call'] } },                                       // ⚙ 已迁配置驱动
    readanchor: { supported: true, configDriven: true, allowedEvents: { emit: ['context'] } },      // ⚙ 2026-09-04 P1 接线（read-anchor-gate 设计）
    readGate: { supported: true, configDriven: true, allowedEvents: { modify: ['tool_result'] } },  // ⚙ 2026-09-06 软 stub 化（对齐 CC dedup，落点 tool_call→tool_result）
  },
  kimi: {
    bootstrap: { supported: true, configDriven: true, allowedEvents: { emit: ['UserPromptSubmit'] } },  // ⚙ 本次迁配置驱动
    menu: { supported: true, configDriven: true, allowedEvents: { emit: ['UserPromptSubmit'] } },       // ⚙ 同上（core 失败降级支路）
    staleness: { supported: true, configDriven: true, allowedEvents: { inject: ['Stop'], account: ['Stop'] } }, // ⚙ 已迁配置驱动（turns 路径）
    nudge: { supported: true, configDriven: true, allowedEvents: { check: ['Stop'] }, allowedScopes: ['global'] },     // ⚙ 已迁配置驱动（default 桶 → global 降级）
    flowGate: { supported: true, configDriven: true, allowedEvents: { gate: ['PreToolUse'] } },        // ⚙ 本次迁配置驱动
  },
  codex: {
    // 薄 wrapper 委托 claude adapter，事件面同 claude 列；2026-08-03 起经 KB_DEBT_ADAPTER=codex 读 host:codex 投影
    bootstrap: { supported: true, configDriven: true, allowedEvents: { emit: ['SessionStart'] } },
    menu: { supported: true, configDriven: true, allowedEvents: { emit: ['SessionStart'] } },
    staleness: { supported: true, configDriven: true, allowedEvents: { inject: ['Stop'], account: ['Stop'] } },
    nudge: { supported: true, configDriven: true, allowedEvents: { check: ['Stop'] }, allowedScopes: ['session'] },
    flowGate: { supported: true, configDriven: true, allowedEvents: { gate: ['PreToolUse'] } },
  },
});

/** 投影/校验支持的 adapter（host）全集 = 能力矩阵 keys。 */
export const INJECTION_HOSTS = Object.freeze(Object.keys(INJECTION_CAPABILITY));
