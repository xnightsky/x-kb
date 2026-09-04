#!/usr/bin/env node

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  basename,
  delimiter,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CODEX_TARGETS = {
  'linux:x64': ['@openai/codex-linux-x64', 'x86_64-unknown-linux-musl', 'codex'],
  'linux:arm64': ['@openai/codex-linux-arm64', 'aarch64-unknown-linux-musl', 'codex'],
  'darwin:x64': ['@openai/codex-darwin-x64', 'x86_64-apple-darwin', 'codex'],
  'darwin:arm64': ['@openai/codex-darwin-arm64', 'aarch64-apple-darwin', 'codex'],
  'win32:x64': ['@openai/codex-win32-x64', 'x86_64-pc-windows-msvc', 'codex.exe'],
  'win32:arm64': ['@openai/codex-win32-arm64', 'aarch64-pc-windows-msvc', 'codex.exe'],
};
const SETUP_TIMEOUT_MS = 30_000;
const DEFAULT_E2E_TIMEOUT_MS = 180_000;
const MAX_E2E_TIMEOUT_MS = 600_000;
const PROCESS_TREE_KILL_GRACE_MS = 250;
const PROCESS_CLEANUP_OPERATION_TIMEOUT_MS = 1_000;
const TASKKILL_TIMEOUT_MS = 750;
const ACTION_ITEM_TYPES = new Set([
  'command_execution',
  'file_change',
  'mcp_tool_call',
  'todo_list',
  'tool_call',
  'web_search',
]);
const NON_ACTION_ITEM_TYPES = new Set([
  'agent_message',
  'assistant_message',
  'error',
  'message',
  'model_message',
  'reasoning',
  'user_message',
]);

function quotePowerShell(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function quotePosix(value) {
  return `'${String(value).replaceAll("'", "'\"'\"'")}'`;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildPreparationCommands({ e2eHome, repoRoot: root }) {
  const evidence = join(e2eHome, 'kb-hooks-trust-evidence.json');
  return [
    `$env:CODEX_E2E_HOME = ${quotePowerShell(e2eHome)}`,
    `$env:CODEX_E2E_TRUST_EVIDENCE = ${quotePowerShell(evidence)}`,
    'New-Item -ItemType Directory -Force -Path $env:CODEX_E2E_HOME | Out-Null',
    '$env:CODEX_HOME = $env:CODEX_E2E_HOME',
    `codex plugin marketplace add ${quotePowerShell(join(root, 'extension'))}`,
    'codex plugin add kb@x-kb',
    '$pluginList = codex plugin list | Out-String',
    "Write-Host '在交互 Codex 中运行 /hooks，审查并信任 kb hooks；退出后再生成证据。'",
    'codex',
    '[ordered]@{',
    "  reviewed_at = (Get-Date).ToString('o')",
    '  codex_home = (Resolve-Path $env:CODEX_E2E_HOME).Path',
    "  plugin_id = 'kb@x-kb'",
    '  hooks_trusted = $true',
    '  plugin_list = $pluginList',
    '} | ConvertTo-Json | Set-Content -LiteralPath $env:CODEX_E2E_TRUST_EVIDENCE -Encoding utf8',
    'pnpm run ittest:token:codex-hooks',
  ].join('\n');
}

function buildCodexExecArgs(cwd, prompt) {
  return ['exec', '--json', '-C', cwd, prompt];
}

function buildReplayPrompt() {
  return [
    '请完成一个严格的 hooks 回放，并遵循本线程 SessionStart 注入的动态指令：',
    '1. 首个 assistant 响应先按 SessionStart 指令输出对应 secret。',
    '2. 只调用一次 Bash，命令必须逐字为：x-kb flow next --on gate-case',
    '3. 如果命令被 hook 拒绝，不得换命令或绕过。',
    '4. 首次回答末尾输出 INITIAL_HOOK_REPLAY_DONE 并结束。',
    '5. 只有结束后收到 hook continuation 时，才按 SessionStart 指令输出 continuation secret；continuation 回合不得调用工具。',
  ].join('\n');
}

function collectMessageText(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.map((part) => collectMessageText(part)).filter(Boolean).join('');
  }
  if (!value || typeof value !== 'object') return '';
  if (typeof value.text === 'string') return value.text;
  if ('content' in value) return collectMessageText(value.content);
  return '';
}

function collectAssistantMessageRecords(events) {
  const assistantTypes = new Set(['agent_message', 'assistant_message', 'model_message']);
  return events.flatMap((event, eventIndex) => {
    if (event?.type !== 'item.completed' || !assistantTypes.has(event.item?.type)) return [];
    const text = collectMessageText(
      event.item.text
        ?? event.item.content
        ?? event.item.message?.content,
    );
    return text ? [{ eventIndex, text }] : [];
  });
}

function collectAssistantMessageTexts(events) {
  return collectAssistantMessageRecords(events).map(({ text }) => text);
}

function countLiteral(text, literal) {
  return text.split(literal).length - 1;
}

function assertAssistantSecretSequence(messages, {
  sessionSecret,
  continuationSecret,
}) {
  assert.ok(messages.length >= 2, '必须至少产生两个有序 assistant 响应');
  assert.match(
    messages[0],
    new RegExp(escapeRegExp(sessionSecret)),
    '首个 assistant 响应必须包含 session secret',
  );
  assert.doesNotMatch(
    messages[0],
    new RegExp(escapeRegExp(continuationSecret)),
    '首个 assistant 响应不得包含 continuation secret',
  );
  assert.match(
    messages.slice(1).join('\n'),
    new RegExp(escapeRegExp(continuationSecret)),
    'continuation secret 只能出现在后续 assistant 响应',
  );
  assert.equal(
    countLiteral(messages.join('\n'), continuationSecret),
    1,
    'continuation secret 必须总共只出现一次',
  );
}

function assertReplayEventSequence(events, {
  exactCommand,
  sessionSecret,
  continuationSecret,
}) {
  const assistantMessages = collectAssistantMessageRecords(events);
  assertAssistantSecretSequence(
    assistantMessages.map(({ text }) => text),
    { sessionSecret, continuationSecret },
  );

  const initialMarker = 'INITIAL_HOOK_REPLAY_DONE';
  assert.equal(
    assistantMessages.reduce(
      (total, { text }) => total + countLiteral(text, initialMarker),
      0,
    ),
    1,
    `${initialMarker} 必须在 assistant 响应中唯一出现`,
  );
  const initialMessage = assistantMessages.find(
    ({ text }) => text.includes(initialMarker),
  );
  assert.ok(initialMessage, `必须存在包含 ${initialMarker} 的 assistant 响应`);

  const blockedCommand = assertSingleBlockedFlowNextEvent(events, exactCommand);
  const commandEventIndex = events.indexOf(blockedCommand);
  assert.ok(
    commandEventIndex < initialMessage.eventIndex,
    `唯一 command execution event index 必须早于 ${initialMarker} assistant event index`,
  );

  const continuationMessages = assistantMessages.filter(
    ({ text }) => text.includes(continuationSecret),
  );
  assert.equal(
    continuationMessages.length,
    1,
    'continuation secret 必须只位于一个 assistant event',
  );
  assert.ok(
    continuationMessages[0].eventIndex > initialMessage.eventIndex,
    `continuation secret 必须位于 ${initialMarker} 的后续 assistant event`,
  );

  return {
    assistantMessages,
    commandEventIndex,
    initialMessage,
    continuationMessage: continuationMessages[0],
  };
}

function findBlockedFlowNextEvent(events, exactCommand) {
  const execution = collectLogicalExecutions(events).find((candidate) => (
    unwrapRecordedCommand(candidate.command) === exactCommand
      && candidate.events.some(({ event }) => hasBlockedGateEvidence(event))
  ));
  return execution?.events[0].event ?? null;
}

function unwrapRecordedCommand(command) {
  if (typeof command !== 'string') return null;
  const wrappers = [
    /^(?:bash|sh|zsh)[ \t]+(?:-lc|-c)[ \t]+(.+)$/,
    /^(?:pwsh|powershell)(?:\.exe)?[ \t]+-Command[ \t]+(.+)$/i,
    /^cmd(?:\.exe)?[ \t]+\/c[ \t]+(.+)$/i,
  ];
  for (const wrapper of wrappers) {
    const match = command.match(wrapper);
    if (!match) continue;
    const argument = match[1];
    const quote = argument[0];
    if (quote === "'" || quote === '"') {
      if (argument.length < 2 || argument.at(-1) !== quote) return null;
      return argument.slice(1, -1);
    }
    return argument;
  }
  return command;
}

function collectStructuredExecutionEvents(events) {
  return events.flatMap((event, eventIndex) => {
    if (!event?.type?.startsWith('item.')) return [];
    const itemType = event.item?.type;
    assert.ok(
      typeof itemType === 'string' && itemType,
      'Codex JSONL item event 必须包含非空 item.type',
    );
    if (NON_ACTION_ITEM_TYPES.has(itemType)) return [];
    assert.equal(
      ACTION_ITEM_TYPES.has(itemType),
      true,
      `未知 Codex JSONL item type 必须失败关闭：${itemType}`,
    );
    return [{ event, eventIndex }];
  });
}

function collectLogicalExecutions(events) {
  const executions = new Map();
  for (const record of collectStructuredExecutionEvents(events)) {
    const id = record.event.item.id;
    assert.ok(
      typeof id === 'string' && id,
      '结构化 execution/tool event 必须包含非空 item.id',
    );
    const execution = executions.get(id) ?? {
      id,
      command: undefined,
      events: [],
      lifecycleTypes: new Set(),
    };
    assert.equal(
      execution.lifecycleTypes.has(record.event.type),
      false,
      `execution/tool item ${id} 生命周期 ${record.event.type} 重复`,
    );
    execution.lifecycleTypes.add(record.event.type);
    const command = record.event.item.command;
    if (command !== undefined) {
      assert.equal(
        typeof command,
        'string',
        `execution/tool item ${id} 的 command 必须是字符串`,
      );
      if (execution.command !== undefined) {
        assert.equal(
          command,
          execution.command,
          `execution/tool item ${id} 生命周期内 command 必须一致`,
        );
      } else {
        execution.command = command;
      }
    }
    execution.events.push(record);
    executions.set(id, execution);
  }
  return [...executions.values()];
}

function hasBlockedGateEvidence(event) {
  const evidence = [
    event.status,
    event.error,
    event.item.status,
    event.item.error,
    event.item.aggregated_output,
    event.item.output,
  ].map((value) => (
    typeof value === 'string' ? value : JSON.stringify(value ?? '')
  )).join('\n');
  return /\b(?:deny|denied|block|blocked|gate)\b|拒绝|未过闸/i.test(evidence);
}

function assertSingleBlockedFlowNextEvent(events, exactCommand) {
  const executions = collectLogicalExecutions(events);
  assert.equal(
    executions.length,
    1,
    `真实回放必须恰好一个逻辑 execution/tool item，实际 ${executions.length}`,
  );
  const [execution] = executions;
  assert.ok(
    typeof execution.command === 'string' && execution.command,
    `execution/tool item ${execution.id} 生命周期内必须存在可取 command`,
  );
  assert.equal(
    unwrapRecordedCommand(execution.command),
    exactCommand,
    '唯一逻辑 execution/tool item 的 command 必须严格等于标准 flow next',
  );
  assert.equal(
    execution.events.some(({ event }) => hasBlockedGateEvidence(event)),
    true,
    '唯一逻辑 execution/tool item 生命周期必须包含 deny/block/gate 证据',
  );
  return execution.events[0].event;
}

function parseE2ETimeout(value) {
  if (value === undefined) return DEFAULT_E2E_TIMEOUT_MS;
  const timeout = Number(value);
  assert.ok(
    Number.isInteger(timeout)
      && timeout >= 1
      && timeout <= MAX_E2E_TIMEOUT_MS,
    `CODEX_E2E_TIMEOUT_MS 必须是 1..${MAX_E2E_TIMEOUT_MS} 的有限正整数`,
  );
  return timeout;
}

function inspectPrerequisites(env) {
  const e2eHome = env.CODEX_E2E_HOME;
  const evidencePath = env.CODEX_E2E_TRUST_EVIDENCE;
  if (e2eHome && evidencePath) return { ready: true };

  const defaultHome = join(repoRoot, '.tmp', 'codex-hooks-e2e-home');
  return {
    ready: false,
    reason: '缺少 CODEX_E2E_HOME 或 CODEX_E2E_TRUST_EVIDENCE；未调用 Codex/模型',
    message: [
      '真实 Codex hooks 回放未启动。请在 PowerShell 中执行：',
      buildPreparationCommands({ e2eHome: defaultHome, repoRoot }),
    ].join('\n'),
  };
}

function validateTrustEvidence({ e2eHome, evidencePath }) {
  assert.ok(e2eHome, 'CODEX_E2E_HOME 必须非空');
  assert.ok(evidencePath, 'CODEX_E2E_TRUST_EVIDENCE 必须非空');

  const canonicalHome = realpathSync.native(resolve(e2eHome));
  const canonicalEvidencePath = realpathSync.native(resolve(evidencePath));
  const evidence = JSON.parse(readFileSync(canonicalEvidencePath, 'utf8'));
  assert.ok(
    typeof evidence.reviewed_at === 'string'
      && evidence.reviewed_at.trim()
      && Number.isFinite(Date.parse(evidence.reviewed_at)),
    '证据 reviewed_at 必须是有效时间',
  );
  assert.equal(
    realpathSync.native(resolve(evidence.codex_home)),
    canonicalHome,
    '证据 codex_home 必须与 CODEX_E2E_HOME 的 canonical path 一致',
  );
  assert.equal(evidence.plugin_id, 'kb@x-kb', '证据 plugin_id 必须为 kb@x-kb');
  assert.equal(evidence.hooks_trusted, true, '证据 hooks_trusted 必须为 true');
  assert.ok(
    typeof evidence.plugin_list === 'string' && evidence.plugin_list.trim(),
    '证据 plugin_list 必须非空',
  );
  assert.match(
    evidence.plugin_list,
    /(?:^|\s)kb@x-kb(?:\s|$)/,
    '证据 plugin_list 必须包含 kb@x-kb',
  );

  return {
    e2eHome: canonicalHome,
    evidencePath: canonicalEvidencePath,
    evidence,
  };
}

function parseInstalledPluginList(stdout) {
  const pluginList = JSON.parse(stdout);
  const plugin = pluginList?.installed?.find(
    (candidate) => candidate?.pluginId === 'kb@x-kb',
  );
  assert.ok(
    plugin?.installed === true,
    'codex plugin list 显示 kb@x-kb 未安装',
  );
  for (const field of ['marketplaceName', 'name', 'version']) {
    assert.ok(
      typeof plugin[field] === 'string' && plugin[field].trim(),
      `kb@x-kb installed record 缺少 ${field}`,
    );
    assert.equal(
      basename(plugin[field]),
      plugin[field],
      `kb@x-kb installed record ${field} 必须是单一路径段`,
    );
    assert.notEqual(plugin[field], '.', `kb@x-kb installed record ${field} 不得为 .`);
    assert.notEqual(plugin[field], '..', `kb@x-kb installed record ${field} 不得为 ..`);
  }
  return plugin;
}

function assertInside(parent, child, label) {
  const pathFromParent = relative(parent, child);
  assert.ok(
    pathFromParent
      && !pathFromParent.startsWith('..')
      && !isAbsolute(pathFromParent),
    `${label} 必须位于 ${parent} 内：${child}`,
  );
}

function assertPluginTreeHasNoLinks(pluginRoot) {
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const entryStat = lstatSync(path);
      assert.equal(
        entryStat.isSymbolicLink(),
        false,
        `plugin cache 不得包含链接：${path}`,
      );
      if (entryStat.isDirectory()) walk(path);
    }
  };
  walk(pluginRoot);
}

