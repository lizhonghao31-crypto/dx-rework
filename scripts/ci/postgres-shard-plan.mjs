import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {isAbsolute,relative} from 'node:path';
import {isIP} from 'node:net';
import {testExecutionConfig} from '../test-execution-config.mjs';

export const shardIds=Object.freeze(['pg-1','pg-2','pg-3','pg-4']);
const configs=['vitest.config.ts','vitest.postgres-immediate.config.ts','vitest.business-chain.config.ts'];
const history=JSON.parse(readFileSync(new URL('./postgres-shard-timings.json',import.meta.url),'utf8'));
const fallbackMs=120000;
const pgHash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const pgSame=(a,b,label)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error('PG_SHARD_MISMATCH: '+label);};
const byText=(a,b)=>a<b?-1:a>b?1:0;
export const pgSteps=['db_start','db_seed','db_migrate','resource_smoke','settings_browser','db_tests','db_stop'];
export const pgOnce=['journey','backup','acceptance_recovery','release_history','release_acceptance','package'];
const fileKey=({path,config})=>JSON.stringify([path,config]);
const caseKey=({titles})=>JSON.stringify(titles);
const noDb=['not-applicable','required'];

export function splitPostgres(postgres,timings=history.durationMs){
 if(!noDb.includes(postgres.status)||!Array.isArray(postgres.plan)||Boolean(postgres.plan.length)!==(postgres.status==='required'))throw Error('PG_SHARD_PLAN_INVALID');
 const paths=new Set();
 for(const s of postgres.plan){
  if(!/^tests\/[\w/-]+\.test\.ts$/.test(s.path)||!configs.includes(s.config)||paths.has(s.path))throw Error('PG_SHARD_SUITE_INVALID: '+s.path);
  paths.add(s.path);
 }
 const duration=s=>Number.isSafeInteger(timings[s.path])&&timings[s.path]>0?timings[s.path]:fallbackMs;
 const workers=config=>config===configs[2]?testExecutionConfig.workers.longCorrectness:config===configs[0]?testExecutionConfig.workers.postgres:1;
 const shards=shardIds.map(id=>({id,suites:[],loads:configs.map(config=>Array(workers(config)).fill(0))}));
 for(const suite of [...postgres.plan].sort((a,b)=>duration(b)-duration(a)||byText(a.path,b.path))){
  const configIndex=configs.indexOf(suite.config);
  const cost=duration(suite);
  const withNext=load=>{
   const first=Math.min(...load);
   return Math.max(...load,first+cost);
  };
  const score=s=>s.loads.reduce((total,load,i)=>total+(i===configIndex?withNext(load):Math.max(...load)),0);
  const shard=[...shards].sort((a,b)=>score(a)-score(b)||a.suites.length-b.suites.length||byText(a.id,b.id))[0];
  const load=shard.loads[configIndex];
  const leastLoaded=load.indexOf(Math.min(...load));
  load[leastLoaded]+=cost;
  shard.suites.push(suite);
 }
 return shards.map(({id,suites,loads})=>({id,suites:suites.sort((a,b)=>byText(a.path,b.path)),estimatedMs:loads.reduce((ms,l)=>ms+Math.max(...l),0)}));
}

