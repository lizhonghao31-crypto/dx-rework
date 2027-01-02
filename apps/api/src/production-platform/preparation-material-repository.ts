import {readPurchaseReceipts} from './purchase-receipts.js';
import {freezeStockPurchases} from './accessory-stock-plan.js';
import type {PurchasePlan} from '@dx-rework/contracts/production-readiness';
import {approvedPurchaseLineIds,verifyPurchase,purchasePlan,purchaseSchema} from './purchase-plan.js';
import {warehouseReceiptBatches} from './warehouse-material-balance.js';
import {ApplicationError} from '../platform/errors.js';
import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {PreparationMaterialFact,PreparationMaterialKind,PreparationResource,PreparationMaterialRecord,MaterialInvestmentScopeBasis,WarehouseReceiptBatchEvidence} from '@dx-rework/contracts/production-readiness';
import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import type {InstructionDocument} from '@dx-rework/contracts/production-instruction';
import {PREPARATION_RULE_VERSION,preparationInvestmentRowKey as investmentRowKey} from '@dx-rework/contracts/production-readiness';
import {businessNow,acceptanceBusinessContext} from '../acceptance-clock/business-time.js';
import {digitalNotFound} from './access-policy.js';
import {productionMaterialScopes} from "./production-change-scope.js";
import {currentDevelopmentMaterialRow} from './development-current-materials.js';
import {originalPreorderDemandBalance,PREORDER_APPLICABILITY_EVENT,projectPreorderInvestmentApplicability,readPreorderApplicabilityProofs} from './preorder-investment-evidence.js';
import type {DevelopmentDocument} from '@dx-rework/contracts/digital-development';

export type PreparationDB=Pick<Pool|PoolClient,'query'>;
export const preparationHash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
type LegacyReceiptMaterial=Pick<DevelopmentMaterial,'category'|'materialId'|'name'|'color'|'specification'|'width'|'weight'|'composition'>;

/** Keep the stored pre-batch receipt fingerprint format for old records. */
export function legacyPreparationMaterialFingerprint(
 kind:'fabric_receipt'|'accessories_ready',
 developmentMaterials:readonly LegacyReceiptMaterial[]|null|undefined,
 instructionAccessories:readonly InstructionDocument['accessories'][number][]|null|undefined,
){
 const materials=(developmentMaterials??[]).filter(material=>kind==='fabric_receipt'?material.category!=='辅料':material.category==='辅料')
  .map(material=>[material.materialId,material.name,material.color,material.specification,material.width,material.weight,material.composition])
  .sort((left,right)=>String(left[0]).localeCompare(String(right[0])));
 return preparationHash({materials,accessories:kind==='accessories_ready'?instructionAccessories??null:null});
}

export const preparationIso=(value:Date|string|null|undefined)=>value?new Date(value).toISOString():null;
export async function preparationAvailable(db:PreparationDB){return Boolean((await db.query("SELECT to_regclass('digital_preparation_material_versions') AS relation")).rows[0]?.relation);}
export async function preparationContext(db:PreparationDB,resource:PreparationResource){
 const order=(resource.kind==='order'?(await db.query('SELECT * FROM digital_production_orders WHERE production_order_id=$1',[resource.id])):(await db.query('SELECT * FROM digital_production_orders WHERE source_id=$1',[resource.id]))).rows[0]??null;
 if(resource.kind==='order'&&!order)digitalNotFound();
 const sourceId=resource.kind==='source'?resource.id:order?.source_id??null;
 const source=sourceId?(await db.query('SELECT * FROM digital_production_sources WHERE source_id=$1',[sourceId])).rows[0]??digitalNotFound():null;
 const lines=order?(await db.query('SELECT line_id,color,coalesce(po_number,formal_style_no) AS po_number,quantity.order_quantity FROM digital_production_po_lines p CROSS JOIN LATERAL (SELECT coalesce(sum(quantity),0)::int AS order_quantity FROM digital_production_po_sizes s WHERE s.line_id=p.line_id) quantity WHERE production_order_id=$1 ORDER BY position',[order.production_order_id])).rows:[];
 return {resource,order,source,sourceId,orderId:(order?.production_order_id as string|undefined)??null,lines};
}
export async function preparationAdoption(db:PreparationDB,resource:PreparationResource){
 return await preparationAvailable(db)?(await db.query('SELECT * FROM digital_preparation_rule_adoptions WHERE resource_kind=$1 AND resource_id=$2 ORDER BY revision DESC LIMIT 1',[resource.kind,resource.id])).rows[0]??null:null;
}
export async function enrollPreparation(db:PreparationDB,resource:PreparationResource,actorId:string,creationEventId:string){
 if(!await preparationAvailable(db)||await preparationAdoption(db,resource))return;
 await db.query(`INSERT INTO digital_preparation_rule_adoptions(adoption_id,resource_kind,resource_id,revision,rule_version,basis_revision,reason,standards,acknowledged_by,adopted_by,creation_event_id,business_time)
  VALUES($1,$2,$3,1,$4,$5,$6,$7,$8,$8,$9,$10)`,[randomUUID(),resource.kind,resource.id,PREPARATION_RULE_VERSION,`creation:${creationEventId}`,'新建档案采用本次产前规则；没有补造物料、批复或完成事实',JSON.stringify({draftMinutes:1440,finalMinutes:1440}),actorId,creationEventId,JSON.stringify({now:businessNow().toISOString(),scenarioId:acceptanceBusinessContext()?.scenarioId??null})]);
}
type InvestmentMaterial=Pick<DevelopmentMaterial,'materialId'|'category'|'name'|'quantity'|'color'|'specification'|'supplier'>
 &Partial<Pick<DevelopmentMaterial,'width'|'weight'|'composition'|'supplierReference'|'quantityUnit'|'garmentColor'|'unitBasis'>>
 &{instructionSpecifications?:readonly string[]};

export function instructionInvestmentMaterials(document:Pick<InstructionDocument,'fabrics'|'accessories'|'fabricType'|'composition'>):InvestmentMaterial[]{
 return [
  ...document.fabrics.filter(row=>row.name.trim()).map(row=>{
   const colors=Object.entries(row.colors).filter(([,color])=>Boolean(color)).sort(([a],[b])=>a.localeCompare(b,'en'));
   return {materialId:row.id,category:'主布' as const,name:row.name,quantity:'',
    color:colors.map(([,color])=>color).join(' / '),specification:row.part,supplier:'',
    // The native instruction stores width and weight in the fabric remarks.
    instructionSpecifications:[document.fabricType,document.composition,row.remarks,JSON.stringify(colors)]};
  }),
  ...document.accessories.filter(row=>row.name.trim()).map(row=>({materialId:row.id,category:'辅料' as const,name:row.name,quantity:'',
   color:row.materialColor,specification:row.specification,supplier:'',
   instructionSpecifications:[row.group,row.garmentColors,row.category,row.part,row.consumption]})),
 ];
}

export async function directInvestmentInstruction(db:PreparationDB,orderId:string){
 return (await db.query<{version:number;document:InstructionDocument}>(
  'SELECT version,document FROM digital_instruction_documents WHERE production_order_id=$1 AND version>0',[orderId])).rows[0]??null;
}

