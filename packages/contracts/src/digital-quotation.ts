import {z} from 'zod';
import {calculateBudget,type BudgetDocument,type BudgetRow} from './digital-budget.js';

export const QuotationDecimalSchema=z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,6})?$/,'请输入最多六位小数的非负数字');
export const QuotationResourceSchema=z.object({kind:z.enum(['source','order']),id:z.string().uuid()}).strict();
export type QuotationResource=z.infer<typeof QuotationResourceSchema>;
export const QuotationAssignmentsSchema=z.array(z.object({
  rowId:z.string().uuid(),technicalAssigneeId:z.string().uuid().nullable(),
  priceAssigneeId:z.string().uuid().nullable(),priceRole:z.enum(['sample_designer','ie_reviewer','embroidery_washing_merchandiser','pattern_room_worker','bonding_worker']),
}).strict()).max(300);
export type QuotationAssignment=z.infer<typeof QuotationAssignmentsSchema>[number];
export type QuotationMaterialPricingUnit={unit:string;sourceUnit:string;materialBasis:string;actorId:string;version:number;recordedAt:string};
/** Stable provenance for automatic rows; prices stay in the protected document. */
export type QuotationAssembly={costSheet?:DesignCostSheet;schemaVersion:1;sourceVersion:number;roundNumber:number;fingerprint:string;materialPricingUnits?:Record<string,QuotationMaterialPricingUnit>;priorCraftRows?:Record<string,{row:BudgetRow;assignment:QuotationAssignment;priceSource?:{actorId:string;role:string;version:number;recordedAt:string;documentPriceHash?:string;secondaryCraftDecisionId?:string};ref:QuotationAssembly["rows"][string]}>;rows:Record<string,{kind:'material'|'ie'|'craft'|'processing';sourceRef:string;quoteRound?:number;basis:string;dependencyVersion?:2;assignmentVersion?:number;stage:'development'|'bulk';craftRef?:{libraryId:string;libraryVersion:number;stepId:string|null};artifactRevision?:string;priceBasis?:string}>};
export const IePriceInputSchema=z.object({expectedVersion:z.number().int().positive(),unitPrice:QuotationDecimalSchema,finishingUnitPrice:QuotationDecimalSchema.nullable().optional()}).strict();
export const MaterialPricingUnitSchema=z.object({expectedVersion:z.number().int().positive(),pricingUnit:z.string().trim().min(1,'请填写真实计价单位').max(100)}).strict();
// Validate new quotes on write. Legacy snapshots and cost quantities retain their precision.
export const quotationPriceValid=(value:string)=>/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(value);
export const QuotationPricingInputSchema=z.object({
 field:z.enum(['multiplier','customerUnitPrice']),value:QuotationDecimalSchema,
 tax:z.object({rate:z.union([QuotationDecimalSchema,z.literal('')]),basis:z.enum(['includes_tax','excludes_tax']),
   grossInput:z.literal(true).optional()}).strict().optional(),
}).strict();
export const QuotationConfirmationSchema=z.object({
  customerCode:z.string().trim().min(1).max(30),
  expectedVersion:z.number().int().positive(),customerConfirmedTotal:QuotationDecimalSchema,
  amountScope:z.enum(['per_piece','order_total']),quantity:z.number().int().positive().max(1_000_000_000).nullable(),
  quantityUnit:z.literal('件'),currency:z.literal('人民币'),taxBasis:z.enum(['excludes_tax','includes_tax']),
  sourceKind:z.literal('explicit_customer_confirmation'),sourceField:z.literal('customerConfirmedTotal'),
  templateVersion:z.literal('online-quotation-v1'),evidenceNote:z.string().trim().min(1).max(2000),
  confirmedAt:z.iso.datetime({offset:true}),
  reviseConfirmed:z.literal(true).optional(),
  workbenchPricing:QuotationPricingInputSchema.optional(),
}).strict().refine(v=>v.amountScope==='order_total'?v.quantity!==null:v.quantity===null,'整单金额须填确认件数；单件金额不填整单件数');
export type QuotationConfirmation=z.infer<typeof QuotationConfirmationSchema>&{netUnitPrice?:string};
export type QuotationConsumptionSource={kind:'technical_manual'|'technical_artifact'|'designer_usage';actorId:string;version:number;recordedAt:string;artifactRef?:{id:string;version:number;materialId?:string}};
export type QuotationRowPriceBasis={version:number;origin:'development_document'|'ie_price'|'approved_craft'|'responsible_price';decisionId?:string};
export type QuotationVisibleRow=Omit<BudgetRow,'unitPrice'|'consumption'> & {finishingUnitPrice?:string;ieFinishing?:boolean;secondaryCraftEntry?:boolean;priceBasis?:QuotationRowPriceBasis;craftBasis?:{stage:'development'|'bulk';libraryId:string;libraryVersion:number;stepId:string|null};unitPrice:string|null;consumption:string|null;assignment:QuotationAssignment;technicalUsage?:'required'|'not_applicable'|'unknown';canEditPrice:boolean;canEditPricingUnit?:boolean;pricingUnitSource?:{sourceUnit:string;version:number;recordedAt:string};consumptionSource:QuotationConsumptionSource|null;technicalConsumptionIssue?:'unit_mismatch'};
export const IeProcessingStateSchema=z.enum(['waiting','awaiting_price','priced']);
export const IeProcessingQuerySchema=z.object({page:z.coerce.number().int().min(1).max(100_000).default(1),
 search:z.string().trim().max(100).default(''),state:z.union([z.literal('all'),IeProcessingStateSchema]).default('all')}).strict();
