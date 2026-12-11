import {TailReturnEvidencePanel,type TailReturnEvidence} from "./tail-return-evidence.js";
import {useCallback,useRef,useState,type FormEvent} from "react";
import {Button,Surface} from "@dx-rework/ui";
import type {TechnicalSizeTable} from "@dx-rework/contracts/first-development-paper";
import {createWebUrls} from "../url-contract.js";
import {sha256Hex} from "./attachment-upload.js";
import {Header,Shell} from "./components.js";
import {useOriginalReadback} from "./first-development-board-work.js";
import {firstDevelopmentExecutionRequest,type FirstClerkTask} from "./first-development-execution-client.js";

type Issue={issueId:string;roundNumber:number;documentVersion:number;note:string;decision:"patch"|"new_round"|null;tailReturn:TailReturnEvidence};
type PatchView={sourceId:string;taskId:string;roundNumber:number;documentVersion:number;note:string;state:string;
  result:{note:string;attachmentIds:string[]}|null;tailReturn:TailReturnEvidence;
  measurementBasis:{artifact:{id:string;version:number};table:TechnicalSizeTable}|null};
const urls=createWebUrls(import.meta.env.BASE_URL);
const validIssues=(value:Issue[])=>Array.isArray(value);

export function NativeTailReturnDecisionPanel({orderId,onChanged}:{orderId:string;onChanged:()=>void}){
  const path=`pattern-room/orders/${orderId}/development-tail-return`;
  const ctl=useOriginalReadback(path,path,validIssues);
  const issue=ctl.view?.find(row=>row.decision===null);
  const [decision,setDecision]=useState<"patch"|"new_round">("patch");
  if(!issue&&!ctl.pending)return null;
  async function submitDecision(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!issue)return;
    const reason=String(new FormData(event.currentTarget).get("reason")??"").trim();
    if(await ctl.submit({issueId:issue.issueId,expectedVersion:1,decision,reusableArtifacts:decision==="patch",reason},
      rows=>rows.some(row=>row.issueId===issue.issueId&&row.decision===decision)))onChanged();
  }
  return <section aria-label="尾查退回处理">
    {ctl.error&&<p role="alert">{ctl.error}</p>}
    {ctl.pending&&<Button type="button" disabled={ctl.busy} onClick={()=>void ctl.submit().then(ok=>{if(ok)onChanged();})}>重新核对原判定</Button>}
    {issue&&<form onSubmit={event=>void submitDecision(event)}><fieldset disabled={ctl.busy||ctl.pending}>
      <legend>尾查退回处理</legend>
      <p>第 {issue.roundNumber} 轮 · 资料 V{issue.documentVersion}</p>
      <TailReturnEvidencePanel evidence={issue.tailReturn}
        photoUrl={id=>urls.apiUrl(path+"/"+issue.issueId+"/photos/"+id)}/>
      <label>处理方式<select value={decision} onChange={event=>setDecision(event.target.value==="patch"?"patch":"new_round")}>
        <option value="patch">局部补做，关键成果仍可沿用</option>
        <option value="new_round">关键成果不能沿用，重开下一轮</option>
      </select></label>
      <label>判定说明<input name="reason" maxLength={2000} required/></label>
      <Button type="submit">提交主管判定</Button>
    </fieldset></form>}
  </section>;
}

