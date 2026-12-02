import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Button} from '@dx-rework/ui';
import {createWebUrls} from '../url-contract.js';
import {registerSessionInvalidator,sessionCacheVersion} from './auth-session.js';
import {feedbackFetch,feedbackJson} from './request-response-feedback.js';
import './development-pdf-actions.css';

export type DevelopmentPdfVersion={sourceId:string;round:number;version:number};
export const developmentPdfPrintIdentity=({sourceId,round,version}:DevelopmentPdfVersion)=>`${sourceId}:${round}:${version}:published`;
export const DEVELOPMENT_A4_PDF='打印/保存开发版 PDF';
const FULL_PDF='下载完整版 PDF';
const {apiUrl}=createWebUrls(import.meta.env.BASE_URL);
const pathFor=({sourceId,round,version}:DevelopmentPdfVersion)=>apiUrl(`digital-production/sources/${sourceId}/development/versions/${version}/pdf?round=${round}`);

export function DevelopmentPdfActions({version,disabled,print}:{version:DevelopmentPdfVersion|null;disabled?:boolean|undefined;print:ReactNode}){
 return <div className="development-pdf-actions" aria-label="开发单 PDF">
  <div>{print}<small>单页横向 A4 · 板房做样</small></div>
  {version&&<FullDownload key={pathFor(version)} path={pathFor(version)} disabled={Boolean(disabled)} describe/>}
 </div>;
}

export function DevelopmentPdfOverflowDownload({version}:{version:DevelopmentPdfVersion}){
 const path=pathFor(version);
 return <VerifiedDownload key={path} path={path}/>;
}
function VerifiedDownload({path}:{path:string}){
 const [allowed,setAllowed]=useState(false);
 useEffect(()=>{
  const controller=new AbortController(),identity=sessionCacheVersion();
  const unregister=registerSessionInvalidator(()=>{controller.abort();setAllowed(false);});
  void fetch(path,{method:'HEAD',credentials:'same-origin',cache:'no-store',signal:controller.signal}).then(response=>{
   if(!controller.signal.aborted&&sessionCacheVersion()===identity)setAllowed(response.status===204);
  }).catch(()=>undefined);
  return ()=>{controller.abort();unregister();};
 },[path]);
 return allowed?<FullDownload path={path} disabled={false}/>:null;
}
function FullDownload({path,disabled,describe=false}:{path:string;disabled:boolean;describe?:boolean}){
 const request=useRef<AbortController|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  const unregister=registerSessionInvalidator(()=>{request.current?.abort();request.current=null;setBusy(false);setError('');});
  return ()=>{request.current?.abort();request.current=null;unregister();};
 },[path]);
 useEffect(()=>{
  if(disabled){request.current?.abort();request.current=null;setBusy(false);setError('');}
 },[disabled]);
 const download=async()=>{
  if(disabled||request.current)return;
  const controller=new AbortController(),identity=sessionCacheVersion();
  request.current=controller;setBusy(true);setError('');
  const matches=()=>request.current===controller&&!controller.signal.aborted&&sessionCacheVersion()===identity;
  try{
   const response=await feedbackFetch(path,{credentials:'same-origin',cache:'no-store',signal:controller.signal});
   if(!response.ok)await feedbackJson(response,'GET',value=>value);
   const encoded=response.headers.get('content-disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
   if(response.headers.get('content-type')?.split(';')[0]!=='application/pdf'||!encoded)
    throw Error('暂未取得所选版本的 PDF，请重试。');
   const filename=Array.from(decodeURIComponent(encoded),c=>c==='/'||c==='\\'||c.charCodeAt(0)<32||c.charCodeAt(0)===127?'-':c).join('');
   const file=await response.blob();
   if(!matches())return;
   if(file.size===0)throw Error('所选版本的 PDF 为空，请重试。');
   const url=URL.createObjectURL(file),link=document.createElement('a');
   link.href=url;link.download=filename;
   document.body.append(link);link.click();link.remove();
   window.setTimeout(()=>URL.revokeObjectURL(url),2_000);
  }catch(reason){if(matches())setError(reason instanceof Error?reason.message:'所选版本的完整版未能下载。');}
  finally{if(request.current===controller){request.current=null;setBusy(false);}}
 };
 return <div>
  <Button type="button" disabled={disabled||busy} aria-busy={busy} onClick={()=>void download()}>{FULL_PDF}</Button>
  {describe&&<small>全部明细 · 可多页</small>}
  {busy&&<p role="status">正在生成所选版本的完整版 PDF…</p>}
  {error&&<p role="alert">{error}</p>}
 </div>;
}
