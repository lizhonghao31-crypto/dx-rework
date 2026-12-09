// Development draft and formal PO contracts from fixed Release 1faf2a03; no runtime or data.
import { z } from "zod";
import {ProductionRoutePlanSchema} from "./digital-craft.js";

const text = z.string().trim().min(1).max(100);

const optionalText = z.string().trim().max(100).nullable().default(null);

const date = z.iso.date();

export const SalesSeriesSchema = z.enum(["P01","P02","P03","P04","P05","P06","P07","P08","P09","P10","P11","P12"]);

const salesContext = {
  salesYear: z.number().int().min(1000).max(9999).nullable().optional(),
  salesSeries: SalesSeriesSchema.nullable().optional(),
  requiresColorMatching: z.boolean().nullable().optional(),
};

export function beijingCalendarDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
}

export const InitialCustomerOrderDraftSchema = z.object({
  ...salesContext,
  customerCode: z.string().max(100), productGroup: z.enum(["男装","女装","男童","女童"]),
  designStyleNo: z.string().max(100), temporaryStyleNo: optionalText,
  orderDate: z.string().max(10), contractDeliveryDate: date.nullable(),
  primaryMerchandiserId: z.string().uuid().nullable().optional(),
  lines: z.array(z.object({
    formalPoNo: optionalText.optional(), poNumber: optionalText, formalStyleNo: optionalText,
    temporaryStyleNo: optionalText, color: z.string().max(100), colorForeign: optionalText,
    deliveryDate: date.nullable(), customerWarehouseArrivalDate: date.nullable().optional(),
    sizes: z.array(z.object({size:z.string().max(100),quantity:z.string().max(30)}).strict()).min(1).max(50),
  }).strict()).min(1).max(50),
}).strict();

// Formal-order validation from the fixed Release. First-development draft validation is unchanged.

// Match normalize_sourcing_style_key: trim and ASCII case folding only.
export const digitalPoKey = (value: string | null | undefined): string =>
  (value?.trim() ?? "").replace(/[A-Z]/g, letter => letter.toLowerCase());
export const digitalFormalPoNo = (line: { formalPoNo?: string | null | undefined; formalStyleNo?: string | null | undefined; poNumber?: string | null | undefined }): string | null =>
  [line.formalPoNo, line.formalStyleNo, line.poNumber].find(value => value?.trim())?.trim() ?? null;
const validatePoIdentity = (value: { formalPoNo?: string | null | undefined; formalStyleNo?: string | null | undefined; poNumber?: string | null | undefined }, context: z.RefinementCtx) => {
  const values = [value.formalPoNo, value.formalStyleNo, value.poNumber].map(digitalPoKey).filter(Boolean);
  if (new Set(values).size > 1) context.addIssue({ code: "custom", path: ["formalPoNo"], message: "正式款号（PO）只能有一个有效值" });
};

export const DigitalPoInputSchema = z.object({
  formalPoNo: z.string().trim().max(100).nullable().optional(),
  poNumber: optionalText,
  formalStyleNo: optionalText,
  temporaryStyleNo: optionalText,
  color: text,
  colorForeign: optionalText,
  deliveryDate: date.nullable().default(null),
  customerWarehouseArrivalDate: date.nullable().optional(),
  sizes: z.array(z.object({ size: text, quantity: z.number().int().min(1).max(10000000) }).strict()).min(1).max(50),
}).strict().superRefine((value, context) => {
  validatePoIdentity(value, context);
  if (value.customerWarehouseArrivalDate !== undefined && value.deliveryDate !== null && value.customerWarehouseArrivalDate !== value.deliveryDate)
    context.addIssue({ code: "custom", path: ["customerWarehouseArrivalDate"], message: "出货日期不能互相矛盾" });
  if (new Set(value.sizes.map(item => item.size)).size !== value.sizes.length)
    context.addIssue({ code: "custom", path: ["sizes"], message: "尺码不能重复" });
  if (value.sizes.reduce((sum, item) => sum + item.quantity, 0) > 10000000)
    context.addIssue({ code: "custom", path: ["sizes"], message: "数量超过上限" });
});
export const DigitalOrderCreateSchema = z.object({
  productionPlanning:ProductionRoutePlanSchema.optional(),
  ...salesContext,
  customerCode: text,
  productGroup: z.enum(["男装", "女装", "男童", "女童"]),
  designStyleNo: text,
  temporaryStyleNo: optionalText,
  orderDate: date,
  contractDeliveryDate: date.nullable().default(null),
  primaryMerchandiserId: z.string().uuid().nullable().optional(),
  shortLeadApprovalId: z.string().uuid().optional(),
  lines: z.array(DigitalPoInputSchema).min(1).max(50),
}).strict().superRefine((value, context) => {
  const keys = value.lines.map(line => digitalPoKey(digitalFormalPoNo(line))).filter(Boolean);
  if (new Set(keys).size !== keys.length)
    context.addIssue({ code: "custom", path: ["lines"], message: "同一母单正式款号（PO）不能重复" });
  if (new Set(value.lines.map(line => line.color.trim().toLowerCase())).size !== value.lines.length)
    context.addIssue({ code: "custom", path: ["lines"], message: "同一母单颜色不能重复" });
});

