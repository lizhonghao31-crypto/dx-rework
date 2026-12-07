import type {PoolClient} from 'pg';
import {developmentCraftRequirementOptions,type DevelopmentDocument} from '@dx-rework/contracts/digital-development';
import {DevelopmentBoardBriefSchema,type DevelopmentBoardBrief} from '@dx-rework/contracts/digital-development-rounds';
import {ApplicationError} from '../platform/errors.js';
import type {TrustedActorContext} from '../tools/repositories.js';
import {DigitalProductionAccessPolicy,digitalNotFound,isDigitalManagementReader,isDigitalTechnicalManager} from './access-policy.js';
import {developmentDocumentRow,readDevelopmentWorkbenchBasics} from './development-round-repository.js';
import {isDeepStrictEqual} from 'node:util';

type DB=Pick<PoolClient,'query'>;
const images=['image/jpeg','image/png','image/webp'];
export const boardBriefAttachmentEntity='digital_development_board_brief';
const conflict=(message:string):never=>{throw new ApplicationError('DEVELOPMENT_REVISION_CONFLICT',message,409);};
const sameTaskKinds=['development_pattern','development_cutting','development_sewing'];
const labels:Record<string,string>={development_pattern:'复版纸样',development_cutting:'复版裁板',development_sewing:'复版车板'};

/** Carry saved edits across a same-round correction. A field changed in the
 * formal version wins; independent draft edits stay in the same draft. */
export function rebaseBoardRevisionDocument(previous:DevelopmentDocument,current:DevelopmentDocument,draft:DevelopmentDocument):DevelopmentDocument{
 const keep=(prior:unknown,latest:unknown,value:unknown)=>isDeepStrictEqual(prior,latest)?value:latest;
 const merge=<T extends object>(prior:T,latest:T,value:T):T=>Object.fromEntries(
  [...new Set([...Object.keys(prior),...Object.keys(latest),...Object.keys(value)])].map(name=>{
   const key=name as keyof T;
   return [key,keep(prior[key],latest[key],value[key])];
  })) as T;
 const baseline=new Map(previous.materials.map(row=>[row.materialId,row])),official=new Map(current.materials.map(row=>[row.materialId,row]));
 const materials=draft.materials.flatMap(row=>{
  const prior=baseline.get(row.materialId),latest=official.get(row.materialId);
  return prior?(latest?[merge(prior,latest,row)]:[]):[latest??row];
 });
 const retained=new Set(materials.map(row=>row.materialId));
 for(const row of current.materials)if(!retained.has(row.materialId)&&!isDeepStrictEqual(baseline.get(row.materialId),row))materials.push(row);
 const before=previous.workbenchSheet,latest=current.workbenchSheet,edited=draft.workbenchSheet;
 return {...merge(previous,current,draft),materials,...(before&&latest&&edited?{workbenchSheet:merge(before,latest,edited)}:{})};
}

/** Project only fields the same-order board editor is allowed to submit. */
export async function boardRevisionDocument(db:DB,sourceId:string,round:number,version:number,basis:DevelopmentDocument,incoming:DevelopmentDocument):Promise<DevelopmentDocument>{
 const notes=await readDevelopmentWorkbenchBasics(db,sourceId,round,version);
 const before=basis.workbenchSheet,next=incoming.workbenchSheet;
 const originalRequirements=basis.craftRequirements??[];
 const edits=new Map(incoming.craftRequirements?.map(row=>[row.stepKey,row]));
 const editableSteps=new Set(developmentCraftRequirementOptions(basis).flatMap(row=>row.key==='外洗'?[]:[row.key]));
 const craftRequirements=originalRequirements.map(original=>{
  const edit=editableSteps.has(original.stepKey)?edits.get(original.stepKey):undefined;
  edits.delete(original.stepKey);
  return edit?{...original,part:edit.part,specification:edit.specification,instructions:edit.instructions}:original;
 });
 for(const [stepKey,edit] of edits)if(editableSteps.has(stepKey))craftRequirements.push({...edit,attachmentIds:[]});
 return {...basis,returnDate:incoming.returnDate,quantity:incoming.quantity,sizes:incoming.sizes,sizeQuantities:incoming.sizeQuantities,
  sampleSize:incoming.sampleSize,unit:incoming.unit,measurements:incoming.measurements,
  interlining:incoming.interlining,placketInterlining:incoming.placketInterlining,sewingThread:incoming.sewingThread,
  buttonholeThread:incoming.buttonholeThread,stitchDensity:incoming.stitchDensity,ironing:incoming.ironing,
  packaging:incoming.packaging,formalSizes:incoming.formalSizes,casualSizes:incoming.casualSizes,
  instructions:incoming.instructions,mainLabel:incoming.mainLabel,mainLabelMethod:incoming.mainLabelMethod,
  sizeLabel:incoming.sizeLabel,careLabel:incoming.careLabel,materials:incoming.materials,
  ...(basis.craftRequirements||craftRequirements.length?{craftRequirements}:{}),
  ...(before?{workbenchSheet:{...before,...(notes?{brand:notes.brand,referenceNote:notes.referenceNote}:{}),
   ...(next?{sewingRows:next.sewingRows,boardType:next.boardType}:{})}}:{})};
}

