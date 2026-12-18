import {useEffect,useRef,useState} from 'react';
import {Button} from '@dx-rework/ui';
import type {InstructionDocument,InstructionSheet} from '@dx-rework/contracts/production-instruction';
import {basis,equal,mergeInstruction,type Choice} from './instruction-merge.js';

type Change={before:InstructionDocument;latest:InstructionSheet};
export function useInstructionUpdates(orderId:string,enabled:boolean,read:()=>Promise<InstructionSheet>,receive:(next:InstructionSheet)=>void,failed:(reason:unknown)=>void){
 const channel=useRef<BroadcastChannel|null>(null);
 const state=useRef({enabled,read,receive,failed});state.current={enabled,read,receive,failed};
 const [pending,setPending]=useState<Change|null>(null);
 const [warning,setWarning]=useState('');
 const [request,check]=useState(0);
 useEffect(()=>{
  let stopped=false,running=false;
  const stream=typeof BroadcastChannel==='function'?new BroadcastChannel('dx-instruction-'+orderId):null;
  channel.current=stream;
  const refresh=async()=>{
   if(stopped||running||!state.current.enabled||document.hidden)return;
   running=true;
   try{
    const next=await state.current.read();
    if(!stopped&&state.current.enabled){setWarning('');state.current.receive(next);}
   }catch(reason){
    if(!stopped&&state.current.enabled){setWarning('最新资料尚未读到，本页输入已保留。');state.current.failed(reason);}
   }finally{running=false;}
  };
  const timer=window.setInterval(refresh,45000);
  if(stream)stream.onmessage=refresh;
  document.addEventListener('visibilitychange',refresh);
  window.addEventListener('focus',refresh);window.addEventListener('online',refresh);
  if(request)void refresh();
  return ()=>{
   stopped=true;clearInterval(timer);stream?.close();channel.current=null;
   document.removeEventListener('visibilitychange',refresh);
   window.removeEventListener('focus',refresh);window.removeEventListener('online',refresh);
  };
 },[orderId,request]);
 return {pending,setPending,warning,check:()=>check(n=>n+1),notify:()=>channel.current?.postMessage('changed')};
}
function text(value:unknown):string {
 if(value===undefined)return '已删除';
 if(value===null||value==='')return '空白';
 if(Array.isArray(value))return value.map(text).join(' / ');
 if(typeof value==='object')return Object.entries(value).filter(([k])=>k!=='id').map(([,v])=>text(v)).join(' · ');
 return String(value);
}
export function InstructionChanges({pending,current,local,apply}:{pending:Change;current:InstructionSheet;local:InstructionDocument;apply:(document:InstructionDocument)=>void}){
 const [choices,setChoices]=useState<Record<string,Choice>>({});
 const {latest,before}=pending;
 const result=mergeInstruction(before,local,latest.document,choices,latest);
 return <section className="instruction-notice" aria-label="核对最新制单">
  <strong>制单已更新到第 {latest.version} 版，本页修改已保留</strong>
  <p>{result.conflicts.length?'只需选择两边都改动的内容。':'订单或来源有更新，请核对后继续。'}</p>
  {!equal(current.order.lines,latest.order.lines)&&<div>
   <strong>订单行变更</strong>
   {latest.order.lines.map(line=>{
    const old=current.order.lines.find(l=>l.lineId===line.lineId);
    if(equal(old,line))return null;
    return <p key={line.lineId}>{line.poNumber} / {line.color} · 客户交期 {old?.customerDeliveryDate||'—'} → {line.customerDeliveryDate||'—'} · 工厂交期 {old?.factoryDeliveryDate||'—'} → {line.factoryDeliveryDate||'—'} · 数量 {text(old?.sizes)} → {text(line.sizes)}</p>;
   })}
   {current.order.lines.filter(old=>!latest.order.lines.some(l=>l.lineId===old.lineId)).map(line=><p key={line.lineId}>原订单行已移除 {line.poNumber} / {line.color}</p>)}
  </div>}
  {current.latestSourceRound!==latest.latestSourceRound&&<p>开发资料 第 {current.latestSourceRound} 轮 → 第 {latest.latestSourceRound} 轮</p>}
  {current.patternRevision!==latest.patternRevision&&<p>纸样用量已更新，请核对单件用量。</p>}
  {!equal(current.technicalSizeTable,latest.technicalSizeTable)&&<p>技术尺寸表已更新，请核对尺寸。</p>}
  {result.conflicts.map(row=><div key={row.key} className="instruction-source-comparison">
   <div><strong>{row.label}</strong><p>原值 {text(row.was)}</p></div>
   {(['local','remote'] as const).map(choice=><label key={choice}>
    <input type="radio" name={row.key} checked={choices[row.key]===choice} onChange={()=>setChoices({...choices,[row.key]:choice})}/>
    {choice==='local'?'保留我的':'采用最新'} <p>{text(row[choice])}</p>
   </label>)}
  </div>)}
  <Button type="button" disabled={result.conflicts.some(row=>!choices[row.key])} onClick={()=>apply(result.document)}>核对后继续</Button>
 </section>;
}
export const changed=(current:InstructionSheet,next:InstructionSheet)=>!equal(basis(current),basis(next));
