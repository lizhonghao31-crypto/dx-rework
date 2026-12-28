import {quotationAmount as text,quotationExact as q} from '@dx-rework/contracts/digital-quotation';
import {purchaseQuantity,materialRequirement} from '@dx-rework/contracts/auxiliary-catalog';
import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import type {PreparationMaterialFact,PurchaseLine,PurchasePlan,StockUse,WarehouseReceiptBatchEvidence,WarehouseReceiptWorkItem} from '@dx-rework/contracts/production-readiness';
import type {PreparationDB} from './preparation-material-repository.js';
import {currentDevelopmentMaterialRow} from './development-current-materials.js';
import {demandForWarehouseReceipt,type ActiveWarehouseInstructionDemand} from './warehouse-instruction-demand.js';
import {warehouseDemands} from './warehouse-cost-demand.js';
import {productionLines,productionMaterialScopes} from './production-change-scope.js';
import {asPurchase,belongs,free,lotCost,minimum,move,stockMoney,positive,receiveLot,stockConflict,stockLots,stockProduct,stockSchema,stockUnits,
 type StockLot,type StockProduct,type ReceiptRef} from './accessory-stock.js';

type Actual=PreparationMaterialFact['quantities'];
type Need={lineId:string;amount:bigint};
const total=(rows:bigint[])=>rows.reduce((a,b)=>a+b,0n);
export function stockNeed(m:DevelopmentMaterial,lines:{lineId:string;quantity:number}[],usage=m.designerUsage){
 if(!usage||!m.quantityUnit)return [];
 const u=m.unitBasis??{purchase:m.quantityUnit,stock:m.quantityUnit,usage:m.quantityUnit};
 return lines.map(l=>({lineId:l.lineId,amount:q(materialRequirement(u,usage,String(l.quantity),'0').stock)}));
}

