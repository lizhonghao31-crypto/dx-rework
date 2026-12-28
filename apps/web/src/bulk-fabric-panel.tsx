import {WarehouseFormGuard} from './warehouse-form.js';
import {FabricRollEditor,openRollDraft,readRollDraft,type RollDraft} from './fabric-roll-report.js';
import {FabricPrint} from './fabric-roll-print.js';
import {useTodoContentRead} from "./todo-content-read.js";
import {useState} from 'react';
import {Button} from '@dx-rework/ui';
import {Button as Choice} from '@astryxdesign/core/Button';
import {warehouseFabricLines} from './warehouse-fabric-lines.js';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {inspectedFabricArrival,type BulkFabricBatchRef,type BulkPreparationSheet} from '@dx-rework/contracts/bulk-preparation';
import {designerAstryxCss} from './designer-astryx.js';
const local=(value:string|null|undefined)=>value?new Date(Date.parse(value)+8*3600000).toISOString().slice(0,16):'';
const instant=(value:string)=>value?new Date(`${value}:00+08:00`).toISOString():null;
const batchId=(value:BulkFabricBatchRef['receipt'])=>JSON.stringify([value.recordId,value.version]);
const lotId=(value:BulkFabricBatchRef)=>value.lineId===undefined?batchId(value.receipt):
 JSON.stringify([value.materialId,value.lineId,value.receipt.recordId,value.receipt.version,value.quantityRowKey??null]);
