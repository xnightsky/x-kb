/**
 * 启动 bootstrap / menu 降级渲染 —— 两个 adapter 共用的纯函数。
 * 不读文件、不启动进程；数据由 adapter 从 CLI 取得后传入。
 * 契约见 docs/architecture/injection-contract.md。
 *
 * @module extension/core/kb-menu
 */

const MAX_MENU_CHARS = 9000; // 压在 additionalContext 10k 硬上限内

const BOOTSTRAP_HINT =
  '事实：core 已由当前 adapter 从 x-kb CLI 披露。下一条主动 x-kb 命令应为 `x-kb scenario <id> --json`；随后需要原样执行返回的 `next_action`，并按 core 推进到明确完成。';

/** 消费说明书：菜单自包含，脱离 x-kb Skill 也自明可用（不变量 3）。 */
const CONSUME_HINT =
  '本菜单出现即证明本仓已接 x-kb（拓扑可能不在仓根，无需 `ls .kb-topology.yaml` 自检）。正确消费顺序（协议事实）：先完成宿主/仓库要求的强制启动规则读取；第一条 x-kb 命令必须且只能是 `x-kb skills get core`，并等待其输出；不得先运行 `which x-kb`、`x-kb --version`、`x-kb scenarios` 或任务相关仓库读取。随后按用户意图选择场景并运行 `x-kb scenario <id> --json`，原样执行返回的 `next_action`。命中或展开场景不等于完成消费，后续须按 core 推进到明确完成。';

/** @param {unknown} menu @returns {string[]} */
function scenarioLines(menu) {
  return (Array.isArray(menu) ? menu : [])
    .filter((item) => item && typeof item.id === 'string' && typeof item.label === 'string')
    .map((item) => `- ${item.id}: ${item.label}`);
}

/**
 * 把 CLI 当场返回的 core 与候选场景组成完整 bootstrap；固定内容超预算时返回 null。
 *
 * @param {{core?: {body?: string}|null, menu?: {id: string, label: string}[]}} input
 * @returns {string|null}
 */
export function renderBootstrap({ core, menu } = {}) {
  const coreBody = typeof core?.body === 'string' ? core.body.trim() : '';
  const lines = scenarioLines(menu);
  if (!coreBody || lines.length === 0) return null;

  const prefix = `${coreBody}\n\n## 当前候选场景\n`;
  const suffix = `\n\n${BOOTSTRAP_HINT}`;
  const remaining = MAX_MENU_CHARS - prefix.length - suffix.length;
  if (remaining <= 0) return null;

  const selected = [];
  let used = 0;
  for (const line of lines) {
    const extra = line.length + (selected.length > 0 ? 1 : 0);
    if (used + extra > remaining) break;
    selected.push(line);
    used += extra;
  }
  return selected.length > 0 ? `${prefix}${selected.join('\n')}${suffix}` : null;
}

/**
 * 把 `x-kb scenarios --json` 的场景条目渲染成自包含菜单（陈述句，不可命令式）。
 * 字段对齐 CLI 真实输出 `{id, label}`；缺字段的坏条目滤除。
 *
 * @param {{id: string, label: string}[]} menu - 场景条目（id + label）。
 * @returns {string} 前言 + 场景清单 + 消费说明书，截到上限内。
 */
export function renderScenarioMenu(menu) {
  const lines = scenarioLines(menu);
  const text = [
    '事实：当前仓库提供以下候选场景（编排入口）。AI/调用方仍需结合用户意图自行选择；CLI 不替代选择。',
    ...lines,
    CONSUME_HINT,
  ].join('\n');
  return text.slice(0, MAX_MENU_CHARS);
}
