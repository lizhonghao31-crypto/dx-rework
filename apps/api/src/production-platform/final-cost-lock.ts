import {developmentDocumentSnapshot} from './development-document-snapshot.js';
import type {AssembledQuotation} from './quotation-assembly.js';
import {materialLineScope,productionLines,productionScope} from './production-change-scope.js';
import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';
import type {DevelopmentDocument} from '@dx-rework/contracts/digital-development';
import type {CostSnapshot} from '@dx-rework/contracts/digital-quotation';
import {isRootActor} from '../access/business-authority.js';
import {ApplicationError} from '../platform/errors.js';
import type {TrustedActorContext} from '../tools/repositories.js';

type DB=Pick<PoolClient,'query'>;
export const lockedCostMessage='本单成本核价已终审通过，不能修改已审核的物料、工艺、单件用量或报价。';
export function rejectLockedCost():never{
 throw new ApplicationError('COST_SHEET_LOCKED',lockedCostMessage,409);
}

// A finance signature alone is not final. An older terminal decision remains
// binding even if an old workflow advanced the live quote or started a draft.
// All writers call this under the same lifecycle lock as the final decision.
export async function reviewSchema(db:DB){
 return Boolean((await db.query("SELECT to_regclass('digital_cost_reviews') AS ready")).rows[0].ready);
}
export async function lockedCostSources(db:DB,ids:string[],field:'quote_id'|'source_id'='source_id'){
 if(!ids.length||!await reviewSchema(db))return new Set<string>();
 const {rows}=await db.query<{id:string}>(`SELECT DISTINCT r.${field} AS id
  FROM digital_cost_reviews r JOIN digital_cost_decisions d USING(review_id)
  WHERE r.${field}=ANY($1::uuid[]) AND d.returned_row IS NULL`,[ids]);
 return new Set(rows.map(r=>r.id));
}
export async function costLocked(db:DB,actor:TrustedActorContext,sourceId:string|null){
 return !!sourceId&&!isRootActor(actor)&&(await lockedCostSources(db,[sourceId])).has(sourceId);
}
export async function assertCostEditable(db:DB,actor:TrustedActorContext,sourceId:string){
 if(await costLocked(db,actor,sourceId))rejectLockedCost();
}

// Only a per-piece approval can be carried into the original submission
// for the first formal PO range. Reconstruct that range from the retained
// material colours and the actual order, never from a submitted quantity.
export async function onlyFormalScope(db:DB,q:AssembledQuotation){
 const sheet=q.assembly?.costSheet;
 if(!q.source_id||!q.production_order_id||!sheet?.pieces||!await reviewSchema(db))return false;
 const record=(await db.query<{snapshot:CostSnapshot;confirmation_version:number}>(`
  SELECT r.snapshot,r.confirmation_version
  FROM digital_cost_reviews r JOIN digital_cost_decisions d USING(review_id)
  JOIN digital_production_orders o USING(source_id)
  WHERE r.source_id=$1 AND r.quote_id=$2 AND o.production_order_id=$3 AND d.returned_row IS NULL
  ORDER BY r.revision DESC LIMIT 1`,
  [q.source_id,q.quote_id,q.production_order_id])).rows[0];
 if(!record||record.confirmation_version!==q.confirmed_version)return false;
 const approved=record.snapshot;
 if(approved.orderId!==null||approved.pieces!==null||approved.sourceId!==q.source_id||
    q.assembly?.sourceVersion!==sheet.expectedDocumentVersion||q.assembly.roundNumber!==sheet.roundNumber||
    !isDeepStrictEqual({...approved.sheet,pieces:sheet.pieces,roundNumber:sheet.roundNumber,
     expectedDocumentVersion:sheet.expectedDocumentVersion},sheet))return false;
 const publication=await developmentDocumentSnapshot(db,q.source_id,approved.sheet.roundNumber,approved.sheet.expectedDocumentVersion,true);
 if(!publication)return false;
 // An unchanged reissue can move the technical publication without replacing
 // the financial decision. Require both published versions and the same basis.
 if(sheet.roundNumber!==approved.sheet.roundNumber||sheet.expectedDocumentVersion!==approved.sheet.expectedDocumentVersion){
  if(sheet.roundNumber<approved.sheet.roundNumber||sheet.expectedDocumentVersion<=approved.sheet.expectedDocumentVersion)return false;
  const current=await developmentDocumentSnapshot(db,q.source_id,sheet.roundNumber,sheet.expectedDocumentVersion,true);
  if(!current||!sameCostInputs(publication.document,current.document))return false;
 }
 const lines=await productionLines(db,q.production_order_id);
 if(lines.reduce((n,l)=>n+l.quantity,0)!==sheet.pieces)return false;
 const expected=approved.rows.map(row=>{
  const material=publication.document.materials.find(m=>m.materialId===row.rowId);
  if(!material)return row;
  return {...row,...productionScope(lines,materialLineScope(lines,undefined,material.garmentColor))};
 });
 const projected=!isDeepStrictEqual(expected,approved.rows);
 return q.version===approved.version+(projected?1:0)&&isDeepStrictEqual(expected,q.document.rows);
}

