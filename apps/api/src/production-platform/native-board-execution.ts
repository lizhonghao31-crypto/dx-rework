import {createHash,randomUUID} from "node:crypto";
import type {PoolClient,Pool} from "pg";
import type {z} from "zod";
import {DevelopmentDocumentSchema} from "@dx-rework/contracts/first-development-form";
import {TechnicalArtifactBodySchema} from "@dx-rework/contracts/first-development-paper";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {nativeBoardTask,nativeBoardTaskKind} from "./native-board-scope.js";
import {createNativeBoardTask} from "./native-board-revision.js";
import type {FixedCuttingCompleteSchema} from "./first-development-fixed-cutting.js";
import {technicalDocumentFingerprint} from "./first-development-paper.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

const conflict=(message:string):never=>{throw new ApplicationError("DEVELOPMENT_EXECUTION_CONFLICT",message,409);};
type Actor=TrustedActorContext;
export async function activateNativeBoardSewing(db:PoolClient,actor:Actor,nativeRoundId:string,at:string){
 const row=(await db.query<{task_id:string;source_id:string;round_number:number;assignee_id:string|null;worker:string;segment_id:string}>(`
   SELECT t.task_id,r.source_id,r.round_number,a.assignee_id,g.worker_user_id worker,g.segment_id
   FROM digital_development_rounds r JOIN pattern_room_orders o ON o.order_id=r.native_order_id
      AND o.current_round_id=r.native_round_id AND o.status='in_progress' AND o.deleted_at IS NULL
   JOIN pattern_room_rounds pr ON pr.round_id=r.native_round_id AND pr.order_id=o.order_id AND pr.status='in_progress'
      AND pr.agreed_amount IS NOT NULL AND pr.cancelled_at IS NULL
   JOIN pattern_room_segments g ON g.round_id=pr.round_id AND g.ended_at IS NULL AND g.amount=pr.agreed_amount
   JOIN digital_production_tasks t ON t.route_instance_id=r.route_id AND t.route_version=r.round_number
      AND t.node_key='development_sewing' AND t.state='pending'
   JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=r.source_id AND a.task_kind='development_sewing'
   JOIN digital_production_task_dependencies edge ON edge.task_id=t.task_id
   JOIN digital_production_tasks cut ON cut.task_id=edge.predecessor_id AND cut.route_version=r.round_number
      AND cut.route_instance_id=r.route_id AND cut.node_key='development_cutting' AND cut.state='completed'
   JOIN digital_development_execution_facts cf ON cf.task_id=cut.task_id AND cf.source_id=r.source_id AND cf.kind='裁板完成'
   WHERE r.native_round_id=$1 FOR UPDATE OF a,t,g`,[nativeRoundId])).rows;
 if(!row.length)return; // Original supervisor assignment and actual cutting may arrive in either order.
 if(row.length!==1)return conflict("原车板安排不是唯一有效执行段");
 const task=row[0]!;
 if(task.assignee_id&&task.assignee_id!==task.worker||!await firstDevelopmentActiveRole(db,task.worker,"pattern_room_worker",true))
   return conflict("复版车板不是原计件安排的有效工人");
 const ledger=new TaskLifecycleRepository(db),resource={kind:"source" as const,id:task.source_id};
 await db.query("UPDATE digital_production_task_access SET assignee_id=$2 WHERE task_id=$1",[task.task_id,task.worker]);
 if(!await ledger.setCondition(task.task_id,"pattern_assignment_ready",true,at)||!await ledger.conditionsReady(task.task_id,false))
   return conflict("复版车板前置未齐");
 await ledger.markReady(task.task_id,at,"现场登记",null);
 await ledger.appendEvent({actorId:actor.actorId,taskId:task.task_id,resource,kind:"ready",occurredAt:at,quality:"现场登记",
   payload:{roundNumber:task.round_number,nativeRoundId,segmentId:task.segment_id},corrects:null});
}

