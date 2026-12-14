import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Read historical regression inputs from the approved source, never the active
// migration directory. No network, database or deployed configuration involved.
const release = '1faf2a03aea5ffec2523b7064fe8c49c4871983a';
const root = mkdtempSync(join(tmpdir(), 'dx-frozen-release-'));
process.once('exit', () => rmSync(root, { recursive: true, force: true }));
const archive = execFileSync('git', ['archive', release, 'apps/api/migrations',
  'scripts/deploy/database-state.mjs', 'scripts/migration-history-policy.mjs',
  'scripts/migration-branches.json', 'scripts/migration-main-extensions.json',
  'apps/api/src/platform/migration-manifest.json', 'scripts/deploy/acceptance-migration-requirements.json'],
  { maxBuffer: 16 * 1024 * 1024 });
execFileSync('tar', ['-xf', '-', '-C', root], { input: archive });
export const releaseRoot = root;
export const releaseManifest = join(root, 'apps/api/src/platform/migration-manifest.json');
export const releaseInventory = join(root, 'scripts/deploy/acceptance-migration-requirements.json');
export const releaseMigrations = pathToFileURL(join(root, 'apps/api/migrations') + '/');
export function releaseSqlUrl(name) {
  if (!/^\d{4}_[a-z0-9_]+\.sql$/.test(name)) throw Error('Invalid historical SQL name');
  return new URL(name, releaseMigrations);
}
