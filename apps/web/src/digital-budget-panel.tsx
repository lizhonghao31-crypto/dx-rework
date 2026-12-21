import {budgetOrderSale} from '@dx-rework/contracts/digital-quotation';
import {uploadAttachmentWithRecovery} from "./attachment-upload-recovery.js";
import {useDocumentUploadPreviews} from "./document-upload-previews.js";
import { useEffect, useRef, useState } from "react";
import { Button, Surface } from "@dx-rework/ui";
import { BUDGET_SECTIONS, BudgetDocumentSchema, calculateBudget, type BudgetDocument, type BudgetRow, type BudgetSheet } from "@dx-rework/contracts/digital-budget";
import type { DigitalOrder } from "@dx-rework/contracts/digital-production";
import {SUBMISSION_RECOVERY_WINDOW_MS} from "./submission-attempt.js";
import {unknownWriteResult} from "./request-response-feedback.js";
import { DigitalRequestError, digitalRequest } from "./digital-production-api.js";
import { createClientRequestId } from "./client-request-id.js";
import { sha256Hex } from "./attachment-upload.js";
import { confirmInApp } from "./system-dialog.js";
import { createWebUrls } from "../url-contract.js";
import { DocumentTableScroll, DocumentAddRow, DocumentAnchors, DocumentErrors, DocumentField, DocumentSection, DocumentToolbar, useDocumentFieldLocator } from "./document-editor.js";
import { budgetColumns as columns, budgetFieldLabels, budgetIssues, budgetFieldChapter } from "./digital-budget-validation.js";
import { DigitalBudgetPrint } from "./digital-budget-print.js";
import { NavigationIcon } from "./navigation-icons.js";
import { useDigitalDetailNavigationGuard } from "./use-digital-detail-navigation-guard.js";
import {productionWorkspaceDomainHref} from "./digital-detail-route.js";
import "./digital-budget.css";
import {quotationAmountDisplay} from './quotation-amount-display.js';
import {compareQuotationBudget,quotationRowDelta} from '@dx-rework/contracts/digital-quotation';
import {quotationHref} from './digital-quotation-panel.js';
import './digital-quotation.css';
import {BudgetWashingFeesPanel} from './budget-washing-fees.js';
function budgetDeltaText(delta:ReturnType<typeof quotationRowDelta>){
  if(delta.amount===null||delta.kind==='equal')return delta.label;
  const sign=delta.kind==='up'?'+':'';
  return <>{delta.label} <span title={`精确金额 ${sign}${delta.amount} 元`}>{sign}{quotationAmountDisplay(delta.amount)} 元</span></>;
}


const urls = createWebUrls(import.meta.env.BASE_URL);
const newRow = (section: BudgetRow["section"], category = ""): BudgetRow => ({ rowId: createClientRequestId(), section, category, name: "", specification: "", unit: "", supplier: "", consumption: "", unitPrice: "" });
const initial = (): BudgetDocument => ({ fabricType: "", productCategory: "", monthSeries: "", date: null, currency: "人民币", freight: "", cm: "", salePrice: "", outsourcingScope: "", outsourcingUnitPrice: "", imageAttachmentIds: [],
  rows: [...Array.from({ length: 5 }, () => newRow("主料", "面料")), ...Array.from({ length: 2 }, () => newRow("主料", "里料")),
    ...[...Array<string>(6).fill("通用物料"), ...Array<string>(3).fill("拉链"), ...Array<string>(3).fill("扣类"), ...Array<string>(3).fill("橡筋类"), ...Array<string>(3).fill("装饰牌标"), ...Array<string>(4).fill("花边/织带"), ...Array<string>(3).fill("其它")].map(category => newRow("辅料", category)),
    ...Array.from({ length: 4 }, () => newRow("外发工序"))] });

