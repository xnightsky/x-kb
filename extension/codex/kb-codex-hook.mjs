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
import { probeRuntimeTopology, resolveRepoTopology } from './kb-codex-topology.mjs';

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

    // 单一 deadline：preflight 与 delegate 共享同一预算，避免两个完整超时串联
    // 越过宿主 20 秒上限。
    const budget = Number(process.env.KB_CODEX_DELEGATE_TIMEOUT_MS) || 18_000;
    const deadline = Date.now() + budget;
    const remaining = () => deadline - Date.now();

    // 激活硬闸：当前 Git 仓没有有效且启用的仓内运行时 topology 时，必须在派生
    // 债务路径、读取 flow、写日志与 spawn delegate 之前就静默退出。
    const target = resolveRepoTopology(payload.cwd || process.cwd(), process.env);
    if (!target) return;
    const pinned = probeRuntimeTopology(target, process.env, remaining());
    if (!pinned) return;

    const env = { ...process.env, ...pinned };
    const debtSession = payload.session_id || env.KB_DEBT_SESSION || 'default';
    if (!env.KB_DEBT_STATE) {
      const debtDir = env.KB_DEBT_DIR || join(tmpdir(), 'kb-debt', 'codex');
      env.KB_DEBT_STATE = join(debtDir, `${sanitize(debtSession)}.json`);
    }
    // 注入策略列：delegate 经 KB_DEBT_ADAPTER 读 host:codex 投影（staleness 降频阈值等）。
    // 2026-08-03 起 codex 在 DSL 单列，退役原「Stop 强开 KB_DEBT_EMIT=1」的 env 分叉；
    // 用户手动设的 KB_DEBT_EMIT 原样透传，仍在 delegate 内压过投影（契约语义不变）。
    env.KB_DEBT_ADAPTER = 'codex';
    // model 维：官方 hooks payload 公共字段含 model（active model slug），喂入通用层 KB_MODEL seam，
    // 让 when:{host:'*',model:...} 统一档对 codex 运行时生效；显式 KB_MODEL 优先，不覆盖。
    if (payload.model && !env.KB_MODEL) env.KB_MODEL = String(payload.model);

    const delegate = env.KB_CODEX_DELEGATE_PATH
      || resolve(here, '..', 'claude', 'kb-debt-hook.mjs');
    const timeout = remaining();
    if (timeout <= 0) return;
    const child = spawnSync(process.execPath, [delegate], {
      input: JSON.stringify(buildDelegatePayload(payload, env)),
      encoding: 'utf8',
      timeout,
      env,
      windowsHide: true,
    });

    if (env.KB_DEBT_DEBUG && child.stderr) process.stderr.write(child.stderr);
    if (child.error || child.status !== 0) return;

    const output = transformDelegateOutput(payload.hook_event_name, child.stdout);
    if (output) process.stdout.write(output);
  } catch {
    // Hook 是辅助 guardrail；wrapper 故障始终静默放行。
  }
}

await main();
