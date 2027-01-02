import {sameCostInputs} from './final-cost-lock.js';
import {developmentDocumentSnapshot} from './development-document-snapshot.js';
import {operationalReviewOrder} from './cost-review-basis.js';
import {firstStage} from './cost-review-stage.js';
import {stockProduct,stockLots,stockSchema,stockUsage} from './accessory-stock.js';
import {stockCoverage,attachStock,stockNeed,originalReceiptBalance} from './accessory-stock-plan.js';
import {createHash} from 'node:crypto';
import {costPriceBasis} from './cost-snapshot.js';
import type {AssembledQuotation} from './quotation-assembly.js';
import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';
import {materialRequirement,purchaseQuantity} from '@dx-rework/contracts/auxiliary-catalog';
import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import {quotationAmount,quotationExact,type CostSnapshot} from '@dx-rework/contracts/digital-quotation';
import type {AdvanceRequest,PreparationMaterialFact,PurchaseItem,PurchaseLine,PurchasePlan,WarehouseReceiptWorkItem} from '@dx-rework/contracts/production-readiness';
import {currentDevelopmentMaterialRow} from './development-current-materials.js';
import {ApplicationError} from '../platform/errors.js';
import type {preparationContext} from './preparation-material-repository.js';

export type PurchaseDB=Pick<PoolClient,'query'>;
export type PurchaseContext=Awaited<ReturnType<typeof preparationContext>>;
type Actual=PreparationMaterialFact['quantities'][number];
const hash=(fields:unknown)=>createHash('sha256').update(JSON.stringify(fields)).digest('hex');
const one=quotationExact('1'),cent=quotationExact('0.01');
const qty=(q:bigint)=>quotationAmount(q);
// Convert once at the purchasing boundary. Keep the audited cost at its
// original precision. Both auto-fill and completion use writable quantities.
const positive=(q:bigint)=>q>0n?q:0n;
const sum=(rows:string[])=>rows.reduce((a,b)=>a+quotationExact(b),0n);
export const moneyTotal=(amounts:string[])=>qty(sum(amounts));
export function purchaseAmount(quantity:string,price:string){
 const scaled=quotationExact(quantity)*quotationExact(price);
 return qty(((scaled+one*cent/2n)/(one*cent))*cent);
}
export function purchaseError(message:string):never{
 throw new ApplicationError('PREPARATION_CONFLICT',message,409);
}
export const purchaseSchema=async(db:PurchaseDB)=>Boolean((await db.query("SELECT to_regclass('digital_advance_requests') AS r")).rows[0].r);
export type RequestRecord=AdvanceRequest&{orderId:string|null;merchant:string;handoverId:string;handoverVersion:number};
export const advanceSelect=(active='TRUE')=>`SELECT ${active} AS active,r.request_id,r.source_id,r.submitted_at,r.submitted_by,r.revision,r.snapshot,
 d.decided_at,d.return_reason FROM digital_advance_requests r LEFT JOIN digital_advance_decisions d USING(request_id)`;
export function requestRecord(row:{request_id:string;source_id:string;submitted_at:Date;submitted_by:string;revision:number;
 snapshot:RequestRecord;decided_at:Date|null;return_reason:string|null}):RequestRecord{
 return {...row.snapshot,id:row.request_id,sourceId:row.source_id,merchant:row.snapshot.merchant??row.submitted_by,revision:row.revision,
  submittedAt:row.submitted_at.toISOString(),status:!row.decided_at?'pending':row.return_reason?'returned':'approved',returnReason:row.return_reason};
}
export function purchaseItem(m:DevelopmentMaterial,valid:boolean):PurchaseItem{
 const supplierId=m.supplierReference?.supplierId??'',unit=m.quantityUnit??'',price=m.unitPrice??'';
 const identity=hash([m.materialId,m.name,m.category,m.color,m.specification,m.width,m.weight,m.composition,m.garmentColor,
  supplierId,m.supplierReference?.version,unit,m.unitBasis?.purchase,m.unitBasis?.stock,m.unitBasis?.usage,
  m.unitBasis?.stockPerPurchase,m.unitBasis?.usagePerStock,/^\d+(?:\.\d{1,2})?$/.test(price)?qty(quotationExact(price)):price]);
 const issue=!supplierId||!valid?'请在原资料核对有效供应商':!unit||m.pricingUnit!==unit?'请核对采购单位':
  !/^\d{1,10}(?:\.\d{1,2})?$/.test(price)||quotationExact(price)<=0n?'请在原资料补齐有效未税单价':null;
 return {materialId:m.materialId,name:m.name,specification:m.specification,color:m.color,
  supplier:m.supplier,supplierId,identity,unit,price,...(issue?{issue}:{})};
}

