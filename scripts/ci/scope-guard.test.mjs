import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { sourceFingerprint } from './construction-evidence.mjs';

const cli = fileURLToPath(new URL('./construction-evidence.mjs', import.meta.url));
const dir = 'apps/api/migrations/';
const manifest = 'apps/api/src/platform/migration-manifest.json';
const giant = 'apps/api/src/sourcing/sourcing-service.ts';
const old = dir + '0001_original.sql';
const next = dir + '0002_next.sql';
const sql = 'SELECT 1;\n';
const large = '// unchanged\n'.repeat(3900);
const checksum = s => createHash('sha256').update(s).digest('hex');

function exercise(t, mutate) {
  const cwd = mkdtempSync(join(tmpdir(), 'dx-guard-'));
  t.after(() => rmSync(cwd, {recursive:true, force:true}));
  const git = (...args) => execFileSync('git', args, {cwd,encoding:'utf8'}).trim();
  git('init','-q');
  const put = (p,s) => {
    mkdirSync(dirname(join(cwd,p)), {recursive:true});
    writeFileSync(join(cwd,p),s);
  };
  const rows = [{version:'0001_original', checksum:checksum(sql)}];
  const save = () => put(manifest,JSON.stringify({migrations:rows}));
  save();
  put(old,sql);
  put(giant,large);
  put('fixture.test.mjs','// synthetic evidence fixture');
  put('docs/notes.md','notes');
  git('add','.');
  git('-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm','base');
  const base = git('rev-parse','HEAD');
  mutate({put, rows, save, remove:p=>rmSync(join(cwd,p)), move:p=>renameSync(join(cwd,p),join(cwd,'docs/old.sql'))});
  git('add','-A');
  const writes = git('diff','--no-renames','--name-only',base).split('\n');
  // Supply valid fixture evidence so a negative result must come from the guard.
  const fingerprint = sourceFingerprint(cwd);
  put('docs/engineering/construction-evidence.json',JSON.stringify({
    version:1, base, sourceFingerprint:fingerprint,
    ...(writes.includes(next) && writes.includes(manifest) ? {authorizationScope:[
      {path:next,action:'added',kind:'migration',symbols:[],behavior:'Test-only append purpose'},
      {path:manifest,action:'modified',kind:'migration',symbols:[],behavior:'Declare fixture digest'}
    ]} : {}),
    rules:[{rule:'Synthetic change',source:'Isolated CLI test',writes,reads:['fixture.test.mjs'],
      oldTests:['fixture.test.mjs'],initialization:'Local test repo',dateAndPermission:'Test only, no grants',
      expectation:'Only append changes pass',checks:['sample']}],
    checks:[{id:'sample',command:'node --test fixture.test.mjs',status:'passed',exitCode:0,passed:1,failed:0,skipped:0,
      sourceFingerprint:fingerprint,testedHead:base,context:'Synthetic test fixture',logSha256:'a'.repeat(64),
      startedAt:'2026-11-01T00:00:00Z',endedAt:'2026-11-01T00:00:01Z'}]
  }));
  git('add','.');
  return spawnSync(process.execPath,[cli,'verify-change',base],{cwd,encoding:'utf8'});
}

for (const [name, change] of [
  ['rewrite', ({put})=>put(old,'SELECT 2;')],
  ['delete', ({remove})=>remove(old)],
  ['move into docs before documentation exemption', ({move})=>move(old)],
  ['rewrite and re-sign', ({put,rows,save})=>{put(old,'SELECT 2;');rows[0].checksum=checksum('SELECT 2;');save()}],
  ['drop manifest', ({remove})=>remove(manifest)],
  ['remove prefix', ({rows,save})=>{rows.pop();save()}],
  ['reorder prefix', ({rows,put,save})=>{put(next,sql);rows.unshift({version:'0002_next',checksum:checksum(sql)});save()}],
  ['undeclared SQL', ({put})=>put(next,sql)],
  ['invalid filename', ({put})=>put(dir+'draft.SQL',sql)],
  ['wrong new checksum', ({put,rows,save})=>{put(next,sql);rows.push({version:'0002_next',checksum:'b'.repeat(64)});save()}],
  ['sequence gap', ({put,rows,save})=>{put(dir+'0003_gap.sql',sql);rows.push({version:'0003_gap',checksum:checksum(sql)});save()}],
]) {
  test('verify-change rejects '+name, t=>{
    const result=exercise(t,change);
    assert.equal(result.status,1,result.stdout);
    assert.match(result.stderr,/MIGRATION_GUARD/);
  });
}
test('verify-change accepts declared append with SQL notice', t=>{
  const result=exercise(t,({put,rows,save})=>{put(next,sql);rows.push({version:'0002_next',checksum:checksum(sql)});save()});
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stderr,/NEW_SQL.*0002_next.sql.*Test-only append purpose/);
});
for (const [name,body,delta] of [
  ['growth',large+'// call\n',1],['equal-size edit','// call\n'+large.slice(13),0]
]) test('verify-change reports large-file '+name+' without rejecting',t=>{
  const result=exercise(t,({put})=>put(giant,body));
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stderr,/LARGE_SOURCE.*sourcing-service.ts/);
  assert.ok(result.stderr.includes('delta='+delta),result.stderr);
});
test('verify-change retains docs exemption for ordinary notes',t=>{
  const result=exercise(t,({put})=>put('docs/notes.md','updated'));
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/documentation-only diff/);
});
