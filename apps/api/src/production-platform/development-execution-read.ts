import {missingLinks} from './development-missing-pattern.js';
import {completedCuttingBasis} from './development-cutting-basis.js';
import {developmentCraftCompletionBasis,developmentPricedCraftKind} from './development-craft-completion-basis.js';
import {boardOnlyContinuity,continuingNativeCraftTasks} from './development-board-craft-continuity.js';
import type {PoolClient} from "pg";
import type {TrustedActorContext} from "../tools/repositories.js";
import type {DevelopmentShippingDisplay} from '@dx-rework/contracts/digital-development-workspace';
import {readWorkbenchShipping} from './development-workbench-shipping.js';
import type {DevelopmentSheet} from "@dx-rework/contracts/digital-development";
import type {DigitalTask} from "@dx-rework/contracts/digital-production-tasks";
import type {DevelopmentTechnicalState} from "@dx-rework/contracts/digital-development-technical";
import {isRootActor} from "../access/business-authority.js";
import {DigitalProductionAccessPolicy,isDigitalLeader,isDigitalTechnicalManager} from "./access-policy.js";
import {externalPatternRecords} from "./development-external-pattern-facts.js";
import {fabricCases} from "./development-fabric-cases.js";
import {readMaterialVerification} from "./development-material-verification.js";
import {productionTrials} from './production-trials.js';
import {readArrangement,arrangementsAvailable,plannedRecipient} from "./development-arrangement.js";
import {materialReadiness,type MaterialReadiness} from "./development-material-readiness.js";
import {developmentSlaPlan,savedDevelopmentRoute} from "./development-sla-enrollment.js";
import {developmentNextSteps} from "./development-route.js";
import {fixedDevelopmentCutter,canConfigureDevelopmentCutter} from "./development-fixed-cutting.js";
import {deferredDevelopmentRoute} from './development-native-route.js';
import {readCraftHandling} from './development-craft-handover-repository.js';
import {readDevelopmentCraftCurrent} from './development-craft-current.js';
import {activeIndependentCraftTasks} from './development-independent-craft-tasks.js';
import {boardRevisionAvailable,isBoardRevisionRound} from './development-board-revision-route.js';
import {isWorkbenchBoardContinuation} from './development-workbench-board-brief.js';

export async function activeOriginalBoardTasks(db:Pick<PoolClient,'query'>,sourceId:string,currentRound:number,tasks:DigitalTask[]){
 const prior=tasks.filter(task=>task.routeVersion<currentRound&&task.canExecute&&
  !['completed','cancelled'].includes(task.state)&&['development_pattern','development_cutting','development_sewing','development_tail_check','development_confirmation'].includes(task.taskKind));
 const activeBoardTaskIds:string[]=[],activeBoardTailTaskIds:string[]=[];
 for(const round of new Set(prior.map(task=>task.routeVersion))){
  if(!await isWorkbenchBoardContinuation(db,sourceId,round,currentRound))continue;
  const continuing=prior.filter(task=>task.routeVersion===round);
  activeBoardTaskIds.push(...continuing.map(task=>task.taskId));
  const tail=continuing.find(task=>task.taskKind==='development_tail_check');
  if(tail&&await isBoardRevisionRound(db,sourceId,round))activeBoardTailTaskIds.push(tail.taskId);
 }
 return {activeBoardTaskIds,activeBoardTailTaskIds};
}

export type DevelopmentExecutionFact={
  factId:string;taskId:string|null;kind:string;payload:Record<string,unknown>;actorId:string;recordedAt:Date;
};
type DevelopmentExecutionRouteFact=Omit<DevelopmentExecutionFact,"actorId">&{routeVersion:number;shippingActor?:string|null};
type DevelopmentDispatchSnapshot={version:number;patternWorkerId:string|null;cuttingWorkerId:string|null;sewingWorkerId:string|null};
type DevelopmentPatternPreparation={
  status:string;categorySaved:boolean;priceSaved:boolean;version:number;
  roundId:string;roundType:string;workerId:string|null;workerName:string|null;
};

