import {NativeDevelopmentWashPage} from "./native-development-wash-page.js";
import {NativeInitialCraftPage} from "./native-initial-craft-page.js";
import {NativeDevelopmentCraftTask} from "./native-development-craft-page.js";
import {NativeTailPatchTaskView} from "./native-tail-patch-panel.js";
import {NativeBoardArrangementEntry,NativeBoardBasisPanel} from "./native-board-revision.js";
import {NativeBoardConfirmationPanel} from "./native-board-confirmation-panel.js";
import {FirstDevelopmentSizeReviewEntry} from "./first-development-size-review.js";
import {FirstDevelopmentFixedCuttingEntry,FirstDevelopmentSewingEntry,FirstDevelopmentTailCheckEntry} from "./first-development-board-work.js";
import {C2CuttingReadinessPanel} from "./c2-cutting-readiness-panel.js";
import {C2BulkPaperPage} from "./c2-bulk-preparation-panel.js";
import {FirstRoundOriginalPaperNode} from "./development-technical-workspace.js";
import {useFirstDevelopmentPaper} from "./first-development-paper-client.js";
import {useEffect,useRef,useState} from "react";
import {createClientRequestId} from "./client-request-id.js";
import {Button,Surface} from "@dx-rework/ui";
import {Header,Shell} from "./components.js";
import {DevelopmentMaterialCheck} from "./development-material-check.js";
import {DevelopmentAssignmentTable} from "./development-assignment-table.js";
import {ExecutionResponseError,firstDevelopmentExecutionRequest,useDevelopmentExecution,type FirstClerkTask} from "./first-development-execution-client.js";
import {createWebUrls} from "../url-contract.js";

