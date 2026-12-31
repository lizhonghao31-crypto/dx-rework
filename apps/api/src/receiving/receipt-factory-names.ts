import type { Pool, PoolClient } from 'pg';

// Only call with receipts the actor can read. A later transfer never renames an earlier receipt.
export async function receiptFactoryNames(client:Pick<Pool|PoolClient, 'query'>, receiptIds:string[]):Promise<Map<string,string>> {
  if(!receiptIds.length || !(await client.query("SELECT to_regclass('sourcing_effective_receipt_links') AS relation")).rows[0]?.relation) return new Map();
  const names = await client.query<{receipt_id: string; name: string}>(`
        SELECT link.receipt_id, min(factory.supplier_name_snapshot) AS name
        FROM sourcing_effective_receipt_links link
        JOIN sourcing_production_factory_orders factory ON factory.production_order_id=link.production_order_id
          AND factory.factory_decision_id IS NOT DISTINCT FROM link.factory_decision_id
        WHERE link.receipt_id=ANY($1::uuid[])
        GROUP BY link.receipt_id HAVING count(*)=1`, [receiptIds]);
  return new Map(names.rows.map(row=>[row.receipt_id,row.name]));
}
