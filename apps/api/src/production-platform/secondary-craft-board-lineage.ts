import type {PoolClient} from 'pg';
import {isDeepStrictEqual} from 'node:util';
import type {DevelopmentDocument} from '@dx-rework/contracts/digital-development';
import type {QuotationAssembly} from '@dx-rework/contracts/digital-quotation';
import {developmentDocumentSnapshot} from './development-document-snapshot.js';
import {secondaryCraftDevelopmentBasis} from './secondary-craft-development-basis.js';
import {developmentRevisionSource} from './development-revision-source.js';
import type {AssembledQuotation} from './quotation-assembly.js';

type Database=Pick<PoolClient,'query'>;
type Ref=QuotationAssembly['rows'][string];
export async function readCraftBoardParent(db:Database,sourceId:string,round:number){
 if(round>1){
  const parent=(await db.query<{based_on_round:number}>(`SELECT based_on_round FROM digital_development_rounds WHERE source_id=$1 AND round_number=$2`,[sourceId,round])).rows[0];
  if(!parent||parent.based_on_round!==round-1)return null;
  return {scopeId:sourceId,round:parent.based_on_round};
 }
 const revision=await developmentRevisionSource(db,sourceId);
 return revision?{scopeId:revision.parentSourceId,round:revision.parentRound}:null;
}

type CraftEvidence={sourceId:string;round:number;version:number;document:DevelopmentDocument;ref:Ref};
type OriginalEvidence=Omit<CraftEvidence,'document'>;
/** A cosmetic source-pointer update does not change the approved craft basis. */
export async function matchedCraftApprovalRequirements(db:Database,input:CraftEvidence,original:OriginalEvidence){
 const snapshot=await developmentDocumentSnapshot(db,original.sourceId,original.round,original.version,true);
 if(!snapshot||input.ref.sourceRef!==original.ref.sourceRef||input.ref.stage!=='development'||original.ref.stage!=='development')return false;
 const old=secondaryCraftDevelopmentBasis({sourceId:original.sourceId,version:original.version,round:original.round,document:snapshot.document},original.ref);
 const next=secondaryCraftDevelopmentBasis(input,input.ref);
 return Boolean(old&&next&&old.stepKey===next.stepKey&&isDeepStrictEqual(old.requirement,next.requirement));
}

/** Follow the actual native publication chain, never a same-name or same-style search. */
export async function matchedBoardCraftApprovalBasis(db:Database,input:CraftEvidence,original:OriginalEvidence&{stepId:string}){
 if(!original.stepId)return false;
 const seen=new Set([`${input.sourceId}:${input.round}`]);
 let parent=await readCraftBoardParent(db,input.sourceId,input.round);
 while(parent&&(parent.scopeId!==original.sourceId||parent.round!==original.round)){
  const key=`${parent.scopeId}:${parent.round}`;
  if(seen.has(key))return false;
  seen.add(key);
  parent=await readCraftBoardParent(db,parent.scopeId,parent.round);
 }
 if(!parent)return false;
 const native=(await db.query<{valid:boolean}>(`SELECT EXISTS (SELECT 1 FROM digital_timeline_craft_steps s WHERE s.source_id=$1
   AND s.round_number=$2 AND s.step_id=$3 AND (s.craft_kind=$4 OR s.craft_kind='special' AND s.special_craft_id=$5::uuid AND s.special_craft_version=$6)) AS valid`,
 [original.sourceId,original.round,original.stepId,original.ref.sourceRef==='craft:printing'?'printing':original.ref.sourceRef==='craft:embroidery'?'embroidery':null,
  original.ref.craftRef?.libraryId??null,original.ref.craftRef?.libraryVersion??null])).rows[0]?.valid;
 return Boolean(native&&await matchedCraftApprovalRequirements(db,input,original));
}

export async function craftQuoteForBoardParent(db:Database,id:{scopeId:string;round:number}){
 const {rows}=await db.query<AssembledQuotation>('SELECT * FROM digital_quotation_documents WHERE source_id=$1 AND assembly IS NOT NULL',[id.scopeId]);
 return rows.length===1&&rows[0]?.assembly?.roundNumber===id.round?rows[0]:null;
}

/** Legacy combined tasks lack a distinct native step and do not get priced by a name. */
export async function originalBoardCraftStep(db:Database,sourceId:string,round:number,ref:Ref){
 if(ref.craftRef?.stepId)return ref.craftRef.stepId;
 const kind=ref.sourceRef==='craft:printing'?'printing':ref.sourceRef==='craft:embroidery'?'embroidery':null;
 if(!kind||!(await db.query("SELECT to_regclass('digital_timeline_craft_steps') IS NOT NULL AS ready")).rows[0]?.ready)return null;
 const {rows}=await db.query<{step_id:string}>(`SELECT step_id FROM digital_timeline_craft_steps
  WHERE resource_kind='source' AND source_id=$1 AND round_number=$2 AND craft_kind=$3 LIMIT 2`,[sourceId,round,kind]);
 return rows.length===1?rows[0]!.step_id:null;
}
