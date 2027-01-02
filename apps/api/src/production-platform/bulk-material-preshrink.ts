import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {FabricMaterialReport,ShrinkSelection} from '@dx-rework/contracts/bulk-preparation';
import {businessNow} from '../acceptance-clock/business-time.js';
import {ApplicationError} from '../platform/errors.js';
import type {TrustedActorContext} from '../tools/repositories.js';
import {preparationHash} from './preparation-material-repository.js';

type Fabric={usable:boolean;materialReports:FabricMaterialReport[];shrinkBasis:Map<string,string>};
export function hasShrinkBasis(fabric:{usable:boolean}|null):fabric is Fabric{
 return !!fabric&&'materialReports' in fabric&&Array.isArray(fabric.materialReports)&&
  'shrinkBasis' in fabric&&fabric.shrinkBasis instanceof Map;
}
const fail=(message:string):never=>{throw new ApplicationError('BULK_PREPARATION_CONFLICT',message,409);};

// Same adopted fabric, supplier, unit and PO as the inspection. Another delivery
// or an optional inspection does not undo the work already done on this scope.
export async function readShrinkLines(db:Pick<PoolClient,'query'>,taskId:string,fabric:Fabric){
 const events=await db.query("SELECT payload->>'basis' AS basis FROM digital_production_task_events WHERE task_id=$1 AND event_kind='bulk_material_preshrunk'",[taskId]);
 const completed=new Set(events.rows.map(row=>row.basis));
 const lines=new Map<string,ShrinkSelection&{basis:string;done:boolean}>();
 for(const report of fabric.materialReports){
  if(!report.usable)continue;
  for(const lot of report.coveredReceipts){
   const lineId=lot.lineId??null,key=JSON.stringify([lot.materialId,lineId]);
   const identity=fabric.shrinkBasis.get(key);
   if(!identity||lines.has(key))continue;
   const basis=preparationHash([identity,lineId]);
   lines.set(key,{basis,lineId,reportId:report.reportId,materialId:lot.materialId,done:completed.has(basis)});
  }
 }
 return [...lines.values()];
}

// Under the original order and task locks. Partial work never starts or
// completes the whole-order clock and cannot release a cutting task.
export async function recordShrink(db:PoolClient,actor:TrustedActorContext,id:string,
 task:{task_id:string;state:string},fabric:Fabric,selection:ShrinkSelection){
 const lines=await readShrinkLines(db,task.task_id,fabric);
 const selected=lines.find(row=>row.materialId===selection.materialId&&row.lineId===selection.lineId&&row.reportId===selection.reportId);
 if(!selected||selected.done)return fail('面料已预缩或验布依据已变化，请刷新后核对');
 if(task.state!=='ready'){
  if(task.state!=='pending'||fabric.usable)return fail('任务尚不可办理');
  const blocked=await db.query(`SELECT 1 FROM digital_production_task_conditions
   WHERE task_id=$1 AND stage='activation' AND NOT satisfied AND condition_key<>'materials_ready'
   UNION ALL SELECT 1 FROM digital_production_task_dependencies d JOIN digital_production_tasks t ON t.task_id=d.predecessor_id
   WHERE d.task_id=$1 AND t.state<>'completed' AND t.node_key<>'factory_material_count'`,[task.task_id]);
  if(blocked.rowCount)return fail('任务尚不可办理');
 }
 await db.query(`INSERT INTO digital_production_task_events(event_id,task_id,resource_kind,resource_id,event_kind,actor_id,occurred_at,time_quality,payload)
  VALUES($1,$2,'order',$3,'bulk_material_preshrunk',$4,$5,'现场登记',$6)`,
  [randomUUID(),task.task_id,id,actor.actorId,businessNow().toISOString(),JSON.stringify({...selection,basis:selected.basis,
   note:(fabric.materialReports.find(r=>r.reportId===selection.reportId)?.material??'面料')+'预缩完成'})]);
 return fabric.usable&&lines.every(row=>row===selected||row.done);
}
