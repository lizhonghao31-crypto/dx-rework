import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,readdirSync,lstatSync,mkdirSync,statSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const read=p=>JSON.parse(readFileSync(p,'utf8'));
const output=(p,o)=>writeFileSync(p,JSON.stringify(o,null,2)+'\n');
const hash=b=>createHash('sha256').update(b).digest('hex');
const load=p=>import(pathToFileURL(resolve(p)));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const sample=read(new URL('sample.json',import.meta.url));
const [mode,...args]=process.argv.slice(2);
const requiredKey=['dbRequired','businessChainSensitive','migrationSensitive','deploymentSensitive','chainProfile','mappedPostgresTests'];
const order=['vitest.config.ts','vitest.postgres-immediate.config.ts','vitest.business-chain.config.ts'];

function partition(plan,history){
 const loads=(list,slots)=>{
  const a=Array(slots).fill(0);
  for(const n of [...list].sort((x,y)=>y-x))a[a.indexOf(Math.min(...a))]+=n;
  return Math.max(...a);
 };
 const estimate=rows=>order.reduce((sum,c)=>sum+loads(rows.filter(r=>r.config===c).map(r=>history[r.path].durationMs),c===order[2]?2:1),0);
 const bins=Array.from({length:4},()=>[]);
 for(const row of [...plan].sort((a,b)=>history[b.path].durationMs-history[a.path].durationMs||a.path.localeCompare(b.path))){
  const scored=bins.map((bin,index)=>{
   const es=bins.map((b,i)=>estimate(i===index?[...b,row]:b));
   return {index,score:[Math.max(...es),es.reduce((a,b)=>a+b*b,0),es[index],bin.length,index]};
  });
  scored.sort((a,b)=>{for(let i=0;i<a.score.length;i++)if(a.score[i]!==b.score[i])return a.score[i]-b.score[i];return 0;});
  bins[scored[0].index].push(row);
 }
 return bins.map((plan,index)=>({id:'shard-'+(index+1),predictedMs:estimate(plan),plan:plan.sort((a,b)=>a.path.localeCompare(b.path))}));
}
function assertPartition(plan,shards){
 assert.equal(shards.length,4);
 assert(shards.every(s=>s.plan.length>0));
 const byPath=r=>r.path;
 assert.deepEqual(shards.flatMap(x=>x.plan).sort((a,b)=>byPath(a).localeCompare(byPath(b))),[...plan].sort((a,b)=>byPath(a).localeCompare(byPath(b))));
}

