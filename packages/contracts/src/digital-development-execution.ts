import {DevelopmentMakingUpgradeSchema,DevelopmentOccurrenceSchema} from './digital-development.js';
export {DevelopmentOccurrenceSchema};
export type {DevelopmentOccurrence} from './digital-development.js';
import {DevelopmentReturnIssueSchema,type DevelopmentReturnIssue} from "./digital-development-amendments.js";
import {DEVELOPMENT_REVISION_NODES,DEVELOPMENT_PROBLEM_CATEGORIES} from "./digital-development-rounds.js";
import { z } from "zod";
export const MATERIAL_CHECK_FIELDS=["physical","quantity","color","specification"] as const;
export type MaterialCheckField=typeof MATERIAL_CHECK_FIELDS[number];
export const MATERIAL_CHECK_LABELS={physical:"实物已到",quantity:"数量相符",color:"颜色相符",specification:"规格相符"} as const;
export type MaterialCheckRule={canSelect:boolean;reason:string|null;knownConflict:boolean};
export type MaterialBulkRules=Array<{materialId:string;checks:Record<MaterialCheckField,MaterialCheckRule>}>;
const MaterialBulkCheckSchema=z.object({materialId:z.string().uuid(),field:z.enum(MATERIAL_CHECK_FIELDS)}).strict();
export const MaterialVerificationEntrySchema=z.object({
 materialId:z.string().uuid(),usage:z.enum(["pending","use","unused"]),
 physical:z.boolean(),quantity:z.boolean(),color:z.boolean(),specification:z.boolean(),
 note:z.string().trim().max(1000),confirmedWith:z.string().trim().max(100),
}).strict();
export const SaveMaterialVerificationSchema=z.object({
 bulkChecks:z.array(MaterialBulkCheckSchema).max(400).optional(),
 returnIssues:z.array(DevelopmentReturnIssueSchema).max(100).optional(),
 note:z.string().trim().max(1000).default(""),result:z.enum(["通过","缺项退回"]).default("通过"),
 taskId:z.string().uuid(),expectedDocumentVersion:z.number().int().positive(),
 expectedVersion:z.number().int().nonnegative(),entries:z.array(MaterialVerificationEntrySchema).max(100),
}).strict().superRefine((v,c)=>{if(new Set(v.entries.map(r=>r.materialId)).size!==v.entries.length)c.addIssue({code:"custom",message:"材料确认行不能重复"});if(new Set(v.bulkChecks?.map(r=>`${r.materialId}:${r.field}`)).size!==(v.bulkChecks?.length??0))c.addIssue({code:"custom",message:"批量核对项不能重复"});});
export type MaterialVerificationEntry=z.infer<typeof MaterialVerificationEntrySchema>;
export type SaveMaterialVerification=z.infer<typeof SaveMaterialVerificationSchema>;
export type MaterialVerification={bulkRules?:MaterialBulkRules;returnIssues?:DevelopmentReturnIssue[];note:string;result:"通过"|"缺项退回";version:number;documentVersion:number;taskId:string|null;entries:Array<MaterialVerificationEntry&{invalidatedChecks?:MaterialCheckField[];changedBy:string|null;changedAt:string|null;invalidated:string[]}>};
export const DevelopmentDispatchSchema=z.object({expectedVersion:z.number().int().nonnegative(),patternWorkerId:z.string().uuid(),cuttingWorkerId:z.string().uuid(),sewingWorkerId:z.string().uuid(),reassignExisting:z.boolean().optional(),confirmExecution:z.object({roundId:z.string().uuid(),version:z.number().int().positive(),amount:z.string().regex(/^(?:0|[1-9]\d{0,16})(?:\.\d{1,3})?$/).optional()}).strict().optional()}).strict();
export const DevelopmentCheckSchema=z.object({returnIssues:z.array(DevelopmentReturnIssueSchema).max(100).optional(),expectedVerificationVersion:z.number().int().positive().optional(),taskId:z.string().uuid(),result:z.enum(["通过","缺项退回"]),note:z.string().trim().max(1000),items:z.array(z.object({materialId:z.string().uuid(),physical:z.boolean(),quantity:z.boolean(),color:z.boolean(),specification:z.boolean()}).strict()).max(100)}).strict().superRefine((value,ctx)=>{if(value.result==="缺项退回"&&!value.note&&!value.returnIssues?.length)ctx.addIssue({code:"custom",path:["note"],message:"请说明缺项"});if(new Set(value.items.map(item=>item.materialId)).size!==value.items.length)ctx.addIssue({code:"custom",path:["items"],message:"核配物料不能重复"});});
export const DevelopmentWorkSchema=z.object({taskId:z.string().uuid(),note:z.string().trim().max(1000),attachmentIds:z.array(z.string().uuid()).max(20),artifactRef:z.object({id:z.string().uuid(),version:z.number().int().positive(),scopeRef:z.string().trim().min(1).max(100)}).strict().optional()}).strict();
export const DevelopmentFabricReportSchema=z.object({materialIds:z.array(z.string().uuid()).min(1).max(100).optional(),recommendation:z.enum(["正常","建议停用"]),note:z.string().trim().min(1).max(1000),attachmentIds:z.array(z.string().uuid()).min(1).max(10)}).strict();
export const DevelopmentFabricDecisionSchema=z.object({expectedDecisionId:z.string().uuid().nullable().optional(),reportId:z.string().uuid(),decision:z.enum(["允许使用","停止使用"]),note:z.string().trim().min(1).max(1000)}).strict();
export type DevelopmentDispatch=z.infer<typeof DevelopmentDispatchSchema>;
export type DevelopmentCheck=z.infer<typeof DevelopmentCheckSchema>;
export type DevelopmentWork=z.infer<typeof DevelopmentWorkSchema>;
export const DevelopmentActualMeasurementsSchema=z.array(z.object({name:z.string().trim().min(1).max(100),values:z.array(z.string().trim().min(1).max(32)).max(30)}).strict()).max(100);
export type DevelopmentActualMeasurements=z.infer<typeof DevelopmentActualMeasurementsSchema>;
export const DevelopmentRouteActionSchema=z.object({reportAttachmentIds:z.array(z.string().uuid()).max(20).optional(),actualTime:DevelopmentOccurrenceSchema.optional(),measurements:DevelopmentActualMeasurementsSchema.optional(),making:DevelopmentMakingUpgradeSchema.optional(),attachmentIds:z.array(z.string().uuid()).max(20).optional(),returnNodes:z.array(z.enum(DEVELOPMENT_REVISION_NODES)).max(6).optional(),problemCategories:z.array(z.enum(DEVELOPMENT_PROBLEM_CATEGORIES)).max(8).optional(),craftExecution:z.enum(["内部","外发"]).nullable(),taskId:z.string().uuid(),note:z.string().trim().max(2000),result:z.enum(["通过","退回"]),nextAssigneeId:z.string().uuid().nullable(),sentDate:z.iso.date().nullable(),trackingNo:z.string().trim().max(100).nullable()}).strict();
const craftSample={stepId:z.string().uuid(),sampleFactId:z.string().uuid()};
export const StartDevelopmentCraftReworkSchema=z.object({...craftSample,expectedDocumentVersion:z.number().int().positive(),problem:z.string().trim().min(1).max(1000),priceChoice:z.enum(['keep','requote']),
 action:z.enum(['return','start']),reviewTaskId:z.string().uuid().optional(),expectedHandoverFactId:z.string().uuid().optional()}).strict().refine(input=>
 input.action==='return'?Boolean(input.reviewTaskId):!input.reviewTaskId&&!input.expectedHandoverFactId,'请核对本道当前回样任务');
