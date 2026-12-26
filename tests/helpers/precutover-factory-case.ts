import type {DigitalOrder} from "@dx-rework/contracts/digital-production";
import type {BudgetDocument} from "@dx-rework/contracts/digital-budget";
import {TodoProjectionService} from '../../apps/api/src/todos/projection-service.js';
import {TodoService} from '../../apps/api/src/todos/service.js';
import {bindAdditionalMerchandisers} from '../../apps/api/src/sourcing/additional-merchandisers.js';
import type {Pool} from 'pg';
import {randomUUID} from 'node:crypto';
import type {CreateSourcingCase} from '@dx-rework/contracts';
import {linkNewDigitalChild} from '../../apps/api/src/production-platform/child-link-repository.js';
import {syncFactoryPoNumbers} from '../../apps/api/src/production-platform/po-factory-date-adapter.js';
import {OperationEventRepository,type TrustedActorContext} from '../../apps/api/src/tools/repositories.js';

// Historical warehouse samples already have a purchase and no automatic quote.
// Reproduce the original linked case before IE, never a new review or a new purchase.
// Subsequent IE, selection, approval, warehouse and contract operations are live.
export async function precutoverFactoryCase(pool:Pool,actor:TrustedActorContext,orderId:string,input:CreateSourcingCase,notify=false){
 const client=await pool.connect(),id=randomUUID(),reason='创建外发定价选厂询价';
 try{
  await client.query('BEGIN');
  const lines=input.lineItems.map((l,index)=>({...l,position:index+1,imageAttachmentId:null,externalUnitPrice:null}));
  const quantity=lines.reduce((a,l)=>a+l.quantity,0);
  await client.query('INSERT INTO sourcing_style_catalog(style_id,style_name,created_by) VALUES($1,$2,$3) ON CONFLICT(normalized_name) DO NOTHING',[randomUUID(),input.styleName,actor.actorId]);
  const styleId=(await client.query('SELECT style_id FROM sourcing_style_catalog WHERE normalized_name=lower(btrim($1))',[input.styleName])).rows[0].style_id;
  const event=await new OperationEventRepository().append(client,actor,{action:'sourcing.case.create',entityType:'sourcing_case',entityId:id,reason,
   after:{erpOrderId:id,erpOrderNo:id,styleId,styleName:input.styleName,gender:input.gender,lineItems:lines,orderQuantity:quantity,pricingOrigin:'ie',
    estimatedCutPieceSendDate:input.estimatedCutPieceSendDate,deliveryDate:input.deliveryDate,daxingUnitPriceRecorded:true,attachmentIds:input.attachmentIds,
    ...(input.additionalMerchandiserUserId?{additionalMerchandiserUserId:input.additionalMerchandiserUserId,additionalMerchandiserUserIds:[input.additionalMerchandiserUserId]}:{}),
    attachmentCount:input.attachmentIds.length,confirmedDuplicateStyles:[],processes:[],processItems:null,processDescription:null,crafts:[],laneKey:'garment_processing',status:'pending_ie_quote'}});
  await client.query(`INSERT INTO sourcing_cases(sourcing_case_id,erp_order_id,erp_order_no,style_no,lane_key,order_quantity,delivery_date,
    created_by,operation_event_id,request_id,creation_reason,daxing_unit_price,estimated_cut_piece_send_date,gender,style_id,style_name_snapshot,workflow_generation)
    VALUES($1::uuid,$1::uuid::text,$2,$3,'garment_processing',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'digital_production_v1')`,
    [id,id,lines[0]!.styleNo,quantity,input.deliveryDate,actor.actorId,event,actor.requestId,reason,input.daxingUnitPrice,input.estimatedCutPieceSendDate,input.gender,styleId,input.styleName]);
  if(input.additionalMerchandiserUserId)await bindAdditionalMerchandisers(client,id,[input.additionalMerchandiserUserId]);
  for(const l of lines)await client.query(`INSERT INTO sourcing_case_lines(sourcing_case_id,position,style_no,alternate_style_no,color,quantity,
   legacy_source,created_by,operation_event_id,request_id) VALUES($1,$2,$3,$4,$5,$6,false,$7,$8,$9)`,
   [id,l.position,l.styleNo,l.alternateStyleNo,l.color,l.quantity,actor.actorId,event,actor.requestId]);
  await client.query(`INSERT INTO sourcing_case_transitions(sourcing_transition_id,sourcing_case_id,sequence,from_status,to_status,
   business_action,transition_reason,actor_id,operation_event_id,request_id) VALUES($1,$2,1,NULL,'pending_ie_quote','created',$3,$4,$5,$6)`,
   [randomUUID(),id,reason,actor.actorId,event,actor.requestId]);
  if(input.attachmentIds.length){
   await client.query("SELECT set_config('dx_rework.sourcing_event_id',$1,true),set_config('dx_rework.sourcing_request_id',$2,true)",[event,actor.requestId]);
   await client.query("UPDATE attachments SET entity_type='sourcing_case',entity_id=$2,updated_at=now() WHERE attachment_id=ANY($1::uuid[])",[input.attachmentIds,id]);
  }
  await linkNewDigitalChild(client,{module:'sourcing',productionOrderId:orderId,childId:id,lines:lines.map(l=>({childLineKey:String(l.position),lineId:l.lineId!}))});
  await syncFactoryPoNumbers(client,id,input);
  if(notify)await new TodoProjectionService(new TodoService(pool)).actionableForAllAssignedRole(client,actor,{
   category:'sourcing_ie_quote',sourceEventId:event,sourceAction:'sourcing.case.create',entityType:'sourcing_case',entityId:id,
   requiredRole:'ie_reviewer',requiredCapability:'sourcing:price:quote',route:{routeName:'sourcing_detail',entityId:id},
   policyKey:'general',dedupeKey:`sourcing:${id}:ie_quote:1`});
  await client.query('COMMIT');
  return {value:{sourcingCaseId:id,status:'pending_ie_quote' as const}};
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}

export function previousProcurement(order:DigitalOrder,document:BudgetDocument, factoryDeliveryDate="2026-11-10"){
 return {gender:'男装' as const,styleName:document.productCategory,daxingUnitPrice:document.outsourcingUnitPrice,attachmentIds:[],
  lineItems:order.lines.map(line=>({lineId:line.lineId,factoryDeliveryDate,styleNo:line.formalStyleNo||line.formalPoNo||line.poNumber||undefined,
   alternateStyleNo:line.temporaryStyleNo||order.temporaryStyleNo||order.designStyleNo,color:line.color,quantity:line.sizes.reduce((n,s)=>n+s.quantity,0)}))};
}