export function NativeTailPatchTaskView({task}:{task:FirstClerkTask}){
  const isTail=task.taskKind==="development_patch_tail_check";
  const path=`digital-production/sources/${task.sourceId}/execution/tail-patch/${isTail?"tail":"work"}/${task.taskId}`;
  const validate=useCallback((value:PatchView)=>value.sourceId===task.sourceId&&value.taskId===task.taskId,[task]);
  const ctl=useOriginalReadback(path,path,validate),view=ctl.view;
  const [photos,setPhotos]=useState<Array<{id:string;name:string}>>([]),[uploading,setUploading]=useState(false),[uploadError,setUploadError]=useState("");
  const active=useRef(false);
  const title=isTail?"补做后原尾查复检":"原轮次局部补做";
  async function upload(files:File[]){
    if(active.current||ctl.pending||view?.state!=="ready"||photos.length+files.length>20)return;
    active.current=true;setUploading(true);setUploadError("");
    try{
      for(const file of files){
        if(!["image/png","image/webp","image/jpeg"].includes(file.type)||!file.size)throw Error("请选择 PNG、WebP 或 JPG 照片");
        const grant=await firstDevelopmentExecutionRequest<{attachmentId:string;uploadMethod:string;uploadUrl:string;uploadFields:Record<string,string>}>(
          `${path}/upload-intents`,"POST",{filename:file.name,mimeType:file.type,sizeBytes:file.size,sha256:await sha256Hex(file),taskId:task.taskId});
        if(grant.uploadMethod!=="POST")throw Error("没有取得原任务照片上传授权");
        const form=new FormData();
        for(const [key,value] of Object.entries(grant.uploadFields))form.append(key,value);
        form.append("file",file);
        if(!(await fetch(grant.uploadUrl,{method:"POST",body:form,credentials:"omit"})).ok)throw Error("照片上传未完成");
        await firstDevelopmentExecutionRequest(`${path}/attachments/${grant.attachmentId}/finalize`,"POST");
        setPhotos(items=>[...items,{id:grant.attachmentId,name:file.name}]);
      }
    }catch(e){setUploadError(e instanceof Error?e.message:"照片未核对");}
    finally{active.current=false;setUploading(false);}
  }
  function submitTask(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(view?.state!=="ready"||!photos.length||active.current||(isTail&&!view.measurementBasis))return;
    const form=new FormData(event.currentTarget),basis=view.measurementBasis;
    const measurements=basis?.table.measurements.map((point,i)=>({name:point.name,
      values:basis.table.sizes.map((_,j)=>String(form.get(`measure-${i}-${j}`)??"").trim())}));
    const attachmentIds=photos.map(photo=>photo.id);
    void ctl.submit({taskId:task.taskId,note:String(form.get("note")??"").trim(),attachmentIds,
      ...(basis?{measurements,expectedArtifact:basis.artifact}:{})},
      fresh=>fresh.state==="completed"&&attachmentIds.every(id=>fresh.result?.attachmentIds.includes(id)));
  }
  return <Shell active="我的待办"><Header title={title} badge="开发"/><Surface>
    <a href={urls.pageUrl("ui/my-tasks")}>返回我的待办</a>
    {(ctl.error||uploadError)&&<p role="alert">{ctl.error||uploadError}</p>}
    {(ctl.pending||(!view&&ctl.error))&&<Button type="button" disabled={ctl.busy} onClick={()=>void ctl.submit()}>重新核对原记录</Button>}
    {view&&<><p>第 {view.roundNumber} 轮 · 资料 V{view.documentVersion}</p>
      <TailReturnEvidencePanel evidence={view.tailReturn} photoUrl={id=>urls.apiUrl(path+"/return-photos/"+id)}/></>}
    {view?.state==="ready"&&isTail&&!view.measurementBasis&&<p role="alert">本轮已发布尺寸已不可沿用。</p>}
    {view?.state==="ready"&&(!isTail||view.measurementBasis)&&<form onSubmit={submitTask}><fieldset disabled={ctl.busy||ctl.pending||uploading}>
      {view.measurementBasis&&<><p>纸样第 {view.measurementBasis.artifact.version} 版，单位 {view.measurementBasis.table.unit}</p>
        {view.measurementBasis.table.measurements.map((point,i)=><div key={point.pointId}>{view.measurementBasis!.table.sizes.map((size,j)=><label key={size}>
          {point.name} {size} 实测<input required aria-label={`${point.name} ${size} 实测`} name={`measure-${i}-${j}`} maxLength={32}/>
        </label>)}</div>)}</>}
      <label>{isTail?"选择复检照片":"选择补做成果照片"}<input type="file" multiple accept="image/png,image/webp,image/jpeg"
        onChange={event=>void upload(Array.from(event.currentTarget.files??[]))}/></label>
      <ul aria-label="已就绪照片">{photos.map(photo=><li key={photo.id}>{photo.name} · 已就绪 <Button type="button"
        onClick={()=>setPhotos(items=>items.filter(item=>item.id!==photo.id))}>移除</Button></li>)}</ul>
      <label>{isTail?"复检说明":"补做说明"}<input name="note" required maxLength={2000}/></label>
      <Button type="submit" disabled={!photos.length}>{isTail?"确认原轮复检通过":"提交原轮补做"}</Button>
    </fieldset></form>}
    {view?.result&&<p role="status">{isTail?"原轮复检通过，已交设计确认。":"已完成补做，已交原尾查人复检。"}</p>}
  </Surface></Shell>;
}
