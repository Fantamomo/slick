// `bun run build:release-plugins [Id...]`: single-file builds of plugins for a GitHub release.

import { cpSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildUserPlugin } from './build/plugin.ts';
import { DIST, PLUGINS, ROOT } from './lib/paths.ts';

export const RELEASE_PLUGINS = ['HackatimeStats', 'UserMemberships', 'VoteTrail'];

// Main halves that only use ctx.net.fetch can run in the page through api.fetch (desktop only).
const FETCH_ONLY_HALVES = new Set(['HackatimeStats']);

const SHIM = `import Plugin from './plugin';
import half from './half.ts';

export default class extends Plugin {
  constructor(api: any, config: any) {
    const ctx = { net: { fetch: (url: string, init?: RequestInit) => api.fetch(url, init) } };
    const main = { ...api.main, call: async (method: string, ...args: unknown[]) => half.rpc[method](ctx, args) };
    super(new Proxy(api, { get: (target, key) => (key === 'main' ? main : Reflect.get(target, key)) }), config);
  }
}
`;

const STAGE = path.join(ROOT, 'work', 'release-plugins');
const ids = process.argv.slice(2).length ? process.argv.slice(2) : RELEASE_PLUGINS;

rmSync(STAGE, { recursive: true, force: true });
try {
  for (const id of ids) {
    const dir = path.join(STAGE, id);
    cpSync(path.join(PLUGINS, id), dir, { recursive: true, filter: (file) => !/\.test\.tsx?$/.test(file) });
    rmSync(path.join(dir, 'browser.ts'), { force: true });
    if (existsSync(path.join(dir, 'main.ts'))) {
      if (!FETCH_ONLY_HALVES.has(id)) throw new Error(`${id} has a main.ts that can't run as a user plugin`);
      const entry = existsSync(path.join(dir, 'index.tsx')) ? 'index.tsx' : 'index.ts';
      renameSync(path.join(dir, 'main.ts'), path.join(dir, 'half.ts'));
      renameSync(path.join(dir, entry), path.join(dir, entry.replace('index', 'plugin')));
      writeFileSync(path.join(dir, 'index.ts'), SHIM);
    }
    mkdirSync(path.join(DIST, 'plugins'), { recursive: true });
    await buildUserPlugin(dir);
  }
} catch (error) {
  console.error(`[build:release-plugins] ${error instanceof Error ? error.message : error}`);
  process.exit(1);
} finally {
  rmSync(STAGE, { recursive: true, force: true });
}
