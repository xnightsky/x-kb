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
import {
  accessSync,
  constants as fsConstants,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { writeTopologySafely } from '../cli/lib/kb-topology-write.mjs';

/** x-kb 安装根：本文件在 bin/ 下，上溯一级即仓库根（跟随正在跑的源码，零配置）。 */
export const XKB_HOME = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const KNOWN_HOSTS = ['claude', 'pi', 'kimi', 'codex'];
const CODEX_INSTALL_SUCCESS = '✓ Codex plugin 已安装。下一步：在 Codex 中运行 /hooks，审查并信任 kb hooks；随后新开线程验证 SessionStart bootstrap。';
const CODEX_UNINSTALL_SUCCESS = '✓ Codex plugin 已卸载。已加载的 hooks 将在新开线程或重新加载 Codex 后消失。';
const WINDOWS_ARGV_ENV = '_X_KB_SETUP_EXTENSION_ARGV';
const WINDOWS_BRIDGE_SCRIPT = [
  "$ProgressPreference = 'SilentlyContinue'",
  `$payload = ConvertFrom-Json -InputObject $env:${WINDOWS_ARGV_ENV}`,
  '$target = [string]$payload[0]',
  '$pass = if ($payload.Count -gt 1) { [string[]]$payload[1..($payload.Count - 1)] } else { [string[]]@() }',
  '& $target @pass',
  'if ($null -eq $LASTEXITCODE) { exit 0 }',
  'exit $LASTEXITCODE',
].join('; ');
const WINDOWS_BRIDGE_ENCODED = Buffer.from(WINDOWS_BRIDGE_SCRIPT, 'utf16le').toString('base64');
const CMD_META_CHARS_REGEXP = /([()\][%!^"`<>&|;, *?])/g;
/** Kimi 插件 id（= manifest name，= installed.json 记录键 = 命令/技能命名空间）。 */
const KIMI_PLUGIN_ID = 'x-kb';

const HELP = `bin/setup-extension.mjs — 一键把 x-kb 宿主 extension 装进目标仓

用法:
  node bin/setup-extension.mjs [目标仓路径] [选项]      # 无必填项，全部有默认

参数:
  [目标仓路径]          可选 · 单个 · 默认 = 当前目录

选项:
  -H, --host <值>       单值 · 默认 all · 取值 all|claude|pi|kimi|codex|none（none = 只 topology+validate）
  -s, --scope <值>      持久装范围 · 默认 project · 取值 project（本仓）| user（全局，一次覆盖所有仓/worktree）
                        注：kimi 插件仅 per-user 全局（Kimi 无项目级 scope），--scope 对 kimi 无效、恒全局
                        注：Codex plugin 仅用户级安装，--scope 对 codex 不生效
      --dev             开关 · 默认关 · 不持久装，改吐会话级加载命令（claude --plugin-dir / pi -e）；
                        kimi 无会话加载入口 → --dev 改为注册 root=源目录（免拷贝·改源即时生效）；
                        Codex → 打印隔离 CODEX_HOME 的 marketplace/add/login/启动命令，不碰真实 CODEX_HOME；
                        测 worktree/dev 版 extension 用；真实 home 零全局污染（Codex marketplace 仅写隔离 home）
  -r, --refresh         开关 · 默认关 · 强刷宿主缓存、不升版本（改了 extension 源后让宿主重读；kimi 重拷 managed）
      --broadcast       开关 · 默认关 · 逐 worktree 铺开（仅 --scope project）：claude 只装主 checkout
                        （v2.1.200+ install 记录传播全 worktree）；为每 worktree 补 enablement 开关
                        （.claude/settings.json）；pi 逐 worktree 装、每 worktree 建 topology。
                        从 repo 家族任一目录跑均可；与 --dev / --scope user 互斥
      --uninstall       开关 · 默认关 · teardown：移除 enablement + 卸 install/pi；
                        可配 --broadcast 逐 worktree 铺开；不删 topology（保留 KB 数据）；
                        与 --dev 互斥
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
 * Codex 写操作前的用户级安装与 hooks 信任提示。
 *
 * @returns {{kind:'note', title:string}}
 */
export function codexWriteWarningStep() {
  return {
    kind: 'note',
    title: [
      '⚠ Codex plugin 当前为用户级安装；--scope 对 codex 不生效。',
      '⚠ Codex 不会自动信任新安装或已变更的 hooks。安装后请在 Codex 中运行 /hooks，审查并信任 kb hooks。',
    ].join('\n'),
  };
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
 * Codex plugin 恒为用户级，忽略 scope；每条写命令前先提示安装范围与 `/hooks` 信任动作。
 *
 * @param {'claude'|'pi'|'codex'} host
 * @param {string} xkbHome
 * @param {string} targetRepo
 * @param {'project'|'user'} [scope='project']
 * @param {boolean} [refresh=false]
 * @returns {Array<{title:string, kind?:'note', cmd?:{bin:string,args:string[],cwd:string}, allowFail?:boolean}>}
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
  if (host === 'codex') {
    const install = {
      title: 'Codex：安装用户级 plugin kb@x-kb',
      cmd: { bin: 'codex', args: ['plugin', 'add', 'kb@x-kb'], cwd: targetRepo },
    };
    if (refresh) {
      return [
        codexWriteWarningStep(),
        {
          title: 'Codex：移除旧 plugin 强刷缓存',
          cmd: { bin: 'codex', args: ['plugin', 'remove', 'kb@x-kb'], cwd: targetRepo },
        },
        {
          // plugin add 依赖 marketplace 注册表解析源；refresh 时注册表可能已丢失/未登记
          // （如只在隔离 CODEX_HOME 登记过），缺了它 add 报 plugin not found。
          title: 'Codex：注册 extension marketplace（已存在则良性失败）',
          cmd: { bin: 'codex', args: ['plugin', 'marketplace', 'add', ext], cwd: targetRepo },
          allowFail: true,
        },
        install,
      ];
    }
    return [
      codexWriteWarningStep(),
      {
        title: 'Codex：注册 extension marketplace（已存在则良性失败）',
        cmd: { bin: 'codex', args: ['plugin', 'marketplace', 'add', ext], cwd: targetRepo },
        allowFail: true,
      },
      install,
    ];
  }
  throw new Error(`未知宿主：${host}`);
}

// ---------------------------------------------------------------------------
// Kimi 宿主：纯逻辑（installed.json 注册表 upsert/remove，无 I/O）
// ---------------------------------------------------------------------------
//
// Kimi Code 无 shell 安装子命令（顶层 `kimi` 无 plugin 子命令，装插件是 TUI `/plugins install`）。
// 注册表 `$KIMI_CODE_HOME/plugins/installed.json` = {version:1, plugins:[{id,root,source,enabled,installedAt,…}]}：
// readInstalled 读注册表只校验 plugins 是数组、逐条不深校（实读 kimi-code 源 packages/agent-core/src/plugin/store.ts），
// 但 REST `listPlugins` 输出须过 pluginSummarySchema（v0.36.1）：`source` 是字符串枚举 "local-path"|"zip-url"|"github"，
// 旧对象格式 {kind,path} 会让 install/list 校验失败 —— 记录必须写 `source:"local-path"` + `originalSource:<路径>`。
// 故 setup 用纯文件操作注册：常规装 copy extension → managed/<id> 并记 root=managed；--dev 记 root=源目录（免拷贝）。
// 变更须在 Kimi 里 /reload 或新会话生效；插件仅 per-user 全局（无项目级 scope）。

/** 解析 Kimi home：KIMI_CODE_HOME 覆盖，缺省 ~/.kimi-code。 @param {NodeJS.ProcessEnv} [env] @param {string} [home] @returns {string} */
export function resolveKimiHome(env = process.env, home = homedir()) {
  return env.KIMI_CODE_HOME && env.KIMI_CODE_HOME.trim() !== '' ? env.KIMI_CODE_HOME : join(home, '.kimi-code');
}

/** managed 插件根：$KIMI_CODE_HOME/plugins/managed/<id>。 @param {string} kimiHome @param {string} [id] @returns {string} */
export function kimiManagedRoot(kimiHome, id = KIMI_PLUGIN_ID) {
  return join(kimiHome, 'plugins', 'managed', id);
}

/** installed.json 绝对路径。 @param {string} kimiHome @returns {string} */
export function kimiInstalledPath(kimiHome) {
  return join(kimiHome, 'plugins', 'installed.json');
}

/**
 * upsert 一条 InstalledRecord（按 id 去重后追加）。纯逻辑。
 * 已存在同 id：保留其 installedAt、置 updatedAt=now；否则新记 installedAt=now。
 *
 * @param {{version?:number, plugins?:Array<object>}|null} installed
 * @param {{xkbHome:string, kimiHome:string, dev:boolean, now:string}} o
 * @returns {{version:1, plugins:Array<object>}}
 */
export function upsertKimiRecord(installed, o) {
  const base = installed && Array.isArray(installed.plugins) ? installed.plugins : [];
  const prev = base.find((p) => p && p.id === KIMI_PLUGIN_ID);
  const others = base.filter((p) => p && p.id !== KIMI_PLUGIN_ID);
  const sourcePath = join(o.xkbHome, 'extension');
  const record = {
    id: KIMI_PLUGIN_ID,
    root: o.dev ? sourcePath : kimiManagedRoot(o.kimiHome),
    source: 'local-path',
    originalSource: sourcePath,
    enabled: prev && typeof prev.enabled === 'boolean' ? prev.enabled : true,
    installedAt: prev?.installedAt ?? o.now,
    ...(prev ? { updatedAt: o.now } : {}),
  };
  return { version: 1, plugins: [...others, record] };
}

/**
 * 从注册表移除 x-kb 记录。纯逻辑。
 *
 * @param {{version?:number, plugins?:Array<object>}|null} installed
 * @returns {{installed:{version:1, plugins:Array<object>}, changed:boolean}}
 */
export function removeKimiRecord(installed) {
  const base = installed && Array.isArray(installed.plugins) ? installed.plugins : [];
  const plugins = base.filter((p) => p && p.id !== KIMI_PLUGIN_ID);
  return { installed: { version: 1, plugins }, changed: plugins.length !== base.length };
}

/**
 * 构造 Kimi 安装步骤（原生文件操作，非 spawn）。纯逻辑。
 *
 * @param {{xkbHome:string, kimiHome:string, dev?:boolean, refresh?:boolean}} o
 * @returns {{kind:'kimi-install', title:string, xkbHome:string, kimiHome:string, dev:boolean, refresh:boolean}}
 */
export function kimiInstallStep({ xkbHome, kimiHome, dev = false, refresh = false }) {
  const mode = dev ? 'dev · root=源目录（免拷贝·改源即时生效）' : refresh ? 'refresh · 重拷 managed' : '常规 · copy→managed';
  return {
    kind: 'kimi-install',
    title: `Kimi Code：注册全局插件 ${KIMI_PLUGIN_ID}（${mode}）`,
    xkbHome, kimiHome, dev, refresh,
  };
}

/**
 * 构造 Kimi 卸载步骤（从 installed.json 删记录；不删 managed 拷贝）。纯逻辑。
 *
 * @param {{kimiHome:string}} o
 * @returns {{kind:'kimi-uninstall', title:string, kimiHome:string}}
 */
export function kimiUninstallStep({ kimiHome }) {
  return {
    kind: 'kimi-uninstall',
    title: `Kimi Code：移除全局插件 ${KIMI_PLUGIN_ID} 注册（managed 拷贝保留）`,
    kimiHome,
  };
}

/**
 * 补偿 enablement：确保 settingsObj 含 extraKnownMarketplaces.x-kb 与 enabledPlugins['kb@x-kb']。
 * 纯逻辑、无 I/O。
 *
 * @param {object} settingsObj
 * @param {string} extAbsPath - extension 目录绝对路径
 * @returns {{settings:object, changed:boolean}}
 */
export function ensureEnablement(settingsObj, extAbsPath) {
  const s = { ...settingsObj };
  let changed = false;

  // extraKnownMarketplaces.x-kb
  const ekm = { ...(s.extraKnownMarketplaces ?? {}) };
  const cur = ekm['x-kb'];
  if (!cur?.source || cur.source.source !== 'directory' || cur.source.path !== extAbsPath) {
    ekm['x-kb'] = { source: { source: 'directory', path: extAbsPath } };
    changed = true;
  }
  s.extraKnownMarketplaces = ekm;

  // enabledPlugins['kb@x-kb'] = true
  const ep = { ...(s.enabledPlugins ?? {}) };
  if (ep['kb@x-kb'] !== true) {
    ep['kb@x-kb'] = true;
    changed = true;
  }
  s.enabledPlugins = ep;

  return { settings: s, changed };
}

/**
 * 移除 enablement：删掉 enabledPlugins['kb@x-kb'] 与 extraKnownMarketplaces.x-kb。
 * 纯逻辑、无 I/O。
 *
 * @param {object} settingsObj
 * @returns {{settings:object, changed:boolean}}
 */
export function removeEnablement(settingsObj) {
  const s = { ...settingsObj };
  let changed = false;

  if (s.enabledPlugins && 'kb@x-kb' in s.enabledPlugins) {
    const ep = { ...s.enabledPlugins };
    delete ep['kb@x-kb'];
    s.enabledPlugins = ep;
    changed = true;
  }

  if (s.extraKnownMarketplaces && 'x-kb' in s.extraKnownMarketplaces) {
    const ekm = { ...s.extraKnownMarketplaces };
    delete ekm['x-kb'];
    s.extraKnownMarketplaces = ekm;
    changed = true;
  }

  return { settings: s, changed };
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
 * 把 Codex dev 命令渲染成当前平台可复制的环境赋值与调用语法。
 *
 * @param {{bin:string, args:string[], env:{CODEX_HOME:string}}} cmd
 * @param {NodeJS.Platform} [platform=process.platform]
 * @returns {string}
 */
function renderCodexDevCommand(cmd, platform = process.platform) {
  if (platform === 'win32') {
    const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
    const invocation = [cmd.bin, ...cmd.args].map(quote).join(' ');
    return `$env:CODEX_HOME = ${quote(cmd.env.CODEX_HOME)}; & ${invocation}`;
  }
  const quote = (value) => `'${String(value).replaceAll("'", "'\"'\"'")}'`;
  return `CODEX_HOME=${quote(cmd.env.CODEX_HOME)} ${[cmd.bin, ...cmd.args].map(quote).join(' ')}`;
}

