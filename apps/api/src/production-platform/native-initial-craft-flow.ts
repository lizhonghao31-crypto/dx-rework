import {createHash,randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {DevelopmentDocumentSchema} from "@dx-rework/contracts/first-development-form";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext as Actor} from "../tools/repositories.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";
import {nativeFirstDevelopmentScope} from "./first-development-publication.js";
import {activateFirstDevelopmentSewing} from "./first-development-sewing-activation.js";
import {createNativeBoardTask} from "./native-board-revision.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";
import type {NativeCraftBasis} from "./native-development-craft-basis.js";

const position="development_positioning",dispatch="development_craft_dispatch";
const absent=():never=>{throw new ApplicationError("NOT_FOUND","当前工作项不在本人同单同轮办理范围",404);};
const conflict=(message:string):never=>{throw new ApplicationError("DEVELOPMENT_CRAFT_CONFLICT",message,409);};
const note=z.string().trim().max(2000);
const taskInput=z.object({taskId:z.uuid(),note}).strict();
const positionFileKinds=["菲林","工艺开发板","局部图"];
const positionMimeTypes=["image/jpeg","image/png","image/webp","application/pdf"];
export const initialCraftPositionInput=taskInput.extend({artifactSetId:z.uuid(),artifactVersion:z.number().int().positive(),
 attachmentIds:z.array(z.uuid()).min(1).max(30).refine(values=>new Set(values).size===values.length),
 uploadedPositioning:z.array(z.object({attachmentId:z.uuid(),stepId:z.uuid()}).strict()).max(30).optional()});
export const initialCraftDispatchInput=taskInput.extend({craftExecution:z.enum(["内部","外发"])});
type Step={step_id:string;document_version:number;position:number;step_key:string;basis:NativeCraftBasis;kind:string;quote_id:string;quote_row_id:string};
type Task={task_id:string;route_instance_id:string;node_key:typeof position|typeof dispatch;state:string;version:number;document:unknown;
 design_style_no:string;source_id:string;entered_at:Date|null;assignee_id:string};
type Artifact={id:string;version:number;paper_task:string};
type PositionFact={fact_id:string;payload:{artifactSetId:string;artifactVersion:number;attachmentIds:string[];stepAttachments?:Record<string,string[]>}};
const keyFor=(step:string)=>"development_craft_dispatch:"+step;

export async function initialCraftSteps(db:Pick<PoolClient,"query">,source:string,version:number){
 return (await db.query<Step>(`SELECT * FROM digital_development_craft_steps WHERE source_id=$1
   AND round_number=1 AND document_version=$2 AND kind<>'external_wash' ORDER BY position`,[source,version])).rows;
}

async function originalArtifact(db:PoolClient,source:string,version:number):Promise<Artifact|null>{
 return (await db.query<Artifact>(`SELECT h.artifact_set_id id,v.version,v.task_id paper_task
   FROM digital_development_artifact_heads h JOIN digital_development_artifact_versions v
      ON v.artifact_set_id=h.artifact_set_id AND v.version=h.published_version AND v.status='published'
   JOIN digital_production_tasks t ON t.task_id=v.task_id AND t.state='completed' AND t.node_key='development_pattern' AND t.route_version=1
   JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=h.source_id
   JOIN digital_development_execution_facts f ON f.source_id=h.source_id AND f.task_id=t.task_id AND f.kind='纸样完成'
     AND f.payload#>>'{artifactRef,id}'=h.artifact_set_id::text AND f.payload#>>'{artifactRef,version}'=v.version::text
   WHERE h.source_id=$1 AND h.round_number=1 AND h.scope_ref='整款' AND v.document_version=$2`,[source,version])).rows[0]??null;
}
async function positioningFact(db:PoolClient,source:string,artifact:Artifact){
 return (await db.query<PositionFact>(`SELECT f.fact_id,f.payload FROM digital_development_route_facts f
  JOIN digital_production_tasks t USING(task_id) JOIN digital_production_task_access a USING(task_id)
  JOIN digital_production_task_dependencies dep ON dep.task_id=t.task_id AND dep.predecessor_id=$2
  WHERE f.source_id=$1 AND a.source_id=f.source_id AND t.node_key='development_positioning' AND t.state='completed'
   AND t.route_version=1 AND f.route_version=1 AND f.kind='定位图确认'
   AND f.payload->>'artifactSetId'=$3 AND f.payload->>'artifactVersion'=$4 AND jsonb_array_length(f.payload->'attachmentIds')>0`,
 [source,artifact.paper_task,artifact.id,String(artifact.version)])).rows[0]??null;
}

