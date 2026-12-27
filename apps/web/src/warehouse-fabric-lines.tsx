import type {BulkPreparationSheet} from '@dx-rework/contracts/bulk-preparation';
import {quotationAmount,quotationExact} from '@dx-rework/contracts/digital-quotation';

// A receipt remains one physical lot. Group only the visible summary, never the report references.
export function warehouseFabricLines(sheet:BulkPreparationSheet){
 const groups=new Map<string,{name:string;materialId:string;scope:string;quantity:bigint;unit:string}>();
 for(const lot of sheet.fabric?.warehouseInspection?.lots??[]){
  const line=sheet.cutting.lines.find(row=>row.lineId===lot.lineId);
  const scope=lot.lineId?(line?.color?line.color+' PO':line?.poNumber||'指定 PO'):'全部 PO';
  const key=JSON.stringify([lot.materialId,lot.lineId,lot.quantity.unit]);
  const existing=groups.get(key);
  groups.set(key,{name:lot.name,materialId:lot.materialId,scope,unit:lot.quantity.unit,
   quantity:(existing?.quantity??0n)+quotationExact(lot.quantity.quantity)});
 }
 return [...groups].map(([key,row])=>({...row,key,amount:quotationAmount(row.quantity)+' '+row.unit}));
}

export function WarehouseShrinkFabrics({sheet}:{sheet:BulkPreparationSheet}){
 const fabric=sheet.fabric,lines=warehouseFabricLines(sheet);
 const reports=fabric?.materialReports;
 return <section className="wh-form-soft wh-shrink-fabrics" aria-label="本单面料">
  <strong>本单面料</strong>
  {lines.length?lines.map(row=>{
   const report=reports?.find(item=>item.coveredReceipts.some(lot=>lot.materialId===row.materialId));
   const result=report?.decision?.allowUse?'允许使用':report?.result??'待验布';
   return <div key={row.key}><div><strong>{row.name} · {row.scope}</strong><small>{row.amount}</small></div>
    <span data-usable={Boolean(report?.usable)}>{result}</span></div>;
  }):reports?.length?reports.map(report=><div key={report.reportId}><strong>{report.material}</strong>
   <span data-usable={report.usable}>{report.decision?.allowUse?'允许使用':report.result}</span></div>):
   fabric?.report?<div><strong>{fabric.report.material}</strong><span data-usable={fabric.usable}>{fabric.decision?.allowUse?'允许使用':fabric.report.result??'检验中'}</span></div>:
   <div>{sheet.materials?.items.filter(item=>item.kind==='fabric').map(item=>item.name).join('、')||'暂无面料明细'}</div>}
 </section>;
}
