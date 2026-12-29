import {z} from 'zod';
import type {AdoptedCraftStep} from './digital-craft.js';
import type {DigitalTask} from './digital-production-tasks.js';
/** Original date-precision shipment projection, shared by factory and cockpit reads. */
export type FactoryReturnLogisticsWindow=NonNullable<FactoryFlowSheet['returnLogistics']>[number];
const base={expectedRevision:z.number().int().nonnegative(),note:z.string().trim().max(2000).default('')};
export const FactoryScopeSchema=z.array(z.object({lineId:z.string().uuid(),quantity:z.number().int().positive().max(10000000)}).strict()).min(1).max(100);
export const FactoryLogisticsSchema=z.object({...base,stepRef:z.string().uuid().optional(),kind:z.enum(['工艺发出','工艺回仓','工艺沟通']),lines:FactoryScopeSchema.optional(),sendFactId:z.string().uuid().optional(),fromReturnId:z.string().uuid().optional(),occurredAt:z.iso.datetime({offset:true}).nullable().optional(),supplier:z.string().trim().max(200).default(''),
 warehouse:z.object({taskId:z.uuid(),preparationId:z.uuid(),factoryId:z.uuid(),reworkId:z.uuid().optional()}).strict().optional(),
}).strict().superRefine((input,ctx)=>{
 if(input.warehouse&&(input.kind==='工艺沟通'||!input.stepRef||!input.lines||
   (input.kind==='工艺发出'&&(input.sendFactId||input.warehouse.reworkId&&!input.fromReturnId))||
   (input.kind==='工艺回仓'&&(!input.sendFactId||input.fromReturnId)))){
  ctx.addIssue({code:'custom',path:['warehouse'],message:'原仓库实际收发须引用真实任务、工艺及本批范围'});
 }
});
const craftCheckCount=z.number().int().nonnegative().max(10000000);
export const CraftCheckQuantityScopeSchema=z.object({inspectedQuantity:craftCheckCount.positive(),qualifiedQuantity:craftCheckCount,
 problemQuantity:craftCheckCount,unit:z.literal('片')}).strict();
export type CraftCheckQuantityScope=z.infer<typeof CraftCheckQuantityScopeSchema>;
export type WarehouseCraftWorkChoice={id:string;kind:'send'|'return';stepRef:string;title:string;taskId:string;sourceFactId:string|null;
 factoryId:string;factoryName:string;reworkId?:string;lines:Array<{lineId:string;poNumber:string|null;color:string;remaining:number}>};
export type WarehouseCraftWorkSheet={orderId:string;preparationId:string;revision:number;choices:WarehouseCraftWorkChoice[]};
export const OriginalCraftReworkDraftSchema=z.object({scope:z.object({orderId:z.uuid(),preparationId:z.uuid(),stepRef:z.uuid(),returnFactId:z.uuid(),lineId:z.uuid(),checkId:z.uuid()}).strict(),
 execution:z.enum(['internal','factory']),quantity:craftCheckCount.positive(),continueAfterReworkId:z.uuid().optional()}).strict()
 .refine(input=>!input.continueAfterReworkId||input.execution==='factory',{path:['continueAfterReworkId'],message:'仅原外厂返修可续办同批剩余片数'});
