#!/usr/bin/env node
/**
 * @file kb-manifest.mjs — .kb-manifest.yaml 的唯一解析入口
 * @module skills-def/kb/helper/kb-manifest
 *
 * 抽出此模块的原因：kb-resolve / kb-check-consistency / run-replay 三处
 * 原本各写了一份相同的 `paths:` 段正则状态机，属重复实现，改一处易漏其余两处。
 * 这里集中维护解析逻辑，三个消费方各取所需（合并默认值 / 只看实写 / 取 keys）。
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';

/**
 * 定位宿主仓库根：从起点（默认 process.cwd()）向上走，遇到含 `.git` 或 `.kb-manifest.yaml`
 * 的目录即为宿主根；到文件系统根仍未命中则回退起点。
 *
 * 为什么不再用 `__dirname` 三级上溯：本模块抽离为独立仓（x-kb）后，helper 不再固定位于
 * `<host>/skills-def/kb/helper/`，三级上溯会漂到宿主之外。改由**调用进程的 cwd** 定位宿主——
 * `kb:doctor`/SessionStart 钩子从宿主根跑 → 解析到宿主；x-kb 自检 `pnpm run check`
 * 由 pnpm 以包目录为 cwd 跑 → 解析到 x-kb 自身（自检该测自己）。
 *
 * @param {string} [start=process.cwd()] - 起始目录。
 * @returns {string} 宿主仓库根的绝对路径。
 */
export function findRepoRoot(start = process.cwd()) {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, '.git')) || existsSync(join(dir, '.kb-manifest.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return resolve(start);
    dir = parent;
  }
}

/** 宿主仓库根（按调用进程 cwd 解析，见 {@link findRepoRoot}）。 */
export const repoRoot = findRepoRoot();

/** .kb-manifest.yaml 的绝对路径（宿主根下的本地配置实例；缺失时各消费方回退默认值） */
export const manifestPath = resolve(repoRoot, '.kb-manifest.yaml');

/** manifest 缺失时的硬编码回退路径表 */
export const DEFAULTS = {
  rules: '.',
  panel: '.',
  plans: 'docs/plans',
  research: 'docs/research',
  roadmap: 'docs/roadmap',
  guides: 'docs/guides',
  skills: 'skills-def',
  memory: 'kb-memory',   // kb-memory 数据目录（含 INDEX.md + lessons/）；消费方可经 .kb-manifest.yaml 重指向宿主本地目录
};

/** policy 缺省：kb-recall 召回执行努力档位 + kb-curate 触发权限。manifest 未写时回退到此。 */
export const POLICY_DEFAULTS = {
  default_depth: 'L1',     // L0..L4：召回默认深度
  scan_decisions: 'lazy',  // always|lazy|off：决策地图扫描时机
  ceremony: 'minimal',     // auto|minimal|full：召回输出仪式（minimal=默认轻量；仅真排链多源时现场升 full）
  cascade: 'auto',         // auto|off：是否自动级联子模式
  max_cascade_depth: '2',
  curate_initiation: 'auto-scan', // auto-scan|manual：kb-curate 触发权限（auto-scan=Agent/doctor 可自调只读 scan；execute 人批闸门不受此影响）
  memory_calibration: 'auto-detect', // auto-detect|manual：kb-memory 召回时自动跑陈旧/矛盾检测并提示；破坏性写改仍走人批闸门
};

/**
 * 外部 KB 注册表缺省（与提交真相源 skills-def/kb/.kb-manifest.example.yaml 保持一致）。
 * 每源四字段契约：
 *   enabled      'true'|'false'  总开关；false 时路由/调度一律跳过该源
 *   probe        builtin|mcp:<server>|cli:<bin>  可用性探测方式；探测不过=视同 enabled:false（跳过不阻塞）
 *   recall       research-first|none  召回策略；research-first=检索前先查 ${research} 已沉淀，命中即不重搜
 *   source_grade S0..S4  该源产出的默认信源等级上限（源 skill 校准用，协议见 docs/external-sources-protocol.md）
 */
export const EXTERNAL_SOURCE_DEFAULTS = {
  web: { enabled: 'true', probe: 'builtin', recall: 'research-first', source_grade: 'S1-S3' },
  deepwiki: { enabled: 'true', probe: 'mcp:deepwiki', recall: 'research-first', source_grade: 'S2' },
  context7: { enabled: 'true', probe: 'mcp:context7', recall: 'none', source_grade: 'S1' },
  notion: { enabled: 'false', probe: 'cli:ntn', recall: 'none', source_grade: 'S2' },
};

