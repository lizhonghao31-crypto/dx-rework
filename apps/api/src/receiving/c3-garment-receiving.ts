import { WAREHOUSE_RECEIVING_ROLES } from "@dx-rework/contracts";
import { TaskLifecycleRepository } from "../production-platform/task-lifecycle-repository.js";
import type { Pool, PoolClient } from "pg";
import type { TrustedActorContext } from "../tools/repositories.js";
import { ApplicationError } from "../platform/errors.js";
import { firstDevelopmentActiveRole } from "../production-platform/first-development-settings.js";
import { loadDeliveryNotes } from "./receiving-delivery-note.js";

type DB = Pick<PoolClient, "query">;
type Key = [string, string, string, string, string];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const conflict = (message: string): never => { throw new ApplicationError("CONFLICT", message, 409); };
export function c3ReceivingKey(raw: string): Key | null {
  if (raw.length > 200) return null;
  try {
    const ids: unknown = JSON.parse(raw);
    return Array.isArray(ids) && ids.length === 5 && ids.every(id => typeof id === "string" && uuid.test(id))
      ? ids as Key : null;
  } catch { return null; }
}

type Allocation = {
  orderId: string; executionId: string; supplierId: string; lineId: string; cuttingOrderId: string;
  orderNumber: string; poNumber: string; styleNo: string; color: string; supplierName: string;
  dispatchEventId: string; dispatchedAt: Date; shippedOn: string | null; shipmentEventId: string | null;
  contractQuantity: number; dispatchQuantity: number; expectedQuantity: number; actualCutCount: number;
  receivingBatchId: string | null; documentQuantity: number | null; received: number;
  batchCount: number; unqualifiedCount: number;
};
const identity = (r: Allocation): Key => [r.orderId, r.executionId, r.supplierId, r.lineId, r.cuttingOrderId];
const boundScope = (r: Allocation) => ({ orderId: r.orderId, executionId: r.executionId, supplierId: r.supplierId,
  lineId: r.lineId, cuttingOrderId: r.cuttingOrderId, dispatchEventId: r.dispatchEventId, shipmentEventId: r.shipmentEventId });

/** Join only the immutable native dispatch, approved line and production line.
 * A display label can block a legacy fallback, never establish a digital link. */
