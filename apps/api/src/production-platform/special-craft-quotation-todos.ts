import {activeDevelopmentCraftPricingTarget} from './development-craft-pricing-target.js';
import type {CraftReworkPricing} from './secondary-craft-rework-basis.js';
import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {TodoResponse} from '@dx-rework/contracts';
import type {DigitalNotification} from '@dx-rework/contracts/digital-production-notifications';
import type {TrustedActorContext} from '../tools/repositories.js';
import {appendSelectedTodo,type TodoProjection,type TodoSelectionKey} from '../todos/selection.js';
import {todoContentToken} from '../todos/content-reads.js';
import {acceptanceIncludesNative,businessNow} from '../acceptance-clock/business-time.js';
import {DigitalProductionAccessPolicy} from './access-policy.js';
import type {AssembledQuotation} from './quotation-assembly.js';
import {bulkCraftQuoteOwnerStates} from './secondary-craft-quotation.js';
type DB=Pick<Pool|PoolClient,'query'>;
const key=(q:AssembledQuotation,id:string)=>`special-craft-quote:${q.quote_id}:${id}:${q.assembly!.rows[id]!.assignmentVersion??q.version}`;
const requoteKey=(id:string)=>`development-craft-requote:${id}`;
// A single business event can be read by all eligible users of the role.
// Re-check the role and scenario on read, including users added later.
async function notifyCraftRole(db:DB,eventId:string){
 const policy=new DigitalProductionAccessPolicy(db);
 const users=await db.query("SELECT DISTINCT user_id FROM user_role_assignments WHERE role_code='pattern_room_worker' AND revoked_at IS NULL");
 for(const {user_id:id} of users.rows)if(await policy.activeRole(id,'pattern_room_worker'))
  await db.query('INSERT INTO digital_production_notification_receipts(event_id,recipient_id,source_event_id) VALUES($1,$2,$1)',[eventId,id]);
}

export async function notifyDevelopmentCraftRequote(db:DB,quote:AssembledQuotation,rowId:string,reworkId:string,recordedAt:string){
 const assignment=quote.assignments.find(item=>item.rowId===rowId);
 if(assignment?.priceRole!=='pattern_room_worker')return;
 const event=(await db.query(`INSERT INTO digital_production_notification_events(event_id,source_key,todo_id,event_kind,created_at)
  VALUES($1,$2,$3,'special_craft_quotation',$4) ON CONFLICT(source_key) DO NOTHING RETURNING event_id`,[randomUUID(),requoteKey(reworkId),reworkId,recordedAt])).rows[0];
 if(event)await notifyCraftRole(db,event.event_id);
}

async function developmentCraftRequoteTodos(db:DB,actor:TrustedActorContext,projection:TodoProjection|undefined,result:TodoResponse[]){
 if(!(await db.query(`SELECT to_regclass('digital_development_craft_reworks') IS NOT NULL AS ready`)).rows[0]?.ready)return;
 const {rows}=await db.query<CraftReworkPricing&{created_at:Date;design_style_no:string;label:string;quote:AssembledQuotation}>(`SELECT
   r.rework_id,r.source_id,r.quote_row_id,r.version,r.created_at,r.task_id,r.step_id,r.document_round,r.document_version,
   r.original_decision_id,r.price_choice,r.price_restored_at,s.design_style_no,commercial.value->>'name' AS label,to_jsonb(q) AS quote
  FROM digital_development_craft_reworks r JOIN digital_production_sources s USING(source_id)
  JOIN digital_quotation_documents q ON q.quote_id=r.quote_id AND q.source_id=r.source_id
  JOIN LATERAL jsonb_array_elements(q.document->'rows') commercial ON commercial.value->>'rowId'=r.quote_row_id::text
  WHERE r.closed_at IS NULL AND r.price_choice='requote' AND r.price_restored_at IS NULL
   AND ($1::uuid IS NULL OR r.rework_id=$1) AND EXISTS(SELECT 1 FROM jsonb_array_elements(q.assignments) owner
     WHERE owner->>'rowId'=r.quote_row_id::text AND owner->>'priceRole'='pattern_room_worker')
   AND NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle life WHERE life.resource_kind='source' AND life.resource_id=r.source_id AND life.state<>'active')
   AND NOT EXISTS(SELECT 1 FROM digital_secondary_craft_quote_revisions v LEFT JOIN digital_secondary_craft_quote_decisions d USING(quote_id,row_id,revision)
    WHERE v.craft_rework_id=r.rework_id AND v.submitted AND (d.decision IS NULL OR d.decision='approved'))`,[projection?.todoId??null]);
 for(const row of rows){
  if(!await acceptanceIncludesNative(db,row.source_id)||!await activeDevelopmentCraftPricingTarget(db,row.quote,row))continue;
  const at=row.created_at.toISOString(),todoId=row.rework_id;
  const selected:TodoSelectionKey={todoId,contentToken:todoContentToken([requoteKey(todoId)]),taskTitle:`${row.label}重新报价`,todoType:'business_action',
   category:'digital_special_craft_quotation',sourceAction:'special_craft_quotation',recipientUserId:actor.actorId,
   route:{routeName:'digital_secondary_craft_source',entityId:row.source_id,todoId,craftRowId:row.quote_row_id},dueAt:null,status:'pending',
   orderContext:{reworkNo:null,orderNo:null,styleNo:row.design_style_no,supplierName:null,status:'待填写本次工艺单价',updatedAt:at},unread:true,createdAt:at};
  appendSelectedTodo(result,projection,selected,()=>({...selected,sourceEventId:todoId,entityType:'secondary_craft_quotation',entityId:row.quote_row_id,
   requiredRole:'pattern_room_worker',requiredCapability:null,policyKey:null,reminderCount:0,blockedReason:null,version:row.version,updatedAt:at}),{sourceId:row.source_id,orderId:null});
 }
}
/** Role inbox for bulk special craft. No synthetic
 * processing completion, financial approval, or external message is created. */