export function preparationInvestmentScope(materials:readonly InvestmentMaterial[],origin:'source'|'instruction'='source'){
 const rows=materials.filter(row=>row.name.trim()&&(origin==='instruction'||row.quantity.trim()||row.quantityUnit?.trim()&&row.supplierReference))
  .map(row=>[row.materialId,row.category,row.name,row.quantity,row.color,row.specification,row.supplier,
   ...(origin==='source'?[row.width??'',row.weight??'',row.composition??'',...(row.unitBasis?[JSON.stringify([row.unitBasis.purchase,row.unitBasis.stock,row.unitBasis.usage,row.unitBasis.stockPerPurchase,row.unitBasis.usagePerStock])]:[])]:row.instructionSpecifications??[])] as const)
  .sort((a,b)=>a[0].localeCompare(b[0],'en'));
 return {rows,fingerprint:preparationHash(rows),fabric:rows.some(row=>row[1]==='主布'||row[1]==='配布'),accessories:rows.some(row=>row[1]==='辅料')};
}
// Retain the original row hash on an unchanged handover. The old hash
// omitted garment colour, so a different physical scope must never inherit it.
// Receipts, reconciliation, issue allocations and frozen inspection references
// already carry the adopted row fingerprint end to end.
export const colourScopeFingerprint=(original:string,colour:string)=>preparationHash([original,'garmentColor',colour]);
export function handoverMaterialFingerprint(row:ReturnType<typeof preparationInvestmentScope>['rows'][number],
 material:InvestmentMaterial,history:readonly PreparationMaterialFact[]){
 const original=preparationHash(row),colour=material.garmentColor??'';
 const prior=history.filter(fact=>fact.kind==='design_handover'&&fact.resource.kind==='source'&&
  fact.investmentScopeBasis?.materialIds.includes(row[0]));
 for(const fact of prior){
  const held=fact.handoverMaterials?.find(item=>item.materialId===row[0]);
  if(held&&((held.garmentColor??'')!==colour||fact.investmentScopeBasis?.materialFingerprints[row[0]]===colourScopeFingerprint(original,colour)))
   return colourScopeFingerprint(original,colour);
 }
 return original;
}
/** A physical batch belongs to the original invested material, not to every
 * accessory in the current instruction. Source batches keep that origin when
 * carried into the formal order. Actual changes to that same material still
 * exclude the old batch from the current scope. */
export function warehouseReceiptMaterialCurrent(kind:PreparationResource['kind'],evidence:Pick<WarehouseReceiptBatchEvidence,'materialId'|'supplierId'|'materialFingerprint'>,
 source:readonly InvestmentMaterial[]|null,instruction:InstructionDocument|null){
 const rows=(kind==='source'?source:instruction?instructionInvestmentMaterials(instruction):null)?.filter(row=>row.materialId===evidence.materialId);
 if(rows?.length!==1)return false;
 if((rows[0]?.supplierReference?.supplierId??null)!==evidence.supplierId)return false;
 const row=preparationInvestmentScope(rows,kind==='source'?'source':'instruction').rows[0];
 if(!row)return false;
 const original=preparationHash(row);
 return original===evidence.materialFingerprint||kind==='source'&&
  colourScopeFingerprint(original,rows[0]!.garmentColor??'')===evidence.materialFingerprint;
}
// The legacy fingerprint contains only the supplier label. Resolve the
// original physical identity by its exact handover, never by the latest label.
export function investedMaterialsSql(alias:'i'|'m'){
 return `(SELECT old.body->'handoverMaterials' FROM digital_preparation_material_versions old
  WHERE old.kind='design_handover' AND old.resource_id=${alias}.resource_id AND old.resource_kind=${alias}.resource_kind
   AND old.record_id=(${alias}.body#>>'{investmentScopeBasis,handoverRecordId}')::uuid
   AND old.version=(${alias}.body#>>'{investmentScopeBasis,handoverVersion}')::integer)`;
}
type PhysicalBasis=Pick<PreparationMaterialFact,'investmentScopeBasis'|'handoverMaterials'>;
export function preparationInvestmentComplete(handover:(PhysicalBasis&Pick<PreparationMaterialFact,'preorderApplicability'>&{purchaseOutstanding?:boolean})|undefined,
 investment:(PhysicalBasis&Pick<PreparationMaterialFact,'state'|'valid'|'quantities'|'investmentMaterialOccurrences'>)|undefined){
 if(investment?.state!=='ready'||!investment.valid||handover?.purchaseOutstanding)return false;
 if(!handover?.investmentScopeBasis?.purchasePlan&&Object.entries(handover?.preorderApplicability?.quantityDemand??{}).some(([id,row])=>
  originalPreorderDemandBalance(row.requested,row.unit,investment.quantities.filter(quantity=>quantity.materialId===id))?.remaining!=='0'))return false;
 const required=handover?.investmentScopeBasis?.materialIds;
 if(required){
  const changed=physicalScopeChanges(investment,handover);
  if(required.some(id=>changed.has(id)))return false;
 }
 return !required||required.length>0&&required.every(id=>investment.quantities.some(row=>row.materialId===id)
  &&investment.investmentMaterialOccurrences?.[id]?.fingerprint===handover!.investmentScopeBasis!.materialFingerprints[id]);
}

/** Version-only changes do not invalidate an explicitly handed-over preorder.
 * A different material set always requires an additional real handover. */
export function preparationHandoverCurrent(handover:Pick<PreparationMaterialFact,'handoverMaterials'|'sourceDocumentVersion'|'orderInstructionVersion'|'investmentScopeBasis'|'preorderApplicability'>,
 document:{version:number;materials:readonly InvestmentMaterial[]}|null,origin:'source'|'instruction'='source'){
 const version=origin==='source'?handover.sourceDocumentVersion:handover.orderInstructionVersion;
 if(!document)return origin==='instruction'&&version===undefined;
 if(origin==='source'&&version!==document.version&&handover.preorderApplicability?.sourceVersion===document.version)return handover.preorderApplicability.full;
 if(origin==='source'&&version!==document.version&&handover.handoverMaterials?.some(held=>{
  if(!held.materialId||!handover.investmentScopeBasis?.materialIds.includes(held.materialId))return false;
  const current=document.materials.find(row=>row.materialId===held.materialId);
  return !current||held.quantityUnit!==undefined&&held.quantityUnit!==(current.quantityUnit??'')||
   held.garmentColor!==undefined&&held.garmentColor!==(current.garmentColor??'')||
   (held.supplierId??null)!==(current.supplierReference?.supplierId??null);
 }))return false;
 return version===document.version||Boolean(handover.investmentScopeBasis&&
  preparationInvestmentScope(document.materials,origin).fingerprint===handover.investmentScopeBasis.fingerprint);
}

export const materialBasisChanged='物料要求已变化，请核对本轮实际适用性；原物料记录保留';
export const sourceHandoverChanged='设计交接所引用资料已有新版本';

type HandoverBasisDocument=Parameters<typeof preparationHandoverCurrent>[1];
function designHandoverVersionReasons(body:PreparationMaterialRecord,resourceKind:PreparationResource['kind'],orderId:string|null,
 sourceId:string|null,sourceDocument:HandoverBasisDocument,instruction:HandoverBasisDocument){
 if(body.orderInstructionVersion!==undefined&&orderId){
  return preparationHandoverCurrent(body,instruction,'instruction')?[]:['设计交接所引用的本单制单资料已有新版本'];
 }
 if(sourceId&&(resourceKind==='source'||body.sourceDocumentVersion!=null)&&!preparationHandoverCurrent(body,sourceDocument))return [sourceHandoverChanged];
 return [];
}

