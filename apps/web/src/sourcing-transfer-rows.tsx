import {Fragment,useState} from "react";
import type {SourcingCaseSummary as Case,SourcingFactoryTerms as Terms} from "@dx-rework/contracts";
import {formatBusinessCurrency as money} from "@dx-rework/contracts/business-display";
import {changedTotal,increase,poName,rateText} from "./sourcing-po-changes.js";
type Rows=Terms["lines"];
const asYuan=(amount:bigint)=>"¥"+(amount/100n).toLocaleString("en-US")+"."+String(amount%100n).padStart(2,"0");
const color=(item:Case,p:number)=>item.lineItems.find(x=>x.position===p)?.color||poName(item,p);
function retained(item:Case,rows:Rows){
 return (item.decision?.linePrices??[]).map(l=>({...l,quantity:l.quantity-(rows.find(x=>x.position===l.position)?.quantity??0)}))
  .filter(l=>l.quantity>0).map(l=>color(item,l.position)+" "+l.quantity+" 件").join("、");
}
export function revisedTotal(item:Case,rows:Rows){
 const cents=(v:string)=>BigInt(v.replace(".",""));
 const next=changedTotal(rows);
 if(!next||!rows.length||!item.decision)return "—";
 const before=changedTotal(rows.map(l=>({...l,unitPrice:l.previousUnitPrice})));
 const current=item.factoryShares?.map(s=>s.totalAmount)??[item.decision.totalAmount];
 const sum=current.reduce((n,x)=>n+cents(x),0n)+cents(next)-cents(before);
 return asYuan(sum);
}
export function FactorySentence({item}:{item:Case}){
 const shares=item.factoryShares;
 if(!shares?.length)return null;
 const all=shares.reduce((n,x)=>n+BigInt(x.totalAmount.replace(".","")),0n);
 return <p className="sourcing-owner-decision__lead po-sentence"><strong>{item.erpOrderNo||item.styleNo}</strong> 共 <strong>{item.orderQuantity} 件</strong>，
  {shares.map((share,i)=><Fragment key={i}>{i>0?"，":""}<b>{share.supplierName}</b> 做
   {share.lines.map(l=>color(item,l.position)+" "+l.quantity+" 件 × "+rateText(l.unitPrice)+" 元").join("、")}</Fragment>)}，
  合计 <strong>{asYuan(all)}</strong>。</p>;
}
export function TransferRows({item,rows,chosen,onSelect,onPrice,busy}:{item:Case;rows:Rows;chosen:Rows;
 onSelect:(positions:number[])=>void;onPrice:(position:number,value:string)=>void;busy:boolean}){
 const ids=chosen.map(l=>l.position);
 const fixed=busy||!item.approvalSnapshot;
 const keep=retained(item,chosen);
 return <div className="po-select sourcing-form-wide">
  <div className="po-title"><strong>选择要转的 PO</strong><label><input type="checkbox" disabled={fixed}
   checked={chosen.length===rows.length} onChange={e=>onSelect(e.target.checked?rows.map(l=>l.position):[])}/>全选</label></div>
  <div className="po-grid po-header">{["PO / 颜色","原数量","已完工","本次转出","原单价","新单价（元）","金额变化"].map(t=><span key={t}>{t}</span>)}</div>
  {rows.map(l=>{
   const checked=ids.includes(l.position);
   const total=item.decision?.linePrices.find(x=>x.position===l.position)?.quantity??l.quantity;
   return <div key={l.position} className="po-grid" data-chosen={checked}>
    <label><input type="checkbox" checked={checked} disabled={fixed} aria-label={"转出 "+poName(item,l.position)}
     onChange={e=>onSelect(e.target.checked?[...ids,l.position]:ids.filter(p=>p!==l.position))}/>{poName(item,l.position)}</label>
    <span data-label="原数量">{total} 件</span><span data-label="已完工">{total-l.quantity} 件</span>
    <b data-label="本次转出">{checked?l.quantity+" 件":"—"}</b>
    <span data-label="原价">{money(l.previousUnitPrice)}</span>
    {checked?<label className="po-money"><input inputMode="decimal" aria-label={"新加工单价 "+poName(item,l.position)} disabled={busy}
     value={l.unitPrice} onChange={e=>onPrice(l.position,e.target.value.trim().replace(/,/g,""))}/></label>:<span>—</span>}
    <strong>{checked?increase([l]).replace("增加 ","+¥").replace("减少 ","−¥").replace(" 元",""):"原厂继续做"}</strong>
   </div>;
  })}
  {keep&&<p>原厂保留&#x3000;{keep}</p>}
 </div>;
}
export function ProcessChips({values,onChange,busy}:{values:string[];onChange:(v:string[])=>void;busy:boolean}){
 const [adding,add]=useState(false);
 const [text,set]=useState("");
 const save=()=>{const v=text.trim();if(v&&!values.includes(v))onChange([...values,v]);set("");add(false);};
 return <div className="po-chips"><span>新厂承包工序</span><div>
  {values.map((v,i)=><button type="button" key={i} aria-label={"移除"+v} disabled={busy} onClick={()=>onChange(values.filter((_,n)=>i!==n))}>{v}&#x3000;×</button>)}
  {adding?<input autoFocus maxLength={100} disabled={busy} aria-label="工序名称" placeholder="填工序后按回车" value={text} onChange={e=>set(e.target.value)}
    onBlur={save} onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing){e.preventDefault();save();}}}/>:<button type="button" disabled={busy||values.length>=20} onClick={()=>add(true)}>＋ 添加工序</button>}
 </div>{!values.length&&<small>请填写新厂承包工序</small>}</div>;
}
export function TransferPreview({item,terms}:{item:Case;terms:Terms}){
 const keep=retained(item,terms.lines);
 return <div className="po-terms po-approval">
  <div className="po-title"><span>本次加工费变化<strong>{increase(terms.lines)}</strong></span><span>转厂后总额<strong>{revisedTotal(item,terms.lines)}</strong></span></div>
  {terms.lines.map(l=><div key={l.position} className="po-rate"><b>{poName(item,l.position)}&#x3000;{l.quantity} 件</b>
   <span>{rateText(l.previousUnitPrice)} → {rateText(l.unitPrice)} 元 / 件</span><strong>{money(changedTotal([l]))}</strong></div>)}
  {keep&&<div>原厂保留&#x3000;{keep}</div>}<div>新厂工序&#x3000;{(terms.processes??item.processes).join("、")}</div>
  <div>新厂金额&#x3000;{money(changedTotal(terms.lines))}</div>
 </div>;
}
