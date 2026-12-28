import {assertCostEditable} from './final-cost-lock.js';
import {craftDocumentForRework,originalDevelopmentCraftStep} from './development-board-craft-continuity.js';
import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {TrustedActorContext} from '../tools/repositories.js';
import {isRootActor} from '../access/business-authority.js';
import {businessNow} from '../acceptance-clock/business-time.js';
import {ApplicationError} from '../platform/errors.js';
import {DigitalProductionAccessPolicy,digitalForbidden} from './access-policy.js';
import {approvedDevelopmentCraftWork} from './secondary-craft-quotation.js';
import type {AssembledQuotation} from './quotation-assembly.js';
import {DigitalProductionTaskService} from './task-service.js';
import {developmentDocumentRow} from './development-round-repository.js';
import type {StartDevelopmentCraftRework} from '@dx-rework/contracts/digital-development-execution';
import {craftHandoverForSample} from './development-craft-handover-repository.js';
import {boardRevisionAvailable} from './development-board-revision-route.js';
import {activeCraftReworkPricing,restoreOriginalCraftPrice} from './secondary-craft-rework-basis.js';
import {notifyDevelopmentCraftRequote} from './special-craft-quotation-todos.js';
import {pendingNativeCraftContinuation} from './development-native-craft-handover.js';

const conflict=(message:string):never=>{throw new ApplicationError('DEVELOPMENT_CRAFT_REWORK_CONFLICT',message,409);};

/** Only called by the original execution command, under the same production
 * lifecycle lock. The immutable sample decides the craft and previous worker. */
