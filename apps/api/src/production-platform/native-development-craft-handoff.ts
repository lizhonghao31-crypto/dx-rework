import {createHash,randomUUID} from "node:crypto";
import type {PoolClient} from "pg";
import type {TrustedActorContext} from "../tools/repositories.js";
import {ApplicationError} from "../platform/errors.js";
import {isRootActor} from "../access/business-authority.js";
import {firstDevelopmentActiveRole,lockFirstDevelopmentIdentity} from "./first-development-settings.js";
import {applicableNativeCraftBasis,nativeCraftRequirementFingerprint,type NativeCraftBasis} from "./native-development-craft-basis.js";
import {continueInitialCraftAfterReceipt} from "./native-initial-craft-flow.js";
import {nativeCraftWorkPrice} from "./native-development-craft-price.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";
import {createNativeBoardTask} from "./native-board-revision.js";
import {nativeFirstDevelopmentScope} from "./first-development-publication.js";

const kinds={work:["development_printing","development_embroidery"],confirmation:["development_craft_confirmation"],receipt:["development_craft_clerk_receipt"]} as const;
const roles={work:"pattern_room_worker",confirmation:"sample_designer",receipt:"development_clerk"} as const;
type Stage=keyof typeof kinds;
type Work={attempt_no:number;attempt_id:string;step_id:string;work_task_id:string;previous_sample_id:string|null;ended_at:Date|null;
 state:string;entered_at:Date|null;round_number:number;document_version:number;step_key:string;basis:NativeCraftBasis;created_by:string};
type Input={taskId:string;stepId:string;note:string};
type TxInput<T>=Readonly<{db:PoolClient;actor:TrustedActorContext;source:string;key:string;input:T;now:string}>;
const missing=():never=>{throw new ApplicationError("NOT_FOUND","本次本道工艺任务不在本人办理范围",404);};
const conflict=(message:string):never=>{throw new ApplicationError("DEVELOPMENT_CRAFT_HANDOFF_CONFLICT",message,409);};

async function scope(db:PoolClient,actor:TrustedActorContext,source:string,input:Input,stage:Stage){
 const role=roles[stage];
 if(!actor.authorizationCapabilities?.includes("todo:view"))return missing();
 const root=isRootActor(actor);
 if(root){
  await lockFirstDevelopmentIdentity(db,actor.actorId);
  if((await db.query<{allowed:boolean}>("SELECT access_is_root_actor($1) AS allowed",[actor.actorId])).rows[0]?.allowed!==true)return missing();
 }else if(!actor.actorRoles.includes(role)||!await firstDevelopmentActiveRole(db,actor.actorId,role,true))return missing();
 const scoped=(await db.query<Work>(`SELECT w.*,t.state,t.entered_at,s.round_number,s.document_version,s.step_key,s.basis,owner.created_by
  FROM digital_development_craft_task_positions position JOIN digital_development_craft_attempts w USING(attempt_id)
  JOIN digital_development_craft_steps s USING(step_id)
  JOIN digital_production_sources owner ON owner.source_id=s.source_id
  JOIN digital_development_first_publications first ON first.source_id=s.source_id
  JOIN audit_events admitted ON admitted.id=first.event_id AND admitted.action='digital_development_first_published'
    AND admitted.entity_id=s.source_id::text AND admitted.after_state->>'workflowScope'=$7
  JOIN digital_production_tasks t ON t.task_id=position.task_id AND t.route_instance_id=w.attempt_id AND t.route_version=s.round_number
  JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=s.source_id AND a.production_order_id IS NULL
    AND a.required_role=$5 AND a.task_kind=t.node_key AND ($8 OR a.assignee_id=$6)
  WHERE s.source_id=$1 AND s.step_id=$2 AND t.task_id=$3 AND position.phase=$4 AND t.node_key=ANY($9::text[])
  FOR UPDATE OF a,t,w`,[source,input.stepId,input.taskId,stage,role,actor.actorId,nativeFirstDevelopmentScope,root,kinds[stage]])).rows;
 if(scoped.length!==1)return missing();
 return scoped[0]!;
}

