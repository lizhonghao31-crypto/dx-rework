import {InspectionStatus} from './quality-status.js';
import {useEffect,useState} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {Selector} from '@astryxdesign/core/Selector';
import {TextInput} from '@astryxdesign/core/TextInput';
import type {QualityDirectoryItem} from '@dx-rework/contracts/production-readiness';
import {FactoryQcReports} from './factory-qc-report.js';
import {receiptTime} from './garment-receipt-card.js';
import {digitalRequest} from './digital-production-api.js';
import {digitalChildDetailHref} from './digital-detail-route.js';
import {useForegroundWait} from './foreground-loading.js';
import {ListPagination} from './list-pagination.js';
import {useInternalReturnScroll} from './use-internal-return-scroll.js';
import {garmentReceiptPath,qualityWorkbenchPath,type QualityWorkbenchRoute} from './quality-workbench-route.js';
type Page={page:number;total:number;items:QualityDirectoryItem[]};
function qualityEntry(row:QualityDirectoryItem,route:QualityWorkbenchRoute){
 const {source}=row,base=import.meta.env.BASE_URL;
 if(source.kind==='factory')return '';
 if(source.kind==='garment')return garmentReceiptPath(source.receiptId,source.quantityVersion,base,qualityWorkbenchPath(route,base),row.orderId||undefined);
 const params=new URLSearchParams({factory:row.orderId,factoryAction:'qc',qualityReturn:source.returnFactId,
  qualityStep:source.stepRef??'original',qualityTask:source.taskId,line:source.lineId});
 return digitalChildDetailHref('/ui/digital-production?'+params,qualityWorkbenchPath(route,base),base);
}
export function QualityDirectoryTable({route,update}:{route:QualityWorkbenchRoute;update:(next:QualityWorkbenchRoute)=>void}){
 const [search,setSearch]=useState(route.search),[retry,setRetry]=useState(0);
 const [data,setData]=useState<{key:string;page:Page}|null>(null),[failure,setFailure]=useState<{key:string;message:string}|null>(null);
 const path=`quality/directory/${route.kind}?`+new URLSearchParams({page:String(route.page),status:route.status,search:route.search});
 const key=path+':'+retry,exact=data?.key===key?data.page:null,error=failure?.key===key?failure.message:'',pending=!exact&&!error;
 useForegroundWait(pending?key:undefined);
 useInternalReturnScroll(Boolean(exact||error));
 useEffect(()=>{
  const abort=new AbortController();
  void digitalRequest<Page>(path,'GET',undefined,undefined,{signal:abort.signal}).then(page=>{
   if(!abort.signal.aborted)setData({key,page});
  }).catch(reason=>{if(!abort.signal.aborted)setFailure({key,message:reason instanceof Error?reason.message:'无法读取原加工检查'});});
  return()=>abort.abort();
 },[path,key]);
 return <section aria-label={route.kind==='craft'?'工艺回仓质检原任务':route.kind==='garment'?'成衣到仓检查清单':'驻厂 QC 报告清单'}>
  <form className="pattern-actions" onSubmit={e=>{e.preventDefault();if(search.trim().length<=100)update({...route,search:search.trim(),page:1});}}>
   <TextInput label="搜索订单ID、PO、客户或加工厂" value={search} onChange={setSearch}/>
   <Button type="submit" label="搜索" isDisabled={search.trim().length>100}/>
   <Selector label="检查状态" value={route.status} options={[{value:'open',label:'待检查'},{value:'completed',label:'已检查'}]}
    onChange={value=>update({...route,status:value==='completed'?'completed':'open',page:1})}/>
  </form>
  {error&&<p role="alert">{error} <Button label="重试读取" variant="secondary" onClick={()=>setRetry(value=>value+1)}/></p>}
  {exact&&(exact.items.length===0?<p>没有符合条件的检查记录。</p>:route.kind==='factory'?<FactoryQcReports rows={exact.items}/>:<div className="quality-receipts" role="table" aria-label="检查批次">
   <div role="row" className="quality-row quality-head">
    {['订单ID / 客户','PO / 加工厂',route.kind==='craft'?(exact.items.some(row=>row.qualifiedQuantity!==null)?'本批 / 合格':'本批数量'):'本批数量 / 有效合格','原期限','结果','办理'].map(label=><div role="columnheader" key={label}>{label}</div>)}
   </div>
   {exact.items.map(row=>{
    const unit=row.source.kind==='craft'?'片':'件';
    return <div role="row" className="quality-row" key={row.id}>
     <div role="cell" className="quality-style">{row.designStyleNo??'待核'}<small>{row.customerCode??'客户待核'}</small></div>
     <div role="cell" className="quality-po">{row.poNumber??'待核'}<small>{row.supplierName??'加工厂待核'}</small></div>
     <div role="cell" className="quality-count">{row.source.kind==='craft' && row.qualifiedQuantity===null
      ? <b><span>本批 </span>{row.quantity} 片</b>
      : <b><span>本批 / 合格 </span>{row.quantity} {unit} / {row.qualifiedQuantity===null?'待核':row.qualifiedQuantity+' '+unit}</b>}</div>
     <div role="cell" className="quality-time">
      {row.source.kind==='craft'&&<div>第 {row.receiptNumber} 批 · 回仓 {receiptTime(row)}</div>}
      原期限 {row.dueAt?new Date(row.dueAt).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'}):'待核'}</div>
     <div role="cell" className="quality-supplier"><InspectionStatus row={row}/></div>
     <div role="cell" className="quality-act"><a data-primary={!row.inspected} href={qualityEntry(row,route)}>{row.inspected?'查看原检查':'办理本批检查'}</a></div>
    </div>;
   })}
  </div>)}
  <ListPagination page={route.page} total={exact?.total??null} totalPages={exact?Math.max(1,Math.ceil(exact.total/15)):null} busy={pending}
   ariaLabel="加工检查分页" onPageChange={page=>update({...route,page})}/>
 </section>;
}
