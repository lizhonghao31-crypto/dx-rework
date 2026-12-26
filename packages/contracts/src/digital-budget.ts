import {UnitBasisSchema,materialRequirement} from "./material-profile.js";
import { z } from "zod";
import type {JourneyDocumentMetadata} from "./digital-production-journey.js";
import type {BudgetQuoteComparison} from './digital-quotation.js';

const short = z.string().trim().max(100);
const decimal = z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,6})?$/, "请输入最多六位小数的非负数字");
const optionalDecimal = z.union([decimal, z.literal("")]);
export const BUDGET_SECTIONS = ["主料", "辅料", "外发工序"] as const;
export const PoPriceLineSchema=z.object({
  lineId:z.uuid(),poNumber:z.string().max(300),color:z.string().max(300),
  quantity:z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  unitPrice:z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/,'单价最多两位小数'),
}).strict();
const poPrices=(draft:boolean)=>z.array(PoPriceLineSchema.extend({
  unitPrice:draft?PoPriceLineSchema.shape.unitPrice.or(z.literal('')):PoPriceLineSchema.shape.unitPrice,
})).min(1).max(1000)
 .refine(lines=>new Set(lines.map(line=>line.lineId)).size===lines.length,'同一项费用不能重复计入同一 PO')
 .refine(lines=>Number.isSafeInteger(lines.reduce((sum,line)=>sum+line.quantity,0)),'适用件数超出范围');
export const PoPricesSchema=poPrices(false);
export const DraftPoPricesSchema=poPrices(true);
export type PoPriceLine=z.infer<typeof PoPriceLineSchema>;
export const BudgetRowSchema = z.object({
  rowId: z.string().uuid(), section: z.enum(BUDGET_SECTIONS), category: short,
  name: short, specification: short, unit: short, supplier: short,
  unitBasis:UnitBasisSchema.optional(),consumption: optionalDecimal, unitPrice: optionalDecimal, poPrices: PoPricesSchema.optional(),
  productionScope:z.object({total:z.number().int().positive().safe(),lines:z.array(PoPriceLineSchema.omit({unitPrice:true})).min(1).max(1000)}).strict().optional(),
}).strict();
export const BudgetDocumentSchema = z.object({
  fabricType: short, productCategory: short, monthSeries: short,
  date: z.iso.date().nullable(), currency: z.literal("人民币"),
  rows: z.array(BudgetRowSchema).max(300), freight: optionalDecimal,
  cm: optionalDecimal, salePrice: optionalDecimal,
  outsourcingScope: z.string().trim().max(1000), outsourcingUnitPrice: optionalDecimal,
  imageAttachmentIds: z.array(z.string().uuid()).max(8),
}).strict().superRefine((doc, ctx) => {
  for(const [index,r] of doc.rows.entries())if(r.unitBasis&&(r.unitBasis.purchase!==r.unit||r.section==='外发工序'))
    ctx.addIssue({code:'custom',path:['rows',index],message:'请核对原物料计价单位'});
  const scope=doc.rows.find(row=>row.poPrices)?.poPrices;
  const pieces=scope?.reduce((n,p)=>n+p.quantity,0)??doc.rows.find(r=>r.productionScope)?.productionScope?.total;
  for(const [index,row] of doc.rows.entries())if(row.productionScope){
    const {lines,total}=row.productionScope;
    if(row.poPrices||total!==pieces||new Set(lines.map(p=>p.lineId)).size!==lines.length||
       lines.reduce((n,p)=>n+p.quantity,0)>total||scope&&lines.some(p=>!scope.some(x=>x.lineId===p.lineId&&p.quantity<=x.quantity)))
      ctx.addIssue({code:'custom',path:['rows',index],message:'请按本单有效 PO 和实际件数核对费用范围'});
  }
  if(scope&&doc.rows.filter(isWashingBudgetRow).length!==1)
    ctx.addIssue({code:'custom',path:['rows'],message:'同一洗水费不能再按整款或其他行重复计价'});
  for(const [index,row] of doc.rows.entries())if(row.poPrices){
    const prices=row.poPrices;
    if(!scope||scope.length!==prices.length||prices.some((item,i)=>item.lineId!==scope[i]?.lineId||item.quantity!==scope[i]?.quantity)
      ||!isWashingBudgetRow(row)||row.unit!=='件'||row.consumption!=='1'||row.unitPrice!==prices[0]?.unitPrice)
      ctx.addIssue({code:'custom',path:['rows',index],message:'分 PO 费用与原报价范围不一致'});
  }
  if (new Set(doc.rows.map(row => row.rowId)).size !== doc.rows.length)
    ctx.addIssue({ code: "custom", path: ["rows"], message: "预算明细行不能重复" });
  if (new Set(doc.imageAttachmentIds).size !== doc.imageAttachmentIds.length)
    ctx.addIssue({ code: "custom", path: ["imageAttachmentIds"], message: "图片不能重复" });
});
export const SaveBudgetSchema = z.object({ expectedVersion: z.number().int().nonnegative(), document: BudgetDocumentSchema }).strict();
export const PublishBudgetSchema = z.object({ expectedVersion: z.number().int().positive(), sourceQuoteVersion:z.number().int().positive().optional() }).strict();
export const AdoptBudgetQuotationSchema=z.object({expectedVersion:z.number().int().nonnegative(),sourceQuoteVersion:z.number().int().positive()}).strict();
export type BudgetDocument = z.infer<typeof BudgetDocumentSchema>;
export type BudgetRow = z.infer<typeof BudgetRowSchema>;

