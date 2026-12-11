import {useCallback,useRef,useState,type FormEvent} from "react";
import {Button,Surface} from "@dx-rework/ui";
import type {SaveTechnicalArtifact,TechnicalArtifactBody,TechnicalSizeTable} from "@dx-rework/contracts/first-development-paper";
import {createWebUrls} from "../url-contract.js";
import {Header,Shell} from "./components.js";
import type {FirstClerkTask} from "./first-development-execution-client.js";
import {confirmInApp} from "./system-dialog.js";
import {useOriginalReadback} from "./first-development-board-work.js";
import {uploadFirstPaperPlot} from "./first-development-paper-client.js";
const urls=createWebUrls(import.meta.env.BASE_URL);
type Feedback={commentId:string;version:number;decision:"approved"|"changes_required"|"noted";
  text:string;occurredAt:string|null;occurredDate:string|null;recordedAt:string};
type FeedbackView={sourceId:string;latestVersion:number;latestNote:Feedback|null;latestFinal:Feedback|null;
  approvalOnly?:boolean;canRecordApproval?:boolean;canRecordChangesRequired?:boolean};
type Artifact={artifactSetId:string;version:number;baseSizeTable:TechnicalSizeTable;pltAttachmentIds:string[]};
type Revision={expectedDocumentVersion:number;expectedVersion:number;publishedForTask:boolean;body:TechnicalArtifactBody};
type ReviewView={sourceId:string;taskId:string;comment:Feedback;canReuse:boolean;used:Artifact|null;candidate:Artifact|null;revision?:Revision|null;revisionBasis?:Artifact|null;
  result:{id:string;decision:"reuse"|"revise";note:string;reviewedAt:string}|null};
