import {useCallback,useEffect,useRef,useState} from 'react';
import {Button} from '@astryxdesign/core/Button';
import type {DevelopmentCraftHandling} from '@dx-rework/contracts/digital-development-execution';
import {createClientRequestId} from './client-request-id.js';
import {DigitalRequestError,digitalRequest} from './digital-production-api.js';
import {createWebUrls} from '../url-contract.js';
import {useForegroundRead} from './use-foreground-read.js';
import {useDigitalDetailNavigationGuard} from './use-digital-detail-navigation-guard.js';

type View={sheet:{sourceId:string;version:number};craftHandling?:DevelopmentCraftHandling[]};
const status={review:'待设计确认',handover:'待文员实收',received:'已实际接收',returned:'退回重做',recorded:'原回样记录'} as const;
const tones={review:'pending',handover:'pending',received:'success',returned:'error',recorded:'neutral'} as const;
type Send={path:string;payload:object;key:string;item:DevelopmentCraftHandling};
const urls=createWebUrls(import.meta.env.BASE_URL);

/** Mounted inside the original order summary, or on its original clerk task.
 * My Todo does not render this panel or send these commands. */
export function DevelopmentCraftSamplePanel({sourceId,documentVersion,mode,selectedStep,taskId,changed}:{sourceId:string;documentVersion?:number;mode:'design'|'receipt';selectedStep?:string|null;taskId?:string;changed?:()=>void}){
 const base=`sources/${sourceId}/execution`;
 const fetchState=useCallback((signal:AbortSignal)=>digitalRequest<View>(base,'GET',undefined,undefined,{signal}),[base]);
 const read=useForegroundRead(sourceId,`${mode}:${documentVersion??taskId??'current'}`,fetchState);
 const items=read.value?.sheet.sourceId===sourceId?(read.value.craftHandling??[]).filter(item=>mode==='design'||item.receiptTaskId===taskId):[];
 const version=read.value?.sheet.version??null;
 const [form,setForm]=useState<{id:string;action:'return'|'start';problem:string;priceChoice:'keep'|'requote'}|null>(null);
 const [error,setError]=useState(''),[success,setSuccess]=useState(''),[busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false);
 const attempt=useRef<Send|null>(null),writing=useRef(false);
 useDigitalDetailNavigationGuard(uncertain,busy,writing,'本次工艺办理结果尚未确认，确认离开？');
 const active=items.find(item=>item.stepId===selectedStep)?.stepId;
 useEffect(()=>{if(active)requestAnimationFrame(()=>{
  const target=window.document.getElementById(`craft-sample-${active}`);
  target?.scrollIntoView({block:'nearest'});target?.focus({preventScroll:true});
 });},[active]);

 const send=async(item:DevelopmentCraftHandling,kind:'confirm'|'receive'|'rework',retry=false)=>{
  if(writing.current||(!retry&&(uncertain||version===null||documentVersion!==undefined&&documentVersion!==version)))return;
  if(!retry){
   const common={stepId:item.stepId,sampleFactId:item.sampleFactId};
   const payload=kind==='confirm'?{...common,taskId:item.reviewTaskId,expectedDocumentVersion:version}
    :kind==='receive'?{...common,taskId:item.receiptTaskId,handoverFactId:item.handoverFactId,note:''}
    :form?.id===item.sampleFactId?{...common,expectedDocumentVersion:version,action:form.action,problem:form.problem,priceChoice:form.priceChoice,
     ...(form.action==='return'?{reviewTaskId:item.reviewTaskId,...(item.handoverFactId?{expectedHandoverFactId:item.handoverFactId}:{})}:{})}:null;
   if(!payload)return;
   attempt.current={path:`${base}/${kind==='rework'?'craft-reworks':`craft-samples/${kind}`}`,payload,key:createClientRequestId(),item};
  }
  const command=attempt.current;if(!command)return;
  writing.current=true;setBusy(true);setError('');setSuccess('');
  try{
   const saved=await digitalRequest<{taskId?:string;stepId?:string;receiptTaskId?:string}>(command.path,'POST',command.payload,command.key);
   if(kind==='confirm'?saved.taskId!==command.item.reviewTaskId||!saved.receiptTaskId:saved.stepId!==command.item.stepId||!saved.taskId)throw Error('原办理回执尚未确认，请使用同一提交恢复结果。');
   setUncertain(false);attempt.current=null;setForm(null);
   setSuccess(kind==='confirm'?'已确认并转交文员，等待实际接收。':kind==='receive'?'已登记本道回样实收。':'已发起本道工艺重做。');
   read.refreshSilently();changed?.();
  }catch(cause){
   const unknown=!(cause instanceof DigitalRequestError)||cause.resultUnknown;
   if(!unknown){attempt.current=null;read.refreshSilently();}
   setUncertain(unknown);setError(cause instanceof Error?cause.message:'本次工艺办理未确认。');
  }finally{writing.current=false;setBusy(false);}
 };
 const actionsDisabled=busy||uncertain||read.waiting||documentVersion!==undefined&&documentVersion!==version;
 if(!items.length&&!read.error&&!error&&!success)return null;
 return <section aria-label={mode==='design'?'本道工艺回样办理':'文员实际接收工艺样板'}>
  {read.error&&<p role="alert">本单工艺办理尚未读到。 <Button label="重读本单工艺" onClick={read.retry}/></p>}
  {error&&<p role="alert">{error} {uncertain&&attempt.current&&<Button label="恢复原办理结果" isDisabled={busy}
   onClick={()=>{const old=attempt.current;if(old)void send(old.item,old.path.endsWith('/confirm')?'confirm':old.path.endsWith('/receive')?'receive':'rework',true);}}/>}</p>}
  {success&&<p role="status">{success}</p>}
  {items.map(item=><article key={item.sampleFactId} id={`craft-sample-${item.stepId}`} tabIndex={-1} aria-label={`${item.label}回样`}>
   <h4>{item.label} · <span data-state-tone={tones[item.state]}>{status[item.state]}</span></h4>
   <p>{item.recipientName??'接收人待核'} · {new Date(item.occurredAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</p>
   {item.photoIds.length>0?<ul aria-label="本次回样照片">{item.photoIds.map((photo,index)=><li key={photo}>
    <a href={urls.apiUrl(`digital-production/${base}/craft-samples/${item.sampleFactId}/photos/${photo}`)} target="_blank" rel="noreferrer">查看回样照片 {index+1}</a>
   </li>)}</ul>:<p>本次没有可核对的回样照片。</p>}
   {mode==='receipt'?item.canReceive&&<Button label="确认实际收到本道回样" isDisabled={actionsDisabled} onClick={()=>void send(item,'receive')}/>:<>
    {item.canConfirm&&<Button label="确认工艺并转交文员" isDisabled={actionsDisabled} onClick={()=>void send(item,'confirm')}/>}
    {(item.canReturn||item.canStart)&&<Button label={item.canReturn?'退回重做':'发起工艺重做'} isDisabled={actionsDisabled}
     onClick={()=>setForm({id:item.sampleFactId,problem:'',priceChoice:'keep',action:item.canReturn?'return':'start'})}/>}
    {form?.id===item.sampleFactId&&<form onSubmit={event=>{event.preventDefault();void send(item,'rework');}}>
     <label>本道需要重做的问题<textarea required maxLength={1000} value={form.problem} disabled={actionsDisabled} onChange={event=>setForm({...form,problem:event.target.value})}/></label>
     <fieldset disabled={actionsDisabled}><legend>本次报价</legend>
      <label><input type="radio" name={`price-${item.stepId}`} checked={form.priceChoice==='keep'} onChange={()=>setForm({...form,priceChoice:'keep'})}/>不需要改价格</label>
      <label><input type="radio" name={`price-${item.stepId}`} checked={form.priceChoice==='requote'} onChange={()=>setForm({...form,priceChoice:'requote'})}/>需要重新报价</label>
     </fieldset>
     <Button type="submit" label="确认本道重做" isDisabled={actionsDisabled||!form.problem.trim()}/><Button label="取消" isDisabled={actionsDisabled} onClick={()=>setForm(null)}/>
    </form>}
   </>}
  </article>)}
 </section>;
}
