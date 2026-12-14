import {readFileSync,writeFileSync,mkdtempSync,rmSync,mkdirSync,existsSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {describe,it,expect} from 'vitest';
describe('official staged capacity and fixed storage metadata',()=>{
 it('runs real Python estimator boundaries without privileged services',()=>{
  const result=spawnSync('python3',['-B','tests/integration/acceptance-capacity.test.py'],{encoding:'utf8',timeout:20000});
  expect(result.status,result.stdout+'\n'+result.stderr).toBe(0);expect(result.stderr).toContain('Ran 29 tests');expect(result.stderr).toContain('OK');
 });
 it.each(['build','backup','stop'])('rechecks the real %s estimator after download/archive and refuses before service stop',phase=>{
  const directory=mkdtempSync(join(tmpdir(),'acceptance-capacity-flow-'));
  try{
   const probe=join(directory,'probe.py'),storage=join(directory,'storage.json');
   const plan=join(directory,'migration.json');
   writeFileSync(plan,JSON.stringify({identity:{database:'dx_rework_acceptance',port:null,oid:null,serverVersion:null},pending:[]}));
   writeFileSync(storage,JSON.stringify({database:'dx_rework_acceptance',databaseBytes:100,maxWalBytes:200,dataPaths:['/TEST/data'],tempPaths:['/TEST/temp'],walPath:'/TEST/wal',logPath:'/TEST/logs'}));
   writeFileSync(probe,`import importlib.util, os, sys\nspec = importlib.util.spec_from_file_location('capacity', os.environ['TEST_CAPACITY_SOURCE'])\ncapacity = importlib.util.module_from_spec(spec)\nspec.loader.exec_module(capacity)\ncapacity.tree_bytes = lambda *args: 0\ncapacity.git_bytes = lambda *args: 0\nphase = sys.argv[1]\nargs=['--migration-plan',os.environ['TEST_PLAN']] if phase in ('backup','stop') else []\ndef probe(path):\n    return {'device':'TEST-volume', 'probe':path, 'available':0 if phase == os.environ['TEST_FAIL_PHASE'] else 100 * capacity.GIB, 'total':200 * capacity.GIB}\nsys.exit(capacity.main([phase, '/TEST/missing-source', '/TEST/missing-tool', 'a' * 40, '--storage', os.environ['TEST_STORAGE']] + args, probe))\n`);
   // Original controller dispatch, CLI/planner and update flow; only the final
   // privileged runtime effect and the measured filesystem metrics are TEST adapters.
   const source=readFileSync('scripts/dx-acceptance.sh','utf8'),start=source.indexOf('\nworker() {'),end=source.indexOf('\nmaintenance() {',start);
   expect(start).toBeGreaterThan(0);expect(end).toBeGreaterThan(start);
   const result=spawnSync('bash',['-c',`set -euo pipefail
capacity_check() { python3 -B "$TEST_PROBE" "$1"; }
runuser() { printf 'EFFECT:%s\\n' "\${@: -2:1}"; }
sha=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
python3() {
  if [[ "\${2:-}" == prepare-worker ]]; then printf 'EFFECT:prepare\\n'; else command python3 "$@"; fi
}
snapshot=/TEST/snapshot
root=/TEST/fixture-root
tool_root=/TEST/tool
${source.slice(start,end)}
maintenance() { printf 'MAINTENANCE:%s\\n' "$1"; }
source scripts/deploy/acceptance-update-flow.sh
capacity_check download
capacity_check archive
acceptance_update_flow
`],{encoding:'utf8',timeout:20000,env:{...process.env,TEST_PROBE:probe,TEST_STORAGE:storage,TEST_PLAN:plan,TEST_FAIL_PHASE:phase,TEST_CAPACITY_SOURCE:resolve('scripts/deploy/acceptance-capacity.py')}});
   expect(result.status,result.stderr).toBe(1);
   const rows=result.stdout.split('\n').filter(line=>line.startsWith('{')).map(line=>JSON.parse(line));
   expect(rows.slice(0,2).map(row=>[row.phase,row.status])).toEqual([['download','capacity_sufficient'],['archive','capacity_sufficient']]);
   expect(rows.at(-1)).toMatchObject({phase,status:'capacity_insufficient'});
   expect(result.stdout).not.toContain('EFFECT:stop');expect(result.stdout).not.toContain('MAINTENANCE:apply');expect(result.stdout).not.toContain('EFFECT:activate');
   if(phase==='build')expect(result.stdout).not.toContain('EFFECT:prepare');
   if(phase==='backup')expect(result.stdout).not.toContain('EFFECT:backup');
  }finally{rmSync(directory,{recursive:true,force:true});}
 });
 it('cleans only this immutable install staging on copy failure and preserves rollback files',()=>{
  const directory=mkdtempSync(join(tmpdir(),'capacity-install-failure-'));
  try{
   const source=readFileSync('scripts/deploy/install-release.sh','utf8');
   const start=source.indexOf('install_tmp='),end=source.indexOf('\ninstall_one "$source_dir/api"');
   expect(start).toBeGreaterThan(0);expect(end).toBeGreaterThan(start);
   const previous=join(directory,'old');mkdirSync(previous);writeFileSync(join(previous,'keep'),'rollback');
   const result=spawnSync('bash',['-c',`set -euo pipefail
 die() { echo "$*" >&2; exit 1; }
 cp() { touch "$TEST_ROOT/new.tmp.$$/partial"; return 42; }
 ${source.slice(start,end)}
 install_one "$TEST_ROOT/source" "$TEST_ROOT/new"
 `],{encoding:'utf8',env:{...process.env,TEST_ROOT:directory}});
   expect(result.status).toBe(42);
   expect(existsSync(join(directory,'new'))).toBe(false);
   expect(readdirSync(directory)).toEqual(['old']);
   expect(readFileSync(join(previous,'keep'),'utf8')).toBe('rollback');
  }finally{rmSync(directory,{recursive:true,force:true});}
 });

 it('stops online candidate allocation before dependency copy on a low shared cache volume',()=>{
  const directory=mkdtempSync(join(tmpdir(),'candidate-headroom-'));
  try{
   const script=readFileSync('scripts/deploy/prepare-online-candidate.sh','utf8');
   const start=script.indexOf('if [[ ! -d "$bundle" ]]; then'),end=script.indexOf('assert_release "$bundle/api"');
   expect(start).toBeGreaterThan(0);expect(end).toBeGreaterThan(start);
   writeFileSync(join(directory,'package-lock.json'),'{}');
   writeFileSync(join(directory,'probe.py'),`
import os,runpy,sys
from types import SimpleNamespace
os.statvfs=lambda path: SimpleNamespace(f_frsize=1,f_blocks=10**11,f_bavail=1000)
sys.argv=sys.argv[1:]
runpy.run_path(sys.argv[0],run_name='__main__')
`);
   const result=spawnSync('bash',['-euo','pipefail','-c',`
    out=$1; DX_ROOT=$1; kernel=$2; sha=$3; bundle="$1/candidates/$sha"; budget="$kernel/scripts/deploy/release-capacity.py"
    npm(){ echo "$out/cache"; }
    python3(){ command python3 -B "$out/probe.py" "$@"; }
    bash(){ touch "$out/allocated"; exit 91; }
   `+script.slice(start,end),'fixture',directory,process.cwd(),'a'.repeat(40)],{encoding:'utf8'});
   expect(existsSync(join(directory,'allocated'))).toBe(false);
   expect(result.status,result.stderr).toBe(1);
   const report=JSON.parse(result.stdout);
   expect(report).toMatchObject({status:'capacity_insufficient',phase:'candidate'});
   expect(report.filesystems).toHaveLength(1);
   const fs=report.filesystems[0];
   expect(fs.components.filter((x:{name:string})=>x.name==='filesystem operating headroom')).toHaveLength(1);
   expect(fs.requiredAdditionalBytes).toBe(Math.max(fs.stageAdditionalBytes.build,fs.stageAdditionalBytes.install));
   expect(fs.stageAdditionalBytes.install).toBeGreaterThan(fs.stageAdditionalBytes.build);
  }finally{rmSync(directory,{recursive:true,force:true});}
 });
 it('charges the candidate bundle and dereferenced workspace files to the actual package mount',()=>{
  const result=spawnSync('python3',['-B','-c',`
import runpy,tempfile
from pathlib import Path
m=runpy.run_path('scripts/deploy/release-capacity.py')
with tempfile.TemporaryDirectory() as d:
 root=Path(d); deps=root/'node_modules'; deps.mkdir()
 (root/'package-lock.json').write_text('{}')
 (root/'workspace').mkdir()
 (root/'workspace/file').write_bytes(b'X'*8192)
 (deps/'linked').symlink_to(root/'workspace')
 def probe(path):
  device='bundle' if path.startswith('/out/') else 'source'
  return dict(device=device,probe=path,available=512*1024**2+8192 if device=='bundle' else 10**11,total=1024**3 if device=='bundle' else 10**11)
 for phase in ('candidate','compile','package'):
  items=m['allocations'](phase,root,root,'a'*40,'/cache','/temp','/out/hotfix/bundle')
  rows=m['capacity'].plan(items,probe)
  bydev={r['device']:r for r in rows}
  assert bydev['bundle']['shortfallBytes']>0
  if phase=='package':
   assert len(rows)==1
   assert items[0]['bytesPerFilesystem']>=16384
  else: assert bydev['source']['shortfallBytes']==0
`],{encoding:'utf8'});
  expect(result.status,result.stderr).toBe(0);
 });

});