// Shared incoming purchases cover only the unsatisfied part of each PO in
// stable order. Already received purchases move out of transit exactly once.
export function stockCoverage(lots:StockLot[],product:StockProduct,source:string,material:string,need:Need[],actual:Actual){
 const eligible=lots.filter(l=>l.product.sku===product.sku);
 const owned=eligible.filter(l=>belongs(l.owner,source,material));
 const transit=(id:string|null)=>positive(total(actual.filter(r=>r.lineId===id).map(r=>stockUnits(String(r.quantity),product)))-
  total(owned.filter(l=>l.owner.lineId===id).map(l=>l.received)));
 let shared=transit(null);
 const debits=eligible.flatMap(l=>l.allocations.filter(a=>belongs(a,source,material)).map(a=>({a,l})));
 let unassigned=total(debits.filter(x=>!x.a.lineId&&x.l.valid).map(x=>x.a.held));
 const lines=need.map(n=>{
  const rows=debits.filter(x=>x.a.lineId===n.lineId);
  const issued=total(rows.map(x=>x.a.issued));
  const held=total(rows.filter(x=>x.l.valid).map(x=>x.a.held));
  const extra=minimum(positive(n.amount-held-issued),unassigned);unassigned-=extra;
  const due=positive(n.amount-issued-held-extra-transit(n.lineId));
  const take=minimum(due,shared);shared-=take;
  return {lineId:n.lineId,need:text(n.amount),held:text(held+extra),issued:text(issued),gap:text(due-take)};
 });
 const sum=(key:'gap'|'held'|'issued'|'need')=>text(total(lines.map(l=>q(l[key]))));
 const cost=total(debits.map(x=>lotCost(x.a.issued,x.l.product)));
 return {lines,unit:product.unit,held:sum('held'),issued:sum('issued'),need:sum('need'),gap:sum('gap'),
  free:text(total(eligible.map(free))),transit:text(transit(null)+total(need.map(l=>transit(l.lineId)))),
  over:text(total(lines.map(x=>positive(q(x.issued)-q(x.need))))),cost:stockMoney(cost)};
}
// Legacy receipts are already covered by the original purchase. Split
// them out for display without giving the order another purchase credit.
export function originalReceiptBalance(stock:ReturnType<typeof stockCoverage>,lots:StockLot[],product:StockProduct,source:string,material:string,
 receipts:readonly {materialId:string;received:{quantity:string;unit:string}|null}[]){
 const received=total(receipts.filter(x=>x.materialId===material&&x.received?.unit===product.purchase)
  .map(x=>stockUnits(x.received!.quantity,product)));
 const managed=total(lots.filter(l=>belongs(l.owner,source,material)&&l.product.sku===product.sku).map(l=>l.received));
 const prior=positive(received-managed);
 return prior?{...stock,originalReceived:text(prior),transit:text(positive(q(stock.transit)-prior))}:stock;
}
export function attachStock(row:PurchaseLine,stock:ReturnType<typeof stockCoverage>,p:StockProduct){
 const purchase=(gap:string)=>purchaseQuantity(asPurchase(q(gap),p.factor));
 row.stock=stock;
 row.remaining=purchase(stock.gap);
 for(const line of row.lines)line.remaining=purchase(stock.lines.find(l=>l.lineId===line.lineId)!.gap);
}
export async function reserveStock(db:PreparationDB,actor:string,source:string,plan:PurchasePlan,input:StockUse){
 if(plan.mode!=='formal')return stockConflict('请核对本单当前有效的财务核价');
 const materials:DevelopmentMaterial[]=(await currentDevelopmentMaterialRow(db,source))?.document.materials??[];
 const selected=input.rows.map(x=>{
  const m=materials.find(r=>r.materialId===x.materialId),product=m&&stockProduct(m);
  const item=plan.rows.find(r=>r.materialId===x.materialId);
  const target=item?.stock?.lines.find(l=>l.lineId===x.lineId);
  if(!product||!target||!item||item.issue)return stockConflict('物料或适用 PO 已变化，请重新读取');
  return {x,target,item,product};
 });
 const lots=await stockLots(db,{sku:selected.map(s=>s.product.sku)},true);
 const seen=new Set<string>();
 for(const {x,target,item,product} of selected){
  const k=x.materialId+'/'+x.lineId;
  if(seen.has(k))return stockConflict('同一材料和 PO 只能填写一次');
  seen.add(k);
  let left=q(x.quantity);
  if(plan.basis!==input.basis||left>q(target.gap))
   return stockConflict(item.name+'已投 '+item.invested+item.unit+'，已留 '+target.held+product.unit+'，本 PO 还需 '+target.gap+product.unit+'，请重新读取');
  const candidates=lots.filter(l=>l.product.sku===product.sku);
  const available=total(candidates.map(free));
  if(left>available)return stockConflict(item.name+'库存已变化，现可用 '+text(available)+product.unit+'，请核对后再提交');
  for(const l of candidates){
   const take=minimum(left,free(l));
   if(take)await move(db,actor,l,{sourceId:source,materialId:x.materialId,lineId:x.lineId},'hold',take,{reason:'用库存'});
   left-=take;if(!left)break;
  }
 }
}

export async function freezeStockPurchases(db:PreparationDB,source:string,ref:ReceiptRef,rows:Actual){
 if(!await stockSchema(db))return [];
 const tracked:string[]=[];
 const list:DevelopmentMaterial[]=(await currentDevelopmentMaterialRow(db,source))?.document.materials??[];
 for(const m of list){
  if(!rows.some(r=>r.materialId===m.materialId))continue;
  const product=stockProduct(m);
  if(!product)continue;
  tracked.push(m.materialId);
  await db.query('INSERT INTO digital_accessory_origins(record_id,version,source_id,material_id,product) VALUES($1,$2,$3,$4,$5)',
   [ref.recordId,ref.version,source,m.materialId,JSON.stringify(product)]);
 }
 return tracked;
}

