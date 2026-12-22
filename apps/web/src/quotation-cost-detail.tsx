import type {ReactNode} from 'react';
import {StatusBadge} from '@dx-rework/ui/production';
import {DESIGNER_QUOTATION_STATUS_DISPLAY,calculateQuotationUnitCost,type QuotationSheet} from '@dx-rework/contracts/digital-quotation';
import {calculateBudget} from '@dx-rework/contracts/digital-budget';
import {quotedMoney} from './quotation-price-form.js';

const origins={development_document:'开发资料',ie_price:'IE 报价',approved_craft:'工艺批准价',responsible_price:'负责岗位记录'};
export function priceBasisLabel(basis:QuotationSheet['rows'][number]['priceBasis']){
 return basis?`${origins[basis.origin]} v${basis.version}`:'未登记';
}
export function QuotationCostDetail({sheet,correctUnit}: {sheet:QuotationSheet;correctUnit:(row:QuotationSheet['rows'][number])=>ReactNode}){
 if(!sheet.fullCost||!sheet.document)return null;
 const rows=calculateBudget(sheet.document).rows;
 // Older confirmations have the frozen commercial rows but no designer progress.
 // Never infer readiness on a current draft, or look up a newer quotation.
 const frozen=!sheet.designerStatus&&sheet.status==='confirmed';
 const complete=new Set(frozen
  ?sheet.document.rows.filter(row=>row.name&&row.unit&&row.consumption!==''&&row.unitPrice!=='').map(row=>row.rowId)
  :sheet.designerStatus?.rows.filter(row=>row.state==='complete').map(row=>row.rowId));
 const total=complete.size===sheet.rows.length?calculateQuotationUnitCost(sheet.document):null;
 return <section className="qp-cost" id="quote-rows" aria-label="成本明细">
  <div><h3>成本明细</h3><span>{complete.size} / {sheet.rows.length} 项齐全</span><small>单件 · 不含税 · 元</small></div>
  <table><thead><tr>{['项目 / 规格','供应方','单件用量','单价','单件成本','价格来源','操作'].map(title=><th key={title}>{title}</th>)}</tr></thead>
   <tbody>{sheet.rows.map(row=>{
    const basis=row.priceBasis,usage=row.consumptionSource;
    const state=sheet.designerStatus?.rows.find(item=>item.rowId===row.rowId)?.state;
    const status=state==='complete'?{label:'已填有效',tone:'success' as const}:DESIGNER_QUOTATION_STATUS_DISPLAY[state??'unverified'];
    const amount=rows.find(item=>item.rowId===row.rowId)?.amount;
    return <tr key={row.rowId}>
     <td><span>{row.category||row.section}</span> <b>{row.name}</b> <small>{row.specification}</small></td>
     <td data-name="供应方">{row.productionScope&&<small>{row.productionScope.lines.map(p=>p.poNumber||p.color).join('、')} · {row.productionScope.lines.reduce((n,p)=>n+p.quantity,0)} 件</small>}{row.supplier||'—'}</td>
     <td data-name="单件用量">{row.technicalConsumptionIssue?<small>已发布技术用量单位与本行计价单位不符，请核对。</small>:row.consumption?row.consumption+' '+row.unit:'待填写'}</td>
     <td data-name="单价">{row.poPrices?row.poPrices.map(p=><div key={p.lineId}>{p.poNumber} {p.color} · {p.quantity} 件 × {quotedMoney(p.unitPrice)}</div>):quotedMoney(row.unitPrice)}</td>
     <td data-name="单件成本"><b>{complete.has(row.rowId)?quotedMoney(amount):'—'}</b></td>
     <td data-name="价格来源">{basis?origins[basis.origin]:frozen?'已确认报价':'待补齐'}
      {complete.size!==sheet.rows.length&&<div><StatusBadge tone={status.tone}>{status.label}</StatusBadge></div>}</td>
     <td><details><summary>查看依据</summary>
      <p>用量：{usage?.artifactRef?`已采用技术成果 v${usage.artifactRef.version}`:usage?.kind==='designer_usage'?`设计师登记的每件用量 v${usage.version}`:usage?`技术用量记录 v${usage.version}`:row.technicalUsage==='not_applicable'?'不适用技术用量':'未登记'}</p>
      <p>价格：{priceBasisLabel(basis)}</p>
      {basis?.decisionId&&<small>批准记录 {basis.decisionId}</small>}
      {correctUnit(row)}
     </details></td>
    </tr>;
   })}</tbody>
  </table>
  <div>单件成本合计<strong>{total?'¥ '+quotedMoney(total):'待补齐'}</strong></div>
 </section>;
}
