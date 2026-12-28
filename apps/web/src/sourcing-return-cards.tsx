import {CONTRACT_RETURN_MAX_BYTES, CONTRACT_RETURN_MAX_FILES, contractReturnAtLimit} from "./sourcing-contract-return-upload.js";
import {sourcingReturnCycleLabel} from "./sourcing-contract-return-presentation.js";
import {useRef} from "react";
import type {SourcingContractReturnResponse as Returns} from "@dx-rework/contracts";
import {createWebUrls} from "../url-contract.js";

import "./sourcing-return-cards.css";

export type ReturnContract=NonNullable<Returns["activeContracts"]>[number];
const amountFormat=new Intl.NumberFormat("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:2});
export const signedAmount=(value:string)=>"¥"+amountFormat.format(Number(value));
const urls=createWebUrls(import.meta.env.BASE_URL);
const file=(id:string,mode="preview")=>urls.apiUrl("tools/attachments/"+id+"/download?mode="+mode);
const local=(v:string)=>new Date(v).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false});
const records=(v:Returns,id:string)=>(v.versions??v.history).filter(r=>r.signedContractDocumentId===id).sort((a,b)=>a.revision-b.revision);
const tax=(c:ReturnContract)=>c.taxIncluded?"含税":"不含税";
const icons={
 factory:"M3 21V8l6 4V8l6 4V3h5l1 18H3M7 16v1m4-1v1m4-1v1",
 doc:"M14 2H5v20h14V7l-5-5v6h5M8 12h8m-8 4h6",
 clock:"M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
 check:"m4 12 5 5L20 6", upload:"M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5",
 cloud:"M7 18a5 5 0 1 1 0-10 6 6 0 0 1 11 1 4.5 4.5 0 0 1 0 9M12 22V11m-4 4 4-4 4 4",
 info:"M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.1",
};
function Icon({name,size=18}:{name:keyof typeof icons;size?:number}){
 return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" aria-hidden><path d={icons[name]}/></svg>;
}
const status=(doc:ReturnContract)=><span className={"sc-status"+(doc.uploadedFileCount?" signed":"")}>{doc.uploadedFileCount?"已回签":"待回签"}</span>;

export function ReturnCard({doc,version,disabled,choose,close,embedded,canChoose,orderLabel}:{orderLabel:string;doc:ReturnContract;version:Returns;
 disabled:boolean;canChoose:boolean;choose:(files:FileList|null)=>void;close:()=>void;embedded:boolean}){
 const ref=useRef<HTMLInputElement>(null);
 const signed=records(version,doc.documentId),first=signed[0],latest=version.currentContractDocumentId===doc.documentId;
 const v="V"+doc.contractVersion;
 return <div className="sc-signed">
  <div className="sc-between"><div><h2>合同回传</h2><div className="sc-sub">{orderLabel||doc.lines[0]?.styleNo}</div></div><button type="button" className="sc-link" onClick={close} disabled={disabled} aria-label={embedded?"订单详情":"返回跟单列表"}>{embedded?"订单详情":"返回跟单列表"} ›</button></div>
  <article>
   <div className="sc-between"><div className="sc-flex"><i className={latest?"sc-current":undefined}><Icon name="factory" size={22}/></i><strong>{doc.supplierName}</strong></div>{status(doc)}</div>
   <div className="sc-flex sc-code"><b>{doc.contractNumber}</b><span>{v}</span></div>
   <div className="sc-between sc-rule"><div><b>{doc.lines.map(x=>[x.styleNo,x.color,x.quantity+" 件"].filter(Boolean).join(" ")).join("、")}</b><div className="sc-sub">{doc.processes.join("、")}</div></div>
    <div className="sc-right"><strong>{signedAmount(doc.totalAmount)}</strong><div className="sc-sub">{tax(doc)}</div></div></div>
   <div className="sc-between sc-rule sc-end"><span className={"sc-flex "+(first?"sc-ok":"sc-due")}><Icon name={first?"check":"clock"} size={16}/>{first?"首次回传 "+local(first.submittedAt):latest&&!version.contractReturnedAt&&version.contractReturnDueAt?"回签截止 "+local(version.contractReturnDueAt):"待回签"}</span>
   <a className="sc-link" href={file(doc.pdfAttachmentId)} target="_blank" rel="noreferrer"><Icon name="doc" size={16}/>查看合同</a></div>
  </article>
  <article className="sc-stack">
   <div className="sc-between"><strong>{first?"本版回签件":"上传回签件"}</strong><span className="sc-sub">{doc.uploadedFileCount} / {CONTRACT_RETURN_MAX_FILES} 份</span></div>
   {signed.flatMap(row=>row.attachments.map(a=><a key={a.attachmentId} className="sc-file" href={file(a.attachmentId)} target="_blank" rel="noreferrer"><Icon name="doc" size={22}/><span><b>{a.filename}</b><span className="sc-sub">{local(row.submittedAt)} {(a.sizeBytes/1048576).toFixed(2)} MB</span></span>›</a>))}
   {doc.canUpload?<><input ref={ref} type="file" hidden multiple accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" disabled={!canChoose} onChange={e=>{choose(e.target.files);e.target.value="";}}/>
    <button type="button" className="sc-drop" aria-label={first?"补传本版回签":"上传本版回签"} disabled={!canChoose} onClick={()=>ref.current?.click()} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(canChoose)choose(e.dataTransfer.files);}}>
     {!first&&<Icon name="cloud" size={36}/>}<span className={"sc-button"+(first?"":" sc-primary")}><Icon name="upload"/>{first?"补传回签件":"选择回签文件"}</span>
     <span className="sc-sub">PDF、JPG、PNG · 每版最多 {CONTRACT_RETURN_MAX_FILES} 份，合计 {CONTRACT_RETURN_MAX_BYTES/1048576} MB</span>
    </button></>:contractReturnAtLimit(doc.uploadedFileCount,doc.uploadedTotalBytes)?<span className="sc-ok">本版已达上传上限，已保存文件可查看。</span>:null}
   <div className="sc-flex sc-sub"><Icon name="info" size={16}/>仅归入{doc.supplierName} {v}，其他合同不变。</div>
  </article>
  {latest&&<div className="sc-flex sc-return-time sc-sub"><span>{sourcingReturnCycleLabel(version)}</span>{(first||version.contractReturnedAt)&&version.contractReturnDueAt&&<span>本轮回签截止 {local(version.contractReturnDueAt)}</span>}</div>}
  <div className="sc-flex sc-foot">{embedded&&<button className="sc-link" type="button" disabled={disabled} onClick={close}>返回订单</button>}<a className="sc-link sc-download" aria-label="下载本版合同" href={file(doc.pdfAttachmentId,"download")} target="_blank" rel="noreferrer">下载本版合同</a></div>
 </div>;
}

export {file,local,records,tax,Icon,status};
