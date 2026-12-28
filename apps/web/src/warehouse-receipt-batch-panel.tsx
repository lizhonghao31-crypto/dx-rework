import {Button} from '@astryxdesign/core/Button';
import {Link} from '@astryxdesign/core/Link';
import {FileInput} from '@astryxdesign/core/FileInput';
import {Selector} from '@astryxdesign/core/Selector';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {useCallback,useEffect,useRef,useState} from 'react';
import {needsFirstDeliveryNote,WarehouseReceiptBatchSchema,type PreparationResource,type WarehouseReceiptWorkItem,type WarehouseReceiptOrderView,type WarehouseReceiptContinuation} from '@dx-rework/contracts/production-readiness';
import {createWebUrls} from '../url-contract.js';
import './warehouse-receipt-batch.css';
import {fromWarehouseOrders,WarehouseFormHeader} from './warehouse-form.js';
import {acceptanceInputNow} from './acceptance-business-time.js';
import {designerAstryxCss} from './designer-astryx.js';
import {createClientRequestId} from './client-request-id.js';
import {uploadDevelopmentMaterial} from './digital-development-upload.js';
import {digitalRequest,DigitalRequestError} from './digital-production-api.js';
import {DigitalReadFailure} from './digital-read-failure.js';
import {useForegroundWait} from './foreground-loading.js';
import {SubmissionAttempt} from './submission-attempt.js';
import {SubmissionRequestError} from './submission-validation.js';
import {WarehouseReceiptReconciliationPanel} from './warehouse-receipt-reconciliation-panel.js';
import {WarehouseReceiptContinuationSection} from './warehouse-receipt-continuation-section.js';
import {useDigitalDetailNavigationGuard} from './use-digital-detail-navigation-guard.js';

const urls=createWebUrls(import.meta.env.BASE_URL);
const itemKey=(item:WarehouseReceiptWorkItem)=>JSON.stringify([item.materialId,item.lineId,item.scopeRef,item.kind]);
const lineText=(item:WarehouseReceiptWorkItem)=>item.lineId?[item.poNumber||'PO 待补',item.poColor].filter(Boolean).join(' · '):'共享物料';
const asBeijingLocal=(stamp:string)=>new Date(Date.parse(stamp)+8*3600000).toISOString().slice(0,19);
const nowLocal=()=>asBeijingLocal(acceptanceInputNow().toISOString());
const asBusinessInstant=(local:string)=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)?local+':00+08:00':
 /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(local)?local+'+08:00':local;

