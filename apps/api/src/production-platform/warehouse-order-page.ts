import {businessNow} from '../acceptance-clock/business-time.js';
import {historicalFabricReceipts,purchaseIssues} from './preparation-prior-purchases.js';
import {projectWarehouseIssueAllocation} from './warehouse-issue-allocation.js';
import type {Pool,PoolClient} from 'pg';
import type {WarehouseFabricStock,WarehouseOrderItem,WarehouseOrderPage,WarehouseReceiptPageQuery} from '@dx-rework/contracts/production-readiness';
import {quotationAmount} from '@dx-rework/contracts/digital-quotation';
import {isRootActor} from '../access/business-authority.js';
import type {TrustedActorContext} from '../tools/repositories.js';
import {productionReceiptGap} from './warehouse-material-balance.js';
import {belongs,stockLots,stockProduct,stockUnits} from './accessory-stock.js';
import {projectDevelopmentRushResources} from './development-order-rush.js';
import {readTechnicalTaskListPage} from './journey-selection-access.js';
import {sourcedInstructionMaterialId} from './warehouse-instruction-demand.js';
import {ledgerForMaterialIssue,materialIssuesOnScope,type MaterialIssueEvent} from './warehouse-material-issue.js';
import {priorWarehouseReceipts} from './warehouse-receipt-projection.js';
import {warehouseReceiptScopes,type WarehouseOrderScope} from './warehouse-receipt-page.js';

type Row=WarehouseOrderItem&{keywords:string[];at:number};
type Assignment={id:string;order_id:string;task_kind:'warehouse_preshrink'|'warehouse_dispatch';done:boolean;
 created_at:Date;style:string;lines:WarehouseOrderScope['scope']['lines']};
const labels=(lines:Assignment['lines'])=>lines.map(line=>[line.poNumber??line.formalStyleNo??line.temporaryStyleNo,line.color].filter(Boolean).join(' · '));
const aliases=(lines:Assignment['lines'])=>lines.flatMap(line=>[line.formalStyleNo??'',line.temporaryStyleNo??'']);
const orderLabel=({scope,orderNumber}:WarehouseOrderScope)=>orderNumber??scope.order_number??scope.source_style_no??'未编号';

async function snapshot<T>(pool:Pool,read:(db:PoolClient)=>Promise<T>){
 const db=await pool.connect();
 try{
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const result=await read(db);
  await db.query('COMMIT');
  return result;
 }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
}

// A technical task grants its original task link, never another operator's receipt or stock details.
async function warehouseTasks(db:PoolClient,actor:TrustedActorContext){
 const {ids}=await readTechnicalTaskListPage(db,actor,1,'orders');
 if(!ids.length)return [];
 return (await db.query<Assignment>(`SELECT t.task_id AS id,a.production_order_id AS order_id,a.task_kind,t.state='completed' AS done,
 t.created_at,o.design_style_no AS style,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('poNumber',po.po_number,'color',po.color,
 'formalStyleNo',po.formal_style_no,'temporaryStyleNo',po.temporary_style_no) ORDER BY po.position)
 FROM digital_production_po_lines po WHERE po.production_order_id=a.production_order_id),'[]'::jsonb) AS lines
 FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
 JOIN digital_production_orders o ON o.production_order_id=a.production_order_id
 WHERE t.task_id=ANY($1::uuid[]) ORDER BY (t.state='completed'),t.created_at DESC,t.task_id DESC`,[ids])).rows;
}

function scopes(db:PoolClient,actor:TrustedActorContext){
 // A Root without a warehouse assignment retains the existing native task scope only.
 if(isRootActor(actor)&&!actor.actorRoles.some(role=>role==='warehouse_receiver'||role==='warehouse_supervisor'))return [];
 return warehouseReceiptScopes(db,actor,true);
}

type StockForOrder={held:string[];otherLots:{materialId:string;lineId:string|null;sku:string;quantity:bigint}[]};
async function stockBySource(db:PoolClient,groups:WarehouseOrderScope[]){
 const sources=new Set(groups.flatMap(group=>group.scope.source_id?[group.scope.source_id]:[]));
 const bySource=new Map<string,StockForOrder>();
 if(sources.size)for(const lot of await stockLots(db,{source:[...sources]})){
  for(const a of lot.allocations){
   if(!sources.has(a.sourceId)||(!a.held&&!a.issued))continue;
   const stock:StockForOrder=bySource.get(a.sourceId)??{held:[],otherLots:[]};
   if(a.held)stock.held.push(`${lot.product.name} ${quotationAmount(a.held)} ${lot.product.unit}`);
   // Own receipts are already in the gross receipt figure. Count only stock
   // from another origin actually reserved or issued against this material.
   if(!belongs(lot.owner,a.sourceId,a.materialId))stock.otherLots.push({
    materialId:a.materialId,lineId:a.lineId,sku:lot.product.sku,quantity:a.issued+(lot.valid?a.held:0n)});
   bySource.set(a.sourceId,stock);
  }
 }
 return bySource;
}

