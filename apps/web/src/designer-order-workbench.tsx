import type {DigitalOrder} from '@dx-rework/contracts/digital-production';
import './designer-order-workbench.css';
import {DevelopmentPrintSheetDirectory} from './development-print-sheet-workspace.js';
import {DevelopmentCraftSamplePanel} from './development-craft-sample-panel.js';
import {DevelopmentFeedbackHistory} from './development-technical-workspace.js';
import {DevelopmentEntryAction,DevelopmentEntryDate,DevelopmentEntryText} from './development-entry-controls.js';
import {useDigitalDetailNavigationGuard} from './use-digital-detail-navigation-guard.js';
import {RevisionCommentIntentContext,type RevisionCommentIntent} from './development-revision-comment-intent.js';
import {Link} from '@astryxdesign/core/Link';
import {useContext,useEffect,useMemo,useState,useSyncExternalStore,type ReactNode} from 'react';
import {BoardFeedbackSyncContext,createBoardFeedbackSync} from './development-board-feedback-sync.js';
import {DesignerBoardDraftReadbackContext} from './designer-board-draft-readback.js';
import {Button} from '@astryxdesign/core/Button';
import {Table} from '@astryxdesign/core/Table';
import type {DevelopmentSheet} from '@dx-rework/contracts/digital-development';
import {beijingCalendarDate} from '@dx-rework/contracts/digital-production';
import {DESIGNER_WORKBENCH_TASK_KINDS,type DevelopmentWorkspaceHandling,type DevelopmentWorkspaceItem} from '@dx-rework/contracts/digital-development-workspace';
import type {JourneyRecord,JourneyStageKey,OrderJourney} from '@dx-rework/contracts/digital-production-journey';
import type {DigitalTask} from '@dx-rework/contracts/digital-production-tasks';
import {createWebUrls} from '../url-contract.js';
import {CockpitOperationLog} from './cockpit-operation-log.js';
import {digitalChildDetailHref} from './digital-detail-route.js';
import {DevelopmentCustomerConfirmation,useDevelopmentExecution} from './digital-development-execution-panel.js';
import {DevelopmentSampleHandoverPanel} from './development-sample-handover.js';
import {developmentShippingLabel,developmentShippingTone} from './development-shipping-display.js';
import {journeyRecordIdentity} from './digital-journey-cockpit-model.js';
import {digitalRequest} from './digital-production-api.js';
import {DigitalReadFailure} from './digital-read-failure.js';
import {DigitalQuotationPanel,type QuotationWorkbenchHeadline} from './digital-quotation-panel.js';
import {DESIGNER_QUOTATION_STATUS_DISPLAY} from '@dx-rework/contracts/digital-quotation';
import {DesignerRelatedOriginals} from './designer-related-originals.js';
import {DESIGNER_ORDER_AREAS,type DesignerOrderArea} from './digital-workspace-navigation.js';
import {ProductionReadinessPanel} from './production-readiness-panel.js';
import {todoRouteHref} from './todo-route-link.js';
import {originalDocumentHref,type OriginalDocumentRef} from './original-document-directory.js';
import {navigateInternalPage} from './internal-navigation.js';
import {useInternalReturnScroll} from './use-internal-return-scroll.js';
import {OrderRushBadge} from './order-rush-badge.js';
import {requestedDesignerCraftReview} from './designer-craft-review-location.js';
import {digitalTaskDisplayStatus} from './digital-workspace-copy.js';

type VisibleArea=Exclude<DesignerOrderArea,'development'>|'quotation'|'shipping';
const labels:Record<VisibleArea,string>={document:'开发单资料',handover:'交资料',customer:'客户评语',quotation:'对客户报价表',shipping:'样衣寄出',records:'订单单据',history:'操作记录'};
const labelsId=(area:VisibleArea)=>`designer-order-${area}`;
const urls=createWebUrls(import.meta.env.BASE_URL);
// Keep the reading and focus order aligned with the layout at both widths.
const stackedWorkbench='(max-width: 900px)';
const isStackedWorkbench=()=>window.matchMedia(stackedWorkbench).matches;
const subscribeStackedWorkbench=(notify:()=>void)=>{
 const media=window.matchMedia(stackedWorkbench);
 media.addEventListener('change',notify);
 return ()=>media.removeEventListener('change',notify);
};
const serverStackedWorkbench=()=>false;
function designerCanExecute(task:DigitalTask,actorId:string|undefined){
 return Boolean(actorId&&task.assigneeId===actorId&&task.requiredRole==='sample_designer'&&
  DESIGNER_WORKBENCH_TASK_KINDS.has(task.taskKind)&&task.canExecute&&task.state==='ready'&&!task.paused);
}

