import {randomUUID} from 'node:crypto';
import {expect,it} from 'vitest';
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
