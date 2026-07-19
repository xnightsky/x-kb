export function shouldDelegate(payload = {}) {
  if (!payload || typeof payload !== 'object') return false;
  const hookEventName = payload.hook_event_name;
  if (hookEventName === 'SessionStart' || hookEventName === 'PreToolUse') return true;
  if (hookEventName === 'Stop') return payload.stop_hook_active !== true;
  return false;
}

export function resolveFlowSession(env = {}) {
  return env.KB_FLOW_SESSION || env.CLAUDE_CODE_SESSION_ID || 'default';
}

export function buildDelegatePayload(payload, env) {
  return { ...payload, session_id: resolveFlowSession(env) };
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
  if (hookOutput?.hookEventName !== 'Stop' || typeof reason !== 'string' || !reason.trim()) return '';
  return JSON.stringify({ decision: 'block', reason });
}
