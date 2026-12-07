import {boardOnlyContinuity,originalCraftQuotationRef,originalDevelopmentCraftStep,type OriginalCraftStep} from './development-board-craft-continuity.js';
import {matchedBoardCraftApprovalBasis} from './secondary-craft-board-lineage.js';
import {fixedTaskPosition} from './fixed-craft-steps.js';
import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {TrustedActorContext} from '../tools/repositories.js';
import {isRootActor} from '../access/business-authority.js';
import {DigitalProductionAccessPolicy,digitalForbidden} from './access-policy.js';
import {businessNow} from '../acceptance-clock/business-time.js';
import {boardRevisionAvailable} from './development-board-revision-route.js';
import {developmentNativeRoute} from './development-native-route.js';
import {developmentDocumentRow} from './development-round-repository.js';
import {DigitalProductionTaskService} from './task-service.js';
import {plannedRecipient} from './development-arrangement.js';
import type {AssembledQuotation} from './quotation-assembly.js';
import {approvedSecondaryCraftRowsForDevelopmentWork} from './secondary-craft-quotation.js';

export type NativeCraftReview={sourceId:string;routeId:string;round:number;position:number;stepId:string;sampleFactId:string;reviewTaskId:string;nextKind:string|null};

/** Original combined or unpositioned records are not guessed to be one step.
 * The actual adopted predecessor and its immutable sample identify a review. */
export async function originalCraftReview(db:Pick<PoolClient,'query'>,sourceId:string,reviewTaskId:string):Promise<NativeCraftReview|null>{
 if(!await boardRevisionAvailable(db))return null;
 const {rows}=await db.query<{route_ref:string;route_version:number;route_position:number;step_id:string;fact_id:string}>(`SELECT
   review.route_ref,review.route_version,review.route_position,review.step_id,f.fact_id
  FROM digital_timeline_task_positions review JOIN digital_production_task_access a ON a.task_id=review.task_id AND a.source_id=$1
  JOIN digital_timeline_task_positions work ON work.adoption_id=review.adoption_id AND work.route_ref=review.route_ref
   AND work.route_version=review.route_version AND work.route_position=review.route_position-1 AND work.step_id=review.step_id AND work.phase='work'
  JOIN digital_production_tasks t ON t.task_id=work.task_id AND t.state='completed'
  JOIN digital_development_route_facts f ON f.task_id=t.task_id AND f.source_id=$1 AND f.route_version=review.route_version AND f.kind='工艺完成'
  WHERE review.task_id=$2 AND review.phase='confirmation' AND a.task_kind='development_craft_confirmation' LIMIT 2`,[sourceId,reviewTaskId]);
 if(rows.length!==1)return null;
 const row=rows[0]!,adopted=await developmentNativeRoute(db,sourceId,row.route_version);
 if(!adopted||adopted.input.sourceVersions.routeRef!==row.route_ref)return null;
 const current=await developmentDocumentRow(db,sourceId,row.route_version);
 if(current?.document?.quotationMode!=='automatic_v1')return null;
 return {sourceId,routeId:row.route_ref,round:row.route_version,position:row.route_position,stepId:row.step_id,
  sampleFactId:row.fact_id,reviewTaskId,nextKind:adopted.input.route?.find(step=>step.position===row.route_position+1)?.kind??null};
}

export function afterReceiptOnly(nextKind:string|null){
 return nextKind==='development_craft_dispatch'||nextKind==='development_sewing_transfer'||nextKind==='development_sewing';
}

/** Rejecting the first sample does not remove its still-unstarted, adopted next
 * station. A later independent rework or old board round cannot resume it. */
export async function pendingNativeCraftContinuation(db:Pick<PoolClient,'query'>,sourceId:string,reviewTaskId:string,stepId:string,round:number){
 const review=await originalCraftReview(db,sourceId,reviewTaskId);
 if(!review||review.stepId!==stepId||review.round!==round||
  !afterReceiptOnly(review.nextKind)&&review.nextKind!=='development_confirmation')return null;
 const next=(await db.query(`SELECT 1 FROM digital_timeline_task_positions p
  JOIN digital_production_task_access a ON a.task_id=p.task_id AND a.source_id=$1
  WHERE p.route_ref=$2 AND p.route_version=$3 AND p.route_position=$4 LIMIT 1`,[sourceId,review.routeId,round,review.position+1])).rowCount;
 return next?null:review;
}

/** Ordinary newly adopted craft is priced by its exact native step. An old
 * combined/manual route is not retrofitted from a name or a quote task. */
