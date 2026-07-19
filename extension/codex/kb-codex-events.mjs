export function shouldDelegate(hookEventName, input = {}) {
  if (hookEventName === 'SessionStart' || hookEventName === 'PreToolUse') return true;
  if (hookEventName === 'Stop') return input.stop_hook_active !== true;
  return false;
}

export function resolveFlowSession(env = {}) {
  return env.KB_FLOW_SESSION || env.CLAUDE_CODE_SESSION_ID || 'default';
}

export function buildDelegatePayload(input, flowSession) {
  return { ...input, session_id: flowSession };
}

export function transformDelegateOutput(hookEventName, stdout) {
  const output = typeof stdout === 'string' ? stdout.trim() : '';
  if (!output) return '';

  let parsed;
  try {
    parsed = JSON.parse(output);
  } catch {
    return '';
  }

  if (hookEventName === 'SessionStart' || hookEventName === 'PreToolUse') return output;
  if (hookEventName !== 'Stop') return '';

  const hookOutput = parsed?.hookSpecificOutput;
  const reason = hookOutput?.additionalContext;
  if (hookOutput?.hookEventName !== 'Stop' || typeof reason !== 'string' || !reason) return '';
  return JSON.stringify({ decision: 'block', reason });
}
