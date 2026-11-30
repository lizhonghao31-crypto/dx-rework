import type {PoolClient} from 'pg';

/** Only exact affirmative customer feedback on the same active published
 * round archives a development order. Task/quotation status is not feedback. */
export async function acceptedCraftDevelopmentRounds(db:Pick<PoolClient,'query'>,sourceIds:readonly string[]){
 if(!sourceIds.length)return new Map<string,number>();
 const available=(await db.query(`SELECT to_regclass('digital_development_rounds') IS NOT NULL AND
  to_regclass('digital_development_final_comments') IS NOT NULL AND to_regclass('digital_development_route_facts') IS NOT NULL AS ready`)).rows[0]?.ready;
 if(!available)return new Map<string,number>();
 const {rows}=await db.query<{source_id:string;round_number:number}>(`WITH current_round AS (
   SELECT d.source_id,coalesce(max(r.round_number),1) AS round_number
   FROM digital_development_documents d LEFT JOIN digital_development_rounds r USING(source_id)
   WHERE d.source_id=ANY($1::uuid[]) AND d.status='published' GROUP BY d.source_id
  ) SELECT r.source_id,r.round_number FROM current_round r LEFT JOIN LATERAL (
   SELECT c.decision FROM digital_development_final_comments c
   WHERE c.source_id=r.source_id AND c.round_number=r.round_number AND c.scope_ref='整款' AND c.is_final
   ORDER BY c.version DESC LIMIT 1
  ) customer ON true
  WHERE customer.decision='approved' OR (customer.decision IS NULL AND EXISTS (
   SELECT 1 FROM digital_development_route_facts f WHERE f.source_id=r.source_id AND f.route_version=r.round_number AND f.kind='客户样板确认'
  ))`,[sourceIds]);
 return new Map(rows.map(row=>[row.source_id,row.round_number]));
}

/** Use the existing native task identity for this same published step. A
 * generic combined task without one exact step stays in its original entry. */
export async function secondaryCraftExecutionStep(db:Pick<PoolClient,'query'>,input:{sourceId:string;round:number;sourceRef:string;stepId:string|null}){
 const available=(await db.query("SELECT to_regclass('digital_timeline_craft_steps') IS NOT NULL AS ready")).rows[0]?.ready;
 if(!available)return null;
 const kind=input.sourceRef==='craft:printing'?'printing':input.sourceRef==='craft:embroidery'?'embroidery':null;
 if(!input.stepId&&!kind)return null;
 const {rows}=await db.query<{step_id:string}>(`SELECT step_id FROM digital_timeline_craft_steps
  WHERE resource_kind='source' AND source_id=$1 AND round_number=$2
   AND (step_id=$3::uuid OR ($3::uuid IS NULL AND craft_kind=$4)) LIMIT 2`,[input.sourceId,input.round,input.stepId,kind]);
 return rows.length===1?rows[0]!.step_id:null;
}
