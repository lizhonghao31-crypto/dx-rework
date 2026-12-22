import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {Pool,PoolClient} from 'pg';
import {craftLegacyLabel,craftStepIdentity,craftStepLabel,type CraftStepChoice} from '@dx-rework/contracts/digital-craft';
import {DevelopmentDocumentSchema,developmentCraftOptions,type ProductionCraftChange,type ProductionTrial} from '@dx-rework/contracts/digital-development';
import {DigitalProductionAccessPolicy,digitalForbidden} from './access-policy.js';
import {plannedRecipient} from './development-arrangement.js';
import {ApplicationError} from '../platform/errors.js';
import {businessNow} from '../acceptance-clock/business-time.js';
import type {TrustedActorContext} from '../tools/repositories.js';
import {DigitalProductionTaskService} from './task-service.js';
import {appendProductionChange,currentProductionBasis} from './development-production-change.js';
import {productionLines} from './production-change-scope.js';
import {instructionCutStarted} from './instruction-execution-scope.js';
import {craftRange} from './production-craft-scope.js';
import {productionImpact} from './production-change-impact.js';
import {productionTrials} from './production-trials.js';
import {validateSpecialCraftChoices} from './special-craft-library.js';
import {assembleQuotation} from './quotation-assembly.js';
function fail(message:string):never{throw new ApplicationError('DEVELOPMENT_CONFLICT',message,409);}
export async function trialEvent(db:PoolClient,actor:TrustedActorContext,id:string,task:string,kind:string,payload:unknown){
 await db.query(`INSERT INTO digital_production_task_events(event_id,task_id,resource_kind,resource_id,event_kind,actor_id,occurred_at,time_quality,payload)
  VALUES($1,$2,'source',$3,$4,$5,$6,'现场登记',$7)`,[randomUUID(),task,id,kind,actor.actorId,businessNow().toISOString(),JSON.stringify(payload)]);
}
async function nextNumber(db:PoolClient,source:string,kind:string){
 return Number((await db.query(`SELECT coalesce(max(t.occurrence),0)+1 AS next FROM digital_production_tasks t
  JOIN digital_production_task_access a USING(task_id) WHERE a.source_id=$1 AND a.task_kind=$2`,[source,kind])).rows[0].next);
}
async function transfer(db:PoolClient,tasks:DigitalProductionTaskService,actor:TrustedActorContext,source:string,t:ProductionTrial){
 const planned=await plannedRecipient(db,source,t.round,'development_sewing_transfer');
 const responsible=planned.planned?planned.id:(await db.query(`SELECT a.assignee_id FROM digital_production_task_access a
 JOIN digital_production_tasks t USING(task_id) WHERE a.source_id=$1 AND t.route_version=$2 AND a.task_kind='development_materials'
 ORDER BY t.occurrence DESC LIMIT 1`,[source,t.round])).rows[0]?.assignee_id;
 const clerk=responsible&&await new DigitalProductionAccessPolicy(db).activeRole(responsible,'development_clerk')?responsible:null;
 const kind='development_craft_clerk_receipt';
 const task=await tasks.createWithClient(db,actor,{resource:{kind:'source',id:source},kind,routeId:randomUUID(),
    routeVersion:t.round,occurrence:await nextNumber(db,source,kind),assigneeId:clerk});
 return task.taskId;
}
export async function changeProductionCraft(db:PoolClient,pool:Pool,actor:TrustedActorContext,id:string,input:ProductionCraftChange){
 const {document,orderId}=await currentProductionBasis(db,id,input);
 const version=input.expectedDocumentVersion,round=input.roundNumber;
 if(!isDeepStrictEqual(input.lines,await productionLines(db,orderId))||input.preview!==(await productionImpact(db,id,orderId)).preview)
  fail('实际投料、收发或生产依据有变化，请核对后重新办理');
 const trials=await productionTrials(db,id),tasks=new DigitalProductionTaskService(pool);
 const steps:CraftStepChoice[]=document.craftSteps??developmentCraftOptions(document).map((opt,i)=>({craftKind:opt.key==='printing'?'printing':'embroidery',sequence:i+1}));
 const used=(key:string)=>trials.find(t=>t.adopted&&!t.stopped&&craftStepIdentity(t.step)===key);
 if(input.action==='发起试做'){
  const {workerId,execution,instructions,step,replace}=input;
  if(!await new DigitalProductionAccessPolicy(db).lockActiveRole(workerId,'pattern_room_worker'))fail('请选择在岗工艺师傅');
  if(document.quotationMode!=='automatic_v1')fail('原手工报价单请沿原入口办理');
  if(replace&&!steps.some(s=>craftStepIdentity(s)===replace))fail('被换工艺已变化');
  if(steps.some(s=>craftStepIdentity(s)===craftStepIdentity(step)&&craftStepIdentity(s)!==replace))fail('已有这项工艺，请选替换');
  await validateSpecialCraftChoices(db,[step],[],'development');
  const kind=step.craftKind==='embroidery'?'development_embroidery':'development_printing';
  const work=await tasks.createWithClient(db,actor,{resource:{kind:'source',id},kind,parallelSample:step,assigneeId:workerId,routeId:randomUUID(),
   routeVersion:round,occurrence:await nextNumber(db,id,kind)});
  await trialEvent(db,actor,id,work.taskId,'工艺试做',{workerId,execution,instructions,step,round,sourceVersion:version,
   ...(replace?{replace,replacesTask:used(replace)?.taskId}:{})});
  return {sourceId:id,taskId:work.taskId,version};
 }
 const trial='taskId' in input?trials.find(t=>t.taskId===input.taskId&&!t.adopted&&!t.stopped&&t.round===round):undefined;
 if(input.action==='停止试做'){
  if(!trial)fail('该试做已经处理或已换轮');
  if(!trial.returned&&trial.execution==='内部')await tasks.retireTrial(db,actor,id,trial.taskId);
  await trialEvent(db,actor,id,trial.taskId,'试做停止',{});
  if(!trial.returned&&trial.execution==='外发')await tasks.retainTrialReturn(db,actor,trial.taskId);
  return {sourceId:id,version};
 }
 const previous=input.action==='取消工艺'?input.stepKey:trial?.replace;
 const index=previous?steps.findIndex(step=>craftStepIdentity(step)===previous):-1;
 if(previous&&index<0)fail('原工艺已变更，请重新核对');
 const prior=previous?used(previous):undefined;
 if(trial?.replace&&prior?.taskId!==trial.replacesTask)fail('被替换的原试样已变化');
 const range=await craftRange(db,id,orderId,steps[index],input.lineIds,input.action==='取消工艺');
 const partial=Boolean(range&&input.action==='取消工艺');
 const before=index<0?'':craftStepLabel(steps[index]!);
 const oldKey=index<0?null:developmentCraftOptions({craft:document.craft,craftSteps:steps})[index]!.key;
 if(oldKey&&!partial)document.craftRequirements=document.craftRequirements?.filter(r=>r.stepKey!==oldKey)??[];
 if(input.action==='采纳'){
  if(!trial?.returned?.length)fail('请先核对师傅交回的实际回样');
  if(steps.some((step,i)=>i!==index&&craftStepIdentity(step)===craftStepIdentity(trial.step)))fail('已有同一工艺，请核对后再替换');
  // A new instruction can adopt another route only before cutting. Never
  // remove the original step if the new one cannot acquire logistics and QC.
  const original=steps[index];
  const changesRoute=!original||craftStepIdentity(original)!==craftStepIdentity(trial.step)||
   !isDeepStrictEqual(original.specialCraft,trial.step.specialCraft);
  if(orderId&&changesRoute&&await instructionCutStarted(db,orderId))
   fail('本单已实裁，不能新增或替换大货工艺路线。回样已保留，原工艺和报价未变');
  await validateSpecialCraftChoices(db,[trial.step],[],'development');
  if(index<0)steps.push(trial.step);else steps[index]=trial.step;
  const key=developmentCraftOptions({craft:document.craft,craftSteps:[trial.step]})[0]!.key;
  document.craftRequirements=[...(document.craftRequirements??[]),{stepKey:key,part:'',specification:'',instructions:trial.instructions,attachmentIds:[]}];
 }else if(!partial)steps.splice(index,1);
 document.craftSteps=steps.map((step,i)=>({...step,sequence:i+1}));
 document.craft=craftLegacyLabel(steps);
 if(!steps.length)delete document.craftSteps;
 const checked=DevelopmentDocumentSchema.safeParse(document);
 if(!checked.success)fail(checked.error.issues[0]!.message);
 const after=trial?craftStepLabel(trial.step):partial?before:'';
 const delta={field:'productionCraft',before,after,removedKey:previous,
  stepKey:trial?craftStepIdentity(trial.step):previous,range};
 const change=await appendProductionChange(db,actor,id,input,document,input.action+(after||before),[delta]);
 if(prior&&!partial)await trialEvent(db,actor,id,prior.taskId,'试做停止',{version:change.version});
 if(trial){
  const receipt=await transfer(db,tasks,actor,id,trial);
  await trialEvent(db,actor,id,trial.taskId,'试做采纳',{receipt,version:change.version});
 }
 await assembleQuotation(db,id,actor.actorId);
 return change;
}
export async function completeTrial(db:PoolClient,pool:Pool,actor:TrustedActorContext,id:string,t:ProductionTrial,taskId:string,photos:string[],key:string){
 const receipt=t.receipt===taskId;
 if(receipt){
  if(!actor.actorRoles.includes('development_clerk')||!await new DigitalProductionAccessPolicy(db).lockActiveRole(actor.actorId,'development_clerk'))digitalForbidden();
  if(t.received||photos.length)fail('只能接收该笔未收的工艺回样');
 }else if(!actor.actorRoles.includes('pattern_room_worker')||!await new DigitalProductionAccessPolicy(db).lockActiveRole(actor.actorId,'pattern_room_worker')||
   !photos.length||t.returned||t.workerId!==actor.actorId||t.stopped&&t.execution!=='外发')fail('请由实际试做师傅提交本次回样照片');
 const tasks=new DigitalProductionTaskService(pool),note=receipt?'已实际收到试做布片':t.stopped?'收回已停止的外发试样':'工艺试做回样';
 await tasks.setConditionWithClient(db,actor,taskId,'business_recorded',true,undefined,note);
 await tasks.completeWithClient(db,actor,taskId,{note},'trial:'+key);
 await trialEvent(db,actor,id,t.taskId,receipt?'试样接收':'试做回样',receipt?{receipt:taskId}:{attachmentIds:photos});
}
