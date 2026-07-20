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
