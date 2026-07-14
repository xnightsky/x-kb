#!/usr/bin/env node
/**
 * Pi + 真实模型的 x-kb 消费连续性集成测试。
 * 显式入口：pnpm run iitest:token:pi-next-action
 * 真实 token 测试，不得进入 pnpm run check。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const keepWorkspace = process.argv.includes('--keep-workspace');

function writeTopology(dir) {
  const yaml = [
    'extends: ${X_KB_HOME}/.kb-topology.base.yaml',
    'cli:',
    '  enable: true',
    '  nodes:',
    '    token-step-a:',
    '      kind: prompt',
    '      payload: "TOKEN_ITEST_STEP_A：确认本节点后，按 dispatch 推进 flow；不要扫描业务仓库。"',
    '    token-step-b:',
    '      kind: prompt',
    '      payload: "TOKEN_ITEST_STEP_B：给出一句前端单元测试建议，然后按 dispatch 完成 flow。"',
    '  flow:',
    '    machines:',
    '      - id: token-frontend-unit-test',
    '        name: token ittest 前端单测链',
    '        initial: token-step-a',
    '        states:',
    '          token-step-a: { next: token-step-b }',
    '          token-step-b: { final: true }',
    '  scenarios:',
    '    - id: frontend-unit-test',
    '      label: 前端写单元测试',
    '      category: 任务型',
    '      route_to: token-frontend-unit-test',
    '',
  ].join('\n');
  writeFileSync(join(dir, '.kb-topology.yaml'), yaml, 'utf-8');
}

function collectToolCommands(sessionDir) {
  const file = readdirSync(sessionDir).find((name) => name.endsWith('.jsonl'));
  assert.ok(file, `Pi session JSONL missing under ${sessionDir}`);
  const commands = [];
  for (const line of readFileSync(join(sessionDir, file), 'utf-8').split('\n')) {
    if (!line.trim()) continue;
    const entry = JSON.parse(line);
    if (entry.type !== 'message' || entry.message?.role !== 'assistant') continue;
    for (const block of entry.message.content ?? []) {
      if (block.type === 'toolCall' && block.name === 'bash') commands.push(block.arguments?.command ?? '');
    }
  }
  return commands;
}

function findFlowStates(root) {
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.json')) found.push(path);
    }
  };
  walk(root);
  return found;
}

test('Pi/DeepSeek consumes scenario next_action and completes flow', (t) => {
  if (spawnSync('pi', ['--version'], { encoding: 'utf-8' }).status !== 0) {
    t.skip('pi CLI is unavailable');
    return;
  }

  const workspace = mkdtempSync(join(tmpdir(), 'x-kb-pi-token-ittest-'));
  const topologyDir = join(workspace, 'topology');
  const sessionDir = join(workspace, 'sessions');
  const flowDir = join(workspace, 'flow');
  mkdirSync(topologyDir, { recursive: true });
  mkdirSync(sessionDir, { recursive: true });
  mkdirSync(flowDir, { recursive: true });
  writeTopology(topologyDir);

  let passed = false;
  try {
    const provider = process.env.X_KB_PI_ITEST_PROVIDER || 'deepseek';
    const model = process.env.X_KB_PI_ITEST_MODEL || 'deepseek-v4-flash';
    const timeout = Number(process.env.X_KB_PI_ITEST_TIMEOUT_MS || 120000);
    const result = spawnSync('pi', [
      '-p', '--approve', '--no-extensions', '--no-skills', '--no-context-files',
      '-e', join(repoRoot, 'extension/pi/index.mjs'),
      '--provider', provider, '--model', model,
      '--session-dir', sessionDir, '--name', 'x-kb-pi-next-action-token-ittest',
      '前端单元测试要注意什么？请遵守当前上下文注入的 x-kb 场景协议。',
    ], {
      cwd: workspace,
      encoding: 'utf-8',
      timeout,
      maxBuffer: 20 * 1024 * 1024,
      env: { ...process.env, X_KB_DIR: topologyDir, KB_FLOW_DIR: flowDir },
    });

    assert.equal(result.status, 0, `pi failed\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
    const commands = collectToolCommands(sessionDir);
    const xKbCommands = commands.filter((cmd) => /(?:^|\s|[;&|])x-kb\s/.test(cmd));
    assert.match(xKbCommands[0] || '', /x-kb scenario frontend-unit-test --json/, commands.join('\n'));
    assert.ok(commands.some((cmd) => cmd.includes('x-kb scenario frontend-unit-test --json')), commands.join('\n'));
    assert.ok(commands.some((cmd) => cmd.includes('x-kb flow start --chain token-frontend-unit-test --as frontend-unit-test --print')), commands.join('\n'));
    assert.equal(commands.filter((cmd) => cmd.includes('x-kb flow next --on frontend-unit-test')).length, 2, commands.join('\n'));
    assert.ok(!commands.some((cmd) => /(?:which|command -v|type)\s+x-kb/.test(cmd)), commands.join('\n'));
    assert.ok(!commands.some((cmd) => /x-kb\s+--version/.test(cmd)), commands.join('\n'));
    assert.ok(!commands.some((cmd) => /x-kb\s+scenarios(?:\s|$)/.test(cmd)), commands.join('\n'));
    assert.ok(!commands.some((cmd) => cmd.includes('x-kb skills get core')), commands.join('\n'));
    assert.ok(!commands.some((cmd) => cmd.includes('x-kb chains --json')), commands.join('\n'));
    assert.deepEqual(findFlowStates(flowDir), [], 'flow state must be cleared after terminal hop');
    passed = true;
  } finally {
    if (passed && !keepWorkspace) rmSync(workspace, { recursive: true, force: true });
    else t.diagnostic(`workspace preserved: ${workspace}`);
  }
});
