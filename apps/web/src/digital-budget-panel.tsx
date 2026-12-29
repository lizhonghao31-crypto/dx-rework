import {useEffect,useState} from 'react';
import {Surface} from '@dx-rework/ui';
import {calculateBudget,type BudgetSheet} from '@dx-rework/contracts/digital-budget';
import type {DigitalOrder} from '@dx-rework/contracts/digital-production';
import {digitalRequest,DigitalRequestError} from './digital-production-api.js';
import {createWebUrls} from '../url-contract.js';
import {productionWorkspaceDomainHref} from './digital-detail-route.js';
import './digital-budget.css';

const urls=createWebUrls(import.meta.env.BASE_URL);
export async function budgetRequest(path:string,orderId:string,originalVersion?:number):Promise<BudgetSheet>{
 const value=originalVersion===undefined?await digitalRequest<BudgetSheet>(path):
   await digitalRequest<{order:DigitalOrder;sheet:BudgetSheet}>(path).then(result=>{
    if(result?.order?.productionOrderId!==orderId)throw new DigitalRequestError('历史订单与本单不一致',200,'INVALID_RESPONSE');
    return result.sheet;
   });
 let valid=Boolean(value&&value.productionOrderId===orderId&&Number.isSafeInteger(value.version)&&value.version>=0&&["draft","published"].includes(value.status)&&typeof value.canEdit==="boolean"&&typeof value.canSubmitSourcing==="boolean"&&typeof value.designerName==="string"&&(value.merchandiserName===null||typeof value.merchandiserName==="string")&&(value.versions===undefined||Array.isArray(value.versions)&&value.versions.every(version=>Number.isSafeInteger(version)&&version>0)));
 if(valid&&value.document!==null){try{valid=Boolean(value.document&&Array.isArray(value.document.rows)&&value.document.rows.every(row=>row&&typeof row.rowId==="string")&&Array.isArray(value.document.imageAttachmentIds)&&value.document.imageAttachmentIds.every(id=>typeof id==="string"));if(valid&&!value.reviewId)calculateBudget(value.document);}catch{valid=false;}}
 if(originalVersion!==undefined)valid=valid&&value.version===originalVersion&&value.status==='published'&&!!value.document&&!value.canEdit&&!value.canSubmitSourcing&&!value.reviewId;
 if(!valid)throw new DigitalRequestError('核价资料返回不完整，请重新读取',200,'INVALID_RESPONSE');
 return value;
}
export function DigitalBudgetPanel({ order, onClose, initialVersion:requestedVersion, embedded=false,contained=false,originalSnapshot }: { originalSnapshot?:BudgetSheet|undefined;order: DigitalOrder; onClose: () => void; onChapterChange?:((chapter:string)=>void)|undefined; onVersionChange?:((version:number|undefined)=>void)|undefined; initialVersion?: number | undefined; contained?:boolean;embedded?:boolean }) {

  const id=order.productionOrderId;
  const [data,setData]=useState<BudgetSheet|null>(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    let live=true;
    setData(null);setError('');
    if(!originalSnapshot)void budgetRequest(requestedVersion?`orders/${id}/budget/original-versions/${requestedVersion}`:`orders/${id}/cost-handoff`,id,requestedVersion).then(value=>{
      if(live)setData(value);
    },e=>{if(live)setError(e.message);});
    return ()=>{live=false};
  },[id,originalSnapshot,requestedVersion]);
  const sheet=originalSnapshot??(data?.productionOrderId===id?data:null);
  const link=(suffix:string)=>productionWorkspaceDomainHref(urls.pageUrl('ui/sourcing/'+suffix),window.location.search);
  const change=sheet?.linkedIeCorrection;
  const old=!!originalSnapshot||!!requestedVersion;
  return <Surface><section id="budget-basic" className="dx-doc-budget cost-handoff" aria-label={old?'历史成本预算表':'核价与外发'}>
    <header><h2>{old?'历史成本预算表':order.designStyleNo+' · 核价与外发'}</h2>
      {!contained&&!embedded&&<button type="button" className="dx-button dx-button--secondary" onClick={onClose}>返回</button>}
    </header>
    {error?<p role="alert">{error}</p>:!sheet?<p role="status">正在读取本单资料…</p>:<>
      <p>主跟单 {sheet.merchandiserName||'未安排'} · 设计师 {sheet.designerName}</p>
      {sheet.document&&<div className="budget-heading">
        <strong>{old?'历史预算':'财务核价'} v{sheet.version}</strong>
        {sheet.approvedCost!=null&&<span>单件成本 ¥{sheet.approvedCost}</span>}
        {sheet.document.outsourcingUnitPrice&&<span>{old?'外发单价':'IE 车缝'} ¥{sheet.document.outsourcingUnitPrice}</span>}
      </div>}
      {sheet.sourcingBlockedReason&&!sheet.sourcingCaseId&&<p role="status">{sheet.sourcingBlockedReason}</p>}
      {!old&&sheet.canSubmitSourcing&&<a className="dx-button dx-button--primary" href={link(`create?budget=${id}&budgetVersion=${sheet.version}`)}>发起外发申请</a>}
      {!old&&change&&<a className="dx-button dx-button--primary" href={link(`orders/${change.sourcingCaseId}?edit=correction&budgetVersion=${change.budgetVersion}&orderVersion=${change.orderVersion}&reviewId=${sheet.reviewId}`)}>回外发单采用这版核价</a>}
      {!old&&sheet.sourcingCaseId&&<a className="dx-button dx-button--secondary" href={link('orders/'+sheet.sourcingCaseId)}>查看外发订单</a>}
      {old&&sheet.document&&<>
        <dl className="archived-costs" aria-label="历史金额（元）">
          <div><dt>主料合计</dt><dd>{sheet.totals?.main??'—'}</dd></div>
          <div><dt>辅料合计</dt><dd>{sheet.totals?.accessories??'—'}</dd></div>
          <div><dt>外发工序合计</dt><dd>{sheet.totals?.processes??'—'}</dd></div>
          <div><dt>运费</dt><dd>{sheet.document.freight||'—'}</dd></div>
          <div><dt>CM 加工费用</dt><dd>{sheet.document.cm||'—'}</dd></div>
          <div><dt>单件成本（不含税）</dt><dd>{sheet.totals?.cost??'—'}</dd></div>
          <div><dt>销售单价（不含税）</dt><dd>{sheet.document.salePrice||'—'}</dd></div>
          <div><dt>单件利润</dt><dd>{sheet.totals?.profit??'—'}</dd></div>
          {sheet.totals?.orderCost!=null&&<div><dt>整单成本（{sheet.totals.pieces} 件）</dt><dd>{sheet.totals.orderCost}</dd></div>}
        </dl>
        <div id="budget-productCategory">{sheet.document.productCategory}</div>
        <p>{sheet.document.date} · {sheet.document.fabricType} · {sheet.document.outsourcingScope}</p>
        {sheet.document.imageAttachmentIds.map((image,index)=>{
          const href=urls.apiUrl(`digital-production/orders/${id}/budget/original-versions/${sheet.version}/attachments/${image}`);
          return <a key={image} href={href}><img src={href} alt={'原款图 '+(index+1)} width={96} height={96} style={{objectFit:'contain'}} /></a>;
        })}
      </>}
      {sheet.document&&<div className="handoff-rows"><table>
        <caption>{old?'原版本明细':'已审核明细'}</caption>
        <thead><tr><th>类别</th><th>项目</th><th>规格</th><th>单件用量</th><th>单价（元）</th><th>供应商</th></tr></thead>
        <tbody>{sheet.document.rows.map(row=><tr key={row.rowId}><td>{row.category||row.section}</td><td>{row.name}
            {row.productionScope?.lines.map(line=><small key={line.lineId}>{line.poNumber} · {line.color} {line.quantity} 件</small>)}
          </td><td>{row.specification}</td>
          <td>{row.consumption} {row.unitBasis?.usage??row.unit}</td><td>{row.poPrices?.length?row.poPrices.map(po=><div key={po.lineId}>{po.poNumber} {po.color} · {po.quantity} 件 × {po.unitPrice}</div>):row.unitPrice&&row.unitBasis?row.unitPrice+' 元/'+row.unitBasis.purchase:row.unitPrice}</td>
          <td>{row.supplier}</td></tr>)}</tbody>
      </table></div>}
    </>}
  </section></Surface>;
}
