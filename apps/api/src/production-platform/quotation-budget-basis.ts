import type {DevelopmentMaterial} from '@dx-rework/contracts/digital-development';
import {productionLines} from './production-change-scope.js';
import {isDeepStrictEqual} from 'node:util';
import {costSourceIssue,refreshCostRows} from './budget-cost-source.js';
import type {Pool,PoolClient} from 'pg';
import {compareQuotationBudget,type BudgetQuoteComparison,type QuotationConfirmation} from '@dx-rework/contracts/digital-quotation';
import type {BudgetDocument} from '@dx-rework/contracts/digital-budget';
import {ApplicationError} from '../platform/errors.js';
import {approvedSecondaryCraftRows,approvedSecondaryCraftRowsForFrozenSourcing,hasPublishedSecondaryCraft,hasUnmappedSecondaryCraft,requiredCraftRows,secondaryCraftReady,type SecondaryCraftApprovalRef} from './secondary-craft-quotation.js';
import {currentQuotationReviews} from './quotation-workbench.js';
import {assembleQuotation,type AssembledQuotation} from './quotation-assembly.js';
import {developmentDocumentRow} from './development-round-repository.js';
import {confirmedIeBudgetBasis,type ConfirmedIeQuote} from './quotation-ie-budget-basis.js';
type Database=Pick<Pool|PoolClient,'query'>;
export async function hasQuotationSchema(db:Database){return Boolean((await db.query("SELECT to_regclass('digital_quotation_documents') AS relation")).rows[0]?.relation);}
export const designerQuotationPolicy='designer_quote_v1';
export async function workbenchCommercialOrderPolicy(db:Database,orderId:string):Promise<string|null>{
 const row=(await db.query("SELECT to_jsonb(rule)->>'workbench_commercial_policy' AS policy FROM digital_commercial_order_rules rule WHERE production_order_id=$1",[orderId])).rows[0];
 return row?.policy??null;
}
type BudgetQuoteRef={quote_id?:string|null;quote_version?:number|null};
export async function readBudgetIeAdoption(db:Database,orderId:string,ref:BudgetQuoteRef|undefined){
 if(!await hasQuotationSchema(db))return {required:false as const,basis:null,reason:null};
 const row=(await db.query<ConfirmedIeQuote&{
  required:boolean;matches:boolean;live_quote_id:string|null;live_version:number|null;confirmed_version:number|null;
  order_source_id:string|null;quote_source_id:string|null;order_customer:string;customer_code:string|null;
 }>(`SELECT v.quote_id,v.version,v.document,v.assignments,v.price_sources,v.customer_code,
  to_jsonb(v)->'assembly' AS assembly,to_jsonb(v)->'workbench_pricing' AS workbench_pricing,
  q.document->'rows'=v.document->'rows' AS matches,q.quote_id AS live_quote_id,q.version AS live_version,q.confirmed_version,q.source_id AS quote_source_id,
  o.source_id AS order_source_id,o.customer_code AS order_customer,
  COALESCE(to_jsonb(rule)->>'workbench_commercial_policy'='designer_quote_v1' AND (
   to_jsonb(s)->>'workbench_generated_number'='true' OR
   NULLIF(to_jsonb(q)->'assembly','null'::jsonb) IS NOT NULL),false) AS required
  FROM digital_production_orders o
  LEFT JOIN digital_production_sources s ON s.source_id=o.source_id
  LEFT JOIN digital_commercial_order_rules rule USING(production_order_id)
  LEFT JOIN digital_quotation_documents q ON q.production_order_id=o.production_order_id
  LEFT JOIN digital_quotation_versions v ON v.quote_id=q.quote_id AND v.version=$2
  WHERE o.production_order_id=$1`,[orderId,ref?.quote_version??null])).rows[0];
 if(!row?.required)return {required:false as const,basis:null,reason:null};
 if(!row.matches||!ref?.quote_id||ref.quote_id!==row.live_quote_id||!row.version||row.version!==row.confirmed_version||
  row.version!==row.live_version||row.quote_source_id!==row.order_source_id||row.customer_code!==row.order_customer)
  return {required:true as const,basis:null,reason:'请核对本母单当前已确认报价并采用准确版本'};
 const basis=confirmedIeBudgetBasis(row);
 if(basis&&(await currentQuotationReviews(db,row,basis.roundNumber)).length)
  return {required:true as const,basis:null,reason:'原报价有待处理的退回，请在报价中心完成复核后再采用'};
 return {required:true as const,basis,reason:basis?null:'缺少可采用的原IE加工报价，请到报价中心核对报价人、价格和每件单位'};
}
// A supplier contract and any approved sourcing facts retain their immutable
// budget. This exception only opens the native, explicitly returned correction.
export async function readLinkedIeBudgetCorrection(db:Database,orderId:string){
 return (await db.query<{case_id:string;budget_version:number;quote_version:number}>(`
  SELECT link.child_id AS case_id,snapshot.version AS budget_version,snapshot.quote_version
  FROM digital_production_child_links link
  JOIN sourcing_cases source ON source.sourcing_case_id=link.child_id AND source.deleted_at IS NULL
  JOIN LATERAL(SELECT quote.* FROM sourcing_ie_quotes quote WHERE quote.sourcing_case_id=link.child_id
    ORDER BY quote.quote_version DESC LIMIT 1) adopted ON to_jsonb(adopted)->>'adopted_budget_order_id'=link.production_order_id::text
  JOIN digital_budget_versions snapshot ON snapshot.production_order_id=link.production_order_id
    AND snapshot.version=(to_jsonb(adopted)->>'adopted_budget_version')::int
  WHERE link.module='sourcing' AND link.production_order_id=$1
    AND sourcing_current_status(link.child_id)='pending_merchandiser_correction'
    AND NOT EXISTS(SELECT 1 FROM sourcing_approval_snapshots approval WHERE approval.sourcing_case_id=link.child_id)
 `,[orderId])).rows[0]??null;
}
export async function formalOrderQuantity(db:Database,orderId:string):Promise<number>{
 return Number((await db.query('SELECT coalesce(sum(s.quantity),0)::text AS quantity FROM digital_production_po_lines l JOIN digital_production_po_sizes s USING(line_id) WHERE l.production_order_id=$1',[orderId])).rows[0]?.quantity??0);
}
const budgetCraftBasisPrompt='请先核对本单当前工艺批准版本及客户确认报价';
function budgetCraftBasisReason(names:readonly string[]=[]){
 const unique=[...new Set(names.filter(Boolean))];
 return unique.length?`${budgetCraftBasisPrompt}（需核对：${unique.join('、')}）`:budgetCraftBasisPrompt;
}
/** Read the same currently applicable original decisions for preview and for
 * the real command. Only the latter requests locks under the lifecycle lock. */
