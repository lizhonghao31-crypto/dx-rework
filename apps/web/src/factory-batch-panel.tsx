import {CountedFactoryCheckInputs,readCountedFactoryCheck} from './craft-counted-quality-fields.js';
import {ShippingQuantity} from './shipping-quantity.js';
import {craftStepLabel} from '@dx-rework/contracts/digital-craft';
import {useRef,useState,type FormEvent} from 'react';
import {Button} from '@dx-rework/ui';
import {Button as SubmitShipment} from '@astryxdesign/core/Button';
import {factoryQcPhotoKey,FactoryQcPhotoFields,type FactoryQcPhotoControls} from './factory-qc-photo-fields.js';
import type {FactoryBatchView,FactoryFlowSheet,FactoryReturnQcPhotoScope} from '@dx-rework/contracts/factory-flow';
type Props={shipping?:boolean;fixedStepRef?:string|undefined;qcSource?:{stepRef:string|null;returnFactId:string;lineId:string};sheet:FactoryFlowSheet;busy:boolean;paused:boolean;action:string;save:(path:string,body:Record<string,unknown>)=>Promise<void>;photos:FactoryQcPhotoControls};
const released=(row:FactoryBatchView['rows'][number])=>row.releasedAvailable??(row.allowDispatch?row.available:0);
export function FactoryBatchPanel({sheet,busy,paused,shipping,action,save,photos,qcSource,fixedStepRef}:Props){
 const [kind,setKind]=useState('工艺发出'),[returnId,setReturnId]=useState(''),[fromReturnId,setFromReturnId]=useState('');
 const [selectedStep,setSelectedStep]=useState(''),[dispatchReturnId,setDispatchReturnId]=useState('');
 const [dispatchDraft,setDispatchDraft]=useState<{key:string;valid:boolean}|null>(null);
 const [qcMessage,setQcMessage]=useState<{key:string;text:string}|null>(null);
 const step=qcSource?sheet.craftSteps?.find(step=>step.stepId===qcSource.stepRef):sheet.craftSteps?.find(step=>step.stepId===(fixedStepRef??selectedStep))??sheet.craftSteps?.[0],previous=step?sheet.craftSteps?.find(prior=>prior.sequence===step.sequence-1):null;
 const allBatches=sheet.batches??[],batches=step?allBatches.filter(batch=>batch.stepRef===step.stepId):allBatches;
 const choices=sheet.craftSources?.find(s=>s.stepRef===step?.stepId)?.options;
 const canStart=choices?choices.some(item=>item.id===null):!previous;
 const sources=step?allBatches.filter(batch=>batch.stepRef===step.stepId||(choices?choices.some(row=>row.id===batch.factId):batch.stepRef===previous?.stepId)):allBatches;
 const sends=(sheet.pendingSends??[]).filter(send=>!step||send.stepRef===step.stepId);
 // Each open send owns its quantities and submission, including when another send closes.
 const returns=sends.flatMap(send=>{
  const rows=send.rows.filter(row=>row.remaining>0);
  if(!rows.length)return [];
  const original=sheet.facts.find(f=>f.factId===send.factId)?.payload;
  return [{...send,rows,supplier:typeof original?.supplier==='string'?original.supplier:'',warehouse:!!original?.warehouseMotion}];
 });
 const batch=qcSource?batches.find(b=>b.factId===qcSource.returnFactId):batches.find(b=>b.factId===returnId)??batches.at(-1),from=sources.find(b=>b.factId===fromReturnId);
 const terminal=sheet.craftSteps?.at(-1),dispatchBatches=terminal?allBatches.filter(batch=>sheet.craftSources?sheet.dispatchAvailability?.batches.some(b=>b.returnFactId===batch.factId):batch.stepRef===terminal.stepId):allBatches;
 const dispatchBatch=terminal?dispatchBatches.find(batch=>batch.factId===dispatchReturnId)??dispatchBatches.at(-1):batch;
 const label=(id:string)=>{const l=sheet.lines.find(l=>l.lineId===id);return `${l?.poNumber??'待补PO'} · ${l?.color??''}`;};
 const scope=(rows:Array<{lineId:string;remaining:number}>,caption:'可办'|'可发'|'未回'='可办')=>
  <div className="factory-batch-scope">{rows.map(l=><label key={l.lineId}>
   {label(l.lineId)} · {caption} {l.remaining}{caption!=='可办'&&' 片'}
   <input name={`quantity:${l.lineId}`} type="number" inputMode="numeric" min="0" max={l.remaining} step="1"
    {...(caption==='未回'?{placeholder:'填写本次回仓片数'}:{defaultValue:'0'})}/>
  </label>)}</div>;
 const pieceInputs=()=> <div className="shipping-pieces">
  <div className="shipping-head"><strong>面料</strong><span>适用范围</span><span>批次</span><span>本次寄出</span></div>
  {dispatchRows.map(row=>{
   const total=sheet.batchTotals?.find(item=>item.lineId===row.lineId);
   const line=sheet.lines.find(item=>item.lineId===row.lineId);
   const source=direct||sheet.secondaryCraft==='无'?null:dispatchBatch;
   return <div className="shipping-item" key={row.lineId}>
    <div className="shipping-name"><div><strong>裁片</strong><span>{line?.color}</span></div>
     {total&&<ShippingQuantity outstanding={total.remaining} sent={total.sent} unit="件"/>}
    </div>
    <span className="shipping-scope">{line?.poNumber||'待补PO'}</span>
    <div className="shipping-batches"><div className="shipping-batch">
     <div className="shipping-lot">{source?'第 '+(dispatchBatches.indexOf(source)+1)+' 批':<span className="shipping-no-lot">—</span>}</div>
     <div className="shipping-enter"><div className="shipping-field">
      <span className="shipping-mobile">本次寄出</span>
      <input name={'quantity:'+row.lineId} aria-label={label(row.lineId)+' 本次寄出（件）'}
       type="number" inputMode="numeric" min="0" max={row.remaining} disabled={!row.remaining} step="1" placeholder="填写数量"/>
      <span>件</span>
     </div></div>
    </div></div>
   </div>;
  })}
 </div>;
 const quantities=(f:FormData)=>[...f.entries()].filter(([k,v])=>k.startsWith('quantity:')&&Number(v)>0).map(([k,v])=>({lineId:k.slice(9),quantity:Number(v)}));
 const pickBatch=<label>回仓批次<select value={batch?.factId??''} onChange={e=>setReturnId(e.target.value)}>{batches.map((b,i)=><option key={b.factId} value={b.factId}>第 {i+1} 批 · {b.occurredAt?new Date(b.occurredAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'实际时间未知'}</option>)}</select></label>;
 const sendable=step?sheet.craftSendable?.find(row=>row.stepRef===step.stepId)?.lines??[]:null;
 const chosen=choices?.find(item=>item.id===(fromReturnId||null));
 const outgoing=choices&&(!from||from.stepRef!==step?.stepId)?chosen?.rows??[]:from?from.rows.map(l=>({lineId:l.lineId,remaining:previous&&from.stepRef===previous.stepId?Math.min(released(l),sendable?.find(row=>row.lineId===l.lineId)?.remaining??0):l.available})):sendable??(sheet.batchTotals??[]).map(l=>({lineId:l.lineId,remaining:l.craftRemaining}));
 const movementRows=kind==='工艺回仓'
  ?returns.filter(r=>!r.warehouse).flatMap(r=>r.rows.map(row=>({...row,sendId:r.factId,supplier:r.supplier})))
  :outgoing.map(row=>({...row,sendId:undefined,supplier:''}));
 const [nonCraft,setNonCraft]=useState(false),direct=Boolean(nonCraft&&sheet.directLimits?.length);
 const dispatchChoice=sheet.dispatchAvailability?.batches.find(candidate=>candidate.returnFactId===dispatchBatch?.factId);
 const dispatchRows=direct?sheet.directLimits!:sheet.secondaryCraft==='无'?sheet.batchTotals??[]:dispatchChoice?.lines??[];
 const dispatchBlock=sheet.dispatchAvailability?.reason??(direct||sheet.secondaryCraft==='无'?null:
  dispatchChoice?.reason??(!dispatchChoice?'请选择本单实际回仓批次':null));
 const dispatchKey=`${direct?'nonCraft':dispatchBatch?.factId??'direct'}:${sheet.revision}`;
 const validDispatch=(form:HTMLFormElement)=>{
  const pieces=quantities(new FormData(form));
  return pieces.length>0&&pieces.every(line=>Number.isSafeInteger(line.quantity)&&line.quantity<=(dispatchRows.find(row=>row.lineId===line.lineId)?.remaining??0));
 };
 const inspectionRows=(batch?.rows??[]).filter(row=>!qcSource||row.lineId===qcSource.lineId);
 const photoScope=(lineId:string):FactoryReturnQcPhotoScope|null=>batch&&sheet.preparationId?{preparationId:sheet.preparationId,stepRef:step?.stepId??null,returnFactId:batch.factId,lineId}:null;
 const photoKey=(lineId:string)=>{const scope=photoScope(lineId);return scope?factoryQcPhotoKey(scope):'';};
 const qcKey=`${batch?.factId}:${sheet.revision}`;
 const countedRemaining=(row:FactoryBatchView['rows'][number])=>Math.min(row.available,row.uninspectedQuantity??0);
 const inspectionWritable=(row:FactoryBatchView['rows'][number])=>row.uninspectedQuantity===undefined?row.available>0:countedRemaining(row)>0;
 const pendingPhoto=inspectionRows.some(row=>inspectionWritable(row)&&photos.uploading[photoKey(row.lineId)]);
 function submitQc(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(pendingPhoto||!batch)return;
  const f=new FormData(event.currentTarget),value=(name:string,id:string)=>String(f.get(`${name}:${id}`)??'');
  const checks=[];
  setQcMessage(null);
  for(const row of inspectionRows){
   if(!inspectionWritable(row))continue;
   const id=row.lineId,problem=value('problem',id),treatment=value('treatment',id),inspected=value('inspected',id),qualified=value('qualified',id);
   const allowDispatch=f.get(`allow:${id}`)==='on',dispatchReason=value('reason',id),attachmentIds=photos.images[photoKey(id)]??[];
   const common={lineId:id,problem,treatment,allowDispatch,dispatchReason,attachmentIds};
   if(row.uninspectedQuantity!==undefined){
    if(!inspected&&!qualified&&!problem&&!attachmentIds.length)continue;
    const quantityScope=readCountedFactoryCheck(inspected,qualified,problem,countedRemaining(row));
    if(!quantityScope){setQcMessage({key:qcKey,text:`${label(id)} 请填写本批检查和合格片数。有问题请说明。`});return;}
    checks.push({...common,result:quantityScope.problemQuantity?'需处理':'合格',quantityScope});
   }else{
    const result=value('result',id);
    if(result)checks.push({...common,result});
   }
  }
  if(!checks.length){setQcMessage({key:qcKey,text:'请填写要登记的原批检查。'});return;}
  void save('/qc',{...(step?{stepRef:step.stepId}:{}),returnFactId:batch.factId,checks,note:''});
 }
 const permissions=step?sheet.craftPermissions?.find(item=>item.stepRef===step.stepId):null;
 const canLogistics=step?permissions?.canLogistics===true:sheet.canLogistics,canQc=step?permissions?.canQc===true:sheet.canQc;
 const relevant=action==='logistics'?'process_logistics':action==='qc'?'bulk_qc':action==='dispatch'?'warehouse_dispatch':null;
 const next=(sheet.batchWindows??[]).filter(w=>!w.complete&&w.dueAt&&(!relevant||w.kind===relevant)&&(!step||!w.stepRef||w.stepRef===step.stepId)).sort((a,b)=>Date.parse(a.dueAt!)-Date.parse(b.dueAt!))[0];
 const [poFilter,setPoFilter]=useState('');
 const editPanel=useRef<HTMLDivElement>(null);
 const modes=action==='logistics'?<div className="handoff11-modes" role="group" aria-label="操作">
  {['工艺发出','工艺回仓','工艺沟通'].map(label=><button key={label} type="button" aria-pressed={label===kind} onClick={()=>setKind(label)}>{label}</button>)}
 </div>:<label>操作<select value={kind} onChange={e=>setKind(e.target.value)}><option>工艺发出</option><option>工艺回仓</option><option>工艺沟通</option></select></label>;
 const rail=action==='logistics'&&canLogistics&&!sheet.dispatched&&kind!=='工艺沟通'&&movementRows.length>0;
 return <div className={rail?'handoff11-layout':undefined}>
 {rail&&<section className="handoff11-rail"><h2>本次工艺款色</h2>
   <input aria-label="查找本次工艺款色" placeholder="搜索 PO 或颜色" type="search" value={poFilter} onChange={e=>setPoFilter(e.target.value)}/>
   {movementRows.filter(r=>label(r.lineId).toLowerCase().includes(poFilter.trim().toLowerCase())).map(r=>
    <button key={(r.sendId??"")+r.lineId} type="button" disabled={busy||paused} onClick={()=>{
     const control=Array.from(editPanel.current?.querySelectorAll<HTMLInputElement>('.factory-batch-scope input')??[]).find(input=>input.name==='quantity:'+r.lineId&&input.form?.dataset.sendId===r.sendId);
     control?.focus();control?.select();
    }}><b>{label(r.lineId)}</b><small>{r.supplier||kind} · {r.sendId?'未回':'可发'} {r.remaining} 片</small></button>)}
 </section>}
 <div ref={editPanel} className="factory-batch-panel">
 {step&&!qcSource&&!fixedStepRef&&['overview','logistics','qc'].includes(action)&&<label>办理工艺<select aria-label="办理工艺" disabled={busy||paused} value={step.stepId} onChange={event=>{setSelectedStep(event.target.value);setReturnId('');setFromReturnId('');}}>{sheet.craftSteps!.map(step=><option key={step.stepId} value={step.stepId}>{step.sequence}. {craftStepLabel(step)}</option>)}</select></label>}
 {step?.specialCraft&&<p>工艺报价人：{sheet.craftOwners?.find(owner=>owner.stepRef===step.stepId)?.name??'暂未报价'}</p>}
 {next&&<p>当前最早截止：{new Date(next.dueAt!).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})} · {{process_logistics:'工艺回仓',bulk_qc:'回仓检查',warehouse_dispatch:'仓库发厂'}[next.kind as 'bulk_qc']}</p>}
 {(!shipping||sheet.dispatched||!sheet.canWarehouse||!dispatchRows.length)&&<p>裁片已发 {(sheet.batchTotals??[]).reduce((n,l)=>n+l.sent,0)} / 应发 {(sheet.batchTotals??[]).reduce((n,l)=>n+l.quantity,0)}</p>}<details><summary>各 PO 数量</summary>{sheet.batchTotals?.map(l=><p key={l.lineId}>{label(l.lineId)}：已发 {l.sent} / 应发 {l.quantity}</p>)}</details>
 {step&&!canLogistics&&['overview','logistics'].includes(action)&&<p role="status">当前派工不允许办理本道工艺收发，可查看原记录。</p>}
 {step&&!canQc&&['overview','qc'].includes(action)&&<p role="status">当前派工不允许办理本道工艺检查，可查看原记录。</p>}
 {canLogistics&&!sheet.dispatched&&['overview','logistics'].includes(action)&&(kind==='工艺回仓'?
 <fieldset disabled={busy||paused}><legend id="factory-logistics">工艺收发</legend>
  {modes}
  {!returns.length&&<p>暂无未回的裁片</p>}
  {returns.map(send=><section key={send.factId}>
   <strong>{send.supplier||'原工艺厂未记录'}{returns.length>1&&send.occurredAt?' · '+new Date(send.occurredAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})+' 发出':''}</strong>
   {send.warehouse?<p>请从原仓库任务登记回仓</p>:
    <form className="factory-craft-return" data-send-id={send.factId} key={send.rows.map(row=>row.lineId+':'+row.remaining).join(',')} onSubmit={e=>{
     e.preventDefault();
     const f=new FormData(e.currentTarget);
     void save('/logistics',{...(step?{stepRef:step.stepId}:{}),kind,sendFactId:send.factId,supplier:send.supplier||String(f.get('supplier')??''),note:String(f.get('note')??''),lines:quantities(f)});
    }}>
     {scope(send.rows,'未回')}
     {!send.supplier&&<label>工艺供应厂<input name="supplier" maxLength={200}/></label>}
     <label>说明<textarea name="note" maxLength={2000} rows={2}/></label>
     <Button type="submit" variant="primary" disabled={busy||paused}>保存工艺记录</Button>
    </form>}
  </section>)}
 </fieldset>:
 <form key={`movement:${step?.stepId??"legacy"}:${kind}:${fromReturnId}:${sheet.revision}`} onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void save('/logistics',{...(step?{stepRef:step.stepId}:{}),kind,supplier:String(f.get('supplier')??''),note:String(f.get('note')??''),...(kind!=='工艺沟通'?{lines:quantities(f)}:{}),...(kind==='工艺发出'&&fromReturnId?{fromReturnId}:{})});}}><fieldset disabled={busy||paused}><legend id="factory-logistics">工艺收发</legend>
 {modes}
 {action==='logistics'&&kind==='工艺发出'&&<div className="handoff11-metrics">
  <div>办理范围<b>{movementRows.length} 个款色</b></div>
  <div>本次可发出<b>{movementRows.reduce((sum,row)=>sum+row.remaining,0)} 片</b></div>
 </div>}
 {kind==='工艺发出'&&<label>来源<select value={fromReturnId} onChange={e=>setFromReturnId(e.target.value)}><option value="" disabled={!canStart}>{!canStart?"请选择前道回仓批次":"未发工艺裁片"}</option>{sources.filter(b=>b.rows.some(l=>l.available>0)).map((b,i)=><option key={b.factId} value={b.factId}>{b.stepRef!==step?.stepId?"前道回仓转入":"本工艺回仓返修"} · 第 {i+1} 批</option>)}</select></label>}
 {kind!=='工艺沟通'&&scope(movementRows,'可发')}<label>工艺供应厂<input name="supplier" maxLength={200} required={kind==='工艺发出'}/></label><label>说明<textarea name="note" maxLength={2000} rows={2}/></label><Button type="submit" variant="primary" disabled={kind!=="工艺沟通"&&(!movementRows.some(row=>row.remaining>0)||kind==="工艺发出"&&!canStart&&!from)}>保存工艺记录</Button></fieldset></form>)}
 {canQc&&!sheet.dispatched&&['overview','qc'].includes(action)&&<section id="factory-qc">{!qcSource&&pickBatch}
  <form key={qcKey} onSubmit={submitQc}><fieldset disabled={busy||paused||!batch}><legend>本批检查与放行</legend>
   {inspectionRows.filter(row=>row.available>0||row.uninspectedQuantity!==undefined).map(row=>{
    const id=row.lineId,counted=row.uninspectedQuantity!==undefined,max=countedRemaining(row),scope=photoScope(id);
    return <section className="factory-batch-qc" key={id} id={`factory-qc-line-${id}`}>
     <h4>{label(id)} · 本批余量 {row.available} · {row.result??'未检查'}</h4>
     {counted&&<p>本批已检 {row.returned-row.uninspectedQuantity!} 片 · {row.uninspectedQuantity===0?'已检完':`本次最多可检 ${max} 片`}</p>}
     {(!counted||max>0)&&<>
      {counted?<CountedFactoryCheckInputs remaining={max} suffix={`:${id}`}/>:<label>检查结论<select name={`result:${id}`}><option value="">本次不登记</option><option>合格</option><option>需处理</option></select></label>}
      <label>问题<textarea name={`problem:${id}`} maxLength={2000} rows={2}/></label>
      <label>处理及后续安排<textarea name={`treatment:${id}`} maxLength={2000} rows={2}/></label>
      <details><summary>不合格批次是否先发</summary><label><input type="checkbox" name={`allow:${id}`}/>质检允许本批先发，保留不合格结论</label><label>先发原因<input name={`reason:${id}`} maxLength={2000}/></label></details>
      {scope&&<FactoryQcPhotoFields scope={scope} controls={photos}/>}
     </>}
    </section>;
   })}
   {qcMessage?.key===qcKey&&<p role="alert">{qcMessage.text}</p>}
   <Button type="submit" disabled={pendingPhoto||!inspectionRows.some(inspectionWritable)}>保存本批检查</Button>
  </fieldset></form></section>}
 {sheet.canWarehouse&&!sheet.dispatched&&['overview','dispatch'].includes(action)&&<section id="factory-dispatch">{Boolean(sheet.directLimits?.length)&&<label><input type="checkbox" checked={direct} onChange={e=>setNonCraft(e.currentTarget.checked)}/>只发无需工艺的裁片</label>}{!direct&&sheet.secondaryCraft!=='无'&&(terminal?<label>末道回仓批次<select value={dispatchBatch?.factId??''} onChange={event=>setDispatchReturnId(event.target.value)}>{dispatchBatches.map((batch,index)=><option key={batch.factId} value={batch.factId}>第 {index+1} 批 · {batch.occurredAt?new Date(batch.occurredAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'实际时间未知'}</option>)}</select></label>:pickBatch)}<form key={dispatchKey} onChange={e=>setDispatchDraft({key:dispatchKey,valid:validDispatch(e.currentTarget)})} onSubmit={e=>{e.preventDefault();if(dispatchBlock||!validDispatch(e.currentTarget))return;const f=new FormData(e.currentTarget);void save('/dispatch',{supplierId:sheet.supplierId,lines:quantities(f),...(direct?{nonCraft:true}:sheet.secondaryCraft==='无'?{}:{returnFactId:dispatchBatch?.factId}),note:String(f.get('note')??'')});}}><fieldset disabled={busy||paused||Boolean(dispatchBlock)||!dispatchRows.some(row=>row.remaining>0)}>{!shipping&&<><legend>仓库实际发厂</legend><p>只登记本次实际寄出的裁片数量。</p></>}{dispatchBlock&&<p role="status">{dispatchBlock}</p>}{shipping?<>{pieceInputs()}
  <div className="shipping-footer">
   <label>说明（选填）<textarea name="note" maxLength={2000} rows={1} placeholder="填写寄料说明"/></label>
   <SubmitShipment type="submit" size="lg" variant="primary" label="保存裁片寄出" isDisabled={dispatchDraft?.key!==dispatchKey||!dispatchDraft.valid}/>
  </div>
 </>:<>{scope(dispatchRows)}<label>发厂说明<textarea name="note" maxLength={2000} rows={2}/></label><Button type="submit" disabled={dispatchDraft?.key!==dispatchKey||!dispatchDraft.valid}>保存本批实际发厂</Button></>}</fieldset></form></section>}
 <details><summary>各批次时效</summary>{sheet.batchWindows?.map(w=><p key={`${w.kind}:${w.key}`}>{{process_logistics:'工艺回仓',bulk_qc:'回仓检查',warehouse_dispatch:'仓库发厂'}[w.kind as 'bulk_qc']} · {w.lineId?label(w.lineId):'本批'} · {w.complete?'已完成':'办理中'} · 截止 {w.dueAt?new Date(w.dueAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):w.enteredAt&&w.minutes===null?'无独立考核标准':'实际起点未知'}</p>)}</details>
 </div></div>;
}
