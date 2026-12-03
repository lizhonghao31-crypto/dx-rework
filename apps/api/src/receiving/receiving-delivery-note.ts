import type { DeliveryNoteBasis, ReceivingDeliveryNote } from "@dx-rework/contracts";
import type { Pool, PoolClient } from "pg";

type Queryable = Pick<Pool | PoolClient, "query">;

export const isDeliveryNoteBasis = (value: unknown): value is DeliveryNoteBasis =>
  value === "unknown" || value === "including_defects" || value === "excluding_defects";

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
  const { rows } = await client.query<{
    batch_id: string; receipt_id: string; document_quantity: string; basis: string | null; batch_quantity: string;
  }>(
    `WITH receipts AS (
      SELECT receipt.receiving_batch_id AS batch_id,receipt.receipt_id,
             COALESCE(correction.document_quantity,receipt.document_quantity)::text AS document_quantity,
             batch.delivery_note_quantity::text AS batch_quantity,
             ${deliveryNoteBasisSql("receipt", "event")} AS basis,
             event.after_state->>'deliveryNoteReceiptId' AS reuse_id,
             receipt.receiving_source AS original_source,
             COALESCE(correction.receiving_source,receipt.receiving_source) AS source,
             row_number() OVER (PARTITION BY receipt.receiving_batch_id ORDER BY receipt.received_at,receipt.receipt_id) AS position,
             receipt.received_at
      FROM receiving_receipts receipt
      JOIN receiving_batches batch USING(receiving_batch_id)
      JOIN operation_events event ON event.event_id=receipt.operation_event_id
      LEFT JOIN LATERAL (
        SELECT item.document_quantity,item.receiving_source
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
    notes.push({ receiptId: row.receipt_id, documentQuantity: Number(row.document_quantity), basis: readDeliveryNoteBasis(row.basis) });
    result.set(row.batch_id, notes);
  }
  for (const row of rows) {
    const notes = result.get(row.batch_id)!;
    if (notes.length === 1) notes[0] = { ...notes[0]!, documentQuantity: Number(row.batch_quantity) };
  }
  return result;
};

type ComparisonFact = Readonly<{
  receiptId: string;
  deliveryNoteReceiptId: string | null;
  deliveryNoteBasis: DeliveryNoteBasis | null;
  actualQuantity: number;
  defectiveQuantity: number;
  receiptDocumentQuantity: number;
}>;

export const compareDeliveryNotes = (
  history: readonly ComparisonFact[],
  batchCount: number,
  documentQuantity: number,
  actualQuantity: number,
  goodQuantity: number,
) => {
  const declared = history.filter(receipt => receipt.deliveryNoteBasis !== null);
  const notes = new Map(declared.map(receipt => [receipt.receiptId, receipt.deliveryNoteBasis!]));
  const bases = new Set(notes.values());
  const unresolved = { basis: "unknown" as const, difference: null };
  // A legacy consolidation can retain only one batch's document total.
  // Compare several notes only when those exact notes explain that total.
  if (batchCount !== 1 || bases.size === 0 || bases.has("unknown")
    || (declared.length > 1 && declared.reduce((sum, receipt) => sum + receipt.receiptDocumentQuantity, 0) !== documentQuantity)) return unresolved;
  if (bases.size === 1) {
    const basis = bases.has("including_defects") ? "including_defects" : "excluding_defects";
    return { basis, difference: (basis === "including_defects" ? actualQuantity : goodQuantity) - documentQuantity };
  }

  // A batch-level adjustment has no per-note allocation. Only compare mixed
  // bases when the linked receipt facts fully explain the existing totals.
  let actual = 0;
  let defective = 0;
  let excluded = 0;
  for (const receipt of history) {
    const basis = notes.get(receipt.deliveryNoteReceiptId ?? receipt.receiptId);
    if (!basis) return unresolved;
    actual += receipt.actualQuantity;
    defective += receipt.defectiveQuantity;
    if (basis === "excluding_defects") excluded += receipt.defectiveQuantity;
  }
  return actual === actualQuantity && actual - defective === goodQuantity
    ? { basis: "mixed" as const, difference: actual - excluded - documentQuantity }
    : unresolved;
};
