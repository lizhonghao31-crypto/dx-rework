import {CockpitPlanDates,frameworkResponsibility} from './cockpit-framework-nodes.js';
import {CockpitActualDates,CockpitTargetDifference} from './cockpit-fixed-schedule.js';
import {CockpitOrderDeletion} from './cockpit-order-deletion.js';
import {Button} from '@dx-rework/ui';
import {cockpitScheduleReason} from './cockpit-fixed-schedule.js';
import {useEffect,useState} from 'react';
import {type JourneyNode,type CockpitHomeResult,type CockpitHomeOrder} from '@dx-rework/contracts/digital-production-journey';
import {StatusBadge} from '@dx-rework/ui';
import {BusinessTable,Pagination} from '@dx-rework/ui/production';
import {CockpitPhoto} from './cockpit-photo-preview.js';
import {cockpitQuery,representativeCockpitNodes,nodeTerminationLabel,type CockpitContext} from './digital-journey-cockpit-model.js';
import {poDeliveryKindLabels,sortedCockpitPoLines} from './po-delivery-dates.js';
import {cockpitVisibleBlockers,cockpitNodeOwner} from './cockpit-node-rows.js';
import {CockpitHomeProgress,cockpitReceiptGap} from './cockpit-home-progress.js';
import {CockpitHomeRisks,cockpitHomeRisks} from './cockpit-home-risks.js';
import {CockpitBadge,CockpitButton,CockpitStack} from './cockpit-astryx.js';
import {CockpitReceiptDialog} from './cockpit-receipt-dialog.js';
import {CockpitHomeFactLinks} from './cockpit-home-fact-links.js';
import './cockpit-home.css';
import './cockpit-home-r5.css';

