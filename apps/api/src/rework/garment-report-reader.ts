import type { Pool } from 'pg';

type DB=Pick<Pool,'query'>;

// This is the submitted rework's immutable event, not the latest QC for the
// receipt. An ID in the event alone is not a physical attachment binding.
const submittedGarmentReport = `
  FROM digital_production_task_events q
  JOIN receiving_receipts receipt ON receipt.receipt_id::text=q.payload->>'receiptId'
  JOIN rework_orders r ON r.source_garment_qc_event_id=q.event_id
    AND r.source_receiving_batch_id=receipt.receiving_batch_id
  JOIN attachments a ON a.entity_type='digital_garment_receipt_qc'
    AND a.entity_id=q.event_id::text AND q.payload->'attachmentIds' ? a.attachment_id::text
  WHERE q.event_kind='garment_receipt_qc' AND q.resource_kind='order'
    AND r.rework_kind='qc_rework' AND r.submitted_at IS NOT NULL AND r.status<>'deleted'
    AND a.status='ready' AND a.mime_type IN ('image/jpeg','image/png','image/webp')`;

export async function readSubmittedGarmentReport(db:DB, orderId:string, eventId:string) {
  const result=await db.query<{
    attachment_id:string; original_filename:string; mime_type:string; entity_type:'digital_garment_receipt_qc';
  }>(`SELECT a.attachment_id,a.original_filename,a.mime_type,a.entity_type ${submittedGarmentReport}
    AND q.event_id=$1 AND r.rework_order_id=$2 ORDER BY a.created_at,a.attachment_id`,[eventId,orderId]);
  return result.rows;
}

export async function reworkOrdersForGarmentPhoto(db:DB, eventId:string, attachmentId:string) {
  const result=await db.query<{rework_order_id:string}>(`SELECT r.rework_order_id ${submittedGarmentReport}
    AND q.event_id=$1 AND a.attachment_id=$2`,[eventId,attachmentId]);
  return result.rows.map(row=>row.rework_order_id);
}
