import {useEffect,useRef,useState} from "react";
import {Button,Surface} from "@dx-rework/ui";
import {createWebUrls} from "../url-contract.js";
import {firstDevelopmentExecutionRequest} from "./first-development-execution-client.js";
import {createClientRequestId} from "./client-request-id.js";
import {uploadAttachmentWithRecovery} from "./attachment-upload-recovery.js";
type FirstClerkTask={taskId:string;sourceId:string;taskKind:string};

type State={taskId:string;sourceId:string;kind:"development_positioning"|"development_craft_dispatch";designStyleNo:string;
 state:string;artifact:{id:string;version:number}|null;images:string[];positionedImages:string[];
 staged:Array<{id:string;name:string}>;steps:Array<{id:string;label:string}>;label:string|null;workerName:string|null;canExecute:boolean};
export function NativeInitialCraftPage({task}:{task:FirstClerkTask}){
 const [view,setView]=useState<State|null>(null),[memo,setMemo]=useState(""),[mode,setMode]=useState(""),[images,setImages]=useState<string[]>([]);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[receipt,setReceipt]=useState(false);
 const [files,setFiles]=useState<File[]>([]),[uploading,setUploading]=useState(false),[stepByFile,setStepByFile]=useState<Record<string,string>>({});
 const uploadLock=useRef(false);
 const operation=useRef<{text:string;key:string}|null>(null),inflight=useRef(false);
 const origin="digital-production/sources/"+task.sourceId+"/execution";
 const urls=createWebUrls(import.meta.env.BASE_URL);
 useEffect(()=>{
  const abort=new AbortController();
  void firstDevelopmentExecutionRequest<State>(origin+"/craft-handoff/"+task.taskId,"GET",undefined,undefined,abort.signal)
   .then(data=>{if(!abort.signal.aborted)setView(data);}).catch((value:unknown)=>{if(!abort.signal.aborted)setError(value instanceof Error?value.message:"无法读取原工作项");});
  return ()=>abort.abort();
 },[origin,task.taskId]);
 const toggle=(id:string,checked:boolean)=>setImages(before=>checked?[...new Set([...before,id])]:before.filter(value=>value!==id));
 const stepFor=(id:string)=>view?.steps.length===1?view.steps[0]!.id:stepByFile[id];
 const uploadedPositioning=(view?.staged??[]).filter(file=>images.includes(file.id)).map(file=>({attachmentId:file.id,stepId:stepFor(file.id)}));
 const missingStep=uploadedPositioning.some(file=>!file.stepId);
 const saveFiles=async()=>{
  if(!view?.canExecute||view.kind!=="development_positioning"||!files.length||uploadLock.current||inflight.current)return;
  uploadLock.current=true;setUploading(true);setError("");
  const saved:Array<{id:string;name:string}>=[];
  try{
   for(const file of files){
    const proof=await uploadAttachmentWithRecovery(file,origin+"/"+task.taskId+"/位置",{
     createIntent:input=>firstDevelopmentExecutionRequest(origin+"/upload-intents","POST",{...input,taskId:task.taskId,purpose:"定位图"}),
     finalize:attachmentId=>firstDevelopmentExecutionRequest(origin+"/attachments/"+attachmentId+"/finalize","POST")
    });
    saved.push({id:proof.attachmentId,name:file.name});
   }
   setFiles([]);
  }catch(error){setError(error instanceof Error?error.message:"补充定位图尚未保存");}
  finally{
   if(saved.length){
    setView(old=>old&&{...old,staged:[...new Map([...old.staged,...saved].map(file=>[file.id,file])).values()]});
    setImages(old=>[...new Set([...old,...saved.map(file=>file.id)])]);
   }
   uploadLock.current=false;setUploading(false);
  }
 };
 const submit=async()=>{
  if(!view?.canExecute||!view.artifact||inflight.current||uploadLock.current||missingStep)return;
  const positioning=view.kind==="development_positioning";
  const value={taskId:task.taskId,note:memo,...(positioning?{artifactSetId:view.artifact.id,artifactVersion:view.artifact.version,attachmentIds:images,...(uploadedPositioning.length?{uploadedPositioning}:{})}:{craftExecution:mode})};
  const text=JSON.stringify(value),key=operation.current?.text===text?operation.current.key:createClientRequestId();
  operation.current={text,key};inflight.current=true;setBusy(true);setError("");
  try{
   const saved=await firstDevelopmentExecutionRequest<{taskId:string}>(origin+(positioning?"/craft-position/complete":"/craft-dispatch/complete"),"POST",value,key);
   if(saved.taskId!==task.taskId)throw new Error("原工作项回执不匹配");
   setReceipt(true);setView(before=>before&&{...before,state:"completed",canExecute:false});
  }catch(e){setError(e instanceof Error?e.message:"原提交尚待核对");}
  finally{inflight.current=false;setBusy(false);}
 };
 const positioning=task.taskKind==="development_positioning",title=positioning?"确认定位图":"发工艺";
 return <Surface className="admin-card"><h1>{title}</h1>
  {error&&<p role="alert">{error}</p>}{receipt&&<p role="status">{positioning?"本轮定位图已确认":"本道已发出，原经办人可接手"}</p>}
  {!view&&!error&&<p role="status">读取原工作项…</p>}
  {view&&<><p>{view.designStyleNo} · 第 1 轮{view.label&&" · "+view.label}</p>
   {view.artifact&&<p>当前纸样 V{view.artifact.version}</p>}
   {!positioning&&<p>原委派经办人：{view.workerName??"请先在核料原入口保存本道安排"}</p>}
   <form onSubmit={event=>{event.preventDefault();void submit();}}>
    {!positioning&&view.canExecute&&<label>制作方式 <select aria-label="制作方式" value={mode} onChange={event=>setMode(event.currentTarget.value)}>
     <option value="">请选择</option><option>内部</option><option>外发</option></select></label>}
    {(positioning&&view.canExecute?view.images:view.positionedImages).map((id,index)=><div key={id}>
     {positioning&&view.canExecute&&<label><input type="checkbox" checked={images.includes(id)} onChange={event=>toggle(id,event.currentTarget.checked)}/> 采用定位图 {index+1}</label>}
     <a href={urls.apiUrl(origin+"/craft-handoff/"+task.taskId+"/photos/"+id)} target="_blank" rel="noreferrer">查看定位图 {index+1}</a>
    </div>)}
    {positioning&&view.canExecute&&<>
     <label>补充定位图 <input aria-label="补充定位图" type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf"
      disabled={busy||uploading} onChange={event=>{setFiles(Array.from(event.currentTarget.files??[]));event.currentTarget.value="";}}/></label>
     <Button type="button" disabled={!files.length||busy||uploading} onClick={()=>void saveFiles()}>保存补充定位图</Button>
     {view.staged.map(file=><div key={file.id}>
      <label><input type="checkbox" checked={images.includes(file.id)} onChange={event=>toggle(file.id,event.currentTarget.checked)}/> 采用补传 {file.name}</label>
      <a href={urls.apiUrl(origin+"/craft-handoff/"+task.taskId+"/photos/"+file.id)} target="_blank" rel="noreferrer">查看原件 {file.name}</a>
      {view.steps.length>1&&<label>对应工艺 <select aria-label={file.name+" 对应工艺"} disabled={busy||uploading} value={stepFor(file.id)??""}
       onChange={event=>setStepByFile(old=>({...old,[file.id]:event.currentTarget.value}))}>
       <option value="">请选择本道</option>{view.steps.map(step=><option key={step.id} value={step.id}>{step.label}</option>)}
      </select></label>}
     </div>)}
    </>}
    {view.canExecute&&<><label>说明 <textarea maxLength={2000} value={memo} onChange={event=>setMemo(event.currentTarget.value)}/></label>
     <Button type="submit" disabled={busy||uploading||(positioning?!images.length||missingStep:!mode)}>{title}</Button></>}
   </form>
  </>}
 </Surface>;
}
