// Bounded first-round projection of the native Release time request contract.
import {z} from 'zod';
import {isSlaDurationMinutes} from './digital-sla.js';
import {PublishDevelopmentSchema} from './digital-development.js';

export const SERIES_MILESTONES=[
 {key:'design_handover',label:'设计资料交接',role:'设计'},
 {key:'material_investment',label:'投面辅料',role:'订单跟单'},
 {key:'fabric_receipt',label:'面料实际到仓',role:'仓管'},
 {key:'color_confirmation',label:'对色完成',role:'订单跟单（登记对色反馈）'},
 {key:'client_sample_approval',label:'客户最终批复',role:'设计（登记客户反馈）'},
 {key:'accessories_ready',label:'辅料实物备齐',role:'仓管'},
 {key:'style_label_ready',label:'款号唛实物备齐',role:'仓管'},
 {key:'processing_dispatch',label:'发加工',role:'仓管'},
 {key:'planned_shipment',label:'系统计划出货',role:'订单跟单'},
] as const;
const SeriesMilestoneKeySchema=z.enum(SERIES_MILESTONES.map(x=>x.key));
export const SeriesMilestoneOffsetsSchema=z.object({
 A:z.record(SeriesMilestoneKeySchema,z.number().int().min(0).max(365)),
 B:z.record(SeriesMilestoneKeySchema,z.number().int().min(0).max(365).nullable()),
}).strict().superRefine((value,ctx)=>{
 if(value.A.planned_shipment!==0||value.B.planned_shipment!==0)ctx.addIssue({code:'custom',message:'出货使用客户交货日期，不能另设偏移'});
 for(const [key,days]of Object.entries(value.B))if(key==='color_confirmation'?days!==null:days===null)ctx.addIssue({code:'custom',message:'不对色路线只取消对色里程碑'});
});
export const OrderTimeCalendarSchema=z.enum(['continuous','natural_days','beijing_sunday_excluded']);
const minutes=z.number().refine(isSlaDurationMinutes,'请填写有效用时，最长365天');
export const MaterialInvestmentLeadTimeSchema=z.object({minutes:minutes.refine(value=>value>0,'采购周期必须大于零'),calendar:OrderTimeCalendarSchema}).strict();
const reminder=z.object({enabled:z.boolean(),percent:z.number().int().min(1).max(99)}).strict();
const common={calendar:OrderTimeCalendarSchema.nullable(),reminder};
/** Kind and dependency are business definitions, not editable scheduling tricks. */
export const OrderTimeRuleSchema=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('work'),minutes:minutes.nullable(),...common}).strict(),
 z.object({kind:z.literal('included'),minutes:minutes.nullable(),...common}).strict(),
 z.object({kind:z.literal('forecast'),minutes:minutes.nullable(),...common}).strict(),
 z.object({kind:z.literal('event'),minutes:z.literal(0),...common,accessoriesLeadTime:MaterialInvestmentLeadTimeSchema.optional()}).strict(),
 z.object({kind:z.literal('date'),minutes:z.literal(0),...common}).strict(),
 z.object({kind:z.literal('offset'),minutes:z.literal(0),days:z.number().int().min(0).max(365).nullable(),...common}).strict(),
 z.object({kind:z.literal('supervision'),minutes:minutes.nullable(),...common}).strict(),
]);
export type OrderTimeRule=z.infer<typeof OrderTimeRuleSchema>;
const rules=z.record(z.string().regex(/^[a-z][a-z0-9_]{0,99}$/),OrderTimeRuleSchema);
export const OrderTimeFrameworkConfigurationSchema=z.object({
 version:z.literal('time-framework-company-v1'),milestoneOffsets:SeriesMilestoneOffsetsSchema,
}).strict();
export const OrderTimeStandardSchema=z.object({
 version:z.literal('order-time-standard-v1'),reference:z.string().trim().min(1).max(300),
 revision:z.number().int().positive(),nodes:rules,
 framework:OrderTimeFrameworkConfigurationSchema.optional(),
 stageBufferMinutes:z.number().int().min(0).max(525600),
}).strict().superRefine((standard,context)=>{
 for(const [key,rule] of Object.entries(standard.nodes))if(key!=='material_investment'&&rule.kind==='event'&&rule.accessoriesLeadTime)
  context.addIssue({code:'custom',path:['nodes',key,'accessoriesLeadTime'],message:'辅料采购周期只用于投面辅料'});
});
export type OrderTimeStandard=z.infer<typeof OrderTimeStandardSchema>;
/** Complete company counterpart stays frozen even when a node is not applicable. */
export const FrozenOrderTimePlanSchema=z.object({
 version:z.literal('order-time-plan-v1'),company:OrderTimeStandardSchema,
 overrides:rules,revision:z.number().int().positive(),
 stageBufferMinutes:z.number().int().min(0).max(525600).optional(),
}).strict().superRefine((plan,context)=>{
 for(const [key,value]of Object.entries(plan.overrides)){
  const standard=plan.company.nodes[key];
  if(key!=='material_investment'&&value.kind==='event'&&value.accessoriesLeadTime)
   context.addIssue({code:'custom',path:['overrides',key,'accessoriesLeadTime'],message:'辅料采购周期只用于投面辅料'});
  if(standard&&standard.kind!==value.kind)context.addIssue({code:'custom',path:['overrides',key,'kind'],message:'本单调整不能改变节点性质'});
 }
 // A per-order adjustment edits only its applicable supervision route. An
 // unused frozen company counterpart cannot veto that order's allowed duration.
 // Company publication still validates the pair in OrderTimeConfigurationSchema.
 const normal=plan.overrides.development_cycle_normal,urgent=plan.overrides.development_cycle_urgent;
 if(normal?.kind==='supervision'&&urgent?.kind==='supervision'&&normal.minutes!==null&&urgent.minutes!==null&&urgent.minutes>normal.minutes)context.addIssue({code:'custom',path:['overrides','development_cycle_urgent'],message:'加急开发周期不能长于普通开发周期'});
});
export type FrozenOrderTimePlan=z.infer<typeof FrozenOrderTimePlanSchema>;
export type OrderTimeRuleSource={rule:OrderTimeRule;source:'company'|'order';reference:string;revision:number};

