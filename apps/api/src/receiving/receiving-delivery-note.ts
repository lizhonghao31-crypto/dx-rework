import type { DeliveryNoteBasis, ReceivingDeliveryNote } from "@dx-rework/contracts";
import type { Pool, PoolClient } from "pg";

type Queryable = Pick<Pool | PoolClient, "query">;

export const isDeliveryNoteBasis = (value: unknown): value is DeliveryNoteBasis =>
  value === "unknown" || value === "including_waste" || value === "including_both" || value === "including_defects" || value === "excluding_defects";

export const readDeliveryNoteBasis = (value: unknown): DeliveryNoteBasis =>
  isDeliveryNoteBasis(value) ? value : "unknown";

// A note belongs to the receipt that declared it. A continuation carries only a reference.
export const deliveryNoteBasisSql = (receipt: string, event: string, asOf = "true"): string => `
  COALESCE((
    SELECT revision.after_state->>'deliveryNoteBasis'
    FROM operation_events revision
    WHERE revision.entity_type='receiving_receipt'
      AND revision.entity_id=${receipt}.receipt_id::text
      AND revision.action='receiving.delivery_note.basis_correct'
      AND (${asOf})
    ORDER BY revision.created_at DESC,revision.event_id DESC LIMIT 1
  ),${event}.after_state->>'deliveryNoteBasis')`;

export const loadDeliveryNotes = async (
  client: Queryable,
  batchIds: readonly string[],
): Promise<Map<string, ReceivingDeliveryNote[]>> => {
  if (batchIds.length === 0) return new Map();
  // Repaired factory assignments take precedence over the original capture.
  // Databases before 0262 may have no native production linkage.
  const effective = (await client.query("SELECT to_regclass('sourcing_effective_receipt_links') IS NOT NULL AS present")).rows[0].present;
  const linked = (field:string,original:string) => effective
    ? `CASE WHEN link.receipt_id IS NOT NULL THEN link.${field}::text ELSE event.after_state->>'${original}' END`
    : `event.after_state->>'${original}'`;
  // A pre-dispatch entry corrected to zero can still carry the original paper
  // note for this exact cut. Prove one native production and no transfers.
  // This only scopes the choice. Never qualify or relink the old receipt.
  const noteOrder = linked('production_order_id','productionOrderId');
  const originalOrder = effective ? `CASE WHEN link.receipt_id IS NULL
    AND event.after_state->>'productionOrderId' IS NULL AND event.after_state->>'factoryDecisionId' IS NULL
    AND correction.actual_quantity=0 AND receipt.cutting_order_id=batch.cutting_order_id
    AND receipt.receiving_source IN ('initial','backfill') THEN (
      SELECT min(factory.production_order_id::text) FROM cutting_orders cut
      JOIN digital_production_child_lines c ON c.module='cutting' AND c.child_id=cut.cutting_order_id
      JOIN digital_production_child_lines p ON p.module='production' AND p.production_order_id=c.production_order_id
        AND p.line_id=c.line_id AND p.child_line_key=cut.sourcing_line_position::text
      JOIN sourcing_production_factory_orders factory ON factory.production_order_id=p.child_id
        AND factory.sourcing_case_id=cut.sourcing_case_id
      WHERE cut.cutting_order_id=receipt.cutting_order_id
      HAVING count(*)=1 AND bool_and(factory.factory_decision_id IS NULL)
    ) ELSE ${noteOrder} END` : noteOrder;
  const { rows } = await client.query<{
    production_order_id: string | null; factory_decision_id: string | null; batch_id: string; receipt_id: string; document_quantity: string; basis: string | null; batch_quantity: string;
  }>(
    `WITH receipts AS (
      SELECT receipt.receiving_batch_id AS batch_id,receipt.receipt_id,
             COALESCE(correction.document_quantity,receipt.document_quantity)::text AS document_quantity,
             batch.delivery_note_quantity::text AS batch_quantity,
             ${deliveryNoteBasisSql("receipt", "event")} AS basis,
             ${originalOrder} AS production_order_id,
             ${linked('factory_decision_id','factoryDecisionId')} AS factory_decision_id,
             event.after_state->>'deliveryNoteReceiptId' AS reuse_id,
             receipt.receiving_source AS original_source,
             COALESCE(correction.receiving_source,receipt.receiving_source) AS source,
             row_number() OVER (PARTITION BY receipt.receiving_batch_id ORDER BY receipt.received_at,receipt.receipt_id) AS position,
             receipt.received_at
      FROM receiving_receipts receipt
      JOIN receiving_batches batch USING(receiving_batch_id)
      ${effective?'LEFT JOIN sourcing_effective_receipt_links link ON link.receipt_id=receipt.receipt_id':''}
      JOIN operation_events event ON event.event_id=receipt.operation_event_id
      LEFT JOIN LATERAL (
        SELECT item.document_quantity,item.receiving_source,item.actual_quantity
        FROM receiving_receipt_corrections item WHERE item.receipt_id=receipt.receipt_id
        ORDER BY item.created_at DESC,item.correction_id DESC LIMIT 1
      ) correction ON true
      WHERE receipt.receiving_batch_id=ANY($1::uuid[]) AND batch.deleted_at IS NULL
    )
    SELECT * FROM receipts WHERE reuse_id IS NULL AND
      (position=1 OR original_source IN ('initial','backfill') OR source='other_factory' OR basis IS NOT NULL)
    ORDER BY received_at,receipt_id`,
    [batchIds],
  );
  const result = new Map<string, ReceivingDeliveryNote[]>();
  for (const row of rows) {
    const notes = result.get(row.batch_id) ?? [];
    notes.push({ productionOrderId: row.production_order_id, factoryDecisionId: row.factory_decision_id, receiptId: row.receipt_id, documentQuantity: Number(row.document_quantity), basis: readDeliveryNoteBasis(row.basis) });
    result.set(row.batch_id, notes);
  }
  for (const row of rows) {
    const notes = result.get(row.batch_id)!;
    if (notes.length === 1) notes[0] = { ...notes[0]!, documentQuantity: Number(row.batch_quantity) };
  }
  return result;
};

