import type {SeriesObservedFact} from '@dx-rework/contracts/digital-series-plan';
import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import type {PreparationMaterialFact,WarehouseReceiptWorkItem} from '@dx-rework/contracts/production-readiness';
import type {ActiveWarehouseInstructionDemand} from './warehouse-instruction-demand.js';
import type {bulkFabricFacts} from './bulk-fabric-facts.js';
import type {preparationContext,PreparationDB} from './preparation-material-repository.js';
import {currentDevelopmentMaterialRow} from './development-current-materials.js';
import {stockLots,belongs,type StockLot} from './accessory-stock.js';
import {stockOptions,mixedStockReady} from './accessory-stock-issue.js';
import {warehouseDemands,withPreorderReferences} from './warehouse-cost-demand.js';
import {productionReceiptGap,warehouseReceiptBatches} from './warehouse-material-balance.js';
import {readPurchaseReceipts} from './purchase-receipts.js';
type Context=Awaited<ReturnType<typeof preparationContext>>;
type Inspection=Awaited<ReturnType<typeof bulkFabricFacts>>['warehouseInspection'];

// Arrival starts preparation. It is neither a quality decision nor a declaration
// that all cloth has arrived. A scoped first lot cannot date a sibling PO.
export function fabricArrivals(inspection:Inspection,lines:readonly {line_id:unknown}[],
 applicableLines:Readonly<Record<string,readonly string[]>>={}):SeriesObservedFact[]{
 if(!inspection?.firstReceiptAt||!inspection.lots?.length)return [];
 const lots=[...inspection.lots].sort((a,b)=>Date.parse(a.occurredAt)-Date.parse(b.occurredAt));
 const first=lots.find(l=>Date.parse(l.occurredAt)===Date.parse(inspection.firstReceiptAt!));
 if(!first)return [];
 return [null,...lines.map(l=>String(l.line_id))].map(line=>{
  const lot=line===null?first:lots.find(l=>l.lineId===line||l.lineId===null&&applicableLines[l.materialId]?.includes(line));
  const ref=lot?.receipt??first.receipt;
  return {key:'fabric_receipt',scopeRef:line===null?'whole':'po:'+line,sourceDomain:'receiving',
   sourceRecordId:ref.recordId,sourceVersion:ref.version,completed:!!lot,started:!!lot,
   occurredAt:lot?.occurredAt??null,occurredDate:null,precision:lot?'instant':'unknown',
   reason:lot?'按仓库首笔有效面料实收计时':'本 PO 暂无面料实收'};
 });
}

export function accessoriesCovered(active:ActiveWarehouseInstructionDemand,sourceIds:string[],lineIds:string[],lots:StockLot[],
 work:WarehouseReceiptWorkItem[],instructionIds?:string[]){
 if(!sourceIds.length)return false;
 const stock=stockOptions(lots,active,()=>true);
 return sourceIds.every(id=>{
  const binding=active.demand.rows.filter(row=>row.sourceMaterialId===id);
  if(binding.length!==1||instructionIds&&!instructionIds.includes(binding[0]!.instructionMaterialId))return false;
  const allocated=stock.get(binding[0]!.instructionMaterialId);
  const rows=work.filter(item=>item.materialId===id);
  if(allocated)return mixedStockReady(active,binding[0]!.instructionMaterialId,allocated,rows);
  // A shared purchase covers the order once. Otherwise every PO has its
  // own requirement, with no cross-colour offset or duplicate credit.
  const required=binding[0]!.lineIds??lineIds;
  const covered=rows.length===1&&rows[0]!.lineId===null||
   required.length>0&&rows.length===required.length&&required.every(id=>rows.some(row=>row.lineId===id));
  return covered&&rows.every(row=>row.productionReceiptGap==='0');
 });
}

