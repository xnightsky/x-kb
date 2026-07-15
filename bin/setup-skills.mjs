#!/usr/bin/env node
/**
 * @file bin/setup-skills.mjs — 把 x-kb 入口 skill 装到选定 agent 的 skill 目录（global / project）
 * @module x-kb/bin/setup-skills
 *
 * 只装 cli/ 组 —— 消费侧「入口 skill」：宿主全局发现 · 描述触发 · 跨仓可见。
 * skills/ 组（kb-* 领域 skill）不装宿主：经 kb-routing / scenario 披露锚点就地消费
 *   （见 skills-def/skills/INSTALL.md）。两组走「不同安装方式」，本脚本只负责方式 A。
 * 宿主 extension/hooks 是另一件事 —— 走 `bin/setup-extension.mjs`，与本脚本刻意分离。
 *
 * 产物文件名落为 SKILL.md（宿主发现约定），源保持 SKILLS.md（防 x-kb 仓自激活），脚本自动改名。
 *
 * agent 维度对齐 `npx skills` 词汇（id / global-project）：
 *   - `agents`       通用 `.agents/skills` 根（Pi 实测 + 遵守 .agents 协议者读；= npx skills 的 cline 目录）
 *   - `claude-code`  Claude Code 专属 `.claude/skills`
 *   - `pi`           Pi 私有 `.pi/skills`（可选；`agents` 已覆盖 Pi 发现，故默认不含）
 * 默认 `-a agents claude-code`：等于历史「~/.agents/skills + ~/.claude/skills」两根，零回归。
 *
 * 纯 Node、跨平台、无第三方依赖。真相源在 skills-def/cli/。
 *
 * CLI 参数/选项见下方 HELP 常量（单一真相源，`--help` 原样输出）。
 */
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** x-kb 安装根：本文件在 bin/ 下，上溯一级即仓库根。 */
export const XKB_HOME = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const HELP = `bin/setup-skills.mjs — 把 x-kb 入口 skill 装到选定 agent 的 skill 目录

用法:
  node bin/setup-skills.mjs (-g | -p [目标仓路径]) [选项]   # scope 必选，无默认

参数:
  [目标仓路径]          可选 · 单个 · 仅 --project 用，默认 = 当前目录（--global 不接受）

选项:
  -g, --global         scope（-g/-p 二选一 · 必选，无默认）· 装到 agent 全局根
  -p, --project        scope（-g/-p 二选一 · 必选，无默认）· 装到 <目标仓>/<agent 项目根>
  -a, --agent <ids…>   可多个（空格/逗号分隔，'*'=全部）· 默认 = "agents claude-code"
                       取值 agents | claude-code | pi
  -n, --dry-run        开关 · 默认关 · 只打印计划，不写盘
  -h, --help           显示本帮助
`;

/**
 * curated agent 注册表（id → project/global skill 目录），对齐 `npx skills` 的落盘约定。
 * 只收 x-kb 关心的三个；exotic agent 请直接用 `npx skills`。
 *
 * @param {string} home
 * @returns {Record<string,{projectDir:string, globalDir:string, label:string}>}
 */
export function agentRegistry(home = homedir()) {
  const claudeHome = process.env.CLAUDE_CONFIG_DIR?.trim() || join(home, '.claude');
  return {
    agents: { projectDir: '.agents/skills', globalDir: join(home, '.agents', 'skills'), label: '通用 .agents/skills' },
    'claude-code': { projectDir: '.claude/skills', globalDir: join(claudeHome, 'skills'), label: 'Claude Code' },
    pi: { projectDir: '.pi/skills', globalDir: join(home, '.pi', 'agent', 'skills'), label: 'Pi' },
  };
}

const DEFAULT_AGENTS = ['agents', 'claude-code'];

/**
 * 解析某 agent 在给定 scope 下的绝对落盘根目录。
 *
 * @param {string} agentId
 * @param {'global'|'project'} scope
 * @param {string} targetRepo - project scope 的目标仓（global 时忽略）
 * @param {string} [home]
 * @returns {string} 绝对目录
 */
export function resolveAgentDest(agentId, scope, targetRepo, home = homedir()) {
  const reg = agentRegistry(home);
  const a = reg[agentId];
  if (!a) throw new Error(`未知 agent：${agentId}`);
  return scope === 'global' ? a.globalDir : join(targetRepo, a.projectDir);
}

/**
 * 发现入口 skill：skills-def/cli/ 下每个含 SKILLS.md 的子目录 = 一个 skill。
 *
 * @param {string} srcDir
 * @returns {string[]} skill 名列表
 */
export function discoverSkills(srcDir) {
  if (!existsSync(srcDir)) return [];
  return readdirSync(srcDir).filter((name) => {
    const d = join(srcDir, name);
    return statSync(d).isDirectory() && existsSync(join(d, 'SKILLS.md'));
  });
}

/**
 * 纯计划构造：每个 (agent × skill) 一条拷贝步骤（不做 I/O）。
 *
 * @param {object} o
 * @param {string[]} o.agents
 * @param {string[]} o.skills
 * @param {'global'|'project'} o.scope
 * @param {string} o.targetRepo
 * @param {string} o.srcDir
 * @param {string} [o.home]
 * @returns {Array<{agent:string, skill:string, src:string, dest:string}>}
 */
