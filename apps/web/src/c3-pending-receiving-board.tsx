import { Button, Surface } from "@dx-rework/ui";
import { useEffect, useState } from "react";
import { createWebUrls } from "../url-contract.js";
import "./receiving-page.css";

const { apiUrl, pageUrl } = createWebUrls(import.meta.env.BASE_URL);
type Item = {
  scope: string; orderNumber: string; poNumber: string; styleNo: string; supplierName: string; color: string;
  contractQuantity: number; dispatchQuantity: number; expectedQuantity: number; received: number; remaining: number | null;
  status: "unresolved" | "over_received" | "collected" | "receivable" | "in_production";
};
const statusText = { unresolved:"范围待核", over_received:"超收", collected:"已收足", receivable:"待收货", in_production:"加工中／待回" } as const;

export function C3PendingReceivingBoard() {
  const [initial] = useState(() => new URLSearchParams(window.location.search));
  const [input,setInput] = useState(initial.get("q") ?? "");
  const [q,setQ] = useState(input);
  const [status,setStatus] = useState(initial.get("status") ?? "open");
  const [page,setPage] = useState(Math.max(1,Number(initial.get("page")) || 1));
  const [data,setData] = useState<{items:Item[];total:number}>();
  const [error,setError] = useState("");
  const params = new URLSearchParams({view:"pending",q,status,page:String(page)});
  const key = params.toString();
  useEffect(() => {
    const abort=new AbortController();
    const path=new URLSearchParams(key);
    window.history.replaceState(null,"",pageUrl("/ui/orders")+"?"+key);
    path.delete("view");
    setError("");
    setData(undefined);
    void fetch(apiUrl(`receiving/pending?${path}`),{credentials:"include",signal:abort.signal})
      .then(async response => {
        const result=await response.json();
        if (!response.ok) throw new Error(result.error?.message ?? "待收货未读到");
        if (!abort.signal.aborted) setData(result);
      }).catch((cause: unknown) => { if (!abort.signal.aborted) setError(cause instanceof Error?cause.message:"待收货未读到"); });
    return () => abort.abort();
  },[key]);
  return <main className="receiving-shell receiving-governed" lang="zh-CN">
    <h1>待收货</h1><a href={pageUrl("/ui/orders")}>返回订单回货</a>
    <form onSubmit={event => { event.preventDefault();setQ(input.trim());setPage(1); }}>
      <label>订单ID、PO 或工厂 <input value={input} maxLength={100} onChange={event=>setInput(event.target.value)}/></label>
      <Button type="submit">搜索</Button>
      <label>待收状态 <select value={status} onChange={event=>{setStatus(event.target.value);setPage(1);}}>
        <option value="open">未收足</option><option value="collected">已收足</option><option value="all">全部</option>
      </select></label>
    </form>
    {error ? <p role="alert">{error}</p> : data ? data.items.length===0 ? <p>当前没有可核实的待收货范围。</p>
      : data.items.map(row=><section key={row.scope} aria-label={row.poNumber}><Surface>
        <h2>{row.orderNumber} · {row.poNumber}</h2>
        <p>{row.styleNo} · {row.supplierName} · {row.color}</p>
        <p>合同 {row.contractQuantity} · 实际发厂 {row.dispatchQuantity} · 原厂应回 {row.expectedQuantity}</p>
        <p>{statusText[row.status]} · 已收 {row.remaining===null?"待核":row.received} · 待收 {row.remaining??"待核"}</p>
        {row.status==="receivable" && <a href={pageUrl("/ui/receiving")+"?"+new URLSearchParams({pendingAllocation:row.scope,returnTo:pageUrl("/ui/orders")+"?"+key})}>收货</a>}
      </Surface></section>) : <p role="status">正在读取原待收范围…</p>}
    {data && data.total>15 && <div>
      <Button disabled={page<=1} onClick={()=>setPage(page-1)}>上一页</Button>
      <span>第 {page} 页</span>
      <Button disabled={page*15>=data.total} onClick={()=>setPage(page+1)}>下一页</Button>
    </div>}
  </main>;
}
