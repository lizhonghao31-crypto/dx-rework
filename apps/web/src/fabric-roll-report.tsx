import {useState} from 'react';
import {fabricDefects,fabricLoss,rollScore,rollTotals,inspectionSheetSchema,type InspectedRoll,type InspectionSheet} from '@dx-rework/contracts/bulk-preparation';
import './fabric-roll-report.css';
type Defect=typeof fabricDefects[number];
type DraftRoll={number:string;weight:string;expected:string;measured:string;width:string;remark:string;scores:Array<{key:Defect;score:string}>};
export type RollDraft={fabricNo:string;factoryNo:string;total:string;rows:DraftRoll[]};
const blank=():DraftRoll=>({number:'',weight:'',expected:'',measured:'',width:'',remark:'',scores:[]});
const text=(n:number|null|undefined)=>n==null?'':String(n);
const reading=(n:string)=>n.trim()?Number(n):null;
const toRoll=(r:DraftRoll):InspectedRoll=>({
 number:r.number,remark:r.remark,width:reading(r.width),weight:reading(r.weight),
 expected:Number(r.expected),measured:Number(r.measured),
 points:Object.fromEntries(r.scores.map(({key,score})=>[key,score.trim()?Number(score):NaN])),
});
export const measure=(n:number|null)=>n!=null&&Number.isFinite(n)?new Intl.NumberFormat('zh-CN',{maximumFractionDigits:6,useGrouping:false}).format(Math.abs(n)<1e-9?0:n):'—';
export const percent=(ratio:number|null)=>ratio!=null&&Number.isFinite(ratio)?(ratio*100).toFixed(2)+'%':'—';
export function openRollDraft(sheet?:InspectionSheet):RollDraft{
 return {fabricNo:sheet?.fabricNo??'',factoryNo:sheet?.factoryNo??'',total:text(sheet?.total),
  rows:sheet?.rolls.map(r=>({number:r.number,remark:r.remark,weight:text(r.weight),expected:text(r.expected),measured:text(r.measured),width:text(r.width),
   scores:fabricDefects.flatMap(key=>r.points[key]===undefined?[]:[{key,score:text(r.points[key])}])}))??[]};
}
export function readRollDraft(draft:RollDraft){
 if(!draft.rows.length&&!draft.total&&!draft.fabricNo&&!draft.factoryNo)return {};
 const invalid=draft.rows.findIndex(row=>[row.expected,row.measured].some(x=>!(Number(x)>0))||
  [row.weight,row.measured,row.expected,row.width,...row.scores.map(x=>x.score)].some(x=>x!==''&&!/^\d*\.?\d+$/.test(x.trim()))||
  row.scores.some(x=>!x.score.trim()));
 if(invalid>=0)return {problem:'请核对第 '+(invalid+1)+' 匹的客来长度、实收长度和已填的数值。'};
 if(!draft.rows.length)return {problem:'请加入本次抽检的布匹。'};
 const parsed=inspectionSheetSchema.safeParse({fabricNo:draft.fabricNo,factoryNo:draft.factoryNo,total:reading(draft.total),rolls:draft.rows.map(toRoll)});
 if(!parsed.success)return {problem:'请核对总匹数和逐匹明细，总匹数不能小于抽检匹数。'};
 return {worksheet:parsed.data};
}

