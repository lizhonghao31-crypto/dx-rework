import {initialCraftSteps,initialCraftReceiptsComplete} from "./native-initial-craft-flow.js";
import {randomUUID} from "node:crypto";
import type {PoolClient} from "pg";
import {DevelopmentDocumentSchema} from "@dx-rework/contracts/first-development-form";
import {ApplicationError} from "../platform/errors.js";
import {OperationEventRepository,type TrustedActorContext} from "../tools/repositories.js";
import {assertNativeDevelopmentCutHandoff} from "./first-development-fixed-cutting.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";
import type {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

const conflict=(message:string):never=>{throw new ApplicationError("DEVELOPMENT_EXECUTION_CONFLICT",message,409);};
type NativeRound={order_id:string;round_id:string;order_status:string;round_status:string;round_type:string;
 category_id:string|null;price_version:number|null;agreed_amount:string|null;quantity:string|null;unit_price:string|null};

/** The first real sewing execution is the original linked board, not another assignment or wage segment. */
export async function activateFirstDevelopmentSewing(db:PoolClient,ledger:TaskLifecycleRepository,actor:TrustedActorContext,
 sourceId:string,taskId:string,at:string){
 const row=(await db.query<{assignee_id:string|null;route_instance_id:string;changed_by:string;manager_id:string|null;
  version:number;clerk_id:string;cut_id:string;document_version:number;document:unknown; }>(
  `SELECT a.assignee_id,t.route_instance_id,p.changed_by,p.manager_id,p.version,doc.task_id clerk_id,doc.version document_version,
    doc.document,cut.task_id cut_id
   FROM digital_production_task_access a JOIN digital_production_tasks t ON t.task_id=a.task_id
   JOIN digital_development_round_arrangements p ON p.source_id=a.source_id AND p.round_number=1
   JOIN digital_development_documents doc ON doc.source_id=a.source_id AND doc.status='published' AND doc.version=p.document_version
   JOIN digital_production_task_dependencies dep ON dep.task_id=t.task_id
   JOIN digital_production_tasks cut ON cut.task_id=dep.predecessor_id AND cut.route_instance_id=t.route_instance_id
     AND cut.node_key='development_cutting' AND cut.route_version=1 AND cut.occurrence=1 AND cut.state='completed'
   JOIN digital_production_task_access ca ON ca.task_id=cut.task_id AND ca.source_id=a.source_id AND ca.task_kind='development_cutting'
   JOIN digital_development_execution_facts fact ON fact.task_id=cut.task_id AND fact.source_id=a.source_id AND fact.kind='裁板完成'
   JOIN digital_production_task_conditions handover ON handover.task_id=t.task_id AND handover.condition_key='handover_received' AND handover.satisfied
   WHERE a.source_id=$1 AND t.task_id=$2 AND a.production_order_id IS NULL AND a.task_kind='development_sewing'
      AND a.required_role='pattern_room_worker' AND t.route_version=1 AND t.occurrence=1 AND t.state='pending'
      AND p.entries->>'development_sewing'=a.assignee_id::text FOR UPDATE OF a,t,p`,
  [sourceId,taskId])).rows;
 if(row.length!==1)conflict("缺本轮已完成的原裁板或原车板安排");
 const plan=row[0]!,worker=plan.assignee_id??conflict("缺原车板经办人");
 if(!await firstDevelopmentActiveRole(db,worker,"pattern_room_worker",true))conflict("车板岗位已失效");
 const document=DevelopmentDocumentSchema.parse(plan.document);
 if(!["免洗","外洗"].includes(document.washing)||((document.craft!=="无"||document.craftSteps?.length)&&
   (!((await initialCraftSteps(db,sourceId,plan.document_version)).length)||!await initialCraftReceiptsComplete(db,sourceId,plan.document_version))))conflict("本轮不属于已接入的整件车板路线");
 await assertNativeDevelopmentCutHandoff(db,sourceId,{task_id:plan.cut_id,route_instance_id:plan.route_instance_id,
  clerk_id:plan.clerk_id,version:plan.document_version},document);
 const rounds=(await db.query<NativeRound>(`SELECT o.order_id,r.round_id,o.status order_status,r.status round_status,
    r.round_type,r.category_id,r.price_version,r.agreed_amount,r.quantity,r.unit_price
   FROM digital_development_pattern_links l JOIN pattern_room_orders o ON o.order_id=l.order_id
   JOIN pattern_room_rounds r ON r.round_id=o.current_round_id AND r.order_id=o.order_id
   JOIN operation_events e ON e.entity_type='pattern_room_order' AND e.entity_id=o.order_id::text
     AND e.action='pattern_room.order.submitted' AND e.after_state->>'orderId'=o.order_id::text
     AND e.after_state->>'roundId'=r.round_id::text
     AND e.after_state#>>'{value,developmentSourceId}'=l.source_id::text
     AND e.after_state#>>'{value,developmentRound}'='1'
   WHERE l.source_id=$1 AND o.kind='pattern' AND o.deleted_at IS NULL FOR UPDATE OF o,r`,[sourceId])).rows;
 if(rounds.length!==1)conflict("原打板首轮不可核对");
 const native=rounds[0]!;
 if(native.order_status!=="pending_assignment"||native.round_status!=="pending_assignment"||native.round_type!=="initial"||
    !native.category_id||native.price_version==null||native.agreed_amount==null||native.quantity==null||native.unit_price==null)
   conflict("原打板已换轮或冻结执行价不齐");
 if((await db.query("SELECT 1 FROM pattern_room_segments WHERE round_id=$1",[native.round_id])).rowCount)
   conflict("原首轮已有执行段，不重复启动");
 const person=(await db.query<{person_id:string;display_name:string}>(`SELECT person_id,display_name FROM business_people
    WHERE app_user_id=$1 AND active AND person_type='internal'
      AND todo_user_has_direct_role(app_user_id,'pattern_room_worker','pattern_room:orders:complete') FOR SHARE`,[worker])).rows;
 if(person.length!==1)conflict("车板人没有唯一有效的原板房执行身份");
 const id=randomUUID();
 await db.query(`INSERT INTO pattern_room_segments(segment_id,round_id,segment_index,person_id,worker_user_id,worker_name,person_type,amount,started_at)
   VALUES($1,$2,1,$3,$4,$5,'internal',$6,$7)`,[id,native.round_id,person[0]!.person_id,worker,person[0]!.display_name,native.agreed_amount,at]);
 await db.query(`UPDATE pattern_room_rounds SET status='in_progress',assigned_at=$2,assigned_by=$3,supervisor_user_id=$4
   WHERE round_id=$1`,[native.round_id,at,plan.changed_by,plan.manager_id]);
 await db.query("UPDATE pattern_room_orders SET status='in_progress',version=version+1,updated_at=CURRENT_TIMESTAMP WHERE order_id=$1",[native.order_id]);
 const times=await db.query(`UPDATE pattern_room_node_times SET exited_at=$2,exit_reason='completed'
   WHERE round_id=$1 AND stage='pending_assignment' AND exited_at IS NULL`,[native.round_id,at]);
 if(times.rowCount!==1)conflict("原首轮派工记录不一致");
 await db.query("INSERT INTO pattern_room_node_times(node_id,round_id,stage,entered_at) VALUES($1,$2,'in_progress',$3)",[randomUUID(),native.round_id,at]);
 await new OperationEventRepository().append(db,actor,{action:"development.initial_execution_activated",entityType:"pattern_room_order",
  entityId:native.order_id,after:{sourceId,taskId,roundNumber:1,nativeRoundId:native.round_id,segmentId:id,workerUserId:worker,
    arrangedBy:plan.changed_by,planVersion:plan.version},reason:"原委派与前置齐备，沿本轮冻结执行价启动车板"});
 for(const condition of ["materials_ready","pattern_assignment_ready"]){
   if(!await ledger.setCondition(taskId,condition,true,at))conflict("原车板前置条件不存在");
   await ledger.appendEvent({actorId:actor.actorId,taskId,resource:{kind:"source",id:sourceId},
     kind:"condition",occurredAt:at,quality:"现场登记",payload:{condition,satisfied:true},corrects:null});
 }
 if(!await ledger.conditionsReady(taskId,false))conflict("原车板激活条件不齐");
 await ledger.markReady(taskId,at,"现场登记",null);
 await ledger.appendEvent({actorId:actor.actorId,taskId,resource:{kind:"source",id:sourceId},
   kind:"ready",occurredAt:at,quality:"现场登记",payload:{nativeRoundId:native.round_id,segmentId:id},corrects:null});
 return {orderId:native.order_id,roundId:native.round_id,segmentId:id};
}