export async function startIndependentCraftRework(db:PoolClient,database:Pool,actor:TrustedActorContext,sourceId:string,input:StartDevelopmentCraftRework){
 const policy=new DigitalProductionAccessPolicy(db);
 if(!isRootActor(actor)&&(!actor.actorRoles.includes('sample_designer')||!await policy.lockActiveRole(actor.actorId,'sample_designer')))return digitalForbidden();
 if(!await boardRevisionAvailable(db))return conflict('独立工艺重做尚未启用');
 const source=(await db.query<{created_by:string}>('SELECT created_by FROM digital_production_sources WHERE source_id=$1 FOR UPDATE',[sourceId])).rows[0];
 const current=await developmentDocumentRow(db,sourceId);
 if(!source||current?.status!=='published')return conflict('开发资料版已更新，请重新核对本道回样');
 const original=(await db.query<{fact_id:string;assignee_id:string|null;craft_kind:string;task_id:string;route_instance_id:string;previous_rework:string|null}>(`SELECT f.fact_id,access.assignee_id,s.craft_kind,t.task_id,t.route_instance_id,f.payload->>'reworkId' AS previous_rework
  FROM digital_development_route_facts f JOIN digital_production_tasks t ON t.task_id=f.task_id AND t.state='completed'
  JOIN digital_production_task_access access ON access.task_id=t.task_id AND access.source_id=f.source_id
  JOIN digital_timeline_task_positions p ON p.task_id=t.task_id AND p.phase='work' AND p.step_id=$2
  JOIN digital_timeline_craft_steps s ON s.source_id=f.source_id AND s.step_id=p.step_id
  WHERE f.source_id=$1 AND f.kind='工艺完成' ORDER BY f.sequence DESC LIMIT 1`,[sourceId,input.stepId])).rows[0];
 if(!original||original.fact_id!==input.sampleFactId) return conflict('原回样已更新或本道没有可核对的实际回样');
 const exact=await craftDocumentForRework(db,sourceId,original.task_id,input.stepId,current);
 if(!exact||input.expectedDocumentVersion!==current.version&&input.expectedDocumentVersion!==exact.document.version)
  return conflict('开发资料版已更新，请重新核对本道回样');
 const {document,step}=exact;
 const review=(await db.query<{task_id:string;state:string}>(`SELECT t.task_id,t.state FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
  JOIN digital_timeline_task_positions p ON p.task_id=t.task_id AND p.phase='confirmation' AND p.step_id=$2
  WHERE a.source_id=$1 AND t.route_instance_id=$3 AND t.state<>'cancelled' AND a.task_kind='development_craft_confirmation' LIMIT 2`,[sourceId,input.stepId,original.route_instance_id])).rows;
 const currentReview=review.length===1?review[0]:undefined,reviewAccess=Boolean(currentReview&&await policy.allowed(actor,'task',currentReview.task_id,'execute'));
 const handover=await craftHandoverForSample(db,sourceId,input.sampleFactId);
 if(input.action==='return'){
  if(!currentReview||currentReview.task_id!==input.reviewTaskId||!reviewAccess)return digitalForbidden();
  if(input.expectedHandoverFactId?(!handover||handover.handover_fact_id!==input.expectedHandoverFactId||handover.receipt_at||handover.returned_at)
   :handover||currentReview.state!=='ready')return conflict('原工艺回样或文员接收已变化，请重新读取');
 }else{
  if(source.created_by!==actor.actorId&&!reviewAccess)return digitalForbidden();
  if(currentReview?.state!=='completed'||handover&&!handover.receipt_at)return conflict('当前回样尚未完成原确认或实收，请从本道待办理退回');
 }
 if(input.priceChoice==='requote')await assertCostEditable(db,actor,sourceId);
 const history=(await db.query<{next:number;duplicate:boolean;active_id:string|null}>(`SELECT coalesce(max(attempt),0)+1 AS next,
  coalesce(bool_or(original_sample_fact_id=$3),false) AS duplicate,
  (array_agg(rework_id) FILTER(WHERE closed_at IS NULL))[1] AS active_id
  FROM digital_development_craft_reworks WHERE source_id=$1 AND step_id=$2`,[sourceId,input.stepId,input.sampleFactId])).rows[0]!;
 if(history.duplicate||history.active_id&&(input.action!=='return'||original.previous_rework!==history.active_id))return conflict('本道回样已有重做，请打开原办理记录');
 const quote=(await db.query<AssembledQuotation>('SELECT * FROM digital_quotation_documents WHERE source_id=$1 FOR UPDATE',[sourceId])).rows[0];
 if(!quote?.assembly)return conflict('本道没有可核对的原批准报价');
 const active=history.active_id?[...(await activeCraftReworkPricing(db,quote.quote_id,true)).values()].find(item=>item.rework_id===history.active_id&&item.step_id===input.stepId):undefined;
 if(history.active_id&&!active)return conflict('本道重做依据已更新，请重新读取');
 const basis=await approvedDevelopmentCraftWork(db,quote,sourceId,step,active,true);
 const selected=basis?.rowId;
 if(!selected||!basis)return conflict('本道没有仍适用的原批准，须在原报价入口核对');
 const worker=original.assignee_id&&await policy.lockActiveRole(original.assignee_id,'pattern_room_worker')?original.assignee_id:null;
 const id=randomUUID(),now=businessNow().toISOString(),round=document.round_number??1;
 const tasks=new DigitalProductionTaskService(database);
 let continuationReviewTaskId:string|null=null;
 if(input.action==='return'){
  const prior=history.active_id?(await db.query<{continuation_review_task_id:string|null}>(`SELECT continuation_review_task_id
   FROM digital_development_craft_reworks WHERE rework_id=$1 AND source_id=$2 AND step_id=$3`,[history.active_id,sourceId,input.stepId])).rows[0]?.continuation_review_task_id:
   currentReview!.task_id;
  if(prior)continuationReviewTaskId=(await pendingNativeCraftContinuation(db,sourceId,prior,input.stepId,round))?.reviewTaskId??null;
  const replaced=handover?.receipt_task_id??currentReview!.task_id;
  if(handover)await db.query(`INSERT INTO digital_development_route_facts(fact_id,source_id,task_id,route_version,kind,payload,actor_id)
   VALUES($1,$2,$3,$4,'工艺接收前退回',$5,$6)`,[randomUUID(),sourceId,replaced,handover.route_version,
   JSON.stringify({handoverFactId:handover.handover_fact_id,sampleFactId:input.sampleFactId,stepId:input.stepId,problem:input.problem}),actor.actorId]);
  if(!await tasks.retireCraftSampleTaskWithClient(db,actor,sourceId,replaced,input.sampleFactId))return conflict('原工艺回样已由其它操作处理');
  if(history.active_id)await db.query(`UPDATE digital_development_craft_reworks SET closed_at=$2,version=version+1
   WHERE rework_id=$1 AND closed_at IS NULL`,[history.active_id,now]);
 }
 await db.query(`INSERT INTO digital_development_craft_reworks(rework_id,source_id,document_round,document_version,step_id,attempt,original_sample_fact_id,problem,
  quote_id,quote_row_id,original_decision_id,price_choice,created_by,created_at,continuation_review_task_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
 [id,sourceId,round,document.version,input.stepId,history.next,input.sampleFactId,input.problem,quote.quote_id,selected,basis.decisionId,input.priceChoice,actor.actorId,now,continuationReviewTaskId]);
 const task=await tasks.createWithClient(db,actor,{resource:{kind:'source',id:sourceId},
  ...(reviewAccess&&currentReview?{authorizingTaskId:currentReview.task_id}:{}),kind:original.craft_kind==='embroidery'?'development_embroidery':'development_printing',
  routeId:id,routeVersion:round,occurrence:history.next,craftAttempt:{reworkId:id,stepId:input.stepId,phase:'work'},assigneeId:worker});
 await db.query('UPDATE digital_development_craft_reworks SET task_id=$2,version=version+1 WHERE rework_id=$1',[id,task.taskId]);
 if(input.priceChoice==='requote')await notifyDevelopmentCraftRequote(db,quote,selected,id,now);
 return {sourceId,reworkId:id,stepId:input.stepId,taskId:task.taskId,version:2};
}

export async function keepIndependentCraftPrice(db:PoolClient,actor:TrustedActorContext,sourceId:string,reworkId:string,expectedVersion:number){
 if(!await boardRevisionAvailable(db))return conflict('独立工艺重做尚未启用');
 const policy=new DigitalProductionAccessPolicy(db);
 const root=isRootActor(actor);
 if(!root&&(!actor.actorRoles.includes('sample_designer')||!await policy.lockActiveRole(actor.actorId,'sample_designer')))return digitalForbidden();
 const saved=(await db.query<{original_decision_id:string;quote_id:string;quote_row_id:string;created_by:string;designer_id:string;step_id:string}>(`SELECT
   r.original_decision_id,r.quote_id,r.quote_row_id,r.created_by,s.created_by AS designer_id,r.step_id
  FROM digital_development_craft_reworks r JOIN digital_production_sources s USING(source_id)
  WHERE r.source_id=$1 AND r.rework_id=$2 AND r.closed_at IS NULL FOR UPDATE OF r`,[sourceId,reworkId])).rows[0];
 if(!saved||!root&&actor.actorId!==saved.designer_id&&actor.actorId!==saved.created_by)return digitalForbidden();
 const quote=(await db.query<AssembledQuotation>('SELECT * FROM digital_quotation_documents WHERE quote_id=$1 AND source_id=$2 FOR UPDATE',[saved.quote_id,sourceId])).rows[0];
 if(!quote)return conflict('原批准价已不能核对');
 const version=await restoreOriginalCraftPrice(db,{sourceId,reworkId,expectedVersion,actorId:actor.actorId,decisionId:saved.original_decision_id});
 if(!version)return conflict('本道报价版本已变或报价仍在审批，不能沿用原价');
 // The rollback also undoes restoration if the original supplier, author or
 // approved scope is no longer valid now. The earlier saved price isn't proof.
 const active=(await activeCraftReworkPricing(db,quote.quote_id,true)).get(saved.quote_row_id);
 const step=active?.rework_id===reworkId&&active.task_id?await originalDevelopmentCraftStep(db,sourceId,active.task_id,saved.step_id):null;
 const current=step?await approvedDevelopmentCraftWork(db,quote,sourceId,step,active,true):null;
 if(current?.decisionId!==saved.original_decision_id)return conflict('原工艺批准或加工厂已经失效，不能沿用原价');
 return {sourceId,reworkId,stepId:saved.step_id,version};
}
