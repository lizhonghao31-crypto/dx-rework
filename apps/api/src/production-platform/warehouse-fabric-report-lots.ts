import type {BulkFabricBatchRef,BulkPreparationSheet} from '@dx-rework/contracts/bulk-preparation';
import type {PreparationResource} from '@dx-rework/contracts/production-readiness';
import {currentPreparationMaterials,preparationContext,preparationHash,preparationMaterialHistory,type PreparationDB} from './preparation-material-repository.js';
import {deriveWarehouseReceiptWork,warehouseReceiptCommonView,warehouseReceiptMovements} from './warehouse-receipt-projection.js';
import {productionMaterialScopes} from "./production-change-scope.js";
import {currentDevelopmentMaterialRow} from './development-current-materials.js';
import {fabricInspectionRanges} from './warehouse-fabric-inspection-eligibility.js';
import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import {readWarehouseReceiptReconciliations,reconciliationResourceKey} from './warehouse-receipt-reconciliation-repository.js';
import {readWarehouseCutover,type WarehouseCutover,warehouseCutoverPaused,warehouseCutoverResources,warehouseCutoverScopesCurrent} from './warehouse-receipt-cutover-repository.js';

export async function readWarehouseFabricReceiptBasis(db:PreparationDB,resource:PreparationResource,asOf:string,preview=false,cutoverAsOf=asOf){
 const ctx=await preparationContext(db,resource),history=await preparationMaterialHistory(db,ctx);
 const lines=ctx.lines.map(line=>({lineId:String(line.line_id),orderQuantity:Number(line.order_quantity),color:String(line.color)}));
 const facts=currentPreparationMaterials(history,ctx.orderId);
 const subject=ctx.orderId?{kind:'order' as const,id:ctx.orderId}:resource;
 const cutover=await readWarehouseCutover(db,subject,ctx.sourceId);
 const resources=warehouseCutoverResources(subject,ctx.sourceId);
 const proof=preview||cutover?await readWarehouseReceiptReconciliations(db,resources):null;
 const bindings=proof?resources.flatMap(scope=>proof.get(reconciliationResourceKey(scope))??[]):undefined;
 const work=deriveWarehouseReceiptWork({history,facts,lines},cutover?cutoverAsOf:asOf,undefined,bindings).filter(item=>item.kind==='fabric_receipt');
 const scopesCurrent=!cutover||warehouseCutoverScopesCurrent(work,cutover);
 return {ctx,lines,facts,work,cutover,scopesCurrent,history};
}

export const receiptId=(ref:BulkFabricBatchRef)=>JSON.stringify([ref.materialId,ref.lineId??null,ref.receipt.recordId,ref.receipt.version,ref.quantityRowKey??null]);

/** Procurement and adoption are independent. A cutover enables shared
 * receipt evidence, never preparation authority, quality or publication. */
export function readWarehouseFabricInspection(db:PreparationDB,orderId:string,inspectionAt:string,asOf:string){
 return fabricInspection(db,{kind:'order',id:orderId},inspectionAt,asOf);
}

// Preview only. Keep the source receipt identity and resolve the same material
// eligibility against proposed colours without creating or reassigning any PO.
export async function preorderFabricArrivals(db:PreparationDB,sourceId:string,asOf:string,lines:{lineId:string;color:string}[]){
 const inspection=await fabricInspection(db,{kind:'source',id:sourceId},asOf,asOf,lines);
 if(!inspection)return [];
 const {fabricArrivals}=await import('./warehouse-plan-facts.js');
 return fabricArrivals(inspection.evidence,lines.map(line=>({line_id:line.lineId})),inspection.applicableLines);
}