export async function notifySpecialCraftQuotes(db:DB,q:AssembledQuotation){
 if(!q.production_order_id||!q.assembly)return;
 for(const row of q.document.rows){
  const ref=q.assembly.rows[row.rowId],assignment=q.assignments.find(a=>a.rowId===row.rowId);
  if(ref?.stage!=='bulk'||!ref.craftRef||row.unitPrice!==''||assignment?.priceRole!=='pattern_room_worker')continue;
  const sourceKey=key(q,row.rowId),eventId=randomUUID();
  const event=(await db.query(`INSERT INTO digital_production_notification_events(event_id,source_key,todo_id,event_kind,created_at) VALUES($1,$2,$3,'special_craft_quotation',$4) ON CONFLICT(source_key) DO NOTHING RETURNING event_id`,[eventId,sourceKey,row.rowId,businessNow().toISOString()])).rows[0];
  if(event)await notifyCraftRole(db,event.event_id);
 }
}
export async function specialCraftQuotationTodos(db:DB,actor:TrustedActorContext,projection?:TodoProjection):Promise<TodoResponse[]>{
 if(!actor.actorRoles.includes('pattern_room_worker')||!await new DigitalProductionAccessPolicy(db).activeRole(actor.actorId,'pattern_room_worker'))return [];
 if(!(await db.query("SELECT to_regclass('digital_quotation_documents') AS relation")).rows[0]?.relation)return [];
 const quotes=(await db.query(`SELECT q.*,o.design_style_no FROM digital_quotation_documents q JOIN digital_production_orders o USING(production_order_id)
  WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(q.assignments) a WHERE a->>'priceRole'='pattern_room_worker')
  AND NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle l WHERE l.state<>'active' AND (l.resource_kind='order' AND l.resource_id=q.production_order_id OR l.resource_kind='source' AND l.resource_id=q.source_id))
  AND NOT EXISTS(SELECT 1 FROM digital_order_closures c WHERE c.production_order_id=q.production_order_id)`)).rows as Array<AssembledQuotation&{design_style_no:string;updated_at:Date}>;
 const result:TodoResponse[]=[];
 await developmentCraftRequoteTodos(db,actor,projection,result);
 for(const q of quotes){
  if(!q.assembly||!await acceptanceIncludesNative(db,q.production_order_id!))continue;
  const candidates=q.document.rows.filter(row=>{
   const ref=q.assembly!.rows[row.rowId],assignment=q.assignments.find(a=>a.rowId===row.rowId);
   return ref?.stage==='bulk'&&Boolean(ref.craftRef)&&assignment?.priceRole==='pattern_room_worker'
    &&(!projection?.todoId||projection.todoId===row.rowId);
  });
  const states=await bulkCraftQuoteOwnerStates(db,q,new Set(candidates.map(row=>row.rowId)));
  for(const row of candidates){
   const current=states.get(row.rowId);
   if(current?.state==='submitted'||current?.state==='approved'||row.unitPrice!==''&&current?.state!=='returned')continue;
   const at=new Date(q.updated_at).toISOString(),selection:TodoSelectionKey={todoId:row.rowId,contentToken:todoContentToken([key(q,row.rowId)]),taskTitle:`大货${row.name}报价`,todoType:'business_action',category:'digital_special_craft_quotation',sourceAction:'special_craft_quotation',recipientUserId:actor.actorId,route:{routeName:'digital_secondary_craft_order',entityId:q.production_order_id!,todoId:row.rowId,craftRowId:row.rowId},dueAt:null,status:'pending',orderContext:{reworkNo:null,orderNo:null,styleNo:q.design_style_no,supplierName:null,status:current?.state==='returned'?'工艺报价已退回，待本岗修改':'待填写本工艺单价',updatedAt:at},unread:true,createdAt:at};
   appendSelectedTodo(result,projection,selection,()=>({...selection,sourceEventId:row.rowId,entityType:'customer_quotation',entityId:q.quote_id,requiredRole:'pattern_room_worker',requiredCapability:null,policyKey:null,reminderCount:0,blockedReason:null,version:q.version,updatedAt:at}),{sourceId:q.source_id,orderId:q.production_order_id});
  }
 }
 return result;
}
export async function specialCraftQuotationNotification(db:DB,actor:TrustedActorContext,event:{event_id:string;todo_id:string|null;source_key?:string;created_at:Date|string}):Promise<DigitalNotification|null>{
 if(!event.todo_id)return null;
 const todo=(await specialCraftQuotationTodos(db,actor,{todoId:event.todo_id}))[0];
 if(!todo||todo.contentToken!==todoContentToken([event.source_key]))return null;
 return {eventId:event.event_id,title:todo.taskTitle!,actionable:true,route:todo.route,createdAt:new Date(event.created_at).toISOString()};
}
