#!/usr/bin/env node

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import {
  basename,
  delimiter,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CODEX_TIMEOUT_MS = 30_000;
const SNAPSHOT_MAX_DEPTH = 64;
const SNAPSHOT_MAX_ENTRIES = 10_000;
const SNAPSHOT_MAX_FILE_BYTES = 64 * 1024 * 1024;
const SNAPSHOT_MAX_TOTAL_BYTES = 256 * 1024 * 1024;
const CODEX_TARGETS = {
  'linux:x64': ['@openai/codex-linux-x64', 'x86_64-unknown-linux-musl', 'codex'],
  'linux:arm64': ['@openai/codex-linux-arm64', 'aarch64-unknown-linux-musl', 'codex'],
  'android:x64': ['@openai/codex-linux-x64', 'x86_64-unknown-linux-musl', 'codex'],
  'android:arm64': ['@openai/codex-linux-arm64', 'aarch64-unknown-linux-musl', 'codex'],
  'darwin:x64': ['@openai/codex-darwin-x64', 'x86_64-apple-darwin', 'codex'],
  'darwin:arm64': ['@openai/codex-darwin-arm64', 'aarch64-apple-darwin', 'codex'],
  'win32:x64': ['@openai/codex-win32-x64', 'x86_64-pc-windows-msvc', 'codex.exe'],
  'win32:arm64': ['@openai/codex-win32-arm64', 'aarch64-pc-windows-msvc', 'codex.exe'],
};

test('schema failure still compares the real-home snapshot and cleans the workspace', () => {
  const events = [];
  const schemaError = new Error('schema rejected');
  const fakeRealHome = mkdtempSync(join(tmpdir(), 'x-kb-codex-audit-'));
  writeFileSync(join(fakeRealHome, 'config.toml'), 'before', 'utf-8');
  const realHomeBefore = snapshotRealHome(fakeRealHome);
  const canonicalWorkspace = realpathSync.native(fakeRealHome);
  const canonicalTemp = realpathSync.native(tmpdir());

  assert.throws(
    () => runAuditedOperation({
      operation() {
        events.push('operation');
        writeFileSync(join(fakeRealHome, 'config.toml'), 'after', 'utf-8');
        throw schemaError;
      },
      audit() {
        events.push('audit');
        assert.deepEqual(snapshotRealHome(fakeRealHome), realHomeBefore);
      },
      cleanup() {
        events.push('cleanup');
        removeOwnedWorkspace(fakeRealHome, canonicalWorkspace, canonicalTemp);
      },
    }),
    (error) => error instanceof AggregateError
      && error.errors[0] === schemaError
      && error.errors[1]?.code === 'ERR_ASSERTION',
  );
  assert.deepEqual(events, ['operation', 'audit', 'cleanup']);
  assert.equal(existsSync(fakeRealHome), false);
});

test('cleanup refuses a workspace replaced by a junction without deleting its target', () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'x-kb-codex-cleanup-'));
  const workspace = join(fixtureRoot, 'workspace');
  const target = join(fixtureRoot, 'target');
  mkdirSync(workspace);
  mkdirSync(target);
  const marker = join(target, 'marker.txt');
  writeFileSync(marker, 'keep', 'utf-8');
  const canonicalWorkspace = realpathSync.native(workspace);
  const canonicalTemp = realpathSync.native(tmpdir());

  try {
    rmSync(workspace, { recursive: true });
    symlinkSync(target, workspace, process.platform === 'win32' ? 'junction' : 'dir');

    assert.throws(
      () => removeOwnedWorkspace(workspace, canonicalWorkspace, canonicalTemp),
      /link|junction/i,
    );
    assert.equal(readFileSync(marker, 'utf-8'), 'keep');
  } finally {
    if (existsSync(workspace)) unlinkSync(workspace);
    const resolvedFixture = realpathSync.native(fixtureRoot);
    assertInside(canonicalTemp, resolvedFixture, 'cleanup fixture');
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('audit preserves operation, audit, and cleanup failures together', () => {
  const operationError = new Error('operation failed');
  const auditError = new Error('audit failed');
  const cleanupError = new Error('cleanup failed');

  assert.throws(
    () => runAuditedOperation({
      operation() {
        throw operationError;
      },
      audit() {
        throw auditError;
      },
      cleanup() {
        throw cleanupError;
      },
    }),
    (error) => error instanceof AggregateError
      && error.errors[0] === operationError
      && error.errors[1] === auditError
      && error.errors[2] === cleanupError,
  );
});

test('snapshot changes when a linked directory target changes', () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'x-kb-codex-snapshot-'));
  const target = join(fixtureRoot, 'target');
  const link = join(fixtureRoot, 'plugins');
  mkdirSync(target);
  const targetFile = join(target, 'state.json');
  writeFileSync(targetFile, '{"value":1}', 'utf-8');
  symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');

  try {
    const before = snapshotTree(link);
    writeFileSync(targetFile, '{"value":2}', 'utf-8');
    const after = snapshotTree(link);
    assert.notDeepEqual(after, before);
    assert.ok(
      after.every((entry) => !('target' in entry) && !('targetRealpath' in entry)),
      'snapshot must not expose raw link targets',
    );
  } finally {
    unlinkSync(link);
    const canonicalTemp = realpathSync.native(tmpdir());
    const resolvedFixture = realpathSync.native(fixtureRoot);
    assertInside(canonicalTemp, resolvedFixture, 'snapshot fixture');
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('Codex subprocess options enforce a 30 second timeout and timeout errors are explicit', () => {
  assert.equal(codexSpawnOptions('isolated-home').timeout, 30_000);
  assert.equal(codexSpawnOptions('isolated-home').shell, false);
  const timeoutError = Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
  assert.throws(
    () => assertCodexSuccess(
      { status: null, error: timeoutError, stdout: '', stderr: '' },
      'codex plugin add',
    ),
    /timed out after 30000ms/,
  );
});

test('native resolver follows an npm shim to the platform executable instead of cmd', () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'x-kb-codex-native-'));
  const binRoot = join(fixtureRoot, 'bin');
  const shim = join(binRoot, 'codex.cmd');
  const packageRoot = join(binRoot, 'node_modules', '@openai', 'codex');
  const platformPackageRoot = join(
    packageRoot,
    'node_modules',
    '@openai',
    'codex-win32-x64',
  );
  const nativeExecutable = join(
    platformPackageRoot,
    'vendor',
    'x86_64-pc-windows-msvc',
    'bin',
    'codex.exe',
  );
  mkdirSync(dirname(nativeExecutable), { recursive: true });
  writeFileSync(shim, '@echo off\r\n', 'utf-8');
  writeFileSync(
    join(packageRoot, 'package.json'),
    JSON.stringify({
      name: '@openai/codex',
      optionalDependencies: {
        '@openai/codex-win32-x64': 'npm:@openai/codex@fixture-win32-x64',
      },
    }),
    'utf-8',
  );
  writeFileSync(
    join(platformPackageRoot, 'package.json'),
    JSON.stringify({ name: '@openai/codex-win32-x64' }),
    'utf-8',
  );
  writeFileSync(nativeExecutable, 'fixture', 'utf-8');

  try {
    const resolved = resolveCodexNativeFromShim(shim, {
      platform: 'win32',
      arch: 'x64',
    });
    assert.equal(resolved, realpathSync.native(nativeExecutable));
    assert.doesNotMatch(resolved, /\.cmd$/i);
  } finally {
    const canonicalTemp = realpathSync.native(tmpdir());
    const resolvedFixture = realpathSync.native(fixtureRoot);
    assertInside(canonicalTemp, resolvedFixture, 'native resolver fixture');
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('resolver accepts direct Windows and POSIX executables without an npm package', () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'x-kb-codex-direct-native-'));
  const windowsExecutable = join(fixtureRoot, 'codex.exe');
  const posixExecutable = join(fixtureRoot, 'codex');
  writeFileSync(windowsExecutable, Buffer.from('MZfixture'));
  writeFileSync(posixExecutable, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00]));
  chmodSync(posixExecutable, 0o755);

  try {
    const resolvedWindows = resolveCodexNativeFromShim(windowsExecutable, {
      platform: 'win32',
      arch: 'x64',
    });
    const resolvedPosix = resolveCodexNativeFromShim(posixExecutable, {
      platform: 'linux',
      arch: 'x64',
    });
    assert.equal(resolvedWindows, realpathSync.native(windowsExecutable));
    assert.equal(resolvedPosix, realpathSync.native(posixExecutable));

    const calls = [];
    const fakeSpawn = (command, args, options) => {
      calls.push({ command, args, options });
      return { status: 0, stdout: 'codex-cli fixture', stderr: '' };
    };
    runCodex(['--version'], 'isolated-home', resolvedWindows, fakeSpawn);
    assert.equal(calls[0].command, resolvedWindows);
    assert.deepEqual(calls[0].args, ['--version']);
    assert.equal(calls[0].options.shell, false);
  } finally {
    const canonicalTemp = realpathSync.native(tmpdir());
    const resolvedFixture = realpathSync.native(fixtureRoot);
    assertInside(canonicalTemp, resolvedFixture, 'direct native fixture');
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('only ENOENT before version is classified as unavailable', () => {
  assert.equal(isVersionUnavailable({ error: { code: 'ENOENT' } }), true);
  assert.equal(isVersionUnavailable({ error: { code: 'ETIMEDOUT' } }), false);
  assert.equal(isVersionUnavailable({ error: { code: 'EACCES' } }), false);
  assert.equal(isVersionUnavailable({ status: 1 }), false);
});

test('initial real-home snapshot failure still cleans without running the operation', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'x-kb-codex-initial-audit-'));
  const canonicalTemp = realpathSync.native(tmpdir());
  const canonicalWorkspace = realpathSync.native(workspace);
  const snapshotError = new Error('initial snapshot failed');
  const events = [];

  assert.throws(
    () => runWithSnapshotAudit({
      captureSnapshot() {
        events.push('snapshot');
        throw snapshotError;
      },
      operation() {
        events.push('operation');
      },
      cleanup() {
        events.push('cleanup');
        removeOwnedWorkspace(workspace, canonicalWorkspace, canonicalTemp);
      },
    }),
    (error) => error === snapshotError,
  );
  assert.deepEqual(events, ['snapshot', 'cleanup']);
  assert.equal(existsSync(workspace), false);
});

