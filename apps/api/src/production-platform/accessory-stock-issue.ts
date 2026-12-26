import type {BulkMaterialsDispatch,BulkMaterialsView} from '@dx-rework/contracts/bulk-preparation';
import type {StockReturn} from '@dx-rework/contracts/production-readiness';
import {quotationAmount as text,quotationExact as q} from '@dx-rework/contracts/digital-quotation';
import {materialRequirement} from '@dx-rework/contracts/auxiliary-catalog';
import type {PreparationDB} from './preparation-material-repository.js';
import type {ActiveWarehouseInstructionDemand} from './warehouse-instruction-demand.js';
import {warehouseIssueFits} from './warehouse-issue-allocation.js';
import {belongs,minimum,move,positive,stockConflict,stockHash,stockLots,type StockLot} from './accessory-stock.js';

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

export async function issueStock(db:PreparationDB,actor:string,choices:Choice[],item:Issue,at:string,eventId:string){
 const scope=item.scope;
 const picked=choices.find(c=>c.option.scopeRef===scope?.scopeRef&&c.option.lineId===scope.lineId);
 if(!picked||!scope)return stockConflict('已留数量或适用范围有变，请重新读取');
 const o=picked.option,unit=o.unit;
 if(!warehouseIssueFits({available:{quantity:o.remaining,unit},dispatched:{quantity:picked.dispatched,unit},lots:o.lots},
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
