import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { ApplicationError } from "../platform/errors.js";
import type { TrustedActorContext } from "../tools/repositories.js";

export type PatternCreateFields = Readonly<{
  categoryId: string; priceVersion: number; quantity: number | null; styleNo: string; taskName: string | null;
  requiredDate: string | null; customer: string | null; sizeColor: string | null; referenceStyleNo: string | null;
  variant: string | null; note: string | null;
}>;

/** Original price check, order, round and pending clock writes. The caller owns
 * authorization, the transaction, the attachment binding and the todo. */
export async function writeInitialPatternOrder(
  client: PoolClient, effective: TrustedActorContext, kind: "pattern" | "misc", parsed: PatternCreateFields,
  development?: Readonly<{ designerId: string; now: string }>,
): Promise<{ orderId: string; roundId: string }> {
  const price = (await client.query<{ price_id: string; version: number; name: string; unit: string; amount: string | null }>(
    "SELECT price_id,version,name,unit,amount FROM pattern_room_prices WHERE price_id=$1 AND kind=$2 AND enabled FOR SHARE",
    [parsed.categoryId, kind === "pattern" ? "category" : "hourly"],
  )).rows[0];
  if (!price) throw new ApplicationError("PRICE_CHANGED", "品类已停用或不存在，请重新选择品类", 409);
  if (price.amount === null) throw new ApplicationError("PRICE_NOT_CONFIGURED", "杂事小时价尚未配置，请由老板或Root配置后提交", 409);
  if (price.version !== parsed.priceVersion) throw new ApplicationError("PRICE_CHANGED", "执行价已调整，请核对最新价格后重新提交", 409);
  const creatorId = development?.designerId ?? effective.actorId;
  const creator = (await client.query<{ display_name: string }>("SELECT display_name FROM app_users WHERE id=$1", [creatorId])).rows[0]!;
  const orderId = randomUUID(), roundId = randomUUID();
  const creatorRole = kind === "misc" && !effective.actorRoles.includes("sample_designer") && effective.actorRoles.includes("order_merchandiser")
    ? "order_merchandiser" : "sample_designer";
  await client.query(`INSERT INTO pattern_room_orders(order_id,current_round_id,status,created_by,creator_name,style_no,required_date,customer,size_color,reference_style_no,variant,note,kind,task_name,creator_role)
    VALUES($1,$2,'pending_assignment',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [orderId, roundId, creatorId, creator.display_name, parsed.styleNo, parsed.requiredDate, parsed.customer,
      parsed.sizeColor, parsed.referenceStyleNo, parsed.variant, parsed.note, kind, parsed.taskName, creatorRole]);
  await client.query(`INSERT INTO pattern_room_rounds(round_id,order_id,status,category_id,price_version,category_name,unit,unit_price,quantity,agreed_amount,requested_by)
    VALUES($1,$2,'pending_assignment',$3,$4,$5,$6,$7,$8,$7::numeric*$8::integer,$9)`,
    [roundId, orderId, price.price_id, price.version, price.name, price.unit, price.amount, parsed.quantity, effective.actorId]);
  if (development) await client.query("INSERT INTO pattern_room_node_times(node_id,round_id,stage,entered_at) VALUES($1,$2,'pending_assignment',$3)",
    [randomUUID(), roundId, development.now]);
  else await client.query("INSERT INTO pattern_room_node_times(node_id,round_id,stage) VALUES($1,$2,'pending_assignment')", [randomUUID(), roundId]);
  return { orderId, roundId };
}
