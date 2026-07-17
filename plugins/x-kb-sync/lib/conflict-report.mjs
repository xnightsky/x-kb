import { existsSync, readFileSync } from 'node:fs';
import { formatConflictDetails, parseConflictDetails } from './conflict-details.mjs';
import { materializeConflict, runAnalyzeCmd } from './materialize.mjs';
import { backupFile, writeFileAtomic } from './util.mjs';

const MARKER = /^(?:<<<<<<<|\|\|\|\|\|\|\||=======|>>>>>>>)(?:\s.*)?$/m;

function readSources(files) {
  const missing = ['local', 'base', 'remote'].filter((side) => !files?.[side] || !existsSync(files[side]));
  if (missing.length > 0) return { status: 'source-incomplete', missing };
  const sources = Object.fromEntries(['local', 'base', 'remote'].map((side) => [side, readFileSync(files[side], 'utf-8')]));
  const contaminated = Object.entries(sources).filter(([, content]) => MARKER.test(content)).map(([side]) => side);
  return contaminated.length > 0 ? { status: 'source-contaminated', contaminated, sources } : { status: 'ok', sources };
}

function inspectSources(sources) {
  if (!sources || ['local', 'base', 'remote'].some((side) => sources[side] == null)) {
    return { status: 'source-incomplete', missing: ['local', 'base', 'remote'].filter((side) => sources?.[side] == null) };
  }
  const normalized = Object.fromEntries(Object.entries(sources).map(([side, content]) => [side, String(content)]));
  const contaminated = Object.entries(normalized).filter(([, content]) => MARKER.test(content)).map(([side]) => side);
  return contaminated.length > 0 ? { status: 'source-contaminated', contaminated, sources: normalized } : { status: 'ok', sources: normalized };
}

export function buildConflictResult({ topoPath, merged, conflicts, verdict, files = null, sources = null, command, extraJson = {}, backup = null, writeConflict = false, existingConflict = false, trustMerged = false }) {
  const diagnostics = sources ? inspectSources(sources) : readSources(files);
  const canShowDetails = trustMerged || diagnostics.status === 'ok'
    || (diagnostics.status === 'source-incomplete' && diagnostics.missing.every((side) => side === 'base'));
  const conflictDetails = canShowDetails
    ? parseConflictDetails(merged).map((detail) => (
        !trustMerged && diagnostics.status === 'source-incomplete' ? { ...detail, base: null } : detail
      ))
    : [];
  const action = command === 'push' ? '本地覆盖远端（会丢弃远端改动）' : '远端覆盖本地（会丢弃本地改动）';
  const lines = canShowDetails
    ? [
        ...(trustMerged && diagnostics.status !== 'ok'
          ? [`三方源${diagnostics.status === 'source-contaminated' ? `已污染（${diagnostics.contaminated.join(', ')}）` : `不完整（缺 ${diagnostics.missing.join(', ')}）`}；以下以当前工作文件 marker 为准。`]
          : diagnostics.status === 'source-incomplete' ? ['BASE 不可用：以下展示 LOCAL/REMOTE 两方冲突。'] : []),
        ...formatConflictDetails(conflictDetails, { file: topoPath }),
      ]
    : [
        `无法可靠识别冲突：${diagnostics.status === 'source-contaminated' ? `三方源已污染（${diagnostics.contaminated.join(', ')}）` : `三方源不完整（缺 ${diagnostics.missing.join(', ')}）`}`,
      ];
  return {
    exitCode: 3,
    json: {
      status: existingConflict ? 'existing-conflict' : 'conflict', verdict, conflicts, conflictDetails,
      diagnostics: { status: diagnostics.status, missing: diagnostics.missing ?? [], contaminated: diagnostics.contaminated ?? [] },
      files, backup, writeConflict, ...extraJson,
      hint: `解完冲突后重跑 ${command}，或 --force ${action}`,
    },
    lines: [
      existingConflict ? `本地已有未解决的合并冲突（${conflicts} 处，${topoPath}）` : `合并冲突（${conflicts} 处，工作文件 ${topoPath}）`,
      ...lines,
      ...sourceFileLines(files),
      ...(existingConflict
        ? [`→ 先编辑 ${topoPath}，删除冲突标记并保留最终内容`, `→ 解决前不要再次 ${command}；解决后重跑 x-kb sync ${command}`]
        : [
            ...(files ? [] : ['本地与远端均未修改。']),
            ...(writeConflict ? [`已按 --write-conflict 写入本地：${topoPath}`, `→ 编辑 ${topoPath} 删除冲突标记并保留最终内容，然后重跑 x-kb sync ${command}`] : [`→ 如需把 marker 写入本地手工解决，重跑 x-kb sync ${command} --write-conflict`]),
            `→ 或用 x-kb sync ${command} --force ${action}`,
          ]),
    ],
  };
}

function sourceFileLines(files) {
  const available = ['local', 'base', 'remote'].filter((side) => files?.[side] && existsSync(files[side]));
  if (available.length === 0) return [];
  return ['三方原文：', ...available.map((side) => `  ${side.toUpperCase().padEnd(7)} ${files[side]}`)];
}

/**
 * Applies the explicit conflict-worktree policy and builds one shared pull/push result.
 *
 * @param {object} options - Conflict handling inputs.
 * @returns {{ exitCode: number, json: object, lines: string[] }} CLI result.
 */
export function handleMergeConflict({ topoPath, merged, conflicts, verdict, sources, command, writeConflict, analyzeCmd, extraJson = {} }) {
  const backup = writeConflict ? backupFile(topoPath) : null;
  if (writeConflict) writeFileAtomic(topoPath, merged);
  const files = writeConflict ? materializeConflict({ topoPath, localBytes: sources.local, baseBytes: sources.base, remoteBytes: sources.remote }) : null;
  if (analyzeCmd && files) runAnalyzeCmd(analyzeCmd, { topoPath, files });
  return buildConflictResult({ topoPath, merged, conflicts, verdict, files, sources, command, backup, writeConflict, extraJson });
}

export function existingConflictResult({ content, topoPath, command }) {
  if (!MARKER.test(String(content))) return null;
  const files = {
    local: existsSync(topoPath + '.local') ? topoPath + '.local' : null,
    base: existsSync(topoPath + '.base') ? topoPath + '.base' : null,
    remote: existsSync(topoPath + '.remote') ? topoPath + '.remote' : null,
  };
  const merged = String(content);
  const conflicts = parseConflictDetails(merged).length;
  return buildConflictResult({ topoPath, merged, conflicts, verdict: 'existing-conflict', files, command, existingConflict: true, trustMerged: true });
}
