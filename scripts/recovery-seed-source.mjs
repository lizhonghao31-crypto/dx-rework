// PR01 is based on Release for source review, but upgrades the installed
// 0240 ledger. No subsequent PR or deployed process selects a different base.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { pathToFileURL } from 'node:url';
import { assertAppliedMigrationHistory, assertMigrationSequence } from './migration-history-policy.mjs';

const release = '1faf2a03aea5ffec2523b7064fe8c49c4871983a';
const installed = '4dc602ba5637cd158cdb6b044b07c63ec3d69190';
const file = 'apps/api/src/platform/migration-manifest.json';
const hash = value => createHash('sha256').update(value).digest('hex');
const git = (...args) => execFileSync('git', args, {encoding: 'utf8'}).trim();

export function recoverySeedSource(base, head) {
  if (base !== release) return base;
  assert.match(head, /^[0-9a-f]{40}$/);
  const raw = sha => execFileSync('git', ['show', sha + ':' + file]);
  const target = raw(head);
  if (target.equals(raw(release))) return base;
  const original = raw(installed);
  assert.equal(hash(original), '95956da79bce0939e9769d901fef2e497b5d0ff7ff884c30cf0309d789de9024');
  const rows = JSON.parse(original).migrations;
  const testRows = JSON.parse(raw(release)).migrations;
  const current = JSON.parse(target).migrations;
  assert.equal(testRows.length, 345);
  assert.equal(rows.length, 240);
  assert.equal(current.length, 244);
  assert.equal(current.at(-1).version, '0244_release_auxiliary_catalog_access');
  assertMigrationSequence(current);
  assert.deepEqual(current.slice(0, rows.length), rows);
  assertAppliedMigrationHistory(rows, current);
  assert.throws(() => assertAppliedMigrationHistory(testRows, current), /diverged|absent/);
  const blobs = sha => new Map(git('ls-tree', '-r', sha, '--', 'apps/api/migrations')
    .split('\n').map(line => line.split('\t').reverse()));
  const live = blobs(installed), candidate = blobs(head);
  assert.equal(live.size, rows.length);
  for (const [path, identity] of live) assert.equal(candidate.get(path), identity, path);
  return installed;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(recoverySeedSource(process.argv[2], process.argv[3]));
}