type Line={lineId:string;quantity:number;color:string};
// An advance has no per-PO quotas. An unrestricted purchase stays shared,
// but a restricted material must be recorded against an applicable PO.
export function advanceScope(material:Pick<NonNullable<PreparationMaterialFact['handoverMaterials']>[number],'productionLineIds'|'garmentColor'>,
 lines:Line[],bought:Actual[]):Pick<PurchaseLine,'advanceLineIds'|'issue'>{
 const ids=material.productionLineIds;
 const eligible=lines.filter(l=>ids?ids.includes(l.lineId):!material.garmentColor||l.color===material.garmentColor).map(l=>l.lineId);
 const restricted=eligible.length<lines.length||(!ids&&!!material.garmentColor&&eligible.length===1);
 if((ids&&ids.length!==eligible.length)||(lines.length&&!eligible.length)||
    bought.some(b=>b.lineId!==null&&!eligible.includes(b.lineId)))return {issue:'请核对交接物料适用的 PO'};
 if(bought.some(b=>b.lineId===null))return ids&&restricted?{issue:'请核对原共享投料范围'}:{};
 return restricted||bought.length?{advanceLineIds:eligible}:{};
}
type ReviewRow=CostSnapshot['rows'][number];
// The gross amount already received belongs to the order, including fabric
// since dispatched. Only the unreceived part of a real purchase is in transit.
function fabricCoverage(actual:Actual[],receipts:PurchaseLine['fabricReceipts'],lineId:string|null){
 const purchased=sum(actual.filter(x=>x.lineId===lineId).map(x=>String(x.quantity)));
 if(purchased===0n)return 0n;
 const received=quotationExact(receipts?.find(r=>r.lineId===lineId)?.quantity??'0');
 return received+positive(purchased-received);
}
// Shared purchases consume the aggregate once. A PO-specific purchase cannot
// fill a different PO, even if the material names and prices match.
export function materialDemand(row:Pick<ReviewRow,'unitBasis'|'unit'|'consumption'|'unitPrice'>,lines:Line[],actual:Actual[],fabricReceipts?:PurchaseLine['fabricReceipts']){
 const units=row.unitBasis??{purchase:row.unit,stock:row.unit,usage:row.unit};
 const amount=(pieces:number)=>materialRequirement(units,row.consumption,String(pieces),row.unitPrice);
 const need=amount(lines.reduce((n,l)=>n+l.quantity,0));
 const invested=sum(actual.map(x=>String(x.quantity)));
 const shared=actual.every(x=>x.lineId===null);
 const requested=quotationExact(purchaseQuantity(need.purchase));
 const coverage=shared?fabricCoverage(actual,fabricReceipts,null):0n;
 let available=coverage;
 let outstanding=0n;
 const detail=lines.map(line=>{
  const quantity=purchaseQuantity(amount(line.quantity).purchase);
  const used=shared?available:fabricCoverage(actual,fabricReceipts,line.lineId);
  const remaining=shared&&coverage>=requested?0n:positive(quotationExact(quantity)-used);
  if(shared)available=positive(available-quotationExact(quantity));
  outstanding+=remaining;
  return {lineId:line.lineId,quantity,remaining:qty(remaining)};
 });
 return {...(actual.length?{purchaseScope:shared?'shared' as const:'po' as const}:{}),lines:detail,invested:qty(invested),requested:qty(requested),amount:need.cost,
  ...(fabricReceipts?.length?{fabricReceipts}:{}),remaining:qty(shared?positive(requested-coverage):outstanding)};
}
type Approved={review_id:string;revision:number;snapshot:CostSnapshot;version:number;confirmed_version:number;confirmation_version:number;
 decided_at:Date|null;returned_row:string|null;draft:boolean;current_rows:ReviewRow[]};