export async function budgetRequest(path:string,orderId:string,method="GET",body?:unknown,key?:string):Promise<BudgetSheet>{
 const value=await digitalRequest<BudgetSheet>(path,method,body,key);
 let valid=Boolean(value&&value.productionOrderId===orderId&&Number.isSafeInteger(value.version)&&value.version>=0&&["draft","published"].includes(value.status)&&typeof value.canEdit==="boolean"&&typeof value.canSubmitSourcing==="boolean"&&typeof value.designerName==="string"&&(value.merchandiserName===null||typeof value.merchandiserName==="string")&&(value.versions===undefined||Array.isArray(value.versions)&&value.versions.every(version=>Number.isSafeInteger(version)&&version>0)));
 if(valid&&value.document!==null){try{valid=Boolean(value.document&&Array.isArray(value.document.rows)&&value.document.rows.every(row=>row&&typeof row.rowId==="string")&&Array.isArray(value.document.imageAttachmentIds)&&value.document.imageAttachmentIds.every(id=>typeof id==="string"));if(valid)calculateBudget(value.document);}catch{valid=false;}}
 if(valid&&method!=="GET"){const expected=(body as {expectedVersion?:number}|undefined)?.expectedVersion;valid=BudgetDocumentSchema.safeParse(value.document).success&&Number.isSafeInteger(expected)&&(method==="PUT"?value.version===expected!+1&&value.status==="draft":(path.endsWith("/publish")&&value.version===expected&&value.status==="published"||path.endsWith("/adopt-quotation")&&value.version===expected!+1&&value.status==="draft"));}
 if(!valid)throw new DigitalRequestError(method==="GET"?"预算资料返回不完整，尚未确认当前资料；请重新读取":"未收到可确认的预算提交回执，请先核对原预算版本，避免重复提交",200,"INVALID_RESPONSE");
 return value;
}
export function DigitalBudgetPanel({ order, onClose, initialVersion:requestedVersion, embedded=false,contained=false,onVersionChange,onChapterChange,originalSnapshot }: { originalSnapshot?:BudgetSheet|undefined;order: DigitalOrder; onClose: () => void; onChapterChange?:((chapter:string)=>void)|undefined; onVersionChange?:((version:number|undefined)=>void)|undefined; initialVersion?: number | undefined; contained?:boolean;embedded?:boolean }) {
  const previews=useDocumentUploadPreviews({onFailureRemoved:message=>setError(current=>current===message?'':current)});
  const [initialVersion,setInitialVersion]=useState(requestedVersion);
  const [sheet, setSheet] = useState<BudgetSheet | null>(null), [doc, setDoc] = useState<BudgetDocument>(initial);
  const [uncertain,setUncertain]=useState(false),generation=useRef(0);
  const [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false), [error, setError] = useState("");
  const writing = useRef(false), operation = useRef<{ payload: string; key: string; path:string;method:string;body:unknown;startedAt:number } | null>(null);
  const confirmingCopy = useRef(false);
  const root = useRef<HTMLElement>(null), templateDefaults = useRef(new Map<string,string>()), completedUploads = useRef(new Map<string,string>());
  const [activated, setActivated] = useState(new Set<string>()), [showTemplates, setShowTemplates] = useState(false), [validationMode, setValidationMode] = useState<"save"|"publish"|null>(null);
  const [summaryFits,setSummaryFits]=useState(false);
  const revealField=(id:string)=>{const chapter=budgetFieldChapter(id,doc);if(chapter){onChapterChange?.(chapter);if(chapter.startsWith('budget-section-'))setShowTemplates(true);}};
  const locateField=useDocumentFieldLocator(revealField);
  const install = (value:BudgetSheet) => { const next=value.document??initial(); templateDefaults.current=new Map(value.document?[]:next.rows.map(row=>[row.rowId,row.category]));setActivated(new Set());setSheet(value);setDoc(next);setDirty(false);setValidationMode(null); };
  const base = `orders/${order.productionOrderId}/budget`;
  const originalImage=(id:string)=>urls.apiUrl(`digital-production/${base}/original-versions/${originalSnapshot!.version}/attachments/${id}`);
  useEffect(() => { let live = true;previews.reset();completedUploads.current.clear();generation.current++;operation.current=null;writing.current=false;setBusy(false);setUncertain(false);setError("");void (originalSnapshot?Promise.resolve(originalSnapshot):budgetRequest(`${base}${initialVersion?`?version=${initialVersion}`:""}`,order.productionOrderId)).then(value => { if (live) { install(value); } }).catch(reason => { if (live) setError(reason.message); }); return () => { live = false;generation.current++; }; }, [base,initialVersion,order.productionOrderId,originalSnapshot]);
  useDigitalDetailNavigationGuard(dirty||uncertain,busy,writing,uncertain?"原预算提交结果尚未确认；离开不会撤销提交，并会丢失本页原请求标识。确定离开？":"有未保存修改，确定离开？");

  useEffect(()=>{const element=root.current?.querySelector<HTMLElement>(".budget-document-summary");if(!element)return;const measure=()=>{const toolbar=root.current?.querySelector(".dx-doc-toolbar");setSummaryFits(element.getBoundingClientRect().height+(toolbar?.getBoundingClientRect().height??0)+32<=window.innerHeight);};const observer=new ResizeObserver(measure);observer.observe(element);window.addEventListener("resize",measure);measure();return()=>{observer.disconnect();window.removeEventListener("resize",measure);};},[Boolean(sheet)]);
  const edit = (patch: Partial<BudgetDocument>) => { if(originalSnapshot)return;setDoc(current => ({ ...current, ...patch })); setDirty(true); };
  const changeRow = (rowId: string, patch: Partial<BudgetRow>) => {setActivated(current=>new Set([...current,rowId]));edit({ rows: doc.rows.map(row => row.rowId === rowId ? { ...row, ...patch } : row) });};
  const run = async (publish: boolean, copyPublished = false) => {
    if (originalSnapshot||!sheet || !sheet.canEdit || writing.current || uncertain || (sheet.status==="published"&&!copyPublished)) return;
    if(copyPublished&&(publish||sheet.status!=="published"||initialVersion!==undefined||!sheet.document))return;
    const currentGeneration=generation.current;
    const saveDocument=copyPublished?sheet.document!:doc;
    setValidationMode(publish?"publish":"save");
    const problems=budgetIssues(saveDocument,publish);if(problems.length){setError("");requestAnimationFrame(()=>locateField(problems[0]!.id));return;}
    writing.current = true; setBusy(true); setError("");
    const write=async(path:string,method:string,body:unknown)=>{
      const payload=JSON.stringify([path,body]);if(operation.current?.payload!==payload)operation.current={payload,key:createClientRequestId(),path,method,body:JSON.parse(JSON.stringify(body)),startedAt:Date.now()};
      const command=operation.current,value=await budgetRequest(command.path,order.productionOrderId,command.method,command.body,command.key);if(operation.current===command)operation.current=null;return value;
    };
    try {
      let value=sheet;
      if(!publish||dirty||!sheet.document){
        value=await write(base,"PUT",{expectedVersion:sheet.version,document:saveDocument});
        if(currentGeneration!==generation.current)return;setSheet(value);setDoc(value.document!);setDirty(false);previews.saved();
      }
      if(publish)value=await write(`${base}/publish`,"POST",{expectedVersion:value.version,...(value.comparison?.policy==='quote_v1'?{sourceQuoteVersion:value.comparison.quoteVersion}:{})});
      if(currentGeneration!==generation.current)return;setSheet(value);setDoc(value.document!);setDirty(false);previews.saved();
    }
    catch (reason) { if(currentGeneration===generation.current){const unknown=reason instanceof DigitalRequestError?reason.resultUnknown:unknownWriteResult(reason);setUncertain(unknown);if(!unknown)operation.current=null;setError(reason instanceof Error ? reason.message : "预算提交结果尚未确认，请核对原预算版本");} }
    finally { if(currentGeneration===generation.current){writing.current = false; setBusy(false);} }
  };
  const retryOriginal=async()=>{
    const command=operation.current;if(!uncertain||!command||writing.current)return;
    if(Date.now()-command.startedAt>=SUBMISSION_RECOVERY_WINDOW_MS){setError("原预算提交已超过安全恢复期限，不能重发；请核对本单预算版本历史，仍不明确请管理员核查");return;}
    const currentGeneration=generation.current;writing.current=true;setBusy(true);setError("");
    try{const value=await budgetRequest(command.path,order.productionOrderId,command.method,command.body,command.key);if(currentGeneration!==generation.current)return;if(operation.current===command)operation.current=null;setUncertain(false);install(value);previews.saved();}
    catch(reason){if(currentGeneration===generation.current)setError(`${reason instanceof Error?reason.message:"未收到可确认的回执"}；原预算提交结果仍未确认，请核对原记录`);}
    finally{if(currentGeneration===generation.current){writing.current=false;setBusy(false);}}
  };
  const copyPublished = async () => {
    if(uncertain||!sheet?.canEdit||sheet.status!=="published"||initialVersion!==undefined||writing.current||confirmingCopy.current)return;
    confirmingCopy.current=true;
    try{if(await confirmInApp("另存为新草稿？当前已发布版本及历史图片保持不变，新草稿修改后须单独发布。",{confirmLabel:"另存为新草稿"}))await run(false,true);}
    finally{confirmingCopy.current=false;}
  };
  const upload = async (files: File[]) => {
    if (originalSnapshot||!files.length || writing.current || uncertain) return;previews.start(files,undefined,upload);
    const uploadGeneration=generation.current;writing.current = true; setBusy(true); setError("");
    try {
      const associated=new Set(doc.imageAttachmentIds);
      const limits = await digitalRequest<{ maxUploadBytes: number }>(`${base}/upload-limits`);
      for (const file of files) {try{
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw Error("请上传 JPG、PNG 或 WebP 图片");
        if (file.size > limits.maxUploadBytes) throw Error(`${file.name}超过上传大小限制`);
        const fingerprint=`${file.name}:${file.size}:${await sha256Hex(file)}`;
        const prior=completedUploads.current.get(fingerprint);if(prior&&associated.has(prior)){previews.uploaded(file,prior);continue;}
        if(associated.size>=8)throw Error("预算图片最多8张");
        const ready=await uploadAttachmentWithRecovery(file,`budget:${base}:${initialVersion??'current'}`,{
          createIntent:input=>digitalRequest(`${base}/upload-intents`,'POST',input),
          finalize:id=>digitalRequest(`${base}/attachments/${id}/finalize`,'POST',{}),
        },fingerprint.slice(fingerprint.lastIndexOf(':')+1));
        if(uploadGeneration!==generation.current)return;const intent=ready;
        previews.uploaded(file,intent.attachmentId);completedUploads.current.set(fingerprint,intent.attachmentId);associated.add(intent.attachmentId);
        setDoc(current => ({ ...current, imageAttachmentIds: [...current.imageAttachmentIds, intent.attachmentId] })); setDirty(true);
      }catch(reason){if(uploadGeneration!==generation.current)return;const message=reason instanceof Error?reason.message:"上传失败";previews.failed(file,message);setError(message);}}
    } catch (reason) {if(uploadGeneration===generation.current){const message=reason instanceof Error?reason.message:"上传失败";for(const file of files)previews.failed(file,message);setError(message);}}
    finally { if(uploadGeneration===generation.current){writing.current = false; setBusy(false);} }
  };
  const valid = BudgetDocumentSchema.safeParse(doc), totals = sheet?.status==='published'?sheet.totals:valid.success ? calculateBudget(valid.data,budgetOrderSale(sheet?.comparison?.confirmation)) : null;
  const comparison=sheet?.comparison,previewComparison=valid.success&&comparison?.confirmation?compareQuotationBudget(valid.data,comparison.confirmation,order.lines.reduce((sum,line)=>sum+line.sizes.reduce((n,s)=>n+s.quantity,0),0)):null;
  const omittedQuoteRows=comparison?.baseline?.rows.filter(row=>row.name&&!doc.rows.some(current=>current.rowId===row.rowId))??[];
  const adopt=async()=>{
    if(!sheet?.canAdoptQuotation||writing.current||uncertain)return;
    if(!await confirmInApp('采用最新客户确认报价？同步原报价费用，保留独立费用，形成待复核草稿；旧发布版本不变。'))return;
    const currentGeneration=generation.current;writing.current=true;setBusy(true);setError('');
    const body={expectedVersion:sheet.version,sourceQuoteVersion:comparison!.currentConfirmedVersion};
    const command={payload:JSON.stringify([`${base}/adopt-quotation`,body]),key:createClientRequestId(),path:`${base}/adopt-quotation`,method:'POST',body,startedAt:Date.now()};operation.current=command;
    try{const value=await budgetRequest(command.path,order.productionOrderId,command.method,body,command.key);if(currentGeneration!==generation.current)return;install(value);operation.current=null;}
    catch(reason){if(currentGeneration===generation.current){const unknown=reason instanceof DigitalRequestError?reason.resultUnknown:unknownWriteResult(reason);setUncertain(unknown);if(!unknown)operation.current=null;setError(reason instanceof Error?reason.message:'采用报价结果待确认');}}
    finally{if(currentGeneration===generation.current){writing.current=false;setBusy(false);}}
  };
  const amount = quotationAmountDisplay;
  const readonly=Boolean(originalSnapshot)||uncertain||embedded||!sheet?.canEdit||sheet.status==="published", issues=validationMode?budgetIssues(doc,validationMode==="publish"):[];
  const issue=(id:string)=>issues.find(item=>item.id===id)?.message;
  const sourceRow=(row:BudgetRow)=>!!row.poPrices||!!sheet?.outsourcingIeBasis&&
    (sheet.outsourcingIeBasis.rowId===row.rowId||!!comparison?.baseline?.rows.some(item=>item.rowId===row.rowId));
  const field = (key: keyof typeof budgetFieldLabels, numeric=false) => {const id=`budget-${key}`,label=budgetFieldLabels[key]!;return <label>{label}<DocumentField id={id} label={label} value={String(doc[key as keyof BudgetDocument]??"")} {...(numeric?{displayValue:amount(String(doc[key as keyof BudgetDocument]??""),"")}: {})} onValue={value=>edit({[key]:key==="date"?(value||null):value})} readonly={readonly||key==='cm'&&!!sheet?.outsourcingIeBasis&&!sheet.costSourceIssue||key==='salePrice'&&comparison?.policy==='quote_v1'} disabled={busy} numeric={numeric} multiline={key==="outsourcingScope"} type={key==="date"?"date":"text"} maxLength={numeric?21:key==="outsourcingScope"?1000:100} issue={issue(id)} onBlur={numeric?()=>setValidationMode(current=>current??"save"):undefined}/></label>;};
  const unused=(row:BudgetRow)=>templateDefaults.current.has(row.rowId)&&row.category===templateDefaults.current.get(row.rowId)&&!activated.has(row.rowId)&&[row.name,row.specification,row.unit,row.supplier,row.consumption,row.unitPrice].every(value=>value==="");
  const addRow=(section:BudgetRow["section"])=>{const spare=doc.rows.find(row=>row.section===section&&unused(row));const row=spare??newRow(section);if(!spare)edit({rows:[...doc.rows,row]});setActivated(current=>new Set([...current,row.rowId]));requestAnimationFrame(()=>document.getElementById(`budget-${row.rowId}-category`)?.focus());};
  const removeRow=async(row:BudgetRow)=>{if(!unused(row)&&Object.keys(columns).some(key=>Boolean(row[key as keyof typeof columns]))&&!await confirmInApp("删除这条预算明细？已保存的历史版本不受影响。"))return;edit({rows:doc.rows.filter(item=>item.rowId!==row.rowId)});};
  const reload=async()=>{if(writing.current||dirty&&!uncertain&&!await confirmInApp("重新载入将丢弃未保存修改，确定继续？"))return;const currentGeneration=generation.current;setBusy(true);try{const value=await budgetRequest(`${base}${initialVersion?`?version=${initialVersion}`:""}`,order.productionOrderId);if(currentGeneration!==generation.current)return;if(uncertain)setError(`当前读取到预算 v${value.version} · ${value.status==="published"?"已发布":"草稿"}；原提交回执仍未确认，原输入和请求标识保留。`);else{install(value);setError("");}}catch(reason){if(currentGeneration===generation.current)setError(reason instanceof Error?reason.message:"读取失败");}finally{if(currentGeneration===generation.current)setBusy(false);}};
  return <><Surface><section ref={root} className="budget-editor dx-doc-budget">
    <DocumentToolbar title="成本预算表" status={busy?"保存中":uncertain?"原预算提交结果待确认，原输入已保留":error&&dirty?"保存失败，修改未保存":dirty?"未保存修改":sheet?`${initialVersion?"历史已发布预算":sheet.status==="published"?"已发布预算":sheet.version?"预算草稿 · 已保存":"预算草稿"} · 预算版本 ${sheet.version} · ${readonly?"只读":"可编辑"}`:"待读取预算"}>
      {!embedded&&!contained&&<Button disabled={busy} onClick={onClose}>返回</Button>}
      {!embedded&&sheet?.canEdit&&sheet.status==="published"&&sheet.document&&initialVersion===undefined&&<Button disabled={busy||uncertain} onClick={()=>void copyPublished()}>另存为新草稿</Button>}
      {!readonly&&<><Button disabled={busy} onClick={()=>void run(false)}>保存预算</Button>{sheet?.canPublish&&<Button variant="primary" disabled={busy} onClick={()=>void run(true)}>最终发布</Button>}</>}
      <Button disabled={!sheet?.document||dirty||busy} onClick={()=>window.print()}>打印 / 保存 PDF</Button>
    </DocumentToolbar>
    <p className="budget-mobile-overview">{order.designStyleNo} · {order.customerCode} · 成本 {amount(totals?.cost)} · 利润 {amount(totals?.profit)}</p>
    {sheet&&<label>查看预算版本<select aria-label="查看预算版本" disabled={busy||embedded||uncertain} value={initialVersion??''} onChange={async event=>{const version=event.target.value?Number(event.target.value):undefined;if(writing.current||dirty&&!await confirmInApp('切换版本将丢弃未保存修改，确定继续？'))return;setInitialVersion(version);const url=new URL(window.location.href);if(version)url.searchParams.set('budgetVersion',String(version));else url.searchParams.delete('budgetVersion');window.history.replaceState(window.history.state,'',url);onVersionChange?.(version);}}>{!embedded&&<option value="">当前资料</option>}{sheet.versions?.map(version=><option key={version} value={version}>已发布版本 {version}</option>)}</select></label>}
    {previews.view}<DocumentErrors issues={issues} error={error} onLocateField={revealField}/>
    {!embedded&&<a className="dx-button dx-button--secondary budget-controls" href={quotationHref({kind:'order',id:order.productionOrderId},window.location.pathname+window.location.search)}>客户报价协作</a>}
    {comparison&&<section aria-label="客户报价对照"><p>{comparison.policy==='legacy'?comparison.reason:`客户确认报价 ${comparison.quoteVersion?`v${comparison.quoteVersion}`:'尚未采用'} · ${dirty&&previewComparison?previewComparison.reason:comparison.reason}`}</p>{comparison.confirmedQuoteTotal!==null&&<p>{comparison.netUnitLimit?`客户含税确认 ${amount(comparison.confirmedQuoteTotal)} 元/件 · 不含税预算上限`:'客户确认上限'}：{amount(comparison.netUnitLimit??comparison.confirmedQuoteTotal)} 元（{comparison.amountScope==='order_total'?'整单':'每件'}） · 当前预算可比总额：{amount(dirty?previewComparison?.budgetComparableTotal:comparison.budgetComparableTotal,'口径待核')} 元</p>}{sheet?.canAdoptQuotation&&<Button disabled={busy||dirty||uncertain} onClick={()=>void adopt()}>明确采用最新报价并复核预算</Button>}</section>}
    {omittedQuoteRows.length>0&&<details><summary>本预算缺少的原报价明细 · {omittedQuoteRows.length} 项</summary><ul>{omittedQuoteRows.map(row=><li key={row.rowId}>{row.name} · {row.specification||'未分规格'} · 单位{row.unit} · 原用量{row.consumption} · 原单价{amount(row.unitPrice)}</li>)}</ul></details>}
    {sheet?.costSourceIssue&&<p role="alert">{sheet.costSourceIssue}，请核对后再发布。</p>}
    {sheet?.pendingCost!==undefined&&<p role="status">按最新报价测算成本（未确认）：{amount(sheet.pendingCost)} 元/件</p>}
    {comparison?.pendingQuotationVersion&&<p>报价协作有尚未获客户确认的修改 v{comparison.pendingQuotationVersion}，请核对成本变化；当前比较仍使用已确认版，不自动改动预算或合同。</p>}
    {uncertain?<section aria-label="原预算提交恢复"><Button disabled={busy} onClick={()=>void retryOriginal()}>使用原内容核对预算提交</Button><Button disabled={busy} onClick={()=>void reload()}>仅核对当前预算版本</Button><p>读取当前版本不等于取得原提交回执；核对期间不会生成新请求或自动重发。</p></section>:null}
    {error&&!uncertain&&/更新|版本|冲突/.test(error)&&<Button disabled={busy} onClick={()=>void reload()}>重新载入最新版本</Button>}
    {sheet?.sourcingBlockedReason&&initialVersion===undefined&&<p role="status">{sheet.sourcingBlockedReason}</p>}
    {sheet?.canSubmitSourcing&&initialVersion===undefined&&!dirty&&<a className="dx-button dx-button--secondary budget-controls" href={productionWorkspaceDomainHref(`${urls.pageUrl("ui/sourcing/create")}?budget=${order.productionOrderId}&budgetVersion=${sheet.version}`,window.location.search)}>核实预算并进入外发申请</a>}
    {sheet?.linkedIeCorrection&&!dirty&&<a className="dx-button dx-button--secondary budget-controls" href={productionWorkspaceDomainHref(
      urls.pageUrl(`ui/sourcing/orders/${sheet.linkedIeCorrection.sourcingCaseId}?edit=correction&budgetVersion=${sheet.linkedIeCorrection.budgetVersion}&orderVersion=${sheet.linkedIeCorrection.orderVersion}`),window.location.search)}>
      回原外发单明确采用本次新预算</a>}
    {sheet?.sourcingCaseId&&<a className="dx-button dx-button--secondary budget-controls" href={productionWorkspaceDomainHref(urls.pageUrl(`ui/sourcing/orders/${sheet.sourcingCaseId}`),window.location.search)}>查看外发订单</a>}
    {sheet&&<form onSubmit={event=>{event.preventDefault();void run(false);}}><fieldset disabled={busy}>
      <header className="budget-print-header"><h2>广州市达兴制衣有限公司</h2><h3>成本预算表</h3></header>
      <div className="budget-document-layout">
        <div className="budget-document-main" id="budget-rows" tabIndex={-1}>
          <DocumentSection id="budget-basic" title="基本信息">
            <div className="budget-basic-body"><div className="budget-heading">
              <label>设计款号<span className="dx-doc-readonly">{order.designStyleNo}</span></label><label>客户<span className="dx-doc-readonly">{order.customerCode}</span></label>
              {field("productCategory")}{field("fabricType")}<label>产品性别<span className="dx-doc-readonly">{order.productGroup}</span></label><label>设计师<span className="dx-doc-readonly">{sheet.designerName}</span></label>
              {field("monthSeries")}<label>产品摘要<span className="dx-doc-readonly">{order.productGroup}{doc.fabricType}{doc.productCategory}</span></label>
            </div><div className="budget-images" id="budget-imageAttachmentIds" tabIndex={-1}>
              {!doc.imageAttachmentIds.length&&<div className="budget-image-empty"><NavigationIcon name="Shirt" size="title"/><span>暂无款图</span></div>}
              {doc.imageAttachmentIds.map(id=><div key={id}>{sheet.document?.imageAttachmentIds.includes(id)?<a href={(originalSnapshot?originalImage(id):urls.apiUrl(`digital-production/${base}/attachments/${id}`))} target="_blank" rel="noreferrer"><img alt="预算款图" src={(originalSnapshot?originalImage(id):urls.apiUrl(`digital-production/${base}/attachments/${id}`))}/></a>:<span>图片已上传，保存后预览</span>}{!readonly&&<Button className="budget-controls" type="button" disabled={busy} onClick={()=>{for(const [key,value] of completedUploads.current)if(value===id)completedUploads.current.delete(key);edit({imageAttachmentIds:doc.imageAttachmentIds.filter(item=>item!==id)});}}>移除</Button>}</div>)}
              {!readonly&&<label className="budget-controls budget-upload">上传图片<input disabled={busy} type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={event=>{const files=Array.from(event.currentTarget.files??[]);event.currentTarget.value="";void upload(files);}}/></label>}
            </div></div>
            <details className="budget-po-summary" open={order.lines.length>0}><summary>款色 / PO · {order.lines.length} 行</summary><DocumentTableScroll><table><thead><tr><th>款号</th><th>PO号</th><th>颜色</th><th>件数</th></tr></thead><tbody>{order.lines.map(line=><tr key={line.lineId}><td>{line.formalStyleNo||line.temporaryStyleNo||order.temporaryStyleNo||order.designStyleNo}</td><td>{line.poNumber||"—"}</td><td>{line.color}</td><td>{line.sizes.reduce((sum,size)=>sum+size.quantity,0).toLocaleString()}</td></tr>)}</tbody></table></DocumentTableScroll></details>
          </DocumentSection>
          <DocumentAnchors sections={[{id:"budget-basic",label:"基本资料"},...BUDGET_SECTIONS.map((section,index)=>({id:`budget-section-${index}`,label:section})),{id:"budget-summary",label:"费用与报价"}]}/>
          {templateDefaults.current.size>0&&<label className="budget-template-toggle budget-controls"><input type="checkbox" checked={showTemplates} onChange={event=>setShowTemplates(event.target.checked)}/>显示未使用模板行（完整保存）</label>}
          {BUDGET_SECTIONS.map((section,index)=>{const visible=doc.rows.filter(row=>row.section===section&&(showTemplates||!unused(row)));return <DocumentSection key={section} id={`budget-section-${index}`} title={section} detail={`共 ${visible.length} 行`}>
            <DocumentTableScroll className="budget-table-scroll" {...(comparison?.policy==='quote_v1'?{scrollLabel:`${section}预算明细，可左右滚动查看报价差异`}:{})}><table className={`budget-detail-table${comparison?.policy==='quote_v1'?' has-quotation-delta':''}`}><thead><tr>{Object.values(columns).map(label=><th key={label}>{label}</th>)}<th>金额</th>{comparison?.policy==='quote_v1'&&<th>较报价变化<br/>（仅参考）</th>}{!readonly&&<th className="budget-controls">操作</th>}</tr></thead><tbody>
              {doc.rows.filter(row=>row.section===section).map(row=><tr key={row.rowId} data-doc-row={row.rowId} className={!showTemplates&&unused(row)?"budget-template-row":undefined}>{(Object.keys(columns) as Array<keyof typeof columns>).map(key=>{const id=`budget-${row.rowId}-${key}`;if(key==='unitPrice'&&row.poPrices)return <td key={key}>{row.poPrices.map(p=><div key={p.lineId}>{p.poNumber} {p.color} · {p.quantity} 件 × {amount(p.unitPrice)}</div>)}</td>;const longField=key==="name"||key==="specification"||key==="supplier";return <td key={key} className={longField?"budget-long-field":undefined}><DocumentField id={id} label={`${section} ${columns[key]}`} multiline={longField} value={row[key]} {...(key==="unitPrice"?{displayValue:amount(row[key],"")}: {})} onValue={value=>changeRow(row.rowId,{[key]:value})} readonly={readonly||sourceRow(row)} disabled={busy} numeric={key==="consumption"||key==="unitPrice"} column={key} maxLength={key==="consumption"||key==="unitPrice"?21:100} issue={issue(id)} onBlur={key==="consumption"||key==="unitPrice"?()=>setValidationMode(current=>current??"save"):undefined}/></td>;})}<td className="budget-money">{amount(totals?.rows.find(item=>item.rowId===row.rowId)?.amount)}</td>{comparison?.policy==='quote_v1'&&<td className={`quotation-delta quotation-delta-${quotationRowDelta(row,comparison.baseline?.rows.find(r=>r.rowId===row.rowId)).kind}`}>{budgetDeltaText(quotationRowDelta(row,comparison.baseline?.rows.find(r=>r.rowId===row.rowId)))}</td>}{!readonly&&<td className="budget-controls"><Button type="button" disabled={busy||sourceRow(row)} aria-label={`删除${section} ${row.name||row.category||"未命名行"}`} onClick={()=>void removeRow(row)}>删除</Button></td>}</tr>)}
              {!visible.length&&<tr><td colSpan={(readonly?8:9)+(comparison?.policy==='quote_v1'?1:0)} className="budget-empty budget-screen-empty">暂无使用明细，可添加{section}。</td></tr>}
            </tbody><tfoot><tr><th colSpan={7}>{section}合计</th><td className="budget-money">{amount(totals?.[section==="主料"?"main":section==="辅料"?"accessories":"processes"])}</td>{comparison?.policy==='quote_v1'&&<td/>}{!readonly&&<td className="budget-controls"/>}</tr></tfoot></table></DocumentTableScroll>
            {!readonly&&<DocumentAddRow label={`添加${section}`} disabled={busy||doc.rows.length>=300&&!doc.rows.some(row=>row.section===section&&unused(row))} onClick={()=>addRow(section)}/>}
          </DocumentSection>;})}
        </div>
        <div className={`budget-document-summary${summaryFits?" is-sticky":""}`} role="complementary" aria-label="预算汇总">
          <DocumentSection id="budget-summary" title="成本汇总">
            <dl className="budget-totals"><div><dt>主料合计</dt><dd>{amount(totals?.main)}</dd></div><div><dt>辅料合计</dt><dd>{amount(totals?.accessories)}</dd></div><div><dt>外发工序合计</dt><dd>{amount(totals?.processes)}</dd></div></dl>
            {totals?.orderCost&&<p>整单成本（{totals.pieces} 件） <strong>{amount(totals.orderCost)}</strong></p>}
            {field("freight",true)}{field("cm",true)}<p className="budget-total-highlight">成本合计（不含税）<strong>{amount(totals?.cost)}</strong></p>{field("salePrice",true)}<p className="budget-total-highlight">利润<strong>{amount(totals?.profit)}</strong></p><p id="budget-currency" tabIndex={-1} className="budget-currency">币种：{doc.currency}</p>
            {!valid.success&&<p className="budget-preview-unavailable">当前输入未通过校验，合计预览不可用。</p>}
          </DocumentSection>
          <DocumentSection id="budget-outsourcing" title="其他信息">{field("outsourcingScope")}
            {sheet.outsourcingIeBasis?<><label>本次实际外发预算价<DocumentField id="budget-outsourcingUnitPrice" label="本次实际外发预算价"
              value={doc.outsourcingUnitPrice} displayValue={amount(doc.outsourcingUnitPrice)} readonly disabled={busy}/></label>
              {sheet.outsourcingIeBasis.reason?<p role="status">{sheet.outsourcingIeBasis.reason}</p>:<small>采用本单已确认报价的原IE加工价</small>}</>:field("outsourcingUnitPrice",true)}
            <footer><label>业务跟单<span className="dx-doc-readonly">{sheet.merchandiserName||"待指派"}</span></label>{field("date")}</footer></DocumentSection>
        </div>
      </div>
    </fieldset></form>}
    {sheet?.status==='published'&&initialVersion===undefined&&!embedded&&<BudgetWashingFeesPanel key={order.productionOrderId} sheet={sheet} quantity={order.lines.reduce((sum,line)=>sum+line.sizes.reduce((n,size)=>n+size.quantity,0),0)} onPublished={async()=>{install(await budgetRequest(base,order.productionOrderId));}}/>}
    {sheet?.status==='published'&&(initialVersion!==undefined||embedded)&&<DocumentSection id="budget-washing-fees" title="本版洗水费用依据"><p>历史预算 v{sheet.version} 只读，不以当前费用替代本版明细。</p>{doc.rows.filter(row=>row.section==='外发工序'&&row.category==='洗水').map(row=><p key={row.rowId}>{row.name} · 用量{row.consumption||'待核'} · 单价{row.unitPrice||'待核'}</p>)}<Button onClick={()=>onChapterChange?.('budget-section-2')}>查看本版外发工序</Button></DocumentSection>}
  </section></Surface><DigitalBudgetPrint order={order} sheet={sheet} permitted={Boolean(sheet?.document)&&!dirty&&!busy} imageUrl={originalSnapshot?originalImage:undefined}/></>;
}
