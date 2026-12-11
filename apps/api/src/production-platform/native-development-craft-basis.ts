import {createHash,randomUUID} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import type {PoolClient} from "pg";
import {DevelopmentDocumentSchema,developmentCraftOptions,type DevelopmentDocument} from "@dx-rework/contracts/first-development-form";
import type {QuotationAssembly,QuotationAssignment} from "@dx-rework/contracts/first-development-quotation";
import {nativeFirstDevelopmentScope} from "./first-development-publication.js";
import {ApplicationError} from "../platform/errors.js";

type DB=Pick<PoolClient,"query">;
type CraftInput=Pick<DevelopmentDocument,"craft"|"craftSteps"|"craftRequirements"|"files"|"washing"|"washingMethod">;
export type NativeCraftBasis=Readonly<{
 key:string;kind:"printing"|"embroidery"|"special"|"external_wash";label:string;position:number;
 catalogId:string|null;catalogVersion:number|null;
 requirement:NonNullable<DevelopmentDocument["craftRequirements"]>[number]|null;washingMethod:string|null;
}>;

/** Uses the same original document choices (including legacy built-in order).
 * External washing is distinct from printing/embroidery and from internal washing. */
export function plannedNativeDevelopmentCraft(document:CraftInput):NativeCraftBasis[]|null{
 const options=developmentCraftOptions(document);
 if(!options.length&&document.craft!=="无")return null;
 const boardIds=new Set(document.files.filter(file=>file.kind==="工艺开发板").map(file=>file.attachmentId));
 const choices=[...options,...(document.washing==="外洗"?[{key:"外洗",label:"外洗"}]:[])];
 const result:NativeCraftBasis[]=[];
 for(const [index,option] of choices.entries()){
  const special=document.craftSteps?.find(step=>step.craftKind==="special"&&step.specialCraft&&
   option.key===`special:${step.specialCraft.id}:${step.specialCraft.version}`)?.specialCraft;
  const kind=option.key==="外洗"?"external_wash":option.key==="printing"||option.key==="embroidery"?option.key:special?"special":null;
  if(!kind)return null;
  const matches=(document.craftRequirements??[]).filter(row=>row.stepKey===option.key);
  const requirement=matches[0]??null;
  if(matches.length>1||requirement?.attachmentIds.some(id=>!boardIds.has(id)))return null;
  result.push({key:option.key,kind,label:option.label,position:index+1,catalogId:special?.id??null,catalogVersion:special?.version??null,
   requirement,washingMethod:kind==="external_wash"?document.washingMethod??"":null});
 }
 return result;
}

export function nativeCraftRequirementFingerprint(basis:NativeCraftBasis){
 // The position of a different step and overall pattern/board fields do not
 // change this step's instructions. Exact work provenance is checked separately.
 const {key,kind,catalogId,catalogVersion,requirement,washingMethod}=basis;
 return createHash("sha256").update(JSON.stringify([key,kind,catalogId,catalogVersion,
  requirement?[requirement.part,requirement.specification,requirement.instructions,[...requirement.attachmentIds].sort()]:null,washingMethod])).digest("hex");
}
export function originalNativeCraftQuoteTarget(basis:NativeCraftBasis,stepId:string,assembly:QuotationAssembly,assignments:readonly QuotationAssignment[]){
 if(basis.kind==="external_wash")return null;
 const reference=basis.catalogId?`craft:special:${basis.catalogId}`:`craft:${basis.key}`;
 const matches=Object.entries(assembly.rows).filter(([,entry])=>entry.kind==="craft"&&entry.stage==="development"&&entry.sourceRef===reference&&
  (basis.catalogId?entry.craftRef?.libraryId===basis.catalogId&&entry.craftRef.libraryVersion===basis.catalogVersion&&
   (entry.craftRef.stepId===stepId||entry.craftRef.stepId===null):!entry.craftRef));
 if(matches.length!==1)return null;
 const rowId=matches[0]![0],assigned=assignments.filter(row=>row.rowId===rowId);
 return assigned.length===1&&assigned[0]!.priceRole==="pattern_room_worker"?{rowId,assignment:assigned[0]!}:null;
}