const washingRow=BudgetRowSchema.pick({name:true,specification:true,unit:true,supplier:true,consumption:true,unitPrice:true})
 .refine(row=>Boolean(row.name&&row.unit&&row.consumption!==''&&row.unitPrice!==''),'请填写洗水名称、单位、用量和单价，零价格可明确填写0');
export const BudgetWashingFeeSchema=z.object({expectedQuotation:z.object({confirmed:z.number().int().positive().nullable(),pending:z.number().int().positive().nullable()}).strict().optional(),expectedVersion:z.number().int().positive(),lineId:z.uuid(),expectedWashingVersion:z.number().int().positive(),reason:z.string().trim().min(1,'请填写费用依据和原因').max(2000),
 source:z.discriminatedUnion('kind',[
  z.object({kind:z.literal('existing'),version:z.number().int().positive(),rowId:z.uuid()}).strict(),
  z.object({kind:z.literal('new'),row:washingRow}).strict(),
  z.object({kind:z.literal('adjust'),rowId:z.uuid(),row:washingRow}).strict(),
 ])}).strict();
export type BudgetWashingFeeInput=z.infer<typeof BudgetWashingFeeSchema>;
export type BudgetWashingFees={productionOrderId:string;budgetVersion:number;canPublish:boolean;canSupplement?:boolean;reason:string;comparison:BudgetQuoteComparison|null;
 lines:Array<{lineId:string;label:string;version:number;fee:{kind:'pending'}|{kind:'budget_row';version:number;rowId:string}}>;
 rows:BudgetRow[];history:Array<{version:number;baseVersion:number;lineId:string;rowId:string;reason:string;publishedAt:string;action:'new'|'adjust'}>;
 references:Array<{lineId:string;planVersion:number;budgetVersion:number;name:string;consumption:string|null;unitPrice:string|null}>};