const timeFormat=new Intl.DateTimeFormat("zh-CN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Shanghai"});
function OriginalFeedback({row}:{row:Feedback}){
  const occurred=row.occurredDate??(row.occurredAt?timeFormat.format(new Date(row.occurredAt)):"时间待核");
  return <div><p>第 {row.version} 版 · {row.decision==="approved"?"客户认可":row.decision==="changes_required"?"需要修改":"评语"}</p>
    <p>{row.text}</p><p>实际反馈：{occurred}；登记时间：{timeFormat.format(new Date(row.recordedAt))}</p></div>;
}
export function FirstDevelopmentCustomerFeedback({sourceId}:{sourceId:string}){
  const path=`digital-production/sources/${sourceId}/execution/technical/comments`;
  const validate=useCallback((value:FeedbackView)=>value.sourceId===sourceId,[sourceId]);
  const ctl=useOriginalReadback(path,path,validate);
  const [precision,setPrecision]=useState("unknown");
  const [messageText,setMessageText]=useState(""),[evidenceNote,setEvidenceNote]=useState("");
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const original=ctl.view;
    if(!original||ctl.busy||ctl.pending)return;
    const form=new FormData(event.currentTarget);
    const decision=(event.nativeEvent as SubmitEvent).submitter?.getAttribute("value")??"noted";
    if(decision!=="noted"&&decision!=="approved"&&decision!=="changes_required"||original.approvalOnly&&
      (decision==="noted"||decision==="changes_required"&&!original.canRecordChangesRequired)||
      decision==="approved"&&original.canRecordApproval===false)return;
    if(decision!=="noted"&&!await confirmInApp("登记为最终批复，并发给纸样师复核？"))return;
    const input=String(form.get("occurrence")??"");
    if((precision==="date"||precision==="instant")&&!input)return;
    const actualTime=precision==="date"?{precision,date:input}:precision==="instant"?{precision,at:input+(input.length===16?":00":"")+"+08:00"}:{precision};
    const ok=await ctl.submit({roundNumber:1,scopeRef:"整款",expectedVersion:original.latestVersion,
      isFinal:decision!=="noted",decision,text:messageText,evidenceNote,evidenceRefs:[],occurredAt:null,actualTime},
    updated=>(decision==="noted"?updated.latestNote:updated.latestFinal)?.version===original.latestVersion+1);
    if(ok){setMessageText("");setEvidenceNote("");}
  }
  return <section aria-label="客户评语">
    <h3>客户评语</h3>
    {ctl.view?.latestFinal&&<OriginalFeedback row={ctl.view.latestFinal}/>}
    {ctl.view?.latestNote&&<OriginalFeedback row={ctl.view.latestNote}/>}
    {ctl.error&&<p role="alert">{ctl.error}</p>}
    {(ctl.pending||(!ctl.view&&ctl.error))&&<Button type="button" disabled={ctl.busy}
      onClick={async()=>{if(await ctl.submit()){setMessageText("");setEvidenceNote("");}}}>重新核对原记录</Button>}
    {ctl.view?.latestFinal?.decision==="changes_required"&&ctl.view.canRecordApproval===false&&<p>原纸样修订未完成，尚不能登记客户再次认可。</p>}
    {ctl.view&&(!ctl.view.approvalOnly||ctl.view.canRecordApproval!==false||ctl.view.canRecordChangesRequired)&&<form onSubmit={event=>void save(event)}>
      <fieldset disabled={ctl.busy||ctl.pending}>
        <label>评语<textarea required value={messageText} maxLength={4000} onChange={e=>setMessageText(e.currentTarget.value)}/></label>
        <label>依据说明<input required value={evidenceNote} maxLength={2000} onChange={e=>setEvidenceNote(e.currentTarget.value)}/></label>
        <label>实际反馈时间<select aria-label="实际反馈时间" value={precision} onChange={e=>setPrecision(e.currentTarget.value)}>
          <option value="unknown">时间待核</option><option value="current">现在</option><option value="date">只知道日期</option>
          <option value="instant">日期和时间（北京时间）</option>
        </select></label>
        {precision==="date"&&<label>实际反馈日期<input required name="occurrence" type="date"/></label>}
        {precision==="instant"&&<label>实际反馈时刻<input required name="occurrence" type="datetime-local"/></label>}
        <div>{!ctl.view.approvalOnly&&<Button type="submit" value="noted">保存评语</Button>}
          {ctl.view.canRecordApproval!==false&&<Button type="submit" value="approved">登记最终批复：认可</Button>}
          {(!ctl.view.approvalOnly||ctl.view.canRecordChangesRequired)&&<Button type="submit" value="changes_required">登记最终批复：需修改</Button>}</div>
      </fieldset>
    </form>}
  </section>;
}
function ReviewRevisionFields({revision,reviewPath,comment,taskId,busy,save}:{
  revision:Revision;reviewPath:string;comment:Feedback;taskId:string;busy:boolean;
  save:(input:SaveTechnicalArtifact)=>Promise<void>;
}){
  const [values,setValues]=useState(()=>revision.body.baseSizeTable.measurements.map(row=>[...row.values]));
  const [files,setFiles]=useState<Array<{id:string;name:string}>>([]);
  const [keep,setKeep]=useState(true),[error,setError]=useState(""),[uploading,setUploading]=useState(false);
  const uploadingRef=useRef(false),table=revision.body.baseSizeTable;
  async function upload(fileList:File[]){
    if(uploadingRef.current||busy)return;
    uploadingRef.current=true;setUploading(true);setError("");
    try{
      for(const file of fileList){
        const ready=await uploadFirstPaperPlot(reviewPath,file);
        setFiles(previous=>[...previous,ready]);
      }
    }catch(reason){setError(reason instanceof Error?reason.message:"修订纸样未能就绪");}
    finally{uploadingRef.current=false;setUploading(false);}
  }
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy||uploadingRef.current)return;
    const ids=[...(keep?revision.body.pltAttachmentIds:[]),...files.map(file=>file.id)];
    if(!ids.length)return;
    void save({taskId,scopeRef:"整款",action:"publish",expectedVersion:revision.expectedVersion,
      expectedDocumentVersion:revision.expectedDocumentVersion,body:{...revision.body,pltAttachmentIds:ids,
        basedOnFinalComment:{id:comment.commentId,version:comment.version},
        baseSizeTable:{...table,measurements:table.measurements.map((row,i)=>({...row,values:values[i]!}))}}});
  }
  return <form onSubmit={submit}><fieldset disabled={busy||uploading}>
    <legend>按本次最终反馈修订纸样</legend>
    {error&&<p role="alert">{error}</p>}
    {table.measurements.map((row,i)=><div key={row.pointId}>
      {table.sizes.map((size,j)=><label key={size}>改版 {row.name} {size}<input required maxLength={32}
        value={values[i]![j]} onChange={event=>{const next=event.currentTarget.value;setValues(previous=>previous.map((v,k)=>k===i?v.map((value,n)=>n===j?next:value):v));}}/></label>)}
    </div>)}
    <label><input type="checkbox" checked={keep} onChange={event=>setKeep(event.currentTarget.checked)}/>保留本版已绑定的 PLT</label>
    <label>上传改版 PLT<input type="file" accept=".plt" multiple onChange={event=>{
      const selected=Array.from(event.currentTarget.files??[]);event.currentTarget.value="";void upload(selected);
    }}/></label>
    {files.length>0&&<ul>{files.map(file=><li key={file.id}>{file.name} · 原件已就绪 <Button type="button"
      onClick={()=>setFiles(previous=>previous.filter(row=>row.id!==file.id))}>移除</Button></li>)}</ul>}
    <Button type="submit" disabled={!keep&&!files.length}>发布修订纸样</Button>
  </fieldset></form>;
}
export function FirstDevelopmentSizeReviewEntry({task}:{task:FirstClerkTask}){
  const base=`digital-production/sources/${task.sourceId}/execution/technical`;
  const validate=useCallback((view:ReviewView)=>view.taskId===task.taskId&&view.sourceId===task.sourceId,[task.taskId,task.sourceId]);
  const reviewPath=`${base}/size-reviews/${task.taskId}`;
  const ctl=useOriginalReadback(reviewPath,`${base}/size-review`,validate);
  const [editing,setEditing]=useState(false);
  const view=ctl.view,artifact=view?.used??view?.candidate;
  async function finish(event:FormEvent<HTMLFormElement>,decision:"reuse"|"revise"){

    event.preventDefault();
    if(!view?.candidate||view.result||!(decision==="reuse"?view.canReuse:view.revision?.publishedForTask&&!editing))return;
    const note=String(new FormData(event.currentTarget).get("note")??"").trim();
    if(!note)return;
    await ctl.submit({taskId:task.taskId,expectedReviewVersion:1,finalCommentId:view.comment.commentId,
      finalCommentVersion:view.comment.version,decision,artifactSetId:view.candidate.artifactSetId,
      artifactVersion:view.candidate.version,note},updated=>Boolean(updated.result&&updated.used?.version===view.candidate?.version));
  }
  return <Shell active="我的待办"><Header title="纸样尺寸复核" badge="开发"/>
    <Surface><a href={urls.pageUrl("ui/my-tasks")}>返回我的待办</a>
      {ctl.error&&<p role="alert">{ctl.error}</p>}
      {(ctl.pending||(!view&&ctl.error))&&<Button type="button" disabled={ctl.busy} onClick={()=>void ctl.submit()}>重新核对原记录</Button>}
      {view&&<OriginalFeedback row={view.comment}/>}
      {artifact&&<section aria-label="原纸样">
        <h3>{view?.used?"已采用":"待复核"}纸样 · 第 {artifact.version} 版</h3>
        <p>基码：{artifact.baseSizeTable.baseSize}（{artifact.baseSizeTable.unit}）</p>
        <table><thead><tr><th>测量部位</th>{artifact.baseSizeTable.sizes.map(size=><th key={size}>{size}</th>)}</tr></thead>
        <tbody>{artifact.baseSizeTable.measurements.map(row=><tr key={row.pointId}><th>{row.name}</th>{row.values.map((value,index)=><td key={artifact.baseSizeTable.sizes[index]}>{value}</td>)}</tr>)}</tbody></table>
        <ul>{artifact.pltAttachmentIds.map((id,index)=><li key={id}><a href={urls.apiUrl(`${reviewPath}/attachments/${id}/download`)}>下载原纸样 {index+1}</a></li>)}</ul>
      </section>}
      {view?.revisionBasis&&view.revisionBasis.version!==artifact?.version&&<details>
        <summary>查看改版前纸样 · 第 {view.revisionBasis.version} 版</summary>
        <table><thead><tr><th>测量部位</th>{view.revisionBasis.baseSizeTable.sizes.map(size=><th key={size}>{size}</th>)}</tr></thead>
          <tbody>{view.revisionBasis.baseSizeTable.measurements.map(row=><tr key={row.pointId}><th>{row.name}</th>
            {row.values.map((value,index)=><td key={view.revisionBasis!.baseSizeTable.sizes[index]}>{value}</td>)}</tr>)}</tbody></table>
        <ul>{view.revisionBasis.pltAttachmentIds.map((id,index)=><li key={id}>
          <a href={urls.apiUrl(`${reviewPath}/attachments/${id}/download`)}>下载改版前纸样 {index+1}</a></li>)}</ul>
      </details>}
      {view?.result?<p role="status">已复核：{view.result.note}</p>:view&&!view.canReuse&&!view.revision?<p>当前没有可办理的纸样成果。</p>:null}
      {view?.revision&&!view.result&&(!view.revision.publishedForTask||editing)&&
        <ReviewRevisionFields key={view.revision.expectedVersion} revision={view.revision} reviewPath={reviewPath}
          comment={view.comment} taskId={task.taskId} busy={ctl.busy||ctl.pending} save={async input=>{
            if(await ctl.submit(input,updated=>Boolean(updated.revision?.publishedForTask&&updated.candidate?.version===input.expectedVersion+1),`${base}/artifacts`))setEditing(false);
          }}/>}
      {view?.revision?.publishedForTask&&!editing&&!view.result&&<p role="status">
        修订纸样已发布，完成本次改版后由原设计师登记客户实际复批。
        <Button type="button" disabled={ctl.busy||ctl.pending} onClick={()=>setEditing(true)}>继续修订纸样</Button>
      </p>}
      {view&&!view.result&&(view.canReuse||view.revision?.publishedForTask&&!editing)&&
        <form onSubmit={event=>void finish(event,view.canReuse?"reuse":"revise")}><fieldset disabled={ctl.busy||ctl.pending}>
          <label>复核说明<input required maxLength={2000} name="note"/></label>
          <Button type="submit">{view.canReuse?"确认沿用原纸样":"按改版完成复核"}</Button>
        </fieldset></form>}
    </Surface>
  </Shell>;
}