async function run<T extends Input,R>(tx:TxInput<T>,stage:Stage,apply:(work:Work,ledger:TaskLifecycleRepository)=>Promise<R>):Promise<R>{
 const {db,actor,source,input,key}=tx;
 if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))throw new ApplicationError("VALIDATION_ERROR","缺少有效操作标识",400);
 const ledger=new TaskLifecycleRepository(db);
 await ledger.holdLifecycleLock();
 const work=await scope(db,actor,source,input,stage);
 const command=`development-craft:${source}:${stage}`,hash=createHash("sha256").update(JSON.stringify(input)).digest("hex");
 const seen=await ledger.readReceipt(actor.actorId,command,key);
 if(seen){if(seen.payload_hash!==hash)return conflict("原操作标识不能用于不同内容");return seen.response as R;}
 if(work.state!=="ready"||work.ended_at)return conflict("本道本次任务已经处理或尚未就绪");
 if(work.entered_at&&new Date(tx.now)<work.entered_at)return conflict("本道实际办理时间不能早于原任务开始");
 if(stage==="work"){
  const current=await applicableNativeCraftBasis(db,source,work.round_number,work.document_version,work.step_key);
  if(!current||nativeCraftRequirementFingerprint(current)!==nativeCraftRequirementFingerprint(work.basis))
   return conflict("本道制作要求已变化，请重新读取原办理依据");
 }
 const result=await apply(work,ledger);
 await ledger.appendReceipt(actor.actorId,command,key,hash,result);
 return result;
}

async function fact(db:PoolClient,actor:TrustedActorContext,source:string,taskId:string,work:Work,kind:string,payload:Record<string,unknown>){
 const id=randomUUID();
 await db.query(`INSERT INTO digital_development_route_facts(fact_id,source_id,task_id,route_version,kind,payload,actor_id)
  VALUES($1,$2,$3,$4,$5,$6,$7)`,[id,source,taskId,work.round_number,kind,
   {...payload,stepId:work.step_id,reworkId:work.attempt_id},actor.actorId]);
 return id;
}

async function complete(ledger:TaskLifecycleRepository,actor:TrustedActorContext,source:string,taskId:string,note:string,now:string){
 if(!await ledger.setCondition(taskId,"business_recorded",true,now)||!await ledger.conditionsReady(taskId,true))
  return conflict("原工艺任务办理条件未齐");
 await ledger.markCompleted(taskId,now,"现场登记");
 await ledger.appendEvent({actorId:actor.actorId,taskId,resource:{kind:"source",id:source},kind:"completed",occurredAt:now,quality:"现场登记",
  payload:{note},corrects:null});
}
async function next(db:PoolClient,ledger:TaskLifecycleRepository,actor:TrustedActorContext,source:string,taskId:string,work:Work,
 stage:"confirmation"|"receipt",recipient:string|null,now:string){
 const who=recipient&&await firstDevelopmentActiveRole(db,recipient,roles[stage],true)?recipient:null;
 const id=await createNativeBoardTask(db,ledger,actor,source,work.attempt_id,work.round_number,kinds[stage][0],roles[stage],who,taskId,now);
 await db.query("INSERT INTO digital_development_craft_task_positions(task_id,attempt_id,phase) VALUES($1,$2,$3)",[id,work.attempt_id,stage]);
 if(await ledger.conditionsReady(id,false)){
  await ledger.markReady(id,now,"现场登记",null);
  await ledger.appendEvent({actorId:actor.actorId,taskId:id,resource:{kind:"source",id:source},kind:"ready",occurredAt:now,quality:"现场登记",
   payload:{predecessor:taskId},corrects:null});
 }
 return id;
}

/** Transactional command building blocks. The production router must not call
 * these until craft admission and original dispatch/SLA are also wired. */
