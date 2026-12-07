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
export async function secondaryCraftExecutionStep(db:Pick<PoolClient,'query'>,input:{sourceId:string;round:number;sourceRef:string;stepId:string|null;libraryId?:string;libraryVersion?:number}){
 const available=(await db.query("SELECT to_regclass('digital_timeline_craft_steps') IS NOT NULL AS ready")).rows[0]?.ready;
 if(!available)return null;
 const kind=input.sourceRef==='craft:printing'?'printing':input.sourceRef==='craft:embroidery'?'embroidery':null;
 const special=Boolean(input.libraryId&&input.libraryVersion&&input.sourceRef===`craft:special:${input.libraryId}`);
 if(!input.stepId&&!kind&&!special)return null;
 const {rows}=await db.query<{step_id:string}>(`SELECT step_id FROM digital_timeline_craft_steps
  WHERE resource_kind='source' AND source_id=$1 AND round_number=$2
   AND ($3::uuid IS NULL OR step_id=$3) AND (craft_kind=$4 OR
    $5::uuid IS NOT NULL AND craft_kind='special' AND special_craft_id=$5 AND special_craft_version=$6) LIMIT 2`,
  [input.sourceId,input.round,input.stepId,kind,special?input.libraryId:null,special?input.libraryVersion:null]);
 return rows.length===1?rows[0]!.step_id:null;
}

/** Look up the independent task by the authorized quotation line, not the
 * newest board round or another artisan doing a similarly named craft. */
export async function secondaryCraftReworkExecutionStep(db:Pick<PoolClient,'query'>,scope:{sourceId:string;quoteId:string;rowId:string}){
 if(!(await db.query("SELECT to_regclass('digital_development_craft_reworks') IS NOT NULL AS ready")).rows[0]?.ready)return null;
 const saved=(await db.query<{taskId:string;stepId:string;round:number;awaitsWork:boolean}>(`SELECT r.task_id AS "taskId",r.step_id AS "stepId",r.document_round AS round,
  r.closed_at IS NULL AND t.state IN ('ready','pending','blocked') AS "awaitsWork"
  FROM digital_development_craft_reworks r JOIN digital_timeline_task_positions p ON p.task_id=r.task_id AND p.step_id=r.step_id AND p.phase='work'
  JOIN digital_production_tasks t ON t.task_id=r.task_id AND t.route_instance_id=r.rework_id AND t.state<>'cancelled'
  JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=r.source_id
  WHERE r.source_id=$1 AND r.quote_id=$2 AND r.quote_row_id=$3 ORDER BY (r.closed_at IS NULL) DESC,r.created_at DESC,r.rework_id LIMIT 1`,
 [scope.sourceId,scope.quoteId,scope.rowId])).rows[0];
 return saved??null;
}
