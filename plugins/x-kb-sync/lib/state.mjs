/**
 * @file state.mjs — 同步机器态 sidecar（<dir>/.kb-sync/）：state.json + base.yaml 缓存。
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from './util.mjs';

const SIDECAR = '.kb-sync';
const STATE_FILE = 'state.json';
const BASE_FILE = 'base.yaml';

/** @param {string} dir 拓扑所在目录 @returns {string} sidecar 目录路径 */
export function sidecarDir(dir) { return join(dir, SIDECAR); }

/** @param {string} dir @returns {object|null} */
export function readState(dir) {
  const p = join(sidecarDir(dir), STATE_FILE);
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, 'utf-8')); } catch { return null; }
}

/** @param {string} dir @param {object} state */
export function writeState(dir, state) {
  const sd = sidecarDir(dir);
  mkdirSync(sd, { recursive: true });
  writeFileAtomic(join(sd, STATE_FILE), JSON.stringify(state, null, 2) + '\n');
}

/** 删除整个 sidecar（含 base 缓存）。@param {string} dir */
export function clearState(dir) {
  rmSync(sidecarDir(dir), { recursive: true, force: true });
}

/** @param {string} dir @returns {Buffer|null} */
export function readBaseCache(dir) {
  const p = join(sidecarDir(dir), BASE_FILE);
  if (!existsSync(p)) return null;
  try { return readFileSync(p); } catch { return null; }
}

/** @param {string} dir @param {Buffer|string} bytes */
export function writeBaseCache(dir, bytes) {
  const sd = sidecarDir(dir);
  mkdirSync(sd, { recursive: true });
  writeFileAtomic(join(sd, BASE_FILE), bytes);
}
