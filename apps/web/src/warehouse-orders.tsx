import {ClickableCard} from '@astryxdesign/core/ClickableCard';
import {Badge} from '@astryxdesign/core/Badge';
import {Icon} from '@astryxdesign/core/Icon';
import {Button} from '@astryxdesign/core/Button';
import {Link} from '@astryxdesign/core/Link';
import {TextInput} from '@astryxdesign/core/TextInput';
import type {WarehouseOrderPage,WarehouseOrderItem} from '@dx-rework/contracts/production-readiness';
import {useEffect,useState} from 'react';
import {createWebUrls} from '../url-contract.js';
import {digitalChildDetailHref} from './digital-detail-route.js';
import {digitalRequest} from './digital-production-api.js';
import {useForegroundWait} from './foreground-loading.js';
import {ListPagination} from './list-pagination.js';
import {OrderRushBadge} from './order-rush-badge.js';
import {useInternalReturnScroll} from './use-internal-return-scroll.js';
import type {WarehouseWorkbenchRoute} from './warehouse-workbench-route.js';
import './warehouse-orders.css';

const urls=createWebUrls(import.meta.env.BASE_URL);
const symbols={收料:'arrowDown',寄料:'arrowUp',验布:'search',预缩:'arrowsUpDown'} as const;
function WarehouseAction({name,href,hint}:{name:keyof typeof symbols;href:string|null;hint:string}){
 const body=<span className="wh-label"><Icon aria-hidden="true" icon={symbols[name]} size="lg"/><strong>{name}</strong><small>{hint}</small></span>;
 return href?<Link type="inherit" label={name} href={href}>{body}</Link>:<div aria-disabled="true">{body}</div>;
}

function Actions({row,back}:{row:WarehouseOrderItem;back:string}){
 const {resource,hasMaterials,preshrink,dispatch}=row;
 const formal=resource.kind==='order';
 const detail=(query:Record<string,string>)=>digitalChildDetailHref('/ui/digital-production?'+new URLSearchParams(query),back,urls.base);
 const receipt=hasMaterials&&row.receipts?detail({[formal?'materialOrder':'materialSource']:resource.id,warehouseReceipt:'1'}):null;
 const issue=formal?detail({bulk:resource.id,warehouseMaterials:'1',...(dispatch?{warehouseDispatchTask:dispatch.taskId}:{})}):null;
 const shrink=preshrink?detail({task:preshrink.taskId,taskView:preshrink.done?'read':'handle'}):null;
 return <section aria-label={row.number+' 仓库办理'} className="wh-actions">
  <WarehouseAction name="收料" href={receipt} hint={!receipt?'暂无采购':row.receiptComplete?'查看记录':'登记数量'}/>
  <WarehouseAction name="寄料" href={issue} hint={!formal?'待确认订单':dispatch?.done?'查看记录':'面辅料、裁片'}/>
  <WarehouseAction name="验布" href={formal&&hasMaterials?detail({bulk:resource.id,warehouseFabric:'1'}):null}
   hint={formal&&hasMaterials?'验布报告':!formal?'待确认订单':'暂无面料'}/>
  <WarehouseAction name="预缩" href={shrink} hint={!preshrink?'暂无任务':preshrink.done?'查看记录':'查看办理'}/>
 </section>;
}

export function WarehouseOrders({route,change,back}:{route:WarehouseWorkbenchRoute;change:(next:WarehouseWorkbenchRoute)=>void;back:string}){
 const [query,setQuery]=useState(route.search),[retry,reload]=useState(0);
 const [result,setResult]=useState<{key:string;data?:WarehouseOrderPage;error?:string}>();
 const path='warehouse/orders?'+new URLSearchParams({search:route.search,page:String(route.page),status:route.status});
 const key=path+':'+retry,exact=key===result?.key?result:null;
 const data=exact?.data,items=data?.items??[];
 useForegroundWait(exact?undefined:key);
 useInternalReturnScroll(Boolean(exact));
 useEffect(()=>{
  const controller=new AbortController();
  void digitalRequest<WarehouseOrderPage>(path,'GET',undefined,undefined,{signal:controller.signal})
   .then(data=>{if(!controller.signal.aborted)setResult({key,data});})
   .catch(e=>{if(!controller.signal.aborted)setResult({key,error:e instanceof Error?e.message:'仓库订单读取失败'});});
  return ()=>controller.abort();
 },[key,path]);
 const selected=items.find(item=>item.resource.id===route.focus)??items[0];
 return <>
  <form className="wh-search" onSubmit={e=>{e.preventDefault();change({...route,focus:undefined,search:query.trim(),page:1});reload(v=>v+1);}}>
   <TextInput type="search" label="搜索订单、PO 或物料" isLabelHidden placeholder="订单号、款号、PO 或物料" value={query} onChange={setQuery}/>
   <Button type="submit" label="搜索" isDisabled={query.trim().length>100}/>
  </form>
  {exact?.error&&<p role="alert">{exact.error} <Button variant="secondary" label="重新读取" type="button" onClick={()=>reload(v=>v+1)}/></p>}
  {data&&<div className="wh-orders">
   <section className="wh-list" aria-label="仓库订单">
    <div className="wh-between"><strong>{route.status==='open'?'进行中':'已完成'}的订单</strong><small>{data.total} 单</small></div>
    {!selected&&<p>{data.total?'本页暂无订单，请返回前一页。':'没有符合条件的订单。'}</p>}
    {items.map(item=>{
     const expanded=route.focus===item.resource.id,chosen=selected===item;
     return <article key={item.resource.id} data-selected={chosen} data-expanded={expanded}>
      <ClickableCard label={'打开订单 '+item.number} className="wh-order"
       onClick={()=>change({...route,focus:expanded&&window.matchMedia('(max-width:760px)').matches?undefined:item.resource.id})}>
       <div className="wh-between"><strong>{item.number} <OrderRushBadge value={item.orderRush}/></strong>
        <Icon aria-hidden="true" icon={expanded?'chevronDown':'chevronRight'}/></div>
       {item.po.length>0&&<small>{item.po.join('、')}</small>}
       <div className="wh-receipt">{item.receiptComplete!==null&&
        <Badge variant={item.receiptComplete?'success':'warning'} label={item.receiptComplete?'已收齐':'待收齐'}/>}
        <small>{item.held.length?'已留 '+item.held.join('、'):item.receipts?item.receipts+' 项物料':null}</small></div>
      </ClickableCard>
      {expanded&&<div className="wh-inline"><Actions row={item} back={back}/></div>}
     </article>;
    })}
   </section>
   {selected&&<section className="wh-side"><h2>{selected.number}</h2><p>{selected.po.join('、')}</p>
    <Actions row={selected} back={back}/>
    {selected.held.length>0&&<p>已留 {selected.held.join('、')}</p>}
   </section>}
  </div>}
  {(data?.total??0)>15||route.page>1?<ListPagination page={route.page} total={data?.total??null}
   totalPages={data?Math.max(1,Math.ceil(data.total/15)):null} busy={!exact} ariaLabel="仓库订单分页"
   onPageChange={page=>{change({...route,focus:undefined,page});}}/>:null}
 </>;
}
