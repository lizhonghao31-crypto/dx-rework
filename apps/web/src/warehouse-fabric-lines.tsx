import {Button} from '@dx-rework/ui';
import type {BulkPreparationSheet,ShrinkSelection} from '@dx-rework/contracts/bulk-preparation';
import {quotationAmount,quotationExact} from '@dx-rework/contracts/digital-quotation';

// A receipt remains one physical lot. Group only the visible summary, never the report references.
export function warehouseFabricLines(sheet:BulkPreparationSheet){
 const groups=new Map<string,{name:string;materialId:string;lineId:string|null;scope:string;quantity:bigint;unit:string}>();
 for(const lot of sheet.fabric?.warehouseInspection?.lots??[]){
  const line=sheet.cutting.lines.find(row=>row.lineId===lot.lineId);
  const scope=lot.lineId?(line?.color?line.color+' PO':line?.poNumber||'指定 PO'):'全部 PO';
  const key=JSON.stringify([lot.materialId,lot.lineId,lot.quantity.unit]);
  const existing=groups.get(key);
  groups.set(key,{name:lot.name,materialId:lot.materialId,lineId:lot.lineId??null,scope,unit:lot.quantity.unit,
   quantity:(existing?.quantity??0n)+quotationExact(lot.quantity.quantity)});
 }
 return [...groups].map(([key,row])=>({...row,key,amount:quotationAmount(row.quantity)+' '+row.unit}));
}

export function WarehouseShrinkFabrics({sheet,busy,save}:{sheet:BulkPreparationSheet;busy?:boolean;save?:((selection:ShrinkSelection)=>void)|undefined}){
 const fabric=sheet.fabric,lines=warehouseFabricLines(sheet);
 const reports=fabric?.materialReports;
 return <section className="wh-form-soft wh-shrink-fabrics" aria-label="本单面料">
  <strong>本单面料</strong>
  {fabric?.warehouseInspection?.writePaused?<p>{fabric.warehouseInspection.writePaused}</p>:
   sheet.shrinkLines&&!fabric?.usable&&<p>其余面料到仓验布后再预缩。</p>}
  {lines.length?lines.map(row=>{
   const report=reports?.find(item=>item.coveredReceipts.some(lot=>lot.materialId===row.materialId&&(lot.lineId??null)===row.lineId));
   const line=sheet.shrinkLines?.find(item=>item.materialId===row.materialId&&item.lineId===row.lineId);
   const result=report?.decision?.allowUse?'允许使用':report?.result??'待验布';
   return <div key={row.key}><div><strong>{row.name} · {row.scope}</strong><small>{row.amount}{line&&' · '+result}</small></div>
    {line&&save&&!line.done?<Button type="button" variant="primary" disabled={busy} onClick={()=>save({materialId:line.materialId,lineId:line.lineId,reportId:line.reportId})}>预缩完成</Button>:
     <span data-usable={Boolean(report?.usable)}>{line?.done?'已预缩':result}</span>}</div>;
  }):reports?.length?reports.map(report=><div key={report.reportId}><strong>{report.material}</strong>
   <span data-usable={report.usable}>{report.decision?.allowUse?'允许使用':report.result}</span></div>):
   fabric?.report?<div><strong>{fabric.report.material}</strong><span data-usable={fabric.usable}>{fabric.decision?.allowUse?'允许使用':fabric.report.result??'检验中'}</span></div>:
   <div>{sheet.materials?.items.filter(item=>item.kind==='fabric').map(item=>item.name).join('、')||'暂无面料明细'}</div>}
 </section>;
}
