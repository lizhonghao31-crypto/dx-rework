// Cross-runner transport, not cross-run test reuse or case-completeness proof.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {appendFileSync,existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,writeFileSync,rmSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {checkCatalog,currentPlan,scopeFor,scopeRequired} from './ci-gate-runtime.mjs';
import {reuseContext} from './light-reuse.mjs';
import {fullGatePostgresPlan,postgresTestFiles,assertExecutionReceipt} from '../test-suite-plan.mjs';
import {captureShadow,observeShadow} from './impact-shadow.mjs';
import {createImpactShadow,loadShadowPolicy} from './impact-shadow-graph.mjs';
import {collectPostgresCases,freezePostgres,verifyFrozenPostgres,selectedPostgres,provePostgresShards,postgresToolchain,verifyNativeReports,shardIds,pgSteps,pgOnce} from './postgres-shard-plan.mjs';

export const digest=value=>createHash('sha256').update(value).digest('hex');
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const json=path=>JSON.parse(readFileSync(path,'utf8'));
const output=(key,value)=>appendFileSync(process.env.GITHUB_OUTPUT,`${key}=${typeof value==='string'?value:JSON.stringify(value)}\n`);
const same=(a,b,label)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error('FULL_LANE_MISMATCH: '+label);};
const pgIds=new Set(['db_start','db_seed','db_migrate','resource_smoke','settings_browser','db_tests','journey','root_audit','business_chain','backup','acceptance_recovery','release_history','release_acceptance','package','db_stop']);
export const owner=id=>id==='tests'?'non-db':pgIds.has(id)?'postgres':'prepare';
const flags={db:'DB_REQUIRED',mapped:'MAPPED_POSTGRES_TESTS',journey:'JOURNEY_PG13_COMPAT',migration:'MIGRATION_SENSITIVE',business_chain:'BUSINESS_CHAIN_SENSITIVE',chain_profile:'CHAIN_PROFILE',deployment:'DEPLOYMENT_SENSITIVE',maintenance:'MAINTENANCE_SENSITIVE',activation:'ACTIVATION_SENSITIVE',transfer:'TRANSFER_SENSITIVE'};
export function expectedInputs(plan){
 const paths=git('diff','--no-renames','--name-only',plan.base,plan.head).split('\n').filter(Boolean);
 const scope=scopeFor(plan,paths);
 const environment={BASE_SHA:plan.base,...Object.fromEntries(Object.entries(flags).map(([k,v])=>[v,scope[k]]))};
 const excluded=new Set(postgresTestFiles());
 const walk=dir=>readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(dir+'/'+e.name):e.name.endsWith('.test.ts')?[dir+'/'+e.name]:[]);
 return {scope,environment,postgres:fullGatePostgresPlan(environment),nonDatabase:walk('tests').filter(p=>!excluded.has(p)).sort()};
}
export function identity(plan,env=process.env){
 if(plan.kind!=='full'||plan.phase!=='final')throw Error('FULL_LANE_FINAL_REQUEST_REQUIRED');
 for(const k of ['GITHUB_RUN_ID','GITHUB_RUN_ATTEMPT'])if(!/^[1-9][0-9]*$/.test(env[k]??''))throw Error('FULL_LANE_RUN_REQUIRED');
 return {repository:plan.repository,pr:plan.pr,head:plan.head,base:plan.base,baseRef:plan.baseRef,kind:plan.kind,runId:env.GITHUB_RUN_ID,attempt:env.GITHUB_RUN_ATTEMPT};
}
function safePath(path){
 if(typeof path!=='string'||! /^(apps|packages)\/[a-z0-9-]+\/dist\/.+/.test(path)||path.includes('\\')||path.split('/').some(p=>['','.','..'].includes(p))||[...path].some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127))throw Error('FULL_BUILD_PATH_REJECTED');
 let current=resolve('.');for(const part of path.split('/')){current=join(current,part);if(existsSync(current)&&lstatSync(current).isSymbolicLink())throw Error('FULL_BUILD_SYMLINK_REJECTED');}
}
function collectBuild(){
 const files=[];
 const walk=path=>{safePath(path+'/entry');const s=lstatSync(path);if(s.isDirectory())for(const p of readdirSync(path).sort())walk(path+'/'+p);else if(s.isFile()){const body=readFileSync(path);files.push({path,mode:s.mode&0o111?0o755:0o644,sha256:digest(body),content:body.toString('base64')});}else throw Error('FULL_BUILD_FILE_REQUIRED');};
 for(const group of ['apps','packages'])for(const name of readdirSync(group).sort()){const path=group+'/'+name+'/dist';if(existsSync(path))walk(path);}
 if(!files.length)throw Error('FULL_BUILD_EMPTY');return files;
}
const buildDigest=files=>digest(JSON.stringify(files.map(({path,mode,sha256})=>({path,mode,sha256}))));
// Runner image week is observed separately. The OS and actual build inputs must match.
export function laneBuildMode(source,current){
 if(JSON.stringify(source)===JSON.stringify(current))return 'restored';
 const {image:a,...s}=source,{image:b,...c}=current;
 same(s,c,'build inputs');
 if(!Array.isArray(a)||!Array.isArray(b)||a.length!==2||b.length!==2||!a.every(v=>typeof v==='string'&&v)||!b.every(v=>typeof v==='string'&&v)||a[0]!==b[0])throw Error('FULL_BUILD_IMAGE_REJECTED');
 return 'restored';
}
export function validateLaneBuild(proof,{id,buildHash,sourceContext,sourceFilesHash,currentContext,filesHash}){
 if(!proof||proof.version!==1)throw Error('FULL_LOCAL_BUILD_PROOF_MISSING');
 if(!sourceContext||sourceContext.head!==id.head||! /^[a-f0-9]{64}$/.test(sourceFilesHash??''))throw Error('FULL_BUILD_SOURCE_CONTEXT_MISSING');
 same(proof.identity,id,'local build request');same(proof.sourceContext,sourceContext,'build source context');
 if(proof.buildHash!==buildHash||! /^[a-f0-9]{64}$/.test(proof.filesHash??''))throw Error('FULL_LOCAL_BUILD_DIGEST_MISMATCH');
 const mode=laneBuildMode(sourceContext,proof.context);
 if(proof.mode!==mode&&!(proof.mode==='rebuilt'&&proof.reason==='restored-output-verification-failed'))throw Error('FULL_LOCAL_BUILD_MODE_MISMATCH');
 if(proof.mode==='rebuilt'){if(proof.reason!=='restored-output-verification-failed'||proof.inputsHash!==sourceContext.inputsHash)throw Error('FULL_LOCAL_REBUILD_INPUTS_MISMATCH');}
 else if(proof.filesHash!==sourceFilesHash)throw Error('FULL_RESTORED_FILES_MISMATCH');
 if(currentContext)same(proof.context,currentContext,'local build/test environment');
 if(filesHash&&proof.filesHash!==filesHash)throw Error('FULL_LOCAL_BUILD_FILES_CHANGED');
 return proof;
}
export function validateBuildFiles(files,tracked=new Set(git('ls-files').split('\n'))){
 if(!Array.isArray(files)||!files.length||files.length>10000)throw Error('FULL_BUILD_EMPTY_OR_OVERSIZED');
 let bytes=0;const seen=new Set();
 for(const f of files){safePath(f.path);if(seen.has(f.path)||tracked.has(f.path)||![0o644,0o755].includes(f.mode)||typeof f.content!=='string')throw Error('FULL_BUILD_FILE_REJECTED');seen.add(f.path);const body=Buffer.from(f.content,'base64');bytes+=body.length;if(bytes>256*1024*1024||body.toString('base64')!==f.content||digest(body)!==f.sha256)throw Error('FULL_BUILD_CONTENT_REJECTED');}
}
export function validateBundle(bundle,{id,inputs,context,hash,raw}){
 if(!/^[a-f0-9]{64}$/.test(hash??'')||digest(raw)!==hash)throw Error('FULL_BUILD_DIGEST_MISMATCH');
 if(bundle.version!==1)throw Error('FULL_BUILD_VERSION_REJECTED');
 same(bundle.identity,id,'request/run/attempt');same(bundle.inputs,inputs,'risk and plans');same(bundle.context,context,'build environment');
 if(!Number.isFinite(Date.parse(bundle.builtAt??'')))throw Error('FULL_BUILD_TIME_REQUIRED');
 if(inputs.scope.base==='release/digital-production-v1'&&!bundle.compatibility)throw Error('FULL_COMPATIBILITY_MISSING');
 validateBuildFiles(bundle.files);verifyFrozenPostgres(bundle.pg,inputs.postgres);return bundle;
}
export function validateNonDatabase(report,files){
 if(report.success!==true||report.numFailedTests!==0||report.numFailedTestSuites!==0||!Array.isArray(report.testResults)||report.testResults.length!==files.length)throw Error('FULL_NON_DB_INCOMPLETE');
 for(const path of files){const rows=report.testResults.filter(r=>r.name.endsWith('/'+path));if(rows.length!==1)throw Error('FULL_NON_DB_FILE_MISMATCH: '+path);const r=rows[0];
  // The pre-existing acceptance PG suite is intentionally discovered by the non-DB
  // config, but skips without TEST_DATABASE_URL. Retain and disclose it; no new waiver.
  const knownSkip=path==='tests/acceptance/v2-pr06-postgres.test.ts';
  if(!Array.isArray(r.assertionResults)||!r.assertionResults.length||r.assertionResults.some(c=>!['passed','skipped','pending'].includes(c.status))||(!knownSkip&&!r.assertionResults.some(c=>c.status==='passed')))throw Error('FULL_NON_DB_NO_PASS: '+path);
 }
}
/** Records travel as artifacts, never as an exec environment containing the
 * full test plan three times. GitHub results remain separate authoritative inputs. */
