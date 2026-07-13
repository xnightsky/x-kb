/**
 * 场景菜单渲染 —— 投递层两个 adapter（Claude Code hooks / pi extension）共用的纯函数。
 * 不读文件、不启动进程；数据由各 adapter 从 `x-kb scenarios --json` 取来后传入。
 * 契约见 docs/architecture/injection-contract.md（不变量 2/3：字段读 `label`、载荷自包含）。
 *
 * @module extension/core/kb-menu
 */

const MAX_MENU_CHARS = 9000; // 压在 additionalContext 10k 硬上限内

/** 消费说明书：菜单自包含，脱离 x-kb Skill 也自明可用（不变量 3）。 */
const CONSUME_HINT =
  '本菜单出现即证明本仓已接 x-kb（拓扑可能不在仓根，无需 `ls .kb-topology.yaml` 自检）。消费方式：`x-kb skills get core` 与 `x-kb scenario <id>` 均为终端命令、在 Bash/shell 里执行——前者是用法总纲，后者展开该场景的 flow / 节点正文。';

/**
 * 把 `x-kb scenarios --json` 的场景条目渲染成自包含菜单（陈述句，不可命令式）。
 * 字段对齐 CLI 真实输出 `{id, label}`；缺字段的坏条目滤除。
 *
 * @param {{id: string, label: string}[]} menu - 场景条目（id + label）。
 * @returns {string} 前言 + 场景清单 + 消费说明书，截到上限内。
 */
export function renderScenarioMenu(menu) {
  const entries = Array.isArray(menu) ? menu : [];
  const lines = entries
    .filter((item) => item && typeof item.id === 'string' && typeof item.label === 'string')
    .map((item) => `- ${item.id}: ${item.label}`);
  const text = [
    '事实：当前仓库提供以下候选场景（编排入口）。AI/调用方仍需结合用户意图自行选择；CLI 不替代选择。',
    ...lines,
    CONSUME_HINT,
  ].join('\n');
  return text.slice(0, MAX_MENU_CHARS);
}
