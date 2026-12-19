import {useCallback,useEffect,useRef,useState} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {Dialog,DialogHeader} from '@astryxdesign/core/Dialog';
import {Link} from '@astryxdesign/core/Link';
import {Selector} from '@astryxdesign/core/Selector';
import {Table} from '@astryxdesign/core/Table';
import {TextInput} from '@astryxdesign/core/TextInput';
import {MerchandiserOrderResponseSchema,MerchandiserWorkKindSchema,MerchandiserWorkResponseSchema,type MerchandiserCraftCommunication,type MerchandiserOrderResponse,type MerchandiserWorkResponse} from '@dx-rework/contracts';
import {DigitalIdSchema} from '@dx-rework/contracts/digital-production';
import type {OrderJourney} from '@dx-rework/contracts/digital-production-journey';
import {todoDestination} from '@dx-rework/contracts/todo-destination';
import {createWebUrls} from '../url-contract.js';
import workbenchCss from './merchandiser-workbench.css?raw';
import {designerAstryxCss} from './designer-astryx.js';
import {digitalChildDetailHref} from './digital-detail-route.js';
import {digitalRequest} from './digital-production-api.js';
import {registerSessionInvalidator} from './auth-session.js';
import {useForegroundWait} from './foreground-loading.js';
import {ListPagination} from './list-pagination.js';
import {MerchandiserContractReturn} from './merchandiser-contract-return.js';
import {OrderRushBadge} from './order-rush-badge.js';
import {OriginalDocumentDirectory,originalDocumentHref} from './original-document-directory.js';
import {navigateInternalPage} from './internal-navigation.js';
import {ProductionReadinessPanel} from './production-readiness-panel.js';
import {WorkbenchFactoryCommunicationPanel} from './workbench-factory-communication-panel.js';
import {feedbackFetch,feedbackJson} from './request-response-feedback.js';
import {DocumentGuardContext} from './use-digital-detail-navigation-guard.js';
import {useInternalReturnScroll} from './use-internal-return-scroll.js';
import {merchandiserWorkbenchPath,readMerchandiserWorkbenchRoute,type MerchandiserWorkbenchRoute} from './merchandiser-workbench-route.js';

const labels={preparation:'接资料与投料',commercial:'预算与制单',sourcing:'外发与合同',delivery:'生产与交付',exceptions:'差异处理及返工协同'} as const;
const states={mine:'待我办理',waiting:'等待其他岗位',returned:'退回要改',completed:'已办理'} as const;
const urls=createWebUrls(import.meta.env.BASE_URL);
type OriginalWorkRow=MerchandiserWorkResponse['items'][number];
type OpenAction=({kind:'contract';caseId:string;documentId:string|null}|{kind:'investment';resource:{kind:'source'|'order';id:string}}|
 {kind:'craft';scope:MerchandiserCraftCommunication})&{row:OriginalWorkRow};
export function MerchandiserWorkbench({search}:{search:string}){
 const [route,setRoute]=useState(()=>readMerchandiserWorkbenchRoute(new URLSearchParams(search)));
 const change=useCallback((next:MerchandiserWorkbenchRoute)=>{
  const updated={...next,focus:undefined};
  window.history.replaceState(window.history.state,'',merchandiserWorkbenchPath(updated,urls.base));setRoute(updated);
 },[]);
 if(!route)return <p role="alert">跟单工作区筛选不正确，请从原入口重新进入。</p>;
 return <div className="dx-designer-astryx merch-work" lang="zh-CN"><style>{designerAstryxCss+workbenchCss}</style><h1>跟单工作区</h1>
  {route.view==='orders'?<><Button label="返回跟单事项" variant="secondary" onClick={()=>change({...route,page:1,view:'work',documentOrder:undefined})}/>
   <OriginalMerchandiserOrders route={route} change={change}/></>:<CurrentMerchandiserActions route={route} change={change}/>}
 </div>;
}
function MerchandiserOriginalLink({route,rowId,target,label}:{route:MerchandiserWorkbenchRoute;rowId:string;target:string;label:string}){
 return <span data-merchandiser-original={rowId}><Link type="inherit" href={digitalChildDetailHref(target,
  merchandiserWorkbenchPath({...route,focus:rowId},urls.base),urls.base)}>{label}</Link></span>;
}
function useOriginalReturnFocus(focus:string|undefined,ready:boolean){
 const region=useRef<HTMLElement>(null),handled=useRef<string|null>(null);
 useEffect(()=>{
  if(!focus){handled.current=null;return;}
  if(!ready||handled.current===focus)return;
  const frame=requestAnimationFrame(()=>{
   const found=region.current?.querySelector<HTMLElement>(`[data-merchandiser-original="${CSS.escape(focus)}"] a`);
   const target=found??region.current?.querySelector<HTMLElement>('h2');
   if(!target)return;
   target.focus({preventScroll:true});target.scrollIntoView({block:'nearest'});handled.current=focus;
  });
  return()=>cancelAnimationFrame(frame);
 },[ready,focus]);
 return region;
}