function hasReceiptGap({scope,items}:WarehouseOrderScope,stock?:StockForOrder){
 return items.some(item=>{
  const gap=item.kind==='accessories_ready'?item.productionReceiptGap:
   productionReceiptGap(item.basis.unit,item.productionRequired,item.received);
  if(!gap||gap==='0')return false;
  if(!stock?.otherLots.length||item.kind!=='accessories_ready')return true;
  const material=scope.development?.materials.find(m=>m.materialId===item.materialId);
  const product=material&&stockProduct(material);
  if(!product||product.purchase!==item.basis.unit)return true;
  const covered=stock.otherLots.filter(l=>l.materialId===item.materialId&&l.sku===product.sku&&
   (!item.lineId||l.lineId===item.lineId)).reduce((sum,l)=>sum+l.quantity,0n);
  return covered<stockUnits(gap,product);
 });
}

// An order remains open through partial receipts and partial dispatches.
// Only original dispatch completion can close a shipment, never receipt alone.
export function warehouseOrderResult(rows:Row[],input:WarehouseReceiptPageQuery):WarehouseOrderPage{
 const query=input.search.toLowerCase();
 const result=rows.filter(row=>{
  const complete=row.dispatch?.done===true&&row.preshrink?.done!==false&&row.receiptComplete!==false&&!row.held.length;
  return complete===(input.status==='completed')&&(!query||
   [row.number,...row.po,...row.held,...row.keywords].some(word=>word.toLowerCase().includes(query)));
 });
 result.sort((a,b)=>Number(Boolean(b.orderRush))-Number(Boolean(a.orderRush))||b.at-a.at||a.resource.id.localeCompare(b.resource.id));
 const offset=(input.page-1)*15;
 const items=result.slice(offset,offset+15).map(({resource,number,po,colors,recentReceipts,orderRush,receiptComplete,receipts,hasReceiptHistory,held,hasMaterials,preshrink,dispatch})=>({
  resource,number,po,receiptComplete,receipts,held,hasMaterials,...(hasReceiptHistory?{hasReceiptHistory}:{}),
  ...(colors?.length?{colors}:{}),...(recentReceipts?.length?{recentReceipts}:{}),
  ...(orderRush?{orderRush}:{}),...(preshrink?{preshrink}:{}),...(dispatch?{dispatch}:{})
 }));
 return {page:input.page,total:result.length,items};
}

