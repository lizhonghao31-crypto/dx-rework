import {quotationPriceValid} from '@dx-rework/contracts/digital-quotation';
import {pageAuthorizedCraftOrders,type CraftWorkspaceOrder} from './secondary-craft-order-directory.js';
import {SecondaryCraftCompletionRegion} from './secondary-craft-completion-region.js';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {Badge} from '@astryxdesign/core/Badge';
import {Selector} from '@astryxdesign/core/Selector';
import {Table,type TableColumn} from '@astryxdesign/core/Table';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Surface} from '@dx-rework/ui';
import {formatBusinessDecimal} from '@dx-rework/contracts/business-display';
import {QuotationResourceSchema,type QuotationResource} from '@dx-rework/contracts/digital-quotation';
import {
 SecondaryCraftDecisionSchema,SecondaryCraftDetailSchema,SecondaryCraftDraftSchema,SecondaryCraftListSchema,
 SecondaryCraftReceiptSchema,SecondaryCraftSubmissionSchema,SecondaryCraftSuppliersSchema,type SecondaryCraftDetail,type SecondaryCraftList,
} from '@dx-rework/contracts/secondary-craft-quotation';
import {createWebUrls} from '../url-contract.js';
import {createClientRequestId} from './client-request-id.js';
import {designerAstryxCss} from './designer-astryx.js';
import {digitalRequest,DigitalRequestError} from './digital-production-api.js';
import {DocumentTableScroll} from './document-editor.js';
import {OrderRushBadge} from './order-rush-badge.js';
import {SecondaryCraftEvidenceImage} from './secondary-craft-evidence-image.js';
import './quotation-basis.css';
import './secondary-craft-quotation.css';
import {useForegroundWait} from './foreground-loading.js';
import {unknownWriteResult} from './request-response-feedback.js';
import {SUBMISSION_RECOVERY_WINDOW_MS} from './submission-attempt.js';
import {useForegroundRead} from './use-foreground-read.js';
import {ListPagination} from './list-pagination.js';
import {useDebouncedValue} from './use-debounced-value.js';
import {craftDirectoryReplacement,craftDirectoryRowKey,hasCraftDetailSelection,readCraftDirectoryView,writeCraftDirectoryView,type CraftDirectoryView} from './secondary-craft-directory-view.js';

const urls=createWebUrls(import.meta.env.BASE_URL);
const labels={pending:'待填写',draft:'草稿',submitted:'待审批',approved:'已批准',returned:'已退回'};
const stageLabel={development:'开发',bulk:'大货'};
const modes=[{value:'in_house',label:'内做'},{value:'outsourced',label:'外发'}];
const pathFor=(row:QuotationResource)=>`${row.kind==='order'?'orders':'sources'}/${row.id}/quotation`;
export const secondaryCraftHref=(row?:QuotationResource,rowId?:string,browse?:CraftDirectoryView)=>{
 const params=browse?writeCraftDirectoryView(browse):new URLSearchParams();
 if(row&&rowId){params.set('kind',row.kind);params.set('id',row.id);params.set('craft',rowId);}
 return urls.pageUrl(`ui/secondary-craft-quotation${params.size?'?'+params:''}`);
};
const list=(signal:AbortSignal)=>digitalRequest('secondary-craft-quotations','GET',undefined,undefined,{signal}).then(SecondaryCraftListSchema.parse);

export function SecondaryCraftQuotationPage({search:routeSearch}:{search:string}){
 const search=new URLSearchParams(routeSearch),rowId=search.get('craft');
 const resource=QuotationResourceSchema.safeParse({kind:search.get('kind'),id:search.get('id')});
 const version=search.get('version')??'';
 const browse=readCraftDirectoryView(search);
 return <div className="dx-designer-astryx" lang="zh-CN">
  <style>{designerAstryxCss}</style>
  {hasCraftDetailSelection(search)?(resource.success&&rowId&&/^[0-9a-f-]{36}$/i.test(rowId)&&(!version||/^[1-9]\d*$/.test(version))
   ?<CraftDetail key={`${resource.data.kind}:${resource.data.id}:${rowId}`} resource={resource.data} rowId={rowId} initialVersion={version} browse={browse}/>
   :<Surface><p role="alert">工艺编号无效，请从原报价进入。</p><a href={secondaryCraftHref(undefined,undefined,browse)}>返回报价列表</a></Surface>):<CraftDirectory initial={browse}/>}
 </div>;
}

