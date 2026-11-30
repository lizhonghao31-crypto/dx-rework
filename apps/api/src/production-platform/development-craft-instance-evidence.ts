import type {SlaNodeFact,SlaTime} from '@dx-rework/domain/digital-sla-plan';
import type {BusinessTime} from '@dx-rework/domain/business-clock';
import {developmentCapturedWindow} from './development-captured-window.js';
import {developmentResponsibilityWindow,type ResponsibilityTask} from './development-responsibility-window.js';

export type DevelopmentCraftInstance={sourceId:string;taskId:string;round:number;routeRef:string;stepRef:string|null;taskKind:string;definitionId:string;state:string;eligible:boolean;independentRework?:true;continuationEvidence?:string;fact:SlaNodeFact;deadline:SlaTime;warningAt:string|null};
export type DevelopmentCraftRow=ResponsibilityTask&{task_id:string;task_entered_at?:Date|string|null;route_version:number;route_instance_id?:string;task_kind:string;state:string;entered_at:Date|string|null;entered_quality?:string;completed_at:Date|string|null;completed_quality:string;due_at:Date|string|null;warning_at?:Date|string|null;sla_basis:Record<string,unknown>|null;returned:boolean;rejected:boolean;correction_id?:string|null;predecessor_ids?:string[];
 instance_entered_at?:Date|string|null;instance_due_at?:Date|string|null;instance_warning_at?:Date|string|null;instance_sla_basis?:Record<string,unknown>|null};
const aliases:Record<string,string>={development_craft_confirmation:'development_craft_return'};
const kinds=new Set(['development_craft_dispatch','development_printing','development_embroidery','development_print_embroidery','development_craft_confirmation']);
const at=(value:Date|string|null|undefined)=>value==null?null:new Date(value).toISOString();
const trusted=(value:Date|string|null|undefined,quality:string|undefined,time:BusinessTime,onFutureEvidence?:((at:string)=>void))=>{
 if(!value||!['现场登记','已核实'].includes(quality??''))return null;
 // Keep contradictory original evidence for the canonical chronology check.
 // Dropping it here would turn an invalid instance into an apparently complete
 // read when its kind-level observation is replaced by this exact task.
 const result=at(value)!;if(Date.parse(result)>Date.parse(time.now))onFutureEvidence?.(result);return result;
};
const current=<T>(row:DevelopmentCraftRow,key:keyof DevelopmentCraftRow,fallback:T):T=>Object.hasOwn(row,key)?row[key] as T:fallback;
/** Read the already captured native window. A kind is never an instance ID;
 * missing own times or a missing own confirmation cannot borrow a sibling. */