export async function availableBoardCommentImages(db:DB,sourceId:string){
 if(!(await db.query("SELECT to_regclass('digital_development_final_comments') AS relation")).rows[0]?.relation)return [];
 const rows=(await db.query<{comment_id:string;round_number:number;scope_ref:string;version:number;attachment_id:string;original_filename:string;latest_feedback:boolean}>(`
  SELECT c.comment_id,c.round_number,c.scope_ref,c.version,a.attachment_id,a.original_filename,
   NOT c.is_final AND NOT EXISTS(SELECT 1 FROM digital_development_final_comments latest
    WHERE latest.source_id=c.source_id AND latest.round_number=c.round_number AND latest.scope_ref=c.scope_ref
     AND NOT latest.is_final AND latest.version>c.version) AS latest_feedback
  FROM digital_development_final_comments c
  JOIN LATERAL jsonb_array_elements_text(to_jsonb(c.evidence_refs)) e(id) ON true
  JOIN attachments a ON a.attachment_id::text=e.id
  WHERE c.source_id=$1 AND a.entity_type='digital_development' AND a.entity_id=$1::text AND a.status='ready' AND a.mime_type=ANY($2::text[])
  ORDER BY c.round_number DESC,c.version DESC,c.comment_id,a.original_filename,a.attachment_id`,[sourceId,images])).rows;
 return rows.map(row=>({ref:{sourceId,roundNumber:row.round_number,scopeRef:row.scope_ref,commentId:row.comment_id,version:row.version},
  attachmentId:row.attachment_id,name:row.original_filename,...(row.latest_feedback?{latestFeedback:true as const}:{})}));
}

export async function verifyBoardBrief(db:PoolClient,actor:TrustedActorContext,sourceId:string,brief:DevelopmentBoardBrief,previous?:DevelopmentBoardBrief){
 if(brief.references.length){
  const choices=await availableBoardCommentImages(db,sourceId);
  for(const {ref,attachmentIds} of brief.references)for(const id of attachmentIds){
   if(!choices.some(row=>row.attachmentId===id&&row.ref.sourceId===ref.sourceId&&row.ref.roundNumber===ref.roundNumber&&
    row.ref.scopeRef===ref.scopeRef&&row.ref.commentId===ref.commentId&&row.ref.version===ref.version))conflict('引用图片不属于本单这条已保存评语，或原件尚不就绪');
  }
 }
 for(const id of [...brief.uploads].sort()){
  const file=(await db.query(`SELECT a.entity_type,a.entity_id,a.uploaded_by,a.status,a.mime_type
   FROM attachments a WHERE a.attachment_id=$1 AND EXISTS(SELECT 1 FROM audit_events e
    WHERE e.entity_type='digital_development' AND e.entity_id=$2::text AND e.after_state->>'basisVersion'=$3::text
     AND ((e.action='development_board_brief_upload' AND e.actor_id=a.uploaded_by AND e.after_state->>'attachmentId'=a.attachment_id::text)
      OR (e.action='development_board_brief_rebased' AND (e.after_state->'uploads') ? a.attachment_id::text))) FOR UPDATE OF a`,[id,sourceId,brief.basisVersion])).rows[0];
  if(!file||file.status!=='ready'||!images.includes(file.mime_type)||file.entity_type!==boardBriefAttachmentEntity||file.entity_id!==sourceId||
   (file.uploaded_by!==actor.actorId&&!previous?.uploads.includes(id)))
   conflict('本次上传的复版说明图不属于当前操作，或原件尚不就绪');
 }
}

export async function workbenchBoardBrief(db:DB,sourceId:string,round:number){
 if(round<=1)return null;
 const row=(await db.query<{body:unknown;document_version:number}>(`SELECT to_jsonb(r)->'board_brief' AS body,r.document_version
  FROM digital_development_rounds r WHERE r.source_id=$1 AND r.round_number=$2 AND to_jsonb(r)->>'board_only'='true'`,[sourceId,round])).rows[0];
 if(!row?.body)return null;
 return {brief:DevelopmentBoardBriefSchema.parse(row.body),documentVersion:row.document_version};
}

