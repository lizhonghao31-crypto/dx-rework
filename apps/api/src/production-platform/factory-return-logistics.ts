import {slaApplications,slaApplicationsByOrder,appliedSlaWindow,type SlaApplication} from './sla-applied-window.js';
import {OrderTimePlanRepository,type StoredOrderTimePlan} from './order-time-plan-repository.js';
import {orderTimeRule} from '@dx-rework/contracts/order-time-plan';
import {shiftFixedTimeline} from './fixed-timeline-targets.js';
import {receiptTime} from './receiving-summary.js';
import {firstEffectiveReceipt} from './first-effective-receipt.js';
import type {Pool,PoolClient} from 'pg';
import {validateDigitalSlaSnapshot,type DigitalSlaSnapshot} from '@dx-rework/contracts/digital-sla';
/** Read original factory shipments. A business date is a range, never an actual midnight instant. */
export async function factoryReturnLogistics(db:Pick<Pool|PoolClient,'query'>,orderId:string,now=new Date()){
 const snapshot=(await db.query('SELECT * FROM digital_sla_order_snapshots WHERE production_order_id=$1 ORDER BY revision LIMIT 1',[orderId])).rows[0];
 const base=snapshot?validateDigitalSlaSnapshot({ruleVersion:snapshot.rule_version,parameters:snapshot.parameters_json}):null,applications=snapshot?await slaApplications(db,orderId):[];
 const rows=(await db.query(`SELECT s.production_order_id,s.factory_decision_id,s.shipped_on::text AS shipped_on,s.operation_event_id,p.supplier_name_snapshot,
 (SELECT jsonb_agg(jsonb_build_object('id',receipt.receipt_id,'receivedAt',receipt.received_at,'afterState',event.after_state)) FROM sourcing_effective_receipt_links received JOIN receiving_receipts receipt USING(receipt_id)
 JOIN receiving_batches batch USING(receiving_batch_id) JOIN operation_events event ON event.event_id=receipt.operation_event_id
 LEFT JOIN LATERAL(SELECT actual_quantity FROM receiving_receipt_corrections correction WHERE correction.receipt_id=receipt.receipt_id ORDER BY correction.created_at DESC,correction.correction_id DESC LIMIT 1) correction ON true
 WHERE received.production_order_id=s.production_order_id AND received.factory_decision_id IS NOT DISTINCT FROM s.factory_decision_id
 AND batch.deleted_at IS NULL AND coalesce(correction.actual_quantity,receipt.actual_quantity)>0) AS effective_received
 FROM digital_production_child_links link JOIN sourcing_production_shipments s ON s.production_order_id=link.child_id
 JOIN sourcing_production_factory_orders p ON p.production_order_id=s.production_order_id AND p.factory_decision_id IS NOT DISTINCT FROM s.factory_decision_id
 WHERE link.module='production' AND link.production_order_id=$1 ORDER BY s.shipped_on,s.production_order_id,s.factory_decision_id`,[orderId])).rows;
 if(!rows.length)return [];
 const plans=await new OrderTimePlanRepository(db).shipmentPlans(orderId);
 return rows.map(r=>{
  const estimate=shipmentEstimate(r,plans.get(r.operation_event_id),base,applications,snapshot?.snapshot_id);
  const delivery=firstEffectiveReceipt((r.effective_received??[]).map((row:{id:string;receivedAt:string;afterState:Record<string,unknown>|null})=>({id:row.id,...receiptTime(row.receivedAt,row.afterState)})));
  return {...estimate,productionId:r.production_order_id as string,factoryDecisionId:r.factory_decision_id as string|null,supplierName:r.supplier_name_snapshot as string,
   firstReceivedAt:delivery.occurred.precision==='instant'?delivery.occurred.at:null,firstReceivedDate:delivery.occurred.precision==='date'?delivery.occurred.date:null,hasReceived:delivery.delivered,shippedOn:r.shipped_on as string,dispatchPrecision:'date' as const,actualDispatchedAt:null,
   estimateExpired:!!estimate.arrivalRange&&!delivery.delivered&&now.getTime()>=Date.parse(estimate.arrivalRange.toExclusive),evidence:`sourcing_production_shipments:${r.operation_event_id}`};
 });
}

type Shipment={operation_event_id:string;shipped_on:string};
function shipmentEstimate(r:Shipment,plan:StoredOrderTimePlan|undefined,base:DigitalSlaSnapshot|null,applications:SlaApplication[],snapshotId?:string){
  const windowKey=`logistics:${r.operation_event_id}`,applied=base?appliedSlaWindow(base,'return_logistics',windowKey,applications):null,value=applied?.snapshot.parameters.return_logistics?.value;
  const rule=plan&&orderTimeRule(plan.input.plan,'return_logistics')?.rule;
  // An explicit pending duration must not fall back to another estimate.
  const forecast=rule?.kind==='forecast'?rule:null;
  const minutes=forecast?forecast.minutes:value?.kind==='estimate'?value.minutes:null;
  const calendar=forecast?forecast.calendar:'continuous';
  const start=Date.parse(`${r.shipped_on}T00:00:00+08:00`);
  const from=minutes===null||calendar===null?null:shiftFixedTimeline(new Date(start).toISOString(),minutes,calendar);
  // The last instant of the shipping day may have a different working calendar
  // from the following midnight. Preserve the exclusive range endpoint.
  const until=minutes===null||calendar===null?null:new Date(Date.parse(shiftFixedTimeline(new Date(start+86400000-1).toISOString(),minutes,calendar))+1).toISOString();
  return {windowKey,estimatedMinutes:minutes,arrivalRange:from&&until?{fromInclusive:from,toExclusive:until}:null,
   snapshotId:forecast&&plan?plan.id:applied?.snapshotId??snapshotId??null};
}

/** Same shipment and frozen rule as the factory panel. Read just this authorized
 * page in bulk. Receipt status belongs to the individual PO/cut, not the factory. */
export async function warehouseShipmentEstimates(db:Pick<PoolClient,'query'>,orderIds:readonly string[]){
 if(!orderIds.length)return [];
 const {rows}=await db.query<Shipment&{master_id:string;production_order_id:string;factory_decision_id:string|null}>(`
  SELECT link.production_order_id AS master_id,s.production_order_id,s.factory_decision_id,s.shipped_on::text,s.operation_event_id
  FROM digital_production_child_links link JOIN sourcing_production_shipments s ON s.production_order_id=link.child_id
  WHERE link.module='production' AND link.production_order_id=ANY($1::uuid[])`,[orderIds]);
 if(!rows.length)return [];
 const shipped=[...new Set(rows.map(row=>row.master_id))];
 const plans=await new OrderTimePlanRepository(db).shipmentPlans(shipped);
 const snapshots=await db.query(`SELECT DISTINCT ON (production_order_id) production_order_id,rule_version,parameters_json,snapshot_id
  FROM digital_sla_order_snapshots WHERE production_order_id=ANY($1::uuid[]) ORDER BY production_order_id,revision`,[shipped]);
 const bases=new Map(snapshots.rows.map(row=>[row.production_order_id,validateDigitalSlaSnapshot({ruleVersion:row.rule_version,parameters:row.parameters_json})]));
 const applications=await slaApplicationsByOrder(db,shipped);
 return rows.map(row=>{
  const base=bases.get(row.master_id)??null;
  const {arrivalRange}=shipmentEstimate(row,plans.get(row.operation_event_id),base,applications.get(row.master_id)??[]);
  return {orderId:row.master_id,productionId:row.production_order_id,factoryDecisionId:row.factory_decision_id,shippedOn:row.shipped_on,arrivalRange};
 });
}
