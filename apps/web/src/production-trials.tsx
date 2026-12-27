import type {ProductionReceipt} from './production-readback.js';
import {useEffect,useRef,useState} from 'react';
import {Button} from '@dx-rework/ui';
import {craftStepIdentity,craftStepLabel,type CraftStepChoice,type SpecialCraftVersion} from '@dx-rework/contracts/digital-craft';
import {ProductionCraftChangeSchema,type DevelopmentSheet} from '@dx-rework/contracts/digital-development';
import {createWebUrls} from '../url-contract.js';
import {craftFieldSteps} from './independent-craft-field.js';
import {digitalRequest} from './digital-production-api.js';
import {createClientRequestId} from './client-request-id.js';
const urls=createWebUrls(import.meta.env.BASE_URL);
type Command={action:'停止试做'|'采纳';taskId:string}|{action:'取消工艺';stepKey:string};
export function ProductionTrials({sheet,changed,onEditing,readonly=false,onBlocked,showList=true}:{showList?:boolean;readonly?:boolean;onBlocked?:(e:unknown)=>void;onEditing:(value:boolean)=>void;sheet:DevelopmentSheet;changed:(proof:ProductionReceipt)=>void}){
 const {trials=[],lines,preview}=sheet.productionChange!,source=sheet.sourceId;
 const document=sheet.document!,steps=craftFieldSteps(document.craft,document.craftSteps);
 const [choose,setChoose]=useState<string|null>(null),[check,setCheck]=useState<Command|null>(null);
 const [excluded,setExcluded]=useState<Record<string,string[]>>({});
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState('');
 useEffect(()=>{onEditing(choose!==null||Boolean(check)||busy);},[onEditing,choose,check,busy]);
 function lineOptions(key:string,step?:string){
  const rows=step?sheet.productionChange!.craftRanges?.[step]?.lines??lines:lines;
  const ids=rows.filter(line=>!excluded[key]?.includes(line.lineId)).map(line=>line.lineId);
  const options=rows.length<2?null:<fieldset className="production-amend-row" disabled={busy}><legend>{step?'取消范围':'采纳范围'}</legend>
    {rows.map(l=><label key={l.lineId}><input type="checkbox" checked={ids.includes(l.lineId)} onChange={e=>{
     const remaining=(excluded[key]??[]).filter(id=>id!==l.lineId);
     setExcluded({...excluded,[key]:e.currentTarget.checked?remaining:[...remaining,l.lineId]});
    }}/>{l.poNumber} · {l.color} {l.quantity} 件</label>)}</fieldset>;
  return {options,empty:rows.length>0&&!ids.length,selection:rows.length?{lineIds:ids}:{}};
 }
 const cancel=check?.action==='取消工艺'?lineOptions(check.stepKey,check.stepKey):null;
 const [workers,setWorkers]=useState<{id:string;displayName:string;roles:string[]}[]>([]),[extra,setExtra]=useState<SpecialCraftVersion[]>([]);
 const lock=useRef(false),request=useRef({text:'',id:''});
 useEffect(()=>{
  if(choose===null)return;
  const controller=new AbortController(),options={signal:controller.signal};
  void digitalRequest<typeof workers>('access/candidates','GET',undefined,undefined,options).then(rows=>setWorkers(rows.filter(w=>w.roles.includes('pattern_room_worker'))))
   .catch(e=>{if(!options.signal.aborted)setError(e.message);});
  void digitalRequest<{enabled:boolean;items:SpecialCraftVersion[]}>('special-craft-library/choices','GET',undefined,undefined,options)
   .then(r=>setExtra(r.enabled?r.items.filter(item=>item.definition.enabled):[])).catch(e=>{if(!options.signal.aborted)setError(e.message);});
  return ()=>controller.abort();
 },[choose]);
 async function write(data:Record<string,unknown>){
  if(lock.current)return;
  const command=ProductionCraftChangeSchema.safeParse({...data,expectedDocumentVersion:sheet.version,roundNumber:sheet.roundNumber??1,lines,preview});
  if(!command.success){setError('请核对试做工艺、师傅和要求');return;}
  const text=JSON.stringify(command.data);
  if(request.current.text!==text)request.current={text,id:createClientRequestId()};
  lock.current=true;setBusy(true);setError('');
  try{
   const proof=await digitalRequest<ProductionReceipt>('sources/'+source+'/development/production-craft','PUT',command.data,request.current.id);
   setChoose(null);setCheck(null);setExcluded({});setSaved(command.data.action+'已登记');changed(proof);
  }catch(e){onBlocked?.(e);setError(e instanceof Error?e.message:'提交未确认，请重试');}
  finally{lock.current=false;setBusy(false);}
 }
 const choices:CraftStepChoice[]=[{craftKind:'printing',sequence:1},{craftKind:'embroidery',sequence:1},
  ...extra.map(specialCraft=>({craftKind:'special' as const,specialCraft,sequence:1}))];
 const options=choices.filter(item=>!steps.some(s=>craftStepIdentity(s)===craftStepIdentity(item)&&craftStepIdentity(s)!==choose));
 return <div className="production-amend amend-crafts">
  {readonly&&<h3>工艺布片</h3>}
  {saved&&<p role="status">{saved}</p>}
  {choose===null&&!check&&<>
   {!readonly&&<Button type="button" disabled={busy} onClick={()=>{setChoose('');setError('');}}>新增工艺</Button>}
   {showList&&<div className="amend-trials">
   {steps.map(step=><div className="production-amend-row" key={craftStepIdentity(step)}>
    <strong>{craftStepLabel(step)} · 生产使用中
     {sheet.productionChange?.craftRanges?.[craftStepIdentity(step)]?.lines.map(line=>
      <small key={line.lineId}> {line.poNumber} {line.color} {line.quantity} 件</small>)}</strong>
    {!readonly&&<><Button type="button" onClick={()=>setChoose(craftStepIdentity(step))}>试样替换</Button>
    <Button type="button" onClick={()=>setCheck({action:'取消工艺',stepKey:craftStepIdentity(step)})}>取消工艺</Button></>}
   </div>)}
   {trials.map(t=><div className="production-amend-row" key={t.taskId}>
    <div><strong>{craftStepLabel(t.step)} · {t.stopped?t.returned||t.execution==='内部'?'已停止':'已停止，待外发收回':t.adopted?t.received?'已采纳 · 文员已收':'已采纳 · 待文员实收':t.returned?'已回样':'试做中'}</strong>
    <small>{t.execution} · {t.instructions}{t.replace?' · 替换样':''}</small>
    {!t.stopped&&<small>{t.approvedPrice?'已批准 '+t.approvedPrice+' 元/件':'待报价或批准'} · {t.adopted?
      t.approvedPrice?'已计入当前成本':'当前报价待补齐':'未计入量产'}</small>}</div>
    {t.returned?.map((photo,i)=><a key={photo} target="_blank" rel="noreferrer"
     href={urls.apiUrl(`digital-production/sources/${source}/execution/craft-samples/${t.taskId}/photos/${photo}`)}>查看回样 {i+1}</a>)}
    {!readonly&&!t.adopted&&!t.stopped&&t.round===(sheet.roundNumber??1)&&(t.returned?
      <>{!t.replace&&lineOptions(t.taskId).options}
      <Button type="button" disabled={busy||(!t.replace&&lineOptions(t.taskId).empty)} onClick={()=>void write({action:'采纳',taskId:t.taskId,...(t.replace?{}:lineOptions(t.taskId).selection)})}>采纳</Button></>:
      <Button type="button" onClick={()=>setCheck({action:'停止试做',taskId:t.taskId})}>停止试做</Button>)}
   </div>)}
   </div>}
  </>}
  {choose!==null&&<form onSubmit={event=>{
    event.preventDefault();const data=new FormData(event.currentTarget);
    void write({action:'发起试做',workerId:data.get('worker'),step:options.find(s=>craftStepIdentity(s)===data.get('step')),
      instructions:data.get('instructions'),execution:data.get('execution'),...(choose?{replace:choose}:{})});
  }}><fieldset disabled={busy}>
   <legend>{choose?'试新样，采纳后替换原工艺':'并行试做'}</legend>
   <div className="production-amend-row">
    <label>工艺<select name="step" required>{options.map(step=><option key={craftStepIdentity(step)} value={craftStepIdentity(step)}>{craftStepLabel(step)}</option>)}</select></label>
    <label>工艺师傅<select name="worker" required><option value="">请选择</option>{workers.map(w=><option key={w.id} value={w.id}>{w.displayName}</option>)}</select></label>
    <label>制作方式<select name="execution"><option>内部</option><option>外发</option></select></label>
    <label>试做要求<input name="instructions" required maxLength={500}/></label>
   </div>
   <p>不影响板房进度。采纳后列入生产，师傅报价获批后自动计入成本。</p>
   <div className="development-actions"><Button type="submit">发给师傅</Button><Button type="button" onClick={()=>setChoose(null)}>返回</Button></div>
  </fieldset></form>}
  {check&&<fieldset disabled={busy}>
   <legend>{check.action}</legend>{cancel?.options}
   <p>{check.action==='取消工艺'?'更新当前生产和报价，已完成的工作和费用保留。':'停止后不再派后续任务，已送出的布片仍要收回。'}</p>
   <div className="development-actions"><Button type="button" disabled={cancel?.empty??false} onClick={()=>void write({...check,...cancel?.selection})}>确认{check.action}</Button>
   <Button type="button" onClick={()=>setCheck(null)}>返回</Button></div>
  </fieldset>}
  {error&&<p role="alert">{error}</p>}
 </div>;
}
