import {accessoryReceiptSql} from './development-accessory-supplement.js';
import {attachDevelopmentRegistrations,developmentResponsibilityWindow,developmentReadyCorrectionSql,developmentNativeReadySql} from './development-responsibility-window.js';
import {developmentCraftInstances,craftInstanceAggregates,continuingCraftPlanInstances,type CraftPlanContinuation} from './development-craft-instance-evidence.js';
import {boardRevisionAvailable} from './development-board-revision-route.js';
import {developmentCapturedWindow} from './development-captured-window.js';
import {validateDigitalSlaSnapshot} from '@dx-rework/contracts/digital-sla';
import type { PoolClient } from "pg";
import type { SlaPlan, SlaNodeFact, SlaTime } from "@dx-rework/domain/digital-sla-plan";
import type { BusinessTime } from "@dx-rework/domain/business-clock";
import { developmentSlaPlan } from "./development-sla-enrollment.js";

type DB = Pick<PoolClient, "query">;
const iso = (value: Date | string) => new Date(value).toISOString();

/** A handoff receipt is not interchangeable with advancing the original route.
 * Read the actual continuation decision, bound to this rework and handoff. */
async function nativePlanContinuations(db:DB,sourceId:string){
  return (await db.query<CraftPlanContinuation>(`SELECT DISTINCT ON (r.continuation_review_task_id)
    r.continuation_review_task_id AS original_review_id,r.step_id,r.rework_id,actual.replacement_review_id,actual.accepted_task_id
    FROM digital_development_craft_reworks r LEFT JOIN LATERAL (
      SELECT a.after_state->>'reviewTaskId' AS replacement_review_id,a.after_state->>'authorizingTaskId' AS accepted_task_id
      FROM audit_events a JOIN digital_development_route_facts h ON h.source_id=r.source_id AND h.route_version=r.document_round
        AND h.kind='工艺转交文员' AND h.fact_id::text=a.after_state->>'handoverFactId'
        AND h.payload->>'reworkId'=r.rework_id::text AND h.payload->>'stepId'=r.step_id::text
        AND h.payload->>'reviewTaskId'=a.after_state->>'reviewTaskId' AND h.payload->>'sampleFactId'=a.after_state->>'sampleFactId'
      WHERE a.action='development_craft_replacement_continued' AND a.entity_type='digital_development' AND a.entity_id=r.source_id::text
        AND a.after_state->>'originalReviewTaskId'=r.continuation_review_task_id::text
        AND (a.after_state->>'authorizingTaskId'=h.payload->>'reviewTaskId' OR (
          a.after_state->>'authorizingTaskId'=h.task_id::text AND EXISTS(SELECT 1 FROM digital_development_route_facts receipt
            WHERE receipt.source_id=h.source_id AND receipt.task_id=h.task_id AND receipt.kind='工艺文员实收'
              AND receipt.payload->>'handoverFactId'=h.fact_id::text AND receipt.payload->>'sampleFactId'=h.payload->>'sampleFactId')))
      ORDER BY a.id LIMIT 1
    ) actual ON true WHERE r.source_id=$1 AND r.continuation_review_task_id IS NOT NULL
    ORDER BY r.continuation_review_task_id,r.attempt DESC`,[sourceId])).rows;
}

/** A legacy source may have real tasks without a saved SLA model. Read their
 * current native instances, never fabricate a plan target or collapse attempts.
 * The caller has already authorized the whole source's timing evidence.
 */
