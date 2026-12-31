import {useEffect,useRef,useState} from 'react';
import type {QcProductionExecution} from '@dx-rework/contracts/qc-production-progress';
import {digitalRequest} from './digital-production-api.js';
import {prepareImageUploadCandidate,uploadImageWithNormalizationRetry,sha256Hex,isImageUploadCandidate} from './attachment-upload.js';
import {uploadAttachmentWithRecovery} from './attachment-upload-recovery.js';

type Photo={file:File;url:string;id?:string;error?:string;hash?:string};
type ProgressScope=Pick<QcProductionExecution,'scopeRevision'|'factoryDecisionId'> & {lineId:string};
export function useVisitPhotos(origin:string,label:string,limit:number,retained:string[]|undefined,scope?:ProgressScope){
 const [existing,setExisting]=useState(()=>retained??[]);
 const [photos,setPhotos]=useState<Photo[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const urls=useRef(new Set<string>()),running=useRef(false),live=useRef(true);
 const release=(url:string)=>{URL.revokeObjectURL(url);urls.current.delete(url);};
 const clear=()=>{for(const url of urls.current)release(url);setPhotos([]);setExisting([]);setError('');};
 useEffect(()=>{live.current=true;return()=>{live.current=false;for(const url of urls.current)release(url);};},[]);
 const upload=async(entries:Photo[])=>{
  if(!entries.length||running.current)return;
  running.current=true;setBusy(true);setError('');
  const previous=new Set(photos.flatMap(photo=>photo.hash&&photo.id?[photo.hash]:[]));
  try{
   const query=scope&&new URLSearchParams({scopeRevision:scope.scopeRevision,...(scope.factoryDecisionId?{factoryDecisionId:scope.factoryDecisionId}:{})});
   const limits=query?await digitalRequest<{maxUploadBytes:number}>(origin+'/upload-limits?'+query):undefined;
   for(const photo of entries){
    if(!live.current)return;
    try{
     const prepared=await prepareImageUploadCandidate(photo.file);
     const hash=await sha256Hex(prepared);
     if(previous.has(hash)){
      release(photo.url);setPhotos(rows=>rows.filter(p=>p!==photo));continue;
     }
     const saved=await uploadImageWithNormalizationRetry(photo.file,prepared,file=>{
      if(limits&&file.size>limits.maxUploadBytes)throw Error('照片超过本次上传大小限制');
      return uploadAttachmentWithRecovery(file,JSON.stringify([origin,scope]),{
       createIntent:input=>digitalRequest(origin+'/upload-intents','POST',scope?{...scope,upload:input}:input),
       finalize:id=>digitalRequest(origin+'/attachments/'+id+'/finalize','POST',{}),
      },file===prepared?hash:undefined,undefined,photo.file);
     });
     previous.add(hash);
     if(live.current)setPhotos(rows=>rows.map(p=>p===photo?{file:p.file,url:p.url,id:saved.attachmentId,hash}:p));
    }catch(cause){
     if(live.current)setPhotos(rows=>rows.map(p=>p===photo?{...p,error:cause instanceof Error?cause.message:'照片上传失败'}:p));
    }
   }
  }catch(cause){
   const message=cause instanceof Error?cause.message:'读取照片限制失败';
   if(live.current)setPhotos(rows=>rows.map(p=>entries.includes(p)?{...p,error:message}:p));
  }finally{running.current=false;if(live.current)setBusy(false);}
 };
 const pick=(files:File[])=>{
  if(!files.length||running.current)return;
  if(existing.length+photos.length+files.length>limit){setError('每次最多'+limit+'张照片');return;}
  if(files.some(file=>!isImageUploadCandidate(file))){setError('请选择有效的 JPG、PNG、WebP 图片');return;}
  const entries=files.map(file=>{const url=URL.createObjectURL(file);urls.current.add(url);return {file,url};});
  setPhotos(current=>[...current,...entries]);void upload(entries);
 };
 const count=photos.length+existing.length;
 const content=(disabled:boolean,saved:boolean)=><div className="qc-visit-photo-row">
  <div><strong>{label}</strong><small>{saved?'已保存':count+' / '+limit+' 张'}</small></div>
  <div className={scope?'qc-progress-photos':'qc-inspection-photos'}>
   {existing.map((id,index)=><span key={id}>已上传{label} {index+1}
    {!disabled&&<button type="button" disabled={busy} onClick={()=>setExisting(ids=>ids.filter(value=>value!==id))}>移除</button>}
   </span>)}
   {photos.map(p=><figure key={p.url}>
    <a href={p.url} target="_blank" rel="noreferrer"><img src={p.url} alt={p.file.name}/></a>
    {!disabled&&<button type="button" disabled={busy} aria-label={'移除 '+p.file.name} onClick={()=>{
     release(p.url);setPhotos(rows=>rows.filter(row=>row!==p));setError('');
    }}>×</button>}
    {p.error&&<figcaption role="alert">{p.error}<button type="button" disabled={disabled||busy} onClick={()=>void upload([p])}>重试</button></figcaption>}
   </figure>)}
   {!disabled&&count<limit&&<label className="qc-visit-pick">添加<input type="file" aria-label={scope?'本次现场照片':'质检报告图片（选填）'}
    accept="image/jpeg,image/png,image/webp" multiple disabled={busy} onChange={event=>{pick(Array.from(event.currentTarget.files??[]));event.currentTarget.value='';}}/></label>}
  </div>
  {busy&&<small role="status">上传中…</small>}{error&&<p role="alert">{error}</p>}
 </div>;
 return {content,clear,running,busy,unready:photos.some(p=>!p.id),ids:[...existing,...photos.flatMap(p=>p.id?[p.id]:[])]};
}
