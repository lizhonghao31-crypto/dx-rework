import {receiptFactoryNames} from '../receiving/receipt-factory-names.js';
import {appendSelectedTodoAsync,type TodoSelectionKey,type TodoProjection} from '../todos/selection.js';
import {todoSlaTiming} from "../todos/sla-presentation.js";
import {ContextBusinessClock} from "../acceptance-clock/business-time.js";
import type {BusinessClock} from "@dx-rework/domain/business-clock";
import type {Pool,PoolClient} from 'pg';
import type {TodoResponse} from '@dx-rework/contracts';
import type {TrustedActorContext} from '../tools/repositories.js';
import {DigitalProductionAccessPolicy} from './access-policy.js';
import {garmentSlaEvidence} from './garment-sla-evidence.js';
import {todoContentToken} from '../todos/content-reads.js';
export async function garmentQualityTodos(db:Pick<Pool|PoolClient,'query'>,actor:TrustedActorContext,clock:BusinessClock=new ContextBusinessClock(db as Pool),projection?:TodoProjection):Promise<TodoResponse[]>{
 const policy=new DigitalProductionAccessPolicy(db);
 if(!actor.actorRoles.includes('root_superuser')&&(!actor.actorRoles.includes('quality_control')||!await policy.activeRole(actor.actorId,'quality_control')))return [];
 const records=(await db.query(`SELECT e.event_id,e.recorded_at,e.resource_id AS order_id,e.payload->>'receiptId' AS receipt_id,o.design_style_no,p.color,p.po_number
 FROM digital_production_task_events e JOIN digital_production_orders o ON o.production_order_id=e.resource_id
 JOIN digital_production_child_lines link ON link.module='receiving' AND link.child_line_key='record'
  AND link.production_order_id=o.production_order_id AND link.child_id::text=e.payload->>'receiptId'
 JOIN digital_production_po_lines p ON p.production_order_id=o.production_order_id AND p.line_id=link.line_id
 LEFT JOIN digital_production_resource_lifecycle l ON l.resource_kind='order' AND l.resource_id=o.production_order_id
 LEFT JOIN digital_production_resource_lifecycle sl ON sl.resource_kind='source' AND sl.resource_id=o.source_id
 WHERE ($1::uuid IS NULL OR e.event_id=$1) AND e.resource_kind='order' AND e.event_kind='garment_receipt_registered' AND coalesce(l.state,'active')='active' AND coalesce(sl.state,'active')='active'
 AND NOT EXISTS(SELECT 1 FROM digital_order_closures c WHERE c.production_order_id=o.production_order_id)`,[projection?.todoId??null])).rows;
 const result:TodoResponse[]=[];
 for(const id of new Set(records.map(r=>r.order_id))){
  if(!await policy.allowed(actor,'order',id,'technical'))continue;
  const state=await garmentSlaEvidence(db,id);
  const names=await receiptFactoryNames(db,state.quality.filter(r=>!r.inspected).map(r=>r.receiptId));
  for(const row of records.filter(r=>r.order_id===id)){
   const receipt=state.quality.find(r=>r.receiptId===row.receipt_id);if(!receipt||receipt.inspected)continue;
   const window=state.windows.find(w=>w.receiptId===receipt.receiptId),at=new Date(row.recorded_at).toISOString();
   const arrival=receipt.receivedAt
    ?new Date(receipt.receivedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
    :receipt.receivedDate?receipt.receivedDate+'（仅日期）':'时间待核';
   const selectionKey:TodoSelectionKey={todoId:row.event_id,contentToken:todoContentToken(['garment-quality',receipt.receiptId,receipt.quantityVersion]),taskTitle:receipt.priorInspection?'核对更正后的到仓检查范围':'办理成衣到仓质检',todoType:'business_action',category:'digital_garment_quality',sourceAction:'garment_receipt_registered',recipientUserId:actor.actorId,route:{
    routeName:'digital_production_closure',entityId:id,todoId:row.event_id,
    garmentQuality:{receiptId:receipt.receiptId,quantityVersion:receipt.quantityVersion},
   },dueAt:window?.deadline??null,status:'pending',orderContext:{
    reworkNo:null,orderNo:null,styleNo:row.design_style_no,supplierName:names.get(receipt.receiptId)??null,poNumbers:row.po_number?[row.po_number]:[],
    status:`${row.color||'颜色待核'} · 本批实收${receipt.quantity}件 · 到仓 ${arrival}`,updatedAt:at,
   },unread:true,createdAt:at};
  await appendSelectedTodoAsync(result,projection,selectionKey,async()=>{const time=await clock.read({kind:"order",id});return {...selectionKey,sourceEventId:row.event_id,entityType:'digital_production',entityId:id,requiredRole:'quality_control',requiredCapability:null,policyKey:null,timing:todoSlaTiming({dueAt:window?.deadline??null,warningAt:window?.warningAt??null,enteredAt:window?.startedAt??null,asOf:time.now}),reminderCount:0,blockedReason:null,version:1,updatedAt:at};},{sourceId:null,orderId:id});
  }
 }
 return result;
}
