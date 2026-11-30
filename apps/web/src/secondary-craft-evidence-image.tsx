import {useEffect,useRef,useState} from 'react';
import {ImageViewer} from './image-viewer.js';

export function SecondaryCraftEvidenceImage({label,preview,download}:{label:string;preview:string;download:string}){
 const trigger=useRef<HTMLButtonElement>(null),dialog=useRef<HTMLDialogElement>(null);
 const [open,setOpen]=useState(false),[thumbFailed,setThumbFailed]=useState(false);
 const [retry,setRetry]=useState(0),[previewState,setPreviewState]=useState<'loading'|'ready'|'denied'|'failed'>('loading');
 useEffect(()=>{
  if(!open||!dialog.current)return;
  const modal=dialog.current,previous=document.body.style.overflow;
  modal.showModal();document.body.style.overflow='hidden';
  return()=>{modal.close();document.body.style.overflow=previous;trigger.current?.focus({preventScroll:true});};
 },[open]);
 useEffect(()=>{
  if(!open)return;
  const abort=new AbortController();
  setPreviewState('loading');
  void fetch(preview,{credentials:'same-origin',redirect:'manual',cache:'no-store',signal:abort.signal}).then(result=>{
   if(abort.signal.aborted)return;
   setPreviewState(result.status===401||result.status===403?'denied':result.ok||result.type==='opaqueredirect'?'ready':'failed');
  }).catch(()=>{if(!abort.signal.aborted)setPreviewState('failed');});
  return()=>abort.abort();
 },[open,preview,retry]);
 return <>
  <button ref={trigger} type="button" className="secondary-craft-image-trigger" aria-label={`预览${label}`}
   onClick={()=>{setPreviewState('loading');setOpen(true);}}>
   {thumbFailed?<span>{label}预览不可用，点击重试</span>:<img className="quotation-basis-image" src={preview} alt={label} loading="lazy" onError={()=>setThumbFailed(true)}/>}
  </button>
  <a href={download}>下载原图<span className="secondary-craft-evidence-sr"> · {label}</span></a>
  {open&&<dialog ref={dialog} className="secondary-craft-image-dialog" aria-label={`${label}预览`} onCancel={event=>{event.preventDefault();setOpen(false);}}>
   <header><h2>{label}</h2><button type="button" autoFocus aria-label="关闭图片预览" onClick={()=>setOpen(false)}>×</button></header>
   {previewState==='loading'&&<p role="status">正在读取原图…</p>}
   {previewState==='denied'&&<p role="alert">当前账号无权查看该原图，请重新核对权限。</p>}
   {previewState==='failed'&&<p role="alert">原图暂不可用。<button type="button" onClick={()=>setRetry(value=>value+1)}>重试原图</button></p>}
   {previewState==='ready'&&<div onErrorCapture={()=>setPreviewState('failed')}><ImageViewer key={retry} src={preview} alt={label}/></div>}
   {previewState!=='denied'&&<footer><a href={download}>下载原图</a></footer>}
  </dialog>}
 </>;
}
