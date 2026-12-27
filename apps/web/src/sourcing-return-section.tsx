import {useEffect,useRef,useState} from "react";
import type {SourcingContractReturnResponse as Returns} from "@dx-rework/contracts";
import {MerchandiserContractReturn} from "./merchandiser-contract-return.js";
import {signedAmount,file,local,records,tax,Icon,status} from "./sourcing-return-cards.js";

export function FactoryReturns({version,caseId,orderLabel,reload,blocked}:{orderLabel:string;version:Returns;caseId:string;reload:()=>void;blocked:boolean}){
 const [open,setOpen]=useState<string|null>(null),modal=useRef<HTMLDialogElement>(null);
 useEffect(()=>{if(open)modal.current?.showModal();},[open]);
 const rows=version.activeContracts??[];
 return <div className="sc-list">
  <div className="sc-between"><strong>加工合同</strong><span className="sc-sub">{rows.length} 份</span></div>
  {rows.map(doc=>{
   const signed=records(version,doc.documentId)[0]?.attachments[0];
   return <div key={doc.documentId} className="sc-row" data-version={doc.contractVersion}>
    <div><b>{doc.supplierName}</b> {status(doc)}<div className="sc-sub">{doc.contractNumber} V{doc.contractVersion}</div></div>
    <div><b>{doc.quantity} 件 {signedAmount(doc.totalAmount)}</b><div className="sc-sub">{tax(doc)} · {doc.processes.join("、")}</div></div>
    <div className="sc-flex"><a className="sc-link" href={file(doc.pdfAttachmentId)} target="_blank" rel="noreferrer">查看合同</a>
     {doc.canUpload||signed?<button type="button" className={"sc-button"+(signed?"":" sc-primary")} disabled={blocked}
       aria-label={signed?"查看 V"+doc.contractVersion+" 回签":"回传 V"+doc.contractVersion+" 合同"} onClick={()=>setOpen(doc.documentId)}><Icon name={signed?"doc":"upload"}/>{signed?"查看回签":"回传合同"}</button>:null}
    </div>
   </div>;
  })}
  {!!version.versions?.length&&<details><summary>原合同及回签记录</summary>{version.versions.map(row=><div className="sc-history" key={row.revision}>
    <b>{row.signedContractNumber} {row.signedContractVersion?"V"+row.signedContractVersion:"原版本未记录"}</b> · {local(row.submittedAt)} · {row.uploadedByName}
    {row.attachments.map(a=><a key={a.attachmentId} title={a.filename} className="sc-link" href={file(a.attachmentId)} target="_blank" rel="noreferrer">{a.filename}</a>)}
  </div>)}</details>}
  {open&&version.currentContractDocumentId&&<dialog ref={modal} aria-label="合同回传" className="sc-modal" onCancel={e=>e.preventDefault()}>
   <MerchandiserContractReturn caseId={caseId} orderLabel={orderLabel} requestedDocumentId={open} embedded expectedLatest={version.currentContractDocumentId} onClose={()=>{setOpen(null);reload();}} onSaved={()=>{}}/>
  </dialog>}
 </div>;
}
