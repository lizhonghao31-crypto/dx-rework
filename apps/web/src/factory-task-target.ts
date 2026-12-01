import {DigitalIdSchema} from "@dx-rework/contracts/digital-production";
import {BulkWashingWindowReferenceSchema} from '@dx-rework/contracts/bulk-washing';
export const factoryActions=['overview','logistics','qc','dispatch','followup','productionQc','productionProgress','washing'] as const;
export type FactoryTaskTarget={action:typeof factoryActions[number];lineId:string|null;error:string|null;washingWindow?:string;factoryId?:string;stepRef?:string;taskId?:string};
export function factoryTaskTarget(search:string):FactoryTaskTarget{
 const params=new URLSearchParams(search),action=params.get('factoryAction')??'overview',lineId=params.get('line');
 if(params.getAll('factoryAction').length>1||params.getAll('line').length>1||!(factoryActions as readonly string[]).includes(action)||lineId!==null&&!DigitalIdSchema.safeParse(lineId).success)return {action:'overview',lineId:null,error:'办理位置或PO编号无效，请从原订单或岗位待办重新进入'};
 if(params.has('factoryStep')||params.has('factoryTask')){
  const stepRef=params.get('factoryStep'),taskId=params.get('factoryTask');
  if(!(action==='logistics'||action==='qc')||params.getAll('factoryStep').length!==1||params.getAll('factoryTask').length!==1||
   !DigitalIdSchema.safeParse(stepRef).success||!DigitalIdSchema.safeParse(taskId).success)
   return {action:'overview',lineId:null,error:'原工艺步骤或任务定位无效，请从对应待办重新进入'};
  return {action,lineId,stepRef:stepRef!,taskId:taskId!,error:null};
 }
 if(params.has('washingWindow')){
  const reference=params.get('washingWindow'),factoryId=params.get('factory');
  if(action!=='washing'||!lineId||params.getAll('washingWindow').length!==1||params.getAll('factory').length!==1||!DigitalIdSchema.safeParse(factoryId).success||!BulkWashingWindowReferenceSchema.safeParse(reference).success)return {action:'overview',lineId:null,error:'洗水窗口位置无效，请从原订单的对应窗口重新进入'};
  return {action:'washing',lineId,factoryId:factoryId!,washingWindow:reference!,error:null};
 }
 return {action:action as FactoryTaskTarget['action'],lineId,error:null};
}
export function factoryTaskAction(kind:string):FactoryTaskTarget['action']{
 return kind==='factory_production_qc'?'productionProgress':kind==='process_logistics'?'logistics':kind==='bulk_qc'?'qc':kind==='warehouse_dispatch'?'dispatch':kind==='bulk_ship_sample'?'followup':'overview';
}


// Use the same accepted identity at the originating task and at every return.
export function factoryTaskHref(path:string,task:{orderId:string|null;taskId:string;taskKind:string;stepRef?:string|null},returnTo:string|null){
 const action=factoryTaskAction(task.taskKind);
 if(!task.orderId||action==='overview'||!DigitalIdSchema.safeParse(task.orderId).success)return null;
 const params=new URLSearchParams({factory:task.orderId,factoryAction:action});
 if(task.stepRef&&(action==='logistics'||action==='qc')){
  params.set('factoryStep',task.stepRef);
  params.set('factoryTask',task.taskId);
 }
 if(factoryTaskTarget(params.toString()).error)return null;
 if(returnTo)params.set('returnTo',returnTo);
 return path+'?'+params;
}
