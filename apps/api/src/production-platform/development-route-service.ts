import {developmentCraftCompletionBasis} from './development-craft-completion-basis.js';
import {boardOnlyContinuity,originalBoardReplaced} from './development-board-craft-continuity.js';
import {afterIndependentCraftReview,afterIndependentCraftWork,independentCraftReviewSample,independentCraftTask,type ExactIndependentCraft} from './development-independent-craft-handover.js';
import {afterReceiptOnly,assertActualCraftClerk,nativeCraftReviewHandover,originalCraftReview,pendingNativeCraftContinuation} from './development-native-craft-handover.js';
import {craftHandoverForSample} from './development-craft-handover-repository.js';
import {developmentTailPredecessor,isBoardRevisionRound} from './development-board-revision-route.js';
import {BulkPreparationService} from './bulk-preparation-service.js';
import {businessNow} from '../acceptance-clock/business-time.js';
import {developmentOccurrence} from './development-occurrence.js';
import {developmentNativeRound,linkedDevelopmentOrder} from './development-native-round.js';
import {technicalEnrollment,publishedTechnicalArtifact,technicalMeasurementDocument} from './development-technical-repository.js';
import {developmentRevisionSource} from './development-revision-source.js';
import type {DevelopmentMakingUpgrade} from '@dx-rework/contracts/digital-development';
import {plannedRecipient,arrangementsAvailable} from "./development-arrangement.js";
import {DEVELOPMENT_ARRANGEABLE_KINDS} from "@dx-rework/contracts/development-arrangement";
import type {DevelopmentRevision} from "@dx-rework/contracts/digital-development-rounds";
import type {PatternRoomOrderService} from "../pattern-room/order-service.js";
import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {TrustedActorContext} from '../tools/repositories.js';
import {ApplicationError} from '../platform/errors.js';
import {DigitalDevelopmentService} from './development-service.js';
import {DigitalProductionTaskService} from './task-service.js';
import {DigitalProductionAccessPolicy,digitalNotFound} from './access-policy.js';
import {DIGITAL_TASK_ROLES,type DigitalTaskKind} from './task-access-repository.js';
import {materialReadiness} from './development-material-readiness.js';
import type {DevelopmentActualMeasurements,DevelopmentOccurrence} from '@dx-rework/contracts/digital-development-execution';
import {validateDevelopmentMeasurements} from './development-inspection-evidence.js';
import {developmentWorkflowVersion} from './development-sla-enrollment.js';
import {fixedDevelopmentCutter} from './development-fixed-cutting.js';
import {savedDevelopmentRoute} from "./development-sla-enrollment.js";
import {developmentNativeRoute} from './development-native-route.js';
import {fixedTaskPosition} from './fixed-craft-steps.js';
import {legacyIndependentShippingSql} from './development-legacy-shipping.js';
import {developmentDocumentRow} from './development-round-repository.js';
const fail=(message:string):never=>{throw new ApplicationError('DEVELOPMENT_ROUTE_CONFLICT',message,409);};
export type DevelopmentRouteAction={reportAttachmentIds?:string[]|undefined;actualTime?:DevelopmentOccurrence|undefined;measurements?:DevelopmentActualMeasurements|undefined;making?:DevelopmentMakingUpgrade|undefined;attachmentIds?:string[]|undefined;returnNodes?:DevelopmentRevision["affectedNodes"]|undefined;problemCategories?:DevelopmentRevision["categories"]|undefined;craftExecution:'内部'|'外发'|null;taskId:string;note:string;result:'通过'|'退回';nextAssigneeId:string|null;sentDate:string|null;trackingNo:string|null};
export class DevelopmentRouteService {
 constructor(private readonly database:Pool,private readonly patternOrders?:PatternRoomOrderService){}
 private async task(db:PoolClient,sourceId:string,taskId:string){return (await db.query('SELECT t.*,a.task_kind,a.assignee_id FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND t.task_id=$2',[sourceId,taskId])).rows[0]??digitalNotFound();}
 private async recipient(db:PoolClient,sourceId:string,kind:DigitalTaskKind,explicit:string|null,round:number,stepRef?:string){
   const role=DIGITAL_TASK_ROLES[kind],policy=new DigitalProductionAccessPolicy(db);
   if(kind==='development_cutting'&&await developmentWorkflowVersion(db,sourceId)){
     const fixed=await fixedDevelopmentCutter(db);
     if(explicit&&explicit!==fixed?.assigneeId)fail('开发裁板使用固定人员，不逐单分派');
     return fixed?.valid?fixed.assigneeId:null;
   }
   if((DEVELOPMENT_ARRANGEABLE_KINDS as readonly string[]).includes(kind)){
     const saved=await plannedRecipient(db,sourceId,round,kind,stepRef);
     if(saved.planned){if(explicit&&explicit!==saved.id)fail("本轮已保存人员安排，请在总委派页明确改派。");return saved.id&&await policy.activeRole(saved.id,role)?saved.id:null;}
     if(await arrangementsAvailable(db)&&(round>1||!["development_pattern","development_cutting","development_sewing"].includes(kind)))return null;
   }
   if(explicit){if(!await policy.activeRole(explicit,role))fail('下一办理人不具备该节点的有效岗位');return explicit;}
   if(role==='sample_designer'){
     const id=(await db.query('SELECT created_by FROM digital_production_sources WHERE source_id=$1',[sourceId])).rows[0].created_by;
     return await policy.activeRole(id,role)?id:null;
   }
   if(['development_pattern','development_cutting','development_sewing'].includes(kind)){
     const column=kind==='development_pattern'?'pattern_worker_id':kind==='development_cutting'?'cutting_worker_id':'sewing_worker_id';
     const id=(await db.query(`SELECT ${column} AS worker_id FROM digital_development_dispatch WHERE source_id=$1`,[sourceId])).rows[0]?.worker_id;
     return id&&await policy.activeRole(id,role)?id:null;
   }
   const people=(await db.query('SELECT DISTINCT user_id FROM user_role_assignments WHERE role_code=$1 AND revoked_at IS NULL',[role])).rows;
   const active=[];for(const person of people)if(await policy.activeRole(person.user_id,role))active.push(person.user_id);
   return active.length===1?active[0]:null;
 }
 async startRound(db:PoolClient,actor:TrustedActorContext,sourceId:string,kind:DigitalTaskKind,routeId:string,roundNumber:number,authorizingTaskId?:string,predecessorId?:string,nextAssigneeId:string|null=null,requireActualReceipt=false,routePosition?:number){
   const sheet=await new DigitalDevelopmentService(this.database,true).read(actor,sourceId,db,roundNumber),service=new DigitalProductionTaskService(this.database);
   const positioning=kind==='development_craft_dispatch'&&await technicalEnrollment(db,sourceId)?(await db.query(`SELECT t.task_id FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND t.route_version=$2 AND a.task_kind='development_positioning' AND t.state<>'cancelled' ORDER BY t.created_at DESC LIMIT 1`,[sourceId,roundNumber])).rows[0]:null;
   const adopted=sheet.document?.craftSteps?.some(step=>step.craftKind==='special')?await developmentNativeRoute(db,sourceId,roundNumber):null;
   const position=adopted?.input.route?.find(row=>row.position===routePosition),specialStep=adopted?.input.craftSteps?.find(step=>step.stepId===position?.stepId&&step.craftKind==='special');
   const next=await service.createWithClient(db,actor,{resource:{kind:'source',id:sourceId},...(authorizingTaskId?{authorizingTaskId}:{}),kind,routeId,routeVersion:roundNumber,occurrence:roundNumber,...(routePosition===undefined?{}:{routePosition}),assigneeId:await this.recipient(db,sourceId,kind,nextAssigneeId,roundNumber,specialStep?.stepId),predecessors:[...(predecessorId?[predecessorId]:[]),...(positioning?[positioning.task_id]:[])],conditions:kind==='development_sewing'?['pattern_assignment_ready']:kind==='development_cutting'?['materials_ready']:[]});
   if(!requireActualReceipt&&['development_pattern','development_cutting','development_sewing','development_washing'].includes(kind))await service.setConditionWithClient(db,actor,next.taskId,'handover_received',true,undefined,'本轮已交出');
   if(['development_pattern','development_cutting','development_sewing'].includes(kind)){
     const materialState=await materialReadiness(db,sourceId,roundNumber);
     await service.setConditionWithClient(db,actor,next.taskId,'materials_ready',kind==='development_sewing'?materialState.sewingReady:materialState.earlyReady,undefined,'依据本轮逐项核验、到料和问题决定');
   }
   if(kind==='development_sewing'){
     const native=(await db.query(`SELECT to_jsonb(o)->>'status' AS status,o.current_round_id FROM digital_development_pattern_links l
       JOIN pattern_room_orders o USING(order_id) WHERE l.source_id=$1 AND to_jsonb(o)->>'deleted_at' IS NULL`,[sourceId])).rows[0];
     if(native&&['in_progress','pending_confirmation','completed'].includes(native.status)&&
        await developmentNativeRound(db,sourceId,roundNumber)===native.current_round_id)
      await service.setConditionWithClient(db,actor,next.taskId,'pattern_assignment_ready',true,undefined,'原打板执行归属已确认');
   }
   if(kind==='development_tail_check'){
     const boardOnly=await isBoardRevisionRound(db,sourceId,roundNumber);
     if(developmentTailPredecessor(sheet.document!.washing,boardOnly)==='development_sewing'){
       await service.setConditionWithClient(db,actor,next.taskId,'washing_finished',true,undefined,boardOnly?'本轮仅板房复版，不新增洗水或记录洗水结果':'本轮免洗');
     }else{
       const inherited=roundNumber>1?(await db.query('SELECT inherited FROM digital_development_rounds WHERE source_id=$1 AND round_number=$2',[sourceId,roundNumber])).rows[0]?.inherited?.development_washing:null;
       if(inherited)await service.inheritWashingConditionWithClient(db,actor,next.taskId,inherited.taskId,'本轮引用前轮洗水完成证据');
       else await service.setConditionWithClient(db,actor,next.taskId,'washing_finished',true,undefined,'本轮洗水已完成');
     }
   }
   return next;
 }
 async advance(db:PoolClient,actor:TrustedActorContext,sourceId:string,taskId:string,nextAssigneeId:string|null=null,receiptTaskId?:string){
   return this.advanceOriginal(db,actor,sourceId,taskId,nextAssigneeId,receiptTaskId);
 }
 private async advanceOriginal(db:PoolClient,actor:TrustedActorContext,sourceId:string,taskId:string,nextAssigneeId:string|null,receiptTaskId?:string,
  replacement?:{authorizingTaskId:string;reviewTaskId:string;sampleFactId:string;handoverFactId:string}){
   const task=await this.task(db,sourceId,taskId);
   const sheet=await new DigitalDevelopmentService(this.database,true).read(actor,sourceId,db,task.route_version);
   const adopted=await developmentNativeRoute(db,sourceId,task.route_version);
   const fixed=adopted&&adopted.input.sourceVersions.routeRef===task.route_instance_id?adopted.input.route:null;
   const route:DigitalTaskKind[]=fixed?fixed.map(position=>position.kind as DigitalTaskKind):task.route_version===1?await savedDevelopmentRoute(db,sourceId,sheet.document!):(await db.query('SELECT route_nodes FROM digital_development_rounds WHERE source_id=$1 AND round_number=$2',[sourceId,task.route_version])).rows[0].route_nodes;
   const position=fixed?await fixedTaskPosition(db,taskId):null;
   const index=position?Number(position.route_position):route.indexOf(task.task_kind==='development_material_recheck'?'development_materials':task.task_kind);
   if(index<0||index===route.length-1)return null;
   let nextPosition=index+1,nextKind=route[nextPosition]!,requireActualReceipt=false;
   // Only an adopted, positioned craft can have a per-sample receipt. A saved
   // legacy route still advances through its original transfer/receipt rules.
   const review=task.task_kind==='development_craft_confirmation'&&position?.step_id?await originalCraftReview(db,sourceId,taskId):null;
   if(replacement){
     if(!review||!fixed||!position)fail('返工回样不能替代其他路线的前置记录');
   }else if(review&&afterReceiptOnly(nextKind)){
     const handover=await craftHandoverForSample(db,sourceId,review.sampleFactId);
     if(!receiptTaskId||handover?.receipt_task_id!==receiptTaskId||!handover.receipt_at||handover.returned_at)
       fail('先由本单开发文员确认实际收到本道工艺回样');
   }else if(receiptTaskId)fail('该笔实收不能放行其它工序');
   // Only bypass the transfer when sewing is the saved successor. Revisions may inherit sewing.
   if(task.task_kind==='development_craft_confirmation'&&nextKind==='development_sewing_transfer'&&route[index+2]==='development_sewing'){
     const existing=fixed?(await db.query(`SELECT 1 FROM digital_timeline_task_positions p JOIN digital_production_task_access a USING(task_id)
       WHERE a.source_id=$1 AND p.route_ref=$2 AND p.route_version=$3 AND p.route_position=$4`,
       [sourceId,task.route_instance_id,task.route_version,nextPosition])).rowCount:
       (await db.query("SELECT 1 FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id) WHERE a.source_id=$1 AND t.route_version=$2 AND a.task_kind='development_sewing_transfer'",[sourceId,task.route_version])).rowCount;
     if(!existing){
       nextPosition=index+2;nextKind='development_sewing';requireActualReceipt=true;
     }
   }
   if(review){
     // A recorded old receipt may finish that handoff, but it cannot restart a
     // replaced board or certify any operation belonging to its new round.
     if(nextKind!=='development_craft_dispatch'&&await originalBoardReplaced(db,sourceId,task.route_version))return null;
     const existing=(await db.query<{task_id:string;state:string}>(`SELECT t.task_id,t.state FROM digital_timeline_task_positions p
      JOIN digital_production_tasks t USING(task_id) JOIN digital_production_task_access a USING(task_id)
      WHERE a.source_id=$1 AND p.route_ref=$2 AND p.route_version=$3 AND p.route_position=$4 LIMIT 2`,
      [sourceId,task.route_instance_id,task.route_version,nextPosition])).rows;
     if(existing.length>1)return fail('原工艺后继位置存在多个任务，请重新核对');
     if(existing.length)return ['completed','cancelled'].includes(existing[0]!.state)?null:{taskId:existing[0]!.task_id};
   }
   if(task.task_kind==='development_craft_confirmation'&&nextKind==='development_sewing')requireActualReceipt=true;
   if(requireActualReceipt){
       await db.query("INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state) VALUES($1,$2,$3,'development_system_route','digital_development',$4,$5)",[randomUUID(),actor.requestId,actor.actorId,sourceId,JSON.stringify({mode:'system_route',fromTaskId:taskId,round:task.route_version,nextKind,reason:'设计师已确认工艺，沿用本单车板安排；不记录人工转交或实物接收'})]);
   }
   // A verified replacement is a separate task route. Keep the original position
   // and record the actual replacement witness without forging a completed old task.
   const next=await this.startRound(db,actor,sourceId,nextKind,task.route_instance_id,task.route_version,replacement?.authorizingTaskId??receiptTaskId??taskId,
    replacement?undefined:taskId,nextAssigneeId,requireActualReceipt,fixed?nextPosition:undefined);
   if(requireActualReceipt)await new DigitalProductionTaskService(this.database).recordSystemRouteWithClient(db,actor,next.taskId,replacement?.reviewTaskId??taskId);
   if(replacement)await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
    VALUES($1,$2,$3,'development_craft_replacement_continued','digital_development',$4,$5)`,[randomUUID(),actor.requestId,actor.actorId,sourceId,
    JSON.stringify({originalReviewTaskId:taskId,nextTaskId:next.taskId,...replacement})]);
   return next;
 }
 async continueNativeCraftAfterReplacement(db:PoolClient,actor:TrustedActorContext,work:ExactIndependentCraft,sampleFactId:string,taskId:string,received:boolean){
   if(!work.continuation_review_task_id)return;
   const document=await developmentDocumentRow(db,work.source_id);
   if(document?.status!=='published'||(document.round_number??1)!==work.document_round&&
     !await boardOnlyContinuity(db,work.source_id,work.document_round,document.round_number??1))return;
   const original=await pendingNativeCraftContinuation(db,work.source_id,work.continuation_review_task_id,work.step_id,work.document_round);
   if(!original||afterReceiptOnly(original.nextKind)!==received)return;
   const handover=await craftHandoverForSample(db,work.source_id,sampleFactId);
   if(!handover||handover.step_id!==work.step_id||handover.rework_id!==work.rework_id||handover.returned_at||
     (received?handover.receipt_task_id!==taskId||!handover.receipt_at:handover.review_task_id!==taskId))
     return fail('返工回样的转交或实收记录已变化，请重新读取');
   await this.advanceOriginal(db,actor,work.source_id,original.reviewTaskId,null,undefined,
    {authorizingTaskId:taskId,reviewTaskId:handover.review_task_id,sampleFactId,handoverFactId:handover.handover_fact_id});
 }
 async receiveNativeCraftSample(db:PoolClient,actor:TrustedActorContext,sourceId:string,input:{taskId:string;stepId:string;handoverFactId:string;sampleFactId:string;note:string},key:string){
   await assertActualCraftClerk(db,actor,input.taskId);
   const handover=await craftHandoverForSample(db,sourceId,input.sampleFactId);
   if(!handover||handover.rework_id||handover.receipt_task_id!==input.taskId||handover.handover_fact_id!==input.handoverFactId||
     handover.step_id!==input.stepId||handover.receipt_at||handover.returned_at)return fail('该笔工艺回样已变化或已办理，请重新读取');
   const review=await originalCraftReview(db,sourceId,handover.review_task_id);
   if(!review||review.sampleFactId!==input.sampleFactId||review.stepId!==input.stepId)return fail('原工艺回样不属于本次实收');
   const now=businessNow().toISOString(),service=new DigitalProductionTaskService(this.database);
   await db.query(`INSERT INTO digital_development_route_facts(fact_id,source_id,task_id,route_version,kind,payload,actor_id)
    VALUES($1,$2,$3,$4,'工艺文员实收',$5,$6)`,[randomUUID(),sourceId,input.taskId,review.round,JSON.stringify({...input,receivedAt:now}),actor.actorId]);
   await service.setConditionWithClient(db,actor,input.taskId,'business_recorded',true,undefined,input.note);
   await service.completeWithClient(db,actor,input.taskId,{note:input.note},`craft-clerk-receipt:${key}`);
   if(afterReceiptOnly(review.nextKind))await this.advance(db,actor,sourceId,review.reviewTaskId,null,input.taskId);
   return {sourceId,stepId:input.stepId,taskId:input.taskId,receivedAt:now};
 }
 async releaseSewing(db:PoolClient,actor:TrustedActorContext,sourceId:string){
   const sheet=await new DigitalDevelopmentService(this.database,true).read(actor,sourceId,db);
   const roundNumber=sheet.roundNumber??1;
   const tasks=(await db.query("SELECT t.task_id,t.state,a.task_kind FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND a.task_kind IN ('development_pattern','development_cutting','development_sewing','development_sewing_transfer') AND t.state IN ('pending','ready','blocked') AND t.route_version=$2",[sourceId,roundNumber])).rows;
   if(!tasks.length)return;
   const readiness=await materialReadiness(db,sourceId,roundNumber),service=new DigitalProductionTaskService(this.database);
   for(const task of tasks){
     if(task.task_kind==='development_sewing_transfer'){await service.refreshNativeReadinessWithClient(db,actor,task.task_id);continue;}
     // Older unfinished cutting tasks did not contain this gate. Add a condition
     // only to the affected current task; completed history is never rewritten.
     await db.query("INSERT INTO digital_production_task_conditions(task_id,condition_key,stage) VALUES($1,'materials_ready','activation') ON CONFLICT DO NOTHING",[task.task_id]);
     const ready=task.task_kind==='development_sewing'?readiness.sewingReady:readiness.earlyReady;
     const prior=(await db.query("SELECT satisfied FROM digital_production_task_conditions WHERE task_id=$1 AND condition_key='materials_ready'",[task.task_id])).rows[0];
     if(prior.satisfied!==ready||(!ready&&task.state==='ready'))await service.setConditionWithClient(db,actor,task.task_id,'materials_ready',ready,undefined,'本轮材料有效事实重新核实');
     if(ready)await service.refreshBusinessConditionsWithClient(db,actor,task.task_id);
   }
 }
 async complete(db:PoolClient,actor:TrustedActorContext,sourceId:string,input:DevelopmentRouteAction,key:string,reviewSample?:{stepId:string;sampleFactId:string}){
   await new DigitalProductionAccessPolicy(db).assert(actor,'task',input.taskId,'execute');
   const task=await this.task(db,sourceId,input.taskId);
   const currentPlan=await developmentWorkflowVersion(db,sourceId);
   let inspection: {phase:string;unit:string;sizes:string[];measurements:DevelopmentActualMeasurements;artifactRef?:{id:string;version:number}}|undefined;
   if(currentPlan&&(task.task_kind==='development_pre_wash_check'||(task.task_kind==='development_tail_check'&&input.measurements?.length))){
     const sheet=await new DigitalDevelopmentService(this.database,true).read(actor,sourceId,db,task.route_version);
     if(task.task_kind==='development_pre_wash_check'&&sheet.document!.washing==='免洗')fail('免洗开发单没有洗前检查');
     const enrolled=!!await technicalEnrollment(db,sourceId),basis=await technicalMeasurementDocument(db,sourceId,task.route_version,sheet.document!);
     if(enrolled&&!basis)fail('请先形成本轮有效技术基码尺寸表，再记录实际尺寸');
     const document=basis?.document??sheet.document!;
     if(enrolled||document.washing!=='免洗')validateDevelopmentMeasurements(document,input.measurements,enrolled);
     else if(input.measurements?.length)validateDevelopmentMeasurements(document,input.measurements);
     if(input.measurements?.length)inspection={phase:task.task_kind==='development_pre_wash_check'?'洗前':document.washing==='免洗'||await isBoardRevisionRound(db,sourceId,task.route_version)?'尾查':'洗后',unit:document.unit,sizes:document.sizes,measurements:input.measurements,...(basis?.artifactRef?{artifactRef:basis.artifactRef}:{})};
   }
   const scoped=['development_printing','development_embroidery','development_craft_confirmation'].includes(task.task_kind)
    ?await independentCraftTask(db,sourceId,task.task_id):null;
   const nativeReview=!scoped&&task.task_kind==='development_craft_confirmation'?await originalCraftReview(db,sourceId,task.task_id):null;
   if(scoped?.closed_at)fail('本道本次重做已经完成或结束');
   if(scoped?.phase==='confirmation'){
     if(!reviewSample)return fail('请从订单本单资料的当前待办理确认本道回样');
     if(reviewSample.stepId!==scoped.step_id||reviewSample.sampleFactId!==await independentCraftReviewSample(db,scoped))fail('本道回样已变化，请重新读取当前待办理');
   }else if(nativeReview){
     if(!reviewSample||reviewSample.stepId!==nativeReview.stepId||reviewSample.sampleFactId!==nativeReview.sampleFactId)fail('请从本单当前待办理重新核对并确认本道回样');
   }else if(reviewSample)fail('当前任务没有可核对的本道回样');
   const {approval:usedApproval,blockedReason,nativeManaged}=await developmentCraftCompletionBasis(db,sourceId,
    {taskId:task.task_id,taskKind:task.task_kind,round:task.route_version},true,scoped);
   if(blockedReason)fail(blockedReason);
   const kinds:Partial<Record<DigitalTaskKind,string>>={development_craft_dispatch:'发工艺',development_printing:'工艺完成',development_embroidery:'工艺完成',development_print_embroidery:'工艺完成',development_craft_confirmation:'工艺确认',development_sewing_transfer:'转交车板',development_sewing:'车板完成',development_washing:'洗水完成',development_pre_wash_check:'洗前检查',development_tail_check:input.result==='退回'?'尾查退回':'尾查通过',development_confirmation:'最终设计确认',development_shipping:'寄出'};
   const kind=kinds[task.task_kind as DigitalTaskKind];if(!kind||task.state!=='ready')fail('当前节点尚不可办理');
   if(input.result==='退回'&&task.task_kind!=='development_tail_check')fail('实际修改请使用复版入口，不能直接覆盖本轮');
   if(input.result==='退回'&&!input.note.trim()&&!await technicalEnrollment(db,sourceId))fail('请填写内部尾查问题');
   if(input.nextAssigneeId&&task.task_kind!=='development_craft_dispatch')fail('本操作不能改派下一节点，请使用任务改派');
   if(task.task_kind==='development_craft_dispatch'&&!input.craftExecution)fail('请记录工艺内部制作或外发');
   if(task.task_kind==='development_craft_dispatch'){
     if(await technicalEnrollment(db,sourceId)){
       const artifact=await publishedTechnicalArtifact(db,sourceId,task.route_version);
       const position=(await db.query(`SELECT f.payload FROM digital_development_route_facts f JOIN digital_production_tasks t ON t.task_id=f.task_id
         WHERE f.source_id=$1 AND f.route_version=$2 AND f.kind='定位图确认' AND t.state='completed' ORDER BY f.sequence DESC LIMIT 1`,[sourceId,task.route_version])).rows[0];
       if(!artifact||!position||position.payload.artifactSetId!==artifact.artifact.artifactSetId||position.payload.artifactVersion!==artifact.artifact.version)fail('相应裁片和当前纸样的定位图尚未形成；设计定位可与裁板并行，但发工艺前须具备有效定位');
     }
     const sheet=await new DigitalDevelopmentService(this.database,true).read(actor,sourceId,db,task.route_version);
     const saved=await developmentNativeRoute(db,sourceId,task.route_version),position=await fixedTaskPosition(db,task.task_id);
     const route:DigitalTaskKind[]=saved&&position?saved.input.route!.map(row=>row.kind as DigitalTaskKind):task.route_version===1?await savedDevelopmentRoute(db,sourceId,sheet.document!):(await db.query('SELECT route_nodes FROM digital_development_rounds WHERE source_id=$1 AND round_number=$2',[sourceId,task.route_version])).rows[0].route_nodes;
     const nextKind=route[(position?Number(position.route_position):route.indexOf(task.task_kind))+1];
     const recipient=nextKind?await this.recipient(db,sourceId,nextKind,input.nextAssigneeId,task.route_version,saved?.input.craftSteps?.find(step=>step.stepId===position?.step_id&&step.craftKind==='special')?.stepId):null;
     if(!recipient)fail('本轮工艺尚无有效办理人，请开发文员在总委派页安排后再发出。');
     input={...input,nextAssigneeId:recipient};
   }
   if(task.task_kind==='development_shipping'){
     const independent=await db.query(`SELECT 1 FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id)
       WHERE a.source_id=$1 AND t.task_id=$2 AND ${legacyIndependentShippingSql}`,[sourceId,task.task_id]);
     const sheet=await new DigitalDevelopmentService(this.database,true).read(actor,sourceId,db,task.route_version);
     const route:readonly string[]=independent.rowCount?[]:task.route_version===1&&sheet.document?await savedDevelopmentRoute(db,sourceId,sheet.document):
      (await db.query('SELECT route_nodes FROM digital_development_rounds WHERE source_id=$1 AND round_number=$2',[sourceId,task.route_version])).rows[0]?.route_nodes??[];
     const predecessors=route.filter(kind=>kind==='development_confirmation'||kind==='development_patch_confirmation');
     if(predecessors.length){
       const proof=(await db.query(`SELECT 1 FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
        WHERE a.source_id=$1 AND t.route_version=$2 AND a.task_kind=ANY($3::text[]) AND t.state='completed' LIMIT 1`,
       [sourceId,task.route_version,predecessors])).rowCount;
       if(!proof)fail('本轮最终设计确认尚未完成，不能登记寄出');
     }
   }
   if(task.task_kind==='development_shipping'&&(!input.sentDate||!input.trackingNo?.trim()))fail('请填写实际寄出日期和快递号');
   if(task.task_kind==='development_shipping'&&input.sentDate&&input.sentDate>businessNow().toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'}))fail('实际寄出日期不能晚于今天');
   if(task.task_kind==='development_sewing'){
     const readiness=await materialReadiness(db,sourceId,task.route_version);
     if(!readiness.sewingReady)fail(readiness.sewingMissing.map(item=>`${item.name}：${item.missing.join('、')}`).join('；')||'问题面料须供应链总监确认允许使用');
   }
   const revision=task.route_version>1?(await db.query('SELECT output_kind FROM digital_development_rounds WHERE source_id=$1 AND round_number=$2',[sourceId,task.route_version])).rows[0]:{output_kind:(await developmentRevisionSource(db,sourceId))?.outputKind};
   const hasNativeWork=(task.task_kind==='development_sewing'||task.task_kind==='development_confirmation')&&revision?.output_kind!=='工艺布片';
   const native=hasNativeWork?await linkedDevelopmentOrder(db,sourceId,true):null;
   const nativeRoundId=hasNativeWork?await developmentNativeRound(db,sourceId,task.route_version):null;
   if(hasNativeWork&&(!native||!nativeRoundId||native.current_round_id!==nativeRoundId||!this.patternOrders))
     fail('本轮尚无对应的原打板执行轮，请核实本轮制作与派工，不能沿用其他轮的完成记录');
   // Shipping already asks for the true dispatch day. It does not assert a
   // clock instant merely because the operator registered that day later.
   const occurrence=developmentOccurrence(task.task_kind==='development_shipping'?{precision:'date',date:input.sentDate!}:input.actualTime,businessNow(),task.entered_at?new Date(task.entered_at).toISOString():null);
   await db.query('INSERT INTO digital_development_route_facts(fact_id,source_id,task_id,route_version,kind,payload,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),sourceId,input.taskId,task.route_version,kind,JSON.stringify({...input,...occurrence,...(scoped?{reworkId:scoped.rework_id,stepId:scoped.step_id}:{}),...(usedApproval?{approvalId:usedApproval.decisionId,approvalRevision:usedApproval.revision}:{}),...(hasNativeWork?{nativeRoundId}:{}),...(inspection?{inspection}:{})}),actor.actorId]);
   if(hasNativeWork&&native){
     const original=this.patternOrders!.inTransaction(db);
     if(task.task_kind==='development_sewing'){
       if(native.status==='in_progress')await original.completeDevelopment(actor,sourceId,input.taskId,native.order_id,{roundId:native.current_round_id,version:native.version});
       else if(native.status!=='pending_confirmation')fail('原打板执行状态不允许报车板完成');
     }else{
       if(native.status==='pending_confirmation')await original.handoff(actor,native.order_id,{roundId:native.current_round_id,version:native.version},`development-final:${key}`);
       else if(native.status!=='completed')fail('请先完成原打板执行再最终确认');
       await original.activateNextPublishedBoardRound(actor,sourceId,task.route_version,native.order_id);
     }
   }
   const service=new DigitalProductionTaskService(this.database);
   await service.setConditionWithClient(db,actor,input.taskId,'business_recorded',true,undefined,input.note);
   await service.completeWithClient(db,actor,input.taskId,{note:input.note,...(input.actualTime!==undefined||task.task_kind==='development_shipping'?{occurredAt:occurrence.actualCompletedAt}:{})},`route:${key}`);
   if(scoped?.phase==='work')return {taskId:input.taskId,result:input.result,...await afterIndependentCraftWork(db,this.database,actor,scoped,input.taskId)};
   if(scoped?.phase==='confirmation'){
     const handover=await afterIndependentCraftReview(db,this.database,actor,scoped,input.taskId);
     if(scoped.continuation_review_task_id){
       const sample=await independentCraftReviewSample(db,scoped);
       if(!sample)return fail('当次工艺回样未记录');
       await this.continueNativeCraftAfterReplacement(db,actor,scoped,sample,input.taskId,false);
     }
     return {taskId:input.taskId,result:input.result,...handover};
   }
   if(nativeReview){
     const handover=await nativeCraftReviewHandover(db,this.database,actor,nativeReview);
     if(!afterReceiptOnly(nativeReview.nextKind))await this.advance(db,actor,sourceId,input.taskId);
     return {taskId:input.taskId,result:input.result,...handover};
   }
   if(task.task_kind==='development_tail_check')await new BulkPreparationService(this.database).syncSource(db,actor,sourceId);
   if(input.result!=='退回'){
     const next=await this.advance(db,actor,sourceId,input.taskId,input.nextAssigneeId);
     if(nativeManaged&&next){
       const recipient=(await db.query<{display_name:string|null}>(`SELECT u.display_name FROM digital_production_task_access a
        LEFT JOIN app_users u ON u.id=a.assignee_id WHERE a.task_id=$1 AND a.task_kind='development_craft_confirmation'`,[next.taskId])).rows[0];
       return {taskId:input.taskId,result:input.result,reviewTaskId:next.taskId,receiverName:recipient?.display_name??null};
     }
   }
   return {taskId:input.taskId,result:input.result};
 }
}