export const QuotationStyleImageSchema=z.object({sourceId:z.uuid(),attachmentId:z.uuid(),documentVersion:z.number().int().positive()}).strict();
export const IeProcessingBasisSchema=z.object({
 sourceVersion:z.number().int().positive(),developmentType:z.string(),template:z.string(),instructions:z.string(),craft:z.string(),washing:z.string(),
 materials:z.array(z.object({category:z.string(),name:z.string(),specification:z.string()})),
 sizeUnit:z.string(),sizes:z.array(z.string()),measurements:z.array(z.object({name:z.string(),values:z.array(z.string())})),
 quantity:z.number().int().positive().nullable(),technicalVersion:z.number().int().positive().nullable(),
 formalPoNos:z.array(z.string()),styleImage:QuotationStyleImageSchema.nullable(),
}).strict();
export const IeProcessingEntrySchema=z.object({resource:QuotationResourceSchema,quoteId:z.string().uuid(),rowId:z.string().uuid(),
 version:z.number().int().positive(),round:z.number().int().positive(),styleNo:z.string(),customerCode:z.string().nullable(),
 assigneeId:z.string().uuid().nullable(),assigneeName:z.string().nullable(),state:IeProcessingStateSchema,canEditPrice:z.boolean(),orderRush:z.literal(true).optional(),
 styleName:z.string().nullable().optional(),
 basis:IeProcessingBasisSchema.nullable().optional(),
 priceReview:z.object({reviewId:z.uuid(),reason:z.string(),status:z.enum(['returned','resubmitted']),
  resubmitFieldVersion:z.number().int().positive().nullable(),canResubmit:z.boolean()}).strict().nullable().optional()}).strict();
export const IeProcessingDirectorySchema=z.object({page:z.number().int().positive(),pageSize:z.literal(15),total:z.number().int().nonnegative(),
 items:z.array(IeProcessingEntrySchema).max(15)}).strict();
export type IeProcessingEntry=z.infer<typeof IeProcessingEntrySchema>;
export type IeProcessingQuery=z.infer<typeof IeProcessingQuerySchema>;
export const UnifiedIeDirectoryKindSchema=z.enum(['processing_quote','sourcing_review','rework_review']);
export const UnifiedIeDirectoryStateSchema=z.enum(['not_started','awaiting_price','returned','priced']);
export const UnifiedIeDirectoryQuerySchema=z.object({kind:z.union([z.literal('all'),UnifiedIeDirectoryKindSchema]).default('all'),
 state:z.union([z.literal('all'),UnifiedIeDirectoryStateSchema]).optional(),
 page:z.coerce.number().int().min(1).max(100_000).default(1),search:z.string().trim().max(100).default('')}).strict();
