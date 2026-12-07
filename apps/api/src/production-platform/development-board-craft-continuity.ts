import type {PoolClient} from 'pg';
import type {QuotationAssembly} from '@dx-rework/contracts/digital-quotation';
import {developmentDocumentSnapshot} from './development-document-snapshot.js';
import {developmentDocumentRow} from './development-round-repository.js';
import {sameDevelopmentCraftRequirements,secondaryCraftDevelopmentBasis} from './secondary-craft-development-basis.js';

type DB=Pick<PoolClient,'query'>;
export type OriginalCraftStep={step_id:string;kind:string;name:string|null;sequence:number;count:number;round_number:number;special_craft_id:string|null;special_craft_version:number|null};

type BoundCraftStep=OriginalCraftStep&{task_id:string;source_id:string};

async function nativeCraftSteps(db:DB,taskIds:readonly string[],sourceId?:string){
 if(!taskIds.length)return new Map<string,BoundCraftStep>();
 const {rows}=await db.query<BoundCraftStep>(`SELECT DISTINCT t.task_id,access.source_id,s.step_id,s.craft_kind AS kind,s.sequence,s.round_number,
    s.special_craft_id,s.special_craft_version,s.special_craft->'definition'->>'name' AS name,
    (SELECT count(*)::int FROM digital_timeline_craft_steps own WHERE own.adoption_id=s.adoption_id AND own.route_ref=s.route_ref) AS count
  FROM digital_production_task_access access JOIN digital_production_tasks t USING(task_id)
  LEFT JOIN digital_development_route_facts h ON h.source_id=access.source_id AND h.task_id=t.task_id
   AND h.route_version=t.route_version AND access.task_kind='development_craft_clerk_receipt' AND h.kind='工艺转交文员'
  JOIN digital_timeline_task_positions p ON (p.task_id=t.task_id OR p.task_id::text=h.payload->>'reviewTaskId' AND p.phase='confirmation'
   AND p.step_id::text=h.payload->>'stepId') AND p.route_version=t.route_version AND p.route_ref=t.route_instance_id
  JOIN digital_timeline_craft_steps s ON s.step_id=p.step_id AND s.adoption_id=p.adoption_id AND s.source_id=access.source_id
  WHERE access.task_id=ANY($1::uuid[]) AND ($2::uuid IS NULL OR access.source_id=$2)
   AND (s.round_number=p.route_version AND s.route_ref=p.route_ref OR EXISTS(
    SELECT 1 FROM digital_development_craft_reworks r WHERE r.rework_id=p.route_ref AND r.source_id=s.source_id
     AND r.document_round=p.route_version AND r.step_id=s.step_id))`,[taskIds,sourceId??null]);
 const exact=new Map<string,BoundCraftStep>(),ambiguous=new Set<string>();
 for(const row of rows){
  if(exact.has(row.task_id)){ambiguous.add(row.task_id);exact.delete(row.task_id);}
  else if(!ambiguous.has(row.task_id))exact.set(row.task_id,row);
 }
 return exact;
}

export async function visibleDevelopmentCraftSteps(db:DB,authorizedTaskIds:readonly string[]){
 return authorizedTaskIds.length&&(await db.query("SELECT to_regclass('digital_development_craft_reworks') IS NOT NULL AS ready")).rows[0]?.ready
  ?nativeCraftSteps(db,authorizedTaskIds):new Map<string,OriginalCraftStep>();
}

export async function originalDevelopmentCraftStep(db:DB,sourceId:string,taskId:string,positionRef?:string|null):Promise<OriginalCraftStep|null>{
 const step=(await nativeCraftSteps(db,[taskId],sourceId)).get(taskId);
 return step&&(!positionRef||step.step_id===positionRef)?step:null;
}

export async function originalBoardReplaced(db:DB,sourceId:string,round:number){
 return Boolean((await db.query(`SELECT 1 FROM digital_development_rounds
  WHERE source_id=$1 AND based_on_round=$2 AND round_number=$2+1 AND board_only`,[sourceId,round])).rowCount);
}

export async function boardOnlyContinuity(db:DB,sourceId:string,originalRound:number,currentRound:number){
 if(currentRound<=originalRound)return false;
 const verified=(await db.query<{count:number}>(`SELECT count(*)::int AS count FROM digital_development_rounds
  WHERE source_id=$1 AND round_number>$2 AND round_number<=$3 AND based_on_round=round_number-1 AND board_only`,
  [sourceId,originalRound,currentRound])).rows[0]?.count;
 return verified===currentRound-originalRound;
}