export const FactoryQcSchema=z.object({...base,stepRef:z.string().uuid().optional(),returnFactId:z.string().uuid().optional(),internalReworkId:z.uuid().optional(),checks:z.array(z.object({lineId:z.string().uuid(),result:z.enum(['合格','需处理']),allowDispatch:z.boolean().optional(),dispatchReason:z.string().trim().max(2000).optional(),problem:z.string().trim().max(2000).default(''),treatment:z.string().trim().max(2000).default(''),attachmentIds:z.array(z.string().uuid()).max(10).default([]),quantityScope:CraftCheckQuantityScopeSchema.optional()}).strict()).min(1).max(20)}).strict();
export const FactoryDispatchSchema=z.object({...base,nonCraft:z.literal(true).optional(),lines:FactoryScopeSchema.optional(),returnFactId:z.string().uuid().optional(),occurredAt:z.iso.datetime({offset:true}).optional(),supplierId:z.string().uuid()}).strict();
export const FactoryFollowupSchema=z.object({...base,kind:z.enum(['船样寄出','工厂到料','到料清点']),lineIds:z.array(z.string().uuid()).min(1).max(100).optional(),occurredAt:z.iso.datetime({offset:true}).nullable().optional(),trackingNumber:z.string().trim().max(200).default('')}).strict();
export type FactoryLogistics=z.infer<typeof FactoryLogisticsSchema>;export type FactoryQc=z.infer<typeof FactoryQcSchema>;export type FactoryDispatch=z.infer<typeof FactoryDispatchSchema>;export type FactoryFollowup=z.infer<typeof FactoryFollowupSchema>;
export type FactoryBatchView={stepRef?:string;factId:string;sendFactId:string|null;occurredAt:string|null;rows:Array<{lineId:string;quantity:number;returned:number;sent:number;reworked:number;available:number;releasedAvailable?:number;uninspectedQuantity?:number;qualifiedQuantity?:number;result:string|null;allowDispatch:boolean;reason:string;checkedAt:string|null}>};
export type FactoryDispatchAvailability={reason:string|null;batches:Array<{returnFactId:string;reason:string|null;lines:Array<{lineId:string;remaining:number}>}>};
export type FactoryFlowSheet={directLimits?:Array<{lineId:string;remaining:number}>;dispatchAvailability?:FactoryDispatchAvailability;currentProduction?:{productionId:string;factoryDecisionId:string|null}|null;routeSchemaVersion?:1|2;craftSteps?:AdoptedCraftStep[];craftPermissions?:Array<{stepRef:string;canLogistics:boolean;canQc:boolean}>;craftOwners?:Array<{stepRef:string;name:string|null}>;craftSources?:Array<{stepRef:string;options:Array<{id:string|null;rows:Array<{lineId:string;remaining:number}>}>}>;craftSendable?:Array<{stepRef:string;lines:Array<{lineId:string;remaining:number}>}>;productionInspectionHistory?:Array<{eventId:string;occurredAt:string|null;operator:string;factoryDecisionId:string|null;productionId?:string;supplierName?:string|null;checks:Array<{lineId:string;allocationQuantity:number;result:'合格'|'需处理';problem:string;attachmentIds?:string[]}>}>;returnLogistics?:Array<{productionId:string;factoryDecisionId:string|null;supplierName:string;firstReceivedAt:string|null;firstReceivedDate?:string|null;hasReceived?:boolean;shippedOn:string;dispatchPrecision:'date';actualDispatchedAt:null;estimatedMinutes:number|null;arrivalRange:{fromInclusive:string;toExclusive:string}|null;estimateExpired:boolean;evidence:string;snapshotId:string|null}>;canProductionQc?:boolean;productionChecks?:Array<{productionId:string;factoryDecisionId:string|null;lineId:string;supplierName:string;poNumber:string|null;color:string;quantity:number;targetDate:string|null;inspected:boolean;completedAt:string|null;result?:'合格'|'需处理'|undefined;problem?:string|undefined;operator?:string|undefined;eventId?:string|undefined}>;sampleAdvanceDays?:number;canRecordShipSample?:boolean;shipSamples?:Array<{eventId:string;occurredAt:string|null;operatorName:string;trackingNumber:string;lineIds:string[];legacy:boolean}>;batchWindows?:Array<{key:string;kind:string;enteredAt:string|null;dueAt:string|null;warningAt:string|null;completedAt:string|null;complete:boolean;evidence:string;minutes:number|null;stepRef?:string;lineId?:string}>;batchMode?:boolean;canPartialDispatch?:boolean;batches?:FactoryBatchView[];batchTotals?:Array<{lineId:string;quantity:number;sent:number;remaining:number;craftRemaining:number}>;pendingSends?:Array<{stepRef?:string;factId:string;occurredAt:string|null;rows:Array<{lineId:string;quantity:number;remaining:number}>}>;orderId:string;currentReturn?:{factId:string;occurredAt:string|null;recordedAt:string}|null;preparationId:string|null;revision:number;secondaryCraft:string|null;reasons:string[];allCut:boolean;allQc:boolean;inTransit:boolean;dispatched:boolean;supplierId:string|null;supplierName:string|null;productionId:string|null;sampleTargetDate:string|null;canManage:boolean;canLogistics:boolean;canQc:boolean;canWarehouse:boolean;canFollowup:boolean;tasks:DigitalTask[];lines:Array<{lineId:string;poNumber:string|null;color:string;customerDeliveryDate?:string|null;sampleTargetDate?:string|null;result:'合格'|'需处理'|null;problem:string;treatment:string}>;facts:Array<{factId:string;kind:string;occurredAt:string|null;recordedAt:string;actorName:string;payload:Record<string,unknown>}>;checks:Array<{checkId:string;lineId:string;returnFactId:string;result:string;problem:string;treatment:string;attachmentIds:string[];checkedBy:string;checkedAt:string;quantityScope?:CraftCheckQuantityScope;supersedesCheckId?:string}>};

export const FactoryProductionQcSchema=z.object({...base,factoryDecisionId:z.string().uuid().nullable().default(null),occurredAt:z.iso.datetime({offset:true}).optional(),checks:z.array(z.object({lineId:z.string().uuid(),result:z.enum(['合格','需处理']),problem:z.string().trim().max(2000).default(''),attachmentIds:z.array(z.uuid()).max(10).optional()}).strict()).min(1).max(100)}).strict().superRefine((input,context)=>{
 const ids=input.checks.flatMap(check=>check.attachmentIds??[]);
 if(ids.length>10||ids.length!==new Set(ids).size)context.addIssue({code:'custom',path:['checks'],message:'每次检查最多10张不同图片，不能跨PO重复引用'});
});
export type FactoryProductionQc=z.infer<typeof FactoryProductionQcSchema>;

// Bound to the original selected batch and line, not whatever row is visible at upload completion.
export const FactoryReturnQcPhotoScopeSchema=z.object({
 preparationId:z.uuid(),stepRef:z.uuid().nullable(),returnFactId:z.uuid(),lineId:z.uuid(),
}).strict();
export type FactoryReturnQcPhotoScope=z.infer<typeof FactoryReturnQcPhotoScopeSchema>;
