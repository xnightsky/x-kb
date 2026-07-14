/**
 * Claude hook 事件的纯逻辑：启动上下文构造与 flow 硬闸判定。
 * 本模块不读文件、不启动进程，I/O 由 adapter 负责。
 *
 * @module extension/claude/kb-hook-events
 */

import { wrapTag } from '../core/kb-tag.mjs';
import { renderBootstrap, renderScenarioMenu } from '../core/kb-menu.mjs';

// 启动渲染已提到 core/kb-menu.mjs；此处再导出保持既有引用面与契约测试入口。
export { renderBootstrap, renderScenarioMenu };

/**
 * 判断 Bash 命令是否在命令位置调用标准 x-kb flow next。
 *
 * @param {string} command - Bash 工具收到的命令文本。
 * @returns {boolean} 是否为需要硬闸保护的 flow next 调用。
 */
export function isFlowNextCommand(command) {
  const source = String(command ?? '').trim();
  const executable = String.raw`(?:x-kb|node(?:\.exe)?\s+(?:"[^"]*kb-cli\.mjs"|'[^']*kb-cli\.mjs'|\S*kb-cli\.mjs))`;
  const pattern = new RegExp(String.raw`(?:^|[;&|]\s*)${executable}\s+flow\s+next(?:\s|$)`, 'i');
  return pattern.test(source);
}

/**
 * 构造 SessionStart 的结构化启动上下文输出。
 *
 * @param {string} eventName - Claude hook 事件名。
 * @param {{core?: {body?: string}|null, menu?: {id: string, label: string}[]}} input - CLI bootstrap 输入。
 * @returns {{hookSpecificOutput: {hookEventName: string, additionalContext: string}}|null} Hook JSON。
 */
export function buildContextOutput(eventName, { core, menu } = {}) {
  const bootstrap = renderBootstrap({ core, menu });
  const hasMenu = Array.isArray(menu) && menu.some((item) =>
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

/**
 * 为未通过的 flow hook gate 构造 PreToolUse deny；其他调用保持留白。
 *
 * @param {{tool_name?: string, tool_input?: {command?: string}}} payload - PreToolUse 输入。
 * @param {{mode?: string, instance?: string, node?: string, passed?: boolean}|null} attention - CLI attention 状态。
 * @returns {{hookSpecificOutput: {hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: string}}|null} Hook 决策。
 */
export function buildPreToolDecision(payload, attention) {
  if (payload?.tool_name !== 'Bash') return null;
  const command = String(payload?.tool_input?.command ?? '');
  if (!isFlowNextCommand(command)) return null;
  if (attention?.mode !== 'gate' || attention.passed === true) return null;
  const node = String(attention.node ?? 'unknown');
  const instance = String(attention.instance ?? 'main');
  const onMatch = command.match(/--on\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/i);
  const requestedInstance = onMatch ? (onMatch[1] || onMatch[2] || onMatch[3]) : null;
  if (requestedInstance && requestedInstance !== instance) return null;
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `当前 flow 节点 ${node} 是未通过的硬闸；先运行 run-node ${node} --on ${instance}。`,
    },
  };
}