export async function latestCostReview(db:PurchaseDB,sourceId:string){
 const review=(await db.query<Omit<Approved,'draft'>&{quote:AssembledQuotation;submitted_by:string;waiting_owner:boolean}>(`SELECT r.review_id,r.revision,r.snapshot,r.confirmation_version,
  (f.approved_at IS NOT NULL AND d.decided_at IS NULL) AS waiting_owner,
  q.version,q.confirmed_version,q.document->'rows' AS current_rows,d.decided_at,d.returned_row,r.submitted_by,to_jsonb(q) AS quote
  FROM digital_cost_reviews r JOIN digital_quotation_documents q USING(quote_id)
  LEFT JOIN digital_cost_decisions d USING(review_id) LEFT JOIN ${await firstStage(db)} f USING(review_id)
  WHERE r.source_id=$1 ${operationalReviewOrder}`,[sourceId])).rows[0];
 if(!review)return;
 const basis=await costPriceBasis(db,review.quote,sourceId,review.submitted_by);
 return {...review,draft:basis.state!=='confirmed'};
}
// A new board with identical material and process inputs does not invalidate
// the approved costing. Compare actual publication snapshots, never a draft.
export async function matchesReviewedSource(db:PurchaseDB,review:NonNullable<Awaited<ReturnType<typeof latestCostReview>>>,version:number){
 const {sheet,sourceId}=review.snapshot;
 if(sheet.expectedDocumentVersion===version)return true;
 const current=review.quote.assembly;
 if(!current||current.sourceVersion!==version||review.version!==review.snapshot.version)return false;
 const before=await developmentDocumentSnapshot(db,sourceId,sheet.roundNumber,sheet.expectedDocumentVersion,true);
 const next=await developmentDocumentSnapshot(db,sourceId,current.roundNumber,version,true);
 return !!before&&!!next&&sameCostInputs(before.document,next.document);
}
export function matchesReview(review:Approved,orderId:string,lines:Line[]){
 const s=review.snapshot;
 if(review.draft||!review.decided_at||review.returned_row||review.confirmed_version!==review.confirmation_version)return false;
 if(s.orderId)return s.orderId===orderId&&review.version===s.version&&s.lines.length===lines.length&&
  s.lines.every(l=>lines.some(p=>p.lineId===l.lineId&&
   (p.quantity===l.quantity||(!s.rows.some(row=>row.poPrices||row.productionScope)&&isDeepStrictEqual(s.rows,review.current_rows)))));
 // The customer can place the order after finance approved a per-piece sheet.
 // Binding an order does not rewrite the approved sheet.
 return s.pieces===null&&review.version===s.version&&isDeepStrictEqual(s.rows,review.current_rows);
}
// Use the same approved item and exact PO identifiers in procurement and
// warehouse views. Supplier-directory availability affects new purchases only.
export function reviewedMaterial(sheet:CostSnapshot,m:DevelopmentMaterial,info=purchaseItem(m,true)){
 const rows=sheet.rows.filter(x=>x.rowId===m.materialId),r=rows.length===1?rows[0]:undefined;
 if(info.issue||!r||!r.consumption||!r.unitPrice||r.unit!==info.unit||r.name!==info.name||r.supplier!==info.supplier||
    r.specification!==info.specification||!info.price||quotationExact(r.unitPrice)!==quotationExact(info.price)||
    sheet.sheet.materials[m.materialId]?.color!==m.color)return;
 return r;
}
export function reviewedLines(sheet:CostSnapshot,orderId:string,r:ReviewRow,lines:Line[],m:DevelopmentMaterial,explicit?:string[]){
 const selected=lines.filter(l=>!r.productionScope||r.productionScope.lines.some(x=>x.lineId===l.lineId));
 const approvedWhole=sheet.orderId===orderId&&!r.productionScope;
 if(!selected.length||!approvedWhole&&!explicit&&m.garmentColor&&selected.some(l=>l.color!==m.garmentColor)||
    r.productionScope&&selected.length!==r.productionScope.lines.length||
    explicit&&(!r.productionScope||!isDeepStrictEqual([...explicit].sort(),selected.map(l=>l.lineId).sort())))return;
 return selected;
}
export async function purchasePlan(db:PurchaseDB,context:PurchaseContext,facts:PreparationMaterialFact[],lock=false,receipts:readonly WarehouseReceiptWorkItem[]=[]):Promise<PurchasePlan|undefined>{
 const handover=facts.find(f=>f.kind==='design_handover'&&f.scopeRef==='whole'),scope=handover?.investmentScopeBasis;
 const {sourceId,orderId}=context;
 if(!sourceId||!scope?.purchasePlan||!handover||!await purchaseSchema(db))return;
 const source=await currentDevelopmentMaterialRow(db,sourceId);
 if(!source)return;
 const purchases=facts.find(f=>f.kind==='material_investment'&&f.scopeRef==='whole');
 const original=purchases?.investmentScopeBasis;
 const originalRows=original&&(original.handoverVersion!==handover.version||original.handoverRecordId!==handover.recordId)?
  (await db.query(`SELECT body->'handoverMaterials' AS materials FROM digital_preparation_material_versions
   WHERE record_id=$1 AND version=$2 AND kind='design_handover'`,[original.handoverRecordId,original.handoverVersion])).rows[0]?.materials as PreparationMaterialFact['handoverMaterials']:handover.handoverMaterials;
 const requests=(await db.query(advanceSelect()+' WHERE r.source_id=$1 ORDER BY r.revision DESC',[sourceId])).rows.map(requestRecord);
 const review=orderId?await latestCostReview(db,sourceId):undefined;
 const lines:Line[]=context.lines.map(l=>({lineId:l.line_id,quantity:l.order_quantity,color:l.color}));
 const formal=!!orderId&&!!review&&await matchesReviewedSource(db,review,source.version)&&
  matchesReview(review,orderId,lines);
 const materials=(source.document.materials as DevelopmentMaterial[]).filter(m=>scope.materialIds.includes(m.materialId));
 const ids=materials.map(m=>m.supplierReference?.supplierId).filter(Boolean);
 if(lock&&ids.length)await db.query("SELECT supplier_id FROM supplier_catalog_items WHERE supplier_type='fabric' AND supplier_id=ANY($1::uuid[]) ORDER BY supplier_id FOR SHARE",[ids]);
 const vendors=(await db.query(`SELECT supplier_id,version,supplier_name,to_jsonb(s)->'supply_scope' AS kinds
  FROM current_supplier_catalog s WHERE supplier_type='fabric' AND active AND supplier_id=ANY($1::uuid[])`,[ids])).rows;
 let warning=handover.state!=='ready'||!handover.valid||scope.materialIds.length!==materials.length?'请先核对有效物料交接':
  review?.waiting_owner?'核价待伍云峰终审':review&&!formal?'正式核价依据已变化或待财务审核，请核对最新版本':undefined;
 const rows:PurchaseLine[]=[];
 const receiptVersions:unknown[]=[];
 const skus=materials.flatMap(m=>stockProduct(m)?.sku??[]);
 const stocked=!!orderId&&await stockSchema(db);
 const lots=stocked?await stockLots(db,{sku:formal?skus:[],source:sourceId},lock):[];
 for(const m of materials){
  const id=m.materialId,vendor=vendors.find(x=>x.supplier_id===m.supplierReference?.supplierId);
  const info=purchaseItem(m,!!vendor&&vendor.version===m.supplierReference?.version&&vendor.supplier_name===m.supplier&&
   (!vendor.kinds||vendor.kinds.includes(m.category==='辅料'?'辅料':'面料')));
  const held=handover.handoverMaterials?.find(x=>x.materialId===id);
  if(!held||held.supplierId!==info.supplierId||held.quantityUnit!==info.unit)warning='物料来源已变化，请核对本次交接';
  const prior=originalRows?.find(x=>x.materialId===id);
  const bought=prior&&prior.supplierId===held?.supplierId&&(prior.garmentColor??'')===(held?.garmentColor??'')&&purchases?.valid&&['partial','ready'].includes(purchases.state)&&
   purchases.investmentMaterialOccurrences?.[id]?.fingerprint===scope.materialFingerprints[id]
   ?purchases.quantities.filter(q=>q.materialId===id&&q.unit===info.unit):[];
  if(formal&&review){
   const r=reviewedMaterial(review.snapshot,m,info);
   if(!r){warning='物料或价格已变化，请核对本次财务核价';continue;}
   const selected=reviewedLines(review.snapshot,orderId,r,lines,m,held?.productionLineIds);
   if(!selected){warning='请核对当前 PO 范围';continue;}
   // The warehouse projection may also contain retired rows. Match this
   // purchase version and physical source, including null for a shared PO.
   const current=receipts.filter(x=>x.materialId===id&&x.scopeRef==='whole'&&x.basis.supplierId===info.supplierId&&
    x.basis.unit===info.unit&&x.basis.adoptedRef===scope.materialFingerprints[id]&&
    x.purchase.original.recordId===purchases?.recordId&&x.purchase.original.version===purchases.version&&
    bought.some(b=>b.lineId===x.lineId)&&(x.lineId?selected.some(l=>l.lineId===x.lineId):selected.length===lines.length));
   const received=m.category==='辅料'?undefined:current.flatMap(x=>x.kind==='fabric_receipt'&&x.received?.unit===info.unit
    ?[{lineId:x.lineId,quantity:x.received.quantity}]:[]);
   const row:PurchaseLine={...info,...materialDemand(r,selected,bought,received)};
   const product=stocked&&stockProduct(m);
   if(product){
    const stock=stockCoverage(lots,product,sourceId,id,stockNeed(m,selected,r.consumption),bought);
    attachStock(row,originalReceiptBalance(stock,lots,product,sourceId,id,current),product);
   }
   // A receipt against an open shortfall invalidates that suggestion.
   // A fully covered PO merely converting transit into the same amount
   // on hand must not invalidate the unchanged balance of another PO.
   for(const x of current){
    const gap=x.lineId?row.lines.find(line=>line.lineId===x.lineId)?.remaining:row.remaining;
    if(gap&&gap!=='0')receiptVersions.push([id,x.lineId,x.receiptVersion,x.received,x.reconciliation?.basisRevision,x.cutover]);
   }
   rows.push(row);
  }else{
   const allowed=requests.filter(r=>r.status==='approved'&&r.orderId===orderId&&r.merchant===(context.order?.primary_merchandiser_id??handover.recipientId))
    .flatMap(r=>r.rows.filter(x=>x.identity===info.identity));
   const requested=sum(allowed.map(r=>r.quantity)),invested=sum(bought.map(r=>String(r.quantity)));
   rows.push({...info,...(held&&!info.issue?advanceScope(held,lines,bought):{}),requested:qty(requested),invested:qty(invested),remaining:qty(positive(requested-invested)),
    amount:moneyTotal(allowed.map(r=>r.amount)),lines:[]});
  }
 }
 if(formal&&review&&Object.keys(review.snapshot.sheet.materials).length!==rows.length)warning??='请核对完整物料与核价版本';
 // Lock the movements behind this order's allocation, even if a return
 // followed by a new hold leaves the aggregate quantity unchanged. Another
 // order's balance alone is checked separately when reserving shared stock.
 const allocated=new Set(rows.flatMap(r=>r.stock?[r.materialId]:[]));
 const movements=lots.flatMap(l=>l.events.filter(e=>e.position.sourceId===sourceId&&allocated.has(e.position.materialId)).map(e=>e.id));
 const basis=hash([sourceId,orderId,scope.handoverRecordId,scope.handoverVersion,handover.recipientId,source.version,
  purchases?.version,requests.map(r=>[r.id,r.status]),review?.review_id,formal,receiptVersions,movements,
  rows.map(r=>[r.identity,r.requested,r.remaining,r.issue,r.lines,...(r.advanceLineIds?[r.advanceLineIds]:[]),...(r.stock?[r.stock.lines,r.stock.transit]:[])])]);
 const retired=stockUsage(lots,sourceId).filter(x=>!rows.some(r=>r.materialId===x.materialId&&r.stock));
 return {basis,...(retired.length?{priorStock:retired}:{}),mode:warning?'blocked':formal?'formal':'advance',...(warning?{warning}:{}),review:formal?review!.revision:null,rows,
  requests,total:moneyTotal(rows.map(r=>r.amount)),remainingCost:moneyTotal(rows.map(r=>r.issue?'0':purchaseAmount(r.remaining,r.price)))};
}

