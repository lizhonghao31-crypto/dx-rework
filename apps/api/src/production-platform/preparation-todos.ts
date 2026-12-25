import {accessoriesReady,productionReadiness} from './production-readiness-repository.js';
import {convertedPreorderJoinSql,currentDevelopmentMaterialsSql} from './development-current-materials.js';
import {wholeOrderActiveSql} from './whole-order-visibility.js';
import {appendSelectedTodo,type TodoSelectionKey,type TodoProjection} from '../todos/selection.js';
import type {Pool,PoolClient} from 'pg';
import type {TodoResponse} from '@dx-rework/contracts';
import type {TrustedActorContext} from '../tools/repositories.js';
import {acceptanceBusinessContext,acceptanceIncludesNative,businessNow,ContextBusinessClock} from '../acceptance-clock/business-time.js';
import {DigitalProductionAccessPolicy} from './access-policy.js';
import {preparationAvailable,preparationIso,preparationResponsibility,preparationHandoverCurrent,purchaseOutstanding,preparationInvestmentComplete,investedMaterialsSql,instructionInvestmentMaterials} from './preparation-material-repository.js';
import type {InstructionDocument} from '@dx-rework/contracts/production-instruction';
import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import {preparationMaterialLabels,type PreparationMaterialFact} from '@dx-rework/contracts/production-readiness';
import {developmentReadTables} from './development-amendment-repository.js';
import {materialInvestmentPlanTarget,materialInvestmentReminder} from './material-investment-reminder.js';
import {OrderTimePlanRepository} from './order-time-plan-repository.js';
import {digitalFormalPoNo,InitialCustomerOrderDraftSchema} from '@dx-rework/contracts/digital-production';
import {todoSlaTiming} from '../todos/sla-presentation.js';
import {todoContentToken} from '../todos/content-reads.js';
import {projectPreorderInvestmentApplicability,readPreorderApplicabilityProofs} from './preorder-investment-evidence.js';
type DB=Pick<Pool|PoolClient,'query'>;
/** Derived actions share native evidence. Reading or acknowledging them never completes work. */
export async function preparationWindowTodos(db:DB,actor:TrustedActorContext,projection?:TodoProjection,
 clockSource?:{database:Pool;transaction:PoolClient}):Promise<TodoResponse[]>{
 if(!actor.actorRoles.includes('order_merchandiser')||!await preparationAvailable(db)||!await new DigitalProductionAccessPolicy(db).activeRole(actor.actorId,'order_merchandiser'))return [];
 const rows=(await db.query(`SELECT w.*,o.design_style_no FROM digital_preparation_windows w JOIN digital_production_orders o USING(production_order_id)
  WHERE o.primary_merchandiser_id=$1 AND ($2::uuid IS NULL OR w.window_id=$2) AND NOT EXISTS(SELECT 1 FROM digital_preparation_instruction_events e WHERE e.production_order_id=w.production_order_id AND e.kind=CASE WHEN w.kind='draft' THEN 'draft_saved' ELSE 'published' END)
  AND NOT EXISTS(SELECT 1 FROM digital_order_closures c WHERE c.production_order_id=w.production_order_id)
  AND NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle l WHERE ((l.resource_kind='order' AND l.resource_id=o.production_order_id) OR (l.resource_kind='source' AND l.resource_id=o.source_id)) AND l.state<>'active')`,[actor.actorId,projection?.todoId??null])).rows;
 const result:TodoResponse[]=[];
 for(const r of rows){if(!await acceptanceIncludesNative(clockSource?.database??db,r.production_order_id,clockSource?.transaction))continue;const at=preparationIso(r.recorded_at)!;
  const selectionKey:TodoSelectionKey={todoId:r.window_id,contentToken:todoContentToken(['preparation-window',r.window_id]),taskTitle:r.kind==='draft'?'主料已到仓：完成制单草稿':'前提已齐：发布有效制单',todoType:'business_action',category:'digital_preparation_instruction',sourceAction:'preparation_window',recipientUserId:actor.actorId,requiredRole:'order_merchandiser',route:{routeName:'digital_production_instruction',entityId:r.production_order_id,todoId:r.window_id},dueAt:preparationIso(r.due_at),status:'pending',orderContext:{reworkNo:null,orderNo:null,styleNo:r.design_style_no,supplierName:null,status:'待订单跟单办理',updatedAt:at},unread:true,createdAt:at};
  appendSelectedTodo(result,projection,selectionKey,()=>({...selectionKey,sourceEventId:r.window_id,entityType:'digital_production',entityId:r.production_order_id,requiredRole:'order_merchandiser',requiredCapability:null,policyKey:null,reminderCount:0,blockedReason:businessNow().getTime()>new Date(r.due_at).getTime()?'原制单时限已逾期；不会因等待或补料重置':null,version:1,updatedAt:at}),{sourceId:null,orderId:r.production_order_id});
 }
 return result;
}
export async function preparationSupplement(db:DB,taskId:string){
 if(!await preparationAvailable(db))return null;
 const rows=(await db.query(`SELECT DISTINCT ON(r.kind) r.*,p.production_order_id FROM digital_bulk_work_ranges r JOIN digital_bulk_preparations p USING(preparation_id)
  WHERE r.task_id=$1 OR r.preparation_id IN (SELECT old.preparation_id FROM digital_bulk_preparations current_p JOIN digital_production_tasks current_t ON current_t.route_instance_id=current_p.preparation_id JOIN digital_bulk_preparations old ON old.preparation_id=current_p.clock_origin_preparation_id OR old.clock_origin_preparation_id=current_p.clock_origin_preparation_id WHERE current_t.task_id=$1 AND current_p.clock_origin_preparation_id IS NOT NULL) ORDER BY r.kind,r.occurred_at DESC,r.version DESC`,[taskId])).rows;
 const partial=rows.filter(r=>!r.complete&&r.pending_material_ids.length);if(!partial.length)return null;
 const orderId=partial[0].production_order_id;
 const state=await productionReadiness(db,orderId);
 const published=(await db.query<{document:InstructionDocument}>(`SELECT v.document FROM digital_instruction_documents d
  JOIN digital_instruction_versions v ON v.production_order_id=d.production_order_id AND v.version=d.published_version
  WHERE d.production_order_id=$1`,[orderId])).rows[0];
 const ready=await accessoriesReady(db,state,published?.document.accessories.map(row=>row.id)??[]);
 return {ranges:partial,context:state.context,ready,version:[partial.map(r=>[r.range_id,r.version]),state.revision]};
}
export async function preparationMaterialsTodos(db:DB,actor:TrustedActorContext,projection?:TodoProjection):Promise<TodoResponse[]>{
 if(!actor.actorRoles.some(r=>['warehouse_receiver','warehouse_supervisor'].includes(r))||!await preparationAvailable(db)||!await new DigitalProductionAccessPolicy(db).activeRole(actor.actorId,'warehouse_receiver'))return [];
 const tasks=(await db.query(`SELECT t.task_id,p.preparation_id,p.production_order_id FROM digital_bulk_preparations p JOIN digital_instruction_documents d ON d.production_order_id=p.production_order_id AND d.published_version=p.instruction_version
  JOIN digital_production_tasks t ON t.route_instance_id=p.preparation_id JOIN digital_production_task_access a USING(task_id)
  WHERE ($1::uuid IS NULL OR p.preparation_id=$1) AND a.task_kind='bulk_pattern' AND t.state NOT IN ('completed','cancelled') AND EXISTS(SELECT 1 FROM digital_bulk_work_ranges r WHERE r.task_id=t.task_id AND NOT r.complete)`,[projection?.todoId??null])).rows;
 const result:TodoResponse[]=[];
 for(const t of tasks){if(!await acceptanceIncludesNative(db,t.production_order_id))continue;const s=await preparationSupplement(db,t.task_id);if(!s||s.ready)continue;
  if((await preparationResponsibility(db,s.context)).warehouseWorkerId!==actor.actorId)continue;
  if((await db.query("SELECT 1 FROM digital_production_resource_lifecycle WHERE ((resource_kind='order' AND resource_id=$1) OR (resource_kind='source' AND resource_id=$2)) AND state<>'active' UNION ALL SELECT 1 FROM digital_order_closures WHERE production_order_id=$1",[t.production_order_id,s.context.sourceId])).rowCount)continue;
  const at=preparationIso(s.ranges.at(-1)!.occurred_at)!;
  const selectionKey:TodoSelectionKey={todoId:t.preparation_id,contentToken:todoContentToken(['preparation-materials',t.preparation_id,s.version]),taskTitle:'纸样唛架局部已做：核实并补齐待补辅料',todoType:'business_action',category:'digital_preparation_materials',sourceAction:'bulk_work_range',recipientUserId:actor.actorId,route:{routeName:'digital_bulk_preparation',entityId:t.production_order_id,todoId:t.preparation_id},dueAt:null,status:'pending',orderContext:{reworkNo:null,orderNo:null,styleNo:s.context.order.design_style_no,supplierName:null,status:'技术已标记待补料',updatedAt:at},unread:true,createdAt:at};
  appendSelectedTodo(result,projection,selectionKey,()=>({...selectionKey,sourceEventId:s.ranges[0].range_id,entityType:'digital_production',entityId:t.production_order_id,requiredRole:actor.actorRoles.includes('warehouse_supervisor')?'warehouse_supervisor':'warehouse_receiver',requiredCapability:null,policyKey:null,reminderCount:0,blockedReason:'只据真实补料记录办理，不替工厂签收，不重启技术原48小时',version:1,updatedAt:at}),{sourceId:null,orderId:t.production_order_id});
 }
 return result;
}