/** Original response shape; dates and nullable/optional historical fields are not normalized here. */
export interface DevelopmentExecutionSnapshot{
  trialPhotos?:Array<{taskId:string;photoIds:string[]}>;
  trialTasks?:Array<{taskId:string;instructions:string;receipt:boolean;stopped?:boolean}>;
  technical:DevelopmentTechnicalState;
  externalPatterns:Awaited<ReturnType<typeof externalPatternRecords>>;
  canRequestExternalPattern:boolean;
  sewingRecipientName:string|null;
  slaEnrolled:boolean;
  deferredTechnicalWorkflow?:true;
  boardRevisionTail?:true;
  fixedCutting:(Partial<NonNullable<Awaited<ReturnType<typeof fixedDevelopmentCutter>>>>&{canConfigure:boolean})|null;
  reopenMaterialCheck:{taskId:string;supplyTaskId:string;roundNumber:number;expectedDocumentVersion:number;expectedVerificationVersion:number}|null;
  fabricCases:Awaited<ReturnType<typeof fabricCases>>;
  materialVerification:Awaited<ReturnType<typeof readMaterialVerification>>;
  unifiedArrangement:boolean;
  arrangement:Awaited<ReturnType<typeof readArrangement>>;
  canConfirmExecution:boolean;
  sheet:DevelopmentSheet;
  materialReadiness:MaterialReadiness[];
  supplementCheckTaskId:string|null;
  nextSteps:ReturnType<typeof developmentNextSteps>;
  dispatch:DevelopmentDispatchSnapshot|null;
  tasks:DigitalTask[];
  routeFacts:DevelopmentExecutionRouteFact[];
  craftHandling?:Awaited<ReturnType<typeof readCraftHandling>>;
  craftCurrent?:Awaited<ReturnType<typeof readDevelopmentCraftCurrent>>;
  activeCraftTaskIds?:string[];
  inheritedCraftTaskIds?:string[];
  activeBoardTaskIds?:string[];
  cuttingBasis?:Awaited<ReturnType<typeof completedCuttingBasis>>;
  activeBoardTailTaskIds?:string[];
  craftCompletionBlocks?:Array<{taskId:string;reason:string}>;
  shippingDisplay?:DevelopmentShippingDisplay;
  patternOrder:{orderId:string}|null;
  patternPreparation:DevelopmentPatternPreparation|null;
  facts:DevelopmentExecutionFact[];
  canReportFabric:boolean;
  canDispatch:boolean;
  canDecideFabric:boolean;
}

/** Narrow read capabilities only. Each call receives the caller's same snapshot proxy. */
export interface DevelopmentExecutionReaders{
  readSheet:(actor:TrustedActorContext,sourceId:string,client:PoolClient)=>Promise<DevelopmentSheet>;
  readTasks:(actor:TrustedActorContext,taskIds:readonly string[],client:PoolClient)=>Promise<DigitalTask[]>;
  readTechnical:(actor:TrustedActorContext,sourceId:string,round:number,scope:string,client:PoolClient)=>Promise<DevelopmentTechnicalState>;
  readFacts:(client:PoolClient,sourceId:string)=>Promise<DevelopmentExecutionFact[]>;
}

