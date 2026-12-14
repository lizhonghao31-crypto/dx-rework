import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assertAppliedMigrationHistory, discoverValidatedMigrations } from '../../scripts/migration-lib.mjs';
import { migrationExecutionSql } from '../../scripts/deploy/migration-execution-compatibility.mjs';
import { finalRef } from '../../scripts/ci/pr-gate-protocol.mjs';
import { recoverySeedSource } from '../../scripts/recovery-seed-source.mjs';
import { releaseManifest } from '../helpers/release-history.mjs';

const runtime = '4dc602ba5637cd158cdb6b044b07c63ec3d69190';
const release = '1faf2a03aea5ffec2523b7064fe8c49c4871983a';
const manifest = 'apps/api/src/platform/migration-manifest.json';
const history = (sha:string) => JSON.parse(execFileSync('git', ['show', sha + ':' + manifest], { encoding: 'utf8' })).migrations;

describe('original Release code over the installed database', () => {
  it('verifies all installed checksums and preserves every complete prefix', async () => {
    const rows = await discoverValidatedMigrations();
    const installed = history(runtime);
    expect(installed).toHaveLength(240);
    expect(rows.slice(0,240).map(({version,checksum}) => ({version,checksum}))).toEqual(installed);
    expect(rows.slice(240,244).map(r => r.version)).toEqual([
      '0241_release_recovery_structure', '0242_release_development_initial',
      '0243_release_handoff_initial', '0244_release_auxiliary_catalog_access',
    ]);
    for (let i=240;i<=rows.length;i++) expect(() => assertAppliedMigrationHistory(rows.slice(0,i), rows)).not.toThrow();
    expect(() => assertAppliedMigrationHistory(rows.filter((_,i) => i!==240),rows)).toThrow();
    expect(() => assertAppliedMigrationHistory([...installed,{...rows[240],checksum:'f'.repeat(64)}],rows)).toThrow(/checksum drift/);
  });
  it('refuses the old test ledger and the superseded Main ledger, without substituting a different PR base', async () => {
    const rows = await discoverValidatedMigrations();
    const oldTest = JSON.parse(readFileSync(releaseManifest,'utf8')).migrations;
    expect(oldTest).toHaveLength(345);
    const later = history('18f465c3989d6e76c3df9d70b2d5a05a330f02f6');
    expect(later).toHaveLength(278);
    for(const wrong of [oldTest,later]) expect(() => assertAppliedMigrationHistory(wrong,rows)).toThrow();
    expect(recoverySeedSource(runtime,release)).toBe(runtime);
    expect(recoverySeedSource(release,release)).toBe(release);
    expect(() => recoverySeedSource(release,runtime)).toThrow();
  });
  it('seeds installed 0240 only for the verified recovery target even after independent CI changes',()=>{
    const base='dd439156867e3475d1a9944c85005bfbe625507c';
    const head=execFileSync('git',['rev-list','--reverse','--ancestry-path',base+'..HEAD'],{encoding:'utf8'}).trim().split('\n')[0]!;
    const ref=(b=base,h=head,baseRef='unified-p-release-recovery-20261214')=>finalRef({kind:'full',pr:1230,base:b,head:h,baseRef});
    expect(recoverySeedSource(base,head,ref())).toBe(runtime);
    expect(recoverySeedSource(release,head,ref(release))).toBe(runtime);
    expect(()=>recoverySeedSource(base,head,ref(base,head,'main'))).toThrow();
    expect(()=>recoverySeedSource(base,head,ref(release))).toThrow();
    expect(()=>recoverySeedSource(base,head,ref(base,runtime))).toThrow();
    expect(()=>recoverySeedSource(base,head)).toThrow();
    const later='18f465c3989d6e76c3df9d70b2d5a05a330f02f6';
    expect(()=>recoverySeedSource(later,head,ref(later))).toThrow();
    expect(()=>recoverySeedSource(base,later,ref(base,later))).toThrow();
  });
  it('keeps the original uniqueness rule on PostgreSQL 13/14 and native SQL on 15/16',async()=>{
    const row = (await discoverValidatedMigrations())[240]!;
    for(const major of [13,14]){
      const sql = migrationExecutionSql(row,major*10000);
      expect(sql).not.toMatch(/UNIQUE NULLS NOT DISTINCT/i);
      expect(sql).toContain('sourcing_production_original_factory_sequence');
      expect(sql).toContain('sourcing_production_transferred_factory_sequence');
    }
    for(const major of [15,16]) expect(migrationExecutionSql(row,major*10000)).toBe(row.sql);
    expect(() => migrationExecutionSql({...row,sql:row.sql+' '},130023)).toThrow(/binding drift/);
  });
});
