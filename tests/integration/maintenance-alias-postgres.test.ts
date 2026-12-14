import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import pg from 'pg';
import { expect, it, vi } from 'vitest';
import converter from '../../scripts/deploy/convert-main-aliases.sh';
import { assertTestDatabaseTarget } from '../../scripts/test-database-safety.mjs';
import { createOwnedPostgresSchema, dropOwnedPostgresSchema, ownedPostgresSchema } from '../helpers/owned-postgres-schema.js';

// Load shell as raw bytes in this suite only. Verify exact identity before Bash runs it.
vi.mock('../../scripts/deploy/convert-main-aliases.sh', () => import('../../scripts/deploy/convert-main-aliases.sh?raw'));

const previous = 'a'.repeat(40);
const manifest = JSON.stringify({ gitSha: previous });
const checksum = createHash('sha256').update(manifest).digest('hex');
const pgDir = dirname(createRequire(import.meta.url).resolve('pg/package.json'));

function layout(root: string) {
  const tools = join(root, 'tools');
  mkdirSync(tools);
  const script = join(tools, 'convert-main-aliases.sh');
  expect(converter).toBe(readFileSync('scripts/deploy/convert-main-aliases.sh', 'utf8'));
  writeFileSync(script, converter);
  for (const file of ['lib.sh', 'check-main-layout.sh', 'database-state.mjs']) {
    copyFileSync(join('scripts/deploy', file), join(tools, file));
  }
  const source = join(root, 'source');
  const web = join(root, 'frontend/source-releases', previous);
  const api = join(root, 'releases', previous);
  const frontend = join(root, 'frontend/releases', previous);
  for (const path of [source, web, api, frontend]) {
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'release-manifest.json'), manifest);
    writeFileSync(join(path, 'SHA256SUMS'), checksum + '  release-manifest.json\n');
  }
  for (const path of [source, api]) {
    mkdirSync(join(path, 'node_modules'));
    symlinkSync(pgDir, join(path, 'node_modules/pg'));
  }
  symlinkSync(source, join(root, 'current'));
  symlinkSync(web, join(root, 'frontend/current'));
  // Same dependency path as install-online-entry.sh, including on retry.
  symlinkSync(join(root, 'current/node_modules'), join(tools, 'node_modules'));
  const convert = (cut = '') => spawnSync('bash', ['-c', `
    id(){ echo dxrework; }; export -f id
    mv(){ command mv "$@" || exit 1; for destination do :; done; if [[ "$destination" == "$DX_REWORK_ROOT/$CUT" ]]; then exit 93; fi; }
    source "$0"
  `, script, previous], { encoding: 'utf8', env: { PATH: process.env.PATH, DX_REWORK_ROOT: root, CUT: cut } });
  return { tools, api, frontend, source, convert };
}

it('keeps the backup ledger readable and resumes both old aliases after every conversion rename', async () => {
  const url = process.env.TEST_DATABASE_URL!;
  await assertTestDatabaseTarget(url);
  const schema = ownedPostgresSchema('migration_compat');
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const target = new URL(url);
  target.searchParams.set('options', '-c search_path=' + schema);
  try {
    await createOwnedPostgresSchema(admin, schema);
    const table = '"' + schema + '".schema_migrations';
    await admin.query('CREATE TABLE ' + table + '(version text primary key, checksum text, applied_at timestamptz default now())');
    await admin.query('INSERT INTO ' + table + '(version,checksum) VALUES($1,$2)', ['0240_fixture', checksum]);
    const ledger = async () => (await admin.query('SELECT * FROM ' + table)).rows;
    const before = await ledger();
    for (const cut of ['current', 'frontend/current', 'active', '']) {
      const root = mkdtempSync(join(tmpdir(), 'dx-alias-'));
      try {
        const { tools, api, frontend, convert } = layout(root);
        const first = convert(cut);
        expect(first.status, first.stdout + first.stderr).toBe(cut ? 93 : 0);
        const check = join(root, 'ledger.json');
        writeFileSync(check, JSON.stringify({ migrations: before }));
        const retry = spawnSync(process.execPath, [join(tools, 'database-state.mjs'), 'verify-current', check],
          { encoding: 'utf8', env: { DATABASE_URL: target.toString() } });
        expect(retry.status, retry.stderr).toBe(0);
        expect(JSON.parse(retry.stdout)).toMatchObject({ status: 'pass', count: 1 });
        const resumed = convert();
        expect(resumed.status, resumed.stderr + resumed.stdout).toBe(0);
        expect(realpathSync(join(root, 'current'))).toBe(api);
        expect(realpathSync(join(root, 'frontend/current'))).toBe(frontend);
        expect(await ledger()).toEqual(before);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  } finally {
    try { await dropOwnedPostgresSchema(admin, schema); } finally { await admin.end(); }
  }
});

it('refuses a mismatched source identity before replacing either live alias', () => {
  const root = mkdtempSync(join(tmpdir(), 'dx-alias-'));
  try {
    const { source, convert } = layout(root);
    writeFileSync(join(source, 'release-manifest.json'), JSON.stringify({ gitSha: 'b'.repeat(40) }));
    expect(convert().status).toBe(64);
    expect(realpathSync(join(root, 'current'))).toBe(source);
    expect(realpathSync(join(root, 'frontend/current'))).toBe(join(root, 'frontend/source-releases', previous));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
