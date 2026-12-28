import './cost-reviews.css';
import {createPortal} from 'react-dom';
import {costDraft,costConflict,DesignCostTable,projectDesignCosts} from './design-cost-sheet.js';
import type {DesignCosts} from '@dx-rework/contracts/digital-quotation';
import {QuotationCostDetail} from './quotation-cost-detail.js';
import {ConfirmationAmount,ConfirmedPrice,type DirectPricing} from './quotation-price-form.js';
import {DESIGNER_QUOTATION_STATUS_DISPLAY,DesignerQuotationStatusSchema,type DesignerQuotationStatusCode} from '@dx-rework/contracts/digital-quotation';
import {StatusBadge} from '@dx-rework/ui/production';
import {quotationAmountDisplay} from './quotation-amount-display.js';
import {quotationHistoryFromSearch} from './quotation-history-route.js';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {Button,Surface} from '@dx-rework/ui';
import {budgetDisplayAmount,BudgetDocumentSchema,calculateBudget,type BudgetDocument} from '@dx-rework/contracts/digital-budget';
import {calculateQuotationPricing,QuotationConfirmationSchema,type QuotationPricingInput,type QuotationResource,type QuotationSheet} from '@dx-rework/contracts/digital-quotation';
import {DocumentField,DocumentSection,DocumentToolbar} from './document-editor.js';
import {digitalRequest,DigitalRequestError} from './digital-production-api.js';
import {createClientRequestId} from './client-request-id.js';
import {confirmInApp} from './system-dialog.js';
import {useDigitalDetailNavigationGuard} from './use-digital-detail-navigation-guard.js';
import {SUBMISSION_RECOVERY_WINDOW_MS} from './submission-attempt.js';
import {unknownWriteResult} from './request-response-feedback.js';
import {useForegroundWait} from './foreground-loading.js';
import {registerSessionInvalidator} from './auth-session.js';
import {QuotationWorkbenchPricing,quotationPercentageFraction} from './quotation-workbench-pricing.js';
import {designerAstryxCss} from './designer-astryx.js';
import './digital-budget.css';
import './digital-quotation.css';
const empty=():BudgetDocument=>({fabricType:'',productCategory:'',monthSeries:'',date:null,currency:'人民币',rows:[],freight:'',cm:'',salePrice:'',outsourcingScope:'',outsourcingUnitPrice:'',imageAttachmentIds:[]});
const route=(resource:QuotationResource)=>`${resource.kind==='order'?'orders':'sources'}/${resource.id}/quotation`;
export async function quotationRequest(path:string,resource:QuotationResource,method='GET',body?:unknown,key?:string){
 const value=await digitalRequest<QuotationSheet>(path,method,body,key);
 if(!value||value.resource?.id!==resource.id||value.resource.kind!==resource.kind||!Number.isSafeInteger(value.version)||value.version<0||!Array.isArray(value.rows)||typeof value.fullCost!=='boolean'||typeof value.canStructure!=='boolean'||typeof value.canConfirm!=='boolean'||!Array.isArray(value.assignments)||!['draft','confirmed'].includes(value.status)||(value.document!==null&&!BudgetDocumentSchema.safeParse(value.document).success))throw new DigitalRequestError('未收到可确认的报价回执，请保留输入并核对原请求',200,'INVALID_RESPONSE');
 if(value.designerStatus){
  const status=DesignerQuotationStatusSchema.safeParse(value.designerStatus);
  if(!status.success||status.data.resource.id!==resource.id||status.data.resource.kind!==resource.kind||status.data.quoteId!==value.quoteId||status.data.version!==value.version)
   throw new DigitalRequestError('报价状态的原单或版本待核对，请重新读取',200,'INVALID_RESPONSE');
 }
 if(method!=='GET'){
  const expected=(body as {expectedVersion?:number}|undefined)?.expectedVersion,applied=value.commandReceipt?.appliedVersion;
  const revising=(body as {reviseConfirmed?:boolean}).reviseConfirmed;
  const action=path.endsWith('/cost-review')?'cost-review':path.endsWith('/design-costs')?'design-costs':path.endsWith('/workbench-pricing')?'workbench-pricing-draft':path.endsWith('/confirm')?'confirm':path.includes('/ie-price/')?`ie-price:${path.split('/').at(-1)}`:`pricing-unit:${path.split('/').at(-1)}`;
  if(!Number.isSafeInteger(expected)||applied===undefined||value.commandReceipt?.action!==action||applied!==(action==='cost-review'||(action==='confirm'||action==='workbench-pricing-draft')&&!revising?expected:expected!+1)||value.version<applied)throw new DigitalRequestError('报价操作回执版本不完整，原输入和请求标识保留',200,'INVALID_RESPONSE');
 }
 return value;
}
function QuotationVersionLabels({version,confirmedVersion,costOnly}:{costOnly:boolean;version:number;confirmedVersion:number|null|undefined}){
 return <div className="quotation-version-labels" aria-label="报价版本">
  {confirmedVersion!=null&&<StatusBadge tone="success">已确认 v{confirmedVersion}</StatusBadge>}
  {confirmedVersion!==version&&version>0&&<StatusBadge tone="neutral">{costOnly?'成本明细':confirmedVersion!=null?'新报价稿':'报价稿'} v{version}</StatusBadge>}
 </div>;
}

export type MaterialCostRead={sourceId:string;round:number;documentVersion:number;rows:BudgetDocument['rows']};
export type QuotationWorkbenchHeadline={resource:QuotationResource,state:DesignerQuotationStatusCode,quoteId:string|null,version:number|null,roundNumber:number|null};

