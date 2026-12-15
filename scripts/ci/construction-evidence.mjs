import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync,lstatSync,readFileSync,readlinkSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {classifyFullGatePaths} from './full-gate-risk-map.mjs';

const sha=v=>createHash('sha256').update(v).digest('hex');
const git=(cwd,...args)=>execFileSync('git',['-C',cwd,...args],{encoding:'utf8'}).trim();
const lines=s=>s.split('\n').filter(Boolean);
const sourcePath=p=>!p.startsWith('docs/')&&!/^(?:README(?:\.[^/]*)?|LICENSE|CHANGELOG(?:\.[^/]*)?)$/.test(p);
export function sourceFingerprint(cwd='.'){
 const files=[...new Set(lines(git(cwd,'ls-files','--cached','--others','--exclude-standard')))].filter(sourcePath).sort();
 return sha(JSON.stringify(files.map(p=>{const f=cwd+'/'+p;if(!existsSync(f))return[p,'deleted'];const s=lstatSync(f);return[p,sha(s.isSymbolicLink()?readlinkSync(f):readFileSync(f))];})));
}
export function inputFingerprint(cwd,paths){
 if(!Array.isArray(paths)||!paths.length)throw Error('EVIDENCE_INPUT_SCOPE_REQUIRED');
 for(const p of paths)if(typeof p!=='string'||!p||p.startsWith('/')||p.includes('..')||p.includes('\\')||p==='node_modules'||p.startsWith('node_modules/')||!existsSync(cwd+'/'+p))throw Error('EVIDENCE_INPUT_SCOPE_REJECTED');
 const files=[...new Set(lines(git(cwd,'ls-files','--cached','--others','--exclude-standard')))].filter(p=>paths.some(scope=>p===scope||p.startsWith(scope+'/'))).sort();
 if(!files.length)throw Error('EVIDENCE_INPUT_SCOPE_EMPTY');
 return sha(JSON.stringify(files.map(p=>{const f=cwd+'/'+p;if(!existsSync(f))return[p,'deleted'];const s=lstatSync(f);return[p,sha(s.isSymbolicLink()?readlinkSync(f):readFileSync(f))];})));
}
export function assertCandidateIndex(cwd='.'){
 const unstaged=lines(git(cwd,'diff','--name-only'));
 const untracked=lines(git(cwd,'ls-files','--others','--exclude-standard'));
 if(unstaged.length||untracked.length)throw Error('EVIDENCE_CANDIDATE_NOT_STAGED: '+[...unstaged,...untracked].join(','));
}
function requireText(v,label){if(typeof v!=='string'||v.trim().length<8||/^(?:已检查|checked|ok|正常|通过)$/i.test(v.trim()))throw Error('EVIDENCE_DETAIL_REQUIRED: '+label);}
function fileRef(cwd,value,base,allowDeleted=false){
 if(typeof value!=='string'||value.includes('..')||value.startsWith('/')||value.includes('\\'))throw Error('EVIDENCE_FILE_REFERENCE_REQUIRED');
 const [p,symbol]=value.split('#');let content;
 if(existsSync(cwd+'/'+p))content=readFileSync(cwd+'/'+p,'utf8');
 else if(allowDeleted)try{content=git(cwd,'show',base+':'+p);}catch{throw Error('EVIDENCE_FILE_MISSING: '+p);}
 else throw Error('EVIDENCE_FILE_MISSING: '+p);
 if(symbol&&!content.includes(symbol))throw Error('EVIDENCE_SYMBOL_MISSING: '+value);
 return p;
}
const scopeActions=new Set(['added','modified','deleted']);
const scopeKinds=new Set(['migration','core-write','out-of-scope','read-only']);
const validScopePath=p=>typeof p==='string'&&p.length<=500&&!p.startsWith('/')&&!p.includes('\\')&&!p.includes('#')&&[...p].every(c=>c.codePointAt(0)>=32)&&p.split('/').every(part=>part&&part!=='.'&&part!=='..');
const migrationPath=p=>/^apps\/api\/migrations\//.test(p)||p==='apps/api/src/platform/migration-manifest.json';

