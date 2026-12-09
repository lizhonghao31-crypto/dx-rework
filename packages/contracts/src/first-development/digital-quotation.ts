// First formal-quotation calculation and validation from fixed Release 1faf2a03.
import {z} from 'zod';
import {calculateBudget,type BudgetDocument,type BudgetRow} from './digital-budget.js';

export const QuotationDecimalSchema=z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,6})?$/,'请输入最多六位小数的非负数字');
export const QuotationResourceSchema=z.object({kind:z.enum(['source','order']),id:z.string().uuid()}).strict();
export type QuotationResource=z.infer<typeof QuotationResourceSchema>;
export const QuotationAssignmentsSchema=z.array(z.object({
  rowId:z.string().uuid(),technicalAssigneeId:z.string().uuid().nullable(),
  priceAssigneeId:z.string().uuid().nullable(),priceRole:z.enum(['sample_designer','ie_reviewer','embroidery_washing_merchandiser','pattern_room_worker']),
}).strict()).max(300);
export type QuotationAssignment=z.infer<typeof QuotationAssignmentsSchema>[number];
export type QuotationMaterialPricingUnit={unit:string;sourceUnit:string;materialBasis:string;actorId:string;version:number;recordedAt:string};
/** Stable provenance for automatic rows; prices stay in the protected document. */
export type QuotationAssembly={schemaVersion:1;sourceVersion:number;roundNumber:number;fingerprint:string;materialPricingUnits?:Record<string,QuotationMaterialPricingUnit>;priorCraftRows?:Record<string,{row:BudgetRow;assignment:QuotationAssignment;priceSource?:{actorId:string;role:string;version:number;recordedAt:string;documentPriceHash?:string;secondaryCraftDecisionId?:string};ref:QuotationAssembly["rows"][string]}>;rows:Record<string,{kind:'material'|'ie'|'craft';sourceRef:string;basis:string;dependencyVersion?:2;assignmentVersion?:number;stage:'development'|'bulk';craftRef?:{libraryId:string;libraryVersion:number;stepId:string|null};artifactRevision?:string;priceBasis?:string}>};

export const QuotationRowInputSchema=z.object({expectedVersion:z.number().int().positive(),consumption:z.union([QuotationDecimalSchema,z.literal('')]).optional(),unitPrice:z.union([QuotationDecimalSchema,z.literal('')]).optional(),pricingUnit:z.string().trim().min(1,'请填写真实计价单位').max(100).optional(),artifactConsumption:z.object({id:z.string().uuid(),version:z.number().int().positive(),materialId:z.string().uuid()}).strict().optional()}).strict().refine(v=>v.consumption!==undefined||v.unitPrice!==undefined||v.artifactConsumption!==undefined||v.pricingUnit!==undefined,'请填写负责的用量、价格或计价单位').refine(v=>!(v.artifactConsumption&&v.consumption!==undefined),'采用成果时不同时提交另一份手工用量');
export const QuotationPricingInputSchema=z.object({
 field:z.enum(['multiplier','customerUnitPrice']),value:QuotationDecimalSchema,
}).strict();
export const QuotationConfirmationSchema=z.object({
  customerCode:z.string().trim().min(1).max(30),
  expectedVersion:z.number().int().positive(),customerConfirmedTotal:QuotationDecimalSchema,
  amountScope:z.enum(['per_piece','order_total']),quantity:z.number().int().positive().max(1_000_000_000).nullable(),
  quantityUnit:z.literal('件'),currency:z.literal('人民币'),taxBasis:z.enum(['excludes_tax','includes_tax']),
  sourceKind:z.literal('explicit_customer_confirmation'),sourceField:z.literal('customerConfirmedTotal'),
  templateVersion:z.literal('online-quotation-v1'),evidenceNote:z.string().trim().min(1).max(2000),
  confirmedAt:z.iso.datetime({offset:true}),
  workbenchPricing:QuotationPricingInputSchema.optional(),
}).strict().refine(v=>v.amountScope==='order_total'?v.quantity!==null:v.quantity===null,'整单金额须填确认件数；单件金额不填整单件数');
export type QuotationConfirmation=z.infer<typeof QuotationConfirmationSchema>;
export type QuotationConsumptionSource={kind:'technical_manual'|'technical_artifact';actorId:string;version:number;recordedAt:string;artifactRef?:{id:string;version:number;materialId?:string}};