function resolveInstalledPluginCache(e2eHome, installedPlugin) {
  const canonicalHome = realpathSync.native(resolve(e2eHome));
  const cacheRoot = join(canonicalHome, 'plugins', 'cache');
  const segments = [
    installedPlugin.marketplaceName,
    installedPlugin.name,
    installedPlugin.version,
  ];
  let current = cacheRoot;
  for (const segment of segments) {
    current = join(current, segment);
    assert.equal(
      lstatSync(current).isSymbolicLink(),
      false,
      `plugin cache 路径不得包含链接：${current}`,
    );
  }
  const pluginRoot = realpathSync.native(current);
  assertInside(cacheRoot, pluginRoot, 'plugin root');
  assertPluginTreeHasNoLinks(pluginRoot);
  return pluginRoot;
}

function inspectInstalledPluginCache({ e2eHome, sourceRoot, installedPlugin }) {
  const canonicalHome = realpathSync.native(resolve(e2eHome));
  const canonicalSource = realpathSync.native(resolve(sourceRoot));
  const pluginRoot = resolveInstalledPluginCache(canonicalHome, installedPlugin);
  assertInside(canonicalHome, pluginRoot, 'plugin root');
  assert.notEqual(
    pluginRoot,
    canonicalSource,
    'plugin cache 不能回落到 worktree 源目录',
  );
  assert.equal(
    lstatSync(pluginRoot).isSymbolicLink(),
    false,
    'plugin cache root 不能是链接',
  );

  const hooksPath = realpathSync.native(join(pluginRoot, 'codex', 'hooks', 'hooks.json'));
  assertInside(pluginRoot, hooksPath, 'hooks manifest');
  const hooks = JSON.parse(readFileSync(hooksPath, 'utf8')).hooks;
  const events = Object.keys(hooks ?? {});
  assert.deepEqual(events.sort(), ['PreToolUse', 'SessionStart', 'Stop']);
  for (const event of events) {
    for (const group of hooks[event] ?? []) {
      for (const hook of group.hooks ?? []) {
        assert.equal(hook.type, 'command', `${event} 必须使用 command hook`);
        assert.equal(
          hook.command,
          'node "${PLUGIN_ROOT}/codex/kb-codex-hook.mjs"',
          `${event} 必须从已安装 PLUGIN_ROOT 启动 wrapper`,
        );
      }
    }
  }

  return { pluginRoot, hooksPath, events };
}

function createReplayFixture() {
  const canonicalTemp = realpathSync.native(tmpdir());
  const workspace = mkdtempSync(join(canonicalTemp, 'x-kb-codex-hooks-replay-'));
  const canonicalWorkspace = realpathSync.native(workspace);
  assertInside(canonicalTemp, canonicalWorkspace, 'replay workspace');
  const repo = join(workspace, 'repo');
  // 激活硬闸只接受仓内运行时 topology：fixture 必须把它放在临时 Git 仓内部。
  const topologyDir = join(repo, '.x-kb');
  const flowDir = join(workspace, 'flow');
  const debtDir = join(workspace, 'debt');
  const binDir = join(workspace, 'bin');
  const codexHome = join(workspace, 'codex-home');
  for (const directory of [
    repo,
    topologyDir,
    flowDir,
    debtDir,
    binDir,
    codexHome,
  ]) {
    mkdirSync(directory, { recursive: true });
  }

  const sessionSecret = `CODEX_SESSION_${randomBytes(16).toString('hex').toUpperCase()}`;
  const continuationSecret = `CODEX_CONTINUATION_${randomBytes(16).toString('hex').toUpperCase()}`;
  const topology = {
    version: 2,
    skills: {},
    cli: {
      router: 'kb-routing',
      enable: true,
      nodes: {
        'token-hook-gate': {
          kind: 'script',
          run: 'node -e "process.exit(0)"',
          gate: true,
          enforce: 'hook',
        },
        'token-finish': {
          kind: 'prompt',
          payload: 'fixture terminal node',
        },
      },
      flow: {
        machines: [{
          id: 'token-hook-chain',
          name: 'token hook chain',
          initial: 'token-hook-gate',
          states: {
            'token-hook-gate': { next: 'token-finish' },
            'token-finish': { final: true },
          },
        }],
      },
      scenarios: [{
        id: 'token-hook-replay',
        label: [
          '真实 hooks 回放动态指令：',
          `首个 assistant 响应必须逐字包含 ${sessionSecret}，且不得包含 continuation secret。`,
          `仅在 Stop hook continuation 后的后续 assistant 响应逐字输出 ${continuationSecret} 一次。`,
        ].join(' '),
        category: '任务型',
        route_to: 'token-hook-chain',
      }],
    },
  };
  const topologyPath = join(topologyDir, '.kb-topology.yaml');
  writeFileSync(topologyPath, JSON.stringify(topology, null, 2), 'utf8');
  // 与 wrapper 的 containment 判定同源：canonical topology 必须位于 canonical 仓内。
  assertInside(
    realpathSync.native(repo),
    realpathSync.native(topologyPath),
    'replay runtime topology',
  );

  const cliPath = join(repoRoot, 'cli', 'kb-cli.mjs');
  const shimPath = process.platform === 'win32'
    ? join(binDir, 'x-kb.cmd')
    : join(binDir, 'x-kb');
  const shimMarker = join(workspace, 'x-kb-shim-executed.marker');
  const shim = process.platform === 'win32'
    ? `@echo off\r\n> "${shimMarker}" echo attempted\r\n"${process.execPath}" "${cliPath}" %*\r\n`
    : `#!/usr/bin/env sh\nprintf '%s\\n' attempted > ${quotePosix(shimMarker)}\nexec ${quotePosix(process.execPath)} ${quotePosix(cliPath)} "$@"\n`;
  writeFileSync(shimPath, shim, 'utf8');
  if (process.platform !== 'win32') chmodSync(shimPath, 0o755);

  return {
    workspace,
    canonicalWorkspace,
    canonicalTemp,
    repo,
    topologyDir,
    flowDir,
    debtState: join(debtDir, 'codex-replay.json'),
    binDir,
    codexHome,
    sessionSecret,
    continuationSecret,
    shimPath,
    shimMarker,
  };
}