/** Assemble one authorized read snapshot; the service retains connection/transaction ownership. */
export async function readDevelopmentExecutionSnapshot(
  db:PoolClient,actor:TrustedActorContext,sourceId:string,readers:DevelopmentExecutionReaders,
):Promise<DevelopmentExecutionSnapshot>{
    const sheet=await readers.readSheet(actor,sourceId,db);
    const dispatch=(await db.query<DevelopmentDispatchSnapshot>('SELECT version,pattern_worker_id AS "patternWorkerId",cutting_worker_id AS "cuttingWorkerId",sewing_worker_id AS "sewingWorkerId" FROM digital_development_dispatch WHERE source_id=$1',[sourceId])).rows[0]??null;
    const ids=(await db.query<{task_id:string}>("SELECT a.task_id FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id) WHERE a.source_id=$1 AND (a.task_kind<>'development_size_review' OR t.state IN ('completed','cancelled')) ORDER BY a.created_at,a.task_id",[sourceId])).rows;
    const tasks=await readers.readTasks(actor,ids.map(row=>row.task_id),db);
    const routeFacts=(await db.query<DevelopmentExecutionRouteFact>(`SELECT f.fact_id AS "factId",f.task_id AS "taskId",f.route_version AS "routeVersion",f.kind,f.payload,f.recorded_at AS "recordedAt",
       p.display_name AS "shippingActor" FROM digital_development_route_facts f
       LEFT JOIN app_users p ON f.kind='寄出' AND p.id=f.actor_id
       WHERE f.source_id=$1 ORDER BY f.sequence`,[sourceId])).rows;
    const patternOrder=(await db.query<{orderId:string}>('SELECT order_id AS "orderId" FROM digital_development_pattern_links WHERE source_id=$1',[sourceId])).rows[0]??null;
    const patternPreparation=patternOrder&&(await db.query("SELECT to_regclass('pattern_room_rounds') AS relation")).rows[0]?.relation?(await db.query<DevelopmentPatternPreparation>(`SELECT o.status,r.category_id IS NOT NULL AS "categorySaved",r.agreed_amount IS NOT NULL AS "priceSaved",
      o.version,r.round_id AS "roundId",r.round_type AS "roundType",s.worker_user_id AS "workerId",s.worker_name AS "workerName" FROM pattern_room_orders o JOIN pattern_room_rounds r ON r.round_id=o.current_round_id
      LEFT JOIN LATERAL(SELECT worker_user_id,worker_name FROM pattern_room_segments WHERE round_id=r.round_id ORDER BY segment_index DESC LIMIT 1)s ON true
      WHERE o.order_id=$1 AND o.deleted_at IS NULL`,[patternOrder.orderId])).rows[0]??null:null;
    const currentRound=sheet.roundNumber??1;
    const boardRevisionTail=tasks.some(task=>task.taskKind==='development_tail_check'&&task.routeVersion===currentRound)
     &&await isBoardRevisionRound(db,sourceId,currentRound);
    const plannedSewing=await plannedRecipient(db,sourceId,currentRound,'development_sewing');
    const sewingRecipientId=tasks.find(t=>t.taskKind==='development_sewing'&&t.routeVersion===currentRound)?.assigneeId??(plannedSewing.planned?plannedSewing.id:dispatch?.sewingWorkerId);
    const sewingRecipientName=sewingRecipientId?(await db.query("SELECT display_name FROM app_users WHERE id=$1",[sewingRecipientId])).rows[0]?.display_name??null:null;
    const laterRound=currentRound>1?(await db.query<{route_nodes:string[]}>('SELECT route_nodes FROM digital_development_rounds WHERE source_id=$1 AND round_number=$2',[sourceId,currentRound])).rows[0]:undefined;
    const route:string[]=currentRound===1&&sheet.document?await savedDevelopmentRoute(db,sourceId,sheet.document):laterRound?.route_nodes??[];
    const nextSteps=developmentNextSteps(route,tasks,currentRound);
    // Keep the original route readable in first-generation development schemas.
    // The designer-workbench projection only attaches once its enrollment exists.
    const workbenchProjected=(await db.query("SELECT to_regclass('digital_development_preorder_publications') AS registered")).rows[0]?.registered;
    const shippingDisplay=workbenchProjected
     ?(await readWorkbenchShipping(db,actor,[{id:sourceId,sourceId,round:currentRound}])).get(sourceId):undefined;
    const readiness=sheet.document?await materialReadiness(db,sourceId,currentRound):null;
    const supplementTask=readiness?.materials.some(m=>m.required&&!m.available)?tasks.filter(task=>task.routeVersion===currentRound&&task.state==="completed"&&task.canExecute&&["development_materials","development_material_recheck"].includes(task.taskKind)).at(-1):null;

    const currentRecheck=tasks.find(task=>task.routeVersion===currentRound&&task.taskKind==='development_material_recheck'&&task.state==='ready'&&task.canExecute);
    const materialVerification=sheet.document?await readMaterialVerification(db,sourceId,currentRound,sheet.document,sheet.version,currentRecheck?.taskId):null;
    let reopenMaterialCheck:null|{taskId:string;supplyTaskId:string;roundNumber:number;expectedDocumentVersion:number;expectedVerificationVersion:number}=null;
    if(materialVerification?.taskId&&(isRootActor(actor)||(actor.actorRoles.includes('development_clerk')&&await new DigitalProductionAccessPolicy(db).activeRole(actor.actorId,'development_clerk')))){
      const candidate=(await db.query(`SELECT supply.task_id AS supply_id,check_task.task_id AS check_id,v.version FROM digital_production_tasks supply
       JOIN digital_production_task_access sa ON sa.task_id=supply.task_id AND sa.source_id=$1
       JOIN digital_development_material_verifications v ON v.source_id=sa.source_id AND v.round_number=supply.route_version
       LEFT JOIN digital_development_execution_facts f ON f.source_id=sa.source_id AND f.task_id=supply.task_id AND f.kind='补料复核' AND f.payload ? 'returnRequirements'
       JOIN digital_production_tasks check_task ON check_task.task_id=coalesce((f.payload->'returnRequirements'->>'checkTaskId')::uuid,v.task_id) AND check_task.route_instance_id=supply.route_instance_id AND check_task.route_version=supply.route_version
       JOIN digital_production_task_access ca ON ca.task_id=check_task.task_id AND ca.source_id=sa.source_id
       WHERE sa.task_kind='development_material_supply' AND supply.state='ready' AND supply.route_version=$2 AND check_task.state='completed'
       AND v.task_id=check_task.task_id AND ca.task_kind IN ('development_materials','development_material_recheck')
       AND EXISTS(SELECT 1 FROM digital_development_execution_facts returned WHERE returned.source_id=sa.source_id AND returned.task_id=check_task.task_id AND returned.kind='缺项退回')
       ORDER BY f.sequence DESC NULLS LAST LIMIT 1`,[sourceId,currentRound])).rows[0];
      if(candidate&&tasks.some(task=>task.taskId===candidate.check_id&&task.canExecute))reopenMaterialCheck={taskId:candidate.check_id,supplyTaskId:candidate.supply_id,roundNumber:currentRound,expectedDocumentVersion:sheet.version,expectedVerificationVersion:candidate.version};
    }
    const slaEnrolled=Boolean(await developmentSlaPlan(db,sourceId));
    const deferredTechnicalWorkflow=!slaEnrolled&&Boolean(sheet.preorderPublication&&await deferredDevelopmentRoute(db,sourceId));
    const externalPatterns=slaEnrolled||deferredTechnicalWorkflow?await externalPatternRecords(db,sourceId):[];
    const canRequestExternalPattern=isRootActor(actor)||actor.actorRoles.includes('pattern_room_supervisor')&&await new DigitalProductionAccessPolicy(db).activeRole(actor.actorId,'pattern_room_supervisor');
    const craftHandling=await readCraftHandling(db,actor,sourceId,sheet.canEdit,tasks);
    const activeCraft=await activeIndependentCraftTasks(db,sourceId,currentRound),inheritedCraftTaskIds:string[]=[];
    if(currentRound>1&&(await boardRevisionAvailable(db))){
      const old=await continuingNativeCraftTasks(db,sourceId,currentRound-1);
      const authorizedWork=new Map(craftHandling.map(item=>[item.workTaskId,item.stepId]));
      // Completed original samples are still an exact display basis after a
      // board-only roll. Do not promote the past task to active or infer a
      // match from its label or the visible round's current craft typology.
      const sampled=tasks.filter(task=>task.sourceId===sourceId&&task.routeVersion<currentRound&&task.state==='completed'&&
        Boolean(task.stepRef&&authorizedWork.get(task.taskId)===task.stepRef));
      const intact=new Set<number>();
      for(const round of new Set([...old.map(task=>task.route_version),...sampled.map(task=>task.routeVersion)])){
        if(await boardOnlyContinuity(db,sourceId,round,currentRound))intact.add(round);
      }
      for(const task of old)if(intact.has(task.route_version))activeCraft.add(task.task_id);
      for(const task of sampled)if(intact.has(task.routeVersion))inheritedCraftTaskIds.push(task.taskId);
    }
    const trials=await productionTrials(db,sourceId);
    const trialTasks=tasks.flatMap(task=>{
      const t=trials.find(row=>row.taskId===task.taskId||row.receipt===task.taskId);
      return t&&task.canExecute?[{taskId:task.taskId,instructions:t.instructions,receipt:t.receipt===task.taskId,stopped:Boolean(t.stopped)}]:[];
    });
    const craftCurrent=await readDevelopmentCraftCurrent(db,sourceId,currentRound,actor.actorId,tasks,craftHandling,new Set([...activeCraft,...inheritedCraftTaskIds]));
    const craftCompletionBlocks:Array<{taskId:string;reason:string}>=[];
    for(const task of tasks)if(task.canExecute&&task.state==='ready'&&developmentPricedCraftKind(task.taskKind)){
      const {blockedReason}=await developmentCraftCompletionBasis(db,sourceId,{...task,round:task.routeVersion},false);
      if(blockedReason)craftCompletionBlocks.push({taskId:task.taskId,reason:blockedReason});
    }
    const activeCraftTaskIds=tasks.filter(task=>activeCraft.has(task.taskId)).map(task=>task.taskId);
    const {activeBoardTaskIds,activeBoardTailTaskIds}=await activeOriginalBoardTasks(db,sourceId,currentRound,tasks);
    const technical=await readers.readTechnical(actor,sourceId,currentRound,'整款',db);
    const cuts=tasks.filter(t=>t.taskKind==='development_cutting'&&t.state==='completed').map(t=>t.taskId);
    return {
      ...(sheet.canEdit?{trialPhotos:trials.flatMap(t=>t.returned?[{taskId:t.taskId,photoIds:t.returned}]:[])}:{}),
      ...(trialTasks.length?{trialTasks}:{}),
      ...(technical.enrolled?{missingPaper:await missingLinks(db,sourceId,tasks.filter(t=>t.taskKind==='development_pattern'&&t.state!=='completed'&&t.state!=='cancelled').map(t=>t.taskId))}:{}),
      ...(technical.enrolled&&cuts.length?{cuttingBasis:await completedCuttingBasis(db,sourceId,cuts)}:{}),
      ...(shippingDisplay?{shippingDisplay}:{}),
      technical,
      externalPatterns,
      canRequestExternalPattern,
      sewingRecipientName,
      slaEnrolled,...(deferredTechnicalWorkflow?{deferredTechnicalWorkflow:true as const}:{}),
      fixedCutting:slaEnrolled||deferredTechnicalWorkflow?{...await fixedDevelopmentCutter(db),canConfigure:await canConfigureDevelopmentCutter(db,actor)}:null,
      reopenMaterialCheck,
      fabricCases:await fabricCases(db,sourceId),
      materialVerification,
      unifiedArrangement:await arrangementsAvailable(db),
      arrangement:await readArrangement(db,actor,sourceId),
      canConfirmExecution:isRootActor(actor)||actor.actorRoles.includes("pattern_room_supervisor"),
      sheet,
      materialReadiness:readiness?.materials??[],
      supplementCheckTaskId:supplementTask?.taskId??null,
      nextSteps,
      dispatch,
      tasks,
      routeFacts,
      ...(boardRevisionTail?{boardRevisionTail:true as const}:{}),
      ...(craftHandling.length?{craftHandling}:{}),
      ...(craftCurrent.length?{craftCurrent}:{}),
      ...(craftCompletionBlocks.length?{craftCompletionBlocks}:{}),
      ...(activeCraftTaskIds.length?{activeCraftTaskIds}:{}),
      ...(inheritedCraftTaskIds.length?{inheritedCraftTaskIds}:{}),
      ...(activeBoardTaskIds.length?{activeBoardTaskIds}:{}),
      ...(activeBoardTailTaskIds.length?{activeBoardTailTaskIds}:{}),
      patternOrder,
      patternPreparation,
      facts:await readers.readFacts(db,sourceId),
      canReportFabric:isRootActor(actor)||actor.actorRoles.some(role=>["pattern_room_worker","pattern_room_supervisor","order_merchandiser"].includes(role)),
      canDispatch:isDigitalLeader(actor)||isDigitalTechnicalManager(actor)||actor.actorRoles.includes("development_clerk"),
      canDecideFabric:isDigitalLeader(actor)
    };
}
