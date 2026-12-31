import {navigateInternalPage} from './internal-navigation.js';
import {useEffect,useRef,useState} from 'react';
import type {GarmentReceiptDetail,GarmentInspection,GarmentInspectionInput} from '@dx-rework/contracts/production-readiness';
import type {GarmentReworkSource} from '@dx-rework/contracts/order-closure';
import {createWebUrls} from '../url-contract.js';
import {digitalRequest,DigitalRequestError} from './digital-production-api.js';
import {createClientRequestId} from './client-request-id.js';
import {useDigitalDetailNavigationGuard} from './use-digital-detail-navigation-guard.js';
import {garmentPhotoUrl,useGarmentQualityPhotos} from './garment-quality-photos.js';
import {GarmentReceiptCard,garmentStyleSrc} from './garment-receipt-card.js';
import {GarmentOriginalRework,garmentDraftPath,requestGarmentDraft} from './garment-original-rework.js';
import {confirmInApp} from './system-dialog.js';

const urls=createWebUrls(import.meta.env.BASE_URL);
export {qualityCompletionTime} from './legacy-garment-quality-form.js';
type Target={receiptId:string;quantityVersion:string;orderId?:string|undefined;back?:string|undefined;onClose?:()=>void};
export function matchesReceipt(source:GarmentReceiptDetail,target:Target){
 return source.receiptId===target.receiptId&&source.quantityVersion===target.quantityVersion&&
  (!target.orderId||source.orderId===target.orderId)&&source.quantity>0;
}
function InspectionRecord({row,receiptId}:{row:GarmentInspection;receiptId:string}){
 return <article className="garment-record">
  <h3>{row.result==='qualified'?'合格':'不合格'}{row.qualifiedQuantity!=null&&` · 原检查合格 ${row.qualifiedQuantity} 件`}</h3>
  <p>{row.operator} {row.completedAt&&new Date(row.completedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</p>
  {row.problem&&<p>{row.problem}</p>}
  {row.attachmentIds.length?<div className="garment-pictures">{row.attachmentIds.map((id,i)=>{
   const src=garmentPhotoUrl({receiptId,quantityVersion:row.quantityVersion},row.eventId,id);
   return <a key={id} href={src} target="_blank" rel="noreferrer"><img src={src} alt={`原质检图片 ${i+1}`}/></a>;
  })}</div>:<p>原检查未附报告图片</p>}
 </article>;
}

type Pending={step:'inspect';key:string;body:GarmentInspectionInput;start:boolean}|
 {step:'draft';key:string;source:GarmentReworkSource};
export function GarmentQualityForm({receiptId,quantityVersion,orderId,back,onClose}:Target){
 const path='quality/garment/receipts/'+receiptId;
 const [source,setSource]=useState<GarmentReceiptDetail|null>(null),[refresh,setRefresh]=useState(0);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[next,setNext]=useState('');
 const [retry,setRetry]=useState<Pending['step']|null>(null),[recheck,setRecheck]=useState(false);
 const writing=useRef(false),pending=useRef<Pending|null>(null);
 const photos=useGarmentQualityPhotos({receiptId,quantityVersion});
 const blocked=busy||!!next||photos.busy;
 useDigitalDetailNavigationGuard(!next&&(!!retry||photos.dirty),busy||photos.busy,writing,'质检提交结果或报告图片尚未确认保存，仍要离开？');
 useEffect(()=>{
  const abort=new AbortController(),signal=abort.signal;
  setError('');setSource(null);
  void digitalRequest<GarmentReceiptDetail>(path,'GET',undefined,undefined,{signal}).then(value=>{
   if(signal.aborted)return;
   if(!matchesReceipt(value,{receiptId,quantityVersion,orderId}))throw Error('本批实收或数量版本已变化，请返回质量中心重新读取。');
   setSource(value);
  }).catch(reason=>{if(!signal.aborted)setError(reason instanceof Error?reason.message:'读取原检查失败');});
  return()=>abort.abort();
 },[receiptId,quantityVersion,orderId,path,refresh]);
 useEffect(()=>{
  if(next==='close')onClose?.();
  else if(next)void navigateInternalPage(next,{replace:true});
 },[next,onClose]);
 const save=async(result?:GarmentInspectionInput['result'])=>{
  if(writing.current||!source||blocked||photos.inFlight.current)return;
  if(result&&(photos.unready||!photos.attachmentIds.length||!source.canRecord||pending.current))return;
  writing.current=true;setBusy(true);setError('');
  try{
   if(result){
    const start=result==='unqualified'&&source.canInitiate&&!source.work&&await confirmInApp(
     '选「是」进入返工单，刚上传的报告会一起带过去。选「否」只保存这次检查。',
     {title:'是否发起返工？',confirmLabel:'是',cancelLabel:'否',className:'garment-dialog'});
    pending.current={step:'inspect',start,key:createClientRequestId(),
     body:{quantityVersion,expectedEventId:source.previousEventId,result,attachmentIds:photos.attachmentIds}};
   }
   const attempt=pending.current;
   if(attempt?.step==='inspect'){
    const saved=await digitalRequest<{eventId:string;receiptId:string}>(path,'POST',attempt.body,attempt.key);
    if(!saved.eventId||saved.receiptId!==receiptId)throw Error('质检提交回执不完整');
    photos.clear();
    pending.current=null;setRetry(null);
    if(!attempt.start){
     if(back)try{sessionStorage.setItem('garment-result:'+back,'检查已保存 · '+(attempt.body.result==='qualified'?'合格':'不合格'));}catch{/* 保存不依赖浏览器缓存 */}
     setNext(back??'close');return;
    }
    pending.current={step:'draft',key:createClientRequestId(),source:{orderId:source.orderId,receiptId,quantityVersion,eventId:saved.eventId}};
   }
   // The check is committed. If creating the draft fails, retry this second step alone.
   const draft=pending.current;
   if(draft?.step==='draft'){
    const id=await requestGarmentDraft(draft.source,draft.key);
    pending.current=null;setRetry(null);setNext(garmentDraftPath(id,back));
   }
  }catch(reason){
   const draft=pending.current?.step==='draft';
   const unknown=!(reason instanceof DigitalRequestError)||reason.resultUnknown;
   if(!draft&&!unknown)pending.current=null;
   setRetry(pending.current?.step??null);
   setError((draft?'检查已保存，返工单未确认。':'')+(reason instanceof Error?reason.message:'请核对原提交。'));
  }finally{writing.current=false;setBusy(false);}
 };
 const inspection=source?.inspection,work=source?.work,canEdit=source?.canRecord&&(!inspection||recheck);
 const history=source?.history.filter(row=>row.eventId!==inspection?.eventId)??[];
 return <section className="garment-check" aria-label="本批原质检">
  <header><h1>成衣到仓检查</h1>{back?<a href={back}>返回清单</a>:<button type="button" disabled={blocked} onClick={onClose}>返回来源</button>}</header>
  {error&&<p role="alert">{error}</p>}
  {!source&&!error&&<p role="status">正在读取原实收及检查…</p>}
  {!source&&error&&<button onClick={()=>setRefresh(n=>n+1)}>刷新原实绩</button>}
  {source&&<>
   <section><GarmentReceiptCard source={source} image={garmentStyleSrc(source.styleImageUrl,receiptId)}/></section>
   {!inspection&&!source.canRecord&&<p role="status">待检查</p>}
   {inspection&&<section>
    <InspectionRecord receiptId={receiptId} row={inspection}/>
    {!canEdit&&!retry&&<div className="garment-actions">
     {source.canRecord&&<button type="button" onClick={()=>setRecheck(true)}>重新检查</button>}
     {!work&&source.canInitiate&&inspection.result==='unqualified'&&<GarmentOriginalRework
       source={{receiptId,quantityVersion,orderId:source.orderId,eventId:inspection.eventId}} back={back}/>}
    </div>}
   </section>}
   {work&&<section>{work.kind==='qc_rework'?'返工单':'做尾单'} {work.number??'草稿'} · <a
     href={source.canResume&&work.kind==='qc_rework'?garmentDraftPath(work.orderId,back):urls.pageUrl('ui/tasks/'+work.orderId)}>
     {source.canResume&&work.kind==='qc_rework'?'继续办理':work.kind==='qc_rework'?'查看原成衣返工单':'查看原做尾单'}</a></section>}
   {canEdit&&!retry&&!next&&<>
    <section><h2>质检报告 <span aria-label="必填" className="garment-required">*</span></h2><fieldset disabled={busy}>{photos.controls}</fieldset></section>
    <section><h2>检查结果</h2>
     <div className="garment-result">{(['qualified','unqualified'] as const).map(value=><button key={value}
      type="button" disabled={blocked||photos.unready||!photos.attachmentIds.length} onClick={()=>void save(value)}>
      {value==='qualified'?'合格':'不合格'}</button>)}</div>
    </section>
   </>}
   {retry&&<button type="button" disabled={blocked} onClick={()=>void save()}>{retry==='draft'?'继续发起返工':'核对原质检提交'}</button>}
   {!!history.length&&<details><summary>历史检查（{history.length}）</summary>
    {history.map(item=><InspectionRecord key={item.eventId} row={item} receiptId={receiptId}/>)}</details>}
  </>}
 </section>;
}
