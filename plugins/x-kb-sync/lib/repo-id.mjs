/**
 * @file repo-id.mjs — 从本仓 remote URL 派生精简 id，拼成 gist 内文件名 kb-topology.<id>.yaml。
 *
 * 收益：远端文件自识别属于哪个仓、防拉错仓、前向兼容「一 gist 多仓」、非点名绕开 GitHub dotfile 坑。
 * git 经注入 runGit 缝，便于确定性测试。
 */
import { spawnSync } from 'node:child_process';
import { basename, resolve } from 'node:path';
import { sha256 } from './util.mjs';

/** 归一 ssh/https 等 remote URL 到 `host/path`（小写、无协议/无 git@/无尾 .git/无尾斜杠）。 */
export function normalizeRepoUrl(url) {
  let s = String(url).trim();
  s = s.replace(/^ssh:\/\//, '').replace(/^https?:\/\//, '').replace(/^git:\/\//, '');
  s = s.replace(/^git@/, '');
  s = s.replace(/^([^/:]+):/, '$1/'); // scp 式 host:path → host/path
  s = s.replace(/\.git$/, '').replace(/\/+$/, '');
  return s.toLowerCase();
}

/** slug = 末段仓名清洗成 [a-z0-9-]。 */
function slugify(s) {
  const seg = s.split('/').filter(Boolean).pop() || 'repo';
  return seg.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'repo';
}

/** 默认 git 缝：读 origin remote URL。 */
function defaultRunGit(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf-8' });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/**
 * @param {{ cwd: string, runGit?: Function }} ctx
 * @returns {{ id: string, slug: string, url: string|null, source: 'remote'|'path' }}
 */
export function deriveRepoId({ cwd, runGit }) {
  const run = runGit ?? ((args) => defaultRunGit(args, cwd));
  const r = run(['config', '--get', 'remote.origin.url'], cwd);
  const raw = r.status === 0 ? (r.stdout || '').trim() : '';
  if (raw) {
    const url = normalizeRepoUrl(raw);
    const slug = slugify(url);
    return { id: `${slug}-${sha256(url).slice(0, 8)}`, slug, url, source: 'remote' };
  }
  // 回退：无 origin → 机器本地的 path 派生（换机不保证同 id，文档明示）。
  const root = resolve(cwd);
  const slug = slugify(basename(root));
  return { id: `${slug}-${sha256(root).slice(0, 8)}`, slug, url: null, source: 'path' };
}

/** @param {string} repoId @returns {string} gist 内文件名 */
export function topologyFilename(repoId) {
  return `kb-topology.gh-${repoId}.yaml`; // gh- = provider 标签（gist），未来他家后端换前缀
}