export function sameCostInputs(before:DevelopmentDocument,next:DevelopmentDocument){
 const basis=(doc:DevelopmentDocument)=>({
  // Physical arrival, sample files and purchase quantities remain operational.
  materials:doc.materials.map(m=>({
   id:m.materialId,name:m.name,category:m.category,supplier:m.supplier,supplierReference:m.supplierReference,
   catalog:m.auxiliaryCatalog,kind:m.auxiliaryKind,specification:m.specification,fabric:m.fabricType,
   color:m.color,garmentColor:m.garmentColor,part:m.part,composition:m.composition,width:m.width,weight:m.weight,
   unit:m.quantityUnit,unitBasis:m.unitBasis,price:m.unitPrice,pricingUnit:m.pricingUnit,
   consumption:m.consumption,usage:m.designerUsage,purpose:m.samplePurpose,expense:m.expense
  })),
  craft:doc.craft,steps:doc.craftSteps,washing:doc.washing,requirements:doc.craftRequirements??[],
  bonding:!!doc.bondingPrice,mode:doc.quotationMode,usage:doc.materialUsageSource
 });
 return isDeepStrictEqual(basis(before),basis(next));
}
export async function checkCostInputs(db:DB,actor:TrustedActorContext,sourceId:string,before:DevelopmentDocument,next:DevelopmentDocument){
 if(!sameCostInputs(before,next))await assertCostEditable(db,actor,sourceId);
}

// Only the already visible material ID, usage unit and quantity may be used by
// the paper editor. Never send the approved prices or customer data to it.
export async function lockedFabricUsages(db:DB,actor:TrustedActorContext,sourceId:string){
 if(isRootActor(actor)||!await reviewSchema(db))return;
 const result=(await db.query<{rows:CostSnapshot['rows']}>(`SELECT r.snapshot->'rows' AS rows
  FROM digital_cost_reviews r JOIN digital_cost_decisions d USING(review_id)
  WHERE r.source_id=$1 AND d.returned_row IS NULL ORDER BY r.revision DESC LIMIT 1`,[sourceId])).rows[0];
 return result?.rows.filter(r=>r.section==='主料').map(r=>({materialId:r.rowId,unit:r.unitBasis?.usage??r.unit,consumption:r.consumption}));
}

type Usage={materialId:string;unit:string;consumption:string};
export function sameFabricUsages(locked:Usage[],submitted:Usage[]){
 // The published sheet may contain a decimal formatted with fewer trailing zeros.
 const decimal=(value:string)=>value.includes('.')?value.replace(/0+$/,'').replace(/[.]$/,''):value;
 return submitted.length===locked.length&&locked.every(row=>submitted.some(s=>
  s.materialId===row.materialId&&s.unit===row.unit&&decimal(s.consumption)===decimal(row.consumption)));
}
