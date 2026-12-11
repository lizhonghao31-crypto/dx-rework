import {TailReturnEvidencePanel,type TailReturnEvidence} from "./tail-return-evidence.js";
import {useCallback,useEffect,useRef,useState,type FormEvent} from "react";
import {Button,Surface} from "@dx-rework/ui";
import {DevelopmentDocumentSchema,type DevelopmentDocument} from "@dx-rework/contracts/first-development-form";
import {createWebUrls} from "../url-contract.js";
import {Header,Shell} from "./components.js";
import {createClientRequestId} from "./client-request-id.js";
import {ExecutionResponseError,firstDevelopmentExecutionRequest,type FirstClerkTask} from "./first-development-execution-client.js";
import {useOriginalReadback} from "./first-development-board-work.js";
import {confirmInApp} from "./system-dialog.js";

const urls=createWebUrls(import.meta.env.BASE_URL);
const sourcePath=(id:string)=>`digital-production/sources/${id}/development`;
const description=(reason:unknown)=>reason instanceof Error?reason.message:"原复版回执暂未核对";
type Ref={commentId:string;commentVersion:number;roundNumber:number;attachmentId:string};
type Draft={version:number;basedOnRound:number;basisVersion:number;brief:{note:string;instructions:string;references:Ref[]}};
type View={sourceId:string;roundNumber:number;documentVersion:number;instructions:string;canStart:boolean;draft:Draft|null;referenceChoices:Array<Ref&{name:string}>};
type Operation={key:string;path:string;method:"PUT"|"POST";body:unknown;verify:(v:View)=>boolean;after?:(v:View)=>void;sent:boolean};
const refKey=(v:Ref)=>v.commentId+":"+v.attachmentId;

