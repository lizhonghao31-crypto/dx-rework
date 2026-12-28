import {costLocked,assertCostEditable,onlyFormalScope} from './final-cost-lock.js';
import {costPriceBasis} from './cost-snapshot.js';
import type {CostSubmissionSchema} from '@dx-rework/contracts/digital-quotation';
import {FinanceCostReviews,designerReviews,submitCostReview} from './cost-review.js';
import {productionImpact} from './production-change-impact.js';
import {workbenchBoardBrief} from './development-workbench-board-brief.js';
import {DesignCostsSchema,type DesignCosts,costItemKey} from '@dx-rework/contracts/digital-quotation';
import {DevelopmentDocumentSchema} from '@dx-rework/contracts/digital-development';
import {appendProductionChange,currentProductionBasis} from './development-production-change.js';
import {nativeWorkbenchPreorderPublication} from './development-source-lifecycle.js';
import {sourceCostFees} from './cost-fee-settings.js';
import {productionTrials} from './production-trials.js';
import {activeCraftReworkPricing,inCraftRequote} from './secondary-craft-rework-basis.js';
import {developmentCraftCompletionBasis,pricedCraftWorkAtStep} from './development-craft-completion-basis.js';
import {secondaryCraftExecutionStep,secondaryCraftReworkExecutionStep} from './secondary-craft-order-history.js';
import {assertWholeOrderActive,wholeSourceActive} from './whole-order-visibility.js';

import {quotationMaterialUnitBasis,effectiveMaterialPriceBasis} from './quotation-material-unit.js';
import {applyQuotationBasis,assembleQuotation,planQuotationBasis,quotationComplete,type AssembledQuotation} from './quotation-assembly.js';
import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {z} from 'zod';
import {BudgetDocumentSchema,type BudgetDocument} from '@dx-rework/contracts/digital-budget';
import {bondingPriceKey,quotationPriceValid,QuotationConfirmedPricingSnapshotSchema,QuotationConfirmationSchema,IePriceInputSchema,MaterialPricingUnitSchema,SaveQuotationPricingDraftSchema,QuotationLineReviewCommandSchema,
 calculateQuotationPricing,quotationExact,
 type QuotationLineReviewCommand,type QuotationResource,type QuotationAssignment,type QuotationConsumptionSource,type QuotationSheet} from '@dx-rework/contracts/digital-quotation';
import {acceptanceBusinessContext,acceptanceIncludesNative,businessNow} from '../acceptance-clock/business-time.js';
import {publishedTechnicalArtifact,technicalDocumentFingerprint} from './development-technical-repository.js';
import {developmentDocumentRow} from './development-round-repository.js';
import {isRootActor} from '../access/business-authority.js';
import {ApplicationError} from '../platform/errors.js';
import type {TrustedActorContext} from '../tools/repositories.js';
import {DigitalProductionAccessPolicy,digitalNotFound,digitalForbidden} from './access-policy.js';
import {designerQuotationPolicy,workbenchCommercialOrderPolicy} from './quotation-budget-basis.js';
import {shareApprovedDesignVersions} from './development-electronic-handover.js';
import {ieProcessingViewer,readIeProcessingDirectory,readIeProcessingPriceReview} from './ie-processing-directory.js';
import {readIeProcessingBasis,quotationStyleImage} from './quotation-display-basis.js';
import {isDevelopmentMaterialPrice,assertCurrentWorkbenchTechnicalUse,applyWorkbenchLineReview,assertNoOpenQuotationReviews,persistWorkbenchPricing,readWorkbenchQuotation,workbenchCost} from './quotation-workbench.js';
import {approvedSecondaryCraftRows,decideSecondaryCraft,hasUnmappedSecondaryCraft,releasedCraftRows,requiredCraftRows,saveSecondaryCraft,secondaryCraftDetail,secondaryCraftDirectory,secondaryCraftReady} from './secondary-craft-quotation.js';
import {secondaryCraftDecisionAuthorityReady} from './secondary-craft-approval-authority.js';
import type {SecondaryCraftDecision,SecondaryCraftQuoteInput} from '@dx-rework/contracts/secondary-craft-quotation';
import {developmentSourceLifecycle} from './development-source-lifecycle.js';
import {readIeQuotationStyleNames} from './ie-quotation-style-names.js';
import {positioningFileKind,readSecondaryCraftPositioning} from './secondary-craft-positioning.js';