async function allocations(db: DB, cutId: string | null = null, search = "", orderId: string | null = null) {
  return (await db.query<Allocation>(`
    SELECT o.production_order_id AS "orderId", production.production_order_id AS "executionId",
     production.supplier_id AS "supplierId", po.line_id AS "lineId", cut.cutting_order_id AS "cuttingOrderId",
     o.design_style_no AS "orderNumber", po.po_number AS "poNumber", current.formal_style_no AS "styleNo",
     po.color, production.supplier_name_snapshot AS "supplierName",
     dispatch.event_id AS "dispatchEventId", production.dispatched_at AS "dispatchedAt",
     shipment.shipped_on::text AS "shippedOn", shipment.operation_event_id AS "shipmentEventId",
     approved.quantity::int AS "contractQuantity", (sent.line->>'quantity')::int AS "dispatchQuantity",
     factory.quantity::int AS "expectedQuantity", current.actual_cut_count::int AS "actualCutCount",
     batches.id AS "receivingBatchId", batches.document_quantity AS "documentQuantity", batches.count AS "batchCount",
     receipts.total AS received, receipts.unqualified AS "unqualifiedCount"
    FROM digital_sourcing_po_bindings m
    JOIN digital_production_orders o USING(production_order_id)
    JOIN digital_preparation_rule_adoptions adopted ON adopted.resource_kind='order' AND adopted.resource_id=o.production_order_id
     AND adopted.creation_event_id=o.creation_event_id AND adopted.rule_version='production-readiness-20261101' AND adopted.revision=1
    JOIN digital_production_po_lines po ON po.production_order_id=o.production_order_id AND po.line_id=m.line_id
    JOIN sourcing_cases source USING(sourcing_case_id)
    JOIN sourcing_production_orders production USING(sourcing_case_id)
    JOIN sourcing_production_lines factory ON factory.production_order_id=production.production_order_id AND factory.position=m.position
    JOIN sourcing_approval_snapshot_lines approved ON approved.sourcing_approval_snapshot_id=production.sourcing_approval_snapshot_id
     AND approved.position=m.position
    JOIN cutting_orders cut ON cut.sourcing_case_id=m.sourcing_case_id AND cut.sourcing_line_position=m.position
    JOIN current_cutting_style_options current ON current.cutting_order_id=cut.cutting_order_id
    JOIN operation_events dispatch ON dispatch.event_id=production.operation_event_id AND dispatch.action='sourcing.production.dispatch'
     AND dispatch.entity_id=production.production_order_id::text AND dispatch.entity_type='sourcing_production_order'
     AND dispatch.after_state#>>'{nativeDispatch,orderId}'=o.production_order_id::text
     AND (dispatch.after_state#>>'{nativeDispatch,occurredAt}')::timestamptz=production.dispatched_at
    JOIN sourcing_production_transitions sent_transition ON sent_transition.production_order_id=production.production_order_id
     AND sent_transition.sequence=1 AND sent_transition.operation_event_id=dispatch.event_id AND sent_transition.status='in_production'
    JOIN LATERAL (SELECT min(entry::text)::jsonb AS line FROM jsonb_array_elements(dispatch.after_state#>'{nativeDispatch,lines}') entry
      JOIN cutting_records original ON original.cutting_order_id=cut.cutting_order_id AND original.cutting_record_id::text=entry->>'cuttingRecordId'
      WHERE entry->>'lineId'=po.line_id::text AND entry->>'position'=m.position::text AND (entry->>'quantity')::int>0 HAVING count(*)=1) sent ON true
    LEFT JOIN sourcing_production_shipments shipment ON shipment.production_order_id=production.production_order_id AND shipment.recorded_quantity>0
     AND shipment.shipped_on>=(production.dispatched_at AT TIME ZONE 'Asia/Shanghai')::date AND EXISTS (
      SELECT 1 FROM sourcing_production_transitions shipping WHERE shipping.production_order_id=production.production_order_id
       AND shipping.status='shipped' AND shipping.operation_event_id=shipment.operation_event_id)
    LEFT JOIN LATERAL (SELECT count(*)::int AS count, min(b.receiving_batch_id::text)::uuid AS id, min(b.delivery_note_quantity)::int AS document_quantity
       FROM receiving_batches b WHERE b.cutting_order_id=cut.cutting_order_id AND b.deleted_at IS NULL) batches ON true
    LEFT JOIN LATERAL (SELECT coalesce(sum(coalesce(correction.actual_quantity,r.actual_quantity))
         FILTER (WHERE e.after_state->'garmentReceiptScope'->>'lineId'=po.line_id::text AND link.production_order_id=production.production_order_id),0)::int AS total,
       count(*) FILTER (WHERE link.production_order_id IS DISTINCT FROM production.production_order_id
        OR e.after_state->'garmentReceiptScope'->>'lineId' IS DISTINCT FROM po.line_id::text)::int AS unqualified
       FROM receiving_receipts r JOIN receiving_batches b USING(receiving_batch_id)
       JOIN operation_events e ON e.event_id=r.operation_event_id
       LEFT JOIN sourcing_production_receipt_links link USING(receipt_id)
       LEFT JOIN LATERAL (SELECT c.actual_quantity FROM receiving_receipt_corrections c WHERE c.receipt_id=r.receipt_id
         ORDER BY c.created_at DESC,c.correction_id DESC LIMIT 1) correction ON true
       WHERE r.cutting_order_id=cut.cutting_order_id AND b.deleted_at IS NULL) receipts ON true
    WHERE source.deleted_at IS NULL AND ($1::uuid IS NULL OR cut.cutting_order_id=$1)
     AND ($3::uuid IS NULL OR o.production_order_id=$3)
     AND NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle life
       WHERE life.state<>'active' AND (life.order_id=o.production_order_id OR life.source_id=o.source_id))
     AND NOT EXISTS(SELECT 1 FROM digital_order_closures closed WHERE closed.production_order_id=o.production_order_id)
     AND NOT EXISTS(SELECT 1 FROM sourcing_production_exclusions excluded WHERE excluded.production_order_id=production.production_order_id)
     AND ($2='' OR strpos(upper(o.design_style_no),$2)>0 OR strpos(upper(po.po_number),$2)>0 OR
       strpos(upper(production.supplier_name_snapshot),$2)>0)
    ORDER BY production.dispatched_at DESC,po.position,cut.cutting_order_id
  `, [cutId, search, orderId])).rows;
}
export function c3ReceivingBalance(row: Pick<Allocation, "batchCount"|"unqualifiedCount"|"received"|"expectedQuantity"|"shippedOn">) {
  if (row.batchCount > 1 || row.unqualifiedCount > 0) return {remaining:null,status:"unresolved" as const};
  const remaining=Math.max(0,row.expectedQuantity-row.received);
  const status=row.received>row.expectedQuantity?"over_received":
    row.received===row.expectedQuantity?"collected":row.shippedOn?"receivable":"in_production";
  return {remaining,status};
}
function projected(row: Allocation) {
  return {...row,scope:JSON.stringify(identity(row)),...c3ReceivingBalance(row)};
}

