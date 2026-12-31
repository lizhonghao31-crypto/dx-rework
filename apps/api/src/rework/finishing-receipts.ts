import {backfillDateSql} from '../receiving/receiving-date.js';
import {garmentStyleImages} from '../production-platform/garment-receipt-source.js';
import {receiptWorkStage} from './receipt-work-stage.js';
import type {Pool,PoolClient} from 'pg';
import type {FinishingReceipt,ReceiptDirectoryQuery} from '@dx-rework/contracts/production-readiness';
import {acceptanceBusinessContext} from '../acceptance-clock/business-time.js';
import {ApplicationError} from '../platform/errors.js';
import {receiptTime} from '../production-platform/receiving-summary.js';
import {readNativeReceiptExceptions} from '../receiving/native-receipt-qualification.js';

// Read the factory from this receipt's effective dispatch, never the PO's
// latest contract or another receipt on the same delivery note.
const origin=`
  JOIN receiving_batches b USING(receiving_batch_id)
  JOIN operation_events event ON event.event_id=r.operation_event_id
  LEFT JOIN digital_production_child_lines l ON l.module='receiving' AND l.child_id=r.receipt_id
  LEFT JOIN digital_production_po_lines p ON p.production_order_id=l.production_order_id AND p.line_id=l.line_id
  LEFT JOIN digital_production_orders source_order ON source_order.production_order_id=l.production_order_id
  LEFT JOIN app_users merchandiser ON merchandiser.id=source_order.primary_merchandiser_id
  LEFT JOIN sourcing_effective_receipt_links original ON original.receipt_id=r.receipt_id
  LEFT JOIN sourcing_production_factory_orders factory ON factory.production_order_id=original.production_order_id
    AND factory.factory_decision_id IS NOT DISTINCT FROM original.factory_decision_id
  LEFT JOIN LATERAL(SELECT actual_quantity FROM receiving_receipt_corrections WHERE receipt_id=r.receipt_id
    ORDER BY created_at DESC,correction_id DESC LIMIT 1)c ON true`;
const live=`b.deleted_at IS NULL AND coalesce(c.actual_quantity,r.actual_quantity)>0`;

export async function finishingSource(db:Pick<PoolClient,'query'>,batchId:string,receiptId:string,resuming=false){
 const rows=(await db.query<{supplier_id:string|null;quantity:number;po_number:string|null;color:string|null;received_at:Date;received_date:string|null;after_state:Record<string,unknown>|null}>(`
   SELECT factory.supplier_id,coalesce(c.actual_quantity,r.actual_quantity)::int quantity,p.po_number,p.color,r.received_at,${backfillDateSql('r','event')} received_date,event.after_state
   FROM receiving_receipts r ${origin} WHERE r.receiving_batch_id=$1 AND r.receipt_id=$2 AND ${resuming?'b.deleted_at IS NULL':live}`,[batchId,receiptId])).rows;
 if(rows.length!==1||!resuming&&(await readNativeReceiptExceptions(db,{batchIds:[batchId]})).some(row=>row.receiptId===receiptId))
   throw new ApplicationError('CONFLICT','原实收或对应的工厂范围已变化，请刷新原记录',409);
 return {...rows[0]!,time:receiptTime(rows[0]!.received_at,rows[0]!.received_date?{backfilled:true,receivedDate:rows[0]!.received_date}:rows[0]!.after_state)};
}

export async function finishingReceipts(pool:Pool,actorId:string,input:ReceiptDirectoryQuery){
 const db=await pool.connect();
 try{
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const rows=await db.query(`SELECT r.receipt_id,b.receiving_batch_id,b.style_no,p.po_number,p.color,
    merchandiser.display_name AS merchandiser_name,factory.supplier_name_snapshot AS factory_name,r.received_at,${backfillDateSql('r','event')} received_date,event.after_state,
    coalesce(c.actual_quantity,r.actual_quantity)::int quantity,w.rework_order_id,w.rework_no,
    w.created_by=$1 AS own,w.status,w.rework_kind,rework_receipt_identity(w) AS bound
   FROM receiving_receipts r ${origin}
   LEFT JOIN rework_orders w ON w.source_receiving_batch_id=b.receiving_batch_id
    AND w.status NOT IN ('cancelled','deleted')
    AND (rework_receipt_identity(w) IS NULL OR rework_receipt_identity(w)=r.receipt_id)
   WHERE b.deleted_at IS NULL AND (w.rework_order_id IS NOT NULL OR coalesce(c.actual_quantity,r.actual_quantity)>0)
     AND ($2='' OR EXISTS (SELECT 1 FROM unnest(ARRAY[b.style_no,r.style_no,source_order.design_style_no,source_order.customer_code,p.po_number,p.color,factory.supplier_name_snapshot,w.rework_no]) term
       WHERE strpos(lower(term),lower($2))>0))
     AND ($3='all' OR ($3='open')=(w.rework_order_id IS NULL OR w.status='draft'))
     AND ($4::uuid IS NULL OR EXISTS(SELECT 1 FROM acceptance_sla_clock_resources a
       WHERE a.scenario_id=$4 AND a.resource_kind='order' AND a.resource_id=l.production_order_id))
   ORDER BY r.received_at DESC,r.receipt_id DESC`,[actorId,input.search,input.status,acceptanceBusinessContext()?.scenarioId??null]);
  const unbound=rows.rows.filter(r=>!r.rework_order_id);
  const invalid=new Set((await readNativeReceiptExceptions(db,{batchIds:[...new Set<string>(unbound.map(row=>row.receiving_batch_id))]})).map(row=>row.receiptId));
  const selected=rows.rows.filter(row=>!invalid.has(row.receipt_id));
  const page=selected.slice((input.page-1)*15,input.page*15);
  const images=await garmentStyleImages(db,page.map(row=>row.receipt_id));
  const items=page.map((row):FinishingReceipt=>({
   receiptId:row.receipt_id,batchId:row.receiving_batch_id,styleNo:row.style_no,poNumber:row.po_number,color:row.color,
   merchandiserName:row.merchandiser_name,sourceImageAttachmentId:images.get(row.receipt_id)??null,
   factoryName:row.factory_name,quantity:row.quantity,...receiptTime(row.received_at,row.received_date?{backfilled:true,receivedDate:row.received_date}:row.after_state),
   work:row.rework_order_id?{stage:receiptWorkStage(row.rework_kind,row.status),orderId:row.rework_order_id,number:row.rework_no,kind:row.rework_kind,
     canResume:row.status==='draft'&&row.own&&row.rework_kind==='inhouse_finishing',wholeBatch:!row.bound}:null
  }));
  await db.query('COMMIT');
  return {items,page:input.page,total:selected.length};
 }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
}
