/**
 * flow 硬闸的纯逻辑 —— 所有宿主 adapter 共用（claude / kimi …）。
 * 不读文件、不启动进程；attention 状态由各 adapter 从 CLI 取得后传入。
 *
 * 判定输出 `{hookSpecificOutput:{hookEventName,permissionDecision:'deny',permissionDecisionReason}}`：
 * Claude 直读该形；Kimi 只读 `permissionDecision`/`permissionDecisionReason`（多余字段被 looseObject 忽略），
 * 故两宿主同一份判定逐字复用。
 *
 * @module extension/core/kb-gate
 */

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
