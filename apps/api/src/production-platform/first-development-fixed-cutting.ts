import {initialCraftSteps,prepareInitialCraftDispatch} from "./native-initial-craft-flow.js";
import {activateFirstDevelopmentSewing} from "./first-development-sewing-activation.js";
import {createHash,randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {DevelopmentDocumentSchema} from "@dx-rework/contracts/first-development-form";
import {
  DevelopmentCheckSchema,MATERIAL_CHECK_FIELDS,
} from "@dx-rework/contracts/first-development-material";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {nativeFirstDevelopmentScope} from "./first-development-publication.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";
import {verificationRows,type Stored} from "./first-development-material-rules.js";
import {technicalDocumentFingerprint} from "./first-development-paper.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

export const FixedCuttingCompleteSchema=z.object({
  taskId:z.uuid(),note:z.string().trim().max(1000),
  attachmentIds:z.array(z.uuid()).max(20),
}).strict();
type Input=z.infer<typeof FixedCuttingCompleteSchema>;
type Actor=TrustedActorContext;
type Receipt={taskId:string;state:"completed";nextTaskId:string};

const missing=():never=>{
  throw new ApplicationError("NOT_FOUND","任务不在本人原首轮授权范围",404);
};
const fail=(message:string):never=>{
  throw new ApplicationError("DEVELOPMENT_EXECUTION_CONFLICT",message,409);
};

export class FirstDevelopmentFixedCutting {
  constructor(private readonly pool:Pool,private readonly now=()=>new Date(),private readonly nativeSewing=false){}

  // 仅供已认证的本地可选路由分流。任务种类不可改，写事务仍重核。
  async ownCompletionKind(actor:Actor,source:string,taskId:string) {
    if(!actor.actorRoles.includes("pattern_room_worker") ||
       !actor.authorizationCapabilities?.includes("todo:view")) return missing();
    return (await this.pool.query<{task_kind:"development_pattern"|"development_cutting"}>(
      `SELECT a.task_kind FROM digital_production_task_access a
       JOIN digital_production_tasks t ON t.task_id=a.task_id
       WHERE a.source_id=$1 AND a.task_id=$2 AND a.assignee_id=$3
         AND a.production_order_id IS NULL AND a.required_role='pattern_room_worker'
         AND a.task_kind IN ('development_pattern','development_cutting')
         AND t.route_version=1 AND t.occurrence=1`,
      [source,taskId,actor.actorId],
    )).rows[0]?.task_kind ?? missing();
  }

  async complete(actor:Actor,source:string,input:Input,key:string):Promise<Receipt>{
    if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))
      throw new ApplicationError("VALIDATION_ERROR","缺少有效操作标识",400);
    if(!actor.actorRoles.includes("pattern_room_worker") ||
       !actor.authorizationCapabilities?.includes("todo:view")) return missing();

    const db=await this.pool.connect();
    const ledger=new TaskLifecycleRepository(db);
    try{
      await db.query("BEGIN");
      await ledger.holdLifecycleLock();
      const cut=(await db.query<{
        task_id:string;state:string;route_instance_id:string;clerk_id:string;
        version:number;document:unknown;has_sewing_edge:boolean;plan:{work?:Array<{id:string;dependsOn:string[]}>};
      }>(`SELECT t.task_id,t.state,t.route_instance_id,d.task_id AS clerk_id,
            d.version,d.document,p.input_snapshot->'work' @>
              '[{"id":"development_sewing","dependsOn":["development_cutting"]}]'::jsonb
              AS has_sewing_edge,p.input_snapshot AS plan
          FROM digital_production_sources s
          JOIN digital_development_documents d USING(source_id)
          JOIN digital_development_first_publications f USING(source_id)
          JOIN audit_events e ON e.id=f.event_id
          JOIN digital_order_time_plan_versions p ON p.source_id=s.source_id AND p.revision=1
          JOIN digital_production_task_access a ON a.source_id=s.source_id
          JOIN digital_production_tasks t ON t.task_id=a.task_id
          JOIN digital_production_tasks c ON c.task_id=d.task_id
            AND c.route_instance_id=t.route_instance_id AND c.route_version=1
          WHERE s.source_id=$1 AND t.task_id=$2 AND a.assignee_id=$3
            AND a.production_order_id IS NULL AND a.required_role='pattern_room_worker'
            AND a.task_kind='development_cutting' AND t.route_version=1 AND t.occurrence=1
            AND d.status='published' AND e.action='digital_development_first_published'
            AND e.entity_id=s.source_id::text AND e.after_state->>'workflowScope'=$4
          FOR UPDATE OF s,d,t,a`,
        [source,input.taskId,actor.actorId,nativeFirstDevelopmentScope],
      )).rows[0] ?? missing();
      if(!await firstDevelopmentActiveRole(db,actor.actorId,"pattern_room_worker",true))
        return missing();

      const command=`development-execution:${source}:complete-fixed-cutting`;
      const hash=createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const prior=await ledger.readReceipt(actor.actorId,command,key);
      if(prior){
        if(prior.payload_hash!==hash) fail("原操作标识不能用于不同内容");
        await db.query("COMMIT");
        return prior.response as Receipt;
      }

      const doc=DevelopmentDocumentSchema.parse(cut.document);
      const craft=await initialCraftSteps(db,source,cut.version);
      const graph=new Map(cut.plan.work?.map(row=>[row.id,row.dependsOn])??[]);
      const craftPath=craft.length>0&&craft.every((step,i)=>graph.get("development_craft:"+step.step_key)?.includes(
        i===0?"development_cutting":"development_craft:"+craft[i-1]!.step_key))&&
        graph.get("development_sewing")?.includes("development_craft:"+craft[craft.length-1]!.step_key);
      if(cut.state!=="ready" || (doc.craft!=="无"&&!craft.length) ||
         !["免洗","外洗"].includes(doc.washing) || !(cut.has_sewing_edge||craftPath))
        fail("当前不是可办理的原首轮固定裁板及车板路线");
      if(input.attachmentIds.length) fail("本地验证未接裁板图片办理，不能代用纸样附件");

      await assertNativeDevelopmentCutHandoff(db,source,cut,doc);
      const existing=await db.query(`SELECT 1 FROM digital_production_tasks
        WHERE route_instance_id=$1 AND route_version=1 AND occurrence=1
          AND node_key='development_sewing'`,[cut.route_instance_id]);
      if(existing.rowCount) fail("本轮已有车板节点，请核对原操作，不重建任务");

      const at=this.now().toISOString();
      const event=(taskId:string,kind:string,payload:unknown)=>
        ledger.appendEvent({actorId:actor.actorId,taskId,resource:{kind:"source",id:source},
          kind,occurredAt:at,quality:"现场登记",payload,corrects:null});
      if(!await ledger.setCondition(cut.task_id,"business_recorded",true,at) ||
         !await ledger.conditionsReady(cut.task_id,true)) fail("原裁板完成条件未齐");
      await db.query(`INSERT INTO digital_development_execution_facts
        (fact_id,source_id,task_id,kind,payload,actor_id,recorded_at)
        VALUES($1,$2,$3,'裁板完成',$4,$5,$6)`,
        [randomUUID(),source,cut.task_id,JSON.stringify(input),actor.actorId,at]);
      await event(cut.task_id,"completed",{note:input.note});
      await ledger.markCompleted(cut.task_id,at,"现场登记");

      const firstCraft=craft[0];
      if(firstCraft){
        const nextTaskId=await prepareInitialCraftDispatch(db,ledger,actor,source,cut.version,firstCraft,cut.task_id,at);
        const result:Receipt={taskId:cut.task_id,state:"completed",nextTaskId};
        await ledger.appendReceipt(actor.actorId,command,key,hash,result);
        await db.query("COMMIT");return result;
      }
      const nextTaskId=randomUUID();
      const planned=this.nativeSewing?(await db.query<{assignee:string|null}>(`
        SELECT entries->>'development_sewing' AS assignee FROM digital_development_round_arrangements
        WHERE source_id=$1 AND round_number=1 AND document_version=$2 FOR SHARE`,[source,cut.version])).rows[0]?.assignee:null;
      const assignee=planned&&await firstDevelopmentActiveRole(db,planned,"pattern_room_worker",true)&&
        (await db.query(`SELECT 1 FROM business_people WHERE app_user_id=$1 AND active AND person_type='internal'
          AND todo_user_has_direct_role(app_user_id,'pattern_room_worker','pattern_room:orders:complete') FOR SHARE`,[planned])).rows.length===1?planned:null;
      await db.query(`INSERT INTO digital_production_task_access
        (task_id,source_id,task_kind,required_role,assignee_id,created_by)
        VALUES($1,$2,'development_sewing','pattern_room_worker',$3,$4)`,
        [nextTaskId,source,assignee,actor.actorId]);
      await ledger.insertTask(nextTaskId,"development_sewing",cut.route_instance_id,1,1);
      await ledger.addPredecessor(nextTaskId,cut.task_id);
      await ledger.addCondition(nextTaskId,"business_recorded","completion");
      for(const name of ["handover_received","materials_ready","pattern_assignment_ready"])
        await ledger.addCondition(nextTaskId,name,"activation");
      await event(nextTaskId,"created",{predecessor:cut.task_id});
      // 无工艺转交的原路线，裁板实际完成已形成交出事实。
      // 另外两个激活条件保持未满足，不 markReady。
      if(!await ledger.setCondition(nextTaskId,"handover_received",true,at))
        fail("原车板交接条件未写入");
      await event(nextTaskId,"condition",{condition:"handover_received",satisfied:true,
        note:"本轮实际裁板完成并交车板"});
      if(assignee)await activateFirstDevelopmentSewing(db,ledger,actor,source,nextTaskId,at);
      const result:Receipt={taskId:cut.task_id,state:"completed",nextTaskId};
      await ledger.appendReceipt(actor.actorId,command,key,hash,result);
      await db.query("COMMIT");
      return result;
    }catch(error){
      await db.query("ROLLBACK");
      throw error;
    }finally{db.release();}
  }
}