// Read-only, never serialized or stored as a new handover. A later addition
// must not suspend an unchanged purchase or its original inspection evidence.
const sameReceiptLines=Symbol('sameReceiptLines');
export function canUseOriginalReceipt(handover:PreparationMaterialFact,materialId:string){
 return (handover as PreparationMaterialFact&{[sameReceiptLines]?:Set<string>})[sameReceiptLines]?.has(materialId)===true;
}

function projectOriginalReceiptLines(handover:PreparationMaterialFact,materials:readonly InvestmentMaterial[]){
 const ids=new Set<string>();
 for(const held of handover.handoverMaterials??[]){
  const materialId=held.materialId;
  const materialFingerprint=materialId&&handover.investmentScopeBasis?.materialFingerprints[materialId];
  if(!materialId||!materialFingerprint)continue;
  const current=materials.find(m=>m.materialId===materialId);
  // Replacement creates a new ID. Compare colour, unit and supplier ID as
  // well, since the legacy fingerprint only retained the supplier label.
  if(!current||(held.garmentColor??'')!==(current.garmentColor??'')||
    (held.quantityUnit??'')!==(current.quantityUnit??''))continue;
  if(warehouseReceiptMaterialCurrent('source',{materialId,materialFingerprint,supplierId:held.supplierId??null},materials,null))ids.add(materialId);
 }
 return {...handover,[sameReceiptLines]:ids};
}

export async function attachCurrentPreorderApplicability(db:PreparationDB,history:PreparationMaterialFact[],
 sourceId:string|null,document:{document:Pick<DevelopmentDocument,'materials'>;version:number;round_number:number;convertedPreorder?:boolean}|null|undefined,
 preloadedProofs?:Awaited<ReturnType<typeof readPreorderApplicabilityProofs>>){
 if(!sourceId||!document)return history;
 // Cancelling use does not cancel the supplier's shipment. Keep only the
 // last evidenced purchase for each retired item, never a stale version
 // of a still-current row. Synthetic state exists on this read only.
 const activeIds=new Set(document.document.materials.map(x=>x.materialId));
 const retired=new Set<string>();
 history=history.map(f=>{
  if(!f.stockMaterialIds?.length)return f;
  const ids=f.stockMaterialIds.filter(id=>!activeIds.has(id)&&!retired.has(id));
  for(const id of f.stockMaterialIds)retired.add(id);
  return ids.length?{...f,retiredStockIds:ids}:f;
 });
 const investment=history.find(fact=>fact.kind==='material_investment'&&fact.scopeRef==='whole'&&fact.resource.kind==='source'&&fact.resource.id===sourceId);
 const handovers=history.filter(fact=>fact.kind==='design_handover'&&fact.scopeRef==='whole'&&fact.resource.kind==='source'&&fact.resource.id===sourceId);
 const initial=handovers[0],purchaseBasis=investment?.investmentScopeBasis;
 const origin=purchaseBasis&&handovers.find(fact=>fact.recordId===purchaseBasis.handoverRecordId&&fact.version===purchaseBasis.handoverVersion);
 if(initial&&origin&&initial.recordId===origin.recordId&&!initial.valid&&initial.state==='ready'&&
  initial.invalidReasons.length===1&&initial.invalidReasons[0]===sourceHandoverChanged&&
  !initial.investmentScopeBasis?.preorder&&!origin.investmentScopeBasis?.preorder&&!document.convertedPreorder){
  return history.map(f=>f===initial?projectOriginalReceiptLines(f,document.document.materials):f);
 }
 const choices=[...new Set([initial,origin])].filter((handover):handover is PreparationMaterialFact=>
  Boolean(handover?.investmentScopeBasis&&(handover.investmentScopeBasis.preorder&&handover.sourceDocumentVersion!==document.version||
   document.convertedPreorder&&handover===origin&&origin!==initial)&&handover.state==='ready'&&
   !handover.invalidReasons.some(reason=>reason!==sourceHandoverChanged)));
 if(!choices.length)return history;
 const proofs=preloadedProofs??await readPreorderApplicabilityProofs(db,[sourceId]);
 const projections=new Map(choices.flatMap(handover=>{
  const originalBasis=document.convertedPreorder&&handover===origin&&origin!==initial&&handover.investmentScopeBasis
   ?{...handover,investmentScopeBasis:{...handover.investmentScopeBasis,preorder:true as const}}:handover;
  const projected=projectPreorderInvestmentApplicability(originalBasis,investment,{version:document.version,roundNumber:document.round_number,
   materials:document.document.materials},proofs);
  return projected?[[handover,projected] as const]:[];
 }));
 return history.map(fact=>{
  const projection=projections.get(fact);
  if(projection){
   const invalidReasons=fact.invalidReasons.filter(reason=>reason!==sourceHandoverChanged);
   if(!projection.full)invalidReasons.push(sourceHandoverChanged);
   return {...fact,preorderApplicability:projection,invalidReasons,valid:!invalidReasons.length};
  }
  const receipt=fact.warehouseReceipt;
  const prior=origin??initial,applied=prior?projections.get(prior):undefined;
  if(fact.resource.kind==='source'&&fact.resource.id===sourceId&&receipt&&applied&&
    prior?.investmentScopeBasis?.materialFingerprints[receipt.materialId]===receipt.materialFingerprint){
   const invalidReasons=fact.invalidReasons.filter(reason=>reason!==materialBasisChanged);
   if(applied.originalFingerprints[receipt.materialId]!==receipt.materialFingerprint)invalidReasons.push(materialBasisChanged);
   return {...fact,invalidReasons,valid:!invalidReasons.length};
  }
  return fact;
 });
}