const urls=createWebUrls(import.meta.env.BASE_URL);
const washKinds=["development_pre_wash_check","development_washing_dispatch","development_washing"];
const initialCraftKinds=["development_positioning","development_craft_dispatch"];
const craftKinds=["development_printing","development_embroidery","development_craft_confirmation","development_craft_clerk_receipt"];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function FirstDevelopmentClerkPage({search}:{search:string}){
  const q=new URLSearchParams(search),arrange=q.get("arrangement"),task=q.get("task");
  if(arrange&&q.get("round")==="1"&&uuid.test(arrange))return <ClerkEntry sourceId={arrange}/>;
  if(task&&uuid.test(task))return <ClerkOriginalTask taskId={task}/>;
  return <Shell active="我的待办"><Surface><p role="alert">原任务或轮次不存在，请从本人待办重新进入。</p></Surface></Shell>;
}
function ClerkOriginalTask({taskId}:{taskId:string}){
  const [task,setTask]=useState<FirstClerkTask|null>(null),[error,setError]=useState("");
  useEffect(()=>{
    const abort=new AbortController();
    void firstDevelopmentExecutionRequest<FirstClerkTask>(`digital-production/tasks/${taskId}`,"GET",undefined,undefined,abort.signal)
      .then(value=>{if(!abort.signal.aborted){
        if(value.taskId!==taskId||(value.taskKind==="bulk_pattern"?!value.orderId:value.routeVersion<1)||!["bulk_pattern","development_materials","development_pattern","development_sewing","development_tail_check","development_size_review","development_confirmation","development_patch","development_patch_tail_check"].includes(value.taskKind)&&!washKinds.includes(value.taskKind)&&!initialCraftKinds.includes(value.taskKind)&&!craftKinds.includes(value.taskKind)&&!(value.taskKind==="development_cutting"&&value.fixedCuttingEnabled))setError("此工作项不是本阶段的原核料任务");
        else setTask(value);
      }},reason=>{if(!abort.signal.aborted)setError(reason instanceof Error?reason.message:"本任务无法读取");});
    return ()=>abort.abort();
  },[taskId]);
  if(task?.boardArrangement)return <NativeBoardArrangementEntry key={task.taskId} task={task}/>;
  if(task&&washKinds.includes(task.taskKind))return <NativeDevelopmentWashPage key={task.taskId} task={task}/>;
  if(task&&initialCraftKinds.includes(task.taskKind))return <NativeInitialCraftPage key={task.taskId} task={task}/>;
  if(task&&craftKinds.includes(task.taskKind))return <NativeDevelopmentCraftTask key={task.taskId} task={task}/>;
  if(task?.taskKind==="bulk_pattern"&&task.orderId)return <C2BulkPaperPage orderId={task.orderId} taskId={task.taskId}/>;
  if(task?.taskKind==="development_cutting"&&task.fixedCuttingEnabled)return <FirstDevelopmentFixedCuttingEntry key={task.taskId} task={task}/>;
  if(task?.taskKind==="development_sewing")return <FirstDevelopmentSewingEntry key={task.taskId} task={task}/>;
  if(task?.taskKind==="development_tail_check")return <FirstDevelopmentTailCheckEntry key={task.taskId} task={task}/>;
  if(task?.taskKind==="development_patch"||task?.taskKind==="development_patch_tail_check")return <NativeTailPatchTaskView key={task.taskId} task={task}/>;
  if(task?.taskKind==="development_size_review")return <FirstDevelopmentSizeReviewEntry key={task.taskId} task={task}/>;
  if(task?.taskKind==="development_confirmation"){
    const urls=createWebUrls(import.meta.env.BASE_URL);
    const path=urls.pageUrl("ui/digital-production")+"?"+new URLSearchParams({workspace:"designer",section:"create",source:task.sourceId}).toString();
    return <Shell active="我的待办"><Header title="最终设计确认" badge="开发"/><Surface>
      <p>内部最终设计确认与客户批复分别处理。</p>
      <NativeBoardConfirmationPanel key={task.taskId} task={task}/>
      <a href={path}>打开本单客户评语</a>
    </Surface></Shell>;
  }
  if(task?.taskKind==="development_pattern")return <PaperEntry task={task}/>;
  if(task?.dispatchOnly)return <ClerkDispatchEntry key={task.taskId} task={task}/>;
  if(task)return <ClerkEntry sourceId={task.sourceId} task={task}/>;
  return <Shell active="我的待办"><Surface><p role={error?"alert":"status"}>{error||"正在读取原核料任务…"}</p></Surface></Shell>;
}
function ClerkDispatchEntry({task}:{task:FirstClerkTask}){
  const [people,setPeople]=useState<Array<{id:string;displayName:string}>>([]);
  const [selected,setSelected]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true),[saved,setSaved]=useState(false),[uncertain,setUncertain]=useState(false);
  const op=useRef<{assigneeId:string;key:string}|null>(null),writing=useRef(false);
  const path=`digital-production/tasks/${task.taskId}/reassign`;
  useEffect(()=>{
    const abort=new AbortController();
    void firstDevelopmentExecutionRequest<typeof people>(path+"-candidates","GET",undefined,undefined,abort.signal)
      .then(value=>{if(!abort.signal.aborted)setPeople(value);},
        reason=>{if(!abort.signal.aborted)setError(reason instanceof Error?reason.message:"未能读取可分派文员");})
      .finally(()=>{if(!abort.signal.aborted)setLoading(false);});
    return ()=>abort.abort();
  },[path]);
  async function assign(){
    if(writing.current||!selected||saved)return;
    writing.current=true;setBusy(true);setError("");
    if(op.current?.assigneeId!==selected)op.current={assigneeId:selected,key:createClientRequestId()};
    const operation=op.current;
    try{
      const receipt=await firstDevelopmentExecutionRequest<{taskId:string;assigneeId:string}>(path,"POST",
        {assigneeId:operation.assigneeId},operation.key);
      if(receipt.taskId!==task.taskId||receipt.assigneeId!==operation.assigneeId)
        throw new ExecutionResponseError("回执与原核料任务不符，请重试原操作",true);
      setSaved(true);setUncertain(false);
    }catch(reason){
      const unclear=!(reason instanceof ExecutionResponseError)||reason.unclear;
      setUncertain(unclear);if(!unclear)op.current=null;
      setError(reason instanceof Error?reason.message:"分派结果未确认，请重试原操作");
    }finally{writing.current=false;setBusy(false);}
  }
  return <Shell active="我的待办"><Header title="分派原核料任务" badge={task.identity?.designStyleNo??"开发"}/>
    <Surface><a href={urls.pageUrl("ui/my-tasks")}>返回我的待办</a>
      <p>仅分派本单第 1 轮原核料任务。经办文员在自己的待办办理。</p>
      {error&&<p role="alert">{error}</p>}
      {saved?<p role="status">原核料任务已分派。</p>:loading?<p role="status">正在读取可分派文员…</p>:people.length?
        <form onSubmit={event=>{event.preventDefault();void assign();}}>
          <label>当前岗位负责人<select value={selected} disabled={busy||uncertain} onChange={event=>setSelected(event.target.value)}>
            <option value="">请选择</option>
            {people.map(person=><option key={person.id} value={person.id}>{person.displayName}</option>)}
          </select></label>
          <Button type="submit" disabled={busy||!selected}>{uncertain?"重试原分派":"分派原核料"}</Button>
        </form>:!error&&<p role="status">当前没有已具备资格的开发文员，原核料任务仍保留。</p>}
    </Surface></Shell>;
}
function originalFileUrl(sourceId: string, attachmentId: string, technical = false, taskId?:string) {
  return urls.apiUrl(`digital-production/sources/${sourceId}/execution${technical ? "/technical" : ""}/attachments/${attachmentId}/download`)+(taskId?"?"+new URLSearchParams({taskId}):"");
}

