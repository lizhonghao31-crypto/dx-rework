import {useContext,useId} from 'react';
import {createPortal} from 'react-dom';
import {Button} from '@dx-rework/ui';
import type {useDevelopmentExecution} from './digital-development-execution-panel.js';
import {WorkbenchActionTarget} from './workbench-action.js';
import {TailImages} from './development-tail-images.js';
import {DevelopmentOccurrenceInput,developmentTimeFromForm} from './development-occurrence-input.js';

type Inspection={taskId:string;result:'通过'|'退回';note:string;attachmentIds:string[];reportAttachmentIds:string[]};
export function initialTailSubmission(form:FormData,data:Inspection){
 const actualTime=developmentTimeFromForm(form);
 return {...data,craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null,...(actualTime?{actualTime}:{})};
}

/** Both footer actions target one form. Only the clicked button supplies the result. */
export function TailForm({controller,taskId,review=false,blocked=false}:{controller:ReturnType<typeof useDevelopmentExecution>;taskId:string;review?:boolean;blocked?:boolean}){
 const target=useContext(WorkbenchActionTarget),id=useId();
 const disabled=controller.busy||controller.uncertainWrite||blocked;
 const actions=<>
  <Button form={id} disabled={disabled} name="result" value="退回" type="submit">{review?'再次退回':'退回补做'}</Button>
  <Button form={id} disabled={disabled} name="result" value="通过" type="submit" variant="primary">{review?'复查合格':'检查合格'}</Button>
 </>;
 return <form id={id} onSubmit={event=>{
  event.preventDefault();
  const result=(event.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
  if(disabled||(result!=='通过'&&result!=='退回'))return;
  const form=new FormData(event.currentTarget),note=String(form.get('note')??'');
  const data:Inspection={taskId,result,note,attachmentIds:controller.tailFiles,reportAttachmentIds:controller.tailReports};
  if(review)void controller.run('technical/patch-complete',data);
  else void controller.run('route',initialTailSubmission(form,data));
 }}>
  <fieldset disabled={disabled}>
   <legend>{review?'补做复查':'尾查'}</legend>
   <TailImages controller={controller} taskId={taskId}/>
   <label>备注（选填）<textarea aria-label="办理备注" name="note" maxLength={2000}/></label>
   {!review&&<details><summary>补登实际完成时间（选填）</summary><DevelopmentOccurrenceInput/></details>}
   {target?createPortal(actions,target):actions}
  </fieldset>
 </form>;
}
