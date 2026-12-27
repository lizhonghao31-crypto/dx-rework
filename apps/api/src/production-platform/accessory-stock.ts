import {createHash,randomUUID} from 'node:crypto';
import {missingMaterialConversion,type DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import {fixedRatio,UnitBasisSchema} from '@dx-rework/contracts/auxiliary-catalog';
import {quotationAmount as text,quotationExact as q} from '@dx-rework/contracts/digital-quotation';
import type {StockBalance} from '@dx-rework/contracts/production-readiness';
import {ApplicationError} from '../platform/errors.js';
import type {PreparationDB} from './preparation-material-repository.js';

export const stockConflict=(message:string):never=>{throw new ApplicationError('PREPARATION_CONFLICT',message,409);};
export const scale=q('1');
export const positive=(amount:bigint)=>amount>0n?amount:0n;
export const minimum=(a:bigint,b:bigint)=>a<b?a:b;
export const stockHash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const stockSchema=async(db:PreparationDB)=>Boolean((await db.query("SELECT to_regclass('digital_accessory_movements') AS r")).rows[0]?.r);
export type Position={sourceId:string;materialId:string;lineId:string|null};
export type ReceiptRef={recordId:string;version:number};
export type StockProduct={sku:string;unit:string;factor:string;price:string;name:string;color:string;specification:string;supplier:string;supplierId:string;purchase:string};
type Receipt=ReceiptRef&StockProduct&{at:string;proof:string[];fingerprint:string};
type Movement={id:string;lotId:string;sku:string;kind:'receipt'|'hold'|'release'|'issue'|'return'|'rebind';amount:string;
 evidence:Partial<Receipt>&{eventId?:string;issueId?:string;reason?:string;nextId?:string};position:Position};
type Allocation=Position&{held:bigint;issued:bigint};
export type StockLot={id:string;product:Receipt;owner:Position;received:bigint;issued:bigint;held:bigint;returned:bigint;
 allocations:Allocation[];valid:boolean;events:Movement[]};
export const stockOnHand=(lot:StockLot)=>text(lot.received-lot.issued);
export const free=(lot:StockLot)=>lot.valid?positive(lot.received-lot.issued-lot.held):0n;
export const positionKey=(p:Position)=>[p.sourceId,p.materialId,p.lineId].join('/');
export const belongs=(p:Position,source:string,material:string)=>p.sourceId===source&&p.materialId===material;
export const stockUnits=(quantity:string,product:Pick<StockProduct,'factor'>)=>q(quantity)*q(product.factor)/scale;
export const asPurchase=(amount:bigint,factor:string)=>text((amount*scale+q(factor)-1n)/q(factor));
export const lotCost=(amount:bigint,p:StockProduct)=>(amount*q(p.price)+q(p.factor)/2n)/q(p.factor);

// Only a shared catalog identity proves two order lines are the same article.
// Local free-text items retain their order scope. A pack price is never a unit price.
export function stockProduct(m:DevelopmentMaterial):StockProduct|undefined{
 if(m.category!=='辅料'||missingMaterialConversion(m)||!m.auxiliaryCatalog||!m.supplierReference||!m.unitPrice||!m.quantityUnit||m.quantityUnit!==m.pricingUnit||
  !/^\d+(?:\.\d{1,6})?$/.test(m.unitPrice)||!q(m.unitPrice))return;
 const unit=m.quantityUnit;
 const parsed=UnitBasisSchema.safeParse(m.unitBasis??{purchase:unit,usage:unit,stock:unit});
 if(!parsed.success||parsed.data.purchase!==unit)return;
 const u=parsed.data;
 const factor=unit===u.stock?'1':u.stockPerPurchase??fixedRatio(unit,u.stock);
 if(!factor||!q(factor))return;
 const sku=stockHash([m.auxiliaryCatalog.id,m.specification.trim(),m.color.trim(),u.stock,u.usage,u.usagePerStock??'']);
 return {sku,unit:u.stock,factor,price:m.unitPrice,name:m.name,color:m.color,specification:m.specification,
  supplier:m.supplier,supplierId:m.supplierReference.supplierId,purchase:unit};
}

function project(lot:StockLot,event:Movement){
 const n=q(event.amount);
 lot.events.push(event);
 if(event.kind==='receipt'){
  lot.product=event.evidence as Receipt;lot.received=n;
  return;
 }
 const key=positionKey(event.position);
 let a=lot.allocations.find(row=>positionKey(row)===key);
 if(!a){a={...event.position,held:0n,issued:0n};lot.allocations.push(a);}
 if(event.kind==='rebind'){
  // The approved replacement has the same physical identity. The event
  // retains the original issue id and cost, including for a later return.
  if(!event.evidence.nextId||a.issued!==n||a.held)stockConflict('原领用记录不一致');
  const target={...event.position,materialId:event.evidence.nextId!};
  for(const e of lot.events)if(e.kind==='issue'&&positionKey(e.position)===key)e.position={...target};
  const next=lot.allocations.find(row=>positionKey(row)===positionKey(target));
  if(next){next.issued+=a.issued;a.issued=0n;}else a.materialId=target.materialId;
  return;
 }
 const held=event.kind==='hold'?n:event.kind==='return'?0n:-n;
 const sent=event.kind==='issue'?n:event.kind==='return'?-n:0n;
 a.held+=held;a.issued+=sent;lot.held+=held;lot.issued+=sent;
 if(event.kind==='return')lot.returned+=n;
 if(a.held<0n||a.issued<0n||lot.received<lot.held+lot.issued)stockConflict('批次余量已变化，请核对实际领退记录');
}

// Writers already own the lifecycle + order locks. Lock only matching batches,
// in a stable order. Sorting by the immutable receipt version makes correction
// references unambiguous even when several entries share a transaction time.
export async function stockLots(db:PreparationDB,filter:{sku?:string[];source?:string|string[];lot?:string;all?:boolean},lock=false){
 if(!await stockSchema(db))return [];
 const rows=(await db.query<Movement&{usable:boolean}>(`SELECT movement_id AS id,lot_id AS "lotId",sku,kind,amount::text,evidence,
 jsonb_build_object('sourceId',source_id,'materialId',material_id,'lineId',line_id) AS position,
 NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(evidence->'proof') f(id)
 WHERE NOT EXISTS (SELECT 1 FROM attachments a WHERE a.attachment_id=f.id::uuid AND a.status='ready')) AS usable
 FROM digital_accessory_movements WHERE $1 OR sku=ANY($2::text[]) OR lot_id=$3 OR lot_id IN
 (SELECT lot_id FROM digital_accessory_movements WHERE source_id=ANY($4::uuid[]))
 ORDER BY sku,lot_id,sequence ${lock?'FOR UPDATE':''}`,[!!filter.all,filter.sku??[],filter.lot??null,Array.isArray(filter.source)?filter.source:filter.source?[filter.source]:[]])).rows;
 const result=new Map<string,StockLot>();
 for(const row of rows){
  let lot=result.get(row.lotId);
  if(!lot){
   if(row.kind!=='receipt')return stockConflict('库存缺少原始入库批次');
   lot={id:row.lotId,product:row.evidence as Receipt,owner:row.position,received:0n,issued:0n,held:0n,returned:0n,allocations:[],valid:true,events:[]};
   result.set(lot.id,lot);
  }
  if(row.kind==='receipt')lot.valid=row.usable;
  project(lot,row);
 }
 return [...result.values()].sort((a,b)=>a.product.at.localeCompare(b.product.at)||a.id.localeCompare(b.id));
}

async function insert(db:PreparationDB,actor:string,e:Movement){
 await db.query(`INSERT INTO digital_accessory_movements(movement_id,lot_id,sku,source_id,material_id,line_id,kind,amount,evidence,actor_id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[e.id,e.lotId,e.sku,e.position.sourceId,e.position.materialId,e.position.lineId,e.kind,e.amount,JSON.stringify(e.evidence),actor]);
}
export async function move(db:PreparationDB,actor:string,lot:StockLot,position:Position,kind:Exclude<Movement['kind'],'receipt'>,n:bigint,evidence:Movement['evidence']){
 if(n<=0n)return stockConflict('请核对本次实际数量');
 const e={id:randomUUID(),lotId:lot.id,sku:lot.product.sku,position:{sourceId:position.sourceId,materialId:position.materialId,lineId:position.lineId},kind,amount:text(n),evidence};
 project(lot,e);await insert(db,actor,e);
}
export async function receiveLot(db:PreparationDB,actor:string,position:Position,product:Receipt,quantity:string,prior?:StockLot){
 const n=stockUnits(quantity,product);
 if(prior){
  if(prior.issued+prior.held>n||prior.events.some(e=>e.kind==='issue'&&Date.parse(e.evidence.at!)<Date.parse(product.at)))
   return stockConflict('原批已发 '+text(prior.issued)+'、留用 '+text(prior.held)+product.unit+'，请核对领用及退料后订正');
 }
 const id=randomUUID();
 await insert(db,actor,{id,lotId:prior?.id??id,sku:product.sku,position,kind:'receipt',amount:text(n),evidence:product});
 return prior?.id??id;
}
export async function releaseSourceStock(db:PreparationDB,actor:string,source:string,reason:string){
 for(const lot of await stockLots(db,{source},true))for(const a of lot.allocations){
  if(a.sourceId===source&&a.held)await move(db,actor,lot,a,'release',a.held,{reason});
 }
}
export function stockBalances(lots:StockLot[]):StockBalance[]{
 return lots.map(l=>{
  const p=l.product;
  return {id:l.id,sku:p.sku,name:p.name,color:p.color,specification:p.specification,unit:p.unit,
   supplier:p.supplier,batch:p.recordId.slice(0,8)+' / '+p.version,receivedAt:p.at,
   onHand:stockOnHand(l),free:text(free(l)),held:text(l.held),issued:text(l.issued),returned:text(l.returned)};
 });
}

// Allocation totals are keyed by order material. Expose costs only through
// the purchase sheet. The warehouse receives physical balances, not pricing.
export function stockUsage(lots:StockLot[],sourceId:string){
 const rows=new Map<string,{name:string;unit:string;held:bigint;issued:bigint;cost:bigint}>();
 for(const lot of lots)for(const a of lot.allocations){
  if(a.sourceId!==sourceId||(!a.held&&!a.issued))continue;
  const r=rows.get(a.materialId)??{name:lot.product.name,unit:lot.product.unit,held:0n,issued:0n,cost:0n};
  r.held+=a.held;r.issued+=a.issued;r.cost+=lotCost(a.issued,lot.product);
  rows.set(a.materialId,r);
 }
 return [...rows].map(([materialId,r])=>({materialId,name:r.name,unit:r.unit,held:text(r.held),issued:text(r.issued),cost:stockMoney(r.cost)}));
}
export function stockMoney(amount:bigint){
 const cent=q('0.01');
 return text((amount+cent/2n)/cent*cent);
}