export function quotationCostRows(sheet:QuotationSheet){
 if(!sheet.fullCost||!sheet.document)return null;
 // Older confirmations have the frozen commercial rows but no designer progress.
 // Never infer readiness on a current draft, or look up a newer quotation.
 const frozen=!sheet.designerStatus&&sheet.status==='confirmed';
 const complete=new Set(frozen
  ?sheet.document.rows.filter(row=>row.name&&row.unit&&row.consumption!==''&&row.unitPrice!=='').map(row=>row.rowId)
  :sheet.designerStatus?.rows.filter(row=>row.state==='complete').map(row=>row.rowId));
 return {complete,frozen};
}

export function DigitalQuotationPanel({resource,onChanged,originalSnapshot,designerWorkbench}:{resource:QuotationResource;onChanged?:()=>void;originalSnapshot?:QuotationSheet|undefined;designerWorkbench?:{costSlot?:HTMLDivElement|null;onMaterials?:(data:MaterialCostRead|null)=>void;documentVersion?:number;openQuotation?:()=>void;openMaterials?:(()=>void)|undefined;readMaterials?:(proof:{sourceId:string;version:number})=>void;actorId:string|undefined;productionRevision?:number;roundNumber?:number;onHeadline?:(value:QuotationWorkbenchHeadline)=>void}}){
 const [initialHistory]=useState<{version?:number;error?:string}>(()=>originalSnapshot?{version:originalSnapshot.version}:quotationHistoryFromSearch(window.location.search,resource));
 const [originalSheet,setSheet]=useState<QuotationSheet|null>(null),[document,setDocument]=useState<BudgetDocument>(empty);
 const [rowInputs,setRowInputs]=useState<Record<string,{pricingUnit?:string}>>({});
 const [editingRowId,setEditingRowId]=useState<string|null>(null),[recordDirty,setConfirmationDirty]=useState(false);
 const [legacyPricingDirty,setLegacyPricingDirty]=useState(false);
 const confirmationDirty=recordDirty||legacyPricingDirty;
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[dirty,setDirty]=useState(false),[uncertain,setUncertain]=useState(false),[history,setHistory]=useState<number|undefined>(originalSnapshot?.version??initialHistory.version),[retry,setRetry]=useState(0);
 const [basisBlocked,setBasisBlocked]=useState(false),[previousInputs,setPreviousInputs]=useState<string[]>([]);
 const basisRequest=useRef<{quoteId:string;key:string;applied:boolean}|null>(null);
 const [confirmedTotal,setConfirmedTotal]=useState(''),[scope,setScope]=useState<'per_piece'|'order_total'>('per_piece'),[quantity,setQuantity]=useState(''),[taxBasis,setTaxBasis]=useState<'excludes_tax'|'includes_tax'>('excludes_tax'),[evidence,setEvidence]=useState(''),[confirmedDate,setConfirmedDate]=useState('');
 const [adoptedPrice,setAdoptedPrice]=useState<{version:number;input:QuotationPricingInput;price:string}|null>(null);
 const writing=useRef(false),generation=useRef(0),operation=useRef<{path:string;method:string;body:unknown;key:string;startedAt:number}|null>(null),base=route(resource);
 const workbench=designerWorkbench!==undefined;
 const designerId=designerWorkbench?.actorId;
 const ownsQuote=Boolean(designerId&&originalSheet?.designerId===designerId);
 const priceAccess=ownsQuote||Boolean(originalSheet?.requiresWorkbenchPricing&&(originalSheet.canRevisePrice||originalSheet.canConfirm));
 const sheet=workbench&&originalSheet?{
  ...originalSheet,
  canStructure:ownsQuote&&originalSheet.canStructure,
  canConfirm:priceAccess&&originalSheet.canConfirm,
  rows:originalSheet.rows.map(row=>({
   ...row,canEditPricingUnit:ownsQuote&&Boolean(row.canEditPricingUnit),
   canEditPrice:false,
  })),
 }:originalSheet;
 const [costEdit,setCostEdit]=useState<DesignCosts|null>(null);
 const [actionBar,setActionBar]=useState<HTMLDivElement|null>(null);
 const native=sheet?.fullCost&&sheet.document&&sheet.costSheet;
 const draft=native&&sheet?costEdit??costDraft(sheet,native):null;
 const preview=native&&draft?projectDesignCosts(sheet!,native,draft):null;
 const productionRevision=designerWorkbench?.productionRevision??0;
 const lastProduction=useRef(productionRevision);
 const pendingUpdate=lastProduction.current!==productionRevision&&!history;
 useEffect(()=>{
  if(!pendingUpdate||costEdit||dirty||confirmationDirty||busy||uncertain||writing.current||editingRowId||basisBlocked)return;
  lastProduction.current=productionRevision;
  setRetry(value=>value+1);
 },[productionRevision,pendingUpdate,costEdit,dirty,confirmationDirty,busy,uncertain,editingRowId,basisBlocked]);
 const readKey=JSON.stringify([base,history,retry]);
 const [readFailure,setReadFailure]=useState<'unavailable'|'forbidden'|null>(null);
 const [displayedRead,setDisplayedRead]=useState<string|null>(null);
 const [settledRead,setSettledRead]=useState<string|null>(null);
 const refreshing=!initialHistory.error&&settledRead!==readKey;
 const canEditDisplayed=displayedRead===readKey&&!refreshing;
 useForegroundWait(refreshing?readKey:undefined);
 const install=(value:QuotationSheet)=>{setCostEdit(null);setSheet(value);setDocument(value.document??empty());setRowInputs({});setDirty(false);setEditingRowId(null);setConfirmationDirty(false);setLegacyPricingDirty(false);};
 useDigitalDetailNavigationGuard(!!costEdit||dirty||confirmationDirty||uncertain,busy,writing,'报价有未保存或结果未确认的修改，离开不会撤销已发送的请求。确定离开？');
 useEffect(()=>registerSessionInvalidator(()=>{
  generation.current++;writing.current=false;operation.current=null;
  setCostEdit(null);setSheet(null);setDocument(empty());setRowInputs({});
  setDisplayedRead(null);setReadFailure(null);setError('');setBusy(false);setDirty(false);
  setEditingRowId(null);setConfirmationDirty(false);setLegacyPricingDirty(false);setUncertain(false);setAdoptedPrice(null);
  setBasisBlocked(false);setPreviousInputs([]);basisRequest.current=null;
  setConfirmedTotal('');setQuantity('');setEvidence('');setConfirmedDate('');
  setRetry(value=>value+1);
 }),[]);
 useEffect(()=>{
  if(initialHistory.error){setError(initialHistory.error);return;}
  let live=true;
  const epoch=++generation.current;
  setError('');setReadFailure(null);
  void (originalSnapshot?Promise.resolve(originalSnapshot):quotationRequest(`${base}${history?`?version=${history}`:''}`,resource)).then(async value=>{
   if(!live||epoch!==generation.current)return;
   install(value);
   setDisplayedRead(readKey);
   operation.current=null;
  }).catch(error=>{
   if(!live||epoch!==generation.current)return;
   setReadFailure(error instanceof DigitalRequestError&&(error.status===401||error.status===403)?'forbidden':'unavailable');
   if(error instanceof DigitalRequestError&&(error.status===401||error.status===403||error.status===404)){
    setSheet(null);
    setDisplayedRead(null);
   }
   setError(error instanceof Error?error.message:'报价读取失败');
  }).finally(()=>{if(live&&epoch===generation.current)setSettledRead(readKey);});
  return()=>{live=false;generation.current++;};
 },[base,history,readKey,initialHistory.error,originalSnapshot,workbench]);
 // Never discard a local edit on focus, and never advance an edited row
 // to a newer version if it has also changed on the server.
 useEffect(()=>{
  if(!native||!originalSheet||!workbench||originalSnapshot||history||busy||refreshing||uncertain||basisBlocked||editingRowId)return;
  let live=true,reading=false;
  const refresh=async()=>{
   if(reading||window.document.hidden||writing.current)return;
   const epoch=generation.current;
   reading=true;
   try{
    const next=await quotationRequest(base,resource);
    if(!live||epoch!==generation.current||writing.current||next.quoteId!==originalSheet.quoteId||
     !next.costSheet||next.version<originalSheet.version)return;
    if(next.version===originalSheet.version&&next.confirmedVersion===originalSheet.confirmedVersion&&
       next.costPrice?.state===originalSheet.costPrice?.state&&next.costReviews?.[0]?.id===originalSheet.costReviews?.[0]?.id&&next.costReviews?.[0]?.status===originalSheet.costReviews?.[0]?.status&&next.pendingPatternRound===originalSheet.pendingPatternRound&&
       next.costSheet.roundNumber===native.roundNumber&&next.costSheet.expectedDocumentVersion===native.expectedDocumentVersion&&
       next.costSheet.pieces===native.pieces&&next.costSheet.impact===native.impact)return;
    const conflict=costEdit&&costConflict(originalSheet,next,costEdit);
    if(conflict||confirmationDirty||dirty){
     setError(`${conflict||'核价依据'}已更新。当前输入已保留，请核对后重新读取。`);
     return;
    }
    if(costEdit)setCostEdit({...costDraft(next,next.costSheet),loss:costEdit.loss,fees:costEdit.fees,usages:costEdit.usages});
    setSheet(next);setDocument(next.document??empty());
   }catch(e){
    if(!live||epoch!==generation.current||writing.current)return;
    if(e instanceof DigitalRequestError&&[401,403,404].includes(e.status??0)){setSheet(null);setCostEdit(null);}
    setError('核价资料读取失败，请重新读取');
   }finally{reading=false;}
  };
  window.addEventListener('focus',refresh);
  window.document.addEventListener('visibilitychange',refresh);
  return()=>{live=false;window.removeEventListener('focus',refresh);window.document.removeEventListener('visibilitychange',refresh);};
 },[native,originalSheet,workbench,originalSnapshot,history,busy,refreshing,uncertain,basisBlocked,editingRowId,base,resource,confirmationDirty,costEdit,dirty]);
 const accepted=(value:QuotationSheet)=>{
  const changedUsage=costEdit?.usages.length&&value.costSheet&&value.sourceId&&designerWorkbench?.readMaterials;
  install(value);operation.current=null;
  if(changedUsage)changedUsage({sourceId:value.sourceId!,version:value.costSheet!.expectedDocumentVersion});
  else onChanged?.();
 };
 const mutate=async(path:string,method:string,body:unknown)=>{
  if(originalSnapshot)return;
  if(confirmationDirty&&sheet?.requiresWorkbenchPricing&&(path.includes('/pricing-unit/')||path.endsWith('/design-costs')&&!(body as DesignCosts).draft&&!(body as DesignCosts).confirmation)&&
   !await confirmInApp('修改成本会重新计算报价，尚未保存的报价输入会丢失。确定继续？'))return;
  if(!canEditDisplayed||writing.current||uncertain||basisBlocked)return;writing.current=true;setBusy(true);setError('');const epoch=generation.current;
  const op={path,method,body:JSON.parse(JSON.stringify(body)) as unknown,key:createClientRequestId(),startedAt:Date.now()};operation.current=op;
  try{const value=await quotationRequest(path,resource,method,op.body,op.key);if(epoch!==generation.current)return;accepted(value);}
  catch(e){if(epoch!==generation.current)return;const unknown=e instanceof DigitalRequestError?e.resultUnknown:unknownWriteResult(e);setUncertain(unknown);if(!unknown)operation.current=null;
   if(e instanceof DigitalRequestError&&e.code==='QUOTATION_BASIS_SYNC_REQUIRED'){
    setBasisBlocked(true);
    const proposed:string[]=[];
    for(const [id,fields] of Object.entries(rowInputs))for(const [field,value] of Object.entries(fields)){
     const label=field==="pricingUnit"?"计价单位":null;
     if(label)proposed.push(`${document.rows.find(row=>row.rowId===id)?.name??'原报价行'}${label}：${value}`);
    }
    if(path.endsWith('/confirm')&&sheet?.requiresWorkbenchPricing){
     const attempted=QuotationConfirmationSchema.parse(body);
     proposed.push(`拟登记的客户确认：${attempted.customerConfirmedTotal} 元 · 单件 · ${attempted.taxBasis==='excludes_tax'?'不含税':'含税'}`,
      `税率：${attempted.workbenchPricing?.tax?.rate||'未填'}`,`客户确认依据：${attempted.evidenceNote}`,`客户确认时间：${attempted.confirmedAt}`);
    }else if(confirmationDirty||path.endsWith('/confirm'))proposed.push(
     `拟登记的客户确认：${confirmedTotal} 元 · ${scope==='per_piece'?'单件':`整单 ${quantity} 件`} · ${taxBasis==='excludes_tax'?'不含税':'含税'}`,
     `客户确认依据：${evidence}`,`客户确认时间：${confirmedDate}`);
    setPreviousInputs(proposed);
    setError(sheet?.canStructure?e.message:'原单的报价依据已变更，本次没有保存。请通知本单设计师同步后再读取。');
   }else setError(e instanceof Error?e.message:'报价提交失败，输入保留');
  }
  finally{if(epoch===generation.current){writing.current=false;setBusy(false);}}
 };
 const recover=async()=>{const op=operation.current;if(!op||writing.current||!uncertain)return;if(Date.now()-op.startedAt>=SUBMISSION_RECOVERY_WINDOW_MS){setError('已超过原请求安全恢复期限，请核对原报价版本，不能生成新请求重发');return;}const epoch=generation.current;writing.current=true;setBusy(true);try{const value=await quotationRequest(op.path,resource,op.method,op.body,op.key);if(epoch!==generation.current)return;accepted(value);setUncertain(false);setError('');}catch(e){if(epoch===generation.current)setError(e instanceof Error?e.message:'原报价回执仍未确认');}finally{if(epoch===generation.current){writing.current=false;setBusy(false);}}};
 const reload=async()=>{
  if(refreshing||writing.current)return;
  if(basisBlocked&&sheet?.quoteId){
   const epoch=generation.current;
   writing.current=true;setBusy(true);setError('');
   try{
    if(sheet.canStructure){
     const request=basisRequest.current??{quoteId:sheet.quoteId,key:createClientRequestId(),applied:false};
     basisRequest.current=request;
     if(!request.applied){
      const result=await digitalRequest<QuotationSheet>(`${base}/refresh-basis`,'POST',{quoteId:request.quoteId},request.key);
      if(result?.quoteId!==request.quoteId||result.commandReceipt?.action!=='refresh-basis'
       ||!Number.isSafeInteger(result.commandReceipt.appliedVersion)||result.version<result.commandReceipt.appliedVersion)
       throw new DigitalRequestError('同步回执待确认，请用同一请求继续核对',200,'INVALID_RESPONSE');
      request.applied=true;
     }
    }
    const latest=await quotationRequest(base,resource);
    if(epoch!==generation.current)return;
    install(latest);setAdoptedPrice(null);setConfirmedTotal('');setQuantity('');setEvidence('');setConfirmedDate('');
    basisRequest.current=null;setBasisBlocked(false);onChanged?.();
   }catch(error){if(epoch===generation.current)setError(error instanceof Error?error.message:'读取报价失败，原输入保留');}
   finally{if(epoch===generation.current){writing.current=false;setBusy(false);}}
   return;
  }
  if(!uncertain&&(costEdit||dirty||confirmationDirty)&&!await confirmInApp('重新载入会丢弃本页未保存修改，确定继续？'))return;
  if(uncertain){try{const current=await quotationRequest(base,resource);setError(`当前报价 v${current.version}，原请求结果仍未确认；输入和请求标识保留`);}catch(e){setError(e instanceof Error?e.message:'读取失败');}return;}
  setRetry(v=>v+1);
 };
 const usingProposal=adoptedPrice&&adoptedPrice.version===sheet?.version&&scope==='per_piece'&&taxBasis==='excludes_tax'&&confirmedTotal===adoptedPrice.price;
 const confirm=()=>{if(!sheet||dirty){setError('请先保存报价修改，再记录客户确认');return;}
  if(adoptedPrice&&adoptedPrice.version!==sheet.version){setError('成本版本已更新，请重新核对并采用测算结果');return;}
  if(sheet.requiresWorkbenchPricing&&!usingProposal){setError('请先采用当前报价测算，再登记客户实际确认');return;}
  const input=QuotationConfirmationSchema.safeParse({expectedVersion:sheet.version,customerCode:sheet.customerCode,customerConfirmedTotal:confirmedTotal,amountScope:scope,quantity:scope==='order_total'?Number(quantity):null,quantityUnit:'件',currency:'人民币',taxBasis,sourceKind:'explicit_customer_confirmation',sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',evidenceNote:evidence,confirmedAt:confirmedDate?new Date(confirmedDate).toISOString():'',...(usingProposal?{workbenchPricing:adoptedPrice.input}:{})});if(!input.success){setError(input.error.issues[0]?.message??'请补齐客户确认信息');return;}void mutate(`${base}/confirm`,'POST',input.data);};
 const validDocument=BudgetDocumentSchema.safeParse(document),totals=validDocument.success?calculateBudget(validDocument.data):null;
 const costOnly=sheet?.costPrice?.state==='confirmed'&&!!sheet.workbenchReadiness?.canConfirm;
 const needsPrice=sheet?.costPrice?.state==='changed'||sheet?.costPrice?.state==='invalid';
 const workbenchPricing=!costOnly&&!sheet?.pendingPatternRound&&(ownsQuote||sheet?.requiresWorkbenchPricing&&sheet.canConfirm)&&(!native||sheet?.canEditCosts||sheet?.requiresWorkbenchPricing&&sheet.canConfirm)&&!history&&sheet?.status==='draft'&&sheet.quoteId;
 const saveCosts=(edit:DesignCosts)=>void mutate(`${base}/design-costs`,'PUT',edit);
 const direct:DirectPricing|undefined=!sheet?.pendingPatternRound&&sheet?.requiresWorkbenchPricing&&!history&&(!workbench||priceAccess)?{
  actionBar:native&&workbench?actionBar:null,
  draftCosts:costEdit&&preview?{valid:!preview.error,cost:preview.total?.cost??null,
   save:(input,record)=>saveCosts({...costEdit,...(input?{draft:{input,record}}:{})})}:undefined,
  onDirty:setConfirmationDirty,canConfirm:sheet.canConfirm||!!sheet.canRevisePrice,
  onConfirm:(input,price,record)=>{
   const proposal=QuotationConfirmationSchema.safeParse({...record,customerCode:sheet.customerCode,expectedVersion:sheet.version,
    ...(sheet.canRevisePrice?{reviseConfirmed:true}:{}),customerConfirmedTotal:price,amountScope:'per_piece',quantity:null,
    quantityUnit:'件',currency:'人民币',taxBasis:input.tax?.basis,sourceKind:'explicit_customer_confirmation',
    sourceField:'customerConfirmedTotal',templateVersion:'online-quotation-v1',workbenchPricing:input});
   if(!proposal.success){setError('请核对报价和客户确认信息');return;}
   if(costEdit)saveCosts({...costEdit,confirmation:proposal.data});
   else void mutate(`${base}/confirm`,'POST',proposal.data);
  },
 }:undefined;
 const onHeadline=designerWorkbench?.onHeadline;
 const projection=sheet?.designerStatus,expectedRound=designerWorkbench?.roundNumber;
 const sameRound=!projection?.roundNumber||!expectedRound||projection.roundNumber===expectedRound;
 const statusCode:DesignerQuotationStatusCode=refreshing||basisBlocked||onHeadline&&history!==undefined?'unverified':readFailure??(sameRound?projection?.state:undefined)??'unverified';
 const currentStatus=canEditDisplayed&&!basisBlocked&&history===undefined&&sameRound?projection:undefined;
 const quoteId=currentStatus?.quoteId??null,quoteVersion=currentStatus?.version??null,quoteRound=currentStatus?.roundNumber??null;
 useEffect(()=>onHeadline?.({resource:{kind:resource.kind,id:resource.id},state:statusCode,quoteId,version:quoteVersion,roundNumber:quoteRound}),
  [onHeadline,resource.kind,resource.id,statusCode,quoteId,quoteVersion,quoteRound]);
 const displayStatus=DESIGNER_QUOTATION_STATUS_DISPLAY[statusCode];
 // Both parts of the same screen display the authorized, saved worksheet.
 // Do not publish tentative edits or values from an older document or round.
 const changeView=designerWorkbench?.costSlot&&native&&native.expectedDocumentVersion===designerWorkbench.documentVersion&&
  native.roundNumber===designerWorkbench.roundNumber&&canEditDisplayed&&!basisBlocked&&!readFailure&&history===undefined&&
  !pendingUpdate&&!sheet?.pendingPatternRound&&!confirmationDirty&&!costEdit&&!busy&&!uncertain?originalSheet:null;
 const onMaterials=designerWorkbench?.onMaterials;
 useLayoutEffect(()=>{
  const costs=changeView?.costSheet;
  onMaterials?.(costs&&changeView.sourceId&&changeView.document?{sourceId:changeView.sourceId,round:costs.roundNumber,
   documentVersion:costs.expectedDocumentVersion,rows:changeView.document.rows}:null);
 },[changeView,onMaterials]);
 const confirmedPricing=sheet?.costPrice?.state==='confirmed'?sheet.costPrice.pricing:sheet?.status==='confirmed'?sheet.confirmedPricing:null;
 const customerCost=(costOnly||costEdit)&&preview?preview.total?.cost??null:confirmedPricing?.cost;
 const ratio=confirmedPricing&&customerCost!==confirmedPricing.cost
  ?calculateQuotationPricing(customerCost??null,{field:'customerUnitPrice',value:confirmedPricing.customerUnitPrice}):confirmedPricing;
 const costRows=sheet?quotationCostRows(sheet):null;
 const correctUnit=(row:QuotationSheet['rows'][number])=>!history&&row.canEditPricingUnit&&sheet&&
  <details className="qp-unit"><summary>补正计价单位</summary>
   <div className="quotation-row-input">
    <label>计价单位<input aria-label={`${row.name}计价单位`} value={rowInputs[row.rowId]?.pricingUnit??row.unit} maxLength={100} disabled={busy||uncertain||editingRowId!==null&&editingRowId!==row.rowId} onChange={e=>{setEditingRowId(row.rowId);setRowInputs(v=>({...v,[row.rowId]:{...v[row.rowId],pricingUnit:e.target.value}}));setDirty(true);}}/><small>单位改变后仅重核本行用量，不自动换算。</small></label>
    {row.pricingUnitSource&&<small>计价单位补正版 v{row.pricingUnitSource.version} · {new Date(row.pricingUnitSource.recordedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</small>}
    <Button disabled={busy||uncertain||!rowInputs[row.rowId]?.pricingUnit?.trim()||rowInputs[row.rowId]?.pricingUnit===row.unit} onClick={()=>void mutate(`${base}/pricing-unit/${row.rowId}`,'POST',{expectedVersion:sheet.version,pricingUnit:rowInputs[row.rowId]?.pricingUnit})}>保存计价单位</Button>
   </div>
  </details>;
 const readinessReasons=sheet?.workbenchReadiness?.reasons??[];
 const pendingReason=!costOnly&&sheet?.fullCost&&sheet.status==='draft'&&!history&&!basisBlocked
  ?readinessReasons.length?readinessReasons.join('、'):
   sheet.craftApprovalState==='waiting'?'待工艺审批':
   sheet.automatic&&sheet.rows.some(row=>row.assignment.priceRole==='ie_reviewer'&&!row.unitPrice)?'待IE加工价':
   sheet.workbenchReadiness?.canConfirm?'报价资料已齐，待客户确认。':
   sheet.automatic&&sheet.complete===false?'报价资料待补齐。':null:null;
 return <Surface><section className="quotation-editor dx-doc-budget"><DocumentToolbar title={native?"成本核价单":workbench?"对客户报价表":"客户报价表"} status={busy?'提交中':uncertain?'原提交结果待确认':(costEdit||dirty||confirmationDirty)?'未保存修改':sheet?workbench?`v${sheet.version} · ${sheet.status==='confirmed'||costOnly?'客户已确认':'报价草稿'}`:'':'读取中'}>
  {sheet&&<QuotationVersionLabels costOnly={costOnly} version={sheet.version} confirmedVersion={sheet.status==='confirmed'?sheet.version:sheet.confirmedVersion}/>}
 </DocumentToolbar>{pendingUpdate&&<p role="status">生产资料已更新，当前输入已保留。请核对最新报价。</p>}{error&&<p role="alert">{error}</p>}{uncertain?<><Button disabled={busy} onClick={()=>void recover()}>使用原内容核对报价提交</Button><Button disabled={busy} onClick={()=>void reload()}>仅核对当前版本</Button></>:<Button disabled={busy||refreshing} onClick={()=>void reload()}>{basisBlocked&&sheet?.canStructure?'同步并重新读取报价':'重新读取报价'}</Button>}
 {previousInputs.length>0&&<details><summary>核对上次未保存的输入</summary><p>仅供核对，不会自动覆盖当前报价。</p><ul>{previousInputs.map((value,index)=><li key={index}>{value}</li>)}</ul></details>}
 {workbench&&<div className="quotation-designer-state" aria-label="当前报价状态">
   <StatusBadge tone={displayStatus.tone}>{displayStatus.label}</StatusBadge>
   {sheet?.designerStatus&&canEditDisplayed&&!basisBlocked&&sameRound&&<><span>已完成 {sheet.designerStatus.completed}/{sheet.designerStatus.applicable} 项</span>
    {sheet.designerStatus.reasons.length>0&&<p>{sheet.designerStatus.reasons.join('、')}</p>}</>}
 </div>}
 {sheet&&<>{workbench?<div className="budget-heading"><p>设计编号：<strong>{sheet.designStyleNo}</strong></p><p>客户：{sheet.customerCode??'通用开发'}</p><p>{!costOnly&&sheet.status==='draft'&&sheet.confirmedVersion!==null?'客户上次确认版':'客户当前确认版'}：{sheet.confirmedVersion??'尚未确认'}</p></div>:
 <header className="quotation-detail-summary" aria-label="报价摘要">
  <h2>{sheet.designStyleNo}{sheet.presentation?.styleName&&<> · {sheet.presentation.styleName}</>}</h2>
  <p>{[sheet.customerCode??'通用开发',sheet.presentation?.round?`第 ${sheet.presentation.round} 轮`:'',
   sheet.presentation?.sourceVersion?`开发资料 v${sheet.presentation.sourceVersion}`:'',
  ].filter(Boolean).join(' · ')}</p>

  {pendingReason&&<p aria-label="当前报价稿办理状态">{pendingReason}</p>}
 </header>}
 {sheet.priorCraftRows?.length&&<details><summary>历史工艺报价（不计入本版金额）</summary><table><thead><tr><th>阶段</th><th>工艺</th><th>单位</th><th>原单价</th></tr></thead><tbody>{sheet.priorCraftRows.map(({row,stage})=><tr key={row.rowId}><td>{stage==='development'?'开发':'大货'}</td><td>{row.name}</td><td>{row.unit}</td><td>{quotationAmountDisplay(row.unitPrice,'未填写')}</td></tr>)}</tbody></table></details>}
 <label>查看报价版本<select aria-label="查看报价版本" disabled={Boolean(originalSnapshot)||busy||uncertain} value={history??''} onChange={async e=>{const next=e.target.value?Number(e.target.value):undefined;if((costEdit||dirty||confirmationDirty)&&!await confirmInApp('切换版本将丢弃未保存修改，继续？'))return;setHistory(next);}}><option value="">当前报价</option>{sheet.versions.map(v=><option key={v} value={v}>客户确认版 {v}</option>)}</select></label>
 <fieldset className="quotation-read-fields" disabled={!canEditDisplayed||basisBlocked}>
 {workbenchPricing?<div className={workbench?undefined:'dx-designer-astryx quotation-proposal-panel'}>
  {!workbench&&<><style data-designer-style="astryx-v0.7.16">{designerAstryxCss}</style><h3>报价测算 · 拟对客金额</h3></>}
  <QuotationWorkbenchPricing key={workbenchPricing+":"+sheet.version+":"+retry} direct={direct} path={base} quoteId={workbenchPricing} version={sheet.version}
  refresh={retry} onLegacyEdit={setLegacyPricingDirty} internalStatus={!workbench} disabled={busy||uncertain||dirty} rowNames={new Map(sheet.rows.map(row=>[row.rowId,row.name]))}
  onAdopt={(input,price)=>{setAdoptedPrice({version:sheet.version,input,price});setConfirmedTotal(price);setScope('per_piece');setTaxBasis('excludes_tax');setConfirmationDirty(true);}}/></div>
:null}
 {sheet.pendingPatternRound&&<p role="status">等待第 {sheet.pendingPatternRound} 轮纸样。以下为上轮核价，仅供查看。</p>}
 {canEditDisplayed&&(sheet.status==='confirmed'||costOnly)&&sheet.fullCost&&sheet.confirmation&&<div id="quote-cost-reference">
  <ConfirmedPrice key={sheet.quoteId+':'+sheet.version+':'+retry+':'+history} direct={direct}
  currentCost={customerCost}
  multiplier={ratio?.multiplierPercent?quotationAmountDisplay(ratio.multiplierPercent)+'%':ratio?.exactMultiplierPercent?quotationPercentageFraction(ratio.exactMultiplierPercent)+'%':'—'} disabled={busy||uncertain||dirty} sheet={sheet}
  onSave={(input,record)=>void mutate(`${base}/workbench-pricing`,'PUT',{expectedVersion:sheet.version,input,record,...(sheet.canRevisePrice?{reviseConfirmed:true}:{})})}/></div>}
 {native&&ownsQuote&&sheet.confirmedVersion&&sheet.costReviews&&!history&&!originalSnapshot&&
  <section className="cr-design" aria-label="财务审核">
   <strong>{needsPrice?'待客户确认报价，确认后可送财务':sheet.costReviews[0]?('核价 v'+sheet.costReviews[0].revision+' · '+({pending:sheet.costReviews[0].financeApprovedAt?'财务已通过 · 待伍云峰终审':'待财务审核',approved:sheet.costReviews[0].financeApprovedAt?'财务已通过 · 终审已通过':'财务已通过',returned:sheet.costReviews[0].financeApprovedAt?'终审已退回':'财务已退回'})[sheet.costReviews[0].status]):'客户已确认报价 · 待送财务'}</strong>
   {sheet.costReviews[0]?.reason&&<span className="cr-reason">{sheet.costReviews[0].rowName} · {sheet.costReviews[0].reason}</span>}
   {sheet.costReviews[0]&&sheet.costReviews[0].version!==sheet.version&&<span>当前明细已更新，上次审核仅对应当时的核价单。</span>}
   {(sheet.canEditCosts||sheet.canSendFormalCosts)&&!needsPrice&&sheet.costReviews[0]?.status!=='pending'&&!(sheet.costReviews[0]?.status==='approved'&&
    sheet.costReviews[0].version===sheet.version&&sheet.costReviews[0].confirmationVersion===sheet.confirmedVersion&&sheet.costReviews[0].pieces===native.pieces)&&
    <button type="button" disabled={busy||uncertain||dirty||confirmationDirty||!!costEdit||!!sheet.pendingPatternRound||!sameRound||sheet.workbenchReadiness?.canConfirm===false}
     onClick={()=>void mutate(base+'/cost-review','POST',{expectedVersion:sheet.version,confirmationVersion:sheet.confirmedVersion,
      documentVersion:native.expectedDocumentVersion,round:native.roundNumber,previousReview:sheet.costReviews?.[0]?.id??null})}>提交财务审核</button>}
   {!!sheet.costReviews.length&&<details><summary>送审记录 · {sheet.costReviews.length}</summary>
    {sheet.costReviews.map(r=><p key={r.id}>核价 v{r.revision} · 客户确认报价 v{r.confirmationVersion} · 成本 {quotationAmountDisplay(r.cost)} 元/件 · {r.status==='approved'?'已通过':r.status==='pending'?(r.financeApprovedAt?'待伍云峰终审':'待财务审核'):r.rowName+' · '+r.reason}</p>)}</details>}
  </section>}
 {native&&draft&&preview?<DesignCostTable sheet={sheet} source={native} draft={draft} preview={preview}
  edit={setCostEdit} save={()=>saveCosts(draft)} dirty={!!costEdit} disabled={busy||uncertain||!!history||!sameRound||!!sheet.pendingPatternRound}
  materials={designerWorkbench?.openMaterials} correctUnit={row=>!costEdit&&correctUnit(row)}/>:
  costRows&&<QuotationCostDetail sheet={sheet} {...costRows} correctUnit={correctUnit}/>}
 {!workbenchPricing&&!workbench&&sheet.fullCost&&sheet.status==='draft'&&<DocumentSection id="quote-cost-reference" title="内部成本参考（不含税）"><p>当前明细暂计：{totals?quotationAmountDisplay(totals.cost):'输入待核'} 元／件。客户确认金额须另按真实确认记录填写，本参考不自动作为客户确认价。</p>{document.rows.some(r=>r.consumption===''||r.unitPrice==='')&&<p>仍有用量或价格待负责岗位填写；暂计金额不表示报价资料已齐。</p>}</DocumentSection>}
 {(!workbench||!sheet.automatic)&&sheet.status==='draft'&&sheet.confirmation&&<details id="quote-confirmed-basis">
   <summary>上次确认 v{sheet.confirmedVersion} · <ConfirmationAmount record={sheet.confirmation}/></summary>
   <p>{sheet.confirmedBy} · {new Date(sheet.confirmation.confirmedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})} · {sheet.confirmation.evidenceNote}</p>
 </details>}
 {!sheet.customerCode&&<p>客户尚未明确，可先保存报价草稿，不能记录客户确认。</p>}{sheet.canConfirm&&!direct&&<DocumentSection id="quote-confirmation" title="记录客户报价确认"><p>请按客户实际确认的报价填写金额与口径，系统不会从旧Excel字段猜取金额。含税口径可记录，但须对齐后才能与当前不含税预算比较。</p><div className="budget-heading"><label>客户确认金额<DocumentField id="quotation-confirmed-amount" label="客户确认金额" value={confirmedTotal} displayValue={quotationAmountDisplay(confirmedTotal,'')} disabled={busy||uncertain} onValue={value=>{setConfirmedTotal(value);setConfirmationDirty(true);}} numeric/></label><label>金额口径<select value={scope} disabled={busy||uncertain} onChange={e=>{setScope(e.target.value as typeof scope);setConfirmationDirty(true);}}><option value="per_piece">每件</option><option value="order_total">整单总额</option></select></label>{scope==='order_total'&&<label>确认件数<input aria-label="确认件数" value={quantity} disabled={busy||uncertain} onChange={e=>{setQuantity(e.target.value);setConfirmationDirty(true);}}/></label>}<label>税费口径<select value={taxBasis} disabled={busy||uncertain} onChange={e=>{setTaxBasis(e.target.value as typeof taxBasis);setConfirmationDirty(true);}}><option value="excludes_tax">不含税</option><option value="includes_tax">含税</option></select></label><label>客户真实确认时间<input type="datetime-local" value={confirmedDate} disabled={busy||uncertain} onChange={e=>{setConfirmedDate(e.target.value);setConfirmationDirty(true);}}/></label><label>确认依据与原记录位置<textarea aria-label="客户确认依据" value={evidence} disabled={busy||uncertain} maxLength={2000} onChange={e=>{setEvidence(e.target.value);setConfirmationDirty(true);}}/></label></div>{sheet.craftApprovalState==='waiting'&&<p>待本单采用的全部工艺报价批准后可确认。</p>}<Button variant="primary" disabled={busy||uncertain||dirty||sheet.complete===false||Boolean(sheet.requiresWorkbenchPricing&&!sheet.workbenchReadiness?.canConfirm)||sheet.craftApprovalState==='waiting'||Boolean(sheet.requiresWorkbenchPricing&&!usingProposal)} onClick={confirm}>{sheet.requiresWorkbenchPricing?'确认报价':'记录客户报价确认并检查预算生成条件'}</Button></DocumentSection>}

 {designerWorkbench?.costSlot&&changeView&&createPortal(<>
    <span>全单预计成本 <strong>{preview?.total?.orderCost?'¥'+budgetDisplayAmount(preview.total.orderCost):'—'}</strong></span>
    <span>平均成本 <strong>{preview?.total?'¥'+budgetDisplayAmount(preview.total.cost):'—'}</strong> / 件</span>
    {confirmedPricing&&!needsPrice&&sheet.confirmation?.amountScope==='per_piece'&&<span>已确认 <strong>¥{budgetDisplayAmount(sheet.confirmation.customerConfirmedTotal)}</strong>
     {sheet.confirmation.taxBasis==='includes_tax'?'（含税）':'（不含税）'}</span>}
    <button type="button" onClick={designerWorkbench.openQuotation}>查看费用明细</button>
   </>,designerWorkbench.costSlot)}
 {native&&workbench&&<div ref={setActionBar} className="dcs-actions"/>}
 </fieldset></>}
 </section></Surface>;
}
