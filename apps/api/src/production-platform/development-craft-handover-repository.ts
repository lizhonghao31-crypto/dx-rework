import {craftDocumentForRework} from './development-board-craft-continuity.js';
import {developmentDocumentRow} from './development-round-repository.js';
import type {PoolClient} from 'pg';
import type {DevelopmentCraftHandling} from '@dx-rework/contracts/digital-development-execution';
import type {DigitalTask} from '@dx-rework/contracts/digital-production-tasks';
import type {TrustedActorContext} from '../tools/repositories.js';
import {isRootActor} from '../access/business-authority.js';
import {boardRevisionAvailable} from './development-board-revision-route.js';
import {DigitalProductionAccessPolicy} from './access-policy.js';

export type CraftHandover={
  handover_fact_id:string;source_id:string;route_version:number;receipt_task_id:string;
  step_id:string;sample_fact_id:string;review_task_id:string;rework_id:string|null;
  receipt_actor:string|null;receipt_at:Date|null;returned_at:Date|null;
};

/** Route facts are immutable. Exact clause prevents a previous sample or a
 * neighboring step from becoming evidence of this physical receipt. */
export async function craftHandoverForSample(db:Pick<PoolClient,'query'>,sourceId:string,sampleFactId:string){
 const {rows}=await db.query<CraftHandover>(`SELECT handoff.fact_id AS handover_fact_id,handoff.source_id,handoff.route_version,receipt_task.task_id AS receipt_task_id,
   handoff.payload->>'stepId' AS step_id,handoff.payload->>'sampleFactId' AS sample_fact_id,handoff.payload->>'reviewTaskId' AS review_task_id,
   handoff.payload->>'reworkId' AS rework_id,receipt.actor_id AS receipt_actor,receipt.recorded_at AS receipt_at,returned.recorded_at AS returned_at
  FROM digital_development_route_facts handoff JOIN digital_production_tasks receipt_task ON receipt_task.task_id=handoff.task_id
  JOIN digital_production_task_access access ON access.task_id=receipt_task.task_id AND access.source_id=handoff.source_id
  JOIN digital_development_route_facts original ON original.fact_id=$2 AND original.source_id=handoff.source_id AND original.kind='工艺完成'
  JOIN digital_timeline_task_positions work ON work.task_id=original.task_id AND work.phase='work' AND work.step_id::text=handoff.payload->>'stepId'
  LEFT JOIN digital_development_route_facts receipt ON receipt.task_id=receipt_task.task_id AND receipt.kind='工艺文员实收'
   AND receipt.source_id=handoff.source_id AND receipt.route_version=handoff.route_version AND receipt.payload->>'handoverFactId'=handoff.fact_id::text
  LEFT JOIN digital_development_route_facts returned ON returned.task_id=receipt_task.task_id AND returned.kind='工艺接收前退回'
   AND returned.source_id=handoff.source_id AND returned.route_version=handoff.route_version AND returned.payload->>'handoverFactId'=handoff.fact_id::text
  WHERE handoff.source_id=$1 AND handoff.kind='工艺转交文员' AND handoff.payload->>'sampleFactId'=original.fact_id::text
   AND access.task_kind='development_craft_clerk_receipt' LIMIT 2`,[sourceId,sampleFactId]);
 return rows.length===1?rows[0]!:null;
}

/** Project only current samples visible through original order/task permissions.
 * A positioned independent task stays visible when a board-only round advances. */
