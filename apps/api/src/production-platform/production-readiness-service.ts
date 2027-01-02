import {isDeepStrictEqual} from 'node:util';
import {warehouseWork} from './warehouse-role.js';
import {syncCostHandoff} from './cost-handoff.js';
import type {StockUse} from '@dx-rework/contracts/production-readiness';
import {stockBalances,stockLots} from './accessory-stock.js';
import {reserveStock,recordStockReceipt} from './accessory-stock-plan.js';
import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import type {AdvanceApplication} from '@dx-rework/contracts/production-readiness';
import {submitAdvance} from './advance-purchases.js';
import {purchasePlan} from './purchase-plan.js';
import {readPriorPurchases} from './preparation-prior-purchases.js';
import {wholeSourceActive} from './whole-order-visibility.js';
import {readWarehouseFabricReceiptBasis} from './warehouse-fabric-report-lots.js';
import {readWarehouseCutover,warehouseCutoverPaused,warehouseCutoverResources,warehouseCutoverScopeKey,warehouseCutoverScopesCurrent} from './warehouse-receipt-cutover-repository.js';
import {originalReceiptCommand,pendingWarehouseReceiptOrigin,preserveLegacyWarehouseReceipt,recordWarehouseContinuationRow} from './warehouse-receipt-continuation.js';
import {needsFirstDeliveryNote,WarehouseReceiptAttestationSchema,WarehouseReceiptReconciliationSchema,WarehouseReceiptSubmissionSchema,type WarehouseReceiptBatchEvidence,type WarehouseReceiptPageQuery,type WarehouseReceiptContinuationQuery} from '@dx-rework/contracts/production-readiness';
import {appendWarehouseReceiptReconciliation,readWarehouseReceiptReconciliations,reconciliationResourceKey,warehouseReceiptReconciliationAvailable} from './warehouse-receipt-reconciliation-repository.js';
import {createWarehouseOperatorAttestation,findWarehouseReceiptReconciliationItem,originalWarehouseReconciliationPair,
 sameReceiptRef,verifyWarehouseReconciliationProof} from './warehouse-receipt-reconciliation-command.js';