/** Path hints only: runtime Review and the coordinator decide actual write semantics. */
export function authorizationHint(path){
 if(migrationPath(path))return 'migration';
 if(/^apps\/web\/src\/(?:receiving-board-(?:edit-session|request)|[^/]*(?:inventory|stock|payroll|payable|approval|permission)-(?:write|commands?|mutation|edit))\.tsx?$/.test(path))
  return 'core-write-candidate';
 if(!/^apps\/api\/src\//.test(path))return null;
 const domains=classifyFullGatePaths([path]).domains;
 return domains.some(d=>['access','wages','receiving','suppliers','sourcing-owner-readiness','sourcing-po-style-writer'].includes(d))
  || /(?:inventory|stock|quantity|amount|payable|payroll|settlement|approval|authorization|permission|status-transition|state-transition|task-completion)/i.test(path)
  ? 'core-write-candidate':null;
}
export function validateAuthorizationScope(record,changes){
 const items=record.authorizationScope;
 if(items!==undefined&&(!Array.isArray(items)||!items.length||items.length>300))throw Error('AUTHORIZATION_SCOPE_INVALID');
 const actual=new Map(changes?.map(c=>[c.path,c.action]));
 const declared=new Map();
 const writes=new Set((record.rules??[]).flatMap(r=>Array.isArray(r.writes)?r.writes:[]));
 for(const item of items??[]){
  const {path,action,kind,symbols,behavior}=item??{};
  if(!validScopePath(path)||!scopeActions.has(action)||!scopeKinds.has(kind)||declared.has(path))throw Error('AUTHORIZATION_SCOPE_ITEM_INVALID: '+String(path));
  if(changes&&actual.get(path)!==action)throw Error('AUTHORIZATION_SCOPE_DIFF_DRIFT: '+path+' '+action);
  if((migrationPath(path)!==(kind==='migration'))||kind==='read-only'&&authorizationHint(path)!=='core-write-candidate')throw Error('AUTHORIZATION_SCOPE_KIND_MISMATCH: '+path);
  if(!Array.isArray(symbols)||symbols.length>32||new Set(symbols).size!==symbols.length
    ||symbols.some(s=>typeof s!=='string'||!s.trim()||s.length>150||s.includes('#'))
    ||kind==='core-write'&&!symbols.length)throw Error('AUTHORIZATION_SCOPE_WRITE_SYMBOL_REQUIRED: '+path);
  requireText(behavior,'authorization behavior '+path);
  if(symbols.length?symbols.some(s=>!writes.has(path+'#'+s)):![...writes].some(s=>typeof s==='string'&&s.split('#')[0]===path))throw Error('AUTHORIZATION_SCOPE_NOT_LINKED_TO_IMPACT: '+path);
  declared.set(path,item);
 }
 const missing=(changes??[]).filter(c=>authorizationHint(c.path)&&!declared.has(c.path));
 if(missing.length)throw Error('AUTHORIZATION_SCOPE_MISSING: '+missing.map(c=>c.action+' '+c.path+' ('+authorizationHint(c.path)+')').join(', '));
 return [...declared.values()].sort((a,b)=>a.path.localeCompare(b.path));
}

export function assertFrozenConstructionCoverage(record,changes){
 const writes=new Set(record.rules.flatMap(r=>Array.isArray(r.writes)?r.writes.filter(x=>typeof x==='string').map(x=>x.split('#')[0]):[]));
 const missing=changes.filter(c=>sourcePath(c.path)&&!writes.has(c.path));
 if(missing.length)throw Error('EVIDENCE_FROZEN_DIFF_UNCOVERED: '+missing.map(c=>c.action+' '+c.path).join(', '));
}
export function validateEvidence(record,{cwd='.',base,head=git(cwd,'rev-parse','HEAD')}={}){
 if(!/^[0-9a-f]{40}$/.test(base??'')||record.version!==1||record.base!==base)throw Error('EVIDENCE_BASE_MISMATCH');
 if(record.sourceFingerprint!==sourceFingerprint(cwd))throw Error('EVIDENCE_SOURCE_CHANGED');
 if(!Array.isArray(record.rules)||!record.rules.length||!Array.isArray(record.checks)||!record.checks.length)throw Error('EVIDENCE_EMPTY');
 const changed=[...new Set([...lines(git(cwd,'diff','--name-only',base)),...lines(git(cwd,'ls-files','--others','--exclude-standard'))])].filter(sourcePath);
 const risk=classifyFullGatePaths(changed).highRisk?'full':'quick';
 if(record.risk!==undefined&&record.risk!==risk)throw Error('EVIDENCE_RISK_MISMATCH');
 const alternativeEligible=risk==='quick'&&changed.every(p=>p==='AGENTS.md'||/\.(?:md|css|png|jpe?g|webp|gif|svg|woff2?|ttf|txt)$/.test(p));
 const checks=new Map();
 for(const c of record.checks){
  if(!/^[a-z0-9_-]{2,80}$/.test(c.id??''))throw Error('EVIDENCE_CHECK_ID_REQUIRED');
  requireText(c.command,'command');if(checks.has(c.id))throw Error('EVIDENCE_DUPLICATE_CHECK');
  if(c.status==='not-applicable'){requireText(c.reason,'not-applicable reason');}
  else{
   if(c.status!=='passed'||c.exitCode!==0)throw Error('EVIDENCE_CHECK_INCOMPLETE: '+c.id);
   if(c.kind==='command'){
    if(['passed','failed','skipped'].some(k=>c[k]!==undefined))throw Error('EVIDENCE_COMMAND_MUST_NOT_INVENT_TEST_COUNTS');
   }else if(c.kind!==undefined&&c.kind!=='tests'||!Number.isInteger(c.passed)||c.passed<1||c.failed!==0||!Number.isInteger(c.skipped)||c.skipped<0)throw Error('EVIDENCE_CHECK_INCOMPLETE: '+c.id);
   if(!/^[0-9a-f]{64}$/.test(c.logSha256??'')||!Number.isFinite(Date.parse(c.startedAt))||!Number.isFinite(Date.parse(c.endedAt))||Date.parse(c.endedAt)<Date.parse(c.startedAt))throw Error('EVIDENCE_RESULT_PROVENANCE_REQUIRED');
   if(c.inputPaths!==undefined){if(!/^[0-9a-f]{64}$/.test(c.sourceFingerprint??'')||c.inputFingerprint!==inputFingerprint(cwd,c.inputPaths))throw Error('EVIDENCE_CHECK_INPUT_CHANGED');}
   else if(c.sourceFingerprint!==record.sourceFingerprint)throw Error('EVIDENCE_CHECK_SOURCE_CHANGED');
   if(!/^[0-9a-f]{40}$/.test(c.testedHead??''))throw Error('EVIDENCE_TESTED_HEAD_REQUIRED');
   if(c.testedHead!==head)try{git(cwd,'merge-base','--is-ancestor',c.testedHead,head);}catch{throw Error('EVIDENCE_TESTED_HEAD_NOT_ANCESTOR');}
   requireText(c.context,'runtime context');
  }
  checks.set(c.id,c);
 }
 if(!record.checks.some(c=>c.status==='passed'&&c.kind!=='command')){
  const alt=record.alternativeVerification;
  if(!alternativeEligible||typeof record.automaticTestsNotApplicable!=='string'||record.automaticTestsNotApplicable.trim().length<20||!alt||typeof alt.reason!=='string'||alt.reason.trim().length<20||!Array.isArray(alt.checks)||!alt.checks.length||alt.checks.some(id=>checks.get(id)?.kind!=='command'||checks.get(id)?.status!=='passed'))throw Error('EVIDENCE_NO_EXECUTED_CHECK');
 }
 const covered=new Set();
 for(const r of record.rules){
  for(const key of ['rule','source','initialization','dateAndPermission','expectation'])requireText(r[key],key);
  for(const key of ['writes','reads']){if(!Array.isArray(r[key])||!r[key].length)throw Error('EVIDENCE_CONSUMERS_REQUIRED: '+key);for(const ref of r[key]){const p=fileRef(cwd,ref,base,key==='writes');if(key==='writes')covered.add(p);}}
  if(!Array.isArray(r.oldTests))throw Error('EVIDENCE_CONSUMERS_REQUIRED: oldTests');
  if(r.oldTests.length){for(const ref of r.oldTests)fileRef(cwd,ref,base);}
  else{
   if(typeof r.noExistingTestsReason!=='string'||r.noExistingTestsReason.trim().length<20)throw Error('EVIDENCE_NO_OLD_TEST_REASON_REQUIRED');
   if(!alternativeEligible&&(!Array.isArray(r.newTests)||!r.newTests.length))throw Error('EVIDENCE_NEW_TESTS_REQUIRED');
   for(const ref of r.newTests??[])fileRef(cwd,ref,base);
  }
  if(!Array.isArray(r.checks)||!r.checks.length||r.checks.some(id=>!checks.has(id)))throw Error('EVIDENCE_RULE_CHECK_REQUIRED');
  for(const ref of r.writes){const p=ref.split('#')[0];if(!r.checks.some(id=>{const c=checks.get(id);return c.status==='passed'&&(!c.inputPaths||c.inputPaths.some(scope=>p===scope||p.startsWith(scope+'/')));}))throw Error('EVIDENCE_WRITE_WITHOUT_CURRENT_CHECK_SCOPE: '+p);}
 }

 // Validate the optional index here. The operator validates its completeness
 // against the complete immutable remote trees before request and merge.
 if(record.authorizationScope!==undefined){
  const delta=git(cwd,'diff','--no-renames','--name-status',base).split('\n').filter(Boolean).map(row=>{
   const [status,path]=row.split('\t');return {path,action:({A:'added',M:'modified',D:'deleted',T:'modified'})[status]};
  });
  validateAuthorizationScope(record,delta);
 }
 const missing=changed.filter(p=>!covered.has(p));if(missing.length)throw Error('EVIDENCE_CHANGED_FILE_UNCOVERED: '+missing.join(','));
 return {rules:record.rules.length,checks:checks.size,risk,sourceFingerprint:record.sourceFingerprint,base,head,boundary:'Structural and source checks, not proof that every semantic consumer was discovered.'};
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
 const [mode,path,base]=process.argv.slice(2);
 if(mode==='fingerprint')console.log(sourceFingerprint());
 else if(mode==='verify')console.log(JSON.stringify(validateEvidence(JSON.parse(readFileSync(path,'utf8')),{base:base??process.env.BASE_SHA})));
 else if(mode==='verify-change'){
  assertCandidateIndex();
  const actualBase=path??process.env.BASE_SHA;if(!/^[0-9a-f]{40}$/.test(actualBase??''))throw Error('EVIDENCE_BASE_REQUIRED');
  const {checkScope}=await import('./scope-guard.mjs');
  await checkScope(actualBase);
  const changed=lines(git('.','diff','--name-only',actualBase)).filter(sourcePath);
  if(changed.length)console.log(JSON.stringify(validateEvidence(JSON.parse(readFileSync('docs/engineering/construction-evidence.json','utf8')),{base:actualBase})));
  else console.log('CONSTRUCTION_EVIDENCE_NOT_APPLICABLE: documentation-only diff');
 }
 else throw Error('Expected fingerprint, verify <record> <base>, or verify-change <base>');
}
