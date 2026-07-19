#!/usr/bin/env node

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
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

function codexIsAvailable() {
  if (process.platform !== 'win32') return true;
  return spawnSync('where.exe', ['codex'], { encoding: 'utf-8' }).status === 0;
}

function runCodex(args, codexHome) {
  const command = process.platform === 'win32'
    ? [process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'codex', ...args]]
    : ['codex', args];
  return spawnSync(command[0], command[1], {
    cwd: repoRoot,
    encoding: 'utf-8',
    env: { ...process.env, CODEX_HOME: codexHome },
  });
}

function assertCodexSuccess(result, command) {
  assert.equal(
    result.status,
    0,
    `${command} failed\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
}

function snapshotTree(root) {
  if (!existsSync(root)) return null;
  const entries = [];

  const walk = (path, name) => {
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
    if (stat.isSymbolicLink()) entry.target = readlinkSync(path);
    if (stat.isFile()) {
      entry.sha256 = createHash('sha256').update(readFileSync(path)).digest('hex');
    }
    entries.push(entry);

    if (stat.isDirectory()) {
      for (const child of readdirSync(path).sort()) {
        walk(join(path, child), join(name, child));
      }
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

test('Codex CLI installs, lists, and removes the x-kb plugin in an isolated home', (t) => {
  const workspace = mkdtempSync(join(tmpdir(), 'x-kb-codex-plugin-'));
  const codexHome = join(workspace, 'codex-home');
  mkdirSync(codexHome, { recursive: true });
  const realCodexHome = resolve(process.env.CODEX_HOME || join(homedir(), '.codex'));
  const realHomeBefore = snapshotRealHome(realCodexHome);

  try {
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
    assert.notEqual(resolvedPluginCache, resolvedExtensionRoot, 'cache must not reuse source root');
    assert.equal(lstatSync(pluginCache).isSymbolicLink(), false, 'cache root must not be a link');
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
    assert.deepEqual(
      snapshotRealHome(realCodexHome),
      realHomeBefore,
      `real CODEX_HOME changed: ${realCodexHome}`,
    );
    t.diagnostic('commands passed: marketplace add/list, plugin add/list/remove/list-after');
    t.diagnostic(`real CODEX_HOME unchanged: ${realCodexHome}`);
  } finally {
    const resolvedWorkspace = realpathSync.native(workspace);
    const resolvedTemp = realpathSync.native(tmpdir());
    assertInside(resolvedTemp, resolvedWorkspace, 'temporary workspace');
    rmSync(resolvedWorkspace, { recursive: true, force: true });
  }
});
