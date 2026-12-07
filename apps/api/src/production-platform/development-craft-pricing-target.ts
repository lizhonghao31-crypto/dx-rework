import type {PoolClient} from 'pg';
import type {DevelopmentDocument} from '@dx-rework/contracts/digital-development';
import type {QuotationAssembly} from '@dx-rework/contracts/digital-quotation';
import type {AssembledQuotation} from './quotation-assembly.js';
import {boardOnlyContinuity,originalCraftQuotationRef,originalDevelopmentCraftStep,type OriginalCraftStep} from './development-board-craft-continuity.js';
import {developmentDocumentSnapshot} from './development-document-snapshot.js';
import {developmentDocumentRow} from './development-round-repository.js';
import {secondaryCraftDevelopmentBasis,sameDevelopmentCraftRequirements} from './secondary-craft-development-basis.js';
import type {CraftReworkPricing} from './secondary-craft-rework-basis.js';

type DB=Pick<PoolClient,'query'>;
type Ref=QuotationAssembly['rows'][string];
type Basis=NonNullable<ReturnType<typeof secondaryCraftDevelopmentBasis>>;

export function originalDevelopmentQuoteRow(quote:AssembledQuotation,sourceId:string,step:OriginalCraftStep){
 if(quote.source_id!==sourceId||!quote.assembly)return null;
 const original=originalCraftQuotationRef(step);
 const matches=Object.entries(quote.assembly.rows).filter(([,ref])=>ref.kind==='craft'&&ref.stage==='development'&&
  ref.sourceRef===original.sourceRef&&ref.craftRef?.libraryId===original.craftRef?.libraryId&&
  ref.craftRef?.libraryVersion===original.craftRef?.libraryVersion&&
  (!ref.craftRef?.stepId||ref.craftRef.stepId===step.step_id));
 return matches.length===1?matches[0]![0]:null;
}

/** Records are located by the original native task or exact rework, not by
 * reverse-resolving a quote's displayed board round. The quote row is only
 * accepted for this already identified operation. */
export async function developmentCraftPricingTarget(db:DB,quote:AssembledQuotation,sourceId:string,step:OriginalCraftStep,work?:CraftReworkPricing,
 current?:Awaited<ReturnType<typeof developmentDocumentRow>>){
 const rowId=originalDevelopmentQuoteRow(quote,sourceId,step);
 if(!rowId||work&&(work.source_id!==sourceId||work.step_id!==step.step_id||work.quote_row_id!==rowId||work.document_round!==step.round_number))return null;
 const assignment=quote.assignments.find(row=>row.rowId===rowId);
 if(!assignment||assignment.priceRole!=='pattern_room_worker')return null;
 const after=current===undefined?await developmentDocumentRow(db,sourceId):current;
 if(after?.status!=='published')return null;
 const currentRound=after.round_number??1;
 if(currentRound!==step.round_number&&!await boardOnlyContinuity(db,sourceId,step.round_number,currentRound))return null;
 const frozen=work?await developmentDocumentSnapshot(db,sourceId,work.document_round,work.document_version,true):null;
 const prior=work?null:currentRound===step.round_number?after:await developmentDocumentRow(db,sourceId,step.round_number);
 if(work?!frozen:prior?.status!=='published')return null;
 const document=frozen?.document??prior!.document,version=frozen?.documentVersion??prior!.version,round=step.round_number;
 const ref=originalCraftQuotationRef(step);
 const basis=secondaryCraftDevelopmentBasis({sourceId,document,round,version},ref);
 const effective=secondaryCraftDevelopmentBasis({sourceId,document:after.document,round:currentRound,version:after.version},ref);
 if(!basis||!sameDevelopmentCraftRequirements(basis,effective))return null;
 return {rowId,ref,basis,stepId:step.step_id,sourceId,authorId:assignment.priceAssigneeId,role:assignment.priceRole};
}
export type DevelopmentCraftPricingTarget=NonNullable<Awaited<ReturnType<typeof developmentCraftPricingTarget>>>;

export async function activeDevelopmentCraftPricingTarget(db:DB,quote:AssembledQuotation,work:CraftReworkPricing,current?:Awaited<ReturnType<typeof developmentDocumentRow>>){
 if(!work.task_id||work.source_id!==quote.source_id)return null;
 const step=await originalDevelopmentCraftStep(db,work.source_id,work.task_id,work.step_id);
 return step?developmentCraftPricingTarget(db,quote,work.source_id,step,work,current):null;
}

/** Historical revisions made before native positioning could legitimately
 * have serialized a null stepId. The task and original row prove identity;
 * accept only the two fingerprints that can represent this same exact basis. */
export function matchesDevelopmentCraftRevision(target:DevelopmentCraftPricingTarget,document:DevelopmentDocument,round:number,version:number,fingerprint:string){
 const ref:Ref=target.ref;
 const basis=secondaryCraftDevelopmentBasis({sourceId:target.sourceId,document,round,version},ref);
 if(!sameDevelopmentCraftRequirements(target.basis,basis))return false;
 if(basis?.fingerprint===fingerprint)return true;
 return Boolean(ref.craftRef&&secondaryCraftDevelopmentBasis({sourceId:target.sourceId,document,round,version},
  {...ref,craftRef:{...ref.craftRef,stepId:null}})?.fingerprint===fingerprint);
}