export async function nativeCraftWorkApproval(db:PoolClient,sourceId:string,taskId:string,round:number,lock=true){
 if(!await boardRevisionAvailable(db))return {managed:false,approval:null};
 const original=await developmentDocumentRow(db,sourceId,round);
 if(original?.document?.quotationMode!=='automatic_v1')return {managed:false,approval:null};
 const position=await fixedTaskPosition(db,taskId);
 if(position?.phase!=='work'||!position.step_id)return {managed:false,approval:null};
 const step=await originalDevelopmentCraftStep(db,sourceId,taskId,position.step_id);
 if(!step||step.round_number!==round)return {managed:true,approval:null};
 const quote=(await db.query<AssembledQuotation>(`SELECT * FROM digital_quotation_documents WHERE source_id=$1${lock?' FOR UPDATE':''}`,[sourceId])).rows[0];
 const row=quote?await nativeCraftQuotationRow(db,sourceId,quote,step):null;
 const approval=quote&&row?(await approvedSecondaryCraftRowsForDevelopmentWork(db,quote,lock)).confirmed.get(row)??null:null;
 return {managed:true,approval};
}

export async function nativeCraftQuotationRow(db:Pick<PoolClient,'query'>,sourceId:string,quote:AssembledQuotation,step:OriginalCraftStep){
 const assembly=quote.assembly;
 if(!assembly||quote.source_id!==sourceId)return null;
 const current=assembly.roundNumber===step.round_number;
 if(!current&&!await boardOnlyContinuity(db,sourceId,step.round_number,assembly.roundNumber))return null;
 const original=originalCraftQuotationRef(step);
 const matches=Object.entries(assembly.rows).filter(([,ref])=>ref.kind==='craft'&&ref.stage==='development'&&ref.sourceRef===original.sourceRef&&
  (step.kind!=='special'||ref.craftRef?.libraryId===step.special_craft_id&&ref.craftRef?.libraryVersion===step.special_craft_version));
 if(matches.length!==1)return null;
 const [id,ref]=matches[0]!;
 if(current)return step.kind!=='special'||ref.craftRef?.stepId===step.step_id?id:null;
 // Binding is a property of the adopted original operation, not of a
 // previously approved price. Approval is validated separately by its owner.
 const before=await developmentDocumentRow(db,sourceId,step.round_number),after=await developmentDocumentRow(db,sourceId);
 if(before?.status!=='published'||after?.status!=='published'||after.round_number!==assembly.roundNumber||after.version!==assembly.sourceVersion)return null;
 return await matchedBoardCraftApprovalBasis(db,{sourceId,round:after.round_number,version:after.version,document:after.document,ref},
  {sourceId,round:step.round_number,version:before.version,ref:original,stepId:step.step_id})?id:null;
}

export async function nativeCraftReviewHandover(db:PoolClient,database:Pool,actor:TrustedActorContext,review:NativeCraftReview){
 const {sourceId,round,routeId,reviewTaskId,stepId,sampleFactId}=review;
 const planned=await plannedRecipient(db,sourceId,round,'development_sewing_transfer');
 const verified=planned.planned?planned.id:(await db.query<{id:string}>(`SELECT a.assignee_id AS id FROM digital_development_material_verifications v
  JOIN digital_production_task_access a ON a.task_id=v.task_id AND a.source_id=v.source_id AND a.required_role='development_clerk'
  WHERE v.source_id=$1 AND v.round_number=$2`,[sourceId,round])).rows[0]?.id;
 const policy=new DigitalProductionAccessPolicy(db);
 const clerk=verified&&await policy.activeRole(verified,'development_clerk')?verified:null;
 const occurrence=Number((await db.query(`SELECT coalesce(max(t.occurrence),0)+1 AS next FROM digital_production_tasks t
  JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND a.task_kind='development_craft_clerk_receipt'`,[sourceId])).rows[0].next);
 const receipt=await new DigitalProductionTaskService(database).createWithClient(db,actor,{resource:{kind:'source',id:sourceId},authorizingTaskId:reviewTaskId,
  kind:'development_craft_clerk_receipt',routeId,routeVersion:round,occurrence,assigneeId:clerk,predecessors:[reviewTaskId]});
 const factId=randomUUID();
 await db.query(`INSERT INTO digital_development_route_facts(fact_id,source_id,task_id,route_version,kind,payload,actor_id)
  VALUES($1,$2,$3,$4,'工艺转交文员',$5,$6)`,[factId,sourceId,receipt.taskId,round,
  JSON.stringify({stepId,sampleFactId,reviewTaskId,clerkId:clerk,transferredAt:businessNow().toISOString()}),actor.actorId]);
 return {receiptTaskId:receipt.taskId};
}

export async function assertActualCraftClerk(db:PoolClient,actor:TrustedActorContext,taskId:string){
 const policy=new DigitalProductionAccessPolicy(db);
 if(!isRootActor(actor)&&(!actor.actorRoles.includes('development_clerk')||!await policy.lockActiveRole(actor.actorId,'development_clerk')))digitalForbidden();
 await policy.assert(actor,'task',taskId,'execute');
}
