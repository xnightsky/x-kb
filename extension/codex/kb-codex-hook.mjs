#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDelegatePayload,
  shouldDelegate,
  transformDelegateOutput,
} from './kb-codex-events.mjs';

const here = dirname(fileURLToPath(import.meta.url));

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function sanitize(value) {
  return String(value).replace(/[^a-zA-Z0-9_.-]/g, '_') || 'default';
}

async function main() {
  try {
    const raw = await readStdin();
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      return;
    }

    if (!shouldDelegate(payload)) return;

    const env = { ...process.env };
    const debtSession = payload.session_id || env.KB_DEBT_SESSION || 'default';
    if (!env.KB_DEBT_STATE) {
      const debtDir = env.KB_DEBT_DIR || join(tmpdir(), 'kb-debt', 'codex');
      env.KB_DEBT_STATE = join(debtDir, `${sanitize(debtSession)}.json`);
    }
    if (payload.hook_event_name === 'Stop') env.KB_DEBT_EMIT = '1';

    const delegate = env.KB_CODEX_DELEGATE_PATH
      || resolve(here, '..', 'claude', 'kb-debt-hook.mjs');
    const timeout = Number(env.KB_CODEX_DELEGATE_TIMEOUT_MS) || 18_000;
    const child = spawnSync(process.execPath, [delegate], {
      input: JSON.stringify(buildDelegatePayload(payload, env)),
      encoding: 'utf8',
      timeout,
      env,
      windowsHide: true,
    });

    if (env.KB_CODEX_DEBUG && child.stderr) process.stderr.write(child.stderr);
    if (child.error || child.status !== 0) return;

    const output = transformDelegateOutput(payload.hook_event_name, child.stdout);
    if (output) process.stdout.write(output);
  } catch {
    // Hook 是辅助 guardrail；wrapper 故障始终静默放行。
  }
}

await main();
