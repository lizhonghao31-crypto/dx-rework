import {randomUUID} from 'node:crypto';
import {expect,it,vi} from 'vitest';
import * as issueData from '../../apps/api/src/production-platform/production-material-issues.js';
import * as demandData from '../../apps/api/src/production-platform/warehouse-cost-demand.js';
import {productionMaterialFacts} from '../../apps/api/src/production-platform/production-statistics-materials.js';
import {quotationExact as q} from '@dx-rework/contracts/digital-quotation';
import type {PreparationMaterialFact} from '@dx-rework/contracts/production-readiness';
import {issueApproval} from '../../apps/api/src/production-platform/production-material-issues.js';
import {priorPurchaseBalance} from '../../apps/api/src/production-platform/preparation-prior-purchases.js';
import type {StockLot} from '../../apps/api/src/production-platform/accessory-stock.js';
import {freezeMaterialIssueBasis} from '../../apps/api/src/production-platform/warehouse-material-issue.js';
import {warehouseReceiptScope} from '../../apps/api/src/production-platform/warehouse-receipt-projection.js';

it('uses the original item decision and PO, declining ambiguous legacy headers or re-used supplier identities',()=>{
 const lineId=randomUUID(),time=new Date('2026-12-01T10:00:00Z');
 const original={sourcingCaseId:randomUUID(),sourcingDecisionId:randomUUID(),approvalSnapshotId:randomUUID(),supplierId:randomUUID(),
  approvedAt:time,lineIds:[lineId],name:'TEST 旧厂'};
 const transfer={...original,sourcingDecisionId:randomUUID(),approvalSnapshotId:randomUUID(),supplierId:randomUUID(),
  approvedAt:new Date('2026-12-02T10:00:00Z'),name:'TEST 新厂'};
 const scope={lineId,scopeRef:'factory',allocations:[]};
 const both=[original,transfer],now=transfer.approvedAt;
 expect(issueApproval(both,{scope,warehouseDestination:original},transfer.supplierId,now)).toBe(original);
 expect(issueApproval(both,{scope:{...scope,lineId:randomUUID()},warehouseDestination:original},transfer.supplierId,now)).toBeUndefined();
 expect(issueApproval(both,{scope,warehouseDestination:{...original,approvalSnapshotId:transfer.approvalSnapshotId}},original.supplierId,now)).toBeUndefined();
 expect(issueApproval(both,{scope},original.supplierId,time)).toBe(original);
 expect(issueApproval(both,{scope},transfer.supplierId,time)).toBeUndefined();
 expect(issueApproval(both,{scope},transfer.supplierId,now)).toBeUndefined();
 expect(issueApproval([original,{...transfer,supplierId:original.supplierId}],{},original.supplierId,now)).toBeUndefined();
});

it('counts mixed direct and stock issues once at the receipt conversion, net of returns, irrespective of holds or consuming order',()=>{
 const at='2026-12-01T10:00:00Z',materialId=randomUUID(),supplierId=randomUUID(),resource={kind:'source' as const,id:randomUUID()};
 const basis={resource,kind:'accessories_ready' as const,scopeRef:'whole',materialId,lineId:null,adoptedRef:'button',supplierId,unit:'包'};
 const original={recordId:randomUUID(),version:1},handover={recordId:randomUUID(),version:1};
 const purchase={...original,name:'TEST 纽扣',basis,invested:'3',entry:{original,handover,investedAt:at,invested:{unit:'包',quantity:'3'}}};
 const direct={recordId:randomUUID(),version:1},stock={recordId:randomUUID(),version:2},corrected={...stock,version:3};
 const receipt=(ref:typeof stock,quantity:string,replaces?:typeof stock):PreparationMaterialFact=>({
  ...ref,kind:basis.kind,resource,scopeRef:warehouseReceiptScope(materialId,null),recordedAt:at,occurredAt:at,recordedBy:randomUUID(),operatorName:'TEST',
  state:'ready',valid:true,invalidReasons:[],quantities:[],note:'',expectedVersion:0,recipientId:null,evidenceIds:[],sourceDocumentVersion:1,
  warehouseReceipt:{materialId,materialFingerprint:'button',kind:basis.kind,unit:'包',quantity,lineId:null,supplierId,scopeRef:'whole',
   investment:original,...(replaces?{replaces}:{})}});
 const history=[receipt(direct,'1'),receipt(stock,'1'),receipt(corrected,'2',stock)];
 const owner={sourceId:resource.id,materialId,lineId:null},id=randomUUID(),sku=randomUUID();
 const lot:StockLot={id,owner,product:{...corrected,sku,unit:'粒',factor:'80',price:'28',name:'TEST 纽扣',color:'黑',specification:'12mm',
  supplier:'TEST 原商',supplierId,purchase:'包',at,proof:[],fingerprint:'button'},
  valid:true,received:q('160'),issued:q('80'),returned:q('7'),held:q('40'),
  allocations:[{sourceId:randomUUID(),materialId:randomUUID(),lineId:randomUUID(),issued:q('80'),held:q('40')}],
  events:[stock,corrected].map(ref=>({id:randomUUID(),lotId:id,sku,kind:'receipt',position:owner,amount:'160',evidence:ref}))};
 const item={materialId,name:purchase.name,quantity:0.5,unit:'包',warehouseBasis:freezeMaterialIssueBasis(basis),
  scope:{allocations:[{receipt:direct,quantity:'0.5'}]}};
 const stockItem={...item,stock:true,unit:'粒',quantity:87,scope:{allocations:[{receipt:stock,quantity:'87'}]}};
 const event={occurred_at:new Date(at),payload:{items:[item,stockItem],note:''}};
 const view=(lots:StockLot[])=>priorPurchaseBalance(purchase,history,[event],at,[],lots);
 expect(view([lot,{...lot,product:{...lot.product,recordId:randomUUID()}}]))
  .toMatchObject({received:'3',pending:'0',issued:'1.5',unissued:'1.5',unit:'包'});
 expect(view([{...lot,owner:{...owner,lineId:randomUUID()}}])).toMatchObject({issued:null,unissued:null});
 expect(view([{...lot,product:{...lot.product,factor:'100'}}])).toMatchObject({issued:null,unissued:null});
 expect(view([{...lot,product:{...lot.product,supplierId:randomUUID()}}])).toMatchObject({issued:null,unissued:null});
});