export async function workbenchBoardBriefAvailable(db:DB){
 return Boolean((await db.query(`SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('digital_development_rounds')
  AND attname='board_brief' AND NOT attisdropped`)).rowCount);
}

export async function canContinueBoardWork(db:DB,sourceId:string,round:number,latest:number,kind:string){
 return sameTaskKinds.includes(kind)&&await isWorkbenchBoardContinuation(db,sourceId,round,latest);
}
export async function isWorkbenchBoardContinuation(db:DB,sourceId:string,round:number,latest:number){
 if(round>=latest)return false;
 const result=(await db.query<{complete:boolean}>(`SELECT count(DISTINCT r.round_number)=$3::int-$2::int AS complete
  FROM digital_development_rounds r
  WHERE r.source_id=$1 AND r.round_number BETWEEN $2::int+1 AND $3::int AND r.based_on_round=r.round_number-1
   AND to_jsonb(r)->>'board_only'='true' AND to_jsonb(r)->>'board_brief' IS NOT NULL`,[sourceId,round,latest])).rows[0];
 return result?.complete===true;
}
export async function workbenchBoardLabel(db:DB,sourceId:string|null,round:number,kind:string){
 return sourceId&&labels[kind]&&await workbenchBoardBrief(db,sourceId,round)?labels[kind]:undefined;
}

/** New board assignments provide technical files, not prior customer feedback.
 * Keep original order/management and other actual task access independent. */
export async function onlyNewBoardTaskAccess(db:DB,actor:TrustedActorContext,sourceId:string){
 if(!actor.actorRoles.includes('pattern_room_worker')||isDigitalManagementReader(actor)||isDigitalTechnicalManager(actor)||
    !await workbenchBoardBriefAvailable(db)||await new DigitalProductionAccessPolicy(db).allowed(actor,'source',sourceId,'technical'))return false;
 const result=(await db.query<{restricted:boolean}>(`SELECT count(*)>0 AND bool_and(a.task_kind=ANY($3::text[]) AND coalesce(to_jsonb(r)->>'board_brief','')<>'') AS restricted
  FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id)
  LEFT JOIN digital_development_rounds r ON r.source_id=a.source_id AND r.round_number=t.route_version
  WHERE a.source_id=$1 AND a.assignee_id=$2 AND t.state<>'cancelled'`,[sourceId,actor.actorId,sameTaskKinds])).rows[0];
 return result?.restricted===true;
}

export async function isCustomerFeedbackEvidence(db:DB,sourceId:string,attachmentId:string){
 if(!(await db.query("SELECT to_regclass('digital_development_final_comments') AS relation")).rows[0]?.relation)return false;
 return Boolean((await db.query(`SELECT 1 FROM digital_development_final_comments WHERE source_id=$1 AND to_jsonb(evidence_refs) ? $2 LIMIT 1`,[sourceId,attachmentId])).rowCount);
}

export async function taskBoardBrief(db:DB,actor:TrustedActorContext,sourceId:string,round:number,taskId:string){
 const task=(await db.query<{task_kind:string}>(`SELECT a.task_kind FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
  WHERE t.task_id=$1 AND a.source_id=$2 AND t.route_version=$3`,[taskId,sourceId,round])).rows[0];
 if(!task||!sameTaskKinds.includes(task.task_kind)||!await new DigitalProductionAccessPolicy(db).allowed(actor,'task',taskId,'technical'))return digitalNotFound();
 const published=await workbenchBoardBrief(db,sourceId,round);
 if(!published)return null;
 // Keep the publication's selected originals immutable; the task compares
 // against the effective technical document of its own round.
 const effective=await developmentDocumentRow(db,sourceId,round);
 if(!effective||effective.round_number!==round||effective.status!=='published')return digitalNotFound();
 const selected=[...published.brief.references.flatMap(item=>item.attachmentIds.map(attachmentId=>({attachmentId,source:'评语引用' as const}))),
  ...published.brief.uploads.map(attachmentId=>({attachmentId,source:'本轮上传' as const}))];
 const rows=selected.length?(await db.query<{attachment_id:string;original_filename:string;entity_type:string}>(`SELECT attachment_id,original_filename,entity_type FROM attachments
   WHERE attachment_id=ANY($1::uuid[]) AND entity_id=$2 AND entity_type IN ('digital_development',$3) AND status='ready'`,
  [selected.map(row=>row.attachmentId),sourceId,boardBriefAttachmentEntity])).rows:[];
 return {documentVersion:effective.version as number,note:published.brief.note,images:selected.map(file=>{
  const row=rows.find(item=>item.attachment_id===file.attachmentId&&item.entity_type===(file.source==='本轮上传'?boardBriefAttachmentEntity:'digital_development'));
  return {...file,name:row?.original_filename??file.attachmentId,ready:Boolean(row)};
 })};
}
