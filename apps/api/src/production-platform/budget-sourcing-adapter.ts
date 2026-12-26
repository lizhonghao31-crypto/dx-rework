import {developmentDocumentSnapshot} from './development-document-snapshot.js';
import {quotationExact} from '@dx-rework/contracts/digital-quotation';
import {costHandoff,preparationTask} from './cost-handoff.js';
import { businessNow } from "../acceptance-clock/business-time.js";
import type { Pool, PoolClient } from "pg";
import { DigitalProductionTaskService } from "./task-service.js";
import type { CreateSourcingCase } from "@dx-rework/contracts";

import { isRootActor } from "../access/business-authority.js";
import { ApplicationError } from "../platform/errors.js";
import type { TrustedActorContext } from "../tools/repositories.js";
import { DigitalProductionAccessPolicy, digitalForbidden } from "./access-policy.js";
import { linkNewDigitalChild } from "./child-link-repository.js";
const conflict = (message: string): never => { throw new ApplicationError("BUDGET_CONFLICT", message, 409); };
export async function readBudgetSourcing(db: Pick<PoolClient, "query">, actor: TrustedActorContext, orderId: string, correctionCaseId?:string,lockCraftBasis=false) {
  await new DigitalProductionAccessPolicy(db).assert(actor, "order", orderId, "budget");
  const order = (await db.query("SELECT *,contract_delivery_date::text AS delivery FROM digital_production_orders WHERE production_order_id=$1", [orderId])).rows[0];
  if (!isRootActor(actor) && (!actor.actorRoles.includes("order_merchandiser") || order.primary_merchandiser_id !== actor.actorId || !await new DigitalProductionAccessPolicy(db).activeRole(actor.actorId, "order_merchandiser"))) digitalForbidden();
  const linked = (await db.query("SELECT child_id FROM digital_production_child_links WHERE module='sourcing' AND production_order_id=$1", [orderId])).rows[0];
  if (linked?.child_id!==correctionCaseId&&(linked||correctionCaseId)) conflict("该母单已关联外发订单，请打开原订单");
  const lifecycle = (await db.query("SELECT state FROM digital_production_resource_lifecycle WHERE resource_kind='order' AND resource_id=$1", [orderId])).rows[0];
  if (lifecycle && lifecycle.state !== "active") conflict("母单已暂停或取消");
  const ready=await costHandoff(db,orderId,lockCraftBasis?db as PoolClient:undefined);
  if(!ready.ie)return conflict(ready.reason);
  const {review,ie}=ready;
  // The reviewed cover identifies the immutable development version. Only
  // its style photos belong to the application, never later artwork or a PLT.
  const assembly=review.quote.assembly;
  const publication=assembly&&await developmentDocumentSnapshot(db,order.source_id,assembly.roundNumber,assembly.sourceVersion,true);
  const imageAttachmentIds=publication?.document.files.filter(f=>f.kind==='款图').map(f=>f.attachmentId)??[];
  if(!publication||(imageAttachmentIds[0]??null)!==review.snapshot.image)conflict('核价款图与原开发版本不符，请刷新');
  const document={productCategory:review.snapshot.name,outsourcingUnitPrice:ie.unitPrice,
   imageAttachmentIds,rows:review.snapshot.rows};
  const lines = (await db.query(`SELECT l.line_id,l.position,l.formal_style_no,l.temporary_style_no,l.color,(CASE WHEN l.customer_date_version>0 THEN l.customer_delivery_date END)::text AS customer,
    (SELECT sum(s.quantity)::integer FROM digital_production_po_sizes s WHERE s.line_id=l.line_id) AS quantity
    FROM digital_production_po_lines l WHERE l.production_order_id=$1 ORDER BY l.position`, [orderId])).rows;
  return { order, budgetVersion:review.revision, document, lines, ieBasis:ie };
}
export async function validateBudgetSourcing(db: PoolClient, actor: TrustedActorContext, input: CreateSourcingCase) {
  const ref = input.digitalBudget;
  if (!ref) return null;
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0))");
  await db.query("SELECT production_order_id FROM digital_production_orders WHERE production_order_id=$1 FOR UPDATE", [ref.productionOrderId]);
  const source = await readBudgetSourcing(db, actor, ref.productionOrderId,undefined,true);
  if (source.ieBasis.reviewId!==ref.reviewId || source.budgetVersion !== ref.budgetVersion || source.order.version !== ref.orderVersion) conflict("订单或核价已变化，请从原单重新进入外发申请");
  const gender = ["男装", "男童"].includes(source.order.product_group) ? "男装" : "女装";
  const numericPrice = (value: string) => { const [whole, fraction = ""] = value.split("."); return BigInt(whole!) * 1_000_000n + BigInt(fraction.padEnd(6, "0")); };
  if (input.gender !== gender || input.styleName !== source.document.productCategory || numericPrice(input.daxingUnitPrice) !== numericPrice(source.document.outsourcingUnitPrice)) conflict("性别、款式和车缝参考价须沿用本单已审核价");
  if (input.lineItems.length !== source.lines.length) conflict("必须整款沿用全部款色");
  for (let i = 0; i < source.lines.length; i++) {
    const line = source.lines[i]!, entered = input.lineItems[i]!;
    const alternate = line.temporary_style_no || source.order.temporary_style_no || source.order.design_style_no;
    if (entered.lineId !== line.line_id || (entered.alternateStyleNo ?? "") !== alternate || entered.color !== line.color || entered.quantity !== line.quantity) conflict("PO 身份、代用号、颜色和数量须沿用当前母单");
    if (!entered.factoryDeliveryDate || entered.factoryDeliveryDate < input.estimatedCutPieceSendDate || line.customer && entered.factoryDeliveryDate > line.customer) conflict("请逐 PO 填写合法的加工厂交货日，不能早于裁片发出或晚于客户交期");
  }
  return {lines:source.lines.map((line, index) => ({ childLineKey: String(index + 1), lineId: line.line_id as string })),ieBasis:source.ieBasis};
}
export async function bindBudgetSourcing(db: PoolClient, pool: Pool, actor: TrustedActorContext, input: CreateSourcingCase, caseId: string, lines: Array<{ childLineKey: string; lineId: string }> | null) {
  if (!input.digitalBudget || !lines) return;
  const orderId = input.digitalBudget.productionOrderId;
  await linkNewDigitalChild(db, { module: "sourcing", childId: caseId, productionOrderId: orderId, lines });
  const taskId=await preparationTask(db,orderId);
  if(taskId){
    const tasks = new DigitalProductionTaskService(pool);
    const occurredAt = businessNow().toISOString();
    await tasks.setConditionWithClient(db, actor, taskId, "business_recorded", true, occurredAt, "原外发单已创建");
    await tasks.completeWithClient(db, actor, taskId, { occurredAt, note: "原外发单已创建" }, `sourcing-created:${caseId}`);
  }
}