const normalizePath=path=>isAbsolute(path)?relative(process.cwd(),path):path;
const canonicalCases=cases=>cases.sort((a,b)=>byText(caseKey(a),caseKey(b)));
function checkCases(cases,path){
 if(!Array.isArray(cases)||!cases.length||!cases.every(c=>Array.isArray(c.titles)&&c.titles.length&&c.titles.every(t=>typeof t==='string'&&t.length)))throw Error('PG_SHARD_CASE_REGISTRY_EMPTY: '+path);
 if(new Set(cases.map(caseKey)).size!==cases.length)throw Error('PG_SHARD_CASE_NAME_AMBIGUOUS: '+path);
}
// Vitest's CLI JSON list intentionally omits collected skips. Use the same
// locked native collector API to inspect the complete registration instead.
export async function collectPostgresCases(plan){
 const {createVitest}=await import('vitest/node');
 const registry=[];
 for(const config of configs){
  const files=plan.filter(s=>s.config===config);
  if(!files.length)continue;
  const vitest=await createVitest('test',{config,watch:false,run:true,reporters:[]});
  try{
   const {testModules,unhandledErrors}=await vitest.collect(files.map(s=>s.path));
   if(unhandledErrors.length)throw new AggregateError(unhandledErrors,'PG_SHARD_NATIVE_COLLECTION_FAILED: '+config);
   pgSame(testModules.map(m=>normalizePath(m.moduleId)).sort(),files.map(s=>s.path).sort(),'native collected files');
   for(const module of testModules){
    const path=normalizePath(module.moduleId);
    if(module.errors().length)throw new AggregateError(module.errors(),'PG_SHARD_NATIVE_MODULE_FAILED: '+path);
    const cases=canonicalCases([...module.children.allTests()].map(test=>{
     const titles=[test.name];
     for(let p=test.parent;p.type==='suite';p=p.parent)titles.unshift(p.name);
     return {titles,status:test.result().state==='skipped'?'skipped':'passed'};
    }));
    checkCases(cases,path);
    registry.push({path,config,cases});
   }
  }finally{await vitest.close();}
 }
 return registry.sort((a,b)=>byText(fileKey(a),fileKey(b)));
}
export function freezePostgres(postgres,registry,platform){
 const shards=splitPostgres(postgres),owner=shards.find(s=>s.suites.length)?.id??null;
 pgSame(registry.map(fileKey).sort(),postgres.plan.map(fileKey).sort(),'frozen case files/configs');
 for(const file of registry){
  checkCases(file.cases,file.path);
  // No existing PG skip has been established as an approved exception in
  // this protocol. Do not turn newly collected skips into an allowlist.
  if(file.cases.some(c=>c.status!=='passed'))throw Error('PG_SHARD_UNAPPROVED_COLLECTED_SKIP: '+file.path);
 }
 if(owner&&(!/^postgres@sha256:[a-f0-9]{64}$/.test(platform?.image??'')||!/^16\.\d+(?:\.\d+)?$/.test(platform?.version??'')))throw Error('PG_SHARD_PLATFORM_INVALID');
 if(!owner&&platform!==null)throw Error('PG_SHARD_PLATFORM_UNEXPECTED');
 const policy={status:postgres.status,owner,shards,registry,platform};
 return {...policy,hash:pgHash(policy)};
}
export function verifyFrozenPostgres(frozen,postgres){
 pgSame(frozen,freezePostgres(postgres,frozen?.registry??[],frozen?.platform),'frozen PostgreSQL plan');return frozen;
}
export function selectedPostgres(environment,postgres){
 if(!environment.FULL_GATE_PG_SHARD)return null;
 const frozen=verifyFrozenPostgres(JSON.parse(readFileSync(environment.FULL_GATE_PG_PLAN,'utf8')),postgres);
 const shard=frozen.shards.find(s=>s.id===environment.FULL_GATE_PG_SHARD);
 if(!shard)throw Error('PG_SHARD_ID_UNKNOWN');
 return {...shard,owner:shard.id===frozen.owner,hash:frozen.hash,platform:frozen.platform};
}

export function verifyNativeReports(shard,registry,reports){
 const expectedConfigs=[...new Set(shard.suites.map(s=>s.config))].sort();
 pgSame(Object.keys(reports).sort(),expectedConfigs,'native report config set');
 let passed=0;
 for(const config of expectedConfigs){
  const files=shard.suites.filter(s=>s.config===config);
  const report=reports[config];
  if(report.success!==true||report.numFailedTests!==0||report.numFailedTestSuites!==0)throw Error('PG_SHARD_NATIVE_REPORT_FAILED: '+config);
  pgSame(report.testResults.map(r=>normalizePath(r.name)).sort(),files.map(s=>s.path).sort(),'executed files per config');
  let count=0;
  for(const result of report.testResults){
   const path=normalizePath(result.name);
   const expected=registry.find(f=>f.path===path&&f.config===config);
   if(!expected||result.status!=='passed')throw Error('PG_SHARD_NATIVE_SUITE_FAILED: '+path);
   const cases=canonicalCases(result.assertionResults.map(c=>({titles:[...c.ancestorTitles,c.title],status:c.status})));
   checkCases(cases,path);
   pgSame(cases,expected.cases,'native case names and outcomes: '+path);
   count+=cases.length;
  }
  pgSame([report.numTotalTests,report.numPassedTests,report.numPendingTests,report.numTodoTests],[count,count,0,0],'native case totals per config');
  passed+=count;
 }
 return passed;
}

export function postgresToolchain(shard){
 const image=execFileSync('docker',['inspect','--format','{{.Config.Image}}','dx-rework-full-gate-postgres'],{encoding:'utf8'}).trim();
 const sql="select current_setting('server_version_num'), current_user, current_database(), rolcanlogin and not (rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls), shobj_description(d.oid, 'pg_database'), pg_get_userbyid(d.datdba) from pg_roles r, pg_database d where r.rolname=current_user and d.datname=current_database()";
 const databases=['TEST_DATABASE_URL','ACCEPTANCE_CLOCK_TEST_DATABASE_URL'].map(name=>{
  const url=new URL(process.env[name]);
  if(url.protocol!=='postgresql:'||url.hostname!=='127.0.0.1'||url.port!=='5432'||url.username!=='dx_rework_test'||url.search||url.hash)throw Error('PG_SHARD_NONLOCAL_POSTGRES_ENDPOINT');
  const [versionNum,user,database,lowPrivilege,marker,owner]=execFileSync('psql',[url.href,'-XAt','-v','ON_ERROR_STOP=1','-c',sql],{encoding:'utf8'}).trim().split('|');
  return {versionNum,user,database,lowPrivilege,marker,owner};
 });
 const actual={image,databases};verifyPostgresToolchain(actual,shard.platform);return actual;
}

