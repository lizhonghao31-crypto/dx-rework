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

// The original native Root exception ends when the segment is closed.
// Permit only an actual return of that same completed work, never a general
// assignment, another order or a task after handover.
export async function returnedRoot(db:PoolClient,sourceId:string,userId:string,from:{tailId:string}|{workId:string}){
 const tailId='tailId' in from?from.tailId:(await db.query(`SELECT predecessor_id FROM digital_production_task_dependencies
  WHERE task_id=$1`,[from.workId])).rows[0]?.predecessor_id;
 if(!tailId)return false;
 const basis=await returnedWork(db,sourceId,tailId);
 if(basis?.worker!==userId||!basis.native_id)return false;
 return Boolean((await db.query(`SELECT 1 FROM digital_development_pattern_links l
  JOIN pattern_room_orders o USING(order_id) JOIN pattern_room_rounds r ON r.round_id=o.current_round_id
  JOIN pattern_room_segments s ON s.round_id=r.round_id AND s.worker_completed_at IS NOT NULL
  JOIN business_people p ON p.person_id=s.person_id AND p.active AND p.app_user_id=s.worker_user_id
  JOIN digital_development_patch_issues i ON i.source_id=l.source_id AND i.tail_task_id=$4 AND i.round_number=$5
  WHERE l.source_id=$1 AND o.deleted_at IS NULL AND r.round_id=$2 AND o.status='pending_confirmation'
   AND r.status='pending_confirmation' AND r.handed_over_at IS NULL AND s.worker_user_id=$3 AND access_is_root_actor($3)
   AND NOT EXISTS(SELECT 1 FROM digital_development_patch_decisions d WHERE d.issue_id=i.issue_id)`,
 [sourceId,basis.native_id,userId,tailId,basis.round])).rowCount);
}

export async function startTailRepair(db:PoolClient,tasks:DigitalProductionTaskService,actor:TrustedActorContext,
 sourceId:string,tailId:string,payload:unknown,existingIssue?:string){
 const basis=await returnedWork(db,sourceId,tailId);
 if(!basis)throw new ApplicationError('DEVELOPMENT_CONFLICT','无法核对退回样板的原完工任务',409);
 const issue=existingIssue??randomUUID();
 if(!existingIssue)await db.query(`INSERT INTO digital_development_patch_issues
  (issue_id,source_id,round_number,tail_task_id,payload,created_by,created_at)
  VALUES($1,$2,$3,$4,$5,$6,$7)`,[issue,sourceId,basis.round,tailId,JSON.stringify(payload),actor.actorId,businessNow().toISOString()]);
 const assigneeId=basis.worker&&(await new DigitalProductionAccessPolicy(db).activeRole(basis.worker,'pattern_room_worker')
  ||await returnedRoot(db,sourceId,basis.worker,{tailId}))?basis.worker:null;
 const occurrence=(await db.query(`SELECT coalesce(max(t.occurrence),0)+1 AS n FROM digital_production_tasks t
  JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND a.task_kind='development_patch'`,[sourceId])).rows[0].n;
 const work=await tasks.createWithClient(db,actor,{resource:{kind:'source',id:sourceId},kind:'development_patch',
  ...(!existingIssue?{authorizingTaskId:tailId}:actor.actorId===basis.worker?{authorizingTaskId:basis.work_id}:{}),
  routeId:basis.route,routeVersion:basis.round,occurrence,assigneeId,predecessors:[tailId]});
 await db.query("INSERT INTO digital_development_patch_tasks(issue_id,purpose,task_id) VALUES($1,'work',$2)",[issue,work.taskId]);
 return {taskId:work.taskId};
}