async function preparationEvidence(db:PreparationDB,context:Awaited<ReturnType<typeof preparationContext>>):Promise<PreparationMaterialFact[]>{
 if(!await preparationAvailable(db))return [];
 const rows=(await db.query(`SELECT m.*,u.display_name,proof.after_state AS applicability_confirmation
  FROM digital_preparation_material_versions m LEFT JOIN app_users u ON u.id=m.actor_id
  LEFT JOIN audit_events proof ON m.kind='material_investment' AND proof.id=(m.body->>'preorderApplicabilityConfirmationId')::uuid
   AND proof.action=$3 AND proof.entity_type='digital_preparation' AND proof.entity_id=$2::uuid::text AND proof.actor_id=m.actor_id
   AND proof.after_state->'investment'->>'recordId'=m.record_id::text
   AND proof.after_state->'investment'->>'version'=m.body->>'preorderApplicabilityAnchorVersion'
  WHERE (m.resource_kind='order' AND m.resource_id=$1) OR (m.resource_kind='source' AND m.resource_id=$2::uuid)
  ORDER BY m.recorded_at DESC,m.version DESC,m.record_id`,[context.orderId,context.sourceId,PREORDER_APPLICABILITY_EVENT])).rows;
 const result:PreparationMaterialFact[]=[];
 const orderInstruction=context.orderId&&rows.some(row=>row.kind==='design_handover'&&row.body.orderInstructionVersion!==undefined||row.resource_kind==='order'&&row.body.warehouseReceipt)
  ?await directInvestmentInstruction(db,context.orderId):null;
 const receiptSource=context.sourceId&&rows.some(row=>row.resource_kind==='source'&&(row.body.warehouseReceipt||row.kind==='design_handover'))?await currentDevelopmentMaterialRow(db,context.sourceId):null;
 const instructionBasis=orderInstruction?{version:orderInstruction.version,materials:instructionInvestmentMaterials(orderInstruction.document)}:null;
 for(const row of rows){
  const missing: string[]=[];
  const receipt=row.body.warehouseReceipt as WarehouseReceiptBatchEvidence|undefined;
  if(receipt?!warehouseReceiptMaterialCurrent(row.resource_kind,receipt,receiptSource?.document.materials??null,orderInstruction?.document??null)
   :row.body.materialBasis&&row.body.materialBasis!==await preparationMaterialBasis(db,context,row.kind))missing.push(materialBasisChanged);
  if(row.kind==='design_handover'){
   const document=!(row.body.orderInstructionVersion!==undefined&&context.orderId)&&context.sourceId&&
    (row.resource_kind==='source'||row.body.sourceDocumentVersion!=null)?receiptSource??await currentDevelopmentMaterialRow(db,context.sourceId):null;
   missing.push(...designHandoverVersionReasons(row.body,row.resource_kind,context.orderId,context.sourceId,
    document?{version:document.version,materials:document.document.materials}:null,instructionBasis));
  }
  if(row.body.evidenceIds?.length){const ready=(await db.query("SELECT count(*)::int AS n FROM attachments WHERE attachment_id=ANY($1::uuid[]) AND status='ready'",[row.body.evidenceIds])).rows[0].n;if(ready!==row.body.evidenceIds.length)missing.push('原凭证已失效或尚未完成上传');}
  const proof=row.applicability_confirmation;
  result.push({...row.body,kind:row.kind,scopeRef:row.scope_ref,state:row.state,recordId:row.record_id,version:row.version,resource:{kind:row.resource_kind,id:row.resource_id},occurredAt:preparationIso(row.occurred_at),recordedAt:preparationIso(row.recorded_at)!,recordedBy:row.actor_id,operatorName:row.display_name??'',valid:!missing.length,invalidReasons:missing,
   ...(proof?{preorderApplicabilityConfirmation:{confirmedAt:proof.confirmedAt,evidenceIds:proof.sameMaterialEvidenceIds}}:{})});
 }
 return attachCurrentPreorderApplicability(db,result,context.sourceId,receiptSource);
}

export async function preparationMaterialHistory(db:PreparationDB,context:Awaited<ReturnType<typeof preparationContext>>):Promise<PreparationMaterialFact[]>{
 const history=await preparationEvidence(db,context);
 const heads=currentPreparationMaterials(history,context.orderId);
 const handover=heads.find(f=>f.kind==='design_handover'&&f.scopeRef==='whole');
 const investment=heads.find(f=>f.kind==='material_investment'&&f.scopeRef==='whole');
 if(!handover?.investmentScopeBasis?.purchasePlan||!investment?.valid||!['partial','ready'].includes(investment.state))return history;
 const covered=await purchaseCovered(db,context.sourceId,handover,withOriginalMaterials(investment,history),{context,history});
 // Only project completion onto the current handover. Preserve every raw
 // investment version and amount referenced by the warehouse or finance.
 if(covered===(investment.state==='ready'))return history;
 return history.map(f=>f===handover?{...f,purchaseOutstanding:!covered}:f);
}

// A stock-only PO has no artificial investment record. Both the work list and
// the management board resolve completion from this same live basis.
export async function purchaseCovered(db:PreparationDB,sourceId:string|null,h:PreparationMaterialFact,i?:PreparationMaterialFact,
 loaded?:{context:Awaited<ReturnType<typeof preparationContext>>;history:PreparationMaterialFact[]}){
 if(!h.investmentScopeBasis?.purchasePlan||!sourceId)return preparationInvestmentComplete(h,i);
 const ctx=loaded?.context??await preparationContext(db,{kind:'source',id:sourceId});
 const history=loaded?.history??(i?await preparationEvidence(db,ctx):[]);
 const facts:PreparationMaterialFact[]=[{...h,kind:'design_handover',scopeRef:'whole'},
  ...(i?[{...i,kind:'material_investment' as const,scopeRef:'whole'}]:[])];
 const plan=await purchasePlan(db,ctx,facts,false,await readPurchaseReceipts(db,ctx,currentPreparationMaterials(history,ctx.orderId),history));
 if(!plan||plan.mode==='blocked'||!plan.rows.length||plan.rows.some(r=>r.issue||r.remaining!=='0'||r.requested==='0'))return false;
 if(plan.mode==='formal'&&plan.rows.some(r=>r.stock))return true;
 // A later receipt can close a previously partial, genuine purchase.
 return preparationInvestmentComplete(h,plan.mode==='formal'&&i?.state==='partial'&&plan.rows.some(r=>r.fabricReceipts)
  ?{...i,state:'ready'}:i);
}

type FormalPreparationPair={orderId:string;sourceId:string;version:number;round_number:number;document:Pick<DevelopmentDocument,'materials'>;convertedPreorder?:boolean};

/** Only evidence consumed by the current formal-design receipt. Restrict
 * order streams to the original order and source, not every prep activity. */
