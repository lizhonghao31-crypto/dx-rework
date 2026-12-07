import type {PoolClient} from 'pg';
import type {DevelopmentCraftCurrent,DevelopmentCraftHandling} from '@dx-rework/contracts/digital-development-execution';
import type {DigitalTask} from '@dx-rework/contracts/digital-production-tasks';
import {boardRevisionAvailable} from './development-board-revision-route.js';

const workKinds=['development_printing','development_embroidery','development_print_embroidery'];
const phaseOf=(task:DigitalTask):DevelopmentCraftCurrent['phase']|undefined=>
 workKinds.includes(task.taskKind)?'work':task.taskKind==='development_craft_dispatch'?'dispatch':
 task.taskKind==='development_craft_confirmation'?'confirmation':task.taskKind==='development_craft_clerk_receipt'?'logistics':undefined;
const isOpen=(task:Pick<DigitalTask,'state'>)=>['pending','ready','blocked'].includes(task.state);

type PositionedTask={
 step_id:string;rework_id:string;document_round:number;work_id:string;
 actor_started:boolean;closed:boolean;task_id:string|null;phase:'work'|'confirmation'|'logistics'|null;state:DigitalTask['state']|null;
};

/** The execution service owns the repeatable-read transaction. Decide which
 * attempt is current before looking for a sample, never the other way around. */
export async function readDevelopmentCraftCurrent(db:PoolClient,sourceId:string,round:number,actorId:string,tasks:readonly DigitalTask[],
 samples:readonly DevelopmentCraftHandling[],continuing:ReadonlySet<string>){
 if(!await boardRevisionAvailable(db))return [];
 const byTask=new Map(tasks.filter(task=>task.sourceId===sourceId).map(task=>[task.taskId,task]));
 const byStep=new Map<string,DigitalTask[]>();
 for(const task of byTask.values()){
  const step=task.stepRef;
  if(step&&phaseOf(task)&&task.state!=='cancelled'&&(task.routeVersion===round||continuing.has(task.taskId)))
   byStep.set(step,[...byStep.get(step)??[],task]);
 }
 const authorizedSamples=new Map(samples.filter(sample=>byStep.has(sample.stepId)).map(sample=>[sample.stepId,sample]));
 // Locate every live attempt even if its new task isn't visible to this actor.
 // In that case show a neutral row, without returning a hidden task or rework ID.
 const {rows}=await db.query<PositionedTask>(`SELECT r.step_id,r.rework_id,r.document_round,r.task_id AS work_id,
    r.created_by=$3 AS actor_started,r.closed_at IS NOT NULL AS closed,position.task_id,position.phase,position.state
  FROM digital_development_craft_reworks r
  JOIN digital_timeline_craft_steps step ON step.step_id=r.step_id AND step.source_id=r.source_id
  LEFT JOIN LATERAL (
   SELECT t.task_id,p.phase,t.state FROM digital_timeline_task_positions p
   JOIN digital_production_tasks t ON t.task_id=p.task_id AND t.route_instance_id=p.route_ref AND t.route_version=p.route_version
   JOIN digital_production_task_access access ON access.task_id=t.task_id AND access.source_id=r.source_id
   WHERE r.closed_at IS NULL AND p.step_id=r.step_id AND p.adoption_id=step.adoption_id AND p.route_ref=r.rework_id AND p.route_version=r.document_round
    AND (p.phase='work' AND t.task_id=r.task_id AND access.task_kind IN ('development_printing','development_embroidery','development_print_embroidery')
     OR p.phase='confirmation' AND access.task_kind='development_craft_confirmation'
     OR p.phase='logistics' AND access.task_kind='development_craft_clerk_receipt')
  ) position ON true
  WHERE r.source_id=$1 AND r.document_round<=$2 AND (r.closed_at IS NULL OR r.task_id=ANY($4::uuid[]))`,
  [sourceId,round,actorId,[...authorizedSamples.values()].map(sample=>sample.workTaskId)]);
 const live=new Map<string,PositionedTask[]>(),settled=new Map<string,PositionedTask>();
 for(const row of rows){
  if(row.closed){settled.set(row.work_id,row);continue;}
  if(byStep.has(row.step_id))live.set(row.step_id,[...live.get(row.step_id)??[],row]);
 }
 const result:DevelopmentCraftCurrent[]=[];
 for(const [stepId,bound] of byStep){
  const candidates=live.get(stepId),prior=authorizedSamples.get(stepId);
  if(candidates){
   const attempt=candidates[0]!,unverified:DevelopmentCraftCurrent={stepId,roundNumber:round,reworkId:attempt.actor_started?attempt.rework_id:null,taskId:null,phase:'unverified',sample:null};
   const phases=candidates.filter(row=>row.state&&isOpen({state:row.state}));
   if(candidates.some(row=>row.rework_id!==attempt.rework_id)||
      !candidates.some(row=>row.phase==='work'&&row.task_id===attempt.work_id)||
      phases.length!==1){result.push(unverified);continue;}
   const active=phases[0]!,task=active.task_id?byTask.get(active.task_id):undefined;
   const keepPrice=prior?.keepPrice?.reworkId===attempt.rework_id?prior.keepPrice:undefined;
   if(!task||task.stepRef!==stepId||!active.phase||phaseOf(task)!==active.phase||task.routeVersion!==attempt.document_round){
    result.push({...unverified,...(keepPrice?{keepPrice}:{})});continue;
   }
   const matched=prior?.workTaskId===attempt.work_id&&
    (active.phase==='confirmation'&&prior.reviewTaskId===task.taskId||active.phase==='logistics'&&prior.receiptTaskId===task.taskId)
    ?prior:null;
   result.push({stepId,roundNumber:active.document_round,reworkId:active.rework_id,taskId:task.taskId,
    phase:active.phase,sample:matched,...(keepPrice?{keepPrice}:{})});
   continue;
  }
  if(prior){
   const phase=prior.state==='review'?'confirmation':prior.state==='handover'?'logistics':'settled';
   const sampleTaskId=phase==='confirmation'?prior.reviewTaskId:phase==='logistics'?prior.receiptTaskId:prior.workTaskId;
   const current=bound.find(task=>task.taskId===sampleTaskId);
   // The original sample projection grants the exact review (or receipt)
   // independently of the predecessor. A delegated reviewer must not need
   // access to the maker's work task to act on their authorized sample.
   const anchor=current??bound.find(task=>task.taskId===prior.workTaskId||
    task.taskId===prior.reviewTaskId||task.taskId===prior.receiptTaskId);
   if(anchor){
    const completed=settled.get(prior.workTaskId);
    const reworkId=completed?.step_id===stepId&&completed.document_round===anchor.routeVersion?completed.rework_id:null;
    result.push({stepId,roundNumber:anchor.routeVersion,reworkId,taskId:current?.taskId??null,phase,sample:prior});
    continue;
   }
  }
  const open=bound.filter(isOpen),task=open.length===1?open[0]:undefined;
  result.push({stepId,roundNumber:task?.routeVersion??round,reworkId:null,taskId:task?.taskId??null,
   phase:task?phaseOf(task)!:'unverified',sample:null});
 }
 return result;
}
