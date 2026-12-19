import {completedMaterialInvestments} from './preparation-todos.js';
import type {PoolClient} from 'pg';
import {acceptanceBusinessContext,businessScopeKey} from '../acceptance-clock/business-time.js';
import type {TrustedActorContext} from '../tools/repositories.js';
import {readDevelopmentOrderRush} from './development-order-rush.js';
import {readJourneySelectionAccess,readTaskAccessForPage} from './journey-selection-access.js';
import {originalMerchandiserTaskKind,originalMerchandiserTaskKinds,type AuthorizedMerchandiserWorkItem} from './merchandiser-work-candidates.js';
import {readMerchandiserFactoryNames} from './merchandiser-original-orders.js';

const collaboratingTasks={bulk_pattern:'preparation',warehouse_preshrink:'preparation',warehouse_dispatch:'delivery',
 bulk_qc:'exceptions',process_logistics:'delivery'} as const;
type NativeTask={task_id:string;task_kind:string;order_id:string;source_id:string|null;issued_number:string|null;style_no:string|null;customer:string|null;
 label:string;handler:string|null;due_at:Date|null;po_numbers:string[]};

/** Read-only original progress, never a synthetic todo or a grant to handle
 * another participant's task. Only a ready, staffed task counts as waiting;
 * only a persisted completion by this assigned merchandiser counts as done. */
export async function readMerchandiserTaskProgress(db:PoolClient,actor:TrustedActorContext,state:'waiting'|'completed'){
 const scene=acceptanceBusinessContext()?.scenarioId??null;
 const rows=(await db.query<NativeTask>(`SELECT t.task_id,a.task_kind,o.production_order_id AS order_id,o.source_id,
    o.design_style_no AS style_no,o.customer_code AS customer,person.display_name AS handler,
    CASE WHEN s.workbench_generated_number AND s.design_style_no=o.design_style_no THEN s.design_style_no END AS issued_number,
    coalesce(nullif(d.sla_basis->>'craftLabel',''),p.label) AS label,d.due_at,
    ARRAY(SELECT po.po_number FROM digital_production_po_lines po WHERE po.production_order_id=o.production_order_id AND po.po_number IS NOT NULL ORDER BY po.position,po.line_id) AS po_numbers
   FROM digital_production_orders o JOIN digital_production_task_access a USING(production_order_id)
   LEFT JOIN digital_production_sources s ON s.source_id=o.source_id
   JOIN digital_production_tasks t USING(task_id)
   JOIN app_users person ON person.id=a.assignee_id
   JOIN LATERAL (SELECT label FROM digital_production_deadline_policies p WHERE p.node_key=t.node_key ORDER BY version DESC LIMIT 1) p ON true
   LEFT JOIN LATERAL (SELECT r.due_at,r.sla_basis FROM digital_production_deadline_revisions r WHERE r.task_id=t.task_id ORDER BY r.revision_id DESC LIMIT 1) d ON true
   WHERE a.task_kind=ANY($2::text[]) AND t.state=$3
    AND ($4::uuid IS NULL OR EXISTS(SELECT 1 FROM acceptance_sla_clock_resources scene WHERE scene.scenario_id=$4 AND scene.resource_kind='order' AND scene.resource_id=o.production_order_id))
    AND CASE WHEN $3='completed' THEN a.assignee_id=$1 AND a.required_role='order_merchandiser' AND EXISTS(
      SELECT 1 FROM digital_production_task_events e WHERE e.task_id=t.task_id AND e.event_kind='completed' AND e.actor_id=$1
    ) ELSE a.assignee_id<>$1 AND (o.primary_merchandiser_id=$1 OR EXISTS(SELECT 1 FROM digital_order_secondary_merchandisers s WHERE s.production_order_id=o.production_order_id AND s.user_id=$1))
      AND NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle l WHERE l.state<>'active' AND
        (l.resource_kind='order' AND l.resource_id=o.production_order_id OR l.resource_kind='source' AND l.resource_id=o.source_id))
      AND NOT EXISTS(SELECT 1 FROM digital_order_closures c WHERE c.production_order_id=o.production_order_id)
      AND person.enabled AND NOT person.manual_access_disabled
      AND EXISTS(SELECT 1 FROM identity_mappings i WHERE i.user_id=person.id AND i.active AND i.employed)
      AND EXISTS(SELECT 1 FROM user_role_assignments r JOIN business_roles b USING(role_code) WHERE r.user_id=person.id AND r.revoked_at IS NULL
        AND b.enabled AND (r.role_code=a.required_role OR a.required_role='warehouse_receiver' AND r.role_code='warehouse_supervisor')) END`,
 [actor.actorId,state==='waiting'?Object.keys(collaboratingTasks):originalMerchandiserTaskKinds,state==='waiting'?'ready':'completed',scene])).rows;
 const native=await readTaskAccessForPage(db,actor,rows.map(row=>row.task_id));
 const visible=rows.filter(row=>native.get(row.task_id)?.technical&&native.get(row.task_id)?.parentTechnical);
 const {resources}=await readJourneySelectionAccess(db,actor,[...new Set(visible.map(row=>row.order_id))].map(id=>({kind:'order' as const,id})));
 const canReadOrder=(id:string)=>resources.get(businessScopeKey({kind:'order',id}))?.fullOrder===true;
 const orderRows=visible.filter(row=>canReadOrder(row.order_id));
 const rush=await readDevelopmentOrderRush(db,orderRows.map(row=>({orderId:row.order_id,sourceId:row.source_id})));
 const factories=await readMerchandiserFactoryNames(db,actor,[...new Set(orderRows.map(row=>row.order_id))]);
 return visible.flatMap((row):AuthorizedMerchandiserWorkItem[]=>{
  const kind=state==='completed'?originalMerchandiserTaskKind(row.task_kind):collaboratingTasks[row.task_kind as keyof typeof collaboratingTasks];
  const order=canReadOrder(row.order_id)?row:null;
  return kind?[{itemId:row.task_id,state,kind,title:row.label,route:{routeName:'digital_production_task',entityId:row.task_id,todoId:row.task_id},
   dueAt:row.due_at?.toISOString()??null,orderNumber:order?.issued_number??null,styleNo:order?.style_no??null,customer:order?.customer??null,
   poNumbers:order?.po_numbers??[],...(order?{originalOrderId:order.order_id}:{}),
   factory:factories.get(row.order_id)?.join('、')||null,urgent:rush.has('order:'+row.order_id),responsibleName:row.handler}]:[];
 });
}

