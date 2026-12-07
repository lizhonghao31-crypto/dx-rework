import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {TrustedActorContext} from '../tools/repositories.js';
import {isRootActor} from '../access/business-authority.js';
import {businessNow} from '../acceptance-clock/business-time.js';
import {DigitalProductionAccessPolicy,digitalForbidden} from './access-policy.js';
import {ApplicationError} from '../platform/errors.js';
import {craftHandoverForSample} from './development-craft-handover-repository.js';
import {DigitalProductionTaskService} from './task-service.js';
import {plannedRecipient} from './development-arrangement.js';
import {activeCraftReworkPricing} from './secondary-craft-rework-basis.js';
import {originalDevelopmentCraftStep} from './development-board-craft-continuity.js';
import type {AssembledQuotation} from './quotation-assembly.js';
import {approvedDevelopmentCraftWork} from './secondary-craft-quotation.js';

export type ExactIndependentCraft={rework_id:string;source_id:string;document_round:number;step_id:string;version:number;quote_id:string;quote_row_id:string;
 original_sample_fact_id:string;continuation_review_task_id:string|null;phase:'work'|'confirmation'|'logistics';anchor_task_id:string;closed_at:Date|null};
export async function independentCraftTask(db:Pick<PoolClient,'query'>,sourceId:string,taskId:string){
 if(!(await db.query("SELECT to_regclass('digital_development_craft_reworks') IS NOT NULL AS ready")).rows[0]?.ready)return null;
 return (await db.query<ExactIndependentCraft>(`SELECT r.rework_id,r.source_id,r.document_round,r.step_id,r.version,r.quote_id,r.quote_row_id,r.original_sample_fact_id,
   r.continuation_review_task_id,p.phase,r.task_id AS anchor_task_id,r.closed_at FROM digital_production_tasks t JOIN digital_timeline_task_positions p USING(task_id)
  JOIN digital_production_task_access ownership ON ownership.task_id=t.task_id
  JOIN digital_development_craft_reworks r ON r.rework_id=t.route_instance_id AND r.source_id=ownership.source_id
   AND r.document_round=t.route_version AND r.step_id=p.step_id AND p.route_ref=r.rework_id
  JOIN digital_production_tasks first ON first.task_id=r.task_id AND first.route_instance_id=r.rework_id
  WHERE t.task_id=$1 AND r.source_id=$2 LIMIT 1`,[taskId,sourceId])).rows[0]??null;
}

export async function independentCraftCompletionBasis(db:PoolClient,work:ExactIndependentCraft,lock=true){
 const quote=(await db.query<AssembledQuotation>(`SELECT * FROM digital_quotation_documents WHERE quote_id=$1 AND source_id=$2${lock?' FOR UPDATE':''}`,[work.quote_id,work.source_id])).rows[0];
 if(!quote)return null;
 const active=(await activeCraftReworkPricing(db,work.quote_id,lock)).get(work.quote_row_id);
 if(active?.rework_id!==work.rework_id||active.task_id!==work.anchor_task_id)return null;
 const step=await originalDevelopmentCraftStep(db,work.source_id,work.anchor_task_id,work.step_id);
 return step?approvedDevelopmentCraftWork(db,quote,work.source_id,step,active,lock):null;
}

export async function independentCraftReviewSample(db:PoolClient,work:ExactIndependentCraft){
 const {rows}=await db.query<{fact_id:string}>(`SELECT f.fact_id FROM digital_development_route_facts f
  JOIN digital_production_tasks t ON t.task_id=f.task_id AND t.route_instance_id=$3 AND t.state='completed'
  WHERE f.source_id=$1 AND f.task_id=$2 AND f.kind='工艺完成' AND f.payload->>'reworkId'=$3::text LIMIT 2`,
 [work.source_id,work.anchor_task_id,work.rework_id]);
 return rows.length===1?rows[0]!.fact_id:null;
}

export async function afterIndependentCraftWork(db:PoolClient,database:Pool,actor:TrustedActorContext,work:ExactIndependentCraft,workTaskId:string){
 const candidates=(await db.query<{assignee_id:string|null;created_by:string}>(`SELECT existing.assignee_id,s.created_by FROM digital_production_sources s
  LEFT JOIN LATERAL (SELECT access.assignee_id FROM digital_development_route_facts sample
   JOIN digital_production_tasks prior_work ON prior_work.task_id=sample.task_id
   JOIN digital_production_tasks review ON review.route_instance_id=prior_work.route_instance_id AND review.route_version=prior_work.route_version
   JOIN digital_timeline_task_positions p ON p.task_id=review.task_id AND p.step_id=$3 AND p.phase='confirmation'
   JOIN digital_production_task_access access ON access.task_id=review.task_id AND access.source_id=s.source_id AND access.task_kind='development_craft_confirmation'
   WHERE sample.fact_id=$2 AND sample.source_id=s.source_id AND sample.kind='工艺完成' LIMIT 2) existing ON true
  WHERE s.source_id=$1`,[work.source_id,work.original_sample_fact_id,work.step_id])).rows;
 const creator=candidates[0]?.created_by??null,delegated=candidates.length===1?candidates[0]?.assignee_id:null;
 const policy=new DigitalProductionAccessPolicy(db);
 const designer=delegated&&await policy.activeRole(delegated,'sample_designer')?delegated:creator&&await policy.activeRole(creator,'sample_designer')?creator:null;
 const review=await new DigitalProductionTaskService(database).createWithClient(db,actor,{resource:{kind:'source',id:work.source_id},authorizingTaskId:workTaskId,
  kind:'development_craft_confirmation',routeId:work.rework_id,routeVersion:work.document_round,occurrence:1,assigneeId:designer,predecessors:[workTaskId],
  craftAttempt:{reworkId:work.rework_id,stepId:work.step_id,phase:'confirmation'}});
 const name=designer?(await db.query<{display_name:string}>('SELECT display_name FROM app_users WHERE id=$1',[designer])).rows[0]?.display_name??null:null;
 return {reviewTaskId:review.taskId,receiverName:name};
}

