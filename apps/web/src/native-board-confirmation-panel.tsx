import {useCallback,type FormEvent} from "react";
import {Button} from "@dx-rework/ui";
import {useOriginalReadback} from "./first-development-board-work.js";
import type {FirstClerkTask} from "./first-development-execution-client.js";

type Confirmation={taskId:string;sourceId:string;roundNumber:number;documentVersion:number;confirmed:boolean;canConfirm:boolean};
export function NativeBoardConfirmationPanel({task}:{task:FirstClerkTask}){
 const command=`digital-production/sources/${task.sourceId}/execution/design-confirmation`;
 const verify=useCallback((view:Confirmation)=>view.taskId===task.taskId&&view.sourceId===task.sourceId&&view.roundNumber===task.routeVersion,
  [task.taskId,task.sourceId,task.routeVersion]);
 const controller=useOriginalReadback(command+"/"+task.taskId,command,verify);
 const view=controller.view;
 async function submitHandoff(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!view?.canConfirm||controller.busy||controller.pending)return;
  const note=String(new FormData(event.currentTarget).get("handoffNote")??"").trim();
  if(!note)return;
  await controller.submit({taskId:task.taskId,roundNumber:view.roundNumber,documentVersion:view.documentVersion,note},
    value=>value.confirmed);
 }
 return <section aria-label="本轮内部交接">
  <h2>本轮内部交接</h2>
  {controller.error&&<p role="alert">{controller.error}</p>}
  {(controller.pending||(!view&&controller.error))&&<Button type="button" disabled={controller.busy} onClick={()=>void controller.submit()}>重新核对原交接</Button>}
  {view?.confirmed&&<p>第 {view.roundNumber} 轮内部交接已完成</p>}
  {view?.canConfirm&&<form onSubmit={event=>void submitHandoff(event)}>
   <fieldset disabled={controller.busy||controller.pending}>
    <label>内部确认备注<textarea name="handoffNote" maxLength={1000} required/></label>
    <Button type="submit" variant="primary">完成本轮最终设计确认</Button>
   </fieldset>
  </form>}
 </section>;
}
