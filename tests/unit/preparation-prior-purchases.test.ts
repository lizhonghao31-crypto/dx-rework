import {randomUUID} from 'node:crypto';
import {expect,it} from 'vitest';
import {receiptDisplay,type PreparationMaterialFact,type PurchasePlan} from '@dx-rework/contracts/production-readiness';
import {validateInvestmentRows,materialBasisChanged,sourceHandoverChanged,currentPreparationMaterials} from '../../apps/api/src/production-platform/preparation-material-repository.js';
import {deriveWarehouseReceiptWork,warehouseReceiptScope,warehouseReceiptCommonView} from '../../apps/api/src/production-platform/warehouse-receipt-projection.js';
import {freezeMaterialIssueBasis} from '../../apps/api/src/production-platform/warehouse-material-issue.js';
import {projectWarehouseIssueAllocation} from '../../apps/api/src/production-platform/warehouse-issue-allocation.js';
import {priorPurchaseBalance,priorPurchases,purchaseIssues,historicalFabricReceipts} from '../../apps/api/src/production-platform/preparation-prior-purchases.js';

const resource={kind:'source' as const,id:randomUUID()},at='2026-12-01T10:00:00Z';
const materialId=randomUUID(),supplierId=randomUUID(),handoverRecordId=randomUUID(),extra=randomUUID();
const base={resource,scopeRef:'whole',recordId:handoverRecordId,version:1,recordedAt:at,occurredAt:at,recordedBy:randomUUID(),operatorName:'TEST',
 state:'ready' as const,valid:true,invalidReasons:[],quantities:[],note:'',expectedVersion:0,recipientId:null,evidenceIds:[],sourceDocumentVersion:1};
const source={materialId,name:'TEST 棉布',category:'主布' as const,supplierId,color:'黑',specification:'40支',quantity:'520',quantityUnit:'米'};
const original={...base,kind:'design_handover' as const,handoverMaterials:[source],investmentScopeBasis:{
 handoverRecordId,handoverVersion:1,materialIds:[materialId],materialFingerprints:{[materialId]:'cotton'},fingerprint:'first'}};
const previous={...original,valid:false,invalidReasons:[sourceHandoverChanged]};
const current={...original,version:2,handoverMaterials:[source,{...source,materialId:extra}],investmentScopeBasis:{
 ...original.investmentScopeBasis,handoverVersion:2,materialIds:[materialId,extra],materialFingerprints:{[materialId]:'cotton',[extra]:'lining'},fingerprint:'second'}};
const purchase={...base,kind:'material_investment' as const,recordId:randomUUID(),investmentScopeBasis:original.investmentScopeBasis,
 investmentMaterialOccurrences:{[materialId]:{fingerprint:'cotton',occurredAt:at}},
 quantities:[{name:source.name,materialId,lineId:null,quantity:520,unit:'米'}]};
const ref={recordId:randomUUID(),version:1};
const receipt:PreparationMaterialFact={...base,...ref,kind:'fabric_receipt',scopeRef:warehouseReceiptScope(materialId,null),
 warehouseReceipt:{materialId,materialFingerprint:'cotton',kind:'fabric_receipt',unit:'米',quantity:'500',lineId:null,supplierId,scopeRef:'whole',
 investment:{recordId:purchase.recordId,version:1}}};
