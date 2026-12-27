import type {BulkMaterialsDispatch,BulkMaterialsView} from '@dx-rework/contracts/bulk-preparation';
import type {StockReturn,WarehouseReceiptWorkItem} from '@dx-rework/contracts/production-readiness';
import {quotationAmount as text,quotationExact as q} from '@dx-rework/contracts/digital-quotation';
import {materialRequirement} from '@dx-rework/contracts/auxiliary-catalog';
import type {PreparationDB} from './preparation-material-repository.js';
import type {ActiveWarehouseInstructionDemand} from './warehouse-instruction-demand.js';
import {fixedRatio} from '@dx-rework/contracts/auxiliary-catalog';
import type {materialIssueOptions} from './warehouse-material-issue.js';
import {restrictWarehouseIssueLots,warehouseIssueFits} from './warehouse-issue-allocation.js';
import {asPurchase,belongs,minimum,stockUnits,move,positive,stockConflict,stockHash,stockLots,stockOnHand,type StockLot} from './accessory-stock.js';

type Option=NonNullable<BulkMaterialsView['items'][number]['issueOptions']>[number];
type Choice={option:Option;materialId:string;sourceId:string;lots:StockLot[];dispatched:string};
type Issue=BulkMaterialsDispatch['items'][number];
// A line with a live stock ledger must never also expose the old own-order
// gross receipt as unoccupied stock. Original receipts still appear in history.
export function stockOptions(lots:StockLot[],active:ActiveWarehouseInstructionDemand,destination:(lineId:string|null)=>boolean,labels?:Map<string,string>){
 const out=new Map<string,Choice[]>();
 const {sourceId,rows,lines}=active.demand;
 for(const row of rows){
  const materialId=row.sourceMaterialId;
  const relevant=lots.filter(l=>belongs(l.owner,sourceId,materialId)||l.allocations.some(a=>belongs(a,sourceId,materialId)));
  if(!relevant.length)continue;
  const choices:Choice[]=[];out.set(row.instructionMaterialId,choices);
  const units=row.unitBasis??{purchase:row.unit,stock:row.unit,usage:row.unit};
  if(units.usage!==row.unit)continue;
  for(const line of lines){
   const lineId=line.lineId;
   if(row.lineIds&&!row.lineIds.includes(lineId)||!destination(lineId))continue;
   const required=materialRequirement(units,row.perPiece,String(line.pieces),'0').stock;
   let available=0n,issued=0n;
   const unit=units.stock;
   const batches=relevant.flatMap(l=>{
    const a=l.allocations.find(x=>belongs(x,sourceId,materialId)&&x.lineId===lineId);
    if(!a||l.product.unit!==unit)return [];
    issued+=a.issued;
    if(!l.valid||!a.held)return [];
    available+=a.held;
    return [{receipt:{recordId:l.product.recordId,version:l.product.version},remaining:{quantity:text(a.held),unit},occurredAt:l.product.at}];
   });
   const remaining=text(minimum(available,positive(q(required)-issued)));
   const scopeRef='stock:'+stockHash([active.version,sourceId,materialId,lineId,batches,remaining,text(issued)]);
   choices.push({option:{scopeRef,lineId,poLabel:labels?.get(lineId)??lineId,unit,required,remaining,lots:batches},
    lots:relevant,sourceId,materialId,dispatched:text(issued)});
  }
 }
 return out;
}

// Keep the pre-ledger lots under their original PO (or whole-order)
// evidence. The current receipt version, not just the material id, owns a lot.
const tracked=(lots:StockLot[],ref:{recordId:string;version:number})=>
 lots.some(l=>l.product.recordId===ref.recordId&&l.product.version===ref.version);
const covers=(choices:Choice[],id:string|null)=>choices.filter(c=>!id||c.option.lineId===id);
const gap=(c:Choice)=>positive(q(c.option.required)-q(c.dispatched)-q(c.option.remaining));
function ratio(active:ActiveWarehouseInstructionDemand,id:string){
 const u=active.demand.rows.find(row=>row.instructionMaterialId===id)?.unitBasis;
 return !u||u.purchase===u.stock?'1':u.stockPerPurchase??fixedRatio(u.purchase,u.stock);
}

export function mixedStockReady(active:ActiveWarehouseInstructionDemand,id:string,choices:Choice[],work:WarehouseReceiptWorkItem[]){
 const factor=ratio(active,id);
 if(!choices.length||!factor)return false;
 let shared=0n;
 const available=new Map<string,bigint>();
 for(const item of work){
  if(!item.productionRequired||!item.received)continue;
  const amount=item.activeBatches.reduce((sum,b)=>sum+(tracked(choices[0]!.lots,b.ref)?0n:stockUnits(b.quantity.quantity,{factor})),0n);
  if(item.lineId)available.set(item.lineId,amount);
  else shared=amount;
 }
 return choices.reduce((n,c)=>n+positive(gap(c)-(available.get(c.option.lineId!)??0n)),0n)<=shared;
}