const versionedDocuments=new Set(['development','budget','instruction','quotation']);
function originalRecordHref(record:JourneyRecord,returnTo:string){
 if(record.mode!=='read'||!record.url)return '';
 let href=digitalChildDetailHref(record.url,returnTo,urls.base);
 if(href&&record.domain==='task'){
  const target=new URL(href,'https://workbench.invalid');
  if(target.searchParams.get('task')!==record.id)return '';
  target.searchParams.set('taskView','read');href=target.pathname+target.search;
 }
 return href;
}

function RelatedWorkbenchDocuments({journey,stage,returnTo}:{journey:OrderJourney;stage:JourneyStageKey;returnTo:string}){
 const seen=new Set<string>();
 const entries=(records:Array<{record:JourneyRecord;label:string}>)=>records.flatMap(({record,label})=>{
  if(versionedDocuments.has(record.domain))return [];
  const href=originalRecordHref(record,returnTo),key=journeyRecordIdentity(record);
  if(!href||seen.has(key))return [];
  seen.add(key);return [{href,key,label}];
 });
 const local=entries((journey.stages.find(item=>item.key===stage)?.nodes??[]).flatMap(node=>node.records.map(record=>({record,
   label:[node.subject||node.label,node.round?`第 ${node.round} 轮`:null,journey.lines.find(line=>line.id===record.lineId)?.po].filter(Boolean).join(' · '),
  }))));
 const attached=stage==='creation'?entries(journey.links.map(record=>({record,label:record.domain==='production'?'实时生产看板':record.domain==='sourcing'?'外发原单':'查看关联原记录'}))):[];
 return local.length||attached.length?<ul aria-label="本阶段关联原记录">{[...local,...attached].map(item=><li key={item.key}>
   <Link type="inherit" href={item.href}>{item.label}</Link>
  </li>)}</ul>:<p>当前范围没有其它可查看的关联单据。</p>;
}

export function DesignerHandlingItems({handling,hrefFor,limit=Infinity,showReturnDetails=false}:{handling:DevelopmentWorkspaceHandling;hrefFor:(href:string)=>string;limit?:number;showReturnDetails?:boolean}){
 const [expanded,setExpanded]=useState(false);
 const shown=expanded?handling.items:handling.items.slice(0,limit);
 const labels={mine:'轮到我',waiting:'等别人',returned:'退回要改'};
 return <div className="designer-current-actions">
  {shown.length?<ul>{shown.map(action=>{
   const target=new URL(todoRouteHref(action.route),'https://workbench.invalid');
   if(action.kind==='waiting')target.searchParams.set('taskView','read');
   const href=hrefFor(target.pathname+target.search);
   const description=<>{labels[action.kind]} · {action.label}{action.ownerName?`（${action.ownerName}）`:''}</>;
   return <li key={action.id}>{href?<Link type="inherit" href={href}>{description}{showReturnDetails&&action.kind==='returned'&&<> · 查看退回详情</>}</Link>:description}{action.reason&&<small>{action.reason}</small>}</li>;
  })}</ul>:<span>{handling.complete?'当前没有需要你办理的事项':'暂无已核实的当前任务'}</span>}
  {handling.items.length>limit&&<Button label={expanded?'收起办理事项':`展开其余 ${handling.items.length-limit} 项`} size="sm"
   aria-expanded={expanded} onClick={()=>setExpanded(value=>!value)}/>}
  {!handling.complete&&<small>部分事项尚未核对</small>}
 </div>;
}