export function buildPlan(o) {
  const home = o.home ?? homedir();
  const steps = [];
  for (const agent of o.agents) {
    const root = resolveAgentDest(agent, o.scope, o.targetRepo, home);
    for (const skill of o.skills) {
      steps.push({ agent, skill, src: join(o.srcDir, skill), dest: join(root, skill) });
    }
  }
  return steps;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

/**
 * 解析 argv。'-a' 贪婪吞掉后续非 flag token（也支持逗号），故位置参数 target 建议放在 flag 前。
 *
 * @param {string[]} argv
 * @returns {{target?:string, scope:'global'|'project', agents:string[], dryRun:boolean, help:boolean, error?:string}}
 */
export function parseArgs(argv) {
  let target;
  let sawGlobal = false;
  let sawProject = false;
  let dryRun = false;
  let help = false;
  const agents = [];
  const valid = new Set([...Object.keys(agentRegistry()), '*']);

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') help = true;
    else if (a === '-n' || a === '--dry-run') dryRun = true;
    else if (a === '-g' || a === '--global') sawGlobal = true;
    else if (a === '-p' || a === '--project') sawProject = true;
    else if (a === '-a' || a === '--agent') {
      while (i + 1 < argv.length && !argv[i + 1].startsWith('-')) {
        for (const id of argv[++i].split(',')) if (id) agents.push(id);
      }
    } else if (a.startsWith('-')) return err(`未知选项：${a}`);
    else if (target === undefined) target = a;
    else return err(`多余参数：${a}`);
  }

  if (sawGlobal && sawProject) return err('--global 与 --project 互斥');
  if (!sawGlobal && !sawProject) return err('必须显式指定 scope：-g/--global 或 -p/--project（不给默认，强制决策）');
  const scope = sawProject ? 'project' : 'global';
  if (scope === 'global' && target !== undefined) return err('--global 不接受目标仓路径（target 仅用于 --project）');

  const wanted = agents.length ? agents : DEFAULT_AGENTS;
  for (const id of wanted) if (!valid.has(id)) return err(`未知 agent：${id}（认 agents | claude-code | pi | '*'）`);
  const expanded = wanted.includes('*') ? Object.keys(agentRegistry()) : [...new Set(wanted)];

  return { target, scope, agents: expanded, dryRun, help };

  function err(error) {
    return { target, scope: 'global', agents: [], dryRun, help, error };
  }
}

/** 执行一条拷贝步骤（覆盖旧产物 + SKILLS.md→SKILL.md）。 */
function execStep(step, { dryRun }) {
  if (dryRun) {
    console.log(`  ▸ [${step.agent}] ${step.skill} → ${step.dest}`);
    return;
  }
  mkdirSync(dirname(step.dest), { recursive: true });
  rmSync(step.dest, { recursive: true, force: true });
  cpSync(step.src, step.dest, { recursive: true });
  const plural = join(step.dest, 'SKILLS.md');
  const singular = join(step.dest, 'SKILL.md');
  if (existsSync(plural)) {
    rmSync(singular, { force: true });
    renameSync(plural, singular);
  }
  console.log(`  ✓ [${step.agent}] ${step.skill} → ${step.dest}`);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { console.log(HELP); return; }
  if (opts.error) { console.error(`✗ ${opts.error}\n`); console.error(HELP); process.exit(2); }

  const targetRepo = opts.scope === 'project'
    ? (opts.target ? resolve(opts.target) : process.cwd())
    : process.cwd();
  if (opts.scope === 'project' && (!existsSync(targetRepo) || !statSync(targetRepo).isDirectory())) {
    console.error(`✗ 目标仓不存在或不是目录：${targetRepo}`);
    process.exit(1);
  }

  const srcDir = join(XKB_HOME, 'skills-def', 'cli');
  const skills = discoverSkills(srcDir);
  if (skills.length === 0) { console.error(`✗ ${srcDir} 下无含 SKILLS.md 的入口 skill`); process.exit(1); }

  const steps = buildPlan({ agents: opts.agents, skills, scope: opts.scope, targetRepo, srcDir });

  console.log(`x-kb setup:skills${opts.dryRun ? '（dry-run，不落地）' : ''}`);
  console.log(`  scope  : ${opts.scope}${opts.scope === 'project' ? ` (${targetRepo})` : ''}`);
  console.log(`  agent  : ${opts.agents.join('  ')}`);
  console.log(`  skill  : ${skills.join('、')}`);
  console.log('');

  for (const step of steps) execStep(step, { dryRun: opts.dryRun });
  console.log('');
  if (opts.dryRun) console.log('✓ dry-run 完成：以上为将写入的目录，未落盘。');
  else console.log(`✓ 装好 ${steps.length} 份（${opts.agents.length} agent × ${skills.length} skill）。重启宿主会话重新扫描全局 skill 目录。`);
}

// 仅作为脚本直接运行时执行 main；被 import（测试）时只暴露纯函数。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
