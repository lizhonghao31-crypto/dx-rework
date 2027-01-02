import type {PreparationMaterialFact,ProductionReadinessState,WarehouseReceiptOrderView,WarehouseReceiptWorkItem} from '@dx-rework/contracts/production-readiness';
import {canUseOriginalReceipt,materialBasisChanged,sourceHandoverChanged} from './preparation-material-repository.js';
import {businessNow} from '../acceptance-clock/business-time.js';
import {demandForWarehouseReceipt} from './warehouse-instruction-demand.js';
import {productionReceiptGap,scopedWarehouseReceiptQuantity,warehouseMaterialBalance,warehouseReceiptTaskBasis,
 type WarehouseReceiptBasis,type WarehouseReceiptMovement} from './warehouse-material-balance.js';
import {warehouseLegacyReceiptHeads,projectWarehouseReceiptReconciliation,warehouseLegacyQuantityIdentity,type ReconciliationBinding} from './warehouse-receipt-reconciliation-projection.js';
export const warehouseReceiptScopePrefix='warehouse-receipt/';
export const warehouseReceiptScope=(materialId:string,lineId:string|null)=>warehouseReceiptScopePrefix+materialId+'/'+(lineId??'shared');
const receiptKey=(ref:WarehouseReceiptMovement['original'])=>JSON.stringify([ref.recordId,ref.version]);

// Corrections may omit the file. Walk back only along this batch within
// the already authorized history. Never infer a receipt from a name or PO.
function receiptVouchers(history:readonly PreparationMaterialFact[]){
 const facts=new Map(history.filter(row=>row.warehouseReceipt).map(row=>[receiptKey(row),row]));
 return (ref:WarehouseReceiptMovement['original'])=>{
  let current=facts.get(receiptKey(ref));
  while(current?.warehouseReceipt){
   if(current.evidenceIds.length)return current.evidenceIds;
   const prior=current.warehouseReceipt.replaces;
   if(!prior||prior.version>=current.version)break;
   const previous=facts.get(receiptKey(prior));
   if(!previous?.warehouseReceipt||previous.resource.kind!==current.resource.kind||previous.resource.id!==current.resource.id||
    previous.scopeRef!==current.scopeRef||previous.kind!==current.kind||
    previous.warehouseReceipt.materialId!==current.warehouseReceipt.materialId||
    previous.warehouseReceipt.lineId!==current.warehouseReceipt.lineId)break;
   current=previous;
  }
  return [];
 };
}

// A revised material/PO can stop a purchase being actionable. Keep its physical
// receipts readable, never counted against the new scope or offered for edits.
export function priorWarehouseReceipts(history:readonly PreparationMaterialFact[],items:readonly WarehouseReceiptWorkItem[],
 lines:readonly {lineId:string;poNumber?:string|null;color:string}[]):WarehouseReceiptOrderView['history']{
 const vouchers=receiptVouchers(history);
 const excluded=new Set(items.flatMap(item=>item.activeBatches.map(batch=>receiptKey(batch.ref))));
 for(const row of history)if(row.warehouseReceipt?.replaces)excluded.add(receiptKey(row.warehouseReceipt.replaces));
 return history.flatMap(row=>{
  const receipt=row.warehouseReceipt;
  if(!receipt||!row.occurredAt||excluded.has(receiptKey(row)))return [];
  const quantity=row.quantities.find(q=>q.materialId===receipt.materialId&&q.lineId===receipt.lineId);
  if(!quantity)return [];
  const line=receipt.lineId?lines.find(line=>line.lineId===receipt.lineId):null;
  const scope=receipt.lineId?[line?.poNumber,line?.color].filter(Boolean).join(' · ')||'原 PO':'共享物料';
  return [{ref:{recordId:row.recordId,version:row.version},name:quantity.name,scope,occurredAt:row.occurredAt,
   quantity:{quantity:receipt.quantity,unit:receipt.unit},evidenceIds:vouchers(row)}];
 });
}