test('snapshot rejects nested links inside a critical root target', () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'x-kb-codex-nested-link-'));
  const target = join(fixtureRoot, 'target');
  const nestedTarget = join(fixtureRoot, 'nested-target');
  const nestedLink = join(target, 'nested');
  const rootLink = join(fixtureRoot, 'plugins');
  mkdirSync(target);
  mkdirSync(nestedTarget);
  symlinkSync(
    nestedTarget,
    nestedLink,
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  symlinkSync(target, rootLink, process.platform === 'win32' ? 'junction' : 'dir');

  try {
    assert.throws(() => snapshotTree(rootLink), /nested link/i);
  } finally {
    unlinkSync(rootLink);
    unlinkSync(nestedLink);
    const canonicalTemp = realpathSync.native(tmpdir());
    const resolvedFixture = realpathSync.native(fixtureRoot);
    assertInside(canonicalTemp, resolvedFixture, 'nested link fixture');
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

function findCodexShim(pathValue = process.env.PATH || '', platform = process.platform) {
  const names = platform === 'win32'
    ? ['codex.exe', 'codex.cmd', 'codex.ps1', 'codex']
    : ['codex'];
  for (const pathEntry of pathValue.split(delimiter)) {
    const directory = pathEntry.trim().replace(/^"(.*)"$/, '$1');
    if (!directory) continue;
    for (const name of names) {
      const candidate = join(directory, name);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function isNpmCodexLauncher(shim, realShim, platform) {
  const lowerShim = shim.toLowerCase();
  const lowerRealShim = realShim.toLowerCase();
  if (platform === 'win32' && lowerShim.endsWith('.exe')) return false;
  if (lowerShim.endsWith('.cmd') || lowerShim.endsWith('.ps1')) return true;
  if (lowerRealShim.endsWith('/codex.js') || lowerRealShim.endsWith('\\codex.js')) {
    return true;
  }

  const file = openSync(realShim, 'r');
  const buffer = Buffer.alloc(8 * 1024);
  let bytesRead;
  try {
    bytesRead = readSync(file, buffer, 0, buffer.length, 0);
  } finally {
    closeSync(file);
  }
  const prefix = buffer.subarray(0, bytesRead).toString('utf-8');
  return /@openai[\\/]codex[\\/]bin[\\/]codex\.js|#!.*\bnode\b/i.test(prefix);
}

function resolveCodexNativeFromShim(
  shim,
  { platform = process.platform, arch = process.arch } = {},
) {
  const realShim = realpathSync.native(shim);
  assert.equal(lstatSync(realShim).isFile(), true, `Codex PATH entry is not a file: ${shim}`);
  if (!isNpmCodexLauncher(shim, realShim, platform)) {
    if (platform !== 'win32' && process.platform !== 'win32') {
      assert.ok(
        (lstatSync(realShim).mode & 0o111) !== 0,
        `Codex executable is not executable: ${realShim}`,
      );
    }
    return realShim;
  }

  const target = CODEX_TARGETS[`${platform}:${arch}`];
  assert.ok(target, `unsupported Codex native target: ${platform} (${arch})`);
  const [platformPackage, targetTriple, executableName] = target;
  const packageCandidates = [
    join(dirname(shim), 'node_modules', '@openai', 'codex'),
    basename(realShim) === 'codex.js' ? resolve(dirname(realShim), '..') : null,
  ].filter(Boolean);
  const packageRoot = packageCandidates.find((candidate) => {
    const packageJson = join(candidate, 'package.json');
    if (!existsSync(packageJson)) return false;
    try {
      return JSON.parse(readFileSync(packageJson, 'utf-8')).name === '@openai/codex';
    } catch {
      return false;
    }
  });
  assert.ok(packageRoot, `Codex shim found but @openai/codex package is unresolved: ${shim}`);

  const packageJson = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf-8'));
  assert.ok(
    packageJson.optionalDependencies?.[platformPackage],
    `Codex package does not declare ${platformPackage}`,
  );
  const platformPackageCandidates = [
    join(packageRoot, 'node_modules', ...platformPackage.split('/')),
    join(dirname(packageRoot), basename(platformPackage)),
  ];
  const platformPackageRoot = platformPackageCandidates.find(
    (candidate) => existsSync(join(candidate, 'package.json')),
  );
  const vendorRoots = [
    platformPackageRoot ? join(platformPackageRoot, 'vendor') : null,
    join(packageRoot, 'vendor'),
  ].filter(Boolean);
  const nativeExecutable = vendorRoots
    .map((vendorRoot) => join(vendorRoot, targetTriple, 'bin', executableName))
    .find((candidate) => existsSync(candidate) && lstatSync(candidate).isFile());
  assert.ok(
    nativeExecutable,
    `Codex shim found but native executable is unresolved: ${shim}`,
  );
  return realpathSync.native(nativeExecutable);
}

function codexSpawnOptions(codexHome) {
  return {
    cwd: repoRoot,
    encoding: 'utf-8',
    shell: false,
    timeout: CODEX_TIMEOUT_MS,
    env: { ...process.env, CODEX_HOME: codexHome },
  };
}

function runCodex(args, codexHome, nativeExecutable, spawn = spawnSync) {
  return spawn(nativeExecutable, args, codexSpawnOptions(codexHome));
}

function isVersionUnavailable(result) {
  return result.error?.code === 'ENOENT';
}

function assertCodexSuccess(result, command) {
  if (result.error?.code === 'ETIMEDOUT') {
    throw new Error(`${command} timed out after ${CODEX_TIMEOUT_MS}ms`, {
      cause: result.error,
    });
  }
  assert.equal(
    result.status,
    0,
    `${command} failed\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
}

function snapshotTree(root) {
  if (!existsSync(root)) return null;
  const entries = [];
  const activeRealpaths = new Set();
  const visitedRealpaths = new Set();
  let totalBytes = 0;

  const addEntry = (entry) => {
    assert.ok(
      entries.length < SNAPSHOT_MAX_ENTRIES,
      `snapshot entry limit exceeded at ${entry.name}`,
    );
    entries.push(entry);
  };

  const hashFile = (path, name) => {
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(64 * 1024);
    const file = openSync(path, 'r');
    let fileBytes = 0;
    try {
      while (true) {
        const remaining = SNAPSHOT_MAX_FILE_BYTES - fileBytes;
        const bytesRead = readSync(
          file,
          buffer,
          0,
          Math.min(buffer.length, remaining + 1),
          null,
        );
        if (bytesRead === 0) break;
        fileBytes += bytesRead;
        assert.ok(
          fileBytes <= SNAPSHOT_MAX_FILE_BYTES,
          `snapshot file limit exceeded at ${name}`,
        );
        totalBytes += bytesRead;
        assert.ok(
          totalBytes <= SNAPSHOT_MAX_TOTAL_BYTES,
          `snapshot total byte limit exceeded at ${name}`,
        );
        hash.update(buffer.subarray(0, bytesRead));
      }
    } finally {
      closeSync(file);
    }
    return { bytes: fileBytes, sha256: hash.digest('hex') };
  };

  const walk = (path, name, depth = 0, alreadyTracked = false) => {
    assert.ok(depth <= SNAPSHOT_MAX_DEPTH, `snapshot depth limit exceeded at ${name}`);
    const stat = lstatSync(path);
    const entry = {
      name,
      type: stat.isSymbolicLink()
        ? 'link'
        : stat.isDirectory()
          ? 'directory'
          : 'file',
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    };
    if (stat.isSymbolicLink()) {
      assert.equal(depth, 0, `nested link is not allowed in critical snapshot: ${name}`);
      const rawTarget = readlinkSync(path);
      entry.targetHash = createHash('sha256').update(rawTarget).digest('hex');
      let targetRealpath;
      let targetStat;
      try {
        const immediateTarget = isAbsolute(rawTarget)
          ? rawTarget
          : resolve(dirname(path), rawTarget);
        const immediateTargetStat = lstatSync(immediateTarget);
        assert.equal(
          immediateTargetStat.isSymbolicLink(),
          false,
          `nested link is not allowed as critical root target: ${name}`,
        );
        targetRealpath = realpathSync.native(immediateTarget);
        targetStat = lstatSync(targetRealpath);
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
        entry.broken = true;
        addEntry(entry);
        return;
      }
      entry.targetRealpathHash = createHash('sha256').update(targetRealpath).digest('hex');
      entry.targetType = targetStat.isDirectory()
        ? 'directory'
        : targetStat.isFile()
          ? 'file'
          : 'other';
      addEntry(entry);

      if (activeRealpaths.has(targetRealpath)) {
        entry.cycle = true;
        return;
      }
      if (visitedRealpaths.has(targetRealpath)) {
        entry.reused = true;
        return;
      }
      activeRealpaths.add(targetRealpath);
      visitedRealpaths.add(targetRealpath);
      try {
        walk(targetRealpath, join(name, '<target>'), depth + 1, true);
      } finally {
        activeRealpaths.delete(targetRealpath);
      }
      return;
    }

    const canonicalPath = realpathSync.native(path);
    let addedActive = false;
    if (!alreadyTracked) {
      visitedRealpaths.add(canonicalPath);
      if (stat.isDirectory()) {
        activeRealpaths.add(canonicalPath);
        addedActive = true;
      }
    }
    if (stat.isFile()) {
      const fileHash = hashFile(path, name);
      entry.readBytes = fileHash.bytes;
      entry.sha256 = fileHash.sha256;
    }
    addEntry(entry);

    try {
      if (stat.isDirectory()) {
        for (const child of readdirSync(path).sort()) {
          walk(join(path, child), join(name, child), depth + 1);
        }
      }
    } finally {
      if (addedActive) activeRealpaths.delete(canonicalPath);
    }
  };

  walk(root, '.');
  return entries;
}

function snapshotRealHome(codexHome) {
  return Object.fromEntries(
    ['config.toml', 'auth.json', 'plugins'].map((name) => [
      name,
      snapshotTree(join(codexHome, name)),
    ]),
  );
}

function findPluginCache(cacheRoot) {
  const matches = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      assert.equal(entry.isSymbolicLink(), false, `plugin cache contains a link: ${path}`);
      if (!entry.isDirectory()) continue;
      if (existsSync(join(path, '.codex-plugin', 'plugin.json'))) matches.push(path);
      walk(path);
    }
  };
  walk(cacheRoot);
  assert.equal(matches.length, 1, `expected one plugin cache, found: ${matches.join(', ')}`);
  return matches[0];
}

function assertInside(parent, child, label) {
  const pathFromParent = relative(parent, child);
  assert.ok(
    pathFromParent && !pathFromParent.startsWith('..') && !isAbsolute(pathFromParent),
    `${label} must stay inside ${parent}: ${child}`,
  );
}

function runAuditedOperation({ operation, audit, cleanup }) {
  const errors = [];
  let result;

  try {
    result = operation();
  } catch (error) {
    errors.push(error);
  } finally {
    try {
      audit();
    } catch (error) {
      errors.push(error);
    } finally {
      try {
        cleanup();
      } catch (error) {
        errors.push(error);
      }
    }
  }

  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, 'Codex isolation operation, audit, or cleanup failed');
  }
  return result;
}

function runWithSnapshotAudit({
  captureSnapshot,
  operation,
  cleanup,
  compareSnapshots = (before, after) => assert.deepEqual(after, before),
  onAuditSuccess = () => {},
}) {
  let beforeSnapshot;
  let beforeSnapshotReady = false;
  return runAuditedOperation({
    operation() {
      beforeSnapshot = captureSnapshot();
      beforeSnapshotReady = true;
      return operation();
    },
    audit() {
      if (!beforeSnapshotReady) return;
      compareSnapshots(beforeSnapshot, captureSnapshot());
      onAuditSuccess();
    },
    cleanup,
  });
}

function removeOwnedWorkspace(workspace, canonicalWorkspace, canonicalTemp) {
  const workspaceStat = lstatSync(workspace);
  assert.equal(
    workspaceStat.isSymbolicLink(),
    false,
    `refuse to remove workspace link or junction: ${workspace}`,
  );
  const currentCanonicalWorkspace = realpathSync.native(workspace);
  assert.equal(
    currentCanonicalWorkspace,
    canonicalWorkspace,
    `workspace canonical path changed: ${workspace}`,
  );
  assertInside(canonicalTemp, currentCanonicalWorkspace, 'temporary workspace');
  rmSync(workspace, { recursive: true, force: true });
}

test('Codex CLI installs, lists, and removes the x-kb plugin in an isolated home', (t) => {
  const canonicalTemp = realpathSync.native(tmpdir());
  const workspace = mkdtempSync(join(tmpdir(), 'x-kb-codex-plugin-'));
  const canonicalWorkspace = join(canonicalTemp, basename(workspace));
  const codexHome = join(workspace, 'codex-home');
  const realCodexHome = resolve(process.env.CODEX_HOME || join(homedir(), '.codex'));

  runWithSnapshotAudit({
    captureSnapshot() {
      return snapshotRealHome(realCodexHome);
    },
    operation() {
      mkdirSync(codexHome, { recursive: true });
      const shim = findCodexShim();
      if (!shim) {
        t.skip('codex CLI is unavailable');
        return;
      }
      const nativeExecutable = resolveCodexNativeFromShim(shim);
      t.diagnostic(`codex native executable: ${nativeExecutable}`);

      const version = runCodex(['--version'], codexHome, nativeExecutable);
      if (isVersionUnavailable(version)) {
        t.skip('codex CLI is unavailable: native executable disappeared before --version');
        return;
      }
      assertCodexSuccess(version, 'codex --version');
      t.diagnostic(version.stdout.trim());

      const extensionRoot = resolve(repoRoot, 'extension');
      const marketplaceAdd = runCodex(
        ['plugin', 'marketplace', 'add', extensionRoot],
        codexHome,
        nativeExecutable,
      );
      assertCodexSuccess(marketplaceAdd, 'codex plugin marketplace add');

      const marketplaceList = runCodex(
        ['plugin', 'marketplace', 'list', '--json'],
        codexHome,
        nativeExecutable,
      );
      assertCodexSuccess(marketplaceList, 'codex plugin marketplace list --json');
      const marketplaces = JSON.parse(marketplaceList.stdout);
      assert.ok(
        marketplaces.marketplaces?.some((marketplace) => marketplace.name === 'x-kb'),
        marketplaceList.stdout,
      );

      const pluginAdd = runCodex(
        ['plugin', 'add', 'kb@x-kb'],
        codexHome,
        nativeExecutable,
      );
      assertCodexSuccess(pluginAdd, 'codex plugin add kb@x-kb');

      const cacheRoot = join(codexHome, 'plugins', 'cache');
      const pluginCache = findPluginCache(cacheRoot);
      const requiredCacheEntries = [
        join('.codex-plugin', 'plugin.json'),
        join('codex', 'hooks', 'hooks.json'),
        join('codex', 'kb-codex-hook.mjs'),
        join('claude', 'kb-debt-hook.mjs'),
        'core',
      ];
      for (const entry of requiredCacheEntries) {
        assert.ok(existsSync(join(pluginCache, entry)), `plugin cache is missing ${entry}`);
      }
      assert.equal(lstatSync(join(pluginCache, 'core')).isDirectory(), true);
      for (const entry of requiredCacheEntries.slice(0, -1)) {
        assert.equal(lstatSync(join(pluginCache, entry)).isFile(), true);
      }
      const resolvedCodexHome = realpathSync.native(codexHome);
      const resolvedPluginCache = realpathSync.native(pluginCache);
      const resolvedExtensionRoot = realpathSync.native(extensionRoot);
      assertInside(resolvedCodexHome, resolvedPluginCache, 'plugin cache');
      assert.notEqual(
        resolvedPluginCache,
        resolvedExtensionRoot,
        'cache must not reuse source root',
      );
      assert.equal(
        lstatSync(pluginCache).isSymbolicLink(),
        false,
        'cache root must not be a link',
      );
      t.diagnostic(`plugin cache: ${pluginCache}`);

      const pluginList = runCodex(
        ['plugin', 'list', '--json'],
        codexHome,
        nativeExecutable,
      );
      assertCodexSuccess(pluginList, 'codex plugin list --json');
      const installedPlugins = JSON.parse(pluginList.stdout);
      assert.ok(
        installedPlugins.installed?.some(
          (plugin) => plugin.pluginId === 'kb@x-kb' && plugin.installed === true,
        ),
        pluginList.stdout,
      );

      const pluginRemove = runCodex(
        ['plugin', 'remove', 'kb@x-kb'],
        codexHome,
        nativeExecutable,
      );
      assertCodexSuccess(pluginRemove, 'codex plugin remove kb@x-kb');

      const pluginListAfter = runCodex(
        ['plugin', 'list', '--json'],
        codexHome,
        nativeExecutable,
      );
      assertCodexSuccess(pluginListAfter, 'codex plugin list --json after remove');
      const installedPluginsAfter = JSON.parse(pluginListAfter.stdout);
      assert.ok(
        !installedPluginsAfter.installed?.some(
          (plugin) => plugin.pluginId === 'kb@x-kb' && plugin.installed === true,
        ),
        pluginListAfter.stdout,
      );
      t.diagnostic('commands passed: marketplace add/list, plugin add/list/remove/list-after');
    },
    compareSnapshots(before, after) {
      assert.deepEqual(
        after,
        before,
        `real CODEX_HOME changed: ${realCodexHome}`,
      );
    },
    onAuditSuccess() {
      t.diagnostic(`real CODEX_HOME unchanged: ${realCodexHome}`);
    },
    cleanup() {
      removeOwnedWorkspace(workspace, canonicalWorkspace, canonicalTemp);
    },
  });
});
