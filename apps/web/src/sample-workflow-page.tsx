import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {sampleBatchSelection} from './sample-catalog-model.js';
import type {SampleSelection} from './sample-catalog.js';
import './sample-operations.css';
import {z} from 'zod';
import {SampleWorkflowViewSchema,SampleWorkflowResultSchema,SampleHandoffQrSchema,SampleHandoffLookupSchema,SampleBatchReturnResultSchema,type SampleView} from '@dx-rework/contracts';
import {Button,Surface} from '@dx-rework/ui';
import {Shell,Header} from './components.js';
import {SampleImageUpload,SamplePersonPicker} from './sample-create-page.js';
import {createClientRequestId} from './client-request-id.js';
import {createWebUrls} from '../url-contract.js';
import {verifySession} from './auth.js';
import {useForegroundRead} from './use-foreground-read.js';
import {useForegroundWait} from './foreground-loading.js';
import './rework-v2-form.css';
const {apiUrl,pageUrl}=createWebUrls(import.meta.env.BASE_URL);
class SampleActionError extends Error{constructor(message:string,readonly status:number){super(message);}}
export async function readSampleAction<T>(path:string,schema:z.ZodType<T>,init:RequestInit={}):Promise<T>{
 const response=await fetch(apiUrl(path),{...init,credentials:'include',cache:'no-store',headers:{'content-type':'application/json',...init.headers}}),body=await response.json();
 if(!response.ok)throw new SampleActionError(body?.error?.message??'操作失败，请重试',response.status);return schema.parse(body);
}
export function useSampleSubmit(){
 const attempt=useRef<{body:string;path:string;key:string}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const send=async<T,>(path:string,data:unknown,schema:z.ZodType<T>):Promise<T|undefined>=>{
  const body=JSON.stringify(data);if(attempt.current?.body!==body||attempt.current.path!==path)attempt.current={body,path,key:createClientRequestId()};
  setBusy(true);setError('');try{return await readSampleAction(path,schema,{method:'POST',body,headers:{'idempotency-key':attempt.current.key}});}
  catch(e){setError(e instanceof Error?e.message:'操作失败');return undefined;}finally{setBusy(false);}
 };return {busy,error,send,reset:()=>{attempt.current=null;}};
}
export function SampleWorkflowActions({sampleId}:{sampleId:string}){
 const [data,setData]=useState<z.infer<typeof SampleWorkflowViewSchema>|null>(null),[error,setError]=useState(''),[refresh,setRefresh]=useState(0);
 const [purpose,setPurpose]=useState(''),[borrower,setBorrower]=useState(''),[delegated,setDelegated]=useState(false),[reason,setReason]=useState('');
 const [photos,setPhotos]=useState<{attachmentId:string;filename:string}[]>([]),[uploading,setUploading]=useState(false),[pendingUploads,setPendingUploads]=useState(0),[qr,setQr]=useState<z.infer<typeof SampleHandoffQrSchema>|null>(null);
 const action=useSampleSubmit();
 useEffect(()=>{const abort=new AbortController();void readSampleAction(`samples/${sampleId}/workflow`,SampleWorkflowViewSchema,{signal:abort.signal}).then(value=>{if(!abort.signal.aborted){setData(value);setError('');}}).catch(e=>{if(!abort.signal.aborted)setError(e instanceof Error?e.message:'无法读取可用操作');});return()=>abort.abort();},[sampleId,refresh]);
 const submit=async(name:string,fields:Record<string,unknown>)=>{if(!data||action.busy||uploading||pendingUploads>0)return;const result=await action.send(`samples/${sampleId}/${name}`,{version:data.version,...fields},SampleWorkflowResultSchema);if(result){setQr(null);setPhotos([]);setRefresh(value=>value+1);window.dispatchEvent(new Event('sample-updated'));}};
 if(!data)return error?<p role="alert">{error}</p>:null;
 if(!data.enabled)return null;
 const disabled=action.busy||uploading||pendingUploads>0;
 return <Surface className="rework-v2-core sample-action-section"><h2>借还与交接</h2>{error||action.error?<p role="alert">{error||action.error}</p>:null}
  {data.request?<p>{data.request.requesterName} 发起{data.request.type==='borrow'?'借用':data.request.type==='return'?'归还':'处置'}{data.request.borrowerName?` · 持有人：${data.request.borrowerName}`:''}{data.request.purpose?` · 用途：${data.request.purpose}`:''}</p>:null}
  {data.canBorrow?<div className="rework-v2-grid"><label>借用用途<input value={purpose} disabled={disabled} onChange={e=>setPurpose(e.target.value)} /></label>
   <label><input type="checkbox" checked={delegated} disabled={disabled} onChange={e=>setDelegated(e.target.checked)} />代其他员工申请</label>
   {delegated?<SamplePersonPicker endpoint="samples/borrowers" label="借用人" value={borrower} onChange={setBorrower} disabled={disabled}/>:null}
   <Button disabled={disabled||!purpose.trim()||(delegated&&!borrower)} onClick={()=>{void submit('borrow',{purpose,...(delegated?{borrowerUserId:borrower}:{})});}}>申请借出</Button></div>:null}
  {data.canReturn?<div><p>上传当前样衣照片；行政确认收到之前，仍由当前持有人保管。</p><SampleImageUpload label="上传归还照片" value={photos} onChange={setPhotos} disabled={action.busy||uploading} onBusy={setUploading} onPending={setPendingUploads}/>
   <Button disabled={disabled||!photos.length} onClick={()=>{void submit('return',{photoAttachmentIds:photos.map(file=>file.attachmentId)});}}>申请归还</Button></div>:null}
  {data.canIssueQr?<div><p>请行政先登录平台，再用钉钉扫一扫打开交接码，核对实物后确认。</p><Button disabled={disabled} onClick={()=>{void action.send(`samples/${sampleId}/handoff-qr`,{version:data.version},SampleHandoffQrSchema).then(value=>{if(value){setQr(value);action.reset();}});}}>生成交接码</Button>
   {qr?<figure><img width={240} height={240} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.svg)}`} alt="本次样衣交接二维码"/><figcaption>有效至 {new Date(qr.expiresAt).toLocaleTimeString('zh-CN')}，过期后重新生成。</figcaption></figure>:null}</div>:null}
  {data.canConfirm?<p>请实际收到或交付样衣后，使用钉钉扫一扫扫描申请人的交接码。</p>:null}
  {data.canCancel?<details><summary>撤销申请</summary><label>撤销原因<input value={reason} disabled={disabled} onChange={e=>setReason(e.target.value)}/></label><Button disabled={disabled||!reason.trim()} onClick={()=>{void submit('cancel',{reason});}}>确认撤销申请</Button></details>:null}
  {!data.canBorrow&&!data.canReturn&&!data.request?<p>当前没有可执行的借还事项。</p>:null}
 </Surface>;
}
export function SampleHandoffPage(){
 const token=useRef(window.location.hash.slice(1)),[location,setLocation]=useState(''),[confirmed,setConfirmed]=useState(false),action=useSampleSubmit();
 useEffect(()=>{window.history.replaceState(null,'',window.location.pathname+window.location.search);},[]);
 // Lookup checks the code but does not consume it. Only explicit confirmation writes.
 const load=useCallback((signal:AbortSignal)=>readSampleAction('samples/handoff/lookup',SampleHandoffLookupSchema,{
  method:'POST',body:JSON.stringify({token:token.current}),signal,
 }),[]);
 const lookup=useForegroundRead('sample-handoff','lookup',load);
 const data=lookup.value,error=lookup.error?.message;
 useForegroundWait(lookup.foregroundKey);
 return <Shell active="待确认中心" mobileNavigation="transaction"><main className="rework-v2-page sample-ops sample-form-page"><Header title="样衣实物交接" subtitle="核对申请人和实物后确认。" badge="样衣管理"/>
  {error||action.error?<p role="alert">{error||action.error}</p>:null}
  {error?<Button disabled={lookup.waiting} onClick={lookup.retry}>重新读取交接信息</Button>:null}{data?<Surface className="rework-v2-core"><p>申请人：{data.requesterName}</p><p>{data.type==='return'?'归还收货':'借出交付'}</p><a href={pageUrl(`ui/samples/${data.sampleId}`)}>查看样衣资料</a>
   {confirmed?<p role="status">交接已完成，同一事项的其他行政待办已结束。</p>:<><p>请确认实物已{data.type==='return'?'收到':'交付'}。</p>{data.type==='return'?<label>在库位置<input value={location} disabled={action.busy} onChange={e=>setLocation(e.target.value)}/></label>:null}
   <Button disabled={action.busy||(data.type==='return'&&!location.trim())} onClick={()=>{void action.send(`samples/${data.sampleId}/confirm`,{version:data.version,token:token.current,...(data.type==='return'?{storageLocation:location}:{})},SampleWorkflowResultSchema).then(value=>{if(value)setConfirmed(true);});}}>确认{data.type==='return'?'收到实物':'交付实物'}</Button></>}
  </Surface>:null}</main></Shell>;
}
type BatchReturnReceipts=z.infer<typeof SampleBatchReturnResultSchema>['items'];
type BatchReturnSubmission={key:string;items:{sampleId:string;version:number;photoAttachmentIds:string[]}[]};
export function SampleBatchReturn({items,loading=false,selectionScope="",renderRows}:{items:SampleView[];loading?:boolean;selectionScope?:string;renderRows?:(selection:SampleSelection)=>ReactNode}){
 const [enabled,setEnabled]=useState(false),[formOpen,setFormOpen]=useState(false);
 const [user,setUser]=useState<{id:string;isRoot:boolean}|null>(null),[selected,setSelected]=useState<string[]>([]);
 const [photos,setPhotos]=useState<{attachmentId:string;filename:string}[]>([]),[uploading,setUploading]=useState(false),[pendingUploads,setPendingUploads]=useState(0);
 const [entries,setEntries]=useState<BatchReturnReceipts>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[awaitingReceipt,setAwaitingReceipt]=useState(false);
 const [uploadGeneration,setUploadGeneration]=useState(0),generation=useRef(0),selectionRef=useRef<string[]>([]),scopeRef=useRef(selectionScope);
 const inFlight=useRef(false),attempt=useRef<BatchReturnSubmission|null>(null),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;generation.current++;};},[]);
 useEffect(()=>{let active=true;void verifySession().then(state=>{if(active&&typeof state==='object'&&state.status==='authorized'&&(state.user.isRoot||(state.user.capabilities.includes('sample:return_request')&&state.user.businessRoles?.some(role=>['sample_designer','owner_group'].includes(role)))))setUser({id:state.user.id,isRoot:!!state.user.isRoot});});return()=>{active=false;};},[]);
 useEffect(()=>{const abort=new AbortController();void readSampleAction('samples/creation-availability',z.object({enabled:z.boolean()}),{signal:abort.signal}).then(value=>{if(!abort.signal.aborted)setEnabled(value.enabled);}).catch(()=>{});return()=>abort.abort();},[]);
 const eligible=items.filter(item=>item.status==='borrowed'&&(user?.isRoot||item.holderUserId===user?.id));
 const clearPhotos=()=>{setUploadGeneration(++generation.current);setPhotos([]);setUploading(false);setPendingUploads(0);};
 const select=(ids:string[])=>{
  if(inFlight.current||attempt.current)return;
  const next=[...new Set(ids)];
  if(next.length===selectionRef.current.length&&next.every(id=>selectionRef.current.includes(id)))return;
  selectionRef.current=next;setSelected(next);clearPhotos();setEntries([]);setError('');
  if(!next.length)setFormOpen(false);
 };
 useEffect(()=>{
  const changed=scopeRef.current!==selectionScope;scopeRef.current=selectionScope;
  if(!entries.length)select(changed?[]:selectionRef.current.filter(id=>eligible.some(item=>item.sampleId===id)));
 },[items,user,selectionScope]);
 const selection:SampleSelection={selected,eligibleIds:enabled&&user?eligible.map(item=>item.sampleId):[],disabled:loading||busy||awaitingReceipt||entries.length>0,onSelect:select};
 const failed=new Set(entries.filter(entry=>!entry.success).map(entry=>entry.sampleId));
 const submit=async()=>{
  if(inFlight.current||uploading||pendingUploads||loading)return;
  inFlight.current=true;setBusy(true);setError('');
  try{
   const selectedItems=sampleBatchSelection(items,selectionRef.current,user).filter(item=>!entries.length||failed.has(item.sampleId));
   const retryable=attempt.current||!entries.length?selectedItems:await Promise.all(selectedItems.map(async item=>{
    const current=await readSampleAction(`samples/${item.sampleId}/workflow`,SampleWorkflowViewSchema);
    return current.canReturn?{...item,version:current.version}:null;
   }));
   if(!mounted.current)return;
   const request=attempt.current??{key:createClientRequestId(),items:retryable.flatMap(item=>item?
    [{sampleId:item.sampleId,version:item.version,photoAttachmentIds:photos.map(file=>file.attachmentId)}]:[])};
   if(!request.items.length||!request.items.every(item=>item.photoAttachmentIds.length))return;
   attempt.current=request;
   const result=await readSampleAction('samples/returns/batch',SampleBatchReturnResultSchema,{method:'POST',body:JSON.stringify({items:request.items}),headers:{'idempotency-key':request.key}});
   if(!mounted.current)return;
   const receipts=new Map(entries.map(entry=>[entry.sampleId,entry]));
   for(const entry of result.items)receipts.set(entry.sampleId,entry);
   const next=[...receipts.values()];attempt.current=null;setAwaitingReceipt(false);setEntries(next);
   if(next.every(entry=>entry.success)){selectionRef.current=[];setSelected([]);clearPhotos();}
  }catch(cause){
   if(!mounted.current)return;
   const unknown=Boolean(attempt.current)&&!(cause instanceof SampleActionError&&[400,401,403,404,422].includes(cause.status));
   if(!unknown)attempt.current=null;
   setAwaitingReceipt(unknown);setError(unknown?'本次归还提交结果尚未确认，请用原提交核对':cause instanceof Error?cause.message:'暂时无法读取原样衣办理状态');
  }finally{inFlight.current=false;if(mounted.current)setBusy(false);}
 };
 const uploadCurrent=()=>mounted.current&&generation.current===uploadGeneration;
 const canRetryFailed=eligible.some(item=>failed.has(item.sampleId));
 if(!enabled||!user||!eligible.length&&!entries.length&&!awaitingReceipt)return renderRows?.(selection)??null;
 return <>{renderRows?.(selection)}{renderRows&&selected.length>0?<aside className="sample-batchbar" aria-label="所选样衣操作"><span>已选 <b>{selected.length}</b> 件（当前页）</span><Button disabled={busy||awaitingReceipt} onClick={()=>select([])}>取消选择</Button><Button variant="primary" disabled={loading||busy||awaitingReceipt} onClick={()=>setFormOpen(true)}>申请批量归还</Button></aside>:null}
 <Surface className={`rework-v2-core sample-batch-form${renderRows&&!formOpen?" sample-batch-form--hidden":""}`}><details open={renderRows?formOpen:undefined}><summary>批量归还</summary><p>选择本页需要归还的样衣，并上传能反映这些样衣当前状态的照片。</p>
  {renderRows?<ul className="sample-selected-list">{eligible.filter(item=>selected.includes(item.sampleId)).map(item=><li key={item.sampleId}><strong>{item.sampleCode}</strong><span>{item.styleName}</span></li>)}</ul>:eligible.map(item=><p key={item.sampleId}><label><input type="checkbox" disabled={selection.disabled} checked={selected.includes(item.sampleId)} onChange={e=>select(e.target.checked?[...selectionRef.current,item.sampleId]:selectionRef.current.filter(id=>id!==item.sampleId))}/>{item.sampleCode} · {item.styleName}</label></p>)}
  {selected.length>0&&<SampleImageUpload key={uploadGeneration} label="上传归还照片" value={photos} onChange={value=>{if(uploadCurrent())setPhotos(value);}} disabled={busy||uploading||awaitingReceipt||entries.length>0} onBusy={value=>{if(uploadCurrent())setUploading(value);}} onPending={value=>{if(uploadCurrent())setPendingUploads(value);}}/>}
  {error&&<p role="alert">{error}</p>}{awaitingReceipt?<Button disabled={busy||loading} onClick={()=>void submit()}>核对本次归还提交</Button>:
   !entries.length?<Button disabled={loading||busy||uploading||pendingUploads>0||!selected.length||!photos.length} onClick={()=>void submit()}>提交所选样衣归还</Button>:
   canRetryFailed?<Button disabled={busy||loading} onClick={()=>void submit()}>重试未成功的样衣</Button>:null}
  {entries.map(entry=><p key={entry.sampleId}>{items.find(item=>item.sampleId===entry.sampleId)?.sampleCode}：{entry.success?'已申请归还，待行政确认':entry.message}</p>)}
  {entries.length>0&&<Button disabled={busy||awaitingReceipt} onClick={()=>{select([]);setEntries([]);setFormOpen(false);window.dispatchEvent(new Event('sample-updated'));}}>刷新样衣目录</Button>}
 </details></Surface></>;
}
