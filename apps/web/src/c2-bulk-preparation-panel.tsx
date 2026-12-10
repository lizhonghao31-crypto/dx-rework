import {createWebUrls} from "../url-contract.js";
import {C2CuttingReadinessPanel} from "./c2-cutting-readiness-panel.js";
import {useCallback,useState,type FormEvent} from "react";
import {Button,Surface} from "@dx-rework/ui";
import {Shell} from "./components.js";
import {useOriginalReadback} from "./first-development-board-work.js";

type Range={kind:"纸样完成"|"唛架完成";version:number;lineIds:string[];complete:boolean;pendingMaterialIds:string[];note:string};
type AccessoryWork={materials:{id:string;name:string;specification:string}[];ready:boolean;revision:string;ranges:Range[]};
type View={accessoryWork?:AccessoryWork;nativeCuttingReadiness?:boolean;orderId:string;version:number;order:{designStyleNo:string;lines:{lineId:string;poNumber:string|null;quantity:number}[]};
 preshrink:string;sizeTable:{unit:string;sizes:string[];measurements:{id:string;name:string;values:string[]}[]};
 dispatch:{version:number;patternWorkerId:string;cuttingWorkerId:string|null}|null;canDispatch:boolean;canAllocateCutting:boolean;
 facts:string[];mine:string|null;work:{taskId:string;kind:string;state:string;assigneeId:string}[];
 people:{id:string;name:string;role:string}[]};