export function DesignerOrderWorkbench({sourceId,round,actorId,item,sheet,image,document,confirmationAction,conversionAction,formalOrder,confirmation,confirming,onClose,onChanged}:{sourceId:string;round?:number|undefined;actorId?:string|undefined;item?:DevelopmentWorkspaceItem|undefined;sheet?:DevelopmentSheet|undefined;image?:ReactNode;document:ReactNode;confirmationAction?:ReactNode;conversionAction?:ReactNode;formalOrder?:DigitalOrder|undefined;confirmation:ReactNode;confirming?:boolean;onClose:()=>void;onChanged:()=>void}){
 const [focus,setFocus]=useState<VisibleArea|null>(()=>{
  const area=new URLSearchParams(window.location.search).get('area');
  const prior=DESIGNER_ORDER_AREAS.find(key=>key===area);
  return prior==='development'?'document':prior??null;
 });
 const [openAreas,setOpenAreas]=useState<Set<VisibleArea>>(()=>new Set<VisibleArea>(focus?['document',focus]:['document']));
 const setAreaOpen=(area:VisibleArea,open:boolean)=>setOpenAreas(current=>{
  if(current.has(area)===open)return current;
  const next=new Set(current);if(open)next.add(area);else next.delete(area);return next;
 });
 useEffect(()=>{if(confirming){setAreaOpen('customer',true);setFocus('customer');}},[confirming]);
 const [commentIntent,setCommentIntent]=useState<RevisionCommentIntent|null>(null);
 const boardFeedback=useMemo(()=>createBoardFeedbackSync(sourceId),[sourceId,round,actorId]);
 const draftReadback=useContext(DesignerBoardDraftReadbackContext);
 const [recordRefresh,setRecordRefresh]=useState(0);
 const [records,setRecords]=useState<OrderJourney|null>(null),[recordError,setRecordError]=useState<Error|null>(null);
 const [originalVersionsReady,setOriginalVersionsReady]=useState(false);
 const [handoverReady,setHandoverReady]=useState(false);
 const [handoverProgress,setHandoverProgress]=useState<'complete'|'pending'|'unknown'|'failed'>('unknown');
 const current=sheet?.status==='published'&&(sheet.roundNumber??1)===(sheet.latestRoundNumber??1);
 const reloadRecords=()=>setRecordRefresh(value=>value+1);
 const changed=()=>{reloadRecords();onChanged();};
 useEffect(()=>{
  if(sheet?.sourceId!==sourceId)return;
  const controller=new AbortController();setRecordError(null);
  const load=()=>digitalRequest<OrderJourney>(`journeys/${sourceId}${round?`?round=${round}`:''}`,'GET',undefined,undefined,{signal:controller.signal});
  void (draftReadback?draftReadback.read(load,controller.signal):load())
   .then(value=>{if(!controller.signal.aborted)setRecords(value);})
   .catch(reason=>{if(!controller.signal.aborted){setRecords(null);setRecordError(reason);}});
  return()=>controller.abort();
 },[sourceId,round,recordRefresh,sheet?.sourceId,sheet?.version,draftReadback]);
 useEffect(()=>{
  if(!focus)return;
  if(!sheet||focus==='history'&&!records&&!recordError||focus==='records'&&!recordError&&(!records||!originalVersionsReady))return;
  const summary=window.document.getElementById(labelsId(focus));
  if(!summary)return;
  if(!openAreas.has(focus)){setAreaOpen(focus,true);return;}
  const saved=window.history.state?.dxInternalRestoreScroll;
  if(saved?.path===window.location.pathname+window.location.search){setFocus(null);return;}
  const frame=requestAnimationFrame(()=>{
   const heading=window.document.getElementById(labelsId(focus));
   heading?.scrollIntoView({block:'start'});heading?.focus({preventScroll:true});setFocus(null);
  });
  return()=>cancelAnimationFrame(frame);
 },[focus,sheet,records,recordError,originalVersionsReady,openAreas]);
 // Restore after the actual directory rows have rendered, rather than against
 // its shorter loading state and then letting browser scroll anchoring move it.
 const returningToRecords=new URLSearchParams(window.location.search).get('area')==='records';
 useInternalReturnScroll(Boolean(sheet)&&(!current||handoverReady)&&Boolean(records||recordError)&&(!returningToRecords||Boolean(recordError)||originalVersionsReady));

 const sourceQuery=(area:DesignerOrderArea)=>{
  const target=new URL(window.location.href);target.searchParams.set('area',area);return target.pathname+target.search;
 };
 const region=(area:VisibleArea,content:ReactNode,status?:{label:string;tone?:string})=><details key={area} open={openAreas.has(area)}
  className="dx-production-panel designer-order-area" role="region" aria-labelledby={`${labelsId(area)}-heading`}>
  <summary id={labelsId(area)} onClick={event=>{event.preventDefault();setAreaOpen(area,!openAreas.has(area));}}>
   <h2 id={`${labelsId(area)}-heading`}>{labels[area]}</h2>
   <span className="designer-order-area-status" data-tone={status?.tone}>
    {status?.label??(area==='document'&&sheet?`第 ${sheet.roundNumber??1} 轮 · v${sheet.version}`:area==='quotation'?'待核对':null)}
   </span>
  </summary>
  <div className="designer-order-area-content">{content}</div>
 </details>;

 const journey=item?.journey;
 const exactRecords=records?.sourceId===sourceId&&(!round||records.selectedRound===round)?records:null;
 const orderDate=exactRecords?.cockpitCreationDetails?.find(entry=>entry.subject==='order')?.at;
 const basicFields=sheet?.workbenchBasics??sheet?.document?.workbenchSheet;
 const readResult=(render:(value:OrderJourney)=>ReactNode)=>recordError
  ?<DigitalReadFailure error={recordError} onRetry={reloadRecords} retryLabel="重试读取原记录"/>
  :exactRecords?render(exactRecords):<p role="status">正在读取本单授权记录…</p>;

 const orderId=sheet?.productionOrderId??journey?.orderId;
 const [originalOrder,setOriginalOrder]=useState<DigitalOrder|null>(null);
 const [orderReadError,setOrderReadError]=useState('');
 const [orderReadRetry,setOrderReadRetry]=useState(0);
 const order=formalOrder?.productionOrderId===orderId?formalOrder:originalOrder?.productionOrderId===orderId?originalOrder:null;
 useEffect(()=>{
  if(!orderId||formalOrder?.productionOrderId===orderId)return;
  const controller=new AbortController();setOrderReadError('');
  void digitalRequest<DigitalOrder>(`orders/${orderId}`,'GET',undefined,undefined,{signal:controller.signal})
   .then(value=>{if(!controller.signal.aborted&&value.productionOrderId===orderId&&value.sourceId===sourceId)setOriginalOrder(value);})
   .catch(reason=>{if(!controller.signal.aborted){setOriginalOrder(null);setOrderReadError(reason instanceof Error?reason.message:'正式订单资料读取未完成');}});
  return()=>controller.abort();
 },[orderId,sourceId,formalOrder,orderReadRetry]);
 const procurementOnly=Boolean(sheet?.preorderPublication&&!sheet.preorderPublication.converted
  &&sheet.status==='draft'&&!sheet.productionOrderId&&!journey?.orderId);
 const orderNumber=sheet?.numberedIdentity?.orderNumber??journey?.identity?.businessNumber;
 const styleNumber=journey?.designStyleNo??sheet?.designStyleNo;
 const orderType=sheet?.productionOrderId||journey?.orderId?'正式订单':sheet?.preorderPublication?'预下单':sheet?.status==='published'?'纯开发':sheet?'开发草稿':null;

 return <BoardFeedbackSyncContext.Provider value={boardFeedback}><RevisionCommentIntentContext.Provider value={{target:commentIntent,start:setCommentIntent,
  clear:intent=>setCommentIntent(current=>current===intent?null:current)}}>
  <div className="designer-order-workbench">
  <header className="dx-production-panel designer-order-identity">
   <Button label="返回来源" size="sm" onClick={onClose}/>
   <h1>本单资料</h1>
   <div className="designer-order-summary">{image}<div>
    <h2>{sheet?.document?.workbenchSheet?.styleName?.trim()||'款式（品名）未登记'} <OrderRushBadge value={sheet?sheet.orderRush:item?.orderRush}/></h2>
    {styleNumber&&styleNumber!==orderNumber&&<p>款号 {styleNumber}</p>}
    {sheet?.temporaryStyleNo&&<p>代用款号 {sheet.temporaryStyleNo}</p>}
    {orderType&&<p className="designer-order-type">当前状态 · {orderType}</p>}
    <dl><div><dt>订单ID</dt><dd>{orderNumber||'—'}</dd></div>
     <div><dt>设计师</dt><dd>{journey?.designer??sheet?.designerName??'—'}</dd></div>
     <div><dt>跟单</dt><dd>{journey?.merchandisers.map(person=>person.name??'姓名未登记').join('、')||'—'}</dd></div>
     <div><dt>下单日期</dt><dd>{orderDate?beijingCalendarDate(new Date(orderDate)):'—'}</dd></div>
     {!procurementOnly&&<><div><dt>性别</dt><dd>{sheet?.document?.workbenchSheet?.gender??'—'}</dd></div>
     <div><dt>板类</dt><dd>{sheet?.document?.workbenchSheet?.boardType??'—'}</dd></div>
     <div><dt>打板类型</dt><dd>{sheet?.developmentType??journey?.developmentType??'—'}</dd></div>
     <div><dt>服装模板</dt><dd>{sheet?.document?.template??'—'}</dd></div>
     </>}<div><dt>销售年份</dt><dd>{sheet?.numberedSales?.year??'—'}</dd></div>
     <div><dt>销售系列</dt><dd>{sheet?.numberedSales?.series??'—'}</dd></div>
     <div><dt>品牌</dt><dd>{basicFields?.brand||journey?.customer||sheet?.customerCode||'—'}</dd></div>
     <div><dt>参考款 / 版型说明</dt><dd>{basicFields?.referenceNote||'—'}</dd></div>
     <div><dt>开发资料</dt><dd>{sheet?`第 ${sheet.roundNumber??1} 轮 · v${sheet.version}`:'—'}</dd></div>
     {!procurementOnly&&<div><dt>采用资料</dt><dd>{journey?.adoptedRound?`开发第 ${journey.adoptedRound} 轮`:'—'}{journey?.instructionVersion?` · 制单 v${journey.instructionVersion}`:''}</dd></div>}
    </dl>
    {confirmationAction}
    {conversionAction}
   </div></div>
   {orderId&&orderReadError&&<p role="alert">{orderReadError} <Button label="重试读取正式订单" size="sm" onClick={()=>setOrderReadRetry(value=>value+1)}/></p>}
   {orderId&&(order?.lines.length||journey?.lines.length)?<div className="development-table-scroll" role="region" aria-label="逐 PO 数量与交期" tabIndex={0}>
    {sheet?.canRequestCustomerDate&&<a className="dx-button dx-button--secondary" href={`${urls.pageUrl('ui/digital-production')}?instruction=${encodeURIComponent(orderId)}&returnTo=${encodeURIComponent(window.location.pathname+window.location.search)}#instruction-delivery`}>申请变更客户交期</a>}
    {order?<Table data={order.lines} idKey="lineId" density="balanced" columns={[
     {key:'po',header:'PO',renderCell:line=>line.formalPoNo??line.poNumber??line.formalStyleNo??'未登记'},
     {key:'color',header:'颜色'},
     {key:'sizes',header:'配码',renderCell:line=>line.sizes.map(size=>`${size.size} × ${size.quantity}`).join(' / ')||'—'},
     {key:'deliveryDate',header:'客户交期',renderCell:line=>line.customerWarehouseArrivalDate??line.deliveryDate??'未登记'},
    ]}/>:<Table data={journey?.lines??[]} idKey="id" density="balanced" columns={[
     {key:'po',header:'PO',renderCell:line=>line.po??'未登记'},
     {key:'color',header:'颜色'},
     {key:'orderedQuantity',header:'数量',renderCell:line=>line.orderedQuantity.toLocaleString()},
     {key:'deliveryDate',header:'客户交期',renderCell:line=>journey?.poDeliveryDates?.find(date=>date.lineId===line.id)?.customerWarehouseArrivalDate??'未登记'},
    ]}/>}
   </div>:null}
  </header>
  {procurementOnly?<>{region('document',document)}{confirming&&region('customer',confirmation)}</>:current?<CurrentDevelopmentAreas key={`${sourceId}:${sheet.roundNumber??1}`} sourceId={sourceId} actorId={actorId} revision={sheet.materialEvents.length} changed={changed}
    region={region} sheet={sheet} confirmation={confirmation} documentPanel={region('document',document)} leading={tasks=><>
     <DesignerCurrentHandling sourceId={sourceId} round={sheet.roundNumber??1} tasks={tasks} documentVersion={sheet.version} changed={changed} asOf={exactRecords?.asOf??(journey?.sourceId===sourceId?journey.asOf:undefined)}
      existing={item?.handling?.items.length?<DesignerHandlingItems handling={item.handling} showReturnDetails hrefFor={href=>digitalChildDetailHref(href,sourceQuery('document'),urls.base)}/>:null}/>
    </>} handoverPanel={region('handover',<><DevelopmentSampleHandoverPanel sourceId={sourceId} round={sheet.roundNumber??1} documentVersion={sheet.version}
      refreshRevision={recordRefresh} onReady={setHandoverReady} onProgress={setHandoverProgress}/>
      <ProductionReadinessPanel resource={{kind:'source',id:sourceId}} sourceDocumentVersion={sheet.version} designHandoverOnly embeddedDesignHandover
       handoverSubmitLabel="保存原交接记录" onChanged={changed}/></>,{label:({complete:'完成',pending:'未完成',unknown:'待核对',failed:'读取失败'})[handoverProgress],
       tone:handoverProgress==='complete'?'success':handoverProgress==='pending'?'warning':'neutral'})}
    />
   :<>{region('document',document)}{region('handover',<p>请从当前有效资料查看原交接方式。</p>,{label:({complete:'完成',pending:'未完成',unknown:'待核对',failed:'读取失败'})[handoverProgress],tone:handoverProgress==='complete'?'success':handoverProgress==='pending'?'warning':'neutral'})}{region('customer',sheet?.preorderPublication&&confirmation?confirmation:sheet?.status==='published'?
     <><p>历史轮次只读。办理客户评语请切换到当前已发布轮次。</p>
      <DevelopmentFeedbackHistory key={`${sourceId}:${sheet.roundNumber??1}`} sourceId={sourceId} roundNumber={sheet.roundNumber??1}/></>:
     <p>请切换到当前已发布轮次办理客户评语。</p>)}
     {region('quotation',<p>请从当前有权报价或订单单据查看原版本。</p>)}
     {region('shipping',<p>请从当前轮次查看原寄样记录。</p>)}</>}
  {!procurementOnly&&region('records',readResult(journey=>{
   const openOriginal=(ref:OriginalDocumentRef)=>{
    const href=originalDocumentHref(ref,sourceQuery('records'),urls.base);if(href)void navigateInternalPage(href);
   };
   return <>{sheet?.status==='published'&&sheet.canEdit&&<DevelopmentPrintSheetDirectory key={sourceId} sourceId={sourceId}/>}<DesignerRelatedOriginals key={`${sourceId}:${round??'current'}`} order={journey} materials={sheet?.document?.materials??[]}
    returnTo={sourceQuery('records')} onOriginal={openOriginal} onReady={setOriginalVersionsReady}
    relatedOriginals={(stage,returnTo)=><RelatedWorkbenchDocuments journey={journey} stage={stage} returnTo={returnTo}/>}/></>;
  }))}
  {!procurementOnly&&region('history',readResult(journey=><CockpitOperationLog order={journey} embedded/>))}
 </div></RevisionCommentIntentContext.Provider></BoardFeedbackSyncContext.Provider>;
}

