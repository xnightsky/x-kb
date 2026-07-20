/**
 * Claude hook 事件的纯逻辑：启动上下文构造与 flow 硬闸判定。
 * 本模块不读文件、不启动进程，I/O 由 adapter 负责。
 *
 * @module extension/claude/kb-hook-events
 */

import { wrapTag } from '../core/kb-tag.mjs';
import { renderBootstrap, renderScenarioMenu } from '../core/kb-menu.mjs';
import { isFlowNextCommand, buildPreToolDecision } from '../core/kb-gate.mjs';

// 启动渲染已提到 core/kb-menu.mjs、flow 硬闸判定已提到 core/kb-gate.mjs；此处再导出保持既有引用面与契约测试入口。
export { renderBootstrap, renderScenarioMenu, isFlowNextCommand, buildPreToolDecision };

/**
 * 构造 SessionStart 的结构化启动上下文输出。
 *
 * @param {string} eventName - Claude hook 事件名。
 * @param {{core?: {body?: string}|null, menu?: {id: string, label: string}[]}} input - CLI bootstrap 输入。
 * @returns {{hookSpecificOutput: {hookEventName: string, additionalContext: string}}|null} Hook JSON。
 */
export function buildContextOutput(eventName, { core, menu, allowMenu = true } = {}) {
  const bootstrap = renderBootstrap({ core, menu });
  const hasMenu = allowMenu && Array.isArray(menu) && menu.some((item) =>
    item && typeof item.id === 'string' && typeof item.label === 'string');
  if (!bootstrap && !hasMenu) return null;
  const kind = bootstrap ? 'bootstrap' : 'menu';
  const body = bootstrap || renderScenarioMenu(menu);
  return {
    hookSpecificOutput: {
      hookEventName: eventName,
      additionalContext: wrapTag({ cmd: 'hook', kind, body }),
    },
  };
}
