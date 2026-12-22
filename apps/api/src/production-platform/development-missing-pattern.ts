import type {PoolClient} from 'pg';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {ApplicationError} from '../platform/errors.js';
import {businessNow} from '../acceptance-clock/business-time.js';
import {materialReadiness} from './development-material-readiness.js';
import {publishedTechnicalArtifact} from './development-technical-repository.js';
import {DigitalProductionAccessPolicy} from './access-policy.js';
import type {DigitalProductionTaskService} from './task-service.js';
import type {TrustedActorContext} from '../tools/repositories.js';

const base={taskId:z.uuid(),version:z.number().int().positive(),artifactSetId:z.uuid()};
export const requestMissing=z.object({...base,kind:z.enum(['尺寸','文件']),detail:z.string().trim().min(1).max(500)}).strict();
export const fillMissing=z.discriminatedUnion('kind',[
 z.object({...base,kind:z.literal('尺寸'),name:z.string().trim().min(1).max(100),values:z.array(z.string().trim().min(1).max(32)).min(1).max(20)}).strict(),
 z.object({...base,kind:z.literal('文件'),files:z.array(z.uuid()).min(1).max(20)}).strict(),
]);
type Request=z.infer<typeof requestMissing>;
type Link=Omit<Request,'taskId'>&{cutId:string;taskId:string};
const conflict=(message:string):never=>{throw new ApplicationError('DEVELOPMENT_TECHNICAL_CONFLICT',message,409);};
export async function missingLinks(db:Pick<PoolClient,'query'>,source:string,ids:string[]){
 if(!ids.length)return [];
 return (await db.query<{id:string;payload:Omit<Link,'taskId'>}>(`SELECT task_id AS id,payload FROM digital_production_task_events
  WHERE task_id=ANY($2::uuid[]) AND resource_kind='source' AND resource_id=$1 AND event_kind='纸样资料补缺'`,[source,ids]))
  .rows.map(row=>({...row.payload,taskId:row.id}));
}
export async function checkedPaper(db:PoolClient,id:string,round:number,input:Pick<Request,'artifactSetId'|'version'>){
 const prior=await publishedTechnicalArtifact(db,id,round)??conflict('未找到本轮已发布纸样');
 if(prior.artifact.version!==input.version||prior.artifact.artifactSetId!==input.artifactSetId)conflict('纸样已更新，请刷新后核对');
 const ready=await materialReadiness(db,id,round);
 if(!ready.earlyReady)conflict('请先核对本轮核料或质量阻断');
 return prior.artifact;
}
export async function sendMissing(db:PoolClient,actor:TrustedActorContext,id:string,cut:{route_version:number;route_instance_id:string},input:Request,service:DigitalProductionTaskService){
 const artifact=await checkedPaper(db,id,cut.route_version,input);
 // The original completed maker, never an arbitrary user submitted by the cutter.
 const owner=(await db.query(`SELECT a.assignee_id FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id)
  WHERE a.source_id=$1 AND a.task_id=$2 AND a.task_kind='development_pattern' AND t.state='completed'
  AND (EXISTS(SELECT 1 FROM digital_production_task_dependencies WHERE task_id=$3::uuid AND predecessor_id=a.task_id)
   OR EXISTS(SELECT 1 FROM digital_production_task_events WHERE task_id=a.task_id AND event_kind='纸样资料补缺' AND payload->>'cutId'=$3::uuid::text)
   OR EXISTS(SELECT 1 FROM digital_development_artifact_inheritances WHERE source_id=$1 AND round_number=$4 AND artifact_set_id=$5 AND artifact_version=$6))`,
 [id,artifact.taskId,input.taskId,cut.route_version,input.artifactSetId,input.version])).rows[0]??conflict('当前纸样与原裁板依据不一致');
 const assignee=owner.assignee_id&&await new DigitalProductionAccessPolicy(db).activeRole(owner.assignee_id,'pattern_room_worker')?owner.assignee_id:null;
 const occurrence=(await db.query(`SELECT coalesce(max(t.occurrence),0)+1 AS n FROM digital_production_tasks t
  JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND a.task_kind='development_pattern'`,[id])).rows[0].n;
 await service.setConditionWithClient(db,actor,input.taskId,'handover_received',false,undefined,'缺纸样资料，等待原师傅补齐');
 const {taskId}=await service.createWithClient(db,actor,{resource:{kind:'source',id},authorizingTaskId:input.taskId,patternSupplement:true,kind:'development_pattern',
  routeId:cut.route_instance_id,routeVersion:cut.route_version,occurrence,assigneeId:assignee});
 const {taskId:cutId,...fields}=input;
 await db.query(`INSERT INTO digital_production_task_events(event_id,task_id,resource_kind,resource_id,event_kind,actor_id,occurred_at,time_quality,payload)
  VALUES($1,$2,'source',$3,'纸样资料补缺',$4,$5,'现场登记',$6)`,[randomUUID(),taskId,id,actor.actorId,businessNow().toISOString(),JSON.stringify({...fields,cutId})]);
 await service.setConditionWithClient(db,actor,taskId,'materials_ready',true,undefined);
 await service.setConditionWithClient(db,actor,taskId,'handover_received',true,undefined,input.detail);
 return {taskId};
}