export class C3GarmentReceiving {
  constructor(private readonly pool: Pool, readonly enabled: boolean) {}
  private async receiver(db: DB, actor: TrustedActorContext, lock = false) {
    if (actor.actorRoles.includes("root_superuser")) return;
    if (actor.authorizationCapabilities?.includes("receiving:create")) {
      for (const role of WAREHOUSE_RECEIVING_ROLES) {
        if (actor.actorRoles.includes(role) && await firstDevelopmentActiveRole(db, actor.actorId, role, lock)) return;
      }
    }
    throw new ApplicationError("FORBIDDEN", "仅当前原收货岗位可办理数字成衣收货", 403);
  }

  async pending(actor: TrustedActorContext, q: string, page: number, status: string) {
    if (!Number.isInteger(page) || page < 1 || page > 100000 || q.length > 100 || !["open", "all", "collected"].includes(status))
      throw new ApplicationError("VALIDATION_ERROR", "待收货筛选无效", 400);
    if (!this.enabled) throw new ApplicationError("NOT_FOUND", "当前未开放数字待收货", 404);
    await this.receiver(this.pool, actor);
    const rows = (await allocations(this.pool, null, q.trim().toUpperCase())).map(projected);
    const filtered = rows.filter(row => status === "all" || (status === "collected") === (row.status === "collected"));
    return { page, total: filtered.length, items: filtered.slice((page - 1) * 15, page * 15) };
  }

  private async scoped(db: DB, scope: string) {
    const ids = c3ReceivingKey(scope);
    if (!ids) return conflict("原待收范围无效，请返回待收货重选");
    const found = (await allocations(db, ids[4], "", ids[0])).filter(row => identity(row).every((v, n) => v === ids[n]));
    if (found.length !== 1) return conflict("订单、工厂、PO 或原裁单不符，请返回待收货核对");
    const row = projected(found[0]!);
    if (row.status !== "receivable") return conflict("工厂尚未实际发回、已收足或原批次待核，不能收货");
    return row;
  }

  async selection(actor: TrustedActorContext, scope: string) {
    if (!this.enabled) return conflict("当前未开放数字待收货");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await this.receiver(client, actor);
      const row = await this.scoped(client, scope);
      const deliveryNotes = row.receivingBatchId ? (await loadDeliveryNotes(client, [row.receivingBatchId])).get(row.receivingBatchId) ?? [] : [];
      await client.query("COMMIT");
      return { ...row, deliveryNotes };
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }

