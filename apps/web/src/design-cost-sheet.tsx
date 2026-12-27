import {useRef,type ReactNode} from 'react';
import {budgetDisplayAmount as money,calculateBudget,type BudgetRow} from '@dx-rework/contracts/digital-budget';
import {costItemKey,DesignCostsSchema,quotationAmount,quotationExact,quotationPriceValid,
 type DesignCosts,type QuotationSheet} from '@dx-rework/contracts/digital-quotation';
import {fixedRatio,materialRequirement} from '@dx-rework/contracts/auxiliary-catalog';
import {priceBasisLabel} from './quotation-cost-detail.js';
import './design-cost-sheet.css';

type Sheet=NonNullable<QuotationSheet['costSheet']>;
const groups=['面料','车缝辅料','尾部辅料'] as const;
const fee=(r:BudgetRow)=>r.section==='外发工序'&&(r.category==='本款费用'||r.category==='另加损耗');
const display=(s:string|undefined|null)=>s?money(s):'—';
const feePrice=(s:string)=>quotationPriceValid(s)?s:'';
const usageValid=(s:string)=>/^(0|[1-9]\d{0,8})(\.\d{1,6})?$/.test(s)&&quotationExact(s)>0n;

export function costDraft(sheet:QuotationSheet,source:Sheet):DesignCosts{
 return {...(source.impact?{impact:source.impact}:{}),expectedVersion:sheet.version,expectedDocumentVersion:source.expectedDocumentVersion,roundNumber:source.roundNumber,
  fees:source.fees,loss:source.loss,usages:[]};
}

export function costConflict(before:QuotationSheet,after:QuotationSheet,edit:DesignCosts){
 const a=before.costSheet!,b=after.costSheet!;
 if(edit.usages.length&&a.impact!==b.impact)return "投料、收发或审批记录";
 if(JSON.stringify(a.fees)!==JSON.stringify(b.fees))return '本款费用';
 if(a.loss!==b.loss)return '另加损耗';
 for(const {materialId} of edit.usages){
  const old=before.document?.rows.find(row=>row.rowId===materialId);
  const next=after.document?.rows.find(row=>row.rowId===materialId);
  if(!next||JSON.stringify(old)!==JSON.stringify(next))return old?.name||'辅料';
 }
 return '';
}

// The preview uses exactly the server's order arithmetic. Neither a rounded
// subtotal nor a client-supplied amount is sent to the confirmation endpoint.
export function projectDesignCosts(sheet:QuotationSheet,source:Sheet,draft:DesignCosts){
 const original=sheet.document!.rows.filter(r=>!fee(r));
 const names=new Set(original.map(r=>costItemKey(r.name)));
 const covered=(name:string)=>names.has(costItemKey(name));
 const rows=original.map(row=>{
  const value=draft.usages.find(item=>row.rowId===item.materialId);
  return value?{...row,consumption:usageValid(value.usage)?value.usage:''}:row;
 });
 const allowances:BudgetRow[]=draft.fees.flatMap(({name,unitPrice},i)=>covered(name)?[]:[{
  rowId:'fee-'+i,name,category:'本款费用',section:'外发工序',specification:'',unit:'件',supplier:'',unitPrice:feePrice(unitPrice),consumption:'1',
 }]);
 if(draft.loss!==null)allowances.push({rowId:'loss',name:'另加损耗',category:'另加损耗',section:'外发工序',
  specification:'',unit:'件',supplier:'',unitPrice:feePrice(draft.loss),consumption:'1'});
 const order=source.pieces?{quantity:source.pieces,total:'0'}:undefined;
 const all=[...rows,...allowances];
 const sum=(items:BudgetRow[])=>items.some(r=>!r.unitPrice||!r.consumption)?null:
  calculateBudget({rows:items,freight:'0',cm:'0',salePrice:''},order);
 const validation=DesignCostsSchema.safeParse(draft);
 const conflict=draft.fees.find(f=>rows.some(r=>r.section==='外发工序'&&costItemKey(f.name)===costItemKey(r.name)));
 const error=conflict?'岗位报价不能重复添加':validation.success?'':validation.error.issues[0]?.message??'请核对输入';
 const material=rows.filter(r=>r.section!=='外发工序');
 const total=error?null:sum(all);
 return {total,covered,material,roles:rows.filter(r=>r.section==='外发工序'),sum,error,
  raw:sum(all.filter(r=>r.section!=='外发工序'||r.category==='另加损耗')),
  other:sum(all.filter(r=>r.section==='外发工序'&&r.category!=='另加损耗'))};
}

