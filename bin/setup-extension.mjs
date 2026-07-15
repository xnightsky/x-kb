#!/usr/bin/env node
/**
 * @file bin/setup-extension.mjs — 一键把 x-kb 宿主 extension 装进目标仓（跨仓、免路径舞）
 * @module x-kb/bin/setup-extension
 *
 * 消灭手动接入的三处费劲：
 *   1. cd 舞 + 绝对路径手打  —— 脚本自知 x-kb 安装根（bin/..），自动拼 "<home>/extension"；
 *   2. 每仓 × 每宿主逐条命令 —— 探测本机 claude / pi，各自安装，缺失即跳过；
 *   3. topology 手抄 example  —— 缺失则 copy 并把 extends 改成可移植的 ${X_KB_HOME}。
 *
 * 射程 = 每仓接入（宿主 adapter/hooks + 该 adapter 依赖的 per-repo topology + validate）。
 * **不含全局入口 skill 安装**：那是独立的装法（`bin/setup-skills.mjs`，agent 维度 + global/project），
 * 与宿主 adapter 刻意分离，本脚本不代管、不 wrap。
 *
 * 分工不变：脚本只做确定性安装编排，不替 AI 选场景、不改宿主专属语义。
 * 纯 Node、跨平台、无第三方依赖。安装态（.claude/.pi/settings.json、.kb-topology.yaml）
 * 仍是每台机项目级状态，不入 git —— 故此脚本每台机每仓各跑一次。
 *
 * CLI 参数/选项见下方 HELP 常量（单一真相源，`--help` 原样输出）。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { writeTopologySafely } from '../cli/lib/kb-topology-write.mjs';

/** x-kb 安装根：本文件在 bin/ 下，上溯一级即仓库根（跟随正在跑的源码，零配置）。 */
export const XKB_HOME = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const IS_WIN = process.platform === 'win32';
const KNOWN_HOSTS = ['claude', 'pi'];

const HELP = `bin/setup-extension.mjs — 一键把 x-kb 宿主 extension 装进目标仓

用法:
  node bin/setup-extension.mjs [目标仓路径] [选项]      # 无必填项，全部有默认

参数:
  [目标仓路径]          可选 · 单个 · 默认 = 当前目录

选项:
  -H, --host <值>       单值 · 默认 all · 取值 all|claude|pi|none（none = 只 topology+validate）
  -s, --scope <值>      持久装范围 · 默认 project · 取值 project（本仓）| user（全局，一次覆盖所有仓/worktree）
      --dev             开关 · 默认关 · 不持久装，改吐会话级加载命令（claude --plugin-dir / pi -e）；
                        测 worktree/dev 版 extension 用，零全局污染（不碰 marketplace）
  -r, --refresh         开关 · 默认关 · 强刷宿主缓存、不升版本（改了 extension 源后让宿主重读）
  -n, --dry-run         开关 · 默认关 · 只打印计划，不动任何文件/宿主
  -h, --help            显示本帮助

注：全局入口 skill 是独立安装，不由本脚本代管 —— 用 \`node bin/setup-skills.mjs\`。
`;

// ---------------------------------------------------------------------------
// 纯逻辑（可单测，无 I/O）
// ---------------------------------------------------------------------------

/**
 * 把 example 拓扑的相对 extends 改成跨仓可移植的内置变量。
 * example 与 base 同仓时用相对路径；消费仓运行时文件在别处，必须用 ${X_KB_HOME}。
 *
 * @param {string} exampleText
 * @returns {string}
 */
export function bootstrapTopologyContent(exampleText) {
  return exampleText.replace(
    /^extends:[ \t]*\.kb-topology\.base\.yaml[ \t]*$/m,
    'extends: ${X_KB_HOME}/.kb-topology.base.yaml',
  );
}

/**
 * 构造某宿主 adapter 的**持久安装**步骤（cwd 均为目标仓）。
 *
 * 常规装：marketplace add / install（marketplace add 对「已添加」是良性失败，紧随的 install 仍成功）。
 * `--refresh`：宿主对同版本 install 是 no-op；先 disable(claude) / remove(pi) busting 缓存，再 install
 * 让宿主重读改动过的 extension 源，无需 bump 版本。
 *
 * scope：`project` = claude `--scope project` / pi `-l`（本仓）；`user` = claude `--scope user` / pi 全局(无 -l)。
 * user 级一次覆盖所有仓/worktree（无 projectPath）；claude/pi 全局装与卸载均实测对称。
 *
 * @param {string} host
 * @param {string} xkbHome
 * @param {string} targetRepo
 * @param {'project'|'user'} [scope='project']
 * @param {boolean} [refresh=false]
 * @returns {Array<{title:string, cmd:{bin:string,args:string[],cwd:string}, allowFail?:boolean}>}
 */