if(mode==='plan'){
 const [dest]=args;
 assert.equal(git('rev-parse','HEAD'),sample.head);
 const delta=git('diff','--no-renames','--name-only',sample.base,sample.head).split('\n').filter(Boolean);
 const {classifyFullGatePaths}=await load('scripts/ci/full-gate-risk-map.mjs');
 const {fullGatePostgresPlan}=await load('scripts/test-suite-plan.mjs');
 const risk=classifyFullGatePaths(delta);
 assert(requiredKey.every(key=>Object.hasOwn(risk,key)));
 assert.deepEqual(risk.mappedPostgresTests,sample.mapped);
 assert(risk.dbRequired&&risk.businessChainSensitive&&!risk.migrationSensitive&&!risk.deploymentSensitive&&!risk.journeyPg13Compat&&!risk.maintenanceSensitive&&!risk.activationSensitive&&!risk.transferSensitive);
 const environment={BASE_SHA:sample.base,DB_REQUIRED:String(risk.dbRequired),BUSINESS_CHAIN_SENSITIVE:String(risk.businessChainSensitive),MIGRATION_SENSITIVE:String(risk.migrationSensitive),DEPLOYMENT_SENSITIVE:String(risk.deploymentSensitive),MAPPED_POSTGRES_TESTS:risk.mappedPostgresTests.join(','),CHAIN_PROFILE:risk.chainProfile};
 const {testExecutionConfig}=await load('scripts/test-execution-config.mjs');
 assert.equal(testExecutionConfig.workers.postgres,1);assert.equal(testExecutionConfig.workers.longCorrectness,2);
 const expected=fullGatePostgresPlan(environment);
 assert.equal(expected.status,'required');
 assert.deepEqual(expected.plan.map(r=>r.path).sort(),Object.keys(sample.history).sort());
 const shards=partition(expected.plan,sample.history);
 assertPartition(expected.plan,shards);
 output(dest,{sample:{head:sample.head,base:sample.base,experimentBase:sample.experimentBase,historyRun:sample.historyRun},delta,risk,environment,complete:expected,history:sample.history,shards});
 console.log(JSON.stringify({full:expected.plan.length,shards:shards.map(s=>[s.id,s.plan.length,s.predictedMs])}));
}else if(mode==='env'){
 const [file]=args;
 const p=read(file);assertPartition(p.complete.plan,p.shards);
 const {fullGatePostgresPlan}=await load('scripts/test-suite-plan.mjs');
 assert.deepEqual(fullGatePostgresPlan(p.environment),p.complete);
 assert.equal(git('rev-parse','HEAD'),sample.head);assert.equal(p.sample.head,sample.head);assert.equal(p.sample.base,sample.base);
 for(const [key,value]of Object.entries(p.environment))console.log(key+'='+value);
}else if(mode==='bundle'||mode==='restore'){
 const [file]=args;
 const {validateBuildFiles}=await load('scripts/ci/full-gate-lanes.mjs');
 const command=(...a)=>execFileSync(a[0],a.slice(1),{encoding:'utf8'}).trim();
 const context={git:git('rev-parse','HEAD'),node:process.versions.node,npm:command('npm','--version'),imageOs:process.env.ImageOS,imageVersion:process.env.ImageVersion,arch:process.arch,lock:hash(readFileSync('package-lock.json'))};
 assert.equal(context.git,sample.head);assert(context.imageOs&&context.imageVersion);
 if(mode==='bundle'){
  const files=[];
  function walk(p){const s=lstatSync(p);if(s.isDirectory()){for(const n of readdirSync(p).sort())walk(join(p,n));return;}
   assert(s.isFile());const b=readFileSync(p);files.push({path:p,mode:s.mode&0o111?0o755:0o644,sha256:hash(b),content:b.toString('base64')});}
  for(const g of ['apps','packages'])for(const w of readdirSync(g).sort()){const path=join(g,w,'dist');try{lstatSync(path);}catch(e){if(e.code==='ENOENT')continue;throw e;}walk(path);}
  validateBuildFiles(files);output(file,{context,files});
 }else{
  const shared=read(file);
  const {imageVersion:sourceImage,...original}=shared.context;
  const {imageVersion:runnerImage,...current}=context;
  assert.deepEqual(current,original,'Incompatible OS label or runtime');
  assert(sourceImage&&runnerImage);
  assert.equal(hash(readFileSync(file)),process.env.EXPERIMENT_BUILD_HASH);
  validateBuildFiles(shared.files);
  const mode=sourceImage===runnerImage?'restored':'rebuilt';
  if(mode==='restored'){
   for(const f of shared.files){mkdirSync(dirname(f.path),{recursive:true});writeFileSync(f.path,Buffer.from(f.content,'base64'),{mode:f.mode,flag:'wx'});}
  }else{
   // Mirror the supported Full behavior for an OS image revision rollover:
   // validate the source but do not restore any bytes across revisions.
   execFileSync('npm',['run','build','--workspaces','--if-present'],{stdio:'inherit'});
  }
  const record={mode,sourceImage,runnerImage,buildHash:process.env.EXPERIMENT_BUILD_HASH,buildTime:process.env.BUILD_TIME};
  output(join(process.env.RUNNER_TEMP,'experiment-build-mode.json'),record);
  console.log('EXPERIMENT_BUILD_MODE '+JSON.stringify(record));
 }
}else if(mode==='collect'){
 const [planFile,directory,dest]=args;
 const plan=read(planFile);
 const lanes=['control','shard-1','shard-2','shard-3','shard-4'];
 assertPartition(plan.complete.plan,plan.shards);
 const proofs={};const cases={};let context;
 for(const lane of lanes){
  const dir=join(directory,'pg-expt-'+lane);
  const r=read(join(dir,'postgres-execution.json'));
  const runtime=read(join(dir,'runtime.json'));
  assert.equal(r.version,1);assert.equal(r.status,'passed');assert.equal(r.cleanup,'passed');
  assert.equal(r.context.base,plan.sample.base);assert.equal(r.context.head,plan.sample.head);
  assert.equal(String(r.context.runId),process.env.GITHUB_RUN_ID);assert.equal(String(r.context.attempt),process.env.GITHUB_RUN_ATTEMPT);
  assert.equal(r.context.nodeEnv,'test');assert.equal(r.context.databaseUrlCleared,true);
  assert.deepEqual(runtime,context??runtime);context=runtime;
  const expected=lane==='control'?plan.complete.plan:plan.shards.find(s=>s.id===lane).plan;
  assert.deepEqual([...r.plan].sort((a,b)=>a.path.localeCompare(b.path)),[...expected].sort((a,b)=>a.path.localeCompare(b.path)));
  assert.equal(r.results.success,true);assert.equal(r.results.numFailedTests,0);
  assert.equal(r.results.testResults.length,expected.length);
  const views=[];
  for(const p of expected){
   const matching=r.results.testResults.filter(x=>x.name.endsWith('/'+p.path));
   assert.equal(matching.length,1);const row=matching[0];assert.equal(row.status,'passed');
   const assertions=row.assertionResults.map(x=>{
    assert(typeof x.fullName==='string'&&x.fullName.trim());
    assert(['passed','pending','skipped','disabled','todo'].includes(x.status));
    return {name:x.fullName,status:x.status};
   }).sort((a,b)=>(a.name+'\0'+a.status).localeCompare(b.name+'\0'+b.status));
   assert(assertions.some(x=>x.status==='passed'));
   views.push({path:p.path,config:p.config,assertions});
  }
  cases[lane]=views;proofs[lane]={suites:views.length,cases:views.reduce((n,x)=>n+x.assertions.length,0),proof:r.fingerprint,cleanup:r.cleanup};
 }
 const byPath=(a,b)=>a.path.localeCompare(b.path);
 const control=[...cases.control].sort(byPath);
 const actual=lanes.slice(1).flatMap(l=>cases[l]).sort(byPath);
 const mismatches=control.flatMap((c,i)=>JSON.stringify(c)===JSON.stringify(actual[i])?[]:[{control:c,shards:actual[i]}]);
 output(dest,{sample:plan.sample,context,status:mismatches.length?'different':'equal',mismatches,proofs,control,shards:actual});
 assert.deepEqual(mismatches,[],'changed names/configs/statuses or duplicate/missing cases');
 console.log(JSON.stringify({coverage:'equal',proofs}));
}else throw Error('Use plan, env, bundle, restore, or collect');
