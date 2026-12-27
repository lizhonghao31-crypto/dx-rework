import {calculateSourcingLinesTotalExact, type SourcingCaseSummary,type SourcingFactoryTerms} from "@dx-rework/contracts";
import {formatBusinessCurrency} from "@dx-rework/contracts/business-display";
import "./sourcing-po-changes.css";

type Line=SourcingFactoryTerms["lines"][number];
export function poName(item:SourcingCaseSummary,position:number){
 const row=item.lineItems.find(x=>x.position===position);
 return [row?.styleNo||row?.alternateStyleNo||"第 "+position+" 行",row?.color].filter(Boolean).join(" · ");
}
export const rateText=(n:string)=>n.includes(".")?n.replace(/0+$/,"").replace(/\.$/,""):n;
export function changedTotal(lines:Line[]){
 try{return calculateSourcingLinesTotalExact(lines);}catch{return "";}
}
export function increase(lines:Line[]){
 const total=changedTotal(lines);
 if(!total)return "请核对加工单价";
 const before=calculateSourcingLinesTotalExact(lines.map(x=>({...x,unitPrice:x.previousUnitPrice})));
 const cents=BigInt(total.replace(".",""))-BigInt(before.replace(".",""));
 const abs=cents<0n?-cents:cents;
 return cents===0n?"金额不变":(cents>0n?"增加 ":"减少 ")+(abs/100n)+"."+String(abs%100n).padStart(2,"0")+" 元";
}
export function FactoryChanges({item,terms}:{item:SourcingCaseSummary;terms:SourcingFactoryTerms}){
 const changed=terms.lines.filter(x=>rateText(x.previousUnitPrice)!==rateText(x.unitPrice));
 return <div className="po-terms">
   <strong>{increase(terms.lines)} · 合计 {formatBusinessCurrency(changedTotal(terms.lines))}</strong>
   {changed.sort((a,b)=>Number(Number(b.unitPrice)>Number(b.previousUnitPrice))-Number(Number(a.unitPrice)>Number(a.previousUnitPrice))).map(l=>
    <div className="po-rate" key={l.position}><span>{poName(item,l.position)} · {l.quantity} 件</span>
     <b data-rise={Number(l.unitPrice)>Number(l.previousUnitPrice)}>{rateText(l.previousUnitPrice)} → {rateText(l.unitPrice)} 元 · {increase([l])}</b></div>)}
   {terms.processes&&<p>承包工序&#x3000;{item.processes.join("、")||"无"} → {terms.processes.join("、")}</p>}
 </div>;
}
export function PoPrices({item,lines,onPrice,busy,prefix}:{item:SourcingCaseSummary;lines:Line[];onPrice:(position:number,price:string)=>void;busy:boolean;prefix:string}){
 return <div className="po-terms sourcing-form-wide">{lines.map(l=>
  <label key={l.position} className="po-rate">
    <span>{poName(item,l.position)} · {l.quantity} 件<small>原价 {rateText(l.previousUnitPrice)} 元</small></span>
    <input inputMode="decimal" aria-label={prefix+" "+poName(item,l.position)} disabled={busy} value={l.unitPrice}
     onChange={e=>onPrice(l.position,e.target.value.trim().replace(/,/g,""))}/>
  </label>)}<strong>新总额 {changedTotal(lines)||"—"} 元 · {increase(lines)}</strong>
 </div>;
}
