import {hasWarehouseReceivingRole} from '@dx-rework/contracts';
import type {PreparationResource} from '@dx-rework/contracts/production-readiness';
import type {PoolClient} from 'pg';
import type {TrustedActorContext} from '../tools/repositories.js';
import {acceptanceBusinessContext} from '../acceptance-clock/business-time.js';

type DB=Pick<PoolClient,'query'>;
export const warehouseRoles=(actor:TrustedActorContext)=>hasWarehouseReceivingRole(actor.actorRoles);
// Craft logistics and inspection decisions have their own authority.
export const warehouseTask=(task:{task_kind:string;required_role:string})=>task.required_role==='warehouse_receiver'&&
 (task.task_kind==='warehouse_preshrink'||task.task_kind==='warehouse_dispatch');

// A real purchase, receipt, stock movement or warehouse task opens that job
// to the warehouse team. Resolve the preorder to its formal order once.
// A legacy assignment alone keeps its former scope, never grants unrelated
// users access to unsubmitted designs or orders with no warehouse work.
export async function warehouseWork(db:DB,actorId:string,target?:PreparationResource){
 const scene=acceptanceBusinessContext()?.scenarioId;
 const {stock,preorders}=(await db.query(`SELECT to_regclass('digital_accessory_movements') AS stock,
  to_regclass('digital_development_preorder_publications') AS preorders`)).rows[0];
 const query=`WITH work AS (
   SELECT resource_kind AS kind,resource_id AS id FROM digital_preparation_material_versions
     WHERE kind IN ('material_investment','fabric_receipt','accessories_ready')
   UNION SELECT 'order',a.production_order_id FROM digital_production_task_access a
     JOIN digital_production_tasks t USING(task_id)
     WHERE a.task_kind IN ('warehouse_preshrink','warehouse_dispatch')
       AND a.required_role='warehouse_receiver' AND t.state<>'cancelled'
   ${stock?"UNION SELECT 'source',source_id FROM digital_accessory_movements":''}
 ), candidates AS (
   SELECT DISTINCT CASE WHEN o.production_order_id IS NOT NULL THEN 'order' ELSE 'source' END AS kind,
     COALESCE(o.production_order_id,k.id) AS id
   FROM work k LEFT JOIN digital_production_orders o ON k.kind='source' AND o.source_id=k.id OR k.kind='order' AND o.production_order_id=k.id
   WHERE o.production_order_id IS NOT NULL OR (k.kind='source' AND (
     EXISTS(SELECT 1 FROM digital_development_documents m WHERE m.source_id=k.id AND m.status='published')
     ${preorders?`OR EXISTS(SELECT 1 FROM digital_development_preorder_publications p
       JOIN audit_events a ON a.id=p.event_id WHERE p.source_id=k.id)`:''}))
   UNION SELECT 'order',d.production_order_id FROM digital_bulk_dispatch d WHERE d.warehouse_worker_id=$1
   UNION SELECT CASE WHEN o.production_order_id IS NOT NULL THEN 'order' ELSE 'source' END,COALESCE(o.production_order_id,p.resource_id)
    FROM digital_preparation_responsibilities p
    LEFT JOIN digital_production_orders o ON p.resource_kind='source' AND o.source_id=p.resource_id OR p.resource_kind='order' AND o.production_order_id=p.resource_id
    LEFT JOIN digital_bulk_dispatch d ON d.production_order_id=o.production_order_id
    WHERE p.warehouse_worker_id=$1 AND (o.production_order_id IS NOT NULL OR p.resource_kind='source')
      AND (d.warehouse_worker_id IS NULL OR d.warehouse_worker_id=$1)
      AND NOT EXISTS(SELECT 1 FROM digital_preparation_responsibilities newer WHERE
        newer.resource_kind='order' AND newer.resource_id=o.production_order_id AND p.resource_kind='source' OR
        newer.resource_kind=p.resource_kind AND newer.resource_id=p.resource_id AND newer.version>p.version)
 ), current AS (
   SELECT k.kind,k.id,o.production_order_id,CASE WHEN k.kind='source' THEN k.id ELSE o.source_id END AS source_id
   FROM candidates k LEFT JOIN digital_production_orders o ON k.kind='order' AND o.production_order_id=k.id
   WHERE ($2::uuid IS NULL OR k.id=$2 AND k.kind=$3)
 )
 SELECT kind,id FROM current c
 WHERE NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle l
     WHERE l.state<>'active' AND ((l.resource_kind='order' AND l.resource_id=c.production_order_id)
       OR (l.resource_kind='source' AND l.resource_id=c.source_id)))
   AND NOT EXISTS(SELECT 1 FROM digital_order_closures x WHERE x.production_order_id=c.production_order_id)
   ${scene?`AND EXISTS(SELECT 1 FROM acceptance_sla_clock_resources a WHERE a.scenario_id=$4
      AND a.resource_kind=c.kind AND a.resource_id=c.id)`:''}
 ORDER BY c.kind,c.id`;
 return (await db.query<PreparationResource>(query,[actorId,target?.id??null,target?.kind??null,...(scene?[scene]:[])])).rows;
}

// Legacy preshrink jobs could be waiting solely for a personal assignment.
// Keep the original job and all its other activation requirements.
export async function legacyPreshrinkReady(db:DB,tasks:readonly {task_id:string;task_kind:string;state:string}[]){
 const ids=tasks.filter(t=>t.task_kind==='warehouse_preshrink'&&t.state==='pending').map(t=>t.task_id);
 if(!ids.length)return new Set<string>();
 const rows=await db.query<{task_id:string}>(`SELECT c.task_id FROM digital_production_task_conditions c
  WHERE c.task_id=ANY($1::uuid[]) AND c.stage='activation' AND NOT c.satisfied
   AND NOT EXISTS(SELECT 1 FROM digital_production_task_dependencies d JOIN digital_production_tasks t ON t.task_id=d.predecessor_id
     WHERE d.task_id=c.task_id AND t.state<>'completed' AND t.node_key<>'factory_material_count')
  GROUP BY c.task_id HAVING bool_and(c.condition_key='handover_received')`,[ids]);
 return new Set(rows.rows.map(r=>r.task_id));
}