const DESIGNER_PROGRESS_TASKS=new Set(['development_pattern','development_external_pattern','development_cutting','development_sewing',
 'development_craft_dispatch','development_printing','development_embroidery','development_print_embroidery','development_craft_confirmation']);
function DesignerCurrentHandling({sourceId,round,tasks,existing,asOf,documentVersion,changed}:{sourceId:string;round:number;tasks:readonly DigitalTask[];existing:ReactNode;asOf:string|undefined;documentVersion:number;changed:()=>void}){
 const selected=requestedDesignerCraftReview(new URLSearchParams(window.location.search),sourceId);
 const facts=tasks.filter(task=>task.sourceId===sourceId&&task.routeVersion===round&&DESIGNER_PROGRESS_TASKS.has(task.taskKind)&&task.state!=='cancelled');
 const candidate=selected?facts.filter(task=>task.stepRef===selected&&task.taskKind==='development_craft_confirmation'):[];
 const open=candidate.filter(task=>task.state==='ready'||task.state==='blocked');
 const focus=open.length===1?open[0]:candidate.length===1?candidate[0]:undefined;
 useEffect(()=>{
  if(!focus)return;
  const frame=requestAnimationFrame(()=>{
   // Once the matching sample action renders it owns the deep-link focus.
   // Progress and execution arrive independently and must not steal it back.
   if(selected&&document.getElementById(`craft-sample-${selected}`))return;
   const row=document.getElementById(`designer-craft-review-${focus.taskId}`);
   row?.scrollIntoView({block:'nearest'});row?.focus({preventScroll:true});
  });
  return()=>cancelAnimationFrame(frame);
 },[focus?.taskId,selected]);
 return <section className="dx-production-panel designer-order-current" aria-label="当前待办理">
  <h2>当前待办理</h2>{existing}
  {facts.length>0&&<section aria-label="板房与工艺进度"><h3>板房与工艺进度</h3><ul>
   {facts.map(task=>{
    const verified=(quality:DigitalTask['timeQuality']|undefined)=>quality==='现场登记'||quality==='已核实';
    const start=task.enteredAt&&verified(task.timeQuality)?Date.parse(task.enteredAt):NaN;
    const observed=task.acceptanceBusinessNow??asOf;
    const end=task.state==='completed'?(task.completedAt&&verified(task.completedTimeQuality)?Date.parse(task.completedAt):NaN)
     :(task.state==='ready'||task.state==='blocked')&&observed?Date.parse(observed):NaN;
    const elapsed=Number.isFinite(end-start)&&end>=start?`${Math.floor((end-start)/60000)} 分钟`:'待核';
    return <li id={`designer-craft-review-${task.taskId}`} key={task.taskId} tabIndex={-1}>
     {task.label} · {task.assigneeName??'待核对责任人'} · {digitalTaskDisplayStatus(task)} · 停留 {elapsed}
    </li>;
   })}
  </ul></section>}
  <DevelopmentCraftSamplePanel sourceId={sourceId} documentVersion={documentVersion} mode="design" selectedStep={selected} changed={changed}/>
 </section>;
}

