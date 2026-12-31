import {InspectionStatus,WorkStatus} from './quality-status.js';
import {useEffect,useState} from 'react';
import type {FinishingReceipt,QualityDirectoryItem} from '@dx-rework/contracts/production-readiness';
import {createWebUrls} from '../url-contract.js';
import {digitalRequest} from './digital-production-api.js';
import {feedbackFetch,feedbackJson} from './request-response-feedback.js';
import {useForegroundWait} from './foreground-loading.js';
import {useInternalReturnScroll} from './use-internal-return-scroll.js';
import {ListPagination} from './list-pagination.js';
import {GarmentOriginalRework,garmentDraftPath} from './garment-original-rework.js';
import {receiptTime,garmentStyleSrc} from './garment-receipt-card.js';
import {garmentReceiptPath,qualityWorkbenchPath,type QualityWorkbenchRoute} from './quality-workbench-route.js';

const urls=createWebUrls(import.meta.env.BASE_URL);
type Page={total:number;items:Array<QualityDirectoryItem|FinishingReceipt>};
export function receiptAction(row:FinishingReceipt|QualityDirectoryItem){
 const work=row.work;
 if('batchId' in row)return work?work.canResume?'继续办理':'查看原单':'本厂做尾';
 if(!row.inspected&&row.canRecord!==false)return '去检查';
 if(work)return work.canResume&&work.kind==='qc_rework'?'继续办理':'查看进度';
 if(row.result==='problem'&&row.canInitiate&&row.eventId)return '发起返工';
 return '查看记录';
}
export function ReceiptRow({row,route}:{row:FinishingReceipt|QualityDirectoryItem;route:QualityWorkbenchRoute}){
 const tail='batchId' in row,work=row.work;
 const back=qualityWorkbenchPath(route,urls.base);
 const supplier=(tail?row.factoryName:row.supplierName)??'加工厂待核';
 const style=tail?row.styleNo:row.styleNo??row.designStyleNo;
 const time=receiptTime(row);
 const source=!tail&&row.source.kind==='garment'?row.source:null;
 const image=tail?row.sourceImageAttachmentId&&urls.apiUrl(`digital-production/quality/garment/receipts/${row.receiptId}/style/${row.sourceImageAttachmentId}`):source&&garmentStyleSrc(row.styleImageUrl,source.receiptId);
 const detail=!tail&&source?garmentReceiptPath(source.receiptId,source.quantityVersion,urls.base,back,row.orderId||undefined):'';
 const action=receiptAction(row);
 const finishing=tail?urls.pageUrl("ui/qc/new")+'?'+new URLSearchParams({receivingBatchId:row.batchId,kind:'inhouse_finishing',returnTo:back,
   ...(!work?.wholeBatch?{receiptId:row.receiptId}:{})}):'';
 const href=work&&(action==='查看原单'||action==='查看进度')?
  urls.pageUrl('ui/tasks/'+work.orderId)+'?'+new URLSearchParams({returnTo:back}):
  tail?finishing:work&&action==='继续办理'?garmentDraftPath(work.orderId,back):detail;
 return <div role="row" className="quality-row">
  <div role="cell" className="quality-style">
   {image&&<a href={image} target="_blank" rel="noreferrer"><img loading="lazy" src={image} alt="查看款图"/></a>}
   <div><b>{row.poNumber??style??'PO 待核'}</b>
    <small>{row.color??'颜色待核'}{!tail&&row.receiptNumber?` · 第 ${row.receiptNumber} 笔`:''}</small>
    {style&&style!==row.poNumber&&<small>{style}</small>}{!tail&&row.customerCode&&<small>{row.customerCode}</small>}
   </div>
  </div>
  <div role="cell" className="quality-supplier">{supplier}</div>
  <div role="cell" className="quality-time">{time}
   {!tail&&row.dueAt&&<small>原期限 {new Date(row.dueAt).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'})}</small>}
   {work&&<small>{work.wholeBatch?'原整批 · ':''}{work.kind==='inhouse_finishing'?'做尾单 ':'返工单 '}{work.number??'草稿'}</small>}
   {!tail&&row.inspected&&row.result&&<small>{row.result==='passed'?'合格':'不合格'}{row.qualifiedQuantity!=null&&` · 合格 ${row.qualifiedQuantity} 件`}</small>}
  </div>
  <div role="cell" className="quality-count"><b><span>实收 </span>{row.quantity} 件</b></div>
  <div role="cell" className="quality-state">{tail?<WorkStatus stage={work?.stage}/>:<InspectionStatus row={row}/>}</div>
  <div role="cell" className="quality-act">
   {action==='发起返工'&&!tail&&source&&row.eventId?
    <GarmentOriginalRework key={row.eventId} source={{receiptId:source.receiptId,quantityVersion:source.quantityVersion,eventId:row.eventId,orderId:row.orderId||null}} back={back}/>:
    <a href={href} data-primary={action==='本厂做尾'||action==='去检查'}>{action}</a>}
   {!tail&&action!=='查看记录'&&action!=='去检查'&&<a className="garment-detail-link" href={detail}>查看记录</a>}
  </div>
 </div>;
}
export function ReceiptDirectory({route,update}:{route:QualityWorkbenchRoute;update:(next:QualityWorkbenchRoute)=>void}){
 const [notice,setNotice]=useState('');
 useEffect(()=>{
  const key='garment-result:'+window.location.pathname+window.location.search;
  try{
   const message=sessionStorage.getItem(key);
   if(message){setNotice(message);sessionStorage.removeItem(key);}
  }catch{/* 不依赖浏览器缓存 */}
 },[]);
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
  {notice&&<div className="garment-notice" role="status">{notice}</div>}
  <form className="quality-search" onSubmit={event=>{event.preventDefault();setRetry(value=>value+1);update({...route,search:search.trim(),page:1});}}>
   <input type="search" aria-label="搜索款号、PO 或加工厂" placeholder="款号、PO 或加工厂" maxLength={100} value={search} onChange={event=>setSearch(event.target.value)}/>
   <select aria-label="状态" value={route.status} onChange={event=>update({...route,status:event.target.value as QualityWorkbenchRoute['status'],page:1})}>
    <option value="all">全部状态</option><option value="open">{tail?'待办理':'待检查'}</option><option value="completed">{tail?'已办理':'已检查'}</option>
   </select>
   <button type="submit">搜索</button>
  </form>
  {data&&<div className="quality-sub"><span>{data.total} 笔收货</span></div>}
  {!pending&&result.error&&<p role="alert">{result.error} <button onClick={()=>setRetry(value=>value+1)}>重试读取</button></p>}
  {data&&(data.items.length===0?<p>没有符合条件的收货记录。</p>:<div role="table" aria-label={label} className="quality-receipts garment-list">
   <div role="row" className="quality-row quality-head">
    {['款号 / 颜色','加工厂','收货时间','实收','状态','操作'].map(name=><div role="columnheader" key={name}>{name}</div>)}
   </div>
   {data.items.map(row=><ReceiptRow key={'batchId' in row?row.receiptId:row.id} row={row} route={route}/>)}
  </div>)}
  <ListPagination page={route.page} total={data?.total??null} totalPages={data?Math.max(1,Math.ceil(data.total/15)):null} busy={pending}
   ariaLabel={label+'分页'} onPageChange={page=>update({...route,page})}/>
 </section>;
}
