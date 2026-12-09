import type {PoolClient} from "pg";
import {BudgetDocumentSchema} from "@dx-rework/contracts/first-development-budget";
import {
  compareQuotationBudget, quotationExact, QuotationConfirmationSchema,
} from "@dx-rework/contracts/first-development-quotation";
import {isRootActor} from "../access/business-authority.js";
import {memberCanWriteModule} from "../access/member-module-policy.js";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";
import {confirmedIeBudgetBasis, type ConfirmedIeQuote} from "./quotation-ie-budget-basis.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

type BasisRow = ConfirmedIeQuote & {
  source_id:string; source_version:number; source_round:number; order_version:number; line_count:number;
  primary_merchandiser_id:string; product_group:string; design_style_no:string; temporary_style_no:string|null;
  budget_version:number; budget_document:unknown; confirmation:unknown;
  budget_comparable_total:string; confirmed_quote_total:string; frozen_quote_total:string; current_unchanged:boolean;
};
type PoRow = {
  line_id:string; position:number; po_number:string|null; temporary_style_no:string|null;
  color:string; quantity:string; customer_due:string;
};
export type C1SourcingReference = {
  productionOrderId:string; orderVersion:number; budgetVersion:number; quoteId:string; quoteVersion:number;
};
export type C1SourcingLineInput = {
  lineId:string; poNumber:string|null; color:string; quantity:number; factoryDeliveryDate:string;
};

const CAPABILITY = "sourcing:inquiry:create";
const ROLE = "order_merchandiser";
function conflict(message:string):never { throw new ApplicationError("BUDGET_CONFLICT",message,409); }
function missing():never { throw new ApplicationError("NOT_FOUND","本单正式预算不存在或不在授权范围",404); }
function exact(value:unknown):bigint {
  if (typeof value!=="string" || !/^\d+(?:\.\d{1,12})?$/.test(value)) conflict("已冻结的预算或报价金额口径无效");
  return quotationExact(value);
}
function realDate(value:string):boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time=Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10)===value;
}

/**
 * The C1 source is the current native 0250 enrollment, not an old Release
 * marker. Invoke inside the caller's transaction, read-only repeatable-read
 * for a preview, or in the transaction that will create the original case.
 */