export class NativeBoardExecution{
 constructor(private readonly pool:Pool,private readonly now=()=>new Date()){}
 kind(source:string,taskId:string){return nativeBoardTaskKind(this.pool,source,taskId);}
 async completeCut(actor:Actor,source:string,input:z.infer<typeof FixedCuttingCompleteSchema>,key:string){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))return conflict("缺少有效操作标识");
  const db=await this.pool.connect(),ledger=new TaskLifecycleRepository(db);
  try{
   await db.query("BEGIN");await ledger.holdLifecycleLock();
   const task=await nativeBoardTask(db,actor,source,input.taskId,"development_cutting",true);
   const command=`development-execution:${source}:board-cutting-complete`,hash=createHash("sha256").update(JSON.stringify(input)).digest("hex");
   const prior=await ledger.readReceipt(actor.actorId,command,key);
   if(prior){
    if(prior.payload_hash!==hash)return conflict("原操作标识不能用于不同内容");
    await db.query("COMMIT");return prior.response;
   }
   if(task.state!=="ready"||input.attachmentIds.length)return conflict("原固定裁板当前不可办理，不能附加无关附件");
   const artifacts=(await db.query<{body:unknown;document_fingerprint:string}>(`
    SELECT v.body,v.document_fingerprint FROM digital_production_task_dependencies link
    JOIN digital_production_tasks p ON p.task_id=link.predecessor_id AND p.route_instance_id=$2 AND p.route_version=$3
      AND p.node_key='development_pattern' AND p.state='completed'
    JOIN digital_production_task_access a ON a.task_id=p.task_id AND a.source_id=$1 AND a.task_kind='development_pattern'
    JOIN digital_development_execution_facts f ON f.task_id=p.task_id AND f.source_id=$1 AND f.kind='纸样完成'
    JOIN digital_development_artifact_heads h ON h.source_id=$1 AND h.round_number=$3 AND h.scope_ref='整款'
    JOIN digital_development_artifact_versions v ON v.artifact_set_id=h.artifact_set_id AND v.version=h.published_version
      AND v.task_id=p.task_id AND v.document_version=$5 AND v.status='published'
      AND f.payload#>>'{artifactRef,id}'=v.artifact_set_id::text AND f.payload#>>'{artifactRef,version}'=v.version::text
    WHERE link.task_id=$4 FOR SHARE OF h`,[source,task.route_instance_id,task.route_version,task.task_id,task.version])).rows;
   if(artifacts.length!==1||artifacts[0]!.document_fingerprint!==technicalDocumentFingerprint(DevelopmentDocumentSchema.parse(task.document))||
     !TechnicalArtifactBodySchema.parse(artifacts[0]!.body).pltAttachmentIds.length)return conflict("请从本轮已发布的实际纸样三件套办理裁板");
   const at=this.now().toISOString(),resource={kind:"source" as const,id:source};
   if(!await ledger.setCondition(task.task_id,"business_recorded",true,at)||!await ledger.conditionsReady(task.task_id,true))
     return conflict("当前裁板的真实原前置未齐");
   await db.query(`INSERT INTO digital_development_execution_facts(fact_id,source_id,task_id,kind,payload,actor_id,recorded_at)
     VALUES($1,$2,$3,'裁板完成',$4,$5,$6)`,[randomUUID(),source,task.task_id,JSON.stringify(input),actor.actorId,at]);
   await ledger.markCompleted(task.task_id,at,"现场登记");
   await ledger.appendEvent({actorId:actor.actorId,taskId:task.task_id,resource,kind:"completed",occurredAt:at,quality:"现场登记",payload:{note:input.note},corrects:null});
   const nextTaskId=await createNativeBoardTask(db,ledger,actor,source,task.route_instance_id,task.route_version,"development_sewing","pattern_room_worker",null,task.task_id,at);
   await ledger.addCondition(nextTaskId,"pattern_assignment_ready","activation");
   await activateNativeBoardSewing(db,actor,task.native_round_id,at);
   const result={taskId:task.task_id,state:"completed",nextTaskId};
   await ledger.appendReceipt(actor.actorId,command,key,hash,result);
   await db.query("COMMIT");return result;
  }catch(e){await db.query("ROLLBACK");throw e;}finally{db.release();}
 }
}

/** The original priced board assignment activates its own source task only. */
export async function activateNativeTailPatch(db:PoolClient,actor:Actor,roundId:string,at:string){
 const rows=(await db.query<{task_id:string;source_id:string;worker_user_id:string}>(`SELECT t.task_id,i.source_id,g.worker_user_id
   FROM digital_development_patch_decisions decision JOIN digital_development_patch_issues i USING(issue_id)
   JOIN digital_development_patch_tasks p ON p.issue_id=i.issue_id AND p.purpose='work'
   JOIN digital_production_tasks t ON t.task_id=p.task_id AND t.node_key='development_patch' AND t.route_version=i.round_number AND t.state='pending'
   JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=i.source_id AND a.assignee_id IS NULL
   JOIN pattern_room_orders o ON o.order_id=i.native_order_id AND o.current_round_id=decision.native_round_id AND o.status='in_progress'
   JOIN pattern_room_rounds r ON r.round_id=o.current_round_id AND r.order_id=o.order_id AND r.status=o.status
   JOIN pattern_room_segments g ON g.round_id=r.round_id AND g.ended_at IS NULL AND g.amount=r.agreed_amount
   WHERE decision.native_round_id=$1 AND decision.decision='patch'
   FOR UPDATE OF a,t,g`,[roundId])).rows;
 if(rows.length!==1)return conflict("原补做任务和计件执行段不一致");
 const {task_id,source_id,worker_user_id}=rows[0]!,ledger=new TaskLifecycleRepository(db);
 if(!await firstDevelopmentActiveRole(db,worker_user_id,"pattern_room_worker",true)||
    !await ledger.setCondition(task_id,"pattern_assignment_ready",true,at)||!await ledger.conditionsReady(task_id,false))
   return conflict("原补做任务的岗位或前置失效");
 await db.query("UPDATE digital_production_task_access SET assignee_id=$2 WHERE task_id=$1",[task_id,worker_user_id]);
 await ledger.markReady(task_id,at,"现场登记",null);
 await ledger.appendEvent({actorId:actor.actorId,taskId:task_id,resource:{kind:"source",id:source_id},kind:"ready",
  occurredAt:at,quality:"现场登记",payload:{nativeRoundId:roundId,assigneeId:worker_user_id},corrects:null});
}
