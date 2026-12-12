import {useEffect,useRef,useState} from "react";
import {Button} from "@dx-rework/ui";
import type {DevelopmentDocument} from "@dx-rework/contracts/first-development-form";
import {technicalArtifactIssues,type TechnicalArtifactBody} from "@dx-rework/contracts/first-development-paper";
import {createClientRequestId} from "./client-request-id.js";
import {WorkbenchAction} from "./workbench-action.js";
import type {useFirstDevelopmentPaper} from "./first-development-paper-client.js";
import "./development-technical-workspace.css";

type Controller=ReturnType<typeof useFirstDevelopmentPaper>;
type DigitalTask=NonNullable<Controller["state"]>["task"];

const blankBody=(doc:DevelopmentDocument):TechnicalArtifactBody=>({pltAttachmentIds:[],consumptionRows:doc.materials.filter(m=>m.name||m.supplier).map(m=>({materialId:m.materialId,unit:'',consumption:''})),baseSizeTable:{unit:doc.unit,baseSize:doc.sampleSize,sizes:doc.sizes,measurements:doc.measurements.filter(m=>m.name).map(m=>({pointId:createClientRequestId(),name:m.name,values:m.values,tolerance:'',method:''})),gradingNote:'',templateRef:null},note:'',basedOnFinalComment:null});
function ArtifactEditor({controller,task,onDirty}:{controller:Controller;task:DigitalTask;onDirty?:(dirty:boolean)=>void}){
 const {state,busy,uncertainWrite,run}=controller,technical=state!.technical!,doc=state!.sheet.document!;
 const current=technical.artifacts.find(a=>!a.inheritedFrom),initial=current?.body??blankBody(doc);
 const [body,setBody]=useState<TechnicalArtifactBody>(()=>structuredClone(initial)),[baseVersion,setBaseVersion]=useState(current?.version??0),[dirty,setDirty]=useState(false),[message,setMessage]=useState('');
 const submitted=useRef<{version:number;body:TechnicalArtifactBody}|null>(null);
 const currentVersion=current?.version??0,stale=currentVersion!==baseVersion;
 useEffect(()=>{onDirty?.(dirty||controller.craftFiles.length>0);},[dirty,controller.craftFiles.length,onDirty]);
 const edit=(next:TechnicalArtifactBody)=>{setBody(next);setDirty(true);setMessage('');};
 const reload=()=>{setBody(structuredClone(current?.body??blankBody(doc)));setBaseVersion(currentVersion);setDirty(false);setMessage('已读取当前版本');};
 useEffect(()=>{const pending=submitted.current;if(pending&&controller.writeOutcome?.path==='technical/artifacts'&&controller.writeOutcome.phase==='complete'&&current?.version===pending.version+1&&JSON.stringify(current.body)===JSON.stringify(pending.body)){setBody(structuredClone(current.body));setBaseVersion(current.version);setDirty(false);submitted.current=null;}},[controller.writeOutcome,current]);
 useEffect(()=>{if(!dirty&&currentVersion!==baseVersion){setBody(structuredClone(current?.body??blankBody(doc)));setBaseVersion(currentVersion);}},[currentVersion,dirty,baseVersion,current,doc]);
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
 return <section className="development-technical-editor" aria-label="本轮技术成果"><h4>纸样三件套</h4><p>PLT原件、结构单件用量、基码尺寸表共用一个成果版本。开发创建时未填尺码，可在这里形成技术尺寸依据。</p>
 {stale&&<p role="alert">其他人已保存新版本。当前输入已保留，请核对后重新读取；不能覆盖新版本。<Button disabled={busy} onClick={reload}>重新读取成果</Button></p>}
 <fieldset disabled={busy||uncertainWrite||stale}><legend>PLT纸样原件</legend><label>选择PLT文件<input aria-label="选择PLT文件" type="file" accept=".plt" multiple onChange={e=>{const files=Array.from(e.currentTarget.files??[]);e.currentTarget.value='';void controller.upload(files,'纸样成果',task.taskId);}}/></label>{controller.previews.viewFor(['纸样成果'])}<p>当前引用 {ids.length} 个原件；文件就绪后随成果保存，完成操作不重复上传。</p></fieldset>
 <fieldset disabled={busy||uncertainWrite||stale}><legend>结构单件用量</legend><div className="development-table-scroll"><table><thead><tr><th>本单物料</th><th>单位</th><th>单件用量</th><th>操作</th></tr></thead><tbody>{body.consumptionRows.map((row,index)=><tr key={row.materialId}><td>{doc.materials.find(m=>m.materialId===row.materialId)?.name||doc.materials.find(m=>m.materialId===row.materialId)?.label||'本轮物料'}</td><td><input aria-label={`第${index+1}项用量单位`} value={row.unit} maxLength={30} onChange={e=>edit({...body,consumptionRows:body.consumptionRows.map((r,i)=>i===index?{...r,unit:e.target.value}:r)})}/></td><td><input aria-label={`第${index+1}项单件用量`} inputMode="decimal" value={row.consumption} onChange={e=>edit({...body,consumptionRows:body.consumptionRows.map((r,i)=>i===index?{...r,consumption:e.target.value}:r)})}/></td><td><Button onClick={()=>edit({...body,consumptionRows:body.consumptionRows.filter((_,i)=>i!==index)})}>移除此项</Button></td></tr>)}</tbody></table></div><label>添加本单物料<select aria-label="添加本单物料" value="" onChange={e=>{if(e.target.value)edit({...body,consumptionRows:[...body.consumptionRows,{materialId:e.target.value,unit:'',consumption:''}]});}}><option value="">请选择</option>{doc.materials.filter(m=>!body.consumptionRows.some(r=>r.materialId===m.materialId)).map(m=><option key={m.materialId} value={m.materialId}>{m.name||m.label}</option>)}</select></label></fieldset>
<fieldset disabled={busy||uncertainWrite||stale}><legend>基码尺寸与跳码依据</legend><div className="development-technical-fields"><label>尺寸单位<select aria-label="尺寸单位" value={table.unit} onChange={e=>setTable({unit:e.target.value as 'cm'|'inch'})}><option value="cm">cm</option><option value="inch">inch</option></select></label><label>尺码列（逗号或顿号分隔）<input aria-label="尺码列（逗号或顿号分隔）" value={table.sizes.join('、')} onChange={e=>{const sizes=e.target.value.split(/[,，、]/).map(s=>s.trim());setTable({sizes,measurements:table.measurements.map(row=>({...row,values:sizes.map(size=>row.values[table.sizes.indexOf(size)]??'')}))});}}/></label><label>基码<select aria-label="基码" value={table.baseSize} onChange={e=>setTable({baseSize:e.target.value})}><option value="">请选择基码</option>{table.sizes.filter(Boolean).map(size=><option key={size}>{size}</option>)}</select></label></div>
 <div className="development-table-scroll" tabIndex={0} role="region" aria-label="技术基码尺寸表，可横向查看"><table><thead><tr><th>测量部位</th><th>公差</th><th>量法</th>{table.sizes.map((s,i)=><th key={i}>{s||'未填尺码'}</th>)}<th>操作</th></tr></thead><tbody>{table.measurements.map((row,i)=><tr key={row.pointId}>{(['name','tolerance','method'] as const).map(field=><td key={field}><input aria-label={`第${i+1}部位${field==='name'?'名称':field==='tolerance'?'公差':'量法'}`} value={row[field]} onChange={e=>setTable({measurements:table.measurements.map((r,n)=>n===i?{...r,[field]:e.target.value}:r)})}/></td>)}{row.values.map((value,j)=><td key={j}><input aria-label={`${row.name||`第${i+1}部位`} ${table.sizes[j]}`} value={value} maxLength={32} onChange={e=>setTable({measurements:table.measurements.map((r,n)=>n===i?{...r,values:r.values.map((v,k)=>k===j?e.target.value:v)}:r)})}/></td>)}<td><Button onClick={()=>setTable({measurements:table.measurements.filter((_,n)=>n!==i)})}>删除部位</Button></td></tr>)}</tbody></table></div><Button onClick={()=>setTable({measurements:[...table.measurements,{pointId:createClientRequestId(),name:'',tolerance:'',method:'',values:table.sizes.map(()=>'')}]})}>添加测量部位</Button><label>跳码规则 / 客户尺寸依据<textarea aria-label="跳码规则 / 客户尺寸依据" value={table.gradingNote} maxLength={4000} onChange={e=>setTable({gradingNote:e.target.value})}/></label><label>成果说明<textarea aria-label="成果说明" value={body.note} maxLength={4000} onChange={e=>edit({...body,note:e.target.value})}/></label><div className="development-technical-actions"><Button onClick={()=>void save('save')}>保存成果草稿</Button><Button variant="primary" onClick={()=>void save('publish')}>发布技术成果</Button></div></fieldset>{message&&<p role="status">{message}</p>}
 </section>;
}