export function developmentCraftInstances(sourceId:string,rows:readonly DevelopmentCraftRow[],time:BusinessTime,onFutureEvidence?:(at:string)=>void):DevelopmentCraftInstance[]{
 const result:DevelopmentCraftInstance[]=[];
 for(const row of rows){
  if(!kinds.has(row.task_kind))continue;
  const basis=current(row,'instance_sla_basis',row.sla_basis),identity=[basis,row.sla_basis].flatMap(value=>Array.isArray(value?.basis)?value.basis.filter((ref):ref is string=>typeof ref==='string'&&ref.startsWith('craft-step:')).map(ref=>ref.slice(11)):[]),steps=[...new Set(identity)];
  if(!steps.length)continue;
  const validIdentity=steps.length===1&&Boolean(steps[0])&&Boolean(row.route_instance_id)&&Number.isSafeInteger(row.route_version)&&row.route_version>0;
  const independentRework=validIdentity&&[basis,row.sla_basis].some(value=>Array.isArray(value?.basis)&&value.basis.includes(`craft-rework:${row.route_instance_id}`));
  const responsibility=developmentResponsibilityWindow({...row,entered_at:Object.hasOwn(row,'task_entered_at')?row.task_entered_at??null:row.entered_at},current(row,'instance_entered_at',row.entered_at),basis,rows);
  const complete=row.state==='completed'&&!row.returned&&!row.rejected,started=validIdentity?trusted(responsibility.at,responsibility.quality,time,onFutureEvidence):null,completed=complete?trusted(row.completed_at,row.completed_quality,time,onFutureEvidence):null;
  const fact:SlaNodeFact={evidence:`task:${row.task_id}:source:${sourceId}:round:${row.route_version}:step:${steps[0]}`,businessCompleted:complete,
   ...(started?{startedAt:started}:{}),...(completed?{completedAt:completed}:{}),standardMinutes:validIdentity&&typeof basis?.seconds==='number'?basis.seconds/60:null,
   ...(typeof basis?.warningRatio==='number'?{standardWarningPercent:basis.warningRatio*100}:{}),
   ...(['continuous','natural_days','beijing_sunday_excluded'].includes(String(basis?.calendarRef))?{standardCalendar:basis!.calendarRef as NonNullable<SlaNodeFact['standardCalendar']>}:{}),
  };
  const due=started?at(current(row,'instance_due_at',row.due_at)):null,deadline:SlaTime={at:due,exclusive:basis?.exclusive===true,reasons:due?[]:['本实例缺少可信责任起点或已采用截止']};
  const captured=developmentCapturedWindow(row,started,fact.evidence);if(captured)fact.responsibilityWindow=captured;
  if(complete)fact.completedDeadline=deadline;
  if(row.returned||row.rejected||row.state==='cancelled')fact.waitingFor={reason:'本实例已退回或取消，不能当作有效完成',source:fact.evidence};
  result.push({sourceId,taskId:row.task_id,round:row.route_version,routeRef:row.route_instance_id??'',stepRef:validIdentity?steps[0]!:null,taskKind:row.task_kind,definitionId:aliases[row.task_kind]??row.task_kind,state:row.state,eligible:!row.returned&&!row.rejected&&row.state!=='cancelled',...(independentRework?{independentRework:true}:{}),fact,deadline,warningAt:started?at(current(row,'instance_warning_at',row.warning_at)):null});
 }
 for(const parent of result.filter(instance=>['development_printing','development_embroidery','development_print_embroidery'].includes(instance.taskKind))){
  const matching=parent.stepRef?result.filter(instance=>instance.definitionId==='development_craft_return'&&instance.round===parent.round&&instance.routeRef===parent.routeRef&&instance.stepRef===parent.stepRef&&instance.state!=='cancelled'):[];
  const connected=matching.filter(instance=>rows.find(row=>row.task_id===instance.taskId)?.predecessor_ids?.includes(parent.taskId));
  // Older declared fixtures can omit dependency metadata. Native readers always
  // provide it; an explicit empty/different edge never grants a fallback.
  const receipt=connected.length===1?connected[0]:connected.length?undefined:matching.length===1&&rows.find(row=>row.task_id===matching[0]!.taskId)?.predecessor_ids===undefined?matching[0]:undefined;
  delete parent.fact.completedAt;parent.fact.businessCompleted=receipt?.fact.businessCompleted===true;
  if(receipt?.fact.completedAt){parent.fact.completedAt=receipt.fact.completedAt;parent.fact.completedDeadline=parent.deadline;parent.fact.evidence+=`;return:${receipt.taskId}`;}
  else{delete parent.fact.completedDeadline;parent.fact.waitingFor={reason:receipt?.fact.businessCompleted?'本步骤回收已完成，实际发生时间待核':'本步骤回收尚未有效确认，未借用其他工艺的回收',source:parent.fact.evidence};}
 }
 return result;
}
export type CraftPlanContinuation={original_review_id:string;step_id:string;rework_id:string;replacement_review_id:string|null;accepted_task_id:string|null};

/** A replacement that actually advances the native route settles that same
 * plan window. The original and rework task instances remain unchanged. */