const stateLabels={closed:'已特殊结案',completed:'整单已完成',overdue:'逾期',due_soon:'临期',active:'进行中',not_started:'状态待核',cancelled:'已取消'};
function Task({node,lines,showBlocker=true}:{node:JourneyNode;lines:CockpitHomeOrder['lines'];showBlocker?:boolean}){
 const result=frameworkResponsibility(node,undefined);
 const stopped=nodeTerminationLabel(node);
 const status=stopped??(node.risks.includes('overdue')?'逾期':node.risks.includes('due_soon')?'临期':node.state==='blocked'?'受阻':node.state==='active'?'进行中':'等待前置');
 const owner=cockpitNodeOwner(node);
 const ownTask=node.records.some(record=>record.domain==='task'&&record.id===node.instanceId);
 const blocker=showBlocker?cockpitVisibleBlockers(node).find(item=>{
  if(item.label.startsWith('完成办理前'))return false;
  const matchesOwner=ownTask&&node.ownerStatus==='unassigned'&&!node.owner?.id&&owner==='未指派';
  return !(matchesOwner&&item.key==='assignee'&&!item.ownerId&&item.record?.domain==='task'&&item.record.id===node.instanceId);
 }):undefined;
 return <><span className="cockpit-home-task-heading"><strong>{node.label}</strong><StatusBadge tone={stopped?'neutral':node.risks.includes('overdue')?'danger':node.risks.includes('due_soon')?'warning':node.state==='active'?'info':'neutral'}>{status}</StatusBadge></span><small>{owner}</small><small className="cockpit-home-task-date"><span>计划</span><CockpitPlanDates node={node} lines={lines}/></small><small className="cockpit-home-task-date"><span>实际</span>{node.state==='completed'?<CockpitActualDates node={node} lines={lines} short/>:'未完成'}</small>{Boolean(node.fixedTargets?.length)&&<small><CockpitTargetDifference nodes={[node]} lines={lines}/> · {result.text}</small>}{blocker&&<small className="cockpit-home-blocker">{blocker.label}</small>}</>;
}
function HomePos({order}:{order:CockpitHomeOrder}){
 const [first,...rest]=sortedCockpitPoLines(order);
 if(!first)return <div className="cockpit-home-pos">—</div>;
 const row=(line:typeof first)=><div className="cockpit-home-po-line" key={line.id}>
  <strong>{line.po||'PO待补'} / {line.color} / {line.orderedQuantity.toLocaleString()}件</strong>
  <small>客户交期 <time>{order.poDeliveryDates?.find(date=>date.lineId===line.id)?.customerWarehouseArrivalDate??'—'}</time></small>
 </div>;
 return <div className="cockpit-home-pos">{row(first)}{rest.length>0&&<details className="cockpit-home-po-more">
  <summary>另 {rest.length} 个 PO</summary>
  {rest.map(row)}
 </details>}</div>;
}
export function CockpitHome({data,error,context,onChange,canDelete=false,onDeleted,paginationPending=false}:{paginationPending?:boolean;canDelete?:boolean;onDeleted?:(()=>void)|undefined;data:CockpitHomeResult|null;error:string;context:CockpitContext;onChange:(patch:Partial<CockpitContext>,preserve?:boolean)=>void}){
 const query=cockpitQuery(context),[riskSelection,setRiskSelection]=useState<{id:string;query:string}|null>(null);
 const [receiptSelection,setReceiptSelection]=useState<{id:string;query:string;trigger:HTMLButtonElement}|null>(null);
 const [selecting,setSelecting]=useState(false),[selected,setSelected]=useState<string[]>([]),[deleting,setDeleting]=useState<string[]|null>(null);
 const pageIds=data?.items.map(item=>item.id)??[];
 const toggle=(id:string)=>setSelected(items=>items.includes(id)?items.filter(value=>value!==id):items.length<200?[...items,id]:items);
 const riskOrder=riskSelection?.query===query?data?.items.find(order=>order.id===riskSelection.id):undefined;
 const receiptOrder=receiptSelection?.query===query?data?.items.find(order=>order.orderId===receiptSelection.id):undefined;
 useEffect(()=>{if(!receiptOrder)setReceiptSelection(null);},[receiptOrder]);
 useEffect(()=>{if(!riskOrder)setRiskSelection(null);},[riskOrder]);
 const enter=(order:CockpitHomeOrder,node?:JourneyNode)=>onChange({selected:order.id,...(node?{round:undefined,expanded:node.stage,focus:node.instanceId,row:undefined}:context.stage?{round:undefined,expanded:context.stage,focus:undefined,row:undefined}:{})},true);
 return <section className="dx-production-panel journey-orders cockpit-home" aria-label="订单列表" aria-busy={!data&&!error}>
  <div className="journey-section-title"><h2>订单总览</h2>{canDelete&&!selecting&&<CockpitButton variant="secondary" onClick={()=>setSelecting(true)}>批量删除</CockpitButton>}</div>
  {canDelete&&selecting&&<div className="cockpit-delete-toolbar"><strong>已选 {selected.length} 单</strong><button className="journey-text-action" onClick={()=>setSelected([])}>清空选择</button><span className="spacer"/><Button variant="secondary" onClick={()=>{setSelecting(false);setSelected([]);}}>退出选择</Button><Button className="cockpit-delete-danger" disabled={!selected.length} onClick={()=>setDeleting([...selected])}>删除所选（{selected.length}）</Button></div>}
  <div className="cockpit-home-scroll" role="region" aria-label="订单列表，可横向滚动查看全部列" tabIndex={0}><BusinessTable>
   <colgroup>{canDelete&&selecting&&<col style={{width:32}}/>}<col style={{width:'8%'}}/><col style={{width:'6%'}}/><col style={{width:'16%'}}/><col style={{width:'10%'}}/><col style={{width:'15%'}}/><col style={{width:'16%'}}/><col style={{width:'14%'}}/><col style={{width:'15%'}}/>{canDelete&&<col style={{width:32}}/>}</colgroup>
   <thead><tr>{canDelete&&selecting&&<th><input type="checkbox" aria-label="选择本页订单" checked={pageIds.length>0&&pageIds.every(id=>selected.includes(id))} onChange={event=>setSelected(items=>event.target.checked?[...new Set([...items,...pageIds])].slice(0,200):items.filter(id=>!pageIds.includes(id)))}/></th>}<th>整单状态</th><th>款图</th><th>订单 / 款名</th><th className="cockpit-home-quantity"><span>客户</span><span>下单数量</span></th><th>PO 与日期</th><th>当前任务 / 风险</th><th scope="col" className="cockpit-home-progress-heading">交货日期</th><th>其它信息</th>{canDelete&&<th aria-label="订单操作"/>}</tr></thead>
   <tbody>{data?.items.map(order=>{
    const display=order.display,closed=display?.mainState==='completed',node=closed?undefined:representativeCockpitNodes(order,context)[0],risks=cockpitHomeRisks(order,context),delivery=closed||node?undefined:risks.deliveries[0],gap=cockpitReceiptGap(order);
    const scheduleReason=cockpitScheduleReason(order);
    const other=risks.total-(node&&risks.nodes.some(row=>row.instanceId===node.instanceId)?1:0)-(delivery?1:0);
    return <tr key={order.id} data-order-id={order.id} className={selecting&&selected.includes(order.id)?"is-delete-selected":undefined}>
     {canDelete&&selecting&&<td><input type="checkbox" aria-label={`选择${order.designStyleNo}`} checked={selected.includes(order.id)} onChange={()=>toggle(order.id)}/></td>}
     <td className={`cockpit-home-order-state is-${display?.mainState??'unknown'}`}><span>{display?stateLabels[display.mainState]:'—'}</span>{scheduleReason&&<small className={"cockpit-schedule-reason is-"+scheduleReason.tone} title={scheduleReason.text}>{scheduleReason.text}</small>}</td>
     <td><CockpitPhoto src={order.styleImageUrl} label={order.designStyleNo} className="cockpit-home-photo"/></td>
     <td><CockpitStack className="cockpit-home-order-title"><button type="button" className="journey-order-select" data-cockpit-focus={`home-order:${order.id}`} onClick={()=>enter(order)}>{order.styleName||order.designStyleNo}</button><CockpitBadge className="cockpit-home-type">{order.orderId?'已下单':'纯开发'}</CockpitBadge></CockpitStack>{order.styleName&&order.styleName!==order.designStyleNo&&<small className="cockpit-home-style" title={order.designStyleNo}>{order.designStyleNo}</small>}<small>{order.identity?.businessNumber||order.orderId?`订单ID：${order.identity?.businessNumber??'—'}`:'尚未下单'} {order.orderRush&&<CockpitBadge tone="danger">急单</CockpitBadge>}</small><small className="cockpit-home-person" title={order.merchandisers.map(person=>person.name??'姓名未登记').join(' / ')}>跟单：{order.merchandisers.map(person=>person.name??'姓名未登记').join(' / ')||'未指派'}</small></td>
     <td className="cockpit-home-quantity"><div className="cockpit-home-client"><span className="cockpit-home-customer">{order.customer??'—'}</span><strong aria-label="下单数量">{order.orderId&&order.lines.length?`${order.lines.reduce((sum,line)=>sum+line.orderedQuantity,0).toLocaleString()}件`:'—'}</strong></div></td>
     <td><HomePos key={query} order={order}/></td>
     <td className="cockpit-home-task-cell">{node?<button type="button" className="cockpit-home-task" onClick={()=>enter(order,node)}><Task node={node} lines={order.lines} showBlocker={!gap?.gap}/></button>:<span>{closed?'已完成':display?'暂无在办节点':'—'}</span>}
      {delivery&&<div className="cockpit-home-delivery"><span title={`${delivery.poNumber||'PO待补'} / ${delivery.color}`}>{delivery.poNumber||'PO待补'} / {delivery.color}</span><span>{poDeliveryKindLabels[delivery.kind]} <time>{delivery.date}</time></span><StatusBadge tone={delivery.risk==='overdue'?'danger':'warning'}>{delivery.risk==='overdue'?'约定日期已过':'今天到期'}</StatusBadge></div>}
      {risks.total>0&&data&&<button type="button" className="journey-text-action cockpit-home-risk-trigger" aria-label={`查看${order.designStyleNo}的全部${risks.total}项风险`} onClick={()=>setRiskSelection({id:order.id,query})}>{other>0?`${node||delivery?'另':'查看'} ${other} 项风险`:'查看风险'}</button>}
     </td>
     <td><CockpitHomeProgress order={order}/></td><td className="cockpit-home-facts-cell"><CockpitHomeFactLinks order={order} context={context} onReceipts={event=>{if(order.orderId)setReceiptSelection({id:order.orderId,query,trigger:event.currentTarget});}}/></td>
     {canDelete&&<td><details className="cockpit-delete-menu"><summary aria-label={`${order.designStyleNo}操作`}>⋯</summary><button onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");setDeleting([order.id]);}}>删除整单</button></details></td>}
    </tr>;
   })}</tbody>
  </BusinessTable></div>
  {!data&&!error&&<p role="status">正在读取订单…</p>}{data?.items.length===0&&data.total===0&&!data.freshness&&<p role="status">当前授权和筛选范围没有订单。</p>}
  {(!data?.freshness||data.freshness.detailsOnly)&&<Pagination page={context.page} pageSize={15} total={paginationPending?null:data?.total??null} onPage={page=>onChange({page})}/>}
  {canDelete&&deleting&&<CockpitOrderDeletion ids={deleting} onClose={()=>setDeleting(null)} onCommitted={()=>{setSelected([]);onDeleted?.();}}/>}
  {receiptOrder?.orderId&&receiptSelection&&<CockpitReceiptDialog key={receiptOrder.orderId} orderId={receiptOrder.orderId} returnFocus={receiptSelection.trigger} label={[receiptOrder.styleName||receiptOrder.designStyleNo,receiptOrder.identity?.businessNumber].filter(Boolean).join(' · ')} onClose={()=>setReceiptSelection(null)}/>}
  {riskOrder&&<CockpitHomeRisks order={riskOrder} context={context} onClose={()=>setRiskSelection(null)} onNode={node=>{setRiskSelection(null);enter(riskOrder,node);}} onOrder={()=>{setRiskSelection(null);enter(riskOrder);}}/>}
 </section>;
}