/** Business identity for an inline action only. The original Journey read
 * independently authorizes its details; its failure cannot block the original
 * narrow handover/contract form or let another task supply its facts. */
function OriginalWorkSummary({action}:{action:OpenAction}){
 const {row}=action,sourceId=action.kind==='investment'&&action.resource.kind==='source'?action.resource.id:undefined;
 const originalId=row.originalOrderId??sourceId;
 const [read,setRead]=useState<{id:string;journey:OrderJourney}|null>(null),[revision,setRevision]=useState(0);
 useEffect(()=>registerSessionInvalidator(()=>{setRead(null);setRevision(value=>value+1);}),[]);
 useEffect(()=>{
  if(!originalId)return;
  const abort=new AbortController();
  void digitalRequest<OrderJourney>(`journeys/${originalId}`,'GET',undefined,undefined,{signal:abort.signal}).then(journey=>{
   if(!abort.signal.aborted&&Array.isArray(journey.lines)&&Array.isArray(journey.merchandisers)&&
      (row.originalOrderId?journey.orderId===row.originalOrderId:journey.sourceId===sourceId))setRead({id:originalId,journey});
  }).catch(()=>undefined);
  return()=>abort.abort();
 },[originalId,revision,row.originalOrderId,sourceId]);
 const journey=read&&read.id===originalId?read.journey:null,styleImage=journey?.styleImageUrl;
 const image=styleImage&&/^\/api\/digital-production\/(?:sources|orders)\/[0-9a-f-]{36}\/(?:development|instruction)\/attachments\/[0-9a-f-]{36}$/i.test(styleImage)?urls.pageUrl(styleImage):null;
 const po=journey?.lines.map(line=>line.po).filter((value):value is string=>Boolean(value))??row.poNumbers;
 return <section className="merch-head" aria-label="本单摘要"><h2>本单摘要</h2>
  {image&&<img alt="本单款图" src={image} width={96} height={96} style={{objectFit:'contain'}} loading="lazy"/>}
  <p>{row.orderNumber??row.styleNo??journey?.designStyleNo??'原订单编号待核'} <OrderRushBadge value={row.urgent}/></p>
  <p>{journey?.customer??row.customer??'客户待核'} · {row.originalOrderId?'已下单':journey?.orderId?'已下单':'按原资料类型办理'}</p>
  <p>跟单 {journey?.merchandisers?.map(person=>person.name).join('、')||row.responsibleName||'待核'} · 工厂 {row.factory??'—'}</p>
  <p>PO {po.join('、')||'待核'} · 原交期 {journey?.deliveryDate??'未登记'} · 原期限 {row.dueAt?new Date(row.dueAt).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'}):'未记录'}</p>
  {journey?.poDeliveryDates?.length?<ul aria-label="本单各 PO 原交期">{journey.poDeliveryDates.map(po=><li key={po.lineId}>
   {po.poNumber??'PO 待核'} · 客户交期 {po.customerDeliveryDate??'未登记'} · 加工厂交货 {po.factoryDeliveryDate??'未登记'}</li>)}</ul>:null}
 </section>;
}
/** A second view of original orders, not a fifth todo state and never a new
 * instruction/contract/receiving form. Each existing domain rechecks access. */
function OriginalMerchandiserOrders({route,change}:{route:MerchandiserWorkbenchRoute;change:(value:MerchandiserWorkbenchRoute)=>void}){
 const [search,setSearch]=useState(route.search),[retry,setRetry]=useState(0);
 const [result,setResult]=useState<{key:string;value:MerchandiserOrderResponse}|null>(null),[issue,setIssue]=useState<{key:string;message:string}|null>(null);
 useEffect(()=>{
  const value=search.trim();if(value===route.search||value.length>100)return;
  const marker=window.setTimeout(()=>change({...route,page:1,search:value,documentOrder:undefined}),250);
  return()=>window.clearTimeout(marker);
 },[search,route,change]);
 const params=new URLSearchParams({page:String(route.page),search:route.search}),path=urls.apiUrl('todos/merchandiser/orders?'+params),key=`${path}:${retry}`;
 const exact=result?.key===key?result.value:null,error=issue?.key===key?issue.message:'',busy=!exact&&!error;
 useForegroundWait(busy?`merchandiser-orders:${key}`:undefined);useInternalReturnScroll(Boolean(exact||error));
 useEffect(()=>{
  const abort=new AbortController();
  void feedbackFetch(path,{method:'GET',credentials:'include',cache:'no-store',signal:abort.signal})
   .then(response=>feedbackJson(response,'GET',value=>MerchandiserOrderResponseSchema.parse(value),message=>new Error(message)))
   .then(value=>{if(!abort.signal.aborted)setResult({key,value});})
   .catch(reason=>{if(!abort.signal.aborted)setIssue({key,message:reason instanceof Error?reason.message:'原授权订单读取失败'});});
  return()=>abort.abort();
 },[path,key]);
 const region=useOriginalReturnFocus(route.focus,Boolean(exact||error));
 const documents=route.documentOrder&&exact?.items.find(row=>row.id===route.documentOrder);
 const closeDocuments=()=>change({...route,documentOrder:undefined});
 return <section ref={region} aria-label="原授权订单"><h2 tabIndex={-1}>原授权订单</h2><TextInput label="搜索订单ID、PO、客户或工厂" value={search} onChange={setSearch}/>
  {error&&<p role="alert">{error} <Button label="重试读取" variant="secondary" onClick={()=>setRetry(value=>value+1)}/></p>}
  {exact&&(exact.items.length===0?<p>没有符合当前搜索及授权范围的原订单。</p>:<div className="development-table-scroll"><Table data={exact.items} idKey="id" density="balanced" columns={[
   {key:'orderNumber',header:'订单ID / 原款号',renderCell:row=><>{row.orderNumber??row.styleNo} <OrderRushBadge value={row.urgent}/></>},
   {key:'customer',header:'客户 / PO',renderCell:row=><>{row.customer}<small>{row.poNumbers.join('、')||'PO 待核'}</small></>},
   {key:'factories',header:'加工厂',renderCell:row=>row.factories.join('、')||'待核'},
   {key:'id',header:'操作',renderCell:row=><div className="pattern-actions"><MerchandiserOriginalLink route={{...route,documentOrder:undefined}} rowId={row.id}
     target={`/ui/digital-production?order=${row.id}`} label="打开原订单"/>
    <Button label="订单单据" variant="secondary" size="sm" onClick={()=>change({...route,documentOrder:row.id})}/></div>},
  ]}/></div>)}
  <ListPagination page={route.page} total={exact?.total??null} totalPages={exact?Math.max(1,Math.ceil(exact.total/15)):null} busy={busy}
   ariaLabel="原授权订单分页" onPageChange={page=>change({...route,page,documentOrder:undefined})}/>
  {documents&&<Dialog isOpen className="dx-designer-astryx" onOpenChange={open=>{if(!open)closeDocuments();}}>
   <style>{designerAstryxCss}</style><DialogHeader title="订单单据" onOpenChange={open=>{if(!open)closeDocuments();}}/>
   <p>{documents.orderNumber??documents.styleNo}</p>
   <OriginalDocumentDirectory key={documents.id} resource={{kind:'order',id:documents.id}} onSelect={reference=>{
    const href=originalDocumentHref(reference,merchandiserWorkbenchPath(route,urls.base),urls.base);if(href)void navigateInternalPage(href);
   }}/>
  </Dialog>}
 </section>;
}
function CurrentMerchandiserActions({route,change}:{route:MerchandiserWorkbenchRoute;change:(value:MerchandiserWorkbenchRoute)=>void}){
 const [search,setSearch]=useState(route.search),[retry,setRetry]=useState(0);
 const [action,setAction]=useState<OpenAction|null>(null),guards=useRef(new Set<()=>Promise<boolean>>());
 const listHeading=useRef<HTMLHeadingElement>(null),returnFocus=useRef<{button:HTMLButtonElement;scroll:number}|null>(null);
 const [data,setData]=useState<{key:string;value:MerchandiserWorkResponse}|null>(null),[issue,setIssue]=useState<{key:string;message:string}|null>(null);
 useEffect(()=>{
  const value=search.trim();if(value===route.search||value.length>100)return;
  const marker=window.setTimeout(()=>change({...route,page:1,search:value}),250);
  return()=>window.clearTimeout(marker);
 },[change,route,search]);
 const parameters=new URLSearchParams({page:String(route.page),search:route.search,state:route.state,...(route.kind?{kind:route.kind}:{})});
 const path=urls.apiUrl('todos/merchandiser/current?'+parameters),key=`${path}:${retry}`;
 const exact=data?.key===key?data.value:null,error=issue?.key===key?issue.message:'',busy=!exact&&!error;
 useForegroundWait(busy&&!action?`merchandiser:${key}`:undefined);useInternalReturnScroll(Boolean(exact||error));
 useEffect(()=>{
  if(action||busy||!returnFocus.current)return;
  const original=returnFocus.current;
  const frame=requestAnimationFrame(()=>{
   if(original.button.isConnected)original.button.focus({preventScroll:true});
   else listHeading.current?.focus({preventScroll:true});
   window.scrollTo(0,original.scroll);returnFocus.current=null;
  });
  return()=>cancelAnimationFrame(frame);
 },[action,busy]);
 useEffect(()=>{
  const abort=new AbortController();
  void feedbackFetch(path,{method:'GET',credentials:'include',cache:'no-store',signal:abort.signal})
   .then(response=>feedbackJson(response,'GET',value=>MerchandiserWorkResponseSchema.parse(value),message=>new Error(message)))
   .then(value=>{if(!abort.signal.aborted)setData({key,value});})
   .catch(reason=>{if(!abort.signal.aborted)setIssue({key,message:reason instanceof Error?reason.message:'原跟单任务读取失败'});});
  return()=>abort.abort();
 },[key,path]);
 const region=useOriginalReturnFocus(route.focus,Boolean(exact||error)&&!action);
 const open=(button:HTMLButtonElement,next:OpenAction)=>{returnFocus.current={button,scroll:window.scrollY};setAction(next);};
 const close=async()=>{for(const guard of guards.current)if(!await guard())return;setAction(null);};
 const saved=()=>setRetry(attempt=>attempt+1);
 const [narrow,setNarrow]=useState(()=>typeof window!=='undefined'&&window.matchMedia('(max-width:760px)').matches);
 useEffect(()=>{
  const media=window.matchMedia('(max-width:760px)'),resize=()=>setNarrow(media.matches);
  resize();media.addEventListener('change',resize);return ()=>media.removeEventListener('change',resize);
 },[]);
 const operation=(row:OriginalWorkRow)=>{
    const workRoute=row.route;
    if(row.state==='completed'&&(workRoute.routeName==='digital_source_material_investment'||workRoute.routeName==='digital_order_material_investment')&&DigitalIdSchema.safeParse(workRoute.entityId).success)
     return <Button label="查看投料记录" size="sm" variant="secondary" onClick={event=>open(event.currentTarget,{kind:'investment',row,
      resource:{kind:workRoute.routeName==='digital_source_material_investment'?'source':'order',id:workRoute.entityId}})}/>;
    if(row.state==='waiting'||row.state==='completed'){
     if(workRoute.routeName!=='digital_production_task'||!DigitalIdSchema.safeParse(workRoute.entityId).success)return <span>原任务范围待核</span>;
     const original=`/ui/digital-production?task=${encodeURIComponent(workRoute.entityId)}&taskView=read`;
     return <MerchandiserOriginalLink route={route} rowId={row.itemId} target={original} label="查看原任务"/>;
    }
    const inlineContract=workRoute.routeName==='sourcing_detail'&&workRoute.tab==='contract_return';
    const inlineInvestment=workRoute.routeName==='digital_source_material_investment'||workRoute.routeName==='digital_order_material_investment';
    if((inlineContract||inlineInvestment)&&!DigitalIdSchema.safeParse(workRoute.entityId).success)return <span>原办理范围待核</span>;
    if(inlineContract)return <Button label="办理本单回签" size="sm" variant="secondary" onClick={event=>open(event.currentTarget,
     {kind:'contract',caseId:workRoute.entityId,documentId:workRoute.contractReturn?.documentId??workRoute.transferContract?.documentId??null,row})}/>;
    if(inlineInvestment)return <Button label="办理本单投面辅料" size="sm" variant="secondary"
     onClick={event=>open(event.currentTarget,{kind:'investment',row,resource:{kind:workRoute.routeName==='digital_source_material_investment'?'source':'order',id:workRoute.entityId}})}/>;
    if(row.craftCommunication)return <Button label="办理本项工艺沟通" size="sm" variant="secondary"
      onClick={event=>open(event.currentTarget,{kind:'craft',scope:row.craftCommunication!,row})}/>;
    return <MerchandiserOriginalLink route={route} rowId={row.itemId} target={todoDestination(workRoute)} label="打开原办理"/>;
 };
 return <>
  {action&&<OriginalWorkSummary key={action.row.itemId} action={action}/>}
  {action?.kind==='contract'&&<MerchandiserContractReturn key={`${action.caseId}:${action.documentId}`} caseId={action.caseId}
   requestedDocumentId={action.documentId} onClose={()=>setAction(null)} onSaved={saved}/>}
  {action?.kind==='investment'&&<DocumentGuardContext.Provider value={guards.current}><section aria-label="本单投面辅料">
   <h2>本单投面辅料</h2><Button label="返回跟单列表" variant="secondary" onClick={()=>void close()}/>
   <ProductionReadinessPanel key={`${action.resource.kind}:${action.resource.id}`} resource={action.resource} investmentOnly readonly={action.row.state==='completed'} onChanged={saved}/>
  </section></DocumentGuardContext.Provider>}
  {action?.kind==='craft'&&<DocumentGuardContext.Provider value={guards.current}><section aria-label="本单工艺沟通">
   <Button label="返回跟单列表" variant="secondary" onClick={()=>void close()}/>
   <WorkbenchFactoryCommunicationPanel {...action.scope} onSaved={saved}/>
  </section></DocumentGuardContext.Provider>}
  <section ref={region} hidden={Boolean(action)} aria-label={states[route.state]}><h2 ref={listHeading} className="merch-sr" tabIndex={-1}>{states[route.state]}</h2>
  <nav className="merch-nav" aria-label="跟单事项">
   {(Object.keys(states) as (keyof typeof states)[]).map(state=><button type="button" key={state}
    aria-pressed={route.state===state} onClick={()=>change({...route,page:1,state})}>{states[state]}</button>)}
   {exact&&!exact.craftOnly&&<button type="button" aria-label="查找原授权订单" onClick={()=>change({...route,page:1,view:'orders'})}>我的订单</button>}
  </nav>
  <div className="merch-filters">
   <TextInput label="搜索订单ID、PO、客户或工厂" value={search} onChange={setSearch}/>
   <Selector label="业务类型" value={route.kind??'all'} options={[{value:'all',label:'全部业务'},...Object.entries(labels).map(([value,label])=>({value,label}))]}
    onChange={value=>change({...route,page:1,kind:MerchandiserWorkKindSchema.safeParse(value).data})}/>
  </div>
  {error&&<p role="alert">{error} <Button label="重试读取" variant="secondary" onClick={()=>setRetry(value=>value+1)}/></p>}
  {exact&&(exact.items.length===0?<p>没有符合当前授权及筛选的原跟单事项。</p>:narrow?<div className="merch-cards">{exact.items.map(row=>
   <article key={row.itemId}>
    <strong>{row.orderNumber??row.styleNo??'待核'} <OrderRushBadge value={row.urgent}/></strong>
    <span>{[row.customer,...row.poNumbers,row.factory].filter(Boolean).join(' · ')}</span>
    <b>{row.title}</b>
    {row.state==='waiting'&&<span>负责人 {row.responsibleName??'待指定'}</span>}
    {row.dueAt&&<time dateTime={row.dueAt}>截止 {new Date(row.dueAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})}</time>}
    {operation(row)}
   </article>)}</div>:<div className="development-table-scroll merch-list"><Table data={exact.items} idKey="itemId" density="balanced" columns={[
   {key:'orderNumber',header:'订单ID / 原款号',renderCell:row=><>{row.orderNumber??row.styleNo??'待核'} <OrderRushBadge value={row.urgent}/></>},
   {key:'customer',header:'客户 / PO',renderCell:row=><>{row.customer??'客户待核'}<small>{row.poNumbers.join('、')||'PO 待核'}</small></>},
   {key:'factory',header:'加工厂',renderCell:row=>row.factory??'—'},
   {key:'title',header:'当前事项',renderCell:row=><>{row.title}<small>{labels[row.kind]}</small></>},
   ...(route.state==='waiting'?[{key:'responsibleName' as const,header:'负责人',renderCell:(row:OriginalWorkRow)=>row.responsibleName??'待指定'}]:[]),
   {key:'dueAt',header:'截止时间',renderCell:row=>row.dueAt?<time dateTime={row.dueAt}>{new Date(row.dueAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})}</time>:'—'},
   {key:'itemId',header:'操作',renderCell:operation},
  ]}/></div>)}
  <ListPagination page={route.page} total={exact?.total??null} totalPages={exact?Math.max(1,Math.ceil(exact.total/15)):null} busy={busy}
   ariaLabel="跟单原任务分页" onPageChange={page=>change({...route,page})}/>
 </section></>;
}