export async function completedPurchaseRows(db:PoolClient,actor:TrustedActorContext):Promise<AuthorizedMerchandiserWorkItem[]>{
 const completed=await completedMaterialInvestments(db,actor);
 const orders=completed.flatMap(row=>row.orderId?[{kind:'order' as const,id:row.orderId}]:[]);
 const {resources}=await readJourneySelectionAccess(db,actor,orders);
 const ids=orders.filter(scope=>resources.get(businessScopeKey(scope))?.fullOrder).map(scope=>scope.id);
 const facts=ids.length?(await db.query<{id:string;customer:string;pos:string[]}>(
  `SELECT production_order_id AS id,customer_code AS customer,
   ARRAY(SELECT p.po_number FROM digital_production_po_lines p WHERE p.production_order_id=o.production_order_id
    AND p.po_number IS NOT NULL ORDER BY p.position,p.line_id) AS pos
   FROM digital_production_orders o WHERE production_order_id=ANY($1::uuid[])`,[ids])).rows:[];
 const byId=new Map(facts.map(row=>[row.id,row]));
 const factories=await readMerchandiserFactoryNames(db,actor,ids);
 const rush=await readDevelopmentOrderRush(db,completed);
 return completed.flatMap(row=>{
  const order=row.orderId?byId.get(row.orderId):null;
  if(row.orderId&&!order)return [];
  return [{itemId:row.recordId,kind:'preparation',state:'completed',title:'投面辅料',dueAt:null,
   route:{routeName:order?'digital_order_material_investment':'digital_source_material_investment',entityId:row.id,todoId:row.recordId},
   urgent:rush.has((order?'order:':'source:')+row.id),styleNo:row.styleNo,orderNumber:null,
   customer:order?.customer??row.customer,poNumbers:order?.pos??row.poNumbers,
   ...(order?{originalOrderId:order.id}:{}),factory:factories.get(row.id)?.join('、')||null}];
 });
}