export function hostSteps(host, xkbHome, targetRepo, scope = 'project', refresh = false) {
  const ext = join(xkbHome, 'extension');
  const lvl = scope === 'user' ? '全局(user)' : '项目级';
  if (host === 'claude') {
    const install = {
      title: `Claude Code：安装${lvl}插件 kb@x-kb`,
      cmd: { bin: 'claude', args: ['plugin', 'install', 'kb@x-kb', '--scope', scope], cwd: targetRepo },
    };
    if (refresh) {
      return [
        {
          title: 'Claude Code：disable 旧插件 busting 缓存（未装则良性失败）',
          cmd: { bin: 'claude', args: ['plugin', 'disable', 'kb@x-kb'], cwd: targetRepo },
          allowFail: true,
        },
        install,
      ];
    }
    return [
      {
        title: `Claude Code：注册 extension marketplace（${scope}，已存在则跳过）`,
        cmd: { bin: 'claude', args: ['plugin', 'marketplace', 'add', ext, '--scope', scope], cwd: targetRepo },
        allowFail: true,
      },
      install,
    ];
  }
  if (host === 'pi') {
    const localFlag = scope === 'user' ? [] : ['-l']; // pi 全局 = 无 -l；项目级 = -l
    const install = {
      title: `Pi：安装${lvl} extension`,
      cmd: { bin: 'pi', args: ['install', ext, ...localFlag], cwd: targetRepo },
    };
    if (refresh) {
      return [
        {
          title: 'Pi：remove 旧 extension 清缓存拷贝（未装则良性失败）',
          cmd: { bin: 'pi', args: ['remove', ext, ...localFlag], cwd: targetRepo },
          allowFail: true,
        },
        install,
      ];
    }
    return [install];
  }
  throw new Error(`未知宿主：${host}`);
}

/**
 * 某宿主的**会话级加载**命令（`--dev` 用，不持久、不碰 marketplace，零全局污染）。
 * 拿去测 worktree/dev 版 extension：claude `--plugin-dir`、pi `-e` 都是会话内加载。
 *
 * @param {string} host
 * @param {string} xkbHome
 * @returns {{bin:string, args:string[]}}
 */
export function devCommand(host, xkbHome) {
  const ext = join(xkbHome, 'extension');
  const env = { KB_CLI_PATH: join(xkbHome, 'cli', 'kb-cli.mjs') }; // 重定向模型敲的 x-kb 到 dev CLI
  if (host === 'claude') return { bin: 'claude', args: ['--plugin-dir', ext], env };
  if (host === 'pi') return { bin: 'pi', args: ['-e', join(ext, 'pi', 'index.mjs')], env };
  throw new Error(`未知宿主：${host}`);
}

/**
 * 解析运行时拓扑落盘目标：env X_KB_DIR（相对按目标仓解析）覆盖优先，否则目标仓根。
 * 与 CLI 的 envTopologyOverride 语义一致。
 *
 * @param {string} targetRepo
 * @param {string|undefined} xKbDir - 通常取 process.env.X_KB_DIR
 * @returns {string} 绝对文件路径
 */
export function resolveTopologyTarget(targetRepo, xKbDir) {
  if (xKbDir && xKbDir.trim() !== '') {
    const absDir = isAbsolute(xKbDir) ? xKbDir : resolve(targetRepo, xKbDir);
    return join(absDir, '.kb-topology.yaml');
  }
  return join(targetRepo, '.kb-topology.yaml');
}

/**
 * 纯计划构造：只依赖已探测好的事实，产出有序步骤（不做任何 I/O）。
 *
 * @param {object} o
 * @param {string} o.xkbHome
 * @param {string} o.targetRepo
 * @param {Array<{host:string, present:boolean}>} o.hosts - 想装的宿主 + 是否在 PATH
 * @param {{dest:string, exists:boolean}} o.topology
 * @param {'project'|'user'} [o.scope='project'] - 持久装范围
 * @param {boolean} [o.refresh=false] - 强刷宿主缓存
 * @param {boolean} [o.dev=false] - 会话级加载模式：仍建 topology+validate，但不持久装，改吐 dev 命令
 * @returns {Array<object>} 步骤列表
 *
 * 顺序刻意为 topology → validate → 宿主：validate 只读、能在触碰宿主配置前
 * 早失败于坏 extends。topology 已存在则保留不覆盖；缺失才 copy example（extends → ${X_KB_HOME}）。
 * `--dev` 下宿主步骤换成会话级加载命令（`kind:'dev'`，只打印不执行）。
 * **不含 enable**：example 已同带 `cli.enable:true`，新建即开；对既存 topology 自动 enable
 * 会覆盖用户可能刻意的 disable，故留给手动 `x-kb enable`。
 * **不含全局入口 skill**：另走 `bin/setup-skills.mjs`，与本脚本分离。
 */