export const UnifiedIeDirectoryEntrySchema=z.object({kind:UnifiedIeDirectoryKindSchema,objectId:z.uuid(),entryId:z.uuid(),
 resourceId:z.uuid(),orderId:z.string().nullable(),styleNo:z.string().nullable(),customerCode:z.string().nullable(),styleName:z.string().nullable().optional(),
 version:z.number().int().positive(),round:z.number().int().positive().nullable(),nativeStatus:z.string(),state:UnifiedIeDirectoryStateSchema,orderRush:z.literal(true).optional(),sortAt:z.iso.datetime({offset:true}),
 assigneeName:z.string().nullable().optional(),pricing:z.discriminatedUnion('kind',[
  z.object({kind:z.literal('single'),amount:QuotationDecimalSchema,unit:z.string()}),z.object({kind:z.literal('multiple')}),
 ]).nullable().optional()}).strict();
export const UnifiedIeDirectoryPageSchema=z.object({page:z.number().int().positive(),pageSize:z.literal(15),total:z.number().int().nonnegative(),
 items:z.array(UnifiedIeDirectoryEntrySchema).max(15)}).strict();
export type UnifiedIeDirectoryQuery=z.infer<typeof UnifiedIeDirectoryQuerySchema>;
export type UnifiedIeDirectoryEntry=z.infer<typeof UnifiedIeDirectoryEntrySchema>;
export const QuotationReadinessSchema=z.object({
  canMeasure:z.boolean(),canConfirm:z.boolean(),reasons:z.array(z.string()),
}).strict();
export type QuotationReadiness=z.infer<typeof QuotationReadinessSchema>;
export const DesignerQuotationStatusCodeSchema=z.enum(['not_started','needs_information','awaiting_price','returned','awaiting_review',
  'awaiting_craft_approval','awaiting_customer_confirmation','confirmed','unverified','unavailable','forbidden']);
export type DesignerQuotationStatusCode=z.infer<typeof DesignerQuotationStatusCodeSchema>;
export const DESIGNER_QUOTATION_STATUS_DISPLAY={
  not_started:{label:'未开始',tone:'neutral'},needs_information:{label:'缺资料',tone:'danger'},awaiting_price:{label:'待报价',tone:'danger'},
  returned:{label:'待修改',tone:'danger'},awaiting_review:{label:'待复核',tone:'warning'},awaiting_craft_approval:{label:'待工艺审批',tone:'warning'},
  awaiting_customer_confirmation:{label:'待客户确认',tone:'warning'},confirmed:{label:'客户已确认',tone:'success'},
  unverified:{label:'待核对',tone:'neutral'},unavailable:{label:'读取失败',tone:'neutral'},forbidden:{label:'无权查看',tone:'neutral'},
} as const satisfies Record<DesignerQuotationStatusCode,{label:string;tone:'neutral'|'danger'|'warning'|'success'}>;
export const DesignerQuotationRowStateSchema=z.enum(['needs_information','awaiting_price','returned','awaiting_review','awaiting_craft_approval','complete']);
export const DesignerQuotationStatusSchema=z.object({
  resource:QuotationResourceSchema,quoteId:z.string().uuid().nullable(),version:z.number().int().nonnegative(),
  sourceVersion:z.number().int().positive().nullable(),roundNumber:z.number().int().positive().nullable(),confirmedVersion:z.number().int().positive().nullable(),
  state:DesignerQuotationStatusCodeSchema,reasons:z.array(z.string()),
  completed:z.number().int().nonnegative(),applicable:z.number().int().nonnegative(),
  rows:z.array(z.object({rowId:z.string().uuid(),state:DesignerQuotationRowStateSchema}).strict()),
}).strict();
export type DesignerQuotationStatus=z.infer<typeof DesignerQuotationStatusSchema>;
const quotationSnapshotDecimal=z.string().regex(/^\d+(?:\.\d{1,12})?$/);
const quotationSnapshotBasis=z.object({quoteVersion:z.number().int().positive(),cost:quotationSnapshotDecimal,
  input:QuotationPricingInputSchema,grossUnitPrice:quotationSnapshotDecimal.nullable().optional(),customerUnitPrice:quotationSnapshotDecimal}).strict();