export function warehouseReceiptMovements(history:readonly PreparationMaterialFact[],basis:WarehouseReceiptBasis):WarehouseReceiptMovement[]{
 const scope=warehouseReceiptScope(basis.materialId,basis.lineId);
 const retired=basis.kind==='accessories_ready'&&history.some(f=>f.retiredStockIds?.includes(basis.materialId));
 return history.filter(row=>row.kind===basis.kind&&row.scopeRef===scope&&row.resource.kind===basis.resource.kind&&row.resource.id===basis.resource.id)
  .sort((left,right)=>left.version-right.version).flatMap(fact=>{
   const evidence=fact.warehouseReceipt;
   if(!evidence||evidence.kind!==basis.kind||evidence.materialId!==basis.materialId||evidence.lineId!==basis.lineId||
    evidence.scopeRef!==basis.scopeRef||evidence.supplierId!==basis.supplierId||evidence.materialFingerprint!==basis.adoptedRef)return [];
   return [{basis:{...basis,unit:evidence.unit},original:{recordId:fact.recordId,version:fact.version},
    ...(evidence.replaces?{replaces:evidence.replaces}:{}),quantity:{unit:evidence.unit,quantity:evidence.quantity},
    occurredAt:fact.occurredAt,valid:fact.valid||retired&&fact.invalidReasons.length===1&&fact.invalidReasons[0]===materialBasisChanged}];
  });
}

function receivedAtBasis(fact:PreparationMaterialFact){
 // The native preparation reader set valid using the captured material basis.
 // Old facts without that stored basis remain original history, not proven
 // contributions to a changed current material specification.
 return typeof (fact as PreparationMaterialFact&{materialBasis?:unknown}).materialBasis==='string';
}

function matchingOriginalQuantity(fact:PreparationMaterialFact,basis:WarehouseReceiptBasis){
 return fact.quantities.some(row=>row.quantity>0&&(!row.materialId||row.materialId===basis.materialId)&&
  (!row.lineId||!basis.lineId||row.lineId===basis.lineId));
}
function mayOverlapOriginalReceipt(fact:PreparationMaterialFact|undefined,basis:WarehouseReceiptBasis,asOf:string){
 if(!fact?.valid||!fact.occurredAt||!Number.isFinite(Date.parse(fact.occurredAt))||Date.parse(fact.occurredAt)>Date.parse(asOf)||
   !['ready','partial'].includes(fact.state))return false;
 // A positive original amount with unknown material, shared/unknown PO, or
 // mismatched units can still refer to the same pieces. Never silently add it
 // or presume a conversion. A different exact material or PO cannot overlap.
 return matchingOriginalQuantity(fact,basis);
}

