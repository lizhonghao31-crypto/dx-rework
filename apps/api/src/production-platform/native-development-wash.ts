import {createHash,randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {DevelopmentDocumentSchema} from "@dx-rework/contracts/first-development-form";
import {TechnicalArtifactBodySchema,validTechnicalMeasurement} from "@dx-rework/contracts/first-development-paper";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext as Actor} from "../tools/repositories.js";
import {createNativeBoardTask} from "./native-board-revision.js";
import {nativeFirstDevelopmentScope} from "./first-development-publication.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

export const nativeWashKinds=["development_pre_wash_check","development_washing_dispatch","development_washing"] as const;
type Kind=typeof nativeWashKinds[number];
const [prewash,send,receive]=nativeWashKinds;
const absent=():never=>{throw new ApplicationError("NOT_FOUND","洗水不在本人原工作项范围",404);};
const fail=(message:string):never=>{throw new ApplicationError("DEVELOPMENT_WASH_CONFLICT",message,409);};
const base=z.object({taskId:z.uuid(),note:z.string().trim().max(2000)}).strict();
export const nativeWashClerkInput=base;
export const nativeWashPrecheckInput=base.extend({artifact:z.object({id:z.uuid(),version:z.number().int().positive()}).strict(),
 measurements:z.array(z.object({name:z.string().min(1).max(100),values:z.array(z.string().trim().max(32))}).strict()).min(1).max(100)});
type Scope={task_id:string;route_instance_id:string;state:string;node_key:Kind;source_id:string;version:number;document:unknown;
 style:string;sewing_id:string};
type Action=z.infer<typeof nativeWashPrecheckInput>|z.infer<typeof nativeWashClerkInput>;