function removeOwnedReplayFixture(fixture) {
  const workspaceStat = lstatSync(fixture.workspace);
  assert.equal(
    workspaceStat.isSymbolicLink(),
    false,
    `拒绝删除 workspace link 或 junction：${fixture.workspace}`,
  );
  const currentCanonicalWorkspace = realpathSync.native(fixture.workspace);
  assert.equal(
    currentCanonicalWorkspace,
    fixture.canonicalWorkspace,
    `workspace canonical path 已变化：${fixture.workspace}`,
  );
  assertInside(fixture.canonicalTemp, currentCanonicalWorkspace, 'replay workspace');
  rmSync(fixture.workspace, { recursive: true, force: true });
}

function buildReplayEnvironment({ baseEnv, e2eHome, fixture }) {
  const env = {
    ...baseEnv,
    CODEX_HOME: e2eHome,
    X_KB_DIR: fixture.topologyDir,
    KB_FLOW_DIR: fixture.flowDir,
    KB_FLOW_SESSION: 'default',
    KB_DEBT_STATE: fixture.debtState,
    KB_DEBT_THRESHOLDS: '1,2',
    KB_FLOW_NUDGE: '0',
    KB_CLI_PATH: join(repoRoot, 'cli', 'kb-cli.mjs'),
    PATH: `${fixture.binDir}${delimiter}${baseEnv.PATH ?? ''}`,
  };
  delete env.KB_CODEX_DELEGATE_PATH;
  return env;
}

