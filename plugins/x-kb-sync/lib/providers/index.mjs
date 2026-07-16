/**
 * @file index.mjs — provider 注册表。默认 gist；未来后端在此登记。
 */
import { makeGistProvider } from './gist.mjs';
import { makeRepoProvider } from './repo.mjs';

const REGISTRY = { gist: makeGistProvider, repo: makeRepoProvider };

/** @param {string} [name='gist'] @param {{ runGh }} deps @returns {object} provider */
export function getProvider(name = 'gist', deps) {
  const make = REGISTRY[name];
  if (!make) throw new Error(`未知 provider: ${name}（现支持: ${Object.keys(REGISTRY).join(', ')}）`);
  return make(deps);
}
