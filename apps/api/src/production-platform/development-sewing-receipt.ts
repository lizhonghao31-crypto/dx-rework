import {isNativeRootSewingRecipient} from './development-native-recipient.js';
import type {PoolClient} from 'pg';
import {isWorkbenchBoardContinuation} from './development-workbench-board-brief.js';

type Receipt={assigneeId:string|null;status:'waiting'|'received'|'inactive'};
type Row={task_id:string;assignee_id:string|null;source_id:string;route_version:number;latest:number;received:boolean;available:boolean;qualified:boolean};

/** Only the original system handoff from craft confirmation requires this action.
 * Material and price readiness gate sewing, not physical receipt of the pieces.
 * Use the caller's snapshot (or locked command transaction), never write on read. */
export async function sewingReceipts(db:Pick<PoolClient,'query'>,ids:readonly string[]){
 const receipts=new Map<string,Receipt>();
 if(!ids.length)return receipts;
 // Plain tasks (including historical workflows without a development document)
 // must not depend on development rounds or order-time enrollment.
 const routed=(await db.query<{task_id:string}>(`SELECT DISTINCT task_id FROM digital_production_task_events
  WHERE task_id=ANY($1::uuid[]) AND event_kind='system_route'`,[ids])).rows;
 if(!routed.length)return receipts;
 const rows=(await db.query<Row>(`SELECT t.task_id,a.assignee_id,a.source_id,t.route_version,c.satisfied AS received,
   coalesce((SELECT max(r.round_number) FROM digital_development_rounds r WHERE r.source_id=a.source_id),1) AS latest,
   t.state='pending' AND coalesce(l.state,'active')='active' AND NOT c.satisfied
    AND (NOT coalesce(s.order_time_managed,false) OR NOT EXISTS(SELECT 1 FROM digital_order_time_subjects subject
     WHERE subject.resource_kind='source' AND subject.source_id=a.source_id AND NOT subject.effective)) AS available,
    EXISTS(SELECT 1 FROM app_users u
     JOIN user_role_assignments roles ON roles.user_id=u.id AND roles.role_code=a.required_role AND roles.revoked_at IS NULL
     JOIN business_roles role ON role.role_code=roles.role_code AND role.enabled
     WHERE u.id=a.assignee_id AND u.enabled AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)
      AND EXISTS(SELECT 1 FROM identity_mappings i WHERE i.user_id=u.id AND i.active AND i.employed)) AS qualified
  FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
  JOIN digital_production_sources s ON s.source_id=a.source_id
  JOIN digital_production_task_conditions c ON c.task_id=t.task_id AND c.condition_key='handover_received'
  LEFT JOIN digital_production_resource_lifecycle l ON l.resource_kind='source' AND l.resource_id=a.source_id
  WHERE t.task_id=ANY($1::uuid[]) AND a.task_kind='development_sewing'`,[routed.map(row=>row.task_id)])).rows;
 for(const row of rows){
  const waiting=row.available&&row.assignee_id!==null&&
   (row.qualified||await isNativeRootSewingRecipient(db,row.source_id,row.assignee_id))&&
   (row.latest===row.route_version||
   await isWorkbenchBoardContinuation(db,row.source_id,row.route_version,row.latest));
  receipts.set(row.task_id,{assigneeId:row.assignee_id,status:row.received?'received':waiting?'waiting':'inactive'});
 }
 return receipts;
}
