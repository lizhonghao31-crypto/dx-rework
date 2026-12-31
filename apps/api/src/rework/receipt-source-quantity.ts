import type {Pool,PoolClient} from 'pg';

// Older installations that predate receipt bindings can only attest a batch
// total. A correction on a different receipt cannot change this work's input.
export async function hasReceiptBinding(db:Pick<Pool|PoolClient,'query'>) {
 return Boolean((await db.query("SELECT to_regprocedure('rework_receipt_identity(rework_orders)') AS available")).rows[0]?.available);
}

export async function receiptSourceQuantity(db:Pick<Pool|PoolClient,'query'>) {
 const scoped=await hasReceiptBinding(db);
 return `SELECT ${scoped?`CASE WHEN source.id IS NOT NULL THEN max(coalesce(c.actual_quantity,receipt.actual_quantity))
         ELSE coalesce(sum(receipt.actual_quantity),0)+batch.actual_quantity_adjustment END`:
         'coalesce(sum(receipt.actual_quantity),0)+batch.actual_quantity_adjustment'} AS actual_quantity,
        ${scoped?`CASE WHEN source.id IS NOT NULL THEN max(coalesce(c.defective_quantity,receipt.defective_quantity))
         ELSE coalesce(sum(receipt.defective_quantity),0)+batch.defective_quantity_adjustment END`:
         'coalesce(sum(receipt.defective_quantity),0)+batch.defective_quantity_adjustment'} AS defective_quantity
  FROM receiving_batches batch
  ${scoped?'CROSS JOIN LATERAL (SELECT rework_receipt_identity(orders) AS id) source':''}
  LEFT JOIN receiving_receipts receipt ON receipt.receiving_batch_id=batch.receiving_batch_id
   ${scoped?`AND (source.id IS NULL OR receipt.receipt_id=source.id)
    LEFT JOIN LATERAL (SELECT actual_quantity,defective_quantity FROM receiving_receipt_corrections
     WHERE source.id IS NOT NULL AND receipt_id=receipt.receipt_id ORDER BY created_at DESC,correction_id DESC LIMIT 1)c ON true`:''}
  WHERE batch.receiving_batch_id=orders.source_receiving_batch_id
  GROUP BY batch.receiving_batch_id${scoped?',source.id':''}`;
}
