import {sha256Hex} from "./attachment-upload.js";
import {useCallback,useEffect,useRef,useState,type FormEvent} from "react";
import {Button,Surface} from "@dx-rework/ui";
import type {TechnicalSizeTable} from "@dx-rework/contracts/first-development-paper";
import {createWebUrls} from "../url-contract.js";
import {Header,Shell} from "./components.js";
import {createClientRequestId} from "./client-request-id.js";
import {firstDevelopmentExecutionRequest,ExecutionResponseError,type FirstClerkTask} from "./first-development-execution-client.js";
import {registerInternalNavigationGuard} from "./internal-navigation.js";

const urls=createWebUrls(import.meta.env.BASE_URL);
type Operation={body:unknown;key:string;committed:boolean;confirm:((value:unknown)=>boolean)|null};
const message=(reason:unknown)=>reason instanceof Error?reason.message:"办理结果暂未核对";
function useOriginalReadback<T>(readPath:string,writePath:string,validate:(value:T)=>boolean){
  const [view,setView]=useState<T|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[pending,setPending]=useState(false);
  const waiting=useRef<Operation|null>(null),running=useRef(false);
  const load=useCallback(async(signal?:AbortSignal)=>{
    const next=await firstDevelopmentExecutionRequest<T>(readPath,"GET",undefined,undefined,signal);
    if(!validate(next))throw Error("回读结果不是本单原办理记录");
    if(!signal?.aborted)setView(next);
    return next;
  },[readPath,validate]);
  useEffect(()=>{
    const abort=new AbortController();
    void load(abort.signal).catch(reason=>{if(!abort.signal.aborted)setError(message(reason));});
    return ()=>abort.abort();
  },[load]);
  useEffect(()=>{
    const dispose=registerInternalNavigationGuard(async()=>!waiting.current&&!running.current);
    const before=(event:BeforeUnloadEvent)=>{if(waiting.current||running.current){event.preventDefault();event.returnValue="";}};
    window.addEventListener("beforeunload",before);
    return ()=>{dispose();window.removeEventListener("beforeunload",before);};
  },[]);
  async function submit(body?:unknown,verify?:(value:T)=>boolean){
    if(running.current||(body!==undefined&&waiting.current))return false;
    const op=waiting.current??(body===undefined?null:{body,key:createClientRequestId(),committed:false,
      confirm:verify?(value:unknown)=>verify(value as T):null});
    if(!op){try{await load();setError("");}catch(reason){setError(message(reason));}return false;}
    waiting.current=op;running.current=true;setBusy(true);setError("");
    try{
      if(!op.committed){
        await firstDevelopmentExecutionRequest(writePath,"POST",op.body,op.key);
        op.committed=true;
      }
      const next=await load();
      if(op.confirm&&!op.confirm(next))throw Error("原提交已成功，暂未读到同一笔记录");
      waiting.current=null;setPending(false);return true;
    }catch(reason){
      if(!op.committed&&reason instanceof ExecutionResponseError&&!reason.unclear)waiting.current=null;
      setPending(Boolean(waiting.current));
      setError(op.committed?"办理已提交，请重新核对原记录。不会重办。":message(reason));
      return false;
    }finally{running.current=false;setBusy(false);}
  }
  return {view,error,busy,pending,submit};
}
export function FirstDevelopmentFixedCuttingEntry({task}:{task:FirstClerkTask}){
  const validate=useCallback((view:FirstClerkTask)=>view.taskId===task.taskId&&view.sourceId===task.sourceId&&
    view.routeVersion===1&&view.taskKind==="development_cutting"&&view.fixedCuttingEnabled===true,[task.taskId,task.sourceId]);
  const ctl=useOriginalReadback(`digital-production/tasks/${task.taskId}`,
    `digital-production/sources/${task.sourceId}/execution/complete`,validate);
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(ctl.view?.state!=="ready")return;
    const note=String(new FormData(event.currentTarget).get("note")??"").trim();
    void ctl.submit({taskId:task.taskId,note,attachmentIds:[]},view=>view.state==="completed");
  }
  return <Shell active="我的待办"><Header title="固定裁板" badge="开发"/>
    <Surface><a href={urls.pageUrl("ui/my-tasks")}>返回我的待办</a>
      {ctl.error&&<p role="alert">{ctl.error}</p>}
      {(ctl.pending||(!ctl.view&&ctl.error))&&<Button type="button" disabled={ctl.busy} onClick={()=>void ctl.submit()}>重新核对原记录</Button>}
      {ctl.view?.state==="completed"&&<p role="status">已完成固定裁板，车板待安排。</p>}
      {ctl.view?.state==="ready"&&<form onSubmit={submit}><fieldset disabled={ctl.busy||ctl.pending}>
        <label>裁板说明<input name="note" maxLength={1000}/></label>
        <Button type="submit">确认裁板完成</Button>
      </fieldset></form>}
    </Surface>
  </Shell>;
}
type SewingView={sourceId:string;taskId:string;state:string;designStyleNo:string;canComplete:boolean;
  evidence:{note:string;attachmentIds:string[]}|null};
