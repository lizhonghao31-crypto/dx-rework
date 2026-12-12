import {assertSourceCanContinue} from "./c3-resource-lifecycle.js";
import {createHash,randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {ApplicationError} from "../platform/errors.js";
import type {PatternRoomOrderService} from "../pattern-room/order-service.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {nativeFirstDevelopmentScope} from "./first-development-publication.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

export const NativeBoardConfirmationInput=z.object({taskId:z.uuid(),roundNumber:z.number().int().positive(),
  documentVersion:z.number().int().positive(),note:z.string().trim().min(1).max(1000)}).strict();
const missing=():never=>{throw new ApplicationError("NOT_FOUND","本轮原设计确认不在本人权限内",404);};
const conflict=(message:string):never=>{throw new ApplicationError("DEVELOPMENT_REVISION_CONFLICT",message,409);};
type Scope={task_id:string;state:"ready"|"completed";route_version:number;document_version:number;
  native_round_id:string;order_status:string;round_status:string;handed_over_at:Date|null;confirmed:boolean};

/** Resolve only the original confirmed tail, artifact and native work for the task's own round. */
export async function nativeBoardConfirmationScope(db:PoolClient,actor:TrustedActorContext,source:string,taskId:string,lock:boolean):Promise<Scope>{
  if(!actor.actorRoles.includes("sample_designer")||!actor.authorizationCapabilities?.includes("todo:view")||
    !await firstDevelopmentActiveRole(db,actor.actorId,"sample_designer",lock))return missing();
  const row=(await db.query<Scope>(`SELECT t.task_id,t.state,t.route_version,coalesce(br.document_version,d.version) document_version,
      r.round_id native_round_id,o.status order_status,r.status round_status,r.handed_over_at,
      EXISTS(SELECT 1 FROM digital_development_route_facts c WHERE c.source_id=s.source_id AND c.task_id=t.task_id
        AND c.route_version=t.route_version AND c.kind='最终设计确认' AND c.payload->>'nativeRoundId'=r.round_id::text) confirmed
    FROM digital_production_sources s JOIN digital_development_documents d USING(source_id)
    JOIN digital_development_first_publications p USING(source_id) JOIN audit_events e ON e.id=p.event_id
    JOIN digital_production_task_access a ON a.source_id=s.source_id JOIN digital_production_tasks t ON t.task_id=a.task_id
    LEFT JOIN digital_development_rounds br ON br.source_id=s.source_id AND br.round_number=t.route_version AND br.route_id=t.route_instance_id
    JOIN digital_development_pattern_links l ON l.source_id=s.source_id
    JOIN pattern_room_orders o ON o.order_id=l.order_id AND o.kind='pattern' AND o.deleted_at IS NULL
    JOIN digital_production_task_dependencies dep ON dep.task_id=t.task_id
    JOIN digital_production_tasks tail ON tail.task_id=dep.predecessor_id AND tail.route_version=t.route_version
       AND tail.route_instance_id=t.route_instance_id AND tail.node_key IN ('development_tail_check','development_patch_tail_check') AND tail.state='completed'
    JOIN digital_production_task_access ta ON ta.task_id=tail.task_id AND ta.source_id=s.source_id
    JOIN digital_development_route_facts tf ON tf.task_id=tail.task_id AND tf.source_id=s.source_id
       AND tf.route_version=t.route_version AND tf.kind='尾查通过'
    JOIN digital_development_artifact_versions inspected ON inspected.source_id=s.source_id AND inspected.round_number=t.route_version
       AND inspected.artifact_set_id::text=tf.payload#>>'{inspection,artifactRef,id}'
       AND inspected.version::text=tf.payload#>>'{inspection,artifactRef,version}'
       AND inspected.status='published' AND inspected.document_version=coalesce(br.document_version,d.version)
    JOIN digital_development_route_facts sf ON sf.source_id=s.source_id AND sf.route_version=t.route_version AND sf.kind IN ('车板完成','补做完成')
    JOIN digital_production_tasks sewing ON sewing.task_id=sf.task_id AND sewing.route_version=t.route_version
      AND sewing.route_instance_id=t.route_instance_id AND sewing.node_key IN ('development_sewing','development_patch') AND sewing.state='completed'
    JOIN digital_production_task_access sa ON sa.task_id=sewing.task_id AND sa.source_id=s.source_id
    JOIN pattern_room_rounds r ON r.order_id=o.order_id AND r.round_id::text=sf.payload->>'nativeRoundId' AND r.cancelled_at IS NULL
    LEFT JOIN LATERAL (SELECT d.native_round_id,i.previous_native_round_id FROM digital_development_patch_tasks pc
      JOIN digital_development_patch_tasks pt ON pt.issue_id=pc.issue_id AND pt.purpose='tail' AND pt.task_id=tail.task_id
      JOIN digital_development_patch_tasks pw ON pw.issue_id=pc.issue_id AND pw.purpose='work' AND pw.task_id=sewing.task_id
      JOIN digital_development_patch_issues i ON i.issue_id=pc.issue_id AND i.source_id=s.source_id AND i.round_number=t.route_version
      JOIN digital_development_patch_decisions d ON d.issue_id=i.issue_id AND d.decision='patch' AND d.native_round_id=r.round_id
      WHERE pc.task_id=t.task_id AND pc.purpose='confirmation') patch ON true
    WHERE s.source_id=$1 AND t.task_id=$2 AND s.created_by=$3 AND a.assignee_id=$3 AND a.production_order_id IS NULL
      AND a.task_kind='development_confirmation' AND a.required_role='sample_designer' AND t.occurrence=1
      AND ((tail.node_key='development_tail_check' AND sewing.node_key='development_sewing' AND sf.kind='车板完成') OR patch.native_round_id IS NOT NULL)
      AND t.state IN ('ready','completed') AND d.status='published' AND e.action='digital_development_first_published'
      AND e.entity_id=s.source_id::text AND e.after_state->>'workflowScope'=$4
      AND (t.route_version=1 AND EXISTS(SELECT 1 FROM digital_production_tasks origin
         WHERE origin.task_id=d.task_id AND origin.route_instance_id=t.route_instance_id AND origin.route_version=1
           AND origin.node_key='development_materials' AND origin.state='completed')
        OR br.native_order_id=o.order_id AND br.native_round_id=coalesce(patch.previous_native_round_id,r.round_id))
      AND (t.state='completed' OR o.current_round_id=r.round_id)
    ${lock?"FOR UPDATE OF s,a,t,o,r":""}`,[source,taskId,actor.actorId,nativeFirstDevelopmentScope])).rows;
  if(row.length!==1)return missing();
  return row[0]!;
}

export class NativeBoardConfirmation {
  constructor(private readonly pool:Pool,private readonly patterns:PatternRoomOrderService,private readonly now=()=>new Date()){}
  read(actor:TrustedActorContext,source:string,taskId:string){
    return this.tx(false,async db=>{
      const row=await nativeBoardConfirmationScope(db,actor,source,taskId,false);
      return {taskId,sourceId:source,roundNumber:row.route_version,documentVersion:row.document_version,
        confirmed:row.confirmed&&Boolean(row.handed_over_at),canConfirm:row.state==="ready"&&!row.confirmed&&
          row.order_status==="pending_confirmation"&&row.round_status==="pending_confirmation"};
    });
  }
  confirm(actor:TrustedActorContext,source:string,input:z.infer<typeof NativeBoardConfirmationInput>,key:string){
    if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))return conflict("缺少有效操作标识");
    return this.tx(true,async db=>{
      const ledger=new TaskLifecycleRepository(db);
      const row=await nativeBoardConfirmationScope(db,actor,source,input.taskId,true);
      const command=`development-execution:${source}:design-confirmation`;
      const hash=createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const prior=await ledger.readReceipt(actor.actorId,command,key);
      if(prior){
        if(prior.payload_hash!==hash)return conflict("原操作标识不能用于不同内容");
        return prior.response;
      }
      if(!prior)await assertSourceCanContinue(db,source);
      if(row.route_version!==input.roundNumber||row.document_version!==input.documentVersion||row.state!=="ready"||
        row.confirmed||row.order_status!=="pending_confirmation"||row.round_status!=="pending_confirmation")
        return conflict("原设计确认或打板执行已变化，请刷新");
      const at=this.now().toISOString(),payload={note:input.note,nativeRoundId:row.native_round_id,documentVersion:row.document_version};
      await db.query(`INSERT INTO digital_development_route_facts(fact_id,source_id,task_id,route_version,kind,payload,actor_id)
        VALUES($1,$2,$3,$4,'最终设计确认',$5,$6)`,[randomUUID(),source,input.taskId,row.route_version,JSON.stringify(payload),actor.actorId]);
      await this.patterns.confirmNativeDevelopmentSample(db,actor,source,input.taskId,row.native_round_id);
      if(!await ledger.setCondition(input.taskId,"business_recorded",true,at)||!await ledger.conditionsReady(input.taskId,true))
        return conflict("同轮原设计确认前置未齐");
      await ledger.markCompleted(input.taskId,at,"现场登记");
      await ledger.appendEvent({actorId:actor.actorId,taskId:input.taskId,resource:{kind:"source",id:source},kind:"completed",
        occurredAt:at,quality:"现场登记",payload,corrects:null});
      const result={taskId:input.taskId,sourceId:source,roundNumber:row.route_version,documentVersion:row.document_version,confirmed:true};
      await ledger.appendReceipt(actor.actorId,command,key,hash,result);
      return result;
    });
  }
  private async tx<T>(write:boolean,run:(db:PoolClient)=>Promise<T>){
    const db=await this.pool.connect();
    try{
      await db.query(write?"BEGIN":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      if(write)await new TaskLifecycleRepository(db).holdLifecycleLock();
      const value=await run(db);await db.query("COMMIT");return value;
    }catch(error){await db.query("ROLLBACK");throw error;}
    finally{db.release();}
  }
}
