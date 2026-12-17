import type {PoolClient} from 'pg';
import {ApplicationError} from '../platform/errors.js';
import {developmentNativeRound,linkedDevelopmentOrder} from './development-native-round.js';

type DB=Pick<PoolClient,'query'>;

/** The designer's proactive revision uses the latest published round's own output.
 * Tail returns may be corrected by the original, equally scoped patch chain. */
export async function boardSampleGate(db:DB,sourceId:string,roundNumber:number,lock=false){
 const blocked=(message:string)=>({roundNumber,ready:false as const,message});
 const unverified=()=>blocked(`还没核到第 ${roundNumber} 轮出样记录，请在原打板记录核对`);
 const linked=await linkedDevelopmentOrder(db,sourceId,lock);
 const originalRound=linked&&await developmentNativeRound(db,sourceId,roundNumber,{exact:true});
 if(!linked||!originalRound)return unverified();
 const tail=(await db.query<{task_id:string|null;kind:string;task_kind:string|null;state:string|null;payload:{issueId?:string;nativeRoundId?:string}}>(`SELECT f.task_id,f.kind,f.payload,a.task_kind,t.state
  FROM digital_development_route_facts f LEFT JOIN digital_production_tasks t ON t.task_id=f.task_id AND t.route_version=f.route_version
  LEFT JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=f.source_id
  WHERE f.source_id=$1 AND f.route_version=$2 AND f.kind IN ('尾查通过','尾查退回') ORDER BY f.sequence DESC LIMIT 1`,[sourceId,roundNumber])).rows[0];
 if(!tail||tail.kind==='尾查退回')return blocked(`第 ${roundNumber} 轮还没完成出样，请先完成本轮尾查${!tail?'和内部交接':'（本轮尾查已退回）'}`);
 if(!tail.task_id||tail.state!=='completed')return unverified();
 let nativeRoundId=originalRound,confirmationKind='development_confirmation',confirmationTask:string|null=null;
 if(tail.task_kind==='development_patch_tail_check'){
  const patch=(await db.query<{native_round_id:string;confirmation_task_id:string|null}>(`SELECT coalesce(n.native_round_id::text,$5) AS native_round_id,c.task_id AS confirmation_task_id
   FROM digital_development_patch_tasks p JOIN digital_development_patch_issues i USING(issue_id)
   LEFT JOIN digital_development_patch_decisions d ON d.issue_id=i.issue_id
   LEFT JOIN digital_development_patch_native_rounds n ON n.issue_id=i.issue_id
   JOIN digital_production_tasks original ON original.task_id=i.tail_task_id AND original.route_version=i.round_number AND original.state='completed'
   JOIN digital_production_task_access a ON a.task_id=original.task_id AND a.source_id=i.source_id AND a.task_kind IN ('development_tail_check','development_patch_tail_check')
   LEFT JOIN digital_development_patch_tasks c ON c.issue_id=i.issue_id AND c.purpose='confirmation'
   WHERE p.task_id=$3 AND p.purpose='tail' AND i.source_id=$1 AND i.round_number=$2
    AND i.issue_id::text=$4 AND (
      (d.decision='patch' AND n.native_round_id::text=$5)
      OR (d.issue_id IS NULL AND n.issue_id IS NULL AND ($5=$6 OR (
       a.task_kind='development_patch_tail_check' AND EXISTS(
        SELECT 1 FROM digital_development_patch_native_rounds paid
        JOIN digital_development_patch_issues prior USING(issue_id)
        JOIN digital_development_patch_decisions approved USING(issue_id)
        WHERE prior.source_id=i.source_id AND prior.round_number=i.round_number
         AND approved.decision='patch' AND paid.native_round_id::text=$5)
       AND EXISTS(SELECT 1 FROM digital_development_route_facts rejected
        WHERE rejected.task_id=original.task_id AND rejected.source_id=i.source_id
         AND rejected.route_version=i.round_number AND rejected.kind='尾查退回'
         AND rejected.payload->>'nativeRoundId'=$5))) AND EXISTS(
       SELECT 1 FROM digital_development_patch_tasks w JOIN digital_production_tasks work ON work.task_id=w.task_id
       JOIN digital_development_route_facts done ON done.task_id=work.task_id AND done.source_id=i.source_id AND done.route_version=i.round_number
       WHERE w.issue_id=i.issue_id AND w.purpose='work' AND work.state='completed' AND done.kind='补做完成'
        AND done.payload->>'nativeRoundId'=$5 AND done.payload->>'issueId'=i.issue_id::text)))
    AND EXISTS(SELECT 1 FROM digital_development_route_facts f WHERE f.task_id=original.task_id
     AND f.source_id=i.source_id AND f.route_version=i.round_number AND f.kind='尾查退回')`,
  [sourceId,roundNumber,tail.task_id,tail.payload.issueId??'',tail.payload.nativeRoundId??'',originalRound])).rows[0];
  if(!patch)return unverified();
  nativeRoundId=patch.native_round_id;confirmationTask=patch.confirmation_task_id;confirmationKind='development_patch_confirmation';
 }else if(tail.task_kind!=='development_tail_check')return unverified();
 const execution=(await db.query<{status:string;completed_at:Date|null;handed_over_at:Date|null}>(`SELECT status,completed_at,handed_over_at FROM pattern_room_rounds
  WHERE round_id=$1 AND order_id=$2 AND cancelled_at IS NULL`,[nativeRoundId,linked.order_id])).rows[0];
 if(!execution||linked.current_round_id!==nativeRoundId)return unverified();
 if(tail.task_kind==='development_tail_check'&&!(await db.query(`SELECT 1 FROM digital_development_route_facts f
  JOIN digital_production_tasks t ON t.task_id=f.task_id AND t.route_version=f.route_version AND t.state='completed'
  JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=f.source_id AND a.task_kind='development_sewing'
  WHERE f.source_id=$1 AND f.route_version=$2 AND f.kind='车板完成' AND f.payload->>'nativeRoundId'=$3`,[sourceId,roundNumber,nativeRoundId])).rowCount)return unverified();
 const handed=execution.status==='completed'&&execution.completed_at&&execution.handed_over_at&&linked.status==='completed'&&
  (confirmationKind==='development_confirmation'||confirmationTask)&&(await db.query(`SELECT 1 FROM digital_development_route_facts f
   JOIN digital_production_tasks t ON t.task_id=f.task_id AND t.route_version=f.route_version AND t.state='completed'
   JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=f.source_id AND a.task_kind=$4
   WHERE f.source_id=$1 AND f.route_version=$2 AND f.kind='最终设计确认' AND f.payload->>'nativeRoundId'=$3
    AND ($5::uuid IS NULL OR t.task_id=$5)`,[sourceId,roundNumber,nativeRoundId,confirmationKind,confirmationTask])).rowCount;
 return handed?{roundNumber,ready:true as const,message:null}:blocked(`第 ${roundNumber} 轮还没完成出样，请先完成本轮内部交接`);
}

export async function requireBoardSample(db:DB,sourceId:string,roundNumber:number){
 const state=await boardSampleGate(db,sourceId,roundNumber,true);
 if(!state.ready)throw new ApplicationError('DEVELOPMENT_REVISION_CONFLICT',state.message,409);
}
