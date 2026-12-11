import type {TodoResponse} from "@dx-rework/contracts";
import {createHash,randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {ApplicationError} from "../platform/errors.js";
import {isRootActor} from "../access/business-authority.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {firstDevelopmentActiveRole,lockFirstDevelopmentIdentity} from "./first-development-settings.js";
import {nativeFirstDevelopmentScope} from "./first-development-publication.js";
import {nativeCraftPreviousSamplePrice,nativeCraftPricingTarget,nativeCraftWorkPrice} from "./native-development-craft-price.js";
import {completeNativeDevelopmentCraft,confirmNativeDevelopmentCraft,receiveNativeDevelopmentCraft} from "./native-development-craft-handoff.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";
import {applicableNativeCraftBasis,nativeCraftRequirementFingerprint,originalNativeCraftQuoteTarget,type NativeCraftBasis} from "./native-development-craft-basis.js";
import type {QuotationAssembly,QuotationAssignment} from "@dx-rework/contracts/first-development-quotation";
import {createNativeBoardTask} from "./native-board-revision.js";

type Actor=TrustedActorContext;
type Phase="work"|"confirmation"|"receipt";
const phases:Record<Phase,string>={work:"pattern_room_worker",confirmation:"sample_designer",receipt:"development_clerk"};
const note=z.string().trim().max(2000).default("");
const input=z.object({stepId:z.uuid(),taskId:z.uuid(),note}).strict();
export const craftWorkInput=input.extend({attachmentIds:z.array(z.uuid()).min(1).max(30)});
export const craftConfirmInput=input.extend({sampleFactId:z.uuid()});
export const craftReceiveInput=craftConfirmInput.extend({handoverFactId:z.uuid()});
export const craftReworkInput=z.object({stepId:z.uuid(),sampleFactId:z.uuid(),priceChoice:z.enum(["keep","requote"]),
 problem:z.string().trim().min(1).max(2000)}).strict();
const version=z.number().int().nonnegative();
const amount=z.string().trim().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,6})?$/);
export const craftQuotationInput=z.object({expectedVersion:version,mode:z.enum(["in_house","outsourced"]),
 unitPrice:amount.or(z.literal("")),supplierId:z.uuid().nullable(),note:z.string().trim().max(1000),
 unit:z.literal("件"),applicableQuantity:amount.refine(value=>Number(value)>0).nullable(),attachmentIds:z.array(z.uuid()).max(30)
  .refine(ids=>new Set(ids).size===ids.length)}).strict().superRefine((value,ctx)=>{
 if(value.mode==="in_house"&&value.supplierId)ctx.addIssue({code:"custom",message:"请选择本次有效加工厂"});
});
export const craftDecisionInput=z.object({expectedVersion:version,decision:z.enum(["approved","returned"]),reason:z.string().trim().max(500).default("")}).strict().superRefine((value,ctx)=>{
 if(value.decision==="returned"&&!value.reason)ctx.addIssue({code:"custom",message:"请填写退回原因"});
});
export const craftPhotoInput=z.object({taskId:z.uuid(),stepId:z.uuid(),filename:z.string().trim().min(1).max(255),
 mimeType:z.enum(["image/jpeg","image/png","image/webp"]),sizeBytes:z.number().int().positive(),sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
const notFound=():never=>{throw new ApplicationError("NOT_FOUND","本道工艺不存在或不在本人权限内",404);};
const stale=(message:string):never=>{throw new ApplicationError("DEVELOPMENT_CRAFT_CONFLICT",message,409);};
type StepTask={
 source_id:string;step_id:string;phase:Phase;task_id:string;work_task_id:string;quote_row_id:string|null;quote_id:string|null;
 attempt_id:string;round_number:number;state:string;ended_at:Date|null;price_choice:"initial"|"keep"|"requote";
 restored_at:Date|null;original_decision_id:string|null;assignee_id:string|null;label:string;style_no:string;
 settled_receipt_id:string|null;designer_id:string;
 sample_id:string|null;handover_id:string|null;photos:string[];work_note:string|null;problem:string|null;
};
type Revision={
 revision:number;attempt_id:string|null;unit_price:string|null;submitted_to:string|null;decision:"approved"|"returned"|null;
 supplier_id:string|null;supplier_version:number|null;note:string;decision_reason:string|null;
 mode:"in_house"|"outsourced";applicable_quantity:string|null;attachment_ids:string[];
};
const stepSelect=`SELECT s.source_id,s.step_id,p.phase,t.task_id,w.work_task_id,s.quote_row_id,s.quote_id,w.attempt_id,s.round_number,
  t.state,w.ended_at,w.price_choice,w.restored_at,w.original_decision_id,w.settled_receipt_id,l.created_by AS designer_id,a.assignee_id,s.basis->>'label' AS label,l.design_style_no AS style_no,
  finished.fact_id AS sample_id,handed.fact_id AS handover_id,coalesce(finished.payload->'attachmentIds','[]') AS photos,
  finished.payload->>'note' AS work_note,w.problem
 FROM digital_development_craft_steps s JOIN digital_development_craft_attempts w USING(step_id)
 JOIN digital_development_craft_task_positions p USING(attempt_id)
 JOIN digital_production_task_access a ON a.task_id=p.task_id AND a.source_id=s.source_id AND a.production_order_id IS NULL
 JOIN digital_production_tasks t ON t.task_id=p.task_id AND t.route_instance_id=w.attempt_id AND t.route_version=s.round_number AND a.task_kind=t.node_key
 JOIN digital_production_sources l ON l.source_id=s.source_id
 JOIN digital_development_first_publications pub ON pub.source_id=s.source_id
 JOIN audit_events admitted ON admitted.id=pub.event_id AND admitted.entity_id=s.source_id::text
  AND admitted.action='digital_development_first_published' AND admitted.after_state->>'workflowScope'=$1
 LEFT JOIN digital_development_route_facts finished ON finished.task_id=w.work_task_id AND finished.source_id=s.source_id
  AND finished.route_version=s.round_number AND finished.kind='工艺完成'
 LEFT JOIN digital_development_route_facts handed ON handed.task_id=t.task_id AND handed.source_id=s.source_id
  AND handed.route_version=s.round_number AND handed.kind='工艺转交文员'`;

type WashQuote={
 source_id:string;step_id:string;quote_row_id:string;quote_id:string;round_number:number;document_version:number;
 style_no:string;designer_id:string;basis:NativeCraftBasis;assembly:QuotationAssembly;assignments:QuotationAssignment[];
 version:number;
};
const washPriceRole="embroidery_washing_merchandiser";
export const nativeWashAssignmentInput=z.object({expectedVersion:version,assigneeId:z.uuid()}).strict();

export class NativeDevelopmentCraftService{
 constructor(private readonly pool:Pool,private readonly now=()=>new Date()){}
 private async tx<T>(write:boolean,fn:(db:PoolClient,ledger:TaskLifecycleRepository)=>Promise<T>){
  const db=await this.pool.connect();
  try{
   await db.query(write?"BEGIN":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   const ledger=new TaskLifecycleRepository(db);
   if(write)await ledger.holdLifecycleLock();
   const value=await fn(db,ledger);
   await db.query("COMMIT");return value;
  }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
 }
 private async command<T>(db:PoolClient,ledger:TaskLifecycleRepository,actor:Actor,name:string,key:string,input:unknown,fn:()=>Promise<T>){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))throw new ApplicationError("VALIDATION_ERROR","缺少有效操作标识",400);
  const hash=createHash("sha256").update(JSON.stringify(input)).digest("hex"),previous=await ledger.readReceipt(actor.actorId,name,key);
  if(previous){if(previous.payload_hash!==hash)return stale("原操作标识不能用于不同内容");return previous.response as T;}
  const result=await fn();
  await ledger.appendReceipt(actor.actorId,name,key,hash,result);
  return result;
 }
 private async root(db:PoolClient,actor:Actor,lock:boolean){
  if(!isRootActor(actor))return false;
  if(lock)await lockFirstDevelopmentIdentity(db,actor.actorId);
  return (await db.query<{ok:boolean}>("SELECT access_is_root_actor($1) AS ok",[actor.actorId])).rows[0]?.ok===true;
 }
 private async task(db:PoolClient,actor:Actor,source:string,id:string,lock=false){
  if(!actor.authorizationCapabilities?.includes("todo:view"))return notFound();
  const t=(await db.query<StepTask>(stepSelect+` WHERE s.source_id=$2 AND t.task_id=$3 ${lock?"FOR UPDATE OF w,t,a":""}`,
   [nativeFirstDevelopmentScope,source,id])).rows[0];
  if(!t)return notFound();
  const role=phases[t.phase],root=await this.root(db,actor,lock);
  if(!root&&(t.assignee_id!==actor.actorId||!actor.actorRoles.includes(role)||!await firstDevelopmentActiveRole(db,actor.actorId,role,lock)))return notFound();
  return t;
 }
 private async stepReferences(db:PoolClient,t:StepTask){
  return (await db.query<{id:string}>(`SELECT binding.attachment_id AS id
    FROM digital_development_craft_steps step
    JOIN digital_development_route_facts p ON p.source_id=step.source_id AND p.route_version=step.round_number AND p.kind='定位图确认'
    JOIN digital_production_tasks position ON position.task_id=p.task_id AND position.state='completed' AND position.node_key='development_positioning'
    JOIN digital_production_task_access a ON a.task_id=p.task_id AND a.source_id=step.source_id
    JOIN digital_development_attachment_bindings binding ON binding.source_id=step.source_id
    JOIN attachments file ON file.attachment_id=binding.attachment_id AND file.entity_type='digital_development'
          AND file.entity_id=step.source_id::text AND file.status='ready'
    WHERE step.source_id=$1 AND step.step_id=$2 AND p.payload->'attachmentIds' ? binding.attachment_id::text
      AND (step.basis#>'{requirement,attachmentIds}' ? binding.attachment_id::text
       OR (p.payload->>'documentVersion'=step.document_version::text
        AND p.payload->'stepAttachments'->(step.step_id::text) ? binding.attachment_id::text
        AND EXISTS(SELECT 1 FROM digital_development_upload_purposes u WHERE u.attachment_id=binding.attachment_id
           AND u.source_id=step.source_id AND u.task_id=position.task_id AND u.purpose='定位图')))
    GROUP BY binding.attachment_id ORDER BY binding.attachment_id`,[t.source_id,t.step_id])).rows.map(row=>row.id);
 }
 async readReference(actor:Actor,source:string,taskId:string,attachmentId:string){
  return this.tx(false,async db=>{
   const task=await this.task(db,actor,source,taskId);
   if(!(await this.stepReferences(db,task)).includes(attachmentId))return notFound();
  });
 }
 async read(actor:Actor,source:string,id:string){
  return this.tx(false,async db=>{
   const t=await this.task(db,actor,source,id);
   const price=t.phase==="work"&&t.state==="ready"&&!t.ended_at?await nativeCraftWorkPrice(db,{sourceId:source,stepId:t.step_id,workTaskId:t.work_task_id}):null;
   const ownDesign=t.phase==="confirmation"&&t.designer_id===actor.actorId&&actor.actorRoles.includes("sample_designer");
   const latest=ownDesign&&t.settled_receipt_id&&(await db.query("SELECT 1 FROM digital_development_craft_attempts WHERE step_id=$1 AND previous_sample_id=$2",
    [t.step_id,t.sample_id])).rowCount===0;
   const restore=ownDesign&&t.sample_id?(await db.query<{attemptId:string;expectedVersion:number}>(`
    SELECT w.attempt_id AS "attemptId",coalesce((SELECT max(revision) FROM digital_development_craft_quote_revisions r WHERE r.step_id=w.step_id),0) AS "expectedVersion"
    FROM digital_development_craft_attempts w WHERE w.step_id=$1 AND w.previous_sample_id=$2 AND w.ended_at IS NULL
     AND w.price_choice='requote' AND w.restored_at IS NULL
     AND NOT EXISTS(SELECT 1 FROM digital_development_craft_quote_revisions q
      LEFT JOIN digital_development_craft_quote_decisions d USING(step_id,revision)
      WHERE q.step_id=w.step_id AND q.attempt_id=w.attempt_id AND q.submitted_to IS NOT NULL
       AND (d.decision IS NULL OR d.decision='approved'))`,[t.step_id,t.sample_id])).rows[0]??null:null;
   return {sourceId:source,taskId:id,stepId:t.step_id,canStartRework:Boolean(latest),restoreOriginal:restore,phase:t.phase,label:t.label,designStyleNo:t.style_no,round:t.round_number,state:t.state,
    canExecute:t.state==="ready"&&!t.ended_at&& (t.phase!=="work"||Boolean(price)),price:t.phase==="work"?price:null,
    quoteRowId:t.phase==="work"?t.quote_row_id:null,references:await this.stepReferences(db,t),
    sampleFactId:t.sample_id,handoverFactId:t.handover_id,photos:t.photos,note:t.work_note,problem:t.problem};
  });
 }
 uploadScope(actor:Actor,source:string,stepId:string,id:string){
  return {kind:"development-photo" as const,authorize:async(db:PoolClient,attachmentId?:string)=>{
    const t=await this.task(db,actor,source,id,true);
    if(t.phase!=="work"||t.step_id!==stepId||t.state!=="ready"||t.ended_at)return notFound();
    if(attachmentId&&!(await db.query(`SELECT 1 FROM digital_development_upload_purposes p JOIN attachments a USING(attachment_id)
     WHERE p.attachment_id=$1 AND p.source_id=$2 AND p.task_id=$3 AND p.purpose='工艺回样照片' AND a.uploaded_by=$4`,
    [attachmentId,source,id,actor.actorId])).rowCount)return notFound();
   },record:async(db:PoolClient,attachmentId:string)=>{
    await db.query("INSERT INTO digital_development_upload_purposes(attachment_id,source_id,task_id,purpose) VALUES($1,$2,$3,'工艺回样照片')",
     [attachmentId,source,id]);
   }};
 }
 async readPhoto(actor:Actor,source:string,id:string,sampleId:string,attachmentId:string){
  return this.tx(false,async db=>{
   const t=await this.task(db,actor,source,id);
   if(t.sample_id!==sampleId||!t.photos.includes(attachmentId)||
     !(await db.query("SELECT 1 FROM digital_development_attachment_bindings WHERE source_id=$1 AND attachment_id=$2",[source,attachmentId])).rowCount)return notFound();
  });
 }
 complete(actor:Actor,source:string,input:z.infer<typeof craftWorkInput>,key:string){
  return this.tx(true,db=>completeNativeDevelopmentCraft({db,actor,source,input,key,now:this.now().toISOString()}));
 }
 confirm(actor:Actor,source:string,input:z.infer<typeof craftConfirmInput>,key:string){
  return this.tx(true,db=>confirmNativeDevelopmentCraft({db,actor,source,input,key,now:this.now().toISOString()}));
 }
 receive(actor:Actor,source:string,input:z.infer<typeof craftReceiveInput>,key:string){
  return this.tx(true,db=>receiveNativeDevelopmentCraft({db,actor,source,input,key,now:this.now().toISOString()}));
 }

 /** Exact configured approver, with the original Root fallback, not any owner. */
 private async configuredOwner(db:PoolClient,lock:boolean){
  if(lock)await db.query("SELECT pg_advisory_xact_lock_shared(hashtext('dx_rework:owner_group_guard'))");
  const row=(await db.query<{user_id:string}>(`SELECT b.user_id FROM business_module_owner_bindings b
   JOIN identity_mappings i ON i.user_id=b.user_id AND i.provider='dingtalk' AND i.active AND i.employed
   JOIN access_security_policy p ON p.policy_key='primary' AND p.dingtalk_corp_id=i.corp_id
   WHERE b.member_key='wu_yunfeng' AND NOT access_is_root_actor(b.user_id) LIMIT 2`)).rows;
  if(row.length===1&&await firstDevelopmentActiveRole(db,row[0]!.user_id,"owner_group",lock)){
   if(!lock)return row[0]!.user_id;
   const bound=(await db.query<{user_id:string}>(`SELECT b.user_id FROM business_module_owner_bindings b
    JOIN identity_mappings i ON i.user_id=b.user_id AND i.provider='dingtalk' AND i.active AND i.employed
    JOIN access_security_policy p ON p.policy_key='primary' AND p.dingtalk_corp_id=i.corp_id
    WHERE b.member_key='wu_yunfeng' AND b.user_id=$1 FOR SHARE OF b,p`,[row[0]!.user_id])).rows;
   if(bound.length===1)return row[0]!.user_id;
  }
  return null;
 }
 private async submissionRecipient(db:PoolClient){
  return await this.configuredOwner(db,true)??(await db.query<{user_id:string}>(`SELECT r.user_id FROM owner_bootstrap_consumptions r
   JOIN app_users a ON a.id=r.user_id AND NOT a.manual_access_disabled WHERE r.singleton AND access_is_root_actor(r.user_id)`)).rows[0]?.user_id??null;
 }
 private async washQuote(db:PoolClient,source:string,row?:string,lock=false){
  const found=(await db.query<WashQuote>(`SELECT s.source_id,s.step_id,s.quote_row_id,s.quote_id,s.round_number,s.document_version,s.basis,
    q.assembly,q.assignments,q.version,src.design_style_no AS style_no,src.created_by AS designer_id
   FROM digital_development_craft_steps s JOIN digital_quotation_documents q ON q.quote_id=s.quote_id AND q.source_id=s.source_id
    AND q.production_order_id IS NULL JOIN digital_production_sources src ON src.source_id=s.source_id
   JOIN digital_development_documents content ON content.source_id=s.source_id AND content.status='published' AND content.version=s.document_version
   JOIN digital_development_first_publications p ON p.source_id=s.source_id JOIN audit_events e ON e.id=p.event_id
   WHERE s.source_id=$1 AND s.kind='external_wash' AND s.round_number=1 AND content.document->>'washing'='外洗'
    AND ($2::uuid IS NULL OR s.quote_row_id=$2)
    AND e.action='digital_development_first_published' AND e.entity_id=s.source_id::text AND e.after_state->>'workflowScope'=$3
   ${lock?"FOR UPDATE OF q":""}`,[source,row??null,nativeFirstDevelopmentScope])).rows;
  if(found.length!==1)return null;
  const t=found[0]!;
  const effective=await applicableNativeCraftBasis(db,source,1,t.document_version,"外洗");
  const quote=effective&&originalNativeCraftQuoteTarget(effective,t.step_id,t.assembly,t.assignments);
  if(!effective||!quote||quote.rowId!==t.quote_row_id||nativeCraftRequirementFingerprint(t.basis)!==nativeCraftRequirementFingerprint(effective))return null;
  return {...t,effective,author:quote.assignment.priceAssigneeId};
 }
 private async mayAssignWash(db:PoolClient,actor:Actor,t:WashQuote,lock:boolean){
  return actor.authorizationCapabilities?.includes("todo:view")&&
   (await this.root(db,actor,lock)||actor.actorId===t.designer_id&&actor.actorRoles.includes("sample_designer")&&
     await firstDevelopmentActiveRole(db,actor.actorId,"sample_designer",lock));
 }
 washAssignment(actor:Actor,source:string){
  return this.tx(false,async db=>{
   const t=await this.washQuote(db,source);
   if(!t||!await this.mayAssignWash(db,actor,t,false))return notFound();
   const rows=(await db.query<{id:string;name:string}>(`SELECT DISTINCT u.id,u.display_name AS name FROM app_users u
    JOIN user_role_assignments r ON r.user_id=u.id AND r.role_code=$1 AND r.revoked_at IS NULL
    WHERE u.enabled ORDER BY u.display_name,u.id LIMIT 101`,[washPriceRole])).rows;
   const people=[];
   for(const row of rows)if(await firstDevelopmentActiveRole(db,row.id,washPriceRole))people.push(row);
   const busy=Boolean((await db.query("SELECT 1 FROM digital_development_craft_quote_revisions WHERE step_id=$1",[t.step_id])).rowCount);
   return {sourceId:source,rowId:t.quote_row_id,version:t.version,people,assigneeId:t.author,canAssign:!busy};
  });
 }
 setWashAssignment(actor:Actor,source:string,input:z.infer<typeof nativeWashAssignmentInput>,key:string){
  return this.tx(true,async(db,ledger)=>{
   const t=await this.washQuote(db,source,undefined,true);
   if(!t||!await this.mayAssignWash(db,actor,t,true))return notFound();
   return this.command(db,ledger,actor,"development-wash-price-assign:"+source,key,input,async()=>{
    if(t.version!==input.expectedVersion)return stale("原报价版本已变化");
    if(!await firstDevelopmentActiveRole(db,input.assigneeId,washPriceRole,true))return stale("请选择有效绣花洗水跟单");
    if(t.author!==input.assigneeId){
     if((await db.query("SELECT 1 FROM digital_development_craft_quote_revisions WHERE step_id=$1",[t.step_id])).rowCount)
      return stale("外洗报价已有记录，本次集成不改派既有原报价");
     const next=t.assignments.map(a=>a.rowId===t.quote_row_id?{...a,priceAssigneeId:input.assigneeId}:a);
     await db.query("UPDATE digital_quotation_documents SET assignments=$2,version=version+1,updated_by=$3,updated_at=CURRENT_TIMESTAMP WHERE quote_id=$1",
       [t.quote_id,JSON.stringify(next),actor.actorId]);
    }
    return {rowId:t.quote_row_id,version:t.version+(t.author===input.assigneeId?0:1),assigneeId:input.assigneeId};
   });
  });
 }

 private async quotationScope(db:PoolClient,actor:Actor,source:string,row:string,lock:boolean,attemptId?:string){
  if(!actor.authorizationCapabilities?.includes("todo:view"))return notFound();
  const normal=(await db.query<StepTask>(stepSelect+` WHERE s.source_id=$2 AND s.quote_row_id=$3 AND p.phase='work'
   AND ($4::uuid IS NULL OR w.attempt_id=$4)
   ORDER BY (w.ended_at IS NULL) DESC,w.attempt_no DESC LIMIT 1 ${lock?"FOR UPDATE OF w,t,a":""}`,
  [nativeFirstDevelopmentScope,source,row,attemptId??null])).rows[0];
  const wash=!normal&&!attemptId?await this.washQuote(db,source,row,lock):null;
  if(!normal&&!wash)return notFound();
  const result=normal??{step_id:wash!.step_id,attempt_id:null,work_task_id:null,price_choice:"initial",ended_at:null,restored_at:null,
    label:"外洗",style_no:wash!.style_no,round_number:wash!.round_number,task_id:null,assignee_id:wash!.author};
  const resolved=normal?await nativeCraftPricingTarget(db,{sourceId:source,stepId:normal.step_id,workTaskId:normal.work_task_id},lock):
    wash?.author?{quote_id:wash.quote_id,quote_row_id:wash.quote_row_id,authorId:wash.author,basis:wash.effective,
      fingerprint:nativeCraftRequirementFingerprint(wash.effective),applied_price:null}:null;
  if(!resolved||resolved.quote_row_id!==row)return notFound();
  const authorRole=wash?washPriceRole:"pattern_room_worker";
  const maker=resolved.authorId===actor.actorId&&result.assignee_id===actor.actorId&&actor.actorRoles.includes(authorRole)
   &&await firstDevelopmentActiveRole(db,actor.actorId,authorRole,lock);
  const root=await this.root(db,actor,lock);
  const approver=!root&&actor.actorRoles.includes("owner_group")&&await this.configuredOwner(db,lock)===actor.actorId;
  if(!maker&&!root&&!approver)return notFound();
  const revisions=(await db.query<Revision>(`SELECT r.revision,r.attempt_id,r.unit_price::text,r.submitted_to,r.supplier_id,r.supplier_version,
   r.note,r.mode,r.applicable_quantity::text,r.attachment_ids,d.decision,d.reason AS decision_reason
   FROM digital_development_craft_quote_revisions r LEFT JOIN digital_development_craft_quote_decisions d USING(step_id,revision)
   WHERE r.step_id=$1 ORDER BY r.revision DESC`,[result.step_id])).rows;
  const head=revisions[0],current=revisions.find(r=>r.attempt_id===result.attempt_id);
  const fallback=Boolean(approver&&current?.submitted_to&&(await db.query<{ok:boolean}>("SELECT access_is_root_actor($1) AS ok",[current.submitted_to])).rows[0]?.ok);
  const allowed=Boolean(current?.submitted_to&&(root||approver&&(current.submitted_to===actor.actorId||fallback)));
  const editable=!result.ended_at&&(result.price_choice==="initial"||result.price_choice==="requote"&&!result.restored_at);
  if(!maker&&!root&&!allowed&&!revisions.some(r=>r.submitted_to===actor.actorId))return notFound();
  return {result,resolved,maker,root,approver,head,current,history:revisions,editable,allowed,authorRole};
 }
 async washPriceTodos(actor:Actor,id?:string):Promise<TodoResponse[]>{
  if(!actor.actorRoles.includes(washPriceRole)||!actor.authorizationCapabilities?.includes("todo:view"))return [];
  return this.tx(false,async db=>{
   if(!await firstDevelopmentActiveRole(db,actor.actorId,washPriceRole))return [];
   const {rows}=await db.query<{row_id:string;source_id:string;style:string;published_at:Date}>(`SELECT s.quote_row_id row_id,s.source_id,
     src.design_style_no style,d.published_at FROM digital_development_craft_steps s
     JOIN digital_quotation_documents q ON q.quote_id=s.quote_id AND q.source_id=s.source_id AND q.production_order_id IS NULL
     JOIN digital_production_sources src ON src.source_id=s.source_id
     JOIN digital_development_documents d ON d.source_id=s.source_id AND d.status='published' AND d.version=s.document_version
     WHERE s.kind='external_wash' AND s.round_number=1 AND d.document->>'washing'='外洗'
       AND ($2::uuid IS NULL OR s.quote_row_id=$2)
       AND EXISTS(SELECT 1 FROM jsonb_array_elements(q.assignments) a WHERE a->>'rowId'=s.quote_row_id::text
         AND a->>'priceAssigneeId'=$1::uuid::text AND a->>'priceRole'='embroidery_washing_merchandiser')`,
   [actor.actorId,id??null]);
   const result:TodoResponse[]=[];
   for(const row of rows){
    try{const q=await this.quotationScope(db,actor,row.source_id,row.row_id,false);
     if(!q.maker||!q.editable||q.current?.submitted_to&&q.current.decision!=="returned")continue;
    }catch(e){if(e instanceof ApplicationError&&e.statusCode===404)continue;throw e;}
    const at=row.published_at.toISOString();
    result.push({todoId:row.row_id,taskTitle:"编制外洗报价",todoType:"business_action",category:"digital_task",sourceEventId:row.row_id,
      sourceAction:"digital_task",entityType:"digital_task",entityId:row.source_id,recipientUserId:actor.actorId,
      requiredRole:washPriceRole,requiredCapability:"todo:view",
      route:{routeName:"digital_development_craft_quote",entityId:row.source_id,todoId:row.row_id,craftRowId:row.row_id,developmentRound:1},
      policyKey:null,dueAt:null,reminderCount:0,status:"pending",blockedReason:null,
      orderContext:{reworkNo:null,orderNo:null,styleNo:row.style,supplierName:null,status:"待报价",updatedAt:at},
      unread:true,version:1,createdAt:at,updatedAt:at});
   }
   return result;
  });
 }
 async approvalTodos(actor:Actor,id?:string):Promise<TodoResponse[]>{
  if(!actor.authorizationCapabilities?.includes("todo:view"))return [];
  return this.tx(false,async db=>{
   // My Tasks supplies business roles without the Root marker. Verify the
   // effective identity against the same authoritative DB before projecting.
   const root=(await db.query<{ok:boolean}>("SELECT access_is_root_actor($1) AS ok",[actor.actorId])).rows[0]?.ok===true;
   const projected:Actor=root&&!isRootActor(actor)?{...actor,actorRoles:[...actor.actorRoles,"root_superuser"]}:actor;
   const owner=!root&&actor.actorRoles.includes("owner_group")&&await this.configuredOwner(db,false)===actor.actorId;
   if(!root&&!owner)return [];
   const {rows}=await db.query<{revision_id:string;source_id:string;quote_row_id:string;attempt_id:string|null;revision:number;
    style_no:string;label:string;round_number:number;recorded_at:Date}>(`SELECT q.revision_id,s.source_id,s.quote_row_id,q.attempt_id,
      q.revision,src.design_style_no AS style_no,s.basis->>'label' AS label,s.round_number,q.recorded_at
    FROM digital_development_craft_quote_revisions q
    LEFT JOIN digital_development_craft_attempts w ON w.step_id=q.step_id AND w.attempt_id=q.attempt_id AND w.ended_at IS NULL AND w.restored_at IS NULL
    JOIN digital_development_craft_steps s ON s.step_id=q.step_id
    JOIN digital_production_sources src ON src.source_id=s.source_id
    JOIN digital_development_first_publications p ON p.source_id=s.source_id
    JOIN audit_events a ON a.id=p.event_id AND a.entity_id=s.source_id::text AND a.action='digital_development_first_published'
      AND a.after_state->>'workflowScope'=$3
    LEFT JOIN digital_development_craft_quote_decisions d ON d.step_id=q.step_id AND d.revision=q.revision
    WHERE q.submitted_to IS NOT NULL AND ($1 OR q.submitted_to=$2 OR access_is_root_actor(q.submitted_to))
     AND (w.attempt_id IS NOT NULL OR q.attempt_id IS NULL AND s.kind='external_wash')
     AND d.decision_id IS NULL AND ($4::uuid IS NULL OR q.revision_id=$4)
     AND NOT EXISTS(SELECT 1 FROM digital_development_craft_quote_revisions newer WHERE newer.step_id=q.step_id AND newer.revision>q.revision)
    ORDER BY q.recorded_at,q.revision_id`,[root,actor.actorId,nativeFirstDevelopmentScope,id??null]);
   const result:TodoResponse[]=[];
   for(const row of rows){
    try{
     const q=await this.quotationScope(db,projected,row.source_id,row.quote_row_id,false,row.attempt_id??undefined);
     if(!q.allowed||!q.editable||q.current?.revision!==row.revision)continue;
    }catch(error){if(error instanceof ApplicationError&&error.statusCode===404)continue;throw error;}
    const at=row.recorded_at.toISOString();
    result.push({todoId:row.revision_id,taskTitle:"审批工艺报价 · "+row.label,todoType:"business_action",category:"digital_task",
     sourceEventId:row.revision_id,sourceAction:"digital_task",entityType:"digital_task",entityId:row.source_id,
     recipientUserId:actor.actorId,requiredRole:null,requiredCapability:"todo:view",
     route:{routeName:"digital_development_craft_quote",entityId:row.source_id,todoId:row.revision_id,craftRowId:row.quote_row_id,
      ...(row.attempt_id?{craftAttemptId:row.attempt_id}:{}),developmentRound:row.round_number},
     policyKey:null,dueAt:null,reminderCount:0,status:"pending",blockedReason:null,
     orderContext:{reworkNo:null,orderNo:null,styleNo:row.style_no,supplierName:null,status:"待审批",updatedAt:at},
     unread:true,version:row.revision,createdAt:at,updatedAt:at});
   }
   return result;
  });
 }
 async quotation(actor:Actor,source:string,row:string,attempt?:string){
  return this.tx(false,async db=>{
   const q=await this.quotationScope(db,actor,source,row,false,attempt);
   const prices=q.maker||q.root?q.history:q.history.filter(revision=>revision.submitted_to!==null);
   const suppliers=q.maker&&q.editable?(await db.query(`SELECT supplier_id AS id,supplier_name AS name,version
    FROM current_supplier_catalog WHERE supplier_type='factory' AND active ORDER BY supplier_name,supplier_id LIMIT 101`)).rows:[];
   return {label:q.result.label,designStyleNo:q.result.style_no,stepId:q.result.step_id,taskId:q.result.task_id,attemptId:q.result.attempt_id,
    round:q.result.round_number,version:q.head?.revision??0,current:q.current??null,history:prices,suppliers,
    attachmentIds:q.resolved.basis.requirement?.attachmentIds??[],retainedPrice:q.result.price_choice==="keep"||Boolean(q.result.restored_at)?q.resolved.applied_price:null,
    canEdit:q.maker&&q.editable&&(!q.current?.submitted_to||q.current.decision==="returned"),
    canDecide:q.allowed&&q.editable&&!q.current?.decision};
  });
 }
 async quote(actor:Actor,source:string,row:string,mode:"draft"|"submit",input:z.infer<typeof craftQuotationInput>,key:string){
  return this.tx(true,async(db,ledger)=>{
   const q=await this.quotationScope(db,actor,source,row,true);
   if(!q.maker)return notFound();
   return this.command(db,ledger,actor,`development-craft-quote:${source}:${row}:${mode}`,key,input,async()=>{
    if(!q.editable||(q.head?.revision??0)!==input.expectedVersion||q.current?.submitted_to&&q.current.decision!=="returned")
     return stale("本道报价版本或审批状态已变，请重新读取");
    const owner=mode==="submit"?await this.submissionRecipient(db):null;
    if(mode==="submit"&&(!owner||input.unitPrice===""||input.mode==="outsourced"&&!input.supplierId))return stale("请填写本次工艺价并确认审批人");
    const allowedFiles=q.resolved.basis.requirement?.attachmentIds??[];
    if(input.attachmentIds.some(id=>!allowedFiles.includes(id)))return notFound();
    const supplier=input.supplierId?(await db.query<{version:number}>(`SELECT version FROM current_supplier_catalog
      WHERE supplier_type='factory' AND active AND supplier_id=$1`,[input.supplierId])).rows[0]:undefined;
    if(input.supplierId&&!supplier)return stale("加工厂当前不可用，请重新选择");
    const v=input.expectedVersion+1;
    await db.query(`INSERT INTO digital_development_craft_quote_revisions
     (step_id,attempt_id,revision,basis_hash,quoted_by,submitted_to,unit_price,supplier_id,supplier_version,recorded_at,note,mode,applicable_quantity,attachment_ids)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,[q.result.step_id,q.result.attempt_id,v,q.resolved.fingerprint,actor.actorId,
     owner,input.unitPrice||null,input.supplierId,supplier?.version??null,this.now().toISOString(),input.note,input.mode,input.applicableQuantity,input.attachmentIds]);
    return {rowId:row,attemptId:q.result.attempt_id,version:v};
   });
  });
 }
 async decide(actor:Actor,source:string,row:string,input:z.infer<typeof craftDecisionInput>,key:string){
  return this.tx(true,async(db,ledger)=>{
   const q=await this.quotationScope(db,actor,source,row,true);
   if(!q.root&&!q.approver)return notFound();
   return this.command(db,ledger,actor,`development-craft-quote:${source}:${row}:decision`,key,input,async()=>{
    if(!q.allowed||!q.editable||!q.current||q.current.decision||q.current.revision!==input.expectedVersion||
      q.head?.revision!==q.current.revision||q.current.unit_price===null)return stale("本道报价已变或已处理，请重新核对");
    if(!await firstDevelopmentActiveRole(db,q.resolved.authorId,q.authorRole,true))return stale("原报价岗位已失效");
    if(q.current.supplier_id&&input.decision==="approved"){
     await db.query("SELECT 1 FROM supplier_catalog_items WHERE supplier_id=$1 FOR SHARE",[q.current.supplier_id]);
     const vendor=(await db.query<{version:number}>("SELECT version FROM current_supplier_catalog WHERE supplier_id=$1 AND supplier_type='factory' AND active",
      [q.current.supplier_id])).rows[0];
     if(vendor?.version!==q.current.supplier_version)return stale("加工厂资料已变化，请由原报价岗位重新送审");
    }
    const id=randomUUID(),now=this.now().toISOString();
    await db.query(`INSERT INTO digital_development_craft_quote_decisions(decision_id,step_id,revision,decision,decided_by,decision_authority,decided_at,reason)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[id,q.result.step_id,input.expectedVersion,input.decision,actor.actorId,q.root?"root_superuser":"wu_yunfeng",now,input.reason]);
    if(input.decision==="approved"){
     const saved=await db.query(`UPDATE digital_quotation_documents SET version=version+1,
      document=jsonb_set(document,'{rows}',(SELECT jsonb_agg(CASE WHEN e->>'rowId'=$2::text
       THEN e||jsonb_build_object('unitPrice',$3::text) ELSE e END ORDER BY ordinal)
       FROM jsonb_array_elements(document->'rows') WITH ORDINALITY x(e,ordinal))),
      price_sources=jsonb_set(price_sources,ARRAY[$2::text],jsonb_build_object('actorId',$4::uuid,'role',$9::text,
       'version',version+1,'recordedAt',$6::text,'secondaryCraftDecisionId',$5::uuid)),
      updated_by=$7,updated_at=$6::timestamptz WHERE quote_id=$1 AND source_id=$8 AND production_order_id IS NULL`,
     [q.resolved.quote_id,row,q.current.unit_price,q.resolved.authorId,id,now,actor.actorId,source,q.authorRole]);
     if(saved.rowCount!==1)return stale("原开发报价已变化");
    }
    return {rowId:row,attemptId:q.result.attempt_id,version:input.expectedVersion,decisionId:id};
   });
  });
 }
 async restore(actor:Actor,source:string,attempt:string,expectedVersion:number,key:string){
  return this.tx(true,async(db,ledger)=>{
   const row=(await db.query<{attempt_id:string;step_id:string;work_task_id:string;ended_at:Date|null;restored_at:Date|null;price_choice:string;
      original_decision_id:string|null;created_by:string}>(`SELECT w.*,src.created_by
    FROM digital_development_craft_attempts w JOIN digital_development_craft_steps s USING(step_id)
    JOIN digital_production_sources src ON src.source_id=s.source_id JOIN digital_development_first_publications p ON p.source_id=src.source_id
    JOIN audit_events e ON e.id=p.event_id AND e.entity_id=s.source_id::text AND e.action='digital_development_first_published'
      AND e.after_state->>'workflowScope'=$3
    WHERE w.attempt_id=$1 AND s.source_id=$2 FOR UPDATE OF w`,[attempt,source,nativeFirstDevelopmentScope])).rows[0];
   if(!row||!actor.authorizationCapabilities?.includes("todo:view")||!await this.root(db,actor,true)&&
     (actor.actorId!==row.created_by||!actor.actorRoles.includes("sample_designer")||!await firstDevelopmentActiveRole(db,actor.actorId,"sample_designer",true)))
    return notFound();
   return this.command(db,ledger,actor,`development-craft-rework:${source}:${attempt}:restore`,key,{expectedVersion},async()=>{
    const latest=(await db.query<{revision:number}>(`SELECT revision FROM digital_development_craft_quote_revisions
     WHERE step_id=$1 ORDER BY revision DESC LIMIT 1`,[row.step_id])).rows[0]?.revision??0;
    if(row.ended_at||row.restored_at||row.price_choice!=="requote"||!row.original_decision_id||latest!==expectedVersion||
      (await db.query(`SELECT 1 FROM digital_development_craft_quote_revisions r
       LEFT JOIN digital_development_craft_quote_decisions d USING(step_id,revision)
       WHERE r.step_id=$1 AND r.attempt_id=$2 AND r.submitted_to IS NOT NULL AND (d.decision IS NULL OR d.decision='approved')`,[row.step_id,attempt])).rowCount)
      return stale("本道当前不是可恢复原批准的报价状态");
    await db.query("UPDATE digital_development_craft_attempts SET restored_at=$2 WHERE attempt_id=$1",[attempt,this.now().toISOString()]);
    const effective=await nativeCraftWorkPrice(db,{sourceId:source,stepId:row.step_id,workTaskId:row.work_task_id},true);
    if(effective?.decisionId!==row.original_decision_id)return stale("本道原批准不再适用，请重新核对");
    return {attemptId:attempt,stepId:row.step_id,taskId:row.work_task_id,decisionId:effective.decisionId};
   });
  });
 }

 async start(actor:Actor,source:string,input:z.infer<typeof craftReworkInput>,key:string){
  return this.tx(true,async(db,ledger)=>{
   // The original design authority may start a new attempt from an actually
   // received sample. A not-yet-received sample uses the original return route.
   const sourceOwner=(await db.query<{created_by:string}>(`SELECT s.created_by FROM digital_production_sources s
    JOIN digital_development_first_publications p USING(source_id) JOIN audit_events a ON a.id=p.event_id
    WHERE s.source_id=$1 AND a.action='digital_development_first_published' AND a.entity_id=s.source_id::text
      AND a.after_state->>'workflowScope'=$2 FOR UPDATE OF s`,[source,nativeFirstDevelopmentScope])).rows[0]?.created_by;
   if(!sourceOwner||!actor.authorizationCapabilities?.includes("todo:view")||!await this.root(db,actor,true)&&
     (sourceOwner!==actor.actorId||!actor.actorRoles.includes("sample_designer")||!await firstDevelopmentActiveRole(db,actor.actorId,"sample_designer",true)))return notFound();
   return this.command(db,ledger,actor,`development-craft-rework:${source}`,key,input,async()=>{
    const old=(await db.query<{work_task_id:string;round_number:number;attempt_no:number;assignee_id:string|null;node_key:string;
      settled_receipt_id:string|null;sample_id:string;receipt_task_id:string}>(`SELECT w.work_task_id,w.attempt_no,w.settled_receipt_id,
       s.round_number,a.assignee_id,t.node_key,f.fact_id AS sample_id,received.task_id AS receipt_task_id
      FROM digital_development_craft_attempts w JOIN digital_development_craft_steps s USING(step_id)
      JOIN digital_production_tasks t ON t.task_id=w.work_task_id AND t.state='completed'
      JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=s.source_id
      JOIN digital_development_route_facts f ON f.task_id=t.task_id AND f.source_id=s.source_id AND f.kind='工艺完成'
      JOIN digital_development_route_facts received ON received.fact_id=w.settled_receipt_id AND received.source_id=s.source_id
         AND received.kind='工艺文员实收' AND received.payload->>'sampleFactId'=f.fact_id::text
      WHERE s.source_id=$1 AND s.step_id=$2
       AND NOT EXISTS(SELECT 1 FROM digital_development_craft_attempts newer WHERE newer.step_id=s.step_id AND newer.attempt_no>w.attempt_no)
      FOR UPDATE OF w`,[source,input.stepId])).rows[0];
    if(!old||old.sample_id!==input.sampleFactId)return stale("本道最新回样尚未实收或已变化，请从原办理读取");
    const original=await nativeCraftPreviousSamplePrice(db,{sourceId:source,stepId:input.stepId,workTaskId:old.work_task_id},input.sampleFactId,true);
    if(!original)return stale("本道没有仍适用的原批准，须在原报价入口核对");
    const who=old.assignee_id&&await firstDevelopmentActiveRole(db,old.assignee_id,phases.work,true)?old.assignee_id:null;
    const attempt=randomUUID(),now=this.now().toISOString();
    const task=await createNativeBoardTask(db,ledger,actor,source,attempt,old.round_number,old.node_key,phases.work,who,old.receipt_task_id,now);
    await db.query(`INSERT INTO digital_development_craft_attempts(attempt_id,step_id,attempt_no,work_task_id,previous_sample_id,
      price_choice,original_decision_id,problem) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[attempt,input.stepId,old.attempt_no+1,task,input.sampleFactId,input.priceChoice,original.decisionId,input.problem]);
    await db.query("INSERT INTO digital_development_craft_task_positions(task_id,attempt_id,phase) VALUES($1,$2,'work')",[task,attempt]);
    if(await ledger.conditionsReady(task,false)){
     await ledger.markReady(task,now,"现场登记",null);
     await ledger.appendEvent({actorId:actor.actorId,taskId:task,resource:{kind:"source",id:source},kind:"ready",occurredAt:now,
      quality:"现场登记",payload:{predecessor:old.receipt_task_id},corrects:null});
    }
    return {stepId:input.stepId,attemptId:attempt,taskId:task,priceChoice:input.priceChoice};
   });
  });
 }
}
