import {useEffect,useRef,useState,type ReactNode} from 'react';
import {QC_PROGRESS_PHOTOS} from '@dx-rework/contracts/qc-production-progress';
import type {ProductionReportingDetail} from '@dx-rework/contracts';
import {inspectionPath,readVisit,VisitHistory,visitTime,type Visit} from './factory-qc-report.js';
import {createWebUrls} from '../url-contract.js';
import {useTodoContentRead} from './todo-content-read.js';
import {QcProgressArchive,QcProductionProgressPanel} from './qc-production-progress-panel.js';
import {FactoryFlowPanel} from './factory-flow-panel.js';
import {useVisitPhotos} from './factory-visit-photos.js';
import {issueText,locked,prepareVisit,saveVisit,unresolvedVisits,visitDraft,type Attempt,type VisitDraft} from './factory-visit-command.js';
import {useDigitalDetailNavigationGuard} from './use-digital-detail-navigation-guard.js';
import './factory-visit.css';

type Props={orderId:string;order:ProductionReportingDetail['order'];choose:ReactNode;details:ReactNode;
 transitions:ReactNode;history:ReactNode;refresh:()=>Promise<void>;busy:boolean;leave:()=>Promise<boolean>};
export function FactoryVisit(props:Props){
 const {orderId,order,refresh}=props;
 const [visit,setVisit]=useState<Visit>(),[error,setError]=useState(''),[choose,setChoose]=useState(false);
 const [lineId,setLineId]=useState(()=>new URLSearchParams(location.search).get('qcLine'));
 const [joint,setJoint]=useState(false);
 const live=useRef(false);
 const load=async()=>{
  const latest=await readVisit(orderId,order.productionOrderId,order.factoryDecisionId??null);
  if(live.current){setVisit(latest);setError('');}
 };
 useEffect(()=>{
  live.current=true;
  void load().catch(cause=>{if(live.current)setError(issueText(cause));});
  return ()=>{live.current=false;};
 },[]);
 const task=visit?.flow.tasks.find(row=>row.taskKind==='factory_production_qc');
 const readBody=useTodoContentRead(task&&new URLSearchParams(location.search).get('todo')===task.taskId?
  {routeName:'digital_production_task',entityId:task.taskId,developmentRound:task.routeVersion}:
  {routeName:'digital_factory_progress',entityId:orderId,factoryDecisionId:order.factoryDecisionId??null},
  Boolean(visit&&(!lineId||visit.execution.lines.some(line=>line.lineId===lineId))));
 if(!visit)return error?<p role="alert">{error} <button type="button" onClick={()=>void load().catch(cause=>setError(issueText(cause)))}>重新读取</button></p>:<p>正在读取厂单进度…</p>;
 const {execution:e,progress}=visit,line=lineId?e.lines.find(row=>row.lineId===lineId):e.lines[0];
 const factoryTotal=e.lines.reduce((sum,l)=>sum+l.quantity,0),factoryReported=e.lines.reduce((sum,l)=>sum+l.completedQuantity,0);
 const refreshVisit=async()=>{await Promise.all([load(),refresh()]);};
 const select=async(id:string)=>{
  if(!joint&&id===line?.lineId||!await props.leave())return;
  if(joint){
   try{await refreshVisit();}catch(cause){setError(issueText(cause));return;}
   if(!live.current)return;
   setJoint(false);
  }
  const url=new URL(location.href);url.searchParams.set('qcLine',id);history.replaceState(history.state,'',url);
  setLineId(id);
 };
 return <section ref={readBody} className="qc-visit" aria-label="生产进度">
  <header className="qc-visit-hero">
   <div><strong>{e.supplierName} · 厂单 {order.contractNumber}</strong><small>{order.firstStyleNo} · 本厂 {factoryReported} / {factoryTotal} 件</small></div>
   <button type="button" onClick={()=>setChoose(!choose)} aria-expanded={choose}>切换工厂</button>
  </header>
  {choose&&props.choose}
  <nav aria-label="选择 PO">{e.lines.map(l=><button key={l.lineId} type="button" aria-pressed={!joint&&l===line} disabled={props.busy}
   onClick={()=>void select(l.lineId)}>{l.poNumber??'待补 PO'} · {l.color} {l.completedQuantity}/{l.quantity}</button>)}
   {e.lines.length>1&&<button type="button" aria-pressed={joint} disabled={props.busy} onClick={async()=>{
    if(!joint&&await props.leave())setJoint(true);
   }}>同厂多 PO 合报</button>}
  </nav>
  {error&&<p role="alert">{error}</p>}
  {joint?<div className="qc11-card">
   <QcProductionProgressPanel orderId={orderId} people={[]} scope={{productionId:e.productionId,factoryDecisionId:e.factoryDecisionId,afterSave:refreshVisit}}/>
   <FactoryFlowPanel orderId={orderId} inspection={{productionId:e.productionId,factoryDecisionId:e.factoryDecisionId}} embedded onClose={()=>void select(e.lines[0]!.lineId)}/>
  </div>:line?<VisitEditor key={line.lineId} line={line} visit={visit} busy={props.busy} refresh={refreshVisit}
   history={props.history} transitions={props.transitions} details={<>{props.details}{task&&<a href={createWebUrls(import.meta.env.BASE_URL).pageUrl('ui/digital-production?task='+task.taskId+'&taskView=handle')}>原任务与问题反馈</a>}<p>负责 QC：{progress.qcName??'待指派'} · 质检负责人：{progress.qualityLeadName??'待指定'} · 48 小时提醒，72 小时升级。</p></>}/>
   :<p role="alert">原 PO 不在当前厂单范围，请核对原单。</p>}
 </section>;
}

