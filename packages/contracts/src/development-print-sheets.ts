import {z} from 'zod';
import type {DevelopmentDocument,DevelopmentPublishedVersion,DevelopmentWorkbenchBasics} from './digital-development.js';

const point=z.object({x:z.number().min(0).max(1),y:z.number().min(0).max(1)}).strict();
const textMark=z.object({
 id:z.uuid(),kind:z.literal('text'),anchor:z.enum(['image','tile']),at:point,
 text:z.string().trim().min(1).max(300),size:z.union([z.literal(9),z.literal(11),z.literal(14),z.literal(18)]),
}).strict();
const arrowMark=z.object({id:z.uuid(),kind:z.literal('arrow'),from:point,to:point}).strict();
export const DevelopmentPrintImageSchema=z.object({
 attachmentId:z.uuid(),width:z.number().int().positive().max(50000),height:z.number().int().positive().max(50000),
 marks:z.array(z.discriminatedUnion('kind',[textMark,arrowMark])).max(40),
}).strict();
export const DevelopmentPrintLayersSchema=z.object({
 areaHeight:z.number().min(1).max(320),images:z.array(DevelopmentPrintImageSchema).max(4),
}).strict().superRefine((layers,ctx)=>{
 if(new Set(layers.images.map(image=>image.attachmentId)).size!==layers.images.length)
  ctx.addIssue({code:'custom',message:'同一原图只能选择一次'});
 const marks=layers.images.flatMap(image=>image.marks);
 if(new Set(marks.map(mark=>mark.id)).size!==marks.length)ctx.addIssue({code:'custom',message:'标注标识重复'});
});
export const SaveDevelopmentPrintSheetSchema=z.object({
 round:z.number().int().positive(),documentVersion:z.number().int().positive(),parentSheetId:z.uuid().optional(),
 basisToken:z.string().regex(/^[a-f0-9]{64}$/),layers:DevelopmentPrintLayersSchema,
}).strict();
export type DevelopmentPrintImage=z.infer<typeof DevelopmentPrintImageSchema>;
export type DevelopmentPrintLayers=z.infer<typeof DevelopmentPrintLayersSchema>;
export type SaveDevelopmentPrintSheet=z.infer<typeof SaveDevelopmentPrintSheetSchema>;
export type DevelopmentPrintSnapshot=Pick<DevelopmentPublishedVersion,
 'sourceId'|'roundNumber'|'documentVersion'|'designStyleNo'|'customerCode'|'developmentType'|'designerName'|'numberedIdentity'|'printTiming'|'printRevision'|'printFeedback'> & {
  document:DevelopmentDocument;
  workbenchBasics?:Pick<DevelopmentWorkbenchBasics,'brand'>;
  enteredMaterialFields:Record<string,readonly string[]>;
 };
export type DevelopmentPrintBasis={snapshot:DevelopmentPrintSnapshot;basisToken:string};
export type DevelopmentPrintSheetRow={
 sheetId:string;fileName:string;savedAt:string;savedBy:string;roundNumber:number;documentVersion:number;
};
export type DevelopmentPrintSheet=DevelopmentPrintSheetRow & DevelopmentPrintBasis & {layers:DevelopmentPrintLayers;layoutVersion:1};
