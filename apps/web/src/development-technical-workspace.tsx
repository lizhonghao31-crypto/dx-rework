import {useDigitalDetailNavigationGuard} from './use-digital-detail-navigation-guard.js';
import {CompletedCuttingBasis} from './completed-cutting-basis.js';
import {useTodoContentRead} from './todo-content-read.js';
import {CustomerCommentTimeFields,customerCommentTimeFromForm} from './customer-comment-time-fields.js';
import {createClientRequestId} from './client-request-id.js';
import {DevelopmentSizeTemplateTools} from './development-size-template-tools.js';
import {DevelopmentTechnicalBasis} from './development-technical-basis.js';
import {useEffect,useId,useRef,useState} from 'react';
import {digitalRequest} from './digital-production-api.js';
import {createWebUrls} from '../url-contract.js';
import {registerSessionInvalidator} from './auth-session.js';
import {Button as AstryxButton} from '@astryxdesign/core/Button';
import {Dialog} from '@astryxdesign/core/Dialog';
import {TextArea} from '@astryxdesign/core/TextArea';
import {Button} from '@dx-rework/ui';
import type {DevelopmentDocument} from '@dx-rework/contracts/digital-development';
import type {DigitalTask} from '@dx-rework/contracts/digital-production-tasks';
import {technicalArtifactIssues,technicalMakingDocument,type TechnicalArtifactBody,type TechnicalArtifact,type DevelopmentTechnicalState} from '@dx-rework/contracts/digital-development-technical';
import type {useDevelopmentExecution} from './digital-development-execution-panel.js';
import {WorkbenchAction} from './workbench-action.js';
import {TailForm} from './development-tail-form.js';
import {TailImageLinks} from './development-tail-images.js';
import './development-technical-workspace.css';
type Controller=ReturnType<typeof useDevelopmentExecution>;
const activeArtifact=(technical:DevelopmentTechnicalState|undefined)=>technical?.artifacts.find(a=>a.status==='published');
export function technicalInspectionDocument(doc:DevelopmentDocument|null|undefined,technical:DevelopmentTechnicalState|undefined):DevelopmentDocument|null {
 if(!doc)return null;
 const artifact=activeArtifact(technical);if(!technical?.enrolled||!artifact)return doc;
 const table=technical.currentSizes?.table??artifact.body.baseSizeTable;
 return technicalMakingDocument(doc,table);
}
const blankBody=(doc:DevelopmentDocument,reference:TechnicalArtifactBody['consumptionRows']=[]):TechnicalArtifactBody=>({pltAttachmentIds:[],consumptionRows:doc.materials.filter(m=>m.category!=='辅料'&&(m.name||m.supplier)).map(m=>reference.find(r=>r.materialId===m.materialId)??{materialId:m.materialId,unit:m.unitBasis?.usage??'',consumption:''}),baseSizeTable:{unit:doc.unit,baseSize:doc.sampleSize,sizes:doc.sizes,measurements:doc.measurements.filter(m=>m.name).map(m=>({pointId:createClientRequestId(),name:m.name,values:m.values,tolerance:'',method:''})),gradingNote:'',templateRef:null},note:'',basedOnFinalComment:null});
const at=(date:string)=>new Date(date).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'});
type Sizes=TechnicalArtifactBody['baseSizeTable'];
function SizeFields({table,setTable}:{table:Sizes;setTable:(patch:Partial<Sizes>)=>void}){
 return <><div className="development-technical-fields"><label>尺寸单位<select aria-label="尺寸单位" value={table.unit} onChange={e=>setTable({unit:e.target.value as 'cm'|'inch'})}><option value="cm">cm</option><option value="inch">inch</option></select></label><label>尺码列（逗号或顿号分隔）<input aria-label="尺码列（逗号或顿号分隔）" value={table.sizes.join('、')} onChange={e=>{const sizes=e.target.value.split(/[,，、]/).map(s=>s.trim());setTable({sizes,measurements:table.measurements.map(row=>({...row,values:sizes.map(size=>row.values[table.sizes.indexOf(size)]??'')}))});}}/></label><label>基码<select aria-label="基码" value={table.baseSize} onChange={e=>setTable({baseSize:e.target.value})}><option value="">请选择基码</option>{table.sizes.filter(Boolean).map(size=><option key={size}>{size}</option>)}</select></label></div>
 <div className="development-table-scroll" tabIndex={0} role="region" aria-label="技术基码尺寸表，可横向查看"><table><thead><tr><th>测量部位</th><th>公差</th><th>量法</th>{table.sizes.map((s,i)=><th key={i}>{s||'未填尺码'}</th>)}<th>操作</th></tr></thead><tbody>{table.measurements.map((row,i)=><tr key={row.pointId}>{(['name','tolerance','method'] as const).map(field=><td key={field}><input aria-label={`第${i+1}部位${field==='name'?'名称':field==='tolerance'?'公差':'量法'}`} value={row[field]} onChange={e=>setTable({measurements:table.measurements.map((r,n)=>n===i?{...r,[field]:e.target.value}:r)})}/></td>)}{row.values.map((value,j)=><td key={j}><input aria-label={`${row.name||`第${i+1}部位`} ${table.sizes[j]}`} value={value} maxLength={32} onChange={e=>setTable({measurements:table.measurements.map((r,n)=>n===i?{...r,values:r.values.map((v,k)=>k===j?e.target.value:v)}:r)})}/></td>)}<td><Button onClick={()=>setTable({measurements:table.measurements.filter((_,n)=>n!==i)})}>删除部位</Button></td></tr>)}</tbody></table></div><Button onClick={()=>setTable({measurements:[...table.measurements,{pointId:createClientRequestId(),name:'',tolerance:'',method:'',values:table.sizes.map(()=>'')}]})}>添加测量部位</Button><label>跳码规则 / 客户尺寸依据<textarea aria-label="跳码规则 / 客户尺寸依据" value={table.gradingNote} maxLength={4000} onChange={e=>setTable({gradingNote:e.target.value})}/></label></>;
}

