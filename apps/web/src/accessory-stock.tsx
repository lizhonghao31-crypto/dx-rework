import {TextInput} from '@astryxdesign/core/TextInput';
import {Button} from '@astryxdesign/core/Button';
import {useEffect,useState} from 'react';
import type {ProductionReadinessState,PurchasePlan,StockBalance,StockUse,WarehouseFabricStock} from '@dx-rework/contracts/production-readiness';
import {digitalRequest} from './digital-production-api.js';
import './accessory-stock.css';

export function StockPicker({plan,lines,onReserve,dirty}:{plan:PurchasePlan;lines:ProductionReadinessState['lines'];onReserve:(v:StockUse)=>void;dirty:()=>void}){
 const [inputs,set]=useState<Record<string,string>>({});
 const materials=plan.rows.flatMap(m=>m.stock?[{m,s:m.stock}]:[]);
 const selected=materials.flatMap(({m,s})=>s.lines.flatMap(l=>{
  const quantity=inputs[m.materialId+l.lineId];
  return quantity&&Number(quantity)>0?[{quantity,lineId:l.lineId,materialId:m.materialId}]:[];
 }));
 if(!materials.length)return null;
 return <section className="material-stock" aria-label="辅料库存">
  <div className="stock-tools"><strong>辅料库存</strong><small>确认后才留货，采购只补差额。</small>
   <Button type="button" variant="primary" label="确认用库存" isDisabled={!selected.length} onClick={()=>onReserve({basis:plan.basis,rows:selected})}/></div>
  {materials.map(({m,s})=><div className="stock-entry" key={m.materialId}>
   <div><strong>{m.name} · {m.color} {m.specification}</strong><b>可用 {s.free} {s.unit}</b>
    <small>需要 {s.need}{s.originalReceived&&<> · 原批已收 {s.originalReceived}</>} · 在途 {s.transit} · 已留 {s.held} · 净领 {s.issued} {s.unit} · 净领成本 ¥{s.cost}</small>
    {Number(s.over)>0&&<small role="status">已超领 {s.over} {s.unit}</small>}</div>
   {s.lines.map(l=>{
    const key=m.materialId+l.lineId,po=lines.find(p=>p.lineId===l.lineId);
    const limit=Math.min(Number(l.gap),Number(s.free));
    const update=(v:string)=>{dirty();set(old=>({...old,[key]:v}));};
    return <div key={key}><span>{po?.poNumber} {po?.color} · 缺 {l.gap} {s.unit}</span>
     {Number(l.gap)>0&&<><input type="number" min="0" step="any" inputMode="decimal" placeholder={s.unit}
      aria-label={m.name+' '+po?.poNumber+' 用库存'} value={inputs[key]??''} onChange={e=>update(e.target.value)}/>
      <Button type="button" variant="secondary" label={`用 ${limit} ${s.unit}`} isDisabled={!limit} onClick={()=>update(String(limit))}/></>}
    </div>;
   })}
  </div>)}
 </section>;
}

export function StockList({showFabric=false}:{showFabric?:boolean}){
 const [fabric,setFabric]=useState<WarehouseFabricStock[]>(),[fabricError,setFabricError]=useState('');
 const [list,set]=useState<StockBalance[]>(),[error,setError]=useState(''),[search,query]=useState(''),[version,refresh]=useState(0);
 useEffect(()=>{
  const cancel=new AbortController();
  setError('');set(undefined);
  void digitalRequest<StockBalance[]>('warehouse/stock','GET',undefined,undefined,{signal:cancel.signal})
   .then(rows=>{if(!cancel.signal.aborted)set(rows);})
   .catch(e=>{if(!cancel.signal.aborted)setError(e instanceof Error?e.message:'库存读取失败');});
  return ()=>cancel.abort();
 },[version]);
 useEffect(()=>{
  if(!showFabric)return;
  const cancel=new AbortController();
  setFabricError('');setFabric(undefined);
  void digitalRequest<WarehouseFabricStock[]>('warehouse/fabric-stock','GET',undefined,undefined,{signal:cancel.signal})
   .then(rows=>{if(!cancel.signal.aborted)setFabric(rows);})
   .catch(e=>{if(!cancel.signal.aborted)setFabricError(e instanceof Error?e.message:'本单面料读取失败');});
  return ()=>cancel.abort();
 },[version,showFabric]);
 const matches=(values:(string|null)[])=>values.join(' ').toLowerCase().includes(search.trim().toLowerCase());
 const fabrics=fabric?.filter(row=>matches([row.order,row.material,row.po,row.supplier]));
 const rows=list?.filter(row=>matches([row.name,row.color,row.specification,row.supplier,row.batch]));
 return <section className="material-stock" aria-label="物料库存">
  <div className="stock-tools"><strong>{showFabric?'物料库存':'辅料库存'}</strong><TextInput type="search" label="搜索库存" isLabelHidden
    containerClassName="stock-query" placeholder="品名、规格、供应商" value={search} onChange={query}/>
   <Button type="button" variant="secondary" label="刷新库存" onClick={()=>refresh(v=>v+1)}/></div>
  {showFabric&&<><h2>本单面料</h2>
   {fabricError?<p role="alert">{fabricError}</p>:!fabrics?<p>正在读取面料…</p>:!fabrics.length?<p>暂无匹配的本单面料</p>:
    fabrics.map((r,i)=><div className="stock-entry" key={i}>
     <div><strong>{r.material}</strong><b>在库 {r.remaining} {r.unit}</b></div>
     <small>{[r.order,r.po,r.supplier].filter(Boolean).join(' · ')}</small></div>)}
   <h2>辅料库存</h2></>}
  {error?<p role="alert">{error}</p>:!rows?<p>正在读取库存…</p>:!rows.length?<p>暂无匹配的辅料库存</p>:rows.map(r=>
   <div className="stock-entry" key={r.id}><div><strong>{r.name} · {r.color} {r.specification}</strong><b>可用 {r.free} {r.unit}</b>
    <span>在库 {r.onHand} · 已留 {r.held} · 净领 {r.issued} · 已退 {r.returned} {r.unit}</span></div>
    <small>{r.supplier} · 批次 {r.batch} · {new Date(r.receivedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</small></div>)}
 </section>;
}
