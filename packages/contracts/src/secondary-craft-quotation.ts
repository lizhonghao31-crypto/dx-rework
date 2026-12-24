import {DraftPoPricesSchema,PoPricesSchema,PoPriceLineSchema} from './digital-budget.js';
import {z} from 'zod';
import {QuotationDecimalSchema,QuotationResourceSchema,QuotationStyleImageSchema} from './digital-quotation.js';

const decisionVersion=z.number().int().positive();
const expectedVersion=z.number().int().nonnegative();
const attachmentIds=z.array(z.uuid()).max(30)
 .refine(ids=>new Set(ids).size===ids.length,'同一附件不能重复引用');
const unit=z.string().trim().max(100);
const positiveQuantity=QuotationDecimalSchema.refine(value=>Number(value)>0,'适用数量必须大于零');
const detail={
 poPrices:DraftPoPricesSchema.optional(),
 applicableQuantity:positiveQuantity.nullable(),
 note:z.string().trim().max(1000),
 attachmentIds,
};
const draft={
 expectedVersion,unitPrice:z.union([QuotationDecimalSchema,z.literal('')]),unit,...detail,
};
const submission={
 expectedVersion,unitPrice:QuotationDecimalSchema,unit:unit.min(1,'请填写计价单位'),...detail,poPrices:PoPricesSchema.optional(),
};

export const SecondaryCraftDraftSchema=z.discriminatedUnion('mode',[
 z.object({mode:z.literal('in_house'),supplierId:z.null(),...draft}).strict(),
 z.object({mode:z.literal('outsourced'),supplierId:z.uuid().nullable(),...draft}).strict(),
]);
export const SecondaryCraftSubmissionSchema=z.discriminatedUnion('mode',[
 z.object({mode:z.literal('in_house'),supplierId:z.null(),...submission}).strict(),
 z.object({mode:z.literal('outsourced'),supplierId:z.uuid(),...submission}).strict(),
]);
export const SecondaryCraftDecisionSchema=z.discriminatedUnion('decision',[
 z.object({decision:z.literal('approved'),expectedVersion:decisionVersion,reason:z.string().trim().max(500).optional()}).strict(),
 z.object({decision:z.literal('returned'),expectedVersion:decisionVersion,reason:z.string().trim().min(1).max(500)}).strict(),
]);
export type SecondaryCraftQuoteInput=z.infer<typeof SecondaryCraftDraftSchema>|z.infer<typeof SecondaryCraftSubmissionSchema>;
export type SecondaryCraftDecision=z.infer<typeof SecondaryCraftDecisionSchema>;

const state=z.enum(['pending','draft','submitted','approved','returned']);
const stage=z.enum(['development','bulk']);
const target=z.object({rowId:z.uuid(),scopeId:z.uuid(),label:z.string(),round:decisionVersion,stage,
 sourceVersion:decisionVersion,instructions:z.string(),attachmentIds,pricingUnit:z.string()});
const storedDraft=z.discriminatedUnion('mode',[
 z.object({mode:z.literal('in_house'),supplierId:z.null(),unitPrice:draft.unitPrice,unit,...detail}).strict(),
 z.object({mode:z.literal('outsourced'),supplierId:z.uuid().nullable(),unitPrice:draft.unitPrice,unit,...detail}).strict(),
]);
const supplier=z.object({supplierId:z.uuid(),code:z.string(),name:z.string()}).strict();
export const SecondaryCraftSuppliersSchema=z.object({items:z.array(supplier)});
export const SecondaryCraftPositioningFileSchema=z.object({attachmentId:z.uuid(),filename:z.string(),
 kind:z.enum(['image','pdf'])}).strict();
export const SecondaryCraftEvidenceFileSchema=SecondaryCraftPositioningFileSchema.extend({kind:z.enum(['image','pdf','other'])});
export const SecondaryCraftPositioningSchema=z.object({sourceId:z.uuid(),round:decisionVersion,documentVersion:decisionVersion,
 files:z.array(SecondaryCraftPositioningFileSchema).max(30)}).strict();
export type SecondaryCraftPositioning=z.infer<typeof SecondaryCraftPositioningSchema>;
export const SecondaryCraftDetailSchema=z.object({target,priceOnly:z.literal(true).optional(),poLines:z.array(PoPriceLineSchema.omit({unitPrice:true})).optional(),version:expectedVersion,state,note:z.string().nullable(),keptOriginalPrice:z.literal(true).optional(),
 requiresCraftSupplier:z.literal(true).optional(),draft:storedDraft.nullable(),supplier:supplier.nullable(),canEdit:z.boolean(),canDecide:z.boolean(),
 versions:z.array(decisionVersion),historical:z.boolean(),
 display:z.object({orderNumber:z.string(),customerCode:z.string().nullable(),styleImage:QuotationStyleImageSchema.nullable(),
  positioning:SecondaryCraftPositioningSchema.nullable().optional(),craftFiles:z.array(SecondaryCraftEvidenceFileSchema).optional(),executionStepId:z.uuid().optional(),
  executionRound:decisionVersion.optional(),executionTaskId:z.uuid().optional(),completionPriceBlocked:z.boolean().optional(),completionPriceReason:z.string().optional()}).optional()});
export const SecondaryCraftReceiptSchema=SecondaryCraftDetailSchema.extend({
 receipt:z.object({action:z.enum(['draft','submit','decision']),appliedVersion:decisionVersion}),
});
export const SecondaryCraftListSchema=z.object({ready:z.boolean(),items:z.array(z.object({
 resource:QuotationResourceSchema,styleNo:z.string(),rowId:z.uuid(),label:z.string(),round:decisionVersion,stage,
 sourceVersion:decisionVersion,version:expectedVersion,state,authorName:z.string().nullable(),supplier:supplier.nullable(),
 note:z.string().nullable(),canDecide:z.boolean(),approvalTodoId:z.uuid().nullable(),submittedAt:z.string().nullable(),orderRush:z.literal(true).optional(),
 savedPricing:z.object({mode:z.enum(['in_house','outsourced']),amount:z.string(),unit:z.string()}).nullable().optional(),
 customerCode:z.string().nullable().optional(),formalPoNos:z.array(z.string()).optional(),customerAccepted:z.literal(true).optional(),
}))});
export type SecondaryCraftDetail=z.infer<typeof SecondaryCraftDetailSchema>;
export type SecondaryCraftList=z.infer<typeof SecondaryCraftListSchema>;