export function buildPlan(o) {
  const scope = o.scope ?? 'project';
  const refresh = o.refresh ?? false;
  const dev = o.dev ?? false;
  const steps = [];

  steps.push({
    kind: 'topology',
    title: o.topology.exists
      ? `运行时 topology 已存在，保留不覆盖：${o.topology.dest}`
      : `创建运行时 topology（extends → \${X_KB_HOME}，example 已带 enable:true）：${o.topology.dest}`,
    src: join(o.xkbHome, '.kb-topology.example.yaml'),
    dest: o.topology.dest,
    skip: o.topology.exists,
  });

  steps.push({
    title: '校验合并后的 topology（x-kb validate，只读·早失败）',
    cmd: { bin: process.execPath, args: [join(o.xkbHome, 'cli', 'kb-cli.mjs'), 'validate'], cwd: o.targetRepo },
  });

  for (const h of o.hosts) {
    if (!h.present) {
      steps.push({ kind: 'note', title: `跳过 ${h.host}：本机未找到 \`${h.host}\` CLI` });
      continue;
    }
    if (dev) {
      steps.push({ kind: 'dev', title: `${h.host}：会话级加载（不持久、不碰 marketplace）—— 运行它启动 dev 会话`, cmd: devCommand(h.host, o.xkbHome) });
    } else {
      steps.push(...hostSteps(h.host, o.xkbHome, o.targetRepo, scope, refresh));
    }
  }

  return steps;
}

/**
 * 把 cmd 渲染成可读命令行（dry-run 打印 / 报错回显用）。
 * process.execPath 统一显示为 node，避免刷屏绝对路径；cmd.env 渲染成可复制的 KEY=val 前缀。
 *
 * @param {{bin:string, args:string[], cwd?:string, env?:Record<string,string>}} cmd
 * @returns {string}
 */
