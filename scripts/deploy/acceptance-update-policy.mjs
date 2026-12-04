import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {assertAppliedMigrationHistory,assertMigrationSequence} from '../migration-history-policy.mjs';

export function checkHistory(history,manifest,environment) {
  if(!['production','acceptance'].includes(environment))throw Error('Unknown database environment');
  if(!history || !Array.isArray(history.migrations) || !history.migrations.length) throw Error('Database history is empty or invalid');
  if(environment==='acceptance' ? history.database!=='dx_rework_acceptance' : !history.database || history.database==='dx_rework_acceptance') throw Error('Database environment mismatch');
  assertMigrationSequence(manifest.migrations);
  assertAppliedMigrationHistory(history.migrations,manifest.migrations);
  const applied=new Set(history.migrations.map(row=>row.version));
  return {environment,database:history.database,status:'compatible',applied:applied.size,
    pending:manifest.migrations.filter(row=>!applied.has(row.version)).map(row=>row.version)};
}

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const hex=/^[0-9a-f]{64}$/;
const identityKeys=['database','oid','port','serverVersion'];
function pendingHistory(history,manifest) {
  const checked=checkHistory(history,manifest,'acceptance');
  const wanted=new Set(checked.pending);
  return {
    historySha256:sha(JSON.stringify(history.migrations.map(({version,checksum})=>[version,checksum]))),
    rows:manifest.migrations.filter(row=>wanted.has(row.version)),
  };
}

export async function capacityPlan(history,manifest,source,inventory) {
  const {migrationExecutionSql}=await import('./migration-execution-compatibility.mjs');
  const {historySha256,rows}=pendingHistory(history,manifest);
  const identity=Object.fromEntries(identityKeys.map(key=>[key,history[key]]));
  if(!Number.isSafeInteger(identity.serverVersion)||identity.serverVersion<130000||
     !Number.isSafeInteger(identity.oid)||identity.oid<1||
     !Number.isSafeInteger(identity.port)||identity.port<1||identity.port>65535)throw Error('Invalid migration capacity identity');
  const pending=rows.map(({version,checksum})=>{
    if(!/^[0-9]{4}_[a-z0-9_]+$/.test(version)||!hex.test(checksum))throw Error('Invalid pending migration identity');
    const bytes=readFileSync(resolve(source,'apps/api/migrations',version+'.sql'));
    if(sha(bytes)!==checksum)throw Error('Git SQL/manifest checksum drift: '+version);
    const reviewed=Object.hasOwn(inventory,version)?inventory[version]:null;
    if(reviewed&&reviewed.checksum!==checksum)throw Error('Reviewed migration capacity checksum drift: '+version);
    const executionChecksum=sha(migrationExecutionSql({version,checksum,sql:bytes.toString('utf8')},identity.serverVersion));
    const observed=history.scanRelation;
    const bound=reviewed?.serverVersion===identity.serverVersion&&reviewed.executionChecksum===executionChecksum;
    const scan=bound&&reviewed.mode==='catalog-scan'&&
      observed?.relation===reviewed.relation&&observed.kind==='r'&&!observed.hasChildren&&
      Number.isSafeInteger(observed.bytes)&&observed.bytes>=0&&Array.isArray(observed.paths)&&observed.paths.length>0;
    const mode=scan?'catalog-scan':bound&&reviewed.mode==='catalog-only'?'catalog-only':'conservative';
    return {version,checksum,executionChecksum,mode,
      ...(scan?{paths:observed.paths,scanBytes:observed.bytes}:{})};
  });
  return {identity,historySha256,pending};
}

const pendingKeys=rows=>rows.map(({version,checksum})=>[version,checksum]);
export function assertBudgetedHistory(history,manifest,plan) {
  const {historySha256,rows}=pendingHistory(history,manifest);
  if(plan?.identity?.database!==history.database||plan.historySha256!==historySha256||
     JSON.stringify(pendingKeys(plan.pending))!==JSON.stringify(pendingKeys(rows)))throw Error('Migration history changed since the stop capacity check');
}

export function assertSameCapacityBasis(before,after) {
  const identity=x=>({identity:x.identity,historySha256:x.historySha256,
    pending:x.pending.map(({version,checksum,executionChecksum,mode})=>[version,checksum,executionChecksum,mode])});
  if(JSON.stringify(identity(before))!==JSON.stringify(identity(after)))throw Error('Migration budget changed during backup; Acceptance update has not stopped the service');
}

export function assertVersion(actual,expected) {
  if(actual.gitSha!==expected.gitSha || actual.schemaVersion!==expected.schemaVersion) throw Error('Running version does not match the candidate');
}

export function currentCandidateAction(activeSha,candidateSha,schemaCurrent,status) {
  if(activeSha!==candidateSha||!schemaCurrent)return 'update';
  if(status==='stopped')return 'activate';
  if(status==='online')return 'verify';
  throw Error('Candidate runtime is neither online nor explicitly stopped');
}

export function mayRecoverOldRuntime(status,before,after) {
  if(status!=='online'||!Array.isArray(before?.migrations)||!before.migrations.length||!Array.isArray(after?.migrations))return false;
  return JSON.stringify(before.migrations)===JSON.stringify(after.migrations);
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if(process.argv[2]==='next-action') {
    const [active,candidate,current,status]=process.argv.slice(3);
    process.stdout.write(currentCandidateAction(active,candidate,current==='true',status));
    process.exit(0);
  }
  if(process.argv[2]==='recover') {
    const [status,before,after]=process.argv.slice(3);
    if(!mayRecoverOldRuntime(status,JSON.parse(readFileSync(before,'utf8')),JSON.parse(readFileSync(after,'utf8'))))throw Error('No safe automatic old-runtime recovery');
    process.exit(0);
  }
  const read=path=>JSON.parse(readFileSync(path,'utf8'));
  if(process.argv[2]==='capacity-plan'){
    const [history,source]=process.argv.slice(3);
    process.stdout.write(JSON.stringify(await capacityPlan(read(history),
      read(resolve(source,'apps/api/src/platform/migration-manifest.json')),source,
      read(new URL('./acceptance-migration-capacity.json',import.meta.url))))+'\n');
    process.exit(0);
  }
  if(process.argv[2]==='same-capacity-basis'){
    assertSameCapacityBasis(read(process.argv[3]),read(process.argv[4]));
    process.exit(0);
  }
  const [history,manifest,environment]=process.argv.slice(2);
  const actual=read(history),target=read(manifest);
  const result=checkHistory(actual,target,environment);
  if(process.argv[5]==='budget')assertBudgetedHistory(actual,target,read(process.argv[7]));
  if(process.argv[5]==='current'&&result.pending.length)throw Error('Database is not current after maintenance');
  process.stdout.write(process.argv[6]==='--psql-signal' ? 'DX_ACCEPTANCE_HISTORY_VALID' : JSON.stringify(result)+'\n');
}