async function ready(db:PoolClient,ledger:TaskLifecycleRepository,actor:Actor,source:string,task:string,at:string){
 const a=(await db.query<{assignee_id:string|null;required_role:string;state:string}>(`SELECT a.assignee_id,a.required_role,t.state
   FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id)
   WHERE a.source_id=$1 AND t.task_id=$2 FOR UPDATE OF t,a`,[source,task])).rows[0];
 if(!a||a.state!=="pending"||!a.assignee_id||!await firstDevelopmentActiveRole(db,a.assignee_id,a.required_role,true)||
   !await ledger.conditionsReady(task,false))return false;
 await ledger.markReady(task,at,"现场登记",null);
 await ledger.appendEvent({actorId:actor.actorId,taskId:task,resource:{kind:"source",id:source},kind:"ready",occurredAt:at,quality:"现场登记",payload:{},corrects:null});
 return true;
}

export async function prepareInitialCraftPosition(db:PoolClient,ledger:TaskLifecycleRepository,actor:Actor,source:string,
 route:string,version:number,paper:string,at:string){
 if(!(await initialCraftSteps(db,source,version)).length)return;
 const artifact=await originalArtifact(db,source,version);
 if(!artifact||artifact.paper_task!==paper)return conflict("缺当前下发的同轮纸样");
 const owner=(await db.query<{created_by:string}>("SELECT created_by FROM digital_production_sources WHERE source_id=$1",[source])).rows[0]?.created_by;
 const task=await createNativeBoardTask(db,ledger,actor,source,route,1,position,"sample_designer",owner??null,paper,at);
 await ready(db,ledger,actor,source,task,at);
}
export async function prepareInitialCraftDispatch(db:PoolClient,ledger:TaskLifecycleRepository,actor:Actor,source:string,
 version:number,step:Step,predecessor:string,at:string){
 const positionTask=(await db.query<{task_id:string}>(`SELECT t.task_id FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id)
  WHERE a.source_id=$1 AND a.task_kind='development_positioning' AND t.route_version=1 AND t.state IN ('pending','ready','completed')`,[source])).rows;
 if(positionTask.length!==1)return conflict("缺同单同轮的唯一设计定位工作项");
 const designer=(await db.query<{created_by:string}>(`SELECT s.created_by FROM digital_production_sources s
   JOIN digital_development_documents d USING(source_id) JOIN digital_development_material_verifications v
    ON v.source_id=d.source_id AND v.task_id=d.task_id AND v.round_number=1 AND v.document_version=d.version
    AND v.applied_entries IS NOT NULL
   WHERE d.source_id=$1 AND d.version=$2 AND d.status='published'`,[source,version])).rows[0]?.created_by;
 const id=await createNativeBoardTask(db,ledger,actor,source,step.step_id,1,dispatch,"sample_designer",designer??null,predecessor,at);
 await ledger.addPredecessor(id,positionTask[0]!.task_id);
 await ready(db,ledger,actor,source,id,at);
 return id;
}
export async function initialCraftReceiptsComplete(db:PoolClient,source:string,version:number){
 return (await db.query(`SELECT 1 FROM digital_development_craft_steps s
  JOIN digital_production_tasks t ON t.route_instance_id=s.step_id AND t.node_key='development_craft_dispatch' AND t.state='completed'
  WHERE s.source_id=$1 AND s.round_number=1 AND s.document_version=$2 AND s.kind<>'external_wash'
   AND NOT EXISTS(SELECT 1 FROM digital_development_craft_attempts w
    JOIN digital_development_route_facts f ON f.fact_id=w.settled_receipt_id AND f.source_id=s.source_id AND f.kind='工艺文员实收'
    WHERE w.step_id=s.step_id AND w.attempt_no=0 AND w.ended_at IS NOT NULL)
  UNION ALL SELECT 1 FROM digital_development_craft_steps s
  WHERE s.source_id=$1 AND s.round_number=1 AND s.document_version=$2 AND s.kind<>'external_wash'
   AND NOT EXISTS(SELECT 1 FROM digital_production_tasks t WHERE t.route_instance_id=s.step_id AND t.node_key='development_craft_dispatch' AND t.state='completed')`,
 [source,version])).rowCount===0;
}

