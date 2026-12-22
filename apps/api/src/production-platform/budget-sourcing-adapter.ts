import {isDeepStrictEqual} from 'node:util';
import {assertCostSource} from './budget-cost-source.js';
import { businessNow } from "../acceptance-clock/business-time.js";
import type { Pool, PoolClient } from "pg";
import { DigitalProductionTaskService } from "./task-service.js";
import type { CreateSourcingCase } from "@dx-rework/contracts";
import type { BudgetDocument } from "@dx-rework/contracts/digital-budget";
import { isRootActor } from "../access/business-authority.js";
import { ApplicationError } from "../platform/errors.js";
import type { TrustedActorContext } from "../tools/repositories.js";
import { DigitalProductionAccessPolicy, digitalForbidden } from "./access-policy.js";
import { linkNewDigitalChild } from "./child-link-repository.js";
import {assertFrozenBudgetSourcingCraftBasis,readBudgetIeAdoption,readBudgetQuoteComparison} from './quotation-budget-basis.js';
import {quotationExact} from '@dx-rework/contracts/digital-quotation';

const conflict = (message: string): never => { throw new ApplicationError("BUDGET_CONFLICT", message, 409); };
export async function readBudgetSourcing(db: Pick<PoolClient, "query">, actor: TrustedActorContext, orderId: string, correctionCaseId?:string,lockCraftBasis=false) {
  await new DigitalProductionAccessPolicy(db).assert(actor, "order", orderId, "budget");
  const order = (await db.query("SELECT *,contract_delivery_date::text AS delivery FROM digital_production_orders WHERE production_order_id=$1", [orderId])).rows[0];
  if (!isRootActor(actor) && (!actor.actorRoles.includes("order_merchandiser") || order.primary_merchandiser_id !== actor.actorId || !await new DigitalProductionAccessPolicy(db).activeRole(actor.actorId, "order_merchandiser"))) digitalForbidden();
  const linked = (await db.query("SELECT child_id FROM digital_production_child_links WHERE module='sourcing' AND production_order_id=$1", [orderId])).rows[0];
  if (linked?.child_id!==correctionCaseId&&(linked||correctionCaseId)) conflict("该母单已关联外发订单，请打开原订单");
  const lifecycle = (await db.query("SELECT state FROM digital_production_resource_lifecycle WHERE resource_kind='order' AND resource_id=$1", [orderId])).rows[0];
  if (lifecycle && lifecycle.state !== "active") conflict("母单已暂停或取消");
  const budget = (await db.query(`SELECT d.* FROM digital_budget_documents d JOIN digital_budget_preparations p USING(production_order_id)
    WHERE d.production_order_id=$1 AND d.status='published' AND d.version=p.budget_version`, [orderId])).rows[0] ?? conflict("请先发布当前预算；由本单跟单在预算页核对并最终发布当前草稿，再从该页进入外发申请");
  const {document,ie}=await checkCurrentBudget(db,orderId,budget,!!correctionCaseId,lockCraftBasis);
  const lines = (await db.query(`SELECT l.line_id,l.position,l.formal_style_no,l.temporary_style_no,l.color,(CASE WHEN l.customer_date_version>0 THEN l.customer_delivery_date END)::text AS customer,
    (SELECT sum(s.quantity)::integer FROM digital_production_po_sizes s WHERE s.line_id=l.line_id) AS quantity
    FROM digital_production_po_lines l WHERE l.production_order_id=$1 ORDER BY l.position`, [orderId])).rows;
  return { order, budgetVersion: budget.version as number, document, lines, ieBasis:ie.basis };
}
export async function validateBudgetSourcing(db: PoolClient, actor: TrustedActorContext, input: CreateSourcingCase) {
  const ref = input.digitalBudget;
  if (!ref) return null;
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0))");
  await db.query("SELECT production_order_id FROM digital_production_orders WHERE production_order_id=$1 FOR UPDATE", [ref.productionOrderId]);
  const source = await readBudgetSourcing(db, actor, ref.productionOrderId,undefined,true);
  if (source.budgetVersion !== ref.budgetVersion || source.order.version !== ref.orderVersion) conflict("母单或预算已更新，请重新从预算进入外发发起");
  const gender = ["男装", "男童"].includes(source.order.product_group) ? "男装" : "女装";
  const numericPrice = (value: string) => { const [whole, fraction = ""] = value.split("."); return BigInt(whole!) * 1_000_000n + BigInt(fraction.padEnd(6, "0")); };
  if (input.gender !== gender || input.styleName !== source.document.productCategory || numericPrice(input.daxingUnitPrice) !== numericPrice(source.document.outsourcingUnitPrice)) conflict("性别、款式和预算价须沿用已发布预算");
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
  const preparation = (await db.query("SELECT task_id FROM digital_budget_preparations WHERE production_order_id=$1", [orderId])).rows[0];
  if (preparation?.task_id) {
    const tasks = new DigitalProductionTaskService(pool);
    const occurredAt = businessNow().toISOString();
    await tasks.setConditionWithClient(db, actor, preparation.task_id, "business_recorded", true, occurredAt, "原外发单已创建");
    await tasks.completeWithClient(db, actor, preparation.task_id, { occurredAt, note: "原外发单已创建" }, `sourcing-created:${caseId}`);
  }
}