// Historical revisions keep their original identifiers. A non-physical edit carries the previous version.
export const receiptQuantityVersionSql = (receipt: string, asOf = "true"): string => `
  COALESCE((
    SELECT COALESCE(change.after_state->>'receiptQuantityVersion',revision.correction_id::text)
    FROM receiving_receipt_corrections revision
    JOIN operation_events change ON change.event_id=revision.operation_event_id
    WHERE revision.receipt_id=${receipt}.receipt_id AND (${asOf})
    ORDER BY revision.created_at DESC,revision.correction_id DESC LIMIT 1
  ),${receipt}.receipt_id::text)`;

export const receiptWasteSql = (receipt:string):string => `
  COALESCE((
    SELECT COALESCE(edit.after_state#>>'{receiptAfter,wasteQuantity}',edit.after_state->>'wasteQuantity')
    FROM receiving_receipt_corrections revision
    JOIN operation_events edit ON edit.event_id=revision.operation_event_id
    WHERE revision.receipt_id=${receipt}.receipt_id
    ORDER BY revision.created_at DESC,revision.correction_id DESC LIMIT 1
  ),(SELECT original.after_state->>'wasteQuantity' FROM operation_events original
      WHERE original.event_id=${receipt}.operation_event_id),'0')::bigint`;

// A fully received line can accept an additional parcel only against its
// original, still appendable receipt. Recheck the same facts under lock at save.
export const REPEATABLE_BATCH_SQL = `batch.deleted_at IS NULL
           AND NOT EXISTS(
             SELECT 1 FROM receiving_receipts receipt
             JOIN operation_events event ON event.event_id=receipt.operation_event_id
             WHERE receipt.receiving_batch_id=batch.receiving_batch_id
               AND event.after_state->>'backfilled'='true'
           )
           AND NOT EXISTS(
             SELECT 1 FROM rework_orders rework
             WHERE rework.source_receiving_batch_id=batch.receiving_batch_id
               AND (
                 rework.status='completed'
                 OR EXISTS(
                   SELECT 1 FROM operation_events event
                   WHERE event.entity_type='rework_order'
                     AND event.entity_id=rework.rework_order_id::text
                     AND event.after_state->>'status'='completed'
                 )
               )
           )
           AND EXISTS(
             SELECT 1 FROM attachments attachment
             WHERE attachment.entity_type='receiving_batch'
               AND attachment.entity_id=batch.receiving_batch_id::text
               AND attachment.status='ready'
               AND NOT EXISTS(
                 SELECT 1 FROM receiving_attachment_retirements retired
                 WHERE retired.attachment_id=attachment.attachment_id
               )
           )`;

export async function supplementCuts(db: Queryable, ids: string[]){
  if(!ids.length)return new Set<string>();
  const {rows}=await db.query<{cutting_order_id:string}>(`
    SELECT batch.cutting_order_id FROM receiving_batches batch
    WHERE batch.cutting_order_id=ANY($1::uuid[]) AND batch.deleted_at IS NULL
    GROUP BY batch.cutting_order_id HAVING count(*)=1 AND bool_and(${REPEATABLE_BATCH_SQL})`,[ids]);
  return new Set(rows.map(row=>row.cutting_order_id));
}