export async function continueInitialCraftAfterReceipt(db:PoolClient,ledger:TaskLifecycleRepository,actor:Actor,source:string,
 version:number,stepId:string,receipt:string,at:string){
 const steps=await initialCraftSteps(db,source,version),index=steps.findIndex(step=>step.step_id===stepId);
 const dispatched=await db.query(`SELECT 1 FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
   WHERE t.route_instance_id=$1 AND a.source_id=$2 AND t.node_key='development_craft_dispatch' AND t.state='completed'`,[stepId,source]);
 // An independent sample/legacy record does not advance the linear board.
 if(index<0||!dispatched.rowCount)return null;
 const successor=steps[index+1];
 if(successor)return prepareInitialCraftDispatch(db,ledger,actor,source,version,successor,receipt,at);
 if(!await initialCraftReceiptsComplete(db,source,version))return conflict("本轮仍有未实收的原工艺，不能交车板");
 const cut=(await db.query<{task_id:string;route_instance_id:string}>(`SELECT t.task_id,t.route_instance_id
  FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
  JOIN digital_development_execution_facts f ON f.task_id=t.task_id AND f.source_id=a.source_id AND f.kind='裁板完成'
  WHERE a.source_id=$1 AND a.task_kind='development_cutting' AND t.route_version=1 AND t.state='completed'`,[source])).rows;
 if(cut.length!==1)return conflict("缺本轮原裁板完成事实，不能交车板");
 const already=await db.query(`SELECT 1 FROM digital_production_tasks WHERE route_instance_id=$1 AND node_key='development_sewing' AND route_version=1`,[cut[0]!.route_instance_id]);
 if(already.rowCount)return conflict("本轮已有车板工作项，请核对原交接");
 const planned=(await db.query<{worker:string|null}>(`SELECT entries->>'development_sewing' AS worker FROM digital_development_round_arrangements
   WHERE source_id=$1 AND round_number=1 AND document_version=$2 FOR SHARE`,[source,version])).rows[0]?.worker;
 const recipient=planned&&await firstDevelopmentActiveRole(db,planned,"pattern_room_worker",true)&&
  (await db.query(`SELECT 1 FROM business_people WHERE app_user_id=$1 AND active AND person_type='internal'
    AND todo_user_has_direct_role(app_user_id,'pattern_room_worker','pattern_room:orders:complete') FOR SHARE`,[planned])).rows.length===1?planned:null;
 const sewing=await createNativeBoardTask(db,ledger,actor,source,cut[0]!.route_instance_id,1,"development_sewing","pattern_room_worker",recipient,cut[0]!.task_id,at);
 await ledger.addPredecessor(sewing,receipt);
 for(const condition of ["handover_received","materials_ready","pattern_assignment_ready"])await ledger.addCondition(sewing,condition,"activation");
 if(!await ledger.setCondition(sewing,"handover_received",true,at))return conflict("原车板交接条件未写入");
 await ledger.appendEvent({actorId:actor.actorId,taskId:sewing,resource:{kind:"source",id:source},kind:"condition",occurredAt:at,quality:"现场登记",
  payload:{condition:"handover_received",satisfied:true,receiptTaskId:receipt},corrects:null});
 if(recipient)await activateFirstDevelopmentSewing(db,ledger,actor,source,sewing,at);
 return sewing;
}