export function orderTimeRule(plan:FrozenOrderTimePlan,key:string):OrderTimeRuleSource|null{
 const override=plan.overrides[key],rule=override??plan.company.nodes[key];
 return rule?{rule:structuredClone(rule),source:override?'order':'company',reference:plan.company.reference,revision:override?plan.revision:plan.company.revision}:null;
}


export const FirstDevelopmentOrderTimeOperationSchema=z.object({
 kind:z.literal('development_publish'),sourceId:z.uuid(),input:PublishDevelopmentSchema,
}).strict();
export const FirstDevelopmentOrderTimeCheckSchema=z.object({operation:FirstDevelopmentOrderTimeOperationSchema}).strict();
export type FirstDevelopmentOrderTimeOperation=z.infer<typeof FirstDevelopmentOrderTimeOperationSchema>;

export const OrderTimeRowsSchema=z.array(z.object({id:z.string(),parameterKey:z.string(),label:z.string(),stage:z.number().int().min(1).max(7),rule:OrderTimeRuleSchema.nullable(),originalRule:OrderTimeRuleSchema.nullable(),begun:z.boolean(),preserveBegun:z.boolean().optional(),includedIn:z.string().nullable()}).strict());
export const OrderTimeCheckResultSchema=z.object({
 enabled:z.boolean(),fingerprint:z.string().length(64),resource:z.object({kind:z.literal('source'),id:z.uuid()}).strict(),
 styleNo:z.string(),customerDates:z.array(z.object({po:z.string(),date:z.iso.date().nullable()}).strict()),
 plan:FrozenOrderTimePlanSchema,rows:OrderTimeRowsSchema,coverage:z.array(z.string()),
 feasibility:z.enum(['sufficient','insufficient','unknown','not_applicable']),availableMinutes:z.number().nullable(),requiredMinutes:z.number().nullable(),lateMinutes:z.number().nullable(),expectedEnd:z.string().nullable(),forecastQuality:z.enum(['conditional','lower_bound','unknown']),
 publicationMayProceedWithUnconfirmedFabric:z.literal(true).optional(),
 canRequest:z.boolean(),canApply:z.boolean(),sourceVersion:z.record(z.string(),z.unknown()),
}).strict();
export type OrderTimeCheckResult=z.infer<typeof OrderTimeCheckResultSchema>;

export const FirstDevelopmentTimeRequestSchema=z.object({operation:FirstDevelopmentOrderTimeOperationSchema,
 fingerprint:z.string().regex(/^[a-f0-9]{64}$/),reason:z.string().trim().min(1).max(2000)}).strict();
export const FirstDevelopmentTimeApplySchema=z.object({expectedVersion:z.number().int().positive(),
 fingerprint:z.string().regex(/^[a-f0-9]{64}$/),overrides:z.object({}).strict(),acceptLate:z.boolean().default(false)}).strict();
export type FirstDevelopmentTimeRequest=z.infer<typeof FirstDevelopmentTimeRequestSchema>;
export type FirstDevelopmentTimeApply=z.infer<typeof FirstDevelopmentTimeApplySchema>;
export type FirstDevelopmentTimeRequestRead={requestId:string;sourceId:string;version:number;state:"pending"|"applied"|"withdrawn";
 operation:FirstDevelopmentOrderTimeOperation;requestedBy:{id:string;name:string};reason:string;
 check:OrderTimeCheckResult;canApply:boolean;result:{designStyleNo:string;lateMinutes:number}|null};
