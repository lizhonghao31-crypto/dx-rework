import { prepareAttachmentForUpload, sha256Hex } from "./attachment-upload.js";
import { Button, Surface } from "@dx-rework/ui";
import { useEffect, useRef, useState } from "react";
import { createWebUrls } from "../url-contract.js";
import { ReworkOrderResponseSchema } from "@dx-rework/contracts";
import { createClientRequestId } from "./client-request-id.js";

const { apiUrl, pageUrl } = createWebUrls(import.meta.env.BASE_URL);
type OriginalRework={orderId:string;receiptId:string;quantityVersion:string;eventId:string;maximum:number};
type Inspection={eventId?:string;qualifiedQuantity:number;problem:string;attachmentIds?:string[];
  occurredAt?:string;recordedAt?:string;quantityVersion?:string};
type Receipt = { viewerId:string; orderNumber:string; poNumber:string; supplierName:string; quantity:number; quantityVersion:string; canRecord:boolean;
  canReinspect?:boolean; originalRework?:OriginalRework; result:Inspection|null; history?:Inspection[] };


type PendingReinspection={key:string;body:string;quantityVersion:string};
const recoveryKey=(receiptId:string,viewerId:string)=>`dx-rework:garment-reinspection:${viewerId}:${receiptId}`;
const unresolvedMessage="还未确认上次复检是否已保存。请用原提交确认，不要重新登记。";

function loadPending(key:string):PendingReinspection|null {
  const stored=sessionStorage.getItem(key);
  if(stored===null)return null;
  const pending=JSON.parse(stored) as Partial<PendingReinspection>|null;
  if(!pending||typeof pending.key!=="string"||!pending.key||typeof pending.body!=="string"
    ||typeof pending.quantityVersion!=="string"||JSON.parse(pending.body).quantityVersion!==pending.quantityVersion)
    throw new Error("无法读取待确认的复检，请保留页面并核对原提交。");
  return {key:pending.key,body:pending.body,quantityVersion:pending.quantityVersion};
}

