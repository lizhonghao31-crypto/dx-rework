import { releaseManifest, releaseRoot } from '../helpers/release-history.mjs';
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,symlinkSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {describe,it,expect} from 'vitest';
import {checkHistory,assertVersion,capacityPlan,assertBudgetedHistory,assertSameCapacityBasis} from '../../scripts/deploy/acceptance-update-policy.mjs';

const manifest=JSON.parse(readFileSync(releaseManifest,'utf8'));
const main=JSON.parse(readFileSync('tests/fixtures/migration-histories/main-99db5239.json','utf8'));
const digital=JSON.parse(readFileSync('tests/fixtures/migration-histories/digital-da6590cc.json','utf8'));

const capacityInventory=JSON.parse(readFileSync('scripts/deploy/acceptance-migration-capacity.json','utf8'));
const source=releaseRoot;
const historicalBoundary='0323_development_draft_discard_policy',beforeMeasured='0327_factory_return_qc_photo_scope';
const numbered='0328_development_first_publish_numbering',converted='0329_development_preorder_conversion',boardBrief='0330_development_same_order_board_brief';
const appliedThrough=(version:string)=>{
  const index=manifest.migrations.findIndex((row:{version:string})=>row.version===version);
  if(index<0)throw new Error(`Missing Acceptance capacity fixture boundary: ${version}`);
  return manifest.migrations.slice(0,index+1);
};
// This regression exercises the actual ledger and SQL through the 0330 release boundary.
const capacityManifest={...manifest,migrations:appliedThrough(boardBrief)};
const historyThrough=(version:string,serverVersion=130023)=>({database:'dx_rework_acceptance',oid:1234,port:5432,serverVersion,
  migrations:appliedThrough(version),scanRelation:{relation:'public.digital_production_sources',kind:'r',hasChildren:false,bytes:3825664,paths:['/isolated/pg/base/1234']}});
