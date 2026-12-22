import type {PreparationMaterialFact,PriorPurchase} from '@dx-rework/contracts/production-readiness';
import {materialBasisChanged,type PreparationDB} from './preparation-material-repository.js';
import {readWarehouseReceiptReconciliations,reconciliationResourceKey} from './warehouse-receipt-reconciliation-repository.js';
import {projectWarehouseReceiptReconciliation,type ReconciliationBinding} from './warehouse-receipt-reconciliation-projection.js';
import {warehouseReceiptMovements} from './warehouse-receipt-projection.js';
import {warehouseMaterialBalance,warehouseReceiptTaskBasis,warehouseReceiptBatches,scopedWarehouseReceiptQuantity,
 type WarehouseReceiptBasis} from './warehouse-material-balance.js';
import {materialIssuesOnScope,originalMaterialIssueHistory,type MaterialIssueEvent} from './warehouse-material-issue.js';

type Purchase=Pick<PriorPurchase,'name'|'recordId'|'version'|'invested'>&{basis:WarehouseReceiptBasis;entry:NonNullable<ReturnType<typeof warehouseReceiptTaskBasis>>};

// This is a history view only. An old purchase never makes stock available,
// creates a warehouse action, or allocates part of a shared receipt to a PO.
export function priorPurchases(history:PreparationMaterialFact[],current:PreparationMaterialFact,includeCurrent=false){
 const result=new Map<string,Purchase>();
 if(!current.valid||current.state!=='ready'||!current.investmentScopeBasis)return [];
 const handovers=history.filter(row=>row.kind==='design_handover'&&row.scopeRef===current.scopeRef);
 for(const purchase of history){
  if(purchase.kind!=='material_investment'||purchase.scopeRef!==current.scopeRef)continue;
  const scope=purchase.investmentScopeBasis;
  if(!scope||!includeCurrent&&scope.handoverRecordId===current.recordId&&scope.handoverVersion===current.version)continue;
  const held=handovers.find(row=>row.recordId===scope.handoverRecordId&&row.version===scope.handoverVersion&&
   row.resource.id===purchase.resource.id&&row.resource.kind===purchase.resource.kind);
  for(const row of purchase.quantities){
   const id=row.materialId;
   if(!id)continue;
   const old=held?.handoverMaterials?.find(m=>m.materialId===id);
   if(!old?.category)continue;
   const next=current.handoverMaterials?.find(m=>m.materialId===id);
   if(!includeCurrent&&next&&next.supplierId===old.supplierId&&next.quantityUnit===old.quantityUnit&&next.garmentColor===old.garmentColor&&
    current.investmentScopeBasis.materialFingerprints[id]===scope.materialFingerprints[id])continue;
   const basis:WarehouseReceiptBasis={resource:purchase.resource,scopeRef:purchase.scopeRef,materialId:id,lineId:row.lineId,
    supplierId:old.supplierId??null,unit:row.unit,adoptedRef:scope.materialFingerprints[id]??'',
    kind:old.category==='辅料'?'accessories_ready':'fabric_receipt'};
   const entry=warehouseReceiptTaskBasis(basis,purchase);
   if(!entry)continue;
   const key=JSON.stringify(basis);
   if(!result.has(key)||result.get(key)!.version<purchase.version)
    result.set(key,{basis,entry,name:old.name,recordId:purchase.recordId,version:purchase.version,invested:entry.invested.quantity});
  }
 }
 return [...result.values()];
}

export function priorPurchaseBalance(purchase:Purchase,history:PreparationMaterialFact[],events:MaterialIssueEvent[],asOf:string,bindings:ReconciliationBinding[]=[]):PriorPurchase{
 const {basis,entry,...row}=purchase,{unit,materialId,lineId}=basis;
 // A removed material no longer matches the current order. Its exact original
 // receipt remains evidence for history only. Never waive missing proof.
 const original=history.map(item=>item.kind===basis.kind&&!item.valid&&
  item.invalidReasons.length===1&&item.invalidReasons[0]===materialBasisChanged?{...item,valid:true}:item);
 const movements=warehouseReceiptMovements(original,basis);
 const received=basis.kind==='fabric_receipt'?
  projectWarehouseReceiptReconciliation({basis,purchase:entry,history:original,movements,bindings,asOf}).received:
  scopedWarehouseReceiptQuantity(basis,movements,asOf);
 const materials=new Set([materialId]);
 for(const event of events)for(const item of event.payload.items){
  const link=item.warehouseBasis as {materialId?:string}|undefined;
  if(link?.materialId===materialId)materials.add(item.materialId);
 }
 const results=[...materials].map(id=>materialIssuesOnScope(events,id,basis));
 const issues=results.flatMap(result=>result??[]).flatMap(issue=>issue.allocations);
 const issued=results.includes(null)?null:issues.length?
  warehouseReceiptBatches(unit,issues.map((issue,i)=>({id:String(i),quantity:{unit,quantity:issue.quantity}}))):{unit,quantity:'0'};
 const balance=warehouseMaterialBalance({unit,invested:{unit,quantity:row.invested},received,productionRequired:null,
  usableAfterOccupancy:null,dispatchRequired:received,dispatched:issued});
 return {...row,materialId,lineId,unit,received:received?.quantity??null,issued:issued?.quantity??null,
  pending:balance.procurementRemaining,unissued:balance.dispatchRemaining};
}

export async function readPriorPurchases(db:PreparationDB,orderId:string,history:PreparationMaterialFact[],current:PreparationMaterialFact,asOf:string,includeCurrent=false){
 const rows=priorPurchases(history,current,includeCurrent);
 if(!rows.length)return [];
 const issues=await originalMaterialIssueHistory(db,orderId);
 const resources=[...new Map(history.map(fact=>[reconciliationResourceKey(fact.resource),fact.resource])).values()];
 const links=await readWarehouseReceiptReconciliations(db,resources);
 const bindings=[...links.values()].flat();
 return rows.map(row=>priorPurchaseBalance(row,history,issues,asOf,bindings));
}
