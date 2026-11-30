import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';
import type {InstructionDocument} from '@dx-rework/contracts/production-instruction';
import type {TrustedActorContext} from '../tools/repositories.js';

type Database=Pick<PoolClient,'query'>;
type Step={libraryId:string;libraryVersion:number};
const fromStep=(step:NonNullable<InstructionDocument['craftSteps']>[number]):Step|null=>step.craftKind==='special'&&step.specialCraft
 ?{libraryId:step.specialCraft.id,libraryVersion:step.specialCraft.version}:null;

/** Match actual library identity and the authorized original frozen selection,
 * independently for each craft. The editable process text is not proof of an
 * unchanged scope when it differs from the original adopted instructions. */
export function originalCraftPricingSteps(instruction:InstructionDocument,source:InstructionDocument):Step[]{
 if(instruction.process!==source.process)return [];
 const original=source.craftSteps??[],current=instruction.craftSteps??[];
 return current.flatMap(step=>{
  const ref=fromStep(step);if(!ref)return [];
  const matches=(set:typeof original)=>set.filter(value=>value.craftKind==='special'&&value.specialCraft?.id===ref.libraryId);
  const prior=matches(original);
  return matches(current).length===1&&prior.length===1&&isDeepStrictEqual(prior[0]!.specialCraft,step.specialCraft)?[ref]:[];
 });
}

/** Written only by the authorized instruction publication transaction, not by
 * a quote read, draft save or repair. The existing audit stores provenance,
 * never another price/approval or a backup version. */
export async function captureInstructionCraftPriceLineage(db:Database,actor:TrustedActorContext,orderId:string,sourceId:string,
 round:number,sourceVersion:number,instructionVersion:number,instruction:InstructionDocument,source:InstructionDocument){
 const steps=originalCraftPricingSteps(instruction,source);
 if(!steps.length)return;
 await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
  VALUES($1,$2,$3,'instruction_craft_pricing_source','digital_instruction',$4,$5)`,[randomUUID(),actor.requestId,actor.actorId,orderId,
  JSON.stringify({sourceId,round,sourceVersion,instructionVersion,steps})]);
}

export async function readInstructionCraftPriceLineage(db:Database,orderId:string,sourceId:string,round:number,instructionVersion:number){
 const {rows}=await db.query<{source_version:number;steps:Step[]}>(`SELECT (e.after_state->>'sourceVersion')::integer AS source_version,e.after_state->'steps' AS steps
  FROM digital_instruction_versions i JOIN audit_events e ON e.entity_type='digital_instruction' AND e.entity_id=i.production_order_id::text
   AND e.action='instruction_craft_pricing_source' AND e.after_state->'instructionVersion'=to_jsonb(i.version)
   AND e.after_state->'round'=to_jsonb(i.source_round) AND e.after_state->>'sourceId'=i.order_snapshot->>'sourceId'
  WHERE i.production_order_id=$1 AND i.source_round=$2 AND i.version=$3 AND i.order_snapshot->>'sourceId'=$4 LIMIT 2`,[orderId,round,instructionVersion,sourceId]);
 return rows.length===1?rows[0]!:null;
}

/** The aggregate may carry an existing decision pointer, never a fabricated
 * approval. Confirm the original write before projecting its price. */
export async function readOriginalDevelopmentCraftDecisions(db:Database,quoteId:string,sourceId:string,round:number){
 const available=(await db.query("SELECT to_regclass('digital_secondary_craft_quote_decisions') IS NOT NULL AS ready")).rows[0]?.ready;
 if(!available)return new Map<string,{rowId:string;decisionId:string;sourceVersion:number;unit:string;unitPrice:string}>();
 const {rows}=await db.query<{row_id:string;decision_id:string;source_version:number;payload:{unit:string;unitPrice:string}}>(`SELECT r.row_id,d.decision_id,r.source_version,r.payload
  FROM digital_secondary_craft_quote_revisions r JOIN digital_secondary_craft_quote_decisions d USING(quote_id,row_id,revision)
  WHERE r.quote_id=$1 AND r.stage='development' AND r.scope_id=$2 AND r.round_number=$3 AND r.submitted AND d.decision='approved'`,[quoteId,sourceId,round]);
 return new Map(rows.map(row=>[row.decision_id,{rowId:row.row_id,decisionId:row.decision_id,sourceVersion:row.source_version,unit:row.payload.unit,unitPrice:row.payload.unitPrice}]));
}
