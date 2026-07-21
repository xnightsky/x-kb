/**
 * Kimi Code hook 事件的纯逻辑：bootstrap 消息渲染与 flow 硬闸判定。
 * 本模块不读文件、不启动进程，I/O 由 adapter 负责。
 *
 * 与 Claude adapter 的差别只在**注入载体**：Claude 走 `SessionStart` 的
 * `hookSpecificOutput.additionalContext`；Kimi 的 `SessionStart` 只观察（stdout 不注入），
 * 故 bootstrap 改由可注入的 `UserPromptSubmit` 首轮把正文写 stdout（Kimi 追加进上下文）。
 * flow 硬闸判定（`isFlowNextCommand`/`buildPreToolDecision`）两宿主同源，直接复用 core。
 *
 * @module extension/kimi/kb-kimi-events
 */

import { wrapTag } from '../core/kb-tag.mjs';
import { renderBootstrap, renderScenarioMenu } from '../core/kb-menu.mjs';
import { isFlowNextCommand, buildPreToolDecision } from '../core/kb-gate.mjs';

// flow 硬闸判定与 Claude 同源（core/kb-gate.mjs）；此处再导出，保持 adapter 与契约测试单一引用面。
export { isFlowNextCommand, buildPreToolDecision };

/**
 * 构造 Kimi 首轮注入的 bootstrap 正文（纯文本，adapter 写 stdout）。
 * 完整路径交付 CLI 当前 core + 候选场景；core 失败但有场景则退到 menu-only；都无则返回 null。
 * 与 Claude 的 `buildContextOutput` 同口径（共享 core 渲染 + `<x-kb>` 边界），只是归属 cmd=kimi、
 * 返回**裸字符串**而非 Claude 的 hook JSON。
 *
 * @param {{core?: {body?: string}|null, menu?: {id: string, label: string}[], allowMenu?: boolean}} input - CLI bootstrap 输入。
 *   allowMenu 缺省 true；为 false 时不走 menu 降级分支（core 失败时静默），用于 adapter 端 menu 关的场景。
 * @returns {string|null} `<x-kb cmd="kimi" …>` 包裹的正文，或无可注入时 null。
 */
export function buildBootstrapMessage({ core, menu, allowMenu = true } = {}) {
  const bootstrap = renderBootstrap({ core, menu });
  const hasMenu = allowMenu && Array.isArray(menu) && menu.some((item) =>
    item && typeof item.id === 'string' && typeof item.label === 'string');
  if (!bootstrap && !hasMenu) return null;
  const kind = bootstrap ? 'bootstrap' : 'menu';
  const body = bootstrap || renderScenarioMenu(menu);
  return wrapTag({ cmd: 'kimi', kind, body });
}

// ── Stop 注入协议（staleness / nudge / deny-JSON）──────────────────────────
// 文案镜像 claude adapter 的 renderInjection/renderNudge（kb-debt-hook.mjs），
// 差别只在注入载体：claude 走 additionalContext，kimi 走 Stop 的 deny-JSON（buildStopDecision）。
// 文案不放 tick/timestamp 等会过期的数字（claude 侧官方约束：mid-session resume 会 replay 旧文本）。

const MAX_INJECT_CHARS = 9000; // 与 claude adapter 同预算（压 10k 硬上限内）
const TAG_OVERHEAD = 64;       // <x-kb …> 脚手架预留：先 clip body 再包 tag，保闭合 tag 不被截

/** 截断到 n 字符。 @param {string} s @param {number} n @returns {string} */
const clip = (s, n) => (s.length <= n ? s : s.slice(0, n));

/**
 * 渲染 staleness 注入文案：整段套 <x-kb cmd=hook kind=staleness>。
 * L1 = 定性陈述句；L2 = 升级档，附 chains digest（空则降级完整陈述句，不留悬空冒号）。
 * @param {{level:number, kbDebt?:number, tick?:number, ticksSinceSync?:number, digest?:string}} injection
 *   kbDebt/tick/ticksSinceSync 仅承接 reducer 注入记录形状，不参与文案（避免 replay 过期数字）。
 * @returns {string}
 */
export function buildStalenessMessage({ level, digest } = {}) {
  const budget = MAX_INJECT_CHARS - TAG_OVERHEAD;
  let body;
  if (level >= 2) {
    body = digest
      ? clip(
        '事实：自上次显式同步 KB 路由状态以来，已流过较多与 KB 无关的上下文，路由状态可能已过期。' +
        '以下是当前 KB 链路目录与活跃实例态（x-kb chains --status）：\n\n' + digest,
        budget,
      )
      : clip(
        '事实：自上次显式同步 KB 路由状态以来，已流过较多与 KB 无关的上下文，路由状态可能已过期' +
        '（x-kb chains --status 当前无输出）。若接下来要依赖仓库的规则/计划/决策/路由，建议先再入 kb-routing 同步当前状态。',
        budget,
      );
  } else {
    body = clip(
      '事实：自上次显式同步 KB 路由状态以来，已流过较多与 KB 无关的上下文，路由状态可能已过期。' +
      '若接下来要依赖仓库的规则/计划/决策/路由，建议先再入 kb-routing 同步当前状态。',
      budget,
    );
  }
  return wrapTag({ cmd: 'hook', kind: 'staleness', body });
}

/**
 * 渲染 nudge 催办文案：整段套 <x-kb cmd=hook kind=nudge>；有 chains digest 则附后。
 * @param {{stalled:string[], digest?:string}} input - stalled=停滞实例名清单。
 * @returns {string}
 */
export function buildNudgeMessage({ stalled, digest } = {}) {
  const budget = MAX_INJECT_CHARS - TAG_OVERHEAD;
  const names = (stalled || []).join(', ');
  const base =
    `事实：KB 链路实例 ${names} 已连续多个回合停在同一节点未推进（可能断链）。` +
    '可运行 node skills-def/kb/cli/kb-cli.mjs flow status 查看并 pump（next/amend），或 abort 清链。';
  const body = clip(digest ? base + '\n\n' + digest : base, budget);
  return wrapTag({ cmd: 'hook', kind: 'nudge', body });
}

/**
 * 包装 Stop 阻断输出：Kimi 文档契约——stdout JSON 的 permissionDecision:'deny'
 * 阻断 Stop 并把 reason 写回上下文让模型继续（与 flowGate 在 PreToolUse 上的用法同款）。
 * @param {string} text - 注入正文（staleness/nudge 段拼接）。
 * @returns {{hookSpecificOutput:{permissionDecision:'deny', permissionDecisionReason:string}}}
 */
export function buildStopDecision(text) {
  return { hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: text } };
}
