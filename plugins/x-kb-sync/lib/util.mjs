/**
 * @file util.mjs — 小工具：内容 hash、原子写、备份。纯 fs/crypto，无第三方依赖。
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, renameSync, writeFileSync } from 'node:fs';

/** @param {string|Buffer} input @returns {string} sha256 hex */
export function sha256(input) {
  return createHash('sha256').update(input).digest('hex');
}

/** 原子写：先写同目录 .tmp 再 rename，避免半截文件。@param {string} path @param {string|Buffer} data */
export function writeFileAtomic(path, data) {
  const tmp = path + '.tmp';
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

/** 存在则复制到 `<path>.bak`，返回 bak 路径；不存在返回 null。@param {string} path @returns {string|null} */
export function backupFile(path) {
  if (!existsSync(path)) return null;
  const bak = path + '.bak';
  copyFileSync(path, bak);
  return bak;
}