// Keep ordinary receipt references intact. For long histories the server resolves
// all actual receipts from one valid reference per fabric, including later receipts.
export function fabricInspectionRefs(rows:BulkFabricBatchRef[]){
 return rows.length<=100?rows:[...new Map(rows.map(row=>[row.materialId,row])).values()];
}
export function BulkFabricPanel({sheet,busy,readonly,onSave,initiallyOpen=false}:{initiallyOpen?:boolean;sheet:BulkPreparationSheet;busy:boolean;readonly:boolean;onSave:(path:string,input:unknown)=>Promise<void>}){
 const fabric=sheet.fabric,report=fabric?.report;
 const receipt=sheet.readiness?.facts.find(f=>f.kind==='fabric_receipt'&&f.scopeRef==='whole');
 const [material,setMaterial]=useState(report?.material??''),[arrival,setArrival]=useState(local(receipt?.occurredAt??report?.arrivedAt));
 const [receiptVersion,setReceiptVersion]=useState(receipt?.version??0);
 const receiptChanged=Boolean(sheet.readiness&&(receipt?.version??0)!==receiptVersion);
 const [entry,setEntry]=useState<{key:string;inspection:string;result:string;note:string;rollDraft?:RollDraft}>();
 const [reasons,setReasons]=useState<Record<string,string>>({}),[expanded,setExpanded]=useState(initiallyOpen);
 const [correcting,setCorrecting]=useState(false);
 const [selected,setSelected]=useState<Set<string>>(()=>new Set(fabric?.warehouseInspection?[]:report?.receiptBatches?.map(lotId)));
 const failed=fabric?.materialReports?.filter(row=>row.result==='不合格')??
  (report?.result==='不合格'?[{...report,decision:fabric?.decision}]:[]);
 const pending=failed.filter(row=>!row.decision).map(row=>row.reportId);
 const readRef=useTodoContentRead({routeName:'digital_bulk_preparation',entityId:sheet.orderId,reportIds:pending},Boolean(expanded&&pending.length&&sheet.canDecideFabric));
 if(!fabric)return null;
 const qualification=fabric.warehouseInspection;
 const receipts=(sheet.readiness?.history??[]).filter(row=>row.kind==='fabric_receipt'&&row.warehouseReceipt);
 const replaced=new Set(receipts.flatMap(row=>row.warehouseReceipt?.replaces?[batchId(row.warehouseReceipt.replaces)]:[]));
 const lots:(BulkFabricBatchRef&{name:string;quantity:{quantity:string;unit:string};occurredAt:string})[]=qualification?.lots??receipts.filter(row=>row.valid&&row.occurredAt&&Number(row.warehouseReceipt?.quantity)>0&&!replaced.has(batchId(row)))
  .map(row=>({materialId:row.warehouseReceipt!.materialId,receipt:{recordId:row.recordId,version:row.version},
   name:row.quantities[0]?.name??'面料',quantity:{quantity:row.warehouseReceipt!.quantity,unit:row.warehouseReceipt!.unit},occurredAt:row.occurredAt!}));
 const fabrics=[...new Map(lots.map(row=>[row.materialId,row])).values()];
 const chosen=(row:BulkFabricBatchRef)=>qualification?fabrics.length===1||selected.has(row.materialId):selected.has(lotId(row));
 const chosenFabrics=fabrics.filter(chosen);
 const selectedArrival=qualification?inspectedFabricArrival(lots,chosenFabrics):null;
 // Only the original receipt coverage identifies the inspected material.
 // The last order-wide event remains the optimistic concurrency token.
 const matching=qualification&&chosenFabrics.length?fabric.materialReports?.find(item=>
  chosenFabrics.every(row=>item.coveredReceipts.some(lot=>lot.materialId===row.materialId&&
   lots.some(current=>current.materialId===lot.materialId&&lotId(current)===lotId(lot))))):undefined;
 const initial=qualification?matching:report;
 const entryKey=JSON.stringify([sheet.orderId,initial?.reportId,qualification?chosenFabrics.map(row=>row.materialId):null]);
 const fields=entry?.key===entryKey?entry:{key:entryKey,inspection:local(initial?.inspectedAt),result:initial?.result??'',note:initial?.note??''};
 const {inspection,result,note}=fields;
 const rollDraft=fields.rollDraft??openRollDraft(initial?.worksheet);
 const {worksheet,problem}=readRollDraft(rollDraft);
 const supplierNames=new Set((qualification?.lots??[]).filter(chosen).map(x=>x.supplier?.trim()??''));
 const supplier=supplierNames.size===1?[...supplierNames][0]??'':'';
 const styles=[...new Set(sheet.cutting.lines.filter(line=>!qualification||lots.some(lot=>chosen(lot)&&(!lot.lineId||lot.lineId===line.lineId)))
  .map(line=>line.formalStyleNo||line.temporaryStyleNo).filter(Boolean))].join('、')||sheet.reference.designStyleNo;

 const active=lots.flatMap<BulkFabricBatchRef>(row=>chosen(row)&&(!qualification||inspection&&Date.parse(row.occurredAt)<=Date.parse(instant(inspection)!))?[{
  materialId:row.materialId,receipt:row.receipt,...(row.lineId!==undefined?{lineId:row.lineId}:{}),
  ...(row.quantityRowKey?{quantityRowKey:row.quantityRowKey}:{}),
 }]:[]);
 const fabricName=qualification?chosenFabrics.map(row=>row.name).join('、').slice(0,200):material;
 const needsReport=qualification&&fabrics.some(row=>!fabric.materialReports?.some(report=>report.coveredReceipts.some(lot=>lot.materialId===row.materialId)));
 const summary=(refs:BulkFabricBatchRef[])=>fabrics.filter(row=>refs.some(lot=>lot.materialId===row.materialId)).map(row=>row.name).join('、');
 const complete=qualification&&report?.inspectedAt&&!needsReport&&!correcting;
 const lotLabel=(lot:BulkFabricBatchRef)=>{
  const row=lots.find(value=>lotId(value)===lotId(lot));
  const po=sheet.readiness?.lines.find(line=>line.lineId===lot.lineId);
  return row?[row.name,po?.color,`第 ${row.receipt.version} 批`,`${row.quantity.quantity} ${row.quantity.unit}`,local(row.occurredAt).replace('T',' ')].filter(Boolean).join(' · '):'';
 };
 const warehouse=initiallyOpen&&Boolean(qualification);
 const displayLines=warehouse?warehouseFabricLines(sheet).filter(row=>chosenFabrics.some(item=>item.materialId===row.materialId)):[];
 const mixed=fabric.materialReports?.some(row=>row.usable)&&fabric.materialReports.some(row=>!row.usable);
 const status=mixed?'查看各面料结论':pending.length?'等待质量决定':fabric.usable?(fabric.decision?.allowUse?'已获准使用':'已合格'):
  failed.length?'待处理':qualification&&report&&!needsReport?'已验布':report?'待完成验布':qualification?.eligible?'已到仓，待验布':qualification?'暂不可验布':'未记录';
 return <details ref={readRef} open={expanded} onToggle={e=>setExpanded(e.currentTarget.open)} className={`bulk-fabric-panel${lots.length?' dx-designer-astryx':''}`}><summary>面料验布 · {status}</summary>
 {initiallyOpen&&<WarehouseFormGuard busy={busy} dirty={Boolean(entry||Object.values(reasons).some(Boolean)||
  material!==(report?.material??'')||arrival!==local(receipt?.occurredAt??report?.arrivedAt))}/>}
 {lots.length>0&&<style>{designerAstryxCss}</style>}
 {(fabric.materialReports?.length?fabric.materialReports:report?[report]:[]).map(row=><FabricPrint key={row.reportId} report={row}/>)}
 {fabric.materialReports?.map(row=><p key={row.reportId}>
  {summary(row.coveredReceipts)} · {row.result}{row.decision&&` · ${row.decision.allowUse?'允许继续使用':'先处理'}：${row.decision.note}`} · {row.note}
 </p>)}
 {!fabric.materialReports?.length&&report&&<p>{report.material} · {report.result??'检验中'}{fabric.decision&&` · ${fabric.decision.allowUse?'允许继续使用':'先处理'}：${fabric.decision.note}`}</p>}
 {report?.inspectedAt&&fabric.warehouseCoverageCurrent===false&&<p role="alert">原报告对应的面料依据已变化，请核对当前面料。</p>}
 {qualification?.writePaused&&<p role="status">{qualification.writePaused}</p>}
 {qualification&&!qualification.eligible&&<ul>{qualification.reasons.map((reason,index)=><li key={index}>{reason}</li>)}</ul>}
 {!readonly&&sheet.canReportFabric&&complete&&<Button variant="secondary" disabled={busy||Boolean(qualification?.writePaused)} onClick={()=>setCorrecting(true)}>更正验布报告</Button>}
 {!readonly&&sheet.canReportFabric&&!complete&&<fieldset aria-label="验布报告" disabled={busy||Boolean(qualification?.writePaused)||qualification?.eligible===false}><legend>验布报告{qualification&&fabricName?' · '+fabricName:''}</legend><div className="bulk-fabric-fields">
 {qualification?fabrics.length>1?<fieldset><legend>本次验布面料</legend>{fabrics.map(row=>
  <CheckboxInput key={row.materialId} label={row.name} value={chosen(row)} isDisabled={busy}
   onChange={checked=>{setEntry(undefined);setSelected(current=>{const next=new Set(current);if(checked)next.add(row.materialId);else next.delete(row.materialId);return next;});}}/>)}</fieldset>
  :!warehouse||!fabrics.length?<p>本单面料 · {fabricName||'待收料'}</p>:null
  :<label>本单面料<input value={material} maxLength={200} onChange={e=>setMaterial(e.target.value)}/></label>}
 {warehouse?<div className="wh-form-soft">
  {displayLines.map(row=><div key={row.key} className="wh-fabric-total"><strong>{row.name} · {row.scope}</strong><b>{row.amount}</b></div>)}
  <label className="wh-fabric-arrival">首次到仓<input aria-label="到仓时间（北京时间）" type="datetime-local" readOnly value={local(selectedArrival)}/></label>
 </div>:<label>到仓时间（北京时间）<input type="datetime-local" readOnly={Boolean(receipt||qualification)} value={qualification?local(selectedArrival):arrival} onChange={e=>setArrival(e.target.value)}/></label>}
 </div>
 <FabricRollEditor key={entryKey} draft={rollDraft} supplier={supplier} styleNo={styles} problem={problem}
  note={<label className="wh-form-field"><span>检验情况{warehouse&&<span className="wh-form-required" aria-hidden="true"> *</span>}</span><textarea rows={2} maxLength={1000} value={note} onChange={e=>setEntry({...fields,note:e.target.value})}/></label>}
  change={rollDraft=>setEntry({...fields,rollDraft})}>
 <div className="bulk-fabric-fields">
 <label className="wh-form-field"><span>验布完成（北京时间）{warehouse&&<span className="wh-form-required" aria-hidden="true"> *</span>}</span>
  <input type="datetime-local" value={inspection} onChange={e=>setEntry({...fields,inspection:e.target.value})}/></label>
 {warehouse?<div><strong>检验结论 <span className="wh-form-required">*</span></strong>
  <div className="wh-form-pick" role="group" aria-label="检验结论">{['合格','不合格'].map(value=>
   <Choice key={value} type="button" variant="secondary" label={value} aria-pressed={result===value}
    onClick={()=>setEntry({...fields,result:result===value?'':value})}/>)}</div></div>:
  <label>检验结论<select value={result} onChange={e=>setEntry({...fields,result:e.target.value})}><option value="">检验中</option><option>合格</option><option>不合格</option></select></label>}
 </div>
 {!qualification&&receipt&&lots.length>0&&<fieldset><legend>本报告对应的实际收料批次</legend>{lots.map(row=>{
  const key=lotId(row);
  return <CheckboxInput key={key} label={lotLabel(row)}
   value={selected.has(key)} isDisabled={busy} onChange={checked=>setSelected(current=>{const next=new Set(current);if(checked)next.add(key);else next.delete(key);return next;})}/>;
 })}</fieldset>}
 <p>{qualification?'同一种布只需提交一份验布报告，收货记录自动带入。':receipt?`到仓依据引用原物料第${receiptVersion}版；到仓时间更正请在物料办理追加订正。`:"尚无到仓记录，可在此登记实际到仓并办理验布。"}</p>{receiptChanged&&<p role="alert">到仓依据已变化，原验布输入仍保留。<Button variant="secondary" onClick={()=>{setReceiptVersion(receipt?.version??0);setArrival(local(receipt?.occurredAt));setEntry({...fields,result:'',inspection:''});}}>按最新到仓依据重新办理验布</Button></p>}
 <Button className="fr-save" disabled={Boolean(problem)||receiptChanged||!fabricName.trim()||Boolean(qualification&&chosenFabrics.some(row=>!active.some(lot=>lot.materialId===row.materialId)))||!note.trim()||Boolean(result)!==Boolean(inspection)||Boolean(active.length&&!inspection)||Boolean((report?.receiptBatches||qualification&&inspection)&&!active.length)||Boolean(qualification?.cutover&&(!inspection||!result))} onClick={()=>void onSave('/fabric-report',{...(worksheet?{worksheet}:{}),expectedReportId:report?.reportId??null,...(sheet.readiness?{expectedReceiptVersion:receiptVersion}:{}),...(qualification?.basisRevision?{expectedWarehouseBasisRevision:qualification.basisRevision}:{}),material:fabricName,arrivedAt:qualification?selectedArrival:receipt?.occurredAt??instant(arrival),inspectedAt:instant(inspection),result:result||null,note,...(active.length?{receiptBatches:qualification?fabricInspectionRefs(active):active}:{})})}>保存验布报告</Button></FabricRollEditor></fieldset>}
 {!readonly&&sheet.canDecideFabric&&failed.map(row=>{
  const reason=reasons[row.reportId]??'';
  return <fieldset key={row.reportId} disabled={busy||Boolean(qualification?.writePaused)||(!fabric.materialReports&&fabric.warehouseCoverageCurrent===false)}>
   <legend>质量决定{fabric.materialReports&&` · ${'coveredReceipts' in row?summary(row.coveredReceipts):row.material}`}</legend>
   <label>原因及后续安排<textarea rows={2} maxLength={1000} value={reason} onChange={e=>setReasons({...reasons,[row.reportId]:e.target.value})}/></label>
   <div className="pattern-actions">{[false,true].map(allowUse=><Button key={String(allowUse)} variant={allowUse?'primary':'secondary'} disabled={!reason.trim()}
    onClick={()=>void onSave('/fabric-decision',{reportId:row.reportId,expectedDecisionId:row.decision?.decisionId??null,allowUse,note:reason})}>{allowUse?'允许继续使用':'先处理'}</Button>)}</div>
  </fieldset>;
 })}
 </details>;
}