export async function recordStockReceipt(db:PreparationDB,actor:string,source:string,ref:ReceiptRef,b:WarehouseReceiptBatchEvidence,at:string,proof:string[],item:Pick<WarehouseReceiptWorkItem,'activeBatches'|'basis'>){
 const {activeBatches:previous,basis}=item;
 if(!await stockSchema(db))return;
 const product=(await db.query<{product:StockProduct}>(`SELECT product FROM digital_accessory_origins
  WHERE record_id=$1 AND version=$2 AND source_id=$3 AND material_id=$4`,[b.investment.recordId,b.investment.version,source,b.materialId])).rows[0]?.product;
 // A legacy receipt without a verifiable purchase price stays on its original route.
 if(!product)return;
 if(product.purchase!==b.unit||product.supplierId!==b.supplierId)return stockConflict('原采购单位或供应商已变化，请核对原批次');
 const lots=await stockLots(db,{sku:[product.sku]},true);
 const prior=b.replaces&&lots.find(l=>l.product.recordId===b.replaces!.recordId&&l.product.version===b.replaces!.version);
 // A receipt that stayed on the original issue route must also be
 // corrected there. Its original lot may already have physical issues.
 if(b.replaces&&!prior&&previous.some(x=>x.ref.recordId===b.replaces!.recordId&&x.ref.version===b.replaces!.version))return;
 if(b.replaces&&(!prior||!belongs(prior.owner,source,b.materialId)))return stockConflict('请核对原始批次');
 const list:DevelopmentMaterial[]=(await currentDevelopmentMaterialRow(db,source))?.document.materials??[];
 const m=list.find(row=>row.materialId===b.materialId);
 const order=(await db.query('SELECT production_order_id AS id FROM digital_production_orders WHERE source_id=$1',[source])).rows[0]?.id;
 const applies=m&&stockProduct(m)?.sku===product.sku;
 let need:Need[]=[];
 if(applies){
  const lines=await productionLines(db,order);
  const active=order?(await warehouseDemands(db,[order],'receipt')).get(order):undefined;
  if(m.designerUsage&&!active?.reviewed){
   const scope=(await productionMaterialScopes(db,source,order))[m.materialId];
   need=stockNeed(m,lines.filter(l=>!scope||scope.includes(l.lineId)));
  }else{
   // Approved PO use caps the hold. Only legacy paper-only orders still
   // need the original published instruction to establish that quantity.
   const rows=active?.demand.rows.filter(r=>r.sourceMaterialId===m.materialId);
   const row=rows?.length===1?rows[0]:undefined;
   // Usage controls the reservation, never whether the goods arrived.
   if(row&&demandForWarehouseReceipt(active,basis,lines.map(l=>({lineId:l.lineId,orderQuantity:l.quantity})))){
    need=stockNeed(m,lines.filter(l=>!row.lineIds||row.lineIds.includes(l.lineId)),row.perPiece);
   }else if(prior&&(prior.held||prior.issued)){
    return stockConflict('原批次已分配，请核对原制单物料和单件用量');
   }
  }
 }
 const n=stockUnits(b.quantity,product);
 if(prior){
  let shrink=positive(prior.issued+prior.held-n);
  for(const a of prior.allocations){
   if(!belongs(a,source,b.materialId))continue;
   const release=minimum(shrink,a.held);
   if(release)await move(db,actor,prior,a,'release',release,{reason:'订正实收'});
   shrink-=release;
  }
 }
 const position={sourceId:source,materialId:b.materialId,lineId:b.lineId};
 const id=await receiveLot(db,actor,position,{...product,...ref,at,proof,fingerprint:b.materialFingerprint},b.quantity,prior);
 if(!applies||!m||(!m.designerUsage&&!need.length))return;
 const current=await stockLots(db,{sku:[product.sku]},true);
 const lot=current.find(l=>l.id===id)!;
 if(!order){
  if(free(lot))await move(db,actor,lot,position,'hold',free(lot),{reason:'预投到仓'});
  return;
 }
 const original=previous.filter(batch=>!lots.some(l=>l.product.recordId===batch.ref.recordId&&l.product.version===batch.ref.version))
  .map(batch=>({lineId:b.lineId,materialId:m.materialId,quantity:Number(batch.quantity.quantity),name:m.name,unit:b.unit}));
 const coverage=stockCoverage(current,product,source,m.materialId,need,original);
 for(const row of coverage.lines){
  if(b.lineId&&row.lineId!==b.lineId)continue;
  const amount=minimum(free(lot),q(row.gap));
  if(amount)await move(db,actor,lot,{...position,lineId:row.lineId},'hold',amount,{reason:'本单实收'});
 }
}

