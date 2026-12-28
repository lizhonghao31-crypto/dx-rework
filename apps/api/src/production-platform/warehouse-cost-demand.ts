import {isDeepStrictEqual} from 'node:util';
import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import type {PreparationMaterialFact} from '@dx-rework/contracts/production-readiness';
import {developmentReadTables} from './development-amendment-repository.js';
import {convertedPreorderJoinSql,currentDevelopmentMaterialsSql} from './development-current-materials.js';
import {operationalReviewOrder} from './cost-review-basis.js';
import {sameCustomerOffer,type PriceDraft} from './quotation-offer.js';
import {matchesReview,matchesReviewedSource,reviewedMaterial,reviewedLines} from './purchase-plan.js';
import {preparationHash,preparationInvestmentScope,type PreparationDB} from './preparation-material-repository.js';
import {readWarehouseInstructionDemands,sourcedInstructionMaterialId,type ActiveWarehouseInstructionDemand} from './warehouse-instruction-demand.js';

type Basis=Parameters<typeof matchesReviewedSource>[1]&{
 order_id:string;quote_order:string|null;source_id:string;round:number;customer:string;source_version:number;materials:DevelopmentMaterial[];
 lines:Parameters<typeof matchesReview>[2];pricing:PriceDraft|null;
};
type Demand=ActiveWarehouseInstructionDemand['demand'];
type Use='receipt'|'issue';

// A warehouse read cannot create a reservation. The approved sheet supplies
// quantities, while only the issued workbook can authorize a factory row.
export function reviewedDemandRows(order:string,review:Basis['snapshot'],materials:DevelopmentMaterial[],
 lines:Basis['lines'],published?:ActiveWarehouseInstructionDemand):Demand['rows']{
 const original=preparationInvestmentScope(materials);
 return original.rows.flatMap(tuple=>{
  const [id]=tuple,matching=materials.filter(m=>m.materialId===id);
  if(matching.length!==1)return [];
  const m=matching[0]!,row=reviewedMaterial(review,m);
  if(!row||Number(row.consumption)<=0)return [];
  const selected=reviewedLines(review,order,row,lines,m,row.productionScope?.lines.map(l=>l.lineId));
  if(!selected)return [];
  const instructionMaterialId=sourcedInstructionMaterialId(order,review.sourceId,id);
  const supplierId=m.supplierReference!.supplierId;
  const lineIds=selected.map(l=>l.lineId);
  const frozen=published?.demand.rows.filter(r=>r.instructionMaterialId===instructionMaterialId&&r.sourceMaterialId===id);
  const binding=frozen?.length===1?frozen[0]:undefined;
  if(published&&(!binding||binding.supplierId!==supplierId||
    !isDeepStrictEqual([...(binding.lineIds??published.demand.lines.map(l=>l.lineId))].sort(),[...lineIds].sort())))return [];
  const unitBasis=row.unitBasis??m.unitBasis;
  if(unitBasis&&unitBasis.purchase!==row.unit||row.unitBasis&&!isDeepStrictEqual(row.unitBasis,m.unitBasis))return [];
  return [{instructionMaterialId,sourceMaterialId:id,supplierId,fingerprint:preparationHash(tuple),
    ...(lineIds.length!==lines.length?{lineIds}:{}),unit:unitBasis?.usage??row.unit,unitBasis,perPiece:row.consumption}];
 });
}

// Original evidence for pre-purchased fabric may predate technical details.
// Only the already verified correspondence of this exact source can carry it.
export function withPreorderReferences(active:ActiveWarehouseInstructionDemand|undefined,facts:readonly PreparationMaterialFact[]){
 if(!active?.reviewed)return active;
 const prior=facts.find(f=>f.kind==='design_handover'&&f.scopeRef==='whole'&&f.resource.kind==='source'&&
  f.resource.id===active.demand.sourceId&&f.valid)?.preorderApplicability;
 if(!prior?.full||prior.sourceVersion!==active.reviewed.sourceVersion||prior.roundNumber!==active.reviewed.round)return active;
 return {...active,demand:{...active.demand,rows:active.demand.rows.map(row=>({...row,
  fingerprint:prior.originalFingerprints[row.sourceMaterialId]??row.fingerprint}))}};
}

