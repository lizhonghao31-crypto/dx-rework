import type {PoolClient} from 'pg';

/** Board publication may cancel old board work. It cannot cancel the
 * independently opened task (or later handoff) for an active craft attempt.
 * An old step, same kind/assignee or route UUID without a linked anchor does
 * not establish that relationship. Caller owns the shared lifecycle lock. */
export async function activeIndependentCraftTasks(db:Pick<PoolClient,'query'>,sourceId:string,throughRound:number){
 const ready=(await db.query("SELECT to_regclass('digital_development_craft_reworks') IS NOT NULL AS ready")).rows[0]?.ready;
 if(!ready)return new Set<string>();
 const {rows}=await db.query<{task_id:string}>(`SELECT t.task_id FROM digital_development_craft_reworks r
  JOIN digital_production_tasks anchor ON anchor.task_id=r.task_id AND anchor.route_instance_id=r.rework_id
  JOIN digital_production_task_access original ON original.task_id=anchor.task_id AND original.source_id=r.source_id
  JOIN digital_production_tasks t ON t.route_instance_id=r.rework_id AND t.route_version=anchor.route_version
  JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=r.source_id
  WHERE r.source_id=$1 AND r.closed_at IS NULL AND t.route_version<=$2 AND t.state IN ('pending','ready','blocked')
   AND a.task_kind IN ('development_printing','development_embroidery','development_print_embroidery','development_craft_confirmation','development_craft_clerk_receipt')`,[sourceId,throughRound]);
 return new Set(rows.map(row=>row.task_id));
}

export type CraftAttemptPosition={reworkId:string;stepId:string;phase:'work'|'confirmation'|'logistics'};
const positions={work:0,confirmation:1,logistics:2} as const;
/** An internal task builder may attach an existing step to a new exact
 * physical attempt. The step and its adopted planning inputs stay original. */
export async function prepareIndependentCraftPosition(db:Pick<PoolClient,'query'>,input:{sourceId:string;routeId:string;routeVersion:number;kind:string},ref:CraftAttemptPosition){
 if(input.routeId!==ref.reworkId)throw Error('工艺重做任务与当次实样不一致');
 const {rows}=await db.query<{adoption_id:string;input_snapshot:Record<string,unknown>;craft_kind:string}>(`SELECT s.adoption_id,a.input_snapshot,s.craft_kind
  FROM digital_development_craft_reworks r JOIN digital_timeline_craft_steps s ON s.step_id=r.step_id AND s.source_id=r.source_id
  JOIN digital_timeline_adoptions a ON a.adoption_id=s.adoption_id AND a.source_id=r.source_id
  WHERE r.rework_id=$1 AND r.source_id=$2 AND r.step_id=$3 AND r.document_round=$4 AND r.closed_at IS NULL`,[ref.reworkId,input.sourceId,ref.stepId,input.routeVersion]);
 const saved=rows[0];
 const workKind=saved?.craft_kind==='embroidery'?'development_embroidery':'development_printing';
 const allowed=ref.phase==='work'?workKind:ref.phase==='confirmation'?'development_craft_confirmation':'development_craft_clerk_receipt';
 if(rows.length!==1||!saved||input.kind!==allowed)throw Error('工艺重做任务不属于本道的当次实样');
 const occurrence=Number((await db.query(`SELECT coalesce(max(t.occurrence),0)+1 AS next FROM digital_production_tasks t
  JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND a.task_kind=$2`,[input.sourceId,input.kind])).rows[0].next);
 return {saved:{adoptionId:saved.adoption_id,input:saved.input_snapshot},routeVersion:input.routeVersion,routeId:input.routeId,occurrence,
  position:{position:positions[ref.phase],stepId:ref.stepId,phase:ref.phase}};
}
