import { z } from "zod";
import { DigitalOrderCreateSchema } from "./digital-production.js";
import { OrderTimeRuleSchema } from "./order-time.js";

// Release's fixedOrderWork / order-time-settings, restricted to the first
// standard, sourced formal PO without special craft or washing. These are
// forecast nodes only. No activity in this list is created or completed here.
export const formalCompanyNodes=[
 ["budget","共享预算冻结",2,"event"],
 ["production_sheet","大货制单",3,"work"],
 ["bulk_pattern","大货纸样及唛架",3,"work"],
 ["sourcing_ie","IE报价",4,"work"],
 ["sourcing_selection","生产管理选厂",4,"work"],
 ["sourcing_approval","老板审批",4,"work"],
 ["fabric_inspection","整单验布",3,"work"],
 ["warehouse_preshrink","预缩",3,"work"],
 ["bulk_cutting","整单开裁",4,"work"],
 ["warehouse_accessories","仓库辅料调配",5,"forecast"],
 ["warehouse_dispatch","仓库发裁片",5,"work"],
 ["factory_production_work","工厂生产",6,"forecast"],
 ["factory_production","工厂质检目标",6,"date"],
 ["return_logistics","工厂回仓物流预计",7,"forecast"],
 ["garment_inspection","成衣到仓质检",7,"work"],
 ["garment_packing","合格装箱",7,"work"],
 ["ship_sample_advance","船样完成提前量",6,"offset"],
] as const;

export const FormalOrderTimingSettingsSchema=z.object({
 expectedVersion:z.number().int().nonnegative(),
 nodes:z.record(z.enum(formalCompanyNodes.map(x=>x[0])),OrderTimeRuleSchema),
 reason:z.string().trim().min(1).max(300),
}).strict().superRefine((value,ctx)=>{
 for(const [key,label,,kind] of formalCompanyNodes){
  const rule=value.nodes[key];
  if(rule.kind!==kind||rule.minutes===null||(rule.minutes>0&&!rule.calendar)
    ||(rule.kind==="offset"&&rule.days===null)||(rule.kind==="event"&&rule.accessoriesLeadTime))
   ctx.addIssue({code:"custom",path:["nodes",key],message:label+"的原时效规则不完整"});
 }
});
export type FormalOrderTimingSettings=z.infer<typeof FormalOrderTimingSettingsSchema>;

export const FormalOrderCommandSchema=z.object({
 expectedSourceVersion:z.number().int().positive(), order:DigitalOrderCreateSchema,
}).strict().refine(v=>Boolean(v.order.productionPlanning?.craftSteps?.length===0&&
  v.order.productionPlanning.preshrink!==null&&v.order.requiresColorMatching===false&&!v.order.shortLeadApprovalId),
 {message:"本轮只办理明确无二次工艺、不对色的原开发单，请确认是否预缩；时效批准须从本次原申请办理"});
export type FormalOrderCommand=z.infer<typeof FormalOrderCommandSchema>;
export const FormalOrderRequestSchema=FormalOrderCommandSchema.safeExtend({
 fingerprint:z.string().regex(/^[a-f0-9]{64}$/),reason:z.string().trim().min(1).max(1000),
});
export const FormalOrderApplySchema=z.object({
 expectedVersion:z.literal(1),reason:z.string().trim().min(1).max(1000),
}).strict();

export type FormalTimingCheck={
 fingerprint:string;feasibility:"sufficient"|"insufficient"|"unknown";
 lines:Array<{position:number;expectedEnd:string|null;goal:string;lateMinutes:number|null}>;
 coverage:string[];
};
export type FormalOrderReceipt={productionOrderId:string;sourceId:string;sourceVersion:number;version:1;
 lines:Array<{lineId:string;position:number;poNumber:string|null;color:string;quantity:number;customerDate:string}>};

export const FormalMerchandiserInputSchema=z.object({merchandiserId:z.uuid()}).strict();
export const FormalQuotePrepareSchema=z.object({expectedVersion:z.number().int().positive(),ieId:z.uuid()}).strict();
const commercialVersion=z.number().int().positive();
const exactPrice=z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2}0*)?$/).max(17);
export const FormalQuoteIeSchema=z.object({expectedVersion:commercialVersion,unitPrice:exactPrice}).strict();
export const FormalQuoteMaterialUnitSchema=z.object({
 expectedVersion:commercialVersion,rowId:z.uuid(),pricingUnit:z.string().trim().min(1).max(30),
 artifactId:z.uuid(),artifactVersion:commercialVersion,
}).strict();
export type FormalQuoteMaterialUnit=z.infer<typeof FormalQuoteMaterialUnitSchema>;
export const FormalQuoteMaterialSchema=z.object({expectedVersion:commercialVersion,rowId:z.uuid(),
 unitPrice:z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,6})?$/)}).strict();
export const FormalBudgetDraftSchema=z.object({expectedVersion:z.number().int().nonnegative(),sourceQuoteVersion:commercialVersion,
 fabricType:z.string().trim().min(1).max(100),productCategory:z.string().trim().min(1).max(100),
 outsourcingScope:z.string().trim().min(1).max(1000),freight:exactPrice,cm:exactPrice,date:z.iso.date()}).strict();
