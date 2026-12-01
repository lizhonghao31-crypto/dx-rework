import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';
import type {QuotationAssembly} from '@dx-rework/contracts/digital-quotation';
import {developmentDocumentRow} from './development-round-repository.js';
import {secondaryCraftDevelopmentBasis} from './secondary-craft-development-basis.js';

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

/** New board versions are not new craft evidence. Accept a legacy current
 * version only if the exact original step still has the same requirements. */
export async function craftDocumentForCommand(db:DB,sourceId:string,taskId:string,stepId:string,expectedVersion:number,
 current:NonNullable<Awaited<ReturnType<typeof developmentDocumentRow>>>){
 const step=await originalDevelopmentCraftStep(db,sourceId,taskId,stepId);
 if(!step)return null;
 const round=current.round_number??1;
 if(round===step.round_number)return current.version===expectedVersion?current:null;
 if(!await boardOnlyContinuity(db,sourceId,step.round_number,round))return null;
 const old=await developmentDocumentRow(db,sourceId,step.round_number);
 if(old?.status!=='published')return null;
 if(old.version===expectedVersion)return old;
 if(current.version!==expectedVersion)return null;
 const ref=originalCraftQuotationRef(step);
 const a=secondaryCraftDevelopmentBasis({sourceId,round:step.round_number,version:old.version,document:old.document},ref);
 const b=secondaryCraftDevelopmentBasis({sourceId,round,version:current.version,document:current.document},ref);
 return a&&b&&a.stepKey===b.stepKey&&isDeepStrictEqual(a.requirement,b.requirement)?old:null;
}