/** Legacy same-source partial revisions can explicitly adopt a completed
 * craft. A broad "sewing only" label is not proof: follow each adjacent
 * publication and check that its inherited fact names this exact native step. */
export async function developmentCraftContinuity(db:DB,sourceId:string,stepId:string,originalRound:number,currentRound:number){
 if(currentRound<=originalRound)return false;
 const count=(await db.query<{count:number}>(`SELECT count(*)::int AS count FROM digital_development_rounds r
  WHERE r.source_id=$1 AND r.round_number>$3 AND r.round_number<=$4 AND r.based_on_round=r.round_number-1
   AND (r.board_only OR EXISTS(
    SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(r.inherited)='object' THEN r.inherited ELSE '{}'::jsonb END) proof
    JOIN digital_timeline_task_positions p ON p.task_id::text=proof.value->>'taskId'
     AND p.route_version::text=proof.value->>'roundNumber' AND p.step_id=$2 AND p.phase='work'
    JOIN digital_production_tasks task ON task.task_id=p.task_id AND task.state='completed'
     AND task.route_version=p.route_version AND task.route_instance_id=p.route_ref
    JOIN digital_production_task_access a ON a.task_id=p.task_id AND a.source_id=r.source_id AND a.task_kind=proof.key
    WHERE proof.key IN ('development_printing','development_embroidery')))`,
 [sourceId,stepId,originalRound,currentRound])).rows[0]?.count;
 return count===currentRound-originalRound;
}

/** Preserve only exact, unfinished original craft work, its actual receipt,
 * and a positioning prerequisite directly bound to an open dispatch. */
export async function continuingNativeCraftTasks(db:DB,sourceId:string,throughRound:number){
 const {rows}=await db.query<{task_id:string;route_version:number}>(`WITH continuing AS (
  SELECT DISTINCT t.task_id,t.route_version,t.route_instance_id,access.task_kind
  FROM digital_production_task_access access JOIN digital_production_tasks t USING(task_id)
  LEFT JOIN digital_development_route_facts h ON h.source_id=access.source_id AND h.task_id=t.task_id
   AND h.route_version=t.route_version AND access.task_kind='development_craft_clerk_receipt' AND h.kind='工艺转交文员'
   AND NOT(h.payload ? 'reworkId')
  JOIN digital_timeline_task_positions p ON (p.task_id=t.task_id AND (access.task_kind,p.phase) IN
   (('development_craft_dispatch','dispatch'),('development_printing','work'),('development_embroidery','work'),
    ('development_craft_confirmation','confirmation'))
    OR p.task_id::text=h.payload->>'reviewTaskId' AND p.phase='confirmation' AND p.step_id::text=h.payload->>'stepId')
   AND p.route_version=t.route_version AND p.route_ref=t.route_instance_id
  JOIN digital_timeline_craft_steps s ON s.step_id=p.step_id AND s.adoption_id=p.adoption_id AND s.source_id=access.source_id
   AND s.route_ref=p.route_ref AND s.round_number=p.route_version
  WHERE access.source_id=$1 AND t.route_version<=$2 AND t.state IN ('pending','ready','blocked')
   AND (h.fact_id IS NULL OR NOT EXISTS (SELECT 1 FROM digital_development_route_facts outcome
    WHERE outcome.source_id=access.source_id AND outcome.task_id=t.task_id
     AND outcome.kind IN ('工艺文员实收','工艺接收前退回') AND outcome.payload->>'handoverFactId'=h.fact_id::text))
  )
  SELECT task_id,route_version FROM continuing
  UNION
  SELECT position.task_id,position.route_version
  FROM continuing dispatch JOIN digital_production_task_dependencies dependency ON dependency.task_id=dispatch.task_id
  JOIN digital_production_tasks position ON position.task_id=dependency.predecessor_id
   AND position.route_version=dispatch.route_version AND position.route_instance_id=dispatch.route_instance_id
  JOIN digital_production_task_access access ON access.task_id=position.task_id AND access.source_id=$1
  WHERE dispatch.task_kind='development_craft_dispatch' AND access.task_kind='development_positioning'
   AND position.state IN ('pending','ready','blocked')`,[sourceId,throughRound]);
 return rows;
}

export async function continuingNativeQuoteSteps(db:DB,sourceId:string,currentRound:number){
 const active=await continuingNativeCraftTasks(db,sourceId,currentRound-1);
 const positioned=await nativeCraftSteps(db,active.map(row=>row.task_id),sourceId);
 const steps=new Map<string,OriginalCraftStep>(),verifiedRounds=new Map<number,boolean>();
 for(const step of positioned.values()){
  const round=step.round_number;
  if(!verifiedRounds.has(round))verifiedRounds.set(round,await boardOnlyContinuity(db,sourceId,round,currentRound));
  if(verifiedRounds.get(round))steps.set(step.step_id,step);
 }
 return [...steps.values()];
}