export async function currentFormalPreparationHandovers(db:PreparationDB,pairs:readonly FormalPreparationPair[]){
 const result=new Map<string,PreparationMaterialFact>();
 if(!pairs.length||!await preparationAvailable(db))return result;
 const scope=JSON.stringify(pairs.map(({orderId,sourceId})=>({orderId,sourceId})));
 const rows=(await db.query<{orderId:string;record_id:string;version:number;resource_kind:PreparationResource['kind'];resource_id:string;
  kind:PreparationMaterialKind;scope_ref:string;state:PreparationMaterialFact['state'];body:PreparationMaterialRecord&{materialBasis?:string};occurred_at:Date|null;
  recorded_at:Date;actor_id:string;evidence_current:boolean}>(`WITH selected AS(
  SELECT * FROM jsonb_to_recordset($1::jsonb) AS pair("orderId" uuid,"sourceId" uuid)
 ) SELECT pair."orderId",m.record_id,m.version,m.resource_kind,m.resource_id,m.kind,m.scope_ref,m.state,m.body,m.occurred_at,m.recorded_at,m.actor_id,
  jsonb_array_length(proof.ids)=(SELECT count(*) FROM attachments a WHERE a.status='ready' AND a.attachment_id IN
   (SELECT id::uuid FROM jsonb_array_elements_text(proof.ids) AS evidence(id))) AS evidence_current
 FROM selected pair JOIN LATERAL(
  SELECT m.* FROM digital_preparation_material_versions m WHERE m.kind='design_handover' AND m.scope_ref='whole'
   AND (m.resource_kind='source' AND m.resource_id=pair."sourceId" OR m.resource_kind='order' AND m.resource_id=pair."orderId")
  UNION ALL
  (SELECT m.* FROM digital_preparation_material_versions m WHERE m.kind='material_investment' AND m.scope_ref='whole'
   AND m.resource_kind='source' AND m.resource_id=pair."sourceId" ORDER BY m.recorded_at DESC,m.version DESC,m.record_id LIMIT 1)
 ) m ON true CROSS JOIN LATERAL (SELECT coalesce(nullif(m.body->'evidenceIds','null'::jsonb),'[]'::jsonb) AS ids) proof
 ORDER BY pair."orderId",m.recorded_at DESC,m.version DESC,m.record_id`,[scope])).rows;
 const instructionIds=[...new Set(rows.filter(row=>row.kind==='design_handover'&&row.body.orderInstructionVersion!==undefined).map(row=>row.orderId))];
 const instructions=new Map<string,HandoverBasisDocument>(instructionIds.length?(await db.query<{production_order_id:string;version:number;document:InstructionDocument}>(
  'SELECT production_order_id,version,document FROM digital_instruction_documents WHERE production_order_id=ANY($1::uuid[]) AND version>0',[instructionIds])).rows
  .map(row=>[row.production_order_id,{version:row.version,materials:instructionInvestmentMaterials(row.document)}]):[]);
 const documents=new Map(pairs.map(pair=>[pair.orderId,pair]));
 const histories=new Map<string,PreparationMaterialFact[]>();
 for(const row of rows){
  const pair=documents.get(row.orderId)!;
  const history=histories.get(pair.orderId)??[];
  const missing=row.kind==='design_handover'?designHandoverVersionReasons(row.body,row.resource_kind,pair.orderId,pair.sourceId,
   {version:pair.version,materials:pair.document.materials},instructions.get(pair.orderId)??null):[];
  if(row.body.materialBasis)missing.unshift(materialBasisChanged);
  if(!row.evidence_current)missing.push('原凭证已失效或尚未完成上传');
  history.push({...row.body,kind:row.kind,scopeRef:row.scope_ref,state:row.state,recordId:row.record_id,version:row.version,
   resource:{kind:row.resource_kind,id:row.resource_id},occurredAt:preparationIso(row.occurred_at),recordedAt:preparationIso(row.recorded_at)!,
   recordedBy:row.actor_id,operatorName:'',valid:!missing.length,invalidReasons:missing});
  histories.set(pair.orderId,history);
 }
 const sourcesNeedingProofs=pairs.filter(pair=>histories.get(pair.orderId)?.some(row=>row.kind==='design_handover'&&
  row.resource.kind==='source'&&row.investmentScopeBasis?.preorder&&row.sourceDocumentVersion!==pair.version)).map(pair=>pair.sourceId);
 const proofs=await readPreorderApplicabilityProofs(db,[...new Set(sourcesNeedingProofs)]);
 for(const pair of pairs){
  const history=histories.get(pair.orderId);
  if(!history)continue;
  const current=currentPreparationMaterials(await attachCurrentPreorderApplicability(db,history,pair.sourceId,pair,proofs),pair.orderId)
   .find(row=>row.kind==='design_handover');
  if(current)result.set(pair.orderId,electronicMaterialOrigin(current,history));
 }
 return result;
}
/**
 * Only the original ready handover proves what its entered occurrence covered.
 * A correction can carry that time forward with a newer source snapshot. Keep
 * the current authority/validity, but test the original material contents.
 * Later changes need their own electronic share event. Never change the
 * investment or warehouse view of the current handover.
 */
export function electronicMaterialOrigin(current:PreparationMaterialFact,history:readonly PreparationMaterialFact[]){
 let first=current;
 for(const row of history.filter(item=>item.recordId===current.recordId&&item.kind===current.kind&&item.scopeRef===current.scopeRef&&item.version<current.version)
  .sort((a,b)=>b.version-a.version)){
  if(row.state!=='ready'||row.recipientId!==current.recipientId)break;
  first=row;
 }
 return first.sourceDocumentVersion===current.sourceDocumentVersion?current:
  {...current,sourceDocumentVersion:first.sourceDocumentVersion,occurredAt:first.occurredAt};
}
/** An existing order stream keeps authority after source attachment. Source-only records are adopted by reference, never copied as receipts. */
export function currentPreparationMaterials(history:PreparationMaterialFact[],orderId:string|null){
 const heads=new Map<string,PreparationMaterialFact>();
 for(const row of history){
  // Physical receipt batches have their own exact stream in this original
  // evidence table. They are not whole-order QA or preparation clearance.
  // Historical label registrations remain in history only. They are not
  // purchases, inventory, receipts or current preparation requirements.
  if(row.warehouseReceipt||row.kind==='style_label_ready')continue;
  const key=`${row.kind}:${row.scopeRef}`,prior=heads.get(key);
  if(!prior||row.resource.kind==='order'&&row.resource.id===orderId&&prior.resource.kind!=='order'||row.recordId===prior.recordId&&row.version>prior.version)heads.set(key,row);
 }
 return [...heads.values()].map(row=>{
  if(row.kind!=='material_investment')return row;
  const handover=heads.get('design_handover:'+row.scopeRef);
  const effective=row.state==='partial'&&handover&&'purchaseOutstanding' in handover&&handover.purchaseOutstanding===false?{...row,state:'ready' as const}:row;
  if(effective.state!=='ready'||!row.investmentScopeBasis&&!handover?.investmentScopeBasis)return row;
  return handover?.state==='ready'&&handover.valid&&preparationInvestmentComplete(handover,withOriginalMaterials(effective,history))
   ?effective:{...row,state:'partial' as const};
 });
}
export async function currentPreparationMaterial(db:PreparationDB,orderId:string,kind:PreparationMaterialKind,scopeRef='whole'){
 const context=await preparationContext(db,{kind:'order',id:orderId});
 return currentPreparationMaterials(await preparationMaterialHistory(db,context),orderId).find(f=>f.kind===kind&&f.scopeRef===scopeRef)??null;
}
export async function preparationResponsibility(db:PreparationDB,context:Awaited<ReturnType<typeof preparationContext>>){
 if(!await preparationAvailable(db))return {version:0,warehouseWorkerId:null as string|null,colorConfirmationWorkerId:null as string|null,colorConfirmationRole:null as string|null};
 const row=(await db.query(`SELECT * FROM digital_preparation_responsibilities WHERE (resource_kind='order' AND resource_id=$1) OR (resource_kind='source' AND resource_id=$2)
  ORDER BY (resource_kind='order') DESC,version DESC LIMIT 1`,[context.orderId,context.sourceId])).rows[0];
 const dispatch=context.orderId?(await db.query('SELECT warehouse_worker_id FROM digital_bulk_dispatch WHERE production_order_id=$1',[context.orderId])).rows[0]:null;
 return {version:row?.version??0,warehouseWorkerId:dispatch?.warehouse_worker_id??row?.warehouse_worker_id??null,colorConfirmationWorkerId:row?.color_confirmation_worker_id??null,colorConfirmationRole:row?.color_confirmation_role??null};
}
type Quantity=PreparationMaterialRecord['quantities'][number];

