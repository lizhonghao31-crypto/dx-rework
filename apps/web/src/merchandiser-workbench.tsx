import {useCallback,useEffect,useRef,useState} from 'react';
import {Icon} from '@astryxdesign/core/Icon';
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
import {FactoryFlowPanel} from './factory-flow-panel.js';
import {WorkbenchFactoryCommunicationPanel} from './workbench-factory-communication-panel.js';
import {feedbackFetch,feedbackJson} from './request-response-feedback.js';
import {DocumentGuardContext} from './use-digital-detail-navigation-guard.js';
import {useInternalReturnScroll} from './use-internal-return-scroll.js';
import {merchandiserWorkbenchPath,readMerchandiserWorkbenchRoute,type MerchandiserWorkbenchRoute} from './merchandiser-workbench-route.js';

const labels={preparation:'接资料与投料',commercial:'核价与制单',sourcing:'外发与合同',delivery:'生产与交付',exceptions:'差异处理及返工协同'} as const;
const states={mine:'待我办理',waiting:'等待他人',returned:'退回修改',completed:'已办理'} as const;
const urls=createWebUrls(import.meta.env.BASE_URL);
type OriginalWorkRow=MerchandiserWorkResponse['items'][number];
type OpenAction=({kind:'shipSample';orderId:string}|{kind:'contract';caseId:string;documentId:string|null}|{kind:'investment';resource:{kind:'source'|'order';id:string}}|
 {kind:'craft';scope:MerchandiserCraftCommunication})&{row:OriginalWorkRow};
