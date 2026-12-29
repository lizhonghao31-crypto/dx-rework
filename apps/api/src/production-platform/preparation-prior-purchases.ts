import {quotationExact as q} from '@dx-rework/contracts/digital-quotation';
import {asPurchase,belongs,stockLots,stockUnits,type ReceiptRef,type StockLot} from './accessory-stock.js';
import type {PreparationMaterialFact,PriorPurchase,WarehouseReceiptWorkItem} from '@dx-rework/contracts/production-readiness';
import {materialBasisChanged,sourceHandoverChanged,type PreparationDB} from './preparation-material-repository.js';
import {readWarehouseReceiptReconciliations,reconciliationResourceKey} from './warehouse-receipt-reconciliation-repository.js';
import {projectWarehouseReceiptReconciliation,type ReconciliationBinding} from './warehouse-receipt-reconciliation-projection.js';
import {warehouseReceiptMovements} from './warehouse-receipt-projection.js';
import {warehouseMaterialBalance,warehouseReceiptTaskBasis,warehouseReceiptBatches,scopedWarehouseReceiptQuantity,
 type WarehouseReceiptBasis} from './warehouse-material-balance.js';
import {materialIssuesOnScope,originalMaterialIssueHistory,type MaterialIssueEvent} from './warehouse-material-issue.js';

type Purchase=Pick<PriorPurchase,'name'|'recordId'|'version'|'invested'>&{currentReceipt?:WarehouseReceiptWorkItem['received'];basis:WarehouseReceiptBasis;entry:NonNullable<ReturnType<typeof warehouseReceiptTaskBasis>>};

// This is a history view only. An old purchase never makes stock available,
// creates a warehouse action, or allocates part of a shared receipt to a PO.
export function priorPurchases(history:PreparationMaterialFact[],current:PreparationMaterialFact){
 if(!current.valid||current.state!=='ready'||!current.investmentScopeBasis)return [];
 return originalPurchases(history,current.scopeRef,current);
}

