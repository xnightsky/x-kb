const START = /^<<<<<<<(?:\s.*)?$/;
const BASE = /^\|\|\|\|\|\|\|(?:\s.*)?$/;
const SEPARATOR = /^=======$/;
const END = /^>>>>>>>(?:\s.*)?$/;

export function parseConflictDetails(merged) {
  const lines = String(merged).split(/\r?\n/);
  const details = [];

  for (let cursor = 0; cursor < lines.length; cursor += 1) {
    if (!START.test(lines[cursor])) continue;

    const start = cursor;
    const local = [];
    const base = [];
    const remote = [];
    let section = 'local';
    let hasBase = false;
    let complete = false;

    for (cursor += 1; cursor < lines.length; cursor += 1) {
      const line = lines[cursor];
      if (section === 'local' && BASE.test(line)) {
        section = 'base';
        hasBase = true;
      } else if ((section === 'local' || section === 'base') && SEPARATOR.test(line)) {
        section = 'remote';
      } else if (section === 'remote' && END.test(line)) {
        complete = true;
        break;
      } else if (section === 'local') {
        local.push(line);
      } else if (section === 'base') {
        base.push(line);
      } else {
        remote.push(line);
      }
    }

    if (complete) {
      const detail = {
        index: details.length + 1,
        startLine: start + 1,
        endLine: cursor + 1,
        local: local.join('\n'),
        base: hasBase ? base.join('\n') : null,
        remote: remote.join('\n'),
      };
      const yamlPath = inferYamlPath(lines, start, detail);
      details.push(yamlPath ? { ...detail, path: yamlPath } : detail);
    }
  }

  return details;
}

function yamlKey(line) {
  const match = /^(\s*)(?:-\s+)?([A-Za-z0-9_.-]+):(?:\s|$)/.exec(line);
  return match ? { indent: match[1].length, key: match[2] } : null;
}

function inferYamlPath(mergedLines, conflictStart, detail) {
  const stack = [];
  for (const line of mergedLines.slice(0, conflictStart)) {
    const item = yamlKey(line);
    if (!item) continue;
    while (stack.length > 0 && stack.at(-1).indent >= item.indent) stack.pop();
    stack.push(item);
  }
  const candidates = [detail.local, detail.base, detail.remote]
    .filter((value) => value != null)
    .flatMap((value) => value.split('\n'));
  const changed = candidates.map(yamlKey).find(Boolean);
  if (!changed) return stack.map(({ key }) => key).join('.') || null;
  while (stack.length > 0 && stack.at(-1).indent >= changed.indent) stack.pop();
  return [...stack.map(({ key }) => key), changed.key].join('.');
}

function summarizeContent(content, { maxLines, maxChars }) {
  const sourceLines = content.split('\n');
  const visible = sourceLines.slice(0, maxLines).map((line) => (
    line.length > maxChars ? `${line.slice(0, maxChars)}... <line truncated>` : line
  ));
  const lines = content === '' ? [] : visible;
  if (sourceLines.length > maxLines) {
    lines.push(`... <${sourceLines.length - maxLines} lines omitted>`);
  }
  return lines;
}

export function formatConflictDetails(details, { file = 'merged', maxLines = 5, maxChars = 160 } = {}) {
  return details.flatMap((detail) => {
    const range = detail.startLine === detail.endLine ? `${detail.startLine}` : `${detail.startLine}-${detail.endLine}`;
    return [
      `CONFLICT ${detail.path ?? `#${detail.index}`} (${file}:${range})`,
      '<<<<<<< LOCAL',
      ...summarizeContent(detail.local, { maxLines, maxChars }),
      ...(detail.base == null ? [] : ['||||||| BASE', ...summarizeContent(detail.base, { maxLines, maxChars })]),
      '=======',
      ...summarizeContent(detail.remote, { maxLines, maxChars }),
      '>>>>>>> REMOTE',
    ];
  });
}