describe('Acceptance disk plan is bound to the real pending SQL',()=>{
  it('keeps unknown historical operations conservative and classifies only the two measured PG13.23 operations',async()=>{
    const historical=await capacityPlan(historyThrough(historicalBoundary),capacityManifest,source,capacityInventory);
    expect(historical.pending.map(({version,mode}:{version:string;mode:string})=>[version.slice(0,4),mode])).toEqual([
      ['0324','conservative'],['0325','conservative'],['0326','conservative'],['0327','conservative'],['0328','catalog-scan'],['0329','catalog-only'],['0330','conservative']]);
    expect((await capacityPlan(historyThrough(numbered),capacityManifest,source,capacityInventory)).pending).toMatchObject([
      {version:converted,mode:'catalog-only'},{version:boardBrief,mode:'conservative'}]);
    expect((await capacityPlan(historyThrough(converted),capacityManifest,source,capacityInventory)).pending).toMatchObject([{version:boardBrief,mode:'conservative'}]);
    expect((await capacityPlan(historyThrough(boardBrief),capacityManifest,source,capacityInventory)).pending).toHaveLength(0);
  });
  it('never borrows the light budget for an unproven execution branch, version or relation',async()=>{
    const history=historyThrough(beforeMeasured);
    for(const serverVersion of [130022,160014])expect((await capacityPlan({...history,serverVersion},capacityManifest,source,capacityInventory)).pending.map((x:{mode:string})=>x.mode)).toEqual(['conservative','conservative','conservative']);
    expect((await capacityPlan({...history,scanRelation:{...history.scanRelation,hasChildren:true}},capacityManifest,source,capacityInventory)).pending.map((x:{mode:string})=>x.mode)).toEqual(['conservative','catalog-only','conservative']);
    const different=structuredClone(capacityInventory);different[converted].executionChecksum='0'.repeat(64);
    expect((await capacityPlan(history,capacityManifest,source,different)).pending.map((x:{mode:string})=>x.mode)).toEqual(['catalog-scan','conservative','conservative']);
  });
  it('rejects changed SQL and ledger fingerprints and refuses a different pending set before apply',async()=>{
    const history=historyThrough(beforeMeasured), plan=await capacityPlan(history,capacityManifest,source,capacityInventory);
    expect(plan.pending).toMatchObject([{version:numbered,mode:'catalog-scan'},{version:converted,mode:'catalog-only'},{version:boardBrief,mode:'conservative'}]);
    expect(()=>assertBudgetedHistory(history,capacityManifest,plan)).not.toThrow();
    expect(()=>assertBudgetedHistory(historyThrough(numbered),capacityManifest,plan)).toThrow('changed since the stop');
    const beforeBoardBrief=historyThrough(converted),boardPlan=await capacityPlan(beforeBoardBrief,capacityManifest,source,capacityInventory);
    expect(()=>assertBudgetedHistory(beforeBoardBrief,capacityManifest,boardPlan)).not.toThrow();
    expect(()=>assertBudgetedHistory(historyThrough(boardBrief),capacityManifest,boardPlan)).toThrow('changed since the stop');
    const changed=await capacityPlan(historyThrough(numbered),capacityManifest,source,capacityInventory);
    expect(()=>assertSameCapacityBasis(plan,changed)).toThrow('changed during backup');
    const wrongHistory=structuredClone(history);wrongHistory.migrations[0].checksum='f'.repeat(64);
    await expect(capacityPlan(wrongHistory,capacityManifest,source,capacityInventory)).rejects.toThrow('checksum drift');
    const root=mkdtempSync(join(tmpdir(),'acceptance-capacity-sql-'));
    try{
      const migrations=join(root,'apps/api/migrations');mkdirSync(migrations,{recursive:true});
      writeFileSync(join(migrations,converted+'.sql'),'-- TEST same filename, changed SQL');
      await expect(capacityPlan(historyThrough(numbered),capacityManifest,root,capacityInventory)).rejects.toThrow('Git SQL/manifest checksum drift');
    }finally{rmSync(root,{recursive:true,force:true});}
  });
});