/** One existing development-document toolbar entry; comments provide only their original images. */
export function NativeBoardRevisionControl({sourceId,style}:{sourceId:string;style:string}){
 const base=sourcePath(sourceId);
 const [view,setView]=useState<View|null>(null),[draft,setDraft]=useState<Draft|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const [pending,setPending]=useState(false),[receipt,setReceipt]=useState(""),[pick,setPick]=useState(false);
 const operation=useRef<Operation|null>(null),working=useRef(false),dialog=useRef<HTMLDialogElement|null>(null);
 const mounted=useRef(true);
 const load=useCallback(async(signal?:AbortSignal)=>{
  const fresh=await firstDevelopmentExecutionRequest<View>(base+"/rounds","GET",undefined,undefined,signal);
  if(fresh.sourceId!==sourceId)throw Error("复版资料不是本单");
  if(mounted.current&&!signal?.aborted)setView(fresh);
  return fresh;
 },[base,sourceId]);
 useEffect(()=>{
  mounted.current=true;
  const abort=new AbortController();
  // Before original material verification there is no board revision surface.
  void load(abort.signal).catch(reason=>{if(!abort.signal.aborted)setError(description(reason));});
  return ()=>{mounted.current=false;abort.abort();};
 },[load]);
 useEffect(()=>{if(draft&&dialog.current&&!dialog.current.open)dialog.current.showModal();},[draft]);
 async function send(op:Operation){
  if(working.current)return;
  working.current=true;operation.current=op;setBusy(true);setError("");
  try{
    if(!op.sent){await firstDevelopmentExecutionRequest(op.path,op.method,op.body,op.key);op.sent=true;}
    const next=await load();
    if(!op.verify(next))throw Error("原操作已提交，暂未核对到同一复版版本");
    operation.current=null;setPending(false);op.after?.(next);
  }catch(reason){
    if(!op.sent&&reason instanceof ExecutionResponseError&&!reason.unclear)operation.current=null;
    setPending(Boolean(operation.current));setError(description(reason));
  }finally{working.current=false;setBusy(false);}
 }
 function save(value:Draft,after:(v:View)=>void){
  const expected=value.version+1;
  void send({key:createClientRequestId(),path:base+"/round-draft",method:"PUT",
   body:{basedOnRound:value.basedOnRound,basisVersion:value.basisVersion,expectedDraftVersion:value.version,brief:value.brief},
   verify:v=>v.draft?.version===expected&&v.draft.basedOnRound===value.basedOnRound&&v.draft.basisVersion===value.basisVersion,
   after,sent:false});
 }
 function begin(){
  if(!view||working.current||pending)return;
  if(view.draft){setPick(false);setDraft(view.draft);return;}
  if(!view.canStart)return;
  save({version:0,basedOnRound:view.roundNumber,basisVersion:view.documentVersion,
    brief:{note:"",instructions:view.instructions,references:[]}},v=>setDraft(v.draft));
 }
 async function close(){
  if(working.current||pending)return;
  if(draft&&view?.draft&&JSON.stringify(draft.brief)!==JSON.stringify(view.draft.brief)&&!await confirmInApp("有未保存的复版修改，返回本单资料？"))return;
  setPick(false);setDraft(null);
 }
 function publish(){
  if(!draft||!view?.canStart||pending||working.current||!draft.brief.note.trim()&&!draft.brief.references.length)return;
  const commit=(saved:Draft)=>{
    const round=saved.basedOnRound+1,version=saved.basisVersion+1;
    void send({key:createClientRequestId(),path:base+"/round-publish",method:"POST",body:{basedOnRound:saved.basedOnRound,
      basisVersion:saved.basisVersion,expectedDraftVersion:saved.version},verify:v=>v.roundNumber===round&&v.documentVersion===version&&v.draft===null,
      after:()=>{setDraft(null);setReceipt(`第 ${round} 轮复版已发布 · 资料 V${version}`);},sent:false});
  };
  if(JSON.stringify(draft.brief)===JSON.stringify(view.draft?.brief))commit(draft);
  else save(draft,v=>{setDraft(v.draft);if(v.draft)queueMicrotask(()=>commit(v.draft!));});
 }
 function update(changes:Partial<Draft["brief"]>){setDraft(previous=>previous?{...previous,brief:{...previous.brief,...changes}}:null);}
 const changeReference=(ref:Ref,checked:boolean)=>{
   if(!draft)return;
   const retained=draft.brief.references.filter(r=>r.attachmentId!==ref.attachmentId);
   update({references:checked?[...retained,{commentId:ref.commentId,commentVersion:ref.commentVersion,roundNumber:ref.roundNumber,attachmentId:ref.attachmentId}]:retained});
 };
 return <>{view&&<Button type="button" disabled={busy||pending||!view.draft&&!view.canStart} onClick={begin}>{view.draft?"继续复版":"发起复版"}</Button>}
   {view&&!view.canStart&&!view.draft&&<span>请先完成本轮尾查与内部交接</span>}
   {!draft&&view&&error&&<span role="alert">{error}</span>}
   {!draft&&pending&&operation.current&&<Button disabled={busy} onClick={()=>operation.current&&void send(operation.current)}>核对原提交</Button>}
   {receipt&&<span role="status">{receipt}</span>}
   {draft&&<dialog ref={dialog} aria-label="复版编辑" onCancel={event=>{event.preventDefault();void close();}}>
     <header><h2>复版编辑</h2><p>{style} · 第 {draft.basedOnRound+1} 轮草稿 · 依据资料 V{draft.basisVersion}</p>
      <Button type="button" disabled={busy||pending} onClick={()=>void close()}>返回本单资料</Button></header>
     {error&&<p role="alert">{error}</p>}
     {pending&&operation.current&&<Button disabled={busy} onClick={()=>operation.current&&void send(operation.current)}>核对原提交</Button>}
     {pick?<section aria-label="同单已保存评语图片">
      {!view?.referenceChoices.length&&<p>本单没有已保存、可引用的评语图片。</p>}
      {(view?.referenceChoices??[]).map(ref=><div key={refKey(ref)}>
       <label><input type="checkbox" checked={draft.brief.references.some(x=>refKey(x)===refKey(ref))}
        disabled={busy||pending} onChange={event=>changeReference(ref,event.currentTarget.checked)}/>{ref.name} · 第 {ref.roundNumber} 轮</label>
       <a href={urls.apiUrl(base+"/board-comment-images/"+ref.attachmentId)} target="_blank" rel="noreferrer">查看原图</a>
      </div>)}
      <Button type="button" disabled={busy||pending} onClick={()=>setPick(false)}>引用所选图片</Button>
     </section>:<fieldset disabled={busy||pending}>
      <label>本次修改要求<textarea aria-label="本次修改要求" maxLength={4000} value={draft.brief.note} onChange={event=>update({note:event.currentTarget.value})}/></label>
      <Button type="button" onClick={()=>setPick(true)}>引用评语图片</Button>
      {draft.brief.references.length>0&&<ul aria-label="本轮引用图片">{draft.brief.references.map(ref=><li key={refKey(ref)}>
       {view?.referenceChoices.find(item=>refKey(item)===refKey(ref))?.name??"引用原件"}
       <Button type="button" onClick={()=>changeReference(ref,false)}>移除引用</Button></li>)}</ul>}
      <label>原制作说明<textarea aria-label="原制作说明" maxLength={DevelopmentDocumentSchema.shape.instructions.maxLength??undefined} value={draft.brief.instructions} onChange={event=>update({instructions:event.currentTarget.value})}/></label>
     </fieldset>}
     <footer>
      <Button type="button" disabled={busy||pending||pick} onClick={()=>save(draft,v=>setDraft(v.draft))}>保存草稿</Button>
      <Button type="button" variant="primary" disabled={busy||pending||pick||!view?.canStart||!draft.brief.note.trim()&&!draft.brief.references.length}
       onClick={publish}>发布复版</Button>
     </footer>
   </dialog>}
 </>;
}