export async function developmentNativeFacts(db: DB, sourceId: string, time: BusinessTime,onFutureEvidence?:(at:string)=>void): Promise<Record<string, SlaNodeFact>> {
  const rows = (await db.query(`SELECT t.task_id,t.state,t.entered_at,t.entered_quality,t.completed_at,t.completed_quality,a.task_kind,${developmentReadyCorrectionSql('t.task_id')} AS ready_correction,
      EXISTS(SELECT 1 FROM digital_production_task_events e WHERE e.task_id=t.task_id AND e.event_kind='material_returned') AS returned,
      EXISTS(SELECT 1 FROM digital_development_route_facts f WHERE f.task_id=t.task_id AND f.kind='尾查退回') AS rejected
    FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
    WHERE a.source_id=$1 AND t.route_version=coalesce((SELECT max(round_number) FROM digital_development_rounds WHERE source_id=$1),1)
    ORDER BY t.created_at,t.task_id`, [sourceId])).rows;
  await attachDevelopmentRegistrations(db,rows);
  return Object.fromEntries(rows.map(row => {
    const complete = row.state === 'completed' && !row.returned && !row.rejected;
    const trusted = (at: Date | string | null, quality: string) => {
      if(!at||!['现场登记','已核实'].includes(quality))return false;
      const observed=iso(at);if(Date.parse(observed)>Date.parse(time.now)){onFutureEvidence?.(observed);return false;}return true;
    };
    const registration=row.registration_readiness;
    const registered=registration?developmentResponsibilityWindow(row,registration.at,{enteredAt:registration.at,basis:[registration.reference]}):null;
    const entered=registered?.at??(registration?null:row.entered_at),quality=registered?.quality??row.entered_quality;
    return [`${row.task_kind}:task:${row.task_id}`, { evidence: `task:${row.task_id}`, businessCompleted: complete,
      ...(trusted(entered,quality) ? { startedAt: iso(entered) } : {}),
      ...(complete && trusted(row.completed_at, row.completed_quality) ? { completedAt: iso(row.completed_at) } : {}) }];
  }));
}

/** Original source/round evidence remains authoritative after conversion to a mother order.
 * This reader neither invents history nor changes P0. Correction rounds remain separate records.
 */