export async function afterIndependentCraftReview(db:PoolClient,database:Pool,actor:TrustedActorContext,work:ExactIndependentCraft,reviewTaskId:string){
 const sample=await independentCraftReviewSample(db,work);
 if(!sample)throw Error('当次工艺回样未记录');
 const planned=await plannedRecipient(db,work.source_id,work.document_round,'development_sewing_transfer');
 const previous=planned.planned?planned.id:(await db.query<{id:string}>(`SELECT a.assignee_id AS id FROM digital_development_material_verifications v JOIN digital_production_task_access a USING(task_id)
   WHERE v.source_id=$1 AND v.round_number=$2 AND a.source_id=v.source_id AND a.required_role='development_clerk'`,[work.source_id,work.document_round])).rows[0]?.id;
 const clerk=previous&&await new DigitalProductionAccessPolicy(db).activeRole(previous,'development_clerk')?previous:null;
 const receipt=await new DigitalProductionTaskService(database).createWithClient(db,actor,{resource:{kind:'source',id:work.source_id},authorizingTaskId:reviewTaskId,
  kind:'development_craft_clerk_receipt',routeId:work.rework_id,routeVersion:work.document_round,occurrence:1,assigneeId:clerk,predecessors:[reviewTaskId],
  craftAttempt:{reworkId:work.rework_id,stepId:work.step_id,phase:'logistics'}});
 await db.query(`INSERT INTO digital_development_route_facts(fact_id,source_id,task_id,route_version,kind,payload,actor_id)
  VALUES($1,$2,$3,$4,'工艺转交文员',$5,$6)`,[randomUUID(),work.source_id,receipt.taskId,work.document_round,
  JSON.stringify({stepId:work.step_id,sampleFactId:sample,reviewTaskId,reworkId:work.rework_id,clerkId:clerk,transferredAt:businessNow().toISOString()}),actor.actorId]);
 return {receiptTaskId:receipt.taskId};
}

export async function receiveIndependentCraftSample(db:PoolClient,database:Pool,actor:TrustedActorContext,sourceId:string,
 input:{taskId:string;handoverFactId:string;stepId:string;sampleFactId:string;note:string},key:string){
 const policy=new DigitalProductionAccessPolicy(db);
 if(!isRootActor(actor)&&(!actor.actorRoles.includes('development_clerk')||!await policy.lockActiveRole(actor.actorId,'development_clerk')))return digitalForbidden();
 await policy.assert(actor,'task',input.taskId,'execute');
 const work=await independentCraftTask(db,sourceId,input.taskId),handover=await craftHandoverForSample(db,sourceId,input.sampleFactId);
 if(!work||work.closed_at||work.phase!=='logistics'||work.step_id!==input.stepId||!handover||
  handover.receipt_task_id!==input.taskId||handover.handover_fact_id!==input.handoverFactId||handover.step_id!==input.stepId||
  handover.rework_id!==work.rework_id||handover.returned_at||handover.receipt_at)throw new ApplicationError('DEVELOPMENT_CRAFT_RECEIPT_CONFLICT','本道实样已由其它操作办理，请重新读取本单',409);
 const service=new DigitalProductionTaskService(database),now=businessNow().toISOString();
 await db.query(`INSERT INTO digital_development_route_facts(fact_id,source_id,task_id,route_version,kind,payload,actor_id)
  VALUES($1,$2,$3,$4,'工艺文员实收',$5,$6)`,[randomUUID(),sourceId,input.taskId,work.document_round,
  JSON.stringify({handoverFactId:input.handoverFactId,stepId:input.stepId,sampleFactId:input.sampleFactId,reworkId:work.rework_id,note:input.note,receivedAt:now}),actor.actorId]);
 await service.setConditionWithClient(db,actor,input.taskId,'business_recorded',true,undefined,input.note);
 await service.completeWithClient(db,actor,input.taskId,{note:input.note},`craft-clerk-receipt:${key}`);
 const closed=await db.query('UPDATE digital_development_craft_reworks SET closed_at=$2,version=version+1 WHERE rework_id=$1 AND version=$3 AND closed_at IS NULL',[work.rework_id,now,work.version]);
 if(closed.rowCount!==1)throw new ApplicationError('DEVELOPMENT_CRAFT_RECEIPT_CONFLICT','本道实样依据已经更新，请重新读取',409);
 return {sourceId,stepId:input.stepId,taskId:input.taskId,receivedAt:now};
}