function OriginalGarmentRework({proof}:{proof:OriginalRework}){
  const operation=useRef<string|null>(null),pending=useRef(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[order,setOrder]=useState<string|null>(null);
  const start=async()=>{
    if(pending.current||order)return;
    pending.current=true;setBusy(true);setError("");operation.current??=createClientRequestId();
    const {orderId,receiptId,quantityVersion,eventId}=proof;
    const source={orderId,receiptId,quantityVersion,eventId};
    try{
      const reply=await fetch(apiUrl("rework-orders/garment-quality/drafts"),{method:"POST",credentials:"include",
        headers:{"content-type":"application/json","idempotency-key":operation.current},body:JSON.stringify(source)});
      const body=await reply.json();
      if(!reply.ok)throw new Error(body.error?.message??"未能确认原返工单");
      setOrder(ReworkOrderResponseSchema.parse(body).reworkOrderId);
    }catch(cause){setError(cause instanceof Error?cause.message:"未能确认原返工单");}
    finally{pending.current=false;setBusy(false);}
  };
  const sourceQuery=new URLSearchParams({qualityReceiptId:proof.receiptId});
  const todo=new URLSearchParams(window.location.search).get("todo");
  if(todo)sourceQuery.set("todo",todo);
  const returnTo=new URLSearchParams({returnTo:`/ui/orders?${sourceQuery}`});
  return <section aria-label="本批成衣原返工"><p>本次检查确认问题 {proof.maximum} 件。</p>
    {error&&<p role="alert">{error}</p>}
    {order?<a href={`${pageUrl(`/ui/tasks/${order}`)}?${returnTo}`}>查看原成衣返工单</a>
      :<Button type="button" disabled={busy} onClick={()=>void start()}>按本批问题发起返工</Button>}</section>;
}

export function C3GarmentQualityPanel({receiptId}:{receiptId:string}) {
  const [receipt,setReceipt]=useState<Receipt|null>(null);
  const [problem,setProblem]=useState("");
  const [quantity,setQuantity]=useState("");
  const [error,setError]=useState("");
  const [result,setResult]=useState("");
  const [busy,setBusy]=useState(false),[uploading,setUploading]=useState(false);
  const [timeMode,setTimeMode]=useState<"now"|"reported">("now"),[reported,setReported]=useState("");
  const [photos,setPhotos]=useState<{id:string;name:string}[]>([]);
  const [version,setVersion]=useState(0);
  const [reinspection,setReinspection]=useState(false);
  const [pending,setPending]=useState<PendingReinspection|null>(null);
  const [recoveryError,setRecoveryError]=useState("");
  const key=useRef<string|null>(null),inFlight=useRef(false);
  const url=apiUrl(`receiving/receipts/${encodeURIComponent(receiptId)}/quality`);
  const writable=Boolean(receipt&&(receipt.canRecord||receipt.canReinspect));
  const canWrite=Boolean(!pending&&!recoveryError&&receipt&&(receipt.canRecord||receipt.canReinspect&&reinspection));
  const resetDraft=()=>{
    key.current=null;setProblem("");setPhotos([]);setTimeMode("now");setReported("");
    if(receipt)setQuantity(String(receipt.quantity));
  };
  useEffect(()=>{
    key.current=null;setReinspection(false);setPending(null);setRecoveryError("");setPhotos([]);setProblem("");setReported("");setTimeMode("now");
  },[url]);
  useEffect(()=>{
    const controller=new AbortController();
    setError("");setReceipt(null);
    void fetch(url,{credentials:"include",signal:controller.signal})
      .then(async response=>{
        const body=await response.json();
        if(!response.ok)throw new Error(body.error?.message??"本批成衣质检未读到");
        if(!controller.signal.aborted){
          const next=body as Receipt;
          try{
            setPending(loadPending(recoveryKey(receiptId,next.viewerId)));setRecoveryError("");
          }catch{setRecoveryError("暂不能核对待确认的复检，请确认浏览器可用后重新进入。");}
          setReceipt(next);setQuantity(String(next.quantity));
        }
      }).catch((cause:unknown)=>{
        if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:"本批成衣质检未读到");
      });
    return ()=>controller.abort();
  },[receiptId,url,version]);
  const reinspectionBody=()=>JSON.stringify({quantityVersion:receipt!.quantityVersion,qualifiedQuantity:Number(quantity),problem,timeMode,reinspection:true,
    ...(timeMode==="reported"?{occurredAt:new Date(reported+":00+08:00").toISOString()}:{}),attachmentIds:photos.map(p=>p.id)});
  const finishReinspection=(storageKey:string,message:string)=>{
    sessionStorage.removeItem(storageKey);
    setPending(null);setReinspection(false);resetDraft();setReceipt(null);setVersion(v=>v+1);
    // Keep the acknowledged result through the fresh receipt load.
    setResult(message);
  };
  const sendReinspection=async(attempt:PendingReinspection,confirming:boolean)=>{
    if(!receipt||!writable||inFlight.current||uploading)return;
    const storageKey=recoveryKey(receiptId,receipt.viewerId);
    if(!confirming){
      // Persist before the network write. Reloading the receipt in this tab
      // cannot silently replace an unconfirmed request with a new key.
      try{sessionStorage.setItem(storageKey,JSON.stringify(attempt));}
      catch{setError("浏览器无法保留复检请求，本次未发送。请重新进入后再办。");return;}
      setPending(attempt);
    }
    inFlight.current=true;setBusy(true);setError("");
    try{
      if(confirming){
        const current=await fetch(url,{credentials:"include",cache:"no-store"});
        const live=await current.json() as Receipt;
        if(!current.ok||live.viewerId!==receipt.viewerId||!(live.canRecord||live.canReinspect))
          throw new Error(unresolvedMessage);
      }
      const response=await fetch(url,{credentials:"include",method:"POST",
        headers:{"content-type":"application/json","idempotency-key":attempt.key},body:attempt.body});
      const body=await response.json();
      if(!response.ok){
        const code=body.error?.code,status=response.status;
        // On a retry, only a definitive application rejection after attempting
        // the same operation settles it. Auth failures and idempotency errors
        // do not tell us what happened to an earlier attempt.
        if((status===400&&code==="VALIDATION_ERROR")||(status===409&&code==="CONFLICT")
          ||(!confirming&&(status===401||status===403)&&typeof code==="string")){
          finishReinspection(storageKey,body.error?.message??"复检未保存，请核对后重新登记。");
          return;
        }
        throw new Error(unresolvedMessage);
      }
      if(response.status!==201||body.receiptId!==receiptId||body.quantityVersion!==attempt.quantityVersion
        ||typeof body.eventId!=="string"||!body.eventId)throw new Error(unresolvedMessage);
      finishReinspection(storageKey,"本批成衣到仓复检已登记");
    }catch{
      setError(unresolvedMessage);
    }finally{setBusy(false);inFlight.current=false;}
  };
  const submit=async ()=>{
    if(!receipt||!canWrite||inFlight.current||uploading)return;
    if(timeMode==="reported"&&!reported){setError("请选择实际检查完成时间");return;}
    if(!/^\d+$/.test(quantity) || Number(quantity)>receipt.quantity || Number(quantity)<receipt.quantity&&!problem.trim()){
      setError("请核对本批合格数量，存在次品时请填写具体问题");return;
    }
    if(reinspection){
      if(!receipt.viewerId||recoveryError)return;
      await sendReinspection({key:createClientRequestId(),body:reinspectionBody(),quantityVersion:receipt.quantityVersion},false);
      return;
    }
    inFlight.current=true;setBusy(true);setError("");
    try{
      key.current??=createClientRequestId();
      const response=await fetch(url,{credentials:"include",method:"POST",
        headers:{"content-type":"application/json","idempotency-key":key.current},
        body:JSON.stringify({quantityVersion:receipt.quantityVersion,qualifiedQuantity:Number(quantity),problem,timeMode,
          ...(timeMode==="reported"?{occurredAt:new Date(reported+":00+08:00").toISOString()}:{}),attachmentIds:photos.map(p=>p.id)})});
      const body=await response.json();
      if(!response.ok)throw new Error(body.error?.message??"质检未保存");
      setResult("本批成衣到仓质检已登记");
      setReinspection(false);resetDraft();setVersion(v=>v+1);
    }catch(cause){setError(cause instanceof Error?cause.message:"质检未保存");}
    finally{setBusy(false);inFlight.current=false;}
  };
  const uploadPhotos=async (files:File[])=>{
    if(!receipt||!canWrite||busy||uploading||!files.length)return;
    if(photos.length+files.length>10){setError("检查图片最多 10 张");return;}
    setUploading(true);setError("");
    const post=async(path:string,body:unknown)=>{
      const response=await fetch(url+path,{method:"POST",credentials:"include",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
      const data=await response.json();if(!response.ok)throw new Error(data.error?.message??"检查图片未上传");return data;
    };
    try{
      for(const original of files){
        const file=await prepareAttachmentForUpload(original);
        const intent=await post("/upload-intents",{quantityVersion:receipt.quantityVersion,upload:{
          filename:file.name,mimeType:file.type,sizeBytes:file.size,sha256:await sha256Hex(file)}});
        const form=new FormData();for(const [field,value] of Object.entries(intent.uploadFields as Record<string,string>))form.append(field,value);
        form.append("file",file);
        const response=await fetch(intent.uploadUrl,{method:"POST",body:form});if(!response.ok)throw new Error("检查图片上传失败");
        await post(`/photos/${intent.attachmentId}/finalize`,{quantityVersion:receipt.quantityVersion});
        key.current=null;setPhotos(items=>[...items,{id:intent.attachmentId,name:original.name}]);
      }
    }catch(error){setError(error instanceof Error?error.message:"检查图片未上传");}
    finally{setUploading(false);}
  };
  return <main className="receiving-shell receiving-governed">
    <a href={pageUrl("/ui/my-tasks")}>返回我的待办</a>
    <Surface className="receiving-form-card">
      <h1>成衣到仓质检</h1>
      {result&&<p role="status">{result}</p>}
      {error&&<p role="alert">{error}</p>}
      {receipt?<><p>{receipt.orderNumber} · PO {receipt.poNumber} · {receipt.supplierName}</p><p>本批实际到仓 {receipt.quantity} 件</p>
        {receipt.result?<><p>已检查 · 合格 {receipt.result.qualifiedQuantity} 件 {receipt.result.problem}</p>
          {receipt.result.eventId&&receipt.result.attachmentIds?.map((id,index)=><p key={id}><a target="_blank" rel="noreferrer"
            href={`${url}/${receipt.result!.eventId}/photos/${id}`}>查看检查图片 {index+1}</a></p>)}
          {!pending&&!reinspection&&receipt.originalRework&&<OriginalGarmentRework key={receipt.originalRework.eventId} proof={receipt.originalRework}/>}
          {!pending&&!recoveryError&&!reinspection&&receipt.canReinspect&&<Button type="button" onClick={()=>{resetDraft();setResult("");setError("");setReinspection(true);}}>再次检查本批</Button>}</>:null}
        {!!receipt.history?.length&&<details>
          <summary>历史质检（{receipt.history.length} 笔）</summary>
          {receipt.history.map(entry=><div key={entry.eventId}>
            <p>历史质检 · 合格 {entry.qualifiedQuantity} 件 {entry.problem}</p>
            {entry.occurredAt&&<p>检查完成 <time dateTime={entry.occurredAt}>{new Date(entry.occurredAt).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai"})}</time></p>}
            {entry.eventId&&entry.attachmentIds?.map((id,index)=><p key={id}><a target="_blank" rel="noreferrer"
              href={`${url}/${entry.eventId}/photos/${id}`}>查看历史检查图片 {index+1}</a></p>)}
          </div>)}
        </details>}
        {pending?<section aria-label="待确认的复检"><p>{unresolvedMessage}</p>
          {writable&&<Button type="button" disabled={busy} onClick={()=>void sendReinspection(pending,true)}>使用原提交确认</Button>}
        </section>:canWrite?<form onSubmit={event=>{event.preventDefault();void submit();}}>
          <label className="receiving-field">合格数量<input type="number" min="0" max={receipt.quantity} step="1" value={quantity}
            disabled={busy} onChange={event=>{key.current=null;setQuantity(event.target.value);}}/></label>
          <label className="receiving-field">质量问题<textarea maxLength={1000} value={problem} disabled={busy}
            onChange={event=>{key.current=null;setProblem(event.target.value);}}/></label>
          <label className="receiving-field">检查完成时间<select disabled={busy} value={timeMode}
            onChange={event=>{key.current=null;setTimeMode(event.target.value==="reported"?"reported":"now");}}>
            <option value="now">现场登记</option><option value="reported">补报未核实</option></select></label>
          {timeMode==="reported"&&<label className="receiving-field">实际完成时间（北京时间）
            <input type="datetime-local" value={reported} disabled={busy} onChange={event=>{key.current=null;setReported(event.target.value);}}/></label>}
          <label className="receiving-field">检查图片<input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy||uploading}
            onChange={event=>{const files=Array.from(event.target.files??[]);event.target.value="";void uploadPhotos(files);}}/></label>
          {photos.map(photo=><p key={photo.id}>{photo.name} <Button type="button" variant="secondary" disabled={busy||uploading}
            onClick={()=>{key.current=null;setPhotos(items=>items.filter(item=>item.id!==photo.id));}}>移除检查图片</Button></p>)}
          <Button type="submit" disabled={busy||uploading}>{reinspection?"登记本批复检":"登记本批质检"}</Button>
          {reinspection&&<Button type="button" variant="secondary" disabled={busy||uploading}
            onClick={()=>{resetDraft();setError("");setReinspection(false);}}>取消本次复检</Button>}
        </form>:!receipt.result?<p>当前仅可查看，不能登记本批质检。</p>:null}</>:!error&&<p role="status">正在读取原实收批次…</p>}
    </Surface>
  </main>;
}
