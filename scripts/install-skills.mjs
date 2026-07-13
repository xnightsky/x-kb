#!/usr/bin/env node
// 把 skills-def/cli/<name>/（含 SKILLS.md）安装到 ~/.claude/skills/<name>/ 与 ~/.agents/skills/<name>/。
//
// 只装 cli/ 组 —— 消费侧「入口 skill」：宿主全局发现 · 描述触发 · 跨仓可见。
// skills/ 组（kb-* 领域 skill）不装宿主：经 kb-routing / scenario 披露锚点就地消费
//   （见 skills-def/skills/INSTALL.md）。两组走「不同安装方式」，本脚本只负责方式 A。
// 安装产物文件名落为 SKILL.md（宿主发现约定），源保持 SKILLS.md（与本仓 kb-* 一致），脚本自动改名。
// 同时装到 .claude 与 .agents 两根，兼容不同 AI 运行时的 skill 发现路径。
// 纯 Node、跨平台、无第三方依赖。真相源在 skills-def/cli/。

import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "skills-def", "cli");
const destDirs = [
  join(homedir(), ".claude", "skills"),
  join(homedir(), ".agents", "skills"),
];

if (!existsSync(srcDir)) {
  console.error(`✗ 源目录不存在：${srcDir}`);
  process.exit(1);
}

// cli/ 下每个含 SKILLS.md 的子目录 = 一个入口 skill。
const skills = readdirSync(srcDir).filter((name) => {
  const d = join(srcDir, name);
  return statSync(d).isDirectory() && existsSync(join(d, "SKILLS.md"));
});

if (skills.length === 0) {
  console.error(`✗ ${srcDir} 下无含 SKILLS.md 的入口 skill`);
  process.exit(1);
}

for (const destRoot of destDirs) {
  mkdirSync(destRoot, { recursive: true });
  for (const name of skills) {
    const dest = join(destRoot, name);
    rmSync(dest, { recursive: true, force: true }); // 覆盖旧产物
    cpSync(join(srcDir, name), dest, { recursive: true });
    // 源 SKILLS.md → 产物 SKILL.md（宿主发现约定）
    const plural = join(dest, "SKILLS.md");
    const singular = join(dest, "SKILL.md");
    if (existsSync(plural)) {
      rmSync(singular, { force: true });
      renameSync(plural, singular);
    }
  }
  console.log(`✓ 安装 ${skills.length} 个入口 skill 到 ${destRoot}`);
}

console.log(
  `完成：${skills.join("、")}（全局；未接 x-kb 的仓由 skill 内 guard 自熄火）`,
);