const urls=createWebUrls(import.meta.env.BASE_URL);
const data=(orderId:string)=>"digital-production/orders/"+orderId+"/bulk-preparation/";
const text=(f:FormData,k:string)=>String(f.get(k)??"").trim();
export function C2BulkDispatchPanel({orderId}:{orderId:string}){
 const validate=useCallback((v:View)=>v.orderId===orderId,[orderId]);
 const path=data(orderId)+"dispatch";
 const ctl=useOriginalReadback(path,path,validate,"PUT"), view=ctl.view;
 function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(!view)return;
  const f=new FormData(e.currentTarget);
  const next={instructionVersion:view.version,expectedVersion:view.dispatch?.version??0,patternWorkerId:text(f,"pattern"),
   cuttingWorkerId:view.canAllocateCutting?text(f,"cutting")||null:view.dispatch?.cuttingWorkerId??null};
  void ctl.submit(next,value=>value.dispatch?.patternWorkerId===next.patternWorkerId&&value.dispatch?.cuttingWorkerId===next.cuttingWorkerId);
 }
 return <section aria-label="预派与交付">
  <h4>预派与交付</h4>{ctl.error&&<p role="alert">{ctl.error}</p>}
  {(ctl.pending||ctl.error)&&<Button type="button" disabled={ctl.busy} onClick={()=>void ctl.submit()}>重新核对原派交</Button>}
  {view?.dispatch&&<p role="status">本制单纸样已派交 · {view.preshrink}</p>}
  {view?.canDispatch&&<form key={view.dispatch?.version??0} onSubmit={submit}>
   <fieldset disabled={ctl.busy||ctl.pending}><legend>本版原岗位</legend>
    <label>大货纸样师 <select name="pattern" aria-label="大货纸样师" defaultValue={view.dispatch?.patternWorkerId??""} required><option value="">请选择</option>
     {view.people.filter(p=>p.role==="pattern_room_worker").map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    {view.canAllocateCutting&&<label>裁床主办 <select name="cutting" aria-label="裁床主办" defaultValue={view.dispatch?.cuttingWorkerId??""}><option value="">待指派</option>
     {view.people.filter(p=>p.role==="cutting_worker").map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
    <Button type="submit">{view.dispatch?"保存原岗位安排":"派交纸样唛架"}</Button>
   </fieldset>
  </form>}
  {view?.facts.includes("裁床派发")&&<p role="status">原裁床任务已派发。</p>}
 </section>;
}
export function C2BulkPaperPage({orderId,taskId}:{orderId:string;taskId:string}){
 const validate=useCallback((v:View)=>v.orderId===orderId&&v.mine===taskId,[orderId,taskId]);
 const base=data(orderId);
 const ctl=useOriginalReadback(base+"dispatch",base+"complete",validate),view=ctl.view;
 function complete(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(!view)return;
  const kind=(e.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
  if(kind!=="纸样完成"&&kind!=="唛架完成")return;
  const f=new FormData(e.currentTarget);
  void ctl.submit({taskId,instructionVersion:view.version,kind,lineIds:view.order.lines.map(l=>l.lineId),note:text(f,"note")},
   next=>next.facts.includes(kind));
 }
 return <Shell active="我的待办"><Surface><h1>大货纸样与唛架</h1>
  {ctl.error&&<p role="alert">{ctl.error}</p>}
  {(ctl.pending||ctl.error)&&<Button type="button" disabled={ctl.busy} onClick={()=>void ctl.submit()}>重新核对原任务</Button>}
  {view&&<>
   <p>{view.order.designStyleNo} · 原正式制单第 {view.version} 版 · {view.preshrink}</p>
   <ul>{view.order.lines.map(line=><li key={line.lineId}>{line.poNumber??"原款号"} · {line.quantity} 件</li>)}</ul>
   <table><thead><tr><th>{view.sizeTable.unit}</th>{view.sizeTable.sizes.map(s=><th key={s}>{s}</th>)}</tr></thead>
    <tbody>{view.sizeTable.measurements.map(r=><tr key={r.id}><th>{r.name}</th>{r.values.map((v,i)=><td key={i}>{v}</td>)}</tr>)}</tbody></table>
   {view.nativeCuttingReadiness&&<C2CuttingReadinessPanel orderId={orderId} kind="material-decision"/>}
   <ul aria-label="已登记准备实绩">{view.facts.filter(f=>f==="纸样完成"||f==="唛架完成").map(f=><li key={f}>{f}已登记</li>)}</ul>
   {view.accessoryWork&&<section aria-label="纸样与唛架已做范围"><h2>纸样与唛架已做范围</h2>
    <p>{view.accessoryWork.ready?"原仓管已登记辅料实物备齐":"辅料尚未备齐，可先登记不受影响的局部准备"}</p>
    {(["纸样完成","唛架完成"] as const).map(kind=>{
     const work=view.accessoryWork!;
     const prior=work.ranges.find(range=>range.kind===kind);
     return <C2AccessoryRangeForm key={kind+":"+(prior?.version??0)} kind={kind} prior={prior} work={work} lines={view.order.lines}
      disabled={ctl.busy||ctl.pending||!view.work.some(t=>t.taskId===taskId&&t.state==="ready")||view.facts.includes(kind)}
      submit={(range,lineIds,note)=>ctl.submit({taskId,instructionVersion:view.version,kind,lineIds,note,range,
       expectedReadinessRevision:work.revision},next=>next.accessoryWork?.ranges.some(r=>r.kind===kind&&r.version===range.expectedVersion+1)===true)}/>;
    })}
   </section>}
   {!view.accessoryWork&&view.work.some(t=>t.taskId===taskId&&t.state==="ready")&&<form onSubmit={complete}>
    <fieldset disabled={ctl.busy||ctl.pending}><legend>整单已做范围</legend>
     <p>按本发布版登记，所有适用款色已完成。</p>
     <label>实际准备说明 <textarea name="note" required maxLength={1000}/></label>
     <Button type="submit" value="纸样完成" disabled={view.facts.includes("纸样完成")}>登记纸样完成</Button>
     <Button type="submit" value="唛架完成" disabled={view.facts.includes("唛架完成")}>登记唛架完成</Button>
    </fieldset>
   </form>}
  </>}
 </Surface></Shell>;
}

function C2AccessoryRangeForm({kind,prior,work,lines,disabled,submit}:{kind:Range["kind"];prior:Range|undefined;work:AccessoryWork;
 lines:View["order"]["lines"];disabled:boolean;
 submit:(range:{expectedVersion:number;complete:boolean;pendingMaterialIds:string[]},lines:string[],note:string)=>Promise<boolean>}){
 const [complete,setComplete]=useState(false);
 const title=kind==="纸样完成"?"纸样":"唛架";
 function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const data=new FormData(e.currentTarget);
  const chosen=complete?lines.map(l=>l.lineId):data.getAll("line").map(String);
  if(!chosen.length)return;
  void submit({expectedVersion:prior?.version??0,complete,pendingMaterialIds:complete?[]:data.getAll("pending").map(String)},
   chosen,text(data,"note"));
 }
 const [selected,setSelected]=useState(prior?.lineIds??[]);
 return <form aria-label={title+"办理范围"} onSubmit={save}>
  <fieldset disabled={disabled}><legend>{title}实际做完范围</legend>
   {prior&&<p role="status">第 {prior.version} 版 · {prior.complete?"整单已完成":"已登记局部"} · {lines.filter(l=>prior.lineIds.includes(l.lineId)).map(l=>l.poNumber??"原款色").join("、")}</p>}
   {!prior?.complete&&<>
    <label>本次完成范围 <select value={complete?"whole":"partial"} onChange={e=>setComplete(e.currentTarget.value==="whole")}>
     <option value="partial">局部准备</option><option value="whole" disabled={!work.ready}>整单完成</option></select></label>
    {!complete&&<><div aria-label="实际已做 PO">{lines.map(line=><label key={line.lineId}>
     <input type="checkbox" name="line" value={line.lineId} checked={selected.includes(line.lineId)}
      onChange={e=>{const chosen=e.currentTarget.checked;setSelected(p=>chosen?[...p,line.lineId]:p.filter(id=>id!==line.lineId));}}/>{line.poNumber??"原款色"} · {line.quantity} 件</label>)}</div>
     <div aria-label="仍欠辅料">{work.materials.map(m=><label key={m.id}><input type="checkbox" name="pending"
      value={m.id} defaultChecked={prior?.pendingMaterialIds.includes(m.id)}/>仍欠 {m.name}</label>)}</div></>}
    <label>实际准备说明 <textarea name="note" required maxLength={1000}/></label>
    <Button type="submit" disabled={!complete&&!selected.length||complete&&!work.ready}>登记{title}范围</Button>
   </>}
  </fieldset>
 </form>;
}

type PreshrinkTask={orderId:string;taskId:string;version:number;sourceRound:number;sourceVersion:number;canComplete:boolean;reason:string|null;
 basisRevision?:string;lines:{lineId:string;poNumber:string|null;quantity:number}[];
 fabric:{reportVersion:number;receiptBatches:{receipt:{version:number}}[]}|null;
 materials:{materialId:string;preshrinkMethod:string|null;warpShrinkPercent:string|null;weftShrinkPercent:string|null;
  reports:{attachmentId:string;filename:string}[]}[];
 completion:{instructionVersion:number;fabric:{reportVersion:number}}|null};
type PreshrinkRead={orderId:string;task:PreshrinkTask|null};
export function C2PreshrinkTaskPage({orderId,taskId}:{orderId:string;taskId:string}){
 const validate=useCallback((v:PreshrinkRead)=>v.orderId===orderId&&v.task?.taskId===taskId,[orderId,taskId]);
 const base=data(orderId),ctl=useOriginalReadback(base+"preshrink",base+"complete",validate),task=ctl.view?.task;
 function finish(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(!task?.canComplete||!task.basisRevision)return;
  void ctl.submit({taskId,instructionVersion:task.version,kind:"预缩完成",lineIds:task.lines.map(p=>p.lineId),
   expectedReadinessRevision:task.basisRevision,note:text(new FormData(e.currentTarget),"note")},
   next=>next.task?.completion?.instructionVersion===task.version);
 }
 return <Surface>
  <h1>仓管预缩</h1><a href={urls.pageUrl("ui/digital-production")+"?workspace=warehouse&tab=preshrink"}>返回待预缩</a>
  <Button type="button" disabled={ctl.busy} onClick={()=>void ctl.submit()}>重新核对原任务</Button>
  {ctl.error&&<p role="alert">{ctl.error}</p>}
  {task&&<>
   <p>正式制单第 {task.version} 版 · 开发第 {task.sourceRound} 轮 v{task.sourceVersion}</p>
   {task.fabric&&<p>当前有效验布第 {task.fabric.reportVersion} 版 · 原实收 {task.fabric.receiptBatches.length} 批</p>}
   <ul>{task.lines.map(l=><li key={l.lineId}>{l.poNumber??"原款色"} · {l.quantity} 件</li>)}</ul>
   <ul>{task.materials.map(m=><li key={m.materialId}>{m.preshrinkMethod??"方法待核"} · 经向 {m.warpShrinkPercent??"待核"}% · 纬向 {m.weftShrinkPercent??"待核"}%
    {m.reports.map(report=><p key={report.attachmentId}><a href={urls.apiUrl(base+"cutting-readiness/reports/"+report.attachmentId+"/download")}>{report.filename}</a></p>)}
   </li>)}</ul>
   {task.reason&&<p role="status">{task.reason}</p>}
   {task.completion&&<p role="status">预缩已完成 · 验布第 {task.completion.fabric.reportVersion} 版</p>}
   {!task.completion&&<form onSubmit={finish}><fieldset disabled={ctl.busy||ctl.pending||!task.canComplete}>
    <label>预缩实办说明 <textarea name="note" required maxLength={1000}/></label>
    <Button type="submit">登记预缩完成</Button>
   </fieldset></form>}
  </>}
 </Surface>;
}
