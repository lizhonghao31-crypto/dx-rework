import './factory-handoffs.css';
import {WarehouseFormHeader,WarehouseFormGuard} from './warehouse-form.js';
import {WarehouseShrinkFabrics} from './warehouse-fabric-lines.js';
import {WarehouseShipping} from './warehouse-shipping.js';
import {canLeaveInternalPage} from './internal-navigation.js';
import {ProductionReadinessPanel} from './production-readiness-panel.js';
import {BulkPreparationRangeAction} from './production-readiness-range-action.js';
import {BulkMaterialsPanel} from './bulk-materials-panel.js';
import {BulkFabricPanel} from "./bulk-fabric-panel.js";
import {useTodoContentRead} from './todo-content-read.js';
import { digitalTaskDisplayStatus } from "./digital-workspace-copy.js";
import {WorkbenchAction} from "./workbench-action.js";
import { SearchableSelect } from "./search-select.js";
import { hasRequiredWarehouseRole } from "@dx-rework/contracts";
import "./digital-development-workspace.css";
import { useEffect,useRef,useState } from "react";
import { Button,Surface } from "@dx-rework/ui";
import type { BulkPreparationSheet } from "@dx-rework/contracts/bulk-preparation";
import { digitalRequest } from "./digital-production-api.js";
import { createClientRequestId } from "./client-request-id.js";
import { createWebUrls } from "../url-contract.js";
import { bulkCuttingDetailHref, productionWorkspaceDomainHref } from "./digital-detail-route.js";
import {TaskPlanTargets,BulkCuttingPlanTargets} from './task-plan-targets.js';
export function BulkPreparationPanel({orderId,patternWork=false,onClose,taskId,onChanged,readonly=false,warehouseMaterials=false,warehouseFabric=false,shrinkTarget}:{
 orderId:string;patternWork?:boolean;onClose:()=>void;taskId?:string;onChanged?:()=>void;readonly?:boolean;warehouseMaterials?:boolean;warehouseFabric?:boolean;shrinkTarget?:(node:HTMLElement|null)=>void;
}){
 const [sheet,setSheet]=useState<BulkPreparationSheet|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[people,setPeople]=useState<Array<{id:string;displayName:string;roles:string[]}>>([]);
 const [pattern,setPattern]=useState(''),[warehouse,setWarehouse]=useState(''),[cutting,setCutting]=useState('');
 const writing=useRef(false),pending=useRef<{payload:string;key:string}|null>(null),base=`orders/${orderId}/bulk-preparation`;
 const apply=(next:BulkPreparationSheet,afterSave=false)=>{setSheet(previous=>afterSave&&warehouseMaterials&&previous?.shipping&&!next.shipping&&previous.orderId===next.orderId&&
  previous.materials?.supplierId===next.materials?.supplierId?{...next,shipping:previous.shipping}:next);setPattern(next.dispatch.patternWorkerId??'');setWarehouse(next.dispatch.warehouseWorkerId??'');setCutting(next.dispatch.cuttingWorkerId??'');};
 useEffect(()=>{let live=true;void digitalRequest<BulkPreparationSheet>(warehouseMaterials?base+'?view=shipping':base).then(async next=>{if(!live)return;apply(next);if(!warehouseMaterials&&!warehouseFabric&&(next.canDispatchPattern||next.canDispatchWarehouse)){const list=await digitalRequest<typeof people>('access/candidates');if(live)setPeople(list);}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[base,warehouseMaterials,warehouseFabric]);
 const focusedLine=useRef<string|null>(null);
 useEffect(()=>{const query=new URLSearchParams(window.location.search),line=query.get("line"),key=`${orderId}:${line}`;if(query.getAll("line").length===1&&focusedLine.current!==key&&sheet?.cutting.lines.some(item=>item.lineId===line)){const frame=requestAnimationFrame(()=>{const target=document.getElementById(`bulk-po-line-${line}`);if(target){target.scrollIntoView({block:"center"});target.focus();focusedLine.current=key;}});return()=>cancelAnimationFrame(frame);}},[sheet,orderId]);
 const readTask=sheet?.tasks.find(task=>task.taskId===taskId);
 const readRef=useTodoContentRead({routeName:'digital_production_task',entityId:taskId??'',developmentRound:readTask?.routeVersion},Boolean(readTask&&sheet));
 const reference=sheet?.reference;
 const styleImageUrl=sheet&&reference&&reference.sourceRound!==null&&reference.instructionVersion!==null&&reference.sourceRound===sheet.sourceRound&&reference.instructionVersion===sheet.instructionVersion?reference.styleImageUrl:null;
 const saveWithReceipt=async(path:string,body:unknown,method='POST')=>{if(writing.current)return false;writing.current=true;setBusy(true);setError('');const payload=JSON.stringify([path,body]);if(pending.current?.payload!==payload)pending.current={payload,key:createClientRequestId()};try{apply(await digitalRequest<BulkPreparationSheet>(base+path,method,body,pending.current.key),true);pending.current=null;onChanged?.();return true;}catch(e){setError(e instanceof Error?e.message:'办理失败');return false;}finally{writing.current=false;setBusy(false);}};
 const save=async(path:string,body:unknown,method='POST')=>{await saveWithReceipt(path,body,method);};
 const select=(label:string,role:string,value:string,set:(v:string)=>void)=><label>{label}<SearchableSelect value={value} onChange={e=>set(e.target.value)}><option value="">待指派</option>{people.filter(p=>hasRequiredWarehouseRole(p.roles,role)).map(p=><option key={p.id} value={p.id}>{p.displayName}</option>)}</SearchableSelect></label>;
 if(warehouseFabric)return <Surface className="wh-form-sheet wh-fabric dx-designer-astryx">
  <WarehouseFormHeader title="面料验布" heading="验布报告" back="返回仓库" sheet={sheet} onClose={onClose} busy={busy}/>
  {error&&<p role="alert">{error}</p>}
  {sheet&&<>
   {sheet.fabric?<BulkFabricPanel key={`${sheet.fabric.report?.reportId}:${sheet.fabric.decision?.decisionId}`}
    initiallyOpen sheet={sheet} busy={busy} readonly={readonly} onSave={save}/>:<p>本单暂无验布资料。</p>}
  </>}
 </Surface>;
 if(warehouseMaterials)return <WarehouseShipping key={orderId} sheet={sheet?.orderId===orderId?sheet:null} busy={busy} error={error} readonly={readonly} onClose={onClose} save={saveWithReceipt}/>;
 const shrinkRows=sheet?.shrinkLines&&((task:NonNullable<typeof readTask>|undefined)=>
  <WarehouseShrinkFabrics sheet={sheet} busy={busy} save={!readonly&&task?.canExecute&&
   (task.state==='ready'||task.state==='pending'&&task.unmetConditions?.every(c=>c.condition==='materials_ready'))&&
   !sheet.fabric?.warehouseInspection?.writePaused?
    shrink=>void save('/complete',{preparationId:sheet.preparationId,kind:'预缩完成',shrink,expectedReadinessRevision:sheet.readiness?.revision}):undefined}/>);
 const preparation=<Surface className={patternWork||readTask?.taskKind==='bulk_pattern'?'bulk-preparation-reference handoff11-pattern':'bulk-preparation-reference'}><div className="pattern-actions">{!taskId&&<Button disabled={busy} onClick={onClose}>返回</Button>}<Button disabled={busy} onClick={()=>void (async()=>{if(await canLeaveInternalPage())await digitalRequest<BulkPreparationSheet>(base).then(apply).catch(e=>setError(e.message));})()}>刷新</Button></div><h2>{taskId?(readTask?.taskKind==='warehouse_preshrink'?'仓库预缩办理':'大货纸样与唛架办理'):'大货产前准备'}</h2>{!shrinkTarget&&error&&<p role="alert">{error}</p>}{sheet&&<>
 <div ref={shrinkTarget?undefined:readRef} className="bulk-preparation-reference-layout"><aside className="bulk-preparation-reference-source"><h3>{reference?.designStyleNo??"本轮订单资料"}</h3>{styleImageUrl?<a href={createWebUrls(import.meta.env.BASE_URL).pageUrl(styleImageUrl)} target="_blank" rel="noreferrer"><img src={createWebUrls(import.meta.env.BASE_URL).pageUrl(styleImageUrl)} alt={reference?.designStyleNo+"款图"}/></a>:<div className="bulk-preparation-picture-empty">暂无可见款图</div>}<dl><dt>客户</dt><dd>{reference?.customerCode??"未登记"}</dd><dt>采用开发轮次</dt><dd>{sheet.adoptedRound??"未登记"}</dd><dt>当前开发轮次</dt><dd>{sheet.sourceRound??"未登记"}</dd><dt>有效制单</dt><dd>{sheet.instructionValid?`版本 ${sheet.instructionVersion}`:sheet.instructionVersion?`版本 ${sheet.instructionVersion}（当前失效）`:"未发布"}</dd></dl></aside><section className="bulk-preparation-reference-conditions"><h3>生产准备</h3><div><span>客户样板：{sheet.customerConfirmed?"已确认":"未确认"}</span><span>原外发老板审批：{sheet.ownerApproved?"已批准":"未批准"}</span><span>有效制单：{sheet.instructionValid?`版本 ${sheet.instructionVersion}`:"待核对发布"}</span></div>
 {sheet.reasons.map(reason=><p key={reason}>{reason}</p>)}<p>预缩：{sheet.preshrink??'待明确'}。纸样、唛架与预缩全部满足后自动释放整款开裁。</p>
 <a href={productionWorkspaceDomainHref(`${createWebUrls(import.meta.env.BASE_URL).pageUrl('ui/digital-production')}?instruction=${orderId}${sheet.instructionVersion?`&instructionVersion=${sheet.instructionVersion}`:''}`,window.location.search)}>查看本轮制单</a></section><div className="bulk-preparation-reference-work">
 {!taskId&&<ProductionReadinessPanel resource={{kind:"order",id:orderId}} lines={sheet.cutting.lines} readonly={readonly} onChanged={()=>{void digitalRequest<BulkPreparationSheet>(base).then(apply).catch(e=>setError(e.message));onChanged?.();}}/>}
 {!readonly&&sheet.canDispatchPattern&&<fieldset disabled={busy}><h3>预派与交付</h3>{select('大货纸样师','pattern_room_worker',pattern,setPattern)}{!taskId&&sheet.canDispatchWarehouse&&<>{select('工艺收发仓管（选填）','warehouse_receiver',warehouse,setWarehouse)}{sheet.cutting.mode!=='outsourced'&&select('本厂裁床主办','cutting_worker',cutting,setCutting)}</>}<div className="pattern-actions">{[false,true].map(deliver=><Button key={String(deliver)} variant={deliver?"primary":"secondary"} disabled={deliver&&(!pattern||!sheet.preparationId)} onClick={()=>void save('/dispatch',{expectedVersion:sheet.dispatch.version,patternWorkerId:pattern||null,...(!taskId&&sheet.canDispatchWarehouse?{warehouseWorkerId:warehouse||null,cuttingWorkerId:cutting||null}:{}),deliverPattern:deliver},'PUT')}>{deliver?'纸样派工并交付':'保存预派'}</Button>)}</div><p>{sheet.fabric?'纸样和唛架默认合计 48 小时，验布放行后预缩默认 36 小时。':'预派纸样师不计时，原前置齐备后由文员派交开始48小时。'}</p></fieldset>}
 {!taskId&&<BulkMaterialsPanel sheet={sheet} busy={busy} readonly={readonly} save={saveWithReceipt}/>}
 {!taskId&&sheet.fabric&&<BulkFabricPanel key={`${sheet.fabric.report?.reportId}:${sheet.fabric.decision?.decisionId}`} sheet={sheet} busy={busy} readonly={readonly} onSave={save}/>}
 {sheet.tasks.filter(task=>!taskId||task.taskId===taskId).map(task=><section key={task.taskId}><h3>{task.label} · {digitalTaskDisplayStatus(task,readonly)}</h3><p>主办：{task.taskKind==='warehouse_preshrink'?'仓管':task.assigneeName??'待指派'} · 自身截止：{task.dueAt?new Date(task.dueAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):task.enteredAt?'未设置期限':'未计时'}</p>{!taskId&&<TaskPlanTargets task={task}/>} {['bulk_cutting','bulk_cutting_external'].includes(task.taskKind)?<p>{sheet.physicalCuttingReasons?.length?`纸样准备已衔接，实际开裁仍须核对：${sheet.physicalCuttingReasons.join('；')}`:'已具备开裁条件。请到裁床按 PO 核对实物并登记。'}</p>:task.taskKind==='warehouse_preshrink'&&shrinkRows?(!shrinkTarget&&shrinkRows(task)):!readonly&&task.canExecute&&task.state==='ready'&&<div className="pattern-actions">{(task.taskKind==='bulk_pattern'&&sheet.readiness?[]:task.taskKind==='bulk_pattern'?['纸样完成','唛架完成']:['预缩完成']).map(kind=><WorkbenchAction type="button" key={kind} disabled={busy||sheet.facts.some(f=>f.kind===kind)} onClick={()=>void save('/complete',{preparationId:sheet.preparationId,kind,...(sheet.readiness?{expectedReadinessRevision:sheet.readiness.revision}:{})})}>{kind}</WorkbenchAction>)}{task.taskKind==='bulk_pattern'&&sheet.readiness&&<BulkPreparationRangeAction direct={patternWork||Boolean(taskId)} sheet={sheet} busy={busy} onSaved={next=>{apply(next);onChanged?.();}}/>}</div>}</section>)}
 </div></div>
 {!taskId&&<><h3>整款实裁 · {sheet.cutting.mode==='outsourced'?'外厂裁':sheet.cutting.mode==='in_house'?'本厂裁':'待明确'}</h3><p>{sheet.cutting.completed?'全部PO已登记实裁':'全部PO实裁完成才放行裁后'}。外裁由当前主跟单登记；各PO责任时效以本单适用规则及真实开裁就绪记录为准。原裁床单图片要求保留。</p>
 {sheet.cutting.lines.map(line=><section key={line.lineId} id={`bulk-po-line-${line.lineId}`} tabIndex={-1}><h4>{line.poNumber??'待补PO'} · {line.formalStyleNo??line.temporaryStyleNo??'代用号'} · {line.color}</h4><p>下单：{line.orderQuantity} · 实裁：{line.actualCutCount??'未登记'} · 士啤片：{line.pieceCount??'未登记'}{line.actualCutCount!==null&&` · 实裁差异：${line.actualCutCount-line.orderQuantity}`}{line.corrected?' · 已按原授权更正':''}</p><BulkCuttingPlanTargets tasks={sheet.tasks} lineId={line.lineId}/>{line.cuttingOrderId&&<a href={bulkCuttingDetailHref(createWebUrls(import.meta.env.BASE_URL).pageUrl(`ui/cutting/orders/${line.cuttingOrderId}`),orderId,line.lineId,window.location.search)}>查看／登记原实裁</a>}</section>)}<p>允许加裁5%为说明，不改下单数量。</p>
 </>}<details className="bulk-preparation-identifiers"><summary>订单标识与任务时间</summary><dl><dt>母单标识</dt><dd>{orderId}</dd></dl>{sheet.tasks.filter(task=>!taskId||task.taskId===taskId).map(task=><section key={task.taskId}><h4>{task.label}</h4><dl><dt>任务标识</dt><dd>{task.taskId}</dd><dt>进入办理</dt><dd>{task.enteredAt?new Date(task.enteredAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'未记录'}</dd><dt>实际完成</dt><dd>{task.completedAt?new Date(task.completedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'未记录'}</dd></dl></section>)}</details><h3>本轮事实</h3>{sheet.facts.map(f=><p key={f.kind}>{f.kind} · {new Date(f.recordedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</p>)}</>}</Surface>;
 if(!shrinkTarget)return preparation;
 return <div ref={readRef}>
  <WarehouseFormGuard busy={busy}/>
  <WarehouseFormHeader title="预缩" heading="仓库预缩办理" sheet={sheet} onClose={onClose}/>
  {error&&<p role="alert">{error}</p>}
  {sheet&&(shrinkRows?shrinkRows(readTask):<WarehouseShrinkFabrics sheet={sheet}/>)}
  {readTask&&readTask.state!=='ready'&&!(shrinkRows&&readTask.state==='pending')&&<p>{readTask.label} · {digitalTaskDisplayStatus(readTask,readonly)}</p>}
  <div className="wh-form-submit" ref={shrinkTarget}/>
  <details className="wh-shrink-extra"><summary>产前资料与任务时间</summary>{preparation}</details>
 </div>;
}
