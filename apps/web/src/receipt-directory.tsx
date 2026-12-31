import {useEffect,useState} from 'react';
import type {FinishingReceipt,QualityDirectoryItem} from '@dx-rework/contracts/production-readiness';
import {createWebUrls} from '../url-contract.js';
import {digitalRequest} from './digital-production-api.js';
import {feedbackFetch,feedbackJson} from './request-response-feedback.js';
import {useForegroundWait} from './foreground-loading.js';
import {useInternalReturnScroll} from './use-internal-return-scroll.js';
import {ListPagination} from './list-pagination.js';
import {digitalChildDetailHref} from './digital-detail-route.js';
import {qualityWorkbenchPath,type QualityWorkbenchRoute} from './quality-workbench-route.js';

const urls=createWebUrls(import.meta.env.BASE_URL);
type Page={total:number;items:Array<QualityDirectoryItem|FinishingReceipt>};
function target(row:FinishingReceipt|QualityDirectoryItem,route:QualityWorkbenchRoute){
 if('batchId' in row){
  const work=row.work;
  if(work&&!work.canResume)return urls.pageUrl('ui/tasks/'+work.orderId);
  const params=new URLSearchParams({receivingBatchId:row.batchId,kind:'inhouse_finishing'});
  if(!work?.wholeBatch)params.set('receiptId',row.receiptId);
  return urls.pageUrl("ui/qc/new")+'?'+params;
 }
 const source=row.source;
 if(source.kind!=='garment')throw Error('收货来源不匹配');
 const params=new URLSearchParams({closure:row.orderId,qualityReceipt:source.receiptId,qualityQuantityVersion:source.quantityVersion});
 return digitalChildDetailHref('/ui/digital-production?'+params,qualityWorkbenchPath(route,urls.base),urls.base);
}
function ReceiptRow({row,route}:{row:FinishingReceipt|QualityDirectoryItem;route:QualityWorkbenchRoute}){
 const tail='batchId' in row;
 const supplier=(tail?row.factoryName:row.supplierName)??'加工厂待核';
 const style=tail?row.styleNo:row.designStyleNo;
 const time=row.receivedAt?new Date(row.receivedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):row.receivedDate??'日期待核';
 const action=tail?row.work?row.work.canResume?'继续办理':'查看原单':'本厂做尾':
  !row.inspected?'去检查':row.hasWork?'查看进度':row.result==='problem'?'发起返工':'查看记录';
 const state=tail?row.work?((row.work.wholeBatch?'原整批 · ':'')+(row.work.kind==='inhouse_finishing'?'做尾单 ':'返工单 ')+(row.work.number??'草稿')):'待办理':
  !row.inspected?'待检查':row.hasWork?'已有原单':row.qualifiedQuantity==null?'已检查':row.result==='problem'?'问题 '+(row.quantity-row.qualifiedQuantity)+' 件':'已检查';
 return <div role="row" className="quality-row">
  <div role="cell" className="quality-style"><b>{style}</b>{!tail&&<small>{row.customerCode}</small>}</div>
  <div role="cell" className="quality-supplier">{supplier}</div>
  <div role="cell" className="quality-po">{row.poNumber??'PO 待核'} · {row.color??'颜色待核'}</div>
  <div role="cell" className="quality-time">{time}{!tail&&row.dueAt&&<small>原期限 {new Date(row.dueAt).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'})}</small>}</div>
  <div role="cell" className="quality-count">
   <b><span>实收 </span>{row.quantity} 件</b>
   <small>{state}</small>
   {!tail&&row.qualifiedQuantity!=null&&<small>合格 {row.qualifiedQuantity} 件</small>}
  </div>
  <div role="cell" className="quality-act">
   <a href={target(row,route)} data-primary={action==='本厂做尾'||action==='去检查'}>{action}</a>
  </div>
 </div>;
}
export function ReceiptDirectory({route,update}:{route:QualityWorkbenchRoute;update:(next:QualityWorkbenchRoute)=>void}){
 const [search,setSearch]=useState(route.search),[retry,setRetry]=useState(0);
 const [result,setResult]=useState<{key:string;data?:Page;error?:string}|null>(null);
 const tail=route.kind==='finishing',label=tail?'本厂做尾':'成衣到仓检查';
 const query=new URLSearchParams({page:String(route.page),status:route.status,search:route.search}).toString();
 const key=route.kind+query+':'+retry,pending=result?.key!==key,data=pending?undefined:result.data;
 useForegroundWait(pending?key:undefined);
 useInternalReturnScroll(!pending);
 useEffect(()=>{
  const abort=new AbortController(),signal=abort.signal;
  const request=tail?feedbackFetch(urls.apiUrl('rework-orders/finishing/receipts')+'?'+query,{credentials:'include',cache:'no-store',signal})
   .then(response=>feedbackJson(response,'GET',value=>value as Page)):
   digitalRequest<Page>('quality/directory/garment?'+query,'GET',undefined,undefined,{signal});
  void request.then(value=>{if(!signal.aborted)setResult({key,data:value});}).catch(reason=>{
   if(!signal.aborted)setResult({key,error:reason instanceof Error?reason.message:'无法读取收货记录'});
  });
  return()=>abort.abort();
 },[tail,query,key]);
 return <section aria-label={label+'清单'}>
  <form className="quality-search" onSubmit={event=>{event.preventDefault();setRetry(value=>value+1);update({...route,search:search.trim(),page:1});}}>
   <input type="search" aria-label="搜索款号、PO 或加工厂" placeholder="款号、PO 或加工厂" maxLength={100} value={search} onChange={event=>setSearch(event.target.value)}/>
   <select aria-label="状态" value={route.status} onChange={event=>update({...route,status:event.target.value as QualityWorkbenchRoute['status'],page:1})}>
    <option value="all">全部状态</option><option value="open">{tail?'待办理':'待检查'}</option><option value="completed">{tail?'已办理':'已检查'}</option>
   </select>
   <button type="submit">搜索</button>
  </form>
  <div className="quality-sub"><h2>{label}</h2>{data&&<span>{data.total} 笔收货</span>}</div>
  {!pending&&result.error&&<p role="alert">{result.error} <button onClick={()=>setRetry(value=>value+1)}>重试读取</button></p>}
  {data&&(data.items.length===0?<p>没有符合条件的收货记录。</p>:<div role="table" aria-label={label} className="quality-receipts">
   <div role="row" className="quality-row quality-head">
    {['款号','加工厂','PO / 颜色','收货时间','本次实收','操作'].map(name=><div role="columnheader" key={name}>{name}</div>)}
   </div>
   {data.items.map(row=><ReceiptRow key={'batchId' in row?row.receiptId:row.id} row={row} route={route}/>)}
  </div>)}
  <ListPagination page={route.page} total={data?.total??null} totalPages={data?Math.max(1,Math.ceil(data.total/15)):null} busy={pending}
   ariaLabel={label+'分页'} onPageChange={page=>update({...route,page})}/>
 </section>;
}
