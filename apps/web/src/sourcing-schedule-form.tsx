import {useState} from "react";
import type {SourcingCaseSummary,SourcingContractDocument,SourcingContractScheduleState} from "@dx-rework/contracts";
import {Button} from "@dx-rework/ui";

type Props={
  item:SourcingCaseSummary;
  contract:SourcingContractDocument;
  state:SourcingContractScheduleState;
  blocked:boolean;
  submit:(path:string,body:unknown,success:string)=>Promise<void>;
  refresh:()=>void;
};

export function SourcingScheduleForm({item,contract,state,blocked,submit,refresh}:Props){
  const [editing,setEditing]=useState(false);
  const [send,setSend]=useState(item.estimatedCutPieceSendDate??"");
  const [delivery,setDelivery]=useState(item.deliveryDate??"");
  const [dates,setDates]=useState<Record<string,string>>({});
  const [reason,setReason]=useState("");
  const path="sourcing/cases/"+item.sourcingCaseId+"/contract/schedule-dates";
  const pending=state.item;
  if(pending?.status==="generating"||pending?.status==="failed")return <aside className="sourcing-reschedule">
    <p role="status">{pending.status==="failed"?"新版合同生成失败":"新版合同生成中"}，原合同和交期仍有效。</p>
    <div className="sourcing-contract-bar__actions">
      {pending.canRetry&&<Button disabled={blocked} onClick={()=>void submit(path+"/"+pending.id+"/retry",{},"已重新检查改期结果")}>重试生成</Button>}
      {pending.canCancel&&<Button disabled={blocked} variant="secondary" onClick={()=>void submit(path+"/"+pending.id+"/cancel",{},"本次改期已撤销")}>撤销改期</Button>}
      <Button variant="secondary" disabled={blocked} onClick={refresh}>刷新状态</Button>
    </div>
  </aside>;
  if(!state.canRequest||!contract.snapshotFingerprint)return null;
  if(!editing)return <Button variant="secondary" disabled={blocked} onClick={()=>setEditing(true)}>修改交期</Button>;
  const changed=state.poDates?.filter(row=>dates[row.lineId]!==undefined&&dates[row.lineId]!==row.date)
    .map(row=>({lineId:row.lineId,expectedVersion:row.expectedVersion,date:dates[row.lineId]}));
  const sendChanged=send!==item.estimatedCutPieceSendDate;
  const deliveryChanged=!state.poDates&&delivery!==item.deliveryDate;
  const empty=!sendChanged&&!deliveryChanged&&!changed?.length;
  return <form className="sourcing-reschedule" onSubmit={e=>{
    e.preventDefault();
    if(empty||blocked||!reason.trim())return;
    void submit(path,{
      expectedContractDocumentId:contract.sourcingContractDocumentId,expectedFingerprint:contract.snapshotFingerprint,
      ...(sendChanged?{estimatedCutPieceSendDate:send}:{}),...(deliveryChanged?{deliveryDate:delivery}:{}),
      ...(changed?.length?{poDates:changed}:{}),reason:reason.trim(),
    },"已读取最新合同和改期状态");
  }}>
    <h3>修改交期</h3>
    <p>新合同 PDF 生成成功后生效。价格、工厂和客户交期不变。</p>
    <div className="sourcing-reschedule__fields">
      <label>预计裁片发出日期<input type="date" required disabled={blocked} value={send} onChange={e=>setSend(e.target.value)}/></label>
      {state.poDates ? state.poDates.map(row=>{
        const line=item.lineItems.find(l=>l.position===row.position);
        return <label key={row.lineId}>{line?.styleNo} {line?.color} · 工厂交货日
          <input required type="date" disabled={blocked} min={send} value={dates[row.lineId]??row.date}
            onChange={e=>setDates({...dates,[row.lineId]:e.target.value})}/>
        </label>;
      }):<label>要求交货日期<input type="date" disabled={blocked} required min={send} value={delivery} onChange={e=>setDelivery(e.target.value)}/></label>}
    </div>
    <label>改期原因<input required disabled={blocked} value={reason} maxLength={500} onChange={e=>setReason(e.target.value)}/></label>
    <div className="sourcing-contract-bar__actions">
      <Button type="submit" disabled={blocked||empty||!reason.trim()}>保存并生成新合同</Button>
      <Button type="button" variant="secondary" disabled={blocked} onClick={()=>{
        setSend(item.estimatedCutPieceSendDate??"");setDelivery(item.deliveryDate??"");setDates({});setReason("");setEditing(false);
      }}>取消</Button>
    </div>
  </form>;
}
