import './accessory-stock.css';
import {Button} from '@astryxdesign/core/Button';
import {TextArea} from '@astryxdesign/core/TextArea';
import {acceptanceInputNow} from './acceptance-business-time.js';
import {useState} from 'react';
import type {BulkMaterialsDispatch,BulkPreparationSheet} from '@dx-rework/contracts/bulk-preparation';
import {Selector} from '@astryxdesign/core/Selector';
import {TextInput} from '@astryxdesign/core/TextInput';
import {designerAstryxCss} from './designer-astryx.js';
export function BulkMaterialsPanel({sheet,busy,readonly,save,initiallyOpen:shipping=false}:{
 sheet:BulkPreparationSheet;busy:boolean;readonly:boolean;save:(path:string,input:unknown)=>Promise<boolean>;initiallyOpen?:boolean;
}){
 const [note,setNote]=useState('');
 const [selected,setSelected]=useState<Record<string,string>>({});
 const [inputs,setInputs]=useState<Record<string,string>>({}),[error,setError]=useState<string|null>(null);
 const m=sheet.materials;if(!m||!m.items.length&&!m.history.length)return null;
 const lotKey=(id:string,scope:string,ref:{recordId:string;version:number;quantityRowKey?:string|undefined})=>JSON.stringify([id,scope,ref.recordId,ref.version,ref.quantityRowKey??null]);
 const optionKey=(item:{lineId:string|null;scopeRef:string})=>JSON.stringify([item.lineId,item.scopeRef]);
 const selectedScope=(item:typeof m.items[number])=>item.issueOptions?.find(option=>optionKey(option)===selected[item.id])??(item.issueOptions?.length===1?item.issueOptions[0]:undefined);
 const available=m.items.some(i=>!i.issueOptions||i.issueOptions.some(option=>Number(option.remaining)>0&&option.lots.some(lot=>Number(lot.remaining.quantity)>0)));
 const entered=m.items.some(i=>{
  if(!i.issueOptions)return Number(inputs[i.id])>0;
  const option=selectedScope(i);
  return option&&Number(option.remaining)>0&&option.lots.some(lot=>Number(lot.remaining.quantity)>0&&Number(inputs[lotKey(i.id,optionKey(option),lot.receipt)])>0);
 });
 const materialLabel=m.items.some(item=>item.kind==='fabric')?'面辅料':'辅料';
 const itemClass=shipping?'bulk-fabric-fields shipping-item':'bulk-fabric-fields';
 const entry=m.canDispatch&&!readonly&&<form className={shipping?'shipping-form':undefined} onSubmit={e=>{
  e.preventDefault();const f=new FormData(e.currentTarget);let badQuantity=false;
  const items:BulkMaterialsDispatch['items']=m.items.flatMap(i=>{
   if(!i.issueOptions)return Number(f.get(i.id))>0?[{materialId:i.id,quantity:Number(f.get(i.id)),unit:String(f.get(`unit:${i.id}`)??'')}]:[];
   const option=selectedScope(i);if(!option)return [];
   const allocations=option.lots.flatMap(lot=>{
    const input=inputs[lotKey(i.id,optionKey(option),lot.receipt)]?.trim()??'';
    if(input&&!/^(?:0|[1-9][0-9]{0,7})(?:\.[0-9]{1,6})?$/.test(input))badQuantity=true;
    return Number(input)>0?[{receipt:lot.receipt,quantity:input}]:[];
   });
   if(!allocations.length)return [];
   const quantity=allocations.reduce((sum,lot)=>sum+Math.round(Number(lot.quantity)*1_000_000),0)/1_000_000;
   return [{materialId:i.id,quantity,unit:option.unit,scope:{scopeRef:option.scopeRef,lineId:option.lineId,allocations}}];
  });
  if(badQuantity){setError('请填写正确的实际发出数量，最多六位小数。');return;}
  if(!items.length){setError('请先填写可发批次的实际发出数量。');return;}
  setError(null);
  void save('/materials-dispatch',{instructionVersion:m.instructionVersion,supplierId:m.supplierId,occurredAt:new Date(`${String(f.get('at'))}+08:00`).toISOString(),note:String(f.get('note')??''),items})
   .then(saved=>{if(saved){setInputs({});setNote('');}});
 }}><fieldset disabled={busy}><legend>本次实际发出</legend>{m.items.map(i=>{
  if(!i.issueOptions)return <div key={i.id} className={itemClass}><label>{i.name} · {i.materialColor} · {i.specification}<input type="number" name={i.id} min="0" step="any" value={inputs[i.id]??'0'} onChange={event=>setInputs({...inputs,[i.id]:event.target.value})}/></label><label>单位<input name={`unit:${i.id}`} maxLength={20}/></label></div>;
  const option=selectedScope(i);
  return <div key={i.id} className={itemClass}><span><strong>{i.name}</strong> {[i.materialColor,i.specification].filter(Boolean).join(' · ')}</span>
   {!i.issueOptions.length&&<small>有效收料批次或采用数量待核，暂不能发出。</small>}
   {i.issueOptions.length>1&&<Selector label={`${i.name} 发料范围`} value={option?optionKey(option):''} options={i.issueOptions.map(row=>({value:optionKey(row),label:row.poLabel}))}
    onChange={value=>setSelected(current=>({...current,[i.id]:value}))} isDisabled={busy}/>}
   {option&&<div key={optionKey(option)}><small>{option.poLabel} · 采用需用 {option.required} {option.unit} · 本范围可发 {option.remaining} {option.unit}</small>
    {option.lots.filter(lot=>Number(lot.remaining.quantity)>0).map((lot,index)=>{const key=lotKey(i.id,optionKey(option),lot.receipt);return <div key={key}>
     {shipping&&<small>{option.scopeRef.startsWith('stock:')?'库存批次':'收料批次'} {lot.receipt.recordId.slice(0,8)} / {lot.receipt.version} · {new Date(lot.occurredAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</small>}
     <TextInput
     label={`${lot.receipt.quantityRowKey?`原收布明细 ${index+1}`:`第 ${lot.receipt.version} 批`}实际发出（${option.unit}，本批可用 ${lot.remaining.quantity}）`} inputMode="decimal" value={inputs[key]??''}
     isDisabled={busy||option.remaining==='0'} onChange={value=>setInputs(current=>({...current,[key]:value}))}/></div>;})}
   </div>}
  </div>;
 })}
 <label className={shipping?'shipping-time':undefined}>实际时间（北京时间）<input name="at" type="datetime-local" required
  key={m.history.length} step="0.001" defaultValue={shipping?new Date(acceptanceInputNow().getTime()+8*3600000).toISOString().slice(0,19):undefined}/></label>
 {shipping?<TextArea label="说明（选填）" value={note} onChange={setNote} htmlName="note" maxLength={1000} rows={2} isDisabled={busy}/>
  :<label>说明<textarea name="note" maxLength={1000} rows={2}/></label>}
 {!available&&<p role="status">暂无可发明细，请核对收料、验布和剩余可发数量。</p>}
 <Button type="submit" label={`保存${materialLabel}发出`} isDisabled={!available||!entered||busy}/>
 </fieldset></form>;
 const history=m.history.map(h=><div key={h.eventId}><p>{new Date(h.occurredAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})} · {h.operatorName} · {h.items.map(i=>`${i.name} ${i.quantity}${i.unit}`).join('；')} {h.note}</p>
  {m.returns?.filter(row=>row.eventId===h.eventId).map(row=><div className={shipping?'shipping-returns':'stock-return'} key={row.issueId}>
   <span>{row.name} · 批次 {row.batch} · 已退 {row.returned} · 可退 {row.remaining} {row.unit}</span>
   {!readonly&&Number(row.remaining)>0&&<>
    <TextInput label="本次实收可用" inputMode="decimal" value={inputs[row.issueId]??''} isDisabled={busy}
     onChange={value=>setInputs(old=>({...old,[row.issueId]:value}))}/>
    <Button type="button" label="登记退回" variant="secondary" isDisabled={busy||!(Number(inputs[row.issueId])>0)||Number(inputs[row.issueId])>Number(row.remaining)}
     onClick={()=>void save('/stock-return',{issueId:row.issueId,expectedRemaining:row.remaining,quantity:inputs[row.issueId]}).then(ok=>{if(ok)setInputs(old=>({...old,[row.issueId]:''}));})}/></>}
  </div>)}
 </div>);
 const warning=error&&<p role="alert">{error}</p>;
 const title=`${materialLabel}发出记录 · ${m.history.length} 次`;
 if(shipping)return <>{warning}{entry}{history.length>0&&<section className="shipping-history"><h3>{title}</h3>{history}</section>}</>;
 return <details className="bulk-fabric-panel dx-designer-astryx"><summary>{title}</summary>
  <style>{designerAstryxCss}</style><p>当前加工厂：{m.supplierName??'待批准'}。发出不代表工厂已收到。</p>
  {warning}{entry}{history}
 </details>;
}