function correctedInvestmentQuantities(prior:readonly Quantity[],correction:NonNullable<PreparationMaterialRecord['investmentQuantityCorrection']>,replacement:Quantity){
 const previous=prior[correction.index],original=correction.previous;
 if(!previous||investmentRowKey(previous)!==investmentRowKey(original)||previous.name!==original.name||previous.quantity!==original.quantity)
  throw new ApplicationError('PREPARATION_CONFLICT','所选投面辅料原明细已变化，请读取当前版本',409);
 if(prior.some((row,index)=>index!==correction.index&&investmentRowKey(row)===investmentRowKey(replacement)))
  throw new ApplicationError('PREPARATION_CONFLICT','订正后的物料、款色及单位已有实际记录，请核对原明细',409);
 return prior.map((row,index)=>index===correction.index?replacement:row);
}

function withOriginalMaterials(prior:PreparationMaterialFact|undefined,history:readonly PreparationMaterialFact[]){
 const previous=prior?.investmentScopeBasis;
 if(!previous)return prior;
 const original=history.find(row=>row.kind==='design_handover'&&row.recordId===previous.handoverRecordId&&row.version===previous.handoverVersion&&
  row.resource.kind===prior?.resource.kind&&row.resource.id===prior.resource.id);
 return {...prior!,...(original?.handoverMaterials?{handoverMaterials:original.handoverMaterials}:{})};
}
function physicalScopeChanges(original:PhysicalBasis|undefined,handover:PhysicalBasis|undefined){
 const previous=original?.investmentScopeBasis,next=handover?.investmentScopeBasis;
 if(!previous||!next||previous.handoverRecordId===next.handoverRecordId&&previous.handoverVersion===next.handoverVersion)return new Set<string>();
 return new Set(previous.materialIds.filter(id=>{
  const before=original?.handoverMaterials?.filter(row=>row.materialId===id),after=handover?.handoverMaterials?.filter(row=>row.materialId===id);
  if(before?.length!==1||after?.length!==1)return true;
  const old=before[0]!,current=after[0]!;
  // The historic display-based fingerprint does not distinguish equal supplier labels or physical ranges.
  return next.purchasePlan&&previous.materialFingerprints[id]!==next.materialFingerprints[id]||
   old.supplierId!==current.supplierId||(old.garmentColor??'')!==(current.garmentColor??'')||
   (old.quantityUnit??'')!==(current.quantityUnit??'');
 }));
}

function investmentConflict(message:string):never{
 throw new ApplicationError('PREPARATION_CONFLICT',message,409);
}

function investmentRowEvidence(prior:PreparationMaterialFact|undefined){
 const original=prior?.quantities??[];
 const evidence={...prior?.investmentQuantityOccurrences};
 if(!prior?.investmentQuantityOccurrences&&prior?.investmentMaterialOccurrences){
  const counts=new Map<string,number>();
  for(const {materialId} of original)if(materialId)counts.set(materialId,(counts.get(materialId)??0)+1);
  // Old material-level evidence identifies the row only when there is one.
  for(const row of original){
   const id=row.materialId,occurrence=id?prior.investmentMaterialOccurrences[id]:undefined;
   if(id&&occurrence&&counts.get(id)===1)evidence[investmentRowKey(row)]=occurrence;
  }
 }
 return evidence;
}

// The new command contains only this purchase. Old clients still send an
// absolute snapshot. Never sum historical revisions or replace an earlier PO.
function addPurchases(input:PreparationMaterialRecord,original:Quantity[],prior:PreparationMaterialFact|undefined,
 scope:MaterialInvestmentScopeBasis,changed:ReadonlySet<string>){
 const evidence=investmentRowEvidence(prior);
 return input.quantities.map(row=>{
  const previous=original.find(item=>investmentRowKey(item)===investmentRowKey(row));
  if(!previous)return row;
  const id=row.materialId,occurrence=evidence[investmentRowKey(row)];
  if(!id||changed.has(id)||!prior?.valid||!['ready','partial'].includes(prior.state)||
   !occurrence||occurrence.fingerprint!==scope.materialFingerprints[id])
   investmentConflict('原投料已变化，请核对原明细后再补投');
  const total=warehouseReceiptBatches(row.unit,[previous,row].map((item,index)=>({
   id:String(index),quantity:{quantity:String(item.quantity),unit:item.unit}
  })));
  if(!total||String(Number(total.quantity))!==total.quantity||Number(total.quantity)>10000000||Number(total.quantity)<=previous.quantity)
   investmentConflict('补投后数量超出可登记范围，请核对实际数量');
  return {...row,quantity:Number(total.quantity)};
 });
}

export function validateInvestmentRows(rows:Quantity[],submitted:Quantity[],handover:PreparationMaterialFact,
 lines:{line_id:string;color:string}[],plan?:PurchasePlan){
 const ids=new Set(submitted.map(row=>row.materialId));
 const incoming=new Set<string>();
 for(const row of submitted){
  const key=investmentRowKey(row);
  if(incoming.has(key))investmentConflict('同一物料和采购范围请合并登记');
  incoming.add(key);
  if(!/^\d+(?:\.\d+)?$/.test(String(row.quantity)))investmentConflict('实际数量过小，仓库无法核对');
 }
 let covered=true;
 for(const id of handover.investmentScopeBasis!.materialIds){
  const material=handover.handoverMaterials?.find(m=>m.materialId===id);
  const group=rows.filter(row=>row.materialId===id);
  // Use the server's locked plan, never a PO list supplied by the buyer.
  const range=material?.productionLineIds??approvedPurchaseLineIds(plan,id);
  const eligible=lines.filter(l=>range?range.includes(l.line_id):!material?.garmentColor||l.color===material.garmentColor).map(l=>l.line_id);
  const shared=group.some(q=>q.lineId===null);
  if(ids.has(id)){
   if(range&&(eligible.length!==range.length||shared&&eligible.length!==lines.length))
    investmentConflict("请按设计选用范围逐 PO 投料，不能扩大到整单");
   if(new Set(group.map(q=>q.lineId)).size!==group.length||shared&&group.length>1)
    investmentConflict('同一物料不能重复登记或混用共享和逐 PO 采购范围');
   if(group.some(q=>q.lineId&&!eligible.includes(q.lineId))||material?.garmentColor&&lines.length&&!eligible.length)
    investmentConflict('所选 PO 与交接物料的适用颜色不符');
   if(material?.quantityUnit&&group.some(q=>q.unit!==material.quantityUnit))
    investmentConflict('本次单位与交接资料不一致，请核对后登记');
  }
  // Source materials have an explicit applicable colour range. Instruction-
  // only legacy records have no such allocation and keep their original scope.
  // Advance approvals cover a material total. Eligible POs restrict purchases,
  // but do not imply a separate minimum for every PO before formal costing.
  if(plan?.mode!=='advance'&&material?.garmentColor!==undefined&&(material.category!=='辅料'||material.productionLineIds)&&
     !shared&&eligible.some(line=>!group.some(row=>row.lineId===line)))covered=false;
 }
 if(rows.length>400)investmentConflict('明细数量超过可登记范围');
 return covered;
}