export async function readC1SourcingBasis(
  db:PoolClient, actor:TrustedActorContext, productionOrderId:string, lock=false,
) {
  if (actor.authorizationCapability!==CAPABILITY) missing();
  if (lock) await new TaskLifecycleRepository(db).holdLifecycleLock();
  const access=(await db.query<{primary_merchandiser_id:string}>(
    "SELECT primary_merchandiser_id FROM digital_production_orders WHERE production_order_id=$1",[productionOrderId],
  )).rows[0];
  if (!access) return missing();
  const root=isRootActor(actor)&&(await db.query<{allowed:boolean}>(
    "SELECT access_is_root_actor($1) allowed",[actor.actorId],
  )).rows[0]?.allowed===true;
  if (!root && (
    access.primary_merchandiser_id!==actor.actorId || !actor.actorRoles.includes(ROLE)
      || !await firstDevelopmentActiveRole(db,actor.actorId,ROLE,lock)
      || !await memberCanWriteModule(db,actor.actorId,"sourcing")
  )) missing();

  const found=(await db.query<BasisRow>(
    "SELECT o.source_id,o.source_version,o.source_round,o.version AS order_version,o.line_count,"+
    " o.primary_merchandiser_id,o.product_group,o.design_style_no,o.temporary_style_no,"+
    " b.version AS budget_version,v.document AS budget_document,v.budget_comparable_total,v.confirmed_quote_total,"+
    " qv.confirmed_quote_total AS frozen_quote_total,qv.confirmation,qv.quote_id,qv.version,qv.document,"+
    " qv.assignments,qv.assembly,qv.price_sources,"+
    " (b.document=v.document AND q.document=qv.document AND q.assignments=qv.assignments"+
    " AND q.assembly=qv.assembly AND q.price_sources=qv.price_sources"+
    " AND q.consumption_sources=qv.consumption_sources) AS current_unchanged"+
    " FROM digital_production_orders o"+
    " JOIN digital_development_documents source ON source.source_id=o.source_id"+
    " AND source.status='published' AND source.version=o.source_version"+
    " AND source.document->>'craft'='无' AND source.document->>'washing'='免洗'"+
    " AND coalesce(source.document->'craftSteps','[]'::jsonb)='[]'::jsonb"+
    " JOIN digital_commercial_order_rules r USING(production_order_id)"+
    " JOIN digital_budget_preparations p USING(production_order_id)"+
    " JOIN digital_budget_documents b ON b.production_order_id=o.production_order_id"+
    " AND b.version=p.budget_version AND b.status='published'"+
    " JOIN digital_budget_versions v ON v.production_order_id=o.production_order_id AND v.version=b.version"+
    " AND v.quote_id=b.quote_id AND v.quote_version=b.quote_version"+
    " JOIN digital_quotation_documents q ON q.production_order_id=o.production_order_id AND q.source_id=o.source_id"+
    " AND q.quote_id=v.quote_id AND q.version=v.quote_version AND q.confirmed_version=q.version"+
    " JOIN digital_quotation_versions qv ON qv.production_order_id=o.production_order_id AND qv.customer_code=o.customer_code"+
    " AND qv.quote_id=q.quote_id AND qv.version=q.version"+
    " WHERE o.production_order_id=$1 AND r.policy='quote_v1' AND r.workbench_commercial_policy='designer_quote_v1'"+
    (lock?" FOR UPDATE OF b,q":""),
    [productionOrderId],
  )).rows[0];
  if (!found || !found.current_unchanged) return conflict("母单、当前已发布预算或已确认原报价不一致，请回原预算页核对");
  const budget=BudgetDocumentSchema.safeParse(found.budget_document);
  const confirmation=QuotationConfirmationSchema.safeParse(found.confirmation);
  if (!budget.success || !confirmation.success) return conflict("已发布预算或已确认报价依据不完整");
  const ie=confirmedIeBudgetBasis(found);
  if (!ie || ie.sourceVersion!==found.source_version || ie.roundNumber!==found.source_round
    || Object.values(found.assembly!.rows).some(row=>row.kind==="craft")
    || exact(budget.data.outsourcingUnitPrice)!==exact(ie.unitPrice)) {
    return conflict("外发必须沿用本单本轮的已确认 IE 逐件加工价");
  }

  const po=await db.query<PoRow>(
    "SELECT l.line_id,l.position,l.po_number,l.temporary_style_no,l.color,l.customer_warehouse_arrival_date::text AS customer_due,"+
    " (SELECT sum(s.quantity)::text FROM digital_production_po_sizes s WHERE s.line_id=l.line_id) AS quantity"+
    " FROM digital_production_po_lines l WHERE l.production_order_id=$1 ORDER BY l.position",[productionOrderId],
  );
  if (!po.rows.length || po.rows.length!==found.line_count) return conflict("正式母单 PO 明细不完整");
  const lines=po.rows.map((line,index)=>{
    const quantity=Number(line.quantity);
    if (line.position!==index+1 || !Number.isSafeInteger(quantity) || quantity<1) return conflict("正式母单 PO 件数或顺序不完整");
    return {lineId:line.line_id,position:line.position,poNumber:line.po_number,color:line.color,quantity,customerDeliveryDate:line.customer_due,
      alternateStyleNo:line.temporary_style_no||found.temporary_style_no||found.design_style_no};
  });
  const comparison=compareQuotationBudget(budget.data,confirmation.data,lines.reduce((sum,line)=>sum+line.quantity,0));
  if (comparison.state!=="within_limit" || exact(comparison.budgetComparableTotal)!==exact(found.budget_comparable_total)
    || exact(comparison.confirmedQuoteTotal)!==exact(found.confirmed_quote_total)
    || exact(found.frozen_quote_total)!==exact(found.confirmed_quote_total)) {
    return conflict("已发布预算与原确认报价的金额或件数不一致，请核对原版本");
  }

  const reference:C1SourcingReference={productionOrderId,orderVersion:found.order_version,budgetVersion:found.budget_version,
    quoteId:found.quote_id,quoteVersion:found.version};
  return {reference,sourceId:found.source_id,sourceVersion:found.source_version,round:found.source_round,
    gender:["男装","男童"].includes(found.product_group)?"男装" as const:"女装" as const,
    styleName:budget.data.productCategory,orderMerchandiserId:found.primary_merchandiser_id,
    lines,ie,budgetComparableTotal:comparison.budgetComparableTotal,confirmedQuoteTotal:comparison.confirmedQuoteTotal};
}

/** Bind a submitted draft to the authorized current source, never to editable money or mismatched PO identity. */
export async function validateC1SourcingSubmission(
  db:PoolClient,actor:TrustedActorContext,reference:C1SourcingReference,
  input:{estimatedCutPieceSendDate:string;lines:readonly C1SourcingLineInput[]},
) {
  const basis=await readC1SourcingBasis(db,actor,reference.productionOrderId,true);
  if (reference.orderVersion!==basis.reference.orderVersion || reference.budgetVersion!==basis.reference.budgetVersion
    || reference.quoteId!==basis.reference.quoteId || reference.quoteVersion!==basis.reference.quoteVersion) {
    return conflict("母单、预算或报价版本已变，请回原预算页重新发起");
  }
  if (input.lines.length!==basis.lines.length || !realDate(input.estimatedCutPieceSendDate)) {
    return conflict("必须使用全部原 PO 并填写有效的预计发裁片日期");
  }
  const lines=basis.lines.map((line,index)=>{
    const entered=input.lines[index];
    if (!entered || entered.lineId!==line.lineId || entered.poNumber!==line.poNumber || entered.color!==line.color
      || entered.quantity!==line.quantity) return conflict("PO 身份、顺序、颜色和件数必须与正式母单一致");
    if (!realDate(entered.factoryDeliveryDate) || entered.factoryDeliveryDate<input.estimatedCutPieceSendDate
      || entered.factoryDeliveryDate>line.customerDeliveryDate) {
      return conflict("逐 PO 工厂交货日不可早于预计发裁片日、也不可晚于该 PO 的客户交期");
    }
    return {...line,factoryDeliveryDate:entered.factoryDeliveryDate};
  });
  return {...basis,lines};
}
