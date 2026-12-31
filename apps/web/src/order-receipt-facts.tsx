import {useCallback,useEffect} from 'react';
import {Button} from '@dx-rework/ui';
import type {OrderReceiptFacts as ReceiptFacts} from '@dx-rework/contracts/order-closure';
import {LegacyGarmentQualityForm} from './legacy-garment-quality-form.js';
import {OriginalGarmentQualityPhotos} from './garment-quality-photos.js';
import {receiptFactsProjection} from './document-feedback-projections.js';
import {DigitalRequestError,digitalRequest} from './digital-production-api.js';
import {createWebUrls} from '../url-contract.js';
import {receiptTime} from './garment-receipt-card.js';
import {garmentReceiptPath} from './quality-workbench-route.js';
import {useForegroundRead} from './use-foreground-read.js';
import './factory-flow-panel.css';

export function receiptWorkQuantityLabel(r:ReceiptFacts['lines'][number]['reworks'][number]){
 return r.businessSummary?.kind==='inhouse_finishing'?`普通做尾 · 原单登记量 ${r.quantity??'尚未记录'}（不作为不良返工量）`:r.businessSummary?.kind==='qc_rework'?`不良返工 · 原单登记返工量 ${r.quantity??'尚未记录'}`:`原单登记量 ${r.quantity??'尚未记录'} · 业务类型待原单核实`;
}
const reworkStatus=(value:string)=>({draft:'草稿',pending_process_configuration:'待分配工序与工人',pending_ie_review:'待IE核价',pending_task_assignment:'待启动执行',in_progress:'工序执行中',pending_order_review:'待尾部核量',pending_final_quantity_ie_review:'最终数量待IE复核',pending_quantity_adjustment_ie_review:'数量调整待IE',pending_responsibility_determination:'待责任判定',pending_owner_signature:'待老板签字',pending_responsibility_action:'责任处理中',completed:'已完成',cancelled:'已取消'} as Record<string,string>)[value]??'请查看原单';
const urls=createWebUrls(import.meta.env.BASE_URL);

export async function readReceiptFacts(orderId:string,signal?:AbortSignal){
 const value=await digitalRequest<ReceiptFacts>(`orders/${orderId}/receipt-facts`,'GET',undefined,undefined,signal?{signal}:undefined);
 if(!receiptFactsProjection.safeParse(value).success||value.orderId!==orderId)
  throw new DigitalRequestError('原回货及装箱资料尚未取得完整回执，请重新读取',200,'INVALID_RESPONSE','read');
 return value;
}