export type BudgetQuoteComparison={
  pendingQuotationVersion?:number|null;
  workbenchBasis?:'unconfirmed'|'customer_mismatch'|'adoption_required'|'craft_review_required'|'valid';
  policy:'legacy'|'quote_v1';quoteId:string|null;quoteVersion:number|null;currentConfirmedVersion:number|null;
  state:'legacy'|'waiting_confirmation'|'review_required'|'incomparable'|'within_limit'|'exceeds';reason:string;
  budgetComparableTotal:string|null;confirmedQuoteTotal:string|null;amountScope:'per_piece'|'order_total'|null;
  baseline:BudgetDocument|null;confirmation:QuotationConfirmation|null;
};
const SCALE=1_000_000_000_000n;
// The existing confirmation contract accepts six fractional digits. This
// storage precision is independent of the presentation's display rounding.
const QUOTATION_INPUT_SCALE=1_000_000n;
export function quotationExact(value:string):bigint{
  if(!/^\d+(?:\.\d{1,12})?$/.test(value))throw new Error('金额口径无效');
  const [whole,fraction='']=value.split('.');return BigInt(whole!)*SCALE+BigInt(fraction.padEnd(12,'0'));
}
export function quotationAmount(value:bigint):string{
  const sign=value<0n?'-':'';const n=value<0n?-value:value,f=(n%SCALE).toString().padStart(12,'0').replace(/0+$/,'');
  return `${sign}${n/SCALE}${f?'.'+f:''}`;
}

export type QuotationPricingInput = z.infer<typeof QuotationPricingInputSchema>;

export function calculateQuotationUnitCost(document: BudgetDocument): string | null {
  if (!document.rows.length
    || document.rows.some(row => !row.name || !row.unit || row.consumption === '' || row.unitPrice === '')) return null;
  const total = calculateBudget(document).rows.reduce((amount, row) => amount + quotationExact(row.amount), 0n);
  return quotationAmount(total);
}

type QuotationPricing = {
  status: 'calculated' | 'cost_missing' | 'zero_cost' | 'price_out_of_range';
  customerUnitPrice: string | null;
  multiplierPercent: string | null;
  /** Exact percentage as a fraction of integers for a directly entered price. */
  exactMultiplierPercent: { numerator: string; denominator: string } | null;
};

/** Calculation only. The caller owns cost completeness, adopted versions and confirmation. */
export function calculateQuotationPricing(cost: string | null, rawInput: QuotationPricingInput): QuotationPricing {
  const input = QuotationPricingInputSchema.parse(rawInput);
  const multiplierInput = input.field === 'multiplier';
  const customerUnitPrice = multiplierInput ? null : input.value;
  const pending = { customerUnitPrice, multiplierPercent: null, exactMultiplierPercent: null };
  if (cost === null) return { ...pending, status: 'cost_missing' };
  const costExact = quotationExact(cost);
  if (costExact === 0n) return { ...pending, status: 'zero_cost' };

  const value = quotationExact(input.value);
  if (multiplierInput) {
    // Keep the entire fixed-point product. Round once, only when the result
    // is represented as an amount in the existing six-digit contract.
    const divisor = SCALE * SCALE * 100n / QUOTATION_INPUT_SCALE;
    const priceInMillionths = (costExact * value + divisor / 2n) / divisor;
    const price = quotationAmount(priceInMillionths * (SCALE / QUOTATION_INPUT_SCALE));
    if (!QuotationDecimalSchema.safeParse(price).success) return { ...pending, status: 'price_out_of_range' };
    return { ...pending, status: 'calculated', customerUnitPrice: price, multiplierPercent: input.value };
  }

  const numerator = value * 100n;
  const displayScale = 10_000n;
  const roundedPercent = (numerator * displayScale + costExact / 2n) / costExact;
  return {
    ...pending,
    status: 'calculated',
    multiplierPercent: quotationAmount(roundedPercent * (SCALE / displayScale)),
    exactMultiplierPercent: { numerator: numerator.toString(), denominator: costExact.toString() },
  };
}

export function compareQuotationBudget(document:BudgetDocument,confirmation:QuotationConfirmation,quantity:number){
  if(confirmation.taxBasis!=='excludes_tax')return {state:'incomparable' as const,reason:'客户确认含税金额与当前不含税预算不可直接比较，请核对真实报价口径',budgetComparableTotal:null,confirmedQuoteTotal:confirmation.customerConfirmedTotal};
  if(confirmation.amountScope==='order_total'&&confirmation.quantity!==quantity)return {state:'incomparable' as const,reason:'正式订单件数与客户确认报价件数不一致，请复核报价版本',budgetComparableTotal:null,confirmedQuoteTotal:confirmation.customerConfirmedTotal};
  const cost=quotationExact(calculateBudget(document).cost)*(confirmation.amountScope==='order_total'?BigInt(quantity):1n),limit=quotationExact(confirmation.customerConfirmedTotal);
  return {state:cost<=limit?'within_limit' as const:'exceeds' as const,reason:cost<=limit?'预算总额不高于客户确认报价':'预算总额高于客户确认报价，不能发布（无特批）',budgetComparableTotal:quotationAmount(cost),confirmedQuoteTotal:confirmation.customerConfirmedTotal};
}
