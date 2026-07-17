import { existsSync, readFileSync, rmSync } from 'node:fs';
import { formatConflictDetails, parseConflictDetails } from './conflict-details.mjs';
import { materializeConflict, runAnalyzeCmd } from './materialize.mjs';
import { backupFile, sha256, writeFileAtomic } from './util.mjs';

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
 * 分歧证据落盘规则：
 *   - --write-conflict（单独用）：marker 直接写入 .kb-topology.yaml（传统手工编辑）
 *   - --analyze：marker 写入中间的 .kb-topology.yaml.merge（`.merge` 文件），
 *     外部工具写回该文件；只有当工具退出后检测到无冲突标记时，才交换到真实拓扑文件。
 *
 * @param {object} options - Conflict handling inputs.
 * @returns {{ exitCode: number, json: object, lines: string[] }} CLI result.
 */
export function handleMergeConflict({ topoPath, merged, conflicts, verdict, sources, command, writeConflict, analyzeCmd, extraJson = {} }) {
  const backup = writeConflict ? backupFile(topoPath) : null;
  const files = writeConflict ? materializeConflict({ topoPath, localBytes: sources.local, baseBytes: sources.base, remoteBytes: sources.remote }) : null;

  // -- 分支 A：--analyze → `.merge` 文件模式，不动真实拓扑文件
  if (analyzeCmd && files) {
    const mergeFile = topoPath + '.merge';
    writeFileAtomic(mergeFile, merged);               // marker 写入 `.merge` 文件
    const hashBefore = sha256(readFileSync(mergeFile));
    runAnalyzeCmd(analyzeCmd, { topoPath, files, mergeFile });
    const hashAfter = sha256(readFileSync(mergeFile));

    if (hashBefore === hashAfter) {
      // ① 未修改 → 用户取消操作 → 清理一切，拓扑文件未被触碰
      for (const f of [mergeFile, files.local, files.remote, files.base].filter(Boolean)) rmSync(f, { force: true });
      if (backup) rmSync(backup, { force: true });
      return { exitCode: 0, json: { status: 'analyze-cancelled', verdict, path: topoPath }, lines: ['已取消，未做任何修改。'] };
    }

    const contentAfter = readFileSync(mergeFile, 'utf-8');
    if (!MARKER.test(contentAfter)) {
      // ② 完全解决 → 交换到真实拓扑文件，清理侧车
      writeFileAtomic(topoPath, contentAfter);
      for (const f of [mergeFile, files.local, files.remote, files.base].filter(Boolean)) rmSync(f, { force: true });
      if (backup) rmSync(backup, { force: true });
      return { exitCode: 0, json: { status: 'resolved', verdict, path: topoPath }, lines: ['已在外部编辑器中解决所有冲突。'] };
    }

    // ③ 仍有冲突标记 → 部分解决，`.merge` 文件保留，下次可继续
    const remaining = parseConflictDetails(contentAfter).length;
    return {
      exitCode: 3,
      json: {
        status: 'partial', verdict, conflicts: remaining, path: topoPath, mergeFile,
        hint: `编辑 ${mergeFile} 继续解决剩余 ${remaining} 处冲突，解决后重跑 ${command}`,
        ...extraJson,
      },
      lines: [
        `部分解决（剩余 ${remaining} 处冲突），.merge 文件：${mergeFile}`,
        `→ 编辑 ${mergeFile} 继续解决`,
        `→ 或在外部编辑器中重跑: x-kb sync ${command} --analyze "…"`,
      ],
    };
  }

  // -- 分支 B：--write-conflict（无 --analyze）→ 传统模式，直接写真实拓扑文件
  if (writeConflict) writeFileAtomic(topoPath, merged);
  return buildConflictResult({ topoPath, merged, conflicts, verdict, files, sources, command, backup, writeConflict, extraJson });
}

export function existingConflictResult({ content, topoPath, command }) {
  const mergeFile = topoPath + '.merge';
  // --write-conflict 模式：标记在真实拓扑文件里
  if (MARKER.test(String(content))) {
    const files = {
      local: existsSync(topoPath + '.local') ? topoPath + '.local' : null,
      base: existsSync(topoPath + '.base') ? topoPath + '.base' : null,
      remote: existsSync(topoPath + '.remote') ? topoPath + '.remote' : null,
    };
    const merged = String(content);
    const conflicts = parseConflictDetails(merged).length;
    return buildConflictResult({ topoPath, merged, conflicts, verdict: 'existing-conflict', files, command, existingConflict: true, trustMerged: true });
  }
  // --analyze 模式：标记在 `.merge` 文件里，真实拓扑文件是干净的
  const mergeContent = existsSync(mergeFile) ? readFileSync(mergeFile, 'utf-8') : '';
  if (mergeContent && MARKER.test(mergeContent)) {
    const remaining = parseConflictDetails(mergeContent).length;
    return {
      exitCode: 3,
      json: { status: 'existing-partial', verdict: 'existing-conflict', path: topoPath, mergeFile, conflicts: remaining, files: { local: topoPath + '.local', remote: topoPath + '.remote', base: topoPath + '.base' } },
      lines: [
        `存在未解决完的 .merge 文件（剩余 ${remaining} 处冲突）：${mergeFile}`,
        `→ 编辑 ${mergeFile} 继续解决`,
        `→ 或删除 ${mergeFile} 及相关 .local/.base/.remote 文件后重试`,
      ],
    };
  }
  return null;
}
