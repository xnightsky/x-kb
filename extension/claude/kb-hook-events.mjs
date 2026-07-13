/**
 * Claude hook 事件的纯逻辑：菜单上下文构造与 flow 硬闸判定。
 * 本模块不读文件、不启动进程，I/O 由 adapter 负责。
 *
 * @module extension/claude/kb-hook-events
 */

import { wrapTag } from '../core/kb-tag.mjs';

const MAX_CONTEXT_CHARS = 9000;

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
 * 把 topology 场景菜单渲染成给模型的候选上下文。
 *
 * @param {{id: string, signal: string}[]} menu - CLI 返回的场景条目。
 * @returns {string} 不超过 9000 字符的陈述句菜单。
 */
export function renderScenarioMenu(menu) {
  const entries = Array.isArray(menu) ? menu : [];
  const lines = entries
    .filter((item) => item && typeof item.id === 'string' && typeof item.signal === 'string')
    .map((item) => `- ${item.id}: ${item.signal}`);
  const text = [
    '事实：当前仓库提供以下候选场景。AI/调用方仍需结合用户意图自行选择；CLI 不替代选择。',
    ...lines,
  ].join('\n');
  return text.slice(0, MAX_CONTEXT_CHARS);
}

/**
 * 构造 SessionStart 或 UserPromptSubmit 的结构化上下文输出。
 *
 * @param {'SessionStart'|'UserPromptSubmit'} eventName - Claude hook 事件名。
 * @param {{id: string, signal: string}[]} menu - 场景菜单。
 * @returns {{hookSpecificOutput: {hookEventName: string, additionalContext: string}}} Hook JSON。
 */
export function buildContextOutput(eventName, menu) {
  return {
    hookSpecificOutput: {
      hookEventName: eventName,
      additionalContext: wrapTag({ cmd: 'hook', kind: 'menu', body: renderScenarioMenu(menu) }),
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