// Both purchase validation and later receipt inspection need the full
// allocation, even when only the first PO has been bought so far.
export function approvedPurchaseLineIds(plan:PurchasePlan|undefined,materialId:string){
 if(plan?.mode!=='formal')return undefined;
 return plan.rows.find(row=>row.materialId===materialId)?.lines.map(line=>line.lineId);
}

type Quantities=PreparationMaterialFact['quantities'];
export function verifyPurchase(plan:PurchasePlan,entries:Quantities,totals:Quantities,previous:Quantities=[]){
 if(plan.mode==='blocked')purchaseError(plan.warning??'采购依据已变化');
 for(const entry of entries){
  const item=plan.rows.find(x=>x.materialId===entry.materialId);
  if(!/^\d+(?:\.\d{1,6})?$/.test(String(entry.quantity)))purchaseError('实际采购数量最多保留六位小数');
  if(!item||item.issue||entry.unit!==item.unit||
     (plan.mode==='formal'&&entry.lineId&&!item.lines.some(l=>l.lineId===entry.lineId)))
   return purchaseError(item?.issue??'本次物料、单位或 PO 与核准范围不一致');
  if(plan.mode==='advance'){
   const allowed=item.advanceLineIds;
   if(allowed?(!entry.lineId||!allowed.includes(entry.lineId)):entry.lineId!==null)
    return purchaseError('本次预投料与物料适用的 PO 不一致');
   const total=totals.filter(x=>x.materialId===entry.materialId).reduce((a,x)=>a+quotationExact(String(x.quantity)),0n);
   if(total>quotationExact(item.requested))purchaseError('投料超出财务已批准的预投料数量，请核对剩余额度');
  }
 }
 return plan.rows.every(r=>{
  const actual=totals.filter(x=>x.materialId===r.materialId);
  const sum=(list:Quantities)=>list.reduce((a,x)=>a+quotationExact(String(x.quantity)),0n);
  if(r.stock){
   const extra=sum(actual)-quotationExact(r.invested);
   if(extra<quotationExact(r.remaining))return false;
   if(actual.some(x=>x.lineId))return r.lines.every(l=>{
    const before=sum(previous.filter(x=>x.materialId===r.materialId&&x.lineId===l.lineId));
    return sum(actual.filter(x=>x.lineId===l.lineId))-before>=quotationExact(l.remaining);
   });
   return true;
  }
  if(quotationExact(r.requested)<=0n)return false;
  if(plan.mode==='advance')return sum(actual)>=quotationExact(r.requested);
  if(!actual.some(x=>x.lineId))return fabricCoverage(actual,r.fabricReceipts,null)>=quotationExact(r.requested);
  return r.lines.length>0&&r.lines.every(l=>fabricCoverage(actual,r.fabricReceipts,l.lineId)>=quotationExact(l.quantity));
 });
}