export function deriveWarehouseReceiptWork(original:Pick<ProductionReadinessState,'history'|'facts'|'lines'>,asOf=businessNow().toISOString(),demand?:Parameters<typeof demandForWarehouseReceipt>[0],bindings?:readonly ReconciliationBinding[]):WarehouseReceiptWorkItem[]{
 const projections=new Map<WarehouseReceiptWorkItem,Parameters<typeof projectWarehouseReceiptReconciliation>[0]>();
 // The current plan omits removed lines. Reconstruct a missing delivery
 // only from its last actual purchase, never from its former estimate.
 const retired=original.history.flatMap(i=>{
  if(!i.retiredStockIds?.length)return [];
  const visible=original.facts.find(f=>f.recordId===i.recordId&&f.version===i.version);
  const quantities=i.quantities.filter(q=>q.materialId&&i.retiredStockIds!.includes(q.materialId)&&
   !visible?.quantities.some(v=>v.materialId===q.materialId&&v.lineId===q.lineId));
  return quantities.length?[{...i,quantities}]:[];
 });
 const vouchers=bindings?receiptVouchers(original.history):null;
 const items=[...original.facts,...retired].flatMap(investment=>{
  if(investment.kind!=='material_investment'||!investment.investmentScopeBasis)return [];
  const scope=investment.investmentScopeBasis;
  const matches=(fact:PreparationMaterialFact)=>fact.kind==='design_handover'&&fact.scopeRef===investment.scopeRef&&
   fact.resource.kind===investment.resource.kind&&fact.resource.id===investment.resource.id&&fact.state==='ready'&&
   fact.recordId===scope.handoverRecordId&&fact.version===scope.handoverVersion&&fact.investmentScopeBasis?.fingerprint===scope.fingerprint;
  const current=original.facts.find(row=>row.kind==='design_handover'&&row.scopeRef===investment.scopeRef);
  if(!current)return [];
  const carried=current.valid&&current.state==='ready'&&current.recordId===scope.handoverRecordId&&
   current.resource.kind===investment.resource.kind&&current.resource.id===investment.resource.id;
  const originalVersion=(fact:PreparationMaterialFact)=>fact.valid||fact.invalidReasons.length>0&&
   fact.invalidReasons.every(reason=>reason===sourceHandoverChanged||reason==='设计交接所引用的本单制单资料已有新版本');
  // Compare the purchase line, not the order-wide fingerprint. A changed
  // sibling must not retire this PO or reopen an unrelated physical delivery.
  const currentHandover=original.facts.find(fact=>matches(fact)&&(fact.valid||fact.preorderApplicability))??
   original.history.find(fact=>matches(fact)&&(fact.preorderApplicability||carried&&originalVersion(fact)));
  return investment.quantities.flatMap(row=>{
   const former=!!row.materialId&&investment.retiredStockIds?.includes(row.materialId);
   const unchanged=!!row.materialId&&canUseOriginalReceipt(current,row.materialId);
   const handover=currentHandover??(former||unchanged?original.history.find(f=>matches(f)&&originalVersion(f)):undefined);
   if(!handover)return [];
   if(!row.materialId||row.lineId&&!original.lines.some(line=>line.lineId===row.lineId)||
    !former&&handover.preorderApplicability&&handover.preorderApplicability.originalFingerprints[row.materialId]!==scope.materialFingerprints[row.materialId])return [];
   const materials=handover.handoverMaterials?.filter(material=>material.materialId===row.materialId)??[];
   if(materials.length!==1||!materials[0]?.category)return [];
   const material=materials[0];
   if(unchanged&&!former){
    // A stale handover may carry only the actual purchase scope. Never
    // distribute shared receipts or substitute another line of the same colour.
    const range=material.productionLineIds??scope.approvedPoLineIds?.[row.materialId];
    if(range){
     const selected=original.lines.filter(line=>range.includes(line.lineId));
     if(selected.length!==range.length||(row.lineId?!range.includes(row.lineId):selected.length!==original.lines.length))return [];
    }else if(row.lineId&&material.garmentColor&&!original.lines.some(line=>line.lineId===row.lineId&&line.color===material.garmentColor))return [];
   }
   if(!former&&current.version!==handover.version&&!handover.preorderApplicability){
    if((!carried&&!unchanged)||current.investmentScopeBasis?.materialFingerprints[row.materialId]!==scope.materialFingerprints[row.materialId])return [];
    const next=current.handoverMaterials?.find(item=>item.materialId===row.materialId);
    if(!next||next.supplierId!==material.supplierId||next.garmentColor!==material.garmentColor||next.quantityUnit!==material.quantityUnit)return [];
   }
   const kind=material.category==='辅料'?'accessories_ready' as const:'fabric_receipt' as const;
   const basis={resource:investment.resource,kind,scopeRef:investment.scopeRef,materialId:row.materialId,lineId:row.lineId,
    adoptedRef:scope.materialFingerprints[row.materialId]??'',supplierId:material.supplierId??null,unit:row.unit};
   const purchase=warehouseReceiptTaskBasis(basis,investment);
   if(!purchase)return [];
   const receipt=original.facts.find((fact):fact is PreparationMaterialFact&{kind:typeof kind}=>fact.kind===kind&&fact.scopeRef===basis.scopeRef&&
    fact.resource.kind===basis.resource.kind&&fact.resource.id===basis.resource.id&&receivedAtBasis(fact));
   const raw=warehouseReceiptMovements(original.history,basis);
   const receiptScope=warehouseReceiptScope(basis.materialId,basis.lineId);
   const receiptVersion=original.history.reduce((version,row)=>row.warehouseReceipt&&row.kind===basis.kind&&
    row.scopeRef===receiptScope&&row.resource.kind===basis.resource.kind&&row.resource.id===basis.resource.id?Math.max(version,row.version):version,0);
   const typedBalance=raw.length?scopedWarehouseReceiptQuantity(basis,raw,asOf):null;
   const replaced=new Set(raw.flatMap(row=>row.replaces?[receiptKey(row.replaces)]:[]));
   const activeBatches=typedBalance?raw.flatMap(row=>row.occurredAt&&!replaced.has(receiptKey(row.original))?
    [{ref:row.original,quantity:row.quantity,occurredAt:row.occurredAt,
     ...(vouchers?{evidenceIds:vouchers(row.original)}:{}),
    }]:[]):[];
   // An unrelated PO or a quantityless status cannot suppress this exact
   // batch. Keep genuinely overlapping old physical quantities unresolved.
   const received=mayOverlapOriginalReceipt(receipt,basis,asOf)?null:typedBalance;
   const productionRequired=demandForWarehouseReceipt(demand,basis,original.lines);
   const balance=warehouseMaterialBalance({unit:basis.unit,invested:purchase.invested,received,productionRequired,
    usableAfterOccupancy:null,dispatchRequired:null,dispatched:null});
   const po=original.lines.find(line=>line.lineId===row.lineId);
   const item:WarehouseReceiptWorkItem={...(po?{poNumber:po.poNumber??null,poColor:po.color}:{}),kind,materialId:basis.materialId,name:material.name,scopeRef:basis.scopeRef,lineId:basis.lineId,
    ...(kind==='accessories_ready'?{productionReceiptGap:productionReceiptGap(basis.unit,productionRequired,received)}:{}),
    supplier:material.supplier||null,basis,purchase,received,productionRequired,balance,receiptVersion,activeBatches};
   if(bindings&&kind==='fabric_receipt'){
    const input={basis,purchase,history:original.history,movements:raw,bindings,asOf};
    projections.set(item,input);
    item.reconciliation=projectWarehouseReceiptReconciliation(input);
   }
   // The version is a concurrency token, including older suppliers. Only
   // current-scope movements and possibly overlapping legacy receipts count here.
   if(!raw.length&&!item.reconciliation?.pending.length&&!item.reconciliation?.nativeNeedsReview&&
    !warehouseLegacyReceiptHeads(original.history,basis).some(f=>
     (f.state==='ready'||f.state==='partial')&&matchingOriginalQuantity(f,basis)))
    item.noReceiptYet=true;
   return [item];
  });
 });
 // Every candidate uses the same authorized order snapshot. Only a currently
 // proven attribution for another exact item may remove an ambiguous legacy row.
 const verifiedOwner=new Map<string,WarehouseReceiptWorkItem>();
 for(const item of items)for(const row of item.reconciliation?.confirmed??[])
  verifiedOwner.set(warehouseLegacyQuantityIdentity(row.ref,row.quantityRowKey),item);
 for(const [item,input] of projections){
  const attributedElsewhere=new Set(item.reconciliation?.pending.flatMap(row=>{
   const identity=warehouseLegacyQuantityIdentity(row.ref,row.quantityRowKey),owner=verifiedOwner.get(identity);
   return owner&&owner!==item?[identity]:[];
  }));
  if(attributedElsewhere.size)item.reconciliation=projectWarehouseReceiptReconciliation({...input,attributedElsewhere});
 }
 return items;
}

/** Existing typed correction choices are left intact in the warehouse panel.
 * Current consumers can read the common totals separately from those actions. */
export function warehouseReceiptCommonView(item:WarehouseReceiptWorkItem,scopesCurrent:boolean):WarehouseReceiptWorkItem{
 const received=scopesCurrent?item.reconciliation?.received??null:null;
 const result={...item};
 if(!scopesCurrent)delete result.noReceiptYet;
 return {...result,received,balance:warehouseMaterialBalance({unit:item.basis.unit,invested:item.purchase.invested,
  received,productionRequired:item.productionRequired,usableAfterOccupancy:null,dispatchRequired:null,dispatched:null})};
}
