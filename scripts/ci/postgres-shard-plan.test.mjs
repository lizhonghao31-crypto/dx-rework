import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {splitPostgres,freezePostgres,verifyFrozenPostgres,provePostgresShards,shardIds,pgOnce,pgSteps} from './postgres-shard-plan.mjs';
import {settingsBrowserRequired} from './prepare-settings-browser.mjs';
import {fullGatePostgresPlan,postgresPlan,ROOT_AUDIT_TESTS} from '../test-suite-plan.mjs';

const unit=path=>({path:'tests/integration/'+path+'.test.ts',config:'vitest.config.ts',memberships:['mapped']});
const id={repository:'lizhonghao31-crypto/dx-rework',pr:15,head:'a'.repeat(40),base:'b'.repeat(40),baseRef:'release/digital-production-v1',kind:'full',runId:'91',attempt:'2'};
const buildHash='c'.repeat(64),platform={image:'postgres@sha256:'+'d'.repeat(64),version:'16.11'};
const actual={image:platform.image,databases:['dx_rework_ci','dx_rework_acceptance_clock_test'].map(database=>({versionNum:'160011',user:'dx_rework_test',database,lowPrivilege:'t',marker:'dx-rework-isolated-test-v1',owner:'dx_rework_test'}))};
const logicalIdentities=Object.fromEntries(actual.databases.map(({database,user,marker,versionNum},i)=>[i?'acceptance-clock':'default',{database,username:user,marker,serverVersion:versionNum,port:'5432',address:'127.0.0.1/32',databaseOid:String(100+i),allowConnections:true,isTemplate:false,isSuperuser:false,canCreateDatabase:false,canCreateRole:false,canReplicate:false,canBypassRls:false}]));
const items=[unit('a'),unit('b'),{...unit('c'),config:'vitest.postgres-immediate.config.ts'},{...unit('d'),config:'vitest.business-chain.config.ts'},{...unit('e'),config:'vitest.business-chain.config.ts',memberships:['chain','root-audit']}];
const registryFor=suites=>suites.map(({path,config})=>({path,config,cases:[{titles:['a > b','case [0]'],status:'passed'},{titles:['a > b','case [1]'],status:'passed'}]}));
function fixture(plan=items){
 const source={status:plan.length?'required':'not-applicable',plan},registry=registryFor(plan);
 const frozen=freezePostgres(source,registry,plan.length?platform:null);
 const required=key=>plan.length&&([...pgOnce].includes(key)||(plan===items&&['root_audit','business_chain'].includes(key)));
 const jobs={},records=frozen.shards.map((shard,index)=>{
  const jobId=String(40+index),active=shard.suites.length>0;
  jobs[shard.id]={id:jobId,runId:id.runId,attempt:id.attempt,head:id.head,conclusion:'success'};
  const reports={};
  for(const config of new Set(shard.suites.map(s=>s.config))){
   const files=shard.suites.filter(s=>s.config===config);
   reports[config]={success:true,numFailedTests:0,numFailedTestSuites:0,numTotalTests:files.length*2,numPassedTests:files.length*2,numPendingTests:0,numTodoTests:0,testResults:files.map(f=>({name:resolve(f.path),status:'passed',assertionResults:registry.find(r=>r.path===f.path).cases.map(r=>({ancestorTitles:r.titles.slice(0,-1),title:r.titles.at(-1),status:'passed'}))}))};
  }
  return {shard:shard.id,identity:{...id},jobId,buildHash,planHash:frozen.hash,suites:shard.suites,status:active?'passed':'not-applicable',steps:{...Object.fromEntries(pgSteps.map(key=>[key,active?'success':'skipped'])),...Object.fromEntries(pgOnce.map(key=>[key,shard.id===frozen.owner&&required(key)?'success':'skipped']))},platform:active?structuredClone(actual):null,
   execution:active?{id:id.runId+'/'+id.attempt+'/'+shard.id,workerExited:true,receiptHash:buildHash,logicalIdentities:structuredClone(logicalIdentities)}:null,cleanup:active?{resources:'passed',container:'absent'}:'not-applicable',build:active?{valid:true}:null,reports};
 });
 return {source,frozen,identity:id,buildHash,records,jobs,required,validateBuild:proof=>assert.deepEqual(proof,{valid:true})};
}
const prove=f=>provePostgresShards(verifyFrozenPostgres(f.frozen,f.source),f);
test('deterministic weighted split preserves original config and exact mapped/chain/Root union',()=>{
 const path=ROOT_AUDIT_TESTS[0];
 const canonical=postgresPlan({mapped:[path],chain:true,rootAudit:true});
 const source={status:'required',plan:canonical},timings={[path]:701000};
 const shards=splitPostgres(source,timings);
 assert.deepEqual(shards.map(s=>s.id),shardIds);
 assert.deepEqual(shards.flatMap(s=>s.suites).sort((a,b)=>a.path.localeCompare(b.path)),canonical);
 assert.deepEqual(splitPostgres({...source,plan:[...canonical].reverse()},timings),shards);
 assert.ok(shards.some(s=>s.estimatedMs>=timings[path]));
 assert.equal(shards.flatMap(s=>s.suites).filter(s=>s.path===path).length,1);
 assert.throws(()=>splitPostgres({...source,plan:[...canonical,canonical[0]]}),/SUITE_INVALID/);
});
test('four successful jobs in one attempt prove exact native names, configurations, totals and single checks',()=>{
 const f=fixture(),r=prove(f);
 assert.equal(r.passed,10);
 for(const key of [...pgSteps,...pgOnce,'business_chain','root_audit'])assert.equal(r.steps[key].outcome,'success');
 for(const key of pgOnce)assert.equal(f.records.filter(record=>record.steps[key]==='success').length,1);
});
test('legitimate empty shards and no-DB plan report no work, not fake passes',()=>{
 for(const n of [0,1,2,3]){const f=fixture(items.slice(0,n)),r=prove(f);assert.equal(r.passed,n*2);assert.equal(r.steps.db_tests.outcome,n?'success':'skipped');assert.equal(f.records.filter(record=>record.status==='not-applicable').length,4-n);}
 const f=fixture([]);f.records[0].execution={id:'fake'};assert.throws(()=>prove(f),/empty shard/);
});
const firstReport=f=>Object.values(f.records[0].reports)[0];
const firstCases=f=>firstReport(f).testResults[0].assertionResults;
for(const [name,mutate] of Object.entries({
 'wrong PR Head':f=>f.records[0].identity.head='f'.repeat(40),
 'wrong base':f=>f.records[0].identity.base='f'.repeat(40),
 'cross-attempt receipt':f=>f.records[0].identity.attempt='1',
 'cross-attempt hosted job':f=>f.jobs['pg-1'].attempt='1',
 'missing receipt':f=>f.records.pop(),
 'empty replacement':f=>f.records[0].status='not-applicable',
 'cancelled hosted job':f=>f.jobs['pg-4'].conclusion='cancelled',
 'failed hosted job':f=>f.jobs['pg-1'].conclusion='failure',
 'repeated hosted numeric ID':f=>f.jobs['pg-2'].id=f.jobs['pg-1'].id,
 'repeated shard receipt':f=>f.records[1]=f.records[0],
 'omitted config':f=>f.records[0].reports={},
 'overlapping suite':f=>f.records[1].suites.push(f.records[0].suites[0]),
 'omitted case':f=>firstCases(f).pop(),
 'repeated case':f=>firstCases(f)[1]={...firstCases(f)[0]},
 'unplanned parameterized case':f=>firstCases(f)[1].title='case [2]',
 'added skip':f=>firstCases(f)[0].status='skipped',
 'not finished':f=>firstCases(f)[0].status='pending',
 'failed case':f=>firstCases(f)[0].status='failed',
 'overstated number of cases':f=>firstReport(f).numPassedTests+=1,
 'postgres version drift':f=>f.records[0].platform.databases[0].versionNum='160012',
 'unverified role or database':f=>f.records[0].platform.databases[0].marker='',
 'unexpected database image':f=>f.records[0].platform.image='postgres:16-alpine',
 'unverified build input':f=>f.records[0].build.valid=false,
 'unverified execution receipt':f=>f.records[0].execution.receiptHash=null,
 'wrong owned database role':f=>f.records[0].execution.logicalIdentities.default.canBypassRls=true,
 'unsafe worker still alive':f=>f.records[0].execution.workerExited=false,
 'cleanup failed':f=>f.records[0].steps.db_stop='failure',
 'container still running':f=>f.records[0].cleanup.container='running',
 'duplicate one-time drill':f=>f.records[1].steps.backup='success',
 'missing one-time drill':f=>f.records[0].steps.backup='skipped',
 'not the frozen plan':f=>f.records[0].planHash='wrong',
})){test('fail closed for '+name,()=>{const f=fixture();mutate(f);assert.throws(()=>prove(f));});}
test('absence, ambiguous case names and unapproved collection skips fail before dispatch',()=>{
 const f=fixture(),cases=registryFor(items);
 assert.throws(()=>freezePostgres(f.source,cases.slice(1),platform),/frozen case files/);
 const dup=structuredClone(cases);dup[0].cases[1]=dup[0].cases[0];
 assert.throws(()=>freezePostgres(f.source,dup,platform),/AMBIGUOUS/);
 cases[0].cases[0].status='skipped';
 assert.throws(()=>freezePostgres(f.source,cases,platform),/UNAPPROVED_COLLECTED_SKIP/);
});
test('Chromium preparation follows only the exact frozen shard browser path',()=>{
 const directory=mkdtempSync(join(tmpdir(),'pg-shard-chromium-'));
 try{
  const browser='tests/integration/special-craft-browser-postgres.test.ts',pg='tests/integration/sample-import-postgres.test.ts';
  const env={BASE_SHA:id.base,DB_REQUIRED:'true',BUSINESS_CHAIN_SENSITIVE:'false',MIGRATION_SENSITIVE:'false',DEPLOYMENT_SENSITIVE:'false',MAPPED_POSTGRES_TESTS:[browser,pg].join(',')};
  const canonical=fullGatePostgresPlan(env),frozen=freezePostgres(canonical,registryFor(canonical.plan),platform);
  const path=join(directory,'frozen.json');writeFileSync(path,JSON.stringify(frozen));
  for(const shard of frozen.shards)assert.equal(settingsBrowserRequired({...env,FULL_GATE_PG_PLAN:path,FULL_GATE_PG_SHARD:shard.id}),shard.suites.some(s=>s.path===browser));
  assert.throws(()=>settingsBrowserRequired({...env,FULL_GATE_PG_PLAN:path,FULL_GATE_PG_SHARD:'pg-5'}),/ID_UNKNOWN/);
 }finally{rmSync(directory,{recursive:true,force:true});}
});
