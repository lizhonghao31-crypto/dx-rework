import type {WarehouseReceiptWorkItem} from '@dx-rework/contracts/production-readiness';
import {warehouseHasFabricReceipt,warehouseReceiptBatches} from './warehouse-material-balance.js';

type Material={materialId:string;name:string;poLineIds:readonly string[]};
type Scope=Pick<WarehouseReceiptWorkItem,'materialId'|'lineId'|'name'|'purchase'|'activeBatches'|'balance'|'received'>;

/** Inspection is local to the receipt. Whole-order clearance still requires
 * quality evidence in every required purchase range, even if one has no lots. */
export function fabricInspectionRanges(required:readonly Material[],scopes:readonly Scope[],asOf:string){
 const cutoff=Date.parse(asOf),ranges=new Set<string>(),lots:Scope[]=[];
 let firstReceiptAt:string|null=null;
 for(const material of required){
  const rows=scopes.filter(row=>row.materialId===material.materialId),seen=new Set(rows.map(row=>row.lineId));
  const expected=seen.has(null)||!material.poLineIds.length?[null]:material.poLineIds;
  for(const lineId of expected)ranges.add(JSON.stringify([material.materialId,lineId]));
  if(seen.size!==rows.length||rows.some(row=>row.lineId===null?seen.size!==1:!material.poLineIds.includes(row.lineId)))continue;
  for(const scope of rows){
   const {unit}=scope.purchase.invested;
   if(!scope.received)continue;
   const batches=scope.activeBatches.filter(batch=>Date.parse(batch.occurredAt)<=cutoff);
   const actual=warehouseReceiptBatches(unit,batches.map(batch=>({
    id:JSON.stringify([batch.ref.recordId,batch.ref.version,'quantityRowKey' in batch?batch.quantityRowKey:null]),quantity:batch.quantity,
   })));
   if(warehouseHasFabricReceipt(unit,scope.purchase.invested,actual)!==true)continue;
   const activeBatches=batches.filter(batch=>Number(batch.quantity.quantity)>0);
   lots.push({...scope,activeBatches});
   for(const lot of activeBatches)if(!firstReceiptAt||Date.parse(lot.occurredAt)<Date.parse(firstReceiptAt))firstReceiptAt=lot.occurredAt;
  }
 }
 const eligible=lots.length>0;
 const reasons=eligible?[]:[required.length?'尚无可核的同范围实际实收批次，请先核对原收料、单位及到仓时间':'尚无可核的主料及采购应收依据'];
 return {ranges,lots,evidence:{eligible,reasons,firstReceiptAt}};
}
export function warehouseFabricInspectionEligibility(required:readonly Material[],scopes:readonly Scope[],asOf:string){
 return fabricInspectionRanges(required,scopes,asOf).evidence;
}
