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
export type DesignerCraftRow={key:string;label:string;stepId?:string|undefined;status:string;useFinal:boolean};
type Action='confirm'|'receive'|'rework'|'keep'|'batch';
type Send={path:string;payload:object;key:string;item:DevelopmentCraftHandling;kind:Action;steps?:string[]};
const urls=createWebUrls(import.meta.env.BASE_URL);

/** Mounted inside the original order summary, or on its original clerk task.
 * My Todo does not render this panel or send these commands. */
export function DevelopmentCraftSamplePanel({sourceId,documentVersion,mode,selectedStep,taskId,changed,rows}:{rows?:readonly DesignerCraftRow[];sourceId:string;documentVersion?:number;mode:'design'|'receipt';selectedStep?:string|null;taskId?:string;changed?:()=>void}){
 const base=`sources/${sourceId}/execution`;
 const fetchState=useCallback((signal:AbortSignal)=>digitalRequest<View>(base,'GET',undefined,undefined,{signal}),[base]);
 const read=useForegroundRead(sourceId,`${mode}:${documentVersion??taskId??'current'}`,fetchState);
 const items=read.value?.sheet.sourceId===sourceId?(read.value.craftHandling??[]).filter(item=>mode==='design'||item.receiptTaskId===taskId):[];
 const version=read.value?.sheet.version??null;
 const [form,setForm]=useState<{id:string;action:'return'|'start';problem:string;priceChoice:'keep'|'requote'}|null>(null);
 const [batch,setBatch]=useState<{selected:string[];problem:string;priceChoice:'keep'|'requote'}|null>(null);
 const itemForStep=new Map(items.map(item=>[item.stepId,item]));
 const eligible=mode==='design'?items.filter(item=>item.canStart&&!item.canReturn&&(!rows||rows.some(row=>row.stepId===item.stepId))):[];
 const [error,setError]=useState(''),[success,setSuccess]=useState(''),[busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false);
 const attempt=useRef<Send|null>(null),writing=useRef(false);
 useDigitalDetailNavigationGuard(uncertain,busy,writing,'本次工艺办理结果尚未确认，确认离开？');
 const selectedRow=rows?.find(row=>row.stepId===selectedStep);
 const active=selectedStep&&(!rows||selectedRow)&&itemForStep.has(selectedStep)?`craft-sample-${selectedStep}`:selectedRow?`designer-craft-${selectedRow.stepId}`:null;
 useEffect(()=>{
  if(!active)return;
  const frame=requestAnimationFrame(()=>{
   const target=window.document.getElementById(active);
   target?.scrollIntoView({block:'nearest'});target?.focus({preventScroll:true});
  });
  return()=>cancelAnimationFrame(frame);
 },[active]);

 const send=async(item:DevelopmentCraftHandling,kind:Action,retry=false)=>{
  if(writing.current||(!retry&&(uncertain||version===null||documentVersion!==undefined&&documentVersion!==version)))return;
  if(!retry){
   const common={stepId:item.stepId,sampleFactId:item.sampleFactId};
   const selected=kind==='batch'&&batch?eligible.filter(candidate=>batch.selected.includes(candidate.stepId)):[];
   if(kind==='batch'&&(!batch||selected.length<2||selected.length!==batch.selected.length))return;
   const payload=kind==='confirm'?{...common,taskId:item.reviewTaskId,expectedDocumentVersion:version}
    :kind==='receive'?{...common,taskId:item.receiptTaskId,handoverFactId:item.handoverFactId,note:''}
    :kind==='keep'?item.keepPrice?{expectedVersion:item.keepPrice.version}:null
    :kind==='batch'&&batch?{samples:selected.map(candidate=>({stepId:candidate.stepId,sampleFactId:candidate.sampleFactId})),expectedDocumentVersion:version,problem:batch.problem,priceChoice:batch.priceChoice}
    :form?.id===item.sampleFactId?{...common,expectedDocumentVersion:version,action:form.action,problem:form.problem,priceChoice:form.priceChoice,
     ...(form.action==='return'?{reviewTaskId:item.reviewTaskId,...(item.handoverFactId?{expectedHandoverFactId:item.handoverFactId}:{})}:{})}:null;
   if(!payload)return;
   attempt.current={path:`${base}/${kind==='rework'||kind==='batch'?'craft-reworks':kind==='keep'?`craft-reworks/${item.keepPrice!.reworkId}/keep-price`:`craft-samples/${kind}`}`,
    payload,key:createClientRequestId(),item,kind,...(selected.length?{steps:selected.map(step=>step.stepId)}:{})};
  }
  const command=attempt.current;if(!command)return;
  writing.current=true;setBusy(true);setError('');setSuccess('');
  try{
   const saved=await digitalRequest<{taskId?:string;stepId?:string;receiptTaskId?:string;reworkId?:string;items?:Array<{stepId:string;taskId:string}>}>(command.path,'POST',command.payload,command.key);
   const valid=kind==='confirm'?saved.taskId===command.item.reviewTaskId&&Boolean(saved.receiptTaskId):kind==='batch'?
    Boolean(saved.items?.length===command.steps?.length&&command.steps?.every(step=>saved.items?.some(item=>item.stepId===step&&item.taskId)))
    :saved.stepId===command.item.stepId&&(kind==='keep'?saved.reworkId===command.item.keepPrice?.reworkId:Boolean(saved.taskId));
   if(!valid)throw Error('原办理回执尚未确认，请使用同一提交恢复结果。');
   setUncertain(false);attempt.current=null;setForm(null);setBatch(null);
   setSuccess(kind==='confirm'?'已确认并转交文员，等待实际接收。':kind==='receive'?'已登记本道回样实收。':kind==='keep'?'本道已恢复使用原批准价。':
    kind==='batch'?`已发起 ${command.steps?.length} 道工艺重做。`:'已发起本道工艺重做。');
   read.refreshSilently();changed?.();
  }catch(cause){
   const unknown=!(cause instanceof DigitalRequestError)||cause.resultUnknown;
   if(!unknown){attempt.current=null;read.refreshSilently();}
   setUncertain(unknown);setError(cause instanceof Error?cause.message:'本次工艺办理未确认。');
  }finally{writing.current=false;setBusy(false);}
 };
 const actionsDisabled=busy||uncertain||read.waiting||documentVersion!==undefined&&documentVersion!==version;
 if(!(rows?.length??items.length)&&!read.error&&!error&&!success)return null;
 const sample=(item:DevelopmentCraftHandling,fixed?:DesignerCraftRow)=><article key={item.sampleFactId} id={`craft-sample-${item.stepId}`} tabIndex={-1} aria-label={`${item.label}回样`}>
   {!fixed&&<h4>{item.label} · <span data-state-tone={tones[item.state]}>{status[item.state]}</span></h4>}
   <p>{item.recipientName??'接收人待核'} · {new Date(item.occurredAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</p>
   {item.photoIds.length>0?<ul aria-label="本次回样照片">{item.photoIds.map((photo,index)=><li key={photo}>
    <a href={urls.apiUrl(`digital-production/${base}/craft-samples/${item.sampleFactId}/photos/${photo}`)} target="_blank" rel="noreferrer">查看回样照片 {index+1}</a>
   </li>)}</ul>:<p>本次没有可核对的回样照片。</p>}
   {mode==='receipt'?item.canReceive&&<Button label="确认实际收到本道回样" isDisabled={actionsDisabled} onClick={()=>void send(item,'receive')}/>:<>
    {item.keepPrice&&<Button label="沿用原价" isDisabled={actionsDisabled} onClick={()=>void send(item,'keep')}/>}
    {item.canConfirm&&<Button label="确认工艺并转交文员" isDisabled={actionsDisabled} onClick={()=>void send(item,'confirm')}/>}
    {(item.canReturn||item.canStart)&&<Button label={item.canReturn?'退回重做':'发起工艺重做'} isDisabled={actionsDisabled}
     onClick={()=>{setBatch(null);setForm({id:item.sampleFactId,problem:'',priceChoice:'keep',action:item.canReturn?'return':'start'});}}/>}
    {form?.id===item.sampleFactId&&<form onSubmit={event=>{event.preventDefault();void send(item,'rework');}}>
     <label>本道需要重做的问题<textarea required maxLength={1000} value={form.problem} disabled={actionsDisabled} onChange={event=>setForm({...form,problem:event.target.value})}/></label>
     <fieldset disabled={actionsDisabled}><legend>本次报价</legend>
      <label><input type="radio" name={`price-${item.stepId}`} checked={form.priceChoice==='keep'} onChange={()=>setForm({...form,priceChoice:'keep'})}/>不需要改价格</label>
      <label><input type="radio" name={`price-${item.stepId}`} checked={form.priceChoice==='requote'} onChange={()=>setForm({...form,priceChoice:'requote'})}/>需要重新报价</label>
     </fieldset>
     <Button type="submit" label="确认本道重做" isDisabled={actionsDisabled||!form.problem.trim()}/><Button label="取消" isDisabled={actionsDisabled} onClick={()=>setForm(null)}/>
    </form>}
   </>}
  </article>;
 return <section className={rows?'designer-craft-list':undefined} aria-label={mode==='design'?'本道工艺回样办理':'文员实际接收工艺样板'}>
  {read.error&&<p role="alert">本单工艺办理尚未读到。 <Button label="重读本单工艺" onClick={read.retry}/></p>}
  {error&&<p role="alert">{error} {uncertain&&attempt.current&&<Button label="恢复原办理结果" isDisabled={busy}
   onClick={()=>{const old=attempt.current;if(old)void send(old.item,old.kind,true);}}/>}</p>}
  {success&&<p role="status">{success}</p>}
  {rows?rows.map(row=>{
   const item=row.stepId?itemForStep.get(row.stepId):undefined,state=item&&!row.useFinal?status[item.state]:row.status;
   return <section className="designer-craft-row" key={row.key} id={row.stepId?`designer-craft-${row.stepId}`:undefined} tabIndex={row.stepId?-1:undefined}
    aria-label={row.label} data-designer-craft-step={row.stepId}>
    <header><h3>{row.label}</h3><span data-state-tone={state==='已完成'?'success':item?tones[item.state]:'neutral'}>{state}</span></header>
    {item&&sample(item,row)}
   </section>;
  }):items.map(item=>sample(item))}
  {eligible.length>1&&<div>{batch?<form onSubmit={event=>{event.preventDefault();void send(eligible[0]!,'batch');}}>
   <fieldset disabled={actionsDisabled}><legend>选择已交接、可发起重做的工艺</legend>
    <Button label={batch.selected.length===eligible.length?'取消全选':'全选'} onClick={()=>setBatch({...batch,selected:batch.selected.length===eligible.length?[]:eligible.map(item=>item.stepId)})}/>
    {eligible.map(item=><label key={item.stepId}><input type="checkbox" checked={batch.selected.includes(item.stepId)} onChange={event=>setBatch({...batch,selected:event.target.checked?[...batch.selected,item.stepId]:batch.selected.filter(step=>step!==item.stepId)})}/>{item.label}</label>)}
    <label>重做问题<textarea required maxLength={1000} value={batch.problem} onChange={event=>setBatch({...batch,problem:event.target.value})}/></label>
    <label><input type="radio" name="batch-craft-price" checked={batch.priceChoice==='keep'} onChange={()=>setBatch({...batch,priceChoice:'keep'})}/>不需要改价格</label>
    <label><input type="radio" name="batch-craft-price" checked={batch.priceChoice==='requote'} onChange={()=>setBatch({...batch,priceChoice:'requote'})}/>需要重新报价</label>
    <Button type="submit" label="确认所选工艺重做" isDisabled={actionsDisabled||batch.selected.length<2||!batch.problem.trim()}/>
    <Button label="取消" onClick={()=>setBatch(null)}/>
   </fieldset>
  </form>:<Button label="选择多道工艺重做" isDisabled={actionsDisabled} onClick={()=>{setForm(null);setBatch({selected:[],problem:'',priceChoice:'keep'});}}/>}</div>}
 </section>;
}