async function checkCurrentBudget(db:Pick<PoolClient,'query'>,orderId:string,budget:{document:BudgetDocument;quote_id?:string;quote_version?:number},correctionCaseId:boolean,lockCraftBasis:boolean){
  const document = budget.document as BudgetDocument;
  const comparison=await readBudgetQuoteComparison(db,orderId,budget);
  if(comparison.pendingProductionChange)conflict('生产用料或工艺已调整，请先核对最新报价及预算');
  if(!['legacy','within_limit'].includes(comparison.state))conflict(`${comparison.reason}；请跟单回预算页处理，未改变原批准合同`);
  const ie=await readBudgetIeAdoption(db,orderId,budget);
  if(ie.required&&(!ie.basis||!document.outsourcingUnitPrice||
    quotationExact(document.outsourcingUnitPrice)!==quotationExact(ie.basis.unitPrice)))
    conflict(ie.reason??'已发布预算的外发价与采用的IE原价不一致，请按原预算版本核对');
  if(ie.required)assertCostSource(document,comparison.baseline);
  const scoped=(doc?:BudgetDocument|null)=>doc?.rows.filter(item=>item.poPrices)??[];
  if(!isDeepStrictEqual(scoped(document),scoped(comparison.baseline)))conflict('分 PO 费用已变化，请核对原报价');
  if(scoped(document).length){
    if(comparison.pendingQuotationVersion)conflict('洗水报价有待确认的变更，请先核对当前报价');
    await assertFrozenBudgetSourcingCraftBasis(db,orderId,comparison.policy,lockCraftBasis);
  }
  if(!correctionCaseId&&ie.basis&&!scoped(document).length)await assertFrozenBudgetSourcingCraftBasis(db,orderId,comparison.policy,lockCraftBasis);
  return {document,ie};
}

// Management and owner decisions operate on the existing case, not on the
// merchandiser's access to the budget. Do not expose its amount to either.
export async function assertAdoptedBudgetCurrent(db:PoolClient,caseId:string){
 const adopted=(await db.query(`SELECT to_jsonb(q)->>'adopted_budget_order_id' AS order_id,
  (to_jsonb(q)->>'adopted_budget_version')::int AS version,to_jsonb(q)->>'adopted_quotation_row_id' AS row_id,q.unit_price::text AS price
  FROM sourcing_ie_quotes q WHERE q.sourcing_case_id=$1 ORDER BY q.quote_version DESC LIMIT 1`,[caseId])).rows[0];
 if(!adopted?.order_id)return;
 // A washing supplement advances the working document, never the IE
 // adoption. Resolve its immutable snapshot, then check the live sources.
 const budget=(await db.query(`SELECT v.* FROM digital_budget_versions v
   JOIN digital_production_child_links link USING(production_order_id)
   WHERE v.production_order_id=$1 AND v.version=$2
    AND link.module='sourcing' AND link.child_id=$3`,[adopted.order_id,adopted.version,caseId])).rows[0];
 if(!budget)conflict('外发采用的预算已变化，请退回跟单核对');
 const {ie}=await checkCurrentBudget(db,adopted.order_id,budget,false,true);
 if(!ie.basis||ie.basis.rowId!==adopted.row_id||quotationExact(ie.basis.unitPrice)!==quotationExact(adopted.price))
  conflict('外发采用的加工依据已变化，请退回跟单核对');
}