type Arrangement={sourceId:string;roundNumber:number;documentVersion:number;taskId:string;assigneeId:string|null;state:string;candidates:Array<{id:string;name:string}>};
export function NativeBoardArrangementEntry({task}:{task:FirstClerkTask}){
 const path=sourcePath(task.sourceId)+`/rounds/${task.routeVersion}/arrangement`;
 const label=task.taskKind==="development_tail_check"?"尾查":"纸样";
 const query="?"+new URLSearchParams({taskId:task.taskId});
 const validate=useCallback((v:Arrangement)=>v.sourceId===task.sourceId&&v.roundNumber===task.routeVersion&&v.taskId===task.taskId,[task.sourceId,task.routeVersion,task.taskId]);
 const ctl=useOriginalReadback(path+query,path,validate,"PUT");
 const [assignee,setAssignee]=useState("");
 function assign(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!assignee||!ctl.view||ctl.pending||ctl.busy)return;
  void ctl.submit({taskId:task.taskId,roundNumber:task.routeVersion,documentVersion:ctl.view.documentVersion,assigneeId:assignee},v=>v.assigneeId===assignee);
 }
 return <Shell active="我的待办"><Header title={`本轮复版${label}安排`} badge={task.identity?.designStyleNo??"开发"}/>
  <Surface><a href={urls.pageUrl("ui/my-tasks")}>返回我的待办</a>
   {ctl.error&&<p role="alert">{ctl.error}</p>}
   {(ctl.pending||(!ctl.view&&ctl.error))&&<Button disabled={ctl.busy} onClick={()=>void ctl.submit()}>核对原安排</Button>}
   {ctl.view?.assigneeId?<p role="status">第 {task.routeVersion} 轮原{label}待办已分派</p>:ctl.view&&<form onSubmit={assign}>
     <label>原{label}岗位<select required value={assignee} disabled={ctl.busy||ctl.pending} onChange={e=>setAssignee(e.currentTarget.value)}>
      <option value="">请选择</option>{ctl.view.candidates.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
     <Button type="submit" disabled={!assignee||ctl.busy||ctl.pending}>保存本轮{label}安排</Button>
   </form>}
  </Surface></Shell>;
}

type Basis={sourceId:string;taskId:string;roundNumber:number;documentVersion:number;note:string;
 document:DevelopmentDocument;referenceImages:Array<{attachmentId:string;name:string}>;tailReturn?:TailReturnEvidence};
export function NativeBoardBasisPanel({task}:{task:FirstClerkTask}){
 const path=sourcePath(task.sourceId)+`/rounds/${task.routeVersion}/board-basis`,query="?"+new URLSearchParams({taskId:task.taskId});
 const validate=useCallback((v:Basis)=>v.sourceId===task.sourceId&&v.roundNumber===task.routeVersion&&v.taskId===task.taskId,
   [task.sourceId,task.routeVersion,task.taskId]);
 const ctl=useOriginalReadback(path+query,path,validate);
 const link=(id:string)=>urls.apiUrl(path+"/attachments/"+id+query);
 return <section aria-label="本轮制作依据">
  {ctl.error&&<><p role="alert">{ctl.error}</p><Button type="button" onClick={()=>void ctl.submit()}>重读本轮依据</Button></>}
  {ctl.view&&<><h2>本轮制作依据 · 第 {ctl.view.roundNumber} 轮 · 资料 V{ctl.view.documentVersion}</h2>
   <p>{ctl.view.note}</p><p>{ctl.view.document.instructions}</p>
   {ctl.view.tailReturn&&<TailReturnEvidencePanel evidence={ctl.view.tailReturn} photoUrl={link}/>}
   {!!ctl.view.referenceImages.length&&<ul aria-label="本轮发布的说明图">{ctl.view.referenceImages.map(img=><li key={img.attachmentId}>
    <a href={link(img.attachmentId)} target="_blank" rel="noreferrer">{img.name}</a></li>)}</ul>}
   {!!ctl.view.document.files.length&&<ul aria-label="本轮正式原件">{ctl.view.document.files.map(file=><li key={file.attachmentId}>
    <a href={link(file.attachmentId)} target="_blank" rel="noreferrer">原{file.kind}</a></li>)}</ul>}
  </>}
 </section>;
}
