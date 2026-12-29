import {useState} from 'react';
import {z} from 'zod';
import type {OrderJourney,JourneyNode} from '@dx-rework/contracts/digital-production-journey';
import type {ScheduleCompletionEstimate,ScheduleScopeProgress} from '@dx-rework/contracts';
import {forecastEndDay,cockpitDuration,cockpitScopeProgress,CockpitScopeForecast} from './cockpit-fixed-schedule.js';
import './po-forecast.css';

import {digitalPoKey} from '@dx-rework/contracts/digital-production';

const dayMs=86400000;
const stamp=z.iso.datetime({offset:true});
function day(value:string|null|undefined,exclusive=false){
 if(!value||!stamp.safeParse(value).success||!Number.isFinite(Date.parse(value)))return null;
 return forecastEndDay(value,exclusive)??new Date(Date.parse(value)+8*3600000).toISOString().slice(0,10);
}
function short(date:string,year?:string){return date.slice(0,4)===year?date.slice(5):date;}
/** PO dates are Beijing calendar days. A lower bound proves lateness, never punctuality. */
export function deliveryOutlook(value:ScheduleCompletionEstimate|undefined,goal:string|null,exclusive=value?.exclusive===true){
 const lower=value?.kind==='lower_bound',actual=value?.kind==='actual';
 const first=day(value?.earliest,exclusive&&!actual),last=lower?null:day(value?.latest,(value?.latestExclusive??exclusive)&&!actual);
 const empty={date:'待核',risk:'待核',tone:'muted',reason:'缺少这条 PO 的排期依据'};
 if(value?.kind==='terminated')return {...empty,date:'—',risk:'已终止',reason:'已停止计时'};
 if(!first||!value||value.kind==='unknown'||(!lower&&(!last||Date.parse(value.latest!)<Date.parse(value.earliest!))))return empty;
 const year=goal?.slice(0,4)??first.slice(0,4);
 const date=(actual?'已完成 ':'')+short(first,year)+(lower?' 起':last&&last!==first?' 至 '+short(last,year):'');
 if(!goal||!z.iso.date().safeParse(goal).success)return {...empty,date,reason:'客户交期未登记'};
 const delta=(Date.parse(first)-Date.parse(goal))/dayMs;
 if(delta>0)return {date,risk:(actual?'晚 ':lower?'至少晚 ':'预计晚 ')+delta+' 天',tone:'late',reason:actual?'按实际完成日计算':'已超过客户交期'};
 if(!last||last>goal)return {date,risk:lower?'跟进中':'有风险',tone:'warn',reason:lower?'按当前进度顺延，完成后自动更新':'预计时间可能超出客户交期'};
 return {date,risk:actual?'按期完成':'预计按期',tone:'ok',reason:actual?'已完成':'预计能赶上客户交期'};
}

type Line=OrderJourney['lines'][number];
function poView(order:OrderJourney,line:Line){
 const dates=order.poDeliveryDates?.find(item=>item.lineId===line.id);
 const scopes=order.fixedSchedule?.scopes.filter(item=>item.lineId===line.id)??[];
 const scope=scopes.length===1?scopes[0]:undefined;
 const plan=scope&&order.fixedSchedule?.framework?.scopes.find(s=>s.scopeRef===scope.scopeRef&&s.lineId===line.id);
 const milestone=plan?.milestones.find(m=>m.key==='planned_shipment');
 const customer=dates?.customerDeliveryDate??plan?.customerDate??null;
 const nodes=order.stages.flatMap(s=>s.nodes).filter(n=>n.current&&n.state!=='unavailable');
 const records=scope?scope.nodes.flatMap(item=>{
  const node=nodes.find(n=>n.fixedTargets?.some(t=>t.lineId===line.id&&t.scopeRef===scope.scopeRef&&t.progress.id===item.id&&t.progress.targetRevision===item.targetRevision));
  return node?[{node,item}]:[];
 }):[];
 const delayed=records.filter(({item})=>!item.businessCompleted&&item.ownSla.state==='overdue')
  .sort((a,b)=>(b.item.ownSla.overdueMinutes?.minimum??0)-(a.item.ownSla.overdueMinutes?.minimum??0))[0];
 const projected=scope?.completionEstimate;
 const result=deliveryOutlook(projected,customer);
 const delay=delayed?.item.ownSla.overdueMinutes?.minimum;
 const missing=result.date==='待核'&&records.find(({item})=>!item.availabilityBound&&item.coverage.length&&item.coverage[0]!=='必要前序可交时间待核');
 const reason=missing?missing.node.label+'：'+missing.item.coverage[0]
  :result.date==='待核'?(milestone?.coverage[0]??scope?.coverage[0]??result.reason)
  :delayed&&scope?.state!=='terminated'?delayed.node.label+'已超时'+(delay?' '+cockpitDuration(delay):''):result.reason;
 const status=delayed&&result.tone!=='late'&&scope?.state!=='terminated'?{risk:delayed.node.label+'超时',tone:'warn'}:result;
 return {line,scope,records,dates,customer,delayed,changes:plan?.adjustments??[],...result,...status,why:reason};
}

