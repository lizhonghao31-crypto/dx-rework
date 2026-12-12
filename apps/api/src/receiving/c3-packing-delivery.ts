import type { PoolClient } from "pg";
import type { ProductionPackingDelivery } from "@dx-rework/contracts";
import { readC3PackingReceiptFacts } from "./c3-garment-quality.js";
import { readCurrentPackingForCuts } from "./receiving-service.js";

type DB = Pick<PoolClient,"query">;
type Coverage = {receivedQuantity:number; inspectedQuantity:number; qualifiedQuantity:number};

/** Same quantity rule as Release. This is delivery evidence, not a packing
 * write limit, an allocation of garments, or a claim of customer receipt. */
export function effectivePackingQuantity(
  packed:number|null, received:number, coverage:Coverage|null,
):number|null {
  if (packed===null) return null;
  if (packed===0) return 0;
  if (!coverage || coverage.receivedQuantity!==received || coverage.inspectedQuantity>received
    || coverage.qualifiedQuantity>coverage.inspectedQuantity || packed>received
    || packed>coverage.qualifiedQuantity) return null;
  return packed;
}

export async function readC3PackingDelivery(
  db: DB, productionId:string, visibleReceiptIds:readonly string[],
):Promise<ProductionPackingDelivery[]> {
  if (!visibleReceiptIds.length) return [];
  // No discovery by style or order number. The authorized original production
  // read already provided these receipt IDs; expand only inside their cuts.
  const cuts = (await db.query<{id:string}>(`SELECT DISTINCT b.cutting_order_id AS id
    FROM receiving_receipts r JOIN receiving_batches b USING(receiving_batch_id)
    WHERE r.receipt_id=ANY($1::uuid[]) AND b.deleted_at IS NULL AND b.cutting_order_id=r.cutting_order_id`,
    [visibleReceiptIds])).rows.map(row=>row.id);
  const facts=await readC3PackingReceiptFacts(db,cuts);
  const byCut=new Map<string,typeof facts>();
  for (const fact of facts) {
    const group=byCut.get(fact.cuttingOrderId)??[];
    group.push(fact);
    byCut.set(fact.cuttingOrderId,group);
  }
  const own=facts.filter(f=>f.productionId===productionId);
  const ownLineCuts=new Map<string,Set<string>>();
  for (const f of own) {
    const ids=ownLineCuts.get(f.lineId)??new Set<string>();
    ids.add(f.cuttingOrderId);
    ownLineCuts.set(f.lineId,ids);
  }
  const heads=await readCurrentPackingForCuts(db,[...new Set(own.map(f=>f.cuttingOrderId))]);
  return heads.flatMap(head=>{
    const group=byCut.get(head.cuttingOrderId)??[];
    const matches=group.filter(f=>f.productionId===productionId);
    const first=matches[0];
    // A cross-order/PO/execution or duplicate receipt cannot prove scoped
    // quantities. In that case don't expose the shared physical row at all.
    if (!first || !group.every(f=>f.productionId===productionId && f.orderId===first.orderId
        && f.lineId===first.lineId) || new Set(group.map(f=>f.receiptId)).size!==group.length) return [];
    const coverage=group.reduce<Coverage>((sum,f)=>({
      receivedQuantity:sum.receivedQuantity+f.quantity,
      inspectedQuantity:sum.inspectedQuantity+(f.qualifiedQuantity===null?0:f.quantity),
      qualifiedQuantity:sum.qualifiedQuantity+(f.qualifiedQuantity??0),
    }),{receivedQuantity:0,inspectedQuantity:0,qualifiedQuantity:0});
    // Do not infer a PO total where several physical cut scopes are present.
    const verified=ownLineCuts.get(first.lineId)?.size===1 && coverage.receivedQuantity===head.receivedQuantity;
    const effectiveQuantity=verified?effectivePackingQuantity(head.packingQuantity??0,head.receivedQuantity,coverage):null;
    return [{...head,lineId:first.lineId,poNumber:first.poNumber,effectiveQuantity,
      inspectedQuantity:coverage.inspectedQuantity,qualifiedQuantity:coverage.qualifiedQuantity,
      status:head.packingQuantity===null?"unrecorded" as const:effectiveQuantity===null?"pending_review" as const:"covered" as const}];
  }).sort((a,b)=>a.poNumber.localeCompare(b.poNumber)||a.cuttingOrderId.localeCompare(b.cuttingOrderId));
}
