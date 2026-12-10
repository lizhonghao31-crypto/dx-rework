import { Button } from "@dx-rework/ui";
import { useEffect, useId, useRef, useState } from "react";
import { createWebUrls } from "../url-contract.js";
import { createClientRequestId } from "./client-request-id.js";
const {apiUrl}=createWebUrls(import.meta.env.BASE_URL);
type Settings={version:number;qualityLeadId:string|null;users:{id:string;displayName:string}[]};

export function C3QualityLead({orderId}:{orderId:string}){
 const fieldId=useId();
 const [setting,setSetting]=useState<Settings|null>(null),[lead,setLead]=useState(""),[open,setOpen]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
 const retry=useRef<{payload:string;key:string}|null>(null),inFlight=useRef(false);
 const url=apiUrl(`digital-production/orders/${encodeURIComponent(orderId)}/qc-progress/settings`);
 const [reload,setReload]=useState(0);
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();
  void fetch(url,{credentials:"include",signal:controller.signal}).then(async response=>{
   const data=await response.json();
   if(!response.ok)throw new Error(data.error?.message??"质检负责人未读到");
   if(!controller.signal.aborted){setSetting(data);setLead(data.qualityLeadId??"");setError("");}
  }).catch((e:unknown)=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:"质检负责人未读到");});
  return ()=>controller.abort();
 },[url,reload,open]);
 const save=async()=>{
  if(!setting||inFlight.current)return;
  inFlight.current=true;setBusy(true);setError("");setMessage("");
  const payload=JSON.stringify({expectedVersion:setting.version,qualityLeadId:lead||null});
  if(retry.current?.payload!==payload)retry.current={payload,key:createClientRequestId()};
  try{
   const response=await fetch(url,{method:"POST",credentials:"include",headers:{"content-type":"application/json","idempotency-key":retry.current.key},body:payload});
   const data=await response.json();
   if(!response.ok)throw new Error(data.error?.message??"质检负责人未保存");
   setSetting({...setting,version:data.version,qualityLeadId:data.qualityLeadId});retry.current=null;setMessage("到仓质检负责人已保存");
  }catch(e){setError(e instanceof Error?e.message:"质检负责人未保存");}
  finally{inFlight.current=false;setBusy(false);}
 };
 return <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>到仓质检负责人</summary>
  {error&&<p role="alert">{error} <Button type="button" variant="secondary" disabled={busy} onClick={()=>{setSetting(null);setReload(n=>n+1);}}>重新读取负责人</Button></p>}
  {message&&<p role="status">{message}</p>}
  {setting?<form onSubmit={e=>{e.preventDefault();void save();}}><label htmlFor={fieldId}>质检负责人</label>
   <select id={fieldId} value={lead} disabled={busy} onChange={e=>setLead(e.target.value)}><option value="">未指定</option>
    {setting.qualityLeadId&&!setting.users.some(u=>u.id===setting.qualityLeadId)&&<option value={setting.qualityLeadId}>原负责人已无有效资格</option>}
    {setting.users.map(u=><option key={u.id} value={u.id}>{u.displayName}</option>)}</select>
   <Button type="submit" disabled={busy||lead===(setting.qualityLeadId??"")}>保存质检负责人</Button></form>
   :!error&&open?<p role="status">正在读取负责人…</p>:null}
 </details>;
}