// A signed contract remains on its original terms. Only an open application is rechecked.
export async function assertAdoptedBudgetCurrent(db:PoolClient,caseId:string){
 const adopted=(await db.query(`SELECT to_jsonb(q)->>'adopted_budget_order_id' AS order_id,
  to_jsonb(q)->>'adopted_cost_review_id' AS review_id,to_jsonb(q)->>'adopted_quotation_row_id' AS row_id,q.unit_price::text AS price
  FROM sourcing_ie_quotes q WHERE q.sourcing_case_id=$1 ORDER BY q.quote_version DESC LIMIT 1`,[caseId])).rows[0];
 if(!adopted?.order_id)return;
 if(!adopted.review_id){
  // A pre-cutover in-flight order can only keep the authority it already had.
  const original=(await db.query(`SELECT 1 FROM digital_cost_history h JOIN sourcing_ie_quotes i
   ON i.adopted_budget_order_id=h.production_order_id AND i.adopted_budget_version=h.version
   JOIN digital_quotation_documents q ON q.quote_id=(h.original->>'quote_id')::uuid
   WHERE i.sourcing_case_id=$1 AND h.published_at IS NOT NULL AND q.production_order_id=h.production_order_id
   AND q.confirmed_version=(h.original->>'quote_version')::int AND q.version=q.confirmed_version`,[caseId])).rowCount;
  if(!original)conflict('原采用资料已变化，请回原外发单核对');
  return;
 }
 const state=await costHandoff(db,adopted.order_id,db);
 if(!state.ie||state.linked!==caseId||state.ie.reviewId!==adopted.review_id||state.ie.rowId!==adopted.row_id||
   quotationExact(state.ie.unitPrice)!==quotationExact(adopted.price))return conflict(state.reason||'本单核价已变化，请退回跟单从原单采用最新核价');
 return state.ie;
}
