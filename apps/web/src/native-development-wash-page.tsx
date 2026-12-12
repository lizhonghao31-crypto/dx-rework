import {useCallback} from "react";
import {Button,Surface} from "@dx-rework/ui";
import type {TechnicalSizeTable} from "@dx-rework/contracts/first-development-paper";
import {Shell,Header} from "./components.js";
import {useOriginalReadback} from "./first-development-board-work.js";
import type {FirstClerkTask} from "./first-development-execution-client.js";

const steps={
 development_pre_wash_check:{title:"洗前实测",command:"pre-wash-check",submit:"提交洗前实测"},
 development_washing_dispatch:{title:"登记实际送洗",command:"send-washing",submit:"登记实际送洗"},
 development_washing:{title:"登记外洗回收",command:"receive-washing",submit:"登记外洗回收"},
} as const;
type Kind=keyof typeof steps;
type View={taskId:string;sourceId:string;state:string;kind:Kind;style:string;canExecute:boolean;method:string;
 basis:{artifact:{id:string;version:number};table:TechnicalSizeTable}|null};
export function NativeDevelopmentWashPage({task}:{task:FirstClerkTask}){
 const step=steps[task.taskKind as Kind],path="digital-production/sources/"+task.sourceId+"/execution";
 const verify=useCallback((v:View)=>v.taskId===task.taskId&&v.sourceId===task.sourceId&&v.kind===task.taskKind,[task.taskId,task.sourceId,task.taskKind]);
 const controller=useOriginalReadback(path+"/washing/"+task.taskId,path+"/"+step.command,verify);
 const view=controller.view,basis=view?.basis;
 return <Shell active="我的待办"><Header title={step.title} badge={view?.style??"开发外洗"}/><Surface>
  {controller.error&&<p role="alert">{controller.error}</p>}
  {controller.pending&&<Button type="button" disabled={controller.busy} onClick={()=>void controller.submit()}>重新核对原记录</Button>}
  {view&&<><p>{view.style} · 第 1 轮 · {view.method||"外洗"}</p>
   {view.state==="completed"&&<p role="status">原外洗工作项已办理</p>}
   {view.canExecute&&<form onSubmit={event=>{
    event.preventDefault();
    const f=new FormData(event.currentTarget),note=String(f.get("note")??"").trim();
    const measurements=basis?.table.measurements.map((row,i)=>({name:row.name,
      values:basis.table.sizes.map((_,j)=>String(f.get(`value-${i}-${j}`)??"").trim())}));
    void controller.submit({taskId:task.taskId,note,...(basis?{artifact:basis.artifact,measurements}:{})},v=>v.state==="completed");
   }}>
    <fieldset disabled={controller.busy||controller.pending}>
     {basis&&<><p>原技术成果 V{basis.artifact.version} · {basis.table.unit}</p>
      {basis.table.measurements.map((row,i)=><fieldset key={row.pointId}><legend>{row.name}</legend>{basis.table.sizes.map((size,j)=>
       <label key={size}>{row.name} {size} 洗前实测 <input required maxLength={32} name={`value-${i}-${j}`}/></label>)}</fieldset>)}
     </>}
     <label>办理说明 <textarea name="note" maxLength={2000}/></label>
     <Button type="submit">{step.submit}</Button>
    </fieldset>
   </form>}
  </>}
 </Surface></Shell>;
}
