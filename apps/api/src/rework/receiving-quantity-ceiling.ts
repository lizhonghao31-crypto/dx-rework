import type { Pool, PoolClient } from "pg";

import { ApplicationError } from "../platform/errors.js";

type QueryClient = Pick<Pool, "query"> | Pick<PoolClient, "query">;
type QuantityFact = Readonly<{ label: string; quantity: number; configurationItemId?: string; workReportId?: string }>;

export const sourceReceivingQuantityCeilingError = (cause: unknown): ApplicationError | null => {
  if (!cause || typeof cause !== "object") return null;
  const failure = cause as { code?: unknown; message?: unknown };
  if (failure.code !== "23514" || typeof failure.message !== "string") return null;
  const craft = /^rework quantity exceeds source craft issue quantity ceiling (\d+(?:\.\d+)?)$/.exec(failure.message);
  if (craft) return new ApplicationError("VALIDATION_ERROR", `确认数量不能超过本次原工艺问题范围 ${Number(craft[1])} 片，请刷新后重试`, 400);
  const match = /^rework quantity exceeds source receiving actual quantity ceiling (\d+(?:\.\d+)?)$/.exec(failure.message);
  return match ? new ApplicationError("VALIDATION_ERROR", `确认数量不能超过本次实收数量 ${Number(match[1])} 件，请刷新报数后重试`, 400) : null;
};

export const sourceReceivingActualQuantity = async (
  client: QueryClient,
  reworkOrderId: string,
): Promise<number | null> => {
  const result = await client.query<{ quantity: string | null }>(
    "SELECT rework_source_receiving_actual_quantity($1)::text AS quantity",
    [reworkOrderId],
  );
  const quantity = result.rows[0]?.quantity ?? null;
  return quantity === null ? null : Number(quantity);
};

export const ensureWithinSourceReceivingActualQuantity = async (
  client: QueryClient,
  reworkOrderId: string,
  facts: readonly QuantityFact[],
): Promise<void> => {
  // All reporting paths hold the order lock. Take the batch lock before
  // reading the first ceiling, in the same transaction as the report.
  const scoped = facts.filter((fact) => fact.configurationItemId);
  // Keep the original single lookup for orders without a receipt. For a
  // linked batch, lock first and read the aggregate in a fresh statement.
  const original = "SELECT quantity::text AS quantity,unit FROM rework_original_quantity_bound($1)";
  const row = (await client.query<{linked?:boolean;quantity:string|null;unit?:string}>(
    scoped.length ? `WITH batch AS MATERIALIZED (
       SELECT 1 FROM rework_orders w JOIN receiving_batches b ON b.receiving_batch_id=w.source_receiving_batch_id
       WHERE w.rework_order_id=$1 AND w.rework_kind='qc_rework' AND w.source_craft_qc_check_id IS NULL
       FOR SHARE OF b
     )
     SELECT true AS linked,NULL::text AS quantity,NULL::text AS unit FROM batch
     UNION ALL
     SELECT false,original.* FROM (${original}) original WHERE NOT EXISTS (SELECT 1 FROM batch)` : original,
    [reworkOrderId],
  )).rows[0];
  if (row?.linked) {
    const rows = await client.query<{cap:string; reported:string; retained:string; incoming:string}>(
      `WITH changes AS (
         SELECT * FROM jsonb_to_recordset($2::jsonb)
           AS change("configurationItemId" uuid, "workReportId" uuid, quantity numeric)
       ), totals AS (
         SELECT "configurationItemId" id,sum(quantity) incoming,
                coalesce(sum(rework_work_report_effective_quantity("workReportId"))
                  FILTER (WHERE "workReportId" IS NOT NULL),0) replacing
         FROM changes GROUP BY "configurationItemId"
       )
       SELECT rework_good_limit($1) cap,reported,reported-replacing retained,incoming
       FROM totals CROSS JOIN LATERAL (
         SELECT coalesce(rework_reported_item_quantity($1,totals.id),0) reported
       ) previous WHERE reported-replacing+incoming>rework_good_limit($1) LIMIT 1`,
      [reworkOrderId, JSON.stringify(scoped)],
    );
    const excess = rows.rows[0];
    if (excess) throw new ApplicationError("VALIDATION_ERROR",
      `这道工序已报 ${Number(excess.reported)} 件，还能报 ${Math.max(0,Number(excess.cap)-Number(excess.reported))} 件`,400);
    return;
  }
  if (row?.quantity == null) return;
  const ceiling=Number(row.quantity);
  const exceeded = facts.find((fact) => fact.quantity > ceiling);
  if (exceeded) {
    throw new ApplicationError(
      "VALIDATION_ERROR",
      row.unit==="片"?`${exceeded.label}不能超过本次原工艺问题范围 ${ceiling} 片`:`${exceeded.label}不能超过本次实收数量 ${ceiling} 件`,
      400,
    );
  }
};