export async function developmentSlaEvidence(db: DB, sourceId: string, time: BusinessTime,onFutureEvidence?:(at:string)=>void,requestedRound?:number) {
  const saved = await developmentSlaPlan(db, sourceId);
  if (!saved) return null;
  if (saved.business_time.scenarioId !== time.scenarioId) throw new Error("Development/order SLA clock scope mismatch");
  const rows = (await db.query(`SELECT t.task_id,${developmentReadyCorrectionSql('t.task_id')} AS ready_correction,t.route_instance_id,t.route_version,t.state,t.entered_quality,t.entered_at AS task_entered_at,t.completed_at,t.completed_quality,
      a.task_kind,d.entered_at,d.due_at,d.sla_basis,${developmentNativeReadySql('t.task_id','current_window.sla_basis')} AS native_readiness,
      current_window.entered_at AS instance_entered_at,current_window.due_at AS instance_due_at,current_window.warning_at AS instance_warning_at,current_window.sla_basis AS instance_sla_basis,
      ARRAY(SELECT dependency.predecessor_id::text FROM digital_production_task_dependencies dependency WHERE dependency.task_id=t.task_id ORDER BY dependency.predecessor_id) AS predecessor_ids,
      (SELECT e.event_id FROM digital_production_task_events e WHERE e.task_id=t.task_id
        AND e.event_kind='time_corrected' ORDER BY e.recorded_at DESC,e.event_id DESC LIMIT 1) AS correction_id,
      EXISTS(SELECT 1 FROM digital_production_task_events e WHERE e.task_id=t.task_id AND e.event_kind='material_returned') AS returned,
      EXISTS(SELECT 1 FROM digital_development_route_facts f WHERE f.task_id=t.task_id AND f.kind='尾查退回') AS rejected
    FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
    LEFT JOIN LATERAL(SELECT r.* FROM digital_production_deadline_revisions r WHERE r.task_id=t.task_id
      ORDER BY CASE WHEN t.state='completed' AND r.reason='completion' THEN 0 ELSE 1 END,r.revision_id DESC LIMIT 1)d ON true
    LEFT JOIN LATERAL(SELECT r.entered_at,r.due_at,r.warning_at,r.sla_basis FROM digital_production_deadline_revisions r WHERE r.task_id=t.task_id ORDER BY r.revision_id DESC LIMIT 1)current_window ON true
    WHERE a.source_id=$1 AND NOT ${accessoryReceiptSql('t')} ORDER BY t.route_version,t.created_at,t.task_id`, [sourceId])).rows;
  await attachDevelopmentRegistrations(db,rows);
  const responsibility=(row:typeof rows[number])=>developmentResponsibilityWindow({...row,entered_at:Object.hasOwn(row,'task_entered_at')?row.task_entered_at:row.entered_at},Object.hasOwn(row,'instance_entered_at')?row.instance_entered_at:row.entered_at,Object.hasOwn(row,'instance_sla_basis')?row.instance_sla_basis:row.sla_basis,rows);
  const responsibilityBasis=(row:typeof rows[number])=>row.instance_sla_basis??row.sla_basis;
  const deadline=(row:typeof rows[number])=>responsibility(row).at&&(Object.hasOwn(row,'instance_due_at')?row.instance_due_at:row.due_at)?iso(Object.hasOwn(row,'instance_due_at')?row.instance_due_at:row.due_at):null;
  const instances=developmentCraftInstances(sourceId,rows,time,onFutureEvidence),scopedTasks=new Set(instances.map(instance=>instance.taskId));
  // Standalone rework never reopens completed work. An exact replacement
  // recorded as continuing the native route settles its original plan window.
  const originalPlanCraftInstances=instances.filter(instance=>!instance.independentRework);
  const continuations=instances.some(instance=>instance.independentRework)&&await boardRevisionAvailable(db)
    ?await nativePlanContinuations(db,sourceId):[];
  const planCraftInstances=continuations.length?continuingCraftPlanInstances(instances,rows,continuations,time,onFutureEvidence):originalPlanCraftInstances;
  const independentIds=new Set(instances.filter(instance=>instance.independentRework).map(instance=>instance.taskId));
  const facts: Record<string, SlaNodeFact> = {};
  const first = rows.filter(row => row.route_version === 1&&!independentIds.has(row.task_id));
  const businessCompleted = (row: typeof first[number]) => row.state === "completed" && !row.returned && !row.rejected;
  const accepted = (row: typeof first[number]) => row.state === "completed" && row.completed_at
    && ["现场登记", "已核实"].includes(row.completed_quality) && !row.returned && !row.rejected;
  const aliases: Record<string, string> = { development_material_recheck: "development_materials",
    development_craft_confirmation: "development_craft_return", development_external_pattern: "external_pattern" };
  for (const row of first) {
    if(scopedTasks.has(row.task_id))continue;
    const nodeId = aliases[row.task_kind] ?? row.task_kind;
    if (!saved.plan_json.nodes.some((node: { id: string }) => node.id === nodeId)) continue;
    // An inherited legacy task/policy is not proof of a captured new-model window.
    if (!row.sla_basis) continue;
    const fact: SlaNodeFact = { evidence: `task:${row.task_id}:round:1${row.correction_id ? `;correction:${row.correction_id}` : ""}` };
    fact.businessCompleted = businessCompleted(row);
    // Older revisions may contain a planned tail-window start as entered_at.
    // Recover the actual native return without rewriting any frozen deadline/history.
    const enteredAt = nodeId === "development_craft_return"
      ? [...first].reverse().find(candidate => ["development_printing", "development_embroidery", "development_print_embroidery"].includes(candidate.task_kind) && accepted(candidate))?.completed_at
      : responsibility(row).at;
    if(enteredAt){if(Date.parse(iso(enteredAt))<=Date.parse(time.now))fact.startedAt=iso(enteredAt);else onFutureEvidence?.(iso(enteredAt));}
    const captured=developmentCapturedWindow(row,fact.startedAt??null,fact.evidence);if(captured)fact.responsibilityWindow=captured;
    if(fact.responsibilityWindow?.calendar)fact.standardCalendar=fact.responsibilityWindow.calendar;
    if(typeof responsibilityBasis(row)?.warningRatio==='number')fact.standardWarningPercent=responsibilityBasis(row).warningRatio*100;
    if (typeof responsibilityBasis(row)?.seconds==='number') fact.standardMinutes = responsibilityBasis(row).seconds / 60;
    if (accepted(row)) {
      fact.completedAt = iso(row.completed_at);
      fact.completedDeadline = { at: deadline(row), exclusive: responsibilityBasis(row)?.exclusive===true,
        reasons: deadline(row) ? [] : ["原任务没有独立时限或可信起点"] };
    } else if (row.state === "completed" && !row.completed_at) {
      // Business completion remains valid. The evaluator separately marks its timing unrated.
    } else if (row.returned || row.rejected || row.state === "blocked" || row.state === "cancelled") {
      fact.waitingFor = { reason: row.rejected ? "尾查退回，沿原纠正流程办理" : row.returned ? "资料退回，待原核配流程处理" : row.state === "cancelled" ? "原任务已取消，不能当作完成" : "原任务前置条件尚未满足", source: fact.evidence };
    }
    // A later successful recheck completes the same responsibility window without resetting its start.
    if (nodeId === "external_pattern" || !facts[nodeId]?.completedAt || fact.completedAt) facts[nodeId] = fact;
  }
  const originalFacts = structuredClone(facts);
  const latestRound = (await db.query(`SELECT round_number,route_nodes,inherited,published_at FROM digital_development_rounds
    WHERE source_id=$1${requestedRound!==undefined?' AND round_number=$2':''} ORDER BY round_number DESC LIMIT 1`, requestedRound!==undefined?[sourceId,requestedRound]:[sourceId])).rows[0];
  // originalFacts preserves the first attempt. Newly required work in a later
  // round owns its own task window; absent current evidence never borrows R/D/A.
  for (const kind of (latestRound?.route_nodes ?? []) as string[]) {
    const nodeId = aliases[kind] ?? kind;
    if (!saved.plan_json.nodes.some((node: { id: string }) => node.id === nodeId)) continue;
    const current = rows.filter(row => !scopedTasks.has(row.task_id) && row.route_version === latestRound.round_number
      && (aliases[row.task_kind] ?? row.task_kind) === nodeId);
    const row = [...current].reverse().find(accepted) ?? current.at(-1);
    const fact: SlaNodeFact = { evidence: `development-round:${sourceId}:${latestRound.round_number}${row ? `;task:${row.task_id}` : ""}` };
    fact.businessCompleted = Boolean(row && businessCompleted(row));
    if(!fact.startedAt&&row?.sla_basis&&responsibility(row).at&&Date.parse(responsibility(row).at!)>Date.parse(time.now))onFutureEvidence?.(responsibility(row).at!);
    if (!fact.startedAt && row?.sla_basis && responsibility(row).at && Date.parse(responsibility(row).at!) <= Date.parse(time.now)) {
      fact.startedAt = responsibility(row).at!;
      if(typeof responsibilityBasis(row)?.warningRatio==='number')fact.standardWarningPercent=responsibilityBasis(row).warningRatio*100;
    if (typeof responsibilityBasis(row)?.seconds==='number') fact.standardMinutes = responsibilityBasis(row).seconds / 60;
    }
    if(row){const captured=developmentCapturedWindow(row,fact.startedAt??null,fact.evidence);if(captured)fact.responsibilityWindow=captured;if(fact.responsibilityWindow?.calendar)fact.standardCalendar=fact.responsibilityWindow.calendar;}
    if (row && accepted(row) && row.sla_basis) {
      fact.completedAt = iso(row.completed_at);
      fact.completedDeadline = { at: deadline(row),
        exclusive: responsibilityBasis(row)?.exclusive===true, reasons: deadline(row) ? [] : ["本轮没有可信截止点"] };
    } else fact.waitingFor = { reason: `第${latestRound.round_number}轮${row?.state === "cancelled" ? "已取消，不能当作完成" : "纠正尚未有效完成"}`, source: fact.evidence };
    facts[nodeId] = fact;
  }
  // 工艺回收确认 is inside the parent window: its completion closes that window,
  // not the earlier processing report. The original processing task remains visible in history.
  for (const nodeId of ["development_printing", "development_embroidery", "development_print_embroidery"]) {
    const parent = facts[nodeId];
    if (!parent) continue;
    const receipt = facts.development_craft_return;
    delete parent.completedAt;
    parent.businessCompleted = Boolean(receipt?.businessCompleted || receipt?.completedAt);
    if (receipt?.completedAt) { parent.completedAt = receipt.completedAt; parent.evidence += `;${receipt.evidence}`; }
    else { delete parent.completedDeadline; parent.waitingFor = { reason: "工艺回收尚未确认", source: parent.evidence }; }
  }
  // Scoped routes never reuse the last kind-level task or another step's return.
  const selectedRound=requestedRound??latestRound?.round_number??Math.max(1,...rows.map(row=>Number(row.route_version)));
  for(const key of new Set(planCraftInstances.filter(instance=>instance.round===selectedRound).map(instance=>instance.definitionId)))delete facts[key];
  for(const key of new Set(originalPlanCraftInstances.filter(instance=>instance.round===1).map(instance=>instance.definitionId)))delete originalFacts[key];
  Object.assign(facts,craftInstanceAggregates(planCraftInstances,selectedRound));Object.assign(originalFacts,craftInstanceAggregates(originalPlanCraftInstances,1));
  // A published correction can explicitly adopt a completed prior task rather
  // than recreate it. Restore exactly that reference, never the latest kind
  // from another round or every sibling sharing its technical kind.
  const adoptedAt=latestRound?.published_at?iso(latestRound.published_at):null;
  if(adoptedAt&&Date.parse(adoptedAt)>Date.parse(time.now))onFutureEvidence?.(adoptedAt);
  if(selectedRound>1&&adoptedAt&&Date.parse(adoptedAt)<=Date.parse(time.now))for(const [kind,reference] of Object.entries(latestRound.inherited??{})){
    const ref=reference as {taskId?:unknown;roundNumber?:unknown}|null,nodeId=aliases[kind]??kind;
    if(!ref||typeof ref.taskId!=='string'||!Number.isSafeInteger(ref.roundNumber)||Number(ref.roundNumber)>=selectedRound)continue;
    if((latestRound.route_nodes as string[]).some(key=>(aliases[key]??key)===nodeId)||planCraftInstances.some(instance=>instance.round===selectedRound&&instance.definitionId===nodeId))continue;
    const own=planCraftInstances.find(instance=>instance.sourceId===sourceId&&instance.taskId===ref.taskId&&instance.round===ref.roundNumber&&instance.definitionId===nodeId&&instance.eligible&&instance.fact.businessCompleted);
    if(!own)continue;
    const inherited=craftInstanceAggregates([own],own.round)[nodeId];
    if(inherited){inherited.evidence+=`;adopted:development-round:${sourceId}:${selectedRound};inherited:${own.taskId}:round:${own.round}`;facts[nodeId]=inherited;}
  }
  // Ordinary development tasks are instances too. Keep kind summaries for the
  // original plan, but expose each actually captured task window separately so
  // supervision cannot paste a sibling occurrence or another round onto it.
  const ordinaryTasks=new Set<string>();
  for(const row of rows){
    const definitionId=aliases[row.task_kind]??row.task_kind,basis=responsibilityBasis(row);
    if(scopedTasks.has(row.task_id)||!row.route_instance_id||!basis||typeof basis.seconds!=='number'||basis.seconds<=0||!saved.plan_json.nodes.some((node:{id:string;kind:string})=>node.id===definitionId&&['duration','included'].includes(node.kind)))continue;
    const started=responsibility(row).at;
    if(started&&Date.parse(started)>Date.parse(time.now))onFutureEvidence?.(started);
    const fact:SlaNodeFact={evidence:`task:${row.task_id}:source:${sourceId}:round:${row.route_version}:route:${row.route_instance_id}`,businessCompleted:businessCompleted(row),
      ...(started?{startedAt:started}:{}),standardMinutes:typeof basis.seconds==='number'?basis.seconds/60:null,
      ...(typeof basis.warningRatio==='number'?{standardWarningPercent:basis.warningRatio*100}:{}),
    };
    const captured=developmentCapturedWindow(row,started,fact.evidence);if(captured)fact.responsibilityWindow=captured;
    if(fact.responsibilityWindow?.calendar)fact.standardCalendar=fact.responsibilityWindow.calendar;
    // Invalid chronology is evidence, not a missing timestamp. The canonical
    // evaluator must isolate it in both the kind and exact-task projections.
    if(accepted(row)){const at=iso(row.completed_at);fact.completedAt=at;if(Date.parse(at)>Date.parse(time.now))onFutureEvidence?.(at);}
    const target:SlaTime=started?fact.responsibilityWindow?.deadline??{at:deadline(row),exclusive:basis.exclusive===true,reasons:deadline(row)?[]:['本实例尚无独立截止']}:{at:null,exclusive:false,reasons:['本实例缺少可信责任起点']};
    if(fact.businessCompleted)fact.completedDeadline=structuredClone(target);
    ordinaryTasks.add(row.task_id);
    instances.push({sourceId,taskId:row.task_id,round:row.route_version,routeRef:row.route_instance_id,stepRef:null,taskKind:row.task_kind,definitionId,state:row.state,eligible:!row.returned&&!row.rejected&&row.state!=='cancelled',fact,deadline:target,warningAt:started?fact.responsibilityWindow?.warningAt??null:null});
  }
  if(selectedRound>1)for(const key of new Set(instances.filter(instance=>ordinaryTasks.has(instance.taskId)).map(instance=>instance.definitionId))){
    if((latestRound?.route_nodes??[]).some((kind:string)=>(aliases[kind]??kind)===key))continue;
    delete facts[key];
    if(!adoptedAt||Date.parse(adoptedAt)>Date.parse(time.now))continue;
    const selected=Object.entries(latestRound?.inherited??{}).filter(([kind])=>(aliases[kind]??kind)===key).flatMap(([,value])=>{
      const ref=value as {taskId?:unknown;roundNumber?:unknown}|null;
      if(!ref||typeof ref.taskId!=='string'||!Number.isSafeInteger(ref.roundNumber)||Number(ref.roundNumber)>=selectedRound)return [];
      return instances.filter(instance=>ordinaryTasks.has(instance.taskId)&&instance.sourceId===sourceId&&instance.taskId===ref.taskId&&instance.round===ref.roundNumber&&instance.definitionId===key&&instance.eligible&&instance.fact.businessCompleted);
    });
    const unique=[...new Map(selected.map(instance=>[instance.taskId,instance])).values()];
    if(unique.length===1){const own=unique[0]!;facts[key]={...structuredClone(own.fact),evidence:`${own.fact.evidence};adopted:development-round:${sourceId}:${selectedRound};inherited:${own.taskId}:round:${own.round}`};}
  }
  for(const instance of instances){
    facts[`${instance.definitionId}:task:${instance.taskId}`]=structuredClone(instance.fact);
    if(instance.round===1)originalFacts[`${instance.definitionId}:task:${instance.taskId}`]=structuredClone(instance.fact);
  }
  return { sourceId, sourceRevision: saved.revision, originalSnapshot:validateDigitalSlaSnapshot({ruleVersion:saved.rule_version,parameters:saved.parameters_json}),facts, originalFacts,instances,
    corrections: rows.filter(row => row.route_version > 1).map(row => ({ taskId: row.task_id, roundNumber: row.route_version,
      taskKind: row.task_kind, state: row.state, completedAt: accepted(row) ? iso(row.completed_at) : null })) };
}

/** A recorded external request proves applicability, without rewriting a saved plan or adding a gate. */
export function developmentEvaluationPlan(plan: SlaPlan, facts: Record<string, SlaNodeFact>): SlaPlan {
  if (!facts.external_pattern) return plan;
  return { ...plan, nodes: plan.nodes.map(node => node.id === "external_pattern" ? { ...node, applicable: "yes" } : node) };
}