function investmentQuantitiesWithEvidence(input:PreparationMaterialRecord,prior:PreparationMaterialFact|undefined,scope:MaterialInvestmentScopeBasis|undefined,quantities:Quantity[],
 changedPhysicalScope?:ReadonlySet<string>){
 const original=prior?.quantities??[],previous=new Map(original.map(row=>[investmentRowKey(row),row]));
 const evidence=investmentRowEvidence(prior);
 for(const row of original)if(row.materialId&&changedPhysicalScope?.has(row.materialId))delete evidence[investmentRowKey(row)];
 const correction=input.investmentQuantityCorrection;
 if(correction&&investmentRowKey(correction.previous)!==investmentRowKey(input.quantities[0]!))delete evidence[investmentRowKey(correction.previous)];
 const selected=input.quantities.filter(row=>row.materialId&&row.materialId===input.investmentMaterialId);
 for(const row of input.quantities){
  const fingerprint=row.materialId?scope?.materialFingerprints[row.materialId]:null;
  if(!fingerprint)continue;
  const key=investmentRowKey(row);
  if(correction||changedPhysicalScope?.has(row.materialId!)&&input.investmentAddition||previous.get(key)?.quantity!==row.quantity||selected.length===1&&selected[0]===row)
  {
   const old=evidence[key],first=old?.firstInvestedAt??old?.occurredAt;
   const keep=first&&old?.fingerprint===fingerprint&&(input.investmentAddition||
    correction&&investmentRowKey(correction.previous)===key&&input.occurredAt===old.occurredAt);
   evidence[key]={fingerprint,occurredAt:input.occurredAt!,
    ...(keep?{firstInvestedAt:Date.parse(first)<Date.parse(input.occurredAt!)?first:input.occurredAt!}:{})};
  }
 }
 const rowOccurrences:NonNullable<PreparationMaterialFact['investmentQuantityOccurrences']>={};
 const materialOccurrences:NonNullable<PreparationMaterialFact['investmentMaterialOccurrences']>={};
 for(const row of quantities){
  const key=investmentRowKey(row),occurrence=evidence[key],id=row.materialId;
  if(!occurrence||!id)continue;
  rowOccurrences[key]=occurrence;
  if(scope&&occurrence.fingerprint!==scope.materialFingerprints[id])continue;
  const current=materialOccurrences[id];
  if(!current||Date.parse(occurrence.occurredAt)>Date.parse(current.occurredAt))materialOccurrences[id]=occurrence;
 }
 return {rowOccurrences,materialOccurrences};
}
/** Internal native producer; callers retain original transaction, authorization and optimistic version guards. */
export async function appendPreparationMaterial(db:PreparationDB,context:Awaited<ReturnType<typeof preparationContext>>,actorId:string,input:PreparationMaterialRecord,warehouse?:{target:PreparationResource;evidence:WarehouseReceiptBatchEvidence},plan?:PurchasePlan){
 const history=await preparationMaterialHistory(db,context),current=currentPreparationMaterials(history,context.orderId);
 const prior=warehouse?history.filter(f=>f.warehouseReceipt&&f.kind===input.kind&&f.scopeRef===input.scopeRef&&
  f.resource.kind===warehouse.target.kind&&f.resource.id===warehouse.target.id).sort((a,b)=>b.version-a.version)[0]:
  current.find(f=>f.kind===input.kind&&f.scopeRef===input.scopeRef);
 if((prior?.version??0)!==input.expectedVersion)throw new ApplicationError('PREPARATION_CONFLICT','物料原记录已变化，请重新读取',409);
 const handedDocument=input.kind==='design_handover'&&context.sourceId?await currentDevelopmentMaterialRow(db,context.sourceId):null;
 const directInstruction=input.kind==='design_handover'&&input.orderInstructionVersion!==undefined&&context.orderId
  ?await directInvestmentInstruction(db,context.orderId):null;
 const materialInputs:readonly InvestmentMaterial[]|undefined=directInstruction?instructionInvestmentMaterials(directInstruction.document):handedDocument?.document.materials;
 const scopes=handedDocument&&context.sourceId&&context.orderId?await productionMaterialScopes(db,context.sourceId,context.orderId):{};
 const handoverMaterials=materialInputs?.map(m=>({
  materialId:m.materialId,category:m.category,supplier:m.supplier,name:m.name,quantity:m.quantity,color:m.color,specification:m.specification,
  ...(scopes[m.materialId]?.length?{productionLineIds:scopes[m.materialId]}:{}),
  ...(!directInstruction?{width:m.width??'',weight:m.weight??'',composition:m.composition??'',quantityUnit:m.quantityUnit??'',garmentColor:m.garmentColor??''}:{}),
  ...(m.supplierReference?{supplierId:m.supplierReference.supplierId}:{})
 }));
 const investmentHandover=input.kind==='material_investment'?current.find(row=>row.kind==='design_handover'
  &&row.scopeRef===input.scopeRef&&row.state==='ready'&&row.valid):undefined;
 const target=prior?.resource??warehouse?.target??investmentHandover?.resource??(context.sourceId?{kind:'source' as const,id:context.sourceId}:context.resource),recordId=prior?.recordId??randomUUID(),version=input.expectedVersion+1;
 let scopeBasis:MaterialInvestmentScopeBasis|undefined;
 let investmentMaterialOccurrences:PreparationMaterialFact['investmentMaterialOccurrences'];
 let investmentQuantityOccurrences:PreparationMaterialFact['investmentQuantityOccurrences'];
 let preorderApplicabilityAnchorVersion:number|undefined;
 const preorder=handedDocument?.convertedPreorder||handedDocument?.status==='draft'&&handedDocument.document.customerOrderDraft?.withOrder===true
  &&handedDocument.document.customerOrderDraft.stage==='preorder';
 // A formal order can require actual material batches even when it still
 // uses legacy clocks. Bind its original handover without changing SLA
 // adoption or retroactively converting a historic unscoped purchase.
 if(materialInputs&&input.state==='ready'&&input.scopeRef==='whole'
  &&(directInstruction||preorder||prior?.investmentScopeBasis||handedDocument?.document.materialUsageSource||context.source?.order_time_managed===true||
    context.orderId&&context.sourceId&&!current.some(f=>f.kind==='material_investment'&&f.scopeRef===input.scopeRef)
     &&await preparationAdoption(db,{kind:'order',id:context.orderId}))){
  const scope=preparationInvestmentScope(materialInputs,directInstruction?'instruction':'source');
  // The original, unnumbered text-only draft has no catalog selection
  // and no supplier ID for finance to verify. Keep its original quantity
  // workflow. Numbered creation enables the catalog on the server.
  const missingTotal=scope.rows.some(row=>!row[3].trim());
  const catalog=handedDocument?.document.materialSupplierCatalog||materialInputs.some(m=>m.supplierReference);
  const managed=prior?.investmentScopeBasis?.purchasePlan||handedDocument?.document.materialUsageSource==='published_pattern'&&
   (missingTotal||!prior?.investmentScopeBasis&&catalog)&&await purchaseSchema(db);
  if(scope.rows.length)scopeBasis={
   ...(!directInstruction&&managed?{purchasePlan:true as const}:{}),
   materialIds:scope.rows.map(row=>row[0]),materialFingerprints:Object.fromEntries(scope.rows.map(row=>[row[0],
    directInstruction?preparationHash(row):handoverMaterialFingerprint(row,materialInputs.find(item=>item.materialId===row[0])!,history)])),
   ...(directInstruction?{orderInstructionVersion:directInstruction.version}:{sourceDocumentVersion:handedDocument!.version}),
   fingerprint:scope.fingerprint,handoverRecordId:recordId,handoverVersion:version,
   ...(preorder||prior?.investmentScopeBasis?.preorder?{preorder:true as const}:{})};
 }
 if(input.kind==='material_investment'){
  scopeBasis=investmentHandover?.investmentScopeBasis;
  if(scopeBasis?.preorder&&prior?.investmentScopeBasis?.handoverRecordId===scopeBasis.handoverRecordId&&
   prior.investmentScopeBasis.handoverVersion===scopeBasis.handoverVersion)preorderApplicabilityAnchorVersion=prior.preorderApplicabilityAnchorVersion;
  const activeScope=context.sourceId?await currentDevelopmentMaterialRow(db,context.sourceId):null;
  const original=(prior?.quantities??[]).filter(row=>!activeScope?.convertedPreorder||activeScope.document.materials.some(
   (material:DevelopmentMaterial)=>material.materialId===row.materialId)),correction=input.investmentQuantityCorrection;
  const corrected=correction?correctedInvestmentQuantities(original,correction,input.quantities[0]!):null;
  if(scopeBasis&&(input.state==='ready'||input.state==='partial')){
   // Absolute legacy clients used a display label. A supplied name is
   // never the source of the actual material or its purchase identity.
   if(!input.investmentAddition&&!input.investmentQuantityCorrection&&!input.investmentMaterialId)
    input={...input,quantities:input.quantities.map(row=>{
     const material=investmentHandover!.handoverMaterials?.find(value=>value.materialId===row.materialId);
     return material?{...row,name:material.name}:row;
    })};
   const changed=physicalScopeChanges(withOriginalMaterials(prior,history),investmentHandover);
   // Only an edit of the same physical purchase retains its original instant.
   // A supplier replacement can keep the same material ID.
   if(correction&&correction.previous.materialId===input.quantities[0]?.materialId&&
     correction.previous.materialId&&!changed.has(correction.previous.materialId)){
    const event=investmentRowEvidence(prior)[investmentRowKey(correction.previous)];
    if(event)input={...input,occurredAt:event.occurredAt};
   }
   // An addition starts a fresh purchase for a replaced physical scope.
   // Keep earlier actuals on the old handover, including an identical quantity.
   const retained=input.investmentAddition?original.filter(row=>!row.materialId||!changed.has(row.materialId)):original;
   if(input.investmentAddition)input={...input,quantities:addPurchases(input,retained,prior,scopeBasis,changed)};
   const quantities=corrected??[...new Map([...retained,...input.quantities].map(row=>[investmentRowKey(row),row])).values()];
   const covered=validateInvestmentRows(quantities,input.quantities,investmentHandover!,context.lines,plan);
   const {rowOccurrences,materialOccurrences}=investmentQuantitiesWithEvidence(input,prior,scopeBasis,quantities,changed);
   investmentQuantityOccurrences=rowOccurrences;
   investmentMaterialOccurrences=materialOccurrences;
   const fulfilled=!plan||verifyPurchase(plan,input.quantities,quantities,retained);
   // Keep the approved range with the actual PO purchase, including POs still
   // missing receipts. A later price review cannot rewrite earlier inspections.
   const approvedPoLineIds:Record<string,string[]>={};
   for(const row of quantities){
    const id=row.materialId;
    if(!id||!row.lineId||approvedPoLineIds[id])continue;
    const approved=plan?.mode==='formal'&&input.quantities.some(q=>q.materialId===id)
     ?approvedPurchaseLineIds(plan,id)
     :!changed.has(id)?prior?.investmentScopeBasis?.approvedPoLineIds?.[id]:undefined;
    if(approved?.length)approvedPoLineIds[id]=approved;
   }
   if(Object.keys(approvedPoLineIds).length)scopeBasis={...scopeBasis,approvedPoLineIds};
   // The read projection describes the previous purchase. The write just
   // recomputed the remaining quantity using the proposed cumulative amount.
   const complete=fulfilled&&covered&&preparationInvestmentComplete({...investmentHandover!,purchaseOutstanding:false},{state:input.state,valid:true,quantities,investmentMaterialOccurrences});
   const occurredAt=complete?scopeBasis.materialIds.map(id=>investmentMaterialOccurrences![id]!.occurredAt)
    .reduce((last,actual)=>Date.parse(actual)>Date.parse(last)?actual:last):input.occurredAt;
   input={...input,quantities,occurredAt,state:input.state==='ready'&&!complete?'partial':input.state};
  }else if(corrected&&correction){
   const {rowOccurrences,materialOccurrences}=investmentQuantitiesWithEvidence(input,prior,undefined,corrected);
   investmentQuantityOccurrences=rowOccurrences;
   investmentMaterialOccurrences=materialOccurrences;
   // A converted preorder can be corrected while its formal handover is pending.
   // Only the original, validated purchase line can supply its occurrence.
   const key=investmentRowKey(correction.previous);
   const originalAt=key===investmentRowKey(input.quantities[0]!)?rowOccurrences[key]?.occurredAt:undefined;
   input={...input,quantities:corrected,occurredAt:originalAt??input.occurredAt};
  }
 }
 const tracked=plan&&context.sourceId&&input.kind==='material_investment'&&['ready','partial'].includes(input.state)
  ?await freezeStockPurchases(db,context.sourceId,{recordId,version},input.quantities):[];
 const snapshot={...input,...(tracked.length?{stockMaterialIds:tracked}:{})};
 delete snapshot.investmentQuantityCorrection;
 // Retain the validated handover reference only for explicit additions.
 // It distinguishes a continuous purchase from an absolute correction.
 await db.query(`INSERT INTO digital_preparation_material_versions(record_id,version,resource_kind,resource_id,kind,scope_ref,state,occurred_at,body,actor_id,recorded_at)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,CURRENT_TIMESTAMP)`,[recordId,version,target.kind,target.id,input.kind,input.scopeRef,input.state,input.occurredAt,JSON.stringify({...snapshot,...(warehouse?{warehouseReceipt:warehouse.evidence}:{materialBasis:await preparationMaterialBasis(db,context,input.kind)}),...(handoverMaterials?{handoverMaterials}:{}),...(scopeBasis?{investmentScopeBasis:scopeBasis}:{}),...(investmentMaterialOccurrences?{investmentMaterialOccurrences}:{}),...(investmentQuantityOccurrences?{investmentQuantityOccurrences}:{}),...(preorderApplicabilityAnchorVersion?{preorderApplicabilityAnchorVersion}:{})}),actorId]);
 return {recordId,version};
}

/** A source revision changes requirements, not the history of physical receipt or its original clock. */
export async function preparationMaterialBasis(db:PreparationDB,context:Awaited<ReturnType<typeof preparationContext>>,kind:PreparationMaterialKind){
 if(kind==='style_label_ready')return preparationHash({style:context.source?.design_style_no??context.order?.design_style_no,lines:context.lines.map(l=>[l.line_id,l.color])});
 if(kind!=='fabric_receipt'&&kind!=='accessories_ready')return null;
 const document=context.sourceId?await currentDevelopmentMaterialRow(db,context.sourceId):null;
 const instruction=context.orderId&&kind==='accessories_ready'?(await db.query('SELECT document FROM digital_instruction_documents WHERE production_order_id=$1',[context.orderId])).rows[0]:null;
 return legacyPreparationMaterialFingerprint(kind,document?.document.materials,instruction?.document.accessories);
}