type Database=Pick<Pool|PoolClient,'query'>;
type QuoteRow=AssembledQuotation;
function approvedCost(reviews:Awaited<ReturnType<typeof designerReviews>>){
 const latest=reviews?.[0];
 return latest?.status==='pending'&&!!latest.financeApprovedAt||reviews?.some(r=>r.status==='approved');
}
const conflict=(message:string,code='QUOTATION_CONFLICT'):never=>{throw new ApplicationError(code,message,409);};
const enabledRoles=['sample_designer','order_merchandiser','pattern_room_worker','ie_reviewer','embroidery_washing_merchandiser','bonding_worker','owner_group','production_management'];
const readRoles=[...enabledRoles,'pmc'];
function ownsPriceRole(quote:QuoteRow|null|undefined,assignment:QuotationAssignment|undefined,roles:ReadonlySet<string>){
 // A price return is actionable only while the same row is still owned
 // by the pricing role. A legacy material assignment cannot reopen it.
 return !!quote&&!!assignment&&assignment.priceRole!=='sample_designer'&&roles.has(assignment.priceRole)
  &&!isDevelopmentMaterialPrice(quote,assignment.rowId,'unitPrice');
}
function quotationAuthority(actor:TrustedActorContext,roles:ReadonlySet<string>,designerId:string|null,primaryId:string|null,assignments:readonly QuotationAssignment[]){
 const root=isRootActor(actor),designer=roles.has('sample_designer')&&designerId===actor.actorId,merch=roles.has('order_merchandiser')&&primaryId===actor.actorId;
 const full=root||designer||merch||roles.has('owner_group')||roles.has('production_management')||roles.has('pmc');
 const ownRow=assignments.some(assignment=>assignment.technicalAssigneeId===actor.actorId&&roles.has('pattern_room_worker')||assignment.priceRole!=='sample_designer'&&roles.has(assignment.priceRole));
 return {full,allowed:full||ownRow,structure:root||designer,primaryMerchandiser:merch};
}
async function quotationRoles(db:Database,actor:TrustedActorContext,roleScope:readonly string[]){
 const active=new Set<string>();
 if(isRootActor(actor))return active;
 const access=new DigitalProductionAccessPolicy(db);
 for(const role of roleScope)if(actor.actorRoles.includes(role)&&await access.activeRole(actor.actorId,role))active.add(role);
 return active;
}
async function newWorkbenchQuotation(db:Database,actor:TrustedActorContext,resource:QuotationResource,context:{workbenchPolicy:boolean;sourceId:string|null;row:Record<string,unknown>;designerId:string|null;quote?:QuoteRow|undefined},authorityReady?:boolean){
 if(!context.workbenchPolicy)return false;
 const active=authorityReady??await secondaryCraftDecisionAuthorityReady(db);
 // A historically Root-authored manual quote has no designer workflow.
 // This is not an alternative entry for another person's quote or a numbered source.
 if(active&&(!isRootActor(actor)||context.designerId!==actor.actorId||context.quote?.assembly))return true;
 if(resource.kind==='source')return context.row.workbench_generated_number===true;
 return context.sourceId!==null&&(await db.query("SELECT to_jsonb(s)->>'workbench_generated_number' AS numbered FROM digital_production_sources s WHERE source_id=$1",[context.sourceId])).rows[0]?.numbered==='true';
}
export class DigitalQuotationService{
 constructor(private readonly database:Pool,private readonly creationEnabled:boolean){}
 get financeCosts(){return new FinanceCostReviews(this.database,this.creationEnabled);}
 async sendCosts(actor:TrustedActorContext,resource:QuotationResource,input:z.infer<typeof CostSubmissionSchema>,key:string){
  return this.command(actor,resource,'cost-review',key,input,async(db,c)=>{
   if(!c.workbenchPolicy||!c.confirm||!c.sourceId||!c.quote)return digitalForbidden();
   const q=await this.requireCurrentBasis(db,actor,c,input.expectedVersion,'核价单已变化，请重新读取')??digitalNotFound();
   await submitCostReview(db,q,actor.actorId,input);
  });
 }
 private async context(db:Database,actor:TrustedActorContext,resource:QuotationResource,readOnly=false,trialId?:string){
  if(!await acceptanceIncludesNative(this.database,resource.id))digitalNotFound();
  await acceptanceBusinessContext()?.assertScope(resource);
  const row=(await db.query(resource.kind==='order'?'SELECT * FROM digital_production_orders WHERE production_order_id=$1':'SELECT * FROM digital_production_sources WHERE source_id=$1',[resource.id])).rows[0]??digitalNotFound();
  const order=resource.kind==='order'?row:(await db.query('SELECT * FROM digital_production_orders WHERE source_id=$1',[resource.id])).rows[0];
  const sourceId=resource.kind==='source'?resource.id:row.source_id??null,orderId=order?.production_order_id??null;
  const quote=(await db.query('SELECT * FROM digital_quotation_documents WHERE production_order_id=$1 OR ($2::uuid IS NOT NULL AND source_id=$2)',[orderId,sourceId])).rows[0] as QuoteRow|undefined;
  const roles=await quotationRoles(db,actor,readOnly?readRoles:enabledRoles);
  const sourceDesigner=resource.kind==='source'?row.created_by:sourceId
   ?(await db.query('SELECT created_by FROM digital_production_sources WHERE source_id=$1',[sourceId])).rows[0]?.created_by:row.created_by;
  const {full,allowed,structure,primaryMerchandiser}=quotationAuthority(actor,roles,sourceDesigner,order?.primary_merchandiser_id??null,quote?.assignments??[]);
  // A trial can be priced before it appears in the production quotation.
  // This author can see just the exact sample, never the cost sheet or a sibling row.
  if(!allowed&&!(trialId&&sourceId&&quote?.assembly&&roles.has('pattern_room_worker')&&
    (await productionTrials(db,sourceId)).some(t=>t.taskId===trialId&&!t.stopped)))digitalNotFound();
  if(!readOnly&&resource.kind==='source'&&row.workbench_generated_number&&(await developmentSourceLifecycle(db,resource.id))?.is_draft)
   conflict('本单仍是草稿，发布后才能办理报价');
  const policy=orderId?await workbenchCommercialOrderPolicy(db,orderId):row.workbench_commercial_policy;
  const workbenchPolicy=policy===designerQuotationPolicy;
  const confirm=structure||(!workbenchPolicy&&primaryMerchandiser);
  const sourceDocument=quote?.assembly&&sourceId&&structure?await developmentDocumentRow(db,sourceId):undefined;
  const review=isRootActor(actor)&&workbenchPolicy&&sourceDesigner&&quote?.assembly?.costSheet&&quote.confirmed_version
   ?(await designerReviews(db,quote.quote_id))?.[0]:undefined;
  const rootRevision=!!review&&review.confirmationVersion===quote?.confirmed_version&&
   (review.status==='approved'||review.status==='pending'&&!!review.financeApprovedAt);
  const pricingEditor=rootRevision||sourceDesigner===actor.actorId&&roles.has('sample_designer');
  // One designer workspace draft drives finance. The command, revision and confirmation record the actual operator.
  const pricingOwner=rootRevision?sourceDesigner:actor.actorId;
  return {row,sourceDocument,designerId:sourceDesigner,rootRevision,pricingEditor,pricingOwner,orderId,sourceId,quote,roles,full,customerCode:order?.customer_code??row.customer_code??null,structure,confirm,workbenchPolicy};
 }
 async workbenchPreview(actor:TrustedActorContext,resource:QuotationResource){
  const db=await this.database.connect();
  try{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const context=await this.context(db,actor,resource,true);
   if(context.sourceId)await assertWholeOrderActive(db,'source',context.sourceId);
   if(!context.pricingEditor)digitalNotFound();
   const quote=context.quote??digitalNotFound();
   if(quote.version===quote.confirmed_version)digitalNotFound();
   const result=await readWorkbenchQuotation(db,quote,resource,context.pricingOwner,context.customerCode);
   await db.query('COMMIT');
   return result;
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 }

 async readSecondaryCraft(actor:TrustedActorContext,resource:QuotationResource,rowId:string,
  query:{supplierSearch?:string|undefined;version?:number|undefined}={}){
  return (await this.readSecondaryCraftEvidence(actor,resource,rowId,query)).detail;
 }

 async secondaryCraftPositioningGrant(actor:TrustedActorContext,resource:QuotationResource,rowId:string,attachmentId:string,version:number|undefined){
  const {detail,originalOwners}=await this.readSecondaryCraftEvidence(actor,resource,rowId,{version});
  if(!('target' in detail&&detail.target&&detail.display?.positioning))return null;
  const positioning=detail.display.positioning,sourceId=originalOwners?.get(attachmentId);
  const file=positioning.files.find(item=>item.attachmentId===attachmentId);
  return sourceId&&file?{sourceId,kind:file.kind,documentVersion:positioning.documentVersion,version:detail.version}:null;
 }

 private async readSecondaryCraftEvidence(actor:TrustedActorContext,resource:QuotationResource,rowId:string,
  query:{supplierSearch?:string|undefined;version?:number|undefined}){
  const db=await this.database.connect();
  try{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const context=await this.context(db,actor,resource,true,rowId);
   const active=!context.sourceId||await wholeSourceActive(db,context.sourceId);
   if(!active&&query.supplierSearch!==undefined)digitalForbidden();
   const quote=context.quote??digitalNotFound();
   const original=await secondaryCraftDetail(db,actor,quote,context.roles,rowId,query,
    context.designerId===actor.actorId&&context.roles.has('sample_designer'));
   const result=await costLocked(db,actor,context.sourceId)?{...original,canEdit:false,canDecide:false}:original;
   if('target' in result&&result.target){
    const target=result.target;
    const ref=quote.assembly?.rows[rowId]??quote.assembly?.priorCraftRows?.[rowId]?.ref;
    const {snapshot,positioning,originalOwners}=await readSecondaryCraftPositioning(db,target,context.sourceId,context.orderId,ref);
    const remaining=target.stage==='development'?target.attachmentIds.filter(id=>!positioning?.files.some(file=>file.attachmentId===id)):[];
    const craftFiles=remaining.length?(await db.query<{attachment_id:string;original_filename:string;mime_type:string}>(
     "SELECT attachment_id,original_filename,mime_type FROM attachments WHERE attachment_id=ANY($1::uuid[]) AND status='ready' AND entity_type='digital_development' AND entity_id=$2",
     [remaining,target.scopeId])).rows.map(file=>({attachmentId:file.attachment_id,filename:file.original_filename,kind:positioningFileKind(file.mime_type)??'other' as const})):[];
    const canLink=active&&context.sourceId&&target.scopeId===context.sourceId&&target.stage==='development'&&ref?.stage==='development'&&!result.historical;
    const rework=canLink?await secondaryCraftReworkExecutionStep(db,{sourceId:context.sourceId!,quoteId:quote.quote_id,rowId}):null;
    const executionStepId=rework?.stepId??(canLink?await secondaryCraftExecutionStep(db,{sourceId:context.sourceId!,round:target.round,sourceRef:ref.sourceRef,stepId:ref.craftRef?.stepId??null,...(ref.craftRef?{libraryId:ref.craftRef.libraryId,libraryVersion:ref.craftRef.libraryVersion}:{})}):null);
    const possible=executionStepId&&context.sourceId?await pricedCraftWorkAtStep(db,context.sourceId,executionStepId,rework?.round??target.round,rework?.taskId):null;
    const work=possible&&(!rework||rework.taskId===possible.taskId)&&await new DigitalProductionAccessPolicy(db).allowed(actor,'task',possible.taskId,'execute')?possible:null;
    const completionPriceReason=work&&context.sourceId?(await developmentCraftCompletionBasis(db,context.sourceId,work,false)).blockedReason:null;
    await db.query('COMMIT');
    return {originalOwners,detail:{...result,priceOnly:ref?.sourceRef===bondingPriceKey?true as const:undefined,...(!active?{canEdit:false,canDecide:false}:{}),display:{orderNumber:context.row.design_style_no??context.row.temporary_style_no??'',customerCode:context.customerCode,
     styleImage:snapshot?quotationStyleImage(snapshot.sourceId,snapshot.documentVersion,snapshot.document):null,positioning,craftFiles,...(executionStepId?{executionStepId}:{})
      ,...(rework?{executionRound:rework.round,executionTaskId:rework.taskId}:{}),...(work||rework?{completionPriceBlocked:Boolean(completionPriceReason)}:{}),...(completionPriceReason?{completionPriceReason}:{})}}};
   }
   await db.query('COMMIT');
   return {detail:result};
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 }
 async secondaryCraftDirectory(actor:TrustedActorContext){
  const db=await this.database.connect();
  try{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const result=await secondaryCraftDirectory(db,actor,await quotationRoles(db,actor,readRoles));
   await db.query('COMMIT');
   return result;
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 }
 async writeSecondaryCraft(actor:TrustedActorContext,resource:QuotationResource,rowId:string,
  action:'draft'|'submit'|'decision',input:SecondaryCraftQuoteInput|SecondaryCraftDecision,key:string){
  const result=await this.command(actor,resource,`secondary-craft:${rowId}:${action}`,key,input,async(db,c)=>{
   const quote=c.quote??digitalNotFound();
   if(action==='decision'&&'decision' in input)return decideSecondaryCraft(db,actor,quote,c.roles,rowId,input);
   if(action!=='decision'&&'mode' in input)return saveSecondaryCraft(db,actor,quote,c.roles,rowId,input,action==='submit');
   return conflict('工艺报价操作不匹配');
  });
  // Receipt replay is scoped again to the exact current item, never a cached quote sheet.
  return {...await this.readSecondaryCraft(actor,resource,rowId),receipt:{action,appliedVersion:result.commandReceipt.appliedVersion}};
 }

 private async priceVersion(db:PoolClient,actor:TrustedActorContext,c:Awaited<ReturnType<DigitalQuotationService['context']>>,
  current:QuoteRow,revise:boolean,stale:string){
  if(revise!==(current.version===current.confirmed_version))conflict(stale);
  if(!revise)return current;
  if(!c.confirm||!c.workbenchPolicy||!c.pricingEditor)digitalForbidden();
  // The original document, approvals and price sources stay pinned. Do not mutate a confirmed snapshot.
  const result=await db.query(`UPDATE digital_quotation_documents d SET version=d.version+1,updated_by=$3,updated_at=CURRENT_TIMESTAMP
    WHERE d.quote_id=$1 AND d.version=d.confirmed_version AND d.version=$2 AND EXISTS (
     SELECT 1 FROM digital_quotation_versions v WHERE v.quote_id=d.quote_id AND v.version=d.version
      AND v.workbench_pricing IS NOT NULL AND v.customer_code=$4) RETURNING version`,[current.quote_id,current.version,actor.actorId,c.customerCode]);
  if(!result.rowCount)conflict(stale);
  return {...current,version:current.version+1};
 }

 async saveDesignCosts(actor:TrustedActorContext,resource:QuotationResource,raw:DesignCosts,key:string){
  const input=DesignCostsSchema.parse(raw);
  return this.command(actor,resource,'design-costs',key,input,async(db,c)=>{
   if(!c.confirm||!c.workbenchPolicy||!c.sourceId||c.designerId!==actor.actorId||!c.roles.has('sample_designer'))return digitalForbidden();
   const sourceId=c.sourceId;
   const current=await this.requireCurrentBasis(db,actor,c,input.expectedVersion,'核价依据已更新，请重新读取。未覆盖已有记录')??digitalNotFound();
   if(!current.assembly?.costSheet)return digitalForbidden();
   const before=await developmentDocumentRow(db,sourceId);
   const {document,orderId}=await currentProductionBasis(db,sourceId,input);
   const roleNames=new Set(current.document.rows.filter(r=>r.section==='外发工序'&&!current.assembly!.rows[r.rowId]?.sourceRef?.startsWith('cost:')).map(r=>costItemKey(r.name)));
   if(input.fees.some(f=>roleNames.has(costItemKey(f.name))))conflict('岗位报价由原岗位维护，不能重复添加');
   if(input.usages.length){
    if(input.impact!==(await productionImpact(db,sourceId,orderId)).preview)
     conflict('投料、收发、实裁或审批记录有变化，请刷新核对后再提交。未覆盖原记录');
    const preorder=await nativeWorkbenchPreorderPublication(db,sourceId);
    if(preorder&&!preorder.converted)conflict('预下单不能增减生产信息');
    const changes=input.usages.map(({materialId,usage})=>{
     const row=document.materials.find(m=>m.materialId===materialId);
     if(!row||row.category!=='辅料'||!row.quantityUnit||row.quantityUnit!==row.pricingUnit||
        !current.assembly!.costSheet!.materials[materialId])return digitalForbidden();
     const prior=row.designerUsage??'';
     row.designerUsage=usage;
     return {field:'designerUsage',previousId:materialId,materialId,before:prior,after:usage};
    }).filter(change=>change.before!==change.after);
    if(!DevelopmentDocumentSchema.safeParse(document).success)conflict('请核对辅料单件用量和计价单位');
    if(changes.length)await appendProductionChange(db,actor,sourceId,input,document,'核价单修改辅料单件用量',changes);
   }
   const plan=await planQuotationBasis(db,sourceId,undefined,before,input);
   if(!plan?.quote.assembly?.costSheet)return conflict('核价依据已变化，请重新核对');
   if(plan.kind!=='commercial')return conflict('核价内容没有变化，请核对当前资料');
   const saved=await applyQuotationBasis(db,plan,actor.actorId);
   if(input.draft){
    const {input:pricing,record}=input.draft;
    if(pricing.field==='customerUnitPrice'&&!quotationPriceValid(pricing.value))conflict('报价单价最多两位小数');
    await persistWorkbenchPricing(db,saved,actor.actorId,pricing,record);
   }
   if(input.confirmation){
    if(!!input.confirmation.reviseConfirmed!==(current.version===current.confirmed_version))conflict('报价已更新，请核对当前版本');
    const prior={...input.confirmation};
    delete prior.reviseConfirmed;
    const context=await this.context(db,actor,resource);
    await this.confirmCurrent(db,actor,resource,context,{...prior,expectedVersion:saved.version});
   }
   return saved.version;
  });
 }

 async saveWorkbenchPricingDraft(actor:TrustedActorContext,resource:QuotationResource,raw:z.infer<typeof SaveQuotationPricingDraftSchema>,key:string){
  const input=SaveQuotationPricingDraftSchema.parse(raw);
  return this.command(actor,resource,'workbench-pricing-draft',key,input,async(db,context)=>{
   if(!await secondaryCraftReady(db))conflict('联合报价流程尚未就绪');
   const stale='报价依据已更新或本版已确认，请读取当前报价';
   if(!context.quote)digitalNotFound();
   const current=await this.requireCurrentBasis(db,actor,context,input.expectedVersion,stale)??digitalNotFound();
   if(input.input.field==='customerUnitPrice'&&!quotationPriceValid(input.input.value))conflict('报价单价最多两位小数');
   if(input.reviseConfirmed&&!input.input.tax)conflict(stale);
   const quote=await this.priceVersion(db,actor,context,current,!!input.reviseConfirmed,stale);
   await persistWorkbenchPricing(db,quote,context.pricingOwner,input.input,input.record);
  });
 }

 async reviewWorkbenchLine(actor:TrustedActorContext,resource:QuotationResource,raw:QuotationLineReviewCommand,key:string){
  const input=QuotationLineReviewCommandSchema.parse(raw);
  return this.command(actor,resource,`workbench-review:${input.action}`,key,input,async(db,context)=>{
   if(!await secondaryCraftReady(db))conflict('联合报价流程尚未就绪');
   const quote=context.quote??digitalNotFound();
   if(quote.version===quote.confirmed_version)conflict('客户已确认的报价版本不能退回或改写');
   await applyWorkbenchLineReview(db,quote,actor.actorId,context.designerId===actor.actorId&&context.roles.has('sample_designer'),input);
  });
 }

 async readSnapshot(actor:TrustedActorContext,resource:QuotationResource,version?:number){
  const db=await this.database.connect();
  try{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const sheet=await this.read(actor,resource,db,version);
   await db.query('COMMIT');
   return sheet;
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 }
 async read(actor:TrustedActorContext,resource:QuotationResource,db:Database=this.database,version?:number,original=false,trialId?:string):Promise<QuotationSheet>{
  const c=await this.context(db,actor,resource,true,trialId),q=c.quote;
  const active=!c.sourceId||await wholeSourceActive(db,c.sourceId);
  const snapshot=version===undefined?null:(await db.query('SELECT * FROM digital_quotation_versions WHERE quote_id=$1 AND version=$2',[q?.quote_id,version])).rows[0]??digitalNotFound();
  const doc=(snapshot?.document??q?.document) as BudgetDocument|undefined;
  const assignments=(snapshot?.assignments??q?.assignments??[]) as QuotationAssignment[];
  const assembly=(original&&snapshot?snapshot.assembly??undefined:snapshot?.assembly??q?.assembly) as AssembledQuotation['assembly'];
  const sources=(snapshot?.consumption_sources??q?.consumption_sources??{}) as Record<string,QuotationConsumptionSource>;
  const requiresWorkbenchPricing=Boolean(active&&c.confirm&&q&&version===undefined&&await newWorkbenchQuotation(db,actor,resource,c));
  const newest=c.sourceDocument?.round_number;
  const waiting=version===undefined&&assembly?.costSheet&&c.sourceId&&newest&&newest>assembly.roundNumber&&await workbenchBoardBrief(db,c.sourceId,newest);
  const canConfirm=!waiting&&active&&c.confirm&&(!requiresWorkbenchPricing||c.pricingEditor);
  const editableCost=version===undefined&&canConfirm&&c.workbenchPolicy&&c.designerId===actor.actorId&&
    c.roles.has('sample_designer')&&this.creationEnabled&&assembly?.costSheet;
  const reviews=editableCost&&q?await designerReviews(db,q.quote_id)??[]:undefined;
  const locked=!isRootActor(actor)&&(reviews?approvedCost(reviews):version===undefined&&await costLocked(db,actor,c.sourceId));
  const basisPrice=(editableCost||c.rootRevision&&version===undefined)&&c.full&&q?.confirmed_version&&q.version!==q.confirmed_version&&c.sourceId
    ?await costPriceBasis(db,q,c.sourceId,c.pricingOwner):undefined;
  const confirmed=snapshot??basisPrice?.ref??(q?.confirmed_version?(await db.query("SELECT confirmation,confirmed_by_internal,to_jsonb(v)->'workbench_pricing' AS workbench_pricing FROM digital_quotation_versions v WHERE quote_id=$1 AND version=$2" ,[q.quote_id,q.confirmed_version])).rows[0]:null);
  const confirmation=confirmed?.confirmation??null;
  const confirmedBy=c.full&&c.workbenchPolicy&&confirmed?.confirmed_by_internal
   ?(await db.query('SELECT display_name FROM app_users WHERE id=$1',[confirmed.confirmed_by_internal])).rows[0]?.display_name:undefined;
  const impact=editableCost&&c.sourceId&&c.orderId?(await productionImpact(db,c.sourceId,c.orderId)).preview:undefined;
  const workbench=active&&c.full&&q&&q.version!==q.confirmed_version&&version===undefined&&(requiresWorkbenchPricing||c.workbenchPolicy)
    ?await readWorkbenchQuotation(db,q,resource,c.pricingOwner,c.customerCode):undefined;
  const workbenchReadiness=requiresWorkbenchPricing||c.workbenchPolicy&&Boolean(q?.assembly)?workbench?.readiness:undefined;
  const displayVersion=version??q?.version??0,isConfirmed=Boolean(confirmed)&&(version!==undefined||q?.version===q?.confirmed_version);
  const verifiedPricing=QuotationConfirmedPricingSnapshotSchema.safeParse(confirmed?.workbench_pricing);
  const confirmedPricing=c.full&&isConfirmed&&verifiedPricing.success&&verifiedPricing.data.quoteVersion===displayVersion?verifiedPricing.data:null;
  const costPrice:QuotationSheet['costPrice']=!basisPrice?undefined:
    basisPrice.state!=='confirmed'?{state:basisPrice.state}:
    verifiedPricing.success&&verifiedPricing.data.quoteVersion===q?.confirmed_version
     ?{state:'confirmed',pricing:verifiedPricing.data}:{state:'invalid'};
  const designerStatus:QuotationSheet['designerStatus']=c.full&&c.workbenchPolicy?workbench?.designerStatus??{
   resource,quoteId:q?.quote_id??null,version:displayVersion,sourceVersion:assembly?.sourceVersion??null,roundNumber:assembly?.roundNumber??null,
   confirmedVersion:q?.confirmed_version??null,state:isConfirmed?'confirmed':q?'unverified':'not_started',reasons:[],
   applicable:isConfirmed?doc?.rows.length??0:0,completed:isConfirmed?doc?.rows.length??0:0,
   rows:isConfirmed?doc?.rows.map(row=>({rowId:row.rowId,state:'complete' as const}))??[]:[],
  }:undefined;
  if(costPrice?.state==='confirmed'&&designerStatus?.state==='awaiting_customer_confirmation')designerStatus.state='confirmed';
  const assessed=q&&version===undefined&&c.confirm;
  const craftRows=q&&version===undefined?requiredCraftRows(q):[];
  const released=q&&craftRows.length>0?await releasedCraftRows(db,q):[];
  const approved=assessed&&released.length>0?await approvedSecondaryCraftRows(db,q,false):null;
  const unmapped=assessed?await hasUnmappedSecondaryCraft(db,q):false;
  const craftApprovalState=assessed&&(craftRows.length>0||unmapped)
   ?!unmapped&&approved?.required.length&&approved.confirmed.size===approved.required.length?'complete' as const:'waiting' as const:undefined;
  const rows=(doc?.rows??[]).flatMap(row=>{
   const a=assignments.find(a=>a.rowId===row.rowId);if(!a)return [];
   // A historical assignment never grants current access after reassignment.
   const current=q?.assignments.find(x=>x.rowId===row.rowId);
   const technical=current?.technicalAssigneeId===actor.actorId&&c.roles.has('pattern_room_worker');
   const price=ownsPriceRole(q,current,c.roles);
   const secondaryCraft=released.some(craft=>craft.rowId===row.rowId);
   const secondaryHistory=c.designerId===actor.actorId&&c.roles.has('sample_designer')&&Boolean(q?.price_sources[row.rowId]?.secondaryCraftDecisionId);
   if(!c.full&&!technical&&!price)return [];
   const basis=assembly?.rows[row.rowId];
   const amountBasis=(snapshot?.price_sources??q?.price_sources)?.[row.rowId] as QuoteRow['price_sources'][string]|undefined;
   const priceBasis=c.full&&c.workbenchPolicy&&amountBasis?{version:amountBasis.version,
    origin:amountBasis.secondaryCraftDecisionId?'approved_craft' as const:amountBasis.role==='development_document'?'development_document' as const:
     amountBasis.role==='ie_reviewer'?'ie_price' as const:'responsible_price' as const,
    ...(amountBasis.secondaryCraftDecisionId?{decisionId:amountBasis.secondaryCraftDecisionId}:{})}:undefined;
   return [{...row,...(basis?.kind==='ie'&&(c.full||price)&&amountBasis?.finishingUnitPrice!==undefined?{finishingUnitPrice:amountBasis.finishingUnitPrice}:{}),
    ...(basis?.sourceRef==='ie:finishing'?{ieFinishing:true as const}:{}),...(!c.full&&!price&&row.poPrices?{poPrices:undefined}:{}),...(priceBasis?{priceBasis}:{}),...(secondaryCraft&&(price||secondaryHistory)?{secondaryCraftEntry:true}:{}),...(basis?.craftRef?{craftBasis:{stage:basis.stage,...basis.craftRef}}:{}),unitPrice:c.full||price?row.unitPrice:null,consumption:row.consumption,assignment:a,
    technicalUsage:basis?.kind==='material'?'required' as const:basis?.kind==='ie'||basis?.kind==='craft'||basis?.kind==='processing'?'not_applicable' as const:a.technicalAssigneeId||row.section!=='外发工序'&&!assembly?'required' as const:'unknown' as const,
    canEditPrice:!locked&&active&&version===undefined&&a.priceRole==='ie_reviewer'&&basis?.sourceRef!=='ie:finishing'&&(isRootActor(actor)||price),canEditPricingUnit:!locked&&active&&version===undefined&&this.creationEnabled&&c.structure&&basis?.kind==='material'&&c.sourceDocument?.status==='published'&&c.sourceDocument.document.materials.some((m:DevelopmentMaterial)=>m.materialId===basis.sourceRef),...(c.full&&assembly?.materialPricingUnits?.[row.rowId]?{pricingUnitSource:{sourceUnit:assembly.materialPricingUnits[row.rowId]!.sourceUnit,version:assembly.materialPricingUnits[row.rowId]!.version,recordedAt:assembly.materialPricingUnits[row.rowId]!.recordedAt}}:{}),consumptionSource:sources[row.rowId]??null}];
  });
  const checkUnits=new Map(rows.filter(row=>assembly?.rows[row.rowId]?.kind==='material'&&c.structure&&Boolean(row.unit)&&row.consumption===''&&row.consumptionSource===null).map(row=>[row.rowId,row.unitBasis?.usage??row.unit]));
  const unitMismatches=new Set<string>(),matchingUnits=new Set<string>();
  if(version===undefined&&c.sourceId&&checkUnits.size){
   const source=c.sourceDocument??await developmentDocumentRow(db,c.sourceId),artifact=source?await publishedTechnicalArtifact(db,c.sourceId,source.round_number??1):null;
   if(source?.document&&artifact&&artifact.row.document_fingerprint===technicalDocumentFingerprint(source.document))for(const r of artifact.artifact.body.consumptionRows){
    const material=source.document.materials.find((m:DevelopmentMaterial)=>m.materialId===r.materialId);
    if(!material||!r.unit||r.consumption==='')continue;
    const quoteUnit=checkUnits.get(r.materialId);
    if(quoteUnit)(r.unit===quoteUnit?matchingUnits:unitMismatches).add(r.materialId);
   }
  }
  const [styleName]=c.full&&version===undefined&&q?.source_id?await readIeQuotationStyleNames(db,[{
   kind:'processing_quote',resourceId:q.production_order_id??q.source_id,quoteId:q.quote_id,
   order:q.production_order_id!==null,round:q.assembly?.roundNumber??null,
  }]):[];
  const presentation=q&&c.full&&version===undefined
   ?{styleName:styleName??null,round:q.assembly?.roundNumber??null,sourceVersion:q.assembly?.sourceVersion??null}:undefined;
  const defaultCostFees=c.full&&c.sourceId&&version===undefined&&q?.assembly?await sourceCostFees(db,c.sourceId):undefined;
  return {...(c.full&&assembly?.priorCraftRows?{priorCraftRows:Object.values(assembly.priorCraftRows).map(value=>({row:value.row,stage:value.ref.stage}))}:{}),...((original?assembly:q?.assembly)?{automatic:true,complete:quotationComplete({...q!,document:doc!,assignments,consumption_sources:sources,price_sources:snapshot?.price_sources??q!.price_sources,assembly:assembly!})}:{}),...(workbenchReadiness?{workbenchReadiness}:{}),...(designerStatus?{designerStatus,confirmedPricing}:{}),quoteId:q?.quote_id??null,resource,productionOrderId:c.orderId,sourceId:c.sourceId,designStyleNo:c.row.design_style_no,designerId:c.designerId,customerCode:c.customerCode,
   ...(waiting?{pendingPatternRound:newest}:{}),
   ...(costPrice?{costPrice}:{}),
   ...(reviews?{costReviews:reviews}:{}),
   ...(presentation?{presentation}:{}),
   ...(defaultCostFees?{defaultCostFees}:{}),
   ...(c.full&&assembly?.costSheet&&(!snapshot||snapshot.assembly?.costSheet)?{costSheet:{...assembly.costSheet,...(impact?{impact}:{})},
    ...(editableCost&&!locked?{canEditCosts:true as const}:{}),
    ...(editableCost&&locked&&q&&reviews?.[0]?.status!=='pending'&&await onlyFormalScope(db,q)?{canSendFormalCosts:true as const}:{})}:{}),
   version:version??q?.version??0,status:(version!==undefined||Boolean(q)&&q?.version===q?.confirmed_version)?'confirmed':'draft',confirmedVersion:q?.confirmed_version??null,
   versions:c.full&&q?(await db.query('SELECT version FROM digital_quotation_versions WHERE quote_id=$1 ORDER BY version DESC',[q.quote_id])).rows.map(x=>x.version):[],
   document:c.full?doc??null:null,rows:rows.map(row=>unitMismatches.has(row.rowId)&&!matchingUnits.has(row.rowId)?{...row,technicalConsumptionIssue:'unit_mismatch' as const}:row),assignments:c.full?assignments:rows.map(r=>r.assignment),confirmation:c.full?confirmation:null,...(confirmedBy?{confirmedBy}:{}),...(craftApprovalState?{craftApprovalState}:{}),...(requiresWorkbenchPricing?{requiresWorkbenchPricing:true as const}:{}),
   ...(!locked&&canConfirm&&requiresWorkbenchPricing&&confirmedPricing&&c.customerCode&&this.creationEnabled?{canRevisePrice:true as const}:{}),
   canStructure:!locked&&active&&version===undefined&&c.structure&&this.creationEnabled,canConfirm:!locked&&version===undefined&&canConfirm&&Boolean(c.customerCode)&&Boolean(q)&&q?.version!==q?.confirmed_version&&this.creationEnabled,fullCost:c.full,
   budget:{state:!c.orderId?'waiting_formal_order':!q?.confirmed_version?'waiting_confirmation':'confirmed',version:null}};
 }
 async originalVersions(actor:TrustedActorContext,resource:QuotationResource,page:number,q:string){
  const db=await this.database.connect();
  try{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');const context=await this.context(db,actor,resource,true);
   // The original reader exposes historical version lists only to full readers.
   if(!context.full)digitalNotFound();
   const row=(await db.query(`WITH matching AS (SELECT version,recorded_at FROM digital_quotation_versions WHERE quote_id=$1 AND ($2::text='' OR strpos(lower('客户报价 已确认版本 '||version),lower($2))>0)),
    chosen AS (SELECT * FROM matching ORDER BY version DESC LIMIT 15 OFFSET $3)
    SELECT (SELECT count(*)::int FROM matching) AS total,COALESCE(jsonb_agg(jsonb_build_object('version',version,'publishedAt',recorded_at) ORDER BY version DESC),'[]'::jsonb) AS items FROM chosen`,[context.quote?.quote_id??null,q,(page-1)*15])).rows[0]!;
   await db.query('COMMIT');return {id:resource.id,quoteId:context.quote?.quote_id??null,page,pageSize:15,total:row.total,items:row.items};
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 }
 async originalVersion(actor:TrustedActorContext,resource:QuotationResource,quoteId:string,version:number){
  const db=await this.database.connect();
  try{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');const context=await this.context(db,actor,resource,true);
   if(context.quote?.quote_id!==quoteId)digitalNotFound();
   const result=await this.read(actor,resource,db,version,true);
   await db.query('COMMIT');return result;
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 }
 async ieProcessingDirectory(actor:TrustedActorContext,input:Parameters<typeof readIeProcessingDirectory>[2],target?:{quoteId:string;rowId:string}){
  const db=await this.database.connect();
  try{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const viewer=await ieProcessingViewer(db,actor)??digitalForbidden();
   const result=await readIeProcessingDirectory(db,this.database,input,viewer,target);
   if(target&&result.items.length===1){
    await acceptanceBusinessContext()?.assertScope(result.items[0]!.resource);
    const entry=result.items[0]!;
    const [styleName]=await readIeQuotationStyleNames(db,[{kind:'processing_quote',resourceId:entry.resource.id,
     quoteId:entry.quoteId,order:entry.resource.kind==='order',round:entry.round}]);
    entry.styleName=styleName??null;
    result.items[0]!.basis=await readIeProcessingBasis(db,result.items[0]!);
    result.items[0]!.priceReview=await readIeProcessingPriceReview(db,result.items[0]!,viewer);
   }
   await db.query('COMMIT');return result;
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 }
 private async command(actor:TrustedActorContext,resource:QuotationResource,action:string,key:string,payload:unknown,work:(db:PoolClient,c:Awaited<ReturnType<DigitalQuotationService['context']>>)=>Promise<number|void>){
  if(!this.creationEnabled)throw new ApplicationError('FORBIDDEN','新报价维护尚未启用',403);
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))conflict('缺少有效操作标识');
  const db=await this.database.connect();try{
   await db.query('BEGIN');await db.query("SELECT pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0))");
   const trialId=action.startsWith('secondary-craft:')?action.split(':')[1]:undefined;
   const c=await this.context(db,actor,resource,false,trialId);
   if(c.sourceId)await assertWholeOrderActive(db,'source',c.sourceId);
   // Read access never permits a pricing save or its receipt. Reject these
   // requests before competing with a session refresh for unrelated role rows.
   if(action==='workbench-pricing-draft'&&!c.pricingEditor)digitalForbidden();
   if((action==='design-costs'||action==='cost-review')&&(c.designerId!==actor.actorId||!c.roles.has('sample_designer')))digitalForbidden();
   if(action==='refresh-basis'&&!c.structure)digitalForbidden();
   if(action.startsWith('ie-price:')&&!isRootActor(actor)){
    const row=c.quote?.assignments.find(a=>a.rowId===action.slice('ie-price:'.length));
    const technical=row?.technicalAssigneeId===actor.actorId&&c.roles.has('pattern_room_worker');
    if(!c.full&&!technical&&!ownsPriceRole(c.quote,row,c.roles))digitalNotFound();
    if(!c.roles.has('ie_reviewer'))digitalForbidden();
   }
   for(const role of c.roles){
    if(action.startsWith('secondary-craft:')&&action.endsWith(':decision')&&role==='owner_group')continue;
    if(!await new DigitalProductionAccessPolicy(db).lockActiveRole(actor.actorId,role))digitalForbidden();
   }
   const lifecycle=(await db.query('SELECT state FROM digital_production_resource_lifecycle WHERE resource_kind=$1 AND resource_id=$2',[c.orderId?'order':'source',c.orderId??c.sourceId])).rows[0];
   if(lifecycle&&lifecycle.state!=='active')conflict('原单已暂停或取消，报价暂不能修改；保留历史依据');
   const command=`quotation:${resource.kind}:${resource.id}:${action}`,hash=createHash('sha256').update(JSON.stringify(payload)).digest('hex');
   const prior=(await db.query('SELECT payload_hash,response FROM digital_production_commands WHERE actor_id=$1 AND command=$2 AND key=$3',[actor.actorId,command,key])).rows[0];
   if(prior?.payload_hash!==undefined&&prior.payload_hash!==hash)conflict('同一操作标识不能用于不同内容');
   // Reauthorize each response. Do not replay a cached full-cost body after role revocation.
   let applied:number|void=undefined;
   if(!prior){
    const pricingUnit=action.startsWith('pricing-unit:');
    if(action==='confirm'||action==='workbench-pricing-draft'||action==='design-costs'||pricingUnit){
     if(pricingUnit?!c.structure:!c.confirm)digitalForbidden();
     if(!isRootActor(actor)&&c.quote?.assembly?.costSheet&&approvedCost(await designerReviews(db,c.quote.quote_id)))
      conflict('本版核价已由财务审核通过，不能修改，请重新读取。');
    }
    // The original craft commands check the exact row and role themselves
    // before reporting a lock, so an unrelated reader still receives 403.
    if(!trialId&&c.sourceId&&!(action==='cost-review'&&c.quote&&await onlyFormalScope(db,c.quote)))
     await assertCostEditable(db,actor,c.sourceId);
    // These commands address their own row/review revision, not an incoming
    // quotation version. Keep their existing synchronization and checks.
    const craftRow=action.startsWith('secondary-craft:')?action.split(':')[1]:undefined;
    const pinnedRework=c.quote&&craftRow&&inCraftRequote((await activeCraftReworkPricing(db,c.quote.quote_id,true)).get(craftRow));
    if(!pinnedRework&&c.quote?.assembly&&c.sourceId&&(craftRow||action.startsWith('workbench-review:')))
     c.quote=await assembleQuotation(db,c.sourceId,actor.actorId)??c.quote;
    applied=await work(db,c);
   }
   const current=await this.read(actor,resource,db,undefined,false,trialId),receipt=prior?.response?.commandReceipt??{action,appliedVersion:applied??current.version};
   if(!prior){await db.query('INSERT INTO digital_production_commands(actor_id,command,key,payload_hash,response) VALUES($1,$2,$3,$4,$5)',[actor.actorId,command,key,hash,JSON.stringify({resource,commandReceipt:receipt})]);
    await db.query("INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state) VALUES($1,$2,$3,$4,'customer_quotation',$5,$6)",[randomUUID(),actor.requestId,actor.actorId,`quotation_${action}`,resource.id,JSON.stringify({resource,commandReceipt:receipt})]);}
   await db.query('COMMIT');return {...current,commandReceipt:receipt};
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 }
 private async requireCurrentBasis(db:PoolClient,actor:TrustedActorContext,c:Awaited<ReturnType<DigitalQuotationService['context']>>,expectedVersion:number,stale:string){
  const stored=c.quote,versionMatches=(stored?.version??0)===expectedVersion;
  const change=stored?.assembly&&c.sourceId?await planQuotationBasis(db,c.sourceId):undefined;
  // An obsolete request must never incorporate a recalculated commercial
  // version, even if the caller can already see a different stored version.
  if(change?.kind==='commercial')conflict('原单的报价依据已变更，本次没有保存。请同步并重新读取报价，再核对原输入。','QUOTATION_BASIS_SYNC_REQUIRED');
  if(!versionMatches)conflict(stale);
  return change?.kind==='source_pointer'?applyQuotationBasis(db,change,actor.actorId):stored;
 }
 async refreshBasis(actor:TrustedActorContext,resource:QuotationResource,quoteId:string,key:string){
  return this.command(actor,resource,'refresh-basis',key,{quoteId},async(db,c)=>{
   const stored=c.quote??digitalNotFound();
   if(stored.quote_id!==quoteId||!stored.assembly||!c.sourceId)digitalNotFound();
   const change=await planQuotationBasis(db,c.sourceId!);
   if(change?.kind==='commercial')return (await applyQuotationBasis(db,change,actor.actorId)).version;
   return stored.version;
  });
 }
 async saveIePrice(actor:TrustedActorContext,resource:QuotationResource,rowId:string,raw:z.infer<typeof IePriceInputSchema>,key:string){
  const input=IePriceInputSchema.parse(raw);
  return this.command(actor,resource,`ie-price:${rowId}`,key,input,async(db,c)=>{
   const stored=c.quote??digitalNotFound(),a=stored.assignments.find(a=>a.rowId===rowId)??digitalNotFound();
   if(a.priceRole!=='ie_reviewer'||(!isRootActor(actor)&&!ownsPriceRole(stored,a,c.roles)))digitalForbidden();
   const q=await this.requireCurrentBasis(db,actor,c,input.expectedVersion,'报价版本已更新，请核对当前行后再提交')??digitalNotFound();
   const row=q.document.rows.find(r=>r.rowId===rowId)??digitalNotFound();
   if(row.section!=='外发工序'||row.poPrices||q.assembly&&q.assembly.rows[rowId]?.kind!=='ie')digitalForbidden();
   if(!quotationPriceValid(input.unitPrice))conflict('报价单价最多两位小数');
   if(quotationExact(input.unitPrice)===0n)conflict('IE 加工报价必须大于 0');
   // Omission is a sewing-only edit. An explicit null removes the derived charge.
   const finishing=input.finishingUnitPrice===undefined?q.price_sources[rowId]?.finishingUnitPrice:input.finishingUnitPrice??undefined;
   if(finishing!==undefined&&(!q.assembly||!c.sourceId||!quotationPriceValid(finishing)||quotationExact(finishing)===0n))
    conflict('尾部报价必须大于 0，最多两位小数');
   const version=q.version+1,priceSources={...q.price_sources,[rowId]:{...(finishing!==undefined?{finishingUnitPrice:finishing}:{}),actorId:actor.actorId,role:isRootActor(actor)?'root_superuser':'ie_reviewer',version,recordedAt:businessNow().toISOString()}};
   const document={...q.document,rows:q.document.rows.map(r=>r.rowId===rowId?{...r,unitPrice:input.unitPrice}:r)};
   await db.query('UPDATE digital_quotation_documents SET version=$2,document=$3,price_sources=$4,updated_by=$5,updated_at=CURRENT_TIMESTAMP WHERE quote_id=$1',[q.quote_id,version,JSON.stringify(document),JSON.stringify(priceSources),actor.actorId]);
   if(q.assembly&&c.sourceId)await assembleQuotation(db,c.sourceId,actor.actorId,version);
  });
 }
 async correctPricingUnit(actor:TrustedActorContext,resource:QuotationResource,rowId:string,raw:z.infer<typeof MaterialPricingUnitSchema>,key:string){
  const input=MaterialPricingUnitSchema.parse(raw);
  return this.command(actor,resource,`pricing-unit:${rowId}`,key,input,async(db,c)=>{
   if(!c.structure)digitalForbidden();
   const q=await this.requireCurrentBasis(db,actor,c,input.expectedVersion,'报价版本已更新，请核对当前行后再提交')??digitalNotFound();
   const row=q.document.rows.find(r=>r.rowId===rowId)??digitalNotFound(),component=q.assembly?.rows[rowId];
   const version=q.version+1,sources={...q.consumption_sources},priceSources={...q.price_sources};
   const unit=input.pricingUnit,unitChanged=unit!==row.unit;
   if(row.unitBasis&&unitChanged)throw new ApplicationError('VALIDATION_ERROR','请从原物料核对换算，不能单改计价单位',400);
   let assembly=q.assembly,priceBasis=component?.priceBasis;
   const material=c.sourceDocument?.document?.materials.find((m:DevelopmentMaterial)=>m.materialId===component?.sourceRef) as DevelopmentMaterial|undefined;
   if(!assembly||component?.kind!=='material'||c.sourceDocument?.status!=='published'||!material)conflict('请从原已发布开发单的自动材料报价补正计价单位');
   const materialPricingUnits={...assembly!.materialPricingUnits};
   if(unit===(material!.pricingUnit??''))delete materialPricingUnits[rowId];
   else if(unitChanged||!materialPricingUnits[rowId])materialPricingUnits[rowId]={unit,sourceUnit:material!.pricingUnit??'',materialBasis:quotationMaterialUnitBasis(material!),actorId:actor.actorId,version,recordedAt:businessNow().toISOString()};
   assembly={...assembly!,materialPricingUnits};
   // requireCurrentBasis verified this exact assembly. Resending its unit
   // must keep the identity the reader uses for a legacy price override.
   priceBasis=effectiveMaterialPriceBasis(material!,unit,{material:material!,unit:row.unit,priceBasis});
   if(unitChanged){
    delete sources[rowId];
    const original=priceSources[rowId];
    if(original&&original.documentPriceHash!==undefined&&original.documentPriceHash===component!.priceBasis)priceSources[rowId]={...original,documentPriceHash:priceBasis,unitCorrectionVersion:version};
    await db.query("INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state) VALUES($1,$2,$3,'quotation_material_unit_corrected','customer_quotation',$4,$5)",[randomUUID(),actor.requestId,actor.actorId,q.quote_id,JSON.stringify({sourceId:c.sourceId,materialId:material!.materialId,sourceVersion:c.sourceDocument!.version,quoteVersion:version,beforeUnit:row.unit,unit,consumptionInvalidated:true})]);
   }
   const document={...q.document,rows:q.document.rows.map(r=>r.rowId===rowId?{...r,unit,...(unitChanged?{consumption:''}:{})}:r)};
   await db.query(`UPDATE digital_quotation_documents SET version=$2,document=$3,consumption_sources=$4,price_sources=$5,updated_by=$6${q.assembly?',assembly=$7':''},updated_at=CURRENT_TIMESTAMP WHERE quote_id=$1`,[q.quote_id,version,JSON.stringify(document),JSON.stringify(sources),JSON.stringify(priceSources),actor.actorId,...(q.assembly?[JSON.stringify(assembly)]:[])]);
   if(q.assembly&&c.sourceId)await assembleQuotation(db,c.sourceId,actor.actorId,version);
  });
 }
 async confirm(actor:TrustedActorContext,resource:QuotationResource,input:z.infer<typeof QuotationConfirmationSchema>,key:string){
  input=QuotationConfirmationSchema.parse(input);
  return this.command(actor,resource,'confirm',key,input,(db,c)=>this.confirmCurrent(db,actor,resource,c,input));
 }
 private async confirmCurrent(db:PoolClient,actor:TrustedActorContext,resource:QuotationResource,
   c:Awaited<ReturnType<DigitalQuotationService['context']>>,input:z.infer<typeof QuotationConfirmationSchema>){
   if(!c.confirm)digitalForbidden();if(!c.quote)conflict('请先保存报价');
   if(!c.customerCode||input.customerCode!==c.customerCode)conflict('客户未明确或与原单不一致，先保留报价草稿，不能记录为客户已确认');
   const stale='报价已更新或本版已确认，请读取当前版本';
   const current=await this.requireCurrentBasis(db,actor,c,input.expectedVersion,stale)??conflict('请先保存报价');
   if(input.reviseConfirmed&&!input.workbenchPricing?.tax)conflict(stale);
   if(!quotationPriceValid(input.customerConfirmedTotal))conflict('对客报价最多两位小数');
   const q=await this.priceVersion(db,actor,c,current,!!input.reviseConfirmed,stale);
   if(new Date(input.confirmedAt).getTime()>businessNow().getTime())conflict('客户确认时间不能晚于当前时间');
   const document=BudgetDocumentSchema.parse(q.document);
   if(!document.rows.length)conflict('报价须有实际明细');
   const joint=await secondaryCraftReady(db),unmapped=await hasUnmappedSecondaryCraft(db,q),applicable=requiredCraftRows(q).length>0||unmapped;
   const authorityReady=(c.workbenchPolicy||input.workbenchPricing)&&await secondaryCraftDecisionAuthorityReady(db);
   const requiresPricing=await newWorkbenchQuotation(db,actor,resource,c,Boolean(authorityReady));
   if(requiresPricing&&!c.pricingEditor)digitalForbidden();
   if((!joint&&applicable)||((requiresPricing||input.workbenchPricing)&&(!joint||!authorityReady)))conflict('联合报价流程尚未就绪');
   if(requiresPricing&&!input.workbenchPricing)conflict('请采用本报价当前成本测算后，再登记客户实际确认');
   let approvals:unknown[]=[],pricing=null;
   if(joint){
    await assertNoOpenQuotationReviews(db,q);
    if(applicable){
     const {required,confirmed}=await approvedSecondaryCraftRows(db,q,true);
     if(unmapped||!required.length||confirmed.size!==required.length)conflict('请先完成本报价采用的全部工艺版本审批');
     approvals=[...confirmed.values()];
    }
    if(input.workbenchPricing){
     if(!c.pricingEditor)digitalForbidden();
     await assertCurrentWorkbenchTechnicalUse(db,q);
     const cost=workbenchCost(q),proposal=calculateQuotationPricing(cost,input.workbenchPricing);
     const basis=input.workbenchPricing.tax?.basis??'excludes_tax';
     const selected=basis==='includes_tax'?proposal.grossUnitPrice:proposal.customerUnitPrice;
     if(input.workbenchPricing.field==='customerUnitPrice'&&!quotationPriceValid(input.workbenchPricing.value))conflict('报价单价最多两位小数');
     if(cost===null||proposal.customerUnitPrice===null||!selected||input.amountScope!=='per_piece'||input.taxBasis!==basis
      ||quotationExact(selected)!==quotationExact(input.customerConfirmedTotal))conflict('报价方案与当前成本或实际客户确认金额不一致');
     pricing={cost,quoteVersion:q.version,input:input.workbenchPricing,...proposal};
    }
   }
   if(!quotationComplete(q))conflict('请各负责岗位补齐报价明细、单件用量、单价与填写依据');
   const values=[q.quote_id,q.version,JSON.stringify(document),JSON.stringify(q.assignments),JSON.stringify(q.consumption_sources),
    JSON.stringify(q.price_sources),JSON.stringify(pricing?.input.tax?{...input,netUnitPrice:pricing.customerUnitPrice}:input),c.customerCode,input.customerConfirmedTotal,actor.actorId] as unknown[];
   const extras:string[]=[];
   if(q.assembly){extras.push('assembly');values.push(JSON.stringify(q.assembly));}
   if(joint){extras.push('secondary_craft_approvals','workbench_pricing');values.push(JSON.stringify(approvals),pricing===null?null:JSON.stringify(pricing));}
   await db.query(`INSERT INTO digital_quotation_versions(quote_id,version,document,assignments,consumption_sources,price_sources,confirmation,customer_code,confirmed_quote_total,confirmed_by_internal${extras.length?','+extras.join(','):''})
    VALUES(${values.map((_,index)=>'$'+(index+1)).join(',')})`,values);
   await db.query('UPDATE digital_quotation_documents SET confirmed_version=$2 WHERE quote_id=$1',[q.quote_id,q.version]);

   if(c.orderId&&c.sourceId)await shareApprovedDesignVersions(db,actor,c.sourceId);
 }
}
