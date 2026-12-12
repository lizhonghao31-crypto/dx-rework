import {useCallback,useEffect,useState,type FormEvent} from "react";
import {Button,Surface} from "@dx-rework/ui";
import {Header,Shell} from "./components.js";
import {createWebUrls} from "../url-contract.js";
import {useOriginalReadback} from "./first-development-board-work.js";
import {firstDevelopmentExecutionRequest,type FirstClerkTask} from "./first-development-execution-client.js";
import {uploadAttachmentWithRecovery} from "./attachment-upload-recovery.js";

const urls=createWebUrls(import.meta.env.BASE_URL);
const id=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const errorText=(error:unknown)=>error instanceof Error?error.message:"原办理结果暂未核对";
type CraftMode="in_house"|"outsourced";
const title={work:"登记工艺完工",confirmation:"确认工艺回样",receipt:"实收工艺样板"} as const;
type CraftTask={
 sourceId:string;taskId:string;stepId:string;round:number;phase:keyof typeof title;label:string;designStyleNo:string;
 state:string;canExecute:boolean;canStartRework:boolean;restoreOriginal:{attemptId:string;expectedVersion:number}|null;quoteRowId:string|null;price:{unitPrice:string;decisionId:string}|null;
 sampleFactId:string|null;handoverFactId:string|null;references:string[];photos:string[];note:string|null;problem:string|null;
};

function quoteUrl(source:string,row:string){
 const q=new URLSearchParams({source,row});return urls.pageUrl("ui/secondary-craft-quotation")+"?"+q.toString();
}
export function NativeDevelopmentCraftTask({task}:{task:FirstClerkTask}){
 const base="digital-production/sources/"+task.sourceId+"/execution";
 const match=useCallback((v:CraftTask)=>v.sourceId===task.sourceId&&v.taskId===task.taskId&&v.round===task.routeVersion,
  [task.sourceId,task.taskId,task.routeVersion]);
 const state=useOriginalReadback<CraftTask>(base+"/craft-tasks/"+task.taskId,base,match);
 const view=state.view,[note,setNote]=useState(""),[files,setFiles]=useState<File[]>([]),[ids,setIds]=useState<string[]>([]),
  [uploading,setUploading]=useState(false),[uploadError,setUploadError]=useState("");
 const [problem,setProblem]=useState(""),[priceChoice,setPriceChoice]=useState<"keep"|"requote">("keep");
 const busy=state.busy||state.pending||uploading;
 async function upload(){
  if(!view||!files.length||busy)return;
  setUploading(true);setUploadError("");
  const added:string[]=[];
  try{
   for(const file of files){
    const bind={stepId:view.stepId,taskId:view.taskId};
    const proof=await uploadAttachmentWithRecovery(file,base+"/"+view.taskId,{
     createIntent:input=>firstDevelopmentExecutionRequest(base+"/craft-upload-intents","POST",{...input,...bind}),
     finalize:attachmentId=>firstDevelopmentExecutionRequest(base+"/craft-uploads/"+attachmentId+"/finalize","POST",bind)
    });
    added.push(proof.attachmentId);
   }
   setFiles([]);
  }catch(error){setUploadError(errorText(error));}
  finally{setIds(prior=>[...new Set([...prior,...added])]);setUploading(false);}
 }
 async function submit(event:FormEvent){
  event.preventDefault();
  if(!view||busy||!view.canExecute)return;
  const scope={taskId:view.taskId,stepId:view.stepId,note};
  const action=view.phase==="work"? {path:"craft-tasks/complete",body:{...scope,attachmentIds:ids}}
   :view.phase==="confirmation"? {path:"craft-samples/confirm",body:{...scope,sampleFactId:view.sampleFactId}}
   :{path:"craft-samples/receive",body:{...scope,sampleFactId:view.sampleFactId,handoverFactId:view.handoverFactId}};
  await state.submit(action.body,v=>v.state==="completed",base+"/"+action.path);
 }
 return <Shell active="我的待办"><Surface>
  <Header title={view?title[view.phase]:"原工艺待办"} badge="开发工艺"/>
  {state.error&&<p role="alert">{state.error}</p>}
  {state.pending&&<Button disabled={state.busy} onClick={()=>void state.submit()}>核对原办理</Button>}
  {view&&<><p>{view.designStyleNo} · 第 {view.round} 轮 · {view.label}</p>
   {view.problem&&<p>本次修改要求 {view.problem}</p>}
   {view.note&&<p>回样说明 {view.note}</p>}
   {view.quoteRowId&&<a href={quoteUrl(task.sourceId,view.quoteRowId)}>本道工艺报价</a>}
   {view.price&&<p>本次批准 {view.price.unitPrice} 元／件</p>}
   {view.references.map((photo,index)=><p key={photo}><a href={urls.apiUrl(base+`/craft-tasks/${view.taskId}/references/${photo}`)}
    target="_blank" rel="noreferrer">打开本道定位原图 {index+1}</a></p>)}
   {view.photos.map((photo,index)=>view.sampleFactId&&<p key={photo}><a
    href={urls.apiUrl(base+`/craft-samples/${view.sampleFactId}/photos/${photo}?taskId=${view.taskId}`)}
    target="_blank" rel="noreferrer">打开回样照片 {index+1}</a></p>)}
   {view.state==="completed"?<><p role="status">原任务已办理</p><Button type="button" disabled={busy} onClick={()=>void state.submit()}>重新读取本道</Button></>:<form onSubmit={event=>void submit(event)}>
    {view.phase==="work"&&<>
     <label>回样照片 <input type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={busy}
      onChange={event=>setFiles(Array.from(event.currentTarget.files??[]))}/></label>
     <Button type="button" disabled={busy||!files.length} onClick={()=>void upload()}>上传回样照片</Button>
     {!!ids.length&&<p role="status">已就绪 {ids.length} 张</p>}
     {uploadError&&<p role="alert">{uploadError}</p>}
     {!view.canExecute&&<p>本道报价尚未获批或原批准无法采用，照片可先保存。</p>}
    </>}
    <label>办理说明 <textarea value={note} disabled={busy} maxLength={2000} onChange={e=>setNote(e.target.value)}/></label>
    <Button type="submit" disabled={busy||!view.canExecute||view.phase==="work"&&(!ids.length||Boolean(files.length))}>{title[view.phase]}</Button>
   </form>}
   {view.restoreOriginal&&<Button type="button" disabled={busy} onClick={()=>{
    const action=view.restoreOriginal;
    if(action)void state.submit({expectedVersion:action.expectedVersion},v=>!v.restoreOriginal,
     base+"/craft-reworks/"+action.attemptId+"/keep-price");
   }}>恢复本道已批准原价</Button>}
   {view.canStartRework&&view.sampleFactId&&<form onSubmit={event=>{
    event.preventDefault();
    if(busy||!problem.trim())return;
    void state.submit({stepId:view.stepId,sampleFactId:view.sampleFactId,priceChoice,problem},v=>!v.canStartRework,base+"/craft-reworks");
   }}>
    <label>本次修改要求 <textarea value={problem} maxLength={2000} disabled={busy} onChange={event=>setProblem(event.target.value)}/></label>
    <label>本次价格 <select value={priceChoice} disabled={busy} onChange={event=>setPriceChoice(event.currentTarget.value==="requote"?"requote":"keep")}>
     <option value="keep">沿用本道已批准原价</option><option value="requote">重新报价</option></select></label>
    <Button type="submit" disabled={busy||!problem.trim()}>发起本道工艺重做</Button>
   </form>}
  </>}
 </Surface></Shell>;
}