// Keep the existing sourcing fixed-point convention, with six-place inputs and
// twelve-place products so no detail is rounded before section/cost totals.
const INPUT_SCALE = 1_000_000n;
const PRODUCT_SCALE = INPUT_SCALE * INPUT_SCALE;
function scaled(value: string): bigint {
  if (value === "") return 0n;
  decimal.parse(value);
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole!) * INPUT_SCALE + BigInt(fraction.padEnd(6, "0"));
}
function exact(value: bigint): string {
  const sign = value < 0n ? "-" : "";
  const positive = value < 0n ? -value : value;
  const fraction = (positive % PRODUCT_SCALE).toString().padStart(12, "0").replace(/0+$/, "");
  return `${sign}${positive / PRODUCT_SCALE}${fraction ? `.${fraction}` : ""}`;
}
export function budgetDisplayAmount(value: string): string {
  if (!/^-?\d+(?:\.\d{1,12})?$/.test(value)) throw new Error("Invalid budget amount");
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = (negative ? value.slice(1) : value).split(".");
  const raw = BigInt(whole!) * PRODUCT_SCALE + BigInt(fraction.padEnd(12, "0"));
  const cents = (raw + 5_000_000_000n) / 10_000_000_000n;
  const grouped = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative && cents !== 0n ? "-" : ""}${grouped}.${(cents % 100n).toString().padStart(2, "0")}`;
}
// One approved operation contributes either a single rate or its PO split.
// Price per piece is a display ratio. Compare totals before dividing.
export function calculateBudget(document: Pick<BudgetDocument,'rows'|'cm'|'freight'|'salePrice'>,orderSale?:{quantity:number;total:string}) {
  const scope=document.rows.find(row=>row.poPrices)?.poPrices;
  const count=scope?.reduce((sum,item)=>sum+item.quantity,0)??document.rows.find(row=>row.productionScope)?.productionScope?.total??orderSale?.quantity??1;
  const pieces=BigInt(count);
  const mean=(amount:bigint)=>exact((amount<0n?amount-pieces/2n:amount+pieces/2n)/pieces);
  const totals: Record<BudgetRow["section"], bigint> = { 主料: 0n, 辅料: 0n, 外发工序: 0n };
  const rows = document.rows.map(row => {
    const applicable=row.productionScope?BigInt(row.productionScope.lines.reduce((n,p)=>n+p.quantity,0)):pieces;
    const amount=row.poPrices
      ?row.poPrices.reduce((sum,item)=>sum+scaled(item.unitPrice)*INPUT_SCALE*BigInt(item.quantity),0n)
      :row.unitBasis&&row.consumption&&row.unitPrice
       ?materialRequirement(row.unitBasis,row.consumption,applicable.toString(),row.unitPrice).costScaled
       :scaled(row.consumption)*scaled(row.unitPrice)*applicable;
    totals[row.section] += amount;
    return {rowId:row.rowId,amount:mean(amount),...(row.poPrices||row.productionScope?{orderAmount:exact(amount)}:{})};
  });
  const cost=totals.主料+totals.辅料+totals.外发工序+(scaled(document.freight)+scaled(document.cm))*INPUT_SCALE*pieces;
  const sale=orderSale?(orderSale.quantity===count?scaled(orderSale.total)*INPUT_SCALE:null):
    document.salePrice===''?null:scaled(document.salePrice)*INPUT_SCALE*pieces;
  return { rows, main:mean(totals.主料),accessories:mean(totals.辅料),processes:mean(totals.外发工序),
    ...(scope||orderSale||document.rows.some(row=>row.productionScope)?{orderCost:exact(cost),pieces:count}:{}),
    cost:mean(cost),profit:sale===null?null:mean(sale-cost) };
}
export function budgetPublishErrors(document: BudgetDocument): string[] {
  const errors: string[] = [];
  if (!document.productCategory) errors.push("请填写产品类别");
  if (!document.fabricType) errors.push("请填写面料属性");
  if (!document.date) errors.push("请填写预算日期");
  if (!document.outsourcingScope) errors.push("请填写本次实际外发范围");
  if (!document.outsourcingUnitPrice || scaled(document.outsourcingUnitPrice) <= 0n) errors.push("请填写本次实际外发预算价");
  // The receiving sourcing field accepts two effective decimal places.
  if (document.outsourcingUnitPrice && !/^\d+(?:\.\d{1,2}0*)?$/.test(document.outsourcingUnitPrice)) errors.push("外发预算价最多两位有效小数");
  for (const row of document.rows) {
    const active = [row.name, row.specification, row.consumption, row.unitPrice].some(Boolean);
    if (active && (!row.name || row.consumption === "" || row.unitPrice === "")) errors.push("有内容的预算行须填写物料或工序、单件用量和单价");
  }
  return errors;
}
export type BudgetSheet = {
  reviewId?:string; approvedCost?:string; orderVersion?:number;
  comparison?:BudgetQuoteComparison;
  outsourcingIeBasis?:{unitPrice:string|null;reason:string|null;rowId?:string};
  canAdoptQuotation?:boolean;
  costSourceIssue?:string;
  pendingCost?:string;
  linkedIeCorrection?:{sourcingCaseId:string;budgetVersion:number;orderVersion:number};
  metadata?:JourneyDocumentMetadata;
  versions?:number[];
  productionOrderId: string; version: number; status: "draft" | "published";
  document: BudgetDocument | null; totals: ReturnType<typeof calculateBudget> | null;
  canEdit: boolean; canPublish?: boolean; canSubmitSourcing: boolean; sourcingBlockedReason?: string; sourcingCaseId: string | null;
  publishedAt: string | null; designerName: string; merchandiserName: string | null;
};
export type BudgetSourcingPreparation = {
  reviewId?:string;
  productionOrderId: string; budgetVersion: number; orderVersion: number;
  gender: "男装" | "女装"; styleName: string; contractDeliveryDate: string | null;
  daxingUnitPrice: string; customerCode?: string | null; budgetRows?: BudgetRow[];
  lineItems: Array<{ lineId: string; styleNo: string; alternateStyleNo: string; color: string; quantity: number; customerDeliveryDate?: string | null }>;
  images: Array<{ attachmentId: string; filename: string; mimeType: string }>;
};

// A PO breakdown is authoritative, including a legitimate zero price.
// Lack of an applicable line must not fall back to the first PO.
export function washingPoPrice(row:BudgetRow,lineId:string){
 return row.poPrices?row.poPrices.find(line=>line.lineId===lineId)?.unitPrice:row.unitPrice;
}
export function isWashingBudgetRow(row:BudgetRow){
 return row.section==='外发工序'&&(row.category==='洗水'||row.category==='工艺'&&['内洗','外洗'].includes(row.name));
}
