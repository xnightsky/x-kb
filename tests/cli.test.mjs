#!/usr/bin/env node
/**
 * @file cli.test.mjs — kb-cli validate 确定性测试
 * @module skills-def/kb/tests/cli
 *
 * 用法: node tests/cli.test.mjs  （或 pnpm run test:cli）
 *
 * ★清掉 ambient X_KB_DIR（同 topology.test.mjs，理由见该文件头）：本套多数断言要的是**仓库默认拓扑**
 *   （example/base，含 doc-health-check 等场景），调用环境若指向某个运行时配置目录会假红。
 *   spawnSync 默认继承 process.env，故此处一删即对**子进程 CLI** 一并生效。
 *   刻意验证 env 覆盖的用例（`runCliEnv(..., { X_KB_DIR: dir })`）显式传值，不受影响。
 */

delete process.env.X_KB_DIR;

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
  existsSync,
  mkdirSync,
  realpathSync,
  statSync,
  symlinkSync,
  utimesSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseTopology,
  validateTopologySchema,
  baseTopologyPath,
  getRouterId,
  isKbEnabled,
  getEnabledScenarios,
  resolveTopologyPath,
} from '../cli/lib/kb-topology.mjs';
import {
  validateTopologyExtended,
  MAX_MACHINE_STATES,
  getSpectrumChainIds,
} from '../cli/domain/kb-topology-validate.mjs';
import {
  reconcileTopology,
  loadSkillSubModes,
} from '../cli/kb-check-topology.mjs';
import { resolveChainTemplate, getLinearChains } from '../cli/domain/kb-topology-resolve.mjs';
import { instantiateChainFromTopology, listChainIds } from '../cli/domain/kb-topology-flow.mjs';
import { buildChainsCatalog } from '../cli/commands/kb-topology-chains.mjs';

import { runChainConfigCli, runNodeConfigCli } from '../cli/commands/kb-topology-config.mjs';
import { runToggleCli } from '../cli/commands/kb-topology-toggle.mjs';
import { runScenariosCli, runScenarioCli } from '../cli/commands/kb-topology-scenarios.mjs';
import { runNodeCli } from '../cli/commands/kb-topology-run-node.mjs';
import { runAttentionCli, ATTENTION_STALL_MS } from '../cli/commands/kb-topology-attention.mjs';
import { runFlowCli } from '../cli/domain/kb-flow.mjs';
import { stringify as stringifyYaml } from 'yaml';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const cli = join(kbRoot, 'cli', 'kb-cli.mjs');
const checkTopologyCli = join(kbRoot, 'cli', 'kb-check-topology.mjs');

let pass = 0;
let fail = 0;
/** @param {string} n @returns {void} */
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
/** @param {string} n @param {Error} e @returns {void} */
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

