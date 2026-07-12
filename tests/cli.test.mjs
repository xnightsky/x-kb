#!/usr/bin/env node
/**
 * @file cli.test.mjs — kb-cli validate/render 确定性测试
 * @module skills-def/kb/tests/cli
 *
 * 用法: node tests/cli.test.mjs  （或 pnpm run test:cli）
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync, mkdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTopology, validateTopologySchema, baseTopologyPath, getRouterId } from '../cli/lib/kb-topology.mjs';
import {
  validateTopologyExtended,
  MAX_CHAIN_HOPS,
  getSpectrumChainIds,
} from '../cli/domain/kb-topology-validate.mjs';
import {
  renderTopologyArtifacts,
  renderMacroMermaid,
  renderMesoMermaid,
  renderMicroMermaid,
  renderChainsMermaid,
  GENERATED_ARTIFACTS,
} from '../cli/render/kb-topology-render.mjs';
import {
  checkGeneratedArtifactsSync,
  reconcileTopology,
  loadSkillSubModes,
} from '../cli/kb-check-topology.mjs';
import {
  resolveRouting,
  resolveChainTemplate,
  SCENARIO_RESOLVE_FIXTURES,
} from '../cli/domain/kb-topology-resolve.mjs';
import { instantiateChainFromTopology, listChainIds } from '../cli/domain/kb-topology-flow.mjs';
import { buildChainsCatalog } from '../cli/commands/kb-topology-chains.mjs';

import { runChainConfigCli, runNodeConfigCli } from '../cli/commands/kb-topology-config.mjs';
import { runScenariosCli, runScenarioCli } from '../cli/commands/kb-topology-scenarios.mjs';
import { runNodeCli } from '../cli/commands/kb-topology-run-node.mjs';
import { runAttentionCli, ATTENTION_STALL_MS } from '../cli/commands/kb-topology-attention.mjs';
import { runRenderCli } from '../cli/commands/render.mjs';
import { writeArtifacts } from '../cli/lib/artifacts.mjs';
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

// 1. validate CLI 全绿
try {
  const r = runCli(['validate']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  ok('kb-cli validate exit 0');
} catch (e) { bad('validate cli', e); }

// 2. validate --json
try {
  const r = runCli(['validate', '--json']);
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.equal(j.ok, true);
  ok('kb-cli validate --json ok:true');
} catch (e) { bad('validate json', e); }

// 3. 跳数硬上限
try {
  const topo = parseTopology();
  const broken = structuredClone(topo);
  broken.cli.flow.chains.push({
    id: 'too-long',
    name: 'test',
    source: 'test',
    hops: new Array(MAX_CHAIN_HOPS + 1).fill('kb-recall'),
  });
  const errors = validateTopologyExtended(broken);
  assert.ok(errors.some((e) => e.includes('硬上限')));
  ok('validateTopologyExtended 跳数硬上限');
} catch (e) { bad('max hops', e); }

// 4. 未知 hop 节点
try {
  const topo = parseTopology();
  const broken = structuredClone(topo);
  broken.cli.flow.chains[0].hops = ['kb-recall', 'kb-nonexistent-skill', 'kb-plan'];
  const errors = validateTopologyExtended(broken);
  assert.ok(errors.some((e) => e.includes('未知节点')));
  ok('validateTopologyExtended 未知 hop');
} catch (e) { bad('unknown hop', e); }

// 4b. prompt payload/path 互斥 schema 三态
try {
  const base = parseTopology();
  const mk = (node) => { const t = structuredClone(base); t.skills['demo-frag'] = node; return t; };
  const errNeither = validateTopologySchema(mk({ kind: 'prompt' }));
  assert.ok(errNeither.some((e) => e.includes('payload 或 path')), '都缺应报错');
  const errBoth = validateTopologySchema(mk({ kind: 'prompt', payload: 'x', path: 'y.md' }));
  assert.ok(errBoth.some((e) => e.includes('不可同时')), '都给应报错');
  assert.equal(validateTopologySchema(mk({ kind: 'prompt', path: 'y.md' })).length, 0, '仅 path 应通过');
  assert.equal(validateTopologySchema(mk({ kind: 'prompt', payload: 'x' })).length, 0, '仅 payload 应通过');
  ok('prompt payload/path 互斥 schema 三态');
} catch (e) { bad('prompt path schema', e); }

// 4c. kind:kb 已废除，schema 应判非法
try {
  const t = structuredClone(parseTopology());
  t.skills['dead-kb'] = { kind: 'kb', source: 'x' };
  const errs = validateTopologySchema(t);
  assert.ok(errs.some((e) => e.includes('kind 非法')), 'kb 应为非法 kind');
  ok('kind:kb 已废除');
} catch (e) { bad('kb removed', e); }

// 4d. kind:skill 缺必填字段应被 schema 拒绝
try {
  const t = structuredClone(parseTopology());
  t.skills['bad-skill'] = { kind: 'skill', ref: 'bad-skill' };
  const errs = validateTopologySchema(t);
  assert.ok(errs.some((e) => e.includes('bad-skill') && e.includes('缺少字段')), 'skill 缺必填字段应报错');
  ok('kind:skill 缺必填字段被拒');
} catch (e) { bad('skill missing fields', e); }

// 5. getSpectrumChainIds 从 topology 读链谱（非硬编码）
try {
  const topo = parseTopology();
  const spectrum = getSpectrumChainIds(topo);
  assert.equal(spectrum.length, 5);
  assert.equal(spectrum[0].id, 'third-party-integration');
  ok('getSpectrumChainIds 5 条附录链谱');
} catch (e) { bad('spectrum ids', e); }

// 6. render 生成物与 sync 校验（生成物真相源 = base）
try {
  const topo = parseTopology(baseTopologyPath);
  const issues = checkGeneratedArtifactsSync(topo, kbRoot);
  assert.deepEqual(issues, [], issues.join('\n'));
  ok('checkGeneratedArtifactsSync 当前仓库零漂移');
} catch (e) { bad('sync check', e); }

// 6b. render 输出目录来自 topology.cli.render.output_dir（非硬编码）
try {
  const { renderTopologyArtifacts } = await import('../cli/render/kb-topology-render.mjs');
  const data = parseTopology(baseTopologyPath);
  const arts = renderTopologyArtifacts(data);
  assert.ok(Object.keys(arts).length > 0, '至少产出一个生成物');
  assert.ok(Object.keys(arts).every((k) => k.startsWith(data.cli.render.output_dir)));
  ok('render 输出目录来自 topology.cli.render.output_dir');
} catch (e) { bad('render output dir', e); }

// 7. 手改生成物 → check 报错（随后还原）
try {
  const rel = 'skills-def/kb-routing/references/generated-topology-macro.mmd.md';
  const abs = join(kbRoot, rel);
  const original = readFileSync(abs, 'utf-8');
  writeFileSync(abs, original + '\n<!-- tampered -->\n', 'utf-8');
  const topo = parseTopology(baseTopologyPath);
  const issues = checkGeneratedArtifactsSync(topo, kbRoot);
  assert.ok(issues.some((i) => i.includes('生成物漂移')));
  writeFileSync(abs, original, 'utf-8');
  ok('手改生成物后 sync 校验报错（已还原）');
} catch (e) { bad('tamper sync', e); }

// 8. render CLI 写盘
try {
  const r = runCli(['render']);
  assert.equal(r.status, 0, r.stderr);
  const topo = parseTopology(baseTopologyPath);
  const outputDir = topo.cli.render.output_dir;
  for (const name of Object.keys(GENERATED_ARTIFACTS)) {
    const content = readFileSync(join(kbRoot, outputDir, name), 'utf-8');
    assert.match(content, /GENERATED — 勿手改/);
  }
  ok('kb-cli render 写入全部生成物');
} catch (e) { bad('render cli', e); }

// 8b. writeArtifacts 缺目录优雅降级：不 throw，warn 后 skip，不写文件
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbartifacts-' + Date.now() + '-'));
  const missingRel = 'skills-def/kb-routing/references/generated-topology-macro.mmd.md';
  const warnLines = [];
  const origWarn = console.warn;
  console.warn = (...a) => warnLines.push(a.join(' '));
  let result;
  try {
    result = writeArtifacts(dir, { [missingRel]: 'content' });
  } finally {
    console.warn = origWarn;
  }
  assert.deepEqual(result.written, []);
  assert.deepEqual(result.skipped, [missingRel]);
  assert.ok(!existsSync(join(dir, missingRel)), '目录不存在时不应写文件');
  assert.ok(warnLines.some((l) => l.includes(missingRel)), '应 warn 提示缺目录');
  rmSync(dir, { recursive: true, force: true });
  ok('writeArtifacts 缺目录 warn+skip 不 throw');
} catch (e) { bad('writeArtifacts missing dir', e); }

// 8c. runRenderCli 缺目录：默认优雅降级返回 0，--strict 返回非零
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbrender-strict-' + Date.now() + '-'));
  const codeSoft = runRenderCli([], { kbRoot: dir });
  assert.equal(codeSoft, 0, '缺目录默认优雅降级应返回 0');
  const codeStrict = runRenderCli(['--strict'], { kbRoot: dir });
  assert.notEqual(codeStrict, 0, '--strict 下缺目录应返回非零');
  rmSync(dir, { recursive: true, force: true });
  ok('render CLI 缺目录：默认降级 0，--strict 非零');
} catch (e) { bad('render strict missing dir', e); }

// 9. reconcile 仍全绿（对账真相源 = base；链谱从 topology 读；SKILL.md 成员表已退役，无需对账）
try {
  const topo = parseTopology(baseTopologyPath);
  const issues = reconcileTopology(topo, {
    readme: readFileSync(join(kbRoot, 'README.md'), 'utf-8'),
    chainsDoc: readFileSync(join(kbRoot, 'skills-def', 'kb-routing', 'references', 'routing-topology-and-chains.md'), 'utf-8'),
    skillSubModes: loadSkillSubModes(topo),
  });
  assert.deepEqual(issues, [], issues.join('\n'));
  ok('reconcileTopology 链谱改从 topology 读后仍一致');
} catch (e) { bad('reconcile after refactor', e); }

// 10. kb-check-topology 聚合含 sync
try {
  const r = spawnSync(process.execPath, [checkTopologyCli], { encoding: 'utf-8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Mermaid 生成物与 \.kb-topology\.base\.yaml 同步/);
  ok('kb-check-topology 含生成物 sync 校验');
} catch (e) { bad('check topology full', e); }

// 11. resolve 13 场景 fixture
try {
  const topo = parseTopology();
  for (const fx of SCENARIO_RESOLVE_FIXTURES) {
    const r = resolveRouting(topo, { text: fx.text });
    assert.equal(r.match, true, `fixture ${fx.scenario_id} 应命中`);
    assert.equal(r.scenario_id, fx.scenario_id, `fixture ${fx.scenario_id} id 漂移`);
    const expected = topo.cli.scenarios.find((s) => s.id === fx.scenario_id);
    assert.equal(r.route_to, expected?.route_to);
    assert.equal(r.sub_mode, expected?.sub_mode ?? null);
  }
  ok('resolve 13 场景 fixture 与 topology.cli.scenarios 一致');
} catch (e) { bad('resolve fixtures', e); }

// 12. resolve 负例：无信号词 → 留白，不得命中任意场景
try {
  const topo = parseTopology();
  const negatives = [
    '量子纠缠优化编译器内核',
    '今天天气不错适合散步',
    '把咖啡杯放到书架上',
  ];
  for (const text of negatives) {
    const r = resolveRouting(topo, { text });
    assert.equal(r.match, false, `负例「${text}」不应命中`);
    assert.equal(r.blank, true, `负例「${text}」应留白`);
    assert.equal(r.scenario_id, undefined, `负例「${text}」不得绑定场景`);
    assert.match(r.message, /留白/);
  }
  const rCli = runCli(['resolve', '--text', negatives[0]]);
  assert.equal(rCli.status, 0);
  assert.match(rCli.stdout, /留白/);
  ok('resolve 负例无信号词输出留白');
} catch (e) { bad('resolve blank', e); }

// 12b. resolve 多意图：同句多场景信号词 → 先声明者优先
try {
  const topo = parseTopology();
  const multiIntent = [
    {
      text: 'implement new api 用什么框架',
      expected_id: 'implement-feature', // 锁定顺序语义：implement-feature 在 tech-selection 之前
    },
    {
      text: 'fix crash 根因是什么',
      expected_id: 'fix-bug', // 锁定顺序语义：fix-bug 在 root-cause 之前
    },
  ];
  for (const { text, expected_id } of multiIntent) {
    const r = resolveRouting(topo, { text });
    assert.equal(r.match, true, `多意图「${text}」应命中`);
    assert.equal(r.scenario_id, expected_id, `多意图「${text}」应优先 ${expected_id}`);
  }
  ok('resolve 多意图先声明者优先');
} catch (e) { bad('resolve multi-intent', e); }

// 13. resolve --json
try {
  const r = runCli(['resolve', '--json', '--text', 'fix crash']);
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.equal(j.scenario_id, 'fix-bug');
  assert.equal(j.route_to, 'kb-recall');
  ok('resolve --json 机器可解析');
} catch (e) { bad('resolve json', e); }

// 13b. resolve chain_template 由 route_to 三态展开（非写死 [route_to]）
try {
  const topo = parseTopology();
  // fix-bug 场景 route_to: kb-recall（单跳直达，非命名链）
  const r = resolveRouting(topo, { text: 'fix crash' });
  assert.equal(r.scenario_id, 'fix-bug');
  assert.deepEqual(r.chain_template, ['kb-recall']);
  // doc-health-check 场景 route_to 指向 cli.flow.chains 里的具名链 doc-health-check，hops: [doc-review, health-check]
  const r2 = resolveRouting(topo, { text: '文档体检' });
  assert.equal(r2.scenario_id, 'doc-health-check');
  assert.deepEqual(r2.chain_template, ['doc-review', 'health-check']);
  ok('resolve chain_template 由 route_to 三态展开命名链');
} catch (e) { bad('resolve chain_template', e); }

// 13c. resolve 宣告前缀来自 topology.router（非硬编码 [kb-routing]）
try {
  const data = parseTopology(baseTopologyPath);
  const r = resolveRouting(data, { text: 'trade-off' });
  assert.ok(r.announcement.startsWith(`**[${getRouterId(data)}]**`));
  ok('resolve 宣告前缀来自 topology.router');
} catch (e) { bad('announce prefix', e); }

// 13d. solution-comparison 路由到 external-sources（不再悬空回 kb-routing 调度器）
try {
  const data = parseTopology(baseTopologyPath);
  const r = resolveRouting(data, { text: 'trade-off' });
  assert.equal(r.scenario_id, 'solution-comparison');
  assert.equal(r.route_to, 'external-sources');
  assert.deepEqual(r.chain_template, ['external-sources']);
  assert.equal(r.sub_mode, 'comparison');
  ok('solution-comparison route_to = external-sources（hook 腿不悬空）');
} catch (e) { bad('solution-comparison route_to', e); }

// 13e. resolveRouting 迁移后须从 topology.cli 双桶读取（纯 bucket fixture，无 legacy scenarios/l0_short_circuit 镜像）
// 覆盖：skill 单跳、虚拟节点单跳、命名链展开、短路优先于普通场景、duplicate_recall session 短路。
const BUCKET_ONLY_RESOLVE_FIXTURE = {
  cli: {
    router: 'kb-routing',
    flow: {
      graph: [],
      chains: [{ id: 'named-chain', hops: ['hop-a', 'hop-b'] }],
    },
    scenarios: [
      { id: 'mechanical', category: '短路型', label: '机械操作', signals: ['rename-op'], route_to: 'skip' },
      { id: 'duplicate_recall', category: '短路型', label: '重复召回', signals: ['dup-signal'], route_to: 'skip' },
      {
        id: 'single-hop', category: '任务型', label: '单跳', signal: 'single', signals: ['single-sig'],
        route_to: 'hop-a', sub_mode: null, default_depth: 'L1',
      },
      {
        id: 'virtual-hop', category: '分析型', label: '虚拟节点', signal: 'virtual', signals: ['virtual-sig'],
        route_to: 'external-sources', sub_mode: 'comparison', default_depth: 'E2',
      },
      {
        id: 'named-chain-scenario', category: '任务型', label: '命名链', signal: 'chain', signals: ['chain-sig'],
        route_to: 'named-chain', sub_mode: null, default_depth: 'L2',
      },
      // 短路信号词与普通场景信号词重叠：验证短路优先
      { id: 'overlap-scenario', category: '任务型', label: '重叠', signal: 'overlap', signals: ['rename-op'], route_to: 'hop-a' },
    ],
  },
};

try {
  const r = resolveRouting(BUCKET_ONLY_RESOLVE_FIXTURE, { text: 'single-sig' });
  assert.equal(r.match, true);
  assert.equal(r.kind, 'scenario');
  assert.equal(r.scenario_id, 'single-hop');
  assert.equal(r.route_to, 'hop-a');
  assert.deepEqual(r.chain_template, ['hop-a']);
  ok('resolveRouting bucket-only：skill 单跳');
} catch (e) { bad('resolveRouting bucket skill hop', e); }

try {
  const r = resolveRouting(BUCKET_ONLY_RESOLVE_FIXTURE, { text: 'virtual-sig' });
  assert.equal(r.scenario_id, 'virtual-hop');
  assert.equal(r.route_to, 'external-sources');
  assert.deepEqual(r.chain_template, ['external-sources']);
  assert.equal(r.sub_mode, 'comparison');
  ok('resolveRouting bucket-only：虚拟节点单跳 external-sources');
} catch (e) { bad('resolveRouting bucket virtual hop', e); }

try {
  const r = resolveRouting(BUCKET_ONLY_RESOLVE_FIXTURE, { text: 'chain-sig' });
  assert.equal(r.scenario_id, 'named-chain-scenario');
  assert.equal(r.route_to, 'named-chain');
  assert.deepEqual(r.chain_template, ['hop-a', 'hop-b']);
  ok('resolveRouting bucket-only：命名链展开');
} catch (e) { bad('resolveRouting bucket named chain', e); }

try {
  const r = resolveRouting(BUCKET_ONLY_RESOLVE_FIXTURE, { text: 'rename-op' });
  assert.equal(r.match, true);
  assert.equal(r.kind, 'l0');
  assert.equal(r.l0_id, 'mechanical');
  assert.equal(r.skip_kb, true);
  ok('resolveRouting bucket-only：短路优先于信号词重叠的普通场景');
} catch (e) { bad('resolveRouting bucket short circuit priority', e); }

try {
  const r = resolveRouting(BUCKET_ONLY_RESOLVE_FIXTURE, { text: '随便什么未命中文本', sessionRecallDone: true });
  assert.equal(r.match, true);
  assert.equal(r.kind, 'l0');
  assert.equal(r.l0_id, 'duplicate_recall');
  assert.equal(r.skip_kb, true);
  ok('resolveRouting bucket-only：duplicate_recall session 短路');
} catch (e) { bad('resolveRouting bucket duplicate recall', e); }

// 13f. resolveChainTemplate：命中链 id 展开 hops；未命中 fallback 为 [routeTo]
try {
  assert.deepEqual(resolveChainTemplate(BUCKET_ONLY_RESOLVE_FIXTURE, 'named-chain'), ['hop-a', 'hop-b']);
  assert.deepEqual(resolveChainTemplate(BUCKET_ONLY_RESOLVE_FIXTURE, 'hop-a'), ['hop-a']);
  ok('resolveChainTemplate 命名链展开 / 单跳 fallback');
} catch (e) { bad('resolveChainTemplate', e); }

// 13g. Task 5 Step1 护栏：13 路由场景 + 6 短路判据「迁移前行为基线」快照。
// 断言迁移前（旧平铺 nodes/router/render/edges/chains/scenarios/l0_short_circuit/human_gates）与
// 迁移后（skills/cli 双桶）对同一批输入文本产出完全相同的 kind/scenario_id|l0_id/route_to/chain_template——
// 这是「翻数据不改行为」的确定性锚，必须含 solution-comparison → external-sources（虚拟节点单跳）。
const SCENARIO_BEHAVIOR_BASELINE = [
  { scenario_id: 'implement-feature', text: 'implement new api', route_to: 'kb-plan', chain_template: ['kb-plan'] },
  { scenario_id: 'tech-selection', text: '用什么框架', route_to: 'kb-websearch', chain_template: ['kb-websearch'] },
  { scenario_id: 'write-plan', text: '拆分任务步骤', route_to: 'kb-plan', chain_template: ['kb-plan'] },
  { scenario_id: 'fix-bug', text: 'fix crash on startup', route_to: 'kb-recall', chain_template: ['kb-recall'] },
  { scenario_id: 'root-cause', text: '根因是什么', route_to: 'kb-recall', chain_template: ['kb-recall'] },
  { scenario_id: 'risk-assessment', text: '会不会破坏现有功能', route_to: 'kb-recall', chain_template: ['kb-recall'] },
  // 必含：虚拟节点单跳，hook 腿不悬空回调度器。
  { scenario_id: 'solution-comparison', text: 'trade-off', route_to: 'external-sources', chain_template: ['external-sources'] },
  { scenario_id: 'stage-summary', text: '总结', route_to: 'kb-plan', chain_template: ['kb-plan'] },
  { scenario_id: 'retrospective', text: '复盘这次迭代', route_to: 'kb-plan', chain_template: ['kb-plan'] },
  { scenario_id: 'boundary-sense', text: '进入新目录 packages', route_to: 'kb-recall', chain_template: ['kb-recall'] },
  { scenario_id: 'confidence-check', text: '可能不对', route_to: 'kb-recall', chain_template: ['kb-recall'] },
  { scenario_id: 'roadmap', text: '先做什么', route_to: 'kb-plan', chain_template: ['kb-plan'] },
  { scenario_id: 'curate-maintenance', text: '文档烂了要清理', route_to: 'kb-curate', chain_template: ['kb-curate'] },
];
const L0_BEHAVIOR_BASELINE = [
  { l0_id: 'mechanical', text: 'rename' },
  { l0_id: 'confidence_sufficient', text: '不涉规则边界' },
  { l0_id: 'duplicate_recall', text: '同 session 已完成相同召回检索' },
  { l0_id: 'user_declined', text: '不用查了' },
  { l0_id: 'pure_output', text: '正在生成已有结论' },
  { l0_id: 'small_known_change', text: '单文件' },
];
try {
  const topo = parseTopology();
  for (const fx of SCENARIO_BEHAVIOR_BASELINE) {
    const r = resolveRouting(topo, { text: fx.text });
    assert.equal(r.match, true, `基线场景 ${fx.scenario_id} 应命中`);
    assert.equal(r.kind, 'scenario', `基线场景 ${fx.scenario_id} kind 应为 scenario`);
    assert.equal(r.scenario_id, fx.scenario_id, `基线场景 ${fx.scenario_id} id 漂移`);
    assert.equal(r.route_to, fx.route_to, `基线场景 ${fx.scenario_id} route_to 漂移`);
    assert.deepEqual(r.chain_template, fx.chain_template, `基线场景 ${fx.scenario_id} chain_template 漂移`);
  }
  for (const fx of L0_BEHAVIOR_BASELINE) {
    const r = resolveRouting(topo, { text: fx.text });
    assert.equal(r.match, true, `基线短路 ${fx.l0_id} 应命中`);
    assert.equal(r.kind, 'l0', `基线短路 ${fx.l0_id} kind 应为 l0`);
    assert.equal(r.l0_id, fx.l0_id, `基线短路 ${fx.l0_id} id 漂移`);
    assert.equal(r.skip_kb, true, `基线短路 ${fx.l0_id} 应 skip_kb`);
  }
  ok('13+6 行为基线：迁移前后 kind/scenario_id|l0_id/route_to/chain_template 逐条一致（含 solution-comparison→external-sources）');
} catch (e) { bad('13+6 behavior baseline', e); }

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

// 15. chains 默认输出含 13 链谱（base 12 显式 + example 1 条具名 doc-health-check 多跳链）、
// 12 节点、L0 节。用临时目录隔离状态，确保无活跃实例影响输出。
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-chains-' + Date.now() + '-'));
  const session = 'chainstest';
  const env = { ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: session };
  const r = spawnSync(process.execPath, [cli, 'chains'], { encoding: 'utf-8', env });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /链谱模板（13）/);
  assert.match(r.stdout, /节点（12）/);
  assert.match(r.stdout, /L0 短路/);
  const catalog = buildChainsCatalog(parseTopology());
  for (const c of catalog.chains) assert.match(r.stdout, new RegExp(c.id));
  for (const n of catalog.nodes) assert.match(r.stdout, new RegExp(n.id));
  rmSync(dir, { recursive: true, force: true });
  ok('chains 默认输出含 13 链谱（含具名 doc-health-check 多跳链）、12 节点、L0 节');
} catch (e) { bad('chains default', e); }

// 16. chains --text 命中建议包含 kb-recall
// 命中建议节先出现，且由 fix-bug 场景路由到 kb-recall。
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-chains-' + Date.now() + '-'));
  const session = 'chainstest';
  const env = { ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: session };
  const r = spawnSync(process.execPath, [cli, 'chains', '--text', 'fix crash'], { encoding: 'utf-8', env });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /命中建议/);
  assert.match(r.stdout, /kb-recall/);
  rmSync(dir, { recursive: true, force: true });
  ok('chains --text 输出命中建议与 kb-recall');
} catch (e) { bad('chains text', e); }

// 17. chains --json 可解析且结构正确
// suggestion 仅在带 --text 时非空；目录结构取自拓扑文件。
try {
  const dir = mkdtempSync(join(tmpdir(), 'kbflow-chains-' + Date.now() + '-'));
  const session = 'chainstest';
  const env = { ...process.env, KB_FLOW_DIR: dir, KB_FLOW_SESSION: session };
  const r = spawnSync(process.execPath, [cli, 'chains', '--json', '--text', 'fix crash'], { encoding: 'utf-8', env });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.ok, true);
  assert.equal(j.chains.length, 13); // base 12 显式 + example 1 条具名 doc-health-check 多跳链
  assert.equal(j.nodes.length, 12);
  assert.equal(j.suggestion.scenario_id, 'fix-bug');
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
  const tempKbRoot = join(dir, 'kb-root');
  writeFileSync(topo, readFileSync(baseTopologyPath, 'utf-8'), 'utf-8');
  // writeArtifacts 缺目录优雅降级、不再自动 mkdir：round-trip 需预先模拟「skill 已安装」的目录树。
  mkdirSync(join(tempKbRoot, 'skills-def', 'kb-routing', 'references'), { recursive: true });
  const code = runChainConfigCli(['add', 'test-chain', '--name', '测试链', '--hops', 'kb-recall,kb-plan'], { topologyPath: topo, kbRoot: tempKbRoot });
  assert.equal(code, 0);
  const updated = parseTopology(topo);
  assert.ok(updated.cli.flow.chains.some((c) => c.id === 'test-chain'));
  const chainsArtifact = join(tempKbRoot, 'skills-def', 'kb-routing', 'references', 'generated-chains.mmd.md');
  assert.ok(existsSync(chainsArtifact), '应生成链谱 Mermaid');
  assert.match(readFileSync(chainsArtifact, 'utf-8'), /GENERATED/);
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
  assert.equal(updated.cli.flow.chains.length, 12);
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
  const chain = updated.cli.flow.chains.find((c) => c.id === 'test-chain');
  assert.deepEqual(chain.hops, ['kb-recall', 'kb-websearch', 'kb-plan']);
  ok('edit 修改 hops');
} catch (e) { bad('edit hops', e); }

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

// 25) scenarios 菜单：人类可读一行一条 id+signal
// 验证输出格式与内容完整性。
try {
  const topo = parseTopology();
  const expected = (topo.cli?.scenarios ?? [])
    .filter((s) => s.category !== '短路型')
    .map((s) => `${s.id}\t${s.signal}`);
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
  ok('scenarios 菜单一行一条 id+signal');
} catch (e) { bad('scenarios menu', e); }

// 26) scenarios --json：结构正确，含 id+signal 数组
try {
  const r = runCli(['scenarios', '--json']);
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.ok(Array.isArray(j));
  assert.ok(j.length > 0);
  for (const entry of j) {
    assert.ok(typeof entry.id === 'string');
    assert.ok(typeof entry.signal === 'string');
  }
  const fixBug = j.find((e) => e.id === 'fix-bug');
  assert.ok(fixBug);
  assert.ok(typeof fixBug.signal === 'string');
  ok('scenarios --json 输出 [{id,signal}]');
} catch (e) { bad('scenarios json', e); }

// 27) scenario <id> 吐编排链：含 kind 标注（披露/执行）
try {
  const r = runCli(['scenario', 'fix-bug']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /场景: fix-bug/);
  assert.match(r.stdout, /信号: /);
  assert.match(r.stdout, /编排链/);
  assert.match(r.stdout, /kb-recall/);
  assert.match(r.stdout, /prompt/); // 成员退化形态 B：kb-recall 现为 kind:prompt
  assert.match(r.stdout, /披露/);
  ok('scenario <id> 吐编排链含 kind 标注');
} catch (e) { bad('scenario id chain', e); }

// 28) scenario --json：JSON 结构含 chain 节点序列
try {
  const r = runCli(['scenario', 'fix-bug', '--json']);
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.equal(j.id, 'fix-bug');
  assert.ok(j.signal);
  assert.ok(Array.isArray(j.chain));
  assert.ok(j.chain.length > 0);
  for (const n of j.chain) {
    assert.ok(n.id);
    assert.ok(n.kind);
    assert.ok(['披露', '执行'].includes(n.mode));
  }
  ok('scenario --json 包含 chain 节点序列');
} catch (e) { bad('scenario json', e); }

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
  modified.skills = {
    ...modified.skills,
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
  modified.skills = {
    ...modified.skills,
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
  modified.skills = {
    ...modified.skills,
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
  modified.skills = {
    ...modified.skills,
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
    assert.ok(j.menu.every((e) => typeof e.id === 'string' && typeof e.signal === 'string'));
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

// ── Task 4：渲染/对账/scenarios 命令迁移到 skills/cli 双桶 ──
// 下列 fixture 刻意不含任何旧顶层键（nodes/chains/edges/scenarios/render/router/l0_short_circuit/
// human_gates），只用双桶数据；旧读取路径遇此 fixture 必得空结果，借此证明消费方已改读双桶。

const RENDER_BUCKET_FIXTURE = {
  skills: {
    'skill-a': {
      kind: 'skill', ref: 'skill-a', responsibility: '测试职责A', io: 'in/out',
      constraint_dimension: 'x', entry_signals: ['sig-a'],
      gates: [{ sub_mode: 'stageA', enforce: 'soft' }],
    },
    'skill-b': {
      kind: 'skill', ref: 'skill-b', responsibility: '测试职责B', io: 'in/out',
      constraint_dimension: 'x', entry_signals: ['sig-b'],
    },
  },
  cli: {
    router: 'test-router',
    render: { output_dir: 'custom/render/dir' },
    flow: {
      graph: [{ from: 'test-router', to: 'skill-a', kind: 'dispatch' }],
      chains: [{ id: 'chain-x', name: '链X', source: '测试链谱 9', hops: ['skill-a', 'skill-b'] }],
    },
    scenarios: [
      { id: 'short-a', category: '短路型', label: '短路A', signals: ['sig-short'], route_to: 'skip' },
      {
        id: 'normal-a', category: '任务型', label: '普通A', signal: 'sig-normal',
        signals: ['sig-normal'], route_to: 'skill-a', sub_mode: null, default_depth: 'L1',
      },
    ],
  },
};

// 46) renderMacroMermaid：L0 计数含短路型（全量场景），从 cli.scenarios 统计而非旧 l0_short_circuit
try {
  const md = renderMacroMermaid(RENDER_BUCKET_FIXTURE);
  assert.match(md, /L0 短路判据 ×1/);
  ok('renderMacroMermaid L0 计数从 cli.scenarios 短路型统计（bucket-only fixture）');
} catch (e) { bad('renderMacroMermaid bucket-only', e); }

// 47) renderMesoMermaid：过滤短路型，仅普通场景入图
try {
  const md = renderMesoMermaid(RENDER_BUCKET_FIXTURE);
  assert.match(md, /普通A/);
  assert.ok(!md.includes('短路A'), 'meso 图不应含短路型场景');
  ok('renderMesoMermaid 过滤短路型仅留普通场景（bucket-only fixture）');
} catch (e) { bad('renderMesoMermaid bucket-only', e); }

// 48) renderMicroMermaid：出边读 cli.flow.graph，闸门读 skills.*.gates（摊平）
try {
  const md = renderMicroMermaid(RENDER_BUCKET_FIXTURE);
  assert.match(md, /routing -->\|dispatch\| skill_a/);
  assert.match(md, /skill_a -\.->\|✋ stageA\| gate_skill_a_stageA/);
  ok('renderMicroMermaid 从 cli.flow.graph 出边、skills.*.gates 摊平闸门（bucket-only fixture）');
} catch (e) { bad('renderMicroMermaid bucket-only', e); }

// 49) renderChainsMermaid：链谱读 cli.flow.chains
try {
  const md = renderChainsMermaid(RENDER_BUCKET_FIXTURE);
  assert.match(md, /chain_x/);
  assert.match(md, /链谱 9 · 链X/);
  ok('renderChainsMermaid 从 cli.flow.chains 生成（bucket-only fixture）');
} catch (e) { bad('renderChainsMermaid bucket-only', e); }

// 50) renderTopologyArtifacts：输出目录读 cli.render.output_dir
try {
  const arts = renderTopologyArtifacts(RENDER_BUCKET_FIXTURE);
  assert.ok(Object.keys(arts).length > 0);
  assert.ok(Object.keys(arts).every((k) => k.startsWith('custom/render/dir/')));
  ok('renderTopologyArtifacts 输出目录读 cli.render.output_dir（bucket-only fixture）');
} catch (e) { bad('renderTopologyArtifacts bucket-only', e); }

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
      flow: { graph: [], chains: [] },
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
  skills: {
    'skill-a': { kind: 'script', run: 'node -e "process.exit(0)"' },
    'skill-gate': { kind: 'script', run: 'node -e "process.exit(0)"', gate: true, enforce: 'hook' },
  },
  cli: {
    router: 'test-router',
    flow: {
      graph: [],
      chains: [{ id: 'chain-x', name: '链X', hops: ['skill-a', 'skill-gate'] }],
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
  ok('buildChainsCatalog 从 skills / cli.flow.chains / cli.scenarios 短路型取值（bucket-only fixture）');
} catch (e) { bad('buildChainsCatalog bucket-only', e); }

// 53) instantiateChainFromTopology / listChainIds：从 cli.flow.chains 取值（bucket-only fixture，纯函数无需落盘）
try {
  assert.equal(instantiateChainFromTopology(BUCKET_ONLY_CLI_TOPOLOGY, 'chain-x'), 'skill-a,skill-gate');
  assert.deepEqual(listChainIds(BUCKET_ONLY_CLI_TOPOLOGY), ['chain-x']);
  ok('instantiateChainFromTopology/listChainIds 从 cli.flow.chains 取值（bucket-only fixture）');
} catch (e) { bad('kb-topology-flow bucket-only', e); }

// 54) kb-flow --chain 缺 id 时错误文案指向 cli.flow.chains（非旧 topology.chains）
try {
  const outputs = [];
  const oldErr = console.error;
  console.error = (...a) => outputs.push(a.join(' '));
  const code = runFlowCli(['start', '--chain']);
  console.error = oldErr;
  assert.equal(code, 1);
  assert.ok(outputs.some((l) => l.includes('cli.flow.chains')), outputs.join('\n'));
  ok('kb-flow --chain 缺 id 错误文案指向 cli.flow.chains');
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
    ok('scenario 详情单跳从 skills 双桶取值（bucket-only fixture）');
  } catch (e) { bad('scenario detail single-hop bucket-only', e); }

  // 57) scenario 详情多跳：编排链由 route_to 展开 cli.flow.chains（替代已废的 scenario.chain 字段）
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
    ok('scenario 详情多跳编排链从 cli.flow.chains 展开（bucket-only fixture）');
  } catch (e) { bad('scenario detail chained bucket-only', e); }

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
    const originalLen = parseTopology(topo).skills ? Object.keys(parseTopology(topo).skills).length : 0;

    // add prompt node
    const codeAdd = runNodeConfigCli([
      'add', 'my-test-prompt', '--kind', 'prompt', '--payload', '测试用 prompt 文本',
    ], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.equal(codeAdd, 0, 'add 应返回 0');

    const updated = parseTopology(topo);
    assert.ok(updated.skills['my-test-prompt'], 'my-test-prompt 应在 skills 中');
    assert.equal(updated.skills['my-test-prompt'].kind, 'prompt');
    assert.equal(updated.skills['my-test-prompt'].payload, '测试用 prompt 文本');
    assert.equal(Object.keys(updated.skills).length, originalLen + 1, '节点数应增 1');

    // rm prompt node
    const codeRm = runNodeConfigCli(['rm', 'my-test-prompt'], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.equal(codeRm, 0, 'rm 应返回 0');

    const restored = parseTopology(topo);
    assert.equal(restored.skills['my-test-prompt'], undefined, 'my-test-prompt 应已被删除');
    assert.equal(Object.keys(restored.skills).length, originalLen, '节点数应恢复');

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
    assert.equal(updated.skills['ok-script'].kind, 'script');
    assert.equal(updated.skills['ok-script'].gate, true);
    assert.equal(updated.skills['ok-script'].enforce, 'soft');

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
    assert.equal(parseTopology(topo).skills['my-frag'].path, 'docs/fragments/x.md');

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
    assert.equal(parseTopology(topo).skills['my-script'].run, 'npm test');
    assert.equal(parseTopology(topo).skills['my-script'].gate, true);
    assert.equal(parseTopology(topo).skills['my-script'].enforce, 'hook');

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
    assert.equal(parseTopology(topo).skills['editable'].payload, 'modified');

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
  const dirs = discoverSkillDirs(join(kbRoot, 'skills-def'));
  assert.ok(dirs.includes('kb-ext-deepwiki'));  // 旧 SKILLS 数组遗漏的
  assert.ok(dirs.includes('kb-routing'));
  ok(`discoverSkillDirs 约定发现 ${dirs.length} 个 skill 目录`);
} catch (e) { bad('discoverSkillDirs', e); }

console.log(`\ncli test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
