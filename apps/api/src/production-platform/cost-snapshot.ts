import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {calculateBudget,type BudgetDocument} from '@dx-rework/contracts/digital-budget';
import {quotationExact,quotationAmount,type CostSnapshot,type QuotationConfirmation} from '@dx-rework/contracts/digital-quotation';
import {ApplicationError} from '../platform/errors.js';
import {developmentDocumentSnapshot} from './development-document-snapshot.js';
import {quotationStyleImage} from './quotation-display-basis.js';
import {developmentDocumentRow} from './development-round-repository.js';
import {productionLines} from './production-change-scope.js';
import {readWorkbenchQuotation,assertCurrentWorkbenchTechnicalUse} from './quotation-workbench.js';
import {approvedSecondaryCraftRows} from './secondary-craft-quotation.js';
import type {AssembledQuotation} from './quotation-assembly.js';

export function reviewConflict(message:string):never{throw new ApplicationError('QUOTATION_CONFLICT',message,409);}

// Preserve all twelve decimal places through the ceiling check, even for
// PO-specific prices and conversions. An absent PO count is not a one-piece order.
export function reviewAmounts(document:BudgetDocument,pieces:number|null,net:string){
 const totals=calculateBudget(document,pieces?{quantity:pieces,total:'0'}:undefined);
 if((totals.pieces??null)!==pieces||!document.rows.length||document.rows.some(row=>
  row.productionScope&&row.productionScope.total!==pieces||row.poPrices&&row.poPrices.reduce((sum,p)=>sum+p.quantity,0)!==pieces))
  reviewConflict('请核对分色件数与当前订单');
 const count=BigInt(pieces??1),sale=quotationExact(net)*count;
 const cost=quotationExact(totals.orderCost??totals.cost);
 if(!cost||cost>sale)reviewConflict('成本须大于零且不能超过客户已确认的未税金额');
 const percent=(n:bigint)=>quotationAmount((n*quotationExact('100')+cost/2n)/cost);
 return {cost:totals.cost,orderCost:totals.orderCost??null,profit:quotationAmount((sale-cost+count/2n)/count),
  profitRate:percent(sale-cost),multiplier:percent(sale)};
}

// The designer read and the locked finance write use the same saved price.
// A new cost version alone is not a new offer to the customer.
export async function costPriceBasis(db:Pick<PoolClient,'query'>,q:AssembledQuotation,sourceId:string,designer:string){
 const ref=(await db.query(`SELECT v.confirmation,v.confirmed_by_internal,v.workbench_pricing,v.customer_code,
  s.design_style_no,s.temporary_style_no,s.development_type,coalesce(o.customer_code,s.customer_code) AS customer,
  o.production_order_id,d.pricing AS draft
  FROM digital_quotation_versions v JOIN digital_production_sources s ON s.source_id=$3
  LEFT JOIN digital_production_orders o USING(source_id)
  LEFT JOIN digital_quotation_pricing_drafts d ON d.quote_id=v.quote_id AND d.actor_id=$4 AND d.quote_version>v.version
  WHERE v.quote_id=$1 AND v.version=$2`,[q.quote_id,q.confirmed_version,sourceId,designer])).rows[0];
 const confirmation:QuotationConfirmation|undefined=ref?.confirmation;
 const net=confirmation?.netUnitPrice,pricing=ref?.workbench_pricing;
 const tax=confirmation?.workbenchPricing?.tax;
 if(!net||!tax||!pricing||ref.customer!==ref.customer_code||ref.production_order_id!==q.production_order_id||
    confirmation.amountScope!=='per_piece'||confirmation.taxBasis!==tax.basis)
  return {ref,state:'invalid' as const};
 const draft=ref.draft;
 if(draft&&(!draft.customerUnitPrice||quotationExact(draft.customerUnitPrice)!==quotationExact(net)||
    draft.input.tax?.basis!==tax.basis||draft.input.tax?.rate!==tax.rate||draft.grossUnitPrice!==pricing.grossUnitPrice))
  return {ref,state:'changed' as const};
 return {ref,state:'confirmed' as const,confirmation,net,pricing,tax};
}

export async function costSnapshot(db:PoolClient,q:AssembledQuotation,designer:string):Promise<CostSnapshot>{
 const assembly=q.assembly,sourceId=q.source_id,sheet=assembly?.costSheet;
 if(!sourceId||!sheet||!assembly||!q.confirmed_version)return reviewConflict('请先完成客户确认报价');
 const active=await developmentDocumentRow(db,sourceId);
 if(active?.round_number!==assembly.roundNumber||active?.version!==assembly.sourceVersion)
  reviewConflict('请先读取本轮最新纸样后再送审');
 const basisPrice=await costPriceBasis(db,q,sourceId,designer);
 if(basisPrice.state==='invalid')return reviewConflict('客户或价格依据已变化，请先核对客户确认报价');
 if(basisPrice.state==='changed')return reviewConflict('对客价或税别已变，请先完成新的客户确认报价');
 const {ref,confirmation,net,pricing,tax}=basisPrice;
 const preview=await readWorkbenchQuotation(db,q,{kind:'source',id:sourceId},designer,ref.customer);
 if(!preview.readiness.canConfirm)reviewConflict(preview.readiness.reasons[0]??'请补齐本次核价明细');
 await assertCurrentWorkbenchTechnicalUse(db,q);
 const {required,confirmed}=await approvedSecondaryCraftRows(db,q,true);
 if(confirmed.size!==required.length)reviewConflict('请先完成工艺报价审批');
 const source=await developmentDocumentSnapshot(db,sourceId,assembly.roundNumber,assembly.sourceVersion,true);
 if(!source||sheet.roundNumber!==assembly.roundNumber||sheet.expectedDocumentVersion!==assembly.sourceVersion)
  return reviewConflict('请重新读取当前纸样和材料版本');
 const lines=await productionLines(db,q.production_order_id);
 const pieces=lines.reduce((s,l)=>s+l.quantity,0)||null;
 if(pieces!==sheet.pieces||(!pieces&&q.production_order_id))reviewConflict('请核对正式订单分色件数');
 const {document}=source;
 const boardType=document.workbenchSheet?.boardType??ref.development_type;
 const colors=lines.length?lines.map(line=>line.color):document.workbenchSheet?.sewingRows.map(row=>row.color)??[];
 const image=quotationStyleImage(sourceId,assembly.sourceVersion,document);
 const basis=createHash('sha256').update(JSON.stringify([assembly.fingerprint,q.consumption_sources,q.price_sources])).digest('hex');
 return {sourceId,orderId:q.production_order_id,version:q.version,basis,style:ref.design_style_no,
  number:ref.temporary_style_no||ref.design_style_no,customer:ref.customer,name:document.workbenchSheet?.styleName||document.template,
  image:image?.attachmentId??null,boardType,colors:[...new Set(colors.filter(Boolean))].join(' / '),
  sheet,rows:q.document.rows,lines,pieces,net,confirmedAt:confirmation.confirmedAt,evidence:confirmation.evidenceNote,rate:tax.rate,taxBasis:tax.basis,gross:pricing.grossUnitPrice??null,
  ...reviewAmounts(q.document,pieces,net)};
}
