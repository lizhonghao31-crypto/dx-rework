import type {Pool,PoolClient} from 'pg';
import type {TrustedActorContext} from '../tools/repositories.js';
import {developmentAmendmentsAvailable} from './development-amendment-repository.js';
import {materialReadiness} from './development-material-readiness.js';
import {DigitalProductionTaskService} from './task-service.js';

// Re-evaluate only open gates left by the former post-publication check. Called
// inside the existing lifecycle lock. Never create a receipt, task or deadline.
export async function recoverMaterialHandoffs(db:PoolClient,pool:Pool,people:TrustedActorContext[],includes:(id:string)=>Promise<boolean>){
 if(!await developmentAmendmentsAvailable(db))return;
 const rows=await db.query(`SELECT t.task_id,a.source_id,t.route_version,a.task_kind,added.published_by,added.amendment_id
   FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
   JOIN digital_development_amended_current_documents d ON d.source_id=a.source_id AND d.round_number=t.route_version
   JOIN LATERAL (SELECT m.published_by,m.amendment_id FROM digital_development_amendments m
     WHERE m.source_id=a.source_id AND m.round_number=t.route_version
       AND EXISTS (SELECT 1 FROM jsonb_array_elements(m.changes) x
         WHERE x->>'field'='productionMaterial' AND x ? 'materialId' AND NOT (x ? 'previousId'))
     ORDER BY m.document_version DESC LIMIT 1) added ON true
   WHERE d.status='published' AND t.state IN ('ready','blocked','pending')
     AND NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle l
       WHERE l.resource_kind='source' AND l.resource_id=a.source_id AND l.state<>'active')
     AND ((a.task_kind IN ('development_pattern','development_cutting','development_sewing')
       AND (t.state='pending' OR t.state='blocked' AND t.blocked_reason='前置条件未满足')
       AND EXISTS(SELECT 1 FROM digital_production_task_conditions c
         WHERE c.task_id=t.task_id AND c.condition_key='materials_ready' AND NOT c.satisfied))
       OR (a.task_kind='development_material_recheck' AND EXISTS(
         SELECT 1 FROM digital_development_execution_facts f WHERE f.task_id=t.task_id AND f.payload->>'productionChange'='true')))`);
 const tasks=new DigitalProductionTaskService(pool);
 for(const row of rows.rows){
  if(!await includes(row.task_id))continue;
  const origin=people.find(person=>person.actorId===row.published_by);
  if(!origin)continue;
  const ready=await materialReadiness(db,row.source_id,row.route_version);
  if(!ready.materials.some(m=>m.handoffOnly)||ready.quality.length)continue;
  const actor={...origin,requestId:'material-handoff:'+row.amendment_id};
  if(row.task_kind==='development_material_recheck'){
   if(!ready.materials.some(m=>m.required&&!m.available))
    await tasks.retireProductionRecheck(db,actor,row.source_id,row.route_version,row.task_id);
  }else if(row.task_kind==='development_sewing'?ready.sewingReady:ready.earlyReady){
   await tasks.setConditionWithClient(db,actor,row.task_id,'materials_ready',true,undefined,'系统按原核配结果恢复，后续新增材料线下交接');
  }
 }
}