  async lockScope(db: PoolClient, actor: TrustedActorContext, scope: string, cuttingOrderId?: string) {
    const ids=c3ReceivingKey(scope);
    if(!this.enabled || !ids || ids[4]!==cuttingOrderId)
      return conflict("本次收货与原待收范围不同，请重选");
    // Serialize with pause/closure before locking the cutting group or batch.
    // admit() re-reads the exact allocation inside this transaction.
    await new TaskLifecycleRepository(db).holdLifecycleLock();
    await this.receiver(db,actor,true);
    // Take the original group lock before a repeated receipt locks its batch.
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))",[`cutting:${ids[4]}`]);
  }

  async admit(db: PoolClient, actor: TrustedActorContext, input: { scope?: string; cuttingOrderId?: string; styleNo?: string;
    productionOrderId?: string; receivedDate: string | null }, batchId: string | null) {
    // The explicit digital form takes the group lock before looking up a
    // cutting order or its receiving batch. This method also fail-closes the
    // old route when it identifies an adopted digital order.
    const native = (await db.query(`SELECT 1 FROM digital_sourcing_po_bindings bind
      JOIN digital_production_po_lines po ON po.line_id=bind.line_id AND po.production_order_id=bind.production_order_id
      JOIN digital_production_orders o ON o.production_order_id=bind.production_order_id
      JOIN digital_preparation_rule_adoptions adopted ON adopted.resource_kind='order' AND adopted.resource_id=o.production_order_id
       AND adopted.creation_event_id=o.creation_event_id AND adopted.rule_version='production-readiness-20261101' AND adopted.revision=1
      LEFT JOIN cutting_orders cut ON cut.sourcing_case_id=bind.sourcing_case_id AND cut.sourcing_line_position=bind.position
      LEFT JOIN sourcing_production_orders execution ON execution.sourcing_case_id=bind.sourcing_case_id
      WHERE ($1::uuid IS NOT NULL AND cut.cutting_order_id=$1)
       OR ($2::uuid IS NOT NULL AND execution.production_order_id=$2)
       OR ($1::uuid IS NULL AND upper(btrim(po.formal_style_no))=upper(btrim($3))) LIMIT 1`,
    [input.cuttingOrderId ?? null, input.productionOrderId ?? null, input.styleNo ?? null])).rowCount;
    if (!native && input.scope === undefined) return null;
    if (!this.enabled || !input.scope || !input.cuttingOrderId)
      return conflict("该数字单须从原待收货选择准确 PO，不能按款号或旧入口补录");
    await this.lockScope(db,actor,input.scope,input.cuttingOrderId);
    const ids = c3ReceivingKey(input.scope);
    if (!ids || ids[4] !== input.cuttingOrderId) return conflict("本次收货与原裁单不同，请重选");
    await db.query("SELECT production_order_id FROM digital_production_orders WHERE production_order_id=$1 FOR UPDATE", [ids[0]]);
    const row = await this.scoped(db, input.scope);
    if (row.receivingBatchId !== batchId || (input.productionOrderId && input.productionOrderId !== row.executionId))
      return conflict("原 PO 待收范围或收货批次已变，请刷新重选");
    const observed = (await db.query<{ day: string; at: Date }>(`
      SELECT coalesce($1::date,(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date)::text AS day,
       coalesce(($1::date+(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::time) AT TIME ZONE 'Asia/Shanghai',CURRENT_TIMESTAMP) AS at
    `,[input.receivedDate])).rows[0]!;
    if (observed.day < row.shippedOn! || observed.at < row.dispatchedAt)
      return conflict("收货时间不能早于仓库实际发厂或原工厂实际发回");
    return boundScope(row);
  }
}