function CurrentDevelopmentAreas({sourceId,actorId,revision,changed,region,sheet,confirmation,leading,documentPanel,handoverPanel}:{
 sourceId:string;actorId:string|undefined;revision:number;changed:()=>void;region:(area:VisibleArea,content:ReactNode,status?:{label:string;tone?:string})=>ReactNode;
 sheet:DevelopmentSheet;confirmation:ReactNode;leading:(tasks:readonly DigitalTask[])=>ReactNode;documentPanel:ReactNode;handoverPanel:ReactNode;
}){
 const boardFeedback=useContext(BoardFeedbackSyncContext);
 const controller=useDevelopmentExecution({sourceId,materialRevision:revision,onChanged:changed,boardFeedback});
 const stacked=useSyncExternalStore(subscribeStackedWorkbench,isStackedWorkbench,serverStackedWorkbench);
 const state=controller.state;
 const round=sheet.roundNumber??1;
 const [quoteHeadline,setQuoteHeadline]=useState<QuotationWorkbenchHeadline|null>(null);
 const selectedQuoteHeadline=quoteHeadline?.resource.kind==='source'&&quoteHeadline.resource.id===sourceId&&
  (quoteHeadline.roundNumber===null||quoteHeadline.roundNumber===round)?quoteHeadline.state:'unverified';
 const currentExecution=state?.sheet.sourceId===sourceId&&state.sheet.roundNumber===sheet.roundNumber?state:null;
 const shippingTasks=currentExecution?.tasks.filter(task=>task.sourceId===sourceId&&task.routeVersion===round&&task.taskKind==='development_shipping')??[];
 const shipping=shippingTasks.filter(task=>task.state!=='cancelled').at(-1);
 const shippedTasks=new Set(shippingTasks.filter(task=>task.state==='completed').map(task=>task.taskId));
 const shippingFacts=currentExecution?.routeFacts.filter(item=>item.taskId&&shippedTasks.has(item.taskId)&&item.routeVersion===round&&item.kind==='寄出'
  &&item.payload.sentDate&&item.payload.trackingNo)??[];
 const shippingState=currentExecution?.shippingDisplay?.state??'unknown';
 const canShip=shippingState==='ready'&&Boolean(shipping&&designerCanExecute(shipping,actorId));
 const shippingStatus=controller.readError?{label:'读取失败'}:{label:developmentShippingLabel[shippingState],tone:developmentShippingTone(shippingState)};
 const technical=state?.technical,finalComment=technical?.comments.find(item=>item.isFinal);
 const customerStatus=controller.readError?{label:'读取失败'}:!technical?.enrolled?{label:'待核对'}:
  !finalComment?{label:'待最终批复'}:finalComment.decision==='changes_required'?{label:'客户要求修改',tone:'danger'}:
  technical.effective?.state==='effective'?{label:'已认可 · 已复核',tone:'success'}:technical.effective?.state==='pending_review'?
   {label:'已认可 · 待尺寸复核',tone:'warning'}:{label:'最终批复已登记 · 技术依据待核'};
 const customerPanel=region('customer',<>{confirmation}
   {controller.readError?<DigitalReadFailure error={controller.readError} onRetry={()=>void controller.recheck()} retryLabel="重试读取客户意见"/>:null}
   {state?.sheet.sourceId===sourceId?<DevelopmentCustomerConfirmation controller={controller} direct/>
    :!controller.readError?<p role="status">正在核对办理资格…</p>:null}
   {controller.writeError&&<p role="alert">{controller.writeError}</p>}</>,customerStatus);
 // Each area already has a stable key from region(), preserving in-progress forms on resize.
 const panels=stacked?[documentPanel,handoverPanel,customerPanel]:[documentPanel,customerPanel,handoverPanel];
 return <>{leading(currentExecution?.tasks??[])}<div className="designer-document-feedback-layout">{panels}</div>
  {region('quotation',<DigitalQuotationPanel resource={{kind:'source',id:sourceId}} designerWorkbench={{actorId,roundNumber:round,onHeadline:setQuoteHeadline}} onChanged={changed}/>,DESIGNER_QUOTATION_STATUS_DISPLAY[selectedQuoteHeadline])}
  {region('shipping',controller.readError?
    <DigitalReadFailure error={controller.readError} onRetry={()=>void controller.recheck()} retryLabel="重试读取寄样任务"/>:
    <>{shippingState!=='sent'&&(shipping&&canShip?<DesignerShippingForm key={shipping.taskId} taskId={shipping.taskId} controller={controller}/>:
    <p>{shippingState==='ready'?'已安排本轮寄样，当前仅可查看。':shippingState==='wait_design'?'待本轮最终设计确认完成后，再按原路线办理寄样。':
      shippingState==='wait_tail'?'待本轮尾查完成后继续。':shippingState==='not_applicable'?'按本轮原制作路线不适用寄样。':
      shippingState==='unassigned'?'寄样任务待原有权岗位分派。':shippingState==='paused'?'本轮寄样已暂停。':
      shippingState==='cancelled'?'本轮寄样已取消。':'尚未核到本轮可用的寄样记录，请沿原任务核对。'}
      {shippingState==='ready'&&shipping?.assigneeName&&<> 负责人 · {shipping.assigneeName}</>}</p>)}
    {shippingFacts.map(fact=><dl key={fact.factId} className="development-basic-grid"><div><dt>适用轮次</dt><dd>第 {round} 轮</dd></div>
      <div><dt>实际寄出日期</dt><dd>{fact.payload.sentDate}</dd></div><div><dt>快递号</dt><dd>{fact.payload.trackingNo}</dd></div>
      <div><dt>登记人</dt><dd>{fact.shippingActor||'未登记'}</dd></div></dl>)}</>,shippingStatus)}
 </>;
}

