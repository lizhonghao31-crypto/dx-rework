import {useRef,useState} from "react";
import {Button} from "@dx-rework/ui";
import type {FirstDevelopmentOrderTimeOperation,FirstDevelopmentTimeRequestRead,OrderTimeCheckResult} from "@dx-rework/contracts/first-development-order-time";
import {firstDevelopmentExecutionRequest,ExecutionResponseError} from "./first-development-execution-client.js";
import {createClientRequestId} from "./client-request-id.js";
import {createWebUrls} from "../url-contract.js";

const urls=createWebUrls(import.meta.env.BASE_URL);
/** Original source application explanation and action, bound to the saved operation and check. */
export function FirstDevelopmentTimeApplication({operation,check}:{operation:FirstDevelopmentOrderTimeOperation;check:OrderTimeCheckResult}){
 const [reason,setReason]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false);
 const pending=useRef<{key:string;body:unknown}|null>(null),writing=useRef(false);
 const send=async()=>{
   if(writing.current||!reason.trim())return;
   writing.current=true;setBusy(true);setError("");
   pending.current??={body:{operation,fingerprint:check.fingerprint,reason},key:createClientRequestId()};
   try{
     const created=await firstDevelopmentExecutionRequest<FirstDevelopmentTimeRequestRead>("digital-production/order-time/requests","POST",pending.current.body,pending.current.key);
     if(created.sourceId!==operation.sourceId||created.state!=="pending"||!created.requestId)throw new ExecutionResponseError("原时效申请回执不匹配",true);
     window.location.assign(urls.pageUrl("ui/digital-production")+"?timeRequest="+encodeURIComponent(created.requestId));
   }catch(e){
     const unclear=!(e instanceof ExecutionResponseError)||e.unclear;
     if(!unclear)pending.current=null;
     setUncertain(unclear);setError(e instanceof Error?e.message:"原时效申请尚未确认");
   }finally{writing.current=false;setBusy(false);}
 };
 return <section className="r5-time-application" aria-label="本单时效申请">
   <h3>本单时间不足</h3><p>可用 {check.availableMinutes??"待核"} 分钟，当前安排需要 {check.requiredMinutes??"待核"} 分钟。</p>
   {error&&<p role="alert">{error}</p>}
   <label>申请说明<textarea aria-label="本单时效申请说明" maxLength={2000} disabled={busy||uncertain} value={reason} onChange={e=>setReason(e.target.value)}/></label>
   <Button type="button" variant="primary" disabled={busy||!reason.trim()} onClick={()=>void send()}>{uncertain?"核对上次申请结果":"提交时效调整申请"}</Button>
 </section>;
}
