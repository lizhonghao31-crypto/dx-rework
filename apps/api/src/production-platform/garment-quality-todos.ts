import {appendSelectedTodoAsync,type TodoSelectionKey,type TodoProjection} from '../todos/selection.js';
import {todoSlaTiming} from '../todos/sla-presentation.js';
import {ContextBusinessClock} from '../acceptance-clock/business-time.js';
import type {BusinessClock} from '@dx-rework/domain/business-clock';
import type {Pool,PoolClient} from 'pg';
import type {TodoResponse} from '@dx-rework/contracts';
import type {TrustedActorContext} from '../tools/repositories.js';
import {readGarmentReceipts} from './garment-receipt-source.js';
import {todoContentToken} from '../todos/content-reads.js';

export async function garmentQualityTodos(db:Pick<Pool|PoolClient,'query'>,actor:TrustedActorContext,clock:BusinessClock=new ContextBusinessClock(db as Pool),projection?:TodoProjection):Promise<TodoResponse[]>{
 if(!actor.actorRoles.some(role=>role==='quality_control'||role==='root_superuser'))return [];
 const records=await readGarmentReceipts(db,actor,{forTodos:true,...(projection?.todoId?{todoId:projection.todoId}:{})});
 const result:TodoResponse[]=[];
 for(const row of records){
  // Only the original registration can own a task. Legacy receipts without
  // that event are still accessible in the directory.
  if(!row.orderId||!row.todoId||!row.canRecord||row.inspected)continue;
  const id=row.orderId,todoId=row.todoId;
  const arrival=row.receivedAt?new Date(row.receivedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
   :row.receivedDate?row.receivedDate+'（仅日期）':'时间待核';
  const selectionKey:TodoSelectionKey={
   todoId:row.todoId,contentToken:todoContentToken(['garment-quality',row.receiptId,row.quantityVersion]),
   taskTitle:row.eventId?'核对更正后的到仓检查范围':'办理成衣到仓质检',todoType:'business_action',
   category:'digital_garment_quality',sourceAction:'garment_receipt_registered',recipientUserId:actor.actorId,
   route:{routeName:'digital_production_closure',entityId:id,todoId:row.todoId,
    garmentQuality:{receiptId:row.receiptId,quantityVersion:row.quantityVersion}},
   dueAt:row.dueAt,status:'pending',orderContext:{
    reworkNo:null,orderNo:null,styleNo:row.designStyleNo,supplierName:row.factoryName,poNumbers:row.poNumber?[row.poNumber]:[],
    status:`${row.color||'颜色待核'} · 本批实收${row.quantity}件 · 到仓 ${arrival}`,updatedAt:row.createdAt,
   },unread:true,createdAt:row.createdAt};
  await appendSelectedTodoAsync(result,projection,selectionKey,async()=>{
   const asOf=(await clock.read({kind:'order',id})).now;
   return {...selectionKey,sourceEventId:todoId,entityType:'digital_production',
    entityId:id,requiredRole:'quality_control',requiredCapability:null,policyKey:null,
    timing:todoSlaTiming({dueAt:row.dueAt,warningAt:row.warningAt,enteredAt:row.receivedAt,asOf}),
    reminderCount:0,blockedReason:null,version:1,updatedAt:row.createdAt};
  },{sourceId:null,orderId:row.orderId});
 }
 return result;
}