export type DigitalOrderInput = z.infer<typeof DigitalOrderCreateSchema>;


export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year=Number(value.slice(0,4));
  if(year<1000||year>9999)return false;
  const instant=Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(instant)&&new Date(instant).toISOString().slice(0,10)===value;
}
export function addCalendarDays(value:string,days:number):string {
  if(!isCalendarDate(value)||!Number.isSafeInteger(days))throw new Error('请输入有效日期和自然日数');
  const result=new Date(Date.parse(`${value}T00:00:00Z`)+days*86400000).toISOString().slice(0,10);
  if(!isCalendarDate(result))throw new Error('日期超出支持年份');
  return result;
}

export function customerOrderDateError(orderDate:string,today:string): string|null {
  return orderDate>today?`客户下单日期不能晚于服务器北京时间今日（${today}）`:null;
}
export function minimumInitialCustomerDate(now: Date = new Date()): string {
  return addCalendarDays(beijingCalendarDate(now),30);
}
export function initialCustomerDateErrors(lines: ReadonlyArray<{customerWarehouseArrivalDate?: string | null | undefined; deliveryDate?: string | null | undefined}>, minimum: string = minimumInitialCustomerDate()): string[] {
  return lines.flatMap((line,index) => {
    const date = line.customerWarehouseArrivalDate === undefined ? line.deliveryDate : line.customerWarehouseArrivalDate;
    return !date || date < minimum ? [`PO ${index+1} 出货日期须填写 ${minimum} 或之后的日期（不足30自然日须老板或Root特批）`] : [];
  });
}

export type InitialCustomerOrderDraft = z.infer<typeof InitialCustomerOrderDraftSchema>;

export function initialCustomerOrderInput(draft: InitialCustomerOrderDraft): DigitalOrderInput {
  return {...draft,lines:draft.lines.map((line,index)=>{
    const sizes=line.sizes.map(size=>{
      if(size.quantity!==""&&(!/^\d+$/.test(size.quantity)||!Number.isSafeInteger(Number(size.quantity))||Number(size.quantity)>10000000))
        throw new Error(`PO ${index+1} ${size.size||"尺码"}：数量须为不超过10000000的非负整数（件）`);
      return {...size,quantity:Number(size.quantity||0)};
    }).filter(size=>size.quantity>0);
    if(!sizes.length)throw new Error(`PO ${index+1} 至少填写一项正整数订购数量`);
    return {...line,temporaryStyleNo:line.temporaryStyleNo??draft.temporaryStyleNo,sizes};
  })};
}

/** The same customer facts on server and browser; assignment and approval references are not customer promises. */
export function formalCommitmentFacts(input:DigitalOrderInput){
 const v=DigitalOrderCreateSchema.parse(input),compare=(a:string,b:string)=>a<b?-1:a>b?1:0;
 return {customerCode:v.customerCode,productGroup:v.productGroup,designStyleNo:v.designStyleNo,temporaryStyleNo:v.temporaryStyleNo??null,
  orderDate:v.orderDate,contractDeliveryDate:v.contractDeliveryDate,salesYear:v.salesYear??null,salesSeries:v.salesSeries??null,requiresColorMatching:v.requiresColorMatching??null,
  lines:v.lines.map(p=>({formalPoNo:digitalFormalPoNo(p),temporaryStyleNo:p.temporaryStyleNo??null,color:p.color,colorForeign:p.colorForeign??null,
   customerDate:p.customerWarehouseArrivalDate===undefined?p.deliveryDate:p.customerWarehouseArrivalDate,
   sizes:p.sizes.map(s=>({...s})).sort((a,b)=>compare(a.size,b.size))})).sort((a,b)=>compare(`${a.formalPoNo??''}\u0000${a.color}`,`${b.formalPoNo??''}\u0000${b.color}`))};
}
export type FormalCommitmentFacts=ReturnType<typeof formalCommitmentFacts>;

/** Reading a legacy PO and finalizing a new PO use the same alias priority. */
export function formalPoDateIssues(lines:ReadonlyArray<{formalPoNo?:string|null|undefined;formalStyleNo?:string|null|undefined;poNumber?:string|null|undefined;
  customerWarehouseArrivalDate?:string|null|undefined;deliveryDate?:string|null|undefined}>){
  return lines.flatMap((line,index)=>{
    const value=line.customerWarehouseArrivalDate===undefined?line.deliveryDate:line.customerWarehouseArrivalDate;
    return value&&isCalendarDate(value)?[]:[{index,message:`PO ${index+1}${digitalFormalPoNo(line)?`（${digitalFormalPoNo(line)}）`:''}：请填写有效的客户要求交货日期`}];
  });
}
