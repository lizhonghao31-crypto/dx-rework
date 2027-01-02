import {designerAstryxCss} from './designer-astryx.js';
import {Button} from '@astryxdesign/core/Button';
import type {StockUse} from '@dx-rework/contracts/production-readiness';
import {StockPicker} from './accessory-stock.js';
import {purchaseQuantity} from '@dx-rework/contracts/auxiliary-catalog';
import {useRef,useState} from 'react';
import type {AdvanceApplication,PurchasePlan,ProductionReadinessState} from '@dx-rework/contracts/production-readiness';
import {quotationAmount,quotationExact} from '@dx-rework/contracts/digital-quotation';
import {budgetDisplayAmount as money} from '@dx-rework/contracts/digital-budget';
import type {investmentRows,PurchaseInputs} from './investment-grid.js';
import './purchase-plan.css';

type Rows=ReturnType<typeof investmentRows>;
const unit=quotationExact('1'),cent=quotationExact('0.01');
function cents(q:string,p:string){
 if(!/^\d{1,8}(\.\d{1,6})?$/.test(q)||!p)return 0n;
 return (quotationExact(q)*quotationExact(p)+unit*cent/2n)/(unit*cent)*cent;
}
function AdvanceForm({plan,apply,dirty}:{plan:PurchasePlan;apply:(a:AdvanceApplication)=>void;dirty:()=>void}){
 const last=plan.requests[0],back=last?.status==='returned'?last:null;
 const [open,setOpen]=useState(!!back),[reason,setReason]=useState(back?.reason??'');
 const [values,set]=useState<Record<string,string>>(()=>Object.fromEntries((back?.rows??[])
  .filter(x=>plan.rows.some(y=>y.identity===x.identity)).map(x=>[x.materialId,x.quantity])));
 const selected=plan.rows.filter(r=>!r.issue&&values[r.materialId]!==undefined);
 const total=selected.reduce((a,r)=>a+cents(values[r.materialId]!,r.price),0n);
 return <>
  {last&&<div role="status">预投料联系单 v{last.revision} · ¥{money(last.total)} · {last.status==='pending'?'待财务审核':back?'财务退回 · '+back.returnReason:'财务已通过'}</div>}
  {last?.status!=='pending'&&(open?<section className="pp-apply" aria-label="申请预投料" onChange={dirty}>
   {plan.rows.map(r=>{
    const id=r.materialId,q=values[id];
    return <div key={id}><label><input type="checkbox" disabled={!!r.issue} checked={q!==undefined} onChange={e=>{
     const next={...values};if(e.target.checked)next[id]='';else delete next[id];set(next);
    }}/>{r.name} · {r.supplier} · {r.issue??('¥'+money(r.price)+'/'+r.unit)}</label>
    {q!==undefined&&!r.issue&&<><label>申请数量 · {r.name}<input type="number" min="0" step="any" inputMode="decimal" value={q} onChange={e=>set({...values,[id]:e.target.value})}/></label>
     <strong>{r.unit} · ¥{money(quotationAmount(cents(q,r.price)))}</strong></>}</div>;
   })}
   <label>提前投料原因<textarea maxLength={500} placeholder="说明为什么需要先买" value={reason} onChange={e=>setReason(e.target.value)}/></label>
   <footer><strong>未税合计 ¥{money(quotationAmount(total))}</strong>
    <Button type="button" variant="secondary" label="收起" onClick={()=>setOpen(false)}/>
    <Button type="button" variant="primary" label="提交财务" isDisabled={!selected.length||!reason.trim()||selected.some(r=>!cents(values[r.materialId]!,r.price))}
     onClick={()=>apply({basis:plan.basis,reason,rows:selected.map(({materialId})=>({materialId,quantity:values[materialId]!}))})}/></footer>
  </section>:<Button type="button" variant="primary" label="申请预投料" onClick={()=>setOpen(true)}/>)}
 </>;
}

export function purchaseDraft(value:PurchaseInputs[string],remaining:string){
 return {...value,quantity:purchaseQuantity(remaining)};
}