type Snapshot={round_number:number;document_version:number;document:unknown;based_on_round:number|null;basis_version:number|null;board:boolean};
export async function applicableNativeCraftBasis(db:DB,sourceId:string,originalRound:number,originalVersion:number,key:string){
 const {rows}=await db.query<Snapshot>(`WITH first_document AS (
   SELECT d.source_id,d.version,d.document
   FROM digital_development_documents d JOIN digital_development_first_publications p USING(source_id)
   JOIN audit_events e ON e.id=p.event_id AND e.action='digital_development_first_published' AND e.entity_id=$1::uuid::text
   WHERE d.source_id=$1 AND d.status='published' AND e.after_state->>'workflowScope'=$2
  )
  SELECT 1 AS round_number,f.version AS document_version,f.document,NULL::integer AS based_on_round,NULL::integer AS basis_version,true AS board
  FROM first_document f
  UNION ALL SELECT r.round_number,r.document_version,r.document,r.based_on_round,r.basis_version,EXISTS(
   SELECT 1 FROM audit_events e WHERE e.entity_id=r.source_id::text AND e.action='development_round_published'
    AND e.after_state->>'roundNumber'=r.round_number::text AND e.after_state->>'documentVersion'=r.document_version::text
    AND e.after_state->>'nativeRoundId'=r.native_round_id::text AND e.after_state->>'sameOrderBoardRevision'='true')
  FROM first_document f JOIN digital_development_rounds r USING(source_id)
  ORDER BY round_number`,[sourceId,nativeFirstDevelopmentScope]);
 if(rows[0]?.round_number!==1)return null;
 const start=rows.findIndex(r=>r.round_number===originalRound&&r.document_version===originalVersion);
 if(start<0||!rows[start]!.board)return null;
 let origin:NativeCraftBasis|null=null;
 for(let i=start;i<rows.length;i++){
  const snap=rows[i]!,previous=i===start?null:rows[i-1]!;
  if(!snap.board||previous&&(snap.based_on_round!==previous.round_number||snap.round_number!==previous.round_number+1||snap.basis_version!==previous.document_version))return null;
  const parsed=DevelopmentDocumentSchema.safeParse(snap.document);
  if(!parsed.success)return null;
  const found=plannedNativeDevelopmentCraft(parsed.data)?.find(step=>step.key===key);
  if(!found||origin&&(!isDeepStrictEqual(origin.requirement,found.requirement)||nativeCraftRequirementFingerprint(origin)!==nativeCraftRequirementFingerprint(found)))return null;
  if(!origin)origin=found;
 }
 return origin;
}

/** Record the real first publication's steps in its existing transaction.
 * A later board-only publication inherits these identities, never allocates
 * substitute steps or quote rows. This method does not admit a draft. */
export async function captureNativeDevelopmentCraft(db:PoolClient,sourceId:string,version:number){
 const stored=(await db.query<{document:unknown;quote_id:string;assembly:QuotationAssembly;assignments:QuotationAssignment[]}>(`
  SELECT d.document,q.quote_id,q.assembly,q.assignments FROM digital_development_documents d
  JOIN digital_development_first_publications p USING(source_id)
  JOIN audit_events e ON e.id=p.event_id AND e.action='digital_development_first_published' AND e.entity_id=$1::uuid::text
  JOIN digital_quotation_documents q USING(source_id)
  WHERE d.source_id=$1 AND d.version=$2 AND d.status='published' AND q.production_order_id IS NULL
   AND e.after_state->>'workflowScope'=$3 AND q.assembly->>'roundNumber'='1'
   AND q.assembly->>'sourceVersion'=$2::integer::text FOR UPDATE OF d,q`,[sourceId,version,nativeFirstDevelopmentScope])).rows[0];
 if(!stored)throw new ApplicationError("DEVELOPMENT_CRAFT_BASIS_CONFLICT","当前不是本道工艺对应的正式资料和报价版本",409);
 const parsed=DevelopmentDocumentSchema.safeParse(stored.document);
 const planned=parsed.success?plannedNativeDevelopmentCraft(parsed.data):null;
 if(!planned)throw new ApplicationError("DEVELOPMENT_CRAFT_BASIS_CONFLICT","工艺项目与原制作要求不一致",409);
 const old=(await db.query<{step_id:string;step_key:string;basis:NativeCraftBasis;quote_row_id:string|null;document_version:number}>(
  "SELECT step_id,step_key,basis,quote_row_id,document_version FROM digital_development_craft_steps WHERE source_id=$1 AND round_number=1 ORDER BY position",[sourceId])).rows;
 if(old.length&&old.length!==planned.length)throw new ApplicationError("DEVELOPMENT_CRAFT_BASIS_CONFLICT","本单原工艺步骤已经冻结",409);
 const targets=planned.map((basis,index)=>{
  const existing=old[index];
  const stepId=existing?.step_id??randomUUID();
  const quote=basis.kind==="external_wash"?null:originalNativeCraftQuoteTarget(basis,stepId,stored.assembly,stored.assignments);
  if(!quote&&basis.kind!=="external_wash"||existing&&(existing.step_key!==basis.key||existing.document_version!==version||
   !isDeepStrictEqual(existing.basis,basis)||existing.quote_row_id!==(quote?.rowId??null)))
   throw new ApplicationError("DEVELOPMENT_CRAFT_BASIS_CONFLICT","工艺没有唯一对应的原开发报价行",409);
  return {stepId,basis,quoteRowId:quote?.rowId??null};
 });
 if(!old.length)for(const item of targets)await db.query(`INSERT INTO digital_development_craft_steps
  (step_id,source_id,round_number,document_version,position,step_key,kind,basis,quote_id,quote_row_id)
  VALUES($1,$2,1,$3,$4,$5,$6,$7,$8,$9)`,[item.stepId,sourceId,version,item.basis.position,item.basis.key,item.basis.kind,item.basis,
   item.quoteRowId?stored.quote_id:null,item.quoteRowId]);
 return targets;
}