it('保留同料未寄的蓝 PO 和未收过寄料的新厂，黑色专用辅料不带到蓝色',async()=>{
 const id=randomUUID(),material=randomUUID(),black=randomUUID(),blue=randomUUID(),sourceId=randomUUID();
 const plant={factoryId:randomUUID(),factoryName:'原厂',scopeId:'a',version:'v1',quantity:40,current:true,sourceRefs:[]};
 const incoming={...plant,factoryId:randomUUID(),factoryName:'新厂',scopeId:'b',version:'v2',quantity:60};
 const issue={materialId:material,lineId:black,decisionId:plant.version,factoryId:plant.factoryId,factoryName:plant.factoryName,
  type:'accessory' as const,scopeVersion:'v1',name:'纽扣',id:'原寄',instructionVersion:1,category:null,unit:'粒',time:{at:null,date:null,precision:'unknown' as const,
  quality:'unknown' as const,sourceRefs:[]},sourceRefs:[],effectiveQuantity:50,grossQuantity:50,returnedQuantity:0};
 const events=vi.spyOn(issueData,'productionMaterialIssues').mockResolvedValue([issue]);
 const scope=vi.spyOn(demandData,'warehouseDemands');
 const row={sourceMaterialId:material,instructionMaterialId:material,supplierId:null,fingerprint:'原版',unit:'粒',perPiece:'4'};
 const gates={instructionValid:true,instruction:{version:1,document:{accessories:[{id:material,name:'纽扣'}]}}};
 const facts=async(lineIds?:string[])=>{
  scope.mockResolvedValue(new Map([[id,{version:1,demand:{sourceId,lines:[{lineId:black,pieces:40},{lineId:blue,pieces:60}],
   tracked:[material],rows:[{...row,...(lineIds?{lineIds}:{})}]}}]]));
  return productionMaterialFacts({query:async()=>({rows:[]})} as unknown as Parameters<typeof productionMaterialFacts>[0],id,
   gates as unknown as Parameters<typeof productionMaterialFacts>[2]);
 };
 try{
  const shared=await facts();
  expect(shared.whole).toHaveLength(0);
  const items=(rows:ReturnType<typeof shared.forPo>)=>rows.filter(r=>r.kind==='辅料：纽扣');
  expect(items(shared.forPo(blue,60,[incoming]))).toMatchObject([{factoryId:incoming.factoryId,required:240,lineId:blue,unit:'粒',events:[]}]);
  expect(items(shared.forPo(black,40,[plant]))).toMatchObject([{factoryId:plant.factoryId,required:160,events:[{id:issue.id}]}]);
  expect(items(shared.forPo(black,40,[{...plant,quantity:20},{...incoming,quantity:20}]))).toMatchObject([
   {factoryId:plant.factoryId,required:80,events:[{id:issue.id}]},{factoryId:incoming.factoryId,required:80,events:[]}]);
  expect(items((await facts([black])).forPo(blue,60,[incoming]))).toHaveLength(0);
  events.mockResolvedValue([]);
  const before=await facts([black]);
  expect(before.whole).toHaveLength(0);
  expect(items(before.forPo(black,40,[plant]))).toMatchObject([{required:160,events:[]}]);
  expect(items(before.forPo(blue,60,[incoming]))).toHaveLength(0);
 }finally{events.mockRestore();scope.mockRestore();}
});
