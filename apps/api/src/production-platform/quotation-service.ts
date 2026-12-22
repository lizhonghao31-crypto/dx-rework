import {productionTrials} from './production-trials.js';
import {activeCraftReworkPricing,inCraftRequote} from './secondary-craft-rework-basis.js';
import {developmentCraftCompletionBasis,pricedCraftWorkAtStep} from './development-craft-completion-basis.js';
import {secondaryCraftExecutionStep,secondaryCraftReworkExecutionStep} from './secondary-craft-order-history.js';
import {assertWholeOrderActive,wholeOrderActiveSql,wholeSourceActive} from './whole-order-visibility.js';
import {DigitalBudgetService} from './budget-service.js';
import {quotationMaterialConsumptionBasis,quotationMaterialUnitBasis,effectiveMaterialPriceBasis} from './quotation-material-unit.js';
import {isDeepStrictEqual} from 'node:util';
import {applyQuotationBasis,assembleQuotation,planQuotationBasis,quotationComplete,type AssembledQuotation} from './quotation-assembly.js';
import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {z} from 'zod';
import {BudgetDocumentSchema,type BudgetDocument} from '@dx-rework/contracts/digital-budget';
import {quotationPriceValid,QuotationConfirmedPricingSnapshotSchema,QuotationConfirmationSchema,SaveQuotationSchema,QuotationRowInputSchema,SaveQuotationPricingDraftSchema,QuotationLineReviewCommandSchema,
 calculateQuotationPricing,quotationExact,
 type QuotationLineReviewCommand,type QuotationResource,type QuotationAssignment,type QuotationConsumptionSource,type QuotationSheet} from '@dx-rework/contracts/digital-quotation';
import {acceptanceBusinessContext,acceptanceIncludesNative,businessNow} from '../acceptance-clock/business-time.js';
import {publishedTechnicalArtifact,technicalDocumentFingerprint} from './development-technical-repository.js';
import {developmentDocumentRow} from './development-round-repository.js';
import {isRootActor} from '../access/business-authority.js';
import {ApplicationError} from '../platform/errors.js';
import type {TrustedActorContext} from '../tools/repositories.js';
import {DigitalProductionAccessPolicy,digitalNotFound,digitalForbidden} from './access-policy.js';
import {designerQuotationPolicy,ensureQuotationBudget,workbenchCommercialOrderPolicy} from './quotation-budget-basis.js';
import {shareApprovedDesignVersions} from './development-electronic-handover.js';
import {ieProcessingViewer,readIeProcessingDirectory,readIeProcessingPriceReview} from './ie-processing-directory.js';
import {readIeProcessingBasis,quotationStyleImage} from './quotation-display-basis.js';
import {readDevelopmentOrderRush,type RushIdentity} from './development-order-rush.js';
import {isDevelopmentMaterialPrice,assertCurrentWorkbenchTechnicalUse,applyWorkbenchLineReview,assertNoOpenQuotationReviews,persistWorkbenchPricing,readWorkbenchQuotation,workbenchCost} from './quotation-workbench.js';
import {approvedSecondaryCraftRows,decideSecondaryCraft,hasUnmappedSecondaryCraft,releasedCraftRows,requiredCraftRows,saveSecondaryCraft,secondaryCraftDetail,secondaryCraftDirectory,secondaryCraftReady} from './secondary-craft-quotation.js';
import {secondaryCraftDecisionAuthorityReady} from './secondary-craft-approval-authority.js';
import type {SecondaryCraftDecision,SecondaryCraftQuoteInput} from '@dx-rework/contracts/secondary-craft-quotation';
import {developmentSourceLifecycle} from './development-source-lifecycle.js';
import {readIeQuotationStyleNames} from './ie-quotation-style-names.js';
import {positioningFileKind,readSecondaryCraftPositioning} from './secondary-craft-positioning.js';

type Database=Pick<Pool|PoolClient,'query'>;
type PriceSource={actorId:string;role:string;version:number;recordedAt:string;documentPriceHash?:string;unitCorrectionVersion?:number};
type QuoteRow=AssembledQuotation;
const conflict=(message:string,code='QUOTATION_CONFLICT'):never=>{throw new ApplicationError(code,message,409);};
const enabledRoles=['sample_designer','order_merchandiser','pattern_room_worker','ie_reviewer','embroidery_washing_merchandiser','owner_group','production_management'];
const readRoles=[...enabledRoles,'pmc'];
type QuoteDirectoryRow={source_id:string|null;production_order_id:string|null;rush_source_id:string|null;style_no:string;customer_code:string|null;
 source_designer:string|null;primary_merchandiser_id:string|null;version:number|null;confirmed_version:number|null;confirmed_snapshot_version:number|null;assignments:QuotationAssignment[]|null};
