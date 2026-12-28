import {ClickableCard} from '@astryxdesign/core/ClickableCard';
import {Icon} from '@astryxdesign/core/Icon';
import {Button} from '@astryxdesign/core/Button';
import {Link} from '@astryxdesign/core/Link';
import {TextInput} from '@astryxdesign/core/TextInput';
import type {WarehouseOrderPage,WarehouseOrderItem} from '@dx-rework/contracts/production-readiness';
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode,type SVGProps} from 'react';
import {createWebUrls} from '../url-contract.js';
import {digitalChildDetailHref} from './digital-detail-route.js';
import {digitalRequest} from './digital-production-api.js';
import {useForegroundWait} from './foreground-loading.js';
import {ListPagination} from './list-pagination.js';
import {OrderRushBadge} from './order-rush-badge.js';
import {useInternalReturnScroll} from './use-internal-return-scroll.js';
import {warehouseWorkbenchPath,type WarehouseWorkbenchRoute} from './warehouse-workbench-route.js';
import {registerSessionInvalidator} from './auth-session.js';
import {WarehouseOrderContext} from './warehouse-form.js';
import './warehouse-orders.css';

const urls=createWebUrls(import.meta.env.BASE_URL);
// The approved warehouse pictograms, passed through AstrYX's SVG component API.
function warehouseIcon(path:string){
 return function WarehouseIcon(props:SVGProps<SVGSVGElement>){
  return <svg {...props} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
   <path d={path}/>
  </svg>;
 };
}
const symbols={
 收料:warehouseIcon('M12 2v12m-5-5 5 5 5-5M3 14v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5'),
 寄料:warehouseIcon('M12 14V2m-5 5 5-5 5 5M3 14v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5'),
 验布:warehouseIcon('M17.5 10a7.5 7.5 0 1 0-15 0 7.5 7.5 0 0 0 15 0M16 16l5 5M6.7 10l2.25 2.2 4.15-4.6'),
 预缩:warehouseIcon('M3 3l6 6M9 4v5H4M21 3l-6 6M15 4v5h5M3 21l6-6M4 15h5v5M21 21l-6-6M15 20v-5h5')
};
function WarehouseAction({name,href,hint}:{name:keyof typeof symbols;href:string|null;hint:string}){
 const body=<span className="wh-label"><Icon aria-hidden="true" icon={symbols[name]} size="lg"/><strong>{name}</strong><small>{hint}</small></span>;
 return href?<Link type="inherit" label={name} href={href}>{body}</Link>:<div aria-disabled="true">{body}</div>;
}

function OrderLines({item}:{item:WarehouseOrderItem}){
 if(!item.po.length)return null;
 const po=item.po.join('、');
 return <small className="wh-po" title={po}>{item.colors?.length?
  item.colors.map(row=>[row.color,row.quantity+' 件'].filter(Boolean).join(' ')).join(' · '):po}</small>;
}

function Actions({row,back}:{row:WarehouseOrderItem;back:string}){
 const {resource,hasMaterials,preshrink,dispatch}=row;
 const formal=resource.kind==='order';
 const detail=(query:Record<string,string>)=>digitalChildDetailHref('/ui/digital-production?'+new URLSearchParams(query),back,urls.base);
 const receipt=hasMaterials&&(row.receipts||row.hasReceiptHistory)?detail({[formal?'materialOrder':'materialSource']:resource.id,warehouseReceipt:'1'}):null;
 const issue=formal?detail({bulk:resource.id,warehouseMaterials:'1',...(dispatch?{warehouseDispatchTask:dispatch.taskId}:{})}):null;
 const shrink=preshrink?detail({task:preshrink.taskId,taskView:preshrink.done?'read':'handle'}):null;
 return <section aria-label={row.number+' 仓库办理'} className="wh-actions">
  <WarehouseAction name="收料" href={receipt} hint={!receipt?'暂无采购':row.receipts?'登记或查看':'查看记录'}/>
  <WarehouseAction name="寄料" href={issue} hint={!formal?'待确认订单':dispatch?.done?'查看记录':'登记或查看'}/>
  <WarehouseAction name="验布" href={formal&&hasMaterials?detail({bulk:resource.id,warehouseFabric:'1'}):null}
   hint={formal&&hasMaterials?'验布报告':!formal?'待确认订单':'暂无面料'}/>
  <WarehouseAction name="预缩" href={shrink} hint={!preshrink?'暂无任务':preshrink.done?'查看记录':'查看办理'}/>
 </section>;
}

// Keep only the last list's scroll coordinates, never order data or drafts.
let lastPosition:{path:string;list:number;mobile:number}|undefined;
registerSessionInvalidator(()=>{lastPosition=undefined;});

