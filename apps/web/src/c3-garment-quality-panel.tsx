import { Button, Surface } from "@dx-rework/ui";
import { useEffect, useRef, useState } from "react";
import { createWebUrls } from "../url-contract.js";
import { createClientRequestId } from "./client-request-id.js";

const { apiUrl, pageUrl } = createWebUrls(import.meta.env.BASE_URL);
type Receipt = { orderNumber:string; poNumber:string; supplierName:string; quantity:number; quantityVersion:string;
  result:{qualifiedQuantity:number;problem:string}|null };

export function C3GarmentQualityPanel({receiptId}:{receiptId:string}) {
  const [receipt,setReceipt]=useState<Receipt|null>(null);
  const [problem,setProblem]=useState("");
  const [quantity,setQuantity]=useState("");
  const [error,setError]=useState("");
  const [result,setResult]=useState("");
  const [busy,setBusy]=useState(false);
  const [version,setVersion]=useState(0);
  const key=useRef<string|null>(null),inFlight=useRef(false);
  const url=apiUrl(`receiving/receipts/${encodeURIComponent(receiptId)}/quality`);
  useEffect(()=>{
    const controller=new AbortController();
    setError("");setReceipt(null);
    void fetch(url,{credentials:"include",signal:controller.signal})
      .then(async response=>{
        const body=await response.json();
        if(!response.ok)throw new Error(body.error?.message??"本批成衣质检未读到");
        if(!controller.signal.aborted){setReceipt(body);setQuantity(String(body.quantity));}
      }).catch((cause:unknown)=>{
        if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:"本批成衣质检未读到");
      });
    return ()=>controller.abort();
  },[url,version]);
  const submit=async ()=>{
    if(!receipt || inFlight.current)return;
    if(!/^\d+$/.test(quantity) || Number(quantity)>receipt.quantity || Number(quantity)<receipt.quantity&&!problem.trim()){
      setError("请核对本批合格数量，存在次品时请填写具体问题");return;
    }
    inFlight.current=true;setBusy(true);setError("");
    try{
      key.current??=createClientRequestId();
      const response=await fetch(url,{credentials:"include",method:"POST",
        headers:{"content-type":"application/json","idempotency-key":key.current},
        body:JSON.stringify({quantityVersion:receipt.quantityVersion,qualifiedQuantity:Number(quantity),problem})});
      const body=await response.json();
      if(!response.ok)throw new Error(body.error?.message??"质检未保存");
      key.current=null;setResult("本批成衣到仓质检已登记");setVersion(v=>v+1);
    }catch(cause){setError(cause instanceof Error?cause.message:"质检未保存");}
    finally{setBusy(false);inFlight.current=false;}
  };
  return <main className="receiving-shell receiving-governed">
    <a href={pageUrl("/ui/my-tasks")}>返回我的待办</a>
    <Surface className="receiving-form-card">
      <h1>成衣到仓质检</h1>
      {result&&<p role="status">{result}</p>}
      {error&&<p role="alert">{error}</p>}
      {receipt?<><p>{receipt.orderNumber} · PO {receipt.poNumber} · {receipt.supplierName}</p><p>本批实际到仓 {receipt.quantity} 件</p>
        {receipt.result?<p>已检查 · 合格 {receipt.result.qualifiedQuantity} 件 {receipt.result.problem}</p>
        :<form onSubmit={event=>{event.preventDefault();void submit();}}>
          <label className="receiving-field">合格数量<input type="number" min="0" max={receipt.quantity} step="1" value={quantity}
            disabled={busy} onChange={event=>{key.current=null;setQuantity(event.target.value);}}/></label>
          <label className="receiving-field">质量问题<textarea maxLength={1000} value={problem} disabled={busy}
            onChange={event=>{key.current=null;setProblem(event.target.value);}}/></label>
          <Button type="submit" disabled={busy}>登记本批质检</Button>
        </form>}</>:!error&&<p role="status">正在读取原实收批次…</p>}
    </Surface>
  </main>;
}
