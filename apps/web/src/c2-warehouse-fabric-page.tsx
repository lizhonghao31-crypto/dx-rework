import type {FirstInstructionDraft,InstructionDocument} from "@dx-rework/contracts/first-development-instruction";
import {useCallback,useState,type FormEvent} from "react";
import {Button,Surface} from "@dx-rework/ui";
import {createWebUrls} from "../url-contract.js";
import {useOriginalReadback} from "./first-development-board-work.js";

type Ref={recordId:string;version:number};
type Scope={materialId:string;lineId:string|null;name:string;supplier:string;supplierId:string|null;unit:string;quantity:number;received:number;version:number;
 investment:Ref;materialFingerprint:string;batches:Array<Ref&{quantity:string;occurredAt:string}>};
type Published={version:number;sourceRound:number;sourceVersion:number;order:FirstInstructionDraft["order"];document:InstructionDocument;
 basis:{fabric:{reportId:string;reportVersion:number;receiptBatches:Array<{receipt:Ref}>}}};
type View={publishedInstruction?:Published|null;orderId:string;style:string;responsibility:{version:number;warehouseWorkerId:string|null};scopes:Scope[];
 lines:Array<{lineId:string;poNumber:string|null;color:string}>;report:{reportId:string;version:number;result:string;basisRevision:string}|null;
 workers:Array<{id:string;name:string}>;canAssign:boolean;canRecord:boolean;basisRevision:string;completeScope:boolean;inspectionEligible:boolean};
const urls=createWebUrls(import.meta.env.BASE_URL);
const entry=urls.pageUrl("ui/digital-production");
const warehouse=entry+"?workspace=warehouse&tab=receive";
const scopeKey=(s:Scope)=>JSON.stringify([s.materialId,s.lineId]);
const string=(f:FormData,key:string)=>String(f.get(key)??"").trim();
const instant=(f:FormData,key:string)=>{const v=string(f,key);return v+(v.length===16?":00":"")+"+08:00";};
const exact=(orderId:string)=>(v:View)=>v.orderId===orderId;
function WorkStatus({ctl}:{ctl:{view:unknown;error:string;pending:boolean;busy:boolean;submit:()=>Promise<boolean>}}){
 return <>{!ctl.view&&!ctl.error&&<p role="status">正在读取原办理资料…</p>}{ctl.error&&<p role="alert">{ctl.error}</p>}
  {(ctl.pending||ctl.error)&&<Button disabled={ctl.busy} onClick={()=>void ctl.submit()}>重新核对原记录</Button>}</>;
}

