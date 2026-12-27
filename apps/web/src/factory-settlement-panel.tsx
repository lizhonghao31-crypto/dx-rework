import {useEffect,useRef,useState} from "react";
import {FactorySettlementsSchema} from "@dx-rework/contracts";
import {historicalSourcingPrice} from "./sourcing-price-presentation.js";
import {fixedBusinessCurrency} from "./fixed-business-currency.js";
import {Button,Surface,ResponsiveFactsTable} from "@dx-rework/ui";
import {createWebUrls} from "../url-contract.js";
import {createClientRequestId} from "./client-request-id.js";
import {formatBusinessDecimal} from "@dx-rework/contracts/business-display";
const {apiUrl}=createWebUrls(import.meta.env.BASE_URL);
type Item=ReturnType<typeof FactorySettlementsSchema.parse>["items"][number];
export function FactorySettlementPanel({sourcingCaseId,currentDecisionId}:{sourcingCaseId:string;currentDecisionId:string}){
 const[items,setItems]=useState<Item[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[selected,setSelected]=useState(''),[fields,setFields]=useState<string[]>([]),[reason,setReason]=useState('');
 const pending=useRef<{payload:string;key:string}|null>(null),mutation=useRef(false);
 const load=async(signal?:AbortSignal)=>{const response=await fetch(apiUrl(`sourcing/cases/${sourcingCaseId}/factory-settlements`),{credentials:'include',cache:'no-store',...(signal?{signal}:{})});const body=await response.json();if(!response.ok)throw Error(body?.error?.message??'分厂对账读取失败');const rows=FactorySettlementsSchema.parse(body).items;
  if(rows.some(row=>row.currentFactory && row.approvedId!==currentDecisionId))throw Error("工厂已更新，请重新读取本单合同");
  setItems(rows.filter(row=>!row.currentFactory));};
 useEffect(()=>{const c=new AbortController();void load(c.signal).catch(e=>{if(!c.signal.aborted)setError(e.message);});return()=>c.abort();},[sourcingCaseId,currentDecisionId]);
 const submit=async(item:Item,result:'match'|'difference')=>{if(mutation.current)return;mutation.current=true;setBusy(true);setError('');setMessage('');const body={factoryDecisionId:item.decisionId,expectedContractDocumentId:item.documentId,expectedAllocation:item.allocation,result,...(result==='difference'?{differenceFields:fields,differenceReason:reason.trim()}:{})},payload=JSON.stringify(body);if(pending.current?.payload!==payload)pending.current={payload,key:createClientRequestId()};try{const response=await fetch(apiUrl(`sourcing/cases/${sourcingCaseId}/finance-reconciliations`),{method:'POST',credentials:'include',headers:{'content-type':'application/json','idempotency-key':pending.current.key},body:payload});const data=await response.json();if(!response.ok){
    if(response.status===409){pending.current=null;setSelected("");setItems([]);setFields([]);setReason("");await load();}
    throw Error(data?.error?.message??"分厂对账保存失败");
  }pending.current=null;setMessage('本厂核对已记录');setSelected('');setFields([]);setReason('');await load();}catch(e){setError(e instanceof Error?e.message:'保存失败');}finally{mutation.current=false;setBusy(false);}};
 if(!items.length&&!error)return null;
 return <Surface className="sourcing-finance-panel">
   <h2>旧厂生产份额核对</h2>
   <p>各厂按转厂时保留的款色数量和当时生效的单价核对。原合同和核对历史保留。</p>
   {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
   {items.map(item=><section key={item.decisionId}>
     <h3>{item.supplierName} · {item.contractNumber} · V{item.contractVersion}</h3>
     {item.partyAName&&<p>{item.taxIncluded?"含税":"不含税"} · 甲方 {item.partyAName}</p>}
     <SettlementLines lines={item.lines}/>
     <p>批准版本 V{item.approvalVersion} · {formatBusinessDecimal(item.quantity)} 件 · <strong>{fixedBusinessCurrency(item.totalAmount)}</strong>
       {item.result&&<span> · 最近核对{item.result==="match"?"一致":"有差异"}</span>}</p>
     <div className="sourcing-finance-actions">
       <Button disabled={busy||!item.pdfAttachmentId} onClick={()=>void submit(item,"match")}>确认本厂一致</Button>
       <Button disabled={busy||!item.pdfAttachmentId} variant="secondary" onClick={()=>{
         setSelected(item.decisionId);setFields([]);setReason("");setMessage("");
       }}>记录本厂差异</Button>
     </div>
     {selected===item.decisionId&&<form onSubmit={e=>{e.preventDefault();void submit(item,"difference");}}>
       {[["supplier","加工厂"],["unit_price","单价"],["quantity","数量"],["total_amount","金额"]].map(([value,label])=>
         <label key={value}><input type="checkbox" disabled={busy} checked={fields.includes(value!)}
           onChange={e=>setFields(v=>e.target.checked?[...v,value!]:v.filter(x=>x!==value))}/>{label}</label>)}
       <label>差异说明 *<input disabled={busy} required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
       <Button type="submit" disabled={busy||!fields.length||!reason.trim()}>保存本厂差异</Button>
     </form>}
   </section>)}
 </Surface>;
}
export function SettlementLines({lines}:{lines:Item["lines"]}){
  return (
     <ResponsiveFactsTable caption="本次核账明细" mobileLayout="compact"
       rows={lines} rowKey={line=>line.position} columns={[
         {key:"style",label:"款号",mobileHeading:true,render:line=>line.styleNo},
         {key:"color",label:"颜色",mobileHeading:true,render:line=>line.color??"—"},
         {key:"quantity",label:"核对数量",render:line=>formatBusinessDecimal(line.quantity)+" 件"},
         {key:"price",label:"批准价",render:line=>historicalSourcingPrice(line.unitPrice)},
         {key:"amount",label:"行金额",render:line=>fixedBusinessCurrency(line.totalAmount)},
       ]}/>
  );
}