export function FirstRoundOriginalPaperNode({controller,task}:{controller:Controller;task:DigitalTask}){
 const {state,busy,uncertainWrite,run}=controller,technical=state?.technical;
 const artifact=technical?.artifacts.find(a=>a.status==="published");
 const [artifactDirty,setArtifactDirty]=useState(false);
 if(!technical?.enrolled||!task.canExecute||task.state!=="ready")return null;
 const disabled=busy||uncertainWrite;
 return <><ArtifactEditor key={task.taskId} controller={controller} task={task} onDirty={setArtifactDirty}/><form onSubmit={e=>{e.preventDefault();if(artifact)void run('complete',{taskId:task.taskId,attachmentIds:[],artifactRef:{id:artifact.artifactSetId,version:artifact.version,scopeRef:technical.scopeRef},note:String(new FormData(e.currentTarget).get('note')??'')});}}><fieldset disabled={disabled||artifactDirty||!artifact||artifact.taskId!==task.taskId}><label>交出说明<textarea aria-label="交出说明" name="note" maxLength={1000}/></label><WorkbenchAction disabled={disabled||artifactDirty||!artifact||artifact.taskId!==task.taskId} type="submit" variant="primary">纸样完成，交给下一位</WorkbenchAction></fieldset></form></>;
}