export const StartDevelopmentCraftReworkBatchSchema=z.object({samples:z.array(z.object(craftSample).strict()).min(2).max(12),
 expectedDocumentVersion:z.number().int().positive(),problem:z.string().trim().min(1).max(1000),priceChoice:z.enum(['keep','requote'])}).strict().refine(input=>
 new Set(input.samples.map(item=>item.stepId)).size===input.samples.length&&new Set(input.samples.map(item=>item.sampleFactId)).size===input.samples.length,
 '每道工艺和原回样只可选择一次');
export const ConfirmDevelopmentCraftSampleSchema=z.object({...craftSample,taskId:z.string().uuid(),expectedDocumentVersion:z.number().int().positive()}).strict();
export const ReceiveDevelopmentCraftSampleSchema=z.object({...craftSample,taskId:z.string().uuid(),handoverFactId:z.string().uuid(),note:z.string().trim().max(2000)}).strict();
export const KeepDevelopmentCraftPriceSchema=z.object({expectedVersion:z.number().int().positive()}).strict();
export type StartDevelopmentCraftRework=z.infer<typeof StartDevelopmentCraftReworkSchema>;
export type StartDevelopmentCraftReworkBatch=z.infer<typeof StartDevelopmentCraftReworkBatchSchema>;
export type ConfirmDevelopmentCraftSample=z.infer<typeof ConfirmDevelopmentCraftSampleSchema>;
export type ReceiveDevelopmentCraftSample=z.infer<typeof ReceiveDevelopmentCraftSampleSchema>;
export type DevelopmentCraftHandling={stepId:string;sampleFactId:string;label:string;workTaskId:string;reviewTaskId:string|null;
 handoverFactId:string|null;receiptTaskId:string|null;state:'review'|'handover'|'received'|'returned'|'recorded';
 occurredAt:string;recipientName:string|null;photoIds:string[];canConfirm:boolean;canReturn:boolean;canStart:boolean;canReceive:boolean;
 keepPrice?:{reworkId:string;version:number}};