export function FabricRollEditor({draft,change,supplier,styleNo,problem,note,children}:{
 draft:RollDraft;change:(d:RollDraft)=>void;supplier:string;styleNo:string;problem?:string|undefined;note:React.ReactNode;children:React.ReactNode;
}){
 const [index,select]=useState<number|null>(null);
 const rows=draft.rows,at=index??Math.max(rows.length-1,0);
 const row=rows[at];
 const update=(next:Partial<DraftRoll>)=>change({...draft,rows:rows.map((value,i)=>i===at?{...value,...next}:value)});
 const add=()=>{change({...draft,rows:[...rows,blank()]});select(rows.length);};
 const remove=()=>{change({...draft,rows:rows.filter((_,i)=>i!==at)});select(null);};
 const entries=rows.map(toRoll),totals=rollTotals(entries);
 const findNext=()=>fabricDefects.find(key=>!row?.scores.some(x=>x.key===key));
 const score=(i:number,next:Partial<DraftRoll['scores'][number]>)=>update({scores:row!.scores.map((v,j)=>i===j?{...v,...next}:v)});
 const tableTitle=['匹','重量 kg','客来 m','实收 m','布封 cm','总分','损耗'];
 return <div className={'fr-report'+(index!==null?' fr-active':'')}>
  <div className="fr-panel fr-top">
   <div className="fr-between"><strong>{supplier||'验布报告'}<small>{styleNo}</small></strong><b>检验 {rows.length} 匹</b></div>
   <div className="fr-fields fr-header">
    <label>布号<input value={draft.fabricNo} maxLength={200} placeholder="选填" onChange={e=>change({...draft,fabricNo:e.target.value})}/></label>
    <label>厂单号<input value={draft.factoryNo} maxLength={200} placeholder="选填" onChange={e=>change({...draft,factoryNo:e.target.value})}/></label>
    <label>总匹数<input inputMode="numeric" value={draft.total} placeholder="选填" onChange={e=>change({...draft,total:e.target.value})}/></label>
   </div>
   {rows.length>0&&<div className="fr-stats">{[
    ['客来重量',totals.weight===null?'—':measure(totals.weight)+' kg'],['客来长度',measure(totals.expected)+' m'],
    ['差距',measure(totals.difference)+' m'],['总分',measure(totals.score)],['平均损耗',problem?'—':percent(totals.average)]
   ].map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div>}
  </div>
  <div className="fr-body">
   <div className="fr-panel fr-samples"><div className="fr-table">
    <div className="fr-between"><strong>已检布匹</strong><button type="button" onClick={add}>＋ 添加一匹</button></div>
    {rows.length>0&&<div className="fr-tr fr-thead">{tableTitle.map(t=><span key={t}>{t}</span>)}</div>}
    {entries.map((r,i)=><button className="fr-tr" type="button" key={i} aria-label={'编辑第 '+(i+1)+' 匹'} aria-pressed={i===at} onClick={()=>select(i)}>
     <b>{r.number||i+1}</b><span>{measure(r.weight)}</span><span>{measure(r.expected)}</span><span>{measure(r.measured)}</span><span>{measure(r.width)}</span>
     <span>{measure(rollScore(r))}</span><span>{percent(fabricLoss(rollScore(r),r.measured))}</span>
    </button>)}
    <small>抽检实测不改变仓库收货数量。平均损耗按客来总长度计算。</small>
    </div>{note}
   </div>
   <div className="fr-panel fr-editor">
    {row&&<div className="fr-edit">
     <div className="fr-between"><strong>第 {at+1} 匹</strong><input aria-label="匹号" key={at} value={row.number} placeholder="匹号（选填）" maxLength={100} onChange={e=>update({number:e.target.value})}/><button type="button" onClick={remove}>移除本行</button></div>
     <div className="fr-fields">{([['weight','重量 kg'],['expected','客来 m'],['measured','实收 m'],['width','布封 cm']] as const).map(([key,title])=>
      <label key={key}>{title}<input aria-label={title} inputMode="decimal" value={row[key]} onChange={e=>update({[key]:e.target.value})}/></label>)}</div>
     <div className="fr-between"><strong>疵点扣分</strong><button type="button" disabled={!findNext()} onClick={()=>{const key=findNext();if(key)update({scores:[...row.scores,{key,score:''}]});}}>＋ 加疵点</button></div>
     {row.scores.map((item,i)=><div className="fr-defect" key={i}>
      <select aria-label={'疵点 '+(i+1)} value={item.key} onChange={e=>score(i,{key:e.target.value as Defect})}>{fabricDefects.filter(key=>key===item.key||!row.scores.some(x=>x.key===key)).map(key=><option key={key}>{key}</option>)}</select>
      <input aria-label={item.key+'分值'} inputMode="decimal" value={item.score} placeholder="分值" onChange={e=>score(i,{score:e.target.value})}/>
      <button type="button" aria-label={'删除'+item.key} onClick={()=>update({scores:row.scores.filter((_,j)=>i!==j)})}>删</button></div>)}
     <label>本匹备注<input value={row.remark} placeholder="选填" maxLength={1000} onChange={e=>update({remark:e.target.value})}/></label>
     <div className="fr-mobile"><button type="button" onClick={()=>select(null)}>返回清单</button><button type="button" onClick={add}>下一匹</button></div>
    </div>}
    <div className="fr-result">{problem&&<p role="alert">{problem}</p>}
    {children}</div>
   </div>
  </div>
 </div>;
}