export class NativeDevelopmentWash{
 constructor(private readonly pool:Pool,private readonly now=()=>new Date()){}
 private async scope(db:PoolClient,actor:Actor,source:string,id:string,lock=false){
  if(!actor.authorizationCapabilities?.includes("todo:view"))return absent();
  const r=(await db.query<Scope>(`SELECT t.task_id,t.route_instance_id,t.state,t.node_key,d.source_id,d.version,d.document,
     s.design_style_no AS style,sew.task_id AS sewing_id
   FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
   JOIN digital_development_documents d USING(source_id) JOIN digital_production_sources s USING(source_id)
   JOIN digital_development_first_publications p USING(source_id) JOIN audit_events e ON e.id=p.event_id
   JOIN digital_production_tasks sew ON sew.route_instance_id=t.route_instance_id AND sew.route_version=t.route_version
    AND sew.node_key='development_sewing' AND sew.state='completed'
   JOIN digital_development_route_facts f ON f.source_id=s.source_id AND f.task_id=sew.task_id AND f.route_version=1 AND f.kind='车板完成'
   WHERE s.source_id=$1 AND t.task_id=$2 AND a.assignee_id=$3 AND a.production_order_id IS NULL AND t.route_version=1
    AND d.status='published' AND d.document->>'washing'='外洗' AND a.task_kind=t.node_key
    AND (a.task_kind='development_pre_wash_check' AND a.required_role='pattern_room_tail_inspector'
     OR a.task_kind IN ('development_washing_dispatch','development_washing') AND a.required_role='development_clerk' AND a.assignee_id=(
       SELECT clerk.assignee_id FROM digital_production_task_access clerk
       WHERE clerk.task_id=d.task_id AND clerk.source_id=s.source_id AND clerk.required_role='development_clerk'))
    AND e.action='digital_development_first_published' AND e.entity_id=s.source_id::text AND e.after_state->>'workflowScope'=$4
   ${lock?"FOR UPDATE OF a,t,d":""}`,[source,id,actor.actorId,nativeFirstDevelopmentScope])).rows;
  const row=r.length===1?r[0]:null;
  if(!row)return absent();
  const role=row.node_key===prewash?"pattern_room_tail_inspector":"development_clerk";
  if(!actor.actorRoles.includes(role)||!await firstDevelopmentActiveRole(db,actor.actorId,role,lock))return absent();
  return row;
 }
 private async basis(db:PoolClient,t:Scope){
  const current=(await db.query<{id:string;version:number;body:unknown}>(`SELECT v.artifact_set_id id,v.version,v.body
   FROM digital_development_artifact_heads h JOIN digital_development_artifact_versions v
    ON v.artifact_set_id=h.artifact_set_id AND v.version=h.published_version AND v.status='published'
   WHERE h.source_id=$1 AND h.round_number=1 AND h.scope_ref='整款' AND v.document_version=$2`,[t.source_id,t.version])).rows[0];
  if(!current)return fail("缺原轮次已发布技术量度");
  return {artifact:{id:current.id,version:current.version},table:TechnicalArtifactBodySchema.parse(current.body).baseSizeTable};
 }
 async read(actor:Actor,source:string,id:string){
  const db=await this.pool.connect();try{
   const t=await this.scope(db,actor,source,id);
   return {taskId:id,sourceId:source,state:t.state,kind:t.node_key,style:t.style,canExecute:t.state==="ready",
    method:DevelopmentDocumentSchema.parse(t.document).washingMethod??"",basis:t.node_key===prewash?await this.basis(db,t):null};
  }finally{db.release();}
 }
 async complete(actor:Actor,source:string,input:Action,key:string,kind:Kind){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))throw new ApplicationError("VALIDATION_ERROR","缺少有效操作标识",400);
  const db=await this.pool.connect();try{
   await db.query("BEGIN");const ledger=new TaskLifecycleRepository(db);await ledger.holdLifecycleLock();
   const t=await this.scope(db,actor,source,input.taskId,true);
   if(t.node_key!==kind)return absent();
   const hash=createHash("sha256").update(JSON.stringify(input)).digest("hex"),cmd=`development-wash:${source}:${kind}`;
   const prior=await ledger.readReceipt(actor.actorId,cmd,key);
   if(prior){if(prior.payload_hash!==hash)return fail("原操作标识不能用于不同内容");await db.query("COMMIT");return prior.response;}
   if(t.state!=="ready")return fail("原洗水工作项尚未就绪或已办");
   let payload:Record<string,unknown>={note:input.note};
   if(kind===prewash){
    if(!("artifact" in input))return fail("缺本轮实际洗前量度");
    const {artifact,table}=await this.basis(db,t);
    if(artifact.id!==input.artifact.id||artifact.version!==input.artifact.version||input.measurements.length!==table.measurements.length||
       input.measurements.some((m,i)=>m.name!==table.measurements[i]?.name||m.values.length!==table.sizes.length||
         m.values.some(v=>!validTechnicalMeasurement(v,table.unit))))return fail("请按本轮原纸样依据填真实洗前量度");
    payload={...payload,inspection:{phase:"洗前",artifactRef:artifact,unit:table.unit,sizes:table.sizes,measurements:input.measurements}};
   }else{
    const required=kind===send?"洗前检查":"洗水送出";
    const priorFacts=(await db.query<{fact_id:string}>(`SELECT f.fact_id FROM digital_production_task_dependencies dep
      JOIN digital_production_tasks t ON t.task_id=dep.predecessor_id AND t.state='completed' AND t.route_instance_id=$3 AND t.route_version=1
      JOIN digital_development_route_facts f ON f.source_id=$2 AND f.task_id=t.task_id AND f.route_version=1 AND f.kind=$4
      WHERE dep.task_id=$1`,[t.task_id,source,t.route_instance_id,required])).rows;
    if(priorFacts.length!==1)return fail("缺本轮同单的上一笔实际洗水记录");
    payload={...payload,predecessorFactId:priorFacts[0]!.fact_id};
   }
   const at=this.now().toISOString(),fact=randomUUID(),resource={kind:"source" as const,id:source};
   if(!await ledger.setCondition(t.task_id,"business_recorded",true,at)||!await ledger.conditionsReady(t.task_id,true))
    return fail("洗水工作项前置未齐");
   const record=kind===prewash?"洗前检查":kind===send?"洗水送出":"洗水完成";
   await db.query(`INSERT INTO digital_development_route_facts(fact_id,source_id,task_id,route_version,kind,payload,actor_id)
    VALUES($1,$2,$3,1,$4,$5,$6)`,[fact,source,t.task_id,record,payload,actor.actorId]);
   await ledger.markCompleted(t.task_id,at,"现场登记");
   await ledger.appendEvent({actorId:actor.actorId,taskId:t.task_id,resource,kind:"completed",occurredAt:at,quality:"现场登记",payload:{factId:fact},corrects:null});
   const next=kind===prewash?send:kind===send?receive:"development_tail_check";
   const role=next==="development_tail_check"?"pattern_room_tail_inspector":"development_clerk";
   const clerk=(await db.query<{assignee_id:string|null}>(`SELECT a.assignee_id FROM digital_development_documents d
    JOIN digital_production_task_access a ON a.task_id=d.task_id AND a.source_id=d.source_id AND a.required_role='development_clerk'
    WHERE d.source_id=$1 AND d.version=$2`,[source,t.version])).rows[0]?.assignee_id;
   const assigned=role==="development_clerk"&&clerk&&await firstDevelopmentActiveRole(db,clerk,role,true)?clerk:null;
   const nextTaskId=await createNativeBoardTask(db,ledger,actor,source,t.route_instance_id,1,next,role,assigned,t.task_id,at);
   if(next==="development_tail_check"){
    await ledger.addPredecessor(nextTaskId,t.sewing_id);
    await ledger.addCondition(nextTaskId,"washing_finished","activation");
    await ledger.setCondition(nextTaskId,"washing_finished",true,at);
   }
   if(assigned&&await ledger.conditionsReady(nextTaskId,false)){
    await ledger.markReady(nextTaskId,at,"现场登记",null);
    await ledger.appendEvent({actorId:actor.actorId,taskId:nextTaskId,resource,kind:"ready",occurredAt:at,quality:"现场登记",payload:{factId:fact},corrects:null});
   }
   const result={taskId:t.task_id,nextTaskId,factId:fact};
   await ledger.appendReceipt(actor.actorId,cmd,key,hash,result);await db.query("COMMIT");return result;
  }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
 }
}