export const QuotationConfirmedPricingSnapshotSchema=z.discriminatedUnion('status',[
  quotationSnapshotBasis.extend({status:z.literal('calculated'),multiplierPercent:quotationSnapshotDecimal.nullable(),
    exactMultiplierPercent:z.object({numerator:z.string().regex(/^\d+$/),denominator:z.string().regex(/^[1-9]\d*$/)}).strict().nullable()}),
  quotationSnapshotBasis.extend({status:z.literal('zero_cost'),cost:z.string().regex(/^0+(?:\.0{1,12})?$/),
    input:QuotationPricingInputSchema.extend({field:z.literal('customerUnitPrice')}),multiplierPercent:z.null(),exactMultiplierPercent:z.null()}),
]);
export type QuotationConfirmedPricingSnapshot=z.infer<typeof QuotationConfirmedPricingSnapshotSchema>;
export type QuotationSheet={
  costReviews?:CostReviewHeader[];
  // Owner-only projection when the latest cost version differs from the confirmed quote.
  costPrice?:{state:'confirmed';pricing:QuotationConfirmedPricingSnapshot}|{state:'changed'|'invalid'};
  defaultCostFees?:CostFees;
  costSheet?:DesignCostSheet;
  canEditCosts?:true;
  canSendFormalCosts?:true;
  pendingPatternRound?:number;
  priorCraftRows?:Array<{row:BudgetRow;stage:'development'|'bulk'}>;
  automatic?:boolean;
  requiresWorkbenchPricing?:true;
  craftApprovalState?:'waiting'|'complete';
  complete?:boolean;
  workbenchReadiness?:QuotationReadiness;
  presentation?:{styleName:string|null;round:number|null;sourceVersion:number|null};
  designerStatus?:DesignerQuotationStatus;
  confirmedPricing?:QuotationConfirmedPricingSnapshot|null;
  commandReceipt?:{action:string;appliedVersion:number};
  quoteId:string|null;resource:QuotationResource;productionOrderId:string|null;sourceId:string|null;
  designStyleNo:string;designerId:string;customerCode:string|null;version:number;status:'draft'|'confirmed';confirmedVersion:number|null;versions:number[];
  document:BudgetDocument|null;rows:QuotationVisibleRow[];assignments:QuotationAssignment[];
  confirmation:QuotationConfirmation|null;confirmedBy?:string;canStructure:boolean;canConfirm:boolean;canRevisePrice?:true;fullCost:boolean;
  budget:{state:'waiting_formal_order'|'waiting_confirmation'|'confirmed'|'created'|'review_required'|'legacy_published';version:number|null;workbench?:{canOpen:boolean;canEdit:boolean;reason:string}};
};
export type BudgetQuoteComparison={
  pendingProductionChange?:true;
  pendingQuotationVersion?:number|null;
  workbenchBasis?:'unconfirmed'|'customer_mismatch'|'adoption_required'|'craft_review_required'|'valid';
  policy:'legacy'|'quote_v1';quoteId:string|null;quoteVersion:number|null;currentConfirmedVersion:number|null;
  state:'legacy'|'waiting_confirmation'|'review_required'|'incomparable'|'within_limit'|'exceeds';reason:string;
  budgetComparableTotal:string|null;confirmedQuoteTotal:string|null;netUnitLimit?:string;amountScope:'per_piece'|'order_total'|null;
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
const draftRecord=z.object({confirmedAt:z.union([z.iso.datetime({offset:true}),z.literal('')]),evidenceNote:z.string().max(2000)}).strict();
export const SaveQuotationPricingDraftSchema = z.object({
  expectedVersion: z.number().int().positive(),
  reviseConfirmed:z.literal(true).optional(),
  input: QuotationPricingInputSchema,record:draftRecord.optional(),
}).strict();

const quotationReviewField = z.enum(['consumption', 'unitPrice']);
export type QuotationReviewField = z.infer<typeof quotationReviewField>;
const reviewFieldVersion = z.number().int().positive();
export const QuotationLineReviewCommandSchema = z.discriminatedUnion('action', [
  z.object({action:z.literal('return'), rowId:z.string().uuid(), field:quotationReviewField, expectedRound:z.number().int().positive(),
    expectedFieldVersion:reviewFieldVersion.nullable(), reason:z.string().trim().min(1).max(500)}).strict(),
  z.object({action:z.literal('resubmit'), reviewId:z.string().uuid(), expectedFieldVersion:reviewFieldVersion}).strict(),
  z.object({action:z.literal('resolve'), reviewId:z.string().uuid(), expectedFieldVersion:reviewFieldVersion}).strict(),
]);
export type QuotationLineReviewCommand = z.infer<typeof QuotationLineReviewCommandSchema>;

/** Totals adopted quotation rows. The original budget totals keep their own freight and CM rules. */
export function calculateQuotationUnitCost(document: BudgetDocument): string | null {
  if (!document.rows.length
    || document.rows.some(row => !row.name || !row.unit || row.consumption === '' || row.unitPrice === '')) return null;
  return calculateBudget({...document,cm:'0',freight:'0'}).cost;
}

type QuotationPricing = {
  grossUnitPrice?:string|null;
  status: 'calculated' | 'cost_missing' | 'zero_cost' | 'price_out_of_range';
  customerUnitPrice: string | null;
  multiplierPercent: string | null;
  /** Exact percentage as a fraction of integers for a directly entered price. */
  exactMultiplierPercent: { numerator: string; denominator: string } | null;
};

// A manual amount is authoritative. Never feed its rounded percentage back into pricing.
function priceWithTax(cost:string|null,input:QuotationPricingInput,tax:NonNullable<QuotationPricingInput['tax']>):QuotationPricing {
  const pending={customerUnitPrice:null,grossUnitPrice:null,multiplierPercent:null,exactMultiplierPercent:null};
  const invalid={...pending,status:'price_out_of_range' as const};
  const direct=input.field==='customerUnitPrice';
  if((!direct&&tax.grossInput)||(direct&&!quotationPriceValid(input.value)))return invalid;
  const scale=100n*SCALE;
  const factor=tax.rate===''?null:scale+quotationExact(tax.rate);
  const rounded=(n:bigint,d:bigint)=>(n+d/2n)/d;
  const cents=SCALE/100n;
  if(tax.grossInput&&factor===null)return {...pending,status:'cost_missing',grossUnitPrice:input.value};
  if(!direct&&(cost===null||quotationExact(cost)===0n))return {...pending,status:cost===null?'cost_missing':'zero_cost'};
  const value=quotationExact(input.value);
  const net=direct?(tax.grossInput?rounded(value*scale,factor!*cents):value/cents)
    :rounded(quotationExact(cost!)*value,scale*cents);
  const customerUnitPrice=quotationAmount(net*cents);
  const grossUnitPrice=tax.grossInput?input.value:factor===null?null:quotationAmount(rounded(net*factor,scale)*cents);
  if(!quotationPriceValid(customerUnitPrice)||(grossUnitPrice!==null&&!quotationPriceValid(grossUnitPrice)))return invalid;
  const pricing=direct?calculateQuotationPricing(cost,{field:'customerUnitPrice',value:customerUnitPrice})
    :{...pending,status:'calculated' as const,multiplierPercent:input.value};
  return {...pricing,customerUnitPrice,grossUnitPrice};
}

/** Calculation only. The caller owns cost completeness, adopted versions and confirmation. */
export function calculateQuotationPricing(cost: string | null, rawInput: QuotationPricingInput): QuotationPricing {
  const input = QuotationPricingInputSchema.parse(rawInput);
  if(input.tax)return priceWithTax(cost,input,input.tax);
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

type QuotationDraftReviewRow = {
  complete: boolean;
  reviews: readonly ('returned' | 'resubmitted')[];
  craftApproval: 'not_applicable' | 'pending' | 'approved';
};

/** Read-facing status only. Confirmation must still check the actual adopted identities under lock. */
export function quotationDraftReviewSummary(rows: readonly QuotationDraftReviewRow[]) {
  const counts = { returned: 0, resubmitted: 0, incomplete: 0, pendingCraftApproval: 0 };
  for (const row of rows) {
    for (const review of row.reviews) counts[review]++;
    if (!row.complete) counts.incomplete++;
    if (row.craftApproval === 'pending') counts.pendingCraftApproval++;
  }
  const status = counts.returned ? 'awaiting_correction'
    : counts.resubmitted ? 'awaiting_review'
    : counts.incomplete || rows.length === 0 ? 'incomplete'
    : counts.pendingCraftApproval ? 'awaiting_craft_approval'
    : 'awaiting_customer_confirmation';
  return { status, counts } as const;
}

export const QuotationWorkbenchPreviewSchema = z.object({
  resource: QuotationResourceSchema,
  quoteId: z.string().uuid(),
  version: z.number().int().positive(),
  unitCost: z.string().regex(/^\d+(?:\.\d{1,12})?$/).nullable(),
  status: z.enum(['awaiting_correction','awaiting_review','incomplete','awaiting_craft_approval','awaiting_customer_confirmation']),
  counts: z.object({
    returned:z.number().int().nonnegative(), resubmitted:z.number().int().nonnegative(),
    incomplete:z.number().int().nonnegative(), pendingCraftApproval:z.number().int().nonnegative(),
  }).strict(),
  recalculation:z.object({input:QuotationPricingInputSchema.nullable(),tax:QuotationPricingInputSchema.shape.tax.unwrap().omit({grossInput:true}).optional()}).strict().optional(),
  saved: z.object({input:QuotationPricingInputSchema,record:draftRecord.optional(), version:z.number().int().positive()}).strict().nullable(),
  reviews: z.array(z.object({
    reviewId:z.string().uuid(), rowId:z.string().uuid(), field:quotationReviewField,
    status:z.enum(['returned','resubmitted']), reason:z.string(),
  }).strict()).max(600),
  confirmation: z.enum(['awaiting_joint_release','joint_release_ready']),
  readiness: QuotationReadinessSchema.optional(),
  designerStatus: DesignerQuotationStatusSchema.optional(),
}).strict();

export function confirmedNetAmount(confirmation:QuotationConfirmation){
 if(confirmation.taxBasis==='excludes_tax')return confirmation.customerConfirmedTotal;
 if(confirmation.amountScope!=='per_piece'||confirmation.workbenchPricing?.tax?.basis!=='includes_tax')return undefined;
 return confirmation.netUnitPrice;
}
export function budgetNetPrice(confirmation:QuotationConfirmation,quantity:number){
 const amount=confirmedNetAmount(confirmation);
 if(amount===undefined)return '';
 if(confirmation.amountScope==='per_piece')return amount;
 if(!quantity||quantity!==confirmation.quantity)return '';
 const divisor=BigInt(quantity)*1_000_000n;
 return quotationAmount((quotationExact(amount)+divisor/2n)/divisor*1_000_000n);
}
export function budgetOrderSale(confirmation?:QuotationConfirmation|null){
 return confirmation?.amountScope==='order_total'&&confirmation.quantity&&confirmation.taxBasis==='excludes_tax'?
  {total:confirmation.customerConfirmedTotal,quantity:confirmation.quantity}:undefined;
}
export function compareQuotationBudget(document:BudgetDocument,confirmation:QuotationConfirmation,quantity:number){
  const comparable=confirmedNetAmount(confirmation);
  if(comparable===undefined)return {state:'incomparable' as const,reason:'客户确认含税金额与当前不含税预算不可直接比较，请核对真实报价口径',budgetComparableTotal:null,confirmedQuoteTotal:confirmation.customerConfirmedTotal};
  if(confirmation.amountScope==='order_total'&&confirmation.quantity!==quantity)return {state:'incomparable' as const,reason:'正式订单件数与客户确认报价件数不一致，请复核报价版本',budgetComparableTotal:null,confirmedQuoteTotal:confirmation.customerConfirmedTotal};
  const values=calculateBudget(document);
  if(values.pieces!==undefined&&values.pieces!==quantity)return {state:'incomparable' as const,reason:'分 PO 计价件数与正式订单不一致，请核对原报价',budgetComparableTotal:null,confirmedQuoteTotal:confirmation.customerConfirmedTotal};
  const perPiece=confirmation.amountScope==='per_piece';
  const cost=values.orderCost?quotationExact(values.orderCost):quotationExact(values.cost)*(perPiece?1n:BigInt(quantity));
  const limit=quotationExact(comparable)*(values.orderCost&&perPiece?BigInt(quantity):1n);
  return {state:cost<=limit?'within_limit' as const:'exceeds' as const,reason:cost<=limit?'预算总额不高于客户确认报价':'预算总额高于客户确认报价，不能发布（无特批）',budgetComparableTotal:perPiece?values.cost:quotationAmount(cost),confirmedQuoteTotal:confirmation.customerConfirmedTotal,...(confirmation.taxBasis==='includes_tax'?{netUnitLimit:comparable}:{})};
}
export type QuotationRowDelta={kind:'up'|'down'|'equal'|'new'|'unmatched';amount:string|null;percent:string|null;label:string};
export function quotationRowDelta(row:BudgetRow,baseline:BudgetRow|undefined):QuotationRowDelta{
  if(!baseline)return {kind:'new',amount:null,percent:null,label:'新增'};
  if(row.rowId!==baseline.rowId||row.section!==baseline.section||row.name!==baseline.name||row.specification!==baseline.specification||row.unit!==baseline.unit||[row.consumption,row.unitPrice,baseline.consumption,baseline.unitPrice].includes(''))return {kind:'unmatched',amount:null,percent:null,label:'未匹配口径'};
  const amount=(r:BudgetRow)=>r.unitBasis||r.productionScope||r.poPrices?quotationExact(calculateBudget({rows:[r],cm:'',freight:'',salePrice:''}).cost):
    quotationExact(r.consumption)*quotationExact(r.unitPrice)/SCALE;
  const before=amount(baseline),delta=amount(row)-before;
  if(delta===0n)return {kind:'equal',amount:'0',percent:before===0n?null:'0.00',label:'— 持平'};
  if(before===0n)return {kind:'new',amount:quotationAmount(delta),percent:null,label:'新增（原金额为零）'};
  const magnitude=delta<0n?-delta:delta,rounded=(magnitude*10_000n+before/2n)/before;
  const percent=`${rounded/100n}.${(rounded%100n).toString().padStart(2,'0')}`;
  return {kind:delta>0n?'up':'down',amount:quotationAmount(delta),percent,label:`${delta>0n?'↑':'↓'} ${percent}%`};
}

export const costFeeLabels=['缝纫线','运输费','纸箱','装箱','裁剪'] as const;
export const CostFeesSchema=z.object({
 version:z.number().int().positive(),
 amounts:z.record(z.enum(costFeeLabels),QuotationDecimalSchema.refine(quotationPriceValid,'金额最多两位小数')),
}).strict();
export type CostFees=z.infer<typeof CostFeesSchema>;
export const bondingPriceKey='craft:bonding';

const designFeePrice=QuotationDecimalSchema.refine(quotationPriceValid,'金额最多两位小数');
export const DesignCostsSchema=z.object({
 impact:z.string().length(64).optional(),
 expectedVersion:z.number().int().positive(),expectedDocumentVersion:z.number().int().positive(),roundNumber:z.number().int().positive(),
 fees:z.array(z.object({name:z.string().trim().min(1).max(60),unitPrice:designFeePrice}).strict()).max(50),
 loss:designFeePrice.nullable(),
 draft:SaveQuotationPricingDraftSchema.pick({input:true,record:true}).optional(),
 confirmation:QuotationConfirmationSchema.optional(),
 usages:z.array(z.object({materialId:z.uuid(),usage:QuotationDecimalSchema.refine(v=>quotationExact(v)>0n,'每件用量须大于零')}).strict()).max(100),
}).strict().superRefine(({fees,usages,confirmation,draft,expectedVersion},ctx)=>{
 if(confirmation&&(draft||confirmation.expectedVersion!==expectedVersion||!confirmation.workbenchPricing))
  ctx.addIssue({code:'custom',message:'请按同一版核价资料确认报价'});
 const names=fees.map(f=>costItemKey(f.name));
 if(new Set(names).size!==names.length||names.some(n=>['IE','IE加工','车缝','加工','尾部','压胶','另加损耗'].includes(n)))
  ctx.addIssue({code:'custom',message:'费用不能重复或代替岗位报价'});
 if(new Set(usages.map(u=>u.materialId)).size!==usages.length)ctx.addIssue({code:'custom',message:'同一辅料不能重复修改'});
});
export function costItemKey(name:string){return name.normalize('NFKC').replace(/\s+/gu,'').toUpperCase();}
export type DesignCosts=z.infer<typeof DesignCostsSchema>;
export type DesignCostSheet=Pick<DesignCosts,'fees'|'loss'> & {
 impact?:string;pieces:number|null;roundNumber:number;expectedDocumentVersion:number;
 materials:Record<string,{group:'车缝辅料'|'尾部辅料'|'面料';color:string;composition:string}>;
};

export const CostSubmissionSchema=z.object({
 expectedVersion:z.int().positive(),confirmationVersion:z.int().positive(),documentVersion:z.int().positive(),
 round:z.int().positive(),previousReview:z.uuid().nullable(),
}).strict();
export const CostDecisionSchema=z.discriminatedUnion('action',[
 z.object({action:z.literal('approve')}).strict(),
 z.object({action:z.literal('return'),rowId:z.string().min(1).max(128),reason:z.string().trim().min(1,'请填写退回原因').max(500)}).strict(),
]);
export type CostReviewHeader={
 financeApprovedAt?:string;
 id:string;revision:number;version:number;confirmationVersion:number;style:string;customer:string;number:string;
 submittedAt:string;decidedAt:string|null;reason:string|null;rowId:string|null;rowName:string|null;
 status:'pending'|'approved'|'returned';cost:string;orderCost:string|null;pieces:number|null;
 net:string;gross:string|null;rate:string;taxBasis:QuotationConfirmation['taxBasis'];
};
export type CostSnapshot=Pick<CostReviewHeader,'version'|'style'|'customer'|'number'|'cost'|'orderCost'|'pieces'|'net'|'gross'|'rate'|'taxBasis'> & {
 sourceId:string;orderId:string|null;image:string|null;name:string;boardType:string;colors:string;sheet:DesignCostSheet;
 rows:BudgetRow[];lines:{lineId:string;poNumber:string;color:string;quantity:number}[];
 profit:string;profitRate:string;multiplier:string;basis:string;confirmedAt:string;evidence:string;
};
export type CostReview=CostReviewHeader & {actionStage?:'finance'|'owner';active:boolean;snapshot:CostSnapshot;previous:CostReviewHeader|null};
export {costLayout,type CostCell} from './cost-layout.js';