export async function readCraftHandling(db:PoolClient,actor:TrustedActorContext,sourceId:string,ownerCanEdit:boolean,tasks:readonly DigitalTask[]):Promise<DevelopmentCraftHandling[]>{
 if(!await boardRevisionAvailable(db))return [];
 const policy=new DigitalProductionAccessPolicy(db),root=isRootActor(actor);
 const design=root||actor.actorRoles.includes('sample_designer')&&await policy.activeRole(actor.actorId,'sample_designer');
 const clerk=root||actor.actorRoles.includes('development_clerk')&&await policy.activeRole(actor.actorId,'development_clerk');
 const maker=root||actor.actorRoles.includes('pattern_room_worker')&&await policy.activeRole(actor.actorId,'pattern_room_worker');
 if(!design&&!clerk&&!maker)return [];
 const scope=new Map(tasks.filter(task=>task.sourceId===sourceId).map(task=>[task.taskId,task]));
 const {rows}=await db.query<{fact_id:string;work_task_id:string;step_id:string;kind:string;photo_ids:string[];
  review_task_id:string|null;review_state:string|null;receipt_task_id:string|null;recipient_name:string|null;handover_id:string|null;recorded_at:Date;received:boolean;returned:boolean;
  rework_started:boolean;craft_label:string|null;live_attempt:boolean;restore_id:string|null;restore_version:number|null}>(`SELECT DISTINCT ON (p.step_id)
   f.fact_id,f.task_id AS work_task_id,p.step_id,c.craft_kind AS kind,
   coalesce(f.payload->'attachmentIds','[]'::jsonb) AS photo_ids,review.task_id AS review_task_id,review.state AS review_state,
   handed.task_id AS receipt_task_id,CASE WHEN handed.task_id IS NULL THEN review_person.display_name ELSE clerk_person.display_name END AS recipient_name,
   handed.fact_id AS handover_id,coalesce(received.recorded_at,handed.recorded_at,f.recorded_at) AS recorded_at,
   received.fact_id IS NOT NULL AS received,returned.fact_id IS NOT NULL AS returned,
   EXISTS(SELECT 1 FROM digital_development_craft_reworks new_attempt WHERE new_attempt.source_id=f.source_id AND new_attempt.original_sample_fact_id=f.fact_id) AS rework_started,
   EXISTS(SELECT 1 FROM digital_development_craft_reworks attempt WHERE attempt.source_id=f.source_id AND attempt.rework_id=p.route_ref AND attempt.closed_at IS NULL) AS live_attempt,
   to_jsonb(c)->'special_craft'->'definition'->>'name' AS craft_label,restorable.rework_id AS restore_id,restorable.version AS restore_version
   FROM digital_development_route_facts f JOIN digital_production_tasks w ON w.task_id=f.task_id AND w.state='completed'
   JOIN digital_timeline_task_positions p ON p.task_id=w.task_id AND p.phase='work' AND p.step_id IS NOT NULL
   JOIN digital_timeline_craft_steps c ON c.step_id=p.step_id AND c.source_id=f.source_id
   LEFT JOIN LATERAL(SELECT t.task_id,t.state,a.assignee_id FROM digital_timeline_task_positions q JOIN digital_production_tasks t ON t.task_id=q.task_id
    JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=f.source_id
    WHERE q.route_ref=p.route_ref AND q.route_version=p.route_version AND q.route_position=p.route_position+1 AND q.step_id=p.step_id
      AND q.phase='confirmation' AND a.task_kind='development_craft_confirmation' AND t.state<>'cancelled' LIMIT 1) review ON true
   LEFT JOIN LATERAL(SELECT h.fact_id,h.task_id,h.recorded_at FROM digital_development_route_facts h
    WHERE h.source_id=f.source_id AND h.kind='工艺转交文员' AND h.payload->>'sampleFactId'=f.fact_id::text
      AND h.payload->>'stepId'=p.step_id::text LIMIT 1) handed ON true
   LEFT JOIN app_users review_person ON review_person.id=review.assignee_id
   LEFT JOIN digital_production_task_access clerk_access ON clerk_access.task_id=handed.task_id AND clerk_access.source_id=f.source_id
   LEFT JOIN app_users clerk_person ON clerk_person.id=clerk_access.assignee_id
   LEFT JOIN digital_development_route_facts received ON received.task_id=handed.task_id AND received.source_id=f.source_id
      AND received.kind='工艺文员实收' AND received.payload->>'handoverFactId'=handed.fact_id::text
   LEFT JOIN digital_development_route_facts returned ON returned.task_id=handed.task_id AND returned.source_id=f.source_id
      AND returned.kind='工艺接收前退回' AND returned.payload->>'handoverFactId'=handed.fact_id::text
   LEFT JOIN LATERAL(SELECT r.rework_id,r.version FROM digital_development_craft_reworks r WHERE r.source_id=f.source_id
     AND r.original_sample_fact_id=f.fact_id AND r.step_id=p.step_id AND r.closed_at IS NULL AND r.price_choice='requote'
     AND r.price_restored_at IS NULL AND NOT EXISTS(SELECT 1 FROM digital_secondary_craft_quote_revisions price
      LEFT JOIN digital_secondary_craft_quote_decisions d USING(quote_id,row_id,revision)
      WHERE price.craft_rework_id=r.rework_id AND price.submitted AND (d.decision IS NULL OR d.decision='approved')) LIMIT 1) restorable ON true
   WHERE f.source_id=$1 AND f.kind='工艺完成' ORDER BY p.step_id,f.sequence DESC`,[sourceId]);
 const document=design&&rows.length?await developmentDocumentRow(db,sourceId):null;
 const results=await Promise.all(rows.map(async row=>{
  const review=row.review_task_id?scope.get(row.review_task_id):undefined,work=scope.get(row.work_task_id);
  const receipt=row.receipt_task_id?scope.get(row.receipt_task_id):undefined;
  if(!work&&!review&&!receipt)return [];
  const reviewOwner=Boolean(design&&review?.canExecute&&(root||review.assigneeId===actor.actorId)),
   clerkOwner=Boolean(clerk&&receipt?.canExecute&&(root||receipt.assigneeId===actor.actorId));
  const returned=row.returned||row.rework_started,active=Boolean(row.handover_id&&!row.received&&!returned);
  const reviewState=Boolean(!row.handover_id&&!returned&&row.review_state==='ready');
  // The maker can read the actual handoff for their already-authorized work.
  // That does not make the designer's task executable or extend it to peers.
  const workOwner=Boolean(maker&&work?.assigneeId===actor.actorId);
  if(!(root||ownerCanEdit||reviewOwner||clerkOwner||workOwner))return [];
  const state:DevelopmentCraftHandling['state']=row.received?'received':returned?'returned':active?'handover':reviewState?'review':'recorded';
  const mayReturn=reviewOwner&&(reviewState||active);
  const mayStart=design&&(root||ownerCanEdit)&&!returned&&!row.live_attempt&&review?.state==='completed'&&(row.received||!row.handover_id);
  const canRework=Boolean(document&&(mayReturn||mayStart)&&await craftDocumentForRework(db,sourceId,row.work_task_id,row.step_id,document));
  return [{stepId:row.step_id,sampleFactId:row.fact_id,label:row.kind==='printing'?'印花':row.kind==='embroidery'?'绣花':row.craft_label??'特殊工艺',
   workTaskId:row.work_task_id,reviewTaskId:row.review_task_id,handoverFactId:row.handover_id,receiptTaskId:row.receipt_task_id,
   state,occurredAt:row.recorded_at.toISOString(),recipientName:row.recipient_name,
   photoIds:row.photo_ids,canConfirm:reviewOwner&&reviewState,canReturn:canRework&&mayReturn,
   canStart:canRework&&mayStart,
   canReceive:clerkOwner&&active&&receipt?.state==='ready',
   ...(design&&(root||ownerCanEdit||reviewOwner)&&row.restore_id&&row.restore_version?{keepPrice:{reworkId:row.restore_id,version:row.restore_version}}:{})}];
 }));
 return results.flat();
}
