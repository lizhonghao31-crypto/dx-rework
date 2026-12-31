import {InspectionStatus} from './quality-status.js';
import {useEffect,useState} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {Dialog,DialogHeader} from '@astryxdesign/core/Dialog';
import type {QualityDirectoryItem} from '@dx-rework/contracts/production-readiness';
import type {FactoryFlowSheet} from '@dx-rework/contracts/factory-flow';
import type {QcProductionProgressSheet,QcProductionExecution} from '@dx-rework/contracts/qc-production-progress';
import {createWebUrls} from '../url-contract.js';
import {digitalRequest} from './digital-production-api.js';
import {designerAstryxCss} from './designer-astryx.js';
import './factory-visit.css';

const {apiUrl}=createWebUrls(import.meta.env.BASE_URL);
export const inspectionPath=(orderId:string,productionId:string,decision:string|null,lineId:string)=>
 'orders/'+orderId+'/factory-flow/production-qc/'+productionId+'/'+(decision??'original')+'/'+lineId;
export const visitTime=(at:string|null)=>at?new Date(at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'实际时间未知';
export type Visit={progress:QcProductionProgressSheet;flow:FactoryFlowSheet;execution:QcProductionExecution};
export async function readVisit(orderId:string,productionId:string,factoryDecisionId:string|null):Promise<Visit>{
 const [progress,flow]=await Promise.all([
  digitalRequest<QcProductionProgressSheet>('orders/'+orderId+'/qc-progress'),
  digitalRequest<FactoryFlowSheet>('orders/'+orderId+'/factory-flow'),
 ]);
 const execution=progress.executions.find(row=>row.productionId===productionId&&row.factoryDecisionId===factoryDecisionId);
 if(progress.orderId!==orderId||flow.orderId!==orderId||!execution||!progress.viewerId)
  throw Error('原厂单范围已变，请从原订单重新核对。');
 return {progress,flow,execution};
}
const opinion=(value?:boolean)=>value===undefined?'':value?'是':'否';
const status={working:'生产中',not_started:'尚未开工',stopped:'现场暂停',finished:'现场已完成'};
export function VisitHistory({visit,lineId}:{visit:Visit;lineId:string}){
 const {flow,execution:e}=visit;
 const line=e.lines.find(row=>row.lineId===lineId);
 if(!line)return <p role="alert">当前厂单已不包含此 PO，请从原订单核对历史。</p>;
 const progress=e.records.filter(record=>record.observations.some(o=>o.lineId===lineId));
 const checks=(flow.productionInspectionHistory??[]).filter(event=>event.productionId===e.productionId&&event.factoryDecisionId===e.factoryDecisionId)
  .flatMap(event=>event.checks.filter(c=>c.lineId===lineId).map(check=>({event,check}))).reverse();
 const photo=(id:string,index:number)=><a key={id} target="_blank" rel="noreferrer"
   href={apiUrl('digital-production/orders/'+flow.orderId+'/qc-progress/attachments/'+id)}>查看现场照片 {index+1}</a>;
 return <div className="qc-visit-history">
  <strong>{e.supplierName} · {line.poNumber??'待补 PO'} · {line.color} · 已报 {line.completedQuantity} / {line.quantity} 件</strong>
  <h3>生产进度</h3>
  {!progress.length&&<p>暂无现场进度记录。</p>}
  {progress.map(record=>{
   const observation=record.observations.find(o=>o.lineId===lineId)!;
   const photos=e.records.filter(r=>r.kind==='photos'&&r.relatedProgressRecordId===record.recordId&&(!r.lineId||r.lineId===lineId));
   return <article key={record.recordId}>
    <strong>{visitTime(record.collectedAt)} · {record.actorName}</strong>
    {visitTime(record.recordedAt)!==visitTime(record.collectedAt)&&<small>录入 {visitTime(record.recordedAt)}</small>}
    {[observation.cuttingPercent,observation.sewingPercent,observation.ironingPercent].some(value=>value!=null)&&
     <p>裁剪 {observation.cuttingPercent??'未核'}%／车缝 {observation.sewingPercent??'未核'}%／整烫 {observation.ironingPercent??'未核'}%</p>}
    <p>{status[observation.state]} {observation.additionalFinishedQuantity!==undefined?'· 新增 '+observation.additionalFinishedQuantity+' 件':''} {observation.reason} {record.note}</p>
    {observation.outboundOpinion!==undefined&&<p>是否同意出厂？{opinion(observation.outboundOpinion)}</p>}
    {!!record.criticalEvents.length&&<p>{record.criticalEvents.map(event=>event==='first_piece'?'首件事件':'现场开裁事件').join('、')}</p>}
    {record.observations.length>1&&<small>原进度记录共含 {record.observations.length} 项 PO。</small>}
    {record.attachmentIds.map(photo)}
    {photos.map(r=><div key={r.recordId}>补传 · {visitTime(r.recordedAt)} · {r.actorName} {r.note} {r.attachmentIds.map(photo)}</div>)}
   </article>;
  })}
  <h3>工厂检查历史</h3>
  {!checks.length&&<p>暂无检查记录。</p>}
  {checks.map(({event,check})=><article key={event.eventId}>
   <strong>{visitTime(event.occurredAt)} · {event.operator} · {check.result}</strong>
   {check.problem&&<p>{check.problem}</p>}
   <p>是否同意出厂？{opinion(check.outboundOpinion)}</p>
   {check.attachmentIds?.map((id,index)=><a key={id} target="_blank" rel="noreferrer"
    href={apiUrl('digital-production/'+inspectionPath(flow.orderId,e.productionId,e.factoryDecisionId,lineId)+'/history/'+event.eventId+'/attachments/'+id)}>查看原质检图片 {index+1}</a>)}
  </article>)}
 </div>;
}

/** Only the authorized native row can open a report. Do not infer a factory from the style number. */
function FactoryQcReport({row}:{row:QualityDirectoryItem}){
 const [open,setOpen]=useState(false),[retry,setRetry]=useState(0);
 const [data,setData]=useState<{key:string;visit?:Visit;error?:string}>();
 const {source,orderId}=row;
 const key=JSON.stringify([orderId,source,retry]);
 useEffect(()=>{
  if(!open||source.kind!=='factory')return;
  let current=true;
  void readVisit(orderId,source.productionId,source.factoryDecisionId).then(visit=>{
   if(current)setData({key,visit});
  }).catch(error=>{if(current)setData({key,error:error instanceof Error?error.message:'报告未能读取'});});
  return()=>{current=false;};
 },[key,open]);
 if(source.kind!=='factory')return null;
 const detail=data?.key===key?data:null;
 return <>
  <Button type="button" variant="secondary" label="查看报告" onClick={()=>{setData(undefined);setOpen(true);}}/>
  {open&&<Dialog isOpen className="dx-designer-astryx" width="min(94vw, 700px)" onOpenChange={setOpen}>
   <style>{designerAstryxCss}</style>
   <DialogHeader title={'驻厂 QC 报告 · '+(row.designStyleNo??'原订单')} onOpenChange={setOpen}/>
   {detail?.visit?<VisitHistory visit={detail.visit} lineId={source.lineId}/>:detail?.error?
    <><p role="alert">{detail.error}</p><Button label="重试读取" onClick={()=>setRetry(n=>n+1)}/></>:<p>正在读取原厂单…</p>}
   <Button type="button" label="关闭" onClick={()=>setOpen(false)}/>
  </Dialog>}
 </>;
}


export function FactoryQcReports({rows}:{rows:QualityDirectoryItem[]}){
 return <div className="qc-visit-directory">
  {rows.map(row=><article key={row.id}>
   <div><strong>{row.supplierName??'加工厂待核'} · {row.poNumber??'待补 PO'}</strong>
    <small>{row.designStyleNo??'订单待核'} · {row.customerCode??'客户待核'}</small></div>
   <div>{row.quantity} 件 <InspectionStatus row={row}/>
    <small>{row.qualifiedQuantity===null?'有效合格待核':'有效合格 '+row.qualifiedQuantity+' 件'} · 原期限 {row.dueAt?new Date(row.dueAt).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'}):'待核'}</small></div>
   <div className="qc-visit-report-action"><FactoryQcReport row={row}/></div>
  </article>)}
 </div>;
}