const work=(history:PreparationMaterialFact[])=>deriveWarehouseReceiptWork({history,facts:currentPreparationMaterials(history,null),lines:[]},at);
it('shows zero only before first delivery, never invents a stock movement or clears an ambiguous balance',()=>{
 const other={...receipt,warehouseReceipt:{...receipt.warehouseReceipt!,supplierId:randomUUID(),quantity:'18'}};
 const empty=work([original,purchase,other])[0]!;
 expect(empty).toMatchObject({noReceiptYet:true,receiptVersion:1,received:null,activeBatches:[]});
 const display=(item:typeof empty)=>receiptDisplay(item,item.purchase.invested,item.balance.procurementRemaining);
 expect(display(empty)).toEqual({received:'0',pending:'520'});
 expect(display(warehouseReceiptCommonView(empty,false))).toEqual({received:null,pending:null});
 expect(display(work([original,purchase,{...receipt,occurredAt:null}])[0]!)).toEqual({received:null,pending:null});
 const ambiguous={...base,recordId:randomUUID(),kind:'fabric_receipt' as const,quantities:purchase.quantities};
 expect(display(work([original,purchase,ambiguous])[0]!)).toEqual({received:null,pending:null});
 expect(display(work([original,purchase,receipt])[0]!)).toEqual({received:'500',pending:'20'});
});
it('retains an unchanged purchase and its receipt when one sibling is added, never revives invalid evidence',()=>{
 const history=[current,previous,purchase,receipt];
 expect(work(history)).toMatchObject([{materialId,received:{quantity:'500'},balance:{procurementRemaining:'20'}}]);
 expect(currentPreparationMaterials(history,null).find(row=>row.kind==='material_investment')?.state).toBe('partial');
 expect(priorPurchases(history,current)).toEqual([]);
 expect(work([current,{...previous,invalidReasons:['原凭证失效']},purchase,receipt])).toEqual([]);
 expect(work([{...current,handoverMaterials:[{...source,supplierId:randomUUID()}]},previous,purchase,receipt])).toEqual([]);
});
it('does not invent a split of a common lot on withdrawal, and counts each actual issue once',()=>{
 const removed={...current,handoverMaterials:current.handoverMaterials.slice(1),investmentScopeBasis:{
  ...current.investmentScopeBasis,materialIds:[extra],materialFingerprints:{[extra]:'lining'}}};
 const history=[removed,previous,purchase,{...receipt,valid:false,invalidReasons:[materialBasisChanged]}];
 expect(work(history)).toEqual([]);
 const archived=priorPurchases(history,removed);
 expect(archived).toHaveLength(1);
 const held=archived[0]!,event={occurred_at:new Date(at),payload:{note:'',items:[{
  materialId:randomUUID(),name:'TEST 棉布',unit:'米',quantity:20,warehouseBasis:freezeMaterialIssueBasis(held.basis),
  scope:{allocations:[{receipt:ref,quantity:'20'}]}}]}};
 expect(priorPurchaseBalance(held,history,[event],at)).toMatchObject({lineId:null,invested:'520',received:'500',pending:'20',issued:'20',unissued:'480'});
 const lots=historicalFabricReceipts(history,[],at);
 expect(lots).toHaveLength(1);
 expect(projectWarehouseIssueAllocation('米',lots[0]!.movements,purchaseIssues([event],held.basis))?.available.quantity).toBe('480');
 expect(historicalFabricReceipts([removed,{...previous,invalidReasons:['凭证不可核实']},purchase,receipt],[],at)).toHaveLength(0);
 expect(historicalFabricReceipts([removed,previous,purchase,{...receipt,valid:false,invalidReasons:['凭证不可核实']}],[],at)).toHaveLength(0);
 expect(priorPurchaseBalance(held,history.slice(0,3),[event],at)).toMatchObject({received:null,pending:null,unissued:null});
});
it('does not count a purchase for another supplier with the same display name or a reassigned colour',()=>{
 const renewed={...original,version:2,investmentScopeBasis:{...original.investmentScopeBasis,handoverVersion:2}};
 const state=(item:typeof source)=>currentPreparationMaterials([{...renewed,handoverMaterials:[item]},previous,purchase],null)
  .find(row=>row.kind==='material_investment')?.state;
 expect(state(source)).toBe('ready');
 expect(state({...source,supplierId:randomUUID()})).toBe('partial');
 expect(state(Object.assign({},source,{garmentColor:'蓝'}))).toBe('partial');
});

it('S08 binds procurement to the selected PO even when two orders have the same colour',()=>{
 const id=randomUUID(),first=randomUUID(),second=randomUUID(),third=randomUUID();
 const lines=[first,second,third].map(line_id=>({line_id,color:'黑'}));
 const handover={investmentScopeBasis:{materialIds:[id]},handoverMaterials:[{materialId:id,category:'辅料',garmentColor:'黑',productionLineIds:[first,third]}]} as PreparationMaterialFact;
 const row=(lineId:string|null)=>({lineId,materialId:id,name:'扣',unit:'粒',quantity:40});
 for(const invalid of [null,second])expect(()=>validateInvestmentRows([row(invalid)],[row(invalid)],handover,lines)).toThrow();
 expect(validateInvestmentRows([row(first)],[row(first)],handover,lines)).toBe(false);
 const advance={mode:'advance'} as PurchasePlan;
 expect(validateInvestmentRows([row(first)],[row(first)],handover,lines,advance)).toBe(true);
 expect(()=>validateInvestmentRows([row(second)],[row(second)],handover,lines,advance)).toThrow(/颜色/);
 expect(validateInvestmentRows([row(first),row(third)],[row(third)],handover,lines)).toBe(true);
});

it('B5-A only a formal plan can supersede the sample colour and never expand an explicit PO',()=>{
 const id=randomUUID(),black=randomUUID(),blue=randomUUID();
 const lines=[{line_id:black,color:'黑'},{line_id:blue,color:'蓝'}];
 const material={materialId:id,category:'主布',garmentColor:'宝蓝',quantityUnit:'米'};
 const handover={investmentScopeBasis:{materialIds:[id]},handoverMaterials:[material]} as PreparationMaterialFact;
 const plan={mode:'formal',rows:[{materialId:id,lines:[{lineId:black},{lineId:blue}]}]} as PurchasePlan;
 const shared=[{lineId:null,materialId:id,name:'棉',unit:'米',quantity:84}];
 expect(validateInvestmentRows(shared,shared,handover,lines,plan)).toBe(true);
 for(const mode of ['blocked','advance'] as const){
  expect(()=>validateInvestmentRows(shared,shared,handover,lines,{...plan,mode})).toThrow(/适用颜色/);
 }
 const restricted={...handover,handoverMaterials:[{...handover.handoverMaterials![0]!,productionLineIds:[black]}]};
 const wrong=[{...shared[0]!,lineId:blue}];
 expect(()=>validateInvestmentRows(shared,shared,restricted,lines,plan)).toThrow(/扩大/);
 expect(()=>validateInvestmentRows(wrong,wrong,restricted,lines,plan)).toThrow(/适用颜色/);
});