function OriginalFiles({ sourceId, files, technical, taskId, label = "本轮原资料" }: {
  sourceId: string;
  files: ReadonlyArray<{ attachmentId: string; kind: string }>;
  technical?: boolean;
  taskId?:string;
  label?: string;
}) {
  if (!files.length) return null;
  return <ul aria-label={label}>{files.map((file, index) => <li key={file.attachmentId}>
    <a href={originalFileUrl(sourceId, file.attachmentId, technical,taskId)}>下载原{file.kind} {index + 1}</a>
  </li>)}</ul>;
}

function ClerkEntry({sourceId,task}:{sourceId:string;task?:FirstClerkTask}){
  const controller=useDevelopmentExecution({sourceId}),{state,error,busy}=controller;
  return <Shell active="我的待办"><Header title={task?"核料办理":"安排本轮师傅"} badge={state?.sheet.designStyleNo??"开发"} />
    <Surface><a href={urls.pageUrl("ui/my-tasks")}>返回我的待办</a>
      {error&&<p role="alert">{error}</p>}
      {controller.uncertainWrite&&<Button type="button" disabled={busy} onClick={()=>void controller.recheck()}>重新核对原提交</Button>}
      {state?.sheet.document&&<OriginalFiles sourceId={sourceId} files={state.sheet.document.files}/>}
      {task?<DevelopmentMaterialCheck controller={controller} task={task}/>
        :state?<DevelopmentAssignmentTable controller={controller} editing/>:<p role="status">正在读取本轮安排…</p>}
    </Surface>
  </Shell>;
}


function PaperEntry({task}:{task:FirstClerkTask}){
  const controller=useFirstDevelopmentPaper(task.sourceId,task.taskId,task.routeVersion),{state,error,busy}=controller;
  return <Shell active="我的待办"><Header title={task.routeVersion>1?"复版纸样":"开发纸样"} badge={state?.sheet.designStyleNo??"开发"}/>
   <Surface><a href={urls.pageUrl("ui/my-tasks")}>返回我的待办</a>
    {error&&<p role="alert">{error}</p>}
    {controller.uncertainWrite&&<Button type="button" disabled={busy} onClick={()=>void controller.recheck()}>重新核对原提交</Button>}
    {state?<><p>第 {state.sheet.roundNumber} 轮 · 原资料 V{state.sheet.version}</p>
      {task.routeVersion>1?<NativeBoardBasisPanel task={task}/>:<OriginalFiles sourceId={task.sourceId} files={state.sheet.document.files} technical/>}
      <OriginalFiles sourceId={task.sourceId} technical {...(task.routeVersion>1?{taskId:task.taskId}:{})} label="本轮已保存的纸样原件"
        files={[...new Set(state.technical.artifacts.flatMap(item => item.body.pltAttachmentIds))].map(attachmentId => ({ attachmentId, kind: "PLT" }))}/>
      <FirstRoundOriginalPaperNode controller={controller} task={state.task}/>
      {task.materialReadinessOrderId&&<C2CuttingReadinessPanel key={task.materialReadinessOrderId}
        orderId={task.materialReadinessOrderId} kind="material-decision"/>}
      {state.task.state==="completed"&&<p role="status">本轮纸样已完成并交固定裁板</p>}</>:!error&&<p role="status">正在读取原纸样任务与制作依据…</p>}
   </Surface>
  </Shell>;
}
