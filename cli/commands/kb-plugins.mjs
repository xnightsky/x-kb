/**
 * @file kb-plugins.mjs — 显式列出当前 PATH 可发现的外部子命令插件。
 * @module cli/commands/kb-plugins
 *
 * 列表只读取目录与文件属性，不执行插件、不调用 manifest，也不保存安装快照。
 */
import { listPluginExecutables } from '../lib/kb-cli-subcmd.mjs';

/** x-kb 内置命令名；同名外部插件永远不会进入尾部分发。 */
export const BUILTIN_COMMANDS = new Set([
  'validate', 'flow', 'chains', 'chain', 'node', 'scenarios', 'scenario', 'run-node',
  'attention', 'skills', 'plugins', 'enable', 'disable', 'trace-on', 'trace-off',
]);

/**
 * 运行 `x-kb plugins list`。
 *
 * @param {string[]} argv
 * @param {{wantJson?:boolean, env?:NodeJS.ProcessEnv, platform?:string}} [opts]
 * @returns {number}
 */
export function runPluginsCli(argv, opts = {}) {
  const [sub, ...rest] = argv;
  if (sub !== 'list' || rest.length > 0) {
    console.error('用法: x-kb plugins list [--json]');
    return 2;
  }
  const result = listPluginExecutables({
    env: opts.env ?? process.env,
    platform: opts.platform ?? process.platform,
    builtinNames: BUILTIN_COMMANDS,
  });
  if (opts.wantJson) {
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }
  if (result.plugins.length === 0) {
    console.log('未发现 PATH 可调用的 x-kb 外部插件。');
  } else {
    console.log('当前 PATH 可发现的 x-kb 外部插件：');
    for (const plugin of result.plugins) {
      const suffix = plugin.status === 'available'
        ? ''
        : plugin.status === 'shadowed'
          ? `  [被 ${plugin.shadowedBy} 遮蔽]`
          : '  [与内置命令冲突，不会执行]';
      console.log(`  ${plugin.name.padEnd(16)} ${plugin.path}${suffix}`);
    }
  }
  for (const warning of result.warnings) {
    if (warning.code === 'not-executable') console.warn(`⚠ ${warning.path} 名字符合插件约定，但不可执行`);
    if (warning.code === 'shadowed') console.warn(`⚠ ${warning.path} 被 ${warning.shadowedBy} 遮蔽`);
    if (warning.code === 'blocked-by-builtin') console.warn(`⚠ ${warning.path} 与内置命令 ${warning.name} 冲突`);
  }
  return 0;
}
