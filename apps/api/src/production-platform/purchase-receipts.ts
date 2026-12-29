import type {PreparationMaterialFact,WarehouseReceiptWorkItem} from '@dx-rework/contracts/production-readiness';
import {businessNow} from '../acceptance-clock/business-time.js';
import type {preparationContext,PreparationDB} from './preparation-material-repository.js';
import {deriveWarehouseReceiptWork,warehouseReceiptCommonView} from './warehouse-receipt-projection.js';
import {readWarehouseCutover,warehouseCutoverResources,warehouseCutoverScopesCurrent} from './warehouse-receipt-cutover-repository.js';
import {readWarehouseReceiptReconciliations,reconciliationResourceKey} from './warehouse-receipt-reconciliation-repository.js';

// The caller has already authorized and read this order. Reuse its exact
// snapshot, including the original source of a converted pre-order.
export async function readPurchaseReceipts(db:PreparationDB,ctx:Awaited<ReturnType<typeof preparationContext>>,
 facts:PreparationMaterialFact[],history:PreparationMaterialFact[],asOf=businessNow().toISOString(),
 demand?:Parameters<typeof deriveWarehouseReceiptWork>[2]):Promise<WarehouseReceiptWorkItem[]>{
 if(!history.some(f=>f.kind==='material_investment'&&f.investmentScopeBasis))return [];
 const subject=ctx.orderId?{kind:'order' as const,id:ctx.orderId}:{kind:'source' as const,id:ctx.sourceId!};
 const cutover=await readWarehouseCutover(db,subject,ctx.sourceId);
 const resources=warehouseCutoverResources(subject,ctx.sourceId);
 const links=cutover?await readWarehouseReceiptReconciliations(db,resources):null;
 const lines=ctx.lines.map(l=>({lineId:String(l.line_id),color:String(l.color),orderQuantity:Number(l.order_quantity)}));
 const work=deriveWarehouseReceiptWork({history,facts,lines},asOf,demand,
  links?resources.flatMap(r=>links.get(reconciliationResourceKey(r))??[]):undefined);
 if(!cutover)return work;
 const current=warehouseCutoverScopesCurrent(work,cutover);
 return work.map(row=>row.kind==='fabric_receipt'?{...warehouseReceiptCommonView(row,current),
  cutover:{generation:cutover.generation,mode:current?cutover.mode:'safe_read'}}:row);
}