// A receipt ID is never a batch ID. Missing links must not silently select another line.
export function receiptAnchorExists(sheet:ReceiptFacts,anchor:string){
 if(!anchor||anchor==='receipts'||anchor==='packing')return true;
 if(anchor==='special-closure')return Boolean(sheet.closed);
 return sheet.lines.some(line=>anchor==='line-'+line.lineId||anchor==='packing-'+line.lineId||
  line.receipts.some(receipt=>anchor==='receipt-'+receipt.receiptId)||
  line.receivingExceptions?.some(receipt=>anchor==='receipt-'+receipt.receiptId)||
  sheet.quality?.some(q=>q.lineId===line.lineId&&anchor==='receipt-'+q.receiptId));
}
export function OrderReceiptFacts({orderId,anchor=''}:{orderId:string;anchor?:string}){
 const load=useCallback((signal:AbortSignal)=>readReceiptFacts(orderId,signal),[orderId]);
 const {value:sheet,error,retry,waiting,refreshSilently}=useForegroundRead('receipt-facts',orderId,load);
 const found=sheet&&receiptAnchorExists(sheet,anchor);
 const motherReturn=`/ui/digital-production?order=${orderId}`;
 const reload=async()=>refreshSilently();
 useEffect(()=>{
  if(!found||!anchor)return;
  const node=document.getElementById(anchor);
  if(!node)return;
  const section=node.closest('details');
  if(section)section.open=true;
  node.scrollIntoView({block:'start'});
 },[found,anchor]);
 return <div className="factory-flow">
  <Button disabled={waiting} onClick={retry}>刷新原实绩</Button>
  {error&&<p role="alert">{error.message}</p>}
  {waiting&&!sheet&&<p role="status">正在读取回货及装箱资料…</p>}
  {sheet&&!found&&<p role="alert">本单未找到指定的原记录，请从来源重新打开。</p>}
  {sheet&&found&&<>
  <div id="packing">
   {sheet.collection&&<p>{sheet.collection.status} · 应收 {sheet.collection.expected} · 有效实收 {sheet.collection.received} · 未收 {sheet.collection.remaining}{sheet.collection.excess>0?` · 超收 ${sheet.collection.excess}`:''} · 装箱/出货 {sheet.collection.shipmentQuantity??'待核'}{sheet.collection.shipmentQuantity===null&&sheet.collection.unknownPackingLineCount?`（已核${sheet.collection.knownShipmentQuantity??0}，另有${sheet.collection.unknownPackingLineCount}个PO待核）`:''}。按有效装箱数统计，客户是否签收还不确定。</p>}
   <details><summary>收齐与出货口径</summary>
   <p>收齐只看回货数量。质检、装箱和差异另看。</p>
   {sheet.receivingSpan&&<p>{sheet.receivingSpan.elapsedHours!==null?`首笔有效实收到收齐 ${sheet.receivingSpan.elapsedHours.toFixed(1)} 小时`:sheet.receivingSpan.reason??'尚未收齐，历时待完成'}</p>}
   {sheet.receivingSpan?.history.map((h,i)=><p key={i}>{new Date(h.recordedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})} · {h.state} · 当时有效实收 {h.received}{h.cause==='correction'?'（数量更正）':''}</p>)}
   {sheet.receivingForecast?.state!=='collected'&&sheet.receivingForecast&&<p>{sheet.receivingForecast.range?`预计收齐日期范围 ${new Date(sheet.receivingForecast.range.fromInclusive).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'})}—${new Date(Date.parse(sheet.receivingForecast.range.toExclusive)-1).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'})}`:sheet.receivingForecast.reason}</p>}
   </details>
   <a href={`${urls.pageUrl('ui/digital-production')}?factory=${orderId}`}>查看实际发厂与船样到料</a>
   {sheet.canOpenWages&&<p><a href={urls.pageUrl('ui/wages')}>原工资台账</a></p>}
  </div>
  {sheet.lines.map(l=><section key={l.lineId} id={`line-${l.lineId}`}>
  <h3>{l.poNumber??'待补PO'} · {l.color}</h3>
  <p>订购 {l.orderedQuantity} · 累计实收 {l.actualQuantity} · 原送货单 {l.documentQuantity} · 次品 {l.defectiveQuantity} 件{l.wasteQuantity!=null&&<> · 废布 {l.wasteQuantity} 片</>}{l.comparisonQuantity!=null&&<> · 核对数量 {l.comparisonQuantity}</>}</p>
  <p id={`packing-${l.lineId}`}>原收货 {l.receiptCount} 次 · 原装箱 {l.packingQuantity??'待核'}</p>
 {l.receivingExceptions?.map(incident=><p key={incident.receiptId} id={`receipt-${incident.receiptId}`}>原登记 {incident.quantity} 件待核 · {incident.reason} · 未计入正式实收</p>)}
  {sheet.canOpenReceiving&&l.receivingBatchId&&<p><a href={`${urls.pageUrl('ui/orders')}?${new URLSearchParams({receivingBatchId:l.receivingBatchId,returnTo:motherReturn})}`}>查看本 PO 回货、差异及装箱</a></p>}
  {l.receivingResolution&&<p>当前收货差异处理：{l.receivingResolution}</p>}
  {l.packingResolution&&<p>当前装箱差异处理：{l.packingResolution}</p>}
 {sheet.quality?.filter(q=>q.lineId===l.lineId).map(q=><div key={q.receiptId} id={`receipt-${q.receiptId}`}>
   <p>{q.supplierName&&q.supplierName+' · '}{receiptTime(q)} · 本批实收 {q.quantity} · {q.inspected?
    q.qualifiedQuantity!=null?`已检查，合格 ${q.qualifiedQuantity}`:q.result==='qualified'?'检查合格':q.result==='unqualified'?'检查不合格':'已检查':
    q.priorInspection?'本批数量已更正，需核对原检查范围':'到仓检查待办理'}</p>
   {(sheet.canRecordQuality||sheet.canVerifyQualityTime)&&q.inspected&&q.qualifiedQuantity!=null?
    <LegacyGarmentQualityForm key={q.quantityVersion} orderId={orderId} receipt={q} canRecord={sheet.canRecordQuality===true} canVerify={sheet.canVerifyQualityTime===true} onSaved={reload}/>:
    <>{q.problem&&<p>{q.problem}</p>}<OriginalGarmentQualityPhotos orderId={orderId} receipt={q}/>
     {sheet.canRecordQuality&&<a href={garmentReceiptPath(q.receiptId,q.quantityVersion,urls.base,motherReturn,orderId)}>{q.inspected?'查看记录':'去检查'}</a>}</>}
  </div>)}
 <details><summary>原收货事实</summary>
   {l.receipts.map(r=><p key={r.receiptId} id={sheet.quality?.some(q=>q.receiptId===r.receiptId)?undefined:`receipt-${r.receiptId}`}>{r.precision==='date'?`${r.receivedDate??'日期未知'}（仅日期）`:r.receivedAt?new Date(r.receivedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'实际时间未知'} · 本次实收 {r.actualQuantity} · 次品 {r.defectiveQuantity}</p>)}
   <p>累计数沿用原收货模块，包含Root更正和原合并调整。</p></details>
 {l.reworks.map(r=><div key={r.reworkId}><p>{r.canView===true?<a href={`${urls.pageUrl(`ui/tasks/${r.reworkId}`)}?${new URLSearchParams({returnTo:motherReturn})}`}>{r.reworkNo??'原返工草稿'}</a>:r.reworkNo??'原返工草稿'} · 原状态 {reworkStatus(r.status)} · {receiptWorkQuantityLabel(r)}</p>
 <p>{r.problem}</p>
 {r.businessSummary?.processes.map(process=><p key={process.configurationItemId}>{process.processName} · {process.reportedQuantity===null?'尚无本工序有效报量':`本工序有效报量 ${process.reportedQuantity} 件`}</p>)}{r.businessSummary&&<small>各工序分别核对，不相加为整单件数；原登记量、有效报量、最终核量分别保留。</small>}<p>原工资台账关联 {r.wageItemCount} 条</p></div>)}</section>)}
 <details><summary>当前未清事项（{sheet.outstanding.length}）</summary>{sheet.outstanding.length?<ul>{sheet.outstanding.map((s,i)=><li key={i}>{s}</li>)}</ul>:<p>当前未见未清事项。</p>}</details>
 {sheet.closed&&<section id="special-closure"><h3>特殊结案记录</h3><p>{sheet.closed.closedBy} · {new Date(sheet.closed.closedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</p>
 <p>{sheet.closed.reason}</p><h4>结案时未清事项</h4><ul>{sheet.closed.outstanding.map((s,i)=><li key={i}>{s}</li>)}</ul><p>原质量、差异及工资记录继续按原流程处理，结案未将其标记为已解决。</p></section>}
  </>}
 </div>;
}
