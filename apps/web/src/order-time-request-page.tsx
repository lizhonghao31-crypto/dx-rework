import {useEffect,useRef,useState} from "react";
import {Button,Surface} from "@dx-rework/ui";
import type {FirstDevelopmentTimeRequestRead} from "@dx-rework/contracts/first-development-order-time";
import {firstDevelopmentExecutionRequest,ExecutionResponseError} from "./first-development-execution-client.js";
import {confirmInApp} from "./system-dialog.js";
import {createClientRequestId} from "./client-request-id.js";
import {createWebUrls} from "../url-contract.js";
import "./order-time-request.css";

const urls=createWebUrls(import.meta.env.BASE_URL);
export function OrderTimeRequestPage({requestId}:{requestId:string}){
 const [request,setRequest]=useState<FirstDevelopmentTimeRequestRead|null>(null),[busy,setBusy]=useState(false);
 const [error,setError]=useState(""),[uncertain,setUncertain]=useState(false);
 const base="digital-production/order-time/requests/"+encodeURIComponent(requestId);
 const operation=useRef<{key:string;body:unknown}|null>(null),writing=useRef(false);
 useEffect(()=>{
   const abort=new AbortController();
   void firstDevelopmentExecutionRequest<FirstDevelopmentTimeRequestRead>(base,"GET",undefined,undefined,abort.signal)
     .then(r=>{if(!abort.signal.aborted&&r.requestId===requestId)setRequest(r);})
     .catch(e=>{if(!abort.signal.aborted)setError(e.message);});return()=>abort.abort();
 },[base,requestId]);
 const apply=async()=>{
   if(writing.current||!request?.canApply||request.state!=="pending")return;
   writing.current=true;setBusy(true);setError("");
   try{
     if(!operation.current){
       const accepted=await confirmInApp(`确认后直接生效，仍保留预计晚交 ${request.check.lateMinutes??"待核"} 分钟的风险。`,
         {title:"提交本单时效",confirmLabel:"确认",cancelLabel:"取消"});
       if(!accepted)return;
       operation.current={key:createClientRequestId(),body:{expectedVersion:request.version,fingerprint:request.check.fingerprint,overrides:{},acceptLate:true}};
     }
     const result=await firstDevelopmentExecutionRequest<FirstDevelopmentTimeRequestRead>(base+"/apply","POST",operation.current.body,operation.current.key);
     if(result.requestId!==request.requestId||result.sourceId!==request.sourceId||result.state!=="applied"||!result.result)
       throw new ExecutionResponseError("原审批采用回执尚未核对",true);
     operation.current=null;setUncertain(false);setRequest(result);
   }catch(e){
     const unknown=!(e instanceof ExecutionResponseError)||e.unclear;
     if(!unknown)operation.current=null;
     setUncertain(unknown);setError(e instanceof Error?e.message:"原审批状态未确认");
   }finally{writing.current=false;setBusy(false);}
 };
 return <Surface className="r5-time-request"><header><h1>本单时效调整</h1></header>
  {error&&<p role="alert">{error}</p>}
  {!request&&!error&&<p role="status">正在读取原时效申请…</p>}
  {request&&<>
   <p role="status">{request.state==="pending"?"待审批":request.state==="withdrawn"?"原草稿已修改，申请已撤回":"已采用"}</p>
   <p>申请人：{request.requestedBy.name} · {request.reason}</p>
   {request.state==="withdrawn"&&<p>原申请保留为历史记录，请按新资料重新核对并提交时效。</p>}
   <p className="r5-time-risk">原样板时效不足，预计晚交 {request.check.lateMinutes??"待核"} 分钟。</p>
   <table aria-label="原本单时效"><thead><tr><th>原节点</th><th>时效（分钟）</th></tr></thead>
    <tbody>{request.check.rows.map(r=><tr key={r.id}><th scope="row">{r.label}</th><td>{r.rule?.minutes??"待核"}</td></tr>)}</tbody>
   </table>
   {request.result&&<p role="status">原申请已采用并发布，订单ID：{request.result.designStyleNo}</p>}
   {request.canApply&&<Button type="button" variant="primary" disabled={busy} onClick={()=>void apply()}>{uncertain?"重新核对原采用":"提交本单时效"}</Button>}
   <a href={urls.pageUrl("ui/digital-production")+"?workspace=designer&section=create&source="+encodeURIComponent(request.sourceId)}>返回原开发资料</a>
  </>}
 </Surface>;
}
