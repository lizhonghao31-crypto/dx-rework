import type {PoolClient} from "pg";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";

export type NativeBoardTask={task_id:string;state:"ready"|"pending"|"completed";route_instance_id:string;route_version:number;
 version:number;document:unknown;design_style_no:string;customer_code:string|null;board_brief:unknown;
 native_round_id:string;native_order_id:string;material_task_id:string};
export type NativeBoardKind="development_pattern"|"development_cutting"|"development_sewing"|"development_tail_check";
const roles={development_pattern:"pattern_room_worker",development_cutting:"pattern_room_worker",
 development_sewing:"pattern_room_worker",development_tail_check:"pattern_room_tail_inspector"} as const;
const absent=():never=>{throw new ApplicationError("NOT_FOUND","本轮制作资料不在本人原任务权限内",404);};
export async function nativeBoardTask(db:PoolClient,actor:TrustedActorContext,source:string,taskId:string,kind:NativeBoardKind,lock:boolean){
  const role=roles[kind];
  if(!actor.authorizationCapabilities?.includes("todo:view")||!actor.actorRoles.includes(role))return absent();
  const rows=(await db.query<NativeBoardTask>(`SELECT t.task_id,t.state,t.route_instance_id,t.route_version,r.document_version version,
    r.document,r.board_brief,r.native_round_id,r.native_order_id,r.material_task_id,s.design_style_no,s.customer_code
    FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id)
    JOIN digital_production_sources s ON s.source_id=a.source_id
    JOIN digital_development_rounds r ON r.source_id=s.source_id AND r.round_number=t.route_version AND r.route_id=t.route_instance_id
    JOIN digital_development_pattern_links l ON l.source_id=s.source_id AND l.order_id=r.native_order_id
    JOIN pattern_room_rounds pr ON pr.round_id=r.native_round_id AND pr.order_id=r.native_order_id AND pr.cancelled_at IS NULL
    JOIN pattern_room_orders po ON po.order_id=r.native_order_id AND po.deleted_at IS NULL
    WHERE a.source_id=$1 AND a.task_id=$2 AND a.assignee_id=$3 AND a.task_kind=$4 AND t.node_key=$4 AND a.required_role=$5
      AND a.production_order_id IS NULL AND t.occurrence=1 AND t.state IN ('ready','completed')
    ${lock?"FOR UPDATE OF s,a,t":""}`,[source,taskId,actor.actorId,kind,role])).rows;
  if(rows.length!==1||!await firstDevelopmentActiveRole(db,actor.actorId,role,lock))return absent();
  return rows[0]!;
}

export async function nativeBoardTaskKind(db:Pick<PoolClient,"query">,source:string,taskId:string){
 return (await db.query<{kind:NativeBoardKind}>(`SELECT a.task_kind kind FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id)
   JOIN digital_development_rounds r ON r.source_id=a.source_id AND r.round_number=t.route_version AND r.route_id=t.route_instance_id
   WHERE a.source_id=$1 AND a.task_id=$2 AND a.production_order_id IS NULL AND a.task_kind IN
    ('development_pattern','development_cutting','development_sewing','development_tail_check')`,[source,taskId])).rows[0]?.kind;
}