function originalPurchases(history:PreparationMaterialFact[],scopeRef:string,current?:PreparationMaterialFact){
 const result=new Map<string,Purchase>();
 const handovers=history.filter(row=>row.kind==='design_handover'&&row.scopeRef===scopeRef);
 for(const purchase of history){
  if(purchase.kind!=='material_investment'||purchase.scopeRef!==scopeRef)continue;
  const scope=purchase.investmentScopeBasis;
  if(!scope||current&&scope.handoverRecordId===current.recordId&&scope.handoverVersion===current.version)continue;
  const held=handovers.find(row=>row.recordId===scope.handoverRecordId&&row.version===scope.handoverVersion&&
   row.resource.id===purchase.resource.id&&row.resource.kind===purchase.resource.kind);
  for(const row of purchase.quantities){
   const id=row.materialId;
   if(!id)continue;
   const old=held?.handoverMaterials?.find(m=>m.materialId===id);
   if(!old?.category)continue;
   const next=current?.handoverMaterials?.find(m=>m.materialId===id);
   if(current&&next&&next.supplierId===old.supplierId&&next.quantityUnit===old.quantityUnit&&next.garmentColor===old.garmentColor&&
    current.investmentScopeBasis?.materialFingerprints[id]===scope.materialFingerprints[id])continue;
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

function originalReceiptHistory(history:PreparationMaterialFact[],kind:PreparationMaterialFact['kind']){
 return history.map(item=>item.kind===kind&&!item.valid&&item.invalidReasons.length===1&&
  item.invalidReasons[0]===materialBasisChanged?{...item,valid:true}:item);
}

// Physical fabric can outlive the design line. Keep only verifiable batches
// tied to their original supplier. Never add these to actionable work.
export function historicalFabricReceipts(history:PreparationMaterialFact[],current:WarehouseReceiptWorkItem[],asOf:string){
 const original=originalReceiptHistory(history,'fabric_receipt');
 return originalPurchases(history,'whole').flatMap(({basis,entry,name})=>{
  if(basis.kind!=='fabric_receipt'||current.some(row=>row.materialId===basis.materialId&&row.lineId===basis.lineId&&
   row.basis.adoptedRef===basis.adoptedRef&&row.basis.supplierId===basis.supplierId&&
   row.basis.resource.kind===basis.resource.kind&&row.basis.resource.id===basis.resource.id))return [];
  const source=history.find(h=>h.kind==='design_handover'&&h.recordId===entry.handover.recordId&&
   h.version===entry.handover.version&&h.resource.kind===basis.resource.kind&&h.resource.id===basis.resource.id);
  if(!source||source.state!=='ready'||!source.valid&&!(source.invalidReasons.length===1&&source.invalidReasons[0]===sourceHandoverChanged))return [];
  const supplier=source.handoverMaterials?.find(m=>m.materialId===basis.materialId)?.supplier;
  const movements=warehouseReceiptMovements(original,basis);
  if(!movements.length||!scopedWarehouseReceiptQuantity(basis,movements,asOf))return [];
  return [{basis,name,supplier:supplier||null,movements}];
 });
}

export function purchaseIssues(events:MaterialIssueEvent[],basis:WarehouseReceiptBasis,...otherIds:string[]){
 const {materialId}=basis;
 const materials=new Set([materialId,...otherIds]);
 for(const event of events)for(const item of event.payload.items){
  const link=item.warehouseBasis as {materialId?:string}|undefined;
  if(link?.materialId===materialId)materials.add(item.materialId);
 }
 const results=[...materials].map(id=>materialIssuesOnScope(events,id,basis));
 return results.includes(null)?null:results.flatMap(result=>result??[]);
}

// A lot belongs to its original purchase even when a different order uses
// the stock. Its issued amount is already net of returns and excludes holds.
// Never sum the stock event and its corresponding warehouse history again.
function issuedFromReceipts(basis:WarehouseReceiptBasis,movements:ReturnType<typeof warehouseReceiptMovements>,
 allocations:NonNullable<ReturnType<typeof materialIssuesOnScope>>[number]['allocations'],lots:readonly StockLot[]){
 const {unit}=basis;
 const rows=allocations.map(({quantity},i)=>({id:'original:'+i,quantity:{quantity,unit}}));
 if(basis.kind==='accessories_ready'){
  const key=(r:ReceiptRef)=>r.recordId+':'+r.version;
  const replaced=new Set(movements.flatMap(m=>m.replaces?[key(m.replaces)]:[]));
  const current=new Map(movements.filter(m=>!replaced.has(key(m.original))).map(m=>[key(m.original),m]));
  const sent=new Map<string,bigint>();
  for(const lot of lots){
   const p=lot.product,receipt=current.get(key(p));
   if(!receipt)continue;
   if(!lot.valid||!receipt.valid||basis.resource.kind!=='source'||!belongs(lot.owner,basis.resource.id,basis.materialId)||
     lot.owner.lineId!==basis.lineId||p.supplierId!==basis.supplierId||p.fingerprint!==basis.adoptedRef||
     p.purchase!==unit||receipt.quantity.unit!==unit||!/^\d+(?:\.\d{1,12})?$/.test(p.factor)||!q(p.factor)||stockUnits(receipt.quantity.quantity,p)!==lot.received)return null;
   // A receipt must have a single issuing path, including after correction.
   if(allocations.some(a=>lot.events.some(e=>e.kind==='receipt'&&e.evidence.recordId===a.receipt.recordId&&e.evidence.version===a.receipt.version)))return null;
   sent.set(p.factor,(sent.get(p.factor)??0n)+lot.issued);
  }
  for(const [factor,amount] of sent)rows.push({id:'stock:'+factor,quantity:{unit,quantity:asPurchase(amount,factor)}});
 }
 return rows.length?warehouseReceiptBatches(unit,rows):{unit,quantity:'0'};
}

export function priorPurchaseBalance(purchase:Purchase,history:PreparationMaterialFact[],events:MaterialIssueEvent[],asOf:string,bindings:ReconciliationBinding[]=[],lots:readonly StockLot[]=[]):PriorPurchase{
 const {basis,entry,currentReceipt,...row}=purchase,{unit,materialId,lineId}=basis;
 // A removed material no longer matches the current order. Its exact original
 // receipt remains evidence for history only. Never waive missing proof.
 const original=currentReceipt===undefined?originalReceiptHistory(history,basis.kind):history;
 const movements=warehouseReceiptMovements(original,basis);
 const received=currentReceipt!==undefined?currentReceipt:basis.kind==='fabric_receipt'?
  projectWarehouseReceiptReconciliation({basis,purchase:entry,history:original,movements,bindings,asOf}).received:
  scopedWarehouseReceiptQuantity(basis,movements,asOf);
 const issues=purchaseIssues(events,basis)?.flatMap(issue=>issue.allocations);
 const issued=!issues?null:issuedFromReceipts(basis,movements,issues,lots);
 const balance=warehouseMaterialBalance({unit,invested:{unit,quantity:row.invested},received,productionRequired:null,
  usableAfterOccupancy:null,dispatchRequired:received,dispatched:issued});
 return {...row,materialId,lineId,unit,received:received?.quantity??null,issued:issued?.quantity??null,
  pending:balance.procurementRemaining,unissued:balance.dispatchRemaining};
}

export async function readPriorPurchases(db:PreparationDB,orderId:string,history:PreparationMaterialFact[],current:PreparationMaterialFact,asOf:string,work?:WarehouseReceiptWorkItem[],loadedLots?:readonly StockLot[]){
 // The design preview consumes the same PO rows and verified quantities
 // as the warehouse. It never treats the history-only balance as current.
 const rows:Purchase[]=work?work.filter(item=>item.scopeRef===current.scopeRef).map(item=>({
  name:item.name,recordId:item.purchase.original.recordId,version:item.purchase.original.version,
  invested:item.purchase.invested.quantity,basis:item.basis,entry:item.purchase,currentReceipt:item.received,
 })):priorPurchases(history,current);
 if(!rows.length)return [];
 const issues=await originalMaterialIssueHistory(db,orderId);
 const resources=[...new Map(history.map(fact=>[reconciliationResourceKey(fact.resource),fact.resource])).values()];
 const links=work?new Map<string,ReconciliationBinding[]>():await readWarehouseReceiptReconciliations(db,resources);
 const bindings=[...links.values()].flat();
 const sources=[...new Set(rows.flatMap(({basis})=>basis.kind==='accessories_ready'&&basis.resource.kind==='source'?[basis.resource.id]:[]))];
 const lots=loadedLots??(sources.length?await stockLots(db,{source:sources}):[]);
 return rows.map(row=>priorPurchaseBalance(row,history,issues,asOf,bindings,lots));
}