type EditorProps=Pick<Props,'history'|'transitions'|'busy'|'refresh'|'details'>&{visit:Visit;line:Visit['execution']['lines'][number]};
function VisitEditor({visit,line,busy,refresh,history,transitions,details}:EditorProps){
 const {progress,flow,execution:e}=visit,{lineId}=line,{orderId}=flow;
 const check=flow.productionChecks?.find(c=>c.productionId===e.productionId&&c.factoryDecisionId===e.factoryDecisionId&&c.lineId===lineId);
 const clock=e.lineClocks.find(row=>row.lineId===lineId)?.clock;
 const owner=JSON.stringify([progress.viewerId,orderId,e.productionId,e.factoryDecisionId,lineId]);
 const [prior,setPrior]=useState<Attempt|undefined>(()=>unresolvedVisits.get(owner));
 const [draft,setDraft]=useState<VisitDraft>(()=>visitDraft(prior));
 const [editing,setEditing]=useState(false),[saving,setSaving]=useState(false),[saved,setSaved]=useState('');
 const [warning,setWarning]=useState<Awaited<ReturnType<typeof saveVisit>>>(null),[error,setError]=useState('');
 const [readRequired,setReadRequired]=useState(false),[showHistory,setShowHistory]=useState(false);
 const historyPanel=useRef<HTMLDivElement>(null);
 const writing=useRef(false),alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const progressPhotos=useVisitPhotos('orders/'+orderId+'/qc-progress','进度照',QC_PROGRESS_PHOTOS,prior?.progress?.body.attachmentIds,
  {factoryDecisionId:e.factoryDecisionId,scopeRevision:e.scopeRevision,lineId});
 const qualityPhotos=useVisitPhotos(inspectionPath(orderId,e.productionId,e.factoryDecisionId,lineId),'质检照',10,prior?.quality?.body.checks[0]?.attachmentIds);
 const photoBusy=progressPhotos.busy||qualityPhotos.busy;
 const dirty=editing||Boolean(prior)||progressPhotos.unready||qualityPhotos.unready||!!progressPhotos.ids.length||!!qualityPhotos.ids.length;
 useDigitalDetailNavigationGuard(dirty,saving||photoBusy,writing,prior?'原提交尚未全部确认，离开后将保留原请求。是否离开？':'本次生产进度、质量检查或照片尚未保存，离开会丢弃输入。是否离开？');
 const disabled=busy||saving||readRequired||photoBusy;
 const canInspect=Boolean(flow.canProductionQc&&check&&!progress.paused);
 const progressSaved=prior?.progress?.state==='saved',qualitySaved=prior?.quality?.state==='saved';
 const progressLocked=locked(prior?.progress)||!e.canRecord||!!prior&&!prior.progress;
 const qualityLocked=locked(prior?.quality)||!canInspect||!!prior&&!prior.quality;
 const change=(patch:Partial<VisitDraft>)=>{setDraft(d=>({...d,...patch}));setEditing(true);setSaved('');setError('');};
 const submit=async()=>{
  if(disabled||writing.current||progressPhotos.running.current||qualityPhotos.running.current||progressPhotos.unready||qualityPhotos.unready)return;
  setError('');setSaved('');
  writing.current=true;setSaving(true);
  try{
   if(prior&&(prior.progress?.body.expectedScopeRevision??prior.quality?.body.expectedScopeRevision)!==e.scopeRevision)throw Error('工厂或 PO 范围已变化，请核对原厂单。');
   const attempt=prepareVisit(visit,lineId,draft,progressPhotos.ids,qualityPhotos.ids,prior);
   const next=await saveVisit(owner,visit,attempt);
   if(!alive.current)return;
   setWarning(next);
   if(next){
    setPrior(attempt);
    if(attempt.progress?.state==='saved'||attempt.quality?.state==='saved')await refresh();
    return;
   }
   setPrior(undefined);setEditing(false);setDraft(visitDraft());progressPhotos.clear();qualityPhotos.clear();
   const text=[attempt.progress&&(attempt.progress.body.kind==='photos'?'进度照已补传':'进度已保存'),attempt.quality&&'质检已保存'].filter(Boolean).join('，');
   setSaved(text+'。');
   try{await refresh();}catch{setReadRequired(true);setSaved(text+'，读取新记录失败，请刷新，勿重复提交。');}
  }catch(cause){if(alive.current)setError(issueText(cause));}
  finally{writing.current=false;if(alive.current)setSaving(false);}
 };
 const total=line.completedQuantity+Number(draft.quantity);
 const selectedOpinion=draft.opinion;
 const priorProgress=e.records.filter(r=>r.kind==='progress'&&r.observations.some(o=>o.lineId===lineId));
 const noAction=!e.canRecord&&!canInspect;
 return <div className="qc-progress-editor qc-visit-editor">
  {warning&&<div role="alert" className="qc-visit-warning"><strong>{warning.summary}</strong> {warning.action}<small>{warning.details}</small></div>}
  {prior&&!warning&&<div role="alert" className="qc-visit-warning">上次提交结果待核对，请用原内容重新保存。</div>}
  {error&&<p role="alert">{error}</p>}
  {saved&&<p role="status" className="qc-visit-success">{saved}</p>}
  {noAction&&<p role="status">当前厂单仅可查看记录。</p>}
  <div className="qc-visit-grid">
   <div>
    <section className="qc-visit-card">
     <header><h3>本次进度</h3>{!progressSaved&&<small>已报 {line.completedQuantity} / {line.quantity} · {Math.round(1000*line.completedQuantity/line.quantity)/10}%</small>}</header>
     {progressSaved?<div className="qc-visit-success"><strong>{prior?.progress?.body.kind==='photos'?'已补进度照':draft.quantity?'新增 '+draft.quantity+' 件':'现场状态已记录'}</strong> 累计 {line.completedQuantity} 件 <span>已保存</span></div>:
     <fieldset disabled={progressLocked||disabled}>
      {!draft.photosOnly?<div className="qc-visit-pair">
       <label>新增成品量<input aria-label="本次新增成品量（选填）" type="number" inputMode="numeric" min="1" max={Math.max(0,line.quantity-line.completedQuantity)} step="1"
        placeholder="只填新增件数" value={draft.quantity} onChange={event=>change({quantity:event.target.value})}/></label>
       <label>现场状态<select value={draft.state||(draft.quantity?'working':'')} onChange={event=>change({state:event.target.value as VisitDraft['state']})}>
        <option value="">未填写</option><option value="working">生产中</option><option value="not_started">尚未开工</option><option value="stopped">现场暂停</option><option value="finished">现场已完成</option>
       </select></label>
      </div>:<label>关联原进度<select value={draft.related} onChange={event=>change({related:event.target.value})}><option value="">请选择原进度</option>
       {priorProgress.map(r=><option key={r.recordId} value={r.recordId}>{visitTime(r.collectedAt)} · {r.actorName} · 第 {r.revision} 笔</option>)}</select></label>}
      {draft.quantity&&total>line.quantity&&<small role="alert">已超出本厂分配数量</small>}
      <details className="qc-visit-extra">
       <summary>现场说明与关键事件</summary>
       <label>办理内容<select value={draft.photosOnly?'photos':'progress'} onChange={event=>change({photosOnly:event.target.value==='photos'})}>
        <option value="progress">记录本次现场进度</option><option value="photos">补传原进度照片</option></select></label>
       {!draft.photosOnly&&<>
        <label>原因／现场说明<textarea maxLength={2000} value={draft.reason} onChange={event=>change({reason:event.target.value})}/></label>
        {(['cut_start','first_piece'] as const).map(event=><label className="qc-visit-check" key={event}>
         <input type="checkbox" checked={draft.events.includes(event)} onChange={ev=>change({events:ev.target.checked?[...draft.events,event]:draft.events.filter(value=>value!==event)})}/>
         {event==='cut_start'?'现场开裁事件':'首件事件'}（须附照片）</label>)}
        <p>首次报量需首件照片。报量不会自动完工。</p>
       </>}
       <label>本次说明<textarea maxLength={2000} value={draft.note} onChange={event=>change({note:event.target.value})}/></label>
       {draft.quantity&&!draft.photosOnly&&<p>保存后本 PO 累计 {total} / {line.quantity} 件</p>}
       {clock?.remindAt&&<p>{clock.state==='escalated'?'已超过 72 小时未更新':clock.state==='due'?'已到 48 小时提醒点':'下次提醒 '+visitTime(clock.remindAt)}</p>}
       {clock?.reason&&<p>{clock.reason}</p>}
      </details>
     </fieldset>}
    </section>
    <section className="qc-visit-card">
     <header><h3>现场照片</h3><small>{line.poNumber} · {line.color}</small></header>
     <fieldset disabled={disabled}>
      {progressPhotos.content(progressLocked,progressSaved)}
      {qualityPhotos.content(qualityLocked,qualitySaved)}
     </fieldset>
    </section>
   </div>
   <div>
    <section className="qc-visit-card">
     <header><h3>本次质量检查</h3>{qualitySaved&&<small>已保存</small>}</header>
     <fieldset disabled={qualityLocked||disabled}>
      <div className="qc-visit-pair">{(['合格','需处理'] as const).map(result=><button type="button" key={result} aria-label={result}
       aria-pressed={draft.result===result} onClick={()=>change({result:draft.result===result?'':result})}>{draft.result===result?'✓ ':''}{result}</button>)}</div>
      <label>问题说明<input maxLength={2000} placeholder="有问题时填写" value={draft.problem} onChange={event=>change({problem:event.target.value})}/></label>
     </fieldset>
     {check?.inspected&&<small>上次检查 · {check.result} {check.problem}</small>}
    </section>
    <section className="qc-visit-card qc-visit-opinion">
     <header><h3>是否同意出厂？</h3>
      <div className="qc-visit-pair">
       {[true,false].map(value=><button type="button" key={String(value)} aria-pressed={selectedOpinion===value} aria-label={value?'是':'否'}
        disabled={disabled||(draft.result?qualityLocked:progressLocked&&qualityLocked)||!!prior&&locked(prior.quality??prior.progress)}
        onClick={()=>change({opinion:selectedOpinion===value?undefined:value})}>{selectedOpinion===value?'✓ ':''}{value?'是':'否'}</button>)}
      </div>
     </header>
     <small>只记录意见，不影响发货。再次点击可取消。</small>
    </section>
    <details className="qc-visit-card qc-visit-end" open={e.status==='production_completed'}><summary>完工与发货</summary>{transitions}</details>
   </div>
  </div>
  <div ref={historyPanel}>
   {showHistory&&<section className="qc-visit-card">{details}<VisitHistory visit={visit} lineId={lineId}/><QcProgressArchive sheet={progress}/>{history}</section>}
  </div>
  <form className="qc-visit-actions" onSubmit={event=>{event.preventDefault();void submit();}}>
   <button type="button" aria-expanded={showHistory} onClick={()=>{setShowHistory(!showHistory);if(!showHistory)requestAnimationFrame(()=>historyPanel.current?.scrollIntoView({block:'start'}));}}>历史记录</button>
   <button type="submit" disabled={disabled||progressPhotos.unready||qualityPhotos.unready||noAction&&!prior}>{saving?'正在保存…':prior?'重新保存':'提交'}</button>
  </form>
 </div>;
}