async function currentBudgetCraftBasisIssue(db:Database,quote:AssembledQuotation,stored:SecondaryCraftApprovalRef[]|null,lock:boolean,frozenSourcing=false):Promise<string|null>{
 if(await hasUnmappedSecondaryCraft(db,quote))return budgetCraftBasisReason();
 const rows=requiredCraftRows(quote);
 if(!rows.length)return null;
 if(!Array.isArray(stored)||!await secondaryCraftReady(db))return budgetCraftBasisReason();
 const {required,confirmed}=await (frozenSourcing?approvedSecondaryCraftRowsForFrozenSourcing:approvedSecondaryCraftRows)(db,quote,lock);
 const isMatching=(item:SecondaryCraftApprovalRef)=>{
  const actual=confirmed.get(item.rowId);
  return actual?.revision===item.revision&&actual.decisionId===item.decisionId&&actual.actorId===item.actorId;
 };
 if(required.length>0&&confirmed.size===required.length&&stored.length===required.length&&stored.every(isMatching))return null;
 const mismatched=new Set(stored.filter(item=>!isMatching(item)).map(item=>item.rowId));
 const recorded=new Set(stored.map(item=>item.rowId));
 return budgetCraftBasisReason(quote.document.rows.filter(row=>mismatched.has(row.rowId)||
  required.some(item=>item.rowId===row.rowId)&&(!confirmed.has(row.rowId)||!recorded.has(row.rowId))).map(row=>row.name));
}
export async function hasCurrentBudgetCraftBasis(db:Database,quote:AssembledQuotation,stored:SecondaryCraftApprovalRef[]|null,lock:boolean){
 return !(await currentBudgetCraftBasisIssue(db,quote,stored,lock));
}
async function budgetCraftBasisIssue(db:Database,orderId:string,policy:BudgetQuoteComparison['policy'],lock=false,frozenSourcing=false):Promise<string|null>{
 if(policy==='legacy'||!await hasQuotationSchema(db))return null; // No new gate for original commercial enrollment.
 const result=(await db.query<AssembledQuotation&{approvals:SecondaryCraftApprovalRef[]|null}>(`SELECT q.*,
  to_jsonb(v)->'secondary_craft_approvals' approvals FROM digital_quotation_documents q
  LEFT JOIN digital_quotation_versions v ON v.quote_id=q.quote_id AND v.version=q.confirmed_version
  WHERE q.production_order_id=$1`,[orderId])).rows[0];
 if(result)return currentBudgetCraftBasisIssue(db,result,result.approvals,lock,frozenSourcing);
 const source=(await db.query('SELECT source_id FROM digital_production_orders WHERE production_order_id=$1',[orderId])).rows[0];
 return await hasPublishedSecondaryCraft(db,source?.source_id??null)?budgetCraftBasisReason():null;
}
export function frozenBudgetSourcingCraftIssue(db:Database,orderId:string,policy:BudgetQuoteComparison['policy'],lock=false){
 return budgetCraftBasisIssue(db,orderId,policy,lock,true);
}
export async function assertFrozenBudgetSourcingCraftBasis(db:Database,orderId:string,policy:BudgetQuoteComparison['policy'],lock:boolean){
 const reason=await frozenBudgetSourcingCraftIssue(db,orderId,policy,lock);
 if(reason)throw new ApplicationError('BUDGET_QUOTE_BASIS_CONFLICT',reason,409);
}
export async function budgetCraftBasisIsCurrent(db:Database,orderId:string,policy:BudgetQuoteComparison['policy'],lock=false){
 return !(await budgetCraftBasisIssue(db,orderId,policy,lock));
}
export async function assertBudgetCraftBasis(db:Database,orderId:string,policy:BudgetQuoteComparison['policy'],lock=true){
 const reason=await budgetCraftBasisIssue(db,orderId,policy,lock);
 if(reason)throw new ApplicationError('BUDGET_QUOTE_BASIS_CONFLICT',reason,409);
}

