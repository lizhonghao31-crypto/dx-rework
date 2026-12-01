import type {PoolClient} from 'pg';
import {independentCraftCompletionBasis,independentCraftTask,type ExactIndependentCraft} from './development-independent-craft-handover.js';
import {nativeCraftWorkApproval} from './development-native-craft-handover.js';

type Work={taskId:string;taskKind:string;round:number};
export const developmentPricedCraftKind=(kind:string)=>kind==='development_printing'||kind==='development_embroidery';
export async function developmentCraftCompletionBasis(db:PoolClient,sourceId:string,task:Work,lock:boolean,known?:ExactIndependentCraft|null){
 if(!developmentPricedCraftKind(task.taskKind))return {approval:null,blockedReason:null,nativeManaged:false};
 const independent=known===undefined?await independentCraftTask(db,sourceId,task.taskId):known;
 const native=independent?null:await nativeCraftWorkApproval(db,sourceId,task.taskId,task.round,lock);
 const approval=independent?.phase==='work'?await independentCraftCompletionBasis(db,independent,lock):native?.approval??null;
 const reason=independent?.phase==='work'||native?.managed?'本道报价尚未获批或原批准已无法采用，照片可先保存，尚不能报完工':null;
 return {approval,blockedReason:approval?null:reason,nativeManaged:Boolean(native?.managed)};
}

export async function pricedCraftWorkAtStep(db:Pick<PoolClient,'query'>,sourceId:string,stepId:string,round:number,taskId?:string){
 const {rows}=await db.query<{taskId:string;taskKind:string}>(`SELECT task.task_id AS "taskId", access.task_kind AS "taskKind"
  FROM digital_production_tasks task JOIN digital_production_task_access access USING(task_id) JOIN digital_timeline_task_positions step USING(task_id)
  WHERE access.source_id=$1 AND step.step_id=$2 AND task.route_version=$3 AND step.phase='work' AND task.state='ready'
   AND access.task_kind IN ('development_printing','development_embroidery')
   AND ($4::uuid IS NULL OR task.task_id=$4) LIMIT 2`,[sourceId,stepId,round,taskId??null]);
 return rows.length===1?{...rows[0]!,round}:null;
}