function WarehouseList(){
 const check=useCallback((v:{items:Array<{orderId:string;style:string;open:boolean}>})=>Array.isArray(v.items),[]);
 const ctl=useOriginalReadback("digital-production/warehouse/receipts","digital-production/warehouse/receipts",check);
 return <Surface><h1>仓库中心</h1><h2>待收料</h2><WorkStatus ctl={ctl}/>
  {ctl.view?.items.length===0&&<p>没有已指派的原采购收布记录。</p>}
  <ul>{ctl.view?.items.map(o=><li key={o.orderId}>{o.style} · {o.open?"待收料":"本采购已收齐"}{" "}
   <a href={warehouse+"&order="+o.orderId}>办理收料</a>{" "}
   {!o.open&&<a href={entry+"?bulk="+o.orderId}>打开本单验布</a>}</li>)}</ul>
 </Surface>;
}
function Receipt({orderId}:{orderId:string}){
 const base="digital-production/orders/"+orderId+"/production-readiness/";
 const validate=useCallback(exact(orderId),[orderId]);
 const ctl=useOriginalReadback(base+"warehouse-receipt-work",base+"warehouse-receipts",validate);
 const [selected,setSelected]=useState("");
 const row=ctl.view?.scopes.find(s=>scopeKey(s)===selected)??ctl.view?.scopes[0];
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const form=e.currentTarget, data=new FormData(form);
  if(!row)return;
  const {materialId,lineId,unit,supplierId,investment,materialFingerprint,version}=row;
  if(await ctl.submit({kind:"fabric_receipt",scopeRef:"whole",materialId,lineId,unit,supplierId,investment,materialFingerprint,expectedReceiptVersion:version,
   quantity:string(data,"quantity"),occurredAt:instant(data,"time"),note:string(data,"note")},
   view=>view.scopes.some(s=>scopeKey(s)===scopeKey(row)&&s.version===version+1)))form.reset();
 }
 return <Surface><a href={warehouse}>返回仓库中心</a><h1>仓库实际收料</h1><WorkStatus ctl={ctl}/>
  {ctl.view&&<p>{ctl.view.style} · 原单 {ctl.view.orderId}</p>}
  {ctl.view?.scopes.length===0&&<p>未取得本单有效实投采购范围。</p>}
  {row&&<><label>原投料范围 <select aria-label="原投料范围" value={scopeKey(row)} disabled={ctl.busy||ctl.pending} onChange={e=>setSelected(e.currentTarget.value)}>
   {ctl.view?.scopes.map(s=><option key={scopeKey(s)} value={scopeKey(s)}>{s.name} · {s.lineId?ctl.view?.lines.find(l=>l.lineId===s.lineId)?.poNumber:"同单共享采购"}</option>)}
  </select></label>
  <p>原投料 {row.quantity} {row.unit} · {row.supplier}</p>
  <p role="status">已实收：{row.received} {row.unit} · 采购待收：{Math.max(0,row.quantity-row.received)} {row.unit}</p>
  <ul>{row.batches.map(b=><li key={b.recordId}>第 {b.version} 批 · {b.quantity} {row.unit}</li>)}</ul>
  {ctl.view?.canRecord&&<form key={scopeKey(row)} onSubmit={e=>void submit(e)}><fieldset disabled={ctl.busy||ctl.pending}>
   <label>本次实收数量 <input name="quantity" required inputMode="decimal"/></label>
   <label>实际收布时间（北京时间） <input name="time" required type="datetime-local"/></label>
   <label>收料说明 <textarea name="note" required maxLength={1000}/></label>
   <Button type="submit">登记本次实收</Button></fieldset></form>}
  {ctl.view?.inspectionEligible&&<a href={entry+"?bulk="+orderId}>打开本单验布</a>}
  </>}
 </Surface>;
}
function Fabric({orderId}:{orderId:string}){
 const url="digital-production/orders/"+orderId;
 const path=url+"/bulk-preparation",validate=useCallback(exact(orderId),[orderId]);
 const ctl=useOriginalReadback(path,path+"/fabric-report",validate);
 const dispatch=useOriginalReadback(path,url+"/production-readiness/responsibility",validate,"PUT");
 const view=ctl.view,assigned=dispatch.view;
 const ready=Boolean(view?.inspectionEligible);
 return <Surface><h1>大货产前准备</h1><h2>整单验布</h2><WorkStatus ctl={ctl}/>
  {view&&<><p>{view.style} · 原单 {view.orderId}</p>
   {view.publishedInstruction!==undefined&&<section aria-label="原已发布大货制单">
    {view.publishedInstruction?<PublishedInstruction value={view.publishedInstruction}/>:<p>本单暂无正式发布制单。</p>}
   </section>}
   {assigned?.canAssign&&<><WorkStatus ctl={dispatch}/><form onSubmit={e=>{
    e.preventDefault();const f=new FormData(e.currentTarget);
    const worker=string(f,"warehouseWorker");
    void dispatch.submit({expectedVersion:assigned.responsibility.version,warehouseWorkerId:worker||null,reason:string(f,"reason")},
      next=>next.responsibility.warehouseWorkerId===(worker||null)&&next.responsibility.version>assigned.responsibility.version);
   }}><fieldset disabled={dispatch.busy||dispatch.pending}><legend>原产前人员安排</legend>
    <label>本单仓管 <select aria-label="本单仓管" name="warehouseWorker" key={assigned.responsibility.version} defaultValue={assigned.responsibility.warehouseWorkerId??""}>
     <option value="">未分派</option>{assigned.workers.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
    <label>安排说明 <textarea name="reason" required maxLength={1000}/></label>
    <Button type="submit">保存人员安排</Button>
   </fieldset></form><p role="status">{assigned.responsibility.warehouseWorkerId?"本单仓管已分派":"本单仓管未分派"}</p></>}
   {view.scopes.map(s=><section key={scopeKey(s)}><h3>{s.name} · {s.lineId?"原 PO 采购":"同单共享采购"}</h3>
    <p>原采购 {s.quantity} {s.unit} · 实收 {s.received} {s.unit}</p><ul>
    {s.batches.map(b=><li key={b.recordId}>第 {b.version} 批 · {b.quantity} {s.unit}</li>)}</ul></section>)}
   {!ready&&<p>原采购范围尚无满足验布标准的实收依据。</p>}
   {view.report&&<p role="status">{view.report.basisRevision===view.basisRevision?"已保存验布报告":"历史验布报告（实收依据已变化）"} · 第 {view.report.version} 版 · {view.report.result}</p>}
   {view.canRecord&&ready&&<form onSubmit={e=>{
    e.preventDefault();const form=e.currentTarget,f=new FormData(form),version=view.report?.version??0;
    const receiptBatches=view.scopes.flatMap(s=>s.batches.map(b=>({materialId:s.materialId,lineId:s.lineId,
     receipt:{recordId:b.recordId,version:b.version}})));
    void ctl.submit({expectedReportId:view.report?.reportId??null,expectedWarehouseBasisRevision:view.basisRevision,
     receiptBatches,inspectedAt:instant(f,"time"),result:string(f,"result"),note:string(f,"note")},
    next=>Number(next.report?.version)>version).then(saved=>{if(saved)form.reset();});
   }}><fieldset disabled={ctl.busy||ctl.pending}>
    <label>验布完成（北京时间） <input name="time" required type="datetime-local"/></label>
    <label>检验结论 <select aria-label="检验结论" name="result" required><option value="">请选择</option><option>合格</option><option>不合格</option></select></label>
    <label>检验情况 <textarea name="note" required maxLength={1000}/></label>
    <Button type="submit">保存验布报告</Button>
   </fieldset></form>}
   {view.canRecord&&<a href={warehouse}>返回仓库中心</a>}
  </>}
 </Surface>;
}

function PublishedInstruction({value}:{value:Published}){
 const {version,sourceRound,sourceVersion,order,document,basis}=value;
 return <><h2>已发布大货制单 · 第 {version} 版</h2>
  <p>{document.styleName} · 原第 {sourceRound} 轮 · 开发资料第 {sourceVersion} 版</p>
  <p>验布报告第 {basis.fabric.reportVersion} 版 · {basis.fabric.receiptBatches.length} 笔实收</p>
  <ul>{order.lines.map(line=><li key={line.lineId}>{line.poNumber??line.temporaryStyleNo??"未编号"} · {line.quantity} 件</li>)}</ul>
  <table><thead><tr><th>尺寸部位（{document.unit}）</th>{document.sizes.map(size=><th key={size}>{size}</th>)}</tr></thead>
   <tbody>{document.measurements.map(row=><tr key={row.id}><th scope="row">{row.name}</th>
    {row.values.map((value,i)=><td key={document.sizes[i]}>{value}</td>)}</tr>)}</tbody></table>
  {document.remarks&&<p>正式制单备注 · {document.remarks}</p>}</>;
}

export function C2WarehouseFabricPage({receiptMode,orderId}:{receiptMode:boolean;orderId:string|null}){
 if(receiptMode)return orderId&&/^[0-9a-f-]{36}$/i.test(orderId)?<Receipt key={orderId} orderId={orderId}/>:<WarehouseList/>;
 return orderId?<Fabric key={orderId} orderId={orderId}/>:null;
}
