import {Button} from '@astryxdesign/core/Button';
import {useEffect,useState} from 'react';
import type {WarehouseReceiptContinuation,WarehouseReceiptContinuationPage,WarehouseReceiptWorkItem} from '@dx-rework/contracts/production-readiness';
import {DigitalReadFailure} from './digital-read-failure.js';
import {digitalRequest} from './digital-production-api.js';

const showBeijing=(stamp:string)=>new Date(Date.parse(stamp)+8*3600000).toISOString().slice(0,19).replace('T',' ');

export function WarehouseReceiptContinuationSection({base,item,revision,disabled,onResume}:{base:string;item:WarehouseReceiptWorkItem;
 revision:number;disabled:boolean;onResume:(row:WarehouseReceiptContinuation)=>void}){
 const [cursors,setCursors]=useState<(string|null)[]>([null]);
 const [result,setResult]=useState<{readId:string;page:WarehouseReceiptContinuationPage}|{readId:string;error:Error}|null>(null);
 const [retry,setRetry]=useState(0);
 const {materialId,lineId,scopeRef}=item,generation=item.cutover?.generation;
 const cursor=cursors.at(-1)??null,readId=JSON.stringify([base,materialId,lineId,scopeRef,cursor,revision,generation,retry]);
 const current=result?.readId===readId?result:null;
 const page=current&&'page' in current?current.page:null,error=current&&'error' in current?current.error:null;
 useEffect(()=>{
  const controller=new AbortController(),input=new URLSearchParams({materialId,lineId:lineId??'shared',scopeRef});
  if(cursor)input.set('cursor',cursor);
  void digitalRequest<WarehouseReceiptContinuationPage>(`${base}/warehouse-receipt-work?${input}`,'GET',undefined,undefined,{signal:controller.signal})
   .then(value=>{
    if(controller.signal.aborted)return;
    if(cursor&&!value.items.length){setCursors(prior=>prior.at(-1)===cursor?prior.slice(0,-1):prior);return;}
    setResult({readId,page:value});
   }).catch(reason=>{if(!controller.signal.aborted)setResult({readId,error:reason instanceof Error?reason:new Error('原未过账收布读取失败')});});
  return()=>controller.abort();
 },[base,materialId,lineId,scopeRef,cursor,readId]);
 if(page&&!page.items.length&&cursors.length===1)return null;
 return <section aria-label="原未过账收布">
  <h3>原未过账收布</h3>
  {error&&<DigitalReadFailure error={error} onRetry={()=>setRetry(n=>n+1)} retryLabel="重试读取待续办"/>}
  {!page&&!error&&<p role="status">正在读取本物料待续办…</p>}
  {page?.items.map(request=><div key={`${request.resource.kind}:${request.resource.id}:${request.key}:${request.rowIndex}`}>
   <p>{request.occurredAt?showBeijing(request.occurredAt):'实际时间待核'} · {request.note}
    {request.row&&` · 原第 ${request.rowIndex+1} 行 ${request.row.name} ${request.row.quantity} ${request.row.unit}`}</p>
   <Button type="button" label={request.quantityCount>1?`继续原第 ${request.rowIndex+1} 行`:'继续这笔原提交'} variant="secondary"
    isDisabled={disabled} onClick={()=>onResume(request)}/>
  </div>)}
  {(cursors.length>1||page?.nextCursor)&&<div className="development-technical-actions" aria-label="待续办分页">
   <Button type="button" label="上一页待续办" variant="secondary" isDisabled={disabled||cursors.length===1}
    onClick={()=>setCursors(prior=>prior.slice(0,-1))}/>
   <span>第 {cursors.length} 页</span>
   <Button type="button" label="下一页待续办" variant="secondary" isDisabled={disabled||!page?.nextCursor}
    onClick={()=>{if(page?.nextCursor)setCursors(prior=>prior.at(-1)===cursor?[...prior,page.nextCursor]:prior);}}/>
  </div>}
 </section>;
}
