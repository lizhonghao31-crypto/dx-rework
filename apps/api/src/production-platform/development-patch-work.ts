import type {PoolClient} from 'pg';
import type {TrustedActorContext} from '../tools/repositories.js';
import {appendSelectedTodo,type TodoSelectionKey,type TodoProjection} from '../todos/selection.js';
import {todoContentToken} from '../todos/content-reads.js';
import type {TodoResponse} from '@dx-rework/contracts';
import {technicalEvidenceAvailable,type TechnicalDB} from './development-technical-repository.js';
import {readTaskAccessForPage} from './journey-selection-access.js';
import {wholeOrderActiveSql} from './whole-order-visibility.js';

type ReturnedTail={
 issue_id:string;source_id:string;tail_task_id:string;round_number:number;created_at:Date;
 design_style_no:string;supervisor_id:string|null;supervisor_name:string|null;
};

// The original tail is finished. Only the undecided issue is outstanding.
// A vacant supervisor post leaves the board visible without assigning a substitute.
async function returnedTails(db:TechnicalDB,ids?:string[],issueId?:string){
 if(ids&&!ids.length||!await technicalEvidenceAvailable(db))return [];
 return (await db.query<ReturnedTail>(`SELECT i.issue_id,i.source_id,i.tail_task_id,i.round_number,i.created_at,
   s.design_style_no,u.id AS supervisor_id,u.display_name AS supervisor_name
  FROM digital_development_patch_issues i
  JOIN digital_development_technical_enrollments e USING(source_id)
  JOIN digital_production_sources s USING(source_id)
  JOIN digital_production_tasks t ON t.task_id=i.tail_task_id AND t.route_version=i.round_number AND t.state='completed'
  JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=i.source_id AND a.task_kind='development_tail_check'
  LEFT JOIN digital_production_resource_lifecycle l ON l.resource_kind='source' AND l.resource_id=i.source_id
  LEFT JOIN user_role_assignments r ON r.role_code='pattern_room_supervisor' AND r.revoked_at IS NULL
  LEFT JOIN app_users u ON u.id=r.user_id AND todo_user_has_direct_role(r.user_id,r.role_code,'pattern_room:orders:assign')
  WHERE coalesce(l.state,'active')='active' AND ${await wholeOrderActiveSql(db,'source','i.source_id')}
   AND NOT EXISTS(SELECT 1 FROM digital_development_patch_decisions d WHERE d.issue_id=i.issue_id)
   AND i.round_number=coalesce((SELECT max(round_number) FROM digital_development_rounds WHERE source_id=i.source_id),1)
   AND ($1::uuid[] IS NULL OR i.tail_task_id=ANY($1)) AND ($2::uuid IS NULL OR i.issue_id=$2)
  ORDER BY i.created_at,i.issue_id`,[ids??null,issueId??null])).rows;
}

export async function patchTriageTodos(db:PoolClient,actor:TrustedActorContext,issueId?:string){
 if(!actor.actorRoles.includes('pattern_room_supervisor'))return [];
 const rows=(await returnedTails(db,undefined,issueId)).filter(row=>row.supervisor_id===actor.actorId);
 const access=await readTaskAccessForPage(db,actor,rows.map(row=>row.tail_task_id));
 return rows.filter(row=>access.get(row.tail_task_id)?.technical&&access.get(row.tail_task_id)?.parentTechnical);
}

export function appendPatchTriage(result:TodoResponse[],projection:TodoProjection|undefined,rows:ReturnedTail[]){
 for(const row of rows){
  const at=new Date(row.created_at).toISOString(),id=row.issue_id;
  const key:TodoSelectionKey={
   todoId:id,sourceAction:'development_patch_triage',category:'digital_task',todoType:'business_action',
   taskTitle:'尾查退回待判定',recipientUserId:row.supervisor_id!,dueAt:null,status:'pending',createdAt:at,
   unread:true,contentToken:todoContentToken(['development_patch_triage',id,row.supervisor_id]),
   route:{routeName:'digital_production_task',entityId:row.tail_task_id,todoId:id,developmentRound:row.round_number},
   orderContext:{reworkNo:null,orderNo:null,styleNo:row.design_style_no,supplierName:null,status:'尾查退回待判定',updatedAt:at}
  };
  appendSelectedTodo(result,projection,key,()=>({...key,sourceEventId:id,entityType:'digital_task',entityId:row.tail_task_id,
   requiredRole:'pattern_room_supervisor',requiredCapability:null,policyKey:null,reminderCount:0,blockedReason:null,version:1,updatedAt:at}),
   {sourceId:row.source_id,orderId:null});
 }
}

// A pending, unowned patch is normal only while this very rework round awaits
// native assignment. Missing or invalid routing must still be reported.
async function patchDispatch(db:TechnicalDB,ids:string[]){
 if(!ids.length||!await technicalEvidenceAvailable(db))return [];
 return (await db.query<{task_id:string;order_id:string;routed:boolean}>(`SELECT p.task_id,o.order_id,
   EXISTS(SELECT 1 FROM rework_todos x WHERE x.dedupe_key='pattern-room:'||o.order_id||':'||r.round_id||':assignment'
    AND x.entity_type='pattern_room_order' AND x.entity_id=o.order_id::text AND x.category='pattern_room_assignment'
    AND x.status='pending' AND x.todo_type='business_action'
    AND todo_user_has_direct_role(x.recipient_user_id,'pattern_room_supervisor','pattern_room:orders:assign')) AS routed
  FROM digital_development_patch_tasks p JOIN digital_development_patch_issues i USING(issue_id)
  JOIN digital_development_patch_native_rounds n USING(issue_id)
  JOIN digital_development_pattern_links l USING(source_id)
  JOIN pattern_room_orders o USING(order_id)
  JOIN pattern_room_rounds r ON r.order_id=o.order_id AND r.round_id=o.current_round_id AND r.round_id=n.native_round_id
  JOIN digital_production_tasks t ON t.task_id=p.task_id AND t.route_version=i.round_number AND t.state='pending'
  JOIN digital_production_task_access a ON a.task_id=p.task_id AND a.source_id=i.source_id AND a.task_kind='development_patch'
  WHERE p.purpose='work' AND p.task_id=ANY($1::uuid[]) AND a.assignee_id IS NULL AND o.deleted_at IS NULL
   AND o.status='pending_assignment' AND r.status='pending_assignment' AND r.round_type='rework'`,[ids])).rows;
}

export async function routedPatchTasks(db:TechnicalDB,tasks:readonly {task_id:string;task_kind:string;state:string;assignee_id:string|null}[]){
 const ids=tasks.filter(t=>t.task_kind==='development_patch'&&t.state==='pending'&&!t.assignee_id).map(t=>t.task_id);
 return new Set((await patchDispatch(db,ids)).filter(row=>row.routed).map(row=>row.task_id));
}

export async function patchBoard(db:TechnicalDB,nodes:readonly {key:string;state:string;instanceId:string}[]){
 const tails=await returnedTails(db,nodes.filter(n=>n.key==='development_tail_check'&&n.state==='completed').map(n=>n.instanceId));
 const dispatch=await patchDispatch(db,nodes.filter(n=>n.key==='development_patch'&&n.state==='pending').map(n=>n.instanceId));
 return {tails:new Map(tails.map(row=>[row.tail_task_id,row])),dispatch:new Map(dispatch.map(row=>[row.task_id,row.order_id]))};
}