// Do not move a physical issue to a replacement. Rebind only unused units
// with the same identity, and only within the currently applicable POs.
export async function resizeStock(db:PreparationDB,actor:string,source:string,id:string,m:DevelopmentMaterial|undefined,need:Need[]){
 const product=m&&stockProduct(m);
 const lots=await stockLots(db,{source},true);
 const positions=lots.flatMap(l=>l.allocations.filter(a=>belongs(a,source,id)).map(a=>({l,a})));
 const remaining=new Map(need.map(n=>[n.lineId,n.amount]));
 for(const {a,l} of positions)if(a.lineId&&l.product.sku===product?.sku&&remaining.has(a.lineId))
  remaining.set(a.lineId,positive(remaining.get(a.lineId)!-a.issued));
 for(const {l,a} of positions){
  if(!a.held)continue;
  let unused=a.held;
  if(product?.sku===l.product.sku&&m)for(const [lineId,expected] of remaining){
   if(a.lineId&&a.lineId!==lineId)continue;
   const keep=minimum(unused,expected);
   if(!keep)continue;
   if(m.materialId!==id||a.lineId!==lineId){
    await move(db,actor,l,a,'release',keep,{reason:'调整适用范围'});
    await move(db,actor,l,{sourceId:source,materialId:m.materialId,lineId},'hold',keep,{reason:'沿用原批'});
   }
   remaining.set(lineId,expected-keep);unused-=keep;
  }
  if(unused)await move(db,actor,l,a,'release',unused,{reason:'需求变更'});
 }
 for(const {l,a} of positions){
  if(a.issued&&a.lineId&&remaining.has(a.lineId)&&m&&m.materialId!==id&&product?.sku===l.product.sku)
   await move(db,actor,l,a,'rebind',a.issued,{nextId:m.materialId,reason:'同一实物沿用领用记录'});
 }
}

export async function assignPreorderStock(db:PreparationDB,actor:string,source:string,order:string){
 const lots=await stockLots(db,{source},true);
 if(!lots.some(l=>l.allocations.some(a=>a.held&&a.sourceId===source&&!a.lineId)))return;
 const list:DevelopmentMaterial[]=(await currentDevelopmentMaterialRow(db,source))?.document.materials??[];
 const lines=await productionLines(db,order),scopes=await productionMaterialScopes(db,source,order);
 for(const m of list){
  if(m.category!=='辅料'||!m.designerUsage)continue;
  const scope=scopes[m.materialId];
  await resizeStock(db,actor,source,m.materialId,m,stockNeed(m,lines.filter(l=>!scope||scope.includes(l.lineId))));
 }
}

// Before designer usage existed a paper row could become authoritative only
// on instruction publication. Keep those original receipts issuable once,
// without drawing from another order or reclaiming stock already allocated.
export async function holdFirstPatternUsage(db:PreparationDB,actor:string,active:ActiveWarehouseInstructionDemand,materials:DevelopmentMaterial[],previous?:ActiveWarehouseInstructionDemand){
 const {sourceId,lines,rows}=active.demand;
 const pending=materials.filter(m=>m.category==='辅料'&&!m.designerUsage&&rows.some(r=>r.sourceMaterialId===m.materialId));
 if(!pending.length)return;
 const lots=await stockLots(db,{source:sourceId},true);
 const current=lines.map(l=>({lineId:l.lineId,orderQuantity:l.pieces}));
 for(const m of pending){
  const product=stockProduct(m),row=rows.find(r=>r.sourceMaterialId===m.materialId);
  if(!row||!product)continue;
  const need=stockNeed(m,lines.filter(l=>!row.lineIds||row.lineIds.includes(l.lineId))
   .map(l=>({lineId:l.lineId,quantity:l.pieces})),row.perPiece);
  for(const lot of lots){
   const {materialId,lineId}=lot.owner;
   if(!belongs(lot.owner,sourceId,m.materialId)||lot.product.sku!==product.sku||!free(lot))continue;
   const basis={resource:{kind:'source' as const,id:sourceId},kind:'accessories_ready' as const,scopeRef:'whole',materialId,lineId,
    adoptedRef:lot.product.fingerprint,supplierId:lot.product.supplierId,unit:lot.product.purchase};
   // Newly adopted receipt, even when a different material already had a published instruction.
   // Republishing an unchanged row must not reserve returned stock again.
   if(!demandForWarehouseReceipt(active,basis,current)||demandForWarehouseReceipt(previous,basis,current))continue;
   for(const line of stockCoverage(lots,product,sourceId,materialId,need,[]).lines){
    if(lineId&&lineId!==line.lineId)continue;
    const amount=minimum(free(lot),q(line.gap));
    if(amount)await move(db,actor,lot,{sourceId,materialId,lineId:line.lineId},'hold',amount,{reason:'原纸样用量首次生效'});
   }
  }
 }
}