function DesignerShippingForm({taskId,controller}:{taskId:string;controller:ReturnType<typeof useDevelopmentExecution>}){
 const [date,setDate]=useState(''),[tracking,setTracking]=useState(''),[note,setNote]=useState('');
 const {busy,uncertainWrite,writeOutcome,writeError}=controller;
 useDigitalDetailNavigationGuard(Boolean(date||tracking||note)||uncertainWrite,busy,controller.writing,
  '本轮寄样内容尚未保存或确认，确定离开吗？');
 const submit=()=>controller.run('route',{taskId,result:'通过',sentDate:date,trackingNo:tracking.trim(),note,
  nextAssigneeId:null,craftExecution:null});
 const disabled=busy||uncertainWrite;
 const saved=writeOutcome?.path==='route'&&writeOutcome.phase==='committed';
 return <form onSubmit={event=>{event.preventDefault();if(!disabled&&date&&tracking.trim())void submit();}}>
  <div className="development-basic-grid"><DevelopmentEntryDate label="实际寄出日期" visibleLabel isRequired value={date}
    isDisabled={disabled} onChange={value=>setDate(value??'')}/>
   <DevelopmentEntryText label="快递号" visibleLabel isRequired value={tracking} maxLength={100} isDisabled={disabled} onChange={setTracking}/>
   <DevelopmentEntryText label="备注" visibleLabel value={note} maxLength={2000} isDisabled={disabled} onChange={setNote}/>
  </div>
  {writeError&&<p role="alert">{writeError}</p>}
  {uncertainWrite?<DevelopmentEntryAction type="button" disabled={busy} onClick={()=>void controller.recheck()}>
   {saved?'重新读取已保存寄样':'用原内容核对寄样结果'}
  </DevelopmentEntryAction>:<DevelopmentEntryAction type="submit" variant="primary" disabled={busy||!date||!tracking.trim()}>记录寄出</DevelopmentEntryAction>}
 </form>;
}
