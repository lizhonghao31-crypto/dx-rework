import assert from 'node:assert/strict';
import {copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {pathToFileURL} from 'node:url';

const plan = 'main-maintenance-plans.json';
const pending = ['0241_first','0242_second'].map((version,i)=>({version,checksum:String(i).repeat(64)}));

async function fixture(t, candidate, installed) {
  const root = mkdtempSync(join(tmpdir(),'dx-plans-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const source = join(root,'payload');
  mkdirSync(join(source,'scripts/deploy'),{recursive:true});
  writeFileSync(join(source,'scripts/deploy',plan), JSON.stringify(candidate));
  writeFileSync(join(root,plan), JSON.stringify(installed));
  const modulePath = join(root,'maintenance-plan-coverage.mjs');
  copyFileSync(new URL('../deploy/maintenance-plan-coverage.mjs',import.meta.url),modulePath);
  const {pendingPlans} = await import(pathToFileURL(modulePath));
  return pendingPlans(pending, source);
}

test('pending coverage ignores applied rows and retains installed permission checks',async t=>{
  const installed=pending.map(row=>({...row,tables:['owned_table']}));
  assert.deepEqual(await fixture(t,[{version:'0240_old'},...pending],installed),installed);
});
for (const side of ['candidate','installed']) {
  for (const [reason,invalid] of [
    ['missing',pending.slice(1)],['order',pending.toReversed()],
    ['digest',[{...pending[0],checksum:'a'.repeat(64)},pending[1]]],
    ['duplicate',[...pending,pending[1]]]
  ]) test('pending coverage rejects '+side+' '+reason,async t=>{
    const pair=side==='candidate'?[invalid,pending]:[pending,invalid];
    await assert.rejects(fixture(t,...pair),new RegExp('MIGRATION_PLAN_REQUIRED: '+side));
  });
}
