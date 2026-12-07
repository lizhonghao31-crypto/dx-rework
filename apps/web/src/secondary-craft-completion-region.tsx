import {Button} from '@astryxdesign/core/Button';
import {DevelopmentExecutionBody,useDevelopmentExecution} from './digital-development-execution-panel.js';
import {digitalTaskDisplayStatus} from './digital-workspace-copy.js';

const taskKinds=new Set(['development_printing','development_embroidery','development_print_embroidery']);
/** Embed only the original exact work command. The quote grant by itself is
 * not execution authority; the execution snapshot still selects its own role. */
export function SecondaryCraftCompletionRegion({sourceId,round,stepId,taskId,canShowAction,compositionReadPending=false,completionPriceBlocked=false,onRecheckPrice}:{sourceId:string;round:number;stepId:string;taskId?:string;canShowAction:boolean;compositionReadPending?:boolean;completionPriceBlocked?:boolean;onRecheckPrice?:()=>void}){
 const controller=useDevelopmentExecution({sourceId});
 if(controller.readError)return <p role="alert">读取本道完工资料失败。 <Button label="重试完工资料" onClick={()=>void controller.recheck()}/></p>;
 const snapshot=controller.state?.sheet.sourceId===sourceId?controller.state:null;
 if(!snapshot)return <p role="status">正在读取本道完工资料…</p>;
 const tasks=snapshot.tasks.filter(t=>t.sourceId===sourceId&&t.routeVersion===round&&t.stepRef===stepId&&(!taskId||t.taskId===taskId)&&taskKinds.has(t.taskKind)&&t.state!=='cancelled');
 const open=tasks.filter(task=>task.state!=='completed');
 const task=open.length===1?open[0]:tasks.length===1?tasks[0]:null;
 if(!task)return <p>当前未找到可核对的本道制作任务。</p>;
 const current=snapshot.craftCurrent?.find(item=>item.stepId===stepId);
 const sample=current?.sample?.workTaskId===task.taskId?current.sample:task.state==='completed'
  ?snapshot.craftHandling?.find(item=>item.workTaskId===task.taskId&&item.stepId===stepId):undefined;
 const currentWork=!current||current.phase==='work'&&current.taskId===task.taskId;
 return <><p>{task.label} · {digitalTaskDisplayStatus(task,!task.canExecute||!canShowAction)} · {task.assigneeName??'待安排'}</p>
  {sample&&<p>{sample.state==='review'?'待设计确认':sample.state==='handover'?'待文员接收':sample.state==='received'?'已实际接收':sample.state==='returned'?'退回重做':'已记录回样'} · {sample.recipientName??'接收人待分派'} · {new Date(sample.occurredAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</p>}
  {controller.writeError&&<p role="alert">{controller.writeError}</p>}
  {controller.uncertainWrite&&<Button label="读取本次办理状态" onClick={()=>void controller.recheck()}/>}
  {canShowAction&&task.canExecute&&task.state==='ready'&&currentWork&&<>
   {(completionPriceBlocked||snapshot.craftCompletionBlocks?.some(block=>block.taskId===task.taskId))&&onRecheckPrice&&
    <Button label="重新核对批准价" isDisabled={compositionReadPending} onClick={()=>{onRecheckPrice();void controller.recheck();}}/>}
   <DevelopmentExecutionBody sourceId={sourceId} taskId={task.taskId} taskOnly craftOnly completionPriceBlocked={completionPriceBlocked||compositionReadPending} controller={controller}/>
  </>}
 </>;
}