export class NativeInitialCraftFlow{
 constructor(private readonly pool:Pool,private readonly now=()=>new Date()){}
 private async scope(db:PoolClient,actor:Actor,source:string,id:string,lock=false){
  if(!actor.authorizationCapabilities?.includes("todo:view"))return absent();
  const t=(await db.query<Task>(`SELECT t.task_id,t.route_instance_id,t.node_key,t.state,d.version,d.document,s.design_style_no,s.source_id,t.entered_at,a.assignee_id
   FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
   JOIN digital_production_sources s USING(source_id) JOIN digital_development_documents d USING(source_id)
   JOIN digital_development_first_publications first USING(source_id) JOIN audit_events e ON e.id=first.event_id
   WHERE t.task_id=$1 AND s.source_id=$2 AND a.assignee_id=$3 AND a.production_order_id IS NULL
    AND a.task_kind=t.node_key AND t.route_version=1 AND d.status='published'
    AND (t.node_key='development_positioning' AND a.required_role='sample_designer' AND a.assignee_id=s.created_by
      OR t.node_key='development_craft_dispatch' AND a.required_role='sample_designer' AND a.assignee_id=s.created_by
       AND EXISTS(SELECT 1 FROM digital_development_craft_steps step WHERE step.step_id=t.route_instance_id AND step.source_id=s.source_id
        AND step.round_number=1 AND step.document_version=d.version AND step.kind<>'external_wash'))
    AND e.action='digital_development_first_published' AND e.entity_id=s.source_id::text AND e.after_state->>'workflowScope'=$4
    ${lock?"FOR UPDATE OF t,a,s,d":""}`,[id,source,actor.actorId,nativeFirstDevelopmentScope])).rows[0];
  if(!t)return absent();
  const role="sample_designer";
  if(!actor.actorRoles.includes(role)||!await firstDevelopmentActiveRole(db,actor.actorId,role,lock))return absent();
  return t;
 }
 private async actorForStep(db:PoolClient,task:Task,step:string,lock=false){
  const v=(await db.query<{worker:string|null;name:string|null}>(`SELECT p.entries->>$3 AS worker,u.display_name AS name
   FROM digital_development_round_arrangements p LEFT JOIN app_users u ON u.id::text=p.entries->>$3
   WHERE p.source_id=$1 AND p.round_number=1 AND p.document_version=$2 ${lock?"FOR SHARE OF p":""}`,
  [task.source_id,task.version,keyFor(step)])).rows[0];
  return v?.worker&&await firstDevelopmentActiveRole(db,v.worker,"pattern_room_worker",lock)?v:null;
 }
 private async positionUploads(db:PoolClient,actor:Actor,t:Task){
  return (await db.query<{id:string;name:string}>(`SELECT a.attachment_id AS id,a.original_filename AS name
   FROM digital_development_upload_purposes p JOIN attachments a USING(attachment_id)
   WHERE p.source_id=$1 AND p.task_id=$2 AND p.purpose='定位图' AND a.uploaded_by=$3
    AND a.entity_id IS NULL AND a.entity_type IS NULL AND a.status='ready' AND a.mime_type=ANY($4::text[])
   ORDER BY a.created_at,a.attachment_id LIMIT 50`,[t.source_id,t.task_id,actor.actorId,positionMimeTypes])).rows;
 }
 positionUploadScope(actor:Actor,source:string,id:string){
  return {kind:"development-position" as const,authorize:async(db:PoolClient,attachmentId?:string)=>{
   const t=await this.scope(db,actor,source,id,true);
   if(t.node_key!==position||t.state!=="ready"||!await originalArtifact(db,source,t.version))return absent();
   if(attachmentId&&!(await db.query(`SELECT 1 FROM digital_development_upload_purposes p JOIN attachments a USING(attachment_id)
    WHERE p.attachment_id=$1 AND p.source_id=$2 AND p.task_id=$3 AND p.purpose='定位图' AND a.uploaded_by=$4
    AND a.entity_type IS NULL AND a.entity_id IS NULL AND a.mime_type=ANY($5::text[])`,
    [attachmentId,source,id,actor.actorId,positionMimeTypes])).rowCount)return absent();
  },record:async(db:PoolClient,attachmentId:string)=>{
   await db.query("INSERT INTO digital_development_upload_purposes(attachment_id,source_id,task_id,purpose) VALUES($1,$2,$3,'定位图')",
    [attachmentId,source,id]);
  }};
 }
 async scopeForPositionUpload(actor:Actor,source:string,attachmentId:string){
  const upload=(await this.pool.query<{task_id:string;source_id:string;uploaded_by:string}>(`SELECT p.task_id,p.source_id,a.uploaded_by
   FROM digital_development_upload_purposes p JOIN attachments a USING(attachment_id)
   WHERE p.attachment_id=$1 AND p.purpose='定位图'`,[attachmentId])).rows[0];
  if(!upload)return null;
  if(upload.source_id!==source||upload.uploaded_by!==actor.actorId)return absent();
  return this.positionUploadScope(actor,source,upload.task_id);
 }
 async read(actor:Actor,source:string,id:string){
  const db=await this.pool.connect();try{
   const task=await this.scope(db,actor,source,id),artifact=await originalArtifact(db,source,task.version);
   const proof=artifact?await positioningFact(db,source,artifact):null;
   const steps=await initialCraftSteps(db,source,task.version);
   const step=task.node_key===dispatch?steps.find(step=>step.step_id===task.route_instance_id):null;
   const assigned=step?await this.actorForStep(db,task,step.step_id):null;
   const images=DevelopmentDocumentSchema.parse(task.document).files.filter(f=>positionFileKinds.includes(f.kind)).map(f=>f.attachmentId);
   const staged=task.node_key===position&&task.state==="ready"?await this.positionUploads(db,actor,task):[];
   return {taskId:id,sourceId:source,kind:task.node_key,designStyleNo:task.design_style_no,state:task.state,
    artifact:artifact?{id:artifact.id,version:artifact.version}:null,images,staged,steps:task.node_key===position?steps.map(row=>({id:row.step_id,label:row.basis.label})):[],
    positionedImages:(proof?.payload.attachmentIds??[]).filter(id=>!step||step.basis.requirement?.attachmentIds.includes(id)||
     proof?.payload.stepAttachments?.[step.step_id]?.includes(id)),
    label:step?.basis.label??null,workerName:assigned?.name??null,canExecute:task.state==="ready"&&Boolean(artifact)&&(task.node_key===position||Boolean(assigned&&proof))};
  }finally{db.release();}
 }
 async authorizeImage(actor:Actor,source:string,id:string,file:string){
  const db=await this.pool.connect();try{
   const task=await this.scope(db,actor,source,id);
   const artifact=await originalArtifact(db,source,task.version);
   const proof=artifact?await positioningFact(db,source,artifact):null;
   if(task.node_key===position&&task.state==="ready"&&(await this.positionUploads(db,actor,task)).some(item=>item.id===file))
    return {requireBound:false};
   const allowed=task.node_key===position?
    DevelopmentDocumentSchema.parse(task.document).files.some(f=>f.attachmentId===file&&positionFileKinds.includes(f.kind))||Boolean(proof?.payload.attachmentIds.includes(file)):
    Boolean(proof?.payload.attachmentIds.includes(file)&&(await initialCraftSteps(db,source,task.version))
     .some(step=>step.step_id===task.route_instance_id&&(step.basis.requirement?.attachmentIds.includes(file)||
      proof.payload.stepAttachments?.[step.step_id]?.includes(file))));
   if(!allowed||!(await db.query("SELECT 1 FROM digital_development_attachment_bindings WHERE source_id=$1 AND attachment_id=$2",[source,file])).rowCount)
    return absent();
   return {requireBound:true};
  }finally{db.release();}
 }
 private async command<T extends {taskId:string},R>(actor:Actor,source:string,input:T,key:string,kind:Task["node_key"],
  change:(db:PoolClient,ledger:TaskLifecycleRepository,t:Task,at:string)=>Promise<R>){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))throw new ApplicationError("VALIDATION_ERROR","缺少有效操作标识",400);
  const db=await this.pool.connect();try{
   await db.query("BEGIN");const ledger=new TaskLifecycleRepository(db);await ledger.holdLifecycleLock();
   const t=await this.scope(db,actor,source,input.taskId,true);
   if(t.node_key!==kind)return absent();
   const hashed=createHash("sha256").update(JSON.stringify(input)).digest("hex"),command=`development-execution:${source}:${kind}`;
   const prior=await ledger.readReceipt(actor.actorId,command,key);
   if(prior&&prior.payload_hash!==hashed)return conflict("原操作标识不能用于不同内容");
   if(prior){await db.query("COMMIT");return prior.response as R;}
   if(t.state!=="ready")return conflict("原任务尚未就绪或已完成");
   const now=this.now().toISOString(),result=await change(db,ledger,t,now);
   await ledger.appendReceipt(actor.actorId,command,key,hashed,result);
   await db.query("COMMIT");return result;
  }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
 }
 private async done(db:PoolClient,ledger:TaskLifecycleRepository,actor:Actor,t:Task,at:string,kind:string,payload:unknown){
  if(!await ledger.setCondition(t.task_id,"business_recorded",true,at)||!await ledger.conditionsReady(t.task_id,true))
   return conflict("未取得本工作项的真实前置");
  const fact=randomUUID();
  await db.query(`INSERT INTO digital_development_route_facts(fact_id,source_id,task_id,route_version,kind,payload,actor_id)
   VALUES($1,$2,$3,1,$4,$5,$6)`,[fact,t.source_id,t.task_id,kind,payload,actor.actorId]);
  await ledger.markCompleted(t.task_id,at,"现场登记");
  await ledger.appendEvent({actorId:actor.actorId,taskId:t.task_id,resource:{kind:"source",id:t.source_id},kind:"completed",occurredAt:at,quality:"现场登记",payload,corrects:null});
  return fact;
 }
 finishPosition(actor:Actor,source:string,input:z.infer<typeof initialCraftPositionInput>,key:string){
  return this.command(actor,source,input,key,position,async(db,ledger,t,at)=>{
   const artifact=await originalArtifact(db,source,t.version);
   if(!artifact||artifact.id!==input.artifactSetId||artifact.version!==input.artifactVersion)return conflict("定位依据已变版，请核对当前 PLT 成果");
   const original=DevelopmentDocumentSchema.parse(t.document).files.filter(f=>positionFileKinds.includes(f.kind)).map(f=>f.attachmentId);
   const assignments=input.uploadedPositioning??[];
   const byFile=new Map(assignments.map(row=>[row.attachmentId,row.stepId]));
   const stages=new Set((await initialCraftSteps(db,source,t.version)).map(step=>step.step_id));
   if(byFile.size!==assignments.length||assignments.some(item=>!input.attachmentIds.includes(item.attachmentId)||!stages.has(item.stepId)))
    return conflict("补充定位图须明确对应本轮的一道工艺");
   const readyFiles=(await db.query<{id:string;original:boolean;staged:boolean}>(`SELECT a.attachment_id AS id,
    (a.entity_id=$1::uuid::text AND a.entity_type='digital_development' AND a.attachment_id=ANY($3::uuid[])
     AND EXISTS(SELECT 1 FROM digital_development_attachment_bindings b WHERE b.attachment_id=a.attachment_id AND b.source_id=$1)) AS original,
    (a.entity_id IS NULL AND a.entity_type IS NULL AND a.uploaded_by=$6 AND EXISTS(
     SELECT 1 FROM digital_development_upload_purposes p WHERE p.attachment_id=a.attachment_id AND p.source_id=$1
      AND p.task_id=$4 AND p.purpose='定位图')) AS staged
    FROM attachments a WHERE a.status='ready' AND a.attachment_id=ANY($2::uuid[]) AND a.mime_type=ANY($5::text[])
    ORDER BY a.attachment_id FOR UPDATE OF a`,[source,input.attachmentIds,original,t.task_id,positionMimeTypes,actor.actorId])).rows;
   if(readyFiles.length!==input.attachmentIds.length||readyFiles.some(file=>byFile.has(file.id)?!file.staged:!file.original))
    return conflict("请使用本单本轮原件，补传图须由本定位任务保存并指定本道");
   const stepAttachments:Record<string,string[]>={};
   for(const file of readyFiles){
    const stepId=byFile.get(file.id);if(!stepId)continue;
    await db.query("UPDATE attachments SET entity_type='digital_development',entity_id=$2,updated_at=CURRENT_TIMESTAMP WHERE attachment_id=$1",[file.id,source]);
    await db.query("INSERT INTO digital_development_attachment_bindings(attachment_id,source_id,bound_by) VALUES($1,$2,$3)",[file.id,source,actor.actorId]);
    (stepAttachments[stepId]??=[]).push(file.id);
   }
   const factId=await this.done(db,ledger,actor,t,at,"定位图确认",{taskId:input.taskId,note:input.note,
    artifactSetId:input.artifactSetId,artifactVersion:input.artifactVersion,documentVersion:t.version,attachmentIds:input.attachmentIds,stepAttachments});
   for(const successor of (await db.query<{task_id:string}>(`SELECT t.task_id FROM digital_production_task_dependencies d
     JOIN digital_production_tasks t USING(task_id) JOIN digital_production_task_access a USING(task_id)
     WHERE d.predecessor_id=$1 AND a.source_id=$2 AND t.node_key='development_craft_dispatch' AND t.route_version=1`,[t.task_id,source])).rows)
    await ready(db,ledger,actor,source,successor.task_id,at);
   return {taskId:t.task_id,factId,state:"completed"};
  });
 }
 send(actor:Actor,source:string,input:z.infer<typeof initialCraftDispatchInput>,key:string){
  return this.command(actor,source,input,key,dispatch,async(db,ledger,t,at)=>{
   const step=(await initialCraftSteps(db,source,t.version)).find(row=>row.step_id===t.route_instance_id);
   const artifact=await originalArtifact(db,source,t.version);
   const proof=artifact?await positioningFact(db,source,artifact):null;
   if(!step||!proof)return conflict("相应裁片和当前纸样的定位图尚未形成");
   const arranged=await this.actorForStep(db,t,step.step_id,true);
   if(!arranged?.worker)return conflict("本道尚无有效办理人，请开发文员在原委派页安排");
   const assigned=await db.query(`UPDATE digital_quotation_documents q SET assignments=(SELECT jsonb_agg(CASE WHEN elem->>'rowId'=$2
        THEN jsonb_set(elem,'{priceAssigneeId}',to_jsonb($3::text)) ELSE elem END ORDER BY ord)
      FROM jsonb_array_elements(q.assignments) WITH ORDINALITY AS rows(elem,ord)),updated_at=CURRENT_TIMESTAMP
    WHERE q.quote_id=$1 AND q.source_id=$4 AND q.production_order_id IS NULL
     AND (SELECT count(*) FROM jsonb_array_elements(q.assignments) e WHERE e->>'rowId'=$2 AND e->>'priceRole'='pattern_room_worker')=1`,
   [step.quote_id,step.quote_row_id,arranged.worker,source]);
   if(assigned.rowCount!==1)return conflict("原开发报价行已经变化");
   const factId=await this.done(db,ledger,actor,t,at,"发工艺",{stepId:step.step_id,positionFactId:proof.fact_id,craftExecution:input.craftExecution,note:input.note});
   const attempt=randomUUID(),kind=step.kind==="embroidery"?"development_embroidery":"development_printing";
   const work=await createNativeBoardTask(db,ledger,actor,source,attempt,1,kind,"pattern_room_worker",arranged.worker,t.task_id,at);
   await db.query(`INSERT INTO digital_development_craft_attempts(attempt_id,step_id,attempt_no,work_task_id,price_choice)
    VALUES($1,$2,0,$3,'initial')`,[attempt,step.step_id,work]);
   await db.query("INSERT INTO digital_development_craft_task_positions(task_id,attempt_id,phase) VALUES($1,$2,'work')",[work,attempt]);
   if(!await ready(db,ledger,actor,source,work,at))return conflict("本道经办人或实际派工条件已变化");
   return {taskId:t.task_id,workTaskId:work,stepId:step.step_id,attemptId:attempt,factId};
  });
 }
}