export function PatternUsageEditor({controller,taskId}:{controller:Controller;taskId:string}){
 const {state,busy,uncertainWrite,run}=controller;
 const technical=state?.technical,usage=technical?.patternUsage,live=technical?.currentSizes;
 const [draft,setDraft]=useState<{key:string;values:string[]}|null>(null);
 const [saved,setSaved]=useState(false);
 const writing=useRef(false);
 useDigitalDetailNavigationGuard(Boolean(draft),busy,writing,'单件用量尚未保存，确认离开？');
 if(!state||!technical||!live||!usage||usage.taskId!==taskId)return null;
 const version={taskId,roundNumber:technical.roundNumber,documentVersion:state.sheet.version,
  artifactSetId:live.artifactSetId,artifactVersion:live.artifactVersion,expectedRevision:live.revision};
 const key=JSON.stringify(version),stale=Boolean(draft&&draft.key!==key);
 const values=draft?.values??usage.rows.map(row=>row.consumption);
 const save=async()=>{
  if(!draft||stale||writing.current)return;
  writing.current=true;
  try{
   const updated=await run('technical/usages',{...version,consumptionRows:usage.rows.map(({materialId,unit},i)=>({materialId,unit,consumption:values[i]}))});
   if(updated){setDraft(null);setSaved(true);}
  }finally{writing.current=false;}
 };
 return <section aria-label="本轮单件用量" className="development-technical-editor current-size-editor">
  <fieldset disabled={busy||uncertainWrite||!!technical.lockedFabricUsages}><legend>结构单件用量</legend>
   {technical.lockedFabricUsages&&<p>成本核价已终审通过，单件用量仅可查看。</p>}
   <div className="development-table-scroll"><table>
    <thead><tr><th>本单物料</th><th>适用范围</th><th>每件用量</th><th>单位</th></tr></thead>
    <tbody>{usage.rows.map((row,i)=><tr key={row.materialId}><td>{row.name}</td><td>{row.scope}</td>
     <td><input aria-label={row.name+' 每件用量'} inputMode="decimal" placeholder="待填写" disabled={stale}
      value={values[i]??''} onChange={event=>{const next=values.slice();next[i]=event.target.value;setDraft({key,values:next});setSaved(false);}}/></td>
     <td>{row.unit}</td></tr>)}</tbody>
   </table></div>
   <div className="development-technical-actions">
    <Button variant="primary" disabled={!draft||stale} onClick={()=>void save()}>保存用量</Button>
    {draft&&<Button onClick={()=>{setDraft(null);void controller.recheck();}}>放弃修改并读取最新用量</Button>}
    {saved&&<span role="status">单件用量已保存并生效</span>}
    {stale&&<span role="alert">本轮资料已更新，请重新读取后核对</span>}
   </div>
  </fieldset>
 </section>;
}
export function CurrentSizeEditor({controller,inherited=false}:{controller:Controller;inherited?:boolean}){
 const {state,busy,uncertainWrite,run}=controller;
 const live=state?.technical?.currentSizes;
 const [draft,setDraft]=useState<{revision:number;documentVersion:number;artifactSetId:string;artifactVersion:number;table:Sizes}|null>(null);
 const [saved,setSaved]=useState(false);
 const writing=useRef(false);
 useDigitalDetailNavigationGuard(Boolean(draft),busy,writing,'尺寸表尚未保存，确认离开？');
 if(!live?.canEdit||!state?.technical)return null;
 const current={...live,documentVersion:state.sheet.version};
 const table=draft?.table??live.table;
 const stale=draft&&(draft.revision!==live.revision||draft.artifactVersion!==live.artifactVersion||
  draft.artifactSetId!==live.artifactSetId||draft.documentVersion!==state.sheet.version);
 const save=async()=>{
  if(!draft||!state.technical||writing.current||stale)return;
  writing.current=true;
  try{
   const updated=await run('technical/sizes',{roundNumber:state.technical.roundNumber,documentVersion:draft.documentVersion,
    artifactSetId:draft.artifactSetId,artifactVersion:draft.artifactVersion,expectedRevision:draft.revision,table});
   if(updated){setDraft(null);setSaved(true);}
  }finally{writing.current=false;}
 };
 return <section aria-label="本轮尺寸表" className="development-technical-editor current-size-editor">
  <fieldset disabled={busy||uncertainWrite}><legend>尺寸表</legend>
   {inherited&&<p>第 {state.technical.roundNumber} 轮沿用本纸样，保存只修改第 {state.technical.roundNumber} 轮尺寸。</p>}
   <SizeFields table={table} setTable={patch=>{setSaved(false);setDraft({...draft??current,table:{...table,...patch}});}}/>
   <div className="development-technical-actions">
    <Button variant="primary" disabled={!draft||Boolean(stale)} onClick={()=>void save()}>保存尺寸</Button>
    {draft&&<Button onClick={()=>{setDraft(null);void controller.recheck();}}>放弃修改并读取最新尺寸</Button>}
   </div>
  </fieldset>
  {stale?<p role="alert">本轮资料已更新，未覆盖原记录。请核对最新尺寸。</p>:saved&&<p role="status">尺寸已保存并生效</p>}
 </section>;
}

