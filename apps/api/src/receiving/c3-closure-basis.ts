import {createHash} from "node:crypto";
import type {PoolClient} from "pg";
import type {ClosureBasis} from "../production-platform/c3-resource-lifecycle.js";
import {readC3PackingReceiptFacts} from "./c3-garment-quality.js";
import {effectivePackingQuantity} from "./c3-packing-delivery.js";
import {readCurrentC3ClosureTotals} from "./receiving-service.js";

/** Restricted to the integrated native, single-execution route. No lookup
 * by style, no partial factory choice and no fallback to an estimated PO. */
export async function projectC3Closure(db:PoolClient,id:string):Promise<ClosureBasis|null>{
  const lines=(await db.query(`SELECT l.line_id,l.po_number,l.color,
    (SELECT sum(quantity)::int FROM digital_production_po_sizes WHERE line_id=l.line_id) AS ordered,
    c.cutting_order_id AS cut,p.production_order_id AS execution,p.operation_event_id AS dispatch,
    d.after_state->'nativeDispatch' AS basis,b.position
    FROM digital_production_po_lines l
    LEFT JOIN digital_sourcing_po_bindings b USING(production_order_id,line_id)
    LEFT JOIN cutting_orders c ON c.sourcing_case_id=b.sourcing_case_id AND c.sourcing_line_position=b.position
    LEFT JOIN sourcing_production_orders p ON p.sourcing_case_id=b.sourcing_case_id
    LEFT JOIN operation_events d ON d.event_id=p.operation_event_id AND d.action='sourcing.production.dispatch'
      AND NOT EXISTS(SELECT 1 FROM sourcing_production_exclusions x WHERE x.production_order_id=p.production_order_id)
    WHERE l.production_order_id=$1 ORDER BY l.position`,[id])).rows;
  if(!lines.length||new Set(lines.map(l=>l.line_id)).size!==lines.length||
    new Set(lines.map(l=>l.execution)).size!==1||new Set(lines.map(l=>l.cut)).size!==lines.length||
    lines.some(l=>!l.cut||!l.execution||!l.ordered||l.basis?.orderId!==id||
      !Array.isArray(l.basis?.lines)||l.basis.lines.length!==lines.length||
      !l.basis.lines.some((item:{lineId:string;position:number})=>item.lineId===l.line_id&&item.position===l.position)))return null;
  const cuts=lines.map(l=>l.cut);
  const heads=await readCurrentC3ClosureTotals(db,cuts);
  const facts=await readC3PackingReceiptFacts(db,cuts);
  const receipts=(await db.query(`SELECT r.receipt_id,r.cutting_order_id AS cut,r.receiving_batch_id AS batch,
    current_qc.event_id,correction.correction_id FROM receiving_receipts r JOIN receiving_batches b USING(receiving_batch_id)
    LEFT JOIN LATERAL(SELECT f.event_id FROM digital_production_task_events f WHERE f.resource_kind='order'
      AND f.resource_id=$2 AND f.event_kind='garment_receipt_qc' AND f.payload->>'receiptId'=r.receipt_id::text
      ORDER BY f.recorded_at DESC,f.event_id DESC LIMIT 1) current_qc ON true
    LEFT JOIN LATERAL(SELECT correction_id FROM receiving_receipt_corrections WHERE receipt_id=r.receipt_id
      ORDER BY created_at DESC,correction_id DESC LIMIT 1) correction ON true
    WHERE r.cutting_order_id=ANY($1::uuid[]) AND b.deleted_at IS NULL ORDER BY r.receipt_id`,[cuts,id])).rows;
  if(!receipts.length||receipts.length!==facts.length||new Set(facts.map(r=>r.receiptId)).size!==facts.length||
    receipts.some(r=>!facts.some(f=>f.receiptId===r.receipt_id&&f.cuttingOrderId===r.cut&&f.orderId===id&&
      f.productionId===lines[0].execution&&lines.some(l=>l.cut===r.cut&&l.line_id===f.lineId))))return null;
  const work=(await db.query(`SELECT r.rework_order_id,r.rework_no,r.source_receiving_batch_id,r.status,r.version,r.rework_quantity,
    (SELECT count(*)::int FROM rework_wage_items w WHERE w.rework_order_id=r.rework_order_id) wages
    FROM rework_orders r WHERE r.source_receiving_batch_id=ANY($1::uuid[]) AND status<>'deleted'
    ORDER BY r.rework_order_id`,[receipts.map(r=>r.batch)])).rows;
  const state=(await db.query(`SELECT c.source_revision,clock_timestamp() AS now,
    EXISTS(SELECT 1 FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
      WHERE a.production_order_id=o.production_order_id AND t.state NOT IN ('completed','cancelled')) AS pending
    FROM digital_production_orders o LEFT JOIN digital_order_closures c USING(production_order_id)
    WHERE o.production_order_id=$1`,[id])).rows[0];
  if(!state||state.pending)return null;
  const outstanding:string[]=[];
  for(const line of lines){
    const own=facts.filter(r=>r.cuttingOrderId===line.cut);
    const head=heads.find(h=>h.cuttingOrderId===line.cut);
    if(Boolean(own.length)!==Boolean(head))return null;
    const qty=own.reduce((s,r)=>s+r.quantity,0),packed=head?.packingQuantity??0;
    if(qty!==(head?.receivedQuantity??0))return null;
    const label=line.po_number+" "+line.color+"：";
    const inspected=own.reduce((s,r)=>s+(r.qualifiedQuantity===null?0:r.quantity),0);
    const qualified=own.reduce((s,r)=>s+(r.qualifiedQuantity??0),0);
    if(effectivePackingQuantity(packed,qty,{receivedQuantity:qty,inspectedQuantity:inspected,qualifiedQuantity:qualified})===null)
      outstanding.push(label+"有效合格"+qualified+"，原装箱"+packed+"的交付数量待核对");
    for(const r of own)if(r.quantity>0&&r.qualifiedQuantity===null)
      outstanding.push("到仓批次"+r.receiptId.slice(-6)+"：到仓质检尚未完成或原数量已更正");
    if(qty<line.ordered)outstanding.push(label+"实收"+qty+"，订购"+line.ordered+"，未到足量");
    if(!own.length)outstanding.push(label+"尚无原收货事实");
    if(packed<line.ordered)outstanding.push(label+"装箱"+packed+"，少于订购"+line.ordered);
    if(head&&head.documentQuantity!==qty&&!head.receivingResolution)outstanding.push(label+"原收货差异待处理");
    if(packed!==qty&&!head?.packingResolution)outstanding.push(label+"原装箱差异待处理");
    const orders=work.filter(w=>receipts.some(r=>r.cut===line.cut&&r.batch===w.source_receiving_batch_id));
    for(const w of orders)if(!["completed","cancelled"].includes(w.status))
      outstanding.push(label+"原返工"+(w.rework_no??w.rework_order_id)+"未完成");
    if(head&&head.defectiveQuantity>0&&!orders.some(w=>w.status==="completed"))
      outstanding.push(label+"原次品"+head.defectiveQuantity+"，未见已完成返工依据");
  }
  const revision=createHash("sha256").update(JSON.stringify({lines,receipts,heads,work,closed:state.source_revision})).digest("hex");
  return {orderId:id,revision,businessTime:state.now.toISOString(),outstanding,canClose:!state.source_revision&&outstanding.length>0};
}