export function FirstDevelopmentSewingEntry({task}:{task:FirstClerkTask}){
  const base=`digital-production/sources/${task.sourceId}/execution`;
  const read=`${base}/sewing/${task.taskId}`;
  const validate=useCallback((value:SewingView)=>value.sourceId===task.sourceId&&value.taskId===task.taskId,[task.sourceId,task.taskId]);
  const ctl=useOriginalReadback(read,`${base}/route`,validate);
  const [photos,setPhotos]=useState<Array<{id:string;name:string}>>([]),[uploadBusy,setUploadBusy]=useState(false),[uploadError,setUploadError]=useState("");
  const uploading=useRef(false);
  async function upload(files:File[]){
    if(uploading.current||ctl.pending||!ctl.view?.canComplete||photos.length+files.length>20)return;
    uploading.current=true;setUploadBusy(true);setUploadError("");
    try{
      for(const file of files){
        const id=await uploadNativeDevelopmentPhoto(base,task.taskId,"车板成果",file);
        setPhotos(state=>[...state,{id,name:file.name}]);
      }
    }catch(reason){setUploadError(message(reason));}
    finally{uploading.current=false;setUploadBusy(false);}
  }
  async function complete(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!ctl.view?.canComplete||!photos.length||uploading.current)return;
    const note=String(new FormData(event.currentTarget).get("note")??"").trim();
    const ids=photos.map(p=>p.id);
    await ctl.submit({taskId:task.taskId,note,result:"通过",attachmentIds:ids,craftExecution:null,nextAssigneeId:null,sentDate:null,trackingNo:null},
      next=>next.state==="completed"&&Boolean(next.evidence&&ids.every(id=>next.evidence!.attachmentIds.includes(id))));
  }
  return <Shell active="我的待办"><Header title="开发车板" badge={ctl.view?.designStyleNo??"开发"}/>
    <Surface><a href={urls.pageUrl("ui/my-tasks")}>返回我的待办</a>
      {(ctl.error||uploadError)&&<p role="alert">{ctl.error||uploadError}</p>}
      {(ctl.pending||(!ctl.view&&ctl.error))&&<Button type="button" disabled={ctl.busy} onClick={()=>void ctl.submit()}>重新核对原记录</Button>}
      {ctl.view?.canComplete&&<form onSubmit={e=>void complete(e)}><fieldset disabled={ctl.busy||ctl.pending||uploadBusy}>
        <label>选择车板成果照片<input type="file" accept="image/jpeg,image/png,image/webp" multiple
          onChange={event=>void upload(Array.from(event.currentTarget.files??[]))}/></label>
        <ul aria-label="已核对车板照片">{photos.map(p=><li key={p.id}>{p.name} · 已就绪 <Button type="button"
          onClick={()=>setPhotos(state=>state.filter(item=>item.id!==p.id))}>移除</Button></li>)}</ul>
        <label>车板说明<input name="note" maxLength={1000}/></label>
        <Button type="submit" disabled={!photos.length}>确认车板完成</Button>
      </fieldset></form>}
      {ctl.view?.state==="completed"&&<><p role="status">已完成车板，尾查待安排。</p><ul>
        {ctl.view.evidence?.attachmentIds.map((id,index)=><li key={id}><a href={urls.apiUrl(`${read}/attachments/${id}`)}>下载车板成果 {index+1}</a></li>)}
      </ul></>}
    </Surface>
  </Shell>;
}

async function uploadNativeDevelopmentPhoto(base:string,taskId:string,purpose:"车板成果",file:File){
  if(!["image/jpeg","image/png","image/webp"].includes(file.type)||!file.size)throw Error("请选择 JPG、PNG 或 WebP 成果照片");
  const grant=await firstDevelopmentExecutionRequest<{attachmentId:string;uploadMethod:string;uploadUrl:string;uploadFields:Record<string,string>}>(
    `${base}/upload-intents`,"POST",{filename:file.name,mimeType:file.type,sizeBytes:file.size,sha256:await sha256Hex(file),taskId,purpose});
  if(grant.uploadMethod!=="POST")throw Error("没有取得原照片上传授权");
  const form=new FormData();
  for(const [key,value] of Object.entries(grant.uploadFields))form.append(key,value);
  form.append("file",file);
  if(!(await fetch(grant.uploadUrl,{method:"POST",body:form,credentials:"omit"})).ok)throw Error("照片上传未完成");
  await firstDevelopmentExecutionRequest(`${base}/attachments/${grant.attachmentId}/finalize`,"POST");
  return grant.attachmentId;
}
type TailView={sourceId:string;taskId:string;state:string;designStyleNo:string;
  measurementBasis:{artifact:{id:string;version:number};table:TechnicalSizeTable}};
export function FirstDevelopmentTailCheckEntry({task}:{task:FirstClerkTask}){
  const [view,setView]=useState<TailView|null>(null),[error,setError]=useState("");
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    const abort=new AbortController();
    setError("");
    void firstDevelopmentExecutionRequest<TailView>(
      `digital-production/sources/${task.sourceId}/execution/tail-check/${task.taskId}`,
      "GET",undefined,undefined,abort.signal
    ).then(next=>{
      if(next.taskId!==task.taskId||next.sourceId!==task.sourceId)throw Error("回读不是本单原尾查任务");
      if(!abort.signal.aborted)setView(next);
    }).catch(reason=>{if(!abort.signal.aborted)setError(message(reason));});
    return ()=>abort.abort();
  },[task.taskId,task.sourceId,retry]);
  return <Shell active="我的待办"><Header title="板房尾查" badge={view?.designStyleNo??"开发"}/>
    <Surface><a href={urls.pageUrl("ui/my-tasks")}>返回我的待办</a>
      {error?<><p role="alert">{error}</p><Button type="button" onClick={()=>setRetry(v=>v+1)}>重新核对原记录</Button></>:
        view?<><p role="status">尾查依据已就绪，当前仅可核对原资料。</p>
          <p>原纸样成果第 {view.measurementBasis.artifact.version} 版</p>
          <ul>{view.measurementBasis.table.measurements.map((row,index)=><li key={index}>{row.name}</li>)}</ul></>:
          <p role="status">正在核对原尾查资料…</p>}
    </Surface>
  </Shell>;
}