export function renderCmd(cmd) {
  const q = (p) => (/[\s"]/.test(p) ? JSON.stringify(p) : p);
  const bin = cmd.bin === process.execPath ? 'node' : cmd.bin;
  const envPrefix = cmd.env
    ? Object.entries(cmd.env).map(([k, v]) => `${k}=${q(v)}`).join(' ') + ' '
    : '';
  return envPrefix + [bin, ...cmd.args].map(q).join(' ');
}

// ---------------------------------------------------------------------------
// I/O 侧
// ---------------------------------------------------------------------------

/**
 * 判定某命令是否在 PATH（ENOENT → 缺失；能起进程即视为存在，退出码不论）。
 *
 * @param {string} bin
 * @returns {boolean}
 */
export function hasCommand(bin) {
  const probe = spawnSync(bin, ['--version'], { stdio: 'ignore', shell: IS_WIN });
  return !probe.error;
}

/**
 * 探测想要的宿主是否在 PATH。
 *
 * @param {'all'|'claude'|'pi'|'none'} want
 * @returns {Array<{host:string, present:boolean}>}
 */
export function detectHosts(want) {
  const wanted = want === 'all' ? KNOWN_HOSTS : want === 'none' ? [] : [want];
  return wanted.map((host) => ({ host, present: hasCommand(host) }));
}

/** 执行 topology 步骤（copy example + 改写 extends；已存在则跳过）。 */
function execTopology(step, { dryRun }) {
  if (step.skip) {
    console.log(`  ↷ ${step.title}`);
    return true;
  }
  if (dryRun) {
    console.log(`  ▸ ${step.title}`);
    console.log(`      copy  ${step.src}`);
    console.log(`      write ${step.dest}（extends 改写为 \${X_KB_HOME}）`);
    return true;
  }
  console.log(`  ▸ ${step.title}`);
  const content = bootstrapTopologyContent(readFileSync(step.src, 'utf-8'));
  mkdirSync(dirname(step.dest), { recursive: true });
  writeTopologySafely(step.dest, content);
  return true;
}

/** 执行 exec 步骤。 */
function execCmd(step, { dryRun }) {
  console.log(`  ▸ ${step.title}`);
  console.log(`      $ ${renderCmd(step.cmd)}${step.cmd.cwd ? `   (cwd: ${step.cmd.cwd})` : ''}`);
  if (dryRun) return true;
  const r = spawnSync(step.cmd.bin, step.cmd.args, {
    cwd: step.cmd.cwd,
    stdio: 'inherit',
    shell: IS_WIN,
  });
  if (r.error || r.status !== 0) {
    if (step.allowFail) {
      console.log(`      （良性失败，继续）`);
      return true;
    }
    console.error(`      ✗ 失败（exit ${r.status ?? r.error?.code}）`);
    return false;
  }
  return true;
}

/** 打印 dev 步骤：只回显会话级加载命令，从不代跑（交给用户去起会话）。 */
function execDev(step) {
  console.log(`  ▸ ${step.title}`);
  console.log(`      $ ${renderCmd(step.cmd)}`);
}

/**
 * 按序执行计划。任一 must-succeed 步骤失败即停并返回 false。
 *
 * @param {Array<object>} steps
 * @param {{dryRun:boolean}} opts
 * @returns {boolean} 是否全部成功
 */
export function executePlan(steps, opts) {
  for (const step of steps) {
    let ok = true;
    if (step.kind === 'note') console.log(`  ↷ ${step.title}`);
    else if (step.kind === 'dev') execDev(step);
    else if (step.kind === 'topology') ok = execTopology(step, opts);
    else ok = execCmd(step, opts);
    if (!ok) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// CLI 入口
// ---------------------------------------------------------------------------

/**
 * 解析 argv（去掉 node 与脚本本身后的部分）。
 *
 * @param {string[]} argv
 * @returns {{target?:string, dryRun:boolean, host:string, scope:'project'|'user', refresh:boolean, dev:boolean, help:boolean, error?:string}}
 */
export function parseArgs(argv) {
  const out = { dryRun: false, host: 'all', scope: 'project', refresh: false, dev: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') out.help = true;
    else if (a === '-n' || a === '--dry-run') out.dryRun = true;
    else if (a === '-r' || a === '--refresh') out.refresh = true;
    else if (a === '--dev') out.dev = true;
    else if (a === '-s' || a === '--scope') {
      const v = argv[++i];
      if (!['project', 'user'].includes(v)) return { ...out, error: `--scope 取值须为 project|user，收到：${v}` };
      out.scope = v;
    } else if (a === '-H' || a === '--host') {
      const v = argv[++i];
      if (!['all', 'claude', 'pi', 'none'].includes(v)) return { ...out, error: `--host 取值须为 all|claude|pi|none，收到：${v}` };
      out.host = v;
    } else if (a.startsWith('-')) return { ...out, error: `未知选项：${a}` };
    else if (out.target === undefined) out.target = a;
    else return { ...out, error: `多余参数：${a}` };
  }
  return out;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { console.log(HELP); return; }
  if (opts.error) { console.error(`✗ ${opts.error}\n`); console.error(HELP); process.exit(2); }

  const targetRepo = opts.target ? resolve(opts.target) : process.cwd();
  if (!existsSync(targetRepo) || !statSync(targetRepo).isDirectory()) {
    console.error(`✗ 目标仓不存在或不是目录：${targetRepo}`);
    process.exit(1);
  }
  if (!existsSync(join(targetRepo, '.git'))) {
    console.log(`⚠ 目标仓不是 git 仓库（${targetRepo}）：非托管的 topology 写入将走 .bak 备份分支。`);
  }

  const hosts = detectHosts(opts.host);
  const topoDest = resolveTopologyTarget(targetRepo, process.env.X_KB_DIR);
  const steps = buildPlan({
    xkbHome: XKB_HOME,
    targetRepo,
    hosts,
    topology: { dest: topoDest, exists: existsSync(topoDest) },
    scope: opts.scope,
    refresh: opts.refresh,
    dev: opts.dev,
  });

  const tag = [
    opts.dryRun && '（dry-run，不落地）',
    opts.dev && '（dev，会话级加载）',
    opts.refresh && !opts.dev && '（refresh，强刷缓存）',
  ].filter(Boolean).join('');
  console.log(`x-kb setup:extension${tag}`);
  console.log(`  x-kb 安装根 : ${XKB_HOME}`);
  console.log(`  目标仓      : ${targetRepo}`);
  console.log(`  宿主        : ${hosts.map((h) => `${h.host}${h.present ? '✓' : '✗'}`).join('  ') || '（none）'}`);
  if (!opts.dev) console.log(`  范围        : ${opts.scope}${opts.scope === 'user' ? '（全局·一次覆盖所有仓/worktree）' : '（本仓）'}`);
  console.log('');

  const ok = executePlan(steps, { dryRun: opts.dryRun });
  console.log('');
  if (!ok) { console.error('✗ 安装中止：上面有步骤失败。修复后可重跑（脚本幂等，已装步骤自动跳过或良性失败）。'); process.exit(1); }

  if (opts.dryRun) console.log('✓ dry-run 完成：以上为将执行的计划，未改动任何文件或宿主。');
  else if (opts.dev) console.log('✓ dev 计划就绪：topology 已建；运行上面的会话级命令即用 dev 版 extension（会话内·不持久·不碰 marketplace，零全局污染）。');
  else console.log('✓ 接入完成。新开一个宿主会话即可看到 SessionStart / context 注入的候选场景菜单。');
}

// 仅作为脚本直接运行时执行 main；被 import（测试）时只暴露纯函数。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
