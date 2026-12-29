import {randomUUID} from 'node:crypto';
import {QcProductionProgressService} from '../../apps/api/src/production-platform/qc-production-progress-service.js';
import {ReceivingService} from '../../apps/api/src/receiving/receiving-service.js';
import {ProductionClosureService} from '../../apps/api/src/sourcing/production-closure-service.js';
import {GarmentQualityService,garmentQuality} from '../../apps/api/src/production-platform/garment-quality.js';
import {expect} from 'vitest';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {unzipSync} from 'fflate';
import type {ProductionStatisticsResponse} from '@dx-rework/contracts/production-statistics';
import {beijingCalendarDate} from '@dx-rework/contracts/digital-production';
import type {supplychainSettingsBrowser} from '../acceptance/supplychain-settings-browser.js';
import type {warehouseOriginalIssueFixture} from './warehouse-original-issue-fixture.js';
import {productionImpact} from '../../apps/api/src/production-platform/production-change-impact.js';

type Browser=Awaited<ReturnType<typeof supplychainSettingsBrowser>>;
type Prepared=Awaited<ReturnType<typeof warehouseOriginalIssueFixture>>;
// Keep finished garments on their own original cut / production decision,
// independent from the accessory lot, its physical return and transfer.
export async function receiveFinishedBatch(f:Browser['f'],prepared:Prepared,cuttingOrderId:string,productionOrderId:string){
 await new QcProductionProgressService(f.db).settingsCommand(f.root,prepared.id,{expectedVersion:0,qualityLeadId:f.people.qc!.actorId},randomUUID());
 const receiving=new ReceivingService(f.db,undefined,undefined,new ProductionClosureService(f.db));
 const receiver={...prepared.warehouse,authorizationCapability:'receiving:create',authorizationCapabilities:['receiving:create']};
 const receipt=(await receiving.create(receiver,{cuttingOrderId,productionOrderId,factoryDecisionId:null,
  documentQuantity:20,actualQuantity:20,attachmentIds:[await f.image(receiver)]},randomUUID())).value;
 const basis=(await garmentQuality(f.db,prepared.id)).find(row=>row.receiptId===receipt.receiptId)!;
 await new GarmentQualityService(f.db).record(f.people.qc!,prepared.id,{receiptId:receipt.receiptId,
  quantityVersion:basis.quantityVersion,timeMode:'now',qualifiedQuantity:20,problem:''},randomUUID());
}