describe('fixed Acceptance update policy',()=>{
  it('validates the frozen code-history fixtures (not现场 exports) before allowing migration',()=>{
    expect(checkHistory({...main,database:'dx_rework'},manifest,'production')).toMatchObject({status:'compatible',applied:220});
    expect(checkHistory({...digital,database:'dx_rework_acceptance'},manifest,'acceptance').pending).toContain('0233_manual_contract_template_provenance');
    expect(()=>checkHistory({...main,database:'dx_rework'},manifest,'acceptance')).toThrow('environment mismatch');
    expect(()=>checkHistory({...digital,database:'dx_rework_acceptance'},manifest,'production')).toThrow('environment mismatch');
    expect(()=>checkHistory({...main,database:'dx_rework'},manifest,'other')).toThrow('Unknown');
  });
  it('stops on missing, unknown or drifted live history',()=>{
    expect(()=>checkHistory({database:'dx_rework_acceptance',migrations:[]},manifest,'acceptance')).toThrow('empty');
    expect(()=>checkHistory({database:'dx_rework_acceptance',migrations:[...main.migrations,{version:'9999_unknown',checksum:'f'.repeat(64)}]},manifest,'acceptance')).toThrow('absent');
    expect(()=>checkHistory({database:'dx_rework_acceptance',migrations:main.migrations.map((row:{version:string;checksum:string},i:number)=>i?row:{...row,checksum:'0'.repeat(64)})},manifest,'acceptance')).toThrow('drift');
    expect(()=>checkHistory({database:'dx_rework',migrations:[...main.migrations,{version:'9999_unknown',checksum:'f'.repeat(64)}]},manifest,'production')).toThrow('absent');
    expect(()=>checkHistory({database:'dx_rework',migrations:main.migrations.map((row:{version:string;checksum:string},i:number)=>i?row:{...row,checksum:'0'.repeat(64)})},manifest,'production')).toThrow('drift');
  });
  it('requires both running SHA and actual schema to match',()=>{
    const expected={gitSha:'a'.repeat(40),schemaVersion:'0233_manual_contract_template_provenance'};
    expect(()=>assertVersion(expected,expected)).not.toThrow();
    expect(()=>assertVersion({...expected,gitSha:'b'.repeat(40)},expected)).toThrow();
    expect(()=>assertVersion({...expected,schemaVersion:'0231_digital_order_closure'},expected)).toThrow();
  });
  it('rejects invalid command arguments before reading server configuration',()=>{
    for(const args of [['unexpected'],['update','main'],['update','a'.repeat(40),'extra'],['diagnose','main'],['diagnose','a'.repeat(40),'extra']])expect(spawnSync('bash',['scripts/dx-acceptance.sh',...args],{encoding:'utf8'}).status).toBe(64);
  });
  it('rejects a shared workspace scope before touching its contents',()=>{
    const candidate=mkdtempSync(join(tmpdir(),'acceptance-deps-'));
    const production=mkdtempSync(join(tmpdir(),'acceptance-prod-'));
    try {
      mkdirSync(join(candidate,'node_modules'));
      writeFileSync(join(production,'sentinel'),'unchanged');
      symlinkSync(production,join(candidate,'node_modules','@dx-rework'));
      expect(()=>execFileSync(process.execPath,[resolve('scripts/deploy/prepare-acceptance-dependencies.mjs')],{cwd:candidate,stdio:'pipe'})).toThrow();
      expect(readFileSync(join(production,'sentinel'),'utf8')).toBe('unchanged');
    }finally{rmSync(candidate,{recursive:true,force:true});rmSync(production,{recursive:true,force:true});}
  });
  it('repairs copied workspace/bin links inside the candidate without modifying production files',()=>{
    const candidate=mkdtempSync(join(tmpdir(),'acceptance-deps-'));
    const production=mkdtempSync(join(tmpdir(),'acceptance-prod-deps-'));
    try {
      mkdirSync(join(candidate,'node_modules','@dx-rework'),{recursive:true});
      for(const name of ['contracts','config','domain','ui','api','web']){
        const group=['api','web'].includes(name)?'apps':'packages';
        mkdirSync(join(candidate,group,name),{recursive:true});
        writeFileSync(join(candidate,group,name,'package.json'),JSON.stringify({name:`@dx-rework/${name}`,version:'0.1.0'}));
        symlinkSync(production,join(candidate,'node_modules','@dx-rework',name));
      }
      mkdirSync(join(candidate,'node_modules','test-tool'),{recursive:true});
      writeFileSync(join(candidate,'node_modules','test-tool','package.json'),JSON.stringify({name:'test-tool',bin:{'test-tool':'cli.js'}}));
      writeFileSync(join(candidate,'node_modules','test-tool','cli.js'),'console.log("test")');
      mkdirSync(join(candidate,'node_modules','.bin'));
      writeFileSync(join(candidate,'node_modules','.bin','test-tool'),'stale copied launcher');
      writeFileSync(join(production,'sentinel'),'unchanged');
      execFileSync(process.execPath,[resolve('scripts/deploy/prepare-acceptance-dependencies.mjs')],{cwd:candidate});
      for(const name of ['contracts','config','domain','ui','api','web'])expect(realpathSync(join(candidate,'node_modules','@dx-rework',name))).toBe(join(candidate,['api','web'].includes(name)?'apps':'packages',name));
      expect(realpathSync(join(candidate,'node_modules','.bin','test-tool'))).toBe(join(candidate,'node_modules','test-tool','cli.js'));
      expect(readFileSync(join(production,'sentinel'),'utf8')).toBe('unchanged');
    } finally {rmSync(candidate,{recursive:true,force:true});rmSync(production,{recursive:true,force:true});}
  });
});
