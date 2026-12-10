import {useCallback,useState,type FormEvent} from "react";
import {Button,Surface} from "@dx-rework/ui";
import type {TechnicalSizeTable} from "@dx-rework/contracts/first-development-paper";
import {createWebUrls} from "../url-contract.js";
import {Header,Shell} from "./components.js";
import type {FirstClerkTask} from "./first-development-execution-client.js";
import {confirmInApp} from "./system-dialog.js";
import {useOriginalReadback} from "./first-development-board-work.js";
const urls=createWebUrls(import.meta.env.BASE_URL);
type Feedback={commentId:string;version:number;decision:"approved"|"changes_required"|"noted";
  text:string;occurredAt:string|null;occurredDate:string|null;recordedAt:string};
type FeedbackView={sourceId:string;latestVersion:number;latestNote:Feedback|null;latestFinal:Feedback|null;
  approvalOnly?:boolean;canRecordApproval?:boolean};
type Artifact={artifactSetId:string;version:number;baseSizeTable:TechnicalSizeTable;pltAttachmentIds:string[]};
type ReviewView={sourceId:string;taskId:string;comment:Feedback;canReuse:boolean;used:Artifact|null;candidate:Artifact|null;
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
    if(!original||original.canRecordApproval===false||ctl.busy||ctl.pending)return;
    const form=new FormData(event.currentTarget);
    const decision=(event.nativeEvent as SubmitEvent).submitter?.getAttribute("value")??"noted";
    if(decision!=="noted"&&decision!=="approved"&&decision!=="changes_required"||original.approvalOnly&&decision!=="approved")return;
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
    {ctl.view&&ctl.view.canRecordApproval!==false&&<form onSubmit={event=>void save(event)}>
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
          <Button type="submit" value="approved">登记最终批复：认可</Button>
          {!ctl.view.approvalOnly&&<Button type="submit" value="changes_required">登记最终批复：需修改</Button>}</div>
      </fieldset>
    </form>}
  </section>;
}
export function FirstDevelopmentSizeReviewEntry({task}:{task:FirstClerkTask}){
  const base=`digital-production/sources/${task.sourceId}/execution/technical`;
  const validate=useCallback((view:ReviewView)=>view.taskId===task.taskId&&view.sourceId===task.sourceId,[task.taskId,task.sourceId]);
  const ctl=useOriginalReadback(`${base}/size-reviews/${task.taskId}`,`${base}/size-review`,validate);
  const view=ctl.view,artifact=view?.used??view?.candidate;
  async function reuse(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!view?.canReuse||!view.candidate||view.result)return;
    const note=String(new FormData(event.currentTarget).get("note")??"").trim();
    if(!note)return;
    await ctl.submit({taskId:task.taskId,expectedReviewVersion:1,finalCommentId:view.comment.commentId,
      finalCommentVersion:view.comment.version,decision:"reuse",artifactSetId:view.candidate.artifactSetId,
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
        <ul>{artifact.pltAttachmentIds.map((id,index)=><li key={id}><a href={urls.apiUrl(`${base}/attachments/${id}/download`)}>下载原纸样 {index+1}</a></li>)}</ul>
      </section>}
      {view?.result?<p role="status">已复核：{view.result.note}</p>:view&&!view.canReuse?<p>当前没有可沿用的纸样，暂不能办理。</p>:null}
      {view?.canReuse&&!view.result&&<form onSubmit={event=>void reuse(event)}><fieldset disabled={ctl.busy||ctl.pending}>
        <label>复核说明<input required maxLength={2000} name="note"/></label>
        <Button type="submit">确认沿用原纸样</Button>
        <p>如需改版，请勿按沿用完成；原改版办理尚未接入。</p>
      </fieldset></form>}
    </Surface>
  </Shell>;
}