export function PurchaseSheet({plan,rows,lines,apply,change,dirty,stock}:{stock:(v:StockUse)=>void;plan:PurchasePlan;rows:Rows;lines:ProductionReadinessState['lines'];
 apply:(a:AdvanceApplication)=>void;change:(p:PurchaseInputs)=>void;dirty:()=>void}){
 const advance=plan.mode==='advance';
 const [group,set]=useState(false);
 const ordered=group?[...plan.rows].sort((a,b)=>a.supplier.localeCompare(b.supplier,'zh-CN')):plan.rows;
 const items=ordered.flatMap(r=>{
  const row=rows.find(x=>x.id===r.materialId);
  if(!row)return [];
  const {value}=row;
  const remaining=!advance&&value.lineId?r.lines.find(x=>x.lineId===value.lineId)?.remaining??'0':r.remaining;
  const choices=advance?lines.filter(l=>r.advanceLineIds?.includes(l.lineId)):lines.filter(l=>r.lines.some(t=>t.lineId===l.lineId));
  return [{r,row,value,remaining,choices}];
 });
 const fill=items.filter(x=>!x.r.issue&&x.value.lineId!=='choose'&&!x.value.quantity&&Number(x.remaining)>0);
 const selected=lines.filter(l=>ordered.some(x=>x.lines.some(y=>y.lineId===l.lineId)));
 const pick=useRef<HTMLDivElement>(null),hasStock=!advance&&ordered.some(row=>row.stock);
 const remainingItems=items.filter(x=>Number(x.r.remaining)>0).length;
 const focusStock=()=>{
   const section=pick.current;
   section?.scrollIntoView({block:'center'});
   (section?.querySelector<HTMLInputElement>('input:not(:disabled)')??section)?.focus({preventScroll:true});
 };
 return <section className="pp dx-designer-astryx" aria-label="采购清单">
  <style>{designerAstryxCss}</style>
  <div className="pp-overview">
   <header className="pp-heading"><strong>{advance?'预投料':plan.review?'采购清单 · 核价 v'+plan.review+' · 核价通过':'采购清单'}</strong></header>
   {plan.warning&&<p role="alert">{plan.warning}</p>}
   {advance&&<AdvanceForm plan={plan} apply={apply} dirty={dirty}/>}
   {plan.mode!=='blocked'&&<div className="pp-summary">{selected.map(l=><div key={l.lineId}>{l.color} · {l.poNumber}<b>{l.orderQuantity} 件</b></div>)}
    <div>{advance?'获批金额':'材料核价金额'}<b>¥{money(plan.total)}</b></div>
    <div>全部补购预计金额<b>¥{money(plan.remainingCost)}</b></div>
   </div>}
  </div>
  {plan.priorStock?.map(item=><p key={item.materialId}>原批 · {item.name} · 已留 {item.held} {item.unit} · 净领 {item.issued} {item.unit} · 净领成本 ¥{money(item.cost)}</p>)}
  {plan.mode!=='blocked'&&<>
  <header className="pp-actions">
   <strong>共 {items.length} 项</strong>
   <span>还缺 {remainingItems} 项</span>
   <Button type="button" variant="ghost" label={group?'按原顺序':'按供应商排列'} aria-pressed={group} onClick={()=>set(!group)}>
    <span className="pp-sort-full">{group?'按原顺序':'按供应商排列'}</span><span className="pp-sort-compact">{group?'复原':'排序'}</span>
   </Button>
   {hasStock&&<Button type="button" variant="ghost" label="用库存" onClick={focusStock}/>}
   <Button type="button" variant="secondary" label="一键填入余量" isDisabled={!fill.length} onClick={()=>change(Object.fromEntries(fill.map(x=>[x.row.id,purchaseDraft(x.value,x.remaining)])))}/></header>
  <div className="pp-flow"><table><thead><tr><th>物料 / 供应商</th>
   {selected.map(l=><th key={l.lineId}>{l.color} {l.orderQuantity}件</th>)}
   <th>{advance?'已批准':'总需求'}</th>
   {!advance&&<><th className="pp-stock">可用库存</th><th className="pp-stock">本单已留</th></>}
   <th>已采购</th><th>{advance?'还可预投':'本单还缺'}</th><th>本次采购量</th></tr></thead>
   <tbody>{items.map(({r,row,value,remaining,choices})=>{
    const update=(v:Partial<typeof value>)=>change({[row.id]:{...value,...v}});
    const suggest=r.stock&&r.stock.unit!==r.unit&&['包','卷'].includes(r.unit)&&!Number.isInteger(Number(remaining));
    return <tr key={row.id}><th scope="row"><strong>{r.name}</strong><small>{[r.color,r.specification,r.supplier].filter(Boolean).join(' · ')}</small>
     <small>{r.issue??('¥'+money(r.price)+'/'+r.unit)}</small></th>
     {selected.map(l=>{const line=r.lines.find(x=>x.lineId===l.lineId);
      return <td key={l.lineId} className="pp-scope" data-label={l.color}>{line?line.quantity+r.unit:'—'}</td>;})}
     <td className="pp-scope" data-label={advance?'已批准':'总需求'}>{r.requested}{r.unit}</td>
     {!advance&&<>
      <td className="pp-stock" data-label="可用库存">{r.stock?r.stock.free+' '+r.stock.unit:'—'}</td>
      <td className="pp-stock" data-label="本单已留">{r.stock?r.stock.held+' '+r.stock.unit:'—'}</td>
     </>}
     <td data-label="已采购">{r.invested}{r.unit}</td>
     <td data-label={advance?'还可预投':'本单还缺'}><b>{r.remaining}{r.unit}</b>
      {suggest&&<small>按整{r.unit}采购建议 {Math.ceil(Number(remaining))} {r.unit}</small>}</td>
     <td className="pp-amount">
      {advance&&choices.length===1&&<small>{choices[0]!.color} · {choices[0]!.poNumber}</small>}
      {choices.length>1&&(r.purchaseScope==='shared'?<span>本单各 PO 共用</span>:<select aria-label={r.name+' · 采购范围'} value={value.lineId} onChange={e=>update({lineId:e.target.value,quantity:''})}>
      {value.lineId==='choose'&&<option value="choose">请选择 PO</option>}
      {!advance&&r.purchaseScope!=='po'&&r.lines.length===lines.length&&<option value="">本单各 PO 共用</option>}
      {choices.map(l=><option key={l.lineId} value={l.lineId}>{l.color} · {l.poNumber}</option>)}</select>)}
      <input aria-label={r.name+' · 本次采购量'} type="number" step="any" min="0" inputMode="decimal" placeholder={r.unit}
       disabled={!!r.issue||advance&&!Number(remaining)} value={value.quantity} onChange={e=>update({quantity:e.target.value})}/>
      {Number(value.quantity)>Number(remaining)&&<small role="alert">{advance?'超出已批数量':'超过余量，请核对'}</small>}
     </td></tr>;
   })}</tbody>
  </table></div>
  {hasStock&&<div ref={pick} tabIndex={-1} className="pp-picker"><StockPicker key={plan.basis} plan={plan} lines={lines} onReserve={stock} dirty={dirty}/></div>}</>}
 </section>;
}