export function completeNativeDevelopmentCraft(tx:TxInput<Input&{attachmentIds:string[]}>){
 const {db,actor,source,input,now}=tx;
 return run(tx,"work",async(work,ledger)=>{
  const price=await nativeCraftWorkPrice(db,{sourceId:source,stepId:work.step_id,workTaskId:input.taskId},true);
  if(!price)return conflict("本道报价尚未获批或原批准已无法采用，照片可先保存，尚不能报完工");
  if(!input.attachmentIds.length||new Set(input.attachmentIds).size!==input.attachmentIds.length)
   return conflict("请选择本道回样照片，不可重复");
  const photos=(await db.query<{attachment_id:string;entity_id:string|null;entity_type:string|null}>(`
   SELECT a.attachment_id,a.entity_id,a.entity_type FROM attachments a JOIN digital_development_upload_purposes p USING(attachment_id)
   WHERE a.attachment_id=ANY($1::uuid[]) AND p.source_id=$2 AND p.task_id=$3 AND p.purpose='工艺回样照片'
    AND a.uploaded_by=$4 AND a.status='ready' AND a.mime_type=ANY($5::text[]) ORDER BY a.attachment_id FOR UPDATE OF a`,
  [input.attachmentIds,source,input.taskId,actor.actorId,["image/jpeg","image/png","image/webp"]])).rows;
  if(photos.length!==input.attachmentIds.length||photos.some(photo=>photo.entity_id||photo.entity_type))
   return conflict("请选择本人本任务已校验且未绑定的回样照片");
  for(const {attachment_id:id} of photos){
   await db.query("UPDATE attachments SET entity_type='digital_development',entity_id=$2,updated_at=CURRENT_TIMESTAMP WHERE attachment_id=$1",[id,source]);
   await db.query("INSERT INTO digital_development_attachment_bindings(attachment_id,source_id,bound_by) VALUES($1,$2,$3)",[id,source,actor.actorId]);
  }
  const sampleFactId=await fact(db,actor,source,input.taskId,work,"工艺完成",{note:input.note,attachmentIds:input.attachmentIds,
   approvalId:price.decisionId,approvalRevision:price.revision,occurredAt:now});
  await complete(ledger,actor,source,input.taskId,input.note,now);
  const priorReviewer=(await db.query<{assignee_id:string|null}>(`SELECT a.assignee_id FROM digital_development_route_facts f
   JOIN digital_development_craft_attempts previous ON previous.work_task_id=f.task_id AND previous.step_id=$2
   JOIN digital_development_craft_task_positions review ON review.attempt_id=previous.attempt_id AND review.phase='confirmation'
   JOIN digital_production_task_access a ON a.task_id=review.task_id AND a.source_id=f.source_id
   WHERE f.fact_id=$1 AND f.source_id=$3 AND f.kind='工艺完成'`,[work.previous_sample_id,work.step_id,source])).rows[0]?.assignee_id;
  const recipient=priorReviewer&&await firstDevelopmentActiveRole(db,priorReviewer,roles.confirmation,true)?priorReviewer:work.created_by;
  const reviewTaskId=await next(db,ledger,actor,source,input.taskId,work,"confirmation",recipient,now);
  return {taskId:input.taskId,stepId:work.step_id,sampleFactId,reviewTaskId,approvalId:price.decisionId};
 });
}

export function confirmNativeDevelopmentCraft(tx:TxInput<Input&{sampleFactId:string}>){
 const {db,actor,source,input,now}=tx;
 return run(tx,"confirmation",async(work,ledger)=>{
  if(!(await db.query(`SELECT 1 FROM digital_development_route_facts f
   JOIN digital_production_tasks t ON t.task_id=f.task_id AND t.state='completed'
   WHERE f.source_id=$1 AND f.task_id=$2 AND f.fact_id=$3 AND f.route_version=$4 AND f.kind='工艺完成'
    AND f.payload->>'reworkId'=$5::uuid::text AND f.payload->>'stepId'=$6::uuid::text`,
  [source,work.work_task_id,input.sampleFactId,work.round_number,work.attempt_id,work.step_id])).rowCount)return conflict("本道回样已变化");
  await complete(ledger,actor,source,input.taskId,input.note,now);
  // The currently integrated arrangement has no independent sewing-transfer
  // assignee. Use only the original same-round material-check recipient.
  const clerk=(await db.query<{assignee_id:string|null}>(`SELECT a.assignee_id FROM digital_development_material_verifications m
   JOIN digital_production_task_access a ON a.task_id=m.task_id AND a.source_id=m.source_id AND a.required_role='development_clerk'
   WHERE m.source_id=$1 AND m.round_number=$2 AND m.applied_entries IS NOT NULL`,[source,work.round_number])).rows[0]?.assignee_id??null;
  const receiptTaskId=await next(db,ledger,actor,source,input.taskId,work,"receipt",clerk,now);
  const handoverFactId=await fact(db,actor,source,receiptTaskId,work,"工艺转交文员",{sampleFactId:input.sampleFactId,
   reviewTaskId:input.taskId,transferredAt:now,note:input.note});
  return {stepId:work.step_id,sampleFactId:input.sampleFactId,receiptTaskId,handoverFactId};
 });
}

export function receiveNativeDevelopmentCraft(tx:TxInput<Input&{sampleFactId:string;handoverFactId:string}>){
 const {db,actor,source,input,now}=tx;
 return run(tx,"receipt",async(work,ledger)=>{
  const received=await fact(db,actor,source,input.taskId,work,"工艺文员实收",{sampleFactId:input.sampleFactId,
   handoverFactId:input.handoverFactId,note:input.note,receivedAt:now});
  await complete(ledger,actor,source,input.taskId,input.note,now);
  const closed=await db.query(`UPDATE digital_development_craft_attempts SET settled_receipt_id=$2,ended_at=$3
   WHERE attempt_id=$1 AND ended_at IS NULL`,[work.attempt_id,received,now]);
  if(closed.rowCount!==1)return conflict("本道实际接收已变化，请重新读取");
  if(work.attempt_no===0)await continueInitialCraftAfterReceipt(db,ledger,actor,source,work.document_version,work.step_id,input.taskId,now);
  return {stepId:work.step_id,sampleFactId:input.sampleFactId,taskId:input.taskId,receiptFactId:received};
 });
}