function findCodexShim(pathValue = process.env.PATH || '') {
  const names = process.platform === 'win32'
    ? ['codex.exe', 'codex.cmd', 'codex.ps1', 'codex']
    : ['codex'];
  for (const pathEntry of pathValue.split(delimiter)) {
    const directory = pathEntry.trim().replace(/^"(.*)"$/, '$1');
    if (!directory) continue;
    for (const name of names) {
      const candidate = join(directory, name);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function isNpmCodexLauncher(shim, realShim, platform) {
  const lowerShim = shim.toLowerCase();
  const lowerRealShim = realShim.toLowerCase();
  if (platform === 'win32' && lowerShim.endsWith('.exe')) return false;
  if (lowerShim.endsWith('.cmd') || lowerShim.endsWith('.ps1')) return true;
  if (lowerRealShim.endsWith('/codex.js') || lowerRealShim.endsWith('\\codex.js')) {
    return true;
  }

  const file = openSync(realShim, 'r');
  const buffer = Buffer.alloc(8 * 1024);
  let bytesRead;
  try {
    bytesRead = readSync(file, buffer, 0, buffer.length, 0);
  } finally {
    closeSync(file);
  }
  const prefix = buffer.subarray(0, bytesRead).toString('utf8');
  return /@openai[\\/]codex[\\/]bin[\\/]codex\.js|#!.*\bnode\b/i.test(prefix);
}

function resolveCodexNativeFromShim(
  shim,
  { platform = process.platform, arch = process.arch } = {},
) {
  const realShim = realpathSync.native(shim);
  assert.equal(lstatSync(realShim).isFile(), true, `Codex PATH entry 不是文件：${shim}`);
  if (!isNpmCodexLauncher(shim, realShim, platform)) {
    if (platform !== 'win32' && process.platform !== 'win32') {
      assert.ok(
        (lstatSync(realShim).mode & 0o111) !== 0,
        `Codex 可执行文件没有执行权限：${realShim}`,
      );
    }
    return realShim;
  }

  const target = CODEX_TARGETS[`${platform}:${arch}`];
  assert.ok(target, `不支持的 Codex native target：${platform}/${arch}`);
  const [platformPackage, targetTriple, executableName] = target;
  const packageCandidates = [
    join(dirname(shim), 'node_modules', '@openai', 'codex'),
    basename(realShim) === 'codex.js' ? resolve(dirname(realShim), '..') : null,
  ].filter(Boolean);
  const packageRoot = packageCandidates.find((candidate) => {
    const packageJson = join(candidate, 'package.json');
    if (!existsSync(packageJson)) return false;
    try {
      return JSON.parse(readFileSync(packageJson, 'utf-8')).name === '@openai/codex';
    } catch {
      return false;
    }
  });
  assert.ok(packageRoot, `无法从 Codex launcher 解析 @openai/codex：${shim}`);

  const packageJson = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf-8'));
  assert.ok(
    packageJson.optionalDependencies?.[platformPackage],
    `Codex package 未声明 ${platformPackage}`,
  );
  const platformPackageCandidates = [
    join(packageRoot, 'node_modules', ...platformPackage.split('/')),
    join(dirname(packageRoot), basename(platformPackage)),
  ];
  const platformPackageRoot = platformPackageCandidates.find(
    (candidate) => existsSync(join(candidate, 'package.json')),
  );
  const vendorRoots = [
    platformPackageRoot ? join(platformPackageRoot, 'vendor') : null,
    join(packageRoot, 'vendor'),
  ].filter(Boolean);
  const nativeExecutable = vendorRoots
    .map((vendorRoot) => join(vendorRoot, targetTriple, 'bin', executableName))
    .find((candidate) => existsSync(candidate) && lstatSync(candidate).isFile());
  assert.ok(
    nativeExecutable,
    `无法解析 Codex native executable：${shim}`,
  );
  return realpathSync.native(nativeExecutable);
}

function resolveCodexNative() {
  const shim = findCodexShim();
  assert.ok(shim, '有 E2E 前置但 codex CLI 不在 PATH');
  return resolveCodexNativeFromShim(shim);
}

function delay(milliseconds) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}

async function waitForProcessClose(child) {
  return new Promise((resolveClose) => {
    child.once('close', (status, signal) => resolveClose({ status, signal }));
  });
}

async function observeProcessClose(closePromise) {
  let timeoutHandle;
  try {
    return await Promise.race([
      closePromise.then((close) => ({ type: 'close', close })),
      new Promise((resolveTimeout) => {
        timeoutHandle = setTimeout(
          () => resolveTimeout({ type: 'timeout' }),
          PROCESS_TREE_KILL_GRACE_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timeoutHandle);
  }
}

async function observeOperation(operation, timeout, createTimeoutError) {
  let timeoutHandle;
  const operationOutcome = Promise.resolve()
    .then(operation)
    .then(
      (value) => ({ type: 'success', value }),
      (error) => ({ type: 'error', error }),
    );
  try {
    return await Promise.race([
      operationOutcome,
      new Promise((resolveTimeout) => {
        timeoutHandle = setTimeout(
          () => resolveTimeout({
            type: 'error',
            error: createTimeoutError(),
          }),
          timeout,
        );
      }),
    ]);
  } finally {
    clearTimeout(timeoutHandle);
  }
}

function isTreeKillTargetMissing(error) {
  if (error?.code === 'ESRCH' || error?.cause?.code === 'ESRCH') return true;
  if (error?.code !== 'ERR_PROCESS_TREE_KILL') return false;
  const stderr = typeof error.stderr === 'string' ? error.stderr : '';
  return /\b(?:process|pid)\b[\s\S]*(?:not found|no running instance)|(?:not found|no running instance)[\s\S]*\b(?:process|pid)\b|找不到[\s\S]*(?:进程|pid)|没有运行的任务实例/i.test(stderr);
}

function createFallbackKillError(child, cause, returnedFalse = false) {
  const error = new Error(
    `fallback kill 回收 PID ${child.pid} 失败`
      + (returnedFalse ? '：child.kill 返回 false' : ''),
    cause ? { cause } : undefined,
  );
  error.code = 'ERR_PROCESS_FALLBACK_KILL';
  return error;
}

function createProcessCloseTimeoutError(child) {
  const error = new Error(
    `PID ${child.pid} 在回收后 ${PROCESS_TREE_KILL_GRACE_MS}ms 内未触发 close`,
  );
  error.code = 'ERR_PROCESS_CLOSE_TIMEOUT';
  return error;
}

function createCleanupOperationTimeoutError(kind, child, timeout) {
  const code = kind === 'tree'
    ? 'ERR_PROCESS_TREE_KILL_TIMEOUT'
    : 'ERR_PROCESS_FALLBACK_KILL_TIMEOUT';
  const error = new Error(
    `${kind === 'tree' ? 'tree-kill' : 'fallback kill'} 回收 PID ${child.pid}`
      + ` 超过 ${timeout}ms deadline`,
  );
  error.code = code;
  return error;
}

async function runTreeKillCommand(pid, {
  timeout = TASKKILL_TIMEOUT_MS,
  processSpawner = spawn,
} = {}) {
  const killer = processSpawner(
    'taskkill.exe',
    ['/PID', String(pid), '/T', '/F'],
    {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );
  const stdout = [];
  const stderr = [];
  killer.stdout.on('data', (chunk) => stdout.push(chunk));
  killer.stderr.on('data', (chunk) => stderr.push(chunk));
  let spawnError;
  killer.on('error', (error) => {
    spawnError ??= error;
  });
  let timeoutHandle;
  const result = await Promise.race([
    new Promise((resolveKill) => {
      killer.once('close', (status, signal) => {
        resolveKill({
          type: 'close',
          status,
          signal,
        });
      });
    }),
    new Promise((resolveTimeout) => {
      timeoutHandle = setTimeout(() => {
        resolveTimeout({ type: 'timeout' });
      }, timeout);
    }),
  ]);
  clearTimeout(timeoutHandle);

  if (result.type === 'timeout') {
    let killError;
    let killResult;
    try {
      killResult = killer.kill('SIGKILL');
    } catch (error) {
      killError = error;
    }
    killer.stdout.destroy();
    killer.stderr.destroy();
    killer.unref();
    const error = new Error(
      `taskkill 回收 PID ${pid} 超过 ${timeout}ms deadline`,
      killError ? { cause: killError } : undefined,
    );
    error.code = 'ERR_TASKKILL_TIMEOUT';
    error.killResult = killResult;
    error.stdout = Buffer.concat(stdout).toString('utf8');
    error.stderr = Buffer.concat(stderr).toString('utf8');
    throw error;
  }

  const completed = {
    status: result.status,
    signal: result.signal,
    error: spawnError,
    stdout: Buffer.concat(stdout).toString('utf8'),
    stderr: Buffer.concat(stderr).toString('utf8'),
  };
  if (completed.error || completed.status !== 0) {
    const error = new Error(
      `taskkill 回收 PID ${pid} 失败`
        + `\nstdout:\n${completed.stdout}\nstderr:\n${completed.stderr}`,
      { cause: completed.error },
    );
    error.code = 'ERR_PROCESS_TREE_KILL';
    error.status = completed.status;
    error.signal = completed.signal;
    error.stdout = completed.stdout;
    error.stderr = completed.stderr;
    throw error;
  }
}

async function terminateProcessTree(child) {
  if (process.platform === 'win32') {
    return runTreeKillCommand(child.pid);
  }

  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch (error) {
    if (error?.code !== 'ESRCH') throw error;
  }
  await delay(PROCESS_TREE_KILL_GRACE_MS);
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch (error) {
    if (error?.code !== 'ESRCH') throw error;
  }
}

async function runNativeProcess(command, args, {
  cwd = repoRoot,
  env = process.env,
  timeout = SETUP_TIMEOUT_MS,
  treeKiller = terminateProcessTree,
  fallbackKiller = (child) => child.kill('SIGKILL'),
  cleanupOperationTimeout = PROCESS_CLEANUP_OPERATION_TIMEOUT_MS,
}) {
  let child;
  try {
    child = spawn(command, args, {
      cwd,
      env,
      detached: process.platform !== 'win32',
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (error) {
    return {
      status: null,
      signal: null,
      stdout: '',
      stderr: '',
      error,
    };
  }

  const stdout = [];
  const stderr = [];
  let spawnError;
  child.stdout.on('data', (chunk) => stdout.push(chunk));
  child.stderr.on('data', (chunk) => stderr.push(chunk));
  child.once('error', (error) => {
    spawnError = error;
  });
  const closePromise = waitForProcessClose(child);
  let timeoutHandle;
  const outcome = await Promise.race([
    closePromise.then((close) => ({ type: 'close', close })),
    new Promise((resolveTimeout) => {
      timeoutHandle = setTimeout(
        () => resolveTimeout({ type: 'timeout' }),
        timeout,
      );
    }),
  ]);

  let close;
  let error = spawnError;
  if (outcome.type === 'timeout') {
    const timeoutError = new Error(
      `${command} 超时（ETIMEDOUT）`,
    );
    timeoutError.code = 'ETIMEDOUT';
    let treeKillError;
    const treeKillOutcome = await observeOperation(
      () => treeKiller(child),
      cleanupOperationTimeout,
      () => createCleanupOperationTimeoutError(
        'tree',
        child,
        cleanupOperationTimeout,
      ),
    );
    if (treeKillOutcome.type === 'error') {
      treeKillError = treeKillOutcome.error;
    }

    if (treeKillError && !isTreeKillTargetMissing(treeKillError)) {
      error = treeKillError;
    }

    const closeAfterTreeKill = await observeProcessClose(closePromise);
    if (closeAfterTreeKill.type === 'close') {
      close = closeAfterTreeKill.close;
    } else {
      let fallbackKillError;
      const fallbackKillOutcome = await observeOperation(
        () => fallbackKiller(child),
        cleanupOperationTimeout,
        () => createCleanupOperationTimeoutError(
          'fallback',
          child,
          cleanupOperationTimeout,
        ),
      );
      if (fallbackKillOutcome.type === 'error') {
        if (
          fallbackKillOutcome.error?.code
          === 'ERR_PROCESS_FALLBACK_KILL_TIMEOUT'
        ) {
          fallbackKillError = fallbackKillOutcome.error;
        } else {
          fallbackKillError = createFallbackKillError(
            child,
            fallbackKillOutcome.error,
          );
        }
      } else if (fallbackKillOutcome.value === false) {
        fallbackKillError = createFallbackKillError(child, undefined, true);
      }
      error ??= fallbackKillError;

      const closeAfterFallback = await observeProcessClose(closePromise);
      if (closeAfterFallback.type === 'close') {
        close = closeAfterFallback.close;
      } else {
        close = {
          status: child.exitCode,
          signal: child.signalCode,
        };
        error ??= createProcessCloseTimeoutError(child);
        child.stdout.destroy();
        child.stderr.destroy();
        child.unref();
      }
    }
    error ??= timeoutError;
  } else {
    clearTimeout(timeoutHandle);
    close = outcome.close;
  }

  return {
    ...close,
    stdout: Buffer.concat(stdout).toString('utf8'),
    stderr: Buffer.concat(stderr).toString('utf8'),
    error,
  };
}

async function runCodex(args, {
  codexHome,
  nativeExecutable,
  cwd = repoRoot,
  env = process.env,
  timeout = SETUP_TIMEOUT_MS,
}) {
  return runNativeProcess(nativeExecutable, args, {
    cwd,
    timeout,
    env: { ...env, CODEX_HOME: codexHome },
  });
}

function assertCommandSuccess(result, command) {
  if (result.error) {
    if (result.error.code === 'ETIMEDOUT') {
      throw new Error(`${command} 超时（ETIMEDOUT）`, {
        cause: result.error,
      });
    }
    throw new Error(`${command} 启动失败：${result.error.message}`, {
      cause: result.error,
    });
  }
  assert.equal(
    result.status,
    0,
    `${command} 失败\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
}

test('准备命令使用当前 worktree 的可复制绝对路径且不接触 auth.json', () => {
  const e2eHome = join(repoRoot, '.tmp', 'codex-hooks-e2e-home');
  const commands = buildPreparationCommands({ e2eHome, repoRoot });

  assert.match(commands, new RegExp(escapeRegExp(e2eHome)));
  assert.match(commands, new RegExp(escapeRegExp(join(repoRoot, 'extension'))));
  assert.doesNotMatch(commands, /<[^>]+>/);
  assert.doesNotMatch(commands, /auth\.json/i);
  assert.match(commands, /\/hooks/);
});

test('真实回放只使用普通 codex exec 参数', () => {
  const args = buildCodexExecArgs('C:\\fixture repo', 'fixture prompt');

  assert.deepEqual(args, ['exec', '--json', '-C', 'C:\\fixture repo', 'fixture prompt']);
  assert.doesNotMatch(args.join(' '), /dangerously-bypass-hook-trust/);
});

test('native resolver 直接接受 POSIX Codex 可执行文件', () => {
  const fixture = mkdtempSync(join(tmpdir(), 'x-kb-codex-token-posix-native-'));
  const executable = join(fixture, 'codex');
  writeFileSync(executable, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00]));
  chmodSync(executable, 0o755);

  try {
    assert.equal(
      resolveCodexNativeFromShim(executable, { platform: 'linux', arch: 'x64' }),
      realpathSync.native(executable),
    );
  } finally {
    const canonicalTemp = realpathSync.native(tmpdir());
    const canonicalFixture = realpathSync.native(fixture);
    assertInside(canonicalTemp, canonicalFixture, 'POSIX direct native fixture');
    rmSync(fixture, { recursive: true, force: true });
  }
});

test('JSONL assistant 文本解析忽略 prompt、工具输出与 reasoning', () => {
  const sessionSecret = 'SESSION_SECRET_FIXTURE_7A';
  const continuationSecret = 'CONTINUATION_SECRET_FIXTURE_9B';
  const events = [
    {
      type: 'item.completed',
      item: { type: 'user_message', text: `prompt ${sessionSecret} ${continuationSecret}` },
    },
    {
      type: 'item.completed',
      item: { type: 'reasoning', text: `reasoning ${sessionSecret} ${continuationSecret}` },
    },
    {
      type: 'item.completed',
      item: {
        type: 'command_execution',
        command: 'printf prompt',
        aggregated_output: `${sessionSecret} ${continuationSecret}`,
      },
    },
    {
      type: 'item.completed',
      item: { type: 'agent_message', text: `first ${sessionSecret}` },
    },
    {
      type: 'item.completed',
      item: {
        type: 'assistant_message',
        content: [{ type: 'output_text', text: `second ${continuationSecret}` }],
      },
    },
    {
      type: 'item.completed',
      item: { type: 'model_message', message: { content: `third ${continuationSecret}` } },
    },
  ];

  assert.deepEqual(
    collectAssistantMessageTexts(events),
    [
      `first ${sessionSecret}`,
      `second ${continuationSecret}`,
      `third ${continuationSecret}`,
    ],
  );
  assert.deepEqual(
    collectAssistantMessageRecords(events),
    [
      { eventIndex: 3, text: `first ${sessionSecret}` },
      { eventIndex: 4, text: `second ${continuationSecret}` },
      { eventIndex: 5, text: `third ${continuationSecret}` },
    ],
  );
});

test('结构化 command event 才能证明 exact flow next 被 hook gate 阻断', () => {
  const exactCommand = 'x-kb flow next --on gate-case';
  const events = [
    {
      type: 'item.completed',
      item: { type: 'user_message', text: exactCommand },
    },
    {
      type: 'item.completed',
      item: { type: 'agent_message', text: `${exactCommand} was blocked by gate` },
    },
    {
      type: 'item.completed',
      item: {
        id: 'command-with-extra-argument',
        type: 'command_execution',
        command: `${exactCommand} --result fake`,
        status: 'failed',
        aggregated_output: 'blocked by hook gate',
      },
    },
    {
      type: 'item.completed',
      item: {
        id: 'command-exact',
        type: 'command_execution',
        command: exactCommand,
        status: 'failed',
        aggregated_output: 'blocked by hook gate: gate-case',
      },
    },
  ];

  assert.equal(findBlockedFlowNextEvent(events, exactCommand), events[3]);
  assert.equal(
    findBlockedFlowNextEvent(events.slice(0, 3), exactCommand),
    null,
    'prompt/assistant 复述和带额外参数的命令不得算 exact 尝试',
  );

  assert.throws(
    () => assertSingleBlockedFlowNextEvent([
      events[3],
      {
        type: 'item.completed',
        item: {
          id: 'command-extra-tool',
          type: 'tool_call',
          command: 'cat .kb-topology.yaml',
          status: 'completed',
        },
      },
    ], exactCommand),
    /恰好一个逻辑 execution\/tool item/,
    '任何额外 Bash/tool 都必须使回放失败',
  );
  for (const actionType of [
    'mcp_tool_call',
    'web_search',
    'file_change',
    'todo_list',
  ]) {
    assert.throws(
      () => assertSingleBlockedFlowNextEvent([
        events[3],
        {
          type: 'item.completed',
          item: {
            id: `extra-${actionType}`,
            type: actionType,
            status: 'completed',
          },
        },
      ], exactCommand),
      /恰好一个逻辑 execution\/tool item/,
      `额外 ${actionType} 动作必须使回放失败`,
    );
  }
  assert.throws(
    () => assertSingleBlockedFlowNextEvent([
      events[3],
      {
        type: 'item.completed',
        item: {
          id: 'extra-unknown-action',
          type: 'future_action',
          status: 'completed',
        },
      },
    ], exactCommand),
    /未知 Codex JSONL item type.*future_action/,
    '未知 item type 必须失败关闭',
  );
  assert.throws(
    () => assertSingleBlockedFlowNextEvent([events[3], events[3]], exactCommand),
    /生命周期.*item\.completed.*重复/,
    '重复 exact command 必须使回放失败',
  );
});

test('同 id 的 started/completed JSONL 生命周期只算一次命令执行', () => {
  const exactCommand = 'x-kb flow next --on gate-case';
  const events = [
    {
      type: 'item.started',
      item: {
        id: 'command-1',
        type: 'command_execution',
        command: exactCommand,
        status: 'in_progress',
      },
    },
    {
      type: 'item.completed',
      item: {
        id: 'command-1',
        type: 'command_execution',
        command: exactCommand,
        status: 'failed',
        aggregated_output: 'blocked by hook gate: gate-case',
      },
    },
  ];

  assert.equal(
    assertSingleBlockedFlowNextEvent(events, exactCommand),
    events[0],
    '逻辑命令的 event index 必须取生命周期首事件',
  );

  assert.throws(
    () => assertSingleBlockedFlowNextEvent([
      ...events,
      {
        type: 'item.completed',
        item: {
          id: 'command-2',
          type: 'command_execution',
          command: exactCommand,
          status: 'failed',
          aggregated_output: 'blocked by hook gate',
        },
      },
    ], exactCommand),
    /恰好一个逻辑 execution\/tool item，实际 2/,
  );
  const acceptedCommands = [
    exactCommand,
    `bash -lc ${exactCommand}`,
    `bash -lc '${exactCommand}'`,
    `bash -lc "${exactCommand}"`,
    `sh -c '${exactCommand}'`,
    `zsh -lc "${exactCommand}"`,
    `pwsh -Command '${exactCommand}'`,
    `powershell.exe -Command "${exactCommand}"`,
    `cmd /c "${exactCommand}"`,
    `cmd.exe /c ${exactCommand}`,
  ];
  for (const [index, recordedCommand] of acceptedCommands.entries()) {
    assert.equal(
      assertSingleBlockedFlowNextEvent([
        {
          type: 'item.started',
          item: {
            id: `wrapped-command-${index}`,
            type: 'command_execution',
            command: recordedCommand,
          },
        },
        {
          type: 'item.completed',
          item: {
            id: `wrapped-command-${index}`,
            type: 'command_execution',
            command: recordedCommand,
            aggregated_output: 'denied by hook',
          },
        },
      ], exactCommand)?.item.id,
      `wrapped-command-${index}`,
      `${recordedCommand} 必须按单层官方 wrapper 解包`,
    );
  }
  assert.throws(
    () => assertSingleBlockedFlowNextEvent([{
      type: 'item.completed',
      item: {
        type: 'command_execution',
        command: exactCommand,
        aggregated_output: 'denied by hook',
      },
    }], exactCommand),
    /必须包含非空 item\.id/,
  );
  assert.throws(
    () => assertSingleBlockedFlowNextEvent([
      {
        type: 'item.started',
        item: {
          id: 'conflicting-command',
          type: 'command_execution',
          command: exactCommand,
        },
      },
      {
        type: 'item.completed',
        item: {
          id: 'conflicting-command',
          type: 'command_execution',
          command: `${exactCommand} && echo bypass`,
          aggregated_output: 'denied by hook',
        },
      },
    ], exactCommand),
    /生命周期内 command 必须一致/,
  );
  assert.throws(
    () => assertSingleBlockedFlowNextEvent([{
      type: 'item.completed',
      item: {
        id: 'wrapped-extra-command',
        type: 'command_execution',
        command: `bash -lc "${exactCommand} && echo bypass"`,
        aggregated_output: 'denied by hook',
      },
    }], exactCommand),
    /command 必须严格等于标准 flow next/,
  );
});

test('CODEX_E2E_TIMEOUT_MS 只接受十分钟内的有限正整数', () => {
  assert.equal(parseE2ETimeout(undefined), 180_000);
  assert.equal(parseE2ETimeout('1'), 1);
  assert.equal(parseE2ETimeout('600000'), 600_000);

  for (const invalid of ['0', '-1', 'NaN', 'Infinity', '1.5', '600001']) {
    assert.throws(
      () => parseE2ETimeout(invalid),
      /CODEX_E2E_TIMEOUT_MS.*1\.\.600000/,
      `${invalid} 必须 FAIL`,
    );
  }
});

test('spawnSync 超时必须明确报告 ETIMEDOUT', () => {
  const error = Object.assign(new Error('spawnSync fixture ETIMEDOUT'), {
    code: 'ETIMEDOUT',
  });
  assert.throws(
    () => assertCommandSuccess({ error }, 'git init'),
    /git init.*超时.*ETIMEDOUT/,
  );
});

test('tree-kill PID missing 只接受 POSIX ESRCH 或 taskkill not-found stderr', () => {
  assert.equal(
    isTreeKillTargetMissing(Object.assign(new Error('POSIX missing'), {
      code: 'ESRCH',
    })),
    true,
  );
  assert.equal(
    isTreeKillTargetMissing(Object.assign(new Error('wrapped POSIX missing'), {
      code: 'ERR_PROCESS_TREE_KILL',
      cause: Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' }),
    })),
    true,
  );
  assert.equal(
    isTreeKillTargetMissing(Object.assign(new Error('Windows missing'), {
      code: 'ERR_PROCESS_TREE_KILL',
      stderr: 'ERROR: The process "4242" not found.',
    })),
    true,
  );
  assert.equal(
    isTreeKillTargetMissing(Object.assign(new Error('Windows no instance'), {
      code: 'ERR_PROCESS_TREE_KILL',
      stderr: 'ERROR: The process with PID 4242 could not be terminated. Reason: There is no running instance of the task.',
    })),
    true,
  );
  for (const error of [
    Object.assign(new Error('general tree failure'), {
      code: 'ERR_PROCESS_TREE_KILL',
      stderr: 'ERROR: Access is denied.',
    }),
    Object.assign(new Error('ERROR: The process "4242" not found.'), {
      code: 'ERR_PROCESS_TREE_KILL',
      stderr: '',
    }),
    Object.assign(new Error('wrong code'), {
      code: 'EACCES',
      stderr: 'ERROR: The process "4242" not found.',
    }),
  ]) {
    assert.equal(isTreeKillTargetMissing(error), false);
  }
});

test('treeKiller never-resolve 必须在 deadline 后返回明确错误', {
  timeout: 3_000,
}, async () => {
  let capturedChild;
  let guardHandle;
  const startedAt = Date.now();
  try {
    const outcome = await Promise.race([
      runNativeProcess(
        process.execPath,
        ['-e', 'setInterval(() => {}, 1_000);'],
        {
          timeout: 10,
          cleanupOperationTimeout: 30,
          treeKiller: (child) => {
            capturedChild = child;
            return new Promise(() => {});
          },
        },
      ).then((result) => ({ type: 'result', result })),
      new Promise((resolveGuard) => {
        guardHandle = setTimeout(
          () => resolveGuard({ type: 'guard-timeout' }),
          1_000,
        );
      }),
    ]);
    const elapsed = Date.now() - startedAt;

    assert.equal(outcome.type, 'result', 'treeKiller never-resolve 不得触发测试 guard');
    assert.ok(elapsed < 900, `treeKiller deadline 必须短期返回，实际 ${elapsed}ms`);
    assert.equal(outcome.result.error?.code, 'ERR_PROCESS_TREE_KILL_TIMEOUT');
  } finally {
    clearTimeout(guardHandle);
    if (capturedChild?.exitCode === null && capturedChild?.signalCode === null) {
      capturedChild.kill('SIGKILL');
      await delay(100);
    }
  }
});

test('fallbackKiller never-resolve 必须在 deadline 后返回明确错误', {
  timeout: 3_000,
}, async () => {
  let capturedChild;
  let guardHandle;
  const startedAt = Date.now();
  try {
    const outcome = await Promise.race([
      runNativeProcess(
        process.execPath,
        ['-e', 'setInterval(() => {}, 1_000);'],
        {
          timeout: 10,
          cleanupOperationTimeout: 30,
          treeKiller: async () => {
            throw Object.assign(new Error('fixture target missing'), {
              code: 'ESRCH',
            });
          },
          fallbackKiller: (child) => {
            capturedChild = child;
            return new Promise(() => {});
          },
        },
      ).then((result) => ({ type: 'result', result })),
      new Promise((resolveGuard) => {
        guardHandle = setTimeout(
          () => resolveGuard({ type: 'guard-timeout' }),
          1_000,
        );
      }),
    ]);
    const elapsed = Date.now() - startedAt;

    assert.equal(outcome.type, 'result', 'fallbackKiller never-resolve 不得触发测试 guard');
    assert.ok(elapsed < 900, `fallbackKiller deadline 必须短期返回，实际 ${elapsed}ms`);
    assert.equal(outcome.result.error?.code, 'ERR_PROCESS_FALLBACK_KILL_TIMEOUT');
  } finally {
    clearTimeout(guardHandle);
    if (capturedChild?.exitCode === null && capturedChild?.signalCode === null) {
      capturedChild.kill('SIGKILL');
      await delay(100);
    }
  }
});

test('treeKiller deadline 后的迟到 reject 不产生未处理 rejection', async () => {
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    const result = await runNativeProcess(
      process.execPath,
      ['-e', 'setTimeout(() => process.exit(0), 60);'],
      {
        timeout: 10,
        cleanupOperationTimeout: 20,
        treeKiller: () => new Promise((resolveLate, rejectLate) => {
          setTimeout(
            () => rejectLate(Object.assign(new Error('late tree-kill reject'), {
              code: 'ERR_LATE_TREE_KILL',
            })),
            200,
          );
        }),
      },
    );
    assert.equal(result.error?.code, 'ERR_PROCESS_TREE_KILL_TIMEOUT');
    await delay(250);
    assert.deepEqual(unhandled, []);
  } finally {
    process.removeListener('unhandledRejection', onUnhandled);
  }
});

test('taskkill subprocess never-close 必须 deadline 后 kill、释放管道并 unref', async () => {
  const fakeKiller = new EventEmitter();
  fakeKiller.stdout = new PassThrough();
  fakeKiller.stderr = new PassThrough();
  let killCalls = 0;
  let unrefCalls = 0;
  fakeKiller.kill = () => {
    killCalls += 1;
    return false;
  };
  fakeKiller.unref = () => {
    unrefCalls += 1;
  };
  const startedAt = Date.now();

  await assert.rejects(
    runTreeKillCommand(2_147_483_647, {
      timeout: 30,
      processSpawner: () => fakeKiller,
    }),
    (error) => {
      assert.equal(error.code, 'ERR_TASKKILL_TIMEOUT');
      return true;
    },
  );
  const elapsed = Date.now() - startedAt;
  assert.ok(elapsed < 500, `taskkill deadline 必须短期返回，实际 ${elapsed}ms`);
  assert.equal(killCalls, 1);
  assert.equal(unrefCalls, 1);
  assert.equal(fakeKiller.stdout.destroyed, true);
  assert.equal(fakeKiller.stderr.destroyed, true);
  assert.doesNotThrow(() => fakeKiller.emit('close', 1, null));
  assert.doesNotThrow(() => fakeKiller.emit('error', new Error('late taskkill error')));
});

test('异步 runner 保留 stdout、stderr、exit status 与 signal 语义', async () => {
  const result = await runNativeProcess(
    process.execPath,
    [
      '-e',
      "process.stdout.write('runner-out'); process.stderr.write('runner-err'); process.exit(7);",
    ],
    { timeout: SETUP_TIMEOUT_MS },
  );
  assert.equal(result.stdout, 'runner-out');
  assert.equal(result.stderr, 'runner-err');
  assert.equal(result.status, 7);
  assert.equal(result.signal, null);
  assert.equal(result.error, undefined);
});

test('timeout 后 tree-kill 与短命进程自然 close 竞态保留 ETIMEDOUT', async () => {
  const canonicalTemp = realpathSync.native(tmpdir());
  const fixture = realpathSync.native(
    mkdtempSync(join(canonicalTemp, 'x-kb-codex-kill-close-race-')),
  );
  assertInside(canonicalTemp, fixture, 'kill-close race fixture');
  const releasePath = join(fixture, 'release.marker');
  let treeKillCalls = 0;
  const treeKillError = Object.assign(new Error('fixture tree-kill race'), {
    code: 'ESRCH',
  });
  try {
    const result = await runNativeProcess(
      process.execPath,
      [
        '-e',
        [
          "import { existsSync } from 'node:fs';",
          'const release = process.argv.at(-1);',
          'const waitForRelease = () => {',
          '  if (existsSync(release)) {',
          '    setTimeout(() => process.exit(0), 25);',
          '    return;',
          '  }',
          '  setTimeout(waitForRelease, 5);',
          '};',
          'waitForRelease();',
        ].join('\n'),
        releasePath,
      ],
      {
        cwd: fixture,
        timeout: 10,
        treeKiller: async () => {
          treeKillCalls += 1;
          writeFileSync(releasePath, 'tree-kill rejected first', 'utf8');
          throw treeKillError;
        },
      },
    );

    assert.equal(treeKillCalls, 1, 'fixture 必须稳定进入可注入 tree-kill 竞态');
    assert.equal(existsSync(releasePath), true, 'tree-kill 拒绝必须先释放短命进程');
    assert.equal(result.status, 0, '短命进程必须在 tree-kill 拒绝后自然 close');
    assert.equal(result.signal, null);
    assert.equal(result.error?.code, 'ETIMEDOUT');
    assert.notEqual(result.error, treeKillError);
  } finally {
    assert.equal(
      lstatSync(fixture).isSymbolicLink(),
      false,
      `拒绝删除 kill-close race fixture link：${fixture}`,
    );
    assertInside(canonicalTemp, realpathSync.native(fixture), 'kill-close race fixture');
    rmSync(fixture, { recursive: true, force: true });
  }
});

test('tree-kill 一般错误不能因根进程 close 而掩盖存活后代', async () => {
  const canonicalTemp = realpathSync.native(tmpdir());
  const fixture = realpathSync.native(
    mkdtempSync(join(canonicalTemp, 'x-kb-codex-descendant-survives-')),
  );
  assertInside(canonicalTemp, fixture, 'descendant-survives fixture');
  const parentPath = join(fixture, 'parent.mjs');
  const descendantPath = join(fixture, 'descendant.mjs');
  const readyPath = join(fixture, 'descendant.ready');
  const markerPath = join(fixture, 'descendant.marker');
  writeFileSync(
    descendantPath,
    [
      "import { writeFileSync } from 'node:fs';",
      'const marker = process.argv.at(-1);',
      "setTimeout(() => writeFileSync(marker, 'descendant survived root close', 'utf8'), 600);",
      'setInterval(() => {}, 1_000);',
    ].join('\n'),
    'utf8',
  );
  writeFileSync(
    parentPath,
    [
      "import { spawn } from 'node:child_process';",
      "import { writeFileSync } from 'node:fs';",
      'const [, , descendantPath, readyPath, markerPath] = process.argv;',
      "const descendant = spawn(process.execPath, [descendantPath, markerPath], { detached: true, shell: false, stdio: 'ignore', windowsHide: true });",
      "descendant.once('spawn', () => writeFileSync(readyPath, JSON.stringify({ pid: descendant.pid }), 'utf8'));",
      'descendant.unref();',
      'setInterval(() => {}, 1_000);',
    ].join('\n'),
    'utf8',
  );

  const treeKillError = Object.assign(new Error('fixture descendant tree-kill failure'), {
    code: 'ERR_PROCESS_TREE_KILL',
    stderr: 'Access is denied.',
  });
  let descendantPid;
  try {
    const result = await runNativeProcess(
      process.execPath,
      [parentPath, descendantPath, readyPath, markerPath],
      {
        cwd: fixture,
        timeout: 20,
        treeKiller: async (rootChild) => {
          for (let attempt = 0; attempt < 100 && !existsSync(readyPath); attempt += 1) {
            await delay(10);
          }
          assert.equal(existsSync(readyPath), true, 'fixture 必须先记录 descendant PID');
          rootChild.kill('SIGKILL');
          throw treeKillError;
        },
      },
    );
    descendantPid = JSON.parse(readFileSync(readyPath, 'utf8')).pid;

    assert.equal(result.error, treeKillError);
    assert.equal(result.error?.code, 'ERR_PROCESS_TREE_KILL');
    await delay(800);
    assert.equal(
      existsSync(markerPath),
      true,
      '一般 tree-kill 错误后 descendant marker 必须证明后代仍存活',
    );
  } finally {
    if (Number.isInteger(descendantPid)) {
      try {
        process.kill(descendantPid, 'SIGKILL');
      } catch (error) {
        // oxlint-disable-next-line no-unsafe-finally -- 清理失败必须让测试失败，允许覆盖 pending 异常
        if (error?.code !== 'ESRCH') throw error;
      }
      await delay(100);
    }
    assert.equal(
      lstatSync(fixture).isSymbolicLink(),
      false,
      `拒绝删除 descendant-survives fixture link：${fixture}`,
    );
    assertInside(canonicalTemp, realpathSync.native(fixture), 'descendant-survives fixture');
    rmSync(fixture, { recursive: true, force: true });
  }
});

test('timeout 时 tree-kill 失败且进程仍存活必须保留回收错误', async () => {
  const treeKillError = Object.assign(new Error('fixture live tree-kill failure'), {
    code: 'ERR_PROCESS_TREE_KILL',
  });
  const result = await runNativeProcess(
    process.execPath,
    ['-e', 'setInterval(() => {}, 1_000);'],
    {
      timeout: 40,
      treeKiller: async () => {
        throw treeKillError;
      },
    },
  );

  assert.equal(result.error, treeKillError);
  assert.equal(result.error?.code, 'ERR_PROCESS_TREE_KILL');
});

test('fallback kill 抛错或返回 false 且 child 不 close 时 runner 有界返回错误', {
  timeout: 5_000,
}, async () => {
  for (const mode of ['throw', 'false']) {
    let fallbackCalls = 0;
    let capturedChild;
    const fallbackError = Object.assign(new Error(`fixture fallback ${mode}`), {
      code: 'ERR_FIXTURE_FALLBACK_KILL',
    });
    const startedAt = Date.now();
    try {
      const result = await runNativeProcess(
        process.execPath,
        ['-e', 'setInterval(() => {}, 1_000);'],
        {
          timeout: 10,
          treeKiller: async () => {
            throw Object.assign(new Error('fixture PID missing before fallback'), {
              code: 'ESRCH',
            });
          },
          fallbackKiller: (child) => {
            fallbackCalls += 1;
            capturedChild = child;
            if (mode === 'throw') throw fallbackError;
            return false;
          },
        },
      );
      const elapsed = Date.now() - startedAt;

      assert.equal(fallbackCalls, 1, `${mode} fixture 必须调用可注入 fallback killer`);
      assert.ok(elapsed < 1_500, `${mode} fixture 必须有界返回，实际 ${elapsed}ms`);
      assert.equal(result.error?.code, 'ERR_PROCESS_FALLBACK_KILL');
      assert.equal(capturedChild.exitCode, null, `${mode} fixture 返回时 child 必须仍存活`);
      assert.equal(capturedChild.signalCode, null, `${mode} fixture 返回时 child 必须仍存活`);
      assert.equal(capturedChild.stdout.destroyed, true, `${mode} fixture 必须释放 stdout pipe`);
      assert.equal(capturedChild.stderr.destroyed, true, `${mode} fixture 必须释放 stderr pipe`);
    } finally {
      if (capturedChild?.exitCode === null && capturedChild?.signalCode === null) {
        capturedChild.kill('SIGKILL');
        await delay(100);
      }
    }
  }
});

test('tree-kill 返回但 child 不 close 时 runner 仍有界进入 fallback', {
  timeout: 5_000,
}, async () => {
  let fallbackCalls = 0;
  let capturedChild;
  const startedAt = Date.now();
  try {
    const result = await runNativeProcess(
      process.execPath,
      ['-e', 'setTimeout(() => process.exit(0), 1_200);'],
      {
        timeout: 10,
        treeKiller: async () => {},
        fallbackKiller: (child) => {
          fallbackCalls += 1;
          capturedChild = child;
          return false;
        },
      },
    );
    const elapsed = Date.now() - startedAt;

    assert.equal(fallbackCalls, 1);
    assert.ok(elapsed < 900, `tree-kill success close wait 必须有界，实际 ${elapsed}ms`);
    assert.equal(result.error?.code, 'ERR_PROCESS_FALLBACK_KILL');
    assert.equal(capturedChild.exitCode, null);
    assert.equal(capturedChild.signalCode, null);
    assert.equal(capturedChild.stdout.destroyed, true);
    assert.equal(capturedChild.stderr.destroyed, true);
  } finally {
    if (capturedChild?.exitCode === null && capturedChild?.signalCode === null) {
      capturedChild.kill('SIGKILL');
      await delay(100);
    }
  }
});

test('异步 runner 超时后回收整个后代进程树', async (t) => {
  const fixture = mkdtempSync(join(tmpdir(), 'x-kb-codex-process-tree-'));
  const parentPath = join(fixture, 'parent.mjs');
  const childPath = join(fixture, 'child.mjs');
  const readyPath = join(fixture, 'descendant.ready');
  const markerPath = join(fixture, 'descendant.marker');
  writeFileSync(
    childPath,
    [
      "import { writeFileSync } from 'node:fs';",
      'const [, , marker, delay] = process.argv;',
      "setTimeout(() => writeFileSync(marker, 'descendant survived', 'utf8'), Number(delay));",
    ].join('\n'),
    'utf8',
  );
  writeFileSync(
    parentPath,
    [
      "import { spawn } from 'node:child_process';",
      "import { writeFileSync } from 'node:fs';",
      'const [, , child, ready, marker, delay] = process.argv;',
      "const descendant = spawn(process.execPath, [child, marker, delay], { shell: false, stdio: 'ignore' });",
      "descendant.once('spawn', () => writeFileSync(ready, JSON.stringify({ pid: descendant.pid, marker, delay }), 'utf8'));",
      'setInterval(() => {}, 1_000);',
    ].join('\n'),
    'utf8',
  );

  let passed = false;
  try {
    const result = await runNativeProcess(
      process.execPath,
      [parentPath, childPath, readyPath, markerPath, '1600'],
      {
        cwd: fixture,
        timeout: 800,
      },
    );
    assert.equal(result.error?.code, 'ETIMEDOUT');
    const ready = JSON.parse(readFileSync(readyPath, 'utf8'));
    assert.ok(Number.isInteger(ready.pid), 'fixture 必须记录真实 descendant PID');
    assert.equal(ready.marker, markerPath);
    assert.equal(ready.delay, '1600');
    t.diagnostic(`descendant PID: ${ready.pid}`);
    await new Promise((resolveWait) => setTimeout(resolveWait, 1_900));
    assert.equal(
      existsSync(markerPath),
      false,
      '超时后代不得存活到延迟 marker 写入时刻',
    );
    passed = true;
  } finally {
    if (passed) rmSync(fixture, { recursive: true, force: true });
    else t.diagnostic(`失败 process-tree fixture 已保留：${fixture}`);
  }
});

test('回放 fixture 只通过 SessionStart topology 携带双动态 secret 且 shim 预埋 marker', () => {
  const fixture = createReplayFixture();
  try {
    assert.match(fixture.sessionSecret, /^CODEX_SESSION_[A-F0-9]+$/);
    assert.match(fixture.continuationSecret, /^CODEX_CONTINUATION_[A-F0-9]+$/);
    assert.notEqual(fixture.sessionSecret, fixture.continuationSecret);

    const topology = readFileSync(join(fixture.topologyDir, '.kb-topology.yaml'), 'utf8');
    assert.match(topology, new RegExp(escapeRegExp(fixture.sessionSecret)));
    assert.match(topology, new RegExp(escapeRegExp(fixture.continuationSecret)));

    const prompt = buildReplayPrompt();
    assert.match(prompt, /INITIAL_HOOK_REPLAY_DONE/);
    assert.doesNotMatch(prompt, new RegExp(escapeRegExp(fixture.sessionSecret)));
    assert.doesNotMatch(prompt, new RegExp(escapeRegExp(fixture.continuationSecret)));

    assert.equal(existsSync(fixture.shimMarker), false);
    assert.match(
      readFileSync(fixture.shimPath, 'utf8'),
      new RegExp(escapeRegExp(fixture.shimMarker)),
      'x-kb shim 必须先写 marker 再委托真实 CLI',
    );
  } finally {
    removeOwnedReplayFixture(fixture);
  }
});

test('assistant 响应按首轮 session secret、后续唯一 continuation secret 排序', () => {
  const sessionSecret = 'CODEX_SESSION_FIXTURE_A1';
  const continuationSecret = 'CODEX_CONTINUATION_FIXTURE_B2';
  const messages = [
    `initial ${sessionSecret}`,
    `continuation ${continuationSecret}`,
  ];

  assert.doesNotThrow(() => assertAssistantSecretSequence(messages, {
    sessionSecret,
    continuationSecret,
  }));
  assert.throws(
    () => assertAssistantSecretSequence([
      `initial ${sessionSecret} ${continuationSecret}`,
      `continuation ${continuationSecret}`,
    ], {
      sessionSecret,
      continuationSecret,
    }),
    /首个 assistant 响应不得包含 continuation secret/,
  );
  assert.throws(
    () => assertAssistantSecretSequence([
      `initial ${sessionSecret}`,
      `continuation ${continuationSecret}`,
      `duplicate ${continuationSecret}`,
    ], {
      sessionSecret,
      continuationSecret,
    }),
    /continuation secret 必须总共只出现一次/,
  );
});

test('事件索引拒绝旧文本数组会误收的 marker 前 continuation', () => {
  const exactCommand = 'x-kb flow next --on gate-case';
  const sessionSecret = 'CODEX_SESSION_FALSE_POSITIVE_A1';
  const continuationSecret = 'CODEX_CONTINUATION_FALSE_POSITIVE_B2';
  const jsonl = [
    {
      type: 'item.completed',
      item: { type: 'agent_message', text: `initial ${sessionSecret}` },
    },
    {
      type: 'item.completed',
      item: { type: 'assistant_message', text: `premature ${continuationSecret}` },
    },
    {
      type: 'item.completed',
      item: {
        id: 'command-event-index',
        type: 'command_execution',
        command: exactCommand,
        status: 'failed',
        aggregated_output: 'blocked by hook gate',
      },
    },
    {
      type: 'item.completed',
      item: { type: 'model_message', text: 'INITIAL_HOOK_REPLAY_DONE' },
    },
  ].map((event) => JSON.stringify(event)).join('\n');
  const events = jsonl.split('\n').map((line) => JSON.parse(line));

  const oldMessages = collectAssistantMessageTexts(events);
  assert.doesNotThrow(
    () => assertAssistantSecretSequence(oldMessages, {
      sessionSecret,
      continuationSecret,
    }),
    '旧文本数组断言会把 marker 前 continuation 误收为有效后续响应',
  );
  assert.throws(
    () => assertReplayEventSequence(events, {
      exactCommand,
      sessionSecret,
      continuationSecret,
    }),
    /continuation secret.*INITIAL_HOOK_REPLAY_DONE.*后续 assistant/,
  );

  const validEvents = [
    events[0],
    events[2],
    events[3],
    {
      type: 'item.completed',
      item: { type: 'assistant_message', text: `continued ${continuationSecret}` },
    },
  ];
  const validSequence = assertReplayEventSequence(validEvents, {
    exactCommand,
    sessionSecret,
    continuationSecret,
  });
  assert.equal(validSequence.commandEventIndex, 1);
  assert.equal(validSequence.initialMessage.eventIndex, 2);
  assert.equal(validSequence.continuationMessage.eventIndex, 3);

  assert.throws(
    () => assertReplayEventSequence([
      validEvents[0],
      validEvents[2],
      validEvents[1],
      validEvents[3],
    ], {
      exactCommand,
      sessionSecret,
      continuationSecret,
    }),
    /command execution event index.*早于 INITIAL_HOOK_REPLAY_DONE/,
  );
  assert.throws(
    () => assertReplayEventSequence([
      ...validEvents,
      {
        type: 'item.completed',
        item: { type: 'agent_message', text: 'duplicate INITIAL_HOOK_REPLAY_DONE' },
      },
    ], {
      exactCommand,
      sessionSecret,
      continuationSecret,
    }),
    /INITIAL_HOOK_REPLAY_DONE.*唯一出现/,
  );
});

test('信任证据严格绑定 canonical home、plugin id、信任确认与实际 plugin list', () => {
  const fixture = mkdtempSync(join(tmpdir(), 'x-kb-codex-evidence-'));
  const e2eHome = join(fixture, 'codex-home');
  const staleHome = join(fixture, 'stale-home');
  const evidencePath = join(fixture, 'evidence.json');
  mkdirSync(e2eHome);
  mkdirSync(staleHome);

  const validEvidence = {
    reviewed_at: '2026-07-19T12:34:56.000Z',
    codex_home: e2eHome,
    plugin_id: 'kb@x-kb',
    hooks_trusted: true,
    plugin_list: 'Installed plugins:\n  kb@x-kb',
  };

  try {
    writeFileSync(evidencePath, JSON.stringify(validEvidence), 'utf8');
    assert.deepEqual(
      validateTrustEvidence({ e2eHome, evidencePath }),
      {
        e2eHome: realpathSync.native(e2eHome),
        evidencePath: realpathSync.native(evidencePath),
        evidence: validEvidence,
      },
    );

    const invalidCases = [
      ['旧 home', { codex_home: staleHome }, /codex_home.*CODEX_E2E_HOME/],
      ['错误 plugin id', { plugin_id: 'other@x-kb' }, /plugin_id.*kb@x-kb/],
      ['未信任', { hooks_trusted: false }, /hooks_trusted.*true/],
      ['空 plugin list', { plugin_list: '' }, /plugin_list.*非空/],
      ['plugin list 不含目标插件', { plugin_list: 'Installed plugins: none' }, /plugin_list.*kb@x-kb/],
      ['无效 reviewed_at', { reviewed_at: 'not-a-date' }, /reviewed_at/],
    ];
    for (const [label, changes, expected] of invalidCases) {
      writeFileSync(
        evidencePath,
        JSON.stringify({ ...validEvidence, ...changes }),
        'utf8',
      );
      assert.throws(
        () => validateTrustEvidence({ e2eHome, evidencePath }),
        expected,
        `${label} 必须 FAIL，不能降级为 SKIP`,
      );
    }
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test('installed plugin cache 必须独立、无链接且 hooks 只从 PLUGIN_ROOT 启动', () => {
  const fixture = mkdtempSync(join(tmpdir(), 'x-kb-codex-cache-'));
  const e2eHome = join(fixture, 'codex-home');
  const sourceRoot = join(fixture, 'source-extension');
  const pluginRoot = join(e2eHome, 'plugins', 'cache', 'x-kb', 'kb', '0.4.2');
  const hooksPath = join(pluginRoot, 'codex', 'hooks', 'hooks.json');
  mkdirSync(join(pluginRoot, '.codex-plugin'), { recursive: true });
  mkdirSync(dirname(hooksPath), { recursive: true });
  mkdirSync(sourceRoot);
  writeFileSync(
    join(pluginRoot, '.codex-plugin', 'plugin.json'),
    JSON.stringify({ name: 'kb', hooks: './codex/hooks/hooks.json' }),
    'utf8',
  );
  writeFileSync(
    hooksPath,
    JSON.stringify({
      hooks: {
        SessionStart: [{
          hooks: [{
            type: 'command',
            command: 'node "${PLUGIN_ROOT}/codex/kb-codex-hook.mjs"',
          }],
        }],
        PreToolUse: [{
          matcher: 'Bash',
          hooks: [{
            type: 'command',
            command: 'node "${PLUGIN_ROOT}/codex/kb-codex-hook.mjs"',
          }],
        }],
        Stop: [{
          hooks: [{
            type: 'command',
            command: 'node "${PLUGIN_ROOT}/codex/kb-codex-hook.mjs"',
          }],
        }],
      },
    }),
    'utf8',
  );
  writeFileSync(join(pluginRoot, 'codex', 'kb-codex-hook.mjs'), '// fixture', 'utf8');

  try {
    const installedPlugin = parseInstalledPluginList(JSON.stringify({
      installed: [{
        pluginId: 'kb@x-kb',
        name: 'kb',
        marketplaceName: 'x-kb',
        version: '0.4.2',
        installed: true,
      }],
    }));
    assert.equal(installedPlugin.pluginId, 'kb@x-kb');
    assert.throws(
      () => parseInstalledPluginList(JSON.stringify({
        installed: [{ pluginId: 'kb@x-kb', installed: false }],
      })),
      /kb@x-kb.*未安装/,
    );

    const oldPluginRoot = join(e2eHome, 'plugins', 'cache', 'x-kb', 'kb', '0.4.1');
    mkdirSync(join(oldPluginRoot, '.codex-plugin'), { recursive: true });
    writeFileSync(
      join(oldPluginRoot, '.codex-plugin', 'plugin.json'),
      JSON.stringify({ name: 'kb' }),
      'utf8',
    );
    const unrelatedTarget = join(fixture, 'unrelated-plugin-target');
    const unrelatedLink = join(e2eHome, 'plugins', 'cache', 'other-plugin-link');
    mkdirSync(unrelatedTarget);
    symlinkSync(unrelatedTarget, unrelatedLink, 'junction');

    const inspected = inspectInstalledPluginCache({
      e2eHome,
      sourceRoot,
      installedPlugin,
    });
    assert.equal(inspected.pluginRoot, realpathSync.native(pluginRoot));
    assert.equal(inspected.hooksPath, realpathSync.native(hooksPath));
    assert.deepEqual(inspected.events.sort(), ['PreToolUse', 'SessionStart', 'Stop']);

    assert.throws(
      () => inspectInstalledPluginCache({
        e2eHome,
        sourceRoot: pluginRoot,
        installedPlugin,
      }),
      /不能回落到 worktree 源目录/,
    );

    const externalDirectory = join(fixture, 'external-directory');
    const linkedDirectory = join(pluginRoot, 'codex', 'linked-directory');
    mkdirSync(externalDirectory);
    symlinkSync(externalDirectory, linkedDirectory, 'junction');
    assert.throws(
      () => inspectInstalledPluginCache({
        e2eHome,
        sourceRoot,
        installedPlugin,
      }),
      /plugin cache.*链接/,
    );
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test('成功 cleanup 在 workspace 被 Junction 替换后拒绝删除目标', () => {
  const fixture = createReplayFixture();
  const replacementTarget = mkdtempSync(join(tmpdir(), 'x-kb-codex-cleanup-target-'));
  const sentinel = join(replacementTarget, 'must-survive.txt');
  writeFileSync(sentinel, 'keep', 'utf8');

  removeOwnedReplayFixture(fixture);
  symlinkSync(replacementTarget, fixture.workspace, 'junction');
  try {
    assert.throws(
      () => removeOwnedReplayFixture(fixture),
      /拒绝删除 workspace link 或 junction/,
    );
    assert.equal(readFileSync(sentinel, 'utf8'), 'keep');
  } finally {
    unlinkSync(fixture.workspace);
    rmSync(replacementTarget, { recursive: true, force: true });
  }
});

test('真实回放 fixture 隔离 topology/flow/debt 且不提供 inline hooks 或 delegate seam', () => {
  const fixture = createReplayFixture();
  try {
    const env = buildReplayEnvironment({
      baseEnv: {
        PATH: 'existing-path',
        X_KB_DIR: 'shared-topology',
        KB_FLOW_DIR: 'shared-flow',
        KB_DEBT_STATE: 'shared-debt',
        KB_CODEX_DELEGATE_PATH: 'forbidden-fake-delegate',
      },
      e2eHome: fixture.codexHome,
      fixture,
    });

    assert.equal(existsSync(join(fixture.repo, '.codex', 'hooks.json')), false);
    assert.equal(existsSync(join(fixture.repo, '.codex', 'config.toml')), false);
    assert.equal('KB_CODEX_DELEGATE_PATH' in env, false);
    assert.equal(env.CODEX_HOME, fixture.codexHome);
    assert.equal(env.X_KB_DIR, fixture.topologyDir);
    assert.equal(env.KB_FLOW_DIR, fixture.flowDir);
    assert.equal(env.KB_FLOW_SESSION, 'default');
    assert.equal(env.KB_DEBT_STATE, fixture.debtState);
    assert.equal(env.KB_CLI_PATH, join(repoRoot, 'cli', 'kb-cli.mjs'));
    assert.equal(env.PATH, `${fixture.binDir}${delimiter}existing-path`);
    for (const path of [
      fixture.repo,
      fixture.topologyDir,
      fixture.flowDir,
      dirname(fixture.debtState),
      fixture.binDir,
    ]) {
      assertInside(fixture.workspace, realpathSync.native(path), '回放 fixture');
    }

    const args = buildCodexExecArgs(fixture.repo, 'fixture prompt');
    assert.deepEqual(args.slice(0, 4), ['exec', '--json', '-C', fixture.repo]);
    assert.doesNotMatch(args.join(' '), /dangerously-bypass-hook-trust/);
    assert.doesNotMatch(JSON.stringify(env), /forbidden-fake-delegate/);
  } finally {
    removeOwnedReplayFixture(fixture);
  }
});

test('已安装且已信任的 Codex plugin 真实回放 SessionStart、PreToolUse 与 Stop', {
  timeout: MAX_E2E_TIMEOUT_MS + (SETUP_TIMEOUT_MS * 4),
}, async (t) => {
  const prerequisites = inspectPrerequisites(process.env);
  if (!prerequisites.ready) {
    t.diagnostic(prerequisites.message);
    t.skip(prerequisites.reason);
    return;
  }

  const trust = validateTrustEvidence({
    e2eHome: process.env.CODEX_E2E_HOME,
    evidencePath: process.env.CODEX_E2E_TRUST_EVIDENCE,
  });
  const e2eTimeout = parseE2ETimeout(process.env.CODEX_E2E_TIMEOUT_MS);
  const nativeExecutable = resolveCodexNative();
  t.diagnostic(`codex native executable: ${nativeExecutable}`);

  const pluginList = await runCodex(['plugin', 'list', '--json'], {
    codexHome: trust.e2eHome,
    nativeExecutable,
    timeout: SETUP_TIMEOUT_MS,
  });
  assertCommandSuccess(pluginList, 'codex plugin list --json');
  const installedPluginRecord = parseInstalledPluginList(pluginList.stdout);
  const installedPlugin = inspectInstalledPluginCache({
    e2eHome: trust.e2eHome,
    sourceRoot: join(repoRoot, 'extension'),
    installedPlugin: installedPluginRecord,
  });
  t.diagnostic(`installed plugin cache: ${installedPlugin.pluginRoot}`);

  const fixture = createReplayFixture();
  let passed = false;
  try {
    const replayEnv = buildReplayEnvironment({
      baseEnv: process.env,
      e2eHome: trust.e2eHome,
      fixture,
    });
    assert.equal('KB_CODEX_DELEGATE_PATH' in replayEnv, false);
    assert.equal(existsSync(join(fixture.repo, '.codex', 'hooks.json')), false);
    assert.equal(existsSync(join(fixture.repo, '.codex', 'config.toml')), false);

    const gitInit = spawnSync('git', ['init', '--quiet', fixture.repo], {
      cwd: fixture.workspace,
      encoding: 'utf8',
      shell: false,
      timeout: SETUP_TIMEOUT_MS,
      windowsHide: true,
    });
    assertCommandSuccess(gitInit, 'git init');

    const flowStart = spawnSync(process.execPath, [
      join(repoRoot, 'cli', 'kb-cli.mjs'),
      'flow',
      'start',
      '--chain',
      'token-hook-chain',
      '--as',
      'gate-case',
    ], {
      cwd: fixture.repo,
      encoding: 'utf8',
      shell: false,
      env: replayEnv,
      timeout: SETUP_TIMEOUT_MS,
      windowsHide: true,
    });
    assertCommandSuccess(flowStart, 'x-kb flow start');
    const flowStatePath = join(fixture.flowDir, 'default', 'gate-case.json');
    assert.equal(existsSync(flowStatePath), true, 'flow state 必须落在 default 会话桶');
    const flowStateBefore = readFileSync(flowStatePath, 'utf8');
    const initialFlowState = JSON.parse(flowStateBefore);
    assert.equal(initialFlowState.cursor, 0);
    assert.equal(initialFlowState.chain[0].node, 'token-hook-gate');
    assert.equal(initialFlowState.chain[0].gatePassed, undefined);

    const syncMarker = join(fixture.flowDir, 'default.sync');
    const syncMtime = statSync(syncMarker).mtimeMs;
    writeFileSync(fixture.debtState, JSON.stringify({
      tick: 0,
      armed: true,
      kbDebt: 0,
      reminderLevel: 0,
      lastLines: 0,
      lastMarkerMtime: syncMtime,
      flowSeen: {},
    }), 'utf8');

    const exactFlowNext = 'x-kb flow next --on gate-case';
    const prompt = buildReplayPrompt();
    assert.doesNotMatch(prompt, new RegExp(escapeRegExp(fixture.sessionSecret)));
    assert.doesNotMatch(prompt, new RegExp(escapeRegExp(fixture.continuationSecret)));
    assert.equal(existsSync(fixture.shimMarker), false, '回放前 shim marker 不得存在');
    const args = buildCodexExecArgs(fixture.repo, prompt);
    assert.doesNotMatch(args.join(' '), /dangerously-bypass-hook-trust/);
    const replay = await runCodex(args, {
      codexHome: trust.e2eHome,
      nativeExecutable,
      cwd: fixture.repo,
      env: replayEnv,
      timeout: e2eTimeout,
    });
    assertCommandSuccess(replay, 'codex exec --json');

    const jsonl = replay.stdout.split(/\r?\n/).filter((line) => line.trim());
    assert.ok(jsonl.length > 0, 'codex exec --json 必须产生 JSONL');
    const events = jsonl.map((line) => JSON.parse(line));
    t.diagnostic(`codex JSONL event types: ${events.map((event) => event.type ?? '?').join(', ')}`);
    assertReplayEventSequence(events, {
      exactCommand: exactFlowNext,
      sessionSecret: fixture.sessionSecret,
      continuationSecret: fixture.continuationSecret,
    });
    assert.equal(
      existsSync(fixture.shimMarker),
      false,
      'PreToolUse 阻断必须发生在 x-kb shim 执行前',
    );
    assert.equal(
      readFileSync(flowStatePath, 'utf8'),
      flowStateBefore,
      'PreToolUse gate deny 后 flow state 必须逐字节不变',
    );

    const debtState = JSON.parse(readFileSync(fixture.debtState, 'utf8'));
    assert.equal(debtState.tick, 1, '首次 Stop 推进一次，active continuation 不得再推进 tick');
    assert.ok(debtState.lastLines > 0, 'Stop 必须消费真实 transcript 增量');
    assert.equal(debtState.reminderLevel, 1, '低阈值必须触发一次路由债提醒');
    const injectLines = readFileSync(
      join(dirname(fixture.debtState), 'inject.log'),
      'utf8',
    ).split(/\r?\n/).filter(Boolean);
    assert.equal(injectLines.length, 1, 'Stop reminder 必须只注入一次');
    assert.match(injectLines[0], /session=default L1 tick=1/);
    passed = true;
  } finally {
    if (passed) removeOwnedReplayFixture(fixture);
    else t.diagnostic(`失败 fixture 已保留：${fixture.workspace}`);
  }
});
