// Original material check and arrangement contracts from fixed Release 1faf2a03.
import {z} from "zod";
export const MATERIAL_RETURN_FIELDS=["physical","quantity","color","specification","name","supplier","width","weight","composition","consumption","expectedDate","other"] as const;
export const DOCUMENT_RETURN_FIELDS=["files","instructions","other"] as const;
export const DEVELOPMENT_RETURN_FIELD_LABELS:Record<string,string>={physical:"实物未到",quantity:"数量不符",color:"颜色不符",specification:"规格不符 / 资料错误",name:"品名资料",supplier:"供应方资料",width:"幅宽资料",weight:"克重资料",composition:"成分资料",consumption:"用量资料",expectedDate:"预计到料日期",files:"附件资料",instructions:"制作说明",other:"其他具体资料问题"};
export const DevelopmentReturnIssueSchema=z.object({need:z.enum(["document","supply"]).optional(),materialId:z.string().uuid().nullable(),field:z.enum([...MATERIAL_RETURN_FIELDS,...DOCUMENT_RETURN_FIELDS]),reason:z.string().trim().min(1,"请说明具体问题").max(1000)}).strict().superRefine((v,c)=>{
 if(v.need==="supply"&&!v.materialId)c.addIssue({code:"custom",path:["need"],message:"实物待补须指出具体材料"});
 if(v.field==="physical"&&v.need==="document")c.addIssue({code:"custom",path:["need"],message:"实物未到请选实物待补；资料错误请另选具体字段"});
 if(!(v.materialId?MATERIAL_RETURN_FIELDS:DOCUMENT_RETURN_FIELDS).some(field=>field===v.field))c.addIssue({code:"custom",path:["field"],message:"请选择对应材料或资料区域的问题位置"});
});
export type DevelopmentReturnIssue=z.infer<typeof DevelopmentReturnIssueSchema>;
export const developmentReturnNeed=(issue:DevelopmentReturnIssue)=>issue.need??(issue.field==="physical"?"supply":"document");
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
export const DevelopmentCheckSchema=z.object({returnIssues:z.array(DevelopmentReturnIssueSchema).max(100).optional(),expectedVerificationVersion:z.number().int().positive().optional(),taskId:z.string().uuid(),result:z.enum(["通过","缺项退回"]),note:z.string().trim().max(1000),items:z.array(z.object({materialId:z.string().uuid(),physical:z.boolean(),quantity:z.boolean(),color:z.boolean(),specification:z.boolean()}).strict()).max(100)}).strict().superRefine((value,ctx)=>{if(value.result==="缺项退回"&&!value.note&&!value.returnIssues?.length)ctx.addIssue({code:"custom",path:["note"],message:"请说明缺项"});if(new Set(value.items.map(item=>item.materialId)).size!==value.items.length)ctx.addIssue({code:"custom",path:["items"],message:"核配物料不能重复"});});
export type DevelopmentCheck=z.infer<typeof DevelopmentCheckSchema>;
/** Personnel planning uses existing route kinds; it is not a production node. */
export const DEVELOPMENT_ARRANGEABLE_KINDS = [
  "development_pattern", "development_cutting", "development_sewing",
  "development_craft_dispatch", "development_printing", "development_embroidery", "development_print_embroidery",
  "development_tail_check", "development_pre_wash_check", "development_washing_dispatch", "development_washing",
  "development_sewing_transfer",
] as const;
export const DevelopmentArrangementSchema = z.object({
  roundNumber:z.number().int().positive(),
  expectedDocumentVersion:z.number().int().positive(),
  expectedVersion:z.number().int().nonnegative(),
  entries:z.array(z.object({
    kind:z.enum(DEVELOPMENT_ARRANGEABLE_KINDS),stepRef:z.string().uuid().optional(),
    assigneeId:z.string().uuid().nullable(),
    expectedTask:z.object({
      taskId:z.string().uuid(),state:z.string(),assigneeId:z.string().uuid().nullable(),
    }).strict().nullable(),
    reason:z.string().trim().max(1000),
  }).strict()).max(75),
  management:z.enum(["keep","takeover","release"]),
  managementReason:z.string().trim().max(1000),
}).strict().superRefine((value,ctx)=>{
  if(new Set(value.entries.map(arrangementEntryKey)).size!==value.entries.length)
    ctx.addIssue({code:"custom",path:["entries"],message:"同一工序不能重复安排"});
  if(value.management!=="keep"&&!value.managementReason)
    ctx.addIssue({code:"custom",path:["managementReason"],message:"请说明接管或交回原因"});
});
export type DevelopmentArrangementInput=z.infer<typeof DevelopmentArrangementSchema>;
export type DevelopmentArrangementRow={
  kind:string;stepRef?:string;label:string;requiredRole:string;assigneeId:string|null;assigneeName:string|null;
  valid:boolean;taskId:string|null;state:string|null;editable:boolean;fixed?:boolean;
};
export type DevelopmentArrangement={
  roundNumber:number;documentVersion:number;version:number;managerId:string|null;managerName:string|null;
  canEdit:boolean;canTakeOver:boolean;readyToArrange:boolean;unavailableReason?:string|null;rows:DevelopmentArrangementRow[];
};

export const arrangementEntryKey=(row:{kind:string;stepRef?:string|undefined})=>row.stepRef?`${row.kind}:${row.stepRef}`:row.kind;
