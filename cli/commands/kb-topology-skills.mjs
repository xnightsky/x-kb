#!/usr/bin/env node
/**
 * @file kb-topology-skills.mjs — kb-cli 自说明书召回（skills list / get）
 * @module cli/commands/kb-topology-skills
 *
 * `kb-cli skills` 教 AI/用户「怎么用 kb-cli 本身」，只读、确定性。数据源是顶层
 * `skills-data/<topic>/SKILLS.md`（与 `skills-def/skills/` 的 kb-* 领域 skill 物理分开）。
 *   - list：扫 skills-data/*，输出 id + frontmatter.description。
 *   - get <topic>：吐该主题 SKILLS.md 正文。
 * 不做 Fuse 模糊 recall（模糊 = CLI 替 AI 做语义选择，违背确定性哲学）；get 按精确 id。
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { wrapTag } from '../lib/kb-format.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_SKILLS_DATA_DIR = resolve(__dirname, '../..', 'skills-data');

/**
 * 解析 SKILLS.md：拆 `---` 之间的 YAML frontmatter 与正文 body。
 *
 * @param {string} text
 * @returns {{ front: Record<string, any>, body: string }}
 */
export function parseSkillDoc(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { front: {}, body: text };
  let front = {};
  try {
    front = parseYaml(m[1]) ?? {};
  } catch {
    front = {};
  }
  return { front, body: m[2] };
}

/**
 * 扫 skills-data/*，返回每个主题的 { id, description, path }（按 id 排序）。
 *
 * @param {string} dir
 * @returns {{ id: string, description: string, path: string }[]}
 */
export function listSkillTopics(dir = DEFAULT_SKILLS_DATA_DIR) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((id) => existsSync(join(dir, id, 'SKILLS.md')))
    .sort()
    .map((id) => {
      const path = join(dir, id, 'SKILLS.md');
      const { front } = parseSkillDoc(readFileSync(path, 'utf-8'));
      return { id, description: front.description ?? '', path };
    });
}

/**
 * skills 子命令 CLI 入口（list / get）。
 *
 * @param {string[]} args
 * @param {{ wantJson?: boolean, skillsDataDir?: string }} [opts]
 * @returns {number} 退出码
 */
export function runSkillsCli(args, opts = {}) {
  const format = opts.format ?? (opts.wantJson ? 'json' : 'raw');
  const wantJson = format === 'json';
  const dir = opts.skillsDataDir ?? DEFAULT_SKILLS_DATA_DIR;
  const positional = args.filter((a) => !a.startsWith('--'));
  const sub = positional[0];

  // 无参 或 list
  if (!sub || sub === 'list') {
    const topics = listSkillTopics(dir);
    if (wantJson) {
      console.log(JSON.stringify(topics.map(({ id, description }) => ({ id, description })), null, 2));
      return 0;
    }
    if (format === 'tag') {
      const body = topics.map((t) => `${t.id}\t${t.description}`).join('\n');
      console.log(wrapTag({ cmd: 'skills', kind: 'menu', body }));
      return 0;
    }
    for (const t of topics) console.log(`${t.id}\t${t.description}`);
    return 0;
  }

  if (sub === 'get') {
    const topicId = positional[1];
    if (!topicId) {
      console.error('✗ 用法: kb-cli skills get <topic>');
      return 1;
    }
    const topics = listSkillTopics(dir);
    const topic = topics.find((t) => t.id === topicId);
    if (!topic) {
      const ids = topics.map((t) => t.id);
      if (wantJson) {
        console.log(JSON.stringify({ ok: false, error: `未找到主题: ${topicId}`, available_ids: ids }, null, 2));
      } else {
        console.error(`✗ 未找到主题「${topicId}」。可用主题: ${ids.join(', ')}`);
      }
      return 1;
    }
    const { front, body } = parseSkillDoc(readFileSync(topic.path, 'utf-8'));
    if (wantJson) {
      console.log(JSON.stringify({ id: topic.id, description: front.description ?? '', body: body.trimEnd() }, null, 2));
      return 0;
    }
    const out = body.trimEnd();
    console.log(format === 'tag' ? wrapTag({ cmd: 'skills', id: topic.id, kind: 'disclose', body: out }) : out);
    return 0;
  }

  console.error(`✗ 未知 skills 子命令: ${sub}；可用: list / get <topic>`);
  return 1;
}
