import {createNativeBoardTask} from "./native-board-revision.js";
import {initialCraftSteps,initialCraftReceiptsComplete} from "./native-initial-craft-flow.js";
import {createHash,randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {DevelopmentDocumentSchema} from "@dx-rework/contracts/first-development-form";
import {beijingCalendarDate,isCalendarDate} from "@dx-rework/contracts/first-development-calendar";
import {ApplicationError} from "../platform/errors.js";
import {authorizePatternOrder} from "../pattern-room/order-authority.js";
import {OperationEventRepository,type TrustedActorContext} from "../tools/repositories.js";
import {nativeBoardTask} from "./native-board-scope.js";
import {assertNativeDevelopmentCutHandoff} from "./first-development-fixed-cutting.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

const photos=["image/jpeg","image/png","image/webp"] as const;
export const NativeSewingPhotoSchema=z.object({filename:z.string().min(1).max(255),mimeType:z.enum(photos),sizeBytes:z.number().int().positive(),
 sha256:z.string().regex(/^[0-9a-f]{64}$/),taskId:z.uuid(),purpose:z.literal("车板成果")}).strict();
const actual=z.discriminatedUnion("precision",[
 z.object({precision:z.literal("instant"),at:z.iso.datetime({offset:true})}).strict(),
 z.object({precision:z.literal("date"),date:z.iso.date()}).strict(),
 z.object({precision:z.literal("unknown")}).strict(),
]);
export const NativeSewingCompleteSchema=z.object({taskId:z.uuid(),note:z.string().trim().max(1000),result:z.literal("通过"),
 attachmentIds:z.array(z.uuid()).min(1).max(20).refine(v=>new Set(v).size===v.length,"照片不能重复"),
 craftExecution:z.null(),nextAssigneeId:z.null(),sentDate:z.null(),trackingNo:z.null(),actualTime:actual.optional(),
 returnNodes:z.array(z.never()).max(0).optional(),problemCategories:z.array(z.never()).max(0).optional()}).strict();
type Input=z.infer<typeof NativeSewingCompleteSchema>;
type Actor=TrustedActorContext;
type Scope={task_id:string;state:string;route_instance_id:string;route_version:number;entered_at:Date|null;order_id:string;round_id:string;segment_id:string;
  cut_id:string;clerk_id:string;doc_version:number;document:unknown;design_style_no:string;worker_user_id:string;
  order_status:string;round_status:string;ended_at:Date|null;wage_eligible_at:Date|null;amount_same:boolean};
const missing=():never=>{throw new ApplicationError("NOT_FOUND","任务或照片不在本人原车板范围内",404);};
const conflict=(message:string):never=>{throw new ApplicationError("DEVELOPMENT_EXECUTION_CONFLICT",message,409);};

export class FirstDevelopmentSewing{
 constructor(private readonly pool:Pool,private readonly now=()=>new Date()){}
 private async scope(db:PoolClient,actor:Actor,source:string,id:string,lock:boolean){
  if(!actor.actorRoles.includes("pattern_room_worker")||!actor.authorizationCapabilities?.includes("todo:view")||
    !await firstDevelopmentActiveRole(db,actor.actorId,"pattern_room_worker",lock))return missing();
  await authorizePatternOrder(db,actor,"pattern_room:orders:complete",true);
  const rows=(await db.query<Scope>(`SELECT t.task_id,t.state,t.route_instance_id,t.route_version,t.entered_at,o.order_id,r.round_id,g.segment_id,
    cut.task_id AS cut_id,d.task_id AS clerk_id,d.version AS doc_version,d.document,s.design_style_no,g.worker_user_id,
    o.status AS order_status,r.status AS round_status,g.ended_at,g.wage_eligible_at,g.amount=r.agreed_amount AS amount_same
   FROM digital_production_task_access a JOIN digital_production_tasks t ON t.task_id=a.task_id
   JOIN digital_production_sources s ON s.source_id=a.source_id
   JOIN digital_development_documents d ON d.source_id=a.source_id AND d.status='published'
   JOIN digital_development_pattern_links l ON l.source_id=a.source_id
   JOIN pattern_room_orders o ON o.order_id=l.order_id AND o.kind='pattern' AND o.deleted_at IS NULL
   JOIN pattern_room_rounds r ON r.order_id=o.order_id AND r.round_type='initial' AND r.cancelled_at IS NULL
   JOIN pattern_room_segments g ON g.round_id=r.round_id AND g.segment_index=1 AND g.worker_user_id=a.assignee_id
   JOIN operation_events e ON e.entity_type='pattern_room_order' AND e.entity_id=o.order_id::text
     AND e.action='development.initial_execution_activated' AND e.after_state->>'taskId'=t.task_id::text
     AND e.after_state->>'sourceId'=a.source_id::text AND e.after_state->>'roundNumber'='1'
     AND e.after_state->>'nativeRoundId'=r.round_id::text AND e.after_state->>'segmentId'=g.segment_id::text
     AND e.after_state->>'workerUserId'=a.assignee_id::text
   JOIN digital_production_task_dependencies link ON link.task_id=t.task_id
   JOIN digital_production_tasks cut ON cut.task_id=link.predecessor_id AND cut.route_instance_id=t.route_instance_id
     AND cut.node_key='development_cutting' AND cut.route_version=1 AND cut.state='completed'
   JOIN digital_development_execution_facts f ON f.source_id=a.source_id AND f.task_id=cut.task_id AND f.kind='裁板完成'
   WHERE a.source_id=$1 AND a.task_id=$2 AND a.assignee_id=$3 AND a.production_order_id IS NULL
     AND a.task_kind='development_sewing' AND a.required_role='pattern_room_worker'
     AND t.route_version=1 AND t.occurrence=1 AND t.state IN ('ready','completed')
     AND (t.state='completed' OR r.round_id=o.current_round_id)
     AND NOT EXISTS(SELECT 1 FROM pattern_room_segments extra WHERE extra.round_id=r.round_id AND extra.segment_id<>g.segment_id)
   ${lock?"FOR UPDATE OF a,t,o,r,g":""}`,[source,id,actor.actorId])).rows;
  if(rows.length===1)return rows[0]!;
  if(rows.length)return missing();
  const board=await nativeBoardTask(db,actor,source,id,"development_sewing",lock);
  const execution=(await db.query<Scope>(`SELECT t.entered_at,o.order_id,r.round_id,g.segment_id,cut.task_id cut_id,
      g.worker_user_id,o.status order_status,r.status round_status,g.ended_at,g.wage_eligible_at,g.amount=r.agreed_amount amount_same
    FROM pattern_room_orders o JOIN pattern_room_rounds r ON r.order_id=o.order_id AND r.round_id=$2
    JOIN pattern_room_segments g ON g.round_id=r.round_id AND g.worker_user_id=$3
    JOIN digital_production_tasks t ON t.task_id=$4
    JOIN digital_production_task_dependencies edge ON edge.task_id=t.task_id
    JOIN digital_production_tasks cut ON cut.task_id=edge.predecessor_id AND cut.node_key='development_cutting'
      AND cut.route_instance_id=t.route_instance_id AND cut.route_version=t.route_version AND cut.state='completed'
    JOIN digital_development_execution_facts f ON f.task_id=cut.task_id AND f.source_id=$5 AND f.kind='裁板完成'
    WHERE o.order_id=$1 AND r.cancelled_at IS NULL AND (t.state='completed' OR o.current_round_id=r.round_id)
     AND NOT EXISTS(SELECT 1 FROM pattern_room_segments extra WHERE extra.round_id=r.round_id AND extra.segment_id<>g.segment_id)
    ${lock?"FOR UPDATE OF o,r,g":""}`,[board.native_order_id,board.native_round_id,actor.actorId,id,source])).rows;
  if(execution.length!==1)return missing();
  return {...execution[0]!,...board,doc_version:board.version,clerk_id:board.material_task_id};
 }
 private ready(t:Scope){
  if(t.state!=="ready"||t.order_status!=="in_progress"||t.round_status!=="in_progress"||t.ended_at||t.wage_eligible_at||!t.amount_same)
   conflict("原车板任务或首轮执行段已变化");
 }
 private async withClient<T>(run:(db:PoolClient)=>Promise<T>){
  const db=await this.pool.connect();try{return await run(db);}finally{db.release();}
 }
 async scopeForPhoto(actor:Actor,source:string,id:string){
  const photo=(await this.pool.query<{source_id:string;task_id:string;uploaded_by:string}>(`
    SELECT p.source_id,p.task_id,a.uploaded_by FROM digital_development_upload_purposes p
    JOIN attachments a ON a.attachment_id=p.attachment_id WHERE p.attachment_id=$1 AND p.purpose='车板成果'`,[id])).rows[0];
  if(!photo)return null;
  if(photo.source_id!==source||photo.uploaded_by!==actor.actorId)return missing();
  return this.uploadScope(actor,source,photo.task_id);
 }
 uploadScope(actor:Actor,source:string,taskId:string){
  return {kind:"development-photo" as const,authorize:async(db:PoolClient,attachmentId?:string)=>{
    const task=await this.scope(db,actor,source,taskId,false);this.ready(task);
    if(attachmentId&&!(await db.query(`SELECT 1 FROM digital_development_upload_purposes p JOIN attachments a USING(attachment_id)
      WHERE p.attachment_id=$1 AND p.source_id=$2 AND p.task_id=$3 AND p.purpose='车板成果' AND a.uploaded_by=$4`,
      [attachmentId,source,taskId,actor.actorId])).rowCount)missing();
   },record:async(db:PoolClient,id:string)=>{await db.query(`INSERT INTO digital_development_upload_purposes
    (attachment_id,source_id,task_id,purpose) VALUES($1,$2,$3,'车板成果')`,[id,source,taskId]);}};
 }
 read(actor:Actor,source:string,id:string){
  return this.withClient(async db=>{
   const task=await this.scope(db,actor,source,id,false);
   const evidence=(await db.query<{payload:{attachmentIds?:string[];note?:string}}>(`
    SELECT payload FROM digital_development_route_facts WHERE source_id=$1 AND task_id=$2 AND kind='车板完成'`,[source,id])).rows[0]?.payload??null;
   return {sourceId:source,taskId:id,state:task.state,designStyleNo:task.design_style_no,canComplete:task.state==="ready",
    evidence:evidence?{note:evidence.note??"",attachmentIds:evidence.attachmentIds??[]}:null};
  });
 }
 complete(actor:Actor,source:string,input:Input,key:string){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))throw new ApplicationError("VALIDATION_ERROR","缺少有效操作标识",400);
  return this.withClient(async db=>{
   const ledger=new TaskLifecycleRepository(db);
   try{
    await db.query("BEGIN");await ledger.holdLifecycleLock();
    const task=await this.scope(db,actor,source,input.taskId,true);
    const command=`development-execution:${source}:sewing-complete`,hash=createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const prior=await ledger.readReceipt(actor.actorId,command,key);
    if(prior){
      if(prior.payload_hash!==hash)conflict("原操作标识不能用于不同内容");
      await db.query("COMMIT");return prior.response;
    }
    this.ready(task);
    const document=DevelopmentDocumentSchema.parse(task.document);
    if(task.route_version===1){
    if(!["免洗","外洗"].includes(document.washing)||((document.craft!=="无"||document.craftSteps?.length)&&
     (!((await initialCraftSteps(db,source,task.doc_version)).length)||!await initialCraftReceiptsComplete(db,source,task.doc_version))))conflict("当前不属于本轮原免洗车板路线");
    await assertNativeDevelopmentCutHandoff(db,source,{task_id:task.cut_id,route_instance_id:task.route_instance_id,
      clerk_id:task.clerk_id,version:task.doc_version},document);
    const route=(await db.query<{valid:boolean}>(`SELECT input_snapshot->'work' @>$2::jsonb AS valid
      FROM digital_order_time_plan_versions WHERE source_id=$1 AND revision=1`,[source,JSON.stringify(document.washing==="外洗"?
        [{id:"development_pre_wash_check",dependsOn:["development_sewing"]},{id:"development_washing",dependsOn:["development_pre_wash_check"]}]:
        [{id:"development_tail_check",dependsOn:["development_sewing"]}])])).rows[0];
    if(!route?.valid)conflict("不是本轮车板后接尾查的原路线");
    }
    const bound=await db.query<{attachment_id:string;entity_type:string|null;entity_id:string|null}>(`
      SELECT a.attachment_id,a.entity_type,a.entity_id FROM attachments a JOIN digital_development_upload_purposes p USING(attachment_id)
      WHERE a.attachment_id=ANY($1::uuid[]) AND p.source_id=$2 AND p.task_id=$3 AND p.purpose='车板成果' AND a.uploaded_by=$4
        AND a.status='ready' AND a.mime_type=ANY($5::text[]) ORDER BY a.attachment_id FOR UPDATE OF a`,
      [input.attachmentIds,source,input.taskId,actor.actorId,photos]);
    if(bound.rows.length!==input.attachmentIds.length||bound.rows.some(a=>a.entity_id!==null||a.entity_type!==null))
     conflict("请选择本人本任务已校验且未占用的车板成果照片");
    const at=this.now(),stamp=at.toISOString(),time=input.actualTime;
    const occurredAt=time?.precision==="instant"?new Date(time.at).toISOString():time?null:stamp;
    const occurredDate=time?.precision==="date"?time.date:null;
    if((occurredAt&&(occurredAt>stamp||task.entered_at&&occurredAt<task.entered_at.toISOString()))||
       (occurredDate&&(!isCalendarDate(occurredDate)||occurredDate>beijingCalendarDate(at)||
         task.entered_at&&occurredDate<beijingCalendarDate(task.entered_at))))conflict("实际完工时间不在本轮执行范围内");
    for(const file of bound.rows){
      await db.query("UPDATE attachments SET entity_type='digital_development',entity_id=$2,updated_at=CURRENT_TIMESTAMP WHERE attachment_id=$1",[file.attachment_id,source]);
      await db.query("INSERT INTO digital_development_attachment_bindings(attachment_id,source_id,bound_by) VALUES($1,$2,$3)",[file.attachment_id,source,actor.actorId]);
    }
    const fact=await db.query(`INSERT INTO digital_development_route_facts(fact_id,source_id,task_id,route_version,kind,payload,actor_id)
      VALUES($1,$2,$3,$4,'车板完成',$5,$6)`,[randomUUID(),source,input.taskId,task.route_version,
      JSON.stringify({...input,occurredAt,occurredDate,nativeRoundId:task.round_id}),actor.actorId]);
    if(fact.rowCount!==1)conflict("未登记同轮车板完工事实");
    await db.query("UPDATE pattern_room_segments SET ended_at=$2,worker_completed_at=$2 WHERE segment_id=$1",[task.segment_id,stamp]);
    await db.query("UPDATE pattern_room_rounds SET status='pending_confirmation',completed_at=$2 WHERE round_id=$1",[task.round_id,stamp]);
    await db.query("UPDATE pattern_room_orders SET status='pending_confirmation',version=version+1,updated_at=CURRENT_TIMESTAMP WHERE order_id=$1",[task.order_id]);
    const closed=await db.query(`UPDATE pattern_room_node_times SET exited_at=$2,exit_reason='completed' WHERE round_id=$1
      AND stage='in_progress' AND exited_at IS NULL`,[task.round_id,stamp]);
    if(closed.rowCount!==1)conflict("原车板执行时间记录不一致");
    await db.query("INSERT INTO pattern_room_node_times(node_id,round_id,stage,entered_at) VALUES($1,$2,'pending_confirmation',$3)",[randomUUID(),task.round_id,stamp]);
    await new OperationEventRepository().append(db,{...actor,authorizationCapability:"pattern_room:orders:complete"},{
      action:"pattern_room.order.work_completed",entityType:"pattern_room_order",entityId:task.order_id,
      after:{orderId:task.order_id,roundId:task.round_id,value:{segmentId:task.segment_id,developmentTaskId:input.taskId,
        executorUserId:actor.actorId,wageWorkerUserId:task.worker_user_id,awaitingDesignerHandoff:false,awaitingDigitalFinalConfirmation:true,
        awaitingCreatorConfirmation:false}},reason:"同轮原车板待办、原照片和原打板执行段已经核实"});
    if(!await ledger.setCondition(input.taskId,"business_recorded",true,occurredAt)||!await ledger.conditionsReady(input.taskId,true))
      conflict("原车板完工条件未齐");
    const resource={kind:"source" as const,id:source};
    await ledger.markCompleted(input.taskId,occurredAt,occurredAt?"现场登记":"缺失");
    await ledger.appendEvent({actorId:actor.actorId,taskId:input.taskId,resource,kind:"completed",occurredAt,
      quality:occurredAt?"现场登记":"缺失",payload:{note:input.note,occurredDate},corrects:null});
    if(task.route_version===1&&document.washing==="外洗"){
      const nextTaskId=await createNativeBoardTask(db,ledger,actor,source,task.route_instance_id,1,"development_pre_wash_check",
        "pattern_room_tail_inspector",null,input.taskId,stamp);
      const result={taskId:input.taskId,state:"completed",nextTaskId};
      await ledger.appendReceipt(actor.actorId,command,key,hash,result);
      await db.query("COMMIT");return result;
    }
    const nextTaskId=randomUUID();
    await db.query(`INSERT INTO digital_production_task_access(task_id,source_id,task_kind,required_role,created_by)
      VALUES($1,$2,'development_tail_check','pattern_room_tail_inspector',$3)`,[nextTaskId,source,actor.actorId]);
    await ledger.insertTask(nextTaskId,"development_tail_check",task.route_instance_id,task.route_version,1);
    await ledger.addPredecessor(nextTaskId,input.taskId);
    await ledger.addCondition(nextTaskId,"washing_finished","activation");
    await ledger.addCondition(nextTaskId,"business_recorded","completion");
    await ledger.setCondition(nextTaskId,"washing_finished",true,stamp);
    await ledger.appendEvent({actorId:actor.actorId,taskId:nextTaskId,resource,kind:"created",occurredAt:stamp,
      quality:"现场登记",payload:{predecessor:input.taskId,note:"本轮免洗，尾查待安排"},corrects:null});
    const result={taskId:input.taskId,state:"completed",nextTaskId};
    await ledger.appendReceipt(actor.actorId,command,key,hash,result);
    await db.query("COMMIT");return result;
   }catch(error){await db.query("ROLLBACK");throw error;}
  });
 }
}