function timeLabel(at:string|null|undefined,exclusive=false){
 const end=at&&forecastEndDay(at,exclusive);if(end)return end+' 当日结束前';
 return day(at)?new Date(Date.parse(at!)+28800000).toISOString().slice(0,16).replace('T',' '):'未记录';
}
function workStatus(record:ReturnType<typeof poView>['records'][number],records:ReturnType<typeof poView>['records']){
 const {item,node}=record;
 const delay=item.ownSla.state==='overdue'?'超时 '+cockpitDuration(item.ownSla.overdueMinutes?.minimum):'';
 if(item.businessCompleted){
  const inspection=item.id.replace(/^(bulk_(?:return|factory)_washing):/,'$1_inspection:');
  const inspecting=inspection!==item.id&&records.some(r=>r.item.id===inspection&&!r.item.businessCompleted&&r.node.nativeWindows?.some(w=>!w.complete));
  return (inspecting?'已洗回，待检查':'已完成')+(delay?' · 曾'+delay:'');
 }
 return delay||(node.enteredAt?'进行中':'未开始');
}
function ForecastDetail({scope}:{scope:ScheduleScopeProgress|undefined}){
 if(!scope)return null;
 const margin=cockpitScopeProgress(scope);
 const details=<div className="po11-meta"><span className={'cockpit-target-difference is-'+margin.tone}>{scope.completionEstimate?.kind==='lower_bound'&&margin.text==='进度待核'?'按当前进度顺延':margin.text}</span><CockpitScopeForecast scope={scope}/></div>;
 if(scope.completionEstimate?.kind==='lower_bound')return <details className="po11-more"><summary>时间明细</summary>{details}</details>;
 return details;
}
export function PoForecast({order,lines,onNode}:{order:OrderJourney;lines:Line[];onNode?:((node:JourneyNode)=>void)|undefined}){
 const [selected,setSelected]=useState(''),[tab,change]=useState('交期预测');
 const rows=lines.map(line=>poView(order,line));
 const current=rows.find(r=>r.line.id===selected)??rows.find(r=>r.delayed)??rows[0];
 if(!current)return null;

 const changes=current.changes.flatMap(change=>{
  const found=current.records.find(({item})=>item.id===change.workId);
  return found?[{...found,change}]:[];
 });
 const timing=tab==='各工序用时';
 return <section className="po11" aria-label="交期预测">
  <div className="po11-heading"><b>{order.designStyleNo} {order.styleName}</b><small>{timeLabel(order.fixedSchedule?.asOf)} 更新 · 共 {rows.length} 个 PO</small></div>
  <nav aria-label="本单时效">{['交期预测','各工序用时','时效调整记录'].map(key=><button type="button" key={key} aria-pressed={tab===key} onClick={()=>change(key)}>{key}</button>)}</nav>
  {tab==='交期预测'?<>
   <div className="journey-po-order-facts po11-body" aria-label="实际下单与逐PO交期">
    <table><thead><tr className="po11-grid po11-label"><th>PO / 颜色</th><th>客户交期</th><th>预计出货</th><th>交期风险</th><th>原因</th></tr></thead>
    <tbody>{rows.map(row=>{
     const {line,customer,dates}=row;
     const style=line.formalStyleNo||line.temporaryStyleNo||order.designStyleNo;
     return <tr id={'po-date-'+line.id} key={line.id} className="po11-grid po11-line">
      <td data-label="PO / 款号"><button type="button" aria-pressed={line.id===current.line.id} onClick={()=>setSelected(line.id)}>{line.po||'待补 PO'} / {line.color}</button>
       <small>{digitalPoKey(line.po||'')!==digitalPoKey(style)&&style+' · '}{line.orderedQuantity.toLocaleString()} 件</small></td>
      <td><span className="po11-mobile">客户交期 </span>{customer||'未登记'}<small>工厂 {dates?.factoryDeliveryDate??'未登记'}</small></td>
      <td><span className="po11-mobile">预计出货 </span><b>{row.date}</b></td>
      <td className="po11-state"><span className={'po11-badge '+row.tone}>{row.risk}</span></td>
      <td className="po11-why">{row.why}<ForecastDetail scope={row.scope}/></td>
     </tr>;
    })}</tbody></table>
   </div>
   <div className="po11-note"><b>{current.line.color} · {current.line.po}</b>
    <p className={current.delayed?'hold':''}>{current.why}{current.delayed&&current.date!=='待核'?'，预计出货 '+current.date+'。实际完成后自动更新。':''}</p>
    {current.delayed&&onNode&&<button type="button" onClick={()=>onNode(current.delayed!.node)}>查看{current.delayed.node.label}记录</button>}
    <button type="button" onClick={()=>change('各工序用时')}>查看工序用时 →</button>
   </div>
  </>:<div className="po11-note">
   <select aria-label="查看 PO" value={current.line.id} onChange={e=>setSelected(e.currentTarget.value)}>{lines.map(line=><option key={line.id} value={line.id}>{line.po} · {line.color}</option>)}</select>
   {!(timing?current.records:changes).length&&<p>{tab==='各工序用时'?'暂无可查看的工序记录':'暂无可查看的时效调整'}</p>}
   {timing&&current.records.map(({item,node})=><div className="po11-row" key={item.id}>
    {onNode?<button type="button" onClick={()=>onNode(node)}>{node.label}</button>:<b>{node.label}</b>}
    <span>开始 {timeLabel(node.enteredAt)}</span>
     <span>{item.businessCompleted?'完成 '+(item.goalDelta.actual.precision==='date'?item.goalDelta.actual.date:timeLabel(item.goalDelta.actual.precision==='instant'?item.goalDelta.actual.at:null)):'预计 '+timeLabel(item.availabilityBound?.earliest,item.availabilityBound?.exclusive)}</span>
     <span>{workStatus({item,node},current.records)}</span>
   </div>)}
   {!timing&&changes.map(({change,node})=><div className="po11-row" key={change.revision+'-'+change.workId}>
    <b>{node.label}</b><span>调整于 {timeLabel(change.effectiveAt)}</span>
    <span>原目标 {timeLabel(change.before)}</span><span>调整后 {timeLabel(change.after)}</span>
   </div>)}
  </div>}
 </section>;
}