async function fabricInspection(db:PreparationDB,resource:PreparationResource,inspectionAt:string,asOf:string,proposed?:{lineId:string;color:string}[]):Promise<{evidence:NonNullable<NonNullable<BulkPreparationSheet['fabric']>['warehouseInspection']>;applicableLines:Record<string,string[]>;scopes:Set<string>;byScope:Map<string,string>;cutover:WarehouseCutover|null;coverage:(ref:BulkFabricBatchRef,at:string)=>BulkFabricBatchRef[]}|null>{
 const cutoff=Date.parse(inspectionAt),now=Date.parse(asOf);
 const point=Number.isFinite(cutoff)&&Number.isFinite(now)?new Date(Math.min(cutoff,now)).toISOString():asOf;
 const basis=await readWarehouseFabricReceiptBasis(db,resource,asOf,false,point);
 const {ctx,facts,work,cutover,scopesCurrent,history}=basis;
 if(proposed&&ctx.orderId)return null;
 const lines=proposed??basis.lines;
 const handover=facts.find(fact=>fact.kind==='design_handover'&&fact.scopeRef==='whole');
 if(!cutover&&!ctx.source?.workbench_generated_number&&!handover?.investmentScopeBasis?.preorder)return null;
 const document=ctx.sourceId?await currentDevelopmentMaterialRow(db,ctx.sourceId):null;
 const sourceMaterials=(document?.document.materials??[]) as DevelopmentMaterial[];
 const materials=cutover&&(!sourceMaterials.length||handover?.orderInstructionVersion!=null)
  ?(handover?.handoverMaterials??[]):sourceMaterials;
 const ranges=ctx.sourceId?await productionMaterialScopes(db,ctx.sourceId,ctx.orderId):{};
 const investment=facts.find(f=>f.kind==='material_investment'&&f.scopeRef==='whole'&&f.valid);
 const approved=investment?.investmentScopeBasis?.approvedPoLineIds;
 const required=materials.flatMap(material=>material.materialId&&material.category!=='辅料'&&material.name.trim()?[{
  materialId:material.materialId,name:material.name,
  poLineIds:ranges[material.materialId]??approved?.[material.materialId]??
   lines.filter(line=>!material.garmentColor||line.color===material.garmentColor).map(line=>line.lineId),
 }]:[]);
 const candidates=cutover?work.map(row=>({...warehouseReceiptCommonView(row,scopesCurrent),
  activeBatches:row.reconciliation?.activeBatches??[]})):work;
 const {evidence:eligible,lots:scoped,ranges:scopes}=fabricInspectionRanges(required,candidates,point);
 const lots=scoped.flatMap(item=>item.activeBatches
  .map(batch=>({materialId:item.materialId,lineId:item.lineId,receipt:batch.ref,
   ...('quantityRowKey' in batch&&typeof batch.quantityRowKey==='string'?{quantityRowKey:batch.quantityRowKey}:{}),
   supplier:candidates.find(row=>row.materialId===item.materialId&&row.lineId===item.lineId)?.supplier??'',
   name:item.name,quantity:batch.quantity,occurredAt:batch.occurredAt})));
 const first=lots.filter(lot=>scoped.some(item=>item.received&&item.materialId===lot.materialId&&item.lineId===lot.lineId))
  .sort((a,b)=>Date.parse(a.occurredAt)-Date.parse(b.occurredAt)||receiptId(a).localeCompare(receiptId(b)))[0];
 const paused=cutover&&(cutover.mode==='safe_read'||!scopesCurrent);
 const evidence=cutover?{...eligible,eligible:scopesCurrent&&eligible.eligible,
  reasons:!scopesCurrent?['原采购范围已变化，保持安全读取并核对原件',...eligible.reasons]:eligible.reasons,
  firstReceiptAt:scopesCurrent?first?.occurredAt??null:null,
  firstReceiptRef:scopesCurrent&&first?first.receipt:null,
  cutover:{generation:cutover.generation,mode:paused?'safe_read' as const:'active' as const},
  basisRevision:preparationHash({generation:cutover.generation,scope:work.map(row=>row.reconciliation?.basisRevision).sort()}),lots,
  ...(paused?{writePaused:warehouseCutoverPaused}:{}) }:{...eligible,lots};
 // A report records what was present when it was signed. Quality attaches
 // to the adopted fabric. Never turn its historical quantity into stock.
 const identity=(item:typeof work[number])=>JSON.stringify([item.materialId,item.basis.adoptedRef,item.basis.supplierId,item.basis.unit]);
 const byScope=new Map(work.map(item=>[JSON.stringify([item.materialId,item.lineId]),identity(item)]));
 const coverage=(ref:BulkFabricBatchRef,at:string)=>{
  if(!evidence.eligible)return [];
  const active=resolveInspectionLot(lots,ref,at);
  const sources=work.filter(item=>{
   if(item.materialId!==ref.materialId||ref.lineId!==undefined&&ref.lineId!==item.lineId)return false;
   if(active)return active.lineId===item.lineId;
   if(ref.quantityRowKey)return false;
   // A superseded native receipt still proves which fabric was examined.
   // Match the original supplier, material fingerprint and unit as well.
   return warehouseReceiptMovements(history,item.basis).some(receipt=>receipt.valid&&receipt.quantity.unit===item.basis.unit&&
    receipt.original.recordId===ref.receipt.recordId&&receipt.original.version===ref.receipt.version&&
    receipt.occurredAt&&Date.parse(receipt.occurredAt)<=Date.parse(at)&&Number(receipt.quantity.quantity)>0);
  });
  if(sources.length!==1)return [];
  const key=identity(sources[0]!);
  return lots.filter(lot=>byScope.get(JSON.stringify([lot.materialId,lot.lineId]))===key)
   .map(({materialId,lineId,receipt,quantityRowKey})=>({materialId,lineId,receipt,...(quantityRowKey?{quantityRowKey}:{})}));
 };
 return {evidence,scopes,byScope,cutover,coverage,applicableLines:Object.fromEntries(required.map(row=>[row.materialId,row.poLineIds]))};
}