function CraftDirectory({initial}:{initial:CraftDirectoryView}){
 const read=useForegroundRead('secondary-craft-directory','mine',list);
 useForegroundWait(read.foregroundKey);
 const items=read.value?.items??[];
 const [view,setView]=useState(initial),[searchInput,setSearchInput]=useState(initial.search),search=useDebouncedValue(view.search,250),composing=useRef(false),focus=useRef(initial.focus);
 const change=(patch:Partial<CraftDirectoryView>)=>setView(current=>{const next={...current,...patch};delete next.focus;return next;});
 const current=searchInput===view.search&&view.search===search&&!read.waiting&&!read.error;
 const page=pageAuthorizedCraftOrders(items,{...view,search});
 const craftOptions=[...new Set(items.map(item=>item.label))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
 const focusId=(value:string)=>`secondary-craft-directory-${value}`;
 const ready=Boolean(read.value?.ready);
 useEffect(()=>{
  const id=focus.current;if(!id||!ready)return;
  const frame=requestAnimationFrame(()=>{focus.current=undefined;
   if(document.activeElement!==document.body)return;
   const target=document.getElementById(focusId(id));
   (target??document.querySelector<HTMLInputElement>('#secondary-craft-directory-search'))?.focus({preventScroll:true});
   target?.scrollIntoView({block:'nearest'});
  });
  return ()=>cancelAnimationFrame(frame);
 },[ready]);
 const replaceBrowse=(next:CraftDirectoryView)=>{
  const replacement=craftDirectoryReplacement(new URL(location.href),secondaryCraftHref(),next);
  if(replacement)history.replaceState(history.state,'',replacement);
 };
 useEffect(()=>{if(current&&ready)replaceBrowse({...view,page:page.page});},[current,ready,view,page.page]);
 const perCraft=(order:CraftWorkspaceOrder,render:(item:SecondaryCraftList['items'][number],index:number)=>React.ReactNode)=>
  <div className="secondary-craft-order-lines">{order.crafts.map((item,index)=><div key={item.rowId}>{render(item,index)}</div>)}</div>;
 const columns:TableColumn<CraftWorkspaceOrder>[]=[
  {key:'styleNo',header:'款号 / 工艺',renderCell:order=>perCraft(order,(item,index)=>{
   const id=craftDirectoryRowKey(item),destination={...view,page:page.page,focus:id};
   return <><a className="secondary-craft-directory-link" id={focusId(id)} href={secondaryCraftHref(item.resource,item.rowId,destination)}
    onClick={event=>{if(event.button===0&&!event.defaultPrevented&&!event.metaKey&&!event.ctrlKey&&!event.altKey&&!event.shiftKey)replaceBrowse(destination);}}>{item.styleNo} · {item.label}</a>{index===0&&<OrderRushBadge value={item.orderRush}/>}</>;
  })},
  {key:'customerCode',header:'客户',renderCell:order=>order.customerCode??'—'},
  {key:'round',header:'阶段与资料',renderCell:order=>perCraft(order,item=>`${stageLabel[item.stage]} · 第 ${item.round} 轮 · 资料 v${item.sourceVersion}`)},
  {key:'authorName',header:'报价人',renderCell:order=>perCraft(order,item=>item.authorName??'—')},
  {key:'supplier',header:'工艺厂',renderCell:order=>perCraft(order,item=>item.savedPricing?.mode==='in_house'?'本厂':item.supplier?.name??'—')},
  {key:'savedPricing',header:'价格 / 单位',renderCell:order=>perCraft(order,item=>item.savedPricing?.amount&&item.savedPricing.unit?<span title={`${item.savedPricing.amount} 元 / ${item.savedPricing.unit}`}>{formatBusinessDecimal(item.savedPricing.amount,2)} 元 / {item.savedPricing.unit}</span>:'—')},
  {key:'state',header:'状态',renderCell:order=>perCraft(order,item=>`${labels[item.state]}${item.note?` · ${item.note}`:''}`)},
 ];
 return <Surface><h1>二次工艺报价与选厂</h1>
  <div className="secondary-craft-order-tablist" role="group" aria-label="二次工艺订单分组">
   <Button label="进行中的订单" aria-pressed={!view.bucket} onClick={()=>setView(prior=>{const next={...prior,page:1};delete next.bucket;delete next.focus;return next;})}/>
   <Button label="历史订单" aria-pressed={view.bucket==='history'} onClick={()=>change({bucket:'history',page:1})}/>
  </div>
  <div className="secondary-craft-filters" role="region" aria-label="二次工艺目录筛选">
   <div><TextInput width="100%" id="secondary-craft-directory-search" label="搜索订单 ID、PO、客户或工艺" value={searchInput} onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={event=>{composing.current=false;const next=(event.target instanceof HTMLInputElement?event.target.value:searchInput).slice(0,100);setSearchInput(next);change({search:next,page:1});}} onChange={value=>{const next=value.slice(0,100);setSearchInput(next);if(!composing.current)change({search:next,page:1});}}/></div>
   <div><Selector width="100%" label="报价 / 审批状态" value={view.state} options={[{value:'all',label:'全部状态'},...Object.entries(labels).map(([value,label])=>({value,label}))]} onChange={value=>{if(value==='all'||Object.hasOwn(labels,value))change({state:value as CraftDirectoryView['state'],page:1});}}/></div>
   <div><Selector width="100%" label="工艺项目" value={view.craft} options={[{value:'',label:'全部工艺'},...craftOptions.map(value=>({value,label:value}))]} onChange={craft=>change({craft,page:1})}/></div>
  </div>
  {read.error&&<p role="alert">{read.error.message} <Button label="重试读取" onClick={read.retry}/></p>}
  {read.value?.ready===false&&<p>联合报价流程尚未就绪。</p>}
  {read.value?.ready&&items.length===0&&<p>暂无分配给您的工艺报价或待审批工艺。</p>}
  {ready&&current&&items.length>0&&!page.total&&<p>没有符合条件的工艺报价。</p>}
  {page.items.length>0&&<DocumentTableScroll scrollLabel="二次工艺报价目录"><Table columns={columns} data={page.items} idKey="id" aria-label="二次工艺报价目录" density="compact"/></DocumentTableScroll>}
  {ready&&<ListPagination page={page.page} totalPages={current?page.totalPages:null} total={current?page.total:null} busy={!current} ariaLabel="二次工艺报价分页" onPageChange={target=>change({page:target})}/>}
 </Surface>;
}

function CraftDetail({resource,rowId,initialVersion,browse}:{resource:QuotationResource;rowId:string;initialVersion:string;browse:CraftDirectoryView}){
 const [version,setVersion]=useState(initialVersion),[blocked,setBlocked]=useState(false);
 const [metadata,setMetadata]=useState<SecondaryCraftDetail|null>(null);
 const [work,setWork]=useState<{sourceId:string;round:number;stepId:string;taskId?:string}|null>(null);
 const [receipt,setReceipt]=useState<{original:SecondaryCraftDetail;item:SecondaryCraftDetail}|null>(null);
 useEffect(()=>setVersion(initialVersion),[initialVersion]);
 const path=`${pathFor(resource)}/secondary-craft/${rowId}`;
 const query=version?`?version=${version}`:'';
 const load=useCallback(async(signal:AbortSignal)=>{
  const detail=SecondaryCraftDetailSchema.parse(await digitalRequest(path+query,'GET',undefined,undefined,{signal}));
  if(detail.target.rowId!==rowId||version&&(!detail.historical||detail.version!==Number(version)))throw Error('未读取到请求的工艺版本。');
  return detail;
 },[path,query,rowId,version]);
 const read=useForegroundRead('secondary-craft-detail',path+query,load);
 const visible=!read.waiting&&read.value?(receipt?.original===read.value?receipt.item:read.value):null;
 useEffect(()=>{if(visible){
  setMetadata(visible);
  if(!version)setWork(visible.display?.executionStepId&&visible.target.stage==='development'&&!visible.historical
   ?{sourceId:visible.target.scopeId,round:visible.display.executionRound??visible.target.round,stepId:visible.display.executionStepId,
    ...(visible.display.executionTaskId?{taskId:visible.display.executionTaskId}:{})}:null);
 }},[visible,version]);
 const stable=visible??metadata;
 const formBasis=read.value??(!version&&metadata&&!metadata.historical?metadata:null);
 const selectVersion=(next:string)=>{
  if(blocked||next===version||next&&!stable?.versions.includes(Number(next)))return;
  const address=new URL(location.href);
  if(address.pathname!==secondaryCraftHref()||address.searchParams.get('kind')!==resource.kind||
   address.searchParams.get('id')!==resource.id||address.searchParams.get('craft')!==rowId)return;
  if(next)address.searchParams.set('version',next);else address.searchParams.delete('version');
  history.replaceState(history.state,'',address);
  setReceipt(null);
  setVersion(next);
 };
 const docVersion=visible?.display?.positioning?.documentVersion??(visible?.target.stage==='development'?visible.target.sourceVersion:null);
 return <Surface><a href={secondaryCraftHref(undefined,undefined,browse)}>返回报价列表</a>
  <header className="secondary-craft-heading"><div>
   <h1>{stable?`${stable.target.label}报价`:'工艺报价'}</h1>
   {stable&&<p>{[stable.display?.orderNumber,stable.display?.customerCode,stageLabel[stable.target.stage],
    visible?`第 ${visible.target.round} 轮`:null,visible?(docVersion===null?'设计资料版待核':`资料 v${docVersion}`):null,
    visible?.target.stage==='bulk'?`制单 v${visible.target.sourceVersion}`:null].filter(Boolean).join(' · ')}</p>}
  </div><div className="secondary-craft-version">
   {visible&&<><Badge label={visible.keptOriginalPrice?'沿用原价':visible.display?.completionPriceBlocked&&['pending','draft'].includes(visible.state)?'待报价':labels[visible.state]}
    variant={visible.state==='approved'?'success':visible.state==='returned'?'error':'neutral'}/>
    {visible.version>0&&<span>报价 v{visible.version}</span>}</>}
   {stable&&stable.versions.length>0&&<Selector label="原报价版本" value={version} isDisabled={blocked}
    options={[{value:'',label:'当前工艺报价'},...stable.versions.map(saved=>({value:String(saved),label:`报价 v${saved}`}))]} onChange={selectVersion}/>}
  </div></header>
  <div className="secondary-craft-order-body">
   <section aria-label="报价" aria-busy={read.waiting}><h2>报价</h2>
    {read.waiting&&<p role="status">正在读取报价版本…</p>}
    {read.error&&<p role="alert">{read.error.message} <Button label="重试读取" onClick={read.retry}/></p>}
    {formBasis&&<CraftForm key={path+query} original={formBasis} readPending={read.waiting||Boolean(read.error)} path={path} onBlocked={setBlocked}
     onSaved={item=>setReceipt({original:read.value!,item})}/>}
   </section>
   {!stable?.priceOnly&&<section aria-label="完工提交"><h2>完工提交</h2>
    {work?<SecondaryCraftCompletionRegion key={work.taskId??work.stepId} {...work} canShowAction={Boolean(stable&&!stable.historical&&!version)}
     compositionReadPending={read.waiting||Boolean(read.error)} completionPriceBlocked={stable?.display?.completionPriceBlocked===true}
     onRecheckPrice={read.refreshSilently}/>
     :<p>{visible?.historical?'所选报价历史版只读，当前工艺可从原办理记录查看。':visible?'本道原任务未对应独立的开发工艺步骤，请按原流程办理。':read.error?'报价资料读取失败，未能核对本道任务。':'正在核对本道完工资料…'}</p>}
   </section>}
  </div>
 </Surface>;
}

type Attempt={action:'draft'|'submit'|'decision';body:unknown;expected:number;key:string;startedAt:number};
function CraftForm({original,path,readPending,onBlocked,onSaved}:{original:SecondaryCraftDetail;path:string;readPending:boolean;onBlocked:(blocked:boolean)=>void;onSaved:(item:SecondaryCraftDetail)=>void}){
 const [item,setItem]=useState(original),[edited,setEdited]=useState<SecondaryCraftDetail['draft']>(null);
 const [reason,setReason]=useState(''),[search,setSearch]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [uncertain,setUncertain]=useState<Attempt|null>(null),writing=useRef(false);
 const saved=item.requiresCraftSupplier&&item.draft?.mode==='outsourced'?{...item.draft,supplierId:null}:item.draft;
 const current=edited??saved??{mode:'in_house',supplierId:null,unit:item.target.pricingUnit,unitPrice:'',applicableQuantity:null,note:'',attachmentIds:item.target.attachmentIds};
 const poLines=item.poLines;
 const changedRates=useRef(new Set<string>());
 const rates=poLines?.map(line=>({...line,unitPrice:current.poPrices?.find(p=>p.lineId===line.lineId)?.unitPrice??current.unitPrice}));
 const edit=(value:Partial<typeof current>)=>setEdited({...current,...value} as typeof current);
 const editRate=(index:number,value:string)=>{
  if(!rates)return;
  if(index>0)changedRates.current.add(rates[index]!.lineId);
  const next=rates.map((line,i)=>i===index||index===0&&!changedRates.current.has(line.lineId)&&
   !(saved?.poPrices?.find(old=>old.lineId===line.lineId)?.unitPrice??saved?.unitPrice)?{...line,unitPrice:value}:line);
  edit({poPrices:next,unitPrice:next[0]!.unitPrice,unit:'件'});
 };
 const options=useCallback(async(signal:AbortSignal)=>SecondaryCraftSuppliersSchema.parse(await digitalRequest(
  `${path}?supplierSearch=${encodeURIComponent(search.trim())}`,'GET',undefined,undefined,{signal},
  )),[path,search]);
 const factories=useForegroundRead('secondary-craft-suppliers',item.canEdit&&current.mode==='outsourced'?search.trim():null,options);
 const values=factories.value?.items??[];
 const initialSupplier=item.supplier&&current.supplierId===item.supplier.supplierId&&!values.some(value=>value.supplierId===item.supplier?.supplierId)?[item.supplier]:[];
 const disabled=busy||uncertain!==null||readPending;
 useEffect(()=>{if(!writing.current)setItem(original);},[original]);
 useEffect(()=>onBlocked(disabled||edited!==null||reason.trim().length>0),[disabled,edited,reason,onBlocked]);
 const photo=item.display?.styleImage,positioning=item.display?.positioning;
 const attachmentHref=(type:'style-image'|'positioning-file'|'attachments',attachmentId:string,documentVersion:number,download=false)=>{
  const query=new URLSearchParams({documentVersion:String(documentVersion),expectedVersion:String(item.version)});
  if(item.historical&&item.version>0)query.set('version',String(item.version));
  if(download)query.set('mode','download');
  return urls.apiUrl(`digital-production/${path}/${type}/${attachmentId}?${query}`);
 };
 const evidenceImage=(type:'style-image'|'positioning-file'|'attachments',attachmentId:string,documentVersion:number,label:string)=>
  <SecondaryCraftEvidenceImage key={attachmentHref(type,attachmentId,documentVersion)} label={label} preview={attachmentHref(type,attachmentId,documentVersion)}
   download={attachmentHref(type,attachmentId,documentVersion,true)}/>;
 const originalFile=(type:'positioning-file'|'attachments',attachmentId:string,documentVersion:number)=><>
  <a href={attachmentHref(type,attachmentId,documentVersion)} target="_blank" rel="noreferrer">查看原件</a>{' '}
  <a href={attachmentHref(type,attachmentId,documentVersion,true)}>下载原附件</a>
 </>;
 const legacyAttachments=item.display?.craftFiles??[];
 const send=async(attempt:Attempt)=>{
  if(writing.current)return;
  if(Date.now()-attempt.startedAt>=SUBMISSION_RECOVERY_WINDOW_MS){setError('已超过安全重试期限，请先核对本项最新版本。');return;}
  writing.current=true;
  setBusy(true);setError('');
  try{
   const raw=await digitalRequest(`${path}/${attempt.action}`,attempt.action==='draft'?'PUT':'POST',attempt.body,attempt.key);
   const checked=SecondaryCraftReceiptSchema.safeParse(raw);
   if(!checked.success||checked.data.target.rowId!==item.target.rowId||checked.data.receipt.action!==attempt.action
    ||checked.data.receipt.appliedVersion!==attempt.expected||checked.data.version<attempt.expected)
    throw new DigitalRequestError('保存回执未能确认，请核对本次原请求。',200,'INVALID_RESPONSE');
   changedRates.current.clear();setItem(checked.data);onSaved(checked.data);setEdited(null);setReason('');setUncertain(null);
  }catch(error){
   if(unknownWriteResult(error))setUncertain(attempt);
   setError(error instanceof Error?error.message:'本次操作未确认。');
  }finally{writing.current=false;setBusy(false);}
 };
 const submit=(action:'draft'|'submit'|'decision',decision?:'approved'|'returned')=>{
  if(disabled||writing.current)return;
  if(action!=='decision'&&current.unitPrice&&!quotationPriceValid(current.unitPrice)){setError('工艺报价单价最多两位小数');return;}
  if(action!=='decision'&&current.poPrices&&(current.poPrices.length!==rates?.length||
   current.poPrices.some((line,i)=>line.lineId!==rates?.[i]?.lineId||line.quantity!==rates[i]?.quantity||
    line.color!==rates[i]?.color||line.poNumber!==rates[i]?.poNumber))){setError('本次 PO 或件数已变，请读取原单后核对。');return;}
  if(action!=='decision'&&rates?.some(line=>(action==='submit'||line.unitPrice!=='')&&!quotationPriceValid(line.unitPrice))){setError('请填写每个 PO 单价，最多两位小数。');return;}
  const schema=action==='decision'?SecondaryCraftDecisionSchema:action==='submit'?SecondaryCraftSubmissionSchema:SecondaryCraftDraftSchema;
  const result=schema.safeParse(action==='decision'?{decision,reason,expectedVersion:item.version}:{...current,...(rates?{poPrices:rates,unit:'件'}:{}),expectedVersion:item.version});
  if(!result.success){setError(result.error.issues[0]?.message??'请核对报价输入。');return;}
  void send({action,body:result.data,expected:item.version+(action==='decision'?0:1),key:createClientRequestId(),startedAt:Date.now()});
 };
 const makerForm=item.canEdit&&!item.historical?<div className="secondary-craft-fields">
   <div className="secondary-craft-price-inputs">
   {rates?rates.map((line,i)=><TextInput key={line.lineId} label={`${line.poNumber} ${line.color} · ${line.quantity} 件单价`}
    value={line.unitPrice} onChange={value=>editRate(i,value)} isDisabled={disabled}/>):<>
   <TextInput label="工艺单价"  value={current.unitPrice} onChange={value=>edit({unitPrice:value})} isDisabled={disabled}/>
   <TextInput label="计价单位" value={current.unit} onChange={value=>edit({unit:value})} isDisabled={disabled}/></>}
   </div>
   <Selector label="制作方式" value={current.mode} options={modes} isDisabled={disabled} onChange={value=>{
    if(value==='in_house'||value==='outsourced')edit({mode:value,supplierId:null});
   }}/>
   {current.mode==='outsourced'&&<>
    {item.requiresCraftSupplier&&!current.supplierId&&<p>原厂类型不符、已停用或资料已变，新报价请重新选择印绣花 / 洗水厂。</p>}
    <TextInput label="搜索工艺厂" value={search} onChange={setSearch} isDisabled={disabled}/>
    <Selector label="工艺厂" value={current.supplierId??''} isDisabled={disabled||factories.waiting}
     options={[...initialSupplier,...values].map(value=>({value:value.supplierId,label:`${value.name} · ${value.code}`}))}
     onChange={value=>edit({supplierId:value||null})}/>
    {factories.error&&<p role="alert">{factories.error.message} <Button label="重试读取工艺厂" onClick={factories.retry}/></p>}
    {factories.value&&values.length===0&&<p>暂无符合条件的印绣花 / 洗水厂。</p>}
   </>}
   <TextInput label="报价说明" value={current.note} onChange={value=>edit({note:value})} isDisabled={disabled}/>
   <div className="secondary-craft-actions">
   <Button label="保存工艺报价草稿" variant="secondary" isDisabled={disabled} onClick={()=>submit('draft')}/>
   <Button label="提交工艺报价审批" isDisabled={disabled} onClick={()=>submit('submit')}/>
   </div>
  </div>:null;
 return <div className="secondary-craft-detail">
  <div className="secondary-craft-columns">
  <section aria-label="工艺依据" className="secondary-craft-card quotation-basis">
   <h2>工艺依据</h2>
   <div className="secondary-craft-images">
    <section><h3>本版款图</h3>{photo?evidenceImage('style-image',photo.attachmentId,photo.documentVersion,'本版款图'):<p>本版未登记款图</p>}</section>
    <section><h3>二次工艺定位图</h3>
     {positioning?.files.length?positioning.files.map((file,index)=><figure key={file.attachmentId}>
       {file.kind==='image'?evidenceImage('positioning-file',file.attachmentId,positioning.documentVersion,`二次工艺定位图 ${index+1}`):
        originalFile('positioning-file',file.attachmentId,positioning.documentVersion)}
       <figcaption>{file.filename} · 第 {positioning.round} 轮 · 资料 v{positioning.documentVersion}</figcaption>
      </figure>):<p>{positioning?'本版未上传二次工艺定位图':'该版无可核对的定位图'}</p>}
    </section>
   </div>
   {legacyAttachments.length>0&&<ul>{legacyAttachments.map((file,index)=><li key={file.attachmentId}>
    {file.kind==='image'?evidenceImage('attachments',file.attachmentId,item.target.sourceVersion,`本项工艺附件 ${index+1}`):
     originalFile('attachments',file.attachmentId,item.target.sourceVersion)}
    <span>{file.filename}</span>
   </li>)}</ul>}
   <h3>制作要求</h3><p className="quotation-basis-instructions">{item.target.instructions||'—'}</p>
  </section>
  <section aria-label="报价信息" className="secondary-craft-card">
   <h2>{item.state==='approved'?'已批准报价原值':'报价信息'}</h2>
   <dl className="secondary-craft-summary">
    <dt>单价 / 单位</dt><dd>{item.draft?.poPrices?item.draft.poPrices.map(line=><div key={line.lineId}>
     {line.poNumber} {line.color} · {line.quantity} 件 × {line.unitPrice} 元</div>):item.draft?.unitPrice?`${item.draft.unitPrice} 元 / ${item.draft.unit||'—'}`:'—'}</dd>
    <dt>制作方式</dt><dd>{item.draft?modes.find(mode=>mode.value===item.draft?.mode)?.label:'—'}</dd>
    <dt>工艺厂</dt><dd>{item.draft?.mode==='in_house'?'本厂':item.supplier?.name??'—'}</dd>
    <dt>备注</dt><dd>{item.draft?.note||'—'}</dd>
   </dl>
   {item.note&&<p>退回原因：{item.note}</p>}
   {item.state==='approved'&&item.draft?.unit!==item.target.pricingUnit&&<p>本版已批准，缺少客户报价所用单位的换算依据。</p>}
   {makerForm&&(item.state==='approved'?<details><summary>当前工艺报价 · 开新版</summary>{makerForm}</details>:makerForm)}
  {item.canDecide&&!item.historical&&<div className="secondary-craft-fields">
   {item.requiresCraftSupplier&&<p>原厂类型不符、已停用或资料已变，请退回报价，由本岗人员重新选择印绣花 / 洗水厂。</p>}
   <TextInput label="退回原因" value={reason} onChange={setReason} isDisabled={disabled}/>
   <div className="secondary-craft-actions">
   <Button label="退回本版工艺报价" variant="secondary" isDisabled={disabled} onClick={()=>submit('decision','returned')}/>
   <Button label="批准本版工艺报价" isDisabled={disabled||item.requiresCraftSupplier===true} onClick={()=>submit('decision','approved')}/>
   </div>
  </div>}
  {error&&<p role="alert">{error}</p>}
  {uncertain&&<Button label="重试原请求" isDisabled={busy} onClick={()=>void send(uncertain)}/>}

  </section>
  </div>
 </div>;
}
