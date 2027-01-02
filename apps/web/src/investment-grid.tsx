import type {PreparationMaterialFact,ProductionReadinessState} from '@dx-rework/contracts/production-readiness';
import {Button} from '@dx-rework/ui';

export type PurchaseInputs=Record<string,{quantity:string;unit:string;lineId:string}>;
type Quantity=PreparationMaterialFact['quantities'][number];
type Material=NonNullable<PreparationMaterialFact['handoverMaterials']>[number];
export const poText=(line:{color:string;poNumber?:string|null})=>[line.poNumber,line.color].filter(Boolean).join(' · ');

// Only preorders explicitly identify the requested purchase amount. A garment
// sample quantity cannot become a bulk order merely because it is numeric.
export function investmentRows(handover:PreparationMaterialFact,prior:PreparationMaterialFact|undefined,
 lines:ProductionReadinessState['lines'],values:PurchaseInputs,plan?:ProductionReadinessState['purchasePlan']){
 return (handover.handoverMaterials??[]).flatMap((m:Material)=>{
  const id=m.materialId;
  if(!id||!handover.investmentScopeBasis?.materialIds.includes(id))return [];
  const existing=prior?.quantities.filter(row=>row.materialId===id)??[];
  const eligible=lines.filter(l=>m.productionLineIds?m.productionLineIds.includes(l.lineId):!m.garmentColor||l.color===m.garmentColor);
  const demand=handover.preorderApplicability?.quantityDemand?.[id];
  const unit=demand?.unit||m.quantityUnit||existing[0]?.unit||'';
  const known=demand?.requested??(handover.investmentScopeBasis.preorder&&m.quantityUnit?m.quantity.trim():'');
  const total=existing.reduce((n,q)=>n+Math.round(q.quantity*1e6),0);
  const reliable=Boolean(unit)&&existing.every(q=>q.unit===unit&&Number.isSafeInteger(Math.round(q.quantity*1e6))&&
   Math.round(q.quantity*1e6)/1e6===q.quantity)&&Number.isSafeInteger(total);
  const remaining=reliable&&/^\d+(?:\.\d{1,6})?$/.test(known)&&Number(known)>0&&Number(known)<=10000000?
   Math.max(0,Math.round(Number(known)*1e6)-total)/1e6:null;
  const item=plan?.rows.find(r=>r.materialId===id);
  function defaultScope(){
   if(plan?.mode==='advance'&&item){
    const ids=item.advanceLineIds;
    return ids?ids.length===1?ids[0]!:'choose':'';
   }
   if(plan?.mode==='formal'&&item){
    if(item.purchaseScope==='shared')return '';
    if(item.purchaseScope==='po'){
     const open=item.lines.filter(l=>l.remaining!=='0');
     return open.length===1?open[0]!.lineId:item.lines.length===1?item.lines[0]!.lineId:'choose';
    }
    if(item.lines.length===lines.length)return '';
    return item.lines.length===1?item.lines[0]!.lineId:'choose';
   }
   return existing.length===1?existing[0]!.lineId??'':
    existing.length>1?'choose':m.productionLineIds&&eligible.length<lines.length?eligible.length===1?eligible[0]!.lineId:'choose':m.garmentColor&&eligible.length===1?eligible[0]!.lineId:'';
  }
  const value=values[id]??{quantity:'',unit,lineId:defaultScope()};
  return [{id,m,allLines:lines.length,eligible,value,remaining,unit,total:reliable?String(total/1e6)+unit:existing.map(q=>q.quantity+q.unit).join('、')||'—'}];
 });
}
type Rows=ReturnType<typeof investmentRows>;
export function enteredPurchases(rows:Rows){
 const selected:Quantity[]=[];
 for(const {id,m,value} of rows){
  if(!value.quantity.trim())continue;
  if(!value.unit.trim()||value.lineId==='choose'||!(Number(value.quantity)>0)||Number(value.quantity)>10000000)return null;
  selected.push({materialId:id,name:m.name,lineId:value.lineId||null,unit:value.unit,quantity:Number(value.quantity)});
 }
 return selected;
}
export function InvestmentGrid({rows,change,readonly}:{rows:Rows;change:(next:PurchaseInputs)=>void;readonly:boolean}){
 const fillable=rows.filter(row=>row.remaining&&row.value.lineId!=='choose'&&!row.value.quantity);
 return <section className="purchase-grid" aria-label="交接物料明细">
  {!readonly&&<div><strong>只填本次新投，没投的留空</strong>{fillable.length>0&&
   <Button type="button" variant="secondary" onClick={()=>change(Object.fromEntries(fillable.map(row=>
    [row.id,{...row.value,quantity:String(row.remaining)}])))}>填入可确认余量</Button>}</div>}
  {rows.map(({id,m,allLines,eligible,value,unit,remaining,total})=>{
   const update=(patch:Partial<typeof value>)=>change({[id]:{...value,...patch}});
   return <div key={id} className="purchase-line">
    <div><strong>{m.name}</strong><small>{[m.specification,m.color,m.supplier].filter(Boolean).join(' · ')}</small>
     <span>已投 {total}{remaining!==null?' · 还需 '+remaining+unit:''}</span>
     {!readonly&&remaining!==null&&Number(value.quantity)>remaining&&<small role="status">本批超过余量，请核对数量</small>}</div>
    {!readonly&&<>
     {eligible.length>0?<label>采购范围<select value={value.lineId} onChange={e=>update({lineId:e.target.value})}>
      {value.lineId==='choose'&&<option value="choose">请选择 PO</option>}{(!m.productionLineIds||m.productionLineIds.length===allLines)&&<option value="">共享物料</option>}
      {eligible.map(l=><option key={l.lineId} value={l.lineId}>{poText(l)}</option>)}</select></label>:<span>整款</span>}
     <label>{m.name} · 本次投量<input inputMode="decimal" type="number" min="0" step="any" value={value.quantity} onChange={e=>update({quantity:e.target.value})}/></label>
     {unit?<span>{unit}</span>:<label>单位<input maxLength={20} value={value.unit} onChange={e=>update({unit:e.target.value})}/></label>}
    </>}
   </div>;
  })}
 </section>;
}