type Stored={revision:number;mode:CraftMode;unit_price:string|null;applicable_quantity:string|null;submitted_to:string|null;
 decision:"approved"|"returned"|null;supplier_id:string|null;note:string;decision_reason:string|null;attachment_ids:string[]};
type Quote={label:string;designStyleNo:string;stepId:string;taskId:string;attemptId:string;round:number;version:number;
 current:Stored|null;history:Stored[];suppliers:Array<{id:string;name:string}>;retainedPrice:string|null;attachmentIds:string[];
 canEdit:boolean;canDecide:boolean};
function QuoteBody({source,row,attempt}:{source:string;row:string;attempt:string|null}){
 const path="digital-production/source/"+source+"/quotation/secondary-craft/"+row;
 const match=useCallback((v:Quote)=>!attempt||v.attemptId===attempt,[attempt]);
 const q=useOriginalReadback<Quote>(path+(attempt?"?attempt="+attempt:""),path,match);
 const view=q.view,[price,setPrice]=useState(""),[mode,setMode]=useState<CraftMode>("in_house"),[vendor,setVendor]=useState(""),
  [quantity,setQuantity]=useState(""),[description,setDescription]=useState(""),[reason,setReason]=useState(""),[attached,setAttached]=useState<string[]>([]);
 const [initialized,setInitialized]=useState("");
 const header=view?view.attemptId+":"+view.version:"";
 useEffect(()=>{
  if(!view||!header||header===initialized)return;
  setInitialized(header);setPrice(view.current?.unit_price??"");setMode(view.current?.mode??"in_house");
  setVendor(view.current?.supplier_id??"");setQuantity(view.current?.applicable_quantity??"");setDescription(view.current?.note??"");
  setAttached(view.current?.attachment_ids??[]);
 },[view,header,initialized]);
 const busy=q.busy||q.pending;
 function save(action:"draft"|"submit"){
  if(!view||busy||!view.canEdit)return;
  void q.submit({expectedVersion:view.version,mode,unitPrice:price,supplierId:mode==="outsourced"?vendor||null:null,
   unit:"件",applicableQuantity:quantity||null,attachmentIds:attached,note:description},v=>v.version>view.version,path+"/"+action,action==="draft"?"PUT":"POST");
 }
 function decide(decision:"approved"|"returned"){
  if(!view?.current||busy||!view.canDecide)return;
  void q.submit({expectedVersion:view.current.revision,decision,reason},v=>v.current?.decision===decision,path+"/decision");
 }
 return <Shell active="我的待办"><Surface>
  <Header title="本道工艺报价" badge="开发工艺"/>
  {q.error&&<p role="alert">{q.error}</p>}
  {q.pending&&<Button disabled={q.busy} onClick={()=>void q.submit()}>核对原报价操作</Button>}
  {view&&<><p>{view.designStyleNo} · 第 {view.round} 轮 · {view.label}</p>
   {view.retainedPrice!==null&&<p>沿用原批准 {view.retainedPrice} 元／件</p>}
   {view.current&&<p role="status">当前版本 {view.current.revision} · {view.current.decision==="approved"?"已批准":
    view.current.decision==="returned"?"已退回":view.current.submitted_to?"待审批":"未送审"} · {view.current.unit_price??"未填写"} 元／件</p>}
   {view.canEdit&&<form onSubmit={e=>{e.preventDefault();save("submit");}}>
    <label>工艺制作方式 <select value={mode} disabled={busy} onChange={e=>setMode(e.target.value==="outsourced"?"outsourced":"in_house")}>
     <option value="in_house">厂内制作</option><option value="outsourced">委外加工</option></select></label>
    {mode==="outsourced"&&<label>本次加工厂 <select value={vendor} disabled={busy} onChange={e=>setVendor(e.target.value)}>
     <option value="">请选择</option>{view.suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
    <label>工艺单价 <input inputMode="decimal" value={price} disabled={busy} onChange={e=>setPrice(e.target.value)} /> 元／件</label>
    <label>适用数量 <input inputMode="decimal" value={quantity} disabled={busy} onChange={e=>setQuantity(e.target.value)} /></label>
    <label>报价说明 <textarea value={description} disabled={busy} maxLength={1000} onChange={e=>setDescription(e.target.value)}/></label>
    {view.attachmentIds.map((file,i)=><label key={file}><input type="checkbox" checked={attached.includes(file)} disabled={busy}
     onChange={e=>setAttached(prior=>e.target.checked?[...prior,file]:prior.filter(a=>a!==file))}/> 引用本道定位图 {i+1}</label>)}
    <Button type="button" disabled={busy} onClick={()=>save("draft")}>保存报价草稿</Button>
    <Button type="submit" disabled={busy||!price||(mode==="outsourced"&&!vendor)}>送审本道报价</Button>
   </form>}
   {view.canDecide&&<><label>审批说明 <textarea value={reason} disabled={busy} maxLength={500} onChange={e=>setReason(e.target.value)}/></label>
    <Button disabled={busy} onClick={()=>decide("approved")}>批准本道报价</Button>
    <Button disabled={busy||!reason.trim()} onClick={()=>decide("returned")}>退回本道报价</Button></>}
   {!!view.history.length&&<details><summary>原报价历史</summary><ul>{view.history.map(h=><li key={h.revision}>
    第 {h.revision} 版 · {h.unit_price??"未填写"} 元／件 · {h.decision==="approved"?"已批准":h.decision==="returned"?"已退回":h.submitted_to?"已送审":"未送审"}
    {h.decision_reason&&" · "+h.decision_reason}</li>)}</ul></details>}
   <p><a href={urls.pageUrl("ui/my-tasks")}>返回我的待办</a></p>
  </>}
 </Surface></Shell>;
}
export function NativeDevelopmentCraftQuotation({search}:{search:string}){
 const q=new URLSearchParams(search),source=q.get("source"),row=q.get("row"),attempt=q.get("attempt");
 if(!source||!id.test(source)||!row||!id.test(row)||attempt&&!id.test(attempt))
  return <Shell active="我的待办"><Surface><p role="alert">原工艺报价地址不完整。</p></Surface></Shell>;
 return <QuoteBody source={source} row={row} attempt={attempt}/>;
}