async function authorizedInvestmentRows(db:DB,actor:TrustedActorContext,completed:boolean,projection?:TodoProjection,
 observation?:{database:Pool;transaction?:PoolClient;scan?:true}){
 if(!actor.actorRoles.includes('order_merchandiser')||!await preparationAvailable(db)||!await new DigitalProductionAccessPolicy(db).activeRole(actor.actorId,'order_merchandiser'))return [];
 const tables=await developmentReadTables(db);
 const workbench=completed||projection?.merchandiserSelection===true;
 type Candidate={sourceId:string|null;orderId:string|null;styleNo:string;sourceCustomer:string|null;preorder:unknown;handoverId:string;handoverVersion:number;occurredAt:Date;handover:PreparationMaterialFact;
  documentVersion:number|null;roundNumber:number;materials:DevelopmentMaterial[]|null;instruction:InstructionDocument|null;instructionVersion:number|null;orderHandover:boolean;investment:PreparationMaterialFact|null};
 const preorderJoin=await convertedPreorderJoinSql(db,'res.source_id','pre');
 const rows=(await db.query<Candidate>(`WITH resources AS (
  SELECT s.source_id,o.production_order_id,o.primary_merchandiser_id,s.design_style_no,s.customer_code
  FROM digital_production_sources s LEFT JOIN digital_production_orders o ON o.source_id=s.source_id
  WHERE (o.production_order_id IS NULL OR o.primary_merchandiser_id=$1) AND ${await wholeOrderActiveSql(db,'source','s.source_id')}
  UNION ALL
  SELECT NULL,o.production_order_id,o.primary_merchandiser_id,o.design_style_no,NULL
  FROM digital_production_orders o WHERE o.source_id IS NULL AND o.primary_merchandiser_id=$1
 )
 SELECT res.source_id AS "sourceId",res.production_order_id AS "orderId",res.design_style_no AS "styleNo",coalesce(pre.document#>>'{customerOrderDraft,order,customerCode}',res.customer_code) AS "sourceCustomer",
  CASE WHEN $3 AND res.production_order_id IS NULL AND coalesce(pre.document,d.document)->'customerOrderDraft'->>'stage'='preorder'
   AND coalesce(pre.document,d.document)->'customerOrderDraft'->>'withOrder'='true' THEN coalesce(pre.document,d.document)->'customerOrderDraft'->'order' END AS preorder,
  h.record_id AS "handoverId",h.version AS "handoverVersion",h.occurred_at AS "occurredAt",
  h.body||jsonb_build_object('recordId',h.record_id,'version',h.version,'state',h.state,'scopeRef',h.scope_ref,
   'resource',jsonb_build_object('kind',h.resource_kind,'id',h.resource_id),'valid',true) AS handover,
  coalesce(r.document_version,d.version) AS "documentVersion",coalesce(r.round_number,1) AS "roundNumber",j.version AS "instructionVersion",
  (h.resource_kind='order' AND h.body->>'sourceDocumentVersion' IS NULL) AS "orderHandover",
  ${currentDevelopmentMaterialsSql('coalesce(r.document,d.document)','pre.document')} AS materials,j.document AS instruction,
  CASE WHEN i.record_id IS NOT NULL THEN i.body||jsonb_build_object('handoverMaterials',${investedMaterialsSql('i')},'state',i.state,'recordId',i.record_id,'recordedBy',i.actor_id,'version',i.version,'scopeRef',i.scope_ref,
   'resource',jsonb_build_object('kind',i.resource_kind,'id',i.resource_id),'quantities',coalesce(i.body->'quantities','[]'::jsonb),
   'valid',NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(i.body->'evidenceIds','[]'::jsonb)) f(id)
    WHERE NOT EXISTS(SELECT 1 FROM attachments a WHERE a.attachment_id::text=f.id AND a.status='ready'))) END AS investment
  FROM resources res
  LEFT JOIN ${tables.documents} d ON d.source_id=res.source_id
  ${preorderJoin}
  LEFT JOIN digital_instruction_documents j ON j.production_order_id=res.production_order_id AND j.version>0
  LEFT JOIN LATERAL (SELECT round.document,round.round_number,round.document_version FROM ${tables.rounds} round
   WHERE round.source_id=res.source_id ORDER BY round.round_number DESC LIMIT 1) r ON true
  JOIN LATERAL (SELECT native.* FROM digital_preparation_material_versions native
   WHERE native.kind='design_handover' AND native.scope_ref='whole'
    AND (native.resource_kind='source' AND native.resource_id=res.source_id OR native.resource_kind='order' AND native.resource_id=res.production_order_id)
   ORDER BY (native.resource_kind='order') DESC,native.recorded_at DESC,native.version DESC,native.record_id LIMIT 1) h ON true
  LEFT JOIN LATERAL (SELECT native.* FROM digital_preparation_material_versions native
   WHERE native.kind='material_investment' AND native.scope_ref='whole'
    AND (native.resource_kind='source' AND native.resource_id=res.source_id OR native.resource_kind='order' AND native.resource_id=res.production_order_id)
   ORDER BY (native.resource_kind='order') DESC,native.recorded_at DESC,native.version DESC,native.record_id LIMIT 1) i ON true
  WHERE h.state='ready' AND h.occurred_at IS NOT NULL AND ($2::uuid IS NULL OR h.record_id=$2)
   AND coalesce(res.primary_merchandiser_id::text,CASE WHEN res.production_order_id IS NULL THEN h.body->>'recipientId' END)=$1::text
   AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(h.body->'evidenceIds','[]'::jsonb)) f(id)
    WHERE NOT EXISTS(SELECT 1 FROM attachments a WHERE a.attachment_id::text=f.id AND a.status='ready'))
   AND NOT EXISTS(SELECT 1 FROM digital_order_closures c WHERE c.production_order_id=res.production_order_id)
   AND NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle l WHERE l.state<>'active'
    AND ((l.resource_kind='order' AND l.resource_id=res.production_order_id) OR (l.resource_kind='source' AND l.resource_id=res.source_id)))
   AND (res.source_id IS NULL OR d.status='published' OR (d.status='draft' AND d.document->'customerOrderDraft'->>'stage'='preorder'
    AND d.document->'customerOrderDraft'->>'withOrder'='true'))`,
  [actor.actorId,projection?.todoId??null,workbench])).rows;
 const scoped=observation?.scan||acceptanceBusinessContext()||!observation;
 const eligible:Array<{row:Candidate;id:string}>=[];
 const proofs=await readPreorderApplicabilityProofs(db,[...new Set(rows.flatMap(row=>row.sourceId&&row.handover.investmentScopeBasis?.preorder&&
  row.documentVersion!==row.handover.sourceDocumentVersion?[row.sourceId]:[]))]);
 for(const row of rows){
  const id=row.orderId??row.sourceId;
  const source=row.documentVersion===null?null:{version:row.documentVersion,materials:row.materials??[]};
  const instruction=row.instruction&&row.instructionVersion!==null
   ?{version:row.instructionVersion,materials:instructionInvestmentMaterials(row.instruction)}:null;
  if(source&&row.handover.investmentScopeBasis?.preorder&&row.documentVersion!==row.handover.sourceDocumentVersion){
   const projection=projectPreorderInvestmentApplicability(row.handover,row.investment??undefined,{...source,roundNumber:row.roundNumber},proofs);
   if(projection)row.handover={...row.handover,preorderApplicability:projection};
  }
  const current=row.orderHandover
   ?row.handover.orderInstructionVersion===undefined||preparationHandoverCurrent(row.handover,instruction,'instruction')
   :preparationHandoverCurrent(row.handover,source);
  if(!id||!current)continue;
  const done=preparationInvestmentComplete(row.handover,row.investment??undefined)&&
   !await purchaseOutstanding(db,row.sourceId,row.handover,row.investment??undefined);
  if(done!==completed)continue;
  if(completed&&row.investment?.recordedBy!==actor.actorId)continue;
  if(scoped&&!await acceptanceIncludesNative(observation?.database??db,id,observation?.transaction))continue;
  eligible.push({row,id});
 }
 return eligible;
}