export function DesignCostTable({sheet,source,draft,preview,dirty,disabled,edit,save,materials,correctUnit}:{
 sheet:QuotationSheet;source:Sheet;draft:DesignCosts;preview:ReturnType<typeof projectDesignCosts>;
 dirty:boolean;disabled:boolean;edit:(draft:DesignCosts|null)=>void;save:()=>void;materials?:(()=>void)|undefined;
 correctUnit:(row:QuotationSheet['rows'][number])=>ReactNode;
}){
 const details=useRef<HTMLTableSectionElement>(null);
 const canEdit=!!sheet.canEditCosts, {total,covered,material,roles,sum,raw,other,error}=preview;
 const returned=(id:string|undefined)=>id&&sheet.costReviews?.[0]?.rowId===id?'cr-returned':undefined;
 const update=(patch:Partial<DesignCosts>)=>{
  const next={...draft,...patch};
  edit(next.usages.length||next.loss!==source.loss||next.fees.length!==source.fees.length||
    next.fees.some((f,i)=>f.name!==source.fees[i]?.name||f.unitPrice!==source.fees[i]?.unitPrice)?next:null);
 };
 const setUsage=(row:BudgetRow,usage:string)=>{
  const rest=draft.usages.filter(m=>m.materialId!==row.rowId);
  update({usages:sheet.document!.rows.find(m=>m.rowId===row.rowId)?.consumption===usage?rest:[...rest,{materialId:row.rowId,usage}]});
 };
 const changeFee=(index:number,patch:Partial<DesignCosts['fees'][number]>)=>
  update({fees:draft.fees.map((f,i)=>i===index?{...f,...patch}:f)});
 const ratio=total&&quotationExact(total.cost)>0n?Number(quotationExact(raw!.cost)*10000n/quotationExact(total.cost))/100:0;
 return <fieldset className="dcs" id="quote-rows" aria-label="成本明细" disabled={disabled}>
  <div className="dcs-grid">
   <section>
    <header><h3>原料成本 · 元 / 件</h3><small>按适用 PO 件数分摊</small></header>
    <table><thead><tr><th>原料类型</th><th>明细</th><th>成本合计</th></tr></thead><tbody>
     {groups.map(group=>{
      const items=material.filter(r=>source.materials[r.rowId]?.group===group);
      return <tr key={group}><th>{group}</th><td>{items.length&&canEdit?<button type="button" className="dcs-jump" aria-label={'查看'+group+'明细'} onClick={()=>{
       const first=details.current?.rows.item(material.indexOf(items[0]!));
       first?.scrollIntoView({block:'center',inline:'start'});first?.focus({preventScroll:true});
      }}>{items.length} 项 ↘</button>:items.length+' 项'}</td><td>{display(sum(items)?.cost)}</td></tr>;
     })}
     <tr className={returned(sheet.document?.rows.find(r=>r.category==='另加损耗')?.rowId)}><th>另加损耗</th><td>{canEdit&&<button type="button" onClick={()=>update({loss:draft.loss===null?'':null})}>{draft.loss===null?'＋ 添加':'移除'}</button>}</td>
      <td>{canEdit&&draft.loss!==null?<input aria-label="另加损耗" inputMode="decimal" value={draft.loss} onChange={e=>update({loss:e.target.value})}/>:display(draft.loss)}</td></tr>
    </tbody><tfoot><tr><th colSpan={2}>原料小计</th><td>{display(raw?.cost)}</td></tr></tfoot></table>
    <div className="dcs-share"><header><b>单件成本构成</b><b>¥ {display(total?.cost)}</b></header>
     {total&&<><div className="dcs-bar"><i style={{width:ratio+'%'}}/></div><header><span>原料 ¥ {display(raw?.cost)}</span><span>其他费用 ¥ {display(other?.cost)}</span></header></>}
     {source.pieces&&<p>整单 {source.pieces} 件 · 成本 <b>¥ {display(total?.orderCost)}</b></p>}
     {!total&&<p role="status">{material.some(r=>r.section==='主料'&&!r.consumption)?`等待第 ${source.roundNumber} 轮纸样，请核对面料用量`:'待补齐用量或价格'}</p>}
    </div>
   </section>
   <section>
    <header><h3>其他费用 · 元 / 件</h3>{canEdit&&<button type="button" onClick={()=>update({fees:[...draft.fees,{name:'',unitPrice:''}]})}>＋ 增加费用</button>}</header>
    <table><thead><tr><th>费用类型</th><th>来源</th><th>金额</th>{canEdit&&<th/>}</tr></thead>
     <tbody>{draft.fees.map((f,i)=><tr key={i} className={returned(sheet.document?.rows.find(r=>r.category==='本款费用'&&r.name===f.name)?.rowId)}><td>{canEdit?<input aria-label={`费用名称 ${i+1}`} value={f.name} maxLength={60} onChange={e=>changeFee(i,{name:e.target.value})}/>:f.name}</td>
      <td><small className="dcs-local">{covered(f.name)?'已在明细计费':'本款费用'}</small></td>
      <td>{covered(f.name)?'—':canEdit?<input aria-label={`${f.name||'新增费用'}金额`} inputMode="decimal" value={f.unitPrice} onChange={e=>changeFee(i,{unitPrice:e.target.value})}/>:display(f.unitPrice)}</td>
      {canEdit&&<td><button type="button" aria-label={`移除${f.name||'新增费用'}`} onClick={()=>update({fees:draft.fees.filter((_,j)=>i!==j)})}>×</button></td>}</tr>)}
     {roles.map(row=>{
      const record=sheet.rows.find(r=>r.rowId===row.rowId);
      const ie=record?.assignment.priceRole==='ie_reviewer';
      return <tr key={row.rowId} className={returned(row.rowId)}><td>{ie?(record?.ieFinishing?'尾部':'车缝'):row.name}
       {row.poPrices?.map(po=><small key={po.lineId}>{po.poNumber} {po.color} {po.quantity} × {po.unitPrice}</small>)}
       {row.productionScope?.lines.map(po=><small key={po.lineId}>{po.poNumber} {po.color} {po.quantity} 件</small>)}</td>
       <td><small className="dcs-badge" title={priceBasisLabel(record?.priceBasis)}>{ie?(record?.ieFinishing?'IE · 尾部':'IE · 车缝'):record?.assignment.priceRole==='bonding_worker'?'压胶师傅':record?.assignment.priceRole==='embroidery_washing_merchandiser'?'洗水跟单':'工艺师傅'}</small></td>
       <td><b>{display(sum([row])?.cost)}</b>{(row.poPrices||row.productionScope)&&<small>合计 {display(sum([row])?.orderCost)}</small>}</td>{canEdit&&<td/>}</tr>;
     })}</tbody><tfoot><tr><th colSpan={2}>费用小计</th><td>{display(other?.cost)}</td>{canEdit&&<td/>}</tr></tfoot>
    </table>
   </section>
  </div>
  <section>
   <header><div><h3>单件用量 · {material.length} 项</h3><small>面料由纸样师发布，辅料由设计师填写</small></div>
    {canEdit&&materials&&<button type="button" disabled={dirty} onClick={materials}>增减材料 / 更换供应商</button>}</header>
   <div className="dcs-scroll" tabIndex={0} role="region" aria-label="物料用量">
    <table><thead><tr>{['物料 / 规格','类型','适用 PO','单件用量','单价','单位换算','金额 / 件','供应商'].map(h=><th key={h}>{h}</th>)}</tr></thead>
     <tbody ref={details}>{material.map(row=>{
      const key=row.rowId,meta=source.materials[key]!,record=sheet.rows.find(r=>r.rowId===key);
      const fabric=meta.group==='面料',unit=row.unitBasis?.usage??row.unit;
      const count=row.productionScope?.lines.reduce((n,l)=>n+l.quantity,0)??source.pieces;
      const quantity=count&&row.consumption?quotationAmount(quotationExact(row.consumption)*BigInt(count)):null;
      const amounts=sum([row]),basis=row.unitBasis;
      return <tr key={key} tabIndex={-1} className={returned(key)}><th>{row.name}<small>{[meta.composition,meta.color,row.specification].filter(Boolean).join(' / ')}</small></th>
       <td data-label="类型">{meta.group}</td><td data-label="适用 PO">{row.productionScope?row.productionScope.lines.map(p=><small key={p.lineId}>{p.poNumber} {p.color} · {p.quantity} 件</small>):'全部 PO'}</td>
       <td data-label="单件用量">{!fabric&&canEdit?<input aria-label={row.name+'单件用量'} inputMode="decimal" value={draft.usages.find(r=>r.materialId===key)?.usage??row.consumption} onChange={e=>setUsage(row,e.target.value)}/>:
        <b className={fabric?'dcs-paper':''}>{row.consumption||'待补'}</b>} {unit}
        {quantity&&<small>共 {quantity} {unit}</small>}{fabric&&<small>第 {source.roundNumber} 轮纸样</small>}</td>
       <td data-label="单价">{display(row.unitPrice)} / {row.unit||'待补'}</td>
       <td data-label="单位换算">{basis?<>{basis.purchase!==basis.stock&&<small>1 {basis.purchase} = {basis.stockPerPurchase??fixedRatio(basis.purchase,basis.stock)} {basis.stock}</small>}
        {basis.stock!==basis.usage&&<small>1 {basis.stock} = {basis.usagePerStock??fixedRatio(basis.stock,basis.usage)} {basis.usage}</small>}
        {count&&row.consumption&&<small>共 {materialRequirement(basis,row.consumption,String(count),'0').purchase} {row.unit}</small>}</>:'同单位'}</td>
       <td data-label="金额 / 件"><b>{display(amounts?.cost)}</b>{count&&<small>合计 {display(amounts?.orderCost)}</small>}</td>
       <td data-label="供应商">{row.supplier||'待补'}{record&&<details><summary>查看依据</summary>{priceBasisLabel(record.priceBasis)}
        {record.technicalConsumptionIssue&&<p>请核对本轮面料用量单位</p>}{correctUnit(record)}</details>}</td></tr>;
     })}</tbody>
    </table>
   </div>
  </section>
  {dirty&&<footer>{error?<span role="alert">{error}</span>:<span>本款修改尚未保存，原确认价保持不变</span>}
   <button type="button" onClick={()=>edit(null)}>撤销修改</button>
   <button type="button" disabled={!!error} onClick={save}>保存成本修改</button></footer>}
 </fieldset>;
}