const runCli = (args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf-8' });
const runCliEnv = (args, env) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf-8', env: { ...process.env, ...env } });

// 1. validate CLI 全绿
try {
  const r = runCli(['validate']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  ok('kb-cli validate exit 0');
} catch (e) { bad('validate cli', e); }

// 1b. 未知子命令 → 回正引导（防契约漂移螺旋：猜 query/run/get/step 等都撞这里被拽回 scenario --json）
try {
  const r = runCli(['bogus-verb']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /未知子命令/);
  assert.match(r.stderr, /scenario <id> --json/);
  assert.match(r.stderr, /next_action/);
  ok('未知子命令回正引导 scenario --json + next_action');
} catch (e) { bad('未知子命令回正引导', e); }

// 1c. 默认 help 保持静态，但给出显式插件发现入口
try {
  const r = runCliEnv(['--help'], { PATH: '' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /plugins\s+外部插件工具/);
  assert.match(r.stdout, /x-kb plugins list/);
  assert.doesNotMatch(r.stdout + r.stderr, /__runtime-probe/);
  ok('help 静态提示 plugins list（空 PATH 仍成功）');
} catch (e) { bad('help plugin hint', e); }

// 1d. plugins list 文本/JSON 只扫描显式 PATH，不执行插件
{
  const dir = mkdtempSync(join(tmpdir(), 'kb-plugins-list-'));
  try {
    const filename = process.platform === 'win32' ? 'x-kb-alpha.CMD' : 'x-kb-alpha';
    const plugin = join(dir, filename);
    writeFileSync(plugin, 'this file must never execute\n', 'utf-8');
    if (process.platform !== 'win32') chmodSync(plugin, 0o755);
    const env = process.platform === 'win32'
      ? { PATH: dir, PATHEXT: '.CMD' }
      : { PATH: dir };

    const textResult = runCliEnv(['plugins', 'list'], env);
    assert.equal(textResult.status, 0, textResult.stdout + textResult.stderr);
    assert.match(textResult.stdout, /alpha/);
    assert.match(textResult.stdout, new RegExp(filename.replace('.', '\\.')));

    const jsonResult = runCliEnv(['plugins', 'list', '--json'], env);
    assert.equal(jsonResult.status, 0, jsonResult.stdout + jsonResult.stderr);
    const data = JSON.parse(jsonResult.stdout);
    assert.deepEqual(data.plugins.map((item) => item.name), ['alpha']);
    assert.deepEqual(data.warnings, []);
    ok('plugins list 文本/JSON 显式扫描 PATH 且不执行候选');
  } catch (e) { bad('plugins list output', e); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

// 1e. plugins list 空态成功；未知子命令/参数为用法错误
try {
  const empty = runCliEnv(['plugins', 'list', '--json'], { PATH: '' });
  assert.equal(empty.status, 0, empty.stdout + empty.stderr);
  assert.deepEqual(JSON.parse(empty.stdout), { plugins: [], warnings: [] });
  assert.equal(runCli(['plugins', 'nope']).status, 2);
  assert.equal(runCli(['plugins', 'list', '--bad']).status, 2);
  ok('plugins list 空态与错误码契约');
} catch (e) { bad('plugins list errors', e); }

// 1f. 私有 runtime probe：固定协议、有效/启用、canonical path，且不碰 sync / trace
{
  const testName = '__runtime-probe --json 返回 v1 严格 JSON 且无 sync/trace 副作用';
  const dir = mkdtempSync(join(tmpdir(), 'kb-runtime-probe-'));
  try {
    const configDir = join(dir, 'config');
    const flowDir = join(dir, 'flow');
    const tracePath = join(dir, 'recall-trace.jsonl');
    const markerPath = join(flowDir, 'probe-session.sync');
    mkdirSync(configDir);
    mkdirSync(flowDir);
    const topologyFile = join(configDir, '.kb-topology.yaml');
    writeFileSync(
      topologyFile,
      `extends: ${JSON.stringify(baseTopologyPath)}\nversion: 2\nskills: {}\ncli:\n  flow:\n    machines: []\n  scenarios: []\n  trace:\n    enable: true\n    path: ${JSON.stringify(tracePath)}\n`,
      'utf-8',
    );
    writeFileSync(markerPath, 'existing-sync\n', 'utf-8');
    writeFileSync(tracePath, '{"existing":"trace"}\n', 'utf-8');
    const oldTime = new Date('2020-01-02T03:04:05.000Z');
    utimesSync(markerPath, oldTime, oldTime);
    utimesSync(tracePath, oldTime, oldTime);
    const before = {
      marker: { content: readFileSync(markerPath, 'utf-8'), mtimeMs: statSync(markerPath).mtimeMs },
      trace: { content: readFileSync(tracePath, 'utf-8'), mtimeMs: statSync(tracePath).mtimeMs },
    };

    const r = runCliEnv(['__runtime-probe', '--json'], {
      KB_CLI_PATH: '',
      X_KB_DIR: configDir,
      X_KB_RUNTIME_TOPOLOGY_ONLY: '1',
      KB_FLOW_DIR: flowDir,
      KB_FLOW_SESSION: 'probe-session',
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.stderr, '');
    const data = JSON.parse(r.stdout);
    assert.deepEqual(Object.keys(data), ['protocol', 'ok', 'enabled', 'path', 'errors']);
    assert.equal(data.protocol, 'x-kb-runtime-probe/v1');
    assert.equal(data.ok, true);
    assert.equal(data.enabled, true);
    assert.equal(data.path, realpathSync(topologyFile));
    assert.deepEqual(data.errors, []);
    assert.deepEqual(
      { content: readFileSync(markerPath, 'utf-8'), mtimeMs: statSync(markerPath).mtimeMs },
      before.marker,
    );
    assert.deepEqual(
      { content: readFileSync(tracePath, 'utf-8'), mtimeMs: statSync(tracePath).mtimeMs },
      before.trace,
    );
    ok(testName);
  } catch (e) { bad(testName, e); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

// 1g. 非法 runtime：协议仍可解析，ok/enabled 均 false，退出 1
{
  const testName = '__runtime-probe 非法 topology 返回 ok:false';
  const dir = mkdtempSync(join(tmpdir(), 'kb-runtime-probe-invalid-'));
  try {
    const topologyFile = join(dir, '.kb-topology.yaml');
    writeFileSync(topologyFile, 'version: invalid\n', 'utf-8');
    const r = runCliEnv(['__runtime-probe', '--json'], {
      KB_CLI_PATH: '',
      X_KB_DIR: dir,
      X_KB_RUNTIME_TOPOLOGY_ONLY: '1',
    });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    const data = JSON.parse(r.stdout);
    assert.equal(data.protocol, 'x-kb-runtime-probe/v1');
    assert.equal(data.ok, false);
    assert.equal(data.enabled, false);
    assert.equal(data.path, realpathSync(topologyFile));
    assert.ok(data.errors.length > 0);
    ok(testName);
  } catch (e) { bad(testName, e); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

// 1h. cli.enable:false 只关闭注入，不把有效 topology 误判为 invalid
{
  const testName = '__runtime-probe cli.enable:false 返回 ok:true/enabled:false';
  const dir = mkdtempSync(join(tmpdir(), 'kb-runtime-probe-disabled-'));
  try {
    const topologyFile = join(dir, '.kb-topology.yaml');
    writeFileSync(
      topologyFile,
      `extends: ${JSON.stringify(baseTopologyPath)}\nversion: 2\nskills: {}\ncli:\n  enable: false\n  flow:\n    machines: []\n  scenarios: []\n`,
      'utf-8',
    );
    const r = runCliEnv(['__runtime-probe', '--json'], {
      KB_CLI_PATH: '',
      X_KB_DIR: dir,
      X_KB_RUNTIME_TOPOLOGY_ONLY: '1',
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const data = JSON.parse(r.stdout);
    assert.equal(data.ok, true);
    assert.equal(data.enabled, false);
    assert.equal(data.path, realpathSync(topologyFile));
    assert.deepEqual(data.errors, []);
    ok(testName);
  } catch (e) { bad(testName, e); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

// 1i. runtime-only 缺失时禁止 example 回退；普通 validate 保持既有回退
{
  const testName = 'runtime-only 缺失不回退 example，普通 validate --json 仍回退';
  const dir = mkdtempSync(join(tmpdir(), 'kb-runtime-probe-missing-'));
  try {
    const probeWithoutDelegateEnv = runCliEnv(['__runtime-probe', '--json'], {
      KB_CLI_PATH: '',
      X_KB_DIR: dir,
      X_KB_RUNTIME_TOPOLOGY_ONLY: '',
    });
    assert.equal(probeWithoutDelegateEnv.status, 1, probeWithoutDelegateEnv.stdout + probeWithoutDelegateEnv.stderr);
    const implicitStrictData = JSON.parse(probeWithoutDelegateEnv.stdout);
    assert.equal(implicitStrictData.ok, false);
    assert.equal(implicitStrictData.enabled, false);
    assert.equal(implicitStrictData.path, join(realpathSync(dir), '.kb-topology.yaml'));
    assert.match(implicitStrictData.errors.join('\n'), /拓扑文件不存在/);

    const probe = runCliEnv(['__runtime-probe', '--json'], {
      KB_CLI_PATH: '',
      X_KB_DIR: dir,
      X_KB_RUNTIME_TOPOLOGY_ONLY: '1',
    });
    assert.equal(probe.status, 1, probe.stdout + probe.stderr);
    const probeData = JSON.parse(probe.stdout);
    assert.equal(probeData.ok, false);
    assert.equal(probeData.enabled, false);
    assert.equal(probeData.path, join(realpathSync(dir), '.kb-topology.yaml'));
    assert.match(probeData.errors.join('\n'), /拓扑文件不存在/);

    const validate = runCliEnv(['validate', '--json'], {
      KB_CLI_PATH: '',
      X_KB_DIR: dir,
      X_KB_RUNTIME_TOPOLOGY_ONLY: '',
    });
    assert.equal(validate.status, 0, validate.stdout + validate.stderr);
    const validateData = JSON.parse(validate.stdout);
    assert.equal(validateData.ok, true);
    assert.equal(validateData.path, realpathSync(join(kbRoot, '.kb-topology.example.yaml')));
    ok(testName);
  } catch (e) { bad(testName, e); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

// 1j. 普通 resolver 保留链接侧路径，避免改变相对 extends 的既有解析基准
{
  const testName = 'resolveTopologyPath 普通模式保持链接侧 runtime 路径';
  const dir = mkdtempSync(join(tmpdir(), 'kb-topology-link-'));
  const oldDir = process.env.X_KB_DIR;
  const oldRuntimeOnly = process.env.X_KB_RUNTIME_TOPOLOGY_ONLY;
  try {
    delete process.env.X_KB_DIR;
    delete process.env.X_KB_RUNTIME_TOPOLOGY_ONLY;
    const realRoot = join(dir, 'real-repo');
    const linkedRoot = join(dir, 'linked-repo');
    mkdirSync(join(realRoot, '.git'), { recursive: true });
    writeFileSync(join(realRoot, '.kb-topology.yaml'), 'version: 2\n', 'utf-8');
    symlinkSync(realRoot, linkedRoot, process.platform === 'win32' ? 'junction' : 'dir');

    assert.equal(
      resolveTopologyPath(linkedRoot),
      resolve(linkedRoot, '.kb-topology.yaml'),
      '普通调用不应 realpath 链接，否则相对 extends 的基准会漂移',
    );
    process.env.X_KB_RUNTIME_TOPOLOGY_ONLY = '1';
    assert.equal(
      resolveTopologyPath(linkedRoot),
      resolve(linkedRoot, '.kb-topology.yaml'),
      'strict env 只禁止 example fallback，不应改变普通 resolver 的链接路径语义',
    );
    ok(testName);
  } catch (e) { bad(testName, e); }
  finally {
    if (oldDir === undefined) delete process.env.X_KB_DIR; else process.env.X_KB_DIR = oldDir;
    if (oldRuntimeOnly === undefined) delete process.env.X_KB_RUNTIME_TOPOLOGY_ONLY;
    else process.env.X_KB_RUNTIME_TOPOLOGY_ONLY = oldRuntimeOnly;
    rmSync(dir, { recursive: true, force: true });
  }
}

// 1k. 显式 runtimeOnly option 与授权后的 env delegate 均严格；默认调用仍回退 example
{
  const testName = 'resolveTopologyPath runtimeOnly option/env delegate 与普通 fallback 分离';
  const dir = mkdtempSync(join(tmpdir(), 'kb-topology-runtime-only-option-'));
  const oldDir = process.env.X_KB_DIR;
  const oldRuntimeOnly = process.env.X_KB_RUNTIME_TOPOLOGY_ONLY;
  try {
    const repo = join(dir, 'repo');
    const configDir = join(repo, 'config');
    mkdirSync(join(repo, '.git'), { recursive: true });
    mkdirSync(configDir);
    writeFileSync(join(repo, '.kb-topology.example.yaml'), 'version: 2\n', 'utf-8');
    process.env.X_KB_DIR = configDir;
    delete process.env.X_KB_RUNTIME_TOPOLOGY_ONLY;

    assert.equal(resolveTopologyPath(repo), join(repo, '.kb-topology.example.yaml'));
    assert.equal(
      resolveTopologyPath(repo, { runtimeOnly: true }),
      join(configDir, '.kb-topology.yaml'),
      'probe 显式 strict option 不应依赖 delegate env',
    );

    process.env.X_KB_RUNTIME_TOPOLOGY_ONLY = '1';
    assert.equal(
      resolveTopologyPath(repo),
      join(configDir, '.kb-topology.yaml'),
      '授权后的 delegate env 保留同一严格执行契约',
    );
    ok(testName);
  } catch (e) { bad(testName, e); }
  finally {
    if (oldDir === undefined) delete process.env.X_KB_DIR; else process.env.X_KB_DIR = oldDir;
    if (oldRuntimeOnly === undefined) delete process.env.X_KB_RUNTIME_TOPOLOGY_ONLY;
    else process.env.X_KB_RUNTIME_TOPOLOGY_ONLY = oldRuntimeOnly;
    rmSync(dir, { recursive: true, force: true });
  }
}

// 1l. probe 必须沿链接侧路径解析相对 extends，仅协议 path canonicalize
{
  const testName = '__runtime-probe 链接侧相对 extends 有效且输出 canonical path';
  const dir = mkdtempSync(join(tmpdir(), 'kb-runtime-probe-link-'));
  try {
    const hostRoot = join(dir, 'host-repo');
    const targetConfigDir = join(dir, 'runtime-target');
    const linkedConfigDir = join(hostRoot, 'config');
    mkdirSync(join(hostRoot, '.git'), { recursive: true });
    mkdirSync(targetConfigDir);
    writeFileSync(join(hostRoot, 'link-base.yaml'), readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');
    writeFileSync(
      join(targetConfigDir, '.kb-topology.yaml'),
      'extends: ../link-base.yaml\nversion: 2\nskills: {}\ncli:\n  flow:\n    machines: []\n  scenarios: []\n',
      'utf-8',
    );
    symlinkSync(targetConfigDir, linkedConfigDir, process.platform === 'win32' ? 'junction' : 'dir');

    const env = {
      KB_CLI_PATH: '',
      X_KB_DIR: linkedConfigDir,
      KB_FLOW_DIR: join(dir, 'flow'),
      KB_FLOW_SESSION: 'link-probe',
    };
    const validate = runCliEnv(['validate', '--json'], {
      ...env,
      X_KB_RUNTIME_TOPOLOGY_ONLY: '',
    });
    assert.equal(validate.status, 0, validate.stdout + validate.stderr);

    const probe = runCliEnv(['__runtime-probe', '--json'], {
      ...env,
      X_KB_RUNTIME_TOPOLOGY_ONLY: '1',
    });
    assert.equal(probe.status, 0, probe.stdout + probe.stderr);
    const data = JSON.parse(probe.stdout);
    assert.equal(data.ok, true);
    assert.equal(data.enabled, true);
    assert.equal(data.path, realpathSync(join(linkedConfigDir, '.kb-topology.yaml')));
    assert.deepEqual(data.errors, []);
    ok(testName);
  } catch (e) { bad(testName, e); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

// 1m. 私有探针只接受精确 --json；其他参数静默失败且不产生 I/O
{
  const testName = '__runtime-probe 非精确参数静默非零且无副作用';
  const dir = mkdtempSync(join(tmpdir(), 'kb-runtime-probe-args-'));
  try {
    const flowDir = join(dir, 'flow');
    const tracePath = join(dir, 'recall-trace.jsonl');
    const markerPath = join(flowDir, 'args-probe.sync');
    mkdirSync(flowDir);
    writeFileSync(
      join(dir, '.kb-topology.yaml'),
      `extends: ${JSON.stringify(baseTopologyPath)}\nversion: 2\nskills: {}\ncli:\n  flow:\n    machines: []\n  scenarios: []\n  trace:\n    enable: true\n    path: ${JSON.stringify(tracePath)}\n`,
      'utf-8',
    );
    writeFileSync(markerPath, 'existing-sync\n', 'utf-8');
    writeFileSync(tracePath, '{"existing":"trace"}\n', 'utf-8');
    const oldTime = new Date('2020-02-03T04:05:06.000Z');
    utimesSync(markerPath, oldTime, oldTime);
    utimesSync(tracePath, oldTime, oldTime);
    const before = {
      marker: { content: readFileSync(markerPath, 'utf-8'), mtimeMs: statSync(markerPath).mtimeMs },
      trace: { content: readFileSync(tracePath, 'utf-8'), mtimeMs: statSync(tracePath).mtimeMs },
    };
    const env = {
      KB_CLI_PATH: '',
      X_KB_DIR: dir,
      X_KB_RUNTIME_TOPOLOGY_ONLY: '1',
      KB_FLOW_DIR: flowDir,
      KB_FLOW_SESSION: 'args-probe',
    };
    const results = [
      runCliEnv(['__runtime-probe'], env),
      runCliEnv(['__runtime-probe', '--bogus'], env),
      runCliEnv(['__runtime-probe', '--format', 'raw'], env),
      runCliEnv(['__runtime-probe', '--json', '--bogus'], env),
      runCliEnv(['__runtime-probe', '--format'], env),
      runCliEnv(['__runtime-probe', '--format', 'nope'], env),
      runCliEnv(['__runtime-probe', '--json', '--format', 'raw'], env),
      runCliEnv(['__runtime-probe', '--format', 'tag'], env),
    ];

    assert.deepEqual(
      { content: readFileSync(markerPath, 'utf-8'), mtimeMs: statSync(markerPath).mtimeMs },
      before.marker,
    );
    assert.deepEqual(
      { content: readFileSync(tracePath, 'utf-8'), mtimeMs: statSync(tracePath).mtimeMs },
      before.trace,
    );
    assert.deepEqual(results.map((r) => r.status), [2, 2, 2, 2, 2, 2, 2, 2]);
    for (const r of results) {
      assert.equal(r.stdout, '');
      assert.equal(r.stderr, '');
    }
    ok(testName);
  } catch (e) { bad(testName, e); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

// 1n. 私有参数闸门早于 KB_CLI_PATH redirect，错误与合法调用均不执行外部脚本
{
  const testName = '__runtime-probe 合法/错误调用均早于 redirect';
  const dir = mkdtempSync(join(tmpdir(), 'kb-runtime-probe-redirect-'));
  try {
    const redirectCli = join(dir, 'redirect-sentinel.mjs');
    const sentinel = join(dir, 'redirect-ran.txt');
    writeFileSync(
      redirectCli,
      "import { writeFileSync } from 'node:fs';\nwriteFileSync(process.env.PROBE_REDIRECT_SENTINEL, 'ran\\n');\nprocess.exit(0);\n",
      'utf-8',
    );
    const r = runCliEnv(['__runtime-probe', '--bogus'], {
      KB_CLI_PATH: redirectCli,
      PROBE_REDIRECT_SENTINEL: sentinel,
      X_KB_DIR: dir,
      X_KB_RUNTIME_TOPOLOGY_ONLY: '1',
    });
    assert.equal(r.status, 2);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, '');
    assert.equal(existsSync(sentinel), false, '私有参数闸门前不得执行 KB_CLI_PATH 目标');

    writeFileSync(join(dir, '.kb-topology.yaml'), readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');
    const valid = runCliEnv(['__runtime-probe', '--json'], {
      KB_CLI_PATH: redirectCli,
      PROBE_REDIRECT_SENTINEL: sentinel,
      X_KB_DIR: dir,
      X_KB_RUNTIME_TOPOLOGY_ONLY: '',
    });
    assert.equal(valid.status, 0, valid.stdout + valid.stderr);
    assert.equal(valid.stderr, '');
    assert.deepEqual(
      Object.keys(JSON.parse(valid.stdout)),
      ['protocol', 'ok', 'enabled', 'path', 'errors'],
    );
    assert.equal(existsSync(sentinel), false, '合法 probe 也不得执行 KB_CLI_PATH 目标');
    ok(testName);
  } catch (e) { bad(testName, e); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

// 2. validate --json
try {
  const r = runCli(['validate', '--json']);
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.equal(j.ok, true);
  ok('kb-cli validate --json ok:true');
} catch (e) { bad('validate json', e); }

// 3. machines 状态数硬上限（machine 等价负例：chains 的跳数硬上限 MAX_CHAIN_HOPS 已随 chains 整体
// 下线，machine 层同构上限是 MAX_MACHINE_STATES——状态数越界即报错）
try {
  const topo = parseTopology();
  const broken = structuredClone(topo);
  const states = {};
  for (let i = 0; i <= MAX_MACHINE_STATES; i++) {
    states[`s${i}`] = i < MAX_MACHINE_STATES ? { next: `s${i + 1}` } : { final: true };
  }
  broken.cli.flow.machines.push({ id: 'too-many-states', name: 'test', initial: 's0', states });
  const errors = validateTopologyExtended(broken);
  assert.ok(errors.some((e) => e.includes('硬上限')));
  ok('validateTopologyExtended machines 状态数硬上限');
} catch (e) { bad('max states', e); }

// 4. machines 未知节点（machine 等价负例：chains 未知 hop 特性已随 chains 整体下线）
try {
  const topo = parseTopology();
  const broken = structuredClone(topo);
  const m0 = broken.cli.flow.machines[0];
  const nextAfter = m0.states[m0.initial].next;
  m0.states[m0.initial] = { next: 'kb-nonexistent-skill' };
  m0.states['kb-nonexistent-skill'] = { next: nextAfter };
  const errors = validateTopologyExtended(broken);
  assert.ok(errors.some((e) => e.includes('未知节点')));
  ok('validateTopologyExtended machines 未知节点');
} catch (e) { bad('unknown state node', e); }

// 4b. prompt payload/path 互斥 schema 三态
try {
  const base = parseTopology();
  const mk = (node) => { const t = structuredClone(base); t.cli.nodes['demo-frag'] = node; return t; };
  const errNeither = validateTopologySchema(mk({ kind: 'prompt' }));
  assert.ok(errNeither.some((e) => e.includes('payload 或 path')), '都缺应报错');
  const errBoth = validateTopologySchema(mk({ kind: 'prompt', payload: 'x', path: 'y.md' }));
  assert.ok(errBoth.some((e) => e.includes('不可同时')), '都给应报错');
  assert.equal(validateTopologySchema(mk({ kind: 'prompt', path: 'y.md' })).length, 0, '仅 path 应通过');
  assert.equal(validateTopologySchema(mk({ kind: 'prompt', payload: 'x' })).length, 0, '仅 payload 应通过');
  ok('prompt payload/path 互斥 schema 三态');
} catch (e) { bad('prompt path schema', e); }

// 4c. kind:kb 已废除，schema 应判非法（节点归 cli.nodes 层）
try {
  const t = structuredClone(parseTopology());
  t.cli.nodes['dead-kb'] = { kind: 'kb', source: 'x' };
  const errs = validateTopologySchema(t);
  assert.ok(errs.some((e) => e.includes('kind 非法')), 'kb 应为非法 kind');
  ok('kind:kb 已废除');
} catch (e) { bad('kb removed', e); }

// 4d. kind:skill 只需 ref===id：ref≠id 应被拒（安装式节点唯一不变量），ref===id 应通过
try {
  const tBad = structuredClone(parseTopology());
  tBad.cli.nodes['bad-skill'] = { kind: 'skill', ref: 'other-id' };
  const errsBad = validateTopologySchema(tBad);
  assert.ok(errsBad.some((e) => e.includes('bad-skill') && e.includes('ref 必须等于自身 id')), 'skill ref≠id 应报错');
  const tGood = structuredClone(parseTopology());
  tGood.cli.nodes['good-skill'] = { kind: 'skill', ref: 'good-skill' };
  assert.equal(validateTopologySchema(tGood).length, 0, 'skill ref===id 应通过');
  ok('kind:skill 仅需 ref===id（ref≠id 被拒、ref===id 通过）');
} catch (e) { bad('skill missing fields', e); }

// 5. getSpectrumChainIds 从 topology 读链谱（非硬编码）
try {
  const topo = parseTopology();
  const spectrum = getSpectrumChainIds(topo);
  assert.equal(spectrum.length, 5);
  assert.equal(spectrum[0].id, 'third-party-integration');
  ok('getSpectrumChainIds 5 条附录链谱');
} catch (e) { bad('spectrum ids', e); }

// 9. reconcile 仍全绿（对账真相源 = base；链谱从 topology 读；SKILL.md 成员表已退役，无需对账）
try {
  const topo = parseTopology(baseTopologyPath);
  const issues = reconcileTopology(topo, {
    readme: readFileSync(join(kbRoot, 'README.md'), 'utf-8'),
    chainsDoc: readFileSync(join(kbRoot, 'skills-def', 'skills', 'kb-routing', 'references', 'routing-topology-and-chains.md'), 'utf-8'),
    skillSubModes: loadSkillSubModes(topo),
  });
  assert.deepEqual(issues, [], issues.join('\n'));
  ok('reconcileTopology 链谱改从 topology 读后仍一致');
} catch (e) { bad('reconcile after refactor', e); }

// 10. kb-check-topology 聚合对账全绿
try {
  const r = spawnSync(process.execPath, [checkTopologyCli], { encoding: 'utf-8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /子模式 \/ 场景 \/ 链谱 与文档镜像一致/);
  ok('kb-check-topology 聚合对账全绿');
} catch (e) { bad('check topology full', e); }

// 11. resolveChainTemplate：命中线性 machine 展开其 effective node 路径
// （确定性场景匹配 resolveRouting/x-kb resolve 已随「拆掉确定性预路由」下线——触发归 AI。
// chains 已整体下线，machines-only 终态：命中 machine 走线性路径，未命中单跳 fallback，见 11e。）
try {
  const fixture = {
    cli: {
      flow: {
        machines: [
          { id: 'm-lin', initial: 'a', states: { a: { next: 'b' }, b: { next: 'c' }, c: { final: true } } },
        ],
      },
    },
  };
  assert.deepEqual(resolveChainTemplate(fixture, 'm-lin'), ['a', 'b', 'c']);
  ok('resolveChainTemplate 线性 machine 取链');
} catch (e) { bad('resolveChainTemplate', e); }

// 11d. 非线性 machine：遇分叉 branches state 即停，返回线性前缀（不评估 when、不选分支）
try {
  const fixture = {
    cli: {
      flow: {
        machines: [
          {
            id: 'm-branch',
            initial: 'a',
            states: { a: { next: 'b' }, b: { branches: [{ when: 'x', final: true }] } },
          },
        ],
      },
    },
  };
  assert.deepEqual(resolveChainTemplate(fixture, 'm-branch'), ['a', 'b']);
  ok('resolveChainTemplate 非线性 machine 遇分叉即止（线性前缀）');
} catch (e) { bad('resolveChainTemplate machine branch prefix', e); }

// 11e. 未命中 machines：fallback 为 [routeTo]
try {
  const fixture = {
    cli: { flow: { machines: [{ id: 'named-chain', initial: 'hop-a', states: { 'hop-a': { next: 'hop-b' }, 'hop-b': { final: true } } }] } },
  };
  assert.deepEqual(resolveChainTemplate(fixture, 'zzz'), ['zzz']);
  ok('resolveChainTemplate 未命中 machines 单跳 fallback');
} catch (e) { bad('resolveChainTemplate machine miss fallback', e); }

// 11g. getLinearChains：machines-only fixture（线性 machine + 显式 spectrum 字段）
try {
  const fixture = {
    cli: {
      flow: {
        machines: [
          { id: 'm-lin', name: '线性机', spectrum: 5, initial: 'a', states: { a: { next: 'b' }, b: { final: true } } },
        ],
      },
    },
  };
  assert.deepEqual(getLinearChains(fixture), [
    { id: 'm-lin', name: '线性机', hops: ['a', 'b'], spectrum: 5 },
  ]);
  ok('getLinearChains machines-only：线性化 hops + 显式 spectrum');
} catch (e) { bad('getLinearChains machines-only', e); }

// 11i. Task 1.4b：别名 machine（重复访问同一 skill）——effective node 保真（push node ?? key），
// seen 仍守 key（防真环，不同 key 的同一 node 不应互相触发环停）
try {
  const fixture = {
    cli: {
      flow: {
        machines: [
          { id: 'm-alias', initial: 'a', states: { a: { next: 'b' }, b: { next: 'a2' }, a2: { node: 'a', final: true } } },
        ],
      },
    },
  };
  assert.deepEqual(resolveChainTemplate(fixture, 'm-alias'), ['a', 'b', 'a']);
  ok('resolveChainTemplate 别名 machine effective node 保真（重复节点不因 seen 误停）');
} catch (e) { bad('resolveChainTemplate alias machine', e); }

// 11j. 回边自环终止性：a↔b 无 final 回边环，seen 守 key 应在重访 a 处止步，不死循环/不爆栈
try {
  const fixture = {
    cli: { flow: { machines: [{ id: 'm-cyc', initial: 'a', states: { a: { next: 'b' }, b: { next: 'a' } } }] } },
  };
  assert.deepEqual(resolveChainTemplate(fixture, 'm-cyc'), ['a', 'b']);
  ok('resolveChainTemplate 回边自环终止（seen 守 key，不死循环/不爆栈）');
} catch (e) { bad('resolveChainTemplate cycle termination', e); }

// resolve 确定性场景/短路匹配（resolveRouting、matchScenarioBySignals、x-kb resolve、13+6 行为基线、
// bucket-only 路由用例）已随「拆掉确定性预路由」整体删除：触发是 AI 经 kb-routing/SKILLS.md 的活，
// CLI 不做确定性触发。仅保留命名链模板展开测试（见上方 resolveChainTemplate）。

// 14. flow --chain 实例化
// 经 kb-cli 入口驱动，状态落到临时目录，断言 stdout 含 websearch 与 2 跳。
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-chain-' + Date.now() + '-'));
  const session = 'chaintest';
  const env = { ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: session };
  const stdout = execFileSync(process.execPath, [cli, 'flow', 'start', '--chain', 'spike'], {
    encoding: 'utf-8', stdio: 'pipe', env,
  });
  assert.match(stdout, /websearch/);
  assert.match(stdout, /2 跳/);
  rmSync(dir, { recursive: true, force: true });
  ok('flow start --chain 从 topology 实例化');
} catch (e) { bad('flow chain', e); }

// 14b. flow dispatch 必须直接披露当前节点动作：prompt payload 内联；script 给唯一 run-node 命令。
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-dispatch-' + Date.now() + '-'));
  const session = 'dispatchtest';
  const env = { ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: session };
  const started = execFileSync(process.execPath, [cli, 'flow', 'start', '--chain', 'doc-health-check', '--as', 'doc-health-check', '--print'], {
    encoding: 'utf-8', stdio: 'pipe', env,
  });
  assert.match(started, /当前节点指令：请根据项目规范审查以下文档/);
  assert.match(started, /flow next --on doc-health-check/);

  const advanced = execFileSync(process.execPath, [cli, 'flow', 'next', '--on', 'doc-health-check', '--result', '文档审查完成', '--print'], {
    encoding: 'utf-8', stdio: 'pipe', env,
  });
  assert.match(advanced, /当前节点动作：x-kb run-node health-check/);
  assert.match(advanced, /flow next --on doc-health-check/);
  rmSync(dir, { recursive: true, force: true });
  ok('flow dispatch 直接披露 prompt payload / script run-node 动作');
} catch (e) { bad('flow dispatch node action', e); }

// 15. chains 默认输出含链谱（base 12 显式 + example 1 条具名 doc-health-check 多跳链）、节点、L0 节。
// 链谱/节点表头数从 catalog 派生断言（不锁绝对值：base 合法增删链/节点时自适应），用临时目录隔离状态确保无活跃实例影响输出。
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-chains-' + Date.now() + '-'));
  const session = 'chainstest';
  const env = { ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: session };
  const r = spawnSync(process.execPath, [cli, 'chains'], { encoding: 'utf-8', env });
  assert.equal(r.status, 0, r.stderr);
  const catalog = buildChainsCatalog(parseTopology());
  assert.match(r.stdout, new RegExp(`链谱模板（${catalog.chains.length}）`));
  assert.match(r.stdout, new RegExp(`节点（${catalog.nodes.length}）`));
  assert.match(r.stdout, /L0 短路/);
  for (const c of catalog.chains) assert.match(r.stdout, new RegExp(c.id));
  for (const n of catalog.nodes) assert.match(r.stdout, new RegExp(n.id));
  rmSync(dir, { recursive: true, force: true });
  ok('chains 默认输出链谱/节点表头数与 catalog 一致（含具名 doc-health-check 多跳链）、L0 节');
} catch (e) { bad('chains default', e); }

// 16. chains --json 可解析且结构正确（--text 命中建议已随确定性预路由下线）
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-chains-' + Date.now() + '-'));
  const session = 'chainstest';
  const env = { ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: session };
  const r = spawnSync(process.execPath, [cli, 'chains', '--json'], { encoding: 'utf-8', env });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.ok, true);
  // 链谱/节点数从 catalog 派生（不锁绝对值）：base 12 显式 + example 1 条具名 doc-health-check 多跳链
  const catalog = buildChainsCatalog(parseTopology());
  assert.equal(j.chains.length, catalog.chains.length);
  assert.equal(j.nodes.length, catalog.nodes.length);
  rmSync(dir, { recursive: true, force: true });
  ok('chains --json 可解析且结构正确');
} catch (e) { bad('chains json', e); }

// 18. chains --status 反映活跃实例态；无实例时输出为空
// 先启动一条链，--status 输出含实例名与当前节点；abort 后输出为空。
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-chains-' + Date.now() + '-'));
  const session = 'chainstest';
  const env = { ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: session };
  execFileSync(process.execPath, [cli, 'flow', 'start', '--chain', 'spike', '--as', 'spiketest'], { encoding: 'utf-8', env });
  const r = spawnSync(process.execPath, [cli, 'chains', '--status'], { encoding: 'utf-8', env });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /spiketest/);
  assert.match(r.stdout, /停在/);
  assert.match(r.stdout, /已完成/);

  execFileSync(process.execPath, [cli, 'flow', 'abort', '--on', 'spiketest'], { encoding: 'utf-8', env });
  const r2 = spawnSync(process.execPath, [cli, 'chains', '--status'], { encoding: 'utf-8', env });
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(r2.stdout, '');
  rmSync(dir, { recursive: true, force: true });
  ok('chains --status 输出实例态；无实例时为空');
} catch (e) { bad('chains status', e); }

// 19. chains --status 不写 sync 标记；常规 chains 写 sync 标记
// 临时目录环境为同一 KB_FLOW_SESSION，断言不同调用对 sync 标记的影响。
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-chains-' + Date.now() + '-'));
  const session = 'chainstest';
  const env = { ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: session };
  spawnSync(process.execPath, [cli, 'chains', '--status'], { encoding: 'utf-8', env });
  assert.ok(!existsSync(join(dir, `${session}.sync`)), '--status 不应产生 sync 标记');
  spawnSync(process.execPath, [cli, 'chains'], { encoding: 'utf-8', env });
  assert.ok(existsSync(join(dir, `${session}.sync`)), '常规 chains 应产生 sync 标记');
  rmSync(dir, { recursive: true, force: true });
  ok('chains --status 不写 sync 标记；常规 chains 写 sync 标记');
} catch (e) { bad('chains sync marker', e); }

try {
  const dir = mkdtempSync(join(tmpdir(), 'kbchain-' + Date.now() + '-'));
  const topo = join(dir, 'test-topology.yaml');
  writeFileSync(topo, readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');
  const code = runChainConfigCli(['add', 'test-chain', '--name', '测试链', '--hops', 'kb-recall,kb-plan'], { topologyPath: topo });
  assert.equal(code, 0);
  const updated = parseTopology(topo);
  assert.ok(updated.cli.flow.machines.some((c) => c.id === 'test-chain'));
  ok('add round-trip');
} catch (e) { bad('add round-trip', e); }

// 21) 注释保留：add 后临时拓扑文件仍含头注释
// 使用 parseDocument 编辑，文件头语义注释必须完整保留。
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbchain-' + Date.now() + '-'));
  const topo = join(dir, 'test-topology.yaml');
  const tempKbRoot = join(dir, 'kb-root');
  writeFileSync(topo, readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');
  runChainConfigCli(['add', 'test-chain', '--name', '测试链', '--hops', 'kb-recall,kb-plan'], { topologyPath: topo, kbRoot: tempKbRoot });
  const text = readFileSync(topo, 'utf-8');
  assert.match(text, /scenarios 顺序即匹配优先级/);
  ok('注释保留');
} catch (e) { bad('comment preserved', e); }

// 22) rm test-chain → 返回 0 且 chains 恢复原数量（12）
// 先 add 再 rm，用临时文件避免影响仓库真实 topology。
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbchain-' + Date.now() + '-'));
  const topo = join(dir, 'test-topology.yaml');
  const tempKbRoot = join(dir, 'kb-root');
  writeFileSync(topo, readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');
  runChainConfigCli(['add', 'test-chain', '--name', '测试链', '--hops', 'kb-recall,kb-plan'], { topologyPath: topo, kbRoot: tempKbRoot });
  const code = runChainConfigCli(['rm', 'test-chain'], { topologyPath: topo, kbRoot: tempKbRoot });
  assert.equal(code, 0);
  const updated = parseTopology(topo);
  assert.equal(updated.cli.flow.machines.length, 12);
  ok('rm 恢复链谱数量');
} catch (e) { bad('rm test-chain', e); }

// 23) edit：对已 add 的链改 --hops "kb-recall,kb-websearch,kb-plan" → hops 变 3 跳
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbchain-' + Date.now() + '-'));
  const topo = join(dir, 'test-topology.yaml');
  const tempKbRoot = join(dir, 'kb-root');
  writeFileSync(topo, readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');
  runChainConfigCli(['add', 'test-chain', '--name', '测试链', '--hops', 'kb-recall,kb-plan'], { topologyPath: topo, kbRoot: tempKbRoot });
  const code = runChainConfigCli(['edit', 'test-chain', '--hops', 'kb-recall,kb-websearch,kb-plan'], { topologyPath: topo, kbRoot: tempKbRoot });
  assert.equal(code, 0);
  const updated = parseTopology(topo);
  const chain = getLinearChains(updated).find((c) => c.id === 'test-chain');
  assert.deepEqual(chain.hops, ['kb-recall', 'kb-websearch', 'kb-plan']);
  ok('edit 修改 hops');
} catch (e) { bad('edit hops', e); }

// 23b) add round-trip：重复 hop（同一 hop 在同一链内出现两次）端到端生成别名 state
// （hopsToMachineFields 为第二次出现生成 `kb-recall-2: { node: kb-recall }`），
// resolveChainTemplate 展开 effective node 序列须保真为 [kb-recall, kb-plan, kb-recall]。
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbchain-' + Date.now() + '-'));
  const topo = join(dir, 'test-topology.yaml');
  writeFileSync(topo, readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');
  const code = runChainConfigCli(
    ['add', 'dup-flow', '--name', '重复演示', '--hops', 'kb-recall,kb-plan,kb-recall'],
    { topologyPath: topo },
  );
  assert.equal(code, 0);
  const updated = parseTopology(topo);
  assert.deepEqual(resolveChainTemplate(updated, 'dup-flow'), ['kb-recall', 'kb-plan', 'kb-recall']);
  rmSync(dir, { recursive: true, force: true });
  ok('add round-trip 重复 hop 端到端生成别名保真');
} catch (e) { bad('add round-trip duplicate hop alias', e); }

// 24) 负例：add 单跳 → 返回 1 且临时拓扑文件字节不变；add 重复 id（spike）→ 返回 1
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbchain-' + Date.now() + '-'));
  const topo = join(dir, 'test-topology.yaml');
  const tempKbRoot = join(dir, 'kb-root');
  const original = readFileSync(baseTopologyPath, 'utf-8');
  writeFileSync(topo, original, 'utf-8');
  const code = runChainConfigCli(['add', 'test-chain', '--name', '测试链', '--hops', 'kb-recall'], { topologyPath: topo, kbRoot: tempKbRoot });
  assert.equal(code, 1);
  const after = readFileSync(topo, 'utf-8');
  assert.equal(after, original, '单跳校验失败不应落盘');
  const code2 = runChainConfigCli(['add', 'spike', '--name', '重复', '--hops', 'kb-recall,kb-plan'], { topologyPath: topo, kbRoot: tempKbRoot });
  assert.equal(code2, 1);
  ok('负例：单跳与重复 id');
} catch (e) { bad('negative add', e); }

// 25) scenarios 菜单：人类可读一行一条 id+label
// 验证输出格式与内容完整性。
try {
  const topo = parseTopology();
  // 与 CLI 行为对齐：scenarios 命令走 getEnabledScenarios（剔除 per-scenario enable:false）再过滤短路型。
  const expected = getEnabledScenarios(topo)
    .filter((s) => s.category !== '短路型')
    .map((s) => `${s.id}\t${s.label}`);
  // 通过 CLI 入口验证
  const r = runCli(['scenarios']);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines.length, expected.length);
  for (let i = 0; i < expected.length; i++) {
    assert.equal(lines[i], expected[i]);
  }
  // 验证 fix-bug 场景存在于菜单
  assert.ok(lines.some((l) => l.startsWith('fix-bug')));
  ok('scenarios 菜单一行一条 id+label');
} catch (e) { bad('scenarios menu', e); }

// 26) scenarios --json：结构正确，含 id+label 数组
try {
  const r = runCli(['scenarios', '--json']);
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.ok(Array.isArray(j));
  assert.ok(j.length > 0);
  for (const entry of j) {
    assert.ok(typeof entry.id === 'string');
    assert.ok(typeof entry.label === 'string');
  }
  const fixBug = j.find((e) => e.id === 'fix-bug');
  assert.ok(fixBug);
  assert.ok(typeof fixBug.label === 'string');
  ok('scenarios --json 输出 [{id,label}]');
} catch (e) { bad('scenarios json', e); }

// 27) scenario <id> 吐编排链：含 kind 标注（披露/执行）
try {
  const r = runCli(['scenario', 'fix-bug']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /场景: fix-bug/);
  assert.match(r.stdout, /标签: /);
  assert.match(r.stdout, /编排链/);
  assert.match(r.stdout, /kb-recall/);
  assert.match(r.stdout, /prompt/); // 成员退化形态 B：kb-recall 现为 kind:prompt
  assert.match(r.stdout, /披露/);
  ok('scenario <id> 吐编排链含 kind 标注');
} catch (e) { bad('scenario id chain', e); }

// 27b) scenario <id> 非 json 补确定性「下一步」（消除漏 --json 时无下一步而漂移/手扫）
try {
  const rFlow = runCli(['scenario', 'doc-health-check']); // 多跳 → flow_start
  assert.equal(rFlow.status, 0, rFlow.stderr);
  assert.match(rFlow.stdout, /下一步:/);
  assert.match(rFlow.stdout, /x-kb flow start .*doc-health-check.*--print/);
  const rNode = runCli(['scenario', 'fix-bug']); // 单跳 prompt → consume_node
  assert.match(rNode.stdout, /下一步:/);
  assert.match(rNode.stdout, /消费节点 kb-recall/);
  ok('scenario 非 json 补确定性下一步（flow_start / consume_node）');
} catch (e) { bad('scenario 非 json 下一步', e); }

// 28) scenario --json：JSON 结构含 chain 节点序列 + 唯一下一动作（模型无需再扫 chains 全表猜 chain id）
try {
  const r = runCli(['scenario', 'fix-bug', '--json']);
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.equal(j.id, 'fix-bug');
  assert.ok(j.label);
  assert.ok(Array.isArray(j.chain));
  assert.ok(j.chain.length > 0);
  for (const n of j.chain) {
    assert.ok(n.id);
    assert.ok(n.kind);
    assert.ok(['披露', '执行'].includes(n.mode));
  }
  assert.equal(j.route_to, 'kb-recall');
  assert.equal(j.next_action.type, 'consume_node');
  assert.equal(j.next_action.node.id, 'kb-recall');
  assert.equal(j.next_action.node.kind, 'prompt');
  assert.equal(j.next_action.node.path, 'skills-def/skills/kb-recall/SKILLS.md');
  assert.equal(j.next_action.node.resolved_path, join(kbRoot, 'skills-def/skills/kb-recall/SKILLS.md'));

  const multi = runCli(['scenario', 'doc-health-check', '--json']);
  assert.equal(multi.status, 0, multi.stderr);
  const m = JSON.parse(multi.stdout);
  assert.equal(m.route_to, 'doc-health-check');
  assert.deepEqual(m.next_action, {
    type: 'flow_start',
    command: 'x-kb flow start --chain doc-health-check --as doc-health-check --print',
  });
  ok('scenario --json 包含 chain 节点序列 + 唯一 next_action');
} catch (e) { bad('scenario json', e); }

// 28b) scenario finish --json（example 增量·非 base）：收口自进化场景 → 单跳 topology-evolve prompt 节点 → consume_node
try {
  const r = runCli(['scenario', 'finish', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.id, 'finish');
  assert.equal(j.route_to, 'topology-evolve');
  assert.equal(j.next_action.type, 'consume_node');
  assert.equal(j.next_action.node.id, 'topology-evolve');
  assert.equal(j.next_action.node.kind, 'prompt');
  assert.equal(j.next_action.node.path, 'skills-data/topology-evolve/SKILLS.md');
  assert.equal(j.next_action.node.resolved_path, join(kbRoot, 'skills-data/topology-evolve/SKILLS.md'));
  ok('scenario finish --json → consume_node 披露 topology-evolve（example 增量，未入 base）');
} catch (e) { bad('scenario finish json', e); }

// 29) scenario 未知 id → 报错并列出可用 id
try {
  const r = runCli(['scenario', 'nonexistent-scenario']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /未找到场景/);
  assert.match(r.stderr, /可用场景/);
  ok('scenario 未知 id 报错并列出可用 id');
} catch (e) { bad('scenario unknown id', e); }

// 30) run-node：非 script 节点报错
try {
  const code = runNodeCli(['kb-recall']);
  assert.notEqual(code, 0);
  ok('run-node 非 script 节点报错');
} catch (e) { bad('run-node non-script', e); }

// 31) run-node：script 节点 pass
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbrunnode-' + Date.now() + '-'));
  const topoPath = join(dir, 'topo.yaml');
  const base = parseTopology();
  const modified = structuredClone(base);
  modified.cli.nodes = {
    ...modified.cli.nodes,
    'test-pass': { kind: 'script', run: 'node -e "process.exit(0)"' },
  };
  writeFileSync(topoPath, stringifyYaml(modified), 'utf-8');
  // capture stderr by redirecting to stdout for assertion
  const oldLog = console.log;
  const oldErr = console.error;
  const outputs = [];
  console.log = (...a) => outputs.push({ stream: 'out', text: a.join(' ') });
  console.error = (...a) => outputs.push({ stream: 'err', text: a.join(' ') });
  const code = runNodeCli(['test-pass'], { topologyPath: topoPath });
  console.log = oldLog;
  console.error = oldErr;
  assert.equal(code, 0);
  const outTexts = outputs.filter((o) => o.stream === 'out').map((o) => o.text);
  assert.ok(outTexts.some((t) => /PASS|退出码/.test(t)));
  rmSync(dir, { recursive: true, force: true });
  ok('run-node script 节点 pass');
} catch (e) { bad('run-node pass', e); }

// 32) run-node：gate 失败 → 强披露 + 非零退出
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbrunnode-' + Date.now() + '-'));
  const topoPath = join(dir, 'topo.yaml');
  const base = parseTopology();
  const modified = structuredClone(base);
  modified.cli.nodes = {
    ...modified.cli.nodes,
    'test-gate-fail': {
      kind: 'script',
      run: 'node -e "process.exit(1)"',
      gate: true,
      enforce: 'soft',
    },
  };
  writeFileSync(topoPath, stringifyYaml(modified), 'utf-8');
  const outputs = [];
  const oldLog = console.log;
  const oldErr = console.error;
  console.log = (...a) => outputs.push({ stream: 'out', text: a.join(' ') });
  console.error = (...a) => outputs.push({ stream: 'err', text: a.join(' ') });
  const code = runNodeCli(['test-gate-fail'], { topologyPath: topoPath });
  console.log = oldLog;
  console.error = oldErr;
  assert.notEqual(code, 0);
  const errTexts = outputs.filter((o) => o.stream === 'err').map((o) => o.text);
  assert.ok(errTexts.some((t) => /闸未过/.test(t)));
  assert.ok(errTexts.some((t) => /node=test-gate-fail/.test(t)));
  rmSync(dir, { recursive: true, force: true });
  ok('run-node gate 失败含强披露「闸未过」');
} catch (e) { bad('run-node gate fail', e); }

// 32b) run-node：hook gate 成功后给当前 flow 节点写通过凭据；失败不写
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbrunnode-hook-' + Date.now() + '-'));
  const topoPath = join(dir, 'topo.yaml');
  const flowDir = join(dir, 'flow');
  const session = 'hook-gate-session';
  const instanceDir = join(flowDir, session);
  const statePath = join(instanceDir, 'main.json');
  mkdirSync(instanceDir, { recursive: true });
  const base = parseTopology();
  const modified = structuredClone(base);
  modified.cli.nodes = {
    ...modified.cli.nodes,
    'test-hook-pass': { kind: 'script', run: 'node -e "process.exit(0)"', gate: true, enforce: 'hook' },
    'test-hook-fail': { kind: 'script', run: 'node -e "process.exit(1)"', gate: true, enforce: 'hook' },
  };
  writeFileSync(topoPath, stringifyYaml(modified), 'utf-8');
  const oldFlowDir = process.env.KB_FLOW_DIR;
  const oldSession = process.env.KB_FLOW_SESSION;
  const oldLog = console.log;
  const oldErr = console.error;
  process.env.KB_FLOW_DIR = flowDir;
  process.env.KB_FLOW_SESSION = session;
  console.log = () => {};
  console.error = () => {};
  try {
    writeFileSync(statePath, JSON.stringify({ chain: [{ node: 'test-hook-pass', status: 'current' }], cursor: 0 }), 'utf-8');
    assert.equal(runNodeCli(['test-hook-pass', '--on', 'main'], { topologyPath: topoPath, cwd: dir }), 0);
    assert.equal(JSON.parse(readFileSync(statePath, 'utf-8')).chain[0].gatePassed, true, '成功 gate 应写凭据');

    writeFileSync(statePath, JSON.stringify({ chain: [{ node: 'test-hook-fail', status: 'current' }], cursor: 0 }), 'utf-8');
    assert.notEqual(runNodeCli(['test-hook-fail', '--on', 'main'], { topologyPath: topoPath, cwd: dir }), 0);
    assert.equal(JSON.parse(readFileSync(statePath, 'utf-8')).chain[0].gatePassed, undefined, '失败 gate 不得写凭据');
  } finally {
    console.log = oldLog;
    console.error = oldErr;
    if (oldFlowDir === undefined) delete process.env.KB_FLOW_DIR; else process.env.KB_FLOW_DIR = oldFlowDir;
    if (oldSession === undefined) delete process.env.KB_FLOW_SESSION; else process.env.KB_FLOW_SESSION = oldSession;
  }
  rmSync(dir, { recursive: true, force: true });
  ok('run-node hook gate 成功写凭据、失败不写');
} catch (e) { bad('run-node hook gate credential', e); }

// 32c) attention：未通过 hook gate 优先返回 gate，写凭据后退回其它模式
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbattention-gate-' + Date.now() + '-'));
  const topoPath = join(dir, 'topo.yaml');
  const flowDir = join(dir, 'flow');
  const session = 'gate-attention-session';
  const instanceDir = join(flowDir, session);
  const statePath = join(instanceDir, 'main.json');
  mkdirSync(instanceDir, { recursive: true });
  const modified = structuredClone(parseTopology());
  modified.cli.nodes = {
    ...modified.cli.nodes,
    'test-hook-gate': { kind: 'script', run: 'node -e "process.exit(0)"', gate: true, enforce: 'hook' },
  };
  writeFileSync(topoPath, stringifyYaml(modified), 'utf-8');
  writeFileSync(statePath, JSON.stringify({ chain: [{ node: 'test-hook-gate', status: 'current' }], cursor: 0 }), 'utf-8');
  const oldFlowDir = process.env.KB_FLOW_DIR;
  const oldSession = process.env.KB_FLOW_SESSION;
  const oldLog = console.log;
  process.env.KB_FLOW_DIR = flowDir;
  process.env.KB_FLOW_SESSION = session;
  try {
    const outputs = [];
    console.log = (...a) => outputs.push(a.join(' '));
    assert.equal(runAttentionCli([], { wantJson: true, topologyPath: topoPath }), 0);
    assert.deepEqual(JSON.parse(outputs.pop()), {
      mode: 'gate', instance: 'main', node: 'test-hook-gate', passed: false,
    });

    writeFileSync(statePath, JSON.stringify({ chain: [{ node: 'test-hook-gate', status: 'current', gatePassed: true }], cursor: 0 }), 'utf-8');
    assert.equal(runAttentionCli([], { wantJson: true, topologyPath: topoPath }), 0);
    assert.notEqual(JSON.parse(outputs.pop()).mode, 'gate', '凭据存在后不应继续 gate 模式');
  } finally {
    console.log = oldLog;
    if (oldFlowDir === undefined) delete process.env.KB_FLOW_DIR; else process.env.KB_FLOW_DIR = oldFlowDir;
    if (oldSession === undefined) delete process.env.KB_FLOW_SESSION; else process.env.KB_FLOW_SESSION = oldSession;
  }
  rmSync(dir, { recursive: true, force: true });
  ok('attention hook gate 优先级与通过退场');
} catch (e) { bad('attention hook gate', e); }

// 33) attention --json 空闲→menu 模式
// 空 KB_FLOW_DIR 下无实例 -> menu 模式
const runAttentionMenuTest = () => {
  const dir = mkdtempSync(join(tmpdir(), 'kbattention-menu-' + Date.now() + '-'));
  const session = 'menutest';
  const origFlowDir = process.env.KB_FLOW_DIR;
  const origSession = process.env.KB_FLOW_SESSION;
  process.env.KB_FLOW_DIR = dir;
  process.env.KB_FLOW_SESSION = session;
  try {
    const outputs = [];
    const oldLog = console.log;
    console.log = (...a) => outputs.push(a.join(' '));
    const code = runAttentionCli([], { wantJson: true });
    console.log = oldLog;
    assert.equal(code, 0);
    const j = JSON.parse(outputs[0]);
    assert.equal(j.mode, 'menu');
    assert.ok(Array.isArray(j.menu));
    assert.ok(j.menu.length > 0);
    assert.ok(j.menu.every((e) => typeof e.id === 'string' && typeof e.label === 'string'));
    ok('attention --json 空闲→menu 模式 mode==="menu"');
  } finally {
    process.env.KB_FLOW_DIR = origFlowDir;
    process.env.KB_FLOW_SESSION = origSession;
    rmSync(dir, { recursive: true, force: true });
  }
};
try { runAttentionMenuTest(); } catch (e) { bad('attention menu json', e); }

// 34) attention --json 存在僵实例→nudge 模式
// 造 fixture 实例文件，mtime 调至超阈值触发停滞
const runAttentionNudgeTest = () => {
  const dir = mkdtempSync(join(tmpdir(), 'kbattention-nudge-' + Date.now() + '-'));
  const session = 'nudgetest';
  const fixtureDir = join(dir, session);
  mkdirSync(fixtureDir, { recursive: true });
  // 写一个实例状态文件
  const statePayload = JSON.stringify({
    chain: [{ node: 'kb-recall', status: 'current' }, { node: 'kb-plan', status: 'pending' }],
    cursor: 0,
  });
  writeFileSync(join(fixtureDir, 'stuck-chain.json'), statePayload, 'utf-8');
  // 把 mtime 调到超阈值
  const past = new Date(Date.now() - ATTENTION_STALL_MS - 60000);
  utimesSync(join(fixtureDir, 'stuck-chain.json'), past, past);

  const origFlowDir = process.env.KB_FLOW_DIR;
  const origSession = process.env.KB_FLOW_SESSION;
  process.env.KB_FLOW_DIR = dir;
  process.env.KB_FLOW_SESSION = session;
  try {
    const outputs = [];
    const oldLog = console.log;
    console.log = (...a) => outputs.push(a.join(' '));
    const code = runAttentionCli([], { wantJson: true });
    console.log = oldLog;
    assert.equal(code, 0);
    const j = JSON.parse(outputs[0]);
    assert.equal(j.mode, 'nudge');
    assert.ok(Array.isArray(j.instances));
    assert.equal(j.instances.length, 1);
    assert.equal(j.instances[0].name, 'stuck-chain');
    // 确认 mtimeMs 是数字且代表旧时间
    assert.ok(typeof j.instances[0].mtimeMs === 'number');
    assert.ok(j.instances[0].mtimeMs < Date.now() - ATTENTION_STALL_MS);
    ok('attention --json 僵实例→nudge 模式 mode==="nudge" 含实例列表');
  } finally {
    process.env.KB_FLOW_DIR = origFlowDir;
    process.env.KB_FLOW_SESSION = origSession;
    rmSync(dir, { recursive: true, force: true });
  }
};
try { runAttentionNudgeTest(); } catch (e) { bad('attention nudge json', e); }

// 35) attention 非 JSON nudge 输出含实例名
// 与 34 相同 fixture 但无 --json
const runAttentionNudgeHumanTest = () => {
  const dir = mkdtempSync(join(tmpdir(), 'kbattention-nudge-h-' + Date.now() + '-'));
  const session = 'nudgehumantest';
  const fixtureDir = join(dir, session);
  mkdirSync(fixtureDir, { recursive: true });
  writeFileSync(join(fixtureDir, 'stuck-human.json'), JSON.stringify({
    chain: [{ node: 'kb-websearch', status: 'current' }],
    cursor: 0,
  }), 'utf-8');
  const past = new Date(Date.now() - ATTENTION_STALL_MS - 60000);
  utimesSync(join(fixtureDir, 'stuck-human.json'), past, past);

  const origFlowDir = process.env.KB_FLOW_DIR;
  const origSession = process.env.KB_FLOW_SESSION;
  process.env.KB_FLOW_DIR = dir;
  process.env.KB_FLOW_SESSION = session;
  try {
    const outputs = [];
    const oldLog = console.log;
    console.log = (...a) => outputs.push(a.join(' '));
    const code = runAttentionCli([], { wantJson: false });
    console.log = oldLog;
    assert.equal(code, 0);
    const allText = outputs.join('\n');
    assert.match(allText, /停滞/);
    assert.match(allText, /stuck-human/);
    assert.match(allText, /next\/amend/);
    ok('attention 非 JSON nudge 输出含实例名与 next/amend 提示');
  } finally {
    process.env.KB_FLOW_DIR = origFlowDir;
    process.env.KB_FLOW_SESSION = origSession;
    rmSync(dir, { recursive: true, force: true });
  }
};
try { runAttentionNudgeHumanTest(); } catch (e) { bad('attention nudge human', e); }

// 36) attention CLI 入口（进程级别测试）——空闲→menu
const runAttentionCliMenuTest = () => {
  const dir = mkdtempSync(join(tmpdir(), 'kbattention-cli-' + Date.now() + '-'));
  const session = 'climenutest';
  const env = { ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: session };
  try {
    const r = spawnSync(process.execPath, [cli, 'attention', '--json'], { encoding: 'utf-8', env });
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.equal(j.mode, 'menu');
    assert.ok(Array.isArray(j.menu));
    ok('attention CLI --json 进程级空闲→menu 模式');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
try { runAttentionCliMenuTest(); } catch (e) { bad('attention cli menu', e); }

// 51) reconcileTopology：README 对账仅认 13 路由场景，混入短路型噪声验证过滤；sub_modes 读 skills 桶
try {
  const syntheticScenarios = Array.from({ length: 13 }, (_, i) => ({
    id: `synth-${i}`,
    category: '任务型',
    label: `合成场景${i}`,
    signal: `sig-${i}`,
    signals: [`sig-${i}`],
    route_to: 'skill-a',
    sub_mode: null,
    default_depth: 'L1',
  }));
  const shortCircuitNoise = [
    { id: 'noise-short-1', category: '短路型', label: '噪声短路1', signals: ['noise-1'], route_to: 'skip' },
    { id: 'noise-short-2', category: '短路型', label: '噪声短路2', signals: ['noise-2'], route_to: 'skip' },
  ];
  const fixture = {
    skills: {
      'skill-a': {
        kind: 'skill', ref: 'skill-a', responsibility: 'r', io: 'io',
        constraint_dimension: 'x', entry_signals: ['e'], sub_modes: ['modeX'],
      },
    },
    cli: {
      router: 'test-router',
      flow: { machines: [] },
      scenarios: [...syntheticScenarios, ...shortCircuitNoise],
    },
  };
  const header = [
    '### 场景 → Skill 路由速查表',
    '',
    '| 场景 | 信号 | 路由到 | 子模式 | 默认深度 |',
    '| --- | --- | --- | --- | --- |',
  ];
  const rows = syntheticScenarios.map((s) => `| ${s.label} | ${s.signal} | ${s.route_to} | — | ${s.default_depth} |`);
  const readme = [...header, ...rows, ''].join('\n');
  const issues = reconcileTopology(fixture, {
    readme,
    chainsDoc: '',
    skillSubModes: { 'skill-a': ['modeX'] },
  });
  assert.deepEqual(issues, [], issues.join('\n'));
  ok('reconcileTopology 过滤短路型仅对账 13 路由场景、sub_modes 读 skills 桶（bucket-only fixture）');
} catch (e) { bad('reconcileTopology bucket-only', e); }

// ── CLI 入口消费方（scenarios/run-node/attention/chains catalog）bucket-only fixture ──
const BUCKET_ONLY_CLI_TOPOLOGY = {
  version: 2,
  skills: {},
  cli: {
    router: 'test-router',
    nodes: {
      'skill-a': { kind: 'script', run: 'node -e "process.exit(0)"' },
      'skill-gate': { kind: 'script', run: 'node -e "process.exit(0)"', gate: true, enforce: 'hook' },
    },
    flow: {
      machines: [{ id: 'chain-x', name: '链X', initial: 'skill-a', states: { 'skill-a': { next: 'skill-gate' }, 'skill-gate': { final: true } } }],
    },
    scenarios: [
      { id: 'short-a', category: '短路型', label: '短路A', signals: ['sig-short'], route_to: 'skip' },
      {
        id: 'normal-a', category: '任务型', label: '普通A', signal: 'sig-normal',
        signals: ['sig-normal'], route_to: 'skill-a', sub_mode: null, default_depth: 'L1',
      },
      {
        id: 'chained-a', category: '任务型', label: '链场景', signal: 'sig-chain',
        signals: ['sig-chain'], route_to: 'chain-x', sub_mode: null, default_depth: 'L2',
      },
    ],
  },
};

// 52) buildChainsCatalog：chains/nodes/l0 均从双桶取值（bucket-only fixture）
try {
  const catalog = buildChainsCatalog(BUCKET_ONLY_CLI_TOPOLOGY);
  assert.deepEqual(catalog.chains.map((c) => c.id), ['chain-x']);
  assert.deepEqual(catalog.nodes.map((n) => n.id).sort(), ['skill-a', 'skill-gate']);
  assert.deepEqual(catalog.l0.map((r) => r.id), ['short-a']);
  ok('buildChainsCatalog 从 skills / cli.flow.machines / cli.scenarios 短路型取值（bucket-only fixture）');
} catch (e) { bad('buildChainsCatalog bucket-only', e); }

// 53) instantiateChainFromTopology / listChainIds：从 cli.flow.machines 取值（bucket-only fixture，纯函数无需落盘）
try {
  assert.equal(instantiateChainFromTopology(BUCKET_ONLY_CLI_TOPOLOGY, 'chain-x'), 'skill-a,skill-gate');
  assert.deepEqual(listChainIds(BUCKET_ONLY_CLI_TOPOLOGY), ['chain-x']);
  ok('instantiateChainFromTopology/listChainIds 从 cli.flow.machines 取值（bucket-only fixture）');
} catch (e) { bad('kb-topology-flow bucket-only', e); }

// 54) kb-flow --chain 缺 id 时错误文案指向 cli.flow.machines（非旧 topology.chains）
try {
  const outputs = [];
  const oldErr = console.error;
  console.error = (...a) => outputs.push(a.join(' '));
  const code = runFlowCli(['start', '--chain']);
  console.error = oldErr;
  assert.equal(code, 1);
  assert.ok(outputs.some((l) => l.includes('cli.flow.machines')), outputs.join('\n'));
  ok('kb-flow --chain 缺 id 错误文案指向 cli.flow.machines');
} catch (e) { bad('kb-flow chain error text', e); }

// CLI 入口（scenarios/run-node/attention）须经 loadTopology 读盘，故落一个 bucket-only 临时拓扑文件复用。
{
  const bucketDir = mkdtempSync(join(tmpdir(), 'kbbucket-' + Date.now() + '-'));
  const bucketTopoPath = join(bucketDir, 'bucket-topology.yaml');
  writeFileSync(bucketTopoPath, stringifyYaml(BUCKET_ONLY_CLI_TOPOLOGY), 'utf-8');

  // 55) scenarios 菜单：从 cli.scenarios 取值并过滤短路型
  try {
    const outputs = [];
    const oldLog = console.log;
    console.log = (...a) => outputs.push(a.join(' '));
    const code = runScenariosCli([], { wantJson: true, topologyPath: bucketTopoPath });
    console.log = oldLog;
    assert.equal(code, 0);
    const j = JSON.parse(outputs[0]);
    assert.deepEqual(j.map((s) => s.id).sort(), ['chained-a', 'normal-a']);
    ok('scenarios 菜单从 cli.scenarios 取值并过滤短路型（bucket-only fixture）');
  } catch (e) { bad('scenarios menu bucket-only', e); }

  // 56) scenario 详情单跳：从 skills 双桶取节点 kind
  try {
    const outputs = [];
    const oldLog = console.log;
    console.log = (...a) => outputs.push(a.join(' '));
    const code = runScenarioCli(['normal-a', '--json'], { wantJson: true, topologyPath: bucketTopoPath });
    console.log = oldLog;
    assert.equal(code, 0);
    const j = JSON.parse(outputs[0]);
    assert.equal(j.id, 'normal-a');
    assert.deepEqual(j.chain.map((c) => c.id), ['skill-a']);
    assert.equal(j.chain[0].kind, 'script');
    assert.deepEqual(j.next_action, {
      type: 'run_node',
      command: 'x-kb run-node skill-a',
    });
    ok('scenario 详情单跳从 skills 双桶取值（bucket-only fixture）');
  } catch (e) { bad('scenario detail single-hop bucket-only', e); }

  // 57) scenario 详情多跳：编排链由 route_to 展开 cli.flow.machines（替代已废的 scenario.chain 字段）
  try {
    const outputs = [];
    const oldLog = console.log;
    console.log = (...a) => outputs.push(a.join(' '));
    const code = runScenarioCli(['chained-a', '--json'], { wantJson: true, topologyPath: bucketTopoPath });
    console.log = oldLog;
    assert.equal(code, 0);
    const j = JSON.parse(outputs[0]);
    assert.deepEqual(j.chain.map((c) => c.id), ['skill-a', 'skill-gate']);
    assert.equal(j.chain[1].kind, 'script');
    ok('scenario 详情多跳编排链从 cli.flow.machines 展开（bucket-only fixture）');
  } catch (e) { bad('scenario detail chained bucket-only', e); }

  // 57b) scenario 多跳纯 prompt（无 script/gate/branches）→ consume_nodes 批量披露全部节点（不再强制 flow_start）
  try {
    const HOOKFREE_MULTIPROMPT = {
      version: 2,
      skills: {},
      cli: {
        router: 'test-router',
        nodes: {
          'p-one': { kind: 'prompt', payload: '第一步提示内容' },
          'p-two': { kind: 'prompt', payload: '第二步提示内容' },
        },
        flow: {
          machines: [{ id: 'prompt-chain', name: '纯披露链', initial: 'p-one', states: { 'p-one': { next: 'p-two' }, 'p-two': { final: true } } }],
        },
        scenarios: [
          { id: 'batch-a', category: '任务型', label: '批量披露场景', route_to: 'prompt-chain' },
        ],
      },
    };
    const dir = mkdtempSync(join(tmpdir(), 'kbbatch-' + Date.now() + '-'));
    const topo = join(dir, 'batch-topology.yaml');
    writeFileSync(topo, stringifyYaml(HOOKFREE_MULTIPROMPT), 'utf-8');
    const outputs = [];
    const oldLog = console.log;
    console.log = (...a) => outputs.push(a.join(' '));
    const code = runScenarioCli(['batch-a', '--json'], { wantJson: true, topologyPath: topo });
    console.log = oldLog;
    assert.equal(code, 0, outputs.join('\n'));
    const j = JSON.parse(outputs[0]);
    assert.deepEqual(j.chain.map((c) => c.id), ['p-one', 'p-two']);
    assert.equal(j.next_action.type, 'consume_nodes');
    assert.deepEqual(j.next_action.nodes.map((n) => n.id), ['p-one', 'p-two']);
    assert.equal(j.next_action.nodes[0].payload, '第一步提示内容');
    assert.equal(j.next_action.nodes[1].payload, '第二步提示内容');
    rmSync(dir, { recursive: true, force: true });
    ok('scenario 多跳纯 prompt → consume_nodes 批量披露（无 script/gate 不强制 flow）');
  } catch (e) { bad('scenario multi-prompt consume_nodes', e); }

  // 58) run-node：从 skills 双桶取节点
  try {
    const outputs = [];
    const oldLog = console.log;
    const oldErr = console.error;
    console.log = (...a) => outputs.push(a.join(' '));
    console.error = (...a) => outputs.push(a.join(' '));
    const code = runNodeCli(['skill-a'], { topologyPath: bucketTopoPath });
    console.log = oldLog;
    console.error = oldErr;
    assert.equal(code, 0, outputs.join('\n'));
    ok('run-node 从 skills 双桶取节点（bucket-only fixture）');
  } catch (e) { bad('run-node bucket-only', e); }

  // 59) attention：hook gate 节点从 skills 双桶识别
  try {
    const dir = mkdtempSync(join(tmpdir(), 'kbattention-bucket-' + Date.now() + '-'));
    const session = 'bucket-attention';
    const instDir = join(dir, session);
    mkdirSync(instDir, { recursive: true });
    writeFileSync(join(instDir, 'main.json'), JSON.stringify({ chain: [{ node: 'skill-gate', status: 'current' }], cursor: 0 }), 'utf-8');
    const oldFlowDir = process.env.KB_FLOW_DIR;
    const oldSession = process.env.KB_FLOW_SESSION;
    process.env.KB_FLOW_DIR = dir;
    process.env.KB_FLOW_SESSION = session;
    const outputs = [];
    const oldLog = console.log;
    console.log = (...a) => outputs.push(a.join(' '));
    try {
      const code = runAttentionCli([], { wantJson: true, topologyPath: bucketTopoPath });
      assert.equal(code, 0);
      const j = JSON.parse(outputs.pop());
      assert.deepEqual(j, { mode: 'gate', instance: 'main', node: 'skill-gate', passed: false });
    } finally {
      console.log = oldLog;
      if (oldFlowDir === undefined) delete process.env.KB_FLOW_DIR; else process.env.KB_FLOW_DIR = oldFlowDir;
      if (oldSession === undefined) delete process.env.KB_FLOW_SESSION; else process.env.KB_FLOW_SESSION = oldSession;
      rmSync(dir, { recursive: true, force: true });
    }
    ok('attention 从 skills 双桶识别 hook gate 节点（bucket-only fixture）');
  } catch (e) { bad('attention gate bucket-only', e); }

  // 60) attention menu 模式：从 cli.scenarios 取值并过滤短路型
  try {
    const dir = mkdtempSync(join(tmpdir(), 'kbattention-bucket-menu-' + Date.now() + '-'));
    const session = 'bucket-attention-menu';
    const oldFlowDir = process.env.KB_FLOW_DIR;
    const oldSession = process.env.KB_FLOW_SESSION;
    process.env.KB_FLOW_DIR = dir;
    process.env.KB_FLOW_SESSION = session;
    const outputs = [];
    const oldLog = console.log;
    console.log = (...a) => outputs.push(a.join(' '));
    try {
      const code = runAttentionCli([], { wantJson: true, topologyPath: bucketTopoPath });
      assert.equal(code, 0);
      const j = JSON.parse(outputs[0]);
      assert.equal(j.mode, 'menu');
      assert.deepEqual(j.menu.map((m) => m.id).sort(), ['chained-a', 'normal-a']);
    } finally {
      console.log = oldLog;
      if (oldFlowDir === undefined) delete process.env.KB_FLOW_DIR; else process.env.KB_FLOW_DIR = oldFlowDir;
      if (oldSession === undefined) delete process.env.KB_FLOW_SESSION; else process.env.KB_FLOW_SESSION = oldSession;
      rmSync(dir, { recursive: true, force: true });
    }
    ok('attention menu 模式从 cli.scenarios 取值并过滤短路型（bucket-only fixture）');
  } catch (e) { bad('attention menu bucket-only', e); }

  rmSync(bucketDir, { recursive: true, force: true });
}

// ── cli.enable 总闸 + per-scenario 过滤（B2：attention / scenarios / chains 消费方门控）──
// fixture 均由 BUCKET_ONLY_CLI_TOPOLOGY 派生：DISABLED 总闸关闭；PER_SCENARIO 仅 normal-a 关闭；
// SHORT_CIRCUIT_DISABLED 仅短路型 short-a 关闭（用于 chains l0 per-scenario 用例）。
const DISABLED_CLI_TOPOLOGY = structuredClone(BUCKET_ONLY_CLI_TOPOLOGY);
DISABLED_CLI_TOPOLOGY.cli.enable = false;

const PER_SCENARIO_DISABLED_CLI_TOPOLOGY = structuredClone(BUCKET_ONLY_CLI_TOPOLOGY);
PER_SCENARIO_DISABLED_CLI_TOPOLOGY.cli.scenarios.find((s) => s.id === 'normal-a').enable = false;

const SHORT_CIRCUIT_DISABLED_CLI_TOPOLOGY = structuredClone(BUCKET_ONLY_CLI_TOPOLOGY);
SHORT_CIRCUIT_DISABLED_CLI_TOPOLOGY.cli.scenarios.find((s) => s.id === 'short-a').enable = false;

// 61) attention 总闸：cli.enable:false → json {mode:'disabled'}，human 零输出，均返回 0
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbenable-attention-' + Date.now() + '-'));
  const topoPath = join(dir, 'disabled-topology.yaml');
  writeFileSync(topoPath, stringifyYaml(DISABLED_CLI_TOPOLOGY), 'utf-8');
  const flowDir = join(dir, 'flow');
  const session = 'enable-disabled-attention';
  const oldFlowDir = process.env.KB_FLOW_DIR;
  const oldSession = process.env.KB_FLOW_SESSION;
  process.env.KB_FLOW_DIR = flowDir;
  process.env.KB_FLOW_SESSION = session;
  const outputs = [];
  const oldLog = console.log;
  console.log = (...a) => outputs.push(a.join(' '));
  try {
    const code = runAttentionCli([], { wantJson: true, topologyPath: topoPath });
    assert.equal(code, 0);
    assert.equal(outputs.length, 1);
    assert.deepEqual(JSON.parse(outputs[0]), { mode: 'disabled' });

    outputs.length = 0;
    const codeHuman = runAttentionCli([], { wantJson: false, topologyPath: topoPath });
    assert.equal(codeHuman, 0);
    assert.equal(outputs.length, 0, 'human 模式 disabled 应零输出');
  } finally {
    console.log = oldLog;
    if (oldFlowDir === undefined) delete process.env.KB_FLOW_DIR; else process.env.KB_FLOW_DIR = oldFlowDir;
    if (oldSession === undefined) delete process.env.KB_FLOW_SESSION; else process.env.KB_FLOW_SESSION = oldSession;
    rmSync(dir, { recursive: true, force: true });
  }
  ok('attention cli.enable:false 总闸：json {mode:disabled}，human 零输出（第一次 session 零场景召回）');
} catch (e) { bad('attention enable gate', e); }

// 62) attention per-scenario：enabled 总闸 + normal-a 场景 enable:false → menu 剔除该场景 id
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbenable-attention-scn-' + Date.now() + '-'));
  const topoPath = join(dir, 'per-scenario-topology.yaml');
  writeFileSync(topoPath, stringifyYaml(PER_SCENARIO_DISABLED_CLI_TOPOLOGY), 'utf-8');
  const flowDir = join(dir, 'flow');
  const session = 'enable-per-scenario-attention';
  const oldFlowDir = process.env.KB_FLOW_DIR;
  const oldSession = process.env.KB_FLOW_SESSION;
  process.env.KB_FLOW_DIR = flowDir;
  process.env.KB_FLOW_SESSION = session;
  const outputs = [];
  const oldLog = console.log;
  console.log = (...a) => outputs.push(a.join(' '));
  try {
    const code = runAttentionCli([], { wantJson: true, topologyPath: topoPath });
    assert.equal(code, 0);
    const j = JSON.parse(outputs[0]);
    assert.equal(j.mode, 'menu');
    assert.deepEqual(j.menu.map((m) => m.id), ['chained-a']);
  } finally {
    console.log = oldLog;
    if (oldFlowDir === undefined) delete process.env.KB_FLOW_DIR; else process.env.KB_FLOW_DIR = oldFlowDir;
    if (oldSession === undefined) delete process.env.KB_FLOW_SESSION; else process.env.KB_FLOW_SESSION = oldSession;
    rmSync(dir, { recursive: true, force: true });
  }
  ok('attention per-scenario enable:false 菜单剔除该场景');
} catch (e) { bad('attention per-scenario gate', e); }

// 63) scenarios 菜单总闸：cli.enable:false → json []，human 零输出
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbenable-scenarios-' + Date.now() + '-'));
  const topoPath = join(dir, 'disabled-topology.yaml');
  writeFileSync(topoPath, stringifyYaml(DISABLED_CLI_TOPOLOGY), 'utf-8');
  const outputs = [];
  const oldLog = console.log;
  console.log = (...a) => outputs.push(a.join(' '));
  try {
    const code = runScenariosCli([], { wantJson: true, topologyPath: topoPath });
    assert.equal(code, 0);
    assert.deepEqual(JSON.parse(outputs[0]), []);

    outputs.length = 0;
    const codeHuman = runScenariosCli([], { wantJson: false, topologyPath: topoPath });
    assert.equal(codeHuman, 0);
    assert.equal(outputs.length, 0, 'human 模式 disabled 应零输出');
  } finally {
    console.log = oldLog;
    rmSync(dir, { recursive: true, force: true });
  }
  ok('scenarios cli.enable:false → json []，human 零输出');
} catch (e) { bad('scenarios enable gate', e); }

// 64) scenarios 菜单 per-scenario：normal-a enable:false → 菜单剔除
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbenable-scenarios-scn-' + Date.now() + '-'));
  const topoPath = join(dir, 'per-scenario-topology.yaml');
  writeFileSync(topoPath, stringifyYaml(PER_SCENARIO_DISABLED_CLI_TOPOLOGY), 'utf-8');
  const outputs = [];
  const oldLog = console.log;
  console.log = (...a) => outputs.push(a.join(' '));
  try {
    const code = runScenariosCli([], { wantJson: true, topologyPath: topoPath });
    assert.equal(code, 0);
    assert.deepEqual(JSON.parse(outputs[0]).map((s) => s.id), ['chained-a']);
  } finally {
    console.log = oldLog;
    rmSync(dir, { recursive: true, force: true });
  }
  ok('scenarios 菜单 per-scenario enable:false 剔除该场景');
} catch (e) { bad('scenarios per-scenario gate', e); }

// 65) scenario 定位总闸：cli.enable:false → 返回 1，json {ok:false,disabled:true}，human 含「禁用」
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbenable-scenario-' + Date.now() + '-'));
  const topoPath = join(dir, 'disabled-topology.yaml');
  writeFileSync(topoPath, stringifyYaml(DISABLED_CLI_TOPOLOGY), 'utf-8');
  const outputs = [];
  const oldLog = console.log;
  const oldErr = console.error;
  console.log = (...a) => outputs.push({ stream: 'out', text: a.join(' ') });
  console.error = (...a) => outputs.push({ stream: 'err', text: a.join(' ') });
  try {
    const code = runScenarioCli(['normal-a', '--json'], { wantJson: true, topologyPath: topoPath });
    assert.equal(code, 1);
    const outText = outputs.filter((o) => o.stream === 'out').map((o) => o.text).join('\n');
    const j = JSON.parse(outText);
    assert.equal(j.ok, false);
    assert.equal(j.disabled, true);

    outputs.length = 0;
    const codeHuman = runScenarioCli(['normal-a'], { wantJson: false, topologyPath: topoPath });
    assert.equal(codeHuman, 1);
    const allText = outputs.map((o) => o.text).join('\n');
    assert.match(allText, /(禁用|disabled)/);
  } finally {
    console.log = oldLog;
    console.error = oldErr;
    rmSync(dir, { recursive: true, force: true });
  }
  ok('scenario 定位 cli.enable:false → 返回 1，含禁用/disabled 文案');
} catch (e) { bad('scenario enable gate', e); }

// 66) scenario 定位 per-scenario：总闸 enabled 但目标场景 normal-a enable:false → 未找到（不在候选）
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbenable-scenario-scn-' + Date.now() + '-'));
  const topoPath = join(dir, 'per-scenario-topology.yaml');
  writeFileSync(topoPath, stringifyYaml(PER_SCENARIO_DISABLED_CLI_TOPOLOGY), 'utf-8');
  const outputs = [];
  const oldErr = console.error;
  console.error = (...a) => outputs.push(a.join(' '));
  try {
    const code = runScenarioCli(['normal-a'], { wantJson: false, topologyPath: topoPath });
    assert.equal(code, 1);
    assert.ok(outputs.some((l) => l.includes('未找到场景')));
  } finally {
    console.error = oldErr;
    rmSync(dir, { recursive: true, force: true });
  }
  ok('scenario 定位：目标场景 enable:false → 未找到（不在候选）');
} catch (e) { bad('scenario per-scenario gate', e); }

// 67) chains 目录 l0 per-scenario：short-a（短路型）enable:false → l0 剔除；chains/nodes 结构面不受影响
try {
  const catalog = buildChainsCatalog(SHORT_CIRCUIT_DISABLED_CLI_TOPOLOGY);
  assert.deepEqual(catalog.l0, []);
  assert.deepEqual(catalog.chains.map((c) => c.id), ['chain-x']);
  assert.deepEqual(catalog.nodes.map((n) => n.id).sort(), ['skill-a', 'skill-gate']);
  ok('buildChainsCatalog per-scenario enable:false 剔除该短路场景，machines/nodes 不受影响');
} catch (e) { bad('chains l0 per-scenario gate', e); }

// 68) chains 目录 l0 总闸：cli.enable:false → l0 为空，但 chains（machines）与 nodes 仍在
try {
  const catalog = buildChainsCatalog(DISABLED_CLI_TOPOLOGY);
  assert.deepEqual(catalog.l0, []);
  assert.deepEqual(catalog.chains.map((c) => c.id), ['chain-x']);
  assert.deepEqual(catalog.nodes.map((n) => n.id).sort(), ['skill-a', 'skill-gate']);
  ok('buildChainsCatalog cli.enable:false → l0 为空，chains/nodes 仍在');
} catch (e) { bad('chains l0 enable gate', e); }

// ── node 配置动词族测试 ──

// 37) node add prompt 节点 → round-trip：add → validate 通过 → 确在文件中 → rm 还原
// 使用临时拓扑文件隔离，不污染真实仓库 .kb-topology.example.yaml
{
  const testName = 'node add prompt round-trip';
  try {
    const dir = mkdtempSync(join(tmpdir(), 'kbnode-' + Date.now() + '-'));
    const topo = join(dir, 'test-topology.yaml');
    const tempKbRoot = join(dir, 'kb-root');
    writeFileSync(topo, readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');
    const originalLen = Object.keys(parseTopology(topo).cli.nodes ?? {}).length;

    // add prompt node
    const codeAdd = runNodeConfigCli([
      'add', 'my-test-prompt', '--kind', 'prompt', '--payload', '测试用 prompt 文本',
    ], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.equal(codeAdd, 0, 'add 应返回 0');

    const updated = parseTopology(topo);
    assert.ok(updated.cli.nodes['my-test-prompt'], 'my-test-prompt 应在 cli.nodes 中');
    assert.equal(updated.cli.nodes['my-test-prompt'].kind, 'prompt');
    assert.equal(updated.cli.nodes['my-test-prompt'].payload, '测试用 prompt 文本');
    assert.equal(Object.keys(updated.cli.nodes).length, originalLen + 1, '节点数应增 1');

    // rm prompt node
    const codeRm = runNodeConfigCli(['rm', 'my-test-prompt'], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.equal(codeRm, 0, 'rm 应返回 0');

    const restored = parseTopology(topo);
    assert.equal(restored.cli.nodes['my-test-prompt'], undefined, 'my-test-prompt 应已被删除');
    assert.equal(Object.keys(restored.cli.nodes).length, originalLen, '节点数应恢复');

    rmSync(dir, { recursive: true, force: true });
    ok(testName);
  } catch (e) { bad(testName, e); }
}

// 38) node rm 必需 skill 成员被拒
{
  const testName = 'node rm member id rejected';
  try {
    const dir = mkdtempSync(join(tmpdir(), 'kbnode-' + Date.now() + '-'));
    const topo = join(dir, 'test-topology.yaml');
    const tempKbRoot = join(dir, 'kb-root');
    writeFileSync(topo, readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');

    const code = runNodeConfigCli(['rm', 'kb-recall'], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.notEqual(code, 0, 'rm 成员应返回非零');

    rmSync(dir, { recursive: true, force: true });
    ok(testName);
  } catch (e) { bad(testName, e); }
}

// 39) script node --gate 但无 --enforce → 内存校验拦下不落盘
{
  const testName = 'node add script gate no enforce blocked by validation';
  try {
    const dir = mkdtempSync(join(tmpdir(), 'kbnode-' + Date.now() + '-'));
    const topo = join(dir, 'test-topology.yaml');
    const tempKbRoot = join(dir, 'kb-root');
    const original = readFileSync(baseTopologyPath, 'utf-8');
    writeFileSync(topo, original, 'utf-8');

    const code = runNodeConfigCli([
      'add', 'bad-script', '--kind', 'script', '--run', 'echo hi', '--gate',
    ], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.notEqual(code, 0, '校验失败应返回非零');

    const after = readFileSync(topo, 'utf-8');
    assert.equal(after, original, '校验失败不应落盘');

    rmSync(dir, { recursive: true, force: true });
    ok(testName);
  } catch (e) { bad(testName, e); }
}

// 40) node add script gate + enforce → 正例通过
{
  const testName = 'node add script with gate+enforce pass';
  try {
    const dir = mkdtempSync(join(tmpdir(), 'kbnode-' + Date.now() + '-'));
    const topo = join(dir, 'test-topology.yaml');
    const tempKbRoot = join(dir, 'kb-root');
    writeFileSync(topo, readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');

    const code = runNodeConfigCli([
      'add', 'ok-script', '--kind', 'script', '--run', 'node -e "process.exit(0)"', '--gate', '--enforce', 'soft',
    ], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.equal(code, 0, 'add 应返回 0');

    const updated = parseTopology(topo);
    assert.equal(updated.cli.nodes['ok-script'].kind, 'script');
    assert.equal(updated.cli.nodes['ok-script'].gate, true);
    assert.equal(updated.cli.nodes['ok-script'].enforce, 'soft');

    rmSync(dir, { recursive: true, force: true });
    ok(testName);
  } catch (e) { bad(testName, e); }
}

// 41) node add 重复 id 报错
{
  const testName = 'node add duplicate id rejected';
  try {
    const dir = mkdtempSync(join(tmpdir(), 'kbnode-' + Date.now() + '-'));
    const topo = join(dir, 'test-topology.yaml');
    const tempKbRoot = join(dir, 'kb-root');
    const original = readFileSync(baseTopologyPath, 'utf-8');
    writeFileSync(topo, original, 'utf-8');

    // 添加一个临时节点
    const codeAdd = runNodeConfigCli([
      'add', 'dup-test', '--kind', 'prompt', '--payload', 'test',
    ], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.equal(codeAdd, 0);

    // 再次添加同一 id 应报错
    const codeAddAgain = runNodeConfigCli([
      'add', 'dup-test', '--kind', 'prompt', '--payload', 'again',
    ], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.notEqual(codeAddAgain, 0, '重复 id 应返回非零');

    rmSync(dir, { recursive: true, force: true });
    ok(testName);
  } catch (e) { bad(testName, e); }
}

// 42) node add prompt(--path) 与 script 类型
{
  const testName = 'node add kinds (prompt-path+script)';
  try {
    const dir = mkdtempSync(join(tmpdir(), 'kbnode-' + Date.now() + '-'));
    const topo = join(dir, 'test-topology.yaml');
    const tempKbRoot = join(dir, 'kb-root');
    writeFileSync(topo, readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');

    // prompt node with --path
    const codePath = runNodeConfigCli([
      'add', 'my-frag', '--kind', 'prompt', '--path', 'docs/fragments/x.md',
    ], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.equal(codePath, 0);
    assert.equal(parseTopology(topo).cli.nodes['my-frag'].path, 'docs/fragments/x.md');

    // 同时给 --payload 与 --path → 失败
    const codeBoth = runNodeConfigCli([
      'add', 'my-both', '--kind', 'prompt', '--payload', 'x', '--path', 'y.md',
    ], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.notEqual(codeBoth, 0, 'prompt 同时给 payload+path 应失败');

    // 两者都缺 → 失败
    const codeNeither = runNodeConfigCli([
      'add', 'my-none', '--kind', 'prompt',
    ], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.notEqual(codeNeither, 0, 'prompt 缺 payload/path 应失败');

    // script node with gate+enforce
    const codeScript = runNodeConfigCli([
      'add', 'my-script', '--kind', 'script', '--run', 'npm test', '--gate', '--enforce', 'hook',
    ], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.equal(codeScript, 0);
    assert.equal(parseTopology(topo).cli.nodes['my-script'].run, 'npm test');
    assert.equal(parseTopology(topo).cli.nodes['my-script'].gate, true);
    assert.equal(parseTopology(topo).cli.nodes['my-script'].enforce, 'hook');

    // cleanup
    runNodeConfigCli(['rm', 'my-frag'], { topologyPath: topo, kbRoot: tempKbRoot });
    runNodeConfigCli(['rm', 'my-script'], { topologyPath: topo, kbRoot: tempKbRoot });

    rmSync(dir, { recursive: true, force: true });
    ok(testName);
  } catch (e) { bad(testName, e); }
}

// 43) node edit: 改已有节点的 payload
{
  const testName = 'node edit existing node';
  try {
    const dir = mkdtempSync(join(tmpdir(), 'kbnode-' + Date.now() + '-'));
    const topo = join(dir, 'test-topology.yaml');
    const tempKbRoot = join(dir, 'kb-root');
    writeFileSync(topo, readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');

    // add a prompt node
    runNodeConfigCli([
      'add', 'editable', '--kind', 'prompt', '--payload', 'original',
    ], { topologyPath: topo, kbRoot: tempKbRoot });

    // edit its payload
    const codeEdit = runNodeConfigCli([
      'edit', 'editable', '--payload', 'modified',
    ], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.equal(codeEdit, 0);
    assert.equal(parseTopology(topo).cli.nodes['editable'].payload, 'modified');

    // cleanup
    runNodeConfigCli(['rm', 'editable'], { topologyPath: topo, kbRoot: tempKbRoot });
    rmSync(dir, { recursive: true, force: true });
    ok(testName);
  } catch (e) { bad(testName, e); }
}

// 44) node edit 不存在 id 报错
{
  const testName = 'node edit nonexistent id rejected';
  try {
    const dir = mkdtempSync(join(tmpdir(), 'kbnode-' + Date.now() + '-'));
    const topo = join(dir, 'test-topology.yaml');
    const tempKbRoot = join(dir, 'kb-root');
    writeFileSync(topo, readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');

    const code = runNodeConfigCli([
      'edit', 'does-not-exist', '--payload', 'x',
    ], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.notEqual(code, 0, '不存在 id 应返回非零');

    rmSync(dir, { recursive: true, force: true });
    ok(testName);
  } catch (e) { bad(testName, e); }
}

// 45) discoverSkillDirs 约定发现：skills-def/ 下含 SKILLS.md 的目录，纠正旧 SKILLS 硬编码数组的漂移
try {
  const { discoverSkillDirs } = await import('../cli/kb-check-routing.mjs');
  const dirs = discoverSkillDirs(join(kbRoot, 'skills-def', 'skills'));
  assert.ok(dirs.includes('kb-ext-deepwiki'));  // 旧 SKILLS 数组遗漏的
  assert.ok(dirs.includes('kb-routing'));
  ok(`discoverSkillDirs 约定发现 ${dirs.length} 个 skill 目录`);
} catch (e) { bad('discoverSkillDirs', e); }

// 46) enable/disable round-trip：写运行时 cli.enable，不动 base
{
  const testName = 'toggle enable/disable round-trip';
  try {
    const dir = mkdtempSync(join(tmpdir(), 'kbtoggle-' + Date.now() + '-'));
    const topo = join(dir, 'test-topology.yaml');
    writeFileSync(topo, readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');

    const codeOff = runToggleCli(false, { topologyPath: topo });
    assert.equal(codeOff, 0, 'disable 应返回 0');
    assert.equal(parseTopology(topo).cli.enable, false, 'disable 后 cli.enable 应为 false');

    const codeOn = runToggleCli(true, { topologyPath: topo });
    assert.equal(codeOn, 0, 'enable 应返回 0');
    assert.equal(parseTopology(topo).cli.enable, true, 'enable 后 cli.enable 应为 true');

    rmSync(dir, { recursive: true, force: true });
    ok(testName);
  } catch (e) { bad(testName, e); }
}

// 46b) toggle 作用于「真 extends 运行时文件」——load 展开后 cli.enable 反映（Critical 原始失败场景回归）
// 回归：mergeCli 曾丢 cli.enable，致对 extends:base 的运行时文件 disable「假成功」失效。
{
  const testName = 'toggle on extends-based runtime file propagates cli.enable';
  try {
    const dir = mkdtempSync(join(tmpdir(), 'kbtoggle-ext-' + Date.now() + '-'));
    const baseCopy = join(dir, 'base.yaml');
    const runtime = join(dir, 'runtime.yaml');
    writeFileSync(baseCopy, readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');
    // 运行时文件 = extends base + 只有增量（推荐的官方形态）
    writeFileSync(runtime, 'extends: ./base.yaml\nversion: 2\nskills: {}\ncli:\n  flow:\n    machines: []\n  scenarios: []\n', 'utf-8');

    const codeOff = runToggleCli(false, { topologyPath: runtime });
    assert.equal(codeOff, 0, 'disable extends 运行时文件应返回 0');
    // 关键：经 extends 展开后 cli.enable 仍为 false（旧 mergeCli 会丢成 undefined）
    assert.equal(parseTopology(runtime).cli.enable, false, 'extends 展开后 cli.enable 应反映 false');
    assert.equal(isKbEnabled(parseTopology(runtime)), false, 'isKbEnabled 应为 false');

    const codeOn = runToggleCli(true, { topologyPath: runtime });
    assert.equal(codeOn, 0, 'enable extends 运行时文件应返回 0');
    assert.equal(parseTopology(runtime).cli.enable, true, 'extends 展开后 cli.enable 应反映 true');
    assert.equal(isKbEnabled(parseTopology(runtime)), true, 'isKbEnabled 应为 true');

    rmSync(dir, { recursive: true, force: true });
    ok(testName);
  } catch (e) { bad(testName, e); }
}

// 47) toggle 幂等且结构保留：skills/flow.machines/scenarios 不变、头注释保留
{
  const testName = 'toggle preserves structure and comments';
  try {
    const dir = mkdtempSync(join(tmpdir(), 'kbtoggle-' + Date.now() + '-'));
    const topo = join(dir, 'test-topology.yaml');
    writeFileSync(topo, readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');
    const before = parseTopology(topo);

    const code = runToggleCli(false, { topologyPath: topo });
    assert.equal(code, 0);
    const after = parseTopology(topo);

    assert.deepEqual(Object.keys(after.skills).sort(), Object.keys(before.skills).sort(), 'skills 应不变');
    assert.deepEqual(
      after.cli.flow.machines.map((m) => m.id).sort(),
      before.cli.flow.machines.map((m) => m.id).sort(),
      'flow.machines 应不变',
    );
    assert.deepEqual(
      after.cli.scenarios.map((s) => s.id).sort(),
      before.cli.scenarios.map((s) => s.id).sort(),
      'scenarios 应不变',
    );

    const text = readFileSync(topo, 'utf-8');
    assert.match(text, /scenarios 顺序即匹配优先级/, '头注释应保留');

    rmSync(dir, { recursive: true, force: true });
    ok(testName);
  } catch (e) { bad(testName, e); }
}

// 48) toggle 缺 cli 段 → 返回 1 且不写坏
{
  const testName = 'toggle rejects file missing cli section';
  try {
    const dir = mkdtempSync(join(tmpdir(), 'kbtoggle-' + Date.now() + '-'));
    const topo = join(dir, 'test-topology.yaml');
    const malformed = 'version: 2\nskills: {}\n';
    writeFileSync(topo, malformed, 'utf-8');

    const code = runToggleCli(true, { topologyPath: topo });
    assert.notEqual(code, 0, '缺 cli 段应返回非零');
    assert.equal(readFileSync(topo, 'utf-8'), malformed, '缺 cli 段不应写坏文件');

    rmSync(dir, { recursive: true, force: true });
    ok(testName);
  } catch (e) { bad(testName, e); }
}

// 49) trace-on/off round-trip：runToggleCli 参数化 keyPath 写运行时 cli.trace.enable，且经 extends 存活
{
  const testName = 'trace-on/off round-trip writes cli.trace.enable (+ extends survival)';
  try {
    const opts = { keyPath: ['cli', 'trace', 'enable'], label: 'KB 召回 trace' };
    // (a) 整份 base 拷贝
    const dir = mkdtempSync(join(tmpdir(), 'kbtrace-toggle-' + Date.now() + '-'));
    const topo = join(dir, 'test-topology.yaml');
    writeFileSync(topo, readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');
    assert.equal(runToggleCli(true, { ...opts, topologyPath: topo }), 0, 'trace-on 应返回 0');
    assert.equal(parseTopology(topo).cli.trace.enable, true, 'trace-on 后 cli.trace.enable 应为 true');
    assert.equal(runToggleCli(false, { ...opts, topologyPath: topo }), 0, 'trace-off 应返回 0');
    assert.equal(parseTopology(topo).cli.trace.enable, false, 'trace-off 后应为 false');

    // (b) extends 运行时文件（消费方官方形态）：展开后 cli.trace.enable 反映（mergeCli 存活回归）
    const baseCopy = join(dir, 'base.yaml');
    const runtime = join(dir, 'runtime.yaml');
    writeFileSync(baseCopy, readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');
    writeFileSync(runtime, 'extends: ./base.yaml\nversion: 2\nskills: {}\ncli:\n  flow:\n    machines: []\n  scenarios: []\n', 'utf-8');
    assert.equal(runToggleCli(true, { ...opts, topologyPath: runtime }), 0, 'trace-on extends 运行时应返回 0');
    assert.equal(parseTopology(runtime).cli.trace.enable, true, 'extends 展开后 cli.trace.enable 应反映 true（mergeCli 存活）');

    rmSync(dir, { recursive: true, force: true });
    ok(testName);
  } catch (e) { bad(testName, e); }
}

// 50) E2E：x-kb scenarios 子进程 → trace 追加，主动(manual) vs 被动(hook) 归因清晰可分；关闭态不写
{
  const testName = 'recall trace E2E: manual vs hook source attribution + disabled no-op';
  try {
    // 运行时 .kb-topology.yaml：extends 绝对 base + 开 trace，落盘到显式 path
    const dir = mkdtempSync(join(tmpdir(), 'kbtrace-e2e-' + Date.now() + '-'));
    const tracefile = join(dir, 'recall-trace.jsonl');
    const cfg = join(dir, '.kb-topology.yaml');
    const yaml = `extends: ${JSON.stringify(baseTopologyPath)}\nversion: 2\nskills: {}\ncli:\n  flow:\n    machines: []\n  scenarios: []\n  trace:\n    enable: true\n    path: ${JSON.stringify(tracefile)}\n`;
    writeFileSync(cfg, yaml, 'utf-8');

    // 主动调用：无 X_KB_SOURCE → manual
    const rManual = spawnSync(process.execPath, [cli, 'scenarios', '--json'], { encoding: 'utf-8', env: { ...process.env, X_KB_DIR: dir } });
    assert.equal(rManual.status, 0, rManual.stdout + rManual.stderr);
    let lines = readFileSync(tracefile, 'utf-8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(lines.length, 1, '主动召回应追加一行');
    assert.equal(lines[0].source, 'manual', '无 X_KB_SOURCE → manual（主动）');
    assert.equal(lines[0].verb, 'scenarios');

    // 被动调用：hook 子进程模拟（X_KB_SOURCE=hook + X_KB_EVENT）→ hook
    const rHook = spawnSync(process.execPath, [cli, 'scenarios', '--json'], { encoding: 'utf-8', env: { ...process.env, X_KB_DIR: dir, X_KB_SOURCE: 'hook', X_KB_EVENT: 'UserPromptSubmit' } });
    assert.equal(rHook.status, 0, rHook.stdout + rHook.stderr);
    lines = readFileSync(tracefile, 'utf-8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(lines.length, 2, '被动召回应再追加一行');
    assert.equal(lines[1].source, 'hook', 'X_KB_SOURCE=hook → hook（被动）');
    assert.equal(lines[1].event, 'UserPromptSubmit', 'X_KB_EVENT 落 event 字段');

    // 关闭态：另起一份 trace.enable 缺省的运行时 → 召回不写任何 trace 文件
    const dir2 = mkdtempSync(join(tmpdir(), 'kbtrace-e2e-off-' + Date.now() + '-'));
    const cfg2 = join(dir2, '.kb-topology.yaml');
    writeFileSync(cfg2, `extends: ${JSON.stringify(baseTopologyPath)}\nversion: 2\nskills: {}\ncli:\n  flow:\n    machines: []\n  scenarios: []\n`, 'utf-8');
    const rOff = spawnSync(process.execPath, [cli, 'scenarios', '--json'], { encoding: 'utf-8', env: { ...process.env, X_KB_DIR: dir2 } });
    assert.equal(rOff.status, 0, rOff.stdout + rOff.stderr);
    assert.equal(existsSync(join(dir2, 'recall-trace.jsonl')), false, '默认关：不应生成 recall-trace.jsonl');

    rmSync(dir, { recursive: true, force: true });
    rmSync(dir2, { recursive: true, force: true });
    ok(testName);
  } catch (e) { bad(testName, e); }
}

// 51) E2E：flow 消费留痕（start/next 推进/completed + abort）+ run-node 留痕；session 落 flow 桶键
{
  const testName = 'consume trace E2E: flow start/next/abort + run-node';
  try {
    const dir = mkdtempSync(join(tmpdir(), 'kbtrace-flow-' + Date.now() + '-'));
    const tracefile = join(dir, 'recall-trace.jsonl');
    const flowdir = join(dir, 'flow-state');
    const cfg = join(dir, '.kb-topology.yaml');
    const yaml = `extends: ${JSON.stringify(baseTopologyPath)}\nversion: 2\nskills: {}\ncli:\n  flow:\n    machines: []\n  scenarios: []\n  nodes:\n    t-ok: { kind: script, run: 'exit 0' }\n  trace:\n    enable: true\n    path: ${JSON.stringify(tracefile)}\n`;
    writeFileSync(cfg, yaml, 'utf-8');
    const env = { ...process.env, X_KB_DIR: dir, KB_FLOW_DIR: flowdir };
    // 清掉会话/归因 env → session 应落 flow 桶键 'default'
    for (const k of ['KB_FLOW_SESSION', 'CLAUDE_CODE_SESSION_ID', 'X_KB_SOURCE', 'X_KB_EVENT', 'X_KB_HOST']) delete env[k];

    const run = (args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf-8', env });
    assert.equal(run(['flow', 'start', 'n1,n2']).status, 0, 'flow start 应成功');
    assert.equal(run(['flow', 'next', '--on', 'main', '--result', 'x']).status, 0, 'flow next 1 应成功');
    assert.equal(run(['flow', 'next', '--on', 'main', '--result', 'y']).status, 0, 'flow next 2（末跳）应成功');
    assert.equal(run(['flow', 'start', 'm1,m2']).status, 0, 'flow 再次 start 应成功');
    assert.equal(run(['flow', 'abort', '--on', 'main']).status, 0, 'flow abort 应成功');
    assert.equal(run(['run-node', 't-ok']).status, 0, 'run-node 应成功');

    const lines = readFileSync(tracefile, 'utf-8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(lines.length, 6, `应恰好 6 条消费留痕，实得 ${lines.length}`);
    assert.deepEqual(lines.map((l) => [l.verb, l.action ?? null]), [
      ['flow', 'start'], ['flow', 'next'], ['flow', 'next'], ['flow', 'start'], ['flow', 'abort'], ['run-node', null],
    ], '留痕顺序与动作');
    assert.equal(lines[0].hops, 2, 'start 记 hops');
    assert.equal(lines[0].session, 'default', '无会话 env → session 落 flow 桶键 default');
    assert.deepEqual([lines[1].node, lines[1].completed], ['n1', false], '中间跳 completed=false');
    assert.deepEqual([lines[2].node, lines[2].completed], ['n2', true], '末跳 completed=true（消费完成信号）');
    assert.deepEqual([lines[5].id, lines[5].ok], ['t-ok', true], 'run-node 记 id 与执行结果');

    rmSync(dir, { recursive: true, force: true });
    ok(testName);
  } catch (e) { bad(testName, e); }
}

console.log(`\ncli test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