function ReceiptUpload({disabled,optional,upload}:{disabled:boolean;optional:boolean;upload:(file:File)=>Promise<void>}){
 const camera=useRef<HTMLInputElement>(null),picker=useRef<HTMLInputElement>(null);
 const choose=(input:HTMLInputElement)=>{
  const file=input.files?.[0];input.value='';
  if(file)void upload(file);
 };
 return <div><strong>收货单{optional?'（选填）':<span className="wh-form-required">*</span>}</strong>
  <div className="wh-form-upload">
   <Button label="拍照" type="button" variant="secondary" isDisabled={disabled} onClick={()=>camera.current?.click()}
    icon={<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" aria-hidden="true"><path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/></svg>}/>
   <Button label="选图片或 PDF" type="button" variant="secondary" isDisabled={disabled} onClick={()=>picker.current?.click()}
    icon={<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" aria-hidden="true"><path d="M6 3h8l5 5v13H5V3zm8 0v6h5M9 13h6m-6 4h6"/></svg>}/>
   <input type="file" hidden id="warehouse-delivery-note" ref={picker} accept="image/jpeg,image/png,image/webp,application/pdf" disabled={disabled} onChange={event=>choose(event.currentTarget)}/>
   <input type="file" hidden capture="environment" ref={camera} accept="image/jpeg,image/png,image/webp" disabled={disabled} onChange={event=>choose(event.currentTarget)}/>
  </div>
 </div>;
}

export function WarehouseReceiptBatchPanel({resource,onClose}:{resource:PreparationResource;onClose:()=>void}){
 const simple=fromWarehouseOrders();
 const base=`${resource.kind==='order'?'orders':'sources'}/${resource.id}/production-readiness`;
 const [wanted]=useState(()=>{
  const search=new URLSearchParams(window.location.search);
  const id=search.get('warehouseMaterial'),scope=search.get('warehouseScope'),kind=search.get('warehouseKind');
  const keys=['warehouseMaterial','warehouseScope','warehouseKind','warehouseLine'];
  const requested=keys.some(key=>search.has(key));
  if(keys.some(key=>search.getAll(key).length>1)||requested&&(!id||!scope||!kind))return 'invalid-warehouse-scope';
  return id&&scope&&kind?JSON.stringify([id,search.get('warehouseLine')||null,scope,kind]):null;
 });
 const [history,setHistory]=useState<WarehouseReceiptOrderView['history']>([]);
 const [items,setItems]=useState<WarehouseReceiptWorkItem[]|null>(null),[selected,setSelected]=useState(''),
  [correction,setCorrection]=useState(''),[quantity,setQuantity]=useState(''),[enteredTime,setEnteredTime]=useState<string|null>(null),[note,setNote]=useState('');
 const [currentTime,setCurrentTime]=useState(nowLocal),occurredAt=enteredTime??currentTime;
 const [lastProof,setLastProof]=useState<{item:string;ids:string[]}|null>(null);
 const [names,setNames]=useState<Record<string,string>>({});
 const [busy,setBusy]=useState(false),[reading,setReading]=useState(true),[readError,setReadError]=useState<Error|null>(null);
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[file,setFile]=useState<File|null>(null),[evidence,setEvidence]=useState<string[]>([]);
 const [legacy,setLegacy]=useState<WarehouseReceiptContinuation|null>(null),[documentNumber,setDocumentNumber]=useState(''),
  [documentLine,setDocumentLine]=useState(''),[proofAttachment,setProofAttachment]=useState('');
 const [reconciliationPending,setReconciliationPending]=useState(false),[pendingRevision,setPendingRevision]=useState(0);
 const active=useRef(true),inflight=useRef<AbortController|null>(null),operation=useRef(new SubmissionAttempt()),writing=useRef(false);
 const current=items?.find(item=>itemKey(item)===selected),prior=current?.activeBatches.find(batch=>String(batch.ref.version)===correction);
 const noteRequired=!prior&&Boolean(legacy||!current||needsFirstDeliveryNote(items??[],current));
 const pending=operation.current.hasPending,dirty=Boolean(quantity||enteredTime!==null||note||file||evidence.length||legacy||documentNumber||documentLine);
 useDigitalDetailNavigationGuard(dirty,busy||pending||reconciliationPending,writing,'本次收料尚未保存或结果待核，确认离开？');
 useForegroundWait(reading?`warehouse-receipts:${resource.id}`:undefined);

 const reload=useCallback(async()=>{
  inflight.current?.abort();const call=new AbortController();inflight.current=call;
  setReadError(null);setReading(true);
  try{
   const path=`${base}/warehouse-receipt-work`;
   const view=await digitalRequest<WarehouseReceiptOrderView|WarehouseReceiptWorkItem[]>(wanted?path:path+'?view=order','GET',undefined,undefined,{signal:call.signal});
   const rows=Array.isArray(view)?view:view.items;
   if(!call.signal.aborted&&active.current){
    setHistory(Array.isArray(view)?[]:view.history);
    setCurrentTime(nowLocal());setItems(rows);setPendingRevision(n=>n+1);setSelected(value=>rows.some(row=>itemKey(row)===value)?value:wanted?rows.some(row=>itemKey(row)===wanted)?wanted:'':rows.length?itemKey(rows[0]!):'');
   }
  }catch(reason){if(!call.signal.aborted&&active.current)setReadError(reason instanceof Error?reason:new Error('收料范围读取失败'));}
  finally{if(!call.signal.aborted&&active.current)setReading(false);}
 },[base,wanted]);
 useEffect(()=>{active.current=true;void reload();return()=>{active.current=false;inflight.current?.abort();};},[reload]);

 const clearInput=()=>{setLegacy(null);setDocumentNumber('');setDocumentLine('');setProofAttachment('');setCorrection('');setQuantity('');setEnteredTime(null);setCurrentTime(nowLocal());setNote('');setFile(null);setEvidence([]);};
 const submit=async(retry=false)=>{
  if(writing.current||reconciliationPending||!current)return;
  if(!retry&&(readError||reading||pending||file||current.cutover?.mode==='safe_read'))return;
  if(!retry&&noteRequired&&!evidence.length){setError('请上传收货单（图片或 PDF）');return;}
  const exactTime=prior?.occurredAt??legacy?.occurredAt;
  const when=exactTime&&occurredAt===asBeijingLocal(exactTime)?exactTime:asBusinessInstant(occurredAt);
  const attachmentId=proofAttachment||(evidence.length===1?evidence[0]:undefined);
  const parsed=WarehouseReceiptBatchSchema.safeParse({kind:current.kind,scopeRef:current.scopeRef,materialId:current.materialId,lineId:current.lineId,
   supplierId:current.basis.supplierId,unit:current.basis.unit,investment:current.purchase.original,materialFingerprint:current.basis.adoptedRef,expectedReceiptVersion:current.receiptVersion,
   ...(prior?{replaces:prior.ref}:{}),...(legacy?{continuesReceipt:{resource:legacy.resource,key:legacy.key,rowIndex:legacy.rowIndex}}:{}),
   ...(documentNumber&&documentLine&&attachmentId?{receiptEvidenceLine:{attachmentId,documentNumber,line:documentLine}}:{}),
   quantity,occurredAt:when,note,evidenceIds:evidence});
  if(!retry&&!parsed.success){setError(parsed.error.issues[0]?.message??'请填写实际收料数量和时间');return;}
  writing.current=true;setBusy(true);setError('');setNotice('');
  try{
   const key=createClientRequestId();
   const result=retry?await operation.current.retry():await operation.current.run(async()=>{
    try{await digitalRequest(`${base}/warehouse-receipts`,'POST',parsed.data,key);}
    catch(reason){
     if(reason instanceof DigitalRequestError&&!reason.resultUnknown)throw new SubmissionRequestError(reason.message,reason.code,reason.status??500);
     throw reason;
    }
   });
   if(!active.current)return;
   if(result.kind==='success'){
    if(!prior&&!legacy)setLastProof(evidence.length?{item:selected,ids:evidence}:null);
    clearInput();setNotice('本次实收已保存，正在读取当前累计');await reload();}
   if(result.kind==='expired')setError('原请求已超过安全恢复窗口，请核对原收料记录后处理。');
   if(result.kind==='failure')setError(result.uncertain?'提交结果待核，请重试原提交，不要另建一笔。':result.failure.message);
   if(result.kind==='needs-recovery')setError('请先核对并重试原提交。');
  }finally{writing.current=false;if(active.current)setBusy(false);}
 };
 const upload=async(chosen:File|null)=>{
  if(writing.current||pending||reconciliationPending)return;
  setError('');setNotice('');setFile(chosen);
  if(!chosen)return;
  writing.current=true;setBusy(true);
  try{
   const limits=await digitalRequest<{maxUploadBytes:number}>(`${base}/upload-limits`);
   const id=await uploadDevelopmentMaterial(base,chosen,'工艺开发板',limits.maxUploadBytes);
   if(active.current){setNames(old=>({...old,[id]:chosen.name}));setFile(null);setEvidence(ids=>[...new Set([...ids,id])]);}
  }catch(reason){if(active.current)setError(reason instanceof Error?reason.message:'凭证上传未完成，原文件已保留');}
  finally{writing.current=false;if(active.current)setBusy(false);}
 };
 const readOrWriteDisabled=busy||pending||reading||Boolean(readError);
 const paused=current?.cutover?.mode==='safe_read',disabled=readOrWriteDisabled||Boolean(paused)||reconciliationPending;
 const continueFrom=(request:WarehouseReceiptContinuation)=>{
  clearInput();setLegacy(request);
  setQuantity(request.row?String(request.row.quantity):'');setEnteredTime(request.occurredAt?asBeijingLocal(request.occurredAt):'');
  setNote(request.note);setEvidence(request.evidenceIds);
 };
 const noteField=<TextArea rows={prior?3:1} label={prior?'订正原因':'收料说明（选填）'} value={note} maxLength={1000} isDisabled={disabled} onChange={setNote}/>;
 const timeField=<label>实际收料时间（北京时间）<input type="datetime-local" step={1} value={occurredAt} disabled={disabled}
  onChange={event=>setEnteredTime(event.currentTarget.value)}/></label>;
 return <section className={`dx-production-panel dx-designer-astryx wh-actual-receipt${simple?' wh-form-sheet':''}`} aria-label="仓库实际收料">
  <style>{designerAstryxCss}</style>
  {simple?<WarehouseFormHeader title="收料" heading="仓库实际收料" onClose={onClose}/>:<header><Button type="button" label="返回来源" variant="secondary" onClick={onClose}/><h1>仓库实际收料</h1></header>}
  {readError&&<DigitalReadFailure error={readError} onRetry={()=>void reload()} retryLabel="重试读取收料范围"/>}
  {notice&&<p role="status">{reading?notice:'本次实收已保存。'}</p>}
  {error&&<p role="alert">{error}</p>}
  {!readError&&history.length>0&&<details open={!items?.length}>
   <summary>原实收记录（{history.length}）</summary>
   {history.map(batch=><div key={batch.ref.recordId+':'+batch.ref.version} className="wh-receipt-file">
    <span>{batch.name} · {batch.scope} · {batch.quantity.quantity} {batch.quantity.unit} · {asBeijingLocal(batch.occurredAt).replace('T',' ')}</span>
    {batch.evidenceIds.map((id,index)=><Link key={id} href={urls.apiUrl(`digital-production/${base}/attachments/${id}`)}
     target="_blank" rel="noreferrer">收货单 {index+1}</Link>)}
   </div>)}
  </details>}
  {items&&!items.length&&!history.length&&!readError&&<p>当前没有已核实、由本人办理的待收物料。</p>}
  {wanted&&items&&!current&&items.length>0&&<p>所选物料的原范围已变化，请返回仓库列表核对。</p>}
  {items&&items.length>0&&(!wanted||current)&&<Selector label="原投料范围" value={selected} options={items.map(row=>({value:itemKey(row),label:`${row.name} · ${lineText(row)}`}))}
   isDisabled={disabled||dirty||Boolean(wanted)} onChange={value=>{setSelected(value);setError('');setNotice('');clearInput();}}/>}
  {current&&<form className="wh-receipt-form" onSubmit={event=>{event.preventDefault();void submit();}}>
   <div className="wh-receipt-summary">
   {simple&&<strong>{current.name} · {lineText(current)}</strong>}
   <p>供应方：{current.supplier||'原资料未登记'} · 原投料 {current.purchase.invested.quantity} {current.basis.unit}</p>
   <p>已实收：{current.received?`${current.received.quantity} ${current.basis.unit}`:'实际数量待核'} · 采购待收：{current.balance.procurementRemaining??'待核'}</p>
   </div>
   <WarehouseReceiptReconciliationPanel key={itemKey(current)} item={current} resource={resource}
    base={base} reload={reload} disabled={readOrWriteDisabled||dirty} onPendingChange={setReconciliationPending}/>
   <p>生产需用：{current.productionRequired?`${current.productionRequired.quantity} ${current.productionRequired.unit}`:'待核'} · {current.kind==='accessories_ready'?
    '按生产需用还差实收：'+(current.productionReceiptGap==null?'待核':current.productionReceiptGap+' '+current.basis.unit):
    '生产欠料：'+(current.balance.productionShortage??'待核')}</p>
   {paused&&<p role="status">本采购范围暂停新增或订正，原批和原提交仍可查看。</p>}
   {current.kind==='fabric_receipt'&&current.cutover&&<WarehouseReceiptContinuationSection key={itemKey(current)} base={base}
    item={current} revision={pendingRevision} disabled={disabled||dirty} onResume={continueFrom}/>}
   {legacy&&<p role="status">已带回原填写内容，核准本物料和实际批次后补齐凭证明细或选择准确订正目标。</p>}
   {current.activeBatches.length>0&&<Selector label="选择新增或订正原批次" value={correction} options={[{value:'',label:'新增独立收料批次'},...current.activeBatches.map(row=>({
     value:String(row.ref.version),label:`订正第 ${row.ref.version} 批 · ${row.quantity.quantity} ${row.quantity.unit} · ${asBeijingLocal(row.occurredAt).replace('T',' ')}`,
    }))]} isDisabled={disabled} onChange={value=>{
     const row=current.activeBatches.find(item=>String(item.ref.version)===value);
     setCorrection(value);
     if(!legacy){setQuantity(row?.quantity.quantity??'');setEnteredTime(row?asBeijingLocal(row.occurredAt):null);setCurrentTime(nowLocal());setNote('');setFile(null);setEvidence([]);setProofAttachment('');setDocumentNumber('');setDocumentLine('');}
    }}/>}
   <div className="wh-receipt-pair">
    <TextInput label={`本次数量（${current.basis.unit}）`} inputMode="decimal" value={quantity} onChange={setQuantity} isDisabled={disabled}/>
    {!simple&&timeField}
   </div>
   {simple?<ReceiptUpload disabled={disabled||evidence.length>=40} optional={!noteRequired||Boolean(evidence.length)} upload={upload}/>:<FileInput id="warehouse-delivery-note" label={prior?'补充收货单（选填）':evidence.length?'补充收货单':noteRequired?'收货单（必填）':'收货单（选填）'} placeholder="拍照或选图片、PDF"
    accept="image/jpeg,image/png,image/webp,application/pdf" isDisabled={disabled||evidence.length>=40}
    value={file} onChange={value=>void upload(Array.isArray(value)?value[0]??null:value)}/>}
   {file&&(busy?<span role="status">正在上传收货单…</span>:<div className="wh-receipt-file">
    {simple&&<span>{file.name} · 未上传</span>}
    <Button type="button" label="重试上传" isDisabled={disabled} onClick={()=>void upload(file)}/>
    {simple&&<Button type="button" label="移除未上传文件" variant="secondary" isDisabled={disabled} onClick={()=>void upload(null)}/>}
   </div>)}
   {!prior&&!legacy&&!file&&!evidence.length&&lastProof&&lastProof.item!==selected&&
    <Button type="button" variant="secondary" label="沿用上张收货单" isDisabled={disabled}
     onClick={()=>{setError('');setEvidence(lastProof.ids);}}/>}
   {evidence.map((id,index)=><div className="wh-receipt-file" key={id}>
    <span>{names[id]??`原凭证 ${index+1}`} · 已就绪</span>
    <Button type="button" label="移除" variant="secondary" isDisabled={disabled} onClick={()=>{
     setEvidence(ids=>ids.filter(value=>value!==id));if(proofAttachment===id)setProofAttachment('');
    }}/>
   </div>)}
   {simple&&timeField}
   {simple&&!prior&&!legacy?<details><summary>补充说明（选填）</summary>{noteField}</details>:noteField}
   {current.cutover&&<details open={Boolean(legacy)}><summary>原收货凭证明细{legacy?'':'（选填）'}</summary>
    {evidence.length>1&&<Selector label="原凭证明细所用文件" value={proofAttachment} options={evidence.map((id,i)=>({value:id,label:`凭证 ${i+1}`}))}
     isDisabled={disabled} onChange={setProofAttachment}/>}
    <TextInput label="原收货凭证号" value={documentNumber} onChange={setDocumentNumber} isDisabled={disabled}/>
    <TextInput label="原收货凭证明细行" value={documentLine} onChange={setDocumentLine} isDisabled={disabled}/>
   </details>}
   <div className="wh-receipt-actions">
    {(!simple||dirty)&&<Button type="button" label="清空未提交输入" variant="secondary" isDisabled={disabled||!dirty} onClick={clearInput}/>}
    <Button type="submit" label={prior?'保存本次订正':'保存实际收料'} variant="primary" isDisabled={disabled||!quantity||!occurredAt||(prior?!note.trim():noteRequired&&!evidence.length)||Boolean(file)}>{simple&&!prior?'保存收料':undefined}</Button>
    {pending&&<Button type="button" label="核对并重试原提交" isDisabled={busy} onClick={()=>void submit(true)}/>}
   </div>
   {current.activeBatches.length>0&&<details>
    <summary>实收记录（{current.activeBatches.length}）</summary>
    {current.activeBatches.map(batch=><div key={batch.ref.version} className="wh-receipt-file">
     <span>{asBeijingLocal(batch.occurredAt).replace('T',' ')} · {batch.quantity.quantity} {batch.quantity.unit}</span>
     {batch.evidenceIds?.map((id,index)=><Link key={id} href={urls.apiUrl(`digital-production/${base}/attachments/${id}`)}
      target="_blank" rel="noreferrer">收货单 {index+1}</Link>)}
    </div>)}
   </details>}
  </form>}
 </section>;
}