export function verifyPostgresToolchain(actual,platform){
 const [major,minor]=platform.version.split('.').map(Number);
 const versionNum=String(major*10000+minor);
 pgSame(actual?.image,platform.image,'actual PostgreSQL image digest');
 pgSame(actual?.databases,['dx_rework_ci','dx_rework_acceptance_clock_test'].map(database=>({versionNum,user:'dx_rework_test',database,lowPrivilege:'t',marker:'dx-rework-isolated-test-v1',owner:'dx_rework_test'})),'actual PostgreSQL version, identities and isolation');
}

export function provePostgresShards(frozen,{identity,buildHash,records,jobs,required,validateBuild}){
 const steps=Object.fromEntries([...pgSteps,...pgOnce,'root_audit','business_chain'].map(key=>[key,{outcome:'skipped'}]));
 pgSame(records.map(r=>r.shard).sort(),shardIds,'complete, unique shard receipts');
 pgSame(Object.keys(jobs).sort(),shardIds,'complete, unique hosted jobs');
 if(new Set(Object.values(jobs).map(j=>j.id)).size!==shardIds.length)throw Error('PG_SHARD_DUPLICATE_JOB');
 let passed=0,summaryBuild;
 for(const shard of frozen.shards){
  const r=records.find(record=>record.shard===shard.id),job=jobs[shard.id],active=shard.suites.length>0;
  pgSame(r.identity,identity,'shard request/run/attempt');
  pgSame([r.planHash,r.buildHash,r.jobId,r.status],[frozen.hash,buildHash,job.id,active?'passed':'not-applicable'],'shard plan/build/job/status');
  pgSame([job.runId,job.attempt,job.head,job.conclusion],[identity.runId,identity.attempt,identity.head,'success'],'hosted job identity and conclusion');
  pgSame(r.suites,shard.suites,'exact shard suite membership');
  pgSame(Object.keys(r.steps).sort(),[...pgSteps,...pgOnce].sort(),'shard step inventory');
  for(const key of pgSteps)pgSame(r.steps[key],active?'success':'skipped',shard.id+' '+key);
  for(const key of pgOnce){
   const runHere=required(key)&&shard.id===frozen.owner;
   pgSame(r.steps[key],runHere?'success':'skipped',shard.id+' one-time '+key);
   if(runHere)steps[key]={outcome:'success'};
  }
  if(!active){
   pgSame([r.cleanup,r.execution,r.reports,r.build],['not-applicable',null,{},null],'empty shard has no execution or build');
   continue;
  }
  validateBuild(r.build);
  summaryBuild??=r.build;
  verifyPostgresToolchain(r.platform,frozen.platform);
  pgSame(r.cleanup,{resources:'passed',container:'absent'},'isolated safe cleanup');
  if(!r.execution||r.execution.id!==identity.runId+'/'+identity.attempt+'/'+shard.id||r.execution.workerExited!==true||! /^[0-9a-f]{64}$/.test(r.execution.receiptHash??''))throw Error('PG_SHARD_OWNED_EXECUTION_REQUIRED: '+shard.id);
  const connections=r.execution.logicalIdentities;
  pgSame(Object.keys(connections??{}).sort(),['acceptance-clock','default'],'owned database resource identities');
  for(const [target,live] of Object.entries({'default':r.platform.databases[0],'acceptance-clock':r.platform.databases[1]})){
   const connection=connections[target];
   pgSame([connection.database,connection.username,connection.marker,connection.serverVersion,connection.port],[live.database,live.user,live.marker,live.versionNum,'5432'],'owned '+target+' isolated connection');
   if(!/^\d+$/.test(connection.databaseOid??'')||connection.allowConnections!==true||connection.isTemplate!==false||['isSuperuser','canCreateDatabase','canCreateRole','canReplicate','canBypassRls'].some(key=>connection[key]!==false))throw Error('PG_SHARD_OWNED_DATABASE_PRIVILEGE: '+target);
  }
  if(!isIP((connections.default.address??'').split('/')[0])||connections.default.address!==connections['acceptance-clock'].address)throw Error('PG_SHARD_DIVERGENT_SERVER_ADDRESS');
  if(connections.default.databaseOid===connections['acceptance-clock'].databaseOid)throw Error('PG_SHARD_DUPLICATE_DATABASE_IDENTITY');
  passed+=verifyNativeReports(shard,frozen.registry,r.reports);
 }
 if(frozen.owner){
  const total=frozen.registry.reduce((n,f)=>n+f.cases.length,0);
  pgSame(passed,total,'aggregate native case count');
  for(const key of pgSteps)steps[key]={outcome:'success'};
  for(const key of ['root_audit','business_chain'])if(required(key)){
   const membership=key==='root_audit'?'root-audit':'chain';
   if(!frozen.shards.some(s=>s.suites.some(suite=>suite.memberships.includes(membership))))throw Error('PG_SHARD_REQUIRED_MEMBERSHIP_MISSING: '+membership);
   steps[key]={outcome:'success'};
  }
 }
 return {steps,passed,build:summaryBuild,evidenceHash:pgHash(records)};
}