import {warehouseOrderPage,warehouseFabricStock} from './warehouse-order-page.js';
import {warehouseReceiptPage} from './warehouse-receipt-page.js';
import {readWarehouseReceiptWork} from './warehouse-receipt-work.js';
import {sourcedInstructionMaterialId} from './warehouse-instruction-demand.js';
import {legacyMaterialIssueMovements,materialIssuesOnScope,originalMaterialIssueHistory} from './warehouse-material-issue.js';
import {projectWarehouseIssueAllocation} from './warehouse-issue-allocation.js';
import {comparePositiveMaterialQuantities,scopedWarehouseReceiptQuantity} from './warehouse-material-balance.js';
import {readPurchaseReceipts} from './purchase-receipts.js';
import {deriveWarehouseReceiptWork,warehouseReceiptMovements,warehouseReceiptScope,warehouseReceiptScopePrefix} from './warehouse-receipt-projection.js';
import {BulkPreparationService} from './bulk-preparation-service.js';
import {ConfirmPreorderMaterialApplicabilitySchema,type PreorderMaterialApplicabilityCandidate} from '@dx-rework/contracts/production-readiness';
import {PREORDER_APPLICABILITY_EVENT,preorderApplicationBasis,readPreorderApplicabilityProofs} from './preorder-investment-evidence.js';
import {preorderApplicabilityProofMatches} from './preorder-investment-applicability.js';
import {bridgePreparationMaterials} from './preparation-series-bridge.js';
import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {preparationInvestmentRowKey,CloseMaterialInvestmentReminderSchema,PreparationMaterialSubmissionSchema,PreparationResponsibilitySchema,PreparationAdoptionSchema,PREPARATION_RULE_VERSION,type PreparationMaterialFact,type PreparationMaterialKind,type PreparationMaterialSubmission,type PreparationMaterialRecord,type PreparationResource,type ProductionReadinessState} from '@dx-rework/contracts/production-readiness';
import type {ConfirmDevelopmentSampleHandover,ConfirmDevelopmentSampleHandoverResult,DevelopmentSampleHandover,DevelopmentSampleHandoverReceipt} from '@dx-rework/contracts/digital-development-workspace';
import type {TrustedActorContext} from '../tools/repositories.js';
import {isRootActor} from '../access/business-authority.js';
import {businessNow,acceptanceBusinessContext,observedBusinessTime} from '../acceptance-clock/business-time.js';
import {ApplicationError} from '../platform/errors.js';
import {developmentSourceLifecycle,preorderDraftOrder,workbenchPreorderPublication} from './development-source-lifecycle.js';
import {DigitalProductionAccessPolicy,digitalForbidden} from './access-policy.js';
import {currentDevelopmentMaterialRow} from './development-current-materials.js';
import {developmentDocumentRow} from './development-round-repository.js';
import {changedHandoverMaterials,DEVELOPMENT_HANDOVER_ENTITY,SAMPLE_HANDOVER_EVENT,designElectronicBases,designSampleHandoverHistory,readDesignElectronicHandover,readFormalDesignHandover,recordFormalDesignHandover,shareApprovedDesignVersions,recordDesignElectronicHandover} from './development-electronic-handover.js';
import {formalDevelopmentHandoverEvidence,sameSample} from './development-formal-handover-evidence.js';
import {orderTimeCreated} from './order-time-created.js';
import {readCurrentFormalHandovers} from './development-current-handover-batch.js';
import {electronicMaterialOrigin,preparationContext,preparationAvailable,preparationAdoption,preparationHash,preparationIso,preparationMaterialHistory,currentPreparationMaterials,preparationResponsibility,appendPreparationMaterial,directInvestmentInstruction,type PreparationDB} from './preparation-material-repository.js';
import {materialInvestmentReminder} from './material-investment-reminder.js';
import {productionReadiness,preparationWindow,refreshPreparationWindows} from './production-readiness-repository.js';
const conflict=(message:string):never=>{throw new ApplicationError('PREPARATION_CONFLICT',message,409);};
type PreorderRecipient={actorId:string;handover:PreparationMaterialFact;evidence:ReadonlySet<string>};
function scopedApplicabilityConfirmations(rows:PreparationMaterialFact[],actorId:string,leader:boolean,originalMerch:boolean){
 return rows.map(row=>{
  if(!row.preorderApplicabilityConfirmation||leader||originalMerch&&row.recordedBy===actorId)return row;
  const hidden={...row};delete hidden.preorderApplicabilityConfirmation;return hidden;
 });
}
function preorderRecipientRows(rows:PreparationMaterialFact[],scope:PreorderRecipient,history=false){
 return rows.flatMap(row=>{
  if(row.kind==='design_handover')return row.recordId===scope.handover.recordId&&row.version===scope.handover.version?[row]:[];
  const own=row.recordedBy===scope.actorId;
  if(row.kind!=='material_investment'||history&&!own)return [];
  const shown={...row,note:own?row.note:'',evidenceIds:row.evidenceIds.filter(id=>scope.evidence.has(id))};
  if(shown.preorderApplicabilityConfirmation){
   const evidenceIds=shown.preorderApplicabilityConfirmation.evidenceIds.filter(id=>scope.evidence.has(id));
   if(own&&evidenceIds.length)shown.preorderApplicabilityConfirmation={...shown.preorderApplicabilityConfirmation,evidenceIds};
   else delete shown.preorderApplicabilityConfirmation;
  }
  return [shown];
 });
}
async function preorderRecipientScope(db:PreparationDB,actorId:string,handover:PreparationMaterialFact,history:PreparationMaterialFact[]):Promise<PreorderRecipient>{
 const priorIds=history.filter(row=>row.kind==='material_investment'&&row.recordedBy===actorId)
  .flatMap(row=>[...row.evidenceIds,...(row.preorderApplicabilityConfirmation?.evidenceIds??[])]);
 const own=priorIds.length?(await db.query<{attachment_id:string}>(
  "SELECT attachment_id FROM attachments WHERE attachment_id=ANY($1::uuid[]) AND uploaded_by=$2 AND entity_type='digital_preparation' AND entity_id=$3 AND status='ready'",
  [priorIds,actorId,handover.resource.id])).rows:[];
 return {actorId,handover,evidence:new Set([...handover.evidenceIds,...own.map(row=>row.attachment_id)])};
}
function usesInstructionHandover(
 context:Awaited<ReturnType<typeof preparationContext>>,
 prior:PreparationMaterialFact|undefined,
 history:readonly PreparationMaterialFact[],
){
 if(!context.orderId)return false;
 if(!context.sourceId)return true;
 // A source attached later cannot replace the original order handover stream.
 // Its most recent record may have been invalidated or withdrawn.
 return prior?.resource.kind==='order'&&prior.resource.id===context.orderId&&history.some(row=>
  row.recordId===prior.recordId&&row.scopeRef===prior.scopeRef&&row.resource.kind==='order'
  &&row.resource.id===context.orderId&&row.state==='ready'&&row.orderInstructionVersion!==undefined);
}
export class ProductionReadinessService{
 constructor(private readonly database:Pool,private readonly transactionClient?:PoolClient){}
 inTransaction(client:PoolClient){return new ProductionReadinessService(this.database,client);}
 private async access(db:PreparationDB,actor:TrustedActorContext,resource:PreparationResource){
  const context=await preparationContext(db,resource),policy=new DigitalProductionAccessPolicy(db),responsibility=await preparationResponsibility(db,context);
  const role=async(name:string)=>actor.actorRoles.includes(name)&&await policy.activeRole(actor.actorId,name);
  const leader=isRootActor(actor)||await role('owner_group')||await role('production_management');
  const designer=Boolean(context.source?.created_by===actor.actorId&&await role('sample_designer'));
  const history=await preparationMaterialHistory(db,context),facts=currentPreparationMaterials(history,context.orderId);
  const handover=facts.find(f=>f.kind==='design_handover'&&f.scopeRef==='whole');
  const merch=Boolean((context.order?.primary_merchandiser_id===actor.actorId||!context.order&&handover?.state==='ready'&&handover.valid&&handover.recipientId===actor.actorId)&&await role('order_merchandiser'));
  const matchedPreorder=handover?.investmentScopeBasis?.preorder&&context.sourceId?await workbenchPreorderPublication(db,context.sourceId):null;
  const originalPreorderMerch=Boolean((context.order||context.source?.workbench_generated_number===true||matchedPreorder?.converted)&&
   handover?.state==='ready'&&handover.investmentScopeBasis?.preorder&&handover.recipientId===actor.actorId&&
   (!context.order||context.order.primary_merchandiser_id===actor.actorId)&&await role('order_merchandiser'));
  const assigned=responsibility.warehouseWorkerId===actor.actorId;
  const warehouse=(await role('warehouse_receiver')||await role('warehouse_supervisor'))&&
   (assigned||await preparationAvailable(db)&&(await warehouseWork(db,actor.actorId,resource)).length>0);
  const color=responsibility.colorConfirmationWorkerId===actor.actorId&&Boolean(responsibility.colorConfirmationRole&&await role(responsibility.colorConfirmationRole));
  const readable=leader||designer||merch||originalPreorderMerch||warehouse||color||await policy.allowed(actor,resource.kind,resource.id,'technical');
  if(!readable)digitalForbidden();
  await acceptanceBusinessContext()?.assertScope(resource);
  // A draft recipient sees the effective handover and can continue the original
  // investment, with only currently shared evidence or their own uploaded receipts.
  const recipientOnly=!context.order&&(merch||originalPreorderMerch)&&!leader&&!designer&&!warehouse&&!color;
  const sourceDocument=recipientOnly&&context.sourceId?await currentDevelopmentMaterialRow(db,context.sourceId):null;
  const numberedPreorder=sourceDocument&&(context.source?.workbench_generated_number||matchedPreorder?.converted)?matchedPreorder:null;
  const preorderRecipient=handover&&preorderDraftOrder(sourceDocument?.document)&&(sourceDocument?.status==='draft'||numberedPreorder)
    ?await preorderRecipientScope(db,actor.actorId,handover,history):null;
  if(recipientOnly&&originalPreorderMerch&&!merch&&(!numberedPreorder||!preorderRecipient))digitalForbidden();
  // A technical assignment supplies progress and quantities, never the
  // procurement voucher. Downloads and history consume the same projection.
  const canReadPurchaseEvidence=leader||designer||merch||originalPreorderMerch||warehouse&&assigned;
  const scoped=(rows:PreparationMaterialFact[])=>scopedApplicabilityConfirmations(rows,actor.actorId,leader,originalPreorderMerch)
   .map(row=>{
    if(canReadPurchaseEvidence||row.kind==='design_handover'||row.kind==='color_confirmation'||warehouse&&row.kind!=='material_investment')return row;
    const visible:PreparationMaterialFact={...row,note:'',evidenceIds:[]};
    if(row.warehouseReceipt){
     visible.warehouseReceipt={...row.warehouseReceipt};
     delete visible.warehouseReceipt.receiptEvidenceLine;
    }
    return visible;
   });
  const converted=matchedPreorder?.converted&&context.sourceId?await currentDevelopmentMaterialRow(db,context.sourceId):null;
  const retained=converted?new Set<string>(converted.document.materials.map((material:{materialId:string})=>material.materialId)):null;
  return {context,policy,responsibility,preorderRecipient,
   history:preorderRecipient?preorderRecipientRows(scoped(history),preorderRecipient,true):scoped(history),
   facts:(preorderRecipient?preorderRecipientRows(scoped(facts),preorderRecipient):scoped(facts)).map(fact=>{
    if(fact.kind!=='material_investment'||!retained)return fact;
    return {...fact,quantities:fact.quantities.filter(row=>row.materialId&&retained.has(row.materialId))};
   }),
   leader,designer,merch,originalPreorderMerch,warehouse,color};
 }
 async authorize(actor:TrustedActorContext,resource:PreparationResource){await this.access(this.database,actor,resource);}
 async canDisplaySourceReadiness(db:PreparationDB,actor:TrustedActorContext,sourceId:string){
  try{await this.access(db,actor,{kind:'source',id:sourceId});return true;}
  catch(error){
   if(error instanceof ApplicationError&&(error.statusCode===403||error.statusCode===404))return false;
   throw error;
  }
 }
 async authorizeAttachmentUpload(actor:TrustedActorContext,resource:PreparationResource,transaction?:PoolClient){
  const db=transaction??this.database;
  // Serialize the attachment write with cancellation, after any object storage I/O.
  if(transaction)await db.query("SELECT pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0))");
  const {context}=await this.access(db,actor,resource);
  await this.assertPreparationActive(db,context);
 }
 private async preparationWriteBlock(db:PreparationDB,{orderId,sourceId,source}:Awaited<ReturnType<typeof preparationContext>>){
  if(sourceId&&!await wholeSourceActive(db,sourceId))
   return '开发来源已作废，不能新增办理事实';
  if(!orderId&&sourceId&&source?.workbench_generated_number&&(await developmentSourceLifecycle(db,sourceId))?.is_draft)
   return '开发草稿尚未发布，请先发布后再交接或投面辅料';
  const {rows:[state]}=await db.query<{inactive:boolean;closed:boolean}>(`SELECT
   EXISTS(SELECT 1 FROM digital_production_resource_lifecycle WHERE ((resource_kind='order' AND resource_id=$1)
    OR (resource_kind='source' AND resource_id=$2)) AND state<>'active') AS inactive,
   EXISTS(SELECT 1 FROM digital_order_closures WHERE production_order_id=$1) AS closed`,[orderId,sourceId]);
  if(state!.inactive)return '订单或开发来源已暂停、取消，不能新增办理事实';
  return state!.closed?'本单已结案，原资料和实际记录保持不变':null;
 }
 private async assertPreparationActive(db:PreparationDB,context:Awaited<ReturnType<typeof preparationContext>>){
  const blocked=await this.preparationWriteBlock(db,context);
  if(blocked)conflict(blocked);
 }
 async readResponsibility(actor:TrustedActorContext,resource:PreparationResource,db:PreparationDB){
  return (await this.access(db,actor,resource)).responsibility;
 }
 private async sampleHandoverActive(db:PreparationDB,sourceId:string,orderId:string|null){
  if(!await wholeSourceActive(db,sourceId))return false;
  const inactive=await db.query(`SELECT 1 FROM digital_production_resource_lifecycle WHERE ((resource_kind='order' AND resource_id=$1)
   OR (resource_kind='source' AND resource_id=$2)) AND state<>'active'`,[orderId,sourceId]);
  return !inactive.rowCount&&(!orderId||!(await db.query('SELECT 1 FROM digital_order_closures WHERE production_order_id=$1',[orderId])).rowCount);
 }
 private async accessibleDesignOrder(actor:TrustedActorContext,access:Awaited<ReturnType<ProductionReadinessService['access']>>){
  const {order,orderId}=access.context;
  return order&&orderId&&await access.policy.allowed(actor,'order',orderId,'technical')
   ?{id:orderId,version:Number(order.version),customer:String(order.customer_code)}:null;
 }
 private async sampleHandoverView(db:PreparationDB,actor:TrustedActorContext,sourceId:string,access:Awaited<ReturnType<ProductionReadinessService['access']>>):Promise<DevelopmentSampleHandover>{
  if(!access.designer&&!access.leader&&!access.merch)digitalForbidden();
  const document=await currentDevelopmentMaterialRow(db,sourceId);
  if(!document||document.status!=='published')return digitalForbidden();
  const round=Number(document.round_number),documentVersion=Number(document.version);
  const original=access.facts.find(fact=>fact.kind==='design_handover'&&fact.scopeRef==='whole');
  const order=await this.accessibleDesignOrder(actor,access);
  const recipientId:string|null=order?access.context.order.primary_merchandiser_id:
   !access.context.orderId&&original?.state==='ready'&&original.valid?original.recipientId:null;
  const recipient=recipientId&&await access.policy.activeRole(recipientId,'order_merchandiser')
   ?{id:recipientId,name:(await db.query<{display_name:string|null}>('SELECT display_name FROM app_users WHERE id=$1',[recipientId])).rows[0]?.display_name??null}:null;
  const formal=order?await readFormalDesignHandover(db,order.id,sourceId):null;
  const history=await designSampleHandoverHistory(db,sourceId,round);
  const current=history.find(record=>sameSample(record,round,recipient?.id,documentVersion))??null;
  const canConfirm=access.designer&&recipient!==null&&current===null&&await this.sampleHandoverActive(db,sourceId,access.context.orderId);
  const bases=await designElectronicBases(db,sourceId,{version:documentVersion,document:document.document},order);
  const orderState=order?'available':access.context.orderId?'unavailable':'not_applicable';
  const electronic=await readDesignElectronicHandover(db,{sourceId,round,recipientId:recipient?.id??null},bases,original&&electronicMaterialOrigin(original,access.history),orderState);
  const view={sourceId,round,documentVersion,recipient,electronic,canConfirm,current,history};
  return formal&&order?{...view,formal:{...formal,currentComplete:Boolean(formal.historicalCompletion&&
   formalDevelopmentHandoverEvidence(view,await orderTimeCreated(db,{kind:'order',id:order.id})))}}:view;
 }
 currentFormalHandoversInSnapshot(db:PoolClient,actor:TrustedActorContext,pairs:readonly {sourceId:string;orderId:string}[]){
  return readCurrentFormalHandovers(db,actor,pairs);
 }
 async sampleHandover(actor:TrustedActorContext,sourceId:string){
  const db=await this.database.connect();
  try{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const view=await this.sampleHandoverView(db,actor,sourceId,await this.access(db,actor,{kind:'source',id:sourceId}));
   await db.query('COMMIT');return view;
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 }
 async confirmSampleHandover(actor:TrustedActorContext,sourceId:string,input:ConfirmDevelopmentSampleHandover,key:string):Promise<ConfirmDevelopmentSampleHandoverResult>{
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))conflict('缺少有效操作标识');
  const db=await this.database.connect();
  try{
   await db.query('BEGIN');
   await db.query("SELECT pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0))");
   const resource={kind:'source' as const,id:sourceId};
   const access=await this.access(db,actor,resource);
   if(!access.designer||!await access.policy.lockActiveRole(actor.actorId,'sample_designer'))digitalForbidden();
   if(access.context.orderId)await db.query('SELECT production_order_id FROM digital_production_orders WHERE production_order_id=$1 FOR UPDATE',[access.context.orderId]);
   await db.query('SELECT source_id FROM digital_production_sources WHERE source_id=$1 FOR UPDATE',[sourceId]);
   const view=await this.sampleHandoverView(db,actor,sourceId,await this.access(db,actor,resource));
   const command=`preparation:source:${sourceId}:sample_handover`,hash=preparationHash(input);
   const old=(await db.query<{payload_hash:string;response:DevelopmentSampleHandoverReceipt}>(
    'SELECT payload_hash,response FROM digital_production_commands WHERE actor_id=$1 AND command=$2 AND key=$3',[actor.actorId,command,key])).rows[0];
   if(old&&old.payload_hash!==hash)conflict('操作标识已用于不同内容');
   if(old){await db.query('COMMIT');return {handover:view,receipt:old.response};}
   if(input.round!==view.round||input.documentVersion!==view.documentVersion||input.recipientId!==view.recipient?.id
    ||!await access.policy.lockActiveRole(input.recipientId,'order_merchandiser'))conflict('本轮资料或接收人已更新，请刷新核对');
   if(!await this.sampleHandoverActive(db,sourceId,access.context.orderId))
    conflict('本单已停止办理，原样衣交接保留');
   const receipt=view.current??{
    ...input,eventId:randomUUID(),recipientName:view.recipient!.name,confirmedBy:actor.actorId,
    confirmedByName:(await db.query<{display_name:string|null}>('SELECT display_name FROM app_users WHERE id=$1',[actor.actorId])).rows[0]?.display_name??null,
    occurredAt:businessNow().toISOString(),
   };
   if(!view.current){
    const {round,documentVersion,recipientId,recipientName,occurredAt}=receipt;
    await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
     VALUES($1,$2,$3,$4,$5,$6,$7)`,[receipt.eventId,actor.requestId,actor.actorId,SAMPLE_HANDOVER_EVENT,DEVELOPMENT_HANDOVER_ENTITY,sourceId,
     JSON.stringify({round,documentVersion,recipientId,recipientName,occurredAt})]);
   }
   await db.query('INSERT INTO digital_production_commands(actor_id,command,key,payload_hash,response) VALUES($1,$2,$3,$4,$5)',[actor.actorId,command,key,hash,JSON.stringify(receipt)]);
   const orderId=access.context.orderId;
   if(view.formal&&orderId)await recordFormalDesignHandover(db,actor,orderId,{sourceId,round:input.round,recipientId:input.recipientId},input.documentVersion,view.electronic,receipt);
   const handover=view.formal?await this.sampleHandoverView(db,actor,sourceId,await this.access(db,actor,resource))
    :view.current?view:{...view,current:receipt,canConfirm:false,history:[receipt,...view.history]};
   await db.query('COMMIT');return {handover,receipt};
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 }
 async read(actor:TrustedActorContext,resource:PreparationResource,db:PreparationDB=this.database,purpose:'preparation'|'instruction'='preparation'):Promise<ProductionReadinessState>{
  const a=await this.access(db,actor,resource),orderId=a.context.orderId;
  const readiness=orderId?await productionReadiness(db,orderId):null;
  const adoption=await preparationAdoption(db,resource),enrolled=Boolean(orderId?readiness?.adoption:adoption);
  const revision=(purpose==='instruction'?readiness?.instructionRevision:readiness?.revision)??preparationHash({source:resource.id,facts:a.facts.map(f=>[f.recordId,f.version,f.valid]),responsibility:a.responsibility});
  const writable=!await this.preparationWriteBlock(db,a.context);
  const requiresColorMatching:boolean|null=a.context.order?.requires_color_matching??null;
  const canRecord:PreparationMaterialKind[]=[];
  const originalHandover=a.facts.find(f=>f.kind==='design_handover'&&f.scopeRef==='whole');
  const instructionHandover=usesInstructionHandover(a.context,originalHandover,a.history);
  const root=isRootActor(actor);
  const canRecordInstructionHandover=writable&&instructionHandover&&resource.kind==='order'&&root;
  if(writable){
   if(canRecordInstructionHandover||!instructionHandover&&(root||a.designer))canRecord.push('design_handover');
   if(a.merch||root)canRecord.push('material_investment');
   if(a.warehouse||root)canRecord.push('fabric_receipt','accessories_ready');
   if(requiresColorMatching!==false&&(a.color||root))canRecord.push('color_confirmation');
  }
  const acknowledged=orderId&&await preparationAvailable(db)?Boolean((await db.query('SELECT 1 FROM digital_preparation_adoption_acknowledgements WHERE production_order_id=$1 AND basis_revision=$2',[orderId,revision])).rowCount):false;
  const deliveries=orderId&&await preparationAvailable(db)?(await db.query('SELECT * FROM digital_instruction_deliveries WHERE production_order_id=$1 ORDER BY recorded_at,event_id',[orderId])).rows:[];
  const ranges=orderId&&await preparationAvailable(db)?(await db.query('SELECT r.* FROM digital_bulk_work_ranges r JOIN digital_bulk_preparations p USING(preparation_id) WHERE p.production_order_id=$1 ORDER BY r.preparation_id,r.kind,r.version,r.range_id',[orderId])).rows:[];
  const sourceDocument=a.context.sourceId?await currentDevelopmentMaterialRow(db,a.context.sourceId):null;
  const candidates:PreorderMaterialApplicabilityCandidate[]=[];
  const originalInvestment=a.facts.find(row=>row.kind==='material_investment'&&row.scopeRef==='whole');
  if(writable&&a.originalPreorderMerch&&a.context.sourceId&&sourceDocument&&originalHandover&&originalInvestment){
   const confirmed=originalHandover.preorderApplicability?.originalFingerprints??{};
   for(const material of sourceDocument.document.materials){
    if(confirmed[material.materialId])continue;
    const original=preorderApplicationBasis(a.context.sourceId,sourceDocument.round_number,sourceDocument.version,originalHandover,originalInvestment,material);
    if(original?.decision.state!=='needs_same_material_proof')continue;
    const {sourceVersion,roundNumber,materialId,handover}=original.basis;
    candidates.push({sourceVersion,roundNumber,materialId,handover,investment:{recordId:originalInvestment.recordId,version:originalInvestment.version},name:material.name,fields:[...original.decision.filled],
     state:original.decision.state,reason:'如原真实材料未换，请凭原采购依据确认本轮只补齐资料。'});
   }
  }
  // Read-only copy of the recipient's own physical receipt, never the
  // electronic checklist or the previous recipient's history.
  const received=a.merch&&a.context.sourceId&&sourceDocument?.status==='published'
   ?(await designSampleHandoverHistory(db,a.context.sourceId,sourceDocument.round_number))
    .find(r=>sameSample(r,sourceDocument.round_number,actor.actorId,sourceDocument.version)):undefined;
  const sourceIsPreorderDraft=sourceDocument?.status==='draft'&&Boolean(preorderDraftOrder(sourceDocument.document))&&
   !(a.context.source?.workbench_generated_number&&await workbenchPreorderPublication(db,a.context.sourceId!));
  const handover=a.facts.find(f=>f.kind==='design_handover'&&f.scopeRef==='whole'&&f.state==='ready'&&f.valid&&f.investmentScopeBasis);
  const investment=a.facts.find(f=>f.kind==='material_investment'&&f.scopeRef==='whole');
  const reminder=handover&&orderId&&!(investment?.state==='ready'&&investment.valid)?await materialInvestmentReminder(db,{sourceId:a.context.sourceId,orderId,handoverId:handover.recordId,scopeFingerprint:handover.investmentScopeBasis!.fingerprint}):null;
  const orderInstruction=canRecordInstructionHandover&&orderId?await directInvestmentInstruction(db,orderId):null;
  const cutover=orderId?readiness?.fabric.warehouseInspection?.cutover:await readWarehouseCutover(db,resource);
  const asOf=businessNow().toISOString();
  const warehouseFacts=orderId&&a.warehouse&&cutover&&!a.preorderRecipient?
   (await readWarehouseFabricReceiptBasis(db,{kind:'order',id:orderId},asOf))?.work:undefined;
  const receipts=!a.preorderRecipient&&investment?.investmentScopeBasis?await readPurchaseReceipts(db,a.context,a.facts,a.history,asOf):[];
  const progress=receipts.map(row=>({...(row.noReceiptYet?{noReceiptYet:true as const}:{}),kind:row.kind,materialId:row.materialId,lineId:row.lineId,name:row.name,received:row.received,
   invested:row.purchase.invested,pending:row.balance.procurementRemaining}));
  const prior=orderId&&handover&&(a.merch||a.designer||a.leader||a.warehouse)
   ?await readPriorPurchases(db,orderId,a.history,handover,asOf):[];
  const plan=a.merch||root?await purchasePlan(db,a.context,a.facts,false,receipts):undefined;
  return {...(plan?{purchasePlan:plan}:{}),...(received?{sampleReceipt:{round:received.round,documentVersion:received.documentVersion,
   occurredAt:received.occurredAt,confirmedByName:received.confirmedByName}}:{}),...(progress.length?{purchaseProgress:progress}:{}),...(prior.length?{priorPurchases:prior}:{}),...(warehouseFacts?{warehouseReceiptFacts:warehouseFacts}:{}),...(cutover?{warehouseReceiptCutover:{mode:cutover.mode,generation:cutover.generation}}:{}),...(candidates.length?{preorderApplicabilityCandidates:candidates}:{}),...(reminder?{materialInvestmentReminder:{...reminder,canClose:writable&&!reminder.termination&&reminder.enabled
   &&reminder.status!=='waiting'&&(a.merch||root)}}:{}),...(canRecordInstructionHandover?{orderInstructionVersion:orderInstruction?.version??null}:{}),sourceIsPreorderDraft:sourceIsPreorderDraft===true,sourceDocumentVersion:sourceDocument?.version??null,lines:a.context.lines.map(l=>({lineId:l.line_id,color:l.color,poNumber:l.po_number,orderQuantity:l.order_quantity})),resource,orderId,sourceId:a.context.sourceId,enrolled,ruleVersion:enrolled?PREPARATION_RULE_VERSION:null,revision,facts:a.facts,history:a.history,canRecord,responsibility:a.responsibility,
   requiresColorMatching,canAssign:writable&&a.leader&&requiresColorMatching!==false,
   canDeliverInstruction:false,canAcknowledgeAdoption:writable&&!enrolled&&Boolean(orderId)&&(a.merch||root),canAdopt:writable&&!enrolled&&Boolean(orderId)&&a.leader&&acknowledged,adoptionAcknowledged:acknowledged,
   adoptionReason:enrolled?null:'历史单未自动套用；主跟单核对预览后由供应链总监、老板或 Root 明确采用，完成实绩不重算',finalReasons:readiness?.finalReasons??[],technicalRevision:readiness?.technical?.revision??null,
   draftWindow:orderId?await preparationWindow(db,orderId,'draft'): {startedAt:null,dueAt:null,completedAt:null,minutes:null,reason:'正式单形成前保留真实投料及到仓记录',status:'waiting'},
   finalWindow:orderId?await preparationWindow(db,orderId,'final',readiness?.finalReasons):{startedAt:null,dueAt:null,completedAt:null,minutes:null,reason:null,status:'waiting'},
   instructionDeliveries:deliveries.map(r=>({eventId:r.event_id,instructionVersion:r.instruction_version,recipient:r.recipient,occurredAt:preparationIso(r.occurred_at)!,note:r.note,evidenceIds:r.evidence_ids})),
   ranges:ranges.map(r=>({rangeId:r.range_id,preparationId:r.preparation_id,kind:r.kind,version:r.version,lineIds:r.line_ids,complete:r.complete,pendingMaterialIds:r.pending_material_ids,note:r.note,recordedAt:preparationIso(r.occurred_at)!,evidenceIds:r.evidence_ids,basis:r.basis_json}))};
 }
 async stockList(actor:TrustedActorContext){
  const policy=new DigitalProductionAccessPolicy(this.database);
  if(!isRootActor(actor)&&!await policy.activeRole(actor.actorId,'warehouse_receiver')&&!await policy.activeRole(actor.actorId,'warehouse_supervisor'))digitalForbidden();
  return stockBalances(await stockLots(this.database,{all:true}));
 }
 async stock(actor:TrustedActorContext,resource:PreparationResource,input:StockUse,key:string){
  return this.command(actor,resource,'use_stock',input,key,async(db,a)=>{
   if(!a.merch&&!isRootActor(actor))digitalForbidden();
   const plan=await purchasePlan(db,a.context,a.facts,true,await readPurchaseReceipts(db,a.context,a.facts,a.history));
   if(!plan||!a.context.sourceId||!a.context.orderId)return conflict('请先核对正式订单和财务核价');
   await reserveStock(db,actor.actorId,a.context.sourceId,plan,input);
  });
 }
 async advance(actor:TrustedActorContext,resource:PreparationResource,input:AdvanceApplication,key:string){
  return this.command(actor,resource,'advance_purchase',input,key,async(db,a)=>{
   if(!a.merch&&!isRootActor(actor))digitalForbidden();
   await submitAdvance(db,a.context,a.facts,actor,input);
  });
 }
 private async command(actor:TrustedActorContext,resource:PreparationResource,action:string,input:unknown,key:string,work:(db:PoolClient,a:Awaited<ReturnType<ProductionReadinessService['access']>>)=>Promise<void|
  {pending:{resource:PreparationResource;key:string}}|{continued:{resource:PreparationResource;key:string;hash:string;rowIndex:number;last:boolean}}>){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))conflict('缺少有效操作标识');
  const db=this.transactionClient??await this.database.connect();try{
   if(!this.transactionClient)await db.query('BEGIN');
   await db.query("SELECT pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0))");
   const a=await this.access(db,actor,resource);
   if(!await preparationAvailable(db))conflict('产前资料版本尚未安装');
   if(a.context.orderId)await db.query('SELECT production_order_id FROM digital_production_orders WHERE production_order_id=$1 FOR UPDATE',[a.context.orderId]);
   if(a.context.sourceId)await db.query('SELECT source_id FROM digital_production_sources WHERE source_id=$1 FOR UPDATE',[a.context.sourceId]);
   await this.assertPreparationActive(db,a.context);
   const record=action==='record'?input as PreparationMaterialRecord:null;
   const instructionHandover=record?.kind==='design_handover'&&usesInstructionHandover(a.context,
    a.facts.find(f=>f.kind===record.kind&&f.scopeRef===record.scopeRef),a.history);
   // The original order route owns both range authorization and write retries.
   if(instructionHandover&&resource.kind!=='order')digitalForbidden();
   if(!isRootActor(actor)){
    let required:string|null=null;
    if(record){
     const {kind}=record;
     if(kind==='design_handover'&&a.designer&&!instructionHandover)required='sample_designer';
     else if(kind==='material_investment'&&a.merch)required='order_merchandiser';
     else if(['fabric_receipt','accessories_ready'].includes(kind)&&a.warehouse)required=actor.actorRoles.includes('warehouse_supervisor')?'warehouse_supervisor':'warehouse_receiver';
     else if(kind==='color_confirmation'&&a.color)required=a.responsibility.colorConfirmationRole;
    }else if(action==='confirm_preorder_material'){if(a.originalPreorderMerch)required='order_merchandiser';}
    else if(action==='use_stock'||action==='advance_purchase'||action==='acknowledge'||action==='close_material_investment_reminder'){if(a.merch)required='order_merchandiser';}
    else if(a.leader)required=actor.actorRoles.includes('owner_group')?'owner_group':'production_management';
    if(!required||!await a.policy.lockActiveRole(actor.actorId,required))digitalForbidden();
   }
   const command=`preparation:${resource.kind}:${resource.id}:${action}`,hash=preparationHash(input);
   const prior=(await db.query('SELECT payload_hash,response FROM digital_production_commands WHERE actor_id=$1 AND command=$2 AND key=$3',[actor.actorId,command,key])).rows[0];
   // Eligibility is rechecked before replay; a revoked user cannot recover prior private responses.
   if(prior&&prior.payload_hash!==hash)conflict('操作标识已用于不同内容');
   if(prior){
    const original=prior.response as ProductionReadinessState,scope=a.preorderRecipient;
    const subject=a.context.orderId?{kind:'order' as const,id:a.context.orderId}:resource;
    // A replay must not restore an obsolete color action after a route change.
    const colorChanged=(original.requiresColorMatching===false)!==(a.context.order?.requires_color_matching===false);
    const response=colorChanged||original.purchasePlan||record?.kind==='fabric_receipt'&&await readWarehouseCutover(db,subject,a.context.sourceId)
     ?await this.read(actor,resource,db):original;
    const scoped=(rows:PreparationMaterialFact[])=>scopedApplicabilityConfirmations(rows,actor.actorId,a.leader,a.originalPreorderMerch);
    if(!this.transactionClient)await db.query('COMMIT');
    return {...response,history:scope?preorderRecipientRows(scoped(response.history),scope,true):scoped(response.history),
     facts:scope?preorderRecipientRows(scoped(response.facts),scope):scoped(response.facts)};
   }
   const effect=await work(db,a);
   if(effect&&'pending' in effect){
    const response=await this.read(actor,resource,db);
    if(!this.transactionClient)await db.query('COMMIT');
    return {...response,warehouseReceiptPending:effect.pending};
   }
   if(action!=='advance_purchase'&&a.context.orderId){await bridgePreparationMaterials(db,a.context,actor.actorId);await refreshPreparationWindows(db,a.context.orderId);await new BulkPreparationService(this.database).sync(db,actor,a.context.orderId);
    await syncCostHandoff(db,this.database,actor,a.context.orderId);
   }
   const response=await this.read(actor,resource,db);
   if(effect&&'continued' in effect){
    const old=effect.continued;
    await recordWarehouseContinuationRow(db,actor.actorId,old,{resource,key});
    if(old.last){
     const originalResponse=old.resource.kind===resource.kind&&old.resource.id===resource.id?response:await this.read(actor,old.resource,db);
     await db.query('INSERT INTO digital_production_commands(actor_id,command,key,payload_hash,response) VALUES($1,$2,$3,$4,$5)',
      [actor.actorId,originalReceiptCommand(old.resource),old.key,old.hash,JSON.stringify(originalResponse)]);
    }
   }
   await db.query('INSERT INTO digital_production_commands(actor_id,command,key,payload_hash,response) VALUES($1,$2,$3,$4,$5)',[actor.actorId,command,key,hash,JSON.stringify(response)]);
   await db.query("INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state) VALUES($1,$2,$3,$4,'digital_preparation',$5,$6)",[randomUUID(),actor.requestId,actor.actorId,`preparation_${action}`,resource.id,JSON.stringify(input)]);
   if(!this.transactionClient)await db.query('COMMIT');return response;
  }catch(error){if(!this.transactionClient)await db.query('ROLLBACK');throw error;}finally{if(!this.transactionClient)db.release();}
 }
 async bindFiles(db:PreparationDB,actor:TrustedActorContext,resource:PreparationResource,ids:string[],purpose?:'warehouse-receipt'){
  const a=await this.access(db,actor,resource);
  const source=a.context.sourceId?await currentDevelopmentMaterialRow(db,a.context.sourceId):null;
  const handover=a.merch?a.facts.find(f=>f.kind==='design_handover'&&f.state==='ready'&&f.valid):undefined;
  const sourceFiles=source&&(source.status==='published'||a.designer||isRootActor(actor))
   ?source.document.files.map((f:{attachmentId:string})=>f.attachmentId):handover?.evidenceIds??[];
  for(const id of [...ids].sort()){
   const row=(await db.query('SELECT * FROM attachments WHERE attachment_id=$1 FOR UPDATE',[id])).rows[0];
   if(!row||row.status!=='ready')conflict('凭证尚未上传完成或已失效');
   if(purpose==='warehouse-receipt'){
    if(!['image/jpeg','image/png','image/webp','application/pdf'].includes(row.mime_type))conflict('收货单请上传图片或 PDF');
    // A delivery can contain multiple materials. Only reuse its original
    // receipt evidence here, never a design picture or unrelated document.
    if(row.entity_type&&(row.entity_type!=='digital_preparation'||
     !a.history.some(fact=>(fact.kind==='fabric_receipt'||fact.kind==='accessories_ready')&&fact.evidenceIds.includes(id))))digitalForbidden();
   }
   if(row.entity_type==='digital_preparation'&&[a.context.sourceId,a.context.orderId].includes(row.entity_id)){
    if(a.preorderRecipient&&!a.preorderRecipient.evidence.has(id))digitalForbidden();
    continue;
   }
   if(row.entity_type==='digital_development'&&row.entity_id===a.context.sourceId&&sourceFiles.includes(id)&&
    (!a.preorderRecipient||a.preorderRecipient.evidence.has(id)))continue;
   if(row.entity_type||row.uploaded_by!==actor.actorId)digitalForbidden();
   await db.query("UPDATE attachments SET entity_type='digital_preparation',entity_id=$2,updated_at=CURRENT_TIMESTAMP WHERE attachment_id=$1",[id,resource.id]);
  }
 }
 warehouseOrders(actor:TrustedActorContext,input:WarehouseReceiptPageQuery){
  return warehouseOrderPage(this.database,actor,input);
 }
 warehouseFabricStock(actor:TrustedActorContext){
  return warehouseFabricStock(this.database,actor);
 }
 warehouseReceipts(actor:TrustedActorContext,input:WarehouseReceiptPageQuery,reconciliation=false){
  return warehouseReceiptPage(this.database,actor,input,reconciliation);
 }
 warehouseOrderReceipts(actor:TrustedActorContext,resource:PreparationResource){
  return readWarehouseReceiptWork(this.database,actor,resource,db=>this.read(actor,resource,db),true,'order');
 }
 warehouseReceiptWork(actor:TrustedActorContext,resource:PreparationResource,reconciliation=false){
  return readWarehouseReceiptWork(this.database,actor,resource,db=>this.read(actor,resource,db),reconciliation);
 }
 warehouseReceiptContinuationPage(actor:TrustedActorContext,resource:PreparationResource,input:WarehouseReceiptContinuationQuery){
  return readWarehouseReceiptWork(this.database,actor,resource,db=>this.read(actor,resource,db),false,input);
 }
 /** Shares the original lifecycle lock, role and idempotency boundary, but
  * a WH-01 link cannot bridge facts, refresh SLA, or register a receipt. */
 private async warehouseReconciliationCommand<T>(actor:TrustedActorContext,resource:PreparationResource,
  name:string,input:unknown,key:string,work:(db:PoolClient,view:ProductionReadinessState,asOf:string)=>Promise<T>){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))conflict('缺少有效操作标识');
  const db=this.transactionClient??await this.database.connect();
  try{
   if(!this.transactionClient)await db.query('BEGIN');
   await db.query("SELECT pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0))");
   const access=await this.access(db,actor,resource),{orderId,sourceId}=access.context;
   if(isRootActor(actor)||name==='reconcile'&&!access.warehouse)digitalForbidden();
   const roles=actor.actorRoles.filter(role=>role==='warehouse_receiver'||role==='warehouse_supervisor');
   let effective=false;
   for(const role of roles)if(await access.policy.lockActiveRole(actor.actorId,role)){effective=true;break;}
   if(!effective)digitalForbidden();
   if(!await warehouseReceiptReconciliationAvailable(db))conflict('历史收料核对版本尚未安装');
   if(orderId)await db.query('SELECT production_order_id FROM digital_production_orders WHERE production_order_id=$1 FOR UPDATE',[orderId]);
   if(sourceId)await db.query('SELECT source_id FROM digital_production_sources WHERE source_id=$1 FOR UPDATE',[sourceId]);
   await this.assertPreparationActive(db,access.context);
   if(orderId&&resource.kind!=='order')conflict('请从当前正式单核对，原预下单凭证保留');
   if(!orderId&&sourceId&&(await developmentDocumentRow(db,sourceId))?.status!=='published'&&
    !await workbenchPreorderPublication(db,sourceId))conflict('未发布来源不能核对实际收料');
   if(name==='attest'){
    const context=acceptanceBusinessContext();
    if(!context?.scenarioId||!await context.acceptsActor(actor.actorId))digitalForbidden();
   }
   const view=await this.read(actor,resource,db);
   if(name==='reconcile'&&!view.canRecord.includes('fabric_receipt'))digitalForbidden();
   const command=`preparation:${resource.kind}:${resource.id}:warehouse_receipt_${name}`,hash=preparationHash(input);
   const prior=(await db.query('SELECT payload_hash,response FROM digital_production_commands WHERE actor_id=$1 AND command=$2 AND key=$3',
    [actor.actorId,command,key])).rows[0];
   if(prior&&prior.payload_hash!==hash)conflict('操作标识已用于不同内容');
   const response:T=prior?prior.response:await work(db,view,businessNow().toISOString());
   if(!prior)await db.query('INSERT INTO digital_production_commands(actor_id,command,key,payload_hash,response) VALUES($1,$2,$3,$4,$5)',
    [actor.actorId,command,key,hash,JSON.stringify(response)]);
   if(!this.transactionClient)await db.query('COMMIT');
   return response;
  }catch(error){if(!this.transactionClient)await db.query('ROLLBACK');throw error;}finally{if(!this.transactionClient)db.release();}
 }
 async attestWarehouseReceipt(actor:TrustedActorContext,resource:PreparationResource,raw:unknown,key:string){
  const input=WarehouseReceiptAttestationSchema.parse(raw);
  return this.warehouseReconciliationCommand(actor,resource,'attest',input,key,async(db,view,asOf)=>{
   const item=findWarehouseReceiptReconciliationItem(deriveWarehouseReceiptWork(view,asOf),input);
   const pair=originalWarehouseReconciliationPair(view.history,item,input);
   if(Date.parse(pair.old.occurredAt!)>Date.parse(asOf))conflict('原实收时间不在当前核对范围内');
   return createWarehouseOperatorAttestation(db,actor,resource,input,input.side==='legacy'?pair.old:pair.batch);
  });
 }
 async reconcileWarehouseReceipt(actor:TrustedActorContext,resource:PreparationResource,raw:unknown,key:string){
  const input=WarehouseReceiptReconciliationSchema.parse(raw);
  return this.warehouseReconciliationCommand(actor,resource,'reconcile',input,key,async(db,view,asOf)=>{
   const scopes=[resource,...(resource.kind==='order'&&view.sourceId?[{kind:'source' as const,id:view.sourceId}]:[])];
   const bindings=await readWarehouseReceiptReconciliations(db,scopes);
   const current=scopes.flatMap(scope=>bindings.get(reconciliationResourceKey(scope))??[]);
   // Find the previous version by the immutable quantity row, even if the
   // procurement or evidence changed since the last confirmation.
   const prior=current.find(row=>sameReceiptRef(row.legacy.ref,input.legacy.ref)&&row.legacy.quantityRowKey===input.legacy.quantityRowKey);
   if((prior?.generation??0)!==input.expectedGeneration)conflict('历史收料核对已更新，请重新读取');
   const generation=input.expectedGeneration+1;
   let binding:Extract<typeof input,{action:'confirm'}>,proofAttachmentIds:string[]=[];
   if(input.action==='revoke'){
    // The active warehouse role reconciles only the original receipt scope.
    // Revoke the immutable link itself, not a former procurement row that may
    // have disappeared after a legitimate PO or supplier correction.
    if(prior?.state!=='confirmed')return conflict('本单没有匹配该原数量行的可撤销核对');
    const {scopeRef,materialId,lineId,supplierId,unit,investment,materialFingerprint,legacy,batch,relation,proof}=prior;
    binding={scopeRef,materialId,lineId,supplierId,unit,investment,materialFingerprint,legacy,batch,relation,proof,
     action:'confirm',note:input.note,expectedGeneration:input.expectedGeneration};
   }else{
    if(prior?.state==='confirmed')conflict('该原数量行已有核对记录，请先撤销原核对');
    const item=findWarehouseReceiptReconciliationItem(deriveWarehouseReceiptWork(view,asOf),input);
    const pair=originalWarehouseReconciliationPair(view.history,item,input);
    if(Date.parse(pair.old.occurredAt!)>Date.parse(asOf))conflict('原实收时间不在当前核对范围内');
    proofAttachmentIds=await verifyWarehouseReconciliationProof(db,resource,input,pair,current);
    await this.bindFiles(db,actor,resource,proofAttachmentIds);
    binding=input;
   }
   const state=input.action==='revoke'?'revoked':'confirmed';
   await appendWarehouseReceiptReconciliation(db,resource,actor.actorId,binding,generation,state,proofAttachmentIds);
   return {generation,state};
  });
 }
 /** One real batch uses the original evidence table, original role and
  * transaction. It does not certify inspection/quality or imply readiness. */
 async recordWarehouseReceiptBatch(actor:TrustedActorContext,resource:PreparationResource,raw:unknown,key:string){
  const request=WarehouseReceiptSubmissionSchema.parse(raw);
  return this.command(actor,resource,'record',request,key,async(db,a)=>{
   if(!a.warehouse&&!isRootActor(actor))digitalForbidden();
   if(a.context.orderId&&resource.kind!=='order')conflict('请从当前正式单办理，原预下单凭证保留');
   const now=businessNow().toISOString();
   if(request.occurredAt&&Date.parse(request.occurredAt)>Date.parse(now))conflict('实收时间不能在未来');
   if(resource.kind==='source'&&(await developmentDocumentRow(db,resource.id))?.status!=='published'&&
    !await workbenchPreorderPublication(db,resource.id))conflict('未发布开发来源不能办理实收');
   const view=await this.read(actor,resource,db);
   if(!view.canRecord.includes(request.kind))digitalForbidden();
   const items=deriveWarehouseReceiptWork(view,now),cutover=request.kind==='fabric_receipt'?
    await readWarehouseCutover(db,resource,a.context.sourceId):null;
   if(cutover&&(cutover.mode==='safe_read'||!warehouseCutoverScopesCurrent(items,cutover)))conflict(warehouseCutoverPaused);
   if(request.continuesReceipt&&(!cutover||request.kind!=='fabric_receipt'))conflict('本采购范围没有可继续的原收布提交');
   const continuation=request.continuesReceipt;
   if(continuation&&(continuation.key===key||!(continuation.resource.kind===resource.kind&&continuation.resource.id===resource.id||
     continuation.resource.kind==='source'&&continuation.resource.id===a.context.sourceId)))conflict('继续办理的原提交不属于本单');
   const pending=continuation?await pendingWarehouseReceiptOrigin(db,actor.actorId,continuation.resource,continuation.key):null;
   const rowIndex=continuation?.rowIndex??0;
   const item=items.find(row=>row.kind===request.kind&&row.scopeRef===request.scopeRef&&
    row.materialId===request.materialId&&row.lineId===request.lineId&&row.basis.supplierId===request.supplierId&&row.basis.unit===request.unit&&
    row.basis.adoptedRef===request.materialFingerprint&&row.purchase.original.recordId===request.investment.recordId&&
    row.purchase.original.version===request.investment.version);
   if(!item)return conflict('原投料、款色、单位或采用资料已变化，请重新读取');
   // Do not date a correction or a resumed receipt as a second delivery.
   const replaced=request.replaces&&item.activeBatches.find(row=>sameReceiptRef(row.ref,request.replaces!));
   if(request.replaces&&!replaced)conflict('原收料批次已变化，请重新读取');
   const input={...request,occurredAt:replaced?.occurredAt??pending?.original.occurredAt??now};
   const occurred=Date.parse(input.occurredAt);
   if(occurred>Date.parse(now))conflict('实收时间不能在未来');
   if(pending){
    if(pending.original.quantities.length>1&&continuation?.rowIndex===undefined)conflict('原提交有多条数量行，请选择要继续的原明细');
    if(!pending.remainingRows.includes(rowIndex))conflict('该原数量行已办理或不存在，请读取原提交剩余明细');
    if(!input.receiptEvidenceLine&&!input.replaces)conflict('原提交须补齐可核对的独立凭证明细或准确订正原批');
    const original=pending.original;
    if(!['ready','partial'].includes(original.state)||original.scopeRef!==input.scopeRef||
     original.occurredAt&&Date.parse(original.occurredAt)!==occurred)conflict('原未过账实收的范围或已填写时间不同，请核对原请求');
    const row=original.quantities[rowIndex];
    if(row&&(row.materialId&&row.materialId!==input.materialId||row.lineId&&row.lineId!==input.lineId||
     row.unit!==input.unit||!input.replaces&&row.quantity!==Number(input.quantity)))
     conflict('实收的物料、PO、单位或原已填写数量不符，请核对原数量行');
   }
   if(cutover&&!cutover.scopeKeys.includes(warehouseCutoverScopeKey(item)))conflict('不在当前收布采购范围，请核对原件');
   if(input.receiptEvidenceLine&&!input.evidenceIds.includes(input.receiptEvidenceLine.attachmentId))conflict('所选物理凭证明细需引用本次原收料凭证');
   if(occurred<Date.parse(item.purchase.investedAt)||
     !replaced&&!pending&&request.occurredAt&&Date.parse(request.occurredAt)<Date.parse(item.purchase.investedAt))conflict('实收不能早于本项真实投料');
   const scopeRef=warehouseReceiptScope(item.materialId,item.lineId),target=item.basis.resource;
   const original=view.history.filter(row=>row.warehouseReceipt&&row.kind===input.kind&&row.scopeRef===scopeRef&&
    row.resource.kind===target.kind&&row.resource.id===target.id).sort((left,right)=>right.version-left.version)[0];
   if((original?.version??0)!==input.expectedReceiptVersion)conflict('收料批次已更新，请重新读取');
   const movement=warehouseReceiptMovements(view.history,item.basis),nextVersion=input.expectedReceiptVersion+1;
   if(input.receiptEvidenceLine){
    const submitted=input.receiptEvidenceLine;
    const identity=(line:{documentNumber:string;line:string})=>JSON.stringify(
     [line.documentNumber.normalize('NFKC').toUpperCase(),line.line.normalize('NFKC').toUpperCase()]);
    const proofKey=identity(submitted),isCorrectionTarget=(ref:{recordId:string;version:number})=>Boolean(input.replaces&&sameReceiptRef(input.replaces,ref));
    const id=(ref:{recordId:string;version:number})=>JSON.stringify([ref.recordId,ref.version]);
    const replaced=new Set(movement.flatMap(row=>row.replaces?[id(row.replaces)]:[]));
    const proofByVersion=new Map(view.history.flatMap(row=>row.warehouseReceipt?.receiptEvidenceLine?
     [[id(row),identity(row.warehouseReceipt.receiptEvidenceLine)] as const]:[]));
    // Quantity-only corrections do not relinquish their physical document line.
    const occupiedProof=new Map<string,string>();
    for(const row of movement){
     const ref=id(row.original),proof=proofByVersion.get(ref)??(row.replaces?occupiedProof.get(id(row.replaces)):undefined);
     if(proof)occupiedProof.set(ref,proof);
    }
    const same=movement.some(row=>row.valid&&!isCorrectionTarget(row.original)&&!replaced.has(id(row.original))&&
     occupiedProof.get(id(row.original))===proofKey);
    const related=warehouseCutoverResources(resource,a.context.sourceId);
    const approvals=cutover?await readWarehouseReceiptReconciliations(db,related):null;
    const duplicateBinding=related.some(scope=>approvals?.get(reconciliationResourceKey(scope))?.some(row=>row.state==='confirmed'&&row.proofValid&&
     row.materialId===input.materialId&&row.lineId===input.lineId&&row.scopeRef===input.scopeRef&&
     row.supplierId===input.supplierId&&row.unit===input.unit&&row.proof.mode==='document'&&
     ((!isCorrectionTarget(row.batch)||row.relation==='independent')&&identity(row.proof.legacy)===proofKey||
      !isCorrectionTarget(row.batch)&&identity(row.proof.batch)===proofKey)));
    if(same||duplicateBinding)conflict('同一采购范围的原凭证明细已经登记，不能重复加批');
   }
   const revised=[...movement,{basis:item.basis,
    original:{recordId:original?.recordId??'first-native-batch',version:nextVersion},
    ...(input.replaces?{replaces:input.replaces}:{}),quantity:{unit:input.unit,quantity:input.quantity},occurredAt:input.occurredAt,valid:true}];
   const valid=scopedWarehouseReceiptQuantity(item.basis,revised,now);
   if(!valid)conflict('订正目标不是本项当前有效收料批次，或原实收资料需要核对');
   if(input.replaces&&a.context.orderId&&item.basis.resource.kind==='source'){
    const instructionMaterialId=sourcedInstructionMaterialId(a.context.orderId,item.basis.resource.id,item.materialId);
    const sent=materialIssuesOnScope(await originalMaterialIssueHistory(db,a.context.orderId),instructionMaterialId,item.basis);
    const resolved=cutover&&view.warehouseReceiptFacts?.find(row=>row.kind===item.kind&&row.materialId===item.materialId&&
     row.lineId===item.lineId&&row.scopeRef===item.scopeRef&&row.basis.adoptedRef===item.basis.adoptedRef);
    if(!sent||sent.length&&!projectWarehouseIssueAllocation(input.unit,
     [...revised,...(resolved?legacyMaterialIssueMovements(resolved,input.replaces):[])],sent))
     conflict('本批已有实际发料，订正后数量及时间须涵盖原已发记录');
   }
   const evidence:WarehouseReceiptBatchEvidence={kind:input.kind,scopeRef:input.scopeRef,materialId:input.materialId,
    lineId:input.lineId,supplierId:input.supplierId,unit:input.unit,investment:input.investment,materialFingerprint:input.materialFingerprint,quantity:input.quantity,
    ...(input.receiptEvidenceLine?{receiptEvidenceLine:input.receiptEvidenceLine}:{}),
    ...(input.replaces?{replaces:input.replaces}:{})};
   // Keep replays, corrections and the original legacy reconciliation
   // contract intact. Only a newly posted physical batch needs a new check.
   const physical=!input.replaces&&!pending;
   if(physical&&!input.evidenceIds.length&&needsFirstDeliveryNote(items,item))conflict('首次收料请上传收货单（图片或 PDF）');
   await this.bindFiles(db,actor,resource,input.evidenceIds,physical?'warehouse-receipt':undefined);
   const quantity=Number(input.quantity);
   const receiptRef=await appendPreparationMaterial(db,a.context,actor.actorId,{kind:input.kind,scopeRef,expectedVersion:input.expectedReceiptVersion,
    state:'partial',occurredAt:input.occurredAt,note:input.note,quantities:quantity?[{lineId:input.lineId,materialId:input.materialId,
     name:item.name,quantity,unit:input.unit}]:[],evidenceIds:input.evidenceIds,sourceDocumentVersion:null,recipientId:null},{target,evidence});
   if(input.kind==='accessories_ready'&&a.context.sourceId)
    await recordStockReceipt(db,actor.actorId,a.context.sourceId,receiptRef,evidence,input.occurredAt,input.evidenceIds,item);
   return pending?{continued:{resource:pending.resource,key:pending.key,hash:pending.hash,rowIndex,last:pending.remainingRows.length===1}}:undefined;
  });
 }
 async record(actor:TrustedActorContext,resource:PreparationResource,raw:PreparationMaterialSubmission,key:string){
  const request=PreparationMaterialSubmissionSchema.parse(raw);
  if(request.scopeRef.startsWith(warehouseReceiptScopePrefix))conflict('请从原收料批次办理入口登记或订正');
  return this.command(actor,resource,'record',request,key,async(db,a)=>{
   const now=businessNow().toISOString();
   if(request.occurredAt&&Date.parse(request.occurredAt)>Date.parse(now))conflict('实际时间不能在未来');
   const prior=a.facts.find(f=>f.kind===request.kind&&f.scopeRef===request.scopeRef);
   const originalTime=request.kind==='design_handover'&&prior?.state==='ready'?prior.occurredAt:undefined;
   const input:PreparationMaterialRecord={...request,occurredAt:['ready','partial'].includes(request.state)?originalTime??now:null};
   if(input.kind==='color_confirmation'&&a.context.order?.requires_color_matching===false)conflict('设计已选择无需对色，不重复建立确认步骤');
   const state=await this.read(actor,resource,db);if(!state.canRecord.includes(input.kind))digitalForbidden();

   if(input.kind==='fabric_receipt'){
    const canonical=a.context.orderId?{kind:'order' as const,id:a.context.orderId}:resource;
    const cutover=await readWarehouseCutover(db,canonical,a.context.sourceId);
    if(cutover){
     // The old native envelope has no immutable delivery line or typed
     // correction target. Preserve it exactly, never reinterpret its total.
     const pending=await preserveLegacyWarehouseReceipt(db,actor.actorId,resource,key,preparationHash(request),input);
     return {pending};
    }
   }
   if((prior?.version??0)!==input.expectedVersion)conflict('本项资料已更新，请刷新后追加订正');
   // A note or evidence revision is not a new completion. Receipt batches and investment lines have their own clocks.
   if(prior?.valid&&prior.state===input.state&&(input.state==='ready'||input.state==='partial')&&
    (input.kind==='color_confirmation'||input.kind==='accessories_ready'||input.kind==='fabric_receipt')&&
    isDeepStrictEqual(prior.quantities,input.quantities))input.occurredAt=prior.occurredAt;
   let handoverAt:string|undefined;
   if(input.kind==='design_handover'){
    const useInstruction=usesInstructionHandover(a.context,prior,a.history);
    if(!useInstruction&&input.orderInstructionVersion!==undefined)conflict('设计交接须引用当前已保存投料草稿或有效发布资料版本');
    if(input.state==='ready'){
     if(!input.recipientId||!await a.policy.lockActiveRole(input.recipientId,'order_merchandiser'))conflict('请指定有效订单跟单接收资料');
     if(a.context.order?.primary_merchandiser_id&&a.context.order.primary_merchandiser_id!==input.recipientId)conflict('请交给本单主跟单，不另建第二责任人');
     if(useInstruction&&a.context.orderId){
      const instruction=await directInvestmentInstruction(db,a.context.orderId);
      if(prior?.investmentScopeBasis?.orderInstructionVersion!==input.orderInstructionVersion)handoverAt=now;
      if(input.sourceDocumentVersion!==null||input.orderInstructionVersion!==instruction?.version||a.context.sourceId&&!instruction)
       conflict('设计交接须引用当前已保存的本单制单版本；资料变更后请重新读取');
     }else if(a.context.sourceId){
      const d=await currentDevelopmentMaterialRow(db,a.context.sourceId);
      const preorder=d?.status==='draft'&&d.document.customerOrderDraft?.withOrder===true&&d.document.customerOrderDraft.stage==='preorder';
      if(!d||d.status!=='published'&&!preorder||d.version!==input.sourceDocumentVersion)
       conflict('设计交接须引用当前已保存投料草稿或有效发布资料版本');
      if(d.status==='published'&&prior?.state==='ready'&&input.scopeRef==='whole'&&
       await changedHandoverMaterials(db,a.context.sourceId,prior,d))handoverAt=now;
      if(preorder&&!d.document.materials.some((m:DevelopmentMaterial)=>m.category!=='辅料'&&m.name.trim()&&(m.quantity.trim()||d.document.materialUsageSource&&m.quantityUnit)))
       conflict('预下单交接请先保存实际面料与单位；不要求完整尺码、预算或正式单');
     }
    }
   }
   for(const q of input.quantities){
    if(q.lineId&&!a.context.lines.some(l=>l.line_id===q.lineId))conflict('物料款色不属于本单');
    if(q.materialId){const d=a.context.sourceId?await currentDevelopmentMaterialRow(db,a.context.sourceId):null;const instruction=a.context.orderId?(await db.query('SELECT document FROM digital_instruction_documents WHERE production_order_id=$1',[a.context.orderId])).rows[0]:null;
     if(d?.convertedPreorder&&input.kind==='material_investment'&&!d.document.materials.some((m:{materialId:string})=>m.materialId===q.materialId))
      conflict('该物料不在本单当前投料清单，请刷新');
     const retained=input.kind==='material_investment'&&prior?.investmentScopeBasis&&prior.quantities.some(row=>
      row.materialId===q.materialId&&row.lineId===q.lineId&&row.unit===q.unit&&row.name===q.name&&row.quantity===q.quantity);
     if(!d?.document.materials.some((m:{materialId:string})=>m.materialId===q.materialId)&&!instruction?.document.accessories.some((m:{id:string})=>m.id===q.materialId)
       &&!instruction?.document.fabrics?.some((m:{id:string})=>m.id===q.materialId)&&!retained)
      conflict('物料不属于本单当前资料');}
   }
   if(input.kind==='material_investment'&&['ready','partial'].includes(input.state)){
    const handover=a.facts.find(row=>row.kind==='design_handover'&&row.scopeRef===input.scopeRef&&row.state==='ready'&&row.valid);
    const materialIds=handover?.investmentScopeBasis?.materialIds;
    // Before per-line purchase evidence, the whole entry had one clock. A correction
    // identifies the original row by version and index (validated again on append).
    if(prior?.valid&&prior.state===input.state&&!prior.investmentScopeBasis&&!handover?.investmentScopeBasis&&!input.investmentAddition){
     const correction=input.investmentQuantityCorrection;
     const samePurchase=correction
      ?preparationInvestmentRowKey(correction.previous)===preparationInvestmentRowKey(input.quantities[0]!)
      :isDeepStrictEqual(prior.quantities,input.quantities);
     if(samePurchase)input.occurredAt=prior.occurredAt;
    }
    const scoped=a.facts.find(row=>row.kind==='design_handover'&&row.scopeRef==='whole'&&row.investmentScopeBasis);
    if(scoped&&input.scopeRef!=='whole'&&!handover?.investmentScopeBasis)
     conflict('请从本单有效交接选择实际投料范围');
    // An older absolute correction can retain unchanged historical rows.
    // New or edited purchases must match the same authoritative material.
    if(materialIds&&(input.investmentMaterialId||input.investmentQuantityCorrection)&&input.quantities.some(q=>!handover?.handoverMaterials?.some(row=>
      row.materialId===q.materialId&&row.name.trim()===q.name.trim())&&!prior?.quantities.some(row=>
      row.materialId===q.materialId&&row.lineId===q.lineId&&row.unit===q.unit&&row.name===q.name&&row.quantity===q.quantity)))
     conflict('投料物料与原交接不符，请重新读取');
    if(input.investmentAddition&&(!materialIds||input.investmentAddition.recordId!==handover?.recordId||
      input.investmentAddition.version!==handover.version))conflict('交接资料已更新，请重新核对后投料');
    // A converted preorder may still be proving individual historical rows.
    // Its original correction path remains available while normal additions
    // require the effective handover above.
    if(!handover&&!prior?.investmentScopeBasis?.preorder&&
     (prior?.investmentScopeBasis||a.facts.some(row=>row.kind==='design_handover'&&row.investmentScopeBasis)))
     conflict('当前交接已失效，请先核对原交接');
    if(input.investmentAddition&&input.quantities.some(q=>!q.materialId||!materialIds?.includes(q.materialId)||
      !handover?.handoverMaterials?.some(row=>row.materialId===q.materialId&&row.name===q.name)))
     conflict('投料物料与原交接不符，请重新读取');
    if(materialIds&&input.quantities.some(row=>!prior?.quantities.some(previous=>
       row.materialId===previous.materialId&&row.lineId===previous.lineId&&row.unit===previous.unit&&row.name===previous.name&&row.quantity===previous.quantity)
       &&(!row.materialId||!materialIds.includes(row.materialId))))conflict('新增投面辅料须选择本次实际交接的物料');
   }
   await this.bindFiles(db,actor,resource,input.evidenceIds);
   const protect=input.kind==='material_investment'&&prior;
   const resources=warehouseCutoverResources(resource,a.context.sourceId);
   const links=protect&&a.history.some(row=>row.warehouseReceipt)?await readWarehouseReceiptReconciliations(db,resources):null;
   const bindings=links?resources.flatMap(r=>links.get(reconciliationResourceKey(r))??[]):undefined;
   const project=(facts:PreparationMaterialFact[],history:PreparationMaterialFact[])=>
    deriveWarehouseReceiptWork({facts,history,lines:state.lines},undefined,undefined,bindings);
   const protectedReceipts=protect?project(a.facts,a.history).filter(row=>row.scopeRef===input.scopeRef&&
    (row.activeBatches.length||row.received&&Number(row.received.quantity)>0||row.receiptVersion&&!row.received)):[];
   const plan=input.kind==='material_investment'?await purchasePlan(db,a.context,a.facts,true,await readPurchaseReceipts(db,a.context,a.facts,a.history)):undefined;
   const managed=a.facts.some(f=>f.kind==='design_handover'&&f.scopeRef==='whole'&&f.investmentScopeBasis?.purchasePlan);
   if(input.kind==='material_investment'&&plan&&input.purchaseBasis!==plan.basis){
    const row=plan.rows.find(r=>r.stock&&input.quantities.some(x=>x.materialId===r.materialId));
    if(row?.stock)conflict(row.name+' 已投 '+row.invested+row.unit+'，已留 '+row.stock.held+row.stock.unit+'，本单还缺 '+row.remaining+row.unit+'，请重新读取');
   }
   if(input.kind==='material_investment'&&(input.purchaseBasis||plan||managed)){
    if(!plan||input.purchaseBasis!==plan.basis||input.scopeRef!=='whole'||input.state!=='ready'||
     (!input.investmentAddition&&!input.investmentQuantityCorrection))
     conflict('采购依据或可投余量已变化，请重新读取后核对');
   }
   await appendPreparationMaterial(db,a.context,actor.actorId,handoverAt?{...input,occurredAt:handoverAt}:input,undefined,plan);
   if(protectedReceipts.length){
    // Validate the actual post-write projection under the same transaction and
    // order lock. A rejected correction leaves neither a version nor a receipt.
    const history=await preparationMaterialHistory(db,a.context);
    const next=project(currentPreparationMaterials(history,a.context.orderId),history);
    for(const row of protectedReceipts){
     const kept=next.find(item=>item.scopeRef===row.scopeRef&&item.materialId===row.materialId&&item.lineId===row.lineId&&
      item.basis.unit===row.basis.unit&&item.basis.supplierId===row.basis.supplierId&&item.basis.adoptedRef===row.basis.adoptedRef);
     const received=row.reconciliation?.received??row.received;
     if(!kept||kept.reconciliation?.confirmed.length!==row.reconciliation?.confirmed.length||kept.received?.quantity!==row.received?.quantity||kept.activeBatches.length!==row.activeBatches.length||
       kept.activeBatches.some(batch=>Date.parse(batch.occurredAt)<Date.parse(kept.purchase.investedAt))||
       comparePositiveMaterialQuantities(kept.purchase.invested,row.purchase.invested)===-1&&
       (!received||comparePositiveMaterialQuantities(kept.purchase.invested,received)===-1))
      conflict('本项已有实收，不能改走采购范围、晚于首笔实收或减至已收数量以下，请先核对仓库原单');
    }
   }
   if(resource.kind==='source'&&a.designer&&input.kind==='design_handover'&&input.scopeRef==='whole'&&input.state==='ready'){
    if(a.context.orderId)await shareApprovedDesignVersions(db,actor,resource.id);
    else{
     // No PO or quotation yet. Only this explicit, authorized handover can share the new materials.
     const document=await currentDevelopmentMaterialRow(db,resource.id);
     if(document?.status==='published'){
      const history=await preparationMaterialHistory(db,a.context);
      const receipt=currentPreparationMaterials(history,a.context.orderId).find(f=>f.kind==='design_handover'&&f.scopeRef==='whole'&&f.state==='ready'&&f.valid);
      if(receipt)await recordDesignElectronicHandover(db,actor,{sourceId:resource.id,round:document.round_number,recipientId:input.recipientId??null},
       await designElectronicBases(db,resource.id,document,null),electronicMaterialOrigin(receipt,history));
     }
    }
   }
  });
 }
 async closeMaterialInvestmentReminder(actor:TrustedActorContext,resource:PreparationResource,raw:unknown,key:string){
  const input=CloseMaterialInvestmentReminderSchema.parse(raw);
  return this.command(actor,resource,'close_material_investment_reminder',input,key,async(db,a)=>{
   if(!a.merch&&!isRootActor(actor))digitalForbidden();
   const current=(await this.read(actor,resource,db)).materialInvestmentReminder;
   if(!current||current.fingerprint!==input.fingerprint||!current.enabled||current.termination||current.status==='waiting')
    return conflict('当前没有可关闭的投面辅料提醒，请重新读取');
   if(current.closed)return;
   await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
    VALUES($1,$2,$3,'preparation_material_reminder_closed','digital_material_investment',$4,$5)`,[randomUUID(),actor.requestId,actor.actorId,current.handoverId,
    JSON.stringify({...current,reason:input.reason,occurredAt:businessNow().toISOString()})]);
  });
 }
 async confirmPreorderMaterial(actor:TrustedActorContext,resource:PreparationResource,raw:unknown,key:string){
  const input=ConfirmPreorderMaterialApplicabilitySchema.parse(raw);
  return this.command(actor,resource,'confirm_preorder_material',input,key,async db=>{
   const a=await this.access(db,actor,resource),sourceId=a.context.sourceId;
   if(!a.originalPreorderMerch||!sourceId||!await a.policy.lockActiveRole(actor.actorId,'order_merchandiser'))return digitalForbidden();
   const document=await currentDevelopmentMaterialRow(db,sourceId);
   const handover=a.facts.find(fact=>fact.kind==='design_handover'&&fact.scopeRef==='whole');
   const investment=a.facts.find(fact=>fact.kind==='material_investment'&&fact.scopeRef==='whole');
   const same=(value:PreparationMaterialFact|undefined,ref:{recordId:string;version:number})=>value?.recordId===ref.recordId&&value.version===ref.version;
   if(!document||document.version!==input.sourceVersion||document.round_number!==input.roundNumber||!handover||!investment||
      !same(handover,input.handover)||!same(investment,input.investment))return conflict('当前资料或原实际投料版本已变化，请重新核对');
   const materials=document.document.materials.filter((row:{materialId:string})=>row.materialId===input.materialId);
   const adoption=materials.length===1?preorderApplicationBasis(sourceId,input.roundNumber,input.sourceVersion,handover,investment,materials[0]):null;
   if(!adoption||adoption.decision.state!=='needs_same_material_proof')return conflict('只有有原实际投料的单向资料补齐可以确认同一物料，换料、换供应商或范围变化需重新核对');
   if((await readPreorderApplicabilityProofs(db,[sourceId])).some(proof=>preorderApplicabilityProofMatches(proof,adoption.basis)))return;
   await this.bindFiles(db,actor,resource,input.evidenceIds);
   const confirmedAt=businessNow().toISOString(),confirmationId=randomUUID();
   await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,reason,after_state)
    VALUES($1,$2,$3,$4,'digital_preparation',$5,$6,$7)`,[confirmationId,actor.requestId,actor.actorId,PREORDER_APPLICABILITY_EVENT,
    sourceId,input.note,JSON.stringify({...adoption.basis,actorId:actor.actorId,confirmedAt,sameMaterialEvidenceIds:input.evidenceIds,filled:adoption.decision.filled})]);
   // An applicability version lets the existing scheduling bridge converge.
   // The original record ID, physical quantity, time and procurement files
   // remain unchanged. Confirmation time is only in the referenced audit.
   const updated=await db.query(`INSERT INTO digital_preparation_material_versions(record_id,version,resource_kind,resource_id,kind,scope_ref,state,occurred_at,body,actor_id,recorded_at)
    SELECT record_id,version+1,resource_kind,resource_id,kind,scope_ref,state,occurred_at,
     body||jsonb_build_object('preorderApplicabilityAnchorVersion',$3::int,'preorderApplicabilityConfirmationId',$4::uuid),$5,CURRENT_TIMESTAMP
    FROM digital_preparation_material_versions WHERE record_id=$1 AND version=$2 AND kind='material_investment'`,
    [investment.recordId,investment.version,adoption.basis.investment.version,confirmationId,actor.actorId]);
   if(updated.rowCount!==1)return conflict('原实际投料未能保存适用版本，未确认本次补齐');
  });
 }
 async assign(actor:TrustedActorContext,resource:PreparationResource,raw:unknown,key:string){
  const input=PreparationResponsibilitySchema.parse(raw);return this.command(actor,resource,'assign',input,key,async(db,a)=>{
   if(!a.leader)digitalForbidden();if(a.responsibility.version!==input.expectedVersion)conflict('人员安排已更新，请刷新');
   if(a.context.order?.requires_color_matching===false&&(input.colorConfirmationWorkerId||input.warehouseWorkerId===undefined))
    conflict('设计已选择无需对色，不安排对色确认人');
   // Color-only edits omit the receiver. Preserve active assignments and
   // accept older forms echoing a former receiver without reassigning them.
   let warehouseWorkerId=input.warehouseWorkerId===undefined?a.responsibility.warehouseWorkerId:input.warehouseWorkerId;
   if(warehouseWorkerId&&!await a.policy.lockActiveRole(warehouseWorkerId,'warehouse_receiver')){
    if(warehouseWorkerId!==a.responsibility.warehouseWorkerId)conflict('收料人须为在职有效仓库岗位');
    warehouseWorkerId=null;
   }
   if(input.colorConfirmationWorkerId&&(!input.colorConfirmationRole||!await a.policy.lockActiveRole(input.colorConfirmationWorkerId,input.colorConfirmationRole)))conflict('对色确认人须具备所选有效岗位，不在此授予新角色');
   await db.query(`INSERT INTO digital_preparation_responsibilities(resource_kind,resource_id,version,warehouse_worker_id,color_confirmation_worker_id,color_confirmation_role,reason,actor_id,occurred_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[resource.kind,resource.id,input.expectedVersion+1,warehouseWorkerId,input.colorConfirmationWorkerId,input.colorConfirmationRole,input.reason,actor.actorId,businessNow().toISOString()]);
  });
 }
 async adopt(actor:TrustedActorContext,resource:PreparationResource,raw:unknown,key:string,acknowledge=false){
  const input=PreparationAdoptionSchema.parse(raw);return this.command(actor,resource,acknowledge?'acknowledge':'adopt',input,key,async(db,a)=>{
   if(resource.kind!=='order')conflict('历史采用须从订单预览办理');
   const state=await this.read(actor,resource,db);if(state.enrolled||state.revision!==input.previewRevision)conflict('预览版本已变化，请重新核对；不自动改写在途计划或已完成实绩');
   if(acknowledge){if(!state.canAcknowledgeAdoption)digitalForbidden();await db.query(`INSERT INTO digital_preparation_adoption_acknowledgements(acknowledgement_id,production_order_id,basis_revision,reason,actor_id,business_time)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(production_order_id,basis_revision) DO NOTHING`,[randomUUID(),resource.id,state.revision,input.reason,actor.actorId,JSON.stringify(observedBusinessTime())]);}
   else{if(!state.canAdopt)digitalForbidden();const original=(await db.query('SELECT version,published_version FROM digital_instruction_documents WHERE production_order_id=$1',[resource.id])).rows[0];const ack=(await db.query('SELECT actor_id FROM digital_preparation_adoption_acknowledgements WHERE production_order_id=$1 AND basis_revision=$2',[resource.id,state.revision])).rows[0];
    await db.query(`INSERT INTO digital_preparation_rule_adoptions(adoption_id,resource_kind,resource_id,revision,rule_version,basis_revision,reason,standards,acknowledged_by,adopted_by,creation_event_id,business_time)
     VALUES($1,'order',$2,1,$3,$4,$5,$6,$7,$8,NULL,$9)`,[randomUUID(),resource.id,PREPARATION_RULE_VERSION,state.revision,input.reason,JSON.stringify({draftMinutes:1440,finalMinutes:1440,retainedDraftVersion:original?.version??0,retainedInstructionVersion:original?.published_version??null,retainedTechnicalRevision:state.technicalRevision}),ack.actor_id,actor.actorId,JSON.stringify(observedBusinessTime())]);}
   void a;
  });
 }
 async canDownload(actor:TrustedActorContext,resource:PreparationResource,attachmentId:string){
  const a=await this.access(this.database,actor,resource);
  if(a.preorderRecipient)return a.preorderRecipient.evidence.has(attachmentId);
  if(a.history.some(f=>f.evidenceIds.includes(attachmentId)||f.preorderApplicabilityConfirmation?.evidenceIds.includes(attachmentId)))return true;
  if((a.warehouse||a.leader)&&await warehouseReceiptReconciliationAvailable(this.database)){
   const resourceKey={kind:a.context.orderId?'order':'source',id:a.context.orderId??resource.id};
   if((await this.database.query(`SELECT 1 FROM digital_warehouse_receipt_reconciliations
    WHERE resource_kind=$1 AND resource_id=$2 AND $3::uuid=ANY(proof_attachment_ids) LIMIT 1`,
    [resourceKey.kind,resourceKey.id,attachmentId])).rowCount)return true;
  }
  if(!a.context.orderId)return false;
  return Boolean((await this.database.query(`SELECT 1 FROM digital_instruction_deliveries WHERE production_order_id=$1 AND $2=ANY(evidence_ids)
   UNION ALL SELECT 1 FROM digital_bulk_work_ranges r JOIN digital_bulk_preparations p USING(preparation_id) WHERE p.production_order_id=$1 AND $2=ANY(r.evidence_ids)`,[a.context.orderId,attachmentId])).rowCount);
 }
}