/**
 * 构造 Codex 隔离 home 的开发会话说明与待运行命令。
 *
 * @param {string} xkbHome
 * @returns {Array<{kind:'note'|'dev', title:string, cmd?:{bin:string,args:string[],env:Record<string,string>}, display?:string}>}
 */
export function codexDevSteps(xkbHome) {
  const isolatedHome = '<隔离-CODEX_HOME>';
  const env = { CODEX_HOME: isolatedHome };
  const devStep = (title, args) => {
    const cmd = { bin: 'codex', args, env };
    return { kind: 'dev', title, cmd, display: renderCodexDevCommand(cmd) };
  };
  return [
    {
      kind: 'note',
      title: [
        'Codex dev：先创建隔离 CODEX_HOME；CODEX_HOME 必须预先存在。',
        `      以下 marketplace add、plugin add、login 与启动命令都使用同一个 ${isolatedHome}。`,
        '      缺认证时在该 home 中运行 codex login；不得复制真实 auth.json。',
      ].join('\n'),
    },
    devStep('Codex dev：在隔离 home 注册 extension marketplace', ['plugin', 'marketplace', 'add', join(xkbHome, 'extension')]),
    devStep('Codex dev：在隔离 home 安装 kb plugin', ['plugin', 'add', 'kb@x-kb']),
    devStep('Codex dev：隔离 home 缺认证时运行 login', ['login']),
    devStep('Codex dev：从同一隔离 home 启动 Codex', []),
    {
      kind: 'note',
      title: 'Codex dev：启动后运行 /hooks，审查并信任 kb hooks。',
    },
  ];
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
 * 是否拦截「在 git worktree 里做 claude 项目级持久装」。
 *
 * Claude v2.1.200+ 的 install 记录会传播到同 repo 的所有 worktree，但 enablement 闸（`enabledPlugins`）
 * 落在各 worktree 自己的 `.claude/settings.json` 里。若 `.claude/*.json` 被 gitignore，装进某个 worktree
 * 只给该 worktree 写了 enablement，别的 worktree 仍要自己补 settings（或取消 gitignore 并提交全局 settings）。
 * 因此建议从**主 checkout** 执行 project-scope install，由 broadcast 统一处理各 worktree 的 enablement。
 * `--scope user`（全局，本就跨 worktree）与 `--dev`（会话加载，不持久）不受限；pi 无 worktree 传播、不在此守。
 * 详见 `docs/guide/cli/extension-dev.md`「跨 worktree 接入」。
 *
 * @param {{isWorktree:boolean, dev:boolean, scope:string, hosts:Array<{host:string,present:boolean}>}} o
 * @returns {boolean}
 */
export function shouldGuardClaudeProjectInstall(o) {
  return !!o.isWorktree && !o.dev && o.scope === 'project'
    && (o.hosts ?? []).some((h) => h.host === 'claude' && h.present);
}

/**
 * 解析 `git worktree list --porcelain` 文本为有序 worktree 列表。首条即主 checkout。
 *
 * @param {string} porcelainText
 * @returns {Array<{path:string, isMain:boolean}>}
 */
export function parseWorktreeList(porcelainText) {
  const paths = [];
  for (const m of (porcelainText ?? '').matchAll(/^worktree (.+)$/gm)) paths.push(m[1].trim());
  return paths.map((path, i) => ({ path, isMain: i === 0 }));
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
 * @param {boolean} [o.isWorktree=false] - 目标是 git worktree（`.git` 为文件而非目录）：新建 topology 时追加共享提示
 * @returns {Array<object>} 步骤列表
 *
 * 顺序刻意为 topology → validate → 宿主：validate 只读、能在触碰宿主配置前
 * 早失败于坏 extends。topology 已存在则保留不覆盖；缺失才 copy example（extends → ${X_KB_HOME}）。
 * `--dev` 下宿主步骤换成会话级加载命令（`kind:'dev'`，只打印不执行）。
 * 目标是 worktree 且**新建** topology 时补一条 note：陈述 topology 按「各 worktree 根 + `X_KB_DIR`(相对)」解析、
 * flow 游标按会话隔离的事实；不规定任何 `.tmp` 布置方式（那是使用者的基础设施选择，本脚本不越界）。
 * **不含 enable**：example 已同带 `cli.enable:true`，新建即开；对既存 topology 自动 enable
 * 会覆盖用户可能刻意的 disable，故留给手动 `x-kb enable`。
 * **不含全局入口 skill**：另走 `bin/setup-skills.mjs`，与本脚本分离。
 */
export function buildPlan(o) {
  const scope = o.scope ?? 'project';
  const refresh = o.refresh ?? false;
  const dev = o.dev ?? false;
  const kimiHome = o.kimiHome ?? resolveKimiHome();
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

  // git worktree 新建提示：只陈述解析事实，不规定任何 .tmp 布置方式（那是使用者的基础设施选择）。
  if (o.isWorktree && !o.topology.exists) {
    steps.push({
      kind: 'note',
      title: [
        '目标是 git worktree —— topology 按「各 worktree 根 + X_KB_DIR(相对)」解析：本 worktree 读它自己 X_KB_DIR 下的 topology。',
        '      flow 游标另按会话 session 隔离（不落本文件），多 worktree 同时跑互不串味。',
      ].join('\n'),
    });
  }

  steps.push({
    title: '校验合并后的 topology（x-kb validate，只读·早失败）',
    cmd: { bin: process.execPath, args: [join(o.xkbHome, 'cli', 'kb-cli.mjs'), 'validate'], cwd: o.targetRepo },
  });

  for (const h of o.hosts) {
    if (!h.present) {
      steps.push({ kind: 'note', title: `跳过 ${h.host}：本机未找到 \`${h.host}\` CLI` });
      continue;
    }
    if (h.host === 'kimi') {
      // Kimi 无 spawn 安装子命令、无项目级 scope、无会话加载入口 → 原生文件操作注册（全局）；--dev = root=源目录。
      steps.push(kimiInstallStep({ xkbHome: o.xkbHome, kimiHome, dev, refresh }));
      continue;
    }
    if (dev && h.host === 'codex') {
      steps.push(...codexDevSteps(o.xkbHome));
    } else if (dev) {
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
 * 在 PATH 中解析可执行入口，不启动候选程序。
 *
 * @param {string} bin
 * @param {NodeJS.ProcessEnv} [env=process.env]
 * @param {NodeJS.Platform} [platform=process.platform]
 * @returns {string|null}
 */
function resolveExecutablePath(bin, env = process.env, platform = process.platform) {
  const isWin = platform === 'win32';
  const pathEntries = /[\\/]/.test(bin)
    ? ['']
    : String(env.PATH ?? env.Path ?? '').split(isWin ? ';' : delimiter).filter(Boolean);
  // win32 裸名排最后：npm 全局 shim 布局里无扩展名 POSIX shim 与 .cmd 兄弟同目录，
  // 而 spawn(shell:false)/CreateProcess 无法执行无扩展名 shim（ENOENT），须优先命中
  // .cmd/.exe 等 PATHEXT 兄弟（.cmd 由 resolveCommandLaunch 走 ComSpec 桥启动）。
  const extensions = isWin && extname(bin) === ''
    ? [...String(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').map((item) => item.trim()).filter(Boolean), '']
    : [''];

  for (const directory of pathEntries) {
    for (const extension of extensions) {
      const candidate = directory ? join(directory, `${bin}${extension}`) : `${bin}${extension}`;
      try {
        if (!statSync(candidate).isFile()) continue;
        if (!isWin) accessSync(candidate, fsConstants.X_OK);
        return candidate;
      } catch {}
    }
  }
  return null;
}

/**
 * 按 cmd.exe 规则转义命令路径中的元字符。
 *
 * @param {string} value
 * @returns {string}
 */
function escapeCmdCommand(value) {
  return String(value).replace(CMD_META_CHARS_REGEXP, '^$1');
}

/**
 * 按 Windows argv 与 cmd.exe 双层解析规则转义单个参数。
 *
 * @param {string} value
 * @param {boolean} [doubleEscapeMetaChars=false]
 * @returns {string}
 */
function escapeCmdArgument(value, doubleEscapeMetaChars = false) {
  let escaped = String(value);
  escaped = escaped.replace(/(?=(\\+?)?)\1"/g, '$1$1\\"');
  escaped = escaped.replace(/(?=(\\+?)?)\1$/, '$1$1');
  escaped = `"${escaped}"`;
  escaped = escaped.replace(CMD_META_CHARS_REGEXP, '^$1');
  if (doubleEscapeMetaChars) {
    escaped = escaped.replace(CMD_META_CHARS_REGEXP, '^$1');
  }
  return escaped;
}

/**
 * 判定某命令能否从 PATH 或显式路径解析；只检查文件，不启动命令。
 *
 * @param {string} bin
 * @returns {boolean}
 */
export function hasCommand(bin) {
  return resolveExecutablePath(bin) !== null;
}

/**
 * 把结构化命令解析为无需 shell 的安全启动参数。
 *
 * @param {{bin:string,args:string[],env?:Record<string,string>}} cmd
 * @param {NodeJS.ProcessEnv} [env=process.env]
 * @param {NodeJS.Platform} [platform=process.platform]
 * @returns {{bin:string,args:string[],env:NodeJS.ProcessEnv,windowsVerbatimArguments?:boolean}}
 */
function resolveCommandLaunch(cmd, env = process.env, platform = process.platform) {
  const childEnv = { ...env, ...cmd.env };
  if (platform !== 'win32') {
    return { bin: resolveExecutablePath(cmd.bin, childEnv, platform) ?? cmd.bin, args: cmd.args, env: childEnv };
  }

  const resolved = resolveExecutablePath(cmd.bin, childEnv, platform) ?? cmd.bin;
  const extension = extname(resolved).toLowerCase();
  if (!['.cmd', '.bat', '.ps1'].includes(extension)) {
    return { bin: resolved, args: cmd.args, env: childEnv };
  }

  const systemRoot = childEnv.SystemRoot ?? childEnv.SYSTEMROOT;
  if (extension === '.cmd' || extension === '.bat') {
    const comSpec = childEnv.ComSpec
      ?? (systemRoot ? join(systemRoot, 'System32', 'cmd.exe') : 'cmd.exe');
    const doubleEscape = /node_modules[\\/]\.bin[\\/][^\\/]+\.(?:cmd|bat)$/i.test(resolved);
    const commandLine = [
      escapeCmdCommand(resolved),
      ...cmd.args.map((arg) => escapeCmdArgument(arg, doubleEscape)),
    ].join(' ');
    return {
      bin: comSpec,
      args: ['/d', '/s', '/c', `"${commandLine}"`],
      env: childEnv,
      windowsVerbatimArguments: true,
    };
  }

  const bundledPowerShell = systemRoot
    ? join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : null;
  const powerShell = bundledPowerShell && existsSync(bundledPowerShell) ? bundledPowerShell : 'powershell.exe';
  return {
    bin: powerShell,
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', WINDOWS_BRIDGE_ENCODED],
    env: { ...childEnv, [WINDOWS_ARGV_ENV]: JSON.stringify([resolved, ...cmd.args]) },
  };
}

/**
 * 探测想要的宿主是否在 PATH。
 *
 * @param {'all'|'claude'|'pi'|'kimi'|'codex'|'none'} want
 * @returns {Array<{host:string, present:boolean}>}
 */
export function detectHosts(want) {
  const wanted = want === 'all' ? KNOWN_HOSTS : want === 'none' ? [] : [want];
  return wanted.map((host) => ({ host, present: hasCommand(host) }));
}

/**
 * 列出 cwd 所在 repo 的全部 worktree（首条 = 主 checkout）。非 git / 失败返回 []。
 *
 * @param {string} cwd
 * @returns {Array<{path:string, isMain:boolean}>}
 */
export function resolveWorktrees(cwd) {
  const wl = spawnSync('git', ['worktree', 'list', '--porcelain'], { cwd, encoding: 'utf-8', shell: false });
  if (wl.status !== 0 || typeof wl.stdout !== 'string') return [];
  return parseWorktreeList(wl.stdout);
}

/**
 * 定位主 checkout 路径（worktree list 首条）。非 git / 失败返回 null。
 *
 * @param {string} cwd
 * @returns {string|null}
 */
export function resolveMainCheckout(cwd) {
  return resolveWorktrees(cwd).find((w) => w.isMain)?.path ?? null;
}

/**
 * 补写 enablement（IO 包装）：读 targetRepo/.claude/settings.json，跑 ensureEnablement，
 * 有变化且非 dryRun 写回。state-aware 打印。
 *
 * @param {string} repoDir
 * @param {string} extAbsPath
 * @param {{dryRun:boolean}} opts
 * @returns {boolean} changed
 */
export function applyEnablement(repoDir, extAbsPath, opts) {
  const settingsPath = join(repoDir, '.claude', 'settings.json');
  let settings = {};
  if (existsSync(settingsPath)) {
    settings = JSON.parse(readFileSync(settingsPath, 'utf-8'));
  }
  const { settings: newSettings, changed } = ensureEnablement(settings, extAbsPath);

  if (!changed) {
    console.log(`  ↷ enablement 已就绪，跳过: ${settingsPath}`);
    return false;
  }
  if (opts.dryRun) {
    console.log(`  ▸ 将补写 enablement: ${settingsPath}`);
    return true;
  }
  mkdirSync(dirname(settingsPath), { recursive: true });
  writeFileSync(settingsPath, JSON.stringify(newSettings, null, 2) + '\n', 'utf-8');
  console.log(`  ✔ 补写 enablement: ${settingsPath}`);
  return true;
}

/**
 * 移除 enablement（IO 包装）。settings 不存在 → 跳过。
 *
 * @param {string} repoDir
 * @param {{dryRun:boolean}} opts
 * @returns {boolean} changed
 */
export function applyDisablement(repoDir, opts) {
  const settingsPath = join(repoDir, '.claude', 'settings.json');
  if (!existsSync(settingsPath)) {
    console.log(`  ↷ 未启用，跳过: ${repoDir}`);
    return false;
  }
  const settings = JSON.parse(readFileSync(settingsPath, 'utf-8'));
  const { settings: newSettings, changed } = removeEnablement(settings);

  if (!changed) {
    console.log(`  ↷ 未启用，跳过: ${settingsPath}`);
    return false;
  }
  if (opts.dryRun) {
    console.log(`  ▸ 将移除 enablement: ${settingsPath}`);
    return true;
  }
  writeFileSync(settingsPath, JSON.stringify(newSettings, null, 2) + '\n', 'utf-8');
  console.log(`  ✔ 移除 enablement: ${settingsPath}`);
  return true;
}

// ── Kimi installed.json I/O + 安装/卸载执行 ────────────────────────────────

/** 读 installed.json；ENOENT → 空注册表；坏 JSON → 抛（拒绝盲覆盖，防丢别的插件）。 @param {string} kimiHome @returns {{version:number, plugins:Array<object>}} */
export function readInstalledJson(kimiHome) {
  const p = kimiInstalledPath(kimiHome);
  if (!existsSync(p)) return { version: 1, plugins: [] };
  const j = JSON.parse(readFileSync(p, 'utf-8')); // 坏 JSON 让异常冒泡 → 调用方中止，不覆盖用户文件
  if (!j || !Array.isArray(j.plugins)) throw new Error(`installed.json 结构异常（plugins 非数组）：${p}`);
  return j;
}

/** 原子写 installed.json（tmp + rename）。 @param {string} kimiHome @param {object} data @returns {void} */
export function writeInstalledJson(kimiHome, data) {
  const dir = join(kimiHome, 'plugins');
  mkdirSync(dir, { recursive: true });
  const final = kimiInstalledPath(kimiHome);
  const tmp = `${final}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf-8');
  renameSync(tmp, final);
}

/** 原子 copy extension → managed（staging 目录 + rename，仿官方 copyPluginToManagedRoot）。 @param {string} source @param {string} managed @returns {void} */
function copyPluginToManaged(source, managed) {
  const parent = dirname(managed);
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(join(parent, `${KIMI_PLUGIN_ID}-`));
  cpSync(source, staging, { recursive: true });
  rmSync(managed, { recursive: true, force: true });
  renameSync(staging, managed);
}

/** 执行 kimi-install 步骤（copy + upsert installed.json）。坏注册表 → 中止不覆盖。 */
function execKimiInstall(step, { dryRun }) {
  console.log(`  ▸ ${step.title}`);
  const source = join(step.xkbHome, 'extension');
  const managed = kimiManagedRoot(step.kimiHome);
  const root = step.dev ? source : managed;
  const installedPath = kimiInstalledPath(step.kimiHome);
  if (dryRun) {
    if (!step.dev) console.log(`      copy   ${source} → ${managed}`);
    console.log(`      upsert ${installedPath}（id=${KIMI_PLUGIN_ID}, root=${root}, enabled=true）`);
    console.log('      提示：在 Kimi 里 /reload 或新开会话生效（插件 per-user 全局）');
    return true;
  }
  try {
    if (!step.dev) copyPluginToManaged(source, managed);
    const next = upsertKimiRecord(readInstalledJson(step.kimiHome), {
      xkbHome: step.xkbHome, kimiHome: step.kimiHome, dev: step.dev, now: new Date().toISOString(),
    });
    writeInstalledJson(step.kimiHome, next);
  } catch (e) {
    console.error(`      ✗ 失败：${e.message}`);
    return false;
  }
  console.log(`      ✔ 注册 ${installedPath}（root=${root}）`);
  console.log('      → 在 Kimi 里 /reload 或新开会话生效');
  return true;
}

/** 执行 kimi-uninstall 步骤（从 installed.json 删记录，state-aware）。 */
function execKimiUninstall(step, { dryRun }) {
  console.log(`  ▸ ${step.title}`);
  let removed;
  try {
    removed = removeKimiRecord(readInstalledJson(step.kimiHome));
  } catch (e) {
    console.error(`      ✗ 读注册表失败：${e.message}`);
    return false;
  }
  if (!removed.changed) { console.log('      ↷ 未注册，跳过'); return true; }
  if (dryRun) { console.log(`      将从 ${kimiInstalledPath(step.kimiHome)} 移除 id=${KIMI_PLUGIN_ID}`); return true; }
  try { writeInstalledJson(step.kimiHome, removed.installed); }
  catch (e) { console.error(`      ✗ 写注册表失败：${e.message}`); return false; }
  console.log('      ✔ 已移除注册（managed 拷贝保留，与 Kimi 官方一致）');
  return true;
}

/**
 * 构造某宿主的**卸载**步骤。Claude/Pi 的未安装态可良性跳过；Codex remove 的未知非零必须失败。
 *
 * @param {'claude'|'pi'|'codex'} host
 * @param {string} xkbHome
 * @param {string} targetRepo
 * @param {'project'|'user'} [scope='project']
 * @returns {Array<{title:string, kind?:'note', cmd?:{bin:string,args:string[],cwd:string}, allowFail?:boolean}>}
 */
export function hostUninstallSteps(host, xkbHome, targetRepo, scope = 'project') {
  const lvl = scope === 'user' ? '全局(user)' : '项目级';
  if (host === 'claude') {
    return [{
      title: `Claude Code：卸载${lvl}插件 kb@x-kb`,
      cmd: { bin: 'claude', args: ['plugin', 'uninstall', 'kb@x-kb', '--scope', scope], cwd: targetRepo },
      allowFail: true,
    }];
  }
  if (host === 'pi') {
    const ext = join(xkbHome, 'extension');
    const localFlag = scope === 'user' ? [] : ['-l'];
    return [{
      title: `Pi：移除${lvl} extension`,
      cmd: { bin: 'pi', args: ['remove', ext, ...localFlag], cwd: targetRepo },
      allowFail: true,
    }];
  }
  if (host === 'codex') {
    return [
      codexWriteWarningStep(),
      {
        title: 'Codex：移除用户级 plugin kb@x-kb',
        cmd: { bin: 'codex', args: ['plugin', 'remove', 'kb@x-kb'], cwd: targetRepo },
      },
    ];
  }
  throw new Error(`未知宿主：${host}`);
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
  const launch = resolveCommandLaunch(step.cmd);
  const r = spawnSync(launch.bin, launch.args, {
    cwd: step.cmd.cwd,
    stdio: 'inherit',
    env: launch.env,
    shell: false,
    windowsHide: true,
    windowsVerbatimArguments: launch.windowsVerbatimArguments ?? false,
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
  console.log(`      $ ${step.display ?? renderCmd(step.cmd)}`);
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
    else if (step.kind === 'kimi-install') ok = execKimiInstall(step, opts);
    else if (step.kind === 'kimi-uninstall') ok = execKimiUninstall(step, opts);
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
 * @returns {{target?:string, dryRun:boolean, host:'all'|'claude'|'pi'|'kimi'|'codex'|'none', scope:'project'|'user', refresh:boolean, dev:boolean, broadcast:boolean, uninstall:boolean, help:boolean, error?:string}}
 */
export function parseArgs(argv) {
  const out = { dryRun: false, host: 'all', scope: 'project', refresh: false, dev: false, broadcast: false, uninstall: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') out.help = true;
    else if (a === '-n' || a === '--dry-run') out.dryRun = true;
    else if (a === '-r' || a === '--refresh') out.refresh = true;
    else if (a === '--dev') out.dev = true;
    else if (a === '--broadcast') out.broadcast = true;
    else if (a === '--uninstall') out.uninstall = true;
    else if (a === '-s' || a === '--scope') {
      const v = argv[++i];
      if (!['project', 'user'].includes(v)) return { ...out, error: `--scope 取值须为 project|user，收到：${v}` };
      out.scope = v;
    } else if (a === '-H' || a === '--host') {
      const v = argv[++i];
      if (!['all', 'claude', 'pi', 'kimi', 'codex', 'none'].includes(v)) return { ...out, error: `--host 取值须为 all|claude|pi|kimi|codex|none，收到：${v}` };
      out.host = v;
    } else if (a.startsWith('-')) return { ...out, error: `未知选项：${a}` };
    else if (out.target === undefined) out.target = a;
    else return { ...out, error: `多余参数：${a}` };
  }
  if (out.broadcast && out.dev) return { ...out, error: '--broadcast 与 --dev 互斥（dev 是会话加载·不持久，无需广播）' };
  if (out.broadcast && out.scope === 'user') return { ...out, error: '--broadcast 仅用于 --scope project（--scope user 本就全局覆盖所有 worktree，去掉 --broadcast 即可）' };
  if (out.uninstall && out.dev) return { ...out, error: '--uninstall 与 --dev 互斥（dev 是会话加载，无需 teardown）' };
  return out;
}

/**
 * `--broadcast`：逐 worktree 铺开（仅 project scope，从 repo 家族任一目录跑均可）。
 *
 * 按 claude / pi 的不对称各自铺：
 *   - claude 只装**主 checkout**（v2.1.200+ 的 install 记录会传播到同 repo 所有 worktree）；
 *     且对每个非主 worktree 先跑一次 `plugin uninstall --scope project`（幂等·未装即良性失败），
 *     **自动清掉先前错装进 worktree 的 claude project 装**——无需解析宿主状态文件。
 *     enablement 仍由各自 worktree 的 `.claude/settings.json` 控制；若消费仓 gitignore 了 `.claude/*.json`，
 *     各 worktree 需各自补 `enabledPlugins`，或取消 gitignore 并提交一份 `.claude/settings.json`。
 *   - pi 无 worktree 传播 → 逐 worktree `-l` 装。
 *   - codex 是用户级 plugin → 只在主 checkout 语义区装一次。
 *   - 每个 worktree 各建/校验自己的 topology。
 *
 * 注意：不要与 `--refresh` 同用。`claude plugin disable kb@x-kb` 会按插件 ID 禁用，不区分 scope，
 * 会把同一机器的 `user-scope` 兜底也顺手关掉。
 *
 * @param {{dryRun:boolean, refresh:boolean}} opts
 * @param {string} targetRepo
 * @param {Array<{host:string,present:boolean}>} hosts
 */
function runBroadcast(opts, targetRepo, hosts) {
  const worktrees = resolveWorktrees(targetRepo);
  if (worktrees.length === 0) {
    console.error(`✗ --broadcast 需要 git 仓库（${targetRepo} 无 worktree 信息）。`);
    process.exit(1);
  }
  const mainWt = worktrees.find((w) => w.isMain);
  const wantCodex = hosts.some((h) => h.host === 'codex' && h.present);
  const codexScopeSummary = wantCodex ? '；codex 用户级只装一次' : '';

  console.log(`x-kb setup:extension（broadcast·逐 worktree 铺开）${opts.dryRun ? '（dry-run，不落地）' : ''}`);
  console.log(`  x-kb 安装根 : ${XKB_HOME}`);
  console.log(`  主 checkout : ${mainWt?.path ?? '（未定位）'}`);
  console.log(`  worktree    : ${worktrees.length} 个（claude install 记录传播全 worktree${codexScopeSummary}；每 worktree 补 enablement 开关）`);
  console.log(`  宿主        : ${hosts.map((h) => `${h.host}${h.present ? '✓' : '✗'}`).join('  ') || '（none）'}`);
  console.log('');

  for (const wt of worktrees) {
    console.log(`── ${wt.isMain ? '主 checkout' : 'worktree'}：${wt.path} ──`);
    // 非主 worktree 去掉 claude（从主 checkout 自动传播）、kimi/codex（per-user 全局·装一次即覆盖所有 worktree）。
    const wtHosts = wt.isMain
      ? hosts
      : hosts.filter((h) => h.host !== 'claude' && h.host !== 'kimi' && h.host !== 'codex');
    const topoDest = resolveTopologyTarget(wt.path, process.env.X_KB_DIR);
    const steps = buildPlan({
      xkbHome: XKB_HOME,
      targetRepo: wt.path,
      hosts: wtHosts,
      isWorktree: !wt.isMain,
      topology: { dest: topoDest, exists: existsSync(topoDest) },
      scope: 'project',
      refresh: opts.refresh,
      dev: false,
    });
    const ok = executePlan(steps, { dryRun: opts.dryRun });
    // 每 worktree（含主 checkout）补 enablement
    applyEnablement(wt.path, join(XKB_HOME, 'extension'), { dryRun: opts.dryRun });
    console.log('');
    if (!ok) { console.error(`✗ broadcast 中止于 ${wt.path}：上面有步骤失败。修复后重跑（幂等）。`); process.exit(1); }
  }

  if (opts.dryRun) console.log('✓ broadcast dry-run 完成：以上为将执行的计划，未改动任何文件或宿主。');
  else {
    if (wantCodex) console.log(CODEX_INSTALL_SUCCESS);
    const codexCompletion = wantCodex ? ' + codex 用户级只装一次' : '';
    console.log(`✓ broadcast 完成：claude install 在主 checkout（记录传播全 worktree）${codexCompletion} + 每 worktree 已补 enablement 开关；pi 逐 worktree；每 worktree topology 就绪。`);
    if (opts.refresh) {
      console.log('⚠ 注意：本次带 --refresh，执行过 claude plugin disable，会顺手关掉同一机器的 user-scope 兜底。');
      console.log('   若依赖 user-scope 兜底，请检查并重开。');
    }
  }
}

/**
 * `--uninstall --broadcast`：逐 worktree 卸载。
 * 每 worktree 移除 enablement（state-aware）；claude install 与 codex 用户级 plugin 只主 checkout 卸一次；pi 逐 worktree。
 * 不删 topology（保留 KB 数据）。
 *
 * @param {{dryRun:boolean}} opts
 * @param {string} targetRepo
 * @param {Array<{host:string,present:boolean}>} hosts
 */
function runUninstallBroadcast(opts, targetRepo, hosts) {
  const worktrees = resolveWorktrees(targetRepo);
  if (worktrees.length === 0) {
    console.error(`✗ --uninstall --broadcast 需要 git 仓库（${targetRepo} 无 worktree 信息）。`);
    process.exit(1);
  }
  const mainWt = worktrees.find((w) => w.isMain);
  const wantClaude = hosts.some((h) => h.host === 'claude' && h.present);
  const wantPi = hosts.some((h) => h.host === 'pi' && h.present);
  const wantKimi = hosts.some((h) => h.host === 'kimi' && h.present);
  const wantCodex = hosts.some((h) => h.host === 'codex' && h.present);
  const codexScopeSummary = wantCodex ? '；codex 主 checkout 卸一次' : '';

  console.log(`x-kb unsetup:extension（broadcast·逐 worktree 卸载）${opts.dryRun ? '（dry-run，不落地）' : ''}`);
  console.log(`  x-kb 安装根 : ${XKB_HOME}`);
  console.log(`  主 checkout : ${mainWt?.path ?? '（未定位）'}`);
  console.log(`  worktree    : ${worktrees.length} 个（逐 worktree 移除 enablement；claude 主 checkout 卸一次${codexScopeSummary}·pi 逐 worktree 卸）`);
  console.log(`  宿主        : ${hosts.map((h) => `${h.host}${h.present ? '✓' : '✗'}`).join('  ') || '（none）'}`);
  console.log('');

  // 1. 每 worktree 移除 enablement
  for (const wt of worktrees) {
    console.log(`── ${wt.isMain ? '主 checkout' : 'worktree'}：${wt.path} ──`);
    applyDisablement(wt.path, opts);
    console.log('');
  }

  // 2. claude install 只主 checkout 卸一次
  if (wantClaude && mainWt) {
    console.log(`── 主 checkout 卸 claude install ──`);
    const steps = hostUninstallSteps('claude', XKB_HOME, mainWt.path, 'project');
    if (!executePlan(steps, { dryRun: opts.dryRun })) { console.error('✗ claude uninstall 失败'); process.exit(1); }
    console.log('');
  }

  // 3. codex 用户级 plugin 只在主 checkout 语义区卸一次
  if (wantCodex && mainWt) {
    console.log('── 主 checkout 卸 codex 用户级 plugin ──');
    const steps = hostUninstallSteps('codex', XKB_HOME, mainWt.path, 'project');
    if (!executePlan(steps, { dryRun: opts.dryRun })) { console.error('✗ codex uninstall 失败'); process.exit(1); }
    console.log('');
  }

  // 4. pi 逐 worktree 卸
  if (wantPi) {
    for (const wt of worktrees) {
      console.log(`── ${wt.isMain ? '主 checkout' : 'worktree'} 卸 pi：${wt.path} ──`);
      const steps = hostUninstallSteps('pi', XKB_HOME, wt.path, 'project');
      if (!executePlan(steps, { dryRun: opts.dryRun })) { console.error(`✗ pi uninstall 失败于 ${wt.path}`); process.exit(1); }
      console.log('');
    }
  }

  // 5. kimi 全局注册只卸一次（per-user，无 worktree 概念）
  if (wantKimi) {
    console.log('── 卸 kimi（全局注册）──');
    const steps = [kimiUninstallStep({ kimiHome: resolveKimiHome() })];
    if (!executePlan(steps, { dryRun: opts.dryRun })) { console.error('✗ kimi uninstall 失败'); process.exit(1); }
    console.log('');
  }

  if (opts.dryRun) console.log('✓ uninstall broadcast dry-run 完成：以上为将卸载的计划，未改动任何文件或宿主。');
  else {
    if (wantCodex) console.log(CODEX_UNINSTALL_SUCCESS);
    const codexCompletion = wantCodex ? '/codex 用户级 plugin' : '';
    console.log(`✓ uninstall broadcast 完成：已逐 worktree 移除 enablement + 主 checkout 卸 claude install${codexCompletion} + pi 逐 worktree 卸（不删 topology）。`);
  }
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
  const gitPath = join(targetRepo, '.git');
  if (!existsSync(gitPath)) {
    console.log(`⚠ 目标仓不是 git 仓库（${targetRepo}）：非托管的 topology 写入将走 .bak 备份分支。`);
  }
  // git worktree 的根含 `.git` **文件**（gitdir 指针）而非目录——据此提示共享/软链策略。
  const isWorktree = existsSync(gitPath) && statSync(gitPath).isFile();

  const hosts = detectHosts(opts.host);

  // --uninstall 路径（teardown，不碰 topology）
  if (opts.uninstall) {
    if (opts.broadcast) { runUninstallBroadcast(opts, targetRepo, hosts); return; }
    const tag = opts.dryRun ? '（dry-run，不落地）' : '';
    console.log(`x-kb unsetup:extension${tag}`);
    console.log(`  x-kb 安装根 : ${XKB_HOME}`);
    console.log(`  目标仓      : ${targetRepo}`);
    console.log(`  模式        : uninstall`);
    console.log('');

    // 1. 移除 enablement
    applyDisablement(targetRepo, { dryRun: opts.dryRun });
    console.log('');

    // 2. 宿主卸载（按 opts.host 过滤 present 宿主）
    const uninstallingCodex = hosts.some((h) => h.host === 'codex' && h.present);
    for (const h of hosts) {
      if (!h.present) {
        console.log(`  ↷ 跳过 ${h.host}：本机未找到`);
        continue;
      }
      const steps = h.host === 'kimi'
        ? [kimiUninstallStep({ kimiHome: resolveKimiHome() })]
        : hostUninstallSteps(h.host, XKB_HOME, targetRepo, opts.scope);
      if (!executePlan(steps, { dryRun: opts.dryRun })) { console.error('✗ 卸载中止'); process.exit(1); }
    }

    if (opts.dryRun) console.log('\n✓ dry-run 完成：以上为将卸载的计划，未改动任何文件或宿主。');
    else {
      if (uninstallingCodex) console.log(`\n${CODEX_UNINSTALL_SUCCESS}`);
      console.log('\n✓ 已卸载 enablement + 宿主 install（不删 topology，KB 数据保留）。');
    }
    return;
  }

  if (opts.broadcast) { runBroadcast(opts, targetRepo, hosts); return; }
  // 防守：worktree 里做 claude 持久 project 装 = 常见错位（该装进主 checkout）。拦下 claude 步骤、改指主 checkout。
  const guardClaude = shouldGuardClaudeProjectInstall({ isWorktree, dev: opts.dev, scope: opts.scope, hosts });
  const mainCheckout = guardClaude ? resolveMainCheckout(targetRepo) : null;
  const effectiveHosts = guardClaude ? hosts.filter((h) => h.host !== 'claude') : hosts;
  const topoDest = resolveTopologyTarget(targetRepo, process.env.X_KB_DIR);
  const steps = buildPlan({
    xkbHome: XKB_HOME,
    targetRepo,
    hosts: effectiveHosts,
    isWorktree,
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
  console.log(`  宿主        : ${hosts.map((h) => `${h.host}${h.present ? '✓' : '✗'}`).join('  ') || '（none）'}${guardClaude ? '   ⚠ claude 项目级装被拦截（worktree，见末尾）' : ''}`);
  if (!opts.dev) console.log(`  范围        : ${opts.scope}${opts.scope === 'user' ? '（全局·一次覆盖所有仓/worktree）' : '（本仓）'}`);
  console.log('');

  const ok = executePlan(steps, { dryRun: opts.dryRun });
  console.log('');
  if (!ok) { console.error('✗ 安装中止：上面有步骤失败。修复后可重跑（脚本幂等，已装步骤自动跳过或良性失败）。'); process.exit(1); }

  if (guardClaude) {
    console.log('⚠ 已拦截 claude 项目级持久装：目标是 git worktree。');
    console.log('   Claude v2.1.200+ 的 install 记录会传播到同 repo 的所有 worktree，但 enablement 闸（enabledPlugins）');
    console.log('   落在各 worktree 自己的 .claude/settings.json；若 .claude/*.json 被 gitignore，装进 worktree');
    console.log('   只给本 worktree 写了开关，别的 worktree 仍要自己补（或取消 gitignore 并提交 settings）。');
    if (mainCheckout && resolve(mainCheckout) !== targetRepo) {
      console.log('   改对主 checkout 安装：');
      console.log(`      $ node ${join(XKB_HOME, 'bin', 'setup-extension.mjs')} ${mainCheckout} --host claude`);
    } else {
      console.log('   请对该 repo 的主 checkout（git worktree list 首条）安装。');
    }
    console.log('   一键铺开（claude 装主 checkout·每 worktree 补 enablement 开关·pi 逐 worktree）：');
    console.log(`      $ node ${join(XKB_HOME, 'bin', 'setup-extension.mjs')} ${mainCheckout ?? '<主checkout>'} --host all --broadcast`);
    console.log('   或：--scope user（全局，任意目录一次覆盖所有 worktree）/ --dev（会话加载，不持久）。');
    console.log('   （本 worktree 的 topology 已照常处理；pi 等其他宿主不受影响。）');
    console.log('');
  }

  if (opts.dryRun) console.log('✓ dry-run 完成：以上为将执行的计划，未改动任何文件或宿主。');
  else if (opts.dev) console.log('✓ dev 计划就绪：topology 已建；运行上面的会话级命令即用 dev 版 extension（会话内·不持久·不碰 marketplace，零全局污染）。');
  else {
    if (effectiveHosts.some((h) => h.host === 'codex' && h.present)) console.log(CODEX_INSTALL_SUCCESS);
    if (guardClaude && !effectiveHosts.some((h) => h.present)) console.log('✓ topology 已就绪；claude 项目级装被拦截（见上）。改指主 checkout 后用 broadcast 统一处理各 worktree 的 enablement，install 记录本身会传播全 worktree。');
    else console.log('✓ 接入完成。新开一个宿主会话即可看到 SessionStart / context 注入的候选场景菜单。');
  }
}

// 仅作为脚本直接运行时执行 main；被 import（测试）时只暴露纯函数。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
