import {createHash,randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {TechnicalArtifactBodySchema,validTechnicalMeasurement} from "@dx-rework/contracts/first-development-paper";
import {beijingCalendarDate,isCalendarDate} from "@dx-rework/contracts/first-development-calendar";
import {DevelopmentDocumentSchema} from "@dx-rework/contracts/first-development-form";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {nativeBoardTask,nativeBoardTaskKind} from "./native-board-scope.js";
import {technicalDocumentFingerprint} from "./first-development-paper.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";
import type {NativeTailPatch} from "./native-tail-patch.js";
import {NativeTailProblemCategories,NativeTailReturnNodes} from "./native-tail-return-evidence.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";
import {stoppedFirstPublicationPending,stoppedPublishedPureFirstRound,stoppedPublishedCraftBoardFirstRound} from "./c2-stopped-first-round-scope.js";

const mimes=["image/jpeg","image/png","image/webp"] as const;
export const NativeTailPhotoSchema=z.object({filename:z.string().min(1).max(255),mimeType:z.enum(mimes),sizeBytes:z.number().int().positive(),
 sha256:z.string().regex(/^[0-9a-f]{64}$/),taskId:z.uuid(),purpose:z.literal("尾查照片")}).strict();
const occurrence=z.discriminatedUnion("precision",[
 z.object({precision:z.literal("instant"),at:z.iso.datetime({offset:true})}).strict(),
 z.object({precision:z.literal("date"),date:z.iso.date()}).strict(),
 z.object({precision:z.literal("unknown")}).strict(),
]);
export const NativeTailCheckSchema=z.object({taskId:z.uuid(),note:z.string().trim().max(1000),result:z.enum(["通过","退回"]),
 attachmentIds:z.array(z.uuid()).min(1).max(20).refine(v=>new Set(v).size===v.length,"照片不能重复"),
 measurements:z.array(z.object({name:z.string().trim().min(1),values:z.array(z.string().trim().min(1)).min(1).max(20)}).strict()).min(1).max(100),
 expectedArtifact:z.object({id:z.uuid(),version:z.number().int().positive()}).strict(),
 craftExecution:z.null(),nextAssigneeId:z.null(),sentDate:z.null(),trackingNo:z.null(),actualTime:occurrence.optional(),
 returnNodes:z.array(z.enum(NativeTailReturnNodes)).max(6).optional(),problemCategories:z.array(z.enum(NativeTailProblemCategories)).max(8).optional()}).strict()
 .refine(v=>v.result==="退回"?Boolean(v.note&&v.returnNodes?.length&&new Set(v.returnNodes).size===v.returnNodes.length&&
   new Set(v.problemCategories).size===(v.problemCategories?.length??0)):!v.returnNodes?.length&&!v.problemCategories?.length,
 "退回须说明问题并选择实际受影响工序，重复项不能登记");
type NativeInput=z.infer<typeof NativeTailCheckSchema>;
type Actor=TrustedActorContext;
const role="pattern_room_tail_inspector",kind="development_tail_check";
const missing=():never=>{throw new ApplicationError("NOT_FOUND","尾查在本人原任务范围外",404);};
const conflict=(message:string):never=>{throw new ApplicationError("DEVELOPMENT_EXECUTION_CONFLICT",message,409);};
type TailScope={task_id:string;state:string;route_instance_id:string;route_version:number;designer_id:string;version:number;
 document:unknown;design_style_no:string;entered_at:Date|null};
type TechnicalRow={artifact_set_id:string;version:number;document_version:number;document_fingerprint:string;body:unknown};

export class FirstDevelopmentTailCheck{
 constructor(private readonly pool:Pool,private readonly now=()=>new Date(),private readonly localPassEnabled=false,private readonly adoptedOnly=false,private readonly stoppedContinuation=false,private readonly stoppedPureDevelopment=false,private readonly boardRevisions=false,private readonly tailPatch?:NativeTailPatch){}
 private async scope(db:PoolClient,actor:Actor,source:string,id:string,lock:boolean):Promise<TailScope>{
  if(!actor.actorRoles.includes(role)||!actor.authorizationCapabilities?.includes("todo:view")||
    !await firstDevelopmentActiveRole(db,actor.actorId,role,lock))return missing();
  const rows=(await db.query<TailScope>(`SELECT t.task_id,t.state,t.route_instance_id,t.route_version,t.entered_at,s.created_by designer_id,
   d.version,d.document,s.design_style_no
   FROM digital_production_task_access a JOIN digital_production_tasks t ON t.task_id=a.task_id
   JOIN digital_production_sources s ON s.source_id=a.source_id
   JOIN digital_development_documents d ON d.source_id=a.source_id AND d.status='published'
   JOIN digital_production_task_dependencies edge ON edge.task_id=t.task_id
   JOIN digital_production_tasks sewing ON sewing.task_id=edge.predecessor_id AND sewing.route_instance_id=t.route_instance_id
    AND sewing.node_key='development_sewing' AND sewing.route_version=1 AND sewing.occurrence=1 AND sewing.state='completed'
   JOIN digital_development_route_facts f ON f.task_id=sewing.task_id AND f.source_id=a.source_id
    AND f.route_version=1 AND f.kind='车板完成'
   WHERE a.source_id=$1 AND t.task_id=$2 AND a.assignee_id=$3 AND a.production_order_id IS NULL
    AND a.required_role=$4 AND a.task_kind=$5 AND t.route_version=1 AND t.occurrence=1 AND t.state IN ('ready','completed')
    AND (d.document->>'washing' IS DISTINCT FROM '外洗' OR EXISTS(
      SELECT 1 FROM digital_production_task_dependencies d2
      JOIN digital_production_tasks wash ON wash.task_id=d2.predecessor_id AND wash.route_version=1
        AND wash.route_instance_id=t.route_instance_id AND wash.node_key='development_washing' AND wash.state='completed'
      JOIN digital_development_route_facts wf ON wf.task_id=wash.task_id AND wf.source_id=s.source_id AND wf.route_version=1 AND wf.kind='洗水完成'
      WHERE d2.task_id=t.task_id))
    AND (NOT $6::boolean OR EXISTS(
      SELECT 1 FROM digital_production_orders o JOIN digital_preparation_rule_adoptions a
        ON a.resource_kind='order' AND a.resource_id=o.production_order_id AND a.creation_event_id=o.creation_event_id
       AND a.rule_version='production-readiness-20261101' AND a.revision=1
      WHERE o.source_id=s.source_id AND o.source_round=1 AND o.source_version=d.version))
   ${this.stoppedPureDevelopment?`AND (${stoppedPublishedPureFirstRound} OR ${stoppedPublishedCraftBoardFirstRound})`:this.stoppedContinuation?`AND (t.state='completed' OR ${stoppedFirstPublicationPending})`:""}
   ${lock?"FOR UPDATE OF a,t":""}`,[source,id,actor.actorId,role,kind,this.adoptedOnly])).rows;
  if(rows.length===1)return rows[0]!;
  if(rows.length||!this.boardRevisions)return missing();
  const task=await nativeBoardTask(db,actor,source,id,"development_tail_check",lock);
  const right=(await db.query<{entered_at:Date|null;designer_id:string}>(`
    SELECT t.entered_at,s.created_by designer_id FROM digital_production_tasks t
    JOIN digital_production_task_dependencies edge ON edge.task_id=t.task_id
    JOIN digital_production_tasks sewing ON sewing.task_id=edge.predecessor_id AND sewing.route_instance_id=t.route_instance_id
      AND sewing.route_version=t.route_version AND sewing.node_key='development_sewing' AND sewing.state='completed'
    JOIN digital_production_task_access a ON a.task_id=sewing.task_id AND a.source_id=$1
    JOIN digital_development_route_facts evidence ON evidence.task_id=sewing.task_id AND evidence.source_id=a.source_id
      AND evidence.route_version=t.route_version AND evidence.kind='车板完成' AND evidence.payload->>'nativeRoundId'=$3::uuid::text
    JOIN digital_production_sources s ON s.source_id=a.source_id
    WHERE t.task_id=$2`,[source,id,task.native_round_id])).rows;
  if(right.length!==1)return missing();
  return {...task,...right[0]!};
 }
 private async technical(db:PoolClient,source:string,task:TailScope,lock=false){
  const row=(await db.query<TechnicalRow>(`SELECT v.artifact_set_id,v.version,v.document_version,v.document_fingerprint,v.body
    FROM digital_development_artifact_heads h JOIN digital_development_artifact_versions v
      ON v.artifact_set_id=h.artifact_set_id AND v.version=h.published_version
    WHERE h.source_id=$1 AND h.round_number=$2 AND h.scope_ref='整款' AND v.status='published' ${lock?"FOR SHARE OF h":""}`,[source,task.route_version])).rows[0]
    ??conflict("请先核对已发布的本轮技术尺寸");
  if(row.document_version!==task.version||row.document_fingerprint!==technicalDocumentFingerprint(DevelopmentDocumentSchema.parse(task.document)))
    conflict("当前技术尺寸与原开发版不一致");
  const table=TechnicalArtifactBodySchema.parse(row.body).baseSizeTable;
  if(!table.sizes.length||!table.measurements.length)conflict("本轮已发布纸样缺有效尺寸表");
  return {artifact:{id:row.artifact_set_id,version:row.version},table};
 }
 private async client<T>(run:(db:PoolClient)=>Promise<T>){
  const db=await this.pool.connect();try{return await run(db);}finally{db.release();}
 }
 read(actor:Actor,source:string,id:string){
  return this.client(async db=>{
   await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   try{
    const t=await this.scope(db,actor,source,id,false);
    const effect=(await db.query<{payload:{note:string;result:"通过"|"退回";attachmentIds:string[];inspection:{unit:string;sizes:string[];measurements:Array<{name:string;values:string[]}>;artifactRef:{id:string;version:number}}}}>(`
      SELECT payload FROM digital_development_route_facts WHERE source_id=$1 AND task_id=$2 AND kind IN ('尾查通过','尾查退回')`,[source,id])).rows[0]?.payload??null;
    const current=effect?null:await this.technical(db,source,t);
    await db.query("COMMIT");
    return {sourceId:source,taskId:id,designStyleNo:t.design_style_no,state:t.state,measurementBasis:current,result:effect,canReturn:Boolean(this.tailPatch),canSubmit:(this.localPassEnabled||t.route_version>1)&&t.state==="ready"};
   }catch(error){await db.query("ROLLBACK");throw error;}
  });
 }
 get passEnabled(){return this.localPassEnabled||this.boardRevisions;}
 private async mayHandle(db:Pick<PoolClient,"query">,source:string,id:string){
  return this.localPassEnabled||this.boardRevisions&&await nativeBoardTaskKind(db,source,id)==="development_tail_check";
 }
 async assignedTask(actor:Actor,source:string,id:string){
  return Boolean(actor.actorRoles.includes(role)&&(await this.pool.query(`SELECT 1 FROM digital_production_task_access
    WHERE task_id=$1 AND source_id=$2 AND assignee_id=$3 AND task_kind=$4 AND production_order_id IS NULL`,[id,source,actor.actorId,kind])).rowCount);
 }
 async scopeForPhoto(actor:Actor,source:string,id:string){
  if(!this.passEnabled)return null;
  const photo=(await this.pool.query<{source_id:string;task_id:string;uploaded_by:string}>(`
    SELECT p.source_id,p.task_id,a.uploaded_by FROM digital_development_upload_purposes p
    JOIN attachments a ON a.attachment_id=p.attachment_id WHERE p.attachment_id=$1 AND p.purpose='尾查照片'`,[id])).rows[0];
  if(!photo)return null;
  if(photo.source_id!==source||photo.uploaded_by!==actor.actorId)return missing();
  return this.uploadScope(actor,source,photo.task_id);
 }
 uploadScope(actor:Actor,source:string,id:string){
  return {kind:"development-photo" as const,authorize:async(db:PoolClient,aid?:string)=>{
    if(!await this.mayHandle(db,source,id))return missing();
    const t=await this.scope(db,actor,source,id,false);
    if(t.state!=="ready")conflict("尾查当前不可上传");
    if(aid&&!(await db.query(`SELECT 1 FROM digital_development_upload_purposes p JOIN attachments a USING(attachment_id)
      WHERE p.attachment_id=$1 AND p.source_id=$2 AND p.task_id=$3 AND p.purpose='尾查照片' AND a.uploaded_by=$4`,[aid,source,id,actor.actorId])).rowCount)missing();
   },record:async(db:PoolClient,aid:string)=>{await db.query(`INSERT INTO digital_development_upload_purposes
    (attachment_id,source_id,task_id,purpose) VALUES($1,$2,$3,'尾查照片')`,[aid,source,id]);}};
 }
 complete(actor:Actor,source:string,input:NativeInput,key:string){
  if(!this.passEnabled)return missing();
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))throw new ApplicationError("VALIDATION_ERROR","缺少有效操作标识",400);
  return this.client(async db=>{
   const ledger=new TaskLifecycleRepository(db);
   try{
    await db.query("BEGIN");await ledger.holdLifecycleLock();
    if(!await this.mayHandle(db,source,input.taskId))return missing();
    const t=await this.scope(db,actor,source,input.taskId,true);
    const command=`development-execution:${source}:tail-check`,hash=createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const prior=await ledger.readReceipt(actor.actorId,command,key);
    if(prior){
      if(prior.payload_hash!==hash)conflict("原操作标识不能用于不同内容");
      await db.query("COMMIT");return prior.response;
    }
    if(t.state!=="ready")conflict("本轮尾查不可办理");
    const {artifact,table}=await this.technical(db,source,t,true);
    if(artifact.id!==input.expectedArtifact.id||artifact.version!==input.expectedArtifact.version)conflict("纸样技术版次已变，请重新读取");
    if(input.measurements.length!==table.measurements.length||input.measurements.some((row,index)=>
      row.name!==table.measurements[index]?.name||row.values.length!==table.sizes.length||
      row.values.some(value=>!validTechnicalMeasurement(value,table.unit))))conflict("请按原纸样部位和全部尺码填写实际量度");
    if(t.route_version===1){
    const route=(await db.query<{valid:boolean}>(`SELECT input_snapshot->'work' @>
      '[{"id":"development_confirmation","dependsOn":["development_tail_check"]}]'::jsonb AS valid
      FROM digital_order_time_plan_versions WHERE source_id=$1 AND revision=1`,[source])).rows[0];
    if(!route?.valid)conflict("不是本轮尾查后交设计确认的原路线");
    }
    const photos=(await db.query<{attachment_id:string;entity_type:string|null;entity_id:string|null}>(`
      SELECT a.attachment_id,a.entity_type,a.entity_id FROM attachments a JOIN digital_development_upload_purposes p USING(attachment_id)
      WHERE a.attachment_id=ANY($1::uuid[]) AND p.source_id=$2 AND p.task_id=$3 AND p.purpose='尾查照片' AND a.uploaded_by=$4
        AND a.status='ready' AND a.mime_type=ANY($5::text[]) ORDER BY a.attachment_id FOR UPDATE OF a`,
      [input.attachmentIds,source,input.taskId,actor.actorId,mimes])).rows;
    if(photos.length!==input.attachmentIds.length||photos.some(file=>file.entity_type!==null||file.entity_id!==null))
      conflict("只能用本次尾查本人上传且已校验的照片");
    const now=this.now(),stamp=now.toISOString(),time=input.actualTime;
    const occurredAt=time?.precision==="instant"?new Date(time.at).toISOString():time?null:stamp;
    const occurredDate=time?.precision==="date"?time.date:null;
    if((occurredAt&&(occurredAt>stamp||t.entered_at&&occurredAt<t.entered_at.toISOString()))||
       (occurredDate&&(!isCalendarDate(occurredDate)||occurredDate>beijingCalendarDate(now)||
         t.entered_at&&occurredDate<beijingCalendarDate(t.entered_at))))conflict("尾查时间不在本轮执行范围内");
    for(const file of photos){
      await db.query("UPDATE attachments SET entity_type='digital_development',entity_id=$2,updated_at=CURRENT_TIMESTAMP WHERE attachment_id=$1",[file.attachment_id,source]);
      await db.query("INSERT INTO digital_development_attachment_bindings(attachment_id,source_id,bound_by) VALUES($1,$2,$3)",[file.attachment_id,source,actor.actorId]);
    }
    if(input.result==="退回"&&!this.tailPatch)return conflict("该旧尾查入口当前不切换到原技术补做流程");
    const inspection={phase:t.route_version===1&&DevelopmentDocumentSchema.parse(t.document).washing==="外洗"?"洗后":"尾查",unit:table.unit,sizes:table.sizes,measurements:input.measurements,artifactRef:artifact},fact=randomUUID();
    await db.query(`INSERT INTO digital_development_route_facts(fact_id,source_id,task_id,route_version,kind,payload,actor_id)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,[fact,source,input.taskId,t.route_version,input.result==="退回"?"尾查退回":"尾查通过",JSON.stringify({...input,occurredAt,occurredDate,inspection}),actor.actorId]);
    if(!await ledger.setCondition(input.taskId,"business_recorded",true,occurredAt)||!await ledger.conditionsReady(input.taskId,true))
      conflict("尾查办理的原前置未齐");
    const resource={kind:"source" as const,id:source};
    await ledger.markCompleted(input.taskId,occurredAt,occurredAt?"现场登记":"缺失");
    await ledger.appendEvent({actorId:actor.actorId,taskId:input.taskId,resource,kind:"completed",occurredAt,
      quality:occurredAt?"现场登记":"缺失",payload:{note:input.note,occurredDate},corrects:null});
    if(input.result==="退回"){
      const issueId=await this.tailPatch!.recordReturn(db,source,input.taskId,t.route_version,t.version,fact);
      const result={taskId:input.taskId,state:"completed",issueId,nextTaskId:null};
      await ledger.appendReceipt(actor.actorId,command,key,hash,result);
      await db.query("COMMIT");return result;
    }
    const nextTaskId=randomUUID(),designer=await firstDevelopmentActiveRole(db,t.designer_id,"sample_designer",true)?t.designer_id:null;
    await db.query(`INSERT INTO digital_production_task_access(task_id,source_id,task_kind,required_role,assignee_id,created_by)
      VALUES($1,$2,'development_confirmation','sample_designer',$3,$4)`,[nextTaskId,source,designer,actor.actorId]);
    await ledger.insertTask(nextTaskId,"development_confirmation",t.route_instance_id,t.route_version,1);
    await ledger.addPredecessor(nextTaskId,input.taskId);
    await ledger.addCondition(nextTaskId,"business_recorded","completion");
    await ledger.appendEvent({actorId:actor.actorId,taskId:nextTaskId,resource,kind:"created",occurredAt:stamp,
      quality:"现场登记",payload:{predecessor:input.taskId},corrects:null});
    if(designer){
      await ledger.markReady(nextTaskId,stamp,"现场登记",null);
      await ledger.appendEvent({actorId:actor.actorId,taskId:nextTaskId,resource,kind:"ready",occurredAt:stamp,
        quality:"现场登记",payload:{predecessor:input.taskId},corrects:null});
    }
    const result={taskId:input.taskId,state:"completed",nextTaskId};
    await ledger.appendReceipt(actor.actorId,command,key,hash,result);
    await db.query("COMMIT");return result;
   }catch(error){await db.query("ROLLBACK");throw error;}
  });
 }
}
