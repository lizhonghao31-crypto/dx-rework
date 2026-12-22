import {createHash} from "node:crypto";
import type {PoolClient} from 'pg';
import {craftStepLabel,craftStepIdentity} from '@dx-rework/contracts/digital-craft';
import type {ProductionTrial} from '@dx-rework/contracts/digital-development';
type DB=Pick<PoolClient,'query'>;

// Each real task anchors a sample, including the original maker and requirement.
// Never match a sample by label, latest board version, or amount.
export async function productionTrials(db:DB,sourceId:string):Promise<ProductionTrial[]>{
 const {rows}=await db.query(`SELECT e.task_id,e.payload,
    r.payload->'attachmentIds' AS returned,(a.payload->>'version')::int AS adopted,
    a.payload->>'receipt' AS receipt, c.event_id IS NOT NULL AS stopped, v.event_id IS NOT NULL AS received
  FROM digital_production_task_events e
  LEFT JOIN digital_production_task_events r ON r.task_id=e.task_id AND r.event_kind='试做回样'
  LEFT JOIN digital_production_task_events a ON a.task_id=e.task_id AND a.event_kind='试做采纳'
  LEFT JOIN digital_production_task_events c ON c.task_id=e.task_id AND c.event_kind='试做停止'
  LEFT JOIN digital_production_task_events v ON v.task_id=e.task_id AND v.event_kind='试样接收'
  WHERE e.resource_kind='source' AND e.resource_id=$1 AND e.event_kind='工艺试做'
  ORDER BY e.recorded_at,e.event_id`,[sourceId]);
 return rows.map(row=>({...row.payload,taskId:row.task_id,stopped:row.stopped,received:row.received,
  ...(row.returned?{returned:row.returned}:{}),...(row.adopted?{adopted:row.adopted,receipt:row.receipt}:{})}));
}
export function trialTarget(sourceId:string,t:ProductionTrial){
 return {rowId:t.taskId,scopeId:sourceId,stage:'development' as const,round:t.round,sourceVersion:t.sourceVersion,
  label:craftStepLabel(t.step),instructions:t.instructions,pricingUnit:'件',authorId:t.workerId,role:'pattern_room_worker',
  attachmentIds:[] as string[],basis:createHash('sha256').update(JSON.stringify([sourceId,t.taskId,t.round,t.sourceVersion,
   craftStepIdentity(t.step),t.step.specialCraft?.version,t.workerId,t.instructions,t.execution])).digest('hex')};
}
export async function trialDecision(db:DB,sourceId:string,trial:ProductionTrial,quoteId:string){
 const target=trialTarget(sourceId,trial);
 return (await db.query(`SELECT r.payload,r.author_id,d.decision_id,d.decided_at FROM digital_secondary_craft_quote_revisions r
  JOIN digital_secondary_craft_quote_decisions d USING(quote_id,row_id,revision)
  WHERE r.quote_id=$1 AND r.row_id=$2 AND r.scope_id=$3 AND r.stage='development' AND r.basis=$4 AND r.author_id=$5
   AND r.submitted AND r.payload->>'unit'='件' AND d.decision='approved' ORDER BY r.revision DESC LIMIT 1`,
  [quoteId,trial.taskId,sourceId,target.basis,trial.workerId])).rows[0];
}

/** Only the designer-owned production change screen needs a price preview.
 * Derive it from the same approved row as automatic costing. */
export async function designerTrials(db:DB,id:string){
 const trials=await productionTrials(db,id);
 if(!trials.length)return trials;
 const quoteId=(await db.query('SELECT quote_id FROM digital_quotation_documents WHERE source_id=$1',[id])).rows[0]?.quote_id;
 if(quoteId)for(const trial of trials){
   if(trial.stopped)continue;
   const decision=await trialDecision(db,id,trial,quoteId);
   if(decision)trial.approvedPrice=decision.payload.unitPrice;
 }
 return trials;
}