/**
 * 极简 YAML 解析：只处理某个顶层段（如 `paths:` / `policy:`）下的 `key: "value"` 行。
 * 不是通用 YAML parser，只服务 .kb-manifest.yaml 的固定 schema。
 * 返回 manifest 中"实际写出"的键（不含 DEFAULTS 合并）。
 *
 * @behavior
 *   Given 一段 .kb-manifest.yaml 文本与目标顶层段名（如 'paths'）；
 *   When    扫描到该段并逐行匹配缩进的 `key: value`（值可带引号或带行内注释）；
 *   Then    返回该段实写键值对；带引号取引号内内容，无引号剥离 `空白+#` 行内注释；遇下一个顶层键即停止。
 *
 * @param {string} content - .kb-manifest.yaml 的完整文本。
 * @param {string} section - 顶层段名，如 `'paths'` 或 `'policy'`。
 * @returns {Record<string, string>} 该段中实际写出的键值对；段不存在或为空时返回 `{}`。
 */
function parseSection(content, section) {
  const out = {};
  let inSection = false;
  const head = new RegExp(`^${section}:\\s*$`);
  for (const line of content.split('\n')) {
    const trimmed = line.trimEnd();
    if (head.test(trimmed)) { inSection = true; continue; }
    if (inSection && /^\S/.test(trimmed)) { inSection = false; continue; }
    if (!inSection) continue;
    const m = trimmed.match(/^\s+(\w+):\s*(.+?)\s*$/);
    if (!m) continue;
    let val = m[2];
    const quoted = val.match(/^"([^"]*)"|^'([^']*)'/);
    if (quoted) {
      val = quoted[1] ?? quoted[2];           // 带引号：取引号内内容
    } else {
      val = val.replace(/\s+#.*$/, '').trim(); // 无引号：剥离行内注释（YAML 惯例：空白+#）
    }
    out[m[1]] = val;
  }
  return out;
}

/**
 * 解析 `paths:` 段（返回实写键，不与 DEFAULTS 合并）。
 *
 * @behavior
 *   Given manifest 文本含 `paths:` 段；
 *   When    调用本函数；
 *   Then    只返回 manifest 里真实写出的路径键，由消费方自行决定是否与 {@link DEFAULTS} 合并。
 *
 * @param {string} content - .kb-manifest.yaml 的完整文本。
 * @returns {Record<string, string>} 实写的路径键值对（如 `{ plans: 'docs/plans' }`）。
 */
export function parseManifestPaths(content) {
  return parseSection(content, 'paths');
}

/**
 * 解析 `policy:` 段（返回实写键，不与 POLICY_DEFAULTS 合并）。
 *
 * @behavior
 *   Given manifest 文本含 `policy:` 段；
 *   When    调用本函数；
 *   Then    只返回实写的档位旋钮，由消费方自行决定是否与 {@link POLICY_DEFAULTS} 合并。
 *
 * @param {string} content - .kb-manifest.yaml 的完整文本。
 * @returns {Record<string, string>} 实写的 policy 档位键值对（如 `{ default_depth: 'L1' }`）。
 */
export function parseManifestPolicy(content) {
  return parseSection(content, 'policy');
}

/**
 * 解析 `external_sources:` 段（两级嵌套：源名 → 字段表；返回实写键，不与 EXTERNAL_SOURCE_DEFAULTS 合并）。
 * parseSection 只认一级缩进，外部源注册表是两级结构，故单独实现；同样不是通用 YAML parser。
 *
 * @behavior
 *   Given manifest 文本含 `external_sources:` 段且源条目为两级缩进（源名行 + 字段行）；
 *   When    逐行扫描：一级缩进且以冒号结尾=源名，二级缩进 `key: value`=该源字段（引号/行内注释处理同 parseSection）；
 *   Then    返回 `{ 源名: { 字段: 值 } }`；遇下一个顶层键停止；段不存在返回 `{}`。
 *
 * @param {string} content - .kb-manifest.yaml 的完整文本。
 * @returns {Record<string, Record<string, string>>} 实写的源注册表（如 `{ notion: { enabled: 'true' } }`）。
 */
export function parseManifestExternalSources(content) {
  const out = {};
  let inSection = false;
  let current = null;
  for (const line of content.split('\n')) {
    const trimmed = line.trimEnd();
    if (/^external_sources:\s*$/.test(trimmed)) { inSection = true; current = null; continue; }
    if (inSection && /^\S/.test(trimmed)) { inSection = false; current = null; continue; }
    if (!inSection) continue;
    // 一级缩进（2 空格）源名行：`  web:`
    const src = trimmed.match(/^ {2}(\w+):\s*(#.*)?$/);
    if (src) { current = src[1]; out[current] = out[current] ?? {}; continue; }
    if (!current) continue;
    // 二级缩进字段行：`    enabled: true  # 注释`
    const m = trimmed.match(/^ {4,}(\w+):\s*(.+?)\s*$/);
    if (!m) continue;
    let val = m[2];
    const quoted = val.match(/^"([^"]*)"|^'([^']*)'/);
    if (quoted) {
      val = quoted[1] ?? quoted[2];
    } else {
      val = val.replace(/\s+#.*$/, '').trim();
    }
    out[current][m[1]] = val;
  }
  return out;
}
