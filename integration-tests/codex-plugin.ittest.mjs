#!/usr/bin/env node

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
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
  const timeoutError = Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
  assert.throws(
    () => assertCodexSuccess(
      { status: null, error: timeoutError, stdout: '', stderr: '' },
      'codex plugin add',
    ),
    /timed out after 30000ms/,
  );
});

function codexIsAvailable() {
  if (process.platform !== 'win32') return true;
  return spawnSync('where.exe', ['codex'], { encoding: 'utf-8' }).status === 0;
}

function codexSpawnOptions(codexHome) {
  return {
    cwd: repoRoot,
    encoding: 'utf-8',
    timeout: CODEX_TIMEOUT_MS,
    env: { ...process.env, CODEX_HOME: codexHome },
  };
}

function runCodex(args, codexHome) {
  const command = process.platform === 'win32'
    ? [process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'codex', ...args]]
    : ['codex', args];
  return spawnSync(command[0], command[1], codexSpawnOptions(codexHome));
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
      entry.target = readlinkSync(path);
      let targetRealpath;
      let targetStat;
      try {
        targetRealpath = realpathSync.native(path);
        targetStat = lstatSync(targetRealpath);
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
        entry.broken = true;
        addEntry(entry);
        return;
      }
      entry.targetRealpath = targetRealpath;
      entry.targetType = targetStat.isDirectory() ? 'directory' : 'file';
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
  const workspace = mkdtempSync(join(tmpdir(), 'x-kb-codex-plugin-'));
  const codexHome = join(workspace, 'codex-home');
  mkdirSync(codexHome, { recursive: true });
  const realCodexHome = resolve(process.env.CODEX_HOME || join(homedir(), '.codex'));
  const realHomeBefore = snapshotRealHome(realCodexHome);
  const canonicalWorkspace = realpathSync.native(workspace);
  const canonicalTemp = realpathSync.native(tmpdir());

  runAuditedOperation({
    operation() {
      if (!codexIsAvailable()) {
        t.skip('codex CLI is unavailable');
        return;
      }

      const version = runCodex(['--version'], codexHome);
      if (version.error?.code === 'ENOENT') {
        t.skip('codex CLI is unavailable');
        return;
      }
      assertCodexSuccess(version, 'codex --version');
      t.diagnostic(version.stdout.trim());

      const extensionRoot = resolve(repoRoot, 'extension');
      const marketplaceAdd = runCodex(
        ['plugin', 'marketplace', 'add', extensionRoot],
        codexHome,
      );
      assertCodexSuccess(marketplaceAdd, 'codex plugin marketplace add');

      const marketplaceList = runCodex(
        ['plugin', 'marketplace', 'list', '--json'],
        codexHome,
      );
      assertCodexSuccess(marketplaceList, 'codex plugin marketplace list --json');
      const marketplaces = JSON.parse(marketplaceList.stdout);
      assert.ok(
        marketplaces.marketplaces?.some((marketplace) => marketplace.name === 'x-kb'),
        marketplaceList.stdout,
      );

      const pluginAdd = runCodex(['plugin', 'add', 'kb@x-kb'], codexHome);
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

      const pluginList = runCodex(['plugin', 'list', '--json'], codexHome);
      assertCodexSuccess(pluginList, 'codex plugin list --json');
      const installedPlugins = JSON.parse(pluginList.stdout);
      assert.ok(
        installedPlugins.installed?.some(
          (plugin) => plugin.pluginId === 'kb@x-kb' && plugin.installed === true,
        ),
        pluginList.stdout,
      );

      const pluginRemove = runCodex(['plugin', 'remove', 'kb@x-kb'], codexHome);
      assertCodexSuccess(pluginRemove, 'codex plugin remove kb@x-kb');

      const pluginListAfter = runCodex(['plugin', 'list', '--json'], codexHome);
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
    audit() {
      assert.deepEqual(
        snapshotRealHome(realCodexHome),
        realHomeBefore,
        `real CODEX_HOME changed: ${realCodexHome}`,
      );
      t.diagnostic(`real CODEX_HOME unchanged: ${realCodexHome}`);
    },
    cleanup() {
      removeOwnedWorkspace(workspace, canonicalWorkspace, canonicalTemp);
    },
  });
});
