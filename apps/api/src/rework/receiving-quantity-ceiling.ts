import type { Pool, PoolClient } from "pg";

import { ApplicationError } from "../platform/errors.js";

type QueryClient = Pick<Pool, "query"> | Pick<PoolClient, "query">;
type QuantityFact = Readonly<{ label: string; quantity: number; independentCraft?: boolean }>;

export const sourceReceivingActualQuantity = async (
  client: QueryClient,
  reworkOrderId: string,
): Promise<number | null> => {
  const result = await client.query<{ quantity: string | null; native_source?: string | null }>(
    `SELECT to_jsonb(orders)->>'source_garment_qc_event_id' AS native_source, CASE WHEN orders.source_receiving_batch_id IS NULL THEN NULL
              ELSE COALESCE(receiving.actual_quantity,0)::text
            END AS quantity
     FROM rework_orders orders
     LEFT JOIN LATERAL (
       SELECT (COALESCE(sum(receipt.actual_quantity),0)+batch.actual_quantity_adjustment)::bigint actual_quantity
       FROM receiving_batches batch
       LEFT JOIN receiving_receipts receipt
         ON receipt.receiving_batch_id=batch.receiving_batch_id
       WHERE batch.receiving_batch_id=orders.source_receiving_batch_id
       GROUP BY batch.receiving_batch_id
     ) receiving ON true
     WHERE orders.rework_order_id=$1 AND orders.status<>'deleted'`,
    [reworkOrderId],
  );
  const quantity = result.rows[0]?.native_source
    ? (await client.query<{quantity:string}>("SELECT rework_source_receiving_actual_quantity($1)::text AS quantity",[reworkOrderId])).rows[0]?.quantity ?? "0"
    : result.rows[0]?.quantity ?? null;
  return quantity === null ? null : Number(quantity);
};

export const ensureWithinSourceReceivingActualQuantity = async (
  client: QueryClient,
  reworkOrderId: string,
  facts: readonly QuantityFact[],
): Promise<void> => {
  const receiving = facts.some((fact) => !fact.independentCraft)
    ? await sourceReceivingActualQuantity(client, reworkOrderId)
    : null;
  const craftLimit = facts.some((fact) => fact.independentCraft)
    ? (await client.query<{ quantity: string | null }>(
      "SELECT rework_craft_quantity_ceiling($1) AS quantity",
      [reworkOrderId],
    )).rows[0]?.quantity ?? null
    : null;
  const craftCeiling = craftLimit === null ? null : Number(craftLimit);
  for (const fact of facts) {
    const ceiling = fact.independentCraft ? craftCeiling : receiving;
    if (ceiling !== null && fact.quantity > ceiling) {
      throw new ApplicationError(
        "VALIDATION_ERROR",
        `${fact.label}不能超过${fact.independentCraft ? "本单返工总数" : "本次实收数量"} ${ceiling} 件`,
        400,
      );
    }
  }
};
