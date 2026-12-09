import {z} from "zod";

export const DEVELOPMENT_PLOT_MIME = 'application/octet-stream' as const;
const scope=z.string().trim().min(1).max(100).default('整款');
const ids=z.array(z.string().uuid()).max(20).refine(v=>new Set(v).size===v.length,'附件不能重复');
const note=z.string().trim().max(4000);
const decimal=z.string().regex(/^(?:0|[1-9]\d{0,10})(?:\.\d{1,6})?$/,'请填写非负数，最多六位小数');
export const TechnicalConsumptionRowSchema=z.object({materialId:z.string().uuid(),unit:z.string().trim().max(30),consumption:z.union([z.literal(''),decimal])}).strict();
export function validTechnicalMeasurement(value:string,unit:'cm'|'inch'):boolean {
 if(/^(?:0|[1-9]\d{0,6})(?:\.\d{1,6})?$/.test(value))return Number(value)>0;
 if(unit!=='inch')return false;
 const fraction=value.match(/^(?:(\d{1,6})\s+)?([1-9]\d{0,5})\/([1-9]\d{0,5})$/);
 return !!fraction&&Number(fraction[2])<Number(fraction[3]);
}
export const TechnicalSizeTableSchema=z.object({
 unit:z.enum(['cm','inch']),baseSize:z.string().trim().max(40),sizes:z.array(z.string().trim().max(40)).max(20),
 measurements:z.array(z.object({pointId:z.string().uuid(),name:z.string().trim().max(100),tolerance:z.string().trim().max(100),method:z.string().trim().max(500),values:z.array(z.string().trim().max(32)).max(20)}).strict()).max(100),
 gradingNote:z.string().trim().max(4000),templateRef:z.object({id:z.string().uuid(),version:z.number().int().positive()}).strict().nullable(),
}).strict().superRefine((v,c)=>{
 if(new Set(v.sizes.filter(Boolean)).size!==v.sizes.filter(Boolean).length)c.addIssue({code:'custom',message:'尺码不能重复'});
 const named=v.measurements.map(r=>r.name).filter(Boolean);
 if(new Set(v.measurements.map(r=>r.pointId)).size!==v.measurements.length||new Set(named).size!==named.length)c.addIssue({code:'custom',message:'测量部位不能重复'});
 if(v.measurements.some(r=>r.values.length!==v.sizes.length))c.addIssue({code:'custom',message:'尺寸数值必须对应尺码列'});
});
export const TechnicalArtifactBodySchema=z.object({pltAttachmentIds:ids,consumptionRows:z.array(TechnicalConsumptionRowSchema).max(100),baseSizeTable:TechnicalSizeTableSchema,note,
 basedOnFinalComment:z.object({id:z.string().uuid(),version:z.number().int().positive()}).strict().nullable(),
}).strict().superRefine((v,c)=>{if(new Set(v.consumptionRows.map(r=>r.materialId)).size!==v.consumptionRows.length)c.addIssue({code:'custom',message:'同一物料用量不能重复'});});
export function technicalSizeTableIssues(t:TechnicalSizeTable):string[]{
 const errors:string[]=[];
 if(!t.baseSize||!t.sizes.includes(t.baseSize))errors.push('请选择本成果基码，且基码须在尺寸表内');
 if(t.sizes.some(s=>!s))errors.push('请填写尺码列名称');
 if(!t.measurements.length)errors.push('缺少基码尺寸表');
 if(t.measurements.some(r=>!r.name))errors.push('请填写测量部位名称');
 if(t.measurements.some(r=>r.values.some(v=>!validTechnicalMeasurement(v,t.unit))))errors.push('请补齐各部位实际尺寸；英寸支持小数或带分数');
 return errors;
}
export function technicalArtifactIssues(body:TechnicalArtifactBody):string[]{
 return [...(!body.pltAttachmentIds.length?['缺少PLT纸样原件']:[]),...(!body.consumptionRows.length?['缺少结构单件用量']:[]),...(body.consumptionRows.some(r=>!r.unit||r.consumption==='')?['请补齐结构用量的单位和数值']:[]),...technicalSizeTableIssues(body.baseSizeTable)];
}
export const SaveTechnicalArtifactSchema=z.object({taskId:z.string().uuid(),expectedDocumentVersion:z.number().int().positive(),expectedVersion:z.number().int().nonnegative(),scopeRef:scope,action:z.enum(['save','publish']),body:TechnicalArtifactBodySchema}).strict()
 .superRefine((v,c)=>{if(v.action==='publish')for(const message of technicalArtifactIssues(v.body))c.addIssue({code:'custom',message});});
export const TechnicalPlotUploadSchema=z.object({filename:z.string().min(1).max(255).refine(v=>/\.plt$/i.test(v),'纸样原件请上传.plt文件'),mimeType:z.literal(DEVELOPMENT_PLOT_MIME),sizeBytes:z.number().int().positive(),sha256:z.string().regex(/^[0-9a-f]{64}$/)}).strict();

export type TechnicalArtifactBody=z.infer<typeof TechnicalArtifactBodySchema>;
export type TechnicalSizeTable=z.infer<typeof TechnicalSizeTableSchema>;
export type SaveTechnicalArtifact=z.infer<typeof SaveTechnicalArtifactSchema>;
export type TechnicalPlotUpload=z.infer<typeof TechnicalPlotUploadSchema>;
export const FirstPaperUploadSchema=TechnicalPlotUploadSchema.extend({taskId:z.uuid(),purpose:z.literal("纸样成果")});
export const FirstPaperCompleteSchema=z.object({taskId:z.uuid(),attachmentIds:z.array(z.never()).max(0),
 artifactRef:z.object({id:z.uuid(),version:z.number().int().positive(),scopeRef:z.literal("整款")}).strict(),note:z.string().trim().max(1000)}).strict();
export type FirstPaperComplete=z.infer<typeof FirstPaperCompleteSchema>;
export type TechnicalArtifact={artifactSetId:string;version:number;sourceId:string;roundNumber:number;scopeRef:string;taskId:string;
 documentVersion:number;status:"draft"|"published";body:TechnicalArtifactBody;createdBy:string;createdAt:string;inheritedFrom?:never};
