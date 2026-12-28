import {assertCostEditable,lockedCostSources} from './final-cost-lock.js';
import {bondingPriceKey} from '@dx-rework/contracts/digital-quotation';
import {isDeepStrictEqual} from 'node:util';
import {washingPriceLines,matchesWashingPrices,verifyPoRates} from './quotation-po-prices.js';
import {quotationPriceValid} from '@dx-rework/contracts/digital-quotation';
import {activeDevelopmentCraftPricingTarget,developmentCraftPricingTarget,matchesDevelopmentCraftRevision,type DevelopmentCraftPricingTarget} from './development-craft-pricing-target.js';
import {boardOnlyContinuity,developmentCraftContinuity,continuingNativeQuoteSteps,originalCraftQuotationRef,originalDevelopmentCraftStep,type OriginalCraftStep} from './development-board-craft-continuity.js';
import {isBoardRevisionRound} from './development-board-revision-route.js';
import {acceptedCraftDevelopmentRounds} from './secondary-craft-order-history.js';
import {wholeOrderActiveSql} from './whole-order-visibility.js';
import {createHash,randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {developmentCraftOptions,type DevelopmentDocument} from '@dx-rework/contracts/digital-development';
import {craftStepIdentity} from '@dx-rework/contracts/digital-craft';
import type {InstructionDocument} from '@dx-rework/contracts/production-instruction';
import type {SecondaryCraftQuoteInput,SecondaryCraftDecision,SecondaryCraftDetail,SecondaryCraftList} from '@dx-rework/contracts/secondary-craft-quotation';
import type {QuotationAssembly,QuotationResource} from '@dx-rework/contracts/digital-quotation';
import {acceptanceBusinessContext,acceptanceIncludesNative,businessNow} from '../acceptance-clock/business-time.js';
import {isRootActor} from '../access/business-authority.js';
import {ApplicationError} from '../platform/errors.js';
import type {TrustedActorContext} from '../tools/repositories.js';
import {DigitalProductionAccessPolicy,digitalForbidden,digitalNotFound} from './access-policy.js';
import {developmentDocumentRow} from './development-round-repository.js';
import {prioritizeWithinRushGroups,projectDevelopmentRushResources} from './development-order-rush.js';
import {assembleQuotation,inheritedCraftPriceOrigin,type AssembledQuotation} from './quotation-assembly.js';
import {secondaryCraftDevelopmentBasis} from './secondary-craft-development-basis.js';
import {activeCraftReworkPricing,inCraftRequote,matchesCraftReworkApproval,type CraftReworkPricing} from './secondary-craft-rework-basis.js';
import {readInstructionCraftPriceLineage} from './secondary-craft-instruction-lineage.js';
import {matchedBoardCraftApprovalBasis,matchedCraftApprovalRequirements,originalBoardCraftStep} from './secondary-craft-board-lineage.js';
import {developmentDocumentSnapshot} from './development-document-snapshot.js';
import {lockSecondaryCraftApprover,readSecondaryCraftApprover,readSecondaryCraftRoot} from './secondary-craft-approval-authority.js';
import {lockSecondaryCraftSupplier,readSecondaryCraftSupplierOptions,currentCraftSupplier,validApprovedCraftSupplier} from './secondary-craft-suppliers.js';

const conflict=(message:string):never=>{throw new ApplicationError('SECONDARY_CRAFT_CONFLICT',message,409);};
const fingerprint=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
type Target={originalStepId?:string;rowId:string;label:string;round:number;stage:'development'|'bulk';scopeId:string;sourceVersion:number;
 basis:string;role:string;attachmentIds:string[];instructions:string;pricingUnit:string};
type Revision={
 revision_id:string;recorded_at:Date|string;row_id:string;revision:number;round_number:number;stage:Target['stage'];scope_id:string;source_version:number;basis:string;author_id:string;
 submitted:boolean;approver_id:string|null;supplier_id:string|null;supplier_version:number|null;payload:NonNullable<SecondaryCraftDetail['draft']>;
 requirement:{label:string;instructions:string;attachmentIds:string[];pricingUnit:string};
 decision_id:string|null;decision:'approved'|'returned'|null;reason:string|null;decision_actor:string|null;
 decision_authority:string|null;root_recipient:boolean;craft_rework_id:string|null;
 supplier_code:string|null;supplier_name:string|null;
};
export type SecondaryCraftApprovalRef={rowId:string;revision:number;decisionId:string;actorId:string};

export async function secondaryCraftReady(db:Pick<PoolClient,'query'>){
 return Boolean((await db.query(`SELECT to_regclass('digital_secondary_craft_quote_revisions') IS NOT NULL
  AND to_regclass('digital_secondary_craft_quote_decisions') IS NOT NULL
  AND to_regclass('digital_quotation_pricing_drafts') IS NOT NULL
  AND to_regclass('digital_quotation_line_reviews') IS NOT NULL
  AND (SELECT count(*)=2 FROM pg_attribute WHERE attrelid=to_regclass('digital_quotation_versions')
    AND attname IN ('secondary_craft_approvals','workbench_pricing') AND NOT attisdropped) AS ready`)).rows[0]?.ready);
}

export function requiredCraftRows(quote:AssembledQuotation){
 return quote.document.rows.filter(row=>quote.assembly
  ?quote.assembly.rows[row.rowId]?.kind==='craft'
  :row.section==='外发工序'&&quote.assignments.some(entry=>entry.rowId===row.rowId&&
   (entry.priceRole==='pattern_room_worker'||entry.priceRole==='embroidery_washing_merchandiser')));
}

/** Before publication, the original development worksheet may still hold
 * draft prices. Such an input cannot be submitted or adopted as a decision. */
export async function releasedCraftRows(db:Pick<PoolClient,'query'>,quote:AssembledQuotation){
 const rows=requiredCraftRows(quote);
 if(!rows.length||!await secondaryCraftReady(db))return [];
 if(!quote.assembly||!quote.source_id||rows.every(row=>quote.assembly?.rows[row.rowId]?.stage!=='development'))return rows;
 const source=await developmentDocumentRow(db,quote.source_id);
 return source?.status==='published'&&(source.round_number??1)===quote.assembly.roundNumber
  ?rows:rows.filter(row=>quote.assembly?.rows[row.rowId]?.stage==='bulk');
}

export async function hasUnmappedSecondaryCraft(db:Pick<PoolClient,'query'>,quote:AssembledQuotation){
 if(!quote.assembly)return hasPublishedSecondaryCraft(db,quote.source_id);
 if(!quote.source_id)return true;
 const source=await developmentDocumentRow(db,quote.source_id);
 if(source?.status!=='published'||(source.round_number??1)!==quote.assembly.roundNumber)return true;
 const document=source.document as DevelopmentDocument;
 const refs=requiredCraftRows(quote).map(row=>quote.assembly!.rows[row.rowId]!);
 const development=new Set(refs.filter(ref=>ref.stage==='development').map(ref=>ref.craftRef?`${ref.sourceRef}:${ref.craftRef.libraryVersion}`:ref.sourceRef));
 const publishedBulk=quote.production_order_id?(await db.query<{document:InstructionDocument}>(`SELECT v.document
  FROM digital_instruction_documents d JOIN digital_instruction_versions v ON v.production_order_id=d.production_order_id AND v.version=d.published_version
  WHERE d.production_order_id=$1`,[quote.production_order_id])).rows[0]?.document:null;
 // Published bulk instructions replace development special-craft terms, even
 // when the current instruction explicitly removes all those special crafts.
 const steps=developmentCraftOptions(document).filter(step=>!publishedBulk||!step.key.startsWith('special:'));
 if(steps.some(step=>!development.has(`craft:${step.key}`))||document.washing!=='免洗'&&!development.has(`craft:${document.washing}`))return true;
 return Boolean(publishedBulk?.craftSteps?.some(step=>step.craftKind==='special'&&!refs.some(ref=>ref.stage==='bulk'
  &&ref.sourceRef===`craft:bulk:${craftStepIdentity(step)}`&&ref.craftRef?.libraryVersion===step.specialCraft?.version)));
}

export async function hasPublishedSecondaryCraft(db:Pick<PoolClient,'query'>,sourceId:string|null){
 if(!sourceId)return false;
 const source=await developmentDocumentRow(db,sourceId);
 const document=source?.status==='published'?source.document as DevelopmentDocument:null;
 return Boolean(document&&(document.craft&&document.craft!=='无'
  ||document.washing&&document.washing!=='免洗'||document.craftSteps?.length));
}

function workQuoteTarget(work:DevelopmentCraftPricingTarget,label=work.basis.label):Target{
 const {basis}=work;
 return {rowId:work.rowId,originalStepId:work.stepId,label,round:basis.round,stage:'development',scopeId:work.sourceId,
  sourceVersion:basis.sourceVersion,basis:basis.fingerprint,role:work.role,
  attachmentIds:basis.requirement?.attachmentIds??[],instructions:[basis.requirement?.part,basis.requirement?.specification,basis.requirement?.instructions].filter(Boolean).join(' '),
  pricingUnit:'件'};
}

import {productionTrials,trialTarget} from './production-trials.js';
async function targets(db:Pick<PoolClient,'query'>,quote:AssembledQuotation,originalBoardWork=false):Promise<Target[]>{
 const normal=await ordinaryTargets(db,quote,originalBoardWork);
 if(!quote.source_id||!quote.assembly)return normal;
 const active=(await productionTrials(db,quote.source_id)).filter(t=>!t.stopped&&
   (t.adopted?quote.assembly!.rows[t.taskId]?.kind==='craft':originalBoardWork));
 return [...normal.filter(item=>!active.some(t=>t.taskId===item.rowId)),...active.map(t=>trialTarget(quote.source_id!,t))];
}
async function ordinaryTargets(db:Pick<PoolClient,'query'>,quote:AssembledQuotation,originalBoardWork=false):Promise<Target[]>{
 const assembly=quote.assembly,sourceId=quote.source_id;
 const rows=requiredCraftRows(quote);
 if(!rows.length)return [];
 if(!assembly){
  const scopeId=sourceId??quote.production_order_id;
  if(!scopeId)return [];
  const source=sourceId?await developmentDocumentRow(db,sourceId):null;
  return rows.map(row=>{
   const assignment=quote.assignments.find(value=>value.rowId===row.rowId)!;
   const stage=sourceId?'development':'bulk',round=source?.round_number??1;
   // The original manual quote row is already an exact work and role identity.
   // The price adopted by this very approval is excluded from its basis.
   const basisRow={...row,unitPrice:undefined,poPrices:undefined};
   return {rowId:row.rowId,label:row.name,round,stage,scopeId,sourceVersion:source?.version??quote.version,
    role:assignment.priceRole,attachmentIds:[],instructions:row.specification,
    pricingUnit:row.unit,basis:fingerprint([quote.quote_id,stage,scopeId,round,basisRow,assignment])};
  });
 }
 if(!sourceId)return [];
 const source=await developmentDocumentRow(db,sourceId);
 const document=source?.status==='published'&&(source.round_number??1)===assembly.roundNumber?source.document as DevelopmentDocument:null;
 // Same-order board-only publication intentionally does not republish the
 // quotation. The craft work can still use its exact frozen evidence; this
 // option is never used by commercial quote or frozen-sourcing confirmation.
 const sourceRound=source?.round_number??1;
 const frozenBoard=originalBoardWork&&!document&&source?.status==='published'&&
  await isBoardRevisionRound(db,sourceId,sourceRound)&&await boardOnlyContinuity(db,sourceId,assembly.roundNumber,sourceRound)
  ?await developmentDocumentSnapshot(db,sourceId,assembly.roundNumber,assembly.sourceVersion,true):null;
 const frozenTargets=new Map<string,{id:string;basis:NonNullable<ReturnType<typeof secondaryCraftDevelopmentBasis>>}>();
 if(frozenBoard&&source){
  for(const row of rows){
   const ref=assembly.rows[row.rowId];
   if(ref?.kind!=='craft'||ref.stage!=='development')continue;
   const stepId=await originalBoardCraftStep(db,sourceId,assembly.roundNumber,ref);
   const own={sourceId,round:assembly.roundNumber,version:frozenBoard.documentVersion,ref};
   if(!stepId||!await matchedBoardCraftApprovalBasis(db,{sourceId,round:sourceRound,version:source.version,document:source.document,ref},{...own,stepId}))continue;
   const basis=secondaryCraftDevelopmentBasis({...own,document:frozenBoard.document},ref);
   if(basis)frozenTargets.set(row.rowId,{id:stepId,basis});
  }
 }
 const orderId=quote.production_order_id;
 const instruction=orderId&&rows.some(row=>assembly.rows[row.rowId]?.stage==='bulk')
  ?(await db.query<{document:InstructionDocument;version:number}>(`SELECT v.document,v.version
    FROM digital_instruction_documents d JOIN digital_instruction_versions v
     ON v.production_order_id=d.production_order_id AND v.version=d.published_version
    WHERE d.production_order_id=$1 AND v.source_round=$2`,[orderId,assembly.roundNumber])).rows[0]:undefined;
 const isContinuingBoard=document&&assembly.roundNumber>1&&await isBoardRevisionRound(db,sourceId,assembly.roundNumber);
 const active=isContinuingBoard||originalBoardWork?await activeCraftReworkPricing(db,quote.quote_id):null;
 const activeTargets=new Map<string,Target>();
 const activeRevisions=originalBoardWork&&[...(active?.values()??[])].some(inCraftRequote)?await latest(db,quote.quote_id):null;
 if(originalBoardWork)for(const [rowId,work] of active??[]){
  const exact=await activeDevelopmentCraftPricingTarget(db,quote,work,source);
  if(!exact)continue;
  const target=workQuoteTarget(exact),revision=inCraftRequote(work)?activeRevisions?.get(rowId):null;
  if(revision?.craft_rework_id===work.rework_id){
   const original=await developmentDocumentSnapshot(db,sourceId,revision.round_number,revision.source_version,true);
   if(!original||revision.stage!=='development'||revision.scope_id!==sourceId||
    revision.round_number!==work.document_round&&!await developmentCraftContinuity(db,sourceId,work.step_id,work.document_round,revision.round_number)||
    !matchesDevelopmentCraftRevision(exact,original.document,revision.round_number,revision.source_version,revision.basis))continue;
   activeTargets.set(rowId,{...target,basis:revision.basis,round:revision.round_number,sourceVersion:revision.source_version});
  }else activeTargets.set(rowId,target);
 }
 // A board publication cannot rewrite an in-flight quote's applicable
 // evidence or make the original approval form stale. Resolve only the
 // exact independent attempt. Ordinary quotes keep their current target.
 const carriedTargets=new Map<string,{round:number;version:number;document:DevelopmentDocument;ref:QuotationAssembly['rows'][string];stepId:string}>();
 for(const [rowId,work] of originalBoardWork?[]:active??[]){
  const ref=assembly.rows[rowId];
  if(!inCraftRequote(work)||work.source_id!==sourceId||ref?.kind!=='craft'||ref.stage!=='development'||!document||
    !await boardOnlyContinuity(db,sourceId,work.document_round,assembly.roundNumber))continue;
  const previous=await developmentDocumentSnapshot(db,sourceId,work.document_round,work.document_version);
  const originalRef=ref.craftRef?{...ref,craftRef:{...ref.craftRef,stepId:work.step_id}}:ref;
  if(previous&&await matchedBoardCraftApprovalBasis(db,{sourceId,round:assembly.roundNumber,version:source.version,document,ref},
   {sourceId,round:work.document_round,version:work.document_version,ref:originalRef,stepId:work.step_id}))
   carriedTargets.set(rowId,{round:work.document_round,version:work.document_version,document:previous.document,ref:originalRef,stepId:work.step_id});
 }
 if(isContinuingBoard&&document){
  const native=await continuingNativeQuoteSteps(db,sourceId,assembly.roundNumber);
  const priorDocuments=new Map<number,Awaited<ReturnType<typeof developmentDocumentRow>>>();
  for(const {rowId} of rows){
   const ref=assembly.rows[rowId];
   if(carriedTargets.has(rowId)||ref?.kind!=='craft'||ref.stage!=='development')continue;
   const exact=native.filter(step=>{
    const own=originalCraftQuotationRef(step);
    return ref.sourceRef===own.sourceRef&&ref.craftRef?.libraryId===own.craftRef?.libraryId&&ref.craftRef?.libraryVersion===own.craftRef?.libraryVersion;
   });
   if(exact.length!==1)continue;
   const step=exact[0]!,round=step.round_number,originalRef=originalCraftQuotationRef(step);
   if(!priorDocuments.has(round))priorDocuments.set(round,await developmentDocumentRow(db,sourceId,round));
   const previous=priorDocuments.get(round);
   if(previous?.status==='published'&&await matchedBoardCraftApprovalBasis(db,{sourceId,round:assembly.roundNumber,version:source.version,document,ref},
    {sourceId,round,version:previous.version,ref:originalRef,stepId:step.step_id}))
    carriedTargets.set(rowId,{round,version:previous.version,document:previous.document,ref:originalRef,stepId:step.step_id});
  }
 }
 if(originalBoardWork&&source?.status==='published'&&sourceRound>1&&await isBoardRevisionRound(db,sourceId,sourceRound)){
  const steps=await continuingNativeQuoteSteps(db,sourceId,sourceRound);
  for(const step of steps){
   const exact=await developmentCraftPricingTarget(db,quote,sourceId,step,undefined,source);
   if(exact&&!active?.has(exact.rowId)&&!activeTargets.has(exact.rowId))activeTargets.set(exact.rowId,workQuoteTarget(exact));
  }
 }
 return rows.flatMap<Target>(row=>{
  if(originalBoardWork&&(active?.has(row.rowId)||activeTargets.has(row.rowId))){
   const target=activeTargets.get(row.rowId);return target?[target]:[];
  }
  const ref=assembly.rows[row.rowId]!,assignment=quote.assignments.find(value=>value.rowId===row.rowId);
  const common={rowId:row.rowId,label:row.name,round:ref.quoteRound??assembly.roundNumber,stage:ref.stage,
   role:assignment?.priceRole??'',pricingUnit:'件'};
  const frozen=frozenTargets.get(row.rowId);
  if(frozen){
   const requirement=frozen.basis.requirement;
   return [{...common,originalStepId:frozen.id,scopeId:sourceId,sourceVersion:frozen.basis.sourceVersion,basis:frozen.basis.fingerprint,
    attachmentIds:requirement?.attachmentIds??[],instructions:[requirement?.part,requirement?.specification,requirement?.instructions].filter(Boolean).join(' ')}];
  }
  if(ref.stage==='development'&&source&&document){
   if(ref.sourceRef===bondingPriceKey&&document.bondingPrice&&common.role==='bonding_worker'){
    return [{...common,scopeId:sourceId,sourceVersion:source.version,attachmentIds:[],instructions:'',
     basis:fingerprint([sourceId,common.round,ref.stage,bondingPriceKey])}];
   }
   if(ref.sourceRef===`craft:${document.washing}`&&document.washing!=='免洗'){
    return [{...common,scopeId:sourceId,sourceVersion:source.version,attachmentIds:[],instructions:document.washingMethod??'',
     basis:fingerprint([sourceId,common.round,ref.stage,ref.sourceRef,document.washingMethod??document.washingIroning])}];
   }
   const original=carriedTargets.get(row.rowId);
   const basis=secondaryCraftDevelopmentBasis({sourceId,version:original?.version??source.version,round:original?.round??assembly.roundNumber,
    document:original?.document??document},original?.ref??ref);
   return basis?[{...common,...(original?{originalStepId:original.stepId}:{}),round:basis.round,scopeId:sourceId,sourceVersion:basis.sourceVersion,basis:basis.fingerprint,
    attachmentIds:basis.requirement?.attachmentIds??[],instructions:[basis.requirement?.part,basis.requirement?.specification,basis.requirement?.instructions].filter(Boolean).join(' ')}]:[];
  }
  if(ref.stage!=='bulk'||!orderId||!instruction||!ref.craftRef)return [];
  const step=instruction.document.craftSteps?.find(item=>`craft:bulk:${craftStepIdentity(item)}`===ref.sourceRef);
  if(step?.specialCraft?.id!==ref.craftRef.libraryId||step?.specialCraft?.version!==ref.craftRef.libraryVersion)return [];
  // A published instruction identifies the quotation item before production
  // assigns a timeline step. Adopting that timeline does not change the quote.
  return [{...common,scopeId:orderId,sourceVersion:instruction.version,attachmentIds:[],instructions:instruction.document.process,
   basis:fingerprint([orderId,assembly.roundNumber,ref.stage,instruction.version,ref.sourceRef,step, instruction.document.process])}];
 });
}

const revisionFields=`r.*,to_jsonb(r)->>'craft_rework_id' AS craft_rework_id,d.decision_id,d.decision,d.reason,d.actor_id decision_actor,
  to_jsonb(d)->>'approval_authority' decision_authority,
  EXISTS(SELECT 1 FROM owner_bootstrap_consumptions root WHERE root.singleton AND root.user_id=r.approver_id) root_recipient,
  i.supplier_code,s.supplier_name
  FROM digital_secondary_craft_quote_revisions r LEFT JOIN digital_secondary_craft_quote_decisions d
   USING(quote_id,row_id,revision)
  LEFT JOIN supplier_catalog_versions s ON s.supplier_id=r.supplier_id AND s.version=r.supplier_version
  LEFT JOIN supplier_catalog_items i ON i.supplier_id=s.supplier_id`;

async function latest(db:Pick<PoolClient,'query'>,quoteId:string){
 const {rows}=await db.query<Revision>(`SELECT DISTINCT ON (r.row_id) ${revisionFields}
  WHERE r.quote_id=$1 ORDER BY r.row_id,r.revision DESC`,[quoteId]);
 return new Map(rows.map(row=>[row.row_id,row]));
}

async function adoptedDecisions(db:Pick<PoolClient,'query'>,quote:AssembledQuotation){
 const selected=Object.entries(quote.price_sources).flatMap(([row,price])=>price.secondaryCraftDecisionId
  ?[{row,origin:price.craftPriceOrigin?.rowId??row,quote:price.craftPriceOrigin?.quoteId??quote.quote_id,decision:price.secondaryCraftDecisionId}]:[]);
 type Adopted=Revision&{target_row:string;target_latest_revision:number|null;target_latest_round:number|null;target_latest_scope:string|null;
  target_latest_stage:Target['stage']|null;target_latest_submitted:boolean|null;target_latest_basis:string|null;target_latest_author_id:string|null};
 if(!selected.length)return new Map<string,Adopted>();
 const {rows}=await db.query<Adopted>(`SELECT chosen.target_row,latest.revision AS target_latest_revision,latest.round_number AS target_latest_round,
  latest.scope_id AS target_latest_scope,latest.stage AS target_latest_stage,latest.submitted AS target_latest_submitted,
  latest.basis AS target_latest_basis,latest.author_id AS target_latest_author_id,${revisionFields}
  JOIN unnest($1::uuid[],$2::uuid[],$3::uuid[],$4::uuid[]) AS chosen(target_row,original_row,decision_id,quote_id)
    ON chosen.original_row=r.row_id AND chosen.decision_id=d.decision_id AND chosen.quote_id=r.quote_id
  LEFT JOIN LATERAL (SELECT v.revision,v.round_number,v.scope_id,v.stage,v.submitted,v.basis,v.author_id FROM digital_secondary_craft_quote_revisions v
    WHERE v.quote_id=$5 AND v.row_id=chosen.target_row ORDER BY v.revision DESC LIMIT 1) latest ON true
  WHERE d.decision='approved'`,[selected.map(x=>x.row),selected.map(x=>x.origin),selected.map(x=>x.decision),selected.map(x=>x.quote),quote.quote_id]);
 return new Map(rows.map(row=>[row.target_row,row]));
}

/** Resolve a completion or a new attempt from its exact original operation.
 * Do not use the commercial/frozen quote resolver for this decision. */
async function approvedDevelopmentCraftRecord(db:Pick<PoolClient,'query'>,quote:AssembledQuotation,sourceId:string,step:OriginalCraftStep,
 work:CraftReworkPricing|undefined,lock:boolean){
 const target=await developmentCraftPricingTarget(db,quote,sourceId,step,work);
 if(!target)return null;
 const {rowId}=target;
 const replacing=inCraftRequote(work);
 const selected=work?.original_decision_id??quote.price_sources[rowId]?.secondaryCraftDecisionId;
 if(!replacing&&!selected)return null;
 const {rows}=await db.query<Revision>(`SELECT ${revisionFields}
  WHERE r.quote_id=$1 AND r.row_id=$2 AND r.scope_id=$3 AND r.stage='development'
    AND (CASE WHEN $4::uuid IS NULL THEN d.decision_id=$5::uuid ELSE to_jsonb(r)->>'craft_rework_id'=$4::uuid::text END)
  ORDER BY r.revision DESC LIMIT 1`,[quote.quote_id,rowId,sourceId,replacing?work.rework_id:null,selected??null]);
 const row=rows[0];
 if(!row?.submitted||row.decision!=='approved'||!row.decision_id||!row.decision_actor||row.payload.unit!=='件')return null;
 const price=quote.price_sources[rowId],origin=inheritedCraftPriceOrigin(quote,rowId);
 // A legacy partial revision can explicitly retain the approved price
 // without assigning a new quoter. This proves only the already approved
 // original author's price for the task, never authority to edit a quote.
 const adoptedAuthor=!replacing&&origin?.kind==='board'&&origin.scopeId===sourceId&&origin.stepId===step.step_id&&
  origin.quoteId===quote.quote_id&&origin.rowId===rowId&&origin.round===row.round_number&&origin.sourceVersion===row.source_version&&
  price?.secondaryCraftDecisionId===row.decision_id&&price.actorId===row.author_id;
 if(!replacing&&price?.actorId!==row.author_id&&!adoptedAuthor)return null;
 if(!work){
  const applied=quote.document.rows.find(item=>item.rowId===rowId)?.unitPrice;
  if(applied!==row.payload.unitPrice)return null;
  const candidate=(await db.query<{revision:number;round_number:number;stage:string;scope_id:string}>(`SELECT revision,round_number,stage,scope_id
   FROM digital_secondary_craft_quote_revisions WHERE quote_id=$1 AND row_id=$2 ORDER BY revision DESC LIMIT 1`,[quote.quote_id,rowId])).rows[0];
  if(candidate&&candidate.revision!==row.revision&&candidate.round_number===target.basis.round&&candidate.scope_id===sourceId&&candidate.stage==='development')return null;
 }
 const original=await developmentDocumentSnapshot(db,sourceId,row.round_number,row.source_version,true);
 if(!original||row.round_number!==step.round_number&&!await developmentCraftContinuity(db,sourceId,step.step_id,step.round_number,row.round_number)||
  !matchesDevelopmentCraftRevision(target,original.document,row.round_number,row.source_version,row.basis))return null;
 const root=row.decision_authority==='root_superuser',approver=root?await readSecondaryCraftRoot(db,lock):
  await (lock?lockSecondaryCraftApprover(db):readSecondaryCraftApprover(db));
 if(row.decision_actor!==approver||!root&&row.approver_id!==approver&&!row.root_recipient)return null;
 const policy=new DigitalProductionAccessPolicy(db);
 if(!await (lock?policy.lockActiveRole(row.author_id,target.role):policy.activeRole(row.author_id,target.role)))return null;
 if(!await validApprovedCraftSupplier(db,row,lock))return null;
 return {...row,decision_id:row.decision_id,decision_actor:row.decision_actor};
}

export async function approvedDevelopmentCraftWork(db:PoolClient,quote:AssembledQuotation,sourceId:string,step:OriginalCraftStep,
 work:CraftReworkPricing|undefined,lock:boolean):Promise<SecondaryCraftApprovalRef|null>{
 const row=await approvedDevelopmentCraftRecord(db,quote,sourceId,step,work,lock);
 return row?{rowId:row.row_id,revision:row.revision,decisionId:row.decision_id,actorId:row.decision_actor}:null;
}

async function keptDevelopmentCraftRecord(db:Pick<PoolClient,'query'>,quote:AssembledQuotation,work:CraftReworkPricing|undefined){
 if(!work?.task_id||inCraftRequote(work))return null;
 const step=await originalDevelopmentCraftStep(db,work.source_id,work.task_id,work.step_id);
 return step?approvedDevelopmentCraftRecord(db,quote,work.source_id,step,work,false):null;
}

const current=(target:Target,row:Revision|undefined):row is Revision=>Boolean(row&&row.basis===target.basis
 &&row.round_number===target.round&&row.stage===target.stage&&row.scope_id===target.scopeId);

/** The owner queue follows the same applicable saved draft, submission and
 * decision as the original quotation detail. A submission is not a price. */
export async function bulkCraftQuoteOwnerStates(db:Pick<PoolClient,'query'>,quote:AssembledQuotation,rowIds:ReadonlySet<string>){
 const states=new Map<string,{version:number;state:'draft'|'submitted'|'returned'|'approved'}>();
 if(!rowIds.size||!await secondaryCraftReady(db))return states;
 const revisions=await latest(db,quote.quote_id);
 if(![...rowIds].some(id=>revisions.has(id)))return states;
 for(const target of await targets(db,quote)){
  if(target.stage!=='bulk'||!rowIds.has(target.rowId))continue;
  const revision=revisions.get(target.rowId);
  if(!current(target,revision))continue;
  states.set(target.rowId,{version:revision.revision,state:revision.decision??(revision.submitted?'submitted':'draft')});
 }
 return states;
}

async function approvalAuthority(db:Pick<PoolClient,'query'>,actor:TrustedActorContext,roles:ReadonlySet<string>,lock=false){
 if(isRootActor(actor))return await readSecondaryCraftRoot(db,lock)===actor.actorId?'root':null;
 return roles.has('owner_group')&&await (lock?lockSecondaryCraftApprover(db):readSecondaryCraftApprover(db))===actor.actorId?'wu':null;
}
const canReview=(authority:Awaited<ReturnType<typeof approvalAuthority>>,actorId:string,row:Revision)=>
 row.submitted&&(authority==='root'||authority==='wu'&&(row.approver_id===actorId||row.root_recipient));

function detailFor(actor:TrustedActorContext,roles:ReadonlySet<string>,approver:Awaited<ReturnType<typeof approvalAuthority>>,target:Target,row:Revision|undefined):SecondaryCraftDetail|null{
 const maker=roles.has(target.role);
 const approvalView=current(target,row)&&canReview(approver,actor.actorId,row);
 if(!maker&&!approvalView)return null;
 const active=current(target,row)?row:null;
 return {target:{rowId:target.rowId,scopeId:target.scopeId,label:target.label,round:target.round,stage:target.stage,sourceVersion:target.sourceVersion,
  instructions:target.instructions,attachmentIds:target.attachmentIds,pricingUnit:target.pricingUnit},version:row?.revision??0,
  state:active?active.decision??(active.submitted?'submitted':'draft'):'pending',note:active?.reason??null,
  supplier:active?.supplier_id&&active.supplier_code&&active.supplier_name
   ?{supplierId:active.supplier_id,code:active.supplier_code,name:active.supplier_name}:null,
  draft:active?.payload??null,canEdit:maker,canDecide:approvalView&&!row?.decision,versions:[],historical:false};
}

function inheritedCraftDetail(target:Target,decision:Revision,version:number,versions:number[],maker:boolean,historical:boolean):SecondaryCraftDetail{
 return {target:{rowId:target.rowId,scopeId:target.scopeId,label:target.label,round:target.round,stage:target.stage,sourceVersion:target.sourceVersion,
  instructions:target.instructions,attachmentIds:target.attachmentIds,pricingUnit:target.pricingUnit},
  version,versions,historical,state:'approved',note:decision.reason,draft:{...decision.payload,attachmentIds:target.attachmentIds},
  supplier:decision.supplier_id&&decision.supplier_code&&decision.supplier_name
   ?{supplierId:decision.supplier_id,code:decision.supplier_code,name:decision.supplier_name}:null,
  canEdit:maker&&!historical,canDecide:false};
}

function currentReworkQuotation(target:Target,active:CraftReworkPricing|undefined,row:Revision|undefined,maker:boolean,versions:number[]){
 if(!inCraftRequote(active)||row?.craft_rework_id===active.rework_id)return null;
 // The original decision remains available in history. It must not render
 // as the currently approved price after the designer requests a new quote.
 return {target:{rowId:target.rowId,scopeId:target.scopeId,label:target.label,round:target.round,stage:target.stage,sourceVersion:target.sourceVersion,
  instructions:target.instructions,attachmentIds:target.attachmentIds,pricingUnit:target.pricingUnit},version:row?.revision??0,
  state:'pending' as const,note:null,supplier:null,draft:null,canEdit:maker,canDecide:false,versions,historical:false};
}

export async function secondaryCraftDetail(db:PoolClient,actor:TrustedActorContext,quote:AssembledQuotation,roles:ReadonlySet<string>,rowId:string,
 query:{supplierSearch?:string|undefined;version?:number|undefined}={},designerHistory=false){
 if(!await secondaryCraftReady(db))conflict('联合报价流程尚未就绪');
 const target=(await targets(db,quote,true)).find(item=>item.rowId===rowId);
 const maker=!!target&&roles.has(target.role);
 const assignment=quote.assignments.find(value=>value.rowId===rowId);
 // A real change can close the writable target without making the assigned
 // author's own recorded versions disappear. This does not permit new writes.
 const historicalMaker=maker||(!target&&quote.assembly?.rows[rowId]?.stage==='development'&&
  assignment?.priceRole==='pattern_room_worker'&&roles.has(assignment.priceRole));
 const approver=await approvalAuthority(db,actor,roles);
 if(!historicalMaker&&!approver&&!designerHistory)digitalNotFound();
 if(query.supplierSearch!==undefined){
  if(!maker)digitalForbidden();
  return {items:await readSecondaryCraftSupplierOptions(db,query.supplierSearch)};
 }
 const {rows:history}=await db.query<Revision>(`SELECT ${revisionFields}
  WHERE r.quote_id=$1 AND r.row_id=$2 ORDER BY r.revision DESC`,[quote.quote_id,rowId]);
 const readable=history.filter(row=>historicalMaker&&row.author_id===actor.actorId||row.submitted&&designerHistory||canReview(approver,actor.actorId,row));
 const original=target&&inheritedCraftPriceOrigin(quote,rowId)
  ?(await approvedSecondaryCraftRowsForDevelopmentWork(db,quote,false)).inherited.get(rowId):undefined;
 const inherited=original&&(maker||designerHistory||canReview(approver,actor.actorId,original))?original:undefined;
 const versions=[...new Set([...readable.map(row=>row.revision),...(inherited?[inherited.revision]:[])])].sort((left,right)=>right-left);
 if(query.version===undefined){
  const selection=async(row:Revision|undefined)=>row?.supplier_id&&!await currentCraftSupplier(db,row.supplier_id,row.supplier_version)
   ?{requiresCraftSupplier:true as const}:{};
  const work=target&&(maker||designerHistory)?(await activeCraftReworkPricing(db,quote.quote_id)).get(rowId):undefined;
  const requested=target?currentReworkQuotation(target,work,history[0],Boolean(maker),versions):null;
  if(requested)return requested;
  const localVersion=history[0]?.revision??0;
  if(target&&work&&!inCraftRequote(work)){
   const approved=await keptDevelopmentCraftRecord(db,quote,work);
   const effective=approved?readable.find(row=>row.decision_id===approved.decision_id)??inherited:undefined;
   if(effective?.decision_id===work.original_decision_id)
    return {...inheritedCraftDetail(target,effective,localVersion,versions,Boolean(maker),false),keptOriginalPrice:true as const,...await selection(effective)};
  }
  if(target&&inherited&&!current(target,history[0]))return {...inheritedCraftDetail(target,inherited,localVersion,versions,Boolean(maker),false),...await selection(inherited)};
  const detail=target?detailFor(actor,roles,approver,target,history[0]):null;
  if(detail){
   const saved=history[0];
   // A still-current approval may be based on an older exact document even
   // when the editable target has not commercially changed. Display the
   // submitted evidence, not the latest design. Write guards retain target.
   const frozen=target&&current(target,saved)&&saved.submitted?saved:null;
   const poLines=target&&maker?await washingPriceLines(db,quote,target):[];
   return {...detail,versions,...(poLines.length>1?{poLines}:{}),...await selection(detail.supplier?saved:undefined),...(frozen?{target:{...detail.target,scopeId:frozen.scope_id,round:frozen.round_number,
    sourceVersion:frozen.source_version,...frozen.requirement}}:{})};
  }
 }
 const requested=query.version===undefined?readable[0]:readable.find(item=>item.revision===query.version);
 if(!requested){
  if(target&&inherited&&query.version===inherited.revision)return inheritedCraftDetail(target,inherited,inherited.revision,versions,false,true);
  return digitalNotFound();
 }
 return {target:{rowId,scopeId:requested.scope_id,round:requested.round_number,stage:requested.stage,
  sourceVersion:requested.source_version,...requested.requirement},version:requested.revision,
  state:requested.decision??(requested.submitted?'submitted':'draft'),note:requested.reason,draft:requested.payload,
  supplier:requested.supplier_id&&requested.supplier_code&&requested.supplier_name
   ?{supplierId:requested.supplier_id,code:requested.supplier_code,name:requested.supplier_name}:null,
  canEdit:false,canDecide:false,versions,historical:true};
}

type DirectoryQuote=AssembledQuotation&{style_no:string;people:Record<string,string>;customer_code:string|null;formal_po_nos:string[]};

export async function secondaryCraftDirectory(db:Pick<PoolClient,'query'>,actor:TrustedActorContext,roles:ReadonlySet<string>):Promise<SecondaryCraftList>{
 if(!await secondaryCraftReady(db))return {ready:false,items:[]};
 const makerRoles=['pattern_room_worker','embroidery_washing_merchandiser','bonding_worker'].filter(role=>roles.has(role));
 const approver=await approvalAuthority(db,actor,roles);
 if(!makerRoles.length&&!approver)return {ready:true,items:[]};
 const {rows}=await db.query<DirectoryQuote>(`SELECT q.*,coalesce(o.design_style_no,s.design_style_no) style_no,
  coalesce(o.customer_code,s.customer_code) customer_code,
  ARRAY(SELECT coalesce(nullif(btrim(line.formal_style_no),''),nullif(btrim(line.po_number),''))
   FROM digital_production_po_lines line WHERE line.production_order_id=q.production_order_id
    AND (nullif(btrim(line.formal_style_no),'') IS NOT NULL OR nullif(btrim(line.po_number),'') IS NOT NULL)
    AND (nullif(btrim(line.formal_style_no),'') IS NULL OR nullif(btrim(line.po_number),'') IS NULL
      OR normalize_sourcing_style_key(line.formal_style_no)=normalize_sourcing_style_key(line.po_number)) ORDER BY line.position) formal_po_nos,
  (SELECT jsonb_object_agg(u.id,u.display_name) FROM app_users u
   WHERE EXISTS (SELECT 1 FROM digital_secondary_craft_quote_revisions a WHERE a.quote_id=q.quote_id AND a.author_id=u.id)) people
  FROM digital_quotation_documents q
  LEFT JOIN digital_production_orders o USING(production_order_id)
  LEFT JOIN digital_production_sources s ON s.source_id=q.source_id
  WHERE (q.source_id IS NULL OR ${await wholeOrderActiveSql(db,'source','q.source_id')})
  AND NOT EXISTS (SELECT 1 FROM digital_production_resource_lifecycle l
   WHERE l.state<>'active' AND ((l.resource_kind='order' AND l.resource_id=q.production_order_id)
    OR (l.resource_kind='source' AND l.resource_id=q.source_id)))
  AND (EXISTS (SELECT 1 FROM jsonb_array_elements(q.assignments) a
    WHERE a->>'priceRole'=ANY($2::text[])
     AND (q.assembly IS NULL OR q.assembly->'rows'->(a->>'rowId')->>'kind'='craft'))
   OR EXISTS(SELECT 1 FROM digital_production_task_events tryout WHERE tryout.resource_kind='source' AND tryout.resource_id=q.source_id
    AND tryout.event_kind='工艺试做' AND 'pattern_room_worker'=ANY($2::text[]))
   OR ($3::text IS NOT NULL AND EXISTS (SELECT 1 FROM digital_secondary_craft_quote_revisions r
    WHERE r.quote_id=q.quote_id AND r.submitted AND ($3='root' OR r.approver_id=$1::uuid OR EXISTS(
     SELECT 1 FROM owner_bootstrap_consumptions root WHERE root.singleton AND root.user_id=r.approver_id))
     AND NOT EXISTS (SELECT 1 FROM digital_secondary_craft_quote_revisions n
       WHERE n.quote_id=r.quote_id AND n.row_id=r.row_id AND n.revision>r.revision))))
  ORDER BY q.updated_at DESC,q.quote_id`,[actor.actorId,makerRoles,approver]);
 const items:SecondaryCraftList['items']=[];
 const locked=await lockedCostSources(db,isRootActor(actor)?[]:rows.flatMap(row=>row.source_id??[]));
 const action=new Map<SecondaryCraftList['items'][number],string>();
 for(const quote of rows){
  const resource:QuotationResource=quote.production_order_id?{kind:'order',id:quote.production_order_id}:{kind:'source',id:quote.source_id!};
  if(!await acceptanceIncludesNative(db,resource.id))continue;
  try{await acceptanceBusinessContext()?.assertScope(resource);}
  catch(error){if(error instanceof ApplicationError&&error.statusCode===404)continue;throw error;}
  const revisions=await latest(db,quote.quote_id);
  const adopted=Object.keys(quote.price_sources).some(rowId=>inheritedCraftPriceOrigin(quote,rowId))
   ?(await approvedSecondaryCraftRowsForDevelopmentWork(db,quote,false)).inherited:null;
  const reworks=await activeCraftReworkPricing(db,quote.quote_id);
  for(const target of await targets(db,quote,true)){
   const revision=revisions.get(target.rowId);
   const version=revision?.revision??0;
   const inherited=adopted?.get(target.rowId),maker=roles.has(target.role);
   const work=reworks.get(target.rowId),kept=maker?await keptDevelopmentCraftRecord(db,quote,work):null;
   const visible=(maker?currentReworkQuotation(target,work,revision,true,[]):null)??(kept
    ?inheritedCraftDetail(target,kept,version,[],true,false):maker&&inherited&&!current(target,revision)
     ?inheritedCraftDetail(target,inherited,version,[],true,false):detailFor(actor,roles,approver,target,revision));
   if(!visible)continue;
   const item=quote.source_id&&locked.has(quote.source_id)?{...visible,canEdit:false,canDecide:false}:visible;
   const entry={resource,styleNo:quote.style_no,customerCode:quote.customer_code,
    ...(resource.kind==='order'?{formalPoNos:quote.formal_po_nos}:{}),rowId:target.rowId,label:target.label,round:target.round,stage:target.stage,
    sourceVersion:target.sourceVersion,version:item.version,state:item.state,authorName:revision?quote.people?.[revision.author_id]??null:null,
    supplier:item.supplier,note:item.note,canDecide:item.canDecide,
    savedPricing:item.draft?{mode:item.draft.mode,amount:item.draft.unitPrice,unit:item.draft.unit}:null,
    approvalTodoId:item.canDecide&&revision?.approver_id===actor.actorId?revision.revision_id:null,
    submittedAt:item.canDecide&&revision?.approver_id===actor.actorId?new Date(revision.recorded_at).toISOString():null};
   items.push(entry);
   if(item.canDecide)action.set(entry,`${target.stage}:approval`);
   else if(item.canEdit&&['pending','draft','returned'].includes(item.state))action.set(entry,`${target.stage}:${target.role}:quote`);
  }
 }
 const accepted=await acceptedCraftDevelopmentRounds(db,[...new Set(items.flatMap(item=>item.resource.kind==='source'?[item.resource.id]:[]))]);
 for(const item of items)if(item.resource.kind==='source'&&accepted.get(item.resource.id)===item.round)item.customerAccepted=true;
 const projected=await projectDevelopmentRushResources(db,items);
 const groups=new Map(projected.map((item,index)=>[item,action.get(items[index]!)]));
 return {ready:true,items:prioritizeWithinRushGroups(projected,item=>groups.get(item)??null,item=>item.orderRush===true)};
}

export async function saveSecondaryCraft(db:PoolClient,actor:TrustedActorContext,quote:AssembledQuotation,roles:ReadonlySet<string>,rowId:string,
 input:SecondaryCraftQuoteInput,submit:boolean){
 if(!await secondaryCraftReady(db))conflict('联合报价流程尚未就绪');
 const work=(await activeCraftReworkPricing(db,quote.quote_id,true)).get(rowId);
 const target=(await targets(db,quote,true)).find(item=>item.rowId===rowId)??digitalNotFound();
 if(!roles.has(target.role))digitalForbidden();
 if(quote.source_id)await assertCostEditable(db,actor,quote.source_id);
 const row=(await latest(db,quote.quote_id)).get(rowId);
 if(input.expectedVersion!==(row?.revision??0))conflict('工艺报价版本已变，请重新核对');
 if(input.poPrices?.some(line=>(submit||line.unitPrice!=='')&&!quotationPriceValid(line.unitPrice)))conflict('请逐项核对 PO 工艺报价');
 if(input.unitPrice&&!quotationPriceValid(input.unitPrice))conflict('工艺报价单价最多两位小数');
 if(!input.poPrices&&row?.payload.poPrices&&(await washingPriceLines(db,quote,target)).length>1)
  conflict('已有分 PO 单价，请读取后逐项核对');
 await verifyPoRates(db,quote,target,input);
 if(input.attachmentIds.some(id=>!target.attachmentIds.includes(id)))digitalForbidden();
 const approver=submit?(await lockSecondaryCraftApprover(db)??await readSecondaryCraftRoot(db,true)):null;
 if(submit&&!approver)conflict('审批人待配置');
 const supplier=input.supplierId?await lockSecondaryCraftSupplier(db,input.supplierId):null;
 if(input.supplierId&&!supplier)conflict('请选择已启用的印绣花 / 洗水厂');
 const {expectedVersion,...payload}=input;
 const reworkId=inCraftRequote(work)?work.rework_id:null;
 const revisionId=randomUUID(),at=businessNow().toISOString();
 await db.query(`INSERT INTO digital_secondary_craft_quote_revisions(quote_id,row_id,revision,round_number,
  stage,scope_id,source_version,basis,author_id,submitted,approver_id,supplier_id,supplier_version,payload,recorded_at,revision_id,requirement${reworkId?',craft_rework_id':''})
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17${reworkId?',$18':''})`,
 [quote.quote_id,rowId,expectedVersion+1,target.round,target.stage,target.scopeId,target.sourceVersion,target.basis,
  actor.actorId,submit,approver,supplier?.supplierId??null,supplier?.version??null,JSON.stringify(payload),at,revisionId,
  JSON.stringify({label:target.label,instructions:target.instructions,attachmentIds:target.attachmentIds,pricingUnit:target.pricingUnit}),...(reworkId?[reworkId]:[])]);
 if(approver){
  const eventId=randomUUID();
  await db.query(`INSERT INTO digital_production_notification_events(event_id,source_key,todo_id,event_kind,created_at)
   VALUES($1,$2,$3,'secondary_craft_approval',$4)`,[eventId,`secondary-craft-approval:${revisionId}`,revisionId,at]);
  await db.query(`INSERT INTO digital_production_notification_receipts(event_id,recipient_id,source_event_id)
   VALUES($1,$2,$1)`,[eventId,approver]);
 }
 return expectedVersion+1;
}

export async function decideSecondaryCraft(db:PoolClient,actor:TrustedActorContext,quote:AssembledQuotation,roles:ReadonlySet<string>,rowId:string,input:SecondaryCraftDecision){
 if(!await secondaryCraftReady(db))conflict('联合报价流程尚未就绪');
 const approver=await approvalAuthority(db,actor,roles,true);
 if(!approver)digitalForbidden();
 if(quote.source_id)await assertCostEditable(db,actor,quote.source_id);
 const work=(await activeCraftReworkPricing(db,quote.quote_id,true)).get(rowId);
 const target=(await targets(db,quote,true)).find(item=>item.rowId===rowId)??digitalNotFound();
 const row=(await latest(db,quote.quote_id)).get(rowId);
 if(!current(target,row)||row.revision!==input.expectedVersion||row.decision||!canReview(approver,actor.actorId,row))
  return conflict('工艺报价已变或已处理，请重新核对');
 if((inCraftRequote(work)?work.rework_id:null)!==row.craft_rework_id)conflict('该工艺本次重做的报价依据已变，请重新核对');
 if(input.decision==='approved')await verifyPoRates(db,quote,target,row.payload);
 if(work&&input.decision==='approved'&&row.payload.unit!==target.pricingUnit)conflict('本次工艺报价的计价单位与采用范围不一致');
 if(!await new DigitalProductionAccessPolicy(db).lockActiveRole(row.author_id,target.role))conflict('原报价人已失权，请由本岗位重新报价');
 if(input.decision==='approved'&&row.supplier_id&&(await lockSecondaryCraftSupplier(db,row.supplier_id))?.version!==row.supplier_version)
  conflict('工艺厂类型不符、已停用或资料已变，请退回重新选厂并送审');
 const at=businessNow().toISOString(),decisionId=randomUUID();
 await db.query(`INSERT INTO digital_secondary_craft_quote_decisions(decision_id,quote_id,row_id,revision,actor_id,decision,reason,decided_at)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[decisionId,quote.quote_id,rowId,row.revision,actor.actorId,input.decision,input.reason??'',at]);
 if(input.decision==='approved'&&row.payload.unit===target.pricingUnit&&quote.document.rows.some(item=>item.rowId===rowId)){
  const version=quote.version+1;
  const document={...quote.document,rows:quote.document.rows.map(value=>{
   if(value.rowId!==rowId)return value;
   const next={...value,unitPrice:row.payload.unitPrice};
   if(row.payload.poPrices)next.poPrices=row.payload.poPrices;
   else delete next.poPrices;
   return next;
  })};
  const carried=target.originalStepId&&quote.source_id===target.scopeId&&quote.assembly&&target.round!==quote.assembly.roundNumber
   ?{kind:'board' as const,quoteId:quote.quote_id,rowId,scopeId:target.scopeId,round:row.round_number,sourceVersion:row.source_version,stepId:target.originalStepId}:undefined;
  const prices={...quote.price_sources,[rowId]:{actorId:row.author_id,role:target.role,version,recordedAt:at,
   secondaryCraftDecisionId:decisionId,...(carried?{craftPriceOrigin:carried}:{})}};
  await db.query('UPDATE digital_quotation_documents SET version=$2,document=$3,price_sources=$4,updated_by=$5,updated_at=$6 WHERE quote_id=$1',
   [quote.quote_id,version,JSON.stringify(document),JSON.stringify(prices),actor.actorId,at]);
  if(quote.source_id)await assembleQuotation(db,quote.source_id,actor.actorId,version);
 }
 return row.revision;
}

export function approvedSecondaryCraftRows(db:Pick<PoolClient,'query'>,quote:AssembledQuotation,lock:boolean){
 return resolveSecondaryCraftApprovals(db,quote,lock,false);
}
export function approvedSecondaryCraftRowsForDevelopmentWork(db:Pick<PoolClient,'query'>,quote:AssembledQuotation,lock:boolean){
 return resolveSecondaryCraftApprovals(db,quote,lock,false,true);
}
// Confirming a new customer quote is deliberately stricter. Only the already
// frozen sourcing action may ignore a standalone, never-submitted candidate.
export function approvedSecondaryCraftRowsForFrozenSourcing(db:Pick<PoolClient,'query'>,quote:AssembledQuotation,lock:boolean){
 return resolveSecondaryCraftApprovals(db,quote,lock,true);
}
async function resolveSecondaryCraftApprovals(db:Pick<PoolClient,'query'>,quote:AssembledQuotation,lock:boolean,frozenSourcing:boolean,originalBoardWork=false){
 const required=requiredCraftRows(quote);
 const confirmed=new Map<string,SecondaryCraftApprovalRef>();
 const inherited=new Map<string,Revision>();
 if(!required.length)return {required,confirmed,inherited};
 const selected=await targets(db,quote,originalBoardWork),rows=await adoptedDecisions(db,quote);
 const reworks=await activeCraftReworkPricing(db,quote.quote_id,lock);
 const wu=[...rows.values()].some(row=>row.decision==='approved'&&row.decision_authority!=='root_superuser')
  ?await (lock?lockSecondaryCraftApprover(db):readSecondaryCraftApprover(db)):null;
 const root=[...rows.values()].some(row=>row.decision==='approved'&&row.decision_authority==='root_superuser')
  ?await readSecondaryCraftRoot(db,lock):null;
 const access=new DigitalProductionAccessPolicy(db);
 const bulk=selected.find(target=>target.stage==='bulk'&&quote.price_sources[target.rowId]?.craftPriceOrigin?.kind==='instruction');
 const board=selected.some(target=>quote.price_sources[target.rowId]?.craftPriceOrigin?.kind==='board')&&quote.source_id
  ?await developmentDocumentRow(db,quote.source_id):null;
 const adopted=bulk&&quote.source_id?await readInstructionCraftPriceLineage(db,bulk.scopeId,quote.source_id,bulk.round,bulk.sourceVersion):null;
 for(const target of selected.sort((a,b)=>a.rowId.localeCompare(b.rowId))){
  const row=rows.get(target.rowId),origin=inheritedCraftPriceOrigin(quote,target.rowId);
  if(!row||!row.submitted||row.decision!=='approved'||!row.decision_actor||!row.decision_id||row.payload.unit!==target.pricingUnit||
   quote.price_sources[target.rowId]?.secondaryCraftDecisionId!==row.decision_id||required.find(value=>value.rowId===target.rowId)?.unitPrice!==row.payload.unitPrice)continue;
  const work=reworks.get(target.rowId)??(origin?reworks.get(origin.rowId):undefined);
  if(!matchesCraftReworkApproval(work,row))continue;
  if(!isDeepStrictEqual(required.find(value=>value.rowId===target.rowId)?.poPrices,row.payload.poPrices)
   ||!frozenSourcing&&!await matchesWashingPrices(db,quote,target,row.payload))continue;
  // A standalone quote with an open candidate retains its original commercial
  // write gate. An explicit keep/restore on an independent rework is different:
  // the captured original decision is still effective for that one step.
  const localCandidate=row.target_latest_round===target.round&&row.target_latest_scope===target.scopeId&&row.target_latest_stage===target.stage;
  const originalBound=origin?.kind==='board'&&origin.scopeId===target.scopeId&&origin.round===target.round&&origin.quoteId===quote.quote_id&&
    origin.rowId===target.rowId&&origin.stepId===target.originalStepId;
  const unappliedDraft=frozenSourcing&&row.target_latest_submitted===false&&row.target_latest_basis===target.basis;
  if(!work&&localCandidate&&(origin&&!originalBound||row.target_latest_revision!==row.revision&&!unappliedDraft))continue;
  if(origin?.kind==='instruction'){
   const step=quote.assembly?.rows[target.rowId]?.craftRef;
   if(!adopted||!step||target.stage!=='bulk'||row.stage!=='development'||origin.designSourceId!==quote.source_id||
    origin.scopeId!==row.scope_id||origin.rowId!==row.row_id||origin.round!==row.round_number||origin.designRound!==target.round||
    origin.sourceVersion!==row.source_version||origin.designVersion!==adopted.source_version||origin.instructionVersion!==target.sourceVersion||
    !adopted.steps.some(value=>value.libraryId===step.libraryId&&value.libraryVersion===step.libraryVersion))continue;
   const design=await developmentDocumentSnapshot(db,origin.designSourceId,origin.designRound,origin.designVersion,true);
   const ref:NonNullable<AssembledQuotation['assembly']>['rows'][string]={kind:'craft',stage:'development',sourceRef:`craft:special:${step.libraryId}`,basis:'',craftRef:step};
   if(!design)continue;
   const current={sourceId:design.sourceId,round:design.roundNumber,version:design.documentVersion,document:design.document,ref};
   const original={sourceId:origin.scopeId,round:origin.round,version:origin.sourceVersion,ref};
   if(origin.boardStepId){
    if(!await matchedBoardCraftApprovalBasis(db,current,{...original,stepId:origin.boardStepId}))continue;
   }else if(origin.scopeId!==origin.designSourceId||origin.round!==origin.designRound||!await matchedCraftApprovalRequirements(db,current,original))continue;
  }else if(origin?.kind==='board'){
   const ref=quote.assembly?.rows[target.rowId];
   if(!ref||target.stage!=='development'||row.stage!=='development'||row.scope_id!==origin.scopeId||
    row.row_id!==origin.rowId||row.round_number!==origin.round||row.source_version!==origin.sourceVersion||
    board?.status!=='published'||board.round_number!==quote.assembly?.roundNumber||board.version!==quote.assembly?.sourceVersion||
    !await matchedBoardCraftApprovalBasis(db,{sourceId:target.scopeId,round:board.round_number,version:board.version,document:board.document,ref},
     {sourceId:origin.scopeId,round:origin.round,version:origin.sourceVersion,ref,stepId:origin.stepId}))continue;
  }else if(!current(target,row))continue;
  const approver=row.decision_authority==='root_superuser'?root:wu;
  if(row.decision_actor!==approver||(approver===wu&&row.approver_id!==wu&&!row.root_recipient))continue;
  const author=row.author_id;
  if(!author||!await (lock?access.lockActiveRole(author,target.role):access.activeRole(author,target.role)))continue;
  if(!await validApprovedCraftSupplier(db,row,lock))continue;
  confirmed.set(target.rowId,{rowId:target.rowId,revision:row.revision,decisionId:row.decision_id,actorId:row.decision_actor});
  if(origin)inherited.set(target.rowId,row);
 }
 return {required,confirmed,inherited};
}
