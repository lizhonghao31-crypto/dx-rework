import type {Pool} from 'pg';
import type {TodoResponse} from '@dx-rework/contracts';
import type {TrustedActorContext} from '../tools/repositories.js';
import {isRootActor} from '../access/business-authority.js';
import {appendSelectedTodo,type TodoProjection,type TodoSelectionKey} from '../todos/selection.js';
import {todoContentToken} from '../todos/content-reads.js';
import {pendingReviews,costGrant,costRole} from './cost-review.js';

export async function costReviewTodos(db:Pool,actor:TrustedActorContext,projection?:TodoProjection){
 const result:TodoResponse[]=[];
 for(const row of await pendingReviews(db,actor,projection?.todoId)){
  const todoId=row.review_id,createdAt=row.submitted_at.toISOString();
  const selected:TodoSelectionKey={todoId,contentToken:todoContentToken([row.final?'cost-final':'cost-review',todoId]),
   taskTitle:row.final?`终审成本核价单 · ${row.style} · v${row.revision}`:`审核${'advance' in row?'预投料联系单':'成本核价单'} · ${row.style} · v${row.revision}`,
   todoType:'business_action',category:'cost_review',sourceAction:'cost_review',
   recipientUserId:actor.actorId,route:{routeName:'cost_review',entityId:todoId,todoId},dueAt:null,status:'pending',
   orderContext:{reworkNo:null,orderNo:row.number,styleNo:row.style,supplierName:null,status:row.final?'待伍云峰终审':'待审核',updatedAt:createdAt},unread:true,createdAt};
  appendSelectedTodo(result,projection,selected,()=>({...selected,sourceEventId:todoId,entityType:'cost_review',
   entityId:todoId,requiredRole:row.final?'owner_group':isRootActor(actor)?'root_superuser':costRole,requiredCapability:row.final?null:costGrant,
   policyKey:null,reminderCount:0,blockedReason:null,version:row.revision,updatedAt:createdAt}),{sourceId:row.source_id,orderId:null});
 }
 return result;
}