export function separateOriginalReceipts(active:ActiveWarehouseInstructionDemand,original:ReturnType<typeof materialIssueOptions>,stock:ReturnType<typeof stockOptions>){
 for(const [id,choices] of stock){
  const factor=ratio(active,id);
  const earlier=original.get(id)??[];
  original.set(id,earlier.flatMap(entry=>{
   const matched=covers(choices,entry.option.lineId);
   if(!matched.length||!factor)return [];
   const refs=entry.ledger.lots.map(l=>l.receipt).filter(ref=>!tracked(matched[0]!.lots,ref));
   const ledger=restrictWarehouseIssueLots(entry.ledger,refs);
   if(!ledger)return [];
   const needed=matched.reduce((n,c)=>n+gap(c),0n);
   const sent=stockUnits(ledger.dispatched.quantity,{factor});
   // An earlier dispatch stays authoritative even after a reduction in demand.
   let over=positive(sent-needed);
   for(const c of matched){
    const cut=minimum(q(c.option.remaining),over);
    c.option.remaining=text(q(c.option.remaining)-cut);over-=cut;
   }
   const unfilled=positive(needed-sent);
   const maximum=q(asPurchase(unfilled,factor));
   const allowed=minimum(q(ledger.available.quantity),minimum(maximum,q(entry.option.remaining)));
   const option={...entry.option,poLabel:entry.option.poLabel+' · 原收料',lots:ledger.lots,remaining:text(allowed)};
   return [{...entry,ledger,option}];
  }));
 }
}

// Project only after separating original receipts. Never put physical stock
// or display totals in the reservation hash or the write-side limits.
type PriorIssue={option:Option;ledger:{dispatched:{unit:string;quantity:string}}};
export function shippingOptions(active:ActiveWarehouseInstructionDemand|undefined,id:string,original:PriorIssue[],choices:Choice[]):Option[]{
 const reference=(lineId:string|null,unit:string,required:bigint,sent:bigint)=>({
  lineId,unit,sent:text(sent),outstanding:text(positive(required-sent))
 });
 const references=new Map<string|null,NonNullable<Option['reference']>>();
 const prior=original.map(({option,ledger})=>{
  const matched=covers(choices,option.lineId);
  if(option.factoryName)return {...option,lots:option.lots.map(lot=>({...lot,onHand:lot.remaining.quantity}))};
  let totals=reference(option.lineId,option.unit,q(option.required),q(ledger.dispatched.quantity));
  // A pre-ledger shared issue cannot be attributed to an arbitrary PO.
  // Add it once to the applicable stock lines, using the adopted pack size.
  const factor=matched.length&&active?ratio(active,id):undefined;
  if(factor){
   const required=matched.reduce((sum,c)=>sum+q(c.option.required),0n);
   const sent=matched.reduce((sum,c)=>sum+q(c.dispatched),stockUnits(ledger.dispatched.quantity,{factor}));
   totals=reference(option.lineId,matched[0]!.option.unit,required,sent);
   if(q(ledger.dispatched.quantity)>0n)for(const c of matched)references.set(c.option.lineId,totals);
  }
  return {...option,reference:totals,lots:option.lots.map(lot=>({...lot,onHand:lot.remaining.quantity}))};
 });
 const stock=choices.map(({option,dispatched,lots})=>({
  ...option,reference:option.reference??references.get(option.lineId)??reference(option.lineId,option.unit,q(option.required),q(dispatched)),
  lots:option.lots.map(batch=>{
   const current=lots.find(l=>l.product.recordId===batch.receipt.recordId&&l.product.version===batch.receipt.version);
   return current?{...batch,onHand:stockOnHand(current)}:batch;
  })
 }));
 return [...prior,...stock];
}

export async function issueStock(db:PreparationDB,actor:string,choices:Choice[],item:Issue,at:string,eventId:string){
 const scope=item.scope;
 const picked=choices.find(c=>c.option.scopeRef===scope?.scopeRef&&c.option.lineId===scope.lineId);
 if(!picked||!scope)return stockConflict('已留数量或适用范围有变，请重新读取');
 const o=picked.option,unit=o.unit;
 if(q(String(item.quantity))>q(o.remaining)||!warehouseIssueFits({available:{quantity:o.remaining,unit},dispatched:{quantity:picked.dispatched,unit},lots:o.lots},
  {quantity:o.required,unit},{quantity:String(item.quantity),unit:item.unit},{allocations:scope.allocations,occurredAt:at}))
  return stockConflict('请核对本 PO 需用量、实收时间和可发数量');
 for(const allocation of scope.allocations){
  const lot=picked.lots.find(l=>l.product.recordId===allocation.receipt.recordId&&l.product.version===allocation.receipt.version);
  if(!lot)return stockConflict('原始批次已变化');
  await move(db,actor,lot,{sourceId:picked.sourceId,materialId:picked.materialId,lineId:o.lineId},'issue',q(allocation.quantity),{eventId,at});
 }
}

export function returnable(lots:StockLot[],source:string){
 return lots.flatMap(lot=>lot.events.flatMap(e=>{
  if(e.kind!=='issue'||e.position.sourceId!==source)return [];
  const back=lot.events.filter(x=>x.kind==='return'&&x.evidence.issueId===e.id).reduce((n,r)=>n+q(r.amount),0n);
  return [{lot,position:e.position,eventId:e.evidence.eventId!,issueId:e.id,name:lot.product.name,unit:lot.product.unit,
   batch:lot.product.recordId.slice(0,8)+' / '+lot.product.version,returned:text(back),remaining:text(q(e.amount)-back)}];
 }));
}
export async function returnStock(db:PreparationDB,actor:string,source:string,input:StockReturn){
 const row=returnable(await stockLots(db,{source},true),source).find(x=>x.issueId===input.issueId);
 if(!row||row.remaining!==input.expectedRemaining||q(input.quantity)>q(row.remaining)||!row.lot.valid)return stockConflict('请核对原发料批次和可退数量，不可重复退料');
 await move(db,actor,row.lot,row.position,'return',q(input.quantity),{issueId:input.issueId,reason:'实收可用退料'});
}