export const craftDisplayKinds=['development_craft_dispatch','development_printing','development_embroidery',
 'development_print_embroidery','development_craft_confirmation','development_craft_clerk_receipt'];
export function originalCraftQuotationRef(step:OriginalCraftStep):QuotationAssembly['rows'][string]{
 return {kind:'craft',stage:'development',sourceRef:step.kind==='special'?`craft:special:${step.special_craft_id}`:`craft:${step.kind}`,basis:'',
  ...(step.kind==='special'&&step.special_craft_id&&step.special_craft_version
   ?{craftRef:{stepId:step.step_id,libraryId:step.special_craft_id,libraryVersion:step.special_craft_version}}:{})};
}

/** Read and write use the same applicable work basis when starting or
 * returning a sample. A pinned old form is not an exemption from comparing
 * this step against the real current publication. */
export async function craftDocumentForRework(db:DB,sourceId:string,taskId:string,stepId:string,
 current:NonNullable<Awaited<ReturnType<typeof developmentDocumentRow>>>){
 const step=await originalDevelopmentCraftStep(db,sourceId,taskId,stepId);
 if(!step)return null;
 const round=current.round_number??1;
 if(current.status!=='published')return null;
 if(round!==step.round_number&&!await developmentCraftContinuity(db,sourceId,stepId,step.round_number,round))return null;
 const pinned=(await db.query<{version:number}>(`SELECT r.document_version AS version FROM digital_development_craft_reworks r
   WHERE r.source_id=$1 AND r.task_id=$2 AND r.step_id=$3 AND r.document_round=$4
   UNION ALL SELECT rev.source_version FROM digital_development_route_facts f
   JOIN digital_secondary_craft_quote_decisions decision ON decision.decision_id::text=f.payload->>'approvalId'
   JOIN digital_secondary_craft_quote_revisions rev USING(quote_id,row_id,revision)
   JOIN digital_quotation_documents q ON q.quote_id=decision.quote_id AND q.source_id=f.source_id
   WHERE f.source_id=$1 AND f.task_id=$2 AND f.route_version=$4 AND f.kind='工艺完成'
    AND NOT(f.payload ? 'reworkId') AND rev.scope_id=f.source_id AND rev.stage='development' AND rev.round_number=$4
    AND f.payload->>'approvalRevision'=rev.revision::text AND decision.decision='approved' LIMIT 2`,
 [sourceId,taskId,stepId,step.round_number])).rows;
 if(pinned.length>1)return null;
 const before=pinned[0]?await developmentDocumentSnapshot(db,sourceId,step.round_number,pinned[0].version,true):null;
 const original=round===step.round_number?current:await developmentDocumentRow(db,sourceId,step.round_number);
 if(original?.status!=='published'||pinned.length&&!before)return null;
 const version=before?.documentVersion??original.version,document=before?.document??original.document;
 const ref=originalCraftQuotationRef(step);
 const a=secondaryCraftDevelopmentBasis({sourceId,round:step.round_number,version,document},ref);
 const b=secondaryCraftDevelopmentBasis({sourceId,round,version:current.version,document:current.document},ref);
 if(!sameDevelopmentCraftRequirements(a,b))return null;
 const latestOriginal=secondaryCraftDevelopmentBasis({sourceId,round:step.round_number,version:original.version,document:original.document},ref);
 return {step,document:{round_number:step.round_number,version:sameDevelopmentCraftRequirements(latestOriginal,b)?original.version:version}};
}

/** Confirmation is for an already recorded physical sample. Do not
 * retroactively apply the requirements for starting another fabrication. */
export async function craftDocumentForConfirmation(db:DB,sourceId:string,taskId:string,stepId:string,expectedVersion:number,
 current:NonNullable<Awaited<ReturnType<typeof developmentDocumentRow>>>){
 const step=await originalDevelopmentCraftStep(db,sourceId,taskId,stepId);
 if(!step)return null;
 const round=current.round_number??1;
 if(round===step.round_number)return current.version===expectedVersion?current:null;
 if(!await developmentCraftContinuity(db,sourceId,stepId,step.round_number,round))return null;
 const before=await developmentDocumentRow(db,sourceId,step.round_number);
 return before?.status==='published'&&(before.version===expectedVersion||current.version===expectedVersion)?before:null;
}
