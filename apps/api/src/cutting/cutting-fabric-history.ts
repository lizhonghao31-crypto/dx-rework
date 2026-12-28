import type { CuttingOrderDetail } from "@dx-rework/contracts";
import type { PoolClient } from "pg";

type HistoricalLot = NonNullable<CuttingOrderDetail["fabricLots"]>[number];

// Older events include internal warehouse references. Return only the original display fields.
export async function recordedFabric(db: Pick<PoolClient, "query">, recordId: string) {
  const stored = await db.query<{ lots: HistoricalLot[] | null }>(
    `SELECT e.after_state->'fabricUse' AS lots FROM cutting_records r
     JOIN operation_events e ON e.event_id=r.operation_event_id WHERE r.cutting_record_id=$1`,
    [recordId],
  );
  return (stored.rows[0]?.lots ?? []).map(
    ({ key, materialId, name, batchNumber, unit, issued, issuedAt, receiptVersion, used }) =>
      ({ key, materialId, name, batchNumber, unit, issued, issuedAt, receiptVersion, used }),
  );
}
