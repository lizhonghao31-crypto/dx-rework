import {createPortal} from 'react-dom';
import {quotationAmountDisplay} from './quotation-amount-display.js';
import {useId,useState,type ReactNode} from 'react';
import {
 calculateQuotationPricing,quotationAmount,quotationExact,quotationPriceValid,QuotationPricingInputSchema,
 type QuotationPricingInput,type QuotationSheet,
} from '@dx-rework/contracts/digital-quotation';
import './quotation-price-form.css';

type Basis='includes_tax'|'excludes_tax';
type Anchor='multiplier'|'net'|'gross';
export type CustomerRecord={confirmedAt:string;evidenceNote:string};
export type DirectPricing={
 actionBar?:HTMLDivElement|null;
 onDirty:(dirty:boolean)=>void;
 draftCosts?:{cost:string|null;valid:boolean;save:(input?:QuotationPricingInput,record?:CustomerRecord)=>void}|undefined;
 onConfirm:(input:QuotationPricingInput,price:string,record:CustomerRecord)=>void;
 canConfirm:boolean;
};
function localTime(iso?:string){
 if(!iso)return '';
 const date=new Date(iso);
 return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,19);
}
export function quotedMoney(amount:string|null|undefined){
 if(!amount)return '—';
 const [whole,part='']=amount.split('.');
 return whole+'.'+part.padEnd(2,'0');
}
function PriceFields({cost,net,children}:{cost:string|null|undefined;net:string|null|undefined;children:ReactNode}){
 const profit=cost&&net?quotationExact(net)-quotationExact(cost):null;
 const basis=cost?quotationExact(cost):0n;
 const ratio=profit===null||!basis?null:((profit<0n?-profit:profit)*1000n+basis/2n)/basis;
 return <div className="quotation-workbench-price-fields">
  <div>单件成本（不含税）<strong title={cost??'待补齐'}>{cost?'¥ '+quotedMoney(quotationAmountDisplay(cost)):'—'}</strong></div>
  {children}
  <div className="qp-profit" data-negative={profit!==null&&profit<0n}>单件利润
   <strong>{profit===null?'—':'¥ '+quotedMoney(quotationAmountDisplay(quotationAmount(profit)))}</strong>
   <small>成本利润率 {ratio===null?'—':`${profit!<0n?'-':''}${ratio/10n}.${ratio%10n}%`}</small>
  </div>
 </div>;
}
export function QuotationPriceForm({cost:savedCost,actionBar,draftCosts,initial,initialTax,record,disabled,canConfirm,onConfirm,onDirty,onSave,onCancel}:DirectPricing&{
 cost:string|null;initial?:QuotationPricingInput|undefined;initialTax?:QuotationPricingInput['tax'];record?:Partial<CustomerRecord>|undefined;disabled:boolean;
 onSave?:(input:QuotationPricingInput,record:CustomerRecord)=>void;onCancel?:()=>void;
}){
 const cost=draftCosts?draftCosts.cost:savedCost;
 const group=useId();
 const [anchor,setAnchor]=useState<Anchor>(initial?.field!=='customerUnitPrice'?'multiplier':initial.tax?.grossInput?'gross':'net');
 const [value,setValue]=useState(initial?.value??''),[rate,setRate]=useState(initial?.tax?.rate??initialTax?.rate??'');
 const [basis,setBasis]=useState<Basis>(initial?.tax?.basis??initialTax?.basis??'excludes_tax');
 const [focused,setFocused]=useState<Anchor|null>(null);
 const [date,setDate]=useState(localTime(record?.confirmedAt)),[note,setNote]=useState(record?.evidenceNote??'');
 const input:QuotationPricingInput={field:anchor==='multiplier'?'multiplier':'customerUnitPrice',value,
  tax:{rate,basis,...(anchor==='gross'?{grossInput:true as const}:{})}};
 const valid=QuotationPricingInputSchema.safeParse(input).success;
 const result=valid?calculateQuotationPricing(cost,input):null;
 const net=result?.customerUnitPrice,gross=result?.grossUnitPrice;
 const tax=gross&&net?quotationAmount(quotationExact(gross)-quotationExact(net)):null;
 const selected=basis==='includes_tax'?gross:net;
 const recordInput={confirmedAt:record?.confirmedAt&&date===localTime(record.confirmedAt)?record.confirmedAt:date&&Number.isFinite(Date.parse(date))?new Date(date).toISOString():'',evidenceNote:note.trim()};
 const message=value&&anchor!=='multiplier'&&!quotationPriceValid(value)?'报价单价最多两位小数，请直接修改。'
  :value&&!valid?'请核对数字，倍率和税率最多六位小数。'
  :result?.status==='price_out_of_range'?'单价超出金额范围。'
  :cost===null?'成本资料待补齐，暂不能确认报价。'
  :(basis==='includes_tax'||anchor==='gross')&&!rate?'请填写税率，含税价才能算出。'
  :result?.status==='zero_cost'?'成本为零，报价倍率无法计算。':'';
 const edit=(which:Anchor,text:string)=>{
  setAnchor(which);setValue(text);onDirty(true);
  if(which!=='multiplier')setBasis(which==='gross'?'includes_tax':'excludes_tax');
 };
 const field=(which:Anchor,label:string,computed:string|null|undefined)=>{
  const raw=which===anchor?value:computed??'';
  const shown=raw&&which==='multiplier'&&which!==anchor?quotationAmountDisplay(raw):raw&&which!=='multiplier'&&focused!==which&&quotationPriceValid(raw)?quotedMoney(raw):raw;
  return <input aria-label={label} inputMode="decimal" placeholder="—" value={shown}
   onFocus={event=>event.currentTarget.select()} onBlur={()=>setFocused(null)}
   onChange={e=>{setFocused(which);edit(which,e.target.value);}}/>;
 };
 const card=(mode:Basis,which:'gross'|'net',label:string,amount:string|null|undefined)=>
  <div className="qp-card" data-selected={basis===mode}>
   <div><span>{label}</span><label><input type="radio" name={group} aria-label={label+'对客'} checked={basis===mode}
    onChange={()=>{setBasis(mode);onDirty(true);}}/>对客</label></div>
   <div>¥{field(which,label+'（元/件）',amount)}<small>/ 件</small></div>
  </div>;
 const ready=!disabled&&(!draftCosts||draftCosts.valid)&&cost!==null&&!!net&&!!selected&&valid;
 const actions=(<div className="qp-actions">
   <span aria-live="polite">对客报价 <b>¥ {quotedMoney(selected)}</b> / 件 · {basis==='includes_tax'?'含税':'不含税'} · 整单统一</span>
   {onCancel&&<button type="button" onClick={onCancel}>取消修改</button>}
   {draftCosts?<button type="button" disabled={!draftCosts.valid||!!value&&!ready} onClick={()=>draftCosts.save(value?input:undefined,recordInput)}>保存草稿</button>
     :onSave&&<button type="button" disabled={!ready} onClick={()=>onSave(input,recordInput)}>保存草稿</button>}
   <button type="button" className="qp-main" disabled={!ready||!canConfirm||!recordInput.confirmedAt||!recordInput.evidenceNote}
    onClick={()=>selected&&onConfirm(input,selected,recordInput)}>客户确认报价</button>
  </div>);
 return <fieldset className="qp-form" disabled={disabled} aria-label="对客报价">
  <PriceFields cost={cost} net={net}>
   <label>报价倍率<span>{field('multiplier','报价倍率（%）',result?.multiplierPercent)}%</span></label>
   <label>税率<span><input aria-label="税率（%）" inputMode="decimal" value={rate} placeholder="填写" onChange={e=>{setRate(e.target.value);onDirty(true);}}/>%</span></label>
   {card('excludes_tax','net','不含税价',net)}
   {card('includes_tax','gross','含税价',gross)}
  </PriceFields>
  <div className="qp-hints"><span>倍率和两种单价，改一个就会自动重算</span><span>每件税额 ¥ {quotedMoney(tax)}</span></div>
  {message&&<p role="status">{message}</p>}
  <div className="qp-record">
   <label>客户确认时间<input type="datetime-local" step="1" aria-label="客户确认时间" value={date} onChange={e=>{setDate(e.target.value);onDirty(true);}}/></label>
   <label>确认依据<input aria-label="确认依据" placeholder="例如，客户邮件或原记录位置" maxLength={2000} value={note} onChange={e=>{setNote(e.target.value);onDirty(true);}}/></label>
  </div>
  {actionBar?createPortal(<fieldset disabled={disabled}>{actions}</fieldset>,actionBar):actions}
 </fieldset>;
}