// Completed work has no pending todo. Query the identical authorized head,
// require the original operator, and return no reminder or write capability.
export async function completedMaterialInvestments(db:PoolClient,actor:TrustedActorContext){
 const rows=await authorizedInvestmentRows(db,actor,true);
 return rows.map(({row,id})=>{
  const preorder=row.preorder?InitialCustomerOrderDraftSchema.safeParse(row.preorder).data:undefined;
  return {id,orderId:row.orderId,sourceId:row.sourceId,styleNo:row.styleNo,recordId:row.investment!.recordId,
   customer:preorder?.customerCode.trim()||row.sourceCustomer,poNumbers:[...new Set(preorder?.lines.flatMap(line=>digitalFormalPoNo(line)??[])??[])]};
 });
}

/** Current native handover recipients and formal primary merchandisers see the
 * same unfinished purchase obligation, keeping its handover ID on conversion. */
export async function materialInvestmentTodos(db:DB,actor:TrustedActorContext,projection?:TodoProjection,
 notice?:(reminder:{key:string;todoId:string;title:string;route:TodoResponse['route']})=>void,
 observation?:{database:Pool;transaction?:PoolClient;scan?:true}):Promise<TodoResponse[]>{
 const eligible=await authorizedInvestmentRows(db,actor,false,projection,observation);
 const result:TodoResponse[]=[];
 const clock=observation?new ContextBusinessClock(observation.database,observation.transaction):null;
 const workbench=projection?.merchandiserSelection===true;
 const plans=workbench?await new OrderTimePlanRepository(db).currentOrders(eligible.flatMap(({row})=>row.orderId&&row.handover.investmentScopeBasis?.fingerprint?[row.orderId]:[])):null;
 for(const {row,id} of eligible){
  const at=preparationIso(row.occurredAt)!,scopeFingerprint=row.handover.investmentScopeBasis?.fingerprint??null;
  const now=workbench?null:clock?new Date((await clock.read({kind:row.orderId?'order':'source',id})).now):businessNow();
  const reminder=now?await materialInvestmentReminder(db,{sourceId:row.sourceId,orderId:row.orderId,handoverId:row.handoverId,scopeFingerprint},now):null;
  const dueAt=plans&&row.orderId?materialInvestmentPlanTarget(plans.get(row.orderId),scopeFingerprint)?.dueAt??null:reminder?.dueAt??null;
  const preorder=row.preorder?InitialCustomerOrderDraftSchema.safeParse(row.preorder).data:undefined;
  const preorderSearch=preorder?{customer:preorder.customerCode.trim()||row.sourceCustomer,poNumbers:[...new Set(preorder.lines.flatMap(line=>digitalFormalPoNo(line)??[]))]}:undefined;
  const route:TodoResponse['route']={routeName:row.orderId?'digital_order_material_investment':'digital_source_material_investment',entityId:id,todoId:row.handoverId};
  if(reminder?.enabled&&!reminder.closed&&!reminder.termination&&reminder.status!=='waiting'){
   const title=reminder.status==='overdue'?'投面辅料已逾期':'投面辅料临近截止';
   notice?.({key:`material-investment:${row.handoverId}:${reminder.fingerprint}:${reminder.status}`,todoId:row.handoverId,title,route});
  }
  const selectionKey:TodoSelectionKey={todoId:row.handoverId,
   contentToken:todoContentToken(['material-investment',row.handoverId,row.handover.investmentScopeBasis?.fingerprint??row.handover.sourceDocumentVersion,row.investment?.version??null,
    ...(row.handover.preorderApplicability?[row.handover.preorderApplicability.basisRevisions]:[])]),
   taskTitle:preparationMaterialLabels.material_investment,todoType:'business_action',category:'digital_material_investment',sourceAction:'preparation_material_investment',
   recipientUserId:actor.actorId,requiredRole:'order_merchandiser',route,...(preorderSearch?{preorderSearch}:{}),
   dueAt,status:'pending',orderContext:{reworkNo:null,orderNo:null,styleNo:row.styleNo,supplierName:null,status:'待订单跟单办理',updatedAt:at},unread:true,createdAt:at};
  appendSelectedTodo(result,projection,selectionKey,()=>({...selectionKey,sourceEventId:row.handoverId,entityType:'digital_production',entityId:id,
   requiredRole:'order_merchandiser',requiredCapability:null,policyKey:null,reminderCount:0,blockedReason:null,...(reminder&&now?{timing:todoSlaTiming({dueAt:reminder.dueAt,warningAt:reminder.warningAt,
    enteredAt:reminder.startedAt,exclusive:reminder.exclusive,asOf:now.toISOString(),unlimited:false})}:{}),version:row.handoverVersion,updatedAt:at}),{sourceId:row.sourceId,orderId:row.orderId});
 }
 return result;
}
