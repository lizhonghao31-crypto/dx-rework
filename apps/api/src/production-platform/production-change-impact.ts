import type {DevelopmentSheet} from '@dx-rework/contracts/digital-development';
import {stockLots,stockUsage} from './accessory-stock.js';
import {createHash} from 'node:crypto';
import {businessNow} from '../acceptance-clock/business-time.js';
import {currentPreparationMaterials,preparationContext,preparationMaterialHistory,type PreparationDB} from './preparation-material-repository.js';
import {readPurchaseReceipts} from './purchase-receipts.js';
import {readPriorPurchases} from './preparation-prior-purchases.js';
import {instructionExecutionRevision} from './instruction-execution-scope.js';

// Original warehouse movements are evidence, never a request to reverse stock.
// Bind the visible material preview to concurrent approvals and real cut records.
export async function productionImpact(db:PreparationDB,sourceId:string,orderId:string|null):Promise<Pick<NonNullable<DevelopmentSheet['productionChange']>,'preview'|'purchases'|'inventory'|'hasCut'|'hasApproval'>>{
 if(!orderId)return {};
 const context=await preparationContext(db,{kind:'order',id:orderId});
 const history=await preparationMaterialHistory(db,context);
 const current=currentPreparationMaterials(history,orderId);
 const handover=current.find(row=>row.kind==='design_handover'&&row.scopeRef==='whole');
 const asOf=businessNow().toISOString();
 const receipts=handover?await readPurchaseReceipts(db,context,current,history,asOf):[];
 const lots=await stockLots(db,{source:sourceId});
 const purchases=handover?await readPriorPurchases(db,orderId,history,handover,asOf,receipts,lots):[];
 const basis=await instructionExecutionRevision(db,{productionOrderId:orderId,sourceId});
 const cut=(await db.query(`SELECT c.cutting_order_id,c.actual_cut_count::int AS quantity FROM current_cutting_records c
  JOIN digital_production_child_lines l ON l.child_id=c.cutting_order_id
  WHERE l.module='cutting' AND l.production_order_id=$1 ORDER BY c.cutting_order_id`,[orderId])).rows;
 const investments=current.filter(f=>f.kind==='design_handover'||f.kind==='material_investment').map(f=>[f.recordId,f.version]).sort();
 const movements=(await db.query(`SELECT f.fact_id FROM digital_factory_facts f JOIN digital_factory_routes r USING(preparation_id)
   WHERE r.production_order_id=$1 AND f.kind IN ('工艺发出','工艺回仓','仓库实际发厂') ORDER BY f.fact_id`,[orderId])).rows;
 const stock=lots.flatMap(l=>l.events.filter(e=>e.position.sourceId===sourceId).map(e=>e.id)).sort();
 const inventory=stockUsage(lots,sourceId).map(({materialId,unit,held,issued})=>({materialId,unit,held,issued}));
 const preview=createHash('sha256').update(JSON.stringify([basis,cut,investments,purchases,movements,...stock])).digest('hex');
 return {preview,purchases,...(inventory.length?{inventory}:{}),hasCut:cut.some(row=>row.quantity>0),hasApproval:basis.approvals.length>0};
}
