import {useEffect,useState} from 'react';
import {Button} from '@dx-rework/ui';
import {createWebUrls} from '../url-contract.js';
import {digitalRequest} from './digital-production-api.js';

const urls=createWebUrls(import.meta.env.BASE_URL);
export type TaskBoardBrief={documentVersion:number;note:string;images:Array<{attachmentId:string;source:string;name:string;ready:boolean}>};
export function DevelopmentTaskBoardBrief({sourceId,round,taskId,documentVersion,fallback}:{
 sourceId:string;round:number;taskId:string;documentVersion?:number|undefined;fallback:React.ReactNode;
}){
 const [read,setRead]=useState<{identity:string;basis?:TaskBoardBrief|null;error?:string}>(),[retry,setRetry]=useState(0);
 const [failed,setFailed]=useState<string[]>([]);
 const base=`sources/${sourceId}/development/rounds/${round}/board-basis`,query=`?taskId=${encodeURIComponent(taskId)}`;
 const identity=`${base}${query}#${documentVersion??''}:${retry}`;
 const state:{basis?:TaskBoardBrief|null;error?:string}=read?.identity===identity?read:{};
 useEffect(()=>{
  if(round<=1||documentVersion===undefined)return;
  const abort=new AbortController();setFailed([]);
  const readBasis=()=>digitalRequest<{basis:TaskBoardBrief|null}>(base+query,'GET',undefined,undefined,{signal:abort.signal});
  void (async()=>{
   let value=await readBasis();
   // If an in-flight read saw the prior amendment, try this exact task and
   // round once more. Do not render any image until the versions agree.
   if(value.basis&&value.basis.documentVersion!==documentVersion&&!abort.signal.aborted)value=await readBasis();
   if(!abort.signal.aborted)setRead({identity,...value});
  })().catch(error=>{
   if(!abort.signal.aborted)setRead({identity,error:error instanceof Error?error.message:'本轮修改依据读取失败'});
  });
  return()=>abort.abort();
 },[base,query,round,documentVersion,identity]);
 const retryBasis=()=>setRetry(n=>n+1);
 if(round<=1||state.basis===null)return <>{fallback}</>;
 if(state.error)return <p role="alert">{state.error} <Button onClick={retryBasis}>重读本轮修改依据</Button></p>;
 if(!state.basis||documentVersion===undefined)return <p role="status">正在核对本任务本轮制作依据…</p>;
 if(state.basis.documentVersion!==documentVersion)
  return <p role="alert">当前制作资料与本轮已发布版本不符，请重读本单资料；未替换为其它版本。 <Button onClick={retryBasis}>重读本轮修改依据</Button></p>;
 return <section aria-label="本轮修改要求"><h3>本轮修改要求</h3>
  {state.basis.note&&<p>{state.basis.note}</p>}
  <div className="development-board-images">{state.basis.images.map(image=>{
   const href=urls.apiUrl(`digital-production/${base}/attachments/${image.attachmentId}${query}`);
   return <article key={image.attachmentId}><strong>{image.name}</strong><small>{image.source}</small>
    {image.ready&&!failed.includes(image.attachmentId)?
     <a href={href} target="_blank" rel="noreferrer" aria-label={`打开原图 ${image.name}`}>
      <img src={href} alt={image.name} onError={()=>setFailed(current=>[...current,image.attachmentId])}/>
     </a>:<p role="alert">{image.name} 未能读取 <Button onClick={retryBasis}>重试</Button></p>}</article>;
  })}</div>
 </section>;
}