export async function ensureQuotationBudget(db:PoolClient,orderId:string,actorId:string){
 if(!await hasQuotationSchema(db))return;
 const order=(await db.query('SELECT * FROM digital_production_orders WHERE production_order_id=$1 FOR UPDATE',[orderId])).rows[0];
 if(!order)return;
 const candidates=(await db.query('SELECT * FROM digital_quotation_documents WHERE production_order_id=$1 OR ($2::uuid IS NOT NULL AND source_id=$2) FOR UPDATE',[orderId,order.source_id])).rows;
 if(candidates.length>1)throw new ApplicationError('QUOTATION_RESOURCE_CONFLICT','订单与开发来源各有独立报价，不能自动合并或覆盖确认依据；请先核对原报价',409);
 const quote=candidates[0];
 if(!quote)return;
 if(!quote.production_order_id){
  await db.query('UPDATE digital_quotation_documents SET production_order_id=$2 WHERE quote_id=$1',[quote.quote_id,orderId]);
  // The customer may have accepted a per-piece price before sending the PO.
  // Attach only the actual count to the live view. Frozen quotes stay as issued.
  if(quote.assembly?.costSheet){
   const lines=await productionLines(db,orderId);
   const pieces=lines.reduce((sum,line)=>sum+line.quantity,0);
   if(pieces)await db.query("UPDATE digital_quotation_documents SET assembly=jsonb_set(assembly,'{costSheet,pieces}',to_jsonb($2::bigint)) WHERE quote_id=$1",[quote.quote_id,pieces]);
   if(lines.length>1&&order.source_id){
    const basis=await developmentDocumentRow(db,order.source_id);
    if(basis?.document.materials.some((m:DevelopmentMaterial)=>m.garmentColor&&lines.some(l=>l.color===m.garmentColor)))
     await assembleQuotation(db,order.source_id,actorId);
   }
  }
 }
 if(!quote.confirmed_version)return;
 const rule=(await db.query("SELECT to_jsonb(rule)->>'workbench_commercial_policy' AS policy FROM digital_commercial_order_rules rule WHERE production_order_id=$1",[orderId])).rows[0];
 if(!rule)return; // Explicit historical adoption is separate; never infer consent.
 const current=(await db.query('SELECT * FROM digital_budget_documents WHERE production_order_id=$1 FOR UPDATE',[orderId])).rows[0];
 if(current&&(rule.policy!==designerQuotationPolicy||current.quote_id!==quote.quote_id||!current.quote_version||
    current.quote_version>=quote.confirmed_version||quote.version!==quote.confirmed_version))return;
 const version=(await db.query<ConfirmedIeQuote&{customer_code:string;secondary_craft_approvals:SecondaryCraftApprovalRef[]|null}>(
  'SELECT * FROM digital_quotation_versions WHERE quote_id=$1 AND version=$2',[quote.quote_id,quote.confirmed_version])).rows[0];
 if(!version||rule.policy===designerQuotationPolicy&&version.customer_code!==order.customer_code)return;
 if(!await hasCurrentBudgetCraftBasis(db,quote,version.secondary_craft_approvals??null,true))return;
 const ie=rule.policy===designerQuotationPolicy?confirmedIeBudgetBasis(version):null;
 if(current){
  // A confirmed cost change creates a new working version only. Never rebase
  // an external case (including a returned case) or a price-only correction.
  if(!ie||(await db.query("SELECT 1 FROM digital_production_child_links WHERE production_order_id=$1 AND module='sourcing'",[orderId])).rowCount)return;
  const previous=await adoptedCostSource(db,quote.quote_id,current.quote_version);
  if(!previous||isDeepStrictEqual(previous.rows,version.document.rows)||costSourceIssue(current.document,previous))return;
  const next=refreshCostRows(current.document,previous,version.document,ie.unitPrice);
  if(!next||costSourceIssue(next,version.document))return;
  await storeBudgetAdoption(db,orderId,current.version+1,actorId,quote.quote_id,quote.confirmed_version,next);
  return;
 }
 const document=ie?{...version.document,outsourcingUnitPrice:ie.unitPrice}:version.document;
 await storeBudgetAdoption(db,orderId,1,actorId,quote.quote_id,quote.confirmed_version,document);
}
export async function adoptedCostSource(db:Database,quoteId:string,version:number):Promise<BudgetDocument|undefined>{
 return (await db.query('SELECT document FROM digital_quotation_versions WHERE quote_id=$1 AND version=$2',[quoteId,version])).rows[0]?.document;
}
export async function storeBudgetAdoption(db:PoolClient,orderId:string,next:number,actorId:string,quoteId:string,version:number,document:BudgetDocument){
 await db.query('INSERT INTO digital_budget_quote_conversions(production_order_id,quote_id,quote_version,created_budget_version) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[orderId,quoteId,version,next]);
 await db.query(`INSERT INTO digital_budget_documents(production_order_id,version,status,document,updated_by,quote_id,quote_version) VALUES($1,$2,'draft',$3,$4,$5,$6)
  ON CONFLICT(production_order_id) DO UPDATE SET version=EXCLUDED.version,status='draft',document=EXCLUDED.document,quote_id=EXCLUDED.quote_id,quote_version=EXCLUDED.quote_version,updated_by=EXCLUDED.updated_by,updated_at=CURRENT_TIMESTAMP,published_at=NULL`,[orderId,next,JSON.stringify(document),actorId,quoteId,version]);
}
export async function readBudgetQuoteComparison(db:Database,orderId:string,budget:{document:BudgetDocument;quote_id?:string|null;quote_version?:number|null}|undefined,historical=false):Promise<BudgetQuoteComparison>{
 const legacy:BudgetQuoteComparison={policy:'legacy',quoteId:null,quoteVersion:null,currentConfirmedVersion:null,state:'legacy',reason:'历史预算，未补造客户确认报价',budgetComparableTotal:null,confirmedQuoteTotal:null,amountScope:null,baseline:null,confirmation:null};
 if(!await hasQuotationSchema(db))return legacy;
 const rule=(await db.query("SELECT to_jsonb(rule)->>'workbench_commercial_policy' AS policy FROM digital_commercial_order_rules rule WHERE production_order_id=$1",[orderId])).rows[0];
 if(!rule)return legacy;
 const scoped=rule.policy===designerQuotationPolicy&&!historical;
 const quote=(await db.query(`SELECT q.quote_id,q.version,q.confirmed_version,v.customer_code AS confirmed_customer,o.customer_code AS order_customer
   FROM digital_quotation_documents q JOIN digital_production_orders o USING(production_order_id)
   LEFT JOIN digital_quotation_versions v ON v.quote_id=q.quote_id AND v.version=q.confirmed_version
   WHERE q.production_order_id=$1`,[orderId])).rows[0];
 const comparison:BudgetQuoteComparison={...legacy,policy:'quote_v1',state:'waiting_confirmation',reason:'等待客户确认报价与正式下单，不能发布预算',currentConfirmedVersion:quote?.confirmed_version??null,pendingQuotationVersion:quote&&quote.version!==quote.confirmed_version?quote.version:null,...(scoped?{workbenchBasis:'unconfirmed'}:{})};
 if(!quote?.confirmed_version)return comparison;
 if(scoped&&quote.confirmed_customer!==quote.order_customer)return {...comparison,workbenchBasis:'customer_mismatch',state:'incomparable',reason:'客户确认报价所属客户与当前订单不一致，请核对原报价'};
 if(!budget?.quote_id||!budget.quote_version||budget.quote_id!==quote.quote_id||!historical&&budget.quote_version!==quote.confirmed_version)return {...comparison,state:'review_required',reason:'客户确认报价已有新版本，请跟单明确采用后复核预算',...(scoped?{workbenchBasis:'adoption_required'}:{})};
 const source=(await db.query('SELECT document,confirmation,customer_code FROM digital_quotation_versions WHERE quote_id=$1 AND version=$2',[budget.quote_id,budget.quote_version])).rows[0];
 if(!source)throw new ApplicationError('BUDGET_QUOTE_BASIS_MISSING','报价对照依据缺失，未放行预算',409);
 if(source.customer_code!==quote.order_customer)return {...comparison,state:'incomparable',reason:'客户确认报价所属客户与当前订单不一致，不能发布预算'};
 const confirmation=source.confirmation as QuotationConfirmation;
 // Restrict new work only when the confirmed version predates an effective production amendment.
 // Reading a historical snapshot never projects later changes into it.
 if(!historical&&comparison.pendingQuotationVersion&&(await db.query("SELECT to_regclass('digital_development_amendments') AS rel")).rows[0]?.rel){
   const pending=await db.query(`SELECT 1 FROM digital_quotation_documents q
     JOIN digital_quotation_versions v ON v.quote_id=q.quote_id AND v.version=q.confirmed_version
     JOIN digital_development_amendments a ON a.source_id=q.source_id
     WHERE q.quote_id=$1 AND a.changes->0->>'field' IN ('productionMaterial','designerUsage','productionCraft')
       AND a.document_version > (to_jsonb(v)->'assembly'->>'sourceVersion')::int
       AND a.document_version <= (to_jsonb(q)->'assembly'->>'sourceVersion')::int
       AND q.document->'rows' IS DISTINCT FROM v.document->'rows' LIMIT 1`,[budget.quote_id]);
   if(pending.rowCount)comparison.pendingProductionChange=true;
 }
 return {...comparison,...compareQuotationBudget(budget.document,confirmation,historical&&confirmation.quantity!==null?confirmation.quantity:await formalOrderQuantity(db,orderId)),quoteId:budget.quote_id,quoteVersion:budget.quote_version,baseline:source.document,confirmation,amountScope:confirmation.amountScope,...(scoped?{workbenchBasis:'valid'}:{})};
}