function ownsAssignedPrice(quote:QuoteRow|null|undefined,assignment:QuotationAssignment|undefined,actorId:string,roles:ReadonlySet<string>){
 // A price return is actionable only while the same row is still owned
 // by the pricing role. A legacy material assignment cannot reopen it.
 return !!quote&&assignment?.priceAssigneeId===actorId&&roles.has(assignment.priceRole)
  &&!isDevelopmentMaterialPrice(quote,assignment.rowId,'unitPrice');
}
function quotationAuthority(actor:TrustedActorContext,roles:ReadonlySet<string>,designerId:string|null,primaryId:string|null,assignments:readonly QuotationAssignment[]){
 const root=isRootActor(actor),designer=roles.has('sample_designer')&&designerId===actor.actorId,merch=roles.has('order_merchandiser')&&primaryId===actor.actorId;
 const full=root||designer||merch||roles.has('owner_group')||roles.has('production_management')||roles.has('pmc');
 const ownRow=assignments.some(assignment=>assignment.technicalAssigneeId===actor.actorId&&roles.has('pattern_room_worker')||assignment.priceAssigneeId===actor.actorId&&roles.has(assignment.priceRole));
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
    (await productionTrials(db,sourceId)).some(t=>t.taskId===trialId&&t.workerId===actor.actorId&&!t.stopped)))digitalNotFound();
  if(!readOnly&&resource.kind==='source'&&row.workbench_generated_number&&(await developmentSourceLifecycle(db,resource.id))?.is_draft)
   conflict('本单仍是草稿，发布后才能办理报价');
  const policy=orderId?await workbenchCommercialOrderPolicy(db,orderId):row.workbench_commercial_policy;
  const workbenchPolicy=policy===designerQuotationPolicy;
  const confirm=structure||(!workbenchPolicy&&primaryMerchandiser);
  const sourceDocument=quote?.assembly&&sourceId&&structure?await developmentDocumentRow(db,sourceId):undefined;
  return {row,sourceDocument,designerId:sourceDesigner,orderId,sourceId,quote,roles,full,customerCode:order?.customer_code??row.customer_code??null,structure,confirm,workbenchPolicy};
 }
 async workbenchPreview(actor:TrustedActorContext,resource:QuotationResource){
  const db=await this.database.connect();
  try{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const context=await this.context(db,actor,resource,true);
   if(context.sourceId)await assertWholeOrderActive(db,'source',context.sourceId);
   if(context.designerId!==actor.actorId||!context.roles.has('sample_designer'))digitalNotFound();
   const quote=context.quote??digitalNotFound();
   if(quote.version===quote.confirmed_version)digitalNotFound();
   const result=await readWorkbenchQuotation(db,quote,resource,actor.actorId,context.customerCode);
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
   const result=await secondaryCraftDetail(db,actor,quote,context.roles,rowId,query,
    context.designerId===actor.actorId&&context.roles.has('sample_designer'));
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
    return {originalOwners,detail:{...result,...(!active?{canEdit:false,canDecide:false}:{}),display:{orderNumber:context.row.design_style_no??context.row.temporary_style_no??'',customerCode:context.customerCode,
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
  if(!c.confirm||!c.workbenchPolicy||c.designerId!==actor.actorId||!c.roles.has('sample_designer'))digitalForbidden();
  // The original document, approvals and price sources stay pinned. Do not mutate a confirmed snapshot.
  const result=await db.query(`UPDATE digital_quotation_documents d SET version=d.version+1,updated_by=$3,updated_at=CURRENT_TIMESTAMP
    WHERE d.quote_id=$1 AND d.version=d.confirmed_version AND d.version=$2 AND EXISTS (
     SELECT 1 FROM digital_quotation_versions v WHERE v.quote_id=d.quote_id AND v.version=d.version
      AND v.workbench_pricing IS NOT NULL AND v.customer_code=$4) RETURNING version`,[current.quote_id,current.version,actor.actorId,c.customerCode]);
  if(!result.rowCount)conflict(stale);
  return {...current,version:current.version+1};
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
   await persistWorkbenchPricing(db,quote,actor.actorId,input.input,input.record);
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
  const userIds=[...new Set(assignments.flatMap(a=>[a.technicalAssigneeId,a.priceAssigneeId]).filter((v):v is string=>Boolean(v)))];
  const names=new Map<string,string>((userIds.length?(await db.query('SELECT id,display_name FROM app_users WHERE id=ANY($1::uuid[])',[userIds])).rows:[]).map(u=>[u.id,u.display_name]));
  const confirmed=snapshot??(q?.confirmed_version?(await db.query("SELECT confirmation,confirmed_by_internal,to_jsonb(v)->'workbench_pricing' AS workbench_pricing FROM digital_quotation_versions v WHERE quote_id=$1 AND version=$2" ,[q.quote_id,q.confirmed_version])).rows[0]:null);
  const confirmation=confirmed?.confirmation??null;
  const confirmedBy=c.full&&c.workbenchPolicy&&confirmed?.confirmed_by_internal
   ?(await db.query('SELECT display_name FROM app_users WHERE id=$1',[confirmed.confirmed_by_internal])).rows[0]?.display_name:undefined;
  const budget=c.orderId?(await db.query('SELECT version,quote_id,quote_version,status FROM digital_budget_documents WHERE production_order_id=$1',[c.orderId])).rows[0]:null;
  const requiresWorkbenchPricing=Boolean(active&&c.confirm&&q&&version===undefined&&await newWorkbenchQuotation(db,actor,resource,c));
  const canConfirm=active&&c.confirm&&(!requiresWorkbenchPricing||c.designerId===actor.actorId&&c.roles.has('sample_designer'));
  const workbench=active&&c.full&&q&&q.version!==q.confirmed_version&&version===undefined&&(requiresWorkbenchPricing||c.workbenchPolicy)
    ?await readWorkbenchQuotation(db,q,resource,actor.actorId,c.customerCode):undefined;
  const workbenchReadiness=requiresWorkbenchPricing||c.workbenchPolicy&&Boolean(q?.assembly)?workbench?.readiness:undefined;
  const displayVersion=version??q?.version??0,isConfirmed=Boolean(confirmed)&&(version!==undefined||q?.version===q?.confirmed_version);
  const verifiedPricing=QuotationConfirmedPricingSnapshotSchema.safeParse(confirmed?.workbench_pricing);
  const confirmedPricing=c.full&&isConfirmed&&verifiedPricing.success&&verifiedPricing.data.quoteVersion===displayVersion?verifiedPricing.data:null;
  const designerStatus:QuotationSheet['designerStatus']=c.full&&c.workbenchPolicy?workbench?.designerStatus??{
   resource,quoteId:q?.quote_id??null,version:displayVersion,sourceVersion:assembly?.sourceVersion??null,roundNumber:assembly?.roundNumber??null,
   confirmedVersion:q?.confirmed_version??null,state:isConfirmed?'confirmed':q?'unverified':'not_started',reasons:[],
   applicable:isConfirmed?doc?.rows.length??0:0,completed:isConfirmed?doc?.rows.length??0:0,
   rows:isConfirmed?doc?.rows.map(row=>({rowId:row.rowId,state:'complete' as const}))??[]:[],
  }:undefined;
  const assessed=q&&version===undefined&&c.confirm;
  const craftRows=q&&version===undefined?requiredCraftRows(q):[];
  const released=q&&craftRows.length>0?await releasedCraftRows(db,q):[];
  const approved=assessed&&released.length>0?await approvedSecondaryCraftRows(db,q,false):null;
  const unmapped=assessed?await hasUnmappedSecondaryCraft(db,q):false;
  const craftApprovalState=assessed&&(craftRows.length>0||unmapped)
   ?!unmapped&&approved?.required.length&&approved.confirmed.size===approved.required.length?'complete' as const:'waiting' as const:undefined;
  let workbenchBudget:QuotationSheet['budget']['workbench'];
  if(c.workbenchPolicy&&c.full&&c.orderId&&version===undefined){
   const canOpen=await new DigitalProductionAccessPolicy(db).allowed(actor,'order',c.orderId,'budget');
   const sheet=canOpen?await new DigitalBudgetService(this.database,this.creationEnabled).read(actor,c.orderId,db):null;
   workbenchBudget={canOpen,canEdit:sheet?.canEdit??false,reason:!sheet?'当前账号没有本单预算读取权限'
    :sheet.status==='published'?'预算已发布并冻结':sheet.sourcingCaseId?'已进入外发，请从原外发入口核对'
     :sheet.comparison?.workbenchBasis!=='valid'?sheet.comparison?.reason??'预算依据待核':sheet.canEdit?'本单预算草稿可编辑':'当前账号或订单状态不允许编辑预算'};
  }
  const rows=(doc?.rows??[]).flatMap(row=>{
   const a=assignments.find(a=>a.rowId===row.rowId);if(!a)return [];
   // A historical assignment never grants current access after reassignment.
   const current=q?.assignments.find(x=>x.rowId===row.rowId);
   const technical=current?.technicalAssigneeId===actor.actorId&&c.roles.has('pattern_room_worker');
   const price=ownsAssignedPrice(q,current,actor.actorId,c.roles);
   const secondaryCraft=released.some(craft=>craft.rowId===row.rowId);
   const secondaryHistory=c.designerId===actor.actorId&&c.roles.has('sample_designer')&&Boolean(q?.price_sources[row.rowId]?.secondaryCraftDecisionId);
   if(!c.full&&!technical&&!price)return [];
   const basis=assembly?.rows[row.rowId];
   const amountBasis=(snapshot?.price_sources??q?.price_sources)?.[row.rowId] as QuoteRow['price_sources'][string]|undefined;
   const priceBasis=c.full&&c.workbenchPolicy&&amountBasis?{version:amountBasis.version,
    origin:amountBasis.secondaryCraftDecisionId?'approved_craft' as const:amountBasis.role==='development_document'?'development_document' as const:
     amountBasis.role==='ie_reviewer'?'ie_price' as const:'responsible_price' as const,
    ...(amountBasis.secondaryCraftDecisionId?{decisionId:amountBasis.secondaryCraftDecisionId}:{})}:undefined;
   return [{...row,...(!c.full&&!price&&row.poPrices?{poPrices:undefined}:{}),...(priceBasis?{priceBasis}:{}),...(secondaryCraft&&(price||secondaryHistory)?{secondaryCraftEntry:true}:{}),...(basis?.craftRef?{craftBasis:{stage:basis.stage,...basis.craftRef}}:{}),unitPrice:c.full||price?row.unitPrice:null,consumption:row.consumption,assignment:a,
    technicalUsage:basis?.kind==='material'?'required' as const:basis?.kind==='ie'||basis?.kind==='craft'?'not_applicable' as const:a.technicalAssigneeId||row.section!=='外发工序'&&!assembly?'required' as const:'unknown' as const,
    technicalAssigneeName:a.technicalAssigneeId?names.get(a.technicalAssigneeId)??null:null,priceAssigneeName:basis?.kind!=='material'&&a.priceAssigneeId?names.get(a.priceAssigneeId)??null:null,
    canEditConsumption:c.sourceDocument?.document?.materialUsageSource!=='published_pattern'&&active&&version===undefined&&(!q?.assembly||q.assembly.rows[row.rowId]?.kind==='material')&&(isRootActor(actor)||technical),canEditPrice:active&&version===undefined&&!secondaryCraft&&(isRootActor(actor)||price),canEditPricingUnit:active&&version===undefined&&this.creationEnabled&&c.structure&&basis?.kind==='material'&&c.sourceDocument?.status==='published'&&c.sourceDocument.document.materials.some((m:DevelopmentMaterial)=>m.materialId===basis.sourceRef),...(c.full&&assembly?.materialPricingUnits?.[row.rowId]?{pricingUnitSource:{sourceUnit:assembly.materialPricingUnits[row.rowId]!.sourceUnit,version:assembly.materialPricingUnits[row.rowId]!.version,recordedAt:assembly.materialPricingUnits[row.rowId]!.recordedAt}}:{}),consumptionSource:sources[row.rowId]??null}];
  });
  const technicalConsumptionOptions:NonNullable<QuotationSheet['technicalConsumptionOptions']>=[];
  const canReadOptions=rows.some(row=>row.canEditConsumption);
  const checkUnits=new Map(rows.filter(row=>assembly?.rows[row.rowId]?.kind==='material'&&(c.structure||row.canEditConsumption)&&Boolean(row.unit)&&row.consumption===''&&row.consumptionSource===null).map(row=>[row.rowId,row.unit]));
  const unitMismatches=new Set<string>(),matchingUnits=new Set<string>();
  if(version===undefined&&c.sourceId&&(canReadOptions||checkUnits.size)){
   const source=c.sourceDocument??await developmentDocumentRow(db,c.sourceId),artifact=source?await publishedTechnicalArtifact(db,c.sourceId,source.round_number??1):null;
   if(source?.document&&artifact&&artifact.row.document_fingerprint===technicalDocumentFingerprint(source.document))for(const r of artifact.artifact.body.consumptionRows){
    const material=source.document.materials.find((m:DevelopmentMaterial)=>m.materialId===r.materialId);
    if(!material||!r.unit||r.consumption==='')continue;
    if(canReadOptions)technicalConsumptionOptions.push({artifactSetId:artifact.artifact.artifactSetId,artifactVersion:artifact.artifact.version,materialId:r.materialId,name:material.name,unit:r.unit,consumption:r.consumption});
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
  return {...(c.full&&assembly?.priorCraftRows?{priorCraftRows:Object.values(assembly.priorCraftRows).map(value=>({row:value.row,stage:value.ref.stage}))}:{}),...((original?assembly:q?.assembly)?{automatic:true,complete:quotationComplete({...q!,document:doc!,assignments,consumption_sources:sources,price_sources:snapshot?.price_sources??q!.price_sources,assembly:assembly!})}:{}),...(workbenchReadiness?{workbenchReadiness}:{}),...(designerStatus?{designerStatus,confirmedPricing}:{}),technicalConsumptionOptions,quoteId:q?.quote_id??null,resource,productionOrderId:c.orderId,sourceId:c.sourceId,designStyleNo:c.row.design_style_no,designerId:c.designerId,customerCode:c.customerCode,
   ...(presentation?{presentation}:{}),
   version:version??q?.version??0,status:(version!==undefined||Boolean(q)&&q?.version===q?.confirmed_version)?'confirmed':'draft',confirmedVersion:q?.confirmed_version??null,
   versions:c.full&&q?(await db.query('SELECT version FROM digital_quotation_versions WHERE quote_id=$1 ORDER BY version DESC',[q.quote_id])).rows.map(x=>x.version):[],
   document:c.full?doc??null:null,rows:rows.map(row=>unitMismatches.has(row.rowId)&&!matchingUnits.has(row.rowId)?{...row,technicalConsumptionIssue:'unit_mismatch' as const}:row),assignments:c.full?assignments:rows.map(r=>r.assignment),confirmation:c.full?confirmation:null,...(confirmedBy?{confirmedBy}:{}),...(craftApprovalState?{craftApprovalState}:{}),...(requiresWorkbenchPricing?{requiresWorkbenchPricing:true as const}:{}),
   ...(canConfirm&&requiresWorkbenchPricing&&confirmedPricing&&c.customerCode&&this.creationEnabled?{canRevisePrice:true as const}:{}),
   canStructure:active&&version===undefined&&c.structure&&this.creationEnabled,canConfirm:version===undefined&&canConfirm&&Boolean(c.customerCode)&&Boolean(q)&&q?.version!==q?.confirmed_version&&this.creationEnabled,fullCost:c.full,
   budget:{state:!c.orderId?'waiting_formal_order':!q?.confirmed_version?'waiting_confirmation':!budget?'waiting_confirmation':!budget.quote_id?'legacy_published':budget.quote_id===q.quote_id&&budget.quote_version===q.confirmed_version?'created':'review_required',version:budget?.version??null,...(workbenchBudget?{workbench:workbenchBudget}:{})}};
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
 async list(actor:TrustedActorContext){
  const db=await this.database.connect();
  try{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const active=await quotationRoles(db,actor,readRoles);
   // Keep the original native candidate order and cap before resolving the exact scope.
   const rows=(await db.query<QuoteDirectoryRow>(`WITH candidates AS (SELECT q.quote_id,q.source_id,q.production_order_id,q.updated_at FROM digital_quotation_documents q
   WHERE (q.source_id IS NULL OR ${await wholeOrderActiveSql(db,'source','q.source_id')})
   AND ($1::boolean OR EXISTS(SELECT 1 FROM jsonb_array_elements(q.assignments) a WHERE ($5::boolean AND a->>'technicalAssigneeId'=$2::text) OR (a->>'priceAssigneeId'=$2::text AND a->>'priceRole'=ANY($6::text[])))
   OR EXISTS(SELECT 1 FROM digital_production_orders o WHERE o.production_order_id=q.production_order_id AND (($3::boolean AND o.created_by=$2::uuid) OR ($4::boolean AND o.primary_merchandiser_id=$2::uuid)))
   OR ($3::boolean AND EXISTS(SELECT 1 FROM digital_production_sources s WHERE s.source_id=q.source_id AND s.created_by=$2::uuid)))
   ORDER BY q.updated_at DESC LIMIT 100)
   SELECT c.source_id,c.production_order_id,s.source_id AS rush_source_id,CASE WHEN c.production_order_id IS NULL THEN s.design_style_no ELSE o.design_style_no END AS style_no,
    coalesce(o.customer_code,s.customer_code) AS customer_code,CASE WHEN s.source_id IS NULL THEN o.created_by ELSE s.created_by END AS source_designer,
    o.primary_merchandiser_id,quote.version,quote.confirmed_version,confirmed.version AS confirmed_snapshot_version,quote.assignments
   FROM candidates c LEFT JOIN digital_production_orders o ON o.production_order_id=c.production_order_id OR (c.production_order_id IS NULL AND o.source_id=c.source_id)
   LEFT JOIN digital_production_sources s ON s.source_id=CASE WHEN c.production_order_id IS NULL THEN c.source_id ELSE o.source_id END
   JOIN digital_quotation_documents quote ON quote.quote_id=c.quote_id
   LEFT JOIN digital_quotation_versions confirmed ON confirmed.quote_id=quote.quote_id AND confirmed.version=quote.confirmed_version
   ORDER BY c.updated_at DESC`,[isRootActor(actor)||active.has('owner_group')||active.has('production_management')||active.has('pmc'),actor.actorId,active.has('sample_designer'),active.has('order_merchandiser'),active.has('pattern_room_worker'),[...active].filter(r=>['sample_designer','ie_reviewer','embroidery_washing_merchandiser','pattern_room_worker'].includes(r))])).rows;
   const items=[],rushIdentities:RushIdentity[]=[];
   for(const row of rows){
    const resource:QuotationResource=row.production_order_id?{kind:'order',id:row.production_order_id}:{kind:'source',id:row.source_id!};
    if(!await acceptanceIncludesNative(this.database,resource.id,db))continue;
    try{await acceptanceBusinessContext()?.assertScope(resource);}catch(error){if(error instanceof ApplicationError&&error.statusCode===404)continue;throw error;}
    if(!quotationAuthority(actor,active,row.source_designer,row.primary_merchandiser_id,row.assignments??[]).allowed)continue;
    items.push({resource,designStyleNo:row.style_no,customerCode:row.customer_code,version:row.version??0,
     confirmedVersion:row.confirmed_snapshot_version,status:row.version!==null&&row.version===row.confirmed_version?'confirmed' as const:'draft' as const});
    if(row.rush_source_id)rushIdentities.push({sourceId:row.rush_source_id,orderId:resource.kind==='order'?resource.id:null});
   }
   // The original no-source directory path stays metadata-only. Read just the
   // rush marker for exact linked sources in the already authorized result.
   const rush=await readDevelopmentOrderRush(db,rushIdentities);
   const projected=items.map(item=>rush.has(`${item.resource.kind}:${item.resource.id}`)?{...item,orderRush:true as const}:item);
   await db.query('COMMIT');return {items:projected};
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
 }
 async participants(actor:TrustedActorContext,resource:QuotationResource){
  const c=await this.context(this.database,actor,resource);if(!c.structure)digitalForbidden();
  const users=(await this.database.query(`SELECT DISTINCT u.id,u.display_name AS name,a.role_code AS role FROM app_users u JOIN user_role_assignments a ON a.user_id=u.id AND a.revoked_at IS NULL
   JOIN business_roles r ON r.role_code=a.role_code AND r.enabled WHERE u.enabled AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)
   AND a.role_code=ANY($1::text[]) AND EXISTS(SELECT 1 FROM identity_mappings i WHERE i.user_id=u.id AND i.active AND i.employed)
   ORDER BY u.display_name,u.id`,[['pattern_room_worker','ie_reviewer','embroidery_washing_merchandiser']])).rows;
  // Respect Acceptance actor isolation as well as employment/role state.
  const result=[];for(const user of users)if(await new DigitalProductionAccessPolicy(this.database).activeRole(user.id,user.role))result.push(user);
  return {items:result};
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
   if(action==='workbench-pricing-draft'&&(c.designerId!==actor.actorId||!c.roles.has('sample_designer')))digitalForbidden();
   if(action==='refresh-basis'&&!c.structure)digitalForbidden();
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
 async save(actor:TrustedActorContext,resource:QuotationResource,input:z.infer<typeof SaveQuotationSchema>,key:string){
  input=SaveQuotationSchema.parse(input);
  return this.command(actor,resource,'save',key,input,async(db,c)=>{
   if(!c.structure)digitalForbidden();
   const current=await this.requireCurrentBasis(db,actor,c,input.expectedVersion,'报价版本已更新，请保留输入并读取最新版本');
   if(!current?.assembly&&input.document.rows.some(row=>row.productionScope))conflict("适用 PO 取自原设计资料，不能手填");
   if(current?.assembly){
    if(!isDeepStrictEqual(input.document,current.document))conflict('自动报价明细来自本单资料；材料单价取自开发资料，IE 与工艺由对应岗位报价');
    for(const a of input.assignments){
     const old=current.assignments.find(value=>value.rowId===a.rowId)!,ref=current.assembly.rows[a.rowId]!;
     if(ref.kind==='ie'&&(a.priceRole!=='ie_reviewer'||a.technicalAssigneeId!==null)||ref.kind==='material'&&(a.priceRole!=='sample_designer'||a.priceAssigneeId!==old.priceAssigneeId)||ref.kind==='craft'&&!(ref.stage==='bulk'&&ref.craftRef)&&!(ref.sourceRef.includes('内洗')||ref.sourceRef.includes('外洗'))&&!isDeepStrictEqual(a,old))conflict('工艺沿原实际派工；材料单价取自开发资料，IE加工价由IE填写');
     if(ref.kind==='craft'&&(a.priceRole!==old.priceRole||a.technicalAssigneeId!==null))conflict('请保留原工艺报价岗位');
     if(a.technicalAssigneeId&&!(isRootActor(actor)&&a.technicalAssigneeId===actor.actorId)&&!await new DigitalProductionAccessPolicy(db).lockActiveRole(a.technicalAssigneeId,'pattern_room_worker'))conflict('用量负责人岗位已失效');
     if(ref.kind!=='material'&&a.priceAssigneeId&&!(isRootActor(actor)&&a.priceAssigneeId===actor.actorId)&&!await new DigitalProductionAccessPolicy(db).lockActiveRole(a.priceAssigneeId,a.priceRole))conflict('报价负责人岗位已失效');
    }
    const document=structuredClone(current.document),prices={...current.price_sources},sources={...current.consumption_sources};
    for(const a of input.assignments){const old=current.assignments.find(value=>value.rowId===a.rowId)!,row=document.rows.find(value=>value.rowId===a.rowId)!;
     if(a.priceAssigneeId!==old.priceAssigneeId){row.unitPrice='';delete row.poPrices;delete prices[row.rowId];}
     if(a.technicalAssigneeId!==old.technicalAssigneeId){row.consumption='';delete sources[row.rowId];}
    }
    await db.query('UPDATE digital_quotation_documents SET version=version+1,document=$2,assignments=$3,price_sources=$4,consumption_sources=$5 WHERE quote_id=$1',[current.quote_id,JSON.stringify(document),JSON.stringify(input.assignments),JSON.stringify(prices),JSON.stringify(sources)]);
    const assembled=await assembleQuotation(db,c.sourceId!,actor.actorId,current.version+1);
    if(!isDeepStrictEqual(assembled?.assignments,input.assignments))conflict('人员已在原总委派中确定，请从原任务更改');
    return;
   }

   for(const original of current?.document.rows??[]){
    if(original.poPrices&&!isDeepStrictEqual(input.document.rows.find(row=>row.rowId===original.rowId),original))
     conflict('已批准分 PO 洗水价格只能从原报价岗位修改');
   }
   const sources:Record<string,QuotationConsumptionSource>={},priceSources:Record<string,PriceSource>={};
   for(const row of input.document.rows){
    if(row.poPrices&&!isDeepStrictEqual(row,current?.document.rows.find(old=>old.rowId===row.rowId)))
     conflict('分 PO 洗水价格须由原岗位报价并审批');
    const assignment=input.assignments.find(a=>a.rowId===row.rowId)!;
    if(row.section==='外发工序'&&assignment.priceRole==='sample_designer')conflict('外发工序价格须指定IE或工艺报价岗位');
    if(row.section!=='外发工序'&&(assignment.priceRole!=='sample_designer'||assignment.priceAssigneeId!==c.designerId))conflict('面辅料价格由本单设计填写');
    if(assignment.technicalAssigneeId&&!(isRootActor(actor)&&assignment.technicalAssigneeId===actor.actorId)&&!await new DigitalProductionAccessPolicy(db).lockActiveRole(assignment.technicalAssigneeId,'pattern_room_worker'))conflict('用量负责人须为有效技术纸样岗位');
    if(assignment.priceAssigneeId&&!(isRootActor(actor)&&assignment.priceAssigneeId===actor.actorId)&&!await new DigitalProductionAccessPolicy(db).lockActiveRole(assignment.priceAssigneeId,assignment.priceRole))conflict('报价负责人岗位无效或已停用');
    const old=current?.document.rows.find(r=>r.rowId===row.rowId),oldAssignment=current?.assignments.find(a=>a.rowId===row.rowId);
    const changedBasis=Boolean(old)&&(row.unit!==old!.unit||row.name!==old!.name||row.specification!==old!.specification||row.section!==old!.section||oldAssignment?.technicalAssigneeId!==assignment.technicalAssigneeId);
    if(changedBasis&&row.consumption!=='')conflict('物料、规格、单位或用量负责人改变后须清空原用量，由技术重新填写');
    if(!isRootActor(actor)&&(row.consumption!==''&&(!changedBasis&&row.consumption!==(old?.consumption??''))||row.section==='外发工序'&&row.unitPrice!==(old?.unitPrice??'')&&row.unitPrice!==''))digitalForbidden();
    if(row.unitPrice!==''&&row.unitPrice!==old?.unitPrice&&!quotationPriceValid(row.unitPrice))conflict('报价单价最多两位小数');
    if(row.section==='外发工序'&&oldAssignment?.priceAssigneeId!==assignment.priceAssigneeId&&row.unitPrice!=='')conflict('工艺报价改派后须清空原价，由新的报价负责人填写');
    if(changedBasis&&row.section==='外发工序'&&row.unitPrice!=='')conflict('工艺或计价单位变更后须由负责报价岗位重新填写价格');
    if(row.consumption!==''&&current?.consumption_sources[row.rowId])sources[row.rowId]=current.consumption_sources[row.rowId]!;
    if(row.unitPrice!=='')priceSources[row.rowId]=old?.unitPrice===row.unitPrice&&!changedBasis&&current?.price_sources[row.rowId]?current.price_sources[row.rowId]!:{actorId:actor.actorId,role:isRootActor(actor)?'root_superuser':'sample_designer',version:(current?.version??0)+1,recordedAt:businessNow().toISOString()};
   }
   // Removing a priced/consumption row is an explicit new draft, never an edit to the confirmed snapshot.
   const id=current?.quote_id??randomUUID(),version=(current?.version??0)+1;
   await db.query(`INSERT INTO digital_quotation_documents(quote_id,source_id,production_order_id,version,document,assignments,consumption_sources,price_sources,updated_by)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(quote_id) DO UPDATE SET version=EXCLUDED.version,document=EXCLUDED.document,assignments=EXCLUDED.assignments,consumption_sources=EXCLUDED.consumption_sources,price_sources=EXCLUDED.price_sources,updated_by=EXCLUDED.updated_by,updated_at=CURRENT_TIMESTAMP`,[id,c.sourceId,c.orderId,version,JSON.stringify(input.document),JSON.stringify(input.assignments),JSON.stringify(sources),JSON.stringify(priceSources),actor.actorId]);
  });
 }
 async fillRow(actor:TrustedActorContext,resource:QuotationResource,rowId:string,input:z.infer<typeof QuotationRowInputSchema>,key:string){
  input=QuotationRowInputSchema.parse(input);
  return this.command(actor,resource,`row:${rowId}`,key,input,async(db,c)=>{
   const stored=c.quote??digitalNotFound(),a=stored.assignments.find(a=>a.rowId===rowId)??digitalNotFound();
   const tech=a.technicalAssigneeId===actor.actorId&&c.roles.has('pattern_room_worker'),price=ownsAssignedPrice(stored,a,actor.actorId,c.roles);
   if((input.consumption!==undefined||input.artifactConsumption)&&!isRootActor(actor)&&!tech||input.unitPrice!==undefined&&!isRootActor(actor)&&!price)digitalForbidden();
   if(c.sourceDocument?.document?.materialUsageSource==='published_pattern'&&(input.consumption!==undefined||input.artifactConsumption))conflict('单件用量请在本轮纸样任务保存');
   if(input.pricingUnit!==undefined&&!c.structure)digitalForbidden();
   const q=await this.requireCurrentBasis(db,actor,c,input.expectedVersion,'报价版本已更新，请核对当前行后再提交')??digitalNotFound();
   const row=q.document.rows.find(r=>r.rowId===rowId)??digitalNotFound();
   if(row.poPrices)conflict('分 PO 洗水费按件核算，请沿原报价岗位修改');
   const component=q.assembly?.rows[rowId];
   if(input.unitPrice!==undefined&&(await releasedCraftRows(db,q)).some(value=>value.rowId===rowId))
    conflict('请在本项二次工艺报价入口送审，批准后再采用单价');
   if(input.unitPrice&& !quotationPriceValid(input.unitPrice))conflict('报价单价最多两位小数');
   if(input.unitPrice&& (component?.kind==='ie'||a.priceRole==='ie_reviewer')&&quotationExact(input.unitPrice)===0n)conflict('IE 加工报价必须大于 0');
   if(component&&component.kind!=='material'&&(input.consumption!==undefined||input.artifactConsumption))conflict('材料价格从原开发资料读取；IE与工艺均按每件单价计入，不重复填写用量');
   const version=q.version+1,sources={...q.consumption_sources},priceSources={...q.price_sources};
   const unit=input.pricingUnit??row.unit,unitChanged=unit!==row.unit;
   let assembly=q.assembly,priceBasis=component?.priceBasis;
   if(input.pricingUnit!==undefined){
    if(!c.structure)digitalForbidden();
    const material=c.sourceDocument?.document?.materials.find((m:DevelopmentMaterial)=>m.materialId===component?.sourceRef) as DevelopmentMaterial|undefined;
    if(!assembly||component?.kind!=='material'||c.sourceDocument?.status!=='published'||!material)conflict('请从原已发布开发单的自动材料报价补正计价单位');
    const materialPricingUnits={...assembly!.materialPricingUnits};
    if(unit===(material!.pricingUnit??''))delete materialPricingUnits[rowId];
    else if(unitChanged||!materialPricingUnits[rowId])materialPricingUnits[rowId]={unit,sourceUnit:material!.pricingUnit??'',materialBasis:quotationMaterialUnitBasis(material!),actorId:actor.actorId,version,recordedAt:businessNow().toISOString()};
    assembly={...assembly!,materialPricingUnits};
    // requireCurrentBasis verified this exact assembly. Resending its unit
    // must keep the identity the reader uses for a legacy price override.
    priceBasis=effectiveMaterialPriceBasis(material!,unit,{material:material!,unit:row.unit,priceBasis});
    // Only this command's explicitly authorized quantity may bind to the new
    // unit. A unit-only correction still invalidates the old quantity basis.
    if(unitChanged&&(input.consumption!==undefined||input.artifactConsumption))assembly.rows={...assembly.rows,[rowId]:{...component!,basis:quotationMaterialConsumptionBasis(material!,unit,technicalDocumentFingerprint({...c.sourceDocument!.document,craft:'无',washing:'免洗'}),a.technicalAssigneeId)}};
    if(unitChanged){
     delete sources[rowId];
     const original=priceSources[rowId];
     if(original&&original.documentPriceHash!==undefined&&original.documentPriceHash===component!.priceBasis)priceSources[rowId]={...original,documentPriceHash:priceBasis,unitCorrectionVersion:version};
     await db.query("INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state) VALUES($1,$2,$3,'quotation_material_unit_corrected','customer_quotation',$4,$5)",[randomUUID(),actor.requestId,actor.actorId,q.quote_id,JSON.stringify({sourceId:c.sourceId,materialId:material!.materialId,sourceVersion:c.sourceDocument!.version,quoteVersion:version,beforeUnit:row.unit,unit,consumptionInvalidated:true})]);
    }
   }
   let adoptedConsumption:string|undefined;
   if(input.artifactConsumption){
    if(!c.sourceId)conflict('本报价尚无开发技术来源，可继续按真实技术数据直接填写');
    const source=await developmentDocumentRow(db,c.sourceId!),artifact=source?await publishedTechnicalArtifact(db,c.sourceId!,source.round_number??1):null,ref=input.artifactConsumption;
    if(!source?.document||!artifact||artifact.artifact.artifactSetId!==ref.id||artifact.artifact.version!==ref.version||artifact.row.document_fingerprint!==technicalDocumentFingerprint(source.document))conflict('技术成果已变版，请重新读取后显式采用');
    const consumption=artifact!.artifact.body.consumptionRows.find(r=>r.materialId===ref.materialId);
    if(!consumption||!unit.trim()||consumption.unit!==unit.trim())conflict('该物料或单位与本报价行不符，请核对；不自动换算单位');
    if(component&&ref.materialId!==component.sourceRef)conflict('技术用量必须对应同一物料标识，不能按名称或相同单位替换');
    if(!['主料','辅料'].includes(row.section))conflict('物料用量成果仅用于对应材料行，工序用量仍按实际技术填写');
    adoptedConsumption=consumption!.consumption;sources[rowId]={kind:'technical_artifact',actorId:actor.actorId,version,recordedAt:businessNow().toISOString(),artifactRef:{id:ref.id,version:ref.version,materialId:ref.materialId}};
   }
   if(input.consumption!==undefined){if(!unit)conflict('请设计先填写物料单位');sources[rowId]={kind:'technical_manual',actorId:actor.actorId,version,recordedAt:businessNow().toISOString()};}
   if(input.unitPrice!==undefined)priceSources[rowId]={actorId:actor.actorId,role:isRootActor(actor)?'root_superuser':a.priceRole,version,recordedAt:businessNow().toISOString(),...(component?.kind==='material'&&priceBasis!==undefined?{documentPriceHash:priceBasis,...(unitChanged?{unitCorrectionVersion:version}:{})}:{} )};
   if(input.consumption===''&&!q.assembly)delete sources[rowId];if(input.unitPrice===''&&!q.assembly)delete priceSources[rowId];
   const document={...q.document,rows:q.document.rows.map(r=>r.rowId===rowId?{...r,unit,...(unitChanged?{consumption:''}:{}),...(adoptedConsumption!==undefined?{consumption:adoptedConsumption}:input.consumption!==undefined?{consumption:input.consumption}:{}),...(input.unitPrice!==undefined?{unitPrice:input.unitPrice}:{})}:r)};
   await db.query(`UPDATE digital_quotation_documents SET version=$2,document=$3,consumption_sources=$4,price_sources=$5,updated_by=$6${q.assembly?',assembly=$7':''},updated_at=CURRENT_TIMESTAMP WHERE quote_id=$1`,[q.quote_id,version,JSON.stringify(document),JSON.stringify(sources),JSON.stringify(priceSources),actor.actorId,...(q.assembly?[JSON.stringify(assembly)]:[])]);
   if(q.assembly&&c.sourceId)await assembleQuotation(db,c.sourceId,actor.actorId,version);
  });
 }
 async confirm(actor:TrustedActorContext,resource:QuotationResource,input:z.infer<typeof QuotationConfirmationSchema>,key:string){
  input=QuotationConfirmationSchema.parse(input);
  return this.command(actor,resource,'confirm',key,input,async(db,c)=>{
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
   if(requiresPricing&&(c.designerId!==actor.actorId||!c.roles.has('sample_designer')))digitalForbidden();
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
     if(c.designerId!==actor.actorId||!c.roles.has('sample_designer'))digitalForbidden();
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
   if(c.orderId)await ensureQuotationBudget(db,c.orderId,actor.actorId);
   if(c.orderId&&c.sourceId)await shareApprovedDesignVersions(db,actor,c.sourceId);
  });
 }
}
