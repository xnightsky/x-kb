#!/usr/bin/env node
/**
 * @file kb-topology-vars.mjs — `.kb-topology.yaml` 内置变量插值（纯逻辑）
 * @module cli/lib/kb-topology-vars
 *
 * 加载态对 topology 对象的**字符串值**做 `${VAR}` 替换。仅认**大写 SNAKE** 令牌
 * （`${UPPER_SNAKE}`）——小写 `${skills}`/`${plans}` 那套（skill 正文层路径别名，见
 * kb-paths.DEFAULT_PATHS）原样穿过、零碰撞。
 *
 * 两个内置变量均为 **run-global 常量**（同一次运行内与文件无关），故「每文件解析后就地替换」
 * 等价于「全展开后统一替换」：
 *   - `${X_KB_HOME}` —— x-kb 安装根（从本模块位置上溯，cli/lib → ../..），零配置；
 *   - `${REPO_ROOT}` —— 宿主仓根（findRepoRoot(cwd)，复用 kb-paths.repoRoot）。
 *
 * 未知大写令牌 → **报错**（fail loud，列出 known）：没开 env 透传，未知即拼写错，
 * 报错远好过留空产生「${X_KB_HOM}/base.yaml 文件不存在」这种绕圈错误。
 *
 * 替换只在**内存加载态**；写动词（chain/node/enable/disable）走 yaml.parseDocument 定点编辑，
 * 磁盘文件永远保留可移植的 `${VAR}` 原文，绝不把绝对路径烤回文件。
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot } from './kb-paths.mjs';

/** x-kb 安装根：本模块在 `cli/lib/` 下，上溯两级即仓库根。跟随正在跑的 x-kb 二进制，零配置。 */
export const xKbHome = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * 构造 run-global 变量表。
 *
 * @param {{ xKbHome?: string, repoRoot?: string }} [overrides] - 测试注入用；缺省取真实推导值。
 * @returns {Record<string, string>}
 */
export function buildVarMap(overrides = {}) {
  return {
    X_KB_HOME: overrides.xKbHome ?? xKbHome,
    REPO_ROOT: overrides.repoRoot ?? repoRoot,
  };
}

/** 只认大写 SNAKE 令牌：`${UPPER_SNAKE}`。小写/混合原样穿过（留给 skill 正文层）。 */
const VAR_TOKEN = /\$\{([A-Z][A-Z0-9_]*)\}/g;

/**
 * 对单个字符串做变量替换；含未知大写令牌则报错。
 * 单趟替换（String.replace），替换值不再二次扫描，无自引用死循环风险。
 *
 * @param {string} str
 * @param {Record<string, string>} vars
 * @returns {string}
 */
function interpolateString(str, vars) {
  const unknown = [];
  const out = str.replace(VAR_TOKEN, (m, name) => {
    if (Object.prototype.hasOwnProperty.call(vars, name)) return vars[name];
    unknown.push(name);
    return m;
  });
  if (unknown.length > 0) {
    const tokens = unknown.map((n) => `\${${n}}`).join(', ');
    throw new Error(`未知拓扑变量 ${tokens}（可用: ${Object.keys(vars).join(', ')}）`);
  }
  return out;
}

/**
 * 递归对 topology 对象所有**字符串值**做 `${VAR}` 替换（纯函数，返回新对象/值，不改入参）。
 * 只替换值不动键；数字/布尔/null 原样返回。
 *
 * @param {unknown} node
 * @param {Record<string, string>} vars
 * @returns {unknown}
 */
export function interpolateVars(node, vars) {
  if (typeof node === 'string') return interpolateString(node, vars);
  if (Array.isArray(node)) return node.map((v) => interpolateVars(v, vars));
  if (node && typeof node === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(node)) out[k] = interpolateVars(v, vars);
    return out;
  }
  return node;
}
