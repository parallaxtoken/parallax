import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Next.js cannot refresh a page saved with `revalidate` if it reads anything marked `no-store`. */
test('saved pages load the Robinhood list in a way that can be refreshed, and orders never do', () => {
  const read = (p: string) => readFileSync(join(__dirname, '..', '..', p), 'utf8');
  const loader = read('lib/server/robinhood.ts');
  assert.match(loader, /fetchRobinhoodAssetsForPage[^}]*revalidate: \d+/);
  assert.match(loader, /fetchRobinhoodAssetsMap[^}]*no-store/);
  assert.doesNotMatch(read('lib/server/stocks.ts'), /fetchRobinhoodAssetsMap|no-store/);

  const server = join(__dirname, '..', 'server');
  const users = readdirSync(server).filter((f) => read(`lib/server/${f}`).includes('fetchRobinhoodAssetsForPage'));
  assert.deepEqual(users.sort(), ['robinhood.ts', 'stocks.ts']);
});