export async function assertNativeDevelopmentCutHandoff(
  db:PoolClient,source:string,
  cut:{task_id:string;route_instance_id:string;clerk_id:string;version:number},
  doc:z.infer<typeof DevelopmentDocumentSchema>,
){
  // 两条原依赖必须接实：裁板 ← 纸样 ← 本轮核料。
  // 用纸样完工事实里实际交出的不可变成果，不借最新草稿或尺寸复核。
  const paper=await db.query(`SELECT p.task_id
    FROM digital_production_task_dependencies edge
    JOIN digital_production_tasks p ON p.task_id=edge.predecessor_id
    JOIN digital_production_task_access a ON a.task_id=p.task_id
    JOIN digital_production_task_dependencies pe ON pe.task_id=p.task_id
    JOIN digital_production_task_conditions h ON h.task_id=edge.task_id
      AND h.condition_key='handover_received' AND h.satisfied
    JOIN digital_development_execution_facts f ON f.source_id=a.source_id
      AND f.task_id=p.task_id AND f.kind='纸样完成'
    JOIN digital_development_artifact_versions v ON v.source_id=a.source_id
      AND v.task_id=p.task_id AND v.artifact_set_id::text=f.payload#>>'{artifactRef,id}'
      AND v.version::text=f.payload#>>'{artifactRef,version}'
    WHERE edge.task_id=$1 AND a.source_id=$2 AND p.route_instance_id=$3
      AND pe.predecessor_id=$4 AND a.production_order_id IS NULL
      AND a.task_kind='development_pattern' AND p.route_version=1
      AND p.occurrence=1 AND p.state='completed'
      AND v.round_number=1 AND v.scope_ref='整款' AND v.status='published'
      AND v.document_version=$5 AND v.document_fingerprint=$6`,
    [cut.task_id,source,cut.route_instance_id,cut.clerk_id,cut.version,
     technicalDocumentFingerprint(doc)]);
  if(paper.rowCount!==1) fail("缺本轮原纸样完工或实际交出依据");

  const material=(await db.query<{applied_entries:Stored[];payload:unknown}>(`
    SELECT m.applied_entries,f.payload
    FROM digital_development_material_verifications m
    JOIN digital_production_tasks c USING(task_id)
    JOIN digital_production_task_access a USING(task_id)
    JOIN digital_development_execution_facts f ON f.task_id=m.task_id
      AND f.source_id=m.source_id AND f.kind='核配通过'
    WHERE m.source_id=$1 AND m.task_id=$2 AND m.round_number=1 AND m.document_version=$3
      AND m.applied_entries IS NOT NULL AND a.source_id=m.source_id
      AND a.task_kind='development_materials' AND a.production_order_id IS NULL
      AND c.route_instance_id=$4 AND c.route_version=1 AND c.state='completed'
      AND f.payload->>'expectedVerificationVersion'=m.version::text`,
    [source,cut.clerk_id,cut.version,cut.route_instance_id])).rows[0];
  if(!material) return fail("缺本轮已采用的核配通过事实");
  const check=DevelopmentCheckSchema.safeParse(material.payload);
  const rows=verificationRows(doc,material.applied_entries);
  if(!check.success || check.data.result!=="通过" ||
     rows.some(row=>row.usage==="pending"||row.invalidated.length))
    return fail("本轮原核料依据已变更或未齐");
  const used=rows.filter(row=>row.usage==="use");
  if(!used.some(row=>doc.materials.some(m=>m.materialId===row.materialId&&m.category==="主布")) ||
     used.length!==check.data.items.length ||
     used.some(row=>!check.data.items.some(item=>item.materialId===row.materialId &&
       MATERIAL_CHECK_FIELDS.every(field=>row[field]&&item[field]))))
    fail("本轮原核料和实物四项未齐");
}
