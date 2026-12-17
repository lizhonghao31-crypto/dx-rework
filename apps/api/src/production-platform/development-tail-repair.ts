import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {businessNow} from '../acceptance-clock/business-time.js';
import {ApplicationError} from '../platform/errors.js';
import type {TrustedActorContext} from '../tools/repositories.js';
import type {DigitalProductionTaskService} from './task-service.js';
import {DigitalProductionAccessPolicy} from './access-policy.js';

/** Resolve the completed work, never a mutable dispatch plan or a browser-supplied person.
 * A repeat rejection follows the exact previous repair, including a supervisor transfer. */
export async function returnedWork(db:PoolClient,sourceId:string,tailId:string){
 return (await db.query<{round:number;route:string;worker:string|null;work_id:string;native_id:string|null}>(`
  SELECT t.route_version AS round,t.route_instance_id AS route,a.assignee_id AS worker,
   w.task_id AS work_id,f.payload->>'nativeRoundId' AS native_id
  FROM digital_production_tasks t
  JOIN digital_production_task_access ta ON ta.task_id=t.task_id AND ta.source_id=$1
  JOIN digital_development_route_facts f ON f.source_id=ta.source_id AND f.route_version=t.route_version
  JOIN digital_production_tasks w ON w.task_id=f.task_id AND w.route_version=t.route_version
   AND w.route_instance_id=t.route_instance_id AND w.state='completed'
  JOIN digital_production_task_access a ON a.task_id=w.task_id AND a.source_id=ta.source_id
  WHERE t.task_id=$2 AND t.state='completed' AND (
   (ta.task_kind='development_tail_check' AND a.task_kind='development_sewing' AND f.kind='车板完成')
   OR (ta.task_kind='development_patch_tail_check' AND a.task_kind='development_patch' AND f.kind='补做完成'
    AND EXISTS(SELECT 1 FROM digital_development_patch_tasks prior
     JOIN digital_development_patch_tasks tail USING(issue_id)
     WHERE prior.task_id=w.task_id AND prior.purpose='work' AND tail.task_id=t.task_id AND tail.purpose='tail')))
  ORDER BY f.sequence DESC LIMIT 1`,[sourceId,tailId])).rows[0];
}

export async function startTailRepair(db:PoolClient,tasks:DigitalProductionTaskService,actor:TrustedActorContext,
 sourceId:string,tailId:string,payload:unknown,existingIssue?:string){
 const basis=await returnedWork(db,sourceId,tailId);
 if(!basis)throw new ApplicationError('DEVELOPMENT_CONFLICT','无法核对退回样板的原完工任务',409);
 const issue=existingIssue??randomUUID();
 if(!existingIssue)await db.query(`INSERT INTO digital_development_patch_issues
  (issue_id,source_id,round_number,tail_task_id,payload,created_by,created_at)
  VALUES($1,$2,$3,$4,$5,$6,$7)`,[issue,sourceId,basis.round,tailId,JSON.stringify(payload),actor.actorId,businessNow().toISOString()]);
 const assigneeId=basis.worker&&await new DigitalProductionAccessPolicy(db).activeRole(basis.worker,'pattern_room_worker')?basis.worker:null;
 const occurrence=(await db.query(`SELECT coalesce(max(t.occurrence),0)+1 AS n FROM digital_production_tasks t
  JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND a.task_kind='development_patch'`,[sourceId])).rows[0].n;
 const work=await tasks.createWithClient(db,actor,{resource:{kind:'source',id:sourceId},kind:'development_patch',
  ...(!existingIssue?{authorizingTaskId:tailId}:actor.actorId===basis.worker?{authorizingTaskId:basis.work_id}:{}),
  routeId:basis.route,routeVersion:basis.round,occurrence,assigneeId,predecessors:[tailId]});
 await db.query("INSERT INTO digital_development_patch_tasks(issue_id,purpose,task_id) VALUES($1,'work',$2)",[issue,work.taskId]);
 return {taskId:work.taskId};
}