export function laneNeedsFromFiles(directory,id,environment){
 const resultKeys={prepare:'FULL_GATE_PREPARE_RESULT','non-db':'FULL_GATE_NON_DB_RESULT'};
 return Object.fromEntries(Object.entries(resultKeys).map(([lane,key])=>{
  const path=join(directory,`full-record-${lane}-${id.runId}-${id.attempt}`,'full-lane-record.json');
  if(!lstatSync(path).isFile()||lstatSync(path).size>4*1024*1024)throw Error('FULL_LANE_RECORD_SIZE: '+lane);
  return [lane,{result:environment[key],outputs:{record:readFileSync(path,'utf8'),...(lane==='prepare'?{bundle_hash:environment.FULL_GATE_BUNDLE_HASH}:{})}}];
 }));
}
export function aggregate(needs,id,inputs,catalog=checkCatalog('full')){
 const combined={};let buildHash,sourceContext,sourceFilesHash;
 for(const lane of ['prepare','non-db','postgres']){
  const n=needs[lane];if(n?.result!=='success')throw Error('FULL_LANE_NOT_SUCCESS: '+lane);
  const r=JSON.parse(n.outputs?.record||'null');if(!r||r.version!==1||r.lane!==lane||r.status!=='success')throw Error('FULL_LANE_RECORD_MISSING: '+lane);
  same(r.identity,id,'lane identity');same(r.inputs,inputs,'lane plans');
  if(lane==='prepare'){buildHash=n.outputs.bundle_hash;if(!/^[a-f0-9]{64}$/.test(buildHash??''))throw Error('FULL_BUILD_DIGEST_MISSING');sourceContext=r.build?.context;sourceFilesHash=r.build?.filesHash;}
  if(r.buildHash!==buildHash)throw Error('FULL_LANE_BUILD_MISMATCH');
  validateLaneBuild(r.build,{id,buildHash,sourceContext,sourceFilesHash});
  const expected=catalog.filter(([key])=>owner(key)===lane);
  same(Object.keys(r.steps).sort(),expected.map(([key])=>key).sort(),'step partition');
  for(const [key,,kind]of expected){const step=r.steps[key];if(scopeRequired(kind,inputs.scope)&&step?.outcome!=='success')throw Error('FULL_LANE_CHECK_INCOMPLETE: '+key);if(['failure','cancelled'].includes(step?.outcome))throw Error('FULL_LANE_CHECK_FAILED: '+key);combined[key]=step;}
  if(lane==='non-db'&&!/^[a-f0-9]{64}$/.test(r.evidenceHash??''))throw Error('FULL_NON_DB_EVIDENCE_MISSING');
  if(lane==='postgres'&&inputs.postgres.status==='required'&&(!/^[a-f0-9]{64}$/.test(r.evidenceHash??'')||r.cleanup!=='passed'))throw Error('FULL_PG_EVIDENCE_MISSING');
 }
 return combined;
}
async function hostedJobs(id){
 const jobs={};
 const api=process.env.GITHUB_API_URL;
 const token=process.env.PG_ACTIONS_READ_TOKEN;
 if(api!=='https://api.github.com'||!token||id.repository!==process.env.GITHUB_REPOSITORY)throw Error('FULL_PG_HOSTED_JOBS_CONTEXT_REQUIRED');
 const url=api+'/repos/'+id.repository+'/actions/runs/'+id.runId+'/attempts/'+id.attempt+'/jobs?per_page=100';
 // One reusable Full workflow cannot have more than 100 jobs. Fail closed rather
 // than accepting a partial job listing.
 const response=await fetch(url,{signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'}});
 if(!response.ok||response.headers.get('link')?.includes('rel="next"'))throw Error('FULL_PG_HOSTED_JOBS_REQUEST_FAILED: '+response.status);
 for(const j of (await response.json()).jobs){
  const match=j.name.match(/(?:^| \/ )Full Gate postgres \(pg-([1-4])\)$/);
  if(!match)continue;
  const shard='pg-'+match[1];
  if(jobs[shard]||!Number.isSafeInteger(j.id)||j.id<1||String(j.run_id)!==id.runId||String(j.run_attempt)!==id.attempt||j.head_sha!==id.head)throw Error('FULL_PG_HOSTED_JOB_IDENTITY: '+shard);
  jobs[shard]={id:String(j.id),runId:String(j.run_id),attempt:String(j.run_attempt),head:j.head_sha,conclusion:j.conclusion,status:j.status};
 }
 return jobs;
}
function freezePlatform(){
 execFileSync('docker',['pull','postgres:16-alpine'],{stdio:'inherit'});
 const image=execFileSync('docker',['image','inspect','--format','{{index .RepoDigests 0}}','postgres:16-alpine'],{encoding:'utf8'}).trim();
 const version=execFileSync('docker',['run','--rm',image,'postgres','--version'],{encoding:'utf8'}).match(/PostgreSQL\) (16\.\d+)/)?.[1];
 return {image,version};
}
function boundedJson(path,maxBytes=64*1024*1024){
 const stat=lstatSync(path);
 if(!stat.isFile()||stat.size>maxBytes)throw Error('FULL_PG_ARTIFACT_INVALID: '+path);
 return json(path);
}
function frozenOf(record,inputs){
 return verifyFrozenPostgres(record.pg,inputs.postgres);
}
export function verifyShardRecords(directory,id,inputs,needs,jobs,environment){
 if(environment.FULL_GATE_POSTGRES_RESULT!=='success')throw Error('FULL_LANE_NOT_SUCCESS: postgres');
 const pre=JSON.parse(needs.prepare.outputs.record);
 const frozen=frozenOf(pre,inputs), buildHash=needs.prepare.outputs.bundle_hash;
 const records=shardIds.map(shard=>{
  const dir=join(directory,`full-record-postgres-${shard}-${id.runId}-${id.attempt}`);
  const record=boundedJson(join(dir,'full-pg-shard.json'),4*1024*1024);
  same(record.version,1,'shard record version');
  same(record.shard,shard,'shard artifact name');
  record.reports=Object.fromEntries(Object.entries(record.reportHashes??{}).map(([config,hash])=>{
   if(!frozen.shards.find(s=>s.id===shard)?.suites.some(s=>s.config===config))throw Error('FULL_PG_REPORT_CONFIG: '+config);
   const path=join(dir,'pg-shard-reports',config+'.json');
   const report=boundedJson(path);
   same(digest(readFileSync(path)),hash,'native report content');
   return [config,report];
  }));
  return record;
 });
 const kinds=Object.fromEntries(checkCatalog('full').map(([k,,kind])=>[k,kind]));
 const results=provePostgresShards(frozen,{identity:id,buildHash,records,jobs,required:key=>scopeRequired(kinds[key],inputs.scope),validateBuild:proof=>validateLaneBuild(proof,{id,buildHash,sourceContext:pre.build.context,sourceFilesHash:pre.build.filesHash})});
 console.log('FULL_PG_SHARDS_VERIFIED: '+JSON.stringify({runId:id.runId,attempt:id.attempt,plan:frozen.hash,jobs:Object.fromEntries(shardIds.map(shard=>[shard,jobs[shard].id])),nativeCases:results.passed,status:frozen.status}));
 return {result:'success',outputs:{record:JSON.stringify({version:1,lane:'postgres',identity:id,inputs,status:'success',buildHash,steps:results.steps,build:results.build??pre.build,cleanup:frozen.owner?'passed':'not-applicable',evidenceHash:results.evidenceHash})}};
}
async function cli(){
 const command=process.argv[2],plan=currentPlan(),id=identity(plan),inputs=expectedInputs(plan),temp=process.env.RUNNER_TEMP;
 if(git('rev-parse','HEAD')!==plan.head)throw Error('FULL_LANE_CHECKOUT_MISMATCH');
 const file=join(temp,'full-inputs.json'),pgPlan=join(temp,'full-pg-plan.json'),shardId=process.env.FULL_GATE_PG_SHARD;
 const environment=process.env;
 const knownShard=()=>{if(!shardIds.includes(shardId))throw Error('FULL_PG_SHARD_ID_REQUIRED');return shardId;};
 if(command==='bundle'){
  const compatibility=join(temp,'main-release-compat.json');
  const pg=freezePostgres(inputs.postgres,inputs.postgres.plan.length?await collectPostgresCases(inputs.postgres.plan):[],inputs.postgres.plan.length?freezePlatform():null);
  const bundle={version:1,identity:id,inputs,pg,context:reuseContext(),builtAt:process.env.BUILD_TIME,files:collectBuild(),compatibility:existsSync(compatibility)?json(compatibility):null};
  bundle.shadow=await captureShadow(()=>createImpactShadow(id,inputs));
  writeFileSync(join(temp,'impact-shadow-plan.json'),JSON.stringify(bundle.shadow));
  console.log('IMPACT_SHADOW_PLAN: '+JSON.stringify({decision:bundle.shadow.decision,reason:bundle.shadow.reason,knownPlanGaps:bundle.shadow.knownPlanGaps,proposedExclusions:bundle.shadow.proposedExclusions?.length,selectionApproved:false}));
  validateBuildFiles(bundle.files);const raw=JSON.stringify(bundle);writeFileSync(file,raw);output('bundle_hash',digest(raw));
 }else if(command==='restore'){
  const raw=readFileSync(file),parsed=JSON.parse(raw),context=reuseContext();let mode=laneBuildMode(parsed.context,context),reason;
  // Validate the entire original bundle even when its outputs cannot be reused.
  const b=validateBundle(parsed,{id,inputs,context:parsed.context,hash:process.env.FULL_GATE_BUNDLE_HASH,raw});
  if(shardId){
   const shard=b.pg.shards.find(s=>s.id===knownShard());
   writeFileSync(pgPlan,JSON.stringify(b.pg));
   const active=shard.suites.length>0;
   for(const [key,value] of Object.entries({FULL_GATE_PG_PLAN:pgPlan,PG_SHARD_REQUIRED:String(active),PG_SINGLE_OWNER:String(active&&shardId===b.pg.owner),PG_FROZEN_IMAGE:b.pg.platform?.image??''}))appendFileSync(environment.GITHUB_ENV,`${key}=${value}\n`);
   if(!active){console.log('FULL_PG_SHARD_NOT_APPLICABLE: '+shardId);return;}
  }
  if(parsed.context.image[1]!==context.image[1])console.log('FULL_BUILD_IMAGE_REVISION_OBSERVED: '+JSON.stringify({source:parsed.context.image,current:context.image}));
  writeFileSync(join(temp,'impact-shadow-plan.json'),JSON.stringify(b.shadow??{mode:'shadow-only',status:'unverified',reason:'missing-shadow-manifest'}));
  const proofFile=join(temp,'full-lane-build.json');rmSync(proofFile,{force:true});
  // Never mix stale output with either a fresh build or restored output.
  const roots=new Set(b.files.map(f=>f.path.split('/').slice(0,3).join('/')));
  for(const group of ['apps','packages'])for(const name of existsSync(group)?readdirSync(group):[]){const dist=group+'/'+name+'/dist';if(existsSync(dist))roots.add(dist);}
  const clear=()=>{for(const path of roots){safePath(path+'/entry');if(git('ls-files','--',path))throw Error('FULL_BUILD_TRACKED_ROOT');rmSync(path,{recursive:true,force:true});}};
  clear();
  let files;
  try{
   for(const f of b.files){mkdirSync(dirname(f.path),{recursive:true});writeFileSync(f.path,Buffer.from(f.content,'base64'),{mode:f.mode});}
   files=collectBuild();validateBuildFiles(files);
   same(buildDigest(files),buildDigest(b.files),'restored output digest');
  }catch(error){
   mode='rebuilt';reason='restored-output-verification-failed';
   console.log('FULL_BUILD_REBUILD: '+JSON.stringify({reason,inputsHash:b.context.inputsHash,detail:error.code??error.message}));
   clear();
   execFileSync('npm',['run','build','--workspaces','--if-present'],{stdio:'inherit',env:{...process.env,BUILD_TIME:b.builtAt}});
   files=collectBuild();validateBuildFiles(files);
  }
  same(reuseContext(),context,'environment after build');
  const proof={version:1,identity:id,buildHash:process.env.FULL_GATE_BUNDLE_HASH,sourceContext:b.context,context,mode,filesHash:buildDigest(files),...(reason?{reason,inputsHash:b.context.inputsHash}:{})};
  validateLaneBuild(proof,{id,buildHash:proof.buildHash,sourceContext:b.context,sourceFilesHash:buildDigest(b.files),currentContext:context});
  writeFileSync(proofFile,JSON.stringify(proof));console.log('FULL_LANE_BUILD_VERIFIED: '+JSON.stringify(proof));
  if(b.compatibility)writeFileSync(join(temp,'main-release-compat.json'),JSON.stringify(b.compatibility));
  for(const [key,value]of Object.entries({...inputs.environment,BUILD_TIME:b.builtAt})){if(typeof value!=='string'||value.includes('\n')||value.includes('\r'))throw Error('FULL_ENV_VALUE_REJECTED');appendFileSync(process.env.GITHUB_ENV,`${key}=${value}\n`);}
 }else if(command==='record'){
  const lane=process.env.FULL_GATE_LANE,steps=JSON.parse(process.env.LANE_STEPS),status=process.env.LANE_STATUS;
  if(!['prepare','non-db','postgres'].includes(lane))throw Error('FULL_LANE_UNKNOWN');
  if(status==='success'&&git('status','--porcelain','--untracked-files=normal'))throw Error('FULL_LANE_WORKTREE_CHANGED');
  const record={version:1,lane,identity:id,inputs,status,buildHash:lane==='prepare'&&existsSync(file)?digest(readFileSync(file)):process.env.FULL_GATE_BUNDLE_HASH,steps:Object.fromEntries(checkCatalog('full').filter(([k])=>owner(k)===lane).map(([k])=>[k,steps[k]??{outcome:'not_run'}]))};
  if(lane==='non-db'){
   const observation=await captureShadow(()=>observeShadow(json(file).shadow,{identity:id,inputs,policy:loadShadowPolicy(),report:json(join(temp,'non-db-results.json')),testOutcome:steps.tests?.outcome}));
   writeFileSync(join(temp,'impact-shadow-observation.json'),JSON.stringify(observation));
   console.log('IMPACT_SHADOW_OBSERVATION: '+JSON.stringify({status:observation.status,reason:observation.reason,knownPlanGaps:observation.knownPlanGaps,selectionApproved:false}));
  }
  if(status==='success'){
   const raw=readFileSync(file),parsed=JSON.parse(raw),context=reuseContext(),filesHash=buildDigest(collectBuild());
   const b=validateBundle(parsed,{id,inputs,context:parsed.context,hash:record.buildHash,raw});
   record.build=lane==='prepare'?{version:1,identity:id,buildHash:record.buildHash,sourceContext:b.context,context,mode:'restored',filesHash}:json(join(temp,'full-lane-build.json'));
   validateLaneBuild(record.build,{id,buildHash:record.buildHash,sourceContext:b.context,sourceFilesHash:buildDigest(b.files),currentContext:context,filesHash});
  }
  if(status==='success'&&lane==='non-db'){const report=join(temp,'non-db-results.json');validateNonDatabase(json(report),inputs.nonDatabase);record.evidenceHash=digest(readFileSync(report));}
  if(status==='success'&&lane==='prepare')record.pg=frozenOf(json(file),inputs);
  if(status==='success'&&lane==='postgres'&&inputs.postgres.status==='required'){
   const path=join(temp,'postgres-execution.json'),r=json(path);for(const [k,v]of Object.entries({head:id.head,base:id.base,runId:id.runId,attempt:id.attempt}))same(r.context?.[k],v,'PG '+k);
   assertExecutionReceipt(r,r.context,inputs.postgres.plan);record.cleanup=r.cleanup;record.evidenceHash=digest(readFileSync(path));
  }
  writeFileSync(join(temp,'full-lane-record.json'),JSON.stringify(record));
  if(status!=='success')throw Error('FULL_LANE_FAILED: '+lane);
 }else if(command==='pg-job'){
  const shard=knownShard();
  let jobs;
  for(let retry=0;retry<4;retry++){
   jobs=await hostedJobs(id);
   if(jobs[shard]?.status==='in_progress')break;
   if(retry<3)await delay(2500);
  }
  if(jobs[shard]?.status!=='in_progress')throw Error('FULL_PG_HOSTED_JOB_NOT_RUNNING: '+shard);
  appendFileSync(environment.GITHUB_ENV,`FULL_PG_JOB_ID=${jobs[shard].id}\n`);
 }else if(command==='pg-platform'){
  const shard=selectedPostgres(environment,inputs.postgres);
  if(!shard?.suites.length)throw Error('FULL_PG_ACTIVE_SHARD_REQUIRED');
  writeFileSync(join(temp,'full-pg-platform.json'),JSON.stringify(postgresToolchain(shard)));
 }else if(command==='pg-record'){
  const shard=selectedPostgres(environment,inputs.postgres),frozen=verifyFrozenPostgres(json(pgPlan),inputs.postgres),steps=JSON.parse(environment.LANE_STEPS);
  if(!shard||!/^\d+$/.test(environment.FULL_PG_JOB_ID??''))throw Error('FULL_PG_JOB_REQUIRED');
  const successful=environment.LANE_STATUS==='success',active=!!shard.suites.length;
  const record={version:1,identity:id,shard:shard.id,jobId:environment.FULL_PG_JOB_ID,buildHash:environment.FULL_GATE_BUNDLE_HASH,planHash:shard.hash,suites:shard.suites,
   status:successful?(active?'passed':'not-applicable'):'failed',steps:Object.fromEntries([...pgSteps,...pgOnce].map(key=>[key,steps[key]?.outcome??'not_run'])),execution:null,build:null,cleanup:active?'unverified':'not-applicable',reportHashes:{}};
  const recordPath=join(temp,'full-pg-shard.json');
  try{
   if(successful&&active){
    const executionFile=join(temp,'postgres-execution.json'),r=boundedJson(executionFile);
    const {head,base,runId,attempt}=id;
    for(const [k,v] of Object.entries({head,base,runId,attempt,node:process.versions.node,nodeEnv:'test',databaseUrlCleared:true,executionId:runId+'/'+attempt+'/'+shard.id}))same(r.context?.[k],v,'owned shard execution '+k);
    const b=validateBundle(json(file),{id,inputs,context:json(file).context,hash:record.buildHash,raw:readFileSync(file)});
    if(git('status','--porcelain','--untracked-files=normal'))throw Error('FULL_LANE_WORKTREE_CHANGED');
    record.build=json(join(temp,'full-lane-build.json'));
    validateLaneBuild(record.build,{id,buildHash:record.buildHash,sourceContext:b.context,sourceFilesHash:buildDigest(b.files),currentContext:reuseContext(),filesHash:buildDigest(collectBuild())});
    assertExecutionReceipt(r,r.context,shard.suites);
    record.execution={id:r.context.executionId,workerExited:r.cleanup==='passed',logicalIdentities:r.context.identities,receiptHash:digest(readFileSync(executionFile))};
    record.platform=json(join(temp,'full-pg-platform.json'));
    same(steps.db_stop?.outcome,'success','strict container stop');
    record.cleanup={resources:r.cleanup,container:'absent'};
    const reports={};
    for(const config of new Set(shard.suites.map(s=>s.config))){
     const path=join(temp,'pg-shard-reports',config+'.json');
     reports[config]=boundedJson(path);record.reportHashes[config]=digest(readFileSync(path));
    }
    verifyNativeReports(shard,frozen.registry,reports);
   }
  }catch(error){record.status='failed';throw error;}
  finally{writeFileSync(recordPath,JSON.stringify(record));}
  if(!successful)throw Error('FULL_PG_SHARD_FAILED: '+shard.id);
 }else if(command==='aggregate'){
  const directory=environment.FULL_GATE_RECORD_DIRECTORY;
  const needs=laneNeedsFromFiles(directory,id,environment);
  try{
   needs.postgres=verifyShardRecords(directory,id,inputs,needs,await hostedJobs(id),environment);
   const steps=aggregate(needs,id,inputs);output('steps',steps);output('scope',inputs.scope);
  }
  catch(error){
   if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    ['## Full Gate 未通过','',error.message,'',...['prepare','non-db','postgres'].map(lane=>`- ${lane}: ${needs[lane]?.result??'missing'}`),'','失败、取消、缺少产物或清理未证均不签最终回执。',''].join('\n'));
   throw error;
  }
 }else throw Error('Expected bundle, restore, record or aggregate');
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href)await cli();