export function ConfirmationAmount({record}:{record:NonNullable<QuotationSheet['confirmation']>}){
 return <>客户确认{record.amountScope==='per_piece'?'单件金额':'整单总额'}：<span title={`原客户确认金额 ${record.customerConfirmedTotal} 元`}>{quotationAmountDisplay(record.customerConfirmedTotal)}</span> 元 · {record.taxBasis==='excludes_tax'?'不含税':'含税'}{record.quantity?' · '+record.quantity+' 件':''}</>;
}

export function ConfirmedPrice({sheet,disabled,onSave,direct,multiplier,currentCost}:{
 currentCost?:string|null|undefined;
 sheet:QuotationSheet;disabled:boolean;onSave:(input:QuotationPricingInput,record:CustomerRecord)=>void;
 direct:DirectPricing|undefined;multiplier:string;
}){
 const [editing,setEditing]=useState(false);
 const carried=sheet.costPrice?.state==='confirmed'?sheet.costPrice.pricing:null;
 const price=carried??sheet.confirmedPricing,record=sheet.confirmation;
 if(!record)return null;
 const canRevise=direct&&price&&(sheet.canRevisePrice||carried&&sheet.canConfirm);
 const cost=currentCost===undefined?price?.cost:currentCost;
 // Preserve the exact selected price (including a directly entered gross price).
 // Derive only the multiplier and profit from the edited cost.
 const updated=price&&cost!==price.cost;
 if(editing&&canRevise)return <QuotationPriceForm {...direct} initial={updated&&price.input.field==='multiplier'
  ?{...price.input,field:'customerUnitPrice',value:price.customerUnitPrice}
  :price.input.tax?price.input:{field:'customerUnitPrice',value:price.customerUnitPrice}}
  cost={cost??null} record={record} disabled={disabled} onSave={onSave}
  onCancel={()=>{setEditing(false);direct.onDirty(false);}}/>;
 // Only the confirmed snapshot can supply the unselected price. Older records
 // may contain a single amount, or even just a whole-order total.
 const rate=price?.input.tax?.rate;
 const card=(basis:Basis,label:string,other:string|null|undefined)=>{
  const selected=record.taxBasis===basis;
  const amount=selected?record.customerConfirmedTotal:other;
  return <div className="qp-card" data-selected={selected}>
   <div><span>{label}</span>{selected&&<b>✓ 对客</b>}</div>
   <div title={selected?`原客户确认金额 ${record.customerConfirmedTotal} 元`:undefined}>{amount?'¥ '+quotedMoney(amount):'—'}<small>/ 件</small></div>
  </div>;
 };
 return <section className="qp-form" id="quote-confirmed-basis" aria-label="对客报价">
  {price&&record.amountScope==='per_piece'?<PriceFields cost={cost} net={price.customerUnitPrice}>
   <div>报价倍率<strong>{multiplier}</strong></div>
   <div>税率<strong>{rate?rate+'%':'—'}</strong></div>
   {card('excludes_tax','不含税价',price?.input.tax?price.customerUnitPrice:record.netUnitPrice)}
   {card('includes_tax','含税价',price?.grossUnitPrice)}
  </PriceFields>:<strong><ConfirmationAmount record={record}/></strong>}
  <div className="qp-receipt">
   <div><div>确认登记人：{sheet.confirmedBy||'未登记'} · 客户确认时间：{new Date(record.confirmedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</div>
    <div>确认依据：{record.evidenceNote}</div></div>
   {canRevise&&<button type="button" disabled={disabled} onClick={()=>setEditing(true)}>修改报价</button>}
  </div>
 </section>;
}