export function WarehouseOrders({route,change,children}:{route:WarehouseWorkbenchRoute;change:(next:WarehouseWorkbenchRoute)=>void;children?:ReactNode}){
 const [query,setQuery]=useState(route.search),[retry,reload]=useState(0);
 const [result,setResult]=useState<{key:string;data?:WarehouseOrderPage;error?:string}>();
 const path='warehouse/orders?'+new URLSearchParams({search:route.search,page:String(route.page),status:route.status});
 const key=path+':'+retry,exact=key===result?.key?result:null;
 const data=exact?.data,items=data?.items??[];
 const list=useRef<HTMLElement>(null);
 useForegroundWait(exact||children?undefined:key);
 useInternalReturnScroll(Boolean(exact&&!children));
 useLayoutEffect(()=>{
  const element=list.current;
  if(!element||!data||lastPosition?.path!==path)return;
  if(window.matchMedia('(max-width:760px)').matches){
   if(!children&&route.focus)window.scrollTo(0,lastPosition.mobile);
  }else element.scrollTop=lastPosition.list;
 },[data,path,children,route.focus]);
 const remember=()=>{
  if(!list.current)return;
  const mobile=window.matchMedia('(max-width:760px)').matches;
  if(mobile&&children)return;
  lastPosition={path,list:mobile?0:list.current.scrollTop,mobile:mobile?window.scrollY:0};
 };
 useEffect(()=>{
  const controller=new AbortController();
  void digitalRequest<WarehouseOrderPage>(path,'GET',undefined,undefined,{signal:controller.signal})
   .then(data=>{if(!controller.signal.aborted)setResult({key,data});})
   .catch(e=>{if(!controller.signal.aborted)setResult({key,error:e instanceof Error?e.message:'仓库订单读取失败'});});
  return ()=>controller.abort();
 },[key,path]);
 useEffect(()=>{
  const search=query.trim();
  if(search===route.search||search.length>100)return;
  const timer=window.setTimeout(()=>change({...route,focus:undefined,search,page:1}),350);
  return ()=>window.clearTimeout(timer);
 },[change,query,route]);
 const selected=items.find(item=>item.resource.id===route.focus)??(children?undefined:items[0]);
 const back=warehouseWorkbenchPath({...route,focus:selected?.resource.id},urls.base);
 // The right pane stays mounted even if a search returns zero results or fails.
 const [opened,setOpened]=useState<WarehouseOrderItem>();
 useEffect(()=>{if(children&&selected)setOpened(selected);},[children,selected]);
 return <>
  <form className="wh-search" onSubmit={e=>{e.preventDefault();change({...route,focus:undefined,search:query.trim(),page:1});reload(v=>v+1);}}>
   <TextInput type="search" enterKeyHint="search" label="搜索订单、PO 或物料" isLabelHidden placeholder="搜索订单号、款号、PO 或物料" value={query} onChange={setQuery}/>
   <Button type="submit" label="搜索" variant="ghost" isIconOnly icon={<Icon icon="search" size="lg"/>} isDisabled={query.trim().length>100}/>
  </form>
  <div className="wh-orders" onClickCapture={remember}>
   <section ref={list} className="wh-list" aria-label="仓库订单" onScroll={remember}>
    {exact?.error&&<p role="alert">{exact.error} <Button variant="secondary" label="重新读取" type="button" onClick={()=>reload(v=>v+1)}/></p>}
    {data&&<div className="wh-between"><strong>{route.status==='open'?'进行中':'已完成'}的订单</strong><small>{data.total} 单</small></div>}
    {data&&!items.length&&<p>{data.total?'本页暂无订单，请返回前一页。':'没有符合条件的订单。'}</p>}
    {items.map(item=>{
     const expanded=route.focus===item.resource.id,chosen=selected===item;
     return <article key={item.resource.id} data-selected={chosen} data-expanded={expanded}>
      <ClickableCard label={'打开订单 '+item.number} className="wh-order"
       onClick={()=>change({...route,focus:expanded&&window.matchMedia('(max-width:760px)').matches?undefined:item.resource.id})}>
       <div className="wh-between"><strong>{item.number} <OrderRushBadge value={item.orderRush}/></strong>
        <Icon aria-hidden="true" icon="chevronRight" className="wh-chevron"/></div>
       <OrderLines item={item}/>
       {(item.held.length>0||item.receipts>0)&&<small className="wh-receipt">
        {item.held.length?'已留 '+item.held.join('、'):item.receipts+' 项物料'}</small>}
      </ClickableCard>
      {!children&&expanded&&<div className="wh-inline"><Actions row={item} back={back}/></div>}
     </article>;
    })}
   </section>
   {children?<div className="wh-work">
    <WarehouseOrderContext.Provider value={selected??(opened&&opened.resource.id===route.focus?opened:null)}>{children}</WarehouseOrderContext.Provider>
   </div>:selected&&<section className="wh-side">
    <div className="wh-context"><h2>{selected.number}</h2><OrderLines item={selected}/></div>
    <Actions row={selected} back={back}/>
    <section className="wh-history" aria-label="最近记录">
     <h3>最近记录</h3>
     {selected.recentReceipts?.length?selected.recentReceipts.map((batch,index)=>
      <p key={index}>{batch.name}入库 {batch.quantity.quantity} {batch.quantity.unit}</p>):<small>暂无实收记录</small>}
    </section>
   </section>}
  </div>
  {(data?.total??0)>15||route.page>1?<ListPagination page={route.page} total={data?.total??null}
   totalPages={data?Math.max(1,Math.ceil(data.total/15)):null} busy={!exact} ariaLabel="仓库订单分页"
   onPageChange={page=>{change({...route,focus:undefined,page});}}/>:null}
 </>;
}