/** Current handling, not the latest historical sample for a step. Task and
 * sample IDs are only exposed within the original actor's read scope. */
export type DevelopmentCraftCurrent={
 stepId:string;roundNumber:number;reworkId:string|null;taskId:string|null;
 phase:'dispatch'|'work'|'confirmation'|'logistics'|'settled'|'unverified';
 sample:DevelopmentCraftHandling|null;keepPrice?:{reworkId:string;version:number};
};
export const DevelopmentExternalPatternSchema=z.discriminatedUnion('action',[
 z.object({action:z.literal('request'),roundNumber:z.number().int().positive(),note:z.string().trim().max(1000)}).strict(),
 z.object({action:z.literal('receive'),requestId:z.string().uuid(),note:z.string().trim().max(1000),attachmentIds:z.array(z.string().uuid()).min(1).max(20)}).strict(),
]);
export type DevelopmentExternalPattern=z.infer<typeof DevelopmentExternalPatternSchema>;
export const DevelopmentPatternOrderSchema=z.object({categoryId:z.string().uuid(),priceVersion:z.number().int().positive()}).strict();
export const DevelopmentCustomerSampleSchema=z.object({routeVersion:z.number().int().positive(),note:z.string().trim().min(1).max(2000),actualTime:DevelopmentOccurrenceSchema.optional()}).strict();
export type DevelopmentCustomerSample=z.infer<typeof DevelopmentCustomerSampleSchema>;

export const ReopenDevelopmentMaterialsSchema=z.object({taskId:z.string().uuid(),supplyTaskId:z.string().uuid(),roundNumber:z.number().int().positive(),expectedDocumentVersion:z.number().int().positive(),expectedVerificationVersion:z.number().int().positive(),note:z.string().trim().min(1,"请记录与设计师沟通后重新核料的原因").max(1000)}).strict();
export type ReopenDevelopmentMaterials=z.infer<typeof ReopenDevelopmentMaterialsSchema>;

export const DevelopmentMaterialReopenReceiptSchema=z.object({taskId:z.string().uuid(),roundNumber:z.number().int().positive()}).strict();

/** Scope of a historical read only. A live quality stop is released solely by
 * a decision on that report, never by changing the round or a material row. */
export function developmentFabricReportScope(report:{scope?:{roundNumber?:number}|null;materialIds?:string[]},round:number,
 materialIds:ReadonlySet<string>,inheritedRound?:number){
 const recorded=report.scope?.roundNumber;
 if(!recorded||!Number.isSafeInteger(recorded)||recorded<=0)return 'unknown';
 if(recorded===round)return 'own';
 if(recorded===inheritedRound&&recorded<round&&report.materialIds?.some(id=>materialIds.has(id)))return 'inherited';
 return 'outside';
}