export function continuingCraftPlanInstances(instances:readonly DevelopmentCraftInstance[],rows:readonly DevelopmentCraftRow[],links:readonly CraftPlanContinuation[],time:BusinessTime,onFutureEvidence?:(at:string)=>void){
 const input=new Map(rows.map(row=>[row.task_id,row])),byTask=new Map(instances.map(i=>[i.taskId,i])),effective=new Map<string,DevelopmentCraftInstance>();
 for(const link of links){
  const original=byTask.get(link.original_review_id);
  if(!original||original.independentRework||original.definitionId!=='development_craft_return'||original.stepRef!==link.step_id)continue;
  const parents=(input.get(original.taskId)?.predecessor_ids??[]).flatMap(id=>{
   const item=byTask.get(id);
   return item&&!item.independentRework&&item.round===original.round&&item.routeRef===original.routeRef&&item.stepRef===original.stepRef&&
    ['development_printing','development_embroidery','development_print_embroidery'].includes(item.definitionId)?[item]:[];
  });
  if(parents.length!==1)continue;
  const replacement=link.replacement_review_id?byTask.get(link.replacement_review_id):undefined;
  const accepted=link.accepted_task_id?input.get(link.accepted_task_id):undefined;
  const settled=Boolean(replacement?.independentRework&&replacement.eligible&&replacement.fact.businessCompleted&&replacement.routeRef===link.rework_id&&
   replacement.round===original.round&&replacement.stepRef===original.stepRef&&accepted?.route_instance_id===link.rework_id&&
   accepted.route_version===original.round&&(accepted.task_id===replacement.taskId||accepted.task_kind==='development_craft_clerk_receipt')&&
   accepted.state==='completed'&&!accepted.returned&&!accepted.rejected);
  const completedAt=settled&&accepted?trusted(accepted.completed_at,accepted.completed_quality,time,onFutureEvidence):null;
  const continuationEvidence=`craft-continuation:${link.rework_id}${settled?`;accepted:${link.accepted_task_id}`:''}`;
  for(const item of [original,parents[0]!]){
   const fact={...item.fact,businessCompleted:settled,evidence:`${item.fact.evidence};${continuationEvidence}`};
   delete fact.completedAt;delete fact.completedDeadline;delete fact.waitingFor;
   if(completedAt){fact.completedAt=completedAt;fact.completedDeadline=item.deadline;}
   if(!settled)fact.waitingFor={reason:'本道替换样尚未完成原接续',source:fact.evidence};
   effective.set(item.taskId,{...item,eligible:true,continuationEvidence,fact});
  }
 }
 return instances.filter(instance=>!instance.independentRework).map(instance=>effective.get(instance.taskId)??instance);
}
/** Legacy kind summaries can aggregate real windows, but cannot choose one as
 * the R/D of every task. Exact task observations remain separately addressable. */
export function craftInstanceAggregates(instances:readonly DevelopmentCraftInstance[],round:number):Record<string,SlaNodeFact>{
 const result:Record<string,SlaNodeFact>={};
 const current=instances.filter(instance=>instance.round===round&&instance.eligible);
 for(const kind of new Set(current.map(instance=>instance.definitionId))){
  const own=current.filter(instance=>instance.definitionId===kind);
  const evidence=`craft-kind:${kind}:source:${own[0]!.sourceId}:round:${round}`;
  const continuation=(i:DevelopmentCraftInstance)=>i.continuationEvidence?`;${i.continuationEvidence}`:'';
  if(own.length===1){result[kind]={...structuredClone(own[0]!.fact),evidence:evidence+continuation(own[0]!)};continue;}
  const complete=own.every(instance=>instance.fact.businessCompleted===true),known=complete&&own.every(instance=>instance.fact.completedAt);
  result[kind]={evidence,businessCompleted:complete,batchCoverageComplete:true,
   batchWindows:own.map(instance=>({startedAt:instance.fact.startedAt??null,deadline:instance.deadline.at,warningAt:instance.warningAt,completedAt:instance.fact.completedAt??null,complete:instance.fact.businessCompleted===true,evidence:`task:${instance.taskId}:step:${instance.stepRef}${continuation(instance)}`,...(instance.fact.standardCalendar?{calendarRef:instance.fact.standardCalendar}:{})})),
   ...(known?{completedAt:new Date(Math.max(...own.map(instance=>Date.parse(instance.fact.completedAt!)))).toISOString()}:{}),
  };
 }
 return result;
}