export async function verifySplitIssues(h:Browser,prepared:Prepared,incoming:string,beforeIncoming=false){
 const {f}=h,{scene,now,id,sourceId,accessory,scope}=prepared;
 const {rows}=await f.db.query(`SELECT payload->>'supplierId' header,payload->'items'->0->'warehouseDestination' dest,
  payload->'items'->0->'scope'->>'lineId' AS line,payload->'items'->0->'quantity' qty
  FROM digital_production_task_events WHERE resource_id=$1 AND event_kind='bulk_materials_dispatched' AND payload->'items'->0->>'materialId'=$2 ORDER BY recorded_at,event_id`,[id,scope.id]);
 const lineId=rows[0]!.line;
 if(!beforeIncoming){
  expect(rows.map(r=>[r.header,r.dest.supplierId,r.line,r.qty])).toEqual([
   [f.supplierId,f.supplierId,lineId,120],[incoming,incoming,lineId,80],[incoming,f.supplierId,lineId,37]]);
  const impact=await f.runtime.run(scene,f.root,()=>productionImpact(f.db,sourceId,id));
  const purchase=impact.purchases?.find(p=>p.materialId===accessory.materialId);
  expect(purchase).toMatchObject({unit:'粒',received:'400',issued:'230',unissued:'170'});
 }
 const day=beijingCalendarDate(new Date(now));
 const report=async(factoryId?:string)=>{
  const path='/ui/digital-analysis?'+new URLSearchParams({view:'production',from:day,to:day,lineId,drillMetric:'all',
   ...(factoryId?{timeMode:'output',factoryId}:{})});
  const tab=await h.open(f.people['production-management']!.actorId,1363,{},path);
  const {page}=tab;
  try{
   const link=page.getByRole('link',{name:factoryId?'导出这版期间结果、承诺版本与依据':'导出这版完整已应用结果',exact:true});
   await link.waitFor({timeout:20000});
   const target=new URL((await link.getAttribute('href'))!,page.url());
   const result=await page.request.get(target.href.replace('/analysis/export?','/analysis?'));
   expect(result.status()).toBe(200);
   const value=await result.json() as ProductionStatisticsResponse;
   const [download]=await Promise.all([page.waitForEvent('download'),link.click()]);
   const label=beforeIncoming?'before-incoming':factoryId?'period-'+(factoryId===incoming?'incoming':'original'):'current';
   const file=join(h.evidence,label+'.xlsx');
   await download.saveAs(file);
   const book=unzipSync(await readFile(file));
   const sheet=(index:number)=>Buffer.from(book['xl/worksheets/sheet'+index+'.xml']!).toString();
   if(!factoryId){
    await page.getByRole('button',{name:'PO与原记录',exact:true}).click();
    const body=page.getByRole('dialog').locator('tbody tr').filter({hasText:'TEST 滑扣'});
    const lines=value.result.materials.filter(x=>x.requirement.kind.startsWith('辅料'));
    if(beforeIncoming){
     expect(lines.map(x=>[x.requirement.factoryId,x.requirement.lineId,x.requirement.required,x.effectiveQuantity]).sort())
      .toEqual([[f.supplierId,lineId,160,120],[incoming,lineId,240,0]].sort());
     expect(lines.find(x=>x.requirement.factoryId===incoming)).toMatchObject({state:'not-sent',requirement:{events:[]}});
     expect(await body.allTextContents()).toEqual(expect.arrayContaining([expect.stringMatching(/接厂.*240/)]));
     expect(sheet(5)).toMatch(/接厂.*?<v>240<\/v>.*?<v>0<\/v>/);
     await page.screenshot({path:join(h.evidence,'before-incoming.png'),fullPage:true});
     return;
    }
    expect(lines.map(x=>[x.requirement.factoryId,x.requirement.lineId,x.requirement.required,x.grossQuantity,x.returnedQuantity,x.effectiveQuantity]).sort())
     .toEqual([[f.supplierId,lineId,160,157,7,150],[incoming,lineId,240,80,0,80]].sort());
    expect(value.result.materials.find(x=>x.requirement.kind==='面料：TEST棉布')).toMatchObject({effectiveQuantity:3,
     requirement:{unit:'米',factoryId:f.supplierId}});
    expect(value.result.metrics).toMatchObject({demand:{value:100},received:{value:20},qualityCovered:{value:20}});
    expect(value.result.rows[0]!.line.attributions).toEqual(expect.arrayContaining([
     expect.objectContaining({factoryId:f.supplierId,quantity:20,kind:'received'}),
     expect.objectContaining({factoryId:f.supplierId,quantity:20,kind:'qualified'})]));
    const details=body.filter({hasText:'anchor factory'});
    await details.locator('summary').click();
    expect(await details.innerText()).toContain('原发 120 · 实退 7 · 有效 113');
    expect(await body.allTextContents()).toEqual(expect.arrayContaining([expect.stringMatching(/anchor factory.*150/),expect.stringMatching(/接厂.*80/)]));
    expect(sheet(5)).toMatch(/anchor factory.*?<v>160<\/v>.*?<v>150<\/v>.*?<v>157<\/v>.*?<v>7<\/v>/);
    expect(sheet(6)).toMatch(/<v>113<\/v>.*?<v>120<\/v>.*?<v>7<\/v>.*?return:/);
    await page.screenshot({path:join(h.evidence,'factory-po.png'),fullPage:true});
   }else{
    const events=value.period!.events.filter(e=>e.kind==='accessory-sent:'+scope.id);
    const old=factoryId===f.supplierId;
    expect(events.map(e=>[e.lineId,e.factoryId,e.grossQuantity,e.returnedQuantity,e.quantity]))
     .toEqual((old?[[120,7,113],[37,0,37]]:[[80,0,80]]).map(row=>[lineId,factoryId,...row]));
    expect(events.every(e=>e.occurred.quality==='verified')).toBe(true);
    expect(value.period!.totals.find(t=>t.kind==='accessory-sent:'+scope.id)).toMatchObject({
     unit:'粒',knownValue:old?150:80,value:old?150:80,unknown:[]});
    expect(sheet(2)).toContain(old?'<v>150</v>':'<v>80</v>');
    const fabrics=value.period!.events.filter(e=>e.kind.startsWith('fabric-sent:'));
    expect(fabrics.map(e=>[e.factoryId,e.quantity,e.unit])).toEqual(old?[[f.supplierId,3,'米']]:[]);
    if(old){
     expect(fabrics[0]!.occurred.quality).toBe('verified');
     expect(value.period!.totals.find(t=>t.kind===fabrics[0]!.kind)).toMatchObject({knownValue:3,value:3,unit:'米'});
    }
    const cut=value.period!.events.filter(e=>e.kind==='cut-pieces-sent');
    expect(cut.map(e=>[e.factoryId,e.lineId,e.quantity])).toEqual(old?[[f.supplierId,lineId,100]]:[]);
    await page.getByText('发生事件、登记时间与原承诺依据',{exact:true}).click();
    const visible=page.locator('.current-production-table tbody tr').filter({hasText:'辅料有效发出 · TEST 滑扣'});
    expect(await visible.allInnerTexts()).toEqual(expect.arrayContaining([expect.stringContaining(old?'原发 120 · 实退 7':'原发 80 · 实退 0')]));
    expect(events.every(e=>e.factoryScopeVersion?.includes((old?rows[0]:rows[1]).dest.approvalSnapshotId))).toBe(true);
    expect(sheet(3)).toContain(old?'<v>113</v>':'<v>80</v>');
   }
  }catch(error){
   await page.screenshot({path:join(h.evidence,'failed-statistics.png'),fullPage:true});
   throw error;
  }finally{await tab.close();}
 };
 await report();
 if(beforeIncoming)return;
 await report(f.supplierId);
 await report(incoming);
}