// Only authorized orders are passed in. Batch the original decision, current
// effective materials and PO quantities for the whole list in one snapshot.
export async function warehouseDemands(db:PreparationDB,orders:readonly string[],use:Use){
 const result=await readWarehouseInstructionDemands(db,orders);
 if(!orders.length||!(await db.query("SELECT to_regclass('digital_cost_reviews') AS ready")).rows[0]?.ready)return result;
 const tables=await developmentReadTables(db);
 const conversion=await convertedPreorderJoinSql(db,'o.source_id','p_conversion');
 const {rows}=await db.query<Basis>(`SELECT o.production_order_id AS order_id,o.source_id,o.customer_code AS customer,
  doc.version AS source_version,doc.round_number AS round,
  ${currentDevelopmentMaterialsSql('doc.document','p_conversion.document')} AS materials,
  c.*, (SELECT jsonb_agg(jsonb_build_object('lineId',l.line_id,'quantity',
   (SELECT sum(s.quantity)::int FROM digital_production_po_sizes s WHERE s.line_id=l.line_id),'color',l.color) ORDER BY l.position)
   FROM digital_production_po_lines l WHERE l.production_order_id=o.production_order_id) AS lines
  FROM digital_production_orders o JOIN LATERAL (
   SELECT r.snapshot,r.revision,r.confirmation_version,q.production_order_id AS quote_order,d.decided_at,d.returned_row,q.version,q.confirmed_version,
    q.document->'rows' AS current_rows,jsonb_build_object('assembly',q.assembly) AS quote,draft.pricing
   FROM digital_cost_reviews r JOIN digital_quotation_documents q USING(quote_id)
   LEFT JOIN digital_cost_decisions d USING(review_id)
   LEFT JOIN digital_quotation_pricing_drafts draft ON draft.quote_id=q.quote_id AND draft.actor_id=r.submitted_by
    AND draft.quote_version>q.confirmed_version
   WHERE r.source_id=o.source_id ${operationalReviewOrder}
  ) c ON true LEFT JOIN ${tables.current} doc ON doc.source_id=o.source_id
  ${conversion} WHERE o.production_order_id=ANY($1::uuid[])`,[orders]);
 for(const review of rows){
  const {order_id:id,source_id:sourceId,snapshot,lines,materials}=review;
  const issued=result.get(id);
  if(use==='issue'&&!issued)continue;
  const previous=use==='issue'?issued:undefined;
  // Never silently fall through to an unbounded manual issue if the review
  // was returned, superseded, or no longer matches the PO or customer.
  if(previous)result.set(id,{...previous,demand:{...previous.demand,rows:[]}});
  else result.delete(id);
  if(!lines?.length||!materials||review.quote_order!==id||snapshot.sourceId!==sourceId||snapshot.customer!==review.customer||
   !matchesReview({...review,draft:!sameCustomerOffer(review.pricing,snapshot.net,{basis:snapshot.taxBasis,rate:snapshot.rate},snapshot.gross)},id,lines)||
   !await matchesReviewedSource(db,review,review.source_version))continue;
  const demandLines=lines.map(l=>({lineId:l.lineId,pieces:l.quantity}));
  if(previous&&!isDeepStrictEqual(previous.demand.lines,demandLines))continue;
  const bindings=reviewedDemandRows(id,snapshot,materials,lines,previous);
  result.set(id,{version:previous?.version??review.revision,reviewed:{receipt:use==='receipt',round:review.round,sourceVersion:review.source_version},
   demand:{sourceId,lines:demandLines,tracked:previous?.demand.tracked??bindings.map(r=>r.instructionMaterialId),rows:bindings}});
 }
 return result;
}