// Same quantity proof as preparation. Use the approved need before instruction
// publication. A shared lot's original receipt on another order never dates this one.
export async function accessoryProgress(db:PreparationDB,context:Context,facts:PreparationMaterialFact[],history:PreparationMaterialFact[]){
 const {orderId,sourceId}=context;
 if(!orderId||!sourceId)return;
 const batches=history.some(f=>f.kind==='accessories_ready'&&f.warehouseReceipt);
 const allLots=await stockLots(db,{source:sourceId});
 if(!batches&&!allLots.length)return;
 const production=await currentDevelopmentMaterialRow(db,sourceId);
 const materials:DevelopmentMaterial[]=production?.document.materials??[];
 const ids=materials.filter(m=>m.category==='辅料').map(m=>m.materialId);
 if(!ids.length)return;
 const lots=allLots.filter(l=>ids.some(id=>belongs(l.owner,sourceId,id)||l.allocations.some(a=>belongs(a,sourceId,id))));
 if(!batches&&!lots.length)return;
 const active=withPreorderReferences((await warehouseDemands(db,[orderId],'receipt')).get(orderId),facts);
 const work=(await readPurchaseReceipts(db,context,facts,history,undefined,active))
  .filter(w=>w.kind==='accessories_ready'&&ids.includes(w.materialId));
 const receipts=work.filter(w=>w.received).flatMap(w=>w.activeBatches).sort((a,b)=>Date.parse(b.occurredAt)-Date.parse(a.occurredAt));
 const allocations=lots.filter(l=>l.allocations.some(a=>a.sourceId===sourceId&&(a.held||a.issued)));
 const completed=!!active&&accessoriesCovered(active,ids,context.lines.map(l=>String(l.line_id)),lots,work);
 const movements=lots.flatMap(l=>l.events.filter(e=>e.position.sourceId===sourceId&&ids.includes(e.position.materialId)));
 const held=movements.find(e=>allocations.some(l=>l.id===e.lotId)&&['hold','issue','rebind'].includes(e.kind));
 const ref=receipts[0]?.ref??(held?{recordId:held.id,version:1}:undefined);
 const revision=movements.map(e=>e.id).sort();
 if(!ref)return {revision};
 // Never move completion forward for an extra delivery. Reconstruct the
 // first covered balance from current, corrected lots only. Manual reservations
 // have no native occurrence timestamp, even for the original order.
 // An automatic hold when the first pattern becomes effective still belongs
 // to this order's physical receipt. It did not arrive a second time.
 const automatic=new Set(['本单实收','预投到仓','原纸样用量首次生效']);
 const separate=allocations.some(l=>l.owner.sourceId!==sourceId||
  l.events.some(e=>e.position.sourceId===sourceId&&e.kind==='hold'&&!automatic.has(String(e.evidence.reason))));
 const at=completed&&!separate?receiptCompletion(work,ids):null;
 const fact:SeriesObservedFact={key:'accessories_ready',scopeRef:'whole',sourceDomain:'receiving',sourceRecordId:ref.recordId,sourceVersion:ref.version,
  completed,started:true,occurredAt:at,occurredDate:null,precision:at?'instant':'unknown',
  reason:completed?(at?'按原仓库收料记录核实':'辅料已备齐，库存留用未记录实际齐备时间'):'辅料尚未全部备齐'};
 return {revision,fact};
}

function receiptCompletion(rows:WarehouseReceiptWorkItem[],ids:string[]){
 if(ids.some(id=>!rows.some(row=>row.materialId===id)))return null;
 let latest:string|null=null;
 for(const row of rows){
  if(!row.productionRequired||!row.received)return null;
  const {unit}=row.received;
  let total:typeof row.received|null=null,at:string|null=null;
  for(const batch of [...row.activeBatches].sort((a,b)=>Date.parse(a.occurredAt)-Date.parse(b.occurredAt))){
   total=warehouseReceiptBatches(unit,[...(total?[{id:'sum',quantity:total}]:[]),{id:'lot',quantity:batch.quantity}]);
   if(!total)return null;
   if(productionReceiptGap(unit,row.productionRequired,total)==='0'){at=batch.occurredAt;break;}
  }
  if(!at)return null;
  if(!latest||Date.parse(latest)<Date.parse(at))latest=at;
 }
 return latest;
}