export function MerchandiserWorkbench({search}:{search:string}){
 const [route,setRoute]=useState(()=>readMerchandiserWorkbenchRoute(new URLSearchParams(search)));
 const change=useCallback((next:MerchandiserWorkbenchRoute)=>{
  const updated={...next,focus:undefined};
  window.history.replaceState(window.history.state,'',merchandiserWorkbenchPath(updated,urls.base));setRoute(updated);
 },[]);
 if(!route)return <p role="alert">跟单工作区筛选不正确，请从原入口重新进入。</p>;
 return <div className="dx-designer-astryx merch-work" lang="zh-CN"><style>{designerAstryxCss+workbenchCss}</style>
  {route.view==='orders'?<><div className="merch-title"><h1>跟单工作区</h1><Button label="返回跟单事项" icon={<Icon icon="chevronLeft"/>} variant="secondary" onClick={()=>change({...route,page:1,view:'work',documentOrder:undefined})}>返回事项</Button></div>
   <OriginalMerchandiserOrders route={route} change={change}/></>:<CurrentMerchandiserActions route={route} change={change}/>}
 </div>;
}
function MerchandiserOriginalLink({route,rowId,target,label,text=label}:{route:MerchandiserWorkbenchRoute;rowId:string;target:string;label:string;text?:string}){
 return <span data-merchandiser-original={rowId}><Link type="inherit" label={label} href={digitalChildDetailHref(target,
  merchandiserWorkbenchPath({...route,focus:rowId},urls.base),urls.base)}>{text}</Link></span>;
}
function useNarrowView(){
 const [narrow,setNarrow]=useState(()=>typeof window!=='undefined'&&window.matchMedia('(max-width:760px)').matches);
 useEffect(()=>{
  const media=window.matchMedia('(max-width:760px)'),resize=()=>setNarrow(media.matches);
  resize();media.addEventListener('change',resize);return ()=>media.removeEventListener('change',resize);
 },[]);
 return narrow;
}
function OrderIcon(props:React.SVGProps<SVGSVGElement>){
 return <svg {...props} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
  <path d="M5 3h11l4 4v14H5zM14 3v6h6M9 12h7m-7 4h5"/>
 </svg>;
}
function OrderSearch({value,onChange}:{value:string;onChange:(value:string)=>void}){
 return <div className="merch-search"><TextInput label="搜索订单ID、PO、客户或工厂" isLabelHidden
   placeholder="搜索订单、PO、客户或工厂" value={value} onChange={onChange}/>
  <span aria-hidden="true"><Icon icon="search" size="lg"/></span></div>;
}
function OrderIdentity({row}:{row:Pick<OriginalWorkRow,'orderNumber'|'styleNo'|'urgent'|'customer'>}){
 return <div className="merch-id"><strong>{row.orderNumber??row.styleNo??'待核'} <OrderRushBadge value={row.urgent}/></strong>
  <small>{row.customer??'客户待核'}</small></div>;
}
function DueTime({value,mobile=false}:{value:string|null;mobile?:boolean}){
 if(!value)return mobile?null:<>—</>;
 return <time dateTime={value}>{mobile?'截止 ':''}{new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})}</time>;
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
function OriginalWorkSummary({action,review}:{action:OpenAction;review?:number|undefined}){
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
 const people=journey?.merchandisers?.map(person=>person.name).join('、')||row.responsibleName||'待核';
 const customer=journey?.customer??row.customer??'客户待核';
 const identity=row.orderNumber??row.styleNo??journey?.designStyleNo??'原订单编号待核';
 const investment=action.kind==='investment';
 const dates=<>
  {image&&<img alt="本单款图" src={image} width={72} height={72} style={{objectFit:'contain'}} loading="lazy"/>}
  <p>{row.originalOrderId||journey?.orderId?'已下单':'按原资料类型办理'} · 原交期 {journey?.deliveryDate??'未登记'} · 原期限 {row.dueAt?new Date(row.dueAt).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'}):'未记录'}</p>
  {journey?.poDeliveryDates?.length?<ul aria-label="本单各 PO 原交期">{journey.poDeliveryDates.map(line=><li key={line.lineId}>
   {line.poNumber??'PO 待核'} · 客户交期 {line.customerDeliveryDate??'未登记'} · 加工厂交货 {line.factoryDeliveryDate??'未登记'}</li>)}</ul>:<p>PO {po.join('、')||'待核'}</p>}
 </>;
 if(investment)return <section className="merch-identity" aria-label="本单摘要">
  <div className="merch-caption"><strong>{customer}</strong>{!!review&&<><b>核价通过</b><span>核价 v{review}</span></>}
   <span>跟单 {people}{row.factory&&<> · {row.factory}</>}</span>
  </div>
  <details className="merch-dates"><summary>{review?'订单与交期':identity+' · 交期'}</summary>{dates}</details>
 </section>;
 return <section className="merch-head" aria-label="本单摘要">
  <h2>{identity} <OrderRushBadge value={row.urgent}/></h2><p>{customer} · 跟单 {people} · 工厂 {row.factory??'—'}</p>{dates}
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
   .catch(reason=>{if(!abort.signal.aborted)setIssue({key,message:reason instanceof Error?reason.message:'订单加载失败'});});
  return()=>abort.abort();
 },[path,key]);
 const region=useOriginalReturnFocus(route.focus,Boolean(exact||error));
 const documents=route.documentOrder&&exact?.items.find(row=>row.id===route.documentOrder);
 const closeDocuments=()=>change({...route,documentOrder:undefined});
 const narrow=useNarrowView();
 const orderActions=(row:MerchandiserOrderResponse['items'][number])=><div className="merch-order-actions">
  <Button label="订单单据" variant="ghost" size="sm" onClick={()=>change({...route,documentOrder:row.id})}/>
  <MerchandiserOriginalLink route={{...route,documentOrder:undefined}} rowId={row.id}
   target={`/ui/digital-production?order=${row.id}`} label="打开订单" text="打开订单"/>
 </div>;
 return <section className="merch-box merch-directory" ref={region} aria-label="可查看的订单"><h2 className="merch-sr" tabIndex={-1}>可查看的订单</h2>
  <div className="merch-filters"><OrderSearch value={search} onChange={setSearch}/>{exact&&<small>共 {exact.total} 张订单</small>}</div>
  {error&&<p role="alert">{error} <Button label="重试读取" variant="secondary" onClick={()=>setRetry(value=>value+1)}/></p>}
  {exact&&(exact.items.length===0?<p>没找到符合条件的订单。</p>:narrow?<div className="merch-cards">
   {exact.items.map(row=><article key={row.id}><OrderIdentity row={row}/>
    <div className="merch-po">{row.poNumbers.join(' · ')||'PO 待核'}</div>
    <div>{row.factories.join('、')||'加工厂待核'}</div>
    {orderActions(row)}</article>)}</div>:<div className="merch-list"><Table data={exact.items} idKey="id" density="balanced" columns={[
   {key:'orderNumber',header:'订单 / 客户',renderCell:row=><OrderIdentity row={row}/>},
   {key:'poNumbers',header:'PO',renderCell:row=>row.poNumbers.join(' · ')||'PO 待核'},
   {key:'factories',header:'加工厂',renderCell:row=>row.factories.join('、')||'待核'},
   {key:'id',header:'操作',renderCell:orderActions},
  ]}/></div>)}
  {route.page>1||!exact||exact.total>15?
   <ListPagination page={route.page} total={exact?.total??null} totalPages={exact?Math.max(1,Math.ceil(exact.total/15)):null} busy={busy}
   ariaLabel="可查看的订单分页" onPageChange={page=>change({...route,page,documentOrder:undefined})}/>:null}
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
 const [sampleFilter,setSampleFilter]=useState('');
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
   .catch(reason=>{if(!abort.signal.aborted)setIssue({key,message:reason instanceof Error?reason.message:'任务加载失败'});});
  return()=>abort.abort();
 },[key,path]);
 const region=useOriginalReturnFocus(route.focus,Boolean(exact||error)&&!action);
 const open=(button:HTMLButtonElement,next:OpenAction)=>{returnFocus.current={button,scroll:window.scrollY};setAction(next);};
 const close=async()=>{for(const guard of guards.current)if(!await guard())return;setSampleFilter('');setAction(null);};
 const saved=()=>setRetry(attempt=>attempt+1);
 const narrow=useNarrowView();
 const operation=(row:OriginalWorkRow)=>{
    const workRoute=row.route;
    if(row.state==='completed'&&(workRoute.routeName==='digital_source_material_investment'||workRoute.routeName==='digital_order_material_investment')&&DigitalIdSchema.safeParse(workRoute.entityId).success)
     return <Button label="查看投料记录" size="sm" variant="secondary" onClick={event=>open(event.currentTarget,{kind:'investment',row,
      resource:{kind:workRoute.routeName==='digital_source_material_investment'?'source':'order',id:workRoute.entityId}})}/>;
    if(row.state==='waiting'||row.state==='completed'){
     if(workRoute.routeName!=='digital_production_task'||!DigitalIdSchema.safeParse(workRoute.entityId).success)return <span>原任务范围待核</span>;
     const original=`/ui/digital-production?task=${encodeURIComponent(workRoute.entityId)}&taskView=read`;
     return <MerchandiserOriginalLink route={route} rowId={row.itemId} target={original} label="查看任务"/>;
    }
    const inlineContract=workRoute.routeName==='sourcing_detail'&&workRoute.tab==='contract_return';
    const inlineInvestment=workRoute.routeName==='digital_source_material_investment'||workRoute.routeName==='digital_order_material_investment';
    if((inlineContract||inlineInvestment)&&!DigitalIdSchema.safeParse(workRoute.entityId).success)return <span>原办理范围待核</span>;
    if(inlineContract)return <Button label="办理本单回签" size="sm" variant="primary" onClick={event=>open(event.currentTarget,
     {kind:'contract',caseId:workRoute.entityId,documentId:workRoute.contractReturn?.documentId??workRoute.transferContract?.documentId??null,row})}>去回签</Button>;
    if(inlineInvestment)return <Button label="办理本单投面辅料" size="sm" variant="primary"
     onClick={event=>open(event.currentTarget,{kind:'investment',row,resource:{kind:workRoute.routeName==='digital_source_material_investment'?'source':'order',id:workRoute.entityId}})}>去投料</Button>;
    if(row.shipSample&&row.originalOrderId&&row.state==='mine'&&workRoute.routeName==='digital_production_task')
     return <Button label="寄船样" size="sm" variant="primary" onClick={event=>open(event.currentTarget,{kind:'shipSample',row,orderId:row.originalOrderId!})}>寄船样</Button>;
    if(row.craftCommunication)return <Button label="办理本项工艺沟通" size="sm" variant="primary"
      onClick={event=>open(event.currentTarget,{kind:'craft',scope:row.craftCommunication!,row})}>去沟通</Button>;
    return <MerchandiserOriginalLink route={route} rowId={row.itemId} target={todoDestination(workRoute)} label="去办理" text={workRoute.routeName==="digital_production_instruction"?"去制单":"去办理"}/>;
 };
 return <>
  {!action&&<div className="merch-title"><h1>跟单工作区</h1>
   {exact&&!exact.craftOnly&&<Button label="查订单" variant="secondary" onClick={()=>change({...route,page:1,view:'orders'})}
    icon={<Icon aria-hidden="true" icon={OrderIcon}/>}>我的订单</Button>}
  </div>}
  {action?.kind==='shipSample'&&<DocumentGuardContext.Provider value={guards.current}>
    <div className="merch-title"><h1>船样寄出</h1><strong>{action.row.orderNumber??action.row.styleNo}</strong>
      <Button label="返回跟单列表" variant="secondary" onClick={()=>void close()}>返回列表</Button></div>
    <div className="handoff11-layout">
     <section className="handoff11-rail"><h2>本单与本页待寄</h2>
      <input type="search" placeholder="搜索款号或 PO" aria-label="筛选本页船样" value={sampleFilter} onChange={e=>setSampleFilter(e.target.value)}/>
      {[action.row,...(exact?.items??[]).filter(row=>row.itemId!==action.row.itemId&&row.shipSample&&row.originalOrderId&&row.state==='mine'&&row.route.routeName==='digital_production_task')]
        .filter(row=>[row.styleNo,row.orderNumber,...row.poNumbers].join(' ').toLowerCase().includes(sampleFilter.trim().toLowerCase()))
        .map(row=><button type="button" key={row.itemId} aria-current={action.row.itemId===row.itemId?'page':undefined}
         onClick={async()=>{
          const orderId=row.originalOrderId;
          if(!orderId||action.row.itemId===row.itemId)return;
          for(const guard of guards.current)if(!await guard())return;
          setAction({kind:'shipSample',row,orderId});
         }}>
          <b>{row.orderNumber||row.styleNo}</b><small>{row.poNumbers.join(' · ')}</small></button>)}
     </section>
    <FactoryFlowPanel embedded key={action.row.itemId} orderId={action.orderId} shipSample={{taskId:action.row.itemId,onSaved:saved}} onClose={()=>void close()}/>
    </div>
  </DocumentGuardContext.Provider>}
  {action&&action.kind!=='investment'&&action.kind!=='shipSample'&&<><h1>跟单工作区</h1><OriginalWorkSummary key={action.row.itemId} action={action}/></>}
  {action?.kind==='contract'&&<MerchandiserContractReturn key={`${action.caseId}:${action.documentId}`} caseId={action.caseId}
   requestedDocumentId={action.documentId} onClose={()=>setAction(null)} onSaved={saved}/>}
  {action?.kind==='investment'&&<DocumentGuardContext.Provider value={guards.current}><section className="merch-buy" aria-label="本单投面辅料">
   <div className="merch-title"><h1 tabIndex={-1}>投面辅料</h1>
    <span>{action.row.orderNumber??action.row.styleNo} <OrderRushBadge value={action.row.urgent}/></span>
    <Button label="返回跟单列表" variant="secondary" icon={<Icon icon="chevronLeft"/>} onClick={()=>void close()}>返回列表</Button></div>
   <ProductionReadinessPanel key={`${action.resource.kind}:${action.resource.id}`} resource={action.resource} investmentOnly
    investmentSummary={review=><OriginalWorkSummary key={action.row.itemId} action={action} review={review}/>} readonly={action.row.state==='completed'} onChanged={saved}/>
  </section></DocumentGuardContext.Provider>}
  {action?.kind==='craft'&&<DocumentGuardContext.Provider value={guards.current}><section aria-label="本单工艺沟通">
   <Button label="返回跟单列表" variant="secondary" onClick={()=>void close()}/>
   <WorkbenchFactoryCommunicationPanel {...action.scope} onSaved={saved}/>
  </section></DocumentGuardContext.Provider>}
  <section className="merch-box" ref={region} hidden={Boolean(action)} aria-label={states[route.state]}><h2 ref={listHeading} className="merch-sr" tabIndex={-1}>{states[route.state]}</h2>
  <nav className="merch-nav" aria-label="跟单事项">
   {(Object.keys(states) as (keyof typeof states)[]).map(state=><button type="button" key={state}
    aria-pressed={route.state===state} onClick={()=>change({...route,page:1,state})}>{states[state]}</button>)}

  </nav>
  <div className="merch-filters">
   <OrderSearch value={search} onChange={setSearch}/>
   <div className="merch-kind"><Selector label="业务类型" isLabelHidden value={route.kind??'all'} options={[{value:'all',label:'全部业务'},...Object.entries(labels).map(([value,label])=>({value,label}))]}
    onChange={value=>change({...route,page:1,kind:MerchandiserWorkKindSchema.safeParse(value).data})}/></div>
   {exact&&<small>共 {exact.total} 项</small>}
  </div>
  {error&&<p role="alert">{error} <Button label="重试读取" variant="secondary" onClick={()=>setRetry(value=>value+1)}/></p>}
  {exact&&(exact.items.length===0?<p>没有符合条件的事项。</p>:narrow?<div className="merch-cards">{exact.items.map(row=>
   <article key={row.itemId}>
    <OrderIdentity row={row}/>
    <div className="merch-po">{row.poNumbers.join(' · ')||'PO 待核'} {row.factory&&<small>{row.factory}</small>}</div>
    <div><strong>{row.title}</strong>{row.state==='waiting'&&<small>负责人 {row.responsibleName??'待指定'}</small>}
     <DueTime value={row.dueAt} mobile/></div>
    <div className="merch-do">{operation(row)}</div>
   </article>)}</div>:<div className="merch-list"><Table data={exact.items} idKey="itemId" density="balanced" columns={[
   {key:'orderNumber',header:'订单 / 客户',renderCell:row=><OrderIdentity row={row}/>},
   {key:'poNumbers',header:'PO / 加工厂',renderCell:row=><>{row.poNumbers.join(' · ')||'PO 待核'}<small>{row.factory??'—'}</small></>},
   {key:'title',header:'当前事项',renderCell:row=><><strong>{row.title}</strong><small>{labels[row.kind]}</small></>},
   ...(route.state==='waiting'?[{key:'responsibleName' as const,header:'负责人',renderCell:(row:OriginalWorkRow)=>row.responsibleName??'待指定'}]:[]),
   {key:'dueAt',header:'截止时间',renderCell:row=><DueTime value={row.dueAt}/>},
   {key:'itemId',header:'操作',renderCell:row=><div className="merch-do">{operation(row)}</div>},
  ]}/></div>)}
  {route.page>1||!exact||exact.total>15?
   <ListPagination page={route.page} total={exact?.total??null} totalPages={exact?Math.max(1,Math.ceil(exact.total/15)):null} busy={busy}
   ariaLabel="跟单原任务分页" onPageChange={page=>change({...route,page})}/>:null}
 </section></>;
}