type Lot=NonNullable<NonNullable<NonNullable<BulkPreparationSheet['fabric']>['warehouseInspection']>['lots']>[number];
export function resolveInspectionLot(lots:readonly Lot[],requested:BulkFabricBatchRef,at:string){
 const matches=lots.filter(row=>row.materialId===requested.materialId&&
  (requested.lineId===undefined||requested.lineId===row.lineId)&&row.receipt.recordId===requested.receipt.recordId&&
  row.receipt.version===requested.receipt.version&&row.quantityRowKey===requested.quantityRowKey&&Date.parse(row.occurredAt)<=Date.parse(at));
 if(matches.length!==1)return null;
 const {materialId,lineId,receipt,quantityRowKey}=matches[0]!;
 return {materialId,lineId:lineId??null,receipt,...(quantityRowKey?{quantityRowKey}:{})};
}
export function validInspectionSelection(lots:readonly Lot[],refs:readonly BulkFabricBatchRef[],at:string){
 const selected=refs.map(ref=>resolveInspectionLot(lots,ref,at));
 return selected.length>0&&selected.every(row=>row!==null)&&new Set(selected.map(receiptId)).size===selected.length;
}

/** For the current report always recheck the exact original, applicable
 * versions. Historical physical timestamps alone do not redeem invalid lots. */
export async function warehouseFabricReportLots(db:PreparationDB,orderId:string,refs:readonly BulkFabricBatchRef[],inspectedAt:string,asOf:string){
 const cutoff=Date.parse(inspectedAt);
 if(!Number.isFinite(cutoff)||!refs.length||new Set(refs.map(receiptId)).size!==refs.length)return null;
 const {work,cutover,scopesCurrent}=await readWarehouseFabricReceiptBasis(db,{kind:'order',id:orderId},asOf);
 if(cutover&&!scopesCurrent)return null;
 const selected=[];
 for(const requested of refs){
  const candidates=work.filter(item=>item.materialId===requested.materialId&&
   (requested.lineId===undefined||item.lineId===requested.lineId)).flatMap(item=>
    (cutover?item.reconciliation?.activeBatches??[]:item.activeBatches).filter(batch=>
     batch.ref.recordId===requested.receipt.recordId&&batch.ref.version===requested.receipt.version&&
     ('quantityRowKey' in batch?batch.quantityRowKey:undefined)===requested.quantityRowKey&&Date.parse(batch.occurredAt)<=cutoff&&Number(batch.quantity.quantity)>0)
    .map(batch=>({...batch,lineId:item.lineId})));
  if(candidates.length!==1)return null;
  selected.push({materialId:requested.materialId,lineId:candidates[0]!.lineId,receipt:candidates[0]!.ref,actualAt:candidates[0]!.occurredAt});
 }
 return selected;
}