function ArtifactEditor({controller,task,onDirty}:{controller:Controller;task:DigitalTask;onDirty?:(dirty:boolean)=>void}){
 const {state,busy,uncertainWrite,run}=controller,technical=state!.technical!,doc=state!.sheet.document!;
 const current=technical.artifacts.find(a=>!a.inheritedFrom),live=technical.currentSizes;
 const active=current&&live&&current.artifactSetId===live.artifactSetId&&current.version===live.artifactVersion?live:null;
 const initial=current?{...current.body,baseSizeTable:active?.table??current.body.baseSizeTable,
   consumptionRows:technical.lockedFabricUsages??current.body.consumptionRows.filter(row=>doc.materials.some(m=>m.materialId===row.materialId&&m.category!=='辅料'))}:blankBody(doc,technical.lockedFabricUsages??technical.fabricReference);
 const [sizeRevision,setSizeRevision]=useState(active?.revision);
 const [body,setBody]=useState<TechnicalArtifactBody>(()=>structuredClone(initial)),[baseVersion,setBaseVersion]=useState(current?.version??0),[dirty,setDirty]=useState(false),[message,setMessage]=useState('');
 const submitted=useRef<{version:number;body:TechnicalArtifactBody}|null>(null);
 const currentVersion=current?.version??0,stale=currentVersion!==baseVersion||sizeRevision!==active?.revision;
 useEffect(()=>{onDirty?.(dirty||controller.craftFiles.length>0);},[dirty,controller.craftFiles.length,onDirty]);
 const edit=(next:TechnicalArtifactBody)=>{setBody(next);setDirty(true);setMessage('');};
 const reload=()=>{setBody(structuredClone(initial));setBaseVersion(currentVersion);setSizeRevision(active?.revision);setDirty(false);setMessage('已读取当前版本');};
 useEffect(()=>{const pending=submitted.current;if(pending&&controller.writeOutcome?.path==='technical/artifacts'&&controller.writeOutcome.phase==='complete'&&current?.version===pending.version+1&&JSON.stringify(current.body)===JSON.stringify(pending.body)){setBody(structuredClone(current.body));setBaseVersion(current.version);setDirty(false);submitted.current=null;}},[controller.writeOutcome,current]);
 useEffect(()=>{if(!dirty&&stale){setBody(structuredClone(initial));setBaseVersion(currentVersion);setSizeRevision(active?.revision);}},[currentVersion,dirty,stale,initial,active]);
 const table=body.baseSizeTable;
 const ids=[...new Set([...body.pltAttachmentIds,...controller.craftFiles])];
 const save=async(action:'save'|'publish')=>{
  const next={...body,pltAttachmentIds:ids,basedOnFinalComment:null};
  const issues=action==='publish'?technicalArtifactIssues(next):[];if(issues.length){setMessage(issues.join('；'));return;}
  submitted.current={version:baseVersion,body:structuredClone(next)};
  const updated=await run('technical/artifacts',{taskId:task.taskId,expectedDocumentVersion:state!.sheet.version,expectedVersion:baseVersion,scopeRef:technical.scopeRef,action,body:next});
  const saved=updated?.technical?.artifacts.find(a=>!a.inheritedFrom);
  if(saved){submitted.current=null;setBody(structuredClone(saved.body));setBaseVersion(saved.version);setDirty(false);setMessage(action==='publish'?'本轮技术成果已发布；纸样完成仍须明确提交':'技术成果草稿已保存');}
 };
 const setTable=(patch:Partial<typeof table>)=>edit({...body,baseSizeTable:{...table,...patch}});
 return <section className="development-technical-editor" aria-label="本轮技术成果"><h4>纸样三件套</h4><p>PLT、单件用量和基码尺寸表一起保存。建单没填尺码，可在这里补齐。</p>
 {stale&&<p role="alert">已有新版。你的输入已保留，请重新加载后核对。<Button disabled={busy} onClick={reload}>重新读取成果</Button></p>}
 <fieldset disabled={busy||uncertainWrite||stale}><legend>PLT纸样原件</legend><label>选择PLT文件<input aria-label="选择PLT文件" type="file" accept=".plt" multiple onChange={e=>{const files=Array.from(e.currentTarget.files??[]);e.currentTarget.value='';void controller.upload(files,'纸样成果',task.taskId);}}/></label>{controller.previews.viewFor(['纸样成果'])}<p>当前引用 {ids.length} 个原件；文件就绪后随成果保存，完成操作不重复上传。</p></fieldset>
 <fieldset disabled={busy||uncertainWrite||stale||!!technical.lockedFabricUsages}><legend>结构单件用量</legend>
 {technical.lockedFabricUsages&&<p>成本核价已终审通过，单件用量仅可查看。</p>}<div className="development-table-scroll"><table><thead><tr><th>本单物料</th><th>单位</th><th>单件用量</th><th>操作</th></tr></thead><tbody>{body.consumptionRows.map((row,index)=><tr key={row.materialId}><td>{doc.materials.find(m=>m.materialId===row.materialId)?.name||doc.materials.find(m=>m.materialId===row.materialId)?.label||'本轮物料'}</td><td><input aria-label={`第${index+1}项用量单位`} value={row.unit} maxLength={30} onChange={e=>edit({...body,consumptionRows:body.consumptionRows.map((r,i)=>i===index?{...r,unit:e.target.value}:r)})}/></td><td><input aria-label={`第${index+1}项单件用量`} inputMode="decimal" value={row.consumption} onChange={e=>edit({...body,consumptionRows:body.consumptionRows.map((r,i)=>i===index?{...r,consumption:e.target.value}:r)})}/></td><td><Button onClick={()=>edit({...body,consumptionRows:body.consumptionRows.filter((_,i)=>i!==index)})}>移除此项</Button></td></tr>)}</tbody></table></div><label>添加本单物料<select aria-label="添加本单物料" value="" onChange={e=>{if(e.target.value)edit({...body,consumptionRows:[...body.consumptionRows,{materialId:e.target.value,unit:'',consumption:''}]});}}><option value="">请选择</option>{doc.materials.filter(m=>m.category!=='辅料'&&!body.consumptionRows.some(r=>r.materialId===m.materialId)).map(m=><option key={m.materialId} value={m.materialId}>{m.name||m.label}</option>)}</select></label></fieldset>
 <DevelopmentSizeTemplateTools key={state!.sheet.sourceId} customerCode={state!.sheet.customerCode} table={table} onAdopt={value=>edit({...body,baseSizeTable:value})} disabled={busy||uncertainWrite||stale}/><fieldset disabled={busy||uncertainWrite||stale}><legend>基码尺寸与跳码依据</legend><SizeFields table={table} setTable={setTable}/><label>成果说明<textarea aria-label="成果说明" value={body.note} maxLength={4000} onChange={e=>edit({...body,note:e.target.value})}/></label><div className="development-technical-actions"><Button onClick={()=>void save('save')}>保存成果草稿</Button><Button variant="primary" onClick={()=>void save('publish')}>发布技术成果</Button></div></fieldset>{message&&<p role="status">{message}</p>}
 </section>;
}
export function DevelopmentTechnicalNode({controller,task}:{controller:Controller;task:DigitalTask}){
 const {state,busy,uncertainWrite,run}=controller,technical=state?.technical,artifact=activeArtifact(technical);
 const [selected,setSelected]=useState<string[]>([]),[artifactDirty,setArtifactDirty]=useState(false);
 if(!technical?.enrolled||!task.canExecute||task.state!=='ready')return null;
 const disabled=busy||uncertainWrite;
 if(['development_patch','development_patch_tail_check','development_patch_confirmation'].includes(task.taskKind)){
  const confirmation=task.taskKind==='development_patch_confirmation';
  const issue=technical.patches.find(row=>row.workTaskId===task.taskId);
  const legacy=issue?.decision==='patch';
  if(task.taskKind==='development_patch_tail_check')return <TailForm controller={controller} taskId={task.taskId} review/>;
  return <form onSubmit={e=>{
   e.preventDefault();
   const data=new FormData(e.currentTarget);
   void run('technical/patch-complete',{taskId:task.taskId,note:String(data.get('note')??''),attachmentIds:confirmation?[]:controller.technicalUploads['补做成果']??[]});
  }}><fieldset disabled={disabled}>
   <legend>{confirmation?'设计确认':'退回补做'}</legend>
   {issue&&<TailReturnEvidence controller={controller} issue={issue}/>}
   {!confirmation&&<><label>{legacy?'实际补做照片':'补做图片（选填）'}<input type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={e=>{
    const files=Array.from(e.currentTarget.files??[]);e.currentTarget.value='';void controller.upload(files,'补做成果',task.taskId);
   }}/></label>{controller.previews.viewFor(['补做成果'])}</>}
   {(legacy||confirmation)&&<label>本次处理说明 *<textarea aria-label="本次处理说明" required name="note" maxLength={2000}/></label>}
   <WorkbenchAction disabled={disabled} type="submit" variant="primary">{confirmation?'确认收件':'补做完成，交尾查'}</WorkbenchAction>
  </fieldset></form>;
 }
 if(task.taskKind==='development_pattern')return <><p role="status">{artifact?.taskId===task.taskId&&!artifactDirty?'成果已发布，完成纸样后交裁板':controller.technicalUploads['纸样成果']?.length?'PLT 已上传，补齐用量及基码后发布成果':'先上传 PLT，再发布成果，最后完成纸样交裁板'}</p><ArtifactEditor key={task.taskId} controller={controller} task={task} onDirty={setArtifactDirty}/><form onSubmit={e=>{e.preventDefault();if(artifact)void run('complete',{taskId:task.taskId,attachmentIds:[],artifactRef:{id:artifact.artifactSetId,version:artifact.version,scopeRef:technical.scopeRef},note:String(new FormData(e.currentTarget).get('note')??'')});}}><fieldset disabled={disabled||artifactDirty||!artifact||artifact.taskId!==task.taskId}><label>交出说明<textarea aria-label="交出说明" name="note" maxLength={1000}/></label><WorkbenchAction disabled={disabled||artifactDirty||!artifact||artifact.taskId!==task.taskId} type="submit" variant="primary">纸样完成，交给下一位</WorkbenchAction></fieldset></form></>;
 if(task.taskKind==='development_size_review')return <p>原尺寸复核已停用。需要调整时，直接在本轮尺寸表保存。</p>;
 if(task.taskKind==='development_positioning')return <form onSubmit={e=>{e.preventDefault();if(artifact)void run('technical/position',{taskId:task.taskId,artifactSetId:artifact.artifactSetId,artifactVersion:artifact.version,attachmentIds:[...new Set([...selected,...controller.technicalUploads['定位图']??[]])],note:String(new FormData(e.currentTarget).get('note')??'')});}}><fieldset disabled={disabled||!artifact}><legend>设计定位图确认</legend><p>可同时裁板。发工艺前，定位资料要与本轮纸样一致。</p>{state?.sheet.document?.files.filter(f=>['菲林','工艺开发板','局部图'].includes(f.kind)).map((f,i)=><label key={f.attachmentId}><input type="checkbox" checked={selected.includes(f.attachmentId)} onChange={e=>setSelected(v=>e.target.checked?[...v,f.attachmentId]:v.filter(id=>id!==f.attachmentId))}/>引用原开发单{f.kind} {i+1}</label>)}<label>补充定位图<input aria-label="补充定位图" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple onChange={e=>{const files=Array.from(e.currentTarget.files??[]);e.currentTarget.value='';void controller.upload(files,'定位图',task.taskId);}}/></label>{controller.previews.viewFor(['定位图'])}<label>定位说明<textarea aria-label="定位说明" name="note" maxLength={4000}/></label><WorkbenchAction disabled={disabled||!artifact} type="submit" variant="primary">确认本轮定位图</WorkbenchAction></fieldset></form>;
 return null;
}
export function DevelopmentFinalFeedback({controller,direct=false}:{controller:Controller;direct?:boolean}){
 const {state,busy,uncertainWrite,run}=controller,technical=state?.technical;
 if(!technical?.enrolled)return null;
 if(direct)return <WorkbenchFinalFeedback key={`${state!.sheet.sourceId}:${technical.roundNumber}:${technical.scopeRef}`} controller={controller} technical={technical}/>;
 if(!technical.canRecordComment)return null;
 const latest=technical.comments[0];
 const editor=<>{technical.comments.filter(comment=>comment.isFinal).map(comment=><p key={comment.commentId}>第{comment.version}版客户批复 · 实际发生：{comment.occurredDate??(comment.occurredAt?at(comment.occurredAt):'时间待核')}{comment.timeEvidence&&<small>时间依据：{comment.timeEvidence.note} · 于{at(comment.timeEvidence.recordedAt)}登记</small>}</p>)}<form onSubmit={async e=>{e.preventDefault();const form=e.currentTarget,data=new FormData(form);const updated=await run('technical/comments',{roundNumber:technical.roundNumber,scopeRef:technical.scopeRef,expectedVersion:latest?.version??0,isFinal:data.get('isFinal')==='final',decision:data.get('decision'),text:data.get('text'),evidenceRefs:controller.technicalUploads['客户评语依据']??[],evidenceNote:data.get('evidenceNote'),occurredAt:null,actualTime:customerCommentTimeFromForm(data)});if(updated)form.reset();}}><fieldset disabled={busy||uncertainWrite}><legend>由本单设计记录客户实际反馈</legend><label>反馈性质<select aria-label="反馈性质" name="isFinal"><option value="intermediate">中间沟通</option><option value="final">本轮最终评语 / 批复</option></select></label><label>客户结论<select aria-label="客户结论" name="decision"><option value="approved">认可本轮样板</option><option value="changes_required">提出修改意见</option></select></label><CustomerCommentTimeFields key={latest?.version??0}/><label>评语原意 *<textarea aria-label="评语原意" name="text" required maxLength={4000}/></label><label>确认依据与原记录位置 *<textarea aria-label="确认依据与原记录位置" name="evidenceNote" required maxLength={2000}/></label><label>补充依据<input aria-label="补充依据" type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={e=>{const files=Array.from(e.currentTarget.files??[]);e.currentTarget.value='';void controller.upload(files,'客户评语依据');}}/></label>{controller.previews.viewFor(['客户评语依据'])}<Button type="submit" variant="primary">保存客户评语</Button></fieldset></form>{technical.comments.filter(comment=>comment.isFinal&&comment.decision==='approved'&&!comment.occurredAt&&!comment.occurredDate).map(comment=><form key={comment.commentId} aria-label={`补充客户批复时间第${comment.version}版`} onSubmit={async e=>{e.preventDefault();const form=e.currentTarget,data=new FormData(form);const saved=await run('technical/comment-time',{commentId:comment.commentId,commentVersion:comment.version,actualTime:customerCommentTimeFromForm(data),note:String(data.get('timeNote')??'')});if(saved)form.reset();}}><fieldset disabled={busy||uncertainWrite}><legend>补充第{comment.version}版客户批复时间</legend><p>{comment.text}</p><CustomerCommentTimeFields supplement/><label>时间依据与原记录位置 *<textarea aria-label="批复时间依据" name="timeNote" required maxLength={2000}/></label><Button type="submit">保存批复时间</Button></fieldset></form>)}</>;
 return <details className="development-technical-feedback"><summary>客户评语与最终批复</summary>{editor}</details>;
}
function WorkbenchFinalFeedback({controller,technical}:{controller:Controller;technical:DevelopmentTechnicalState}){
 const [text,setText]=useState(''),[confirm,setConfirm]=useState(false),[notice,setNotice]=useState('');
 const [editorMode,setEditorMode]=useState<'note'|'final'|null>(null);
 const pending=useRef<{input:string;version:number;final:boolean}|null>(null);
 const titleId=useId();
 const {state,busy,uncertainWrite,run,readError,writeOutcome}=controller;
 const comments=technical.comments.filter(item=>item.roundNumber===technical.roundNumber&&item.scopeRef===technical.scopeRef);
 const latest=comments[0],lastFinal=comments.find(item=>item.isFinal);
 const latestNote=comments.find(item=>!item.isFinal);
 const shown=[lastFinal,latestNote].flatMap(item=>item?[item]:[]);
 const locked=busy||uncertainWrite||Boolean(readError),canSave=!locked&&Boolean(text.trim());
 useEffect(()=>{
  const record=pending.current;
  if(!record||writeOutcome?.path!=='technical/comments'||writeOutcome.phase!=='complete')return;
  if(!comments.some(item=>item.version===record.version+1&&item.text===record.input.trim()&&item.isFinal===record.final))return;
  setText(current=>current===record.input?'':current);
  setNotice(record.final?'本轮最终批复已登记':'评语已保存');
  setEditorMode(null);
  pending.current=null;
 },[writeOutcome,comments]);
 const save=(decision:'noted'|'approved'|'changes_required')=>{
  if(!canSave||controller.writing.current)return;
  const input={roundNumber:technical.roundNumber,scopeRef:technical.scopeRef,expectedVersion:latest?.version??0,
   isFinal:decision!=='noted',decision,text:text.trim(),evidenceRefs:controller.technicalUploads['客户评语依据']??[],
   evidenceNote:'设计工作台登记客户意见',occurredAt:null,
   ...(decision==='approved'?{actualTime:{precision:'current' as const}}:{})};
  pending.current={input:text,version:input.expectedVersion,final:input.isFinal};
  setConfirm(false);setNotice('');void run('technical/comments',input);
 };
 return <section className="development-technical-feedback designer-current-feedback" aria-label="客户意见">
  {technical.canRecordComment&&<div className="development-technical-actions">
   <AstryxButton type="button" variant="secondary" label="写评语…" isDisabled={locked||editorMode==='final'} onClick={()=>{setEditorMode('note');setNotice('');}}/>
   <AstryxButton type="button" variant="secondary" label={lastFinal?'登记新的最终批复':'登记最终批复'} isDisabled={locked||editorMode==='note'} onClick={()=>{setEditorMode('final');setNotice('');}}/>
  </div>
  }
  {technical.inheritedRevisionComment&&(()=>{
   const original=technical.inheritedRevisionComment;
   return <article><h4>本单采用的原客户评语</h4><p>{original.text}</p>
     <a href={controller.urls.pageUrl(original.latest.timeRequestId?
       `ui/digital-production?timeRequest=${original.latest.timeRequestId}`:
       `ui/digital-production?workspace=designer&section=workspace&area=development&development=${original.latest.sourceId}&round=${original.latest.roundNumber}`)}>
       {original.latest.status==='published'?'查看最新复版结果':'继续最新复版'}</a>
   </article>;
  })()}
  {!lastFinal&&<p>待最终批复</p>}
  {shown.map(item=>{const linked=technical.revisionCommentLinks?.find(value=>value.commentId===item.commentId);return <article key={item.commentId}>
   <h4>{item.isFinal?`本轮最终批复 · ${item.decision==='approved'?'认可本轮样板':'需修改'}`:'最新评语'}</h4>
   <p>{item.text}</p>
   <p>登记：{at(item.recordedAt)}{(item.occurredDate||item.occurredAt)&&<> · 实际发生：{item.occurredDate??at(item.occurredAt!)}</>}</p>
   <FeedbackAttachments ids={item.evidenceRefs} base={controller.base.replace('/execution','')+'/development'} urlFor={controller.urls.apiUrl}/>
   {linked&&<a href={controller.urls.pageUrl(linked.timeRequestId?
    `ui/digital-production?timeRequest=${linked.timeRequestId}`:
    `ui/digital-production?workspace=designer&section=workspace&area=development&development=${linked.sourceId}&round=${linked.roundNumber}`)}>
    {linked.status==='published'?'查看复版结果':linked.timeRequestId?'查看复版时效审批':'继续原复版单'}</a>}
  </article>;})}
  {state?.sheet.sourceId&&<DevelopmentFeedbackHistory sourceId={state.sheet.sourceId} roundNumber={technical.roundNumber} scopeRef={technical.scopeRef}
   technical={technical} currentWorkbench skipIds={shown.map(item=>item.commentId)}/>}
  {technical.canRecordComment&&editorMode?<div className="development-technical-editor">
   <h4>{editorMode==='note'?'填写评语':'登记本轮最终批复'}</h4>
   <TextArea label="评语原意" value={text} maxLength={4000} isDisabled={locked} onChange={value=>{setText(value);setNotice('');}}/>
   <label>补充依据<input aria-label="补充依据" type="file" disabled={locked} multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={event=>{
    const files=Array.from(event.currentTarget.files??[]);event.currentTarget.value='';void controller.upload(files,'客户评语依据');
   }}/></label>
   {controller.previews.viewFor(['客户评语依据'])}
   <div className="development-technical-actions">
    {editorMode==='note'?<AstryxButton type="button" variant="primary" label="保存评语" isDisabled={!canSave} onClick={()=>save('noted')}/>:
     <AstryxButton type="button" variant="primary" label="确认本轮最终批复" isDisabled={!canSave} onClick={()=>setConfirm(true)}/>}
    <AstryxButton type="button" variant="secondary" label="收起编辑" isDisabled={locked} onClick={()=>setEditorMode(null)}/>
   </div>
   <Dialog isOpen={confirm} className="dx-designer-astryx" purpose="form" aria-labelledby={titleId}
    onOpenChange={open=>setConfirm(open)} width="min(32rem, calc(100vw - 2rem))">
    <div className="development-technical-editor"><h4 id={titleId}>确认本轮最终批复</h4>
     <p>请按客户原结论确认。尺寸有变化时，可直接修改尺寸表并保存。</p>
     <div className="development-technical-actions">
      <AstryxButton type="button" variant="secondary" label="取消" onClick={()=>setConfirm(false)}/>
      <AstryxButton type="button" variant="secondary" label="客户要求修改" isDisabled={!canSave} onClick={()=>save('changes_required')}/>
      <AstryxButton type="button" variant="primary" label="客户认可本轮样板" isDisabled={!canSave} onClick={()=>save('approved')}/>
     </div>
    </div>
   </Dialog>
  </div>:!technical.canRecordComment?<p>当前身份或本轮状态不允许登记客户意见。</p>:null}
  {uncertainWrite&&!readError&&!busy&&<AstryxButton type="button" variant="secondary" label={writeOutcome?.phase==='unknown'?'核对并重试原提交':'重试读取客户意见'} onClick={()=>void controller.recheck()}/>}
  {notice&&<p role="status">{notice}</p>}
 </section>;
}
function FeedbackAttachments({ids,base,urlFor}:{ids:readonly string[];base:string;urlFor:(path:string)=>string}){
 return ids.length?<ul className="designer-feedback-attachments">{ids.map((id,index)=><li key={id}><FeedbackAttachment id={id} index={index} base={base} urlFor={urlFor}/></li>)}</ul>:null;
}
function FeedbackAttachment({id,index,base,urlFor}:{id:string;index:number;base:string;urlFor:(path:string)=>string}){
 const [isImage,setIsImage]=useState(false);
 useEffect(()=>{
  const abort=new AbortController();setIsImage(false);
  void digitalRequest<{attachmentId:string;mimeType:string}>(`${base}/attachments/${id}/metadata`,'GET',undefined,undefined,{signal:abort.signal})
   .then(file=>{if(!abort.signal.aborted)setIsImage(file.attachmentId===id&&/^image\/(jpeg|png|webp)$/i.test(file.mimeType));}).catch(()=>undefined);
  return()=>abort.abort();
 },[base,id]);
 return <a href={urlFor(`digital-production/${base}/attachments/${id}`)} target="_blank" rel="noreferrer">
  {isImage&&<img src={urlFor(`digital-production/${base}/attachments/${id}`)} alt="" onError={()=>setIsImage(false)}/>}查看意见附件 {index+1}
 </a>;
}
type HistoricalFeedback=DevelopmentTechnicalState['comments'][number]&{
 review?:{taskId:string;decision:'reuse'|'revise'|null;completed:boolean};
 revision?:NonNullable<DevelopmentTechnicalState['revisionCommentLinks']>[number];
};
type FeedbackPage={sourceId:string;roundNumber:number;scopeRef:string;items:HistoricalFeedback[];nextBeforeVersion:number|null};
export function DevelopmentFeedbackHistory({sourceId,roundNumber,scopeRef='整款',technical,currentWorkbench=false,skipIds=[]}:{
 sourceId:string;roundNumber:number;scopeRef?:string;technical?:DevelopmentTechnicalState;currentWorkbench?:boolean;skipIds?:readonly string[];
}){
 const urls=createWebUrls(import.meta.env.BASE_URL),base=`sources/${sourceId}/development`;
 const [open,setOpen]=useState(false),[cursor,setCursor]=useState<number|null>(null),[retry,setRetry]=useState(0);
 const [rows,setRows]=useState<HistoricalFeedback[]>([]),[next,setNext]=useState<number|null>(null);
 const [reading,setReading]=useState(false),[error,setError]=useState('');
 const latest=technical?.comments[0]?.version;
 const [selectedRound,setSelectedRound]=useState(roundNumber),targetRound=currentWorkbench?selectedRound:roundNumber;
 const visible=rows.filter(item=>item.roundNumber===targetRound&&!skipIds.includes(item.commentId));
 useEffect(()=>registerSessionInvalidator(()=>{setRows([]);setCursor(null);setNext(null);setOpen(false);setRetry(value=>value+1);}),[]);
 useEffect(()=>{setCursor(null);setRows([]);setNext(null);},[sourceId,targetRound,scopeRef,latest]);
 useEffect(()=>{
  if(!open||!sourceId)return;
  const abort=new AbortController();
  const params=new URLSearchParams({kind:'comments',roundNumber:String(targetRound),scopeRef,...(cursor?{beforeVersion:String(cursor)}:{})});
  setReading(true);setError('');
  void digitalRequest<FeedbackPage>(`sources/${sourceId}/execution/technical/history?${params}`,'GET',undefined,undefined,{signal:abort.signal}).then(value=>{
   if(abort.signal.aborted)return;
   if(value.sourceId!==sourceId||value.roundNumber!==targetRound||value.scopeRef!==scopeRef||!Array.isArray(value.items))
    throw new Error('原客户评语版本未核对，不能显示其它轮次');
   setRows(previous=>[...new Map([...(cursor?previous:[]),...value.items].map(row=>[row.commentId,row])).values()]);
   setNext(value.nextBeforeVersion);
  }).catch(reason=>{if(!abort.signal.aborted)setError(reason instanceof Error?reason.message:'原客户评语未能读取');})
   .finally(()=>{if(!abort.signal.aborted)setReading(false);});
  return()=>abort.abort();
 },[open,sourceId,targetRound,scopeRef,cursor,retry,latest]);
 return <details onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary>{currentWorkbench?'历史评语':'查看历史评语'}</summary>
  {currentWorkbench&&roundNumber>1&&<label>评语轮次<select aria-label="评语轮次" value={targetRound}
   onChange={event=>{setRows([]);setCursor(null);setNext(null);setError('');setReading(true);setSelectedRound(Number(event.target.value));}}>
   <option value={roundNumber}>本轮 · 第 {roundNumber} 轮</option><option value={roundNumber-1}>上一轮 · 第 {roundNumber-1} 轮</option>
  </select></label>}
  {error&&<p role="alert">{error} <AstryxButton label="重新读取" type="button" size="sm" onClick={()=>setRetry(value=>value+1)}/></p>}
  {!reading&&!error&&visible.length===0&&!next&&<p>{currentWorkbench?'这一轮没有其它已保存评语。':'本轮没有已登记的原评语。'}</p>}
  {visible.map(item=><article key={item.commentId}>
   <h4>第 {item.roundNumber} 轮 · {currentWorkbench?(item.isFinal?'最终批复':'评语'):`评语 v${item.version} · ${item.isFinal?'最终批复':'普通评价'}`} ·
    {item.decision==='approved'?'认可本轮样板':item.decision==='changes_required'?'客户要求修改':'记录意见'}</h4>
   {currentWorkbench&&<details><summary>核对该条评语</summary><p>保存版本 v{item.version}</p></details>}
   <p>{item.text}</p>
   <p>登记：{at(item.recordedAt)} · 实际发生：{item.occurredDate??(item.occurredAt?at(item.occurredAt):'未登记')}</p>
   {currentWorkbench?<FeedbackAttachments ids={item.evidenceRefs} base={base} urlFor={urls.apiUrl}/>:
    item.evidenceRefs.map((id,index)=><p key={id}><a href={urls.apiUrl(`digital-production/${base}/attachments/${id}`)}>查看原附件 {index+1}</a></p>)}
   {item.review?<p>原尺寸复核 · {item.review.decision==='reuse'?'已确认沿用':item.review.decision==='revise'?'已复核并采用修改':'已停用，无需办理'}</p>:
    technical?.reviews.filter(review=>review.finalCommentId===item.commentId).map(review=><p key={review.taskId}>原尺寸复核 · {review.state==='superseded'?'已被后续批复替代':'已停用，无需办理'}</p>)}
   {item.revision&&<a href={urls.pageUrl(item.revision.timeRequestId?`ui/digital-production?timeRequest=${item.revision.timeRequestId}`:
    `ui/digital-production?workspace=designer&section=workspace&area=development&development=${item.revision.sourceId}&round=${item.revision.roundNumber}`)}>
    {item.revision.status==='published'?'查看原复版结果':item.revision.timeRequestId?'查看原复版时效办理':'查看原复版草稿'}</a>}
  </article>)}
  {next&&<AstryxButton label="读取更早评语" type="button" isDisabled={reading} onClick={()=>setCursor(next)}/>}
  {reading&&<p role="status">正在读取原评语…</p>}
 </details>;
}
function ArtifactReference({artifact,controller}:{artifact:TechnicalArtifact;controller:Controller}){return <details><summary>技术成果 v{artifact.version} · {artifact.status==='published'?'已发布':'草稿'}{artifact.inheritedFrom?' · 明确沿用原成果':''}</summary><p>{artifact.body.baseSizeTable.baseSize||'基码待填'} · {artifact.body.baseSizeTable.sizes.join(' / ')} · 用量 {artifact.body.consumptionRows.length}项</p>{artifact.body.pltAttachmentIds.map((id,i)=><p key={id}><a href={controller.urls.apiUrl(`digital-production/${controller.base.replace('/execution','')}/development/attachments/${id}`)}>下载PLT原件 {i+1}</a></p>)}<p>{artifact.body.baseSizeTable.gradingNote||'无补充跳码说明'}</p></details>;}
function TailReturnEvidence({controller,issue}:{controller:Controller;issue:DevelopmentTechnicalState['patches'][number]}){
 const fact=controller.state?.routeFacts.find(item=>item.kind==='尾查退回'&&item.taskId===issue.tailTaskId&&item.routeVersion===issue.roundNumber);
 const read=useTodoContentRead({routeName:'digital_production_task',entityId:issue.resumeTaskId??issue.tailTaskId,developmentRound:issue.roundNumber},
  Boolean(issue.resumeTaskId&&controller.state?.technical?.canTriagePatch));
 return <div ref={read}><p>{issue.note}</p>
  {fact?.payload.returnNodes?.length?<p>退回工序：{fact.payload.returnNodes.join('、')}</p>:null}
  {fact?.payload.problemCategories?.length?<p>问题类别：{fact.payload.problemCategories.join('、')}</p>:null}
  {fact&&<TailImageLinks controller={controller} payload={fact.payload}/>}
 </div>;
}
export function DevelopmentTechnicalSummary({controller,taskId}:{controller:Controller;taskId?:string|undefined}){
 const technical=controller.state?.technical;if(!technical?.enrolled)return null;
 const cut=controller.state?.tasks.find(t=>t.taskId===taskId&&t.taskKind==='development_cutting'&&t.state==='completed');
 if(cut)return <CompletedCuttingBasis key={cut.taskId} controller={controller} taskId={cut.taskId} round={cut.routeVersion}/>;
 const cycle=technical.cycle;
 return <section className="development-technical-summary"  aria-label="开发周期与技术依据"><h4>本轮开发周期与技术依据</h4>{cycle&&<><p>{cycle.mode==='urgent'?'加急':'正常'} · 内部周期 {cycle.allowedSeconds===null?'还没设置':`${cycle.allowedSeconds/3600}小时`} {cycle.calendarRef==='beijing_sunday_excluded'?'（周日不算）':cycle.calendarRef?'（连续计时）':'（自然日）'} · 自 {at(cycle.publishedAt)} 发布起算{cycle.completedAt?`，本轮内部完成 ${at(cycle.completedAt)}`:''}</p><p>已扣除有实际依据的外发 {(cycle.excludedSeconds/3600).toFixed(1)} 小时；内部已用 {(cycle.internalSeconds/3600).toFixed(1)} 小时。{cycle.state==='unrated'?`评价精度受限：${cycle.precisionReasons.join('、')}`:cycle.state==='overdue'?'已超期':cycle.state==='warning'?'临近期限':cycle.state==='completed'?'内部已完成':'计时中'}</p></>}{technical.artifacts.slice(0,3).map(a=><ArtifactReference key={`${a.artifactSetId}:${a.version}`} artifact={a} controller={controller}/>)}{technical.patches?.map(issue=><section key={issue.issueId}><h4>尾查退回处理</h4><TailReturnEvidence controller={controller} issue={issue}/>
  {issue.decision?<p>{issue.decision==='patch'?'历史补做':'历史重做轮次'}</p>:!issue.workTaskId&&issue.resumeTaskId&&technical.canTriagePatch&&
   (!taskId||taskId===issue.resumeTaskId)&&issue.roundNumber===controller.state?.sheet.roundNumber&&controller.state.tasks.some(t=>t.taskId===issue.resumeTaskId&&t.state==='completed'&&!t.paused)&&
   <Button disabled={controller.busy||controller.uncertainWrite} onClick={async()=>{
    const updated=await controller.run('technical/resume-patch',{issueId:issue.issueId});
    const id=updated?.technical?.patches.find(row=>row.issueId===issue.issueId)?.workTaskId;
    if(id)window.location.assign(controller.urls.pageUrl('ui/digital-production')+'?task='+id);
   }}>继续原单补做</Button>}
  </section>)}<DevelopmentTechnicalBasis key={`${controller.state!.sheet.sourceId}:${technical.roundNumber}`} controller={controller}/><p>走货技术依据：{({effective:'有效',pending_review:'原复核已停用',pending_customer:'待客户最终批复',superseded:'原纸样与当前资料不一致',unknown:'依据尚不完整'} as const)[technical.effective?.state??'unknown']}</p>{cycle&&(technical.canRequestUrgent||technical.canApproveUrgent)&&cycle.completedAt===null&&!cycle.internalCompleted&&<form onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);void controller.run('technical/urgent',{roundNumber:technical.roundNumber,expectedRevision:cycle.urgentRevision,action:data.get('action'),reason:data.get('reason')});}}><fieldset disabled={controller.busy||controller.uncertainWrite}><legend>板房加急</legend><p>当前：{cycle.urgentState==='requested'?'待老板或供应链总监批准':cycle.urgentState==='approved'?'已批准':cycle.urgentState==='rejected'?'已驳回':'未申请'}；始终沿用本轮原发布起点。</p><label>操作<select aria-label="操作" name="action">{technical.canRequestUrgent&&<option value="request">申请加急</option>}{technical.canApproveUrgent&&<><option value="approve">批准加急</option><option value="reject">驳回加急</option></>}</select></label><label>原因 *<input aria-label="原因" name="reason" required maxLength={1000}/></label><Button type="submit">提交加急处理</Button></fieldset></form>}</section>;
}
