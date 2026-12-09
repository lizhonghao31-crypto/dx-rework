// Declarations isolated from fixed Release 1faf2a03; no business runtime or data.
import { z } from 'zod';
import { isSlaDurationMinutes } from './digital-sla.js';

export const SpecialCraftStageSchema=z.object({
 minutes:z.number().refine(isSlaDurationMinutes,'请填写有效用时，最长365天').nullable(),
 calendar:z.enum(['continuous','natural_days','beijing_sunday_excluded']).nullable(),
 reminder:z.object({enabled:z.boolean(),percent:z.number().int().min(1).max(99)}).strict(),
}).strict();

export const SpecialCraftDefinitionSchema=z.object({
 name:z.string().trim().min(1).max(80),enabled:z.boolean(),
 development:SpecialCraftStageSchema,bulk:SpecialCraftStageSchema,
}).strict();

export const SpecialCraftVersionSchema=z.object({id:z.string().uuid(),version:z.number().int().positive(),definition:SpecialCraftDefinitionSchema,recordedAt:z.string().datetime()}).strict();

export const CraftStepChoiceSchema=z.object({
 craftKind:z.enum(['embroidery','printing','special']),sequence:z.number().int().min(1).max(64),
 specialCraft:SpecialCraftVersionSchema.optional(),
}).strict().superRefine((step,ctx)=>{
 if((step.craftKind==='special')!==Boolean(step.specialCraft))ctx.addIssue({code:'custom',message:'特殊工艺须选择工艺库中的具体项目'});
});

export type CraftStepChoice=z.infer<typeof CraftStepChoiceSchema>;

export const craftStepIdentity=(step:Pick<CraftStepChoice,'craftKind'|'specialCraft'>)=>step.craftKind==='special'?`special:${step.specialCraft?.id??'missing'}`:step.craftKind;

export const craftStepLabel=(step:Pick<CraftStepChoice,'craftKind'|'specialCraft'>)=>step.craftKind==='special'?step.specialCraft?.definition.name??'特殊工艺':step.craftKind==='embroidery'?'绣花':'印花';

export const CraftStepChoicesSchema=z.array(CraftStepChoiceSchema).max(64).superRefine((steps,ctx)=>{
 if(new Set(steps.map(craftStepIdentity)).size!==steps.length)ctx.addIssue({code:'custom',message:'同一工艺只能选择一次'});
 if(steps.some((step,index)=>step.sequence!==index+1))ctx.addIssue({code:'custom',message:'请按实际先后顺序排列工艺'});
});

export const ProductionRoutePlanSchema=z.object({craftSteps:CraftStepChoicesSchema.nullable(),preshrink:z.boolean().nullable()}).strict();

export const craftLegacyLabel=(steps:readonly CraftStepChoice[]):'无'|'印花'|'绣花'|'印绣花'|'特殊工艺'=>steps.some(s=>s.craftKind==='special')?'特殊工艺':steps.length===2?'印绣花':steps[0]?.craftKind==='embroidery'?'绣花':steps[0]?.craftKind==='printing'?'印花':'无';
