import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';
import {CraftStepChoicesSchema,type CraftStepChoice} from '@dx-rework/contracts/digital-craft';
import {projectDevelopmentSewingRows,type DevelopmentDocument} from '@dx-rework/contracts/digital-development';
import {ApplicationError} from '../platform/errors.js';
import {developmentDocumentSnapshot,type DevelopmentDocumentSnapshot} from './development-document-snapshot.js';
import {developmentNativeRoute} from './development-native-route.js';

type DB=Pick<PoolClient,'query'>;
const invalid=(message:string):never=>{throw new ApplicationError('VALIDATION_ERROR',message,400);};
const quantityMismatch='制作数量与当前打板分行资料不一致，请在打板信息核对，不可提交第二套数量';
const craftMismatch='请选择并确认每一站的实际工艺顺序';

export async function prepareBoardPublication(db:DB,basis:DevelopmentDocumentSnapshot,document:DevelopmentDocument){
 const before=basis.document;
 const retainedCrafts=await provenBoardCraftChoices(db,basis,document);
 if((document.craftSteps?.length??(document.craft==='印绣花'?2:0))>=2&&!retainedCrafts&&document.craftOrderConfirmed!==true)
  invalid(craftMismatch);
 if(!document.workbenchSheet||!document.templateConfirmed&&!document.workbenchSheet.sewingRows.length&&!before.workbenchSheet?.sewingRows.length)
  return {document,retainedCrafts};
 const next=projectDevelopmentSewingRows(document);
 if(!next.document)return invalid(next.issues.map(issue=>issue.message).join('；'));
 const derived=next.document;
 const old=projectDevelopmentSewingRows(before).document;
 const emptyLegacy=old&&before.sizes.length===0&&!before.sizeQuantities?.length&&before.quantity===old.quantity;
 const oldAgrees=old&&(emptyLegacy||old.quantity===before.quantity&&isDeepStrictEqual(old.sizes,before.sizes)&&isDeepStrictEqual(old.sizeQuantities,before.sizeQuantities));
 const unchanged=(key:'quantity'|'sizes'|'sizeQuantities')=>isDeepStrictEqual(document[key],derived[key])||
  Boolean(oldAgrees&&isDeepStrictEqual(document[key],before[key]));
 if(!unchanged('quantity')||!unchanged('sizes')||!unchanged('sizeQuantities'))invalid(quantityMismatch);
 return {document:derived,retainedCrafts};
}

async function provenBoardCraftChoices(db:DB,basis:DevelopmentDocumentSnapshot,document:DevelopmentDocument):Promise<CraftStepChoice[]|null>{
 const parsed=CraftStepChoicesSchema.safeParse(basis.document.craftSteps);
 if(document.craft!==basis.document.craft||!parsed.success||!parsed.data.length||!isDeepStrictEqual(parsed.data,document.craftSteps))return null;
 const original=parsed.data;
 if(!original.every((step,index)=>step.sequence===index+1))return null;
 const adopted=await developmentNativeRoute(db,basis.sourceId,basis.roundNumber);
 const positions=adopted?.input.route?.filter(position=>position.stepId&&position.phase==='work')??[];
 if(positions.length){
  const recorded=(await db.query<{step_id:string;sequence:number;craft_kind:CraftStepChoice['craftKind'];special_craft:CraftStepChoice['specialCraft']|null}>(`SELECT
   step_id,sequence,craft_kind,special_craft FROM digital_timeline_craft_steps
   WHERE adoption_id=$1 AND source_id=$2 AND round_number=$3 AND route_ref=$4 ORDER BY sequence`,
   [adopted!.adoptionId,basis.sourceId,basis.roundNumber,adopted!.input.sourceVersions.routeRef])).rows;
  if(recorded.length!==original.length||positions.length!==recorded.length||!recorded.every((row,index)=>
    positions[index]!.stepId===row.step_id&&isDeepStrictEqual(original[index],{craftKind:row.craft_kind,sequence:row.sequence,
     ...(row.special_craft?{specialCraft:row.special_craft}:{})})))invalid(craftMismatch);
 }
 return original;
}

/** Existing independent drafts may resume without a new client field. A
 * historical draft without exact audit provenance can use only an unambiguous
 * published parent round, not an arbitrarily selected amendment. */
export async function independentBoardPublicationBasis(db:DB,sourceId:string){
 const row=(await db.query<{parent_source_id:string;parent_round:number;version:unknown}>(`SELECT r.parent_source_id,r.parent_round,
   a.after_state->'boardBasisVersion' AS version FROM digital_development_revision_sources r
   LEFT JOIN LATERAL(SELECT after_state FROM audit_events WHERE entity_type='digital_production' AND entity_id=r.source_id::text
    AND action IN ('digital_source_draft_reserved','digital_source_created') AND after_state->>'parentId'=r.parent_source_id::text
    AND after_state ? 'boardBasisVersion' LIMIT 1) a ON true WHERE r.source_id=$1 AND r.board_only`,[sourceId])).rows[0];
 if(!row)return null;
 const {parent_source_id:parent,parent_round:round}=row;
 let version=typeof row.version==='number'?row.version:null;
 if(version===null){
  const originals=(await db.query<{version:number}>(`SELECT version FROM digital_development_documents WHERE $2::int=1 AND source_id=$1 AND status='published'
   UNION ALL SELECT document_version FROM digital_development_rounds WHERE source_id=$1 AND round_number=$2
   UNION ALL SELECT document_version FROM digital_development_amendments WHERE source_id=$1 AND round_number=$2 LIMIT 2`,[parent,round])).rows;
  if(originals.length===1)version=originals[0]!.version;
 }
 const basis=version===null?null:await developmentDocumentSnapshot(db,parent,round,version);
 return basis??invalid('原板房复版的已发布资料依据无法唯一核对');
}