export function warehouseOrderPage(pool:Pool,actor:TrustedActorContext,input:WarehouseReceiptPageQuery){
 return snapshot(pool,async db=>{
  const tasks=await warehouseTasks(db,actor);
  const groups=await scopes(db,actor);
  const stock=await stockBySource(db,groups),rows=new Map<string,Row>();
  for(const group of groups){
   const {resource,scope,items,history}=group;
   const allocation=scope.source_id?stock.get(scope.source_id):undefined,held=allocation?.held;
   if(!items.length&&!held&&!scope.order_id&&!history.length)continue;
   // Unquantified historical receipts are neither proof of a shortage nor proof of full receipt.
   const remaining=items.map(item=>item.balance.procurementRemaining);
   const receiptComplete=hasReceiptGap(group,allocation)?false:!remaining.length?(held?true:null):remaining.some(amount=>amount!==null&&Number(amount)>0)
    ?false:remaining.every(amount=>amount==='0')?true:null;
   const prior=priorWarehouseReceipts(history,items,scope.lines);
   // Use the same authorized, correction-aware batches as the receipt panel.
   // Technical task access alone never grants the order's material history.
   const current=items.flatMap(item=>{
    const batches=item.cutover?item.reconciliation?.activeBatches??[]:item.activeBatches;
    return batches.map(batch=>({...batch,name:item.name}));
   });
   const seen=new Set<string>();
   const recentReceipts=[...current,...prior].filter(batch=>{
    // An original delivery can carry distinct quantities for several materials.
    const key=JSON.stringify([batch.ref.recordId,batch.ref.version,'quantityRowKey' in batch?batch.quantityRowKey:null]);
    if(seen.has(key))return false;
    seen.add(key);
    return true;
   }).sort((a,b)=>Date.parse(b.occurredAt)-Date.parse(a.occurredAt)).slice(0,3)
    .map(({name,quantity,occurredAt})=>({name,quantity,occurredAt}));
   rows.set(resource.kind+resource.id,{resource,number:orderLabel(group),po:labels(scope.lines),recentReceipts,
    colors:scope.lines.map(line=>({color:line.color,quantity:line.orderQuantity})),
    keywords:[scope.order_number??'',scope.source_style_no??'',scope.customer_code??'',...aliases(scope.lines),
     ...items.flatMap(item=>[item.name,item.supplier??'']),...prior.map(batch=>batch.name)],
    at:history.reduce((at,item)=>Math.max(at,Date.parse(item.recordedAt)),0),hasMaterials:true,
    receipts:items.length,...(prior.length?{hasReceiptHistory:true}:{}),receiptComplete,held:held??[]});
  }
  for(const task of tasks){
   const key='order'+task.order_id;
   const row:Row=rows.get(key)??{resource:{kind:'order',id:task.order_id},number:task.style,po:labels(task.lines),
    keywords:aliases(task.lines),at:0,hasMaterials:false,receipts:0,receiptComplete:null,held:[]};
   row.at=Math.max(row.at,task.created_at.getTime());
   row[task.task_kind==='warehouse_dispatch'?'dispatch':'preshrink']??={taskId:task.id,done:task.done};
   rows.set(key,row);
  }
  return warehouseOrderResult(await projectDevelopmentRushResources(db,[...rows.values()]),input);
 });
}

/** Physical fabric left on an assigned order, never a claim against the shared accessory ledger. */
export function warehouseFabricStock(pool:Pool,actor:TrustedActorContext){
 return snapshot(pool,async db=>{
  const groups=await warehouseReceiptScopes(db,actor,true);
  const ids=groups.flatMap(group=>group.scope.order_id?[group.scope.order_id]:[]);
  const events=new Map<string,MaterialIssueEvent[]>();
  if(ids.length)for(const event of (await db.query<MaterialIssueEvent&{resource_id:string}>(`
   SELECT resource_id,occurred_at,payload FROM digital_production_task_events
   WHERE resource_kind='order' AND resource_id=ANY($1::uuid[]) AND event_kind='bulk_materials_dispatched'
   ORDER BY recorded_at,event_id`,[ids])).rows){
   const list=events.get(event.resource_id)??[];
   list.push(event);events.set(event.resource_id,list);
  }
  const result:WarehouseFabricStock[]=[],asOf=businessNow().toISOString();
  for(const group of groups){
   const {scope,items,history}=group;
   for(const {basis,name,supplier,movements} of historicalFabricReceipts(history,items,asOf)){
    if(!scope.development||scope.development.materials.some(m=>m.materialId===basis.materialId))continue;
    const issues=scope.order_id&&scope.source_id?purchaseIssues(events.get(scope.order_id)??[],basis,
     sourcedInstructionMaterialId(scope.order_id,scope.source_id,basis.materialId)):[];
    const ledger=projectWarehouseIssueAllocation(basis.unit,movements,issues);
    if(ledger&&ledger.available.quantity!=='0')result.push({order:orderLabel(group),material:name,supplier,
     po:scope.lines.find(line=>line.lineId===basis.lineId)?.poNumber??null,
     remaining:ledger.available.quantity,unit:ledger.available.unit});
   }
   for(const item of items){
    if(item.kind!=='fabric_receipt'||!item.received)continue;
    const issues=scope.order_id&&scope.source_id?materialIssuesOnScope(events.get(scope.order_id)??[],
     sourcedInstructionMaterialId(scope.order_id,scope.source_id,item.materialId),item.basis):[];
    const ledger=ledgerForMaterialIssue(item,history,issues);
    if(!ledger||ledger.available.quantity==='0')continue;
    result.push({order:orderLabel(group),material:item.name,supplier:item.supplier,
     po:scope.lines.find(line=>line.lineId===item.lineId)?.poNumber??null,
     remaining:ledger.available.quantity,unit:ledger.available.unit});
   }
  }
  return result;
 });
}
