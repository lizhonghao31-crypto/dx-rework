import {useContext,useEffect,useRef,useState} from 'react';
import {Dialog,DialogHeader} from '@astryxdesign/core/Dialog';
import {Button} from '@dx-rework/ui';
import type {DevelopmentBoardBrief,DevelopmentRevision} from '@dx-rework/contracts/digital-development-rounds';
import {projectDevelopmentSewingRows,type DevelopmentDocument,type DevelopmentSheet} from '@dx-rework/contracts/digital-development';
import {developmentIssues} from './digital-development-validation.js';
import {createClientRequestId} from './client-request-id.js';
import {developmentSizeQuantityInputs,editableDevelopmentDocument} from './digital-development-editing.js';
import {DevelopmentDocumentFields} from './development-document-fields.js';
import {DocumentChapterScope} from './document-editor.js';
import {digitalRequest,DigitalRequestError} from './digital-production-api.js';
import {DesignerBoardDraftReadbackContext} from './designer-board-draft-readback.js';
import {uploadAttachmentWithRecovery} from './attachment-upload-recovery.js';
import {uploadPatternMaterial} from './pattern-material-upload.js';
import {useDigitalDetailNavigationGuard} from './use-digital-detail-navigation-guard.js';
import {createWebUrls} from '../url-contract.js';
import './development-board-revision-dialog.css';

export type BoardCommentImage={attachmentId:string;name:string;latestFeedback?:boolean;ref:DevelopmentBoardBrief['references'][number]['ref']};
const commentImageKey=(commentId:string,attachmentId:string)=>`${commentId}:${attachmentId}`;
export type BoardRevisionDraft={version:number;payload:DevelopmentRevision};
const urls=createWebUrls(import.meta.env.BASE_URL);
const urlFor=(path:string)=>urls.apiUrl('digital-production/'+path);
export function initialBoardRevision(sheet:DevelopmentSheet):DevelopmentRevision{
 return {basedOnRound:sheet.roundNumber??1,document:editableDevelopmentDocument(sheet.document!),
  origin:'客户新增要求',customerComment:'',internalProblem:'',explanation:'',categories:['其他'],affectedNodes:['纸样','裁板','车板'],outputKind:'整件样板',
  boardBrief:{basisVersion:sheet.version,note:'',references:[],uploads:[]}};
}

export function DevelopmentBoardRevisionDialog({sheet,draft,choices,onClose,onPublished,onSaved,publicationBlock}:{
 sheet:DevelopmentSheet;draft:BoardRevisionDraft;choices:BoardCommentImage[];onClose:()=>void;
 onSaved:(draft:BoardRevisionDraft)=>void;publicationBlock?:string|undefined;onPublished:(round:number)=>void;
}){
 const sourceId=sheet.sourceId,base=`sources/${sourceId}/development`;
 const draftReadback=useContext(DesignerBoardDraftReadbackContext);
 const [document,setDocument]=useState(draft.payload.document),[brief,setBrief]=useState(draft.payload.boardBrief!);
 const [version,setVersion]=useState(draft.version),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[receipt,setReceipt]=useState('');
 const [screen,setScreen]=useState<'edit'|'images'>('edit'),[selection,setSelection]=useState<string[]>([]),[zoom,setZoom]=useState<{src:string;name:string}|null>(null);
 const [confirmClose,setConfirmClose]=useState(false),[unknown,setUnknown]=useState(false);
 const [fileKind,setFileKind]=useState<DevelopmentDocument['files'][number]['kind']>('款图');
 const [quantity,setQuantity]=useState(document.quantity==null?'':String(document.quantity));
 const [sizeQuantities,setSizeQuantities]=useState(developmentSizeQuantityInputs(document));
 const [fileNames,setFileNames]=useState<Record<string,string>>({});
 const staleBasis=brief.basisVersion!==sheet.version;
 const [fullscreen,setFullscreen]=useState(()=>window.matchMedia('(max-width: 720px)').matches);
 const previewUrls=useRef(new Map<string,string>()),successfulUploads=useRef(new Map<string,string>());
 const measurements=useRef<string[]>([]),writing=useRef(false);
 const attempt=useRef<{stage:'save'|'publish';body:unknown;key:string}|null>(null);
 const rebaseRequest=useRef<{body:{expectedDraftVersion:number;basedOnRound:number;expectedPreviousBasisVersion:number;expectedBasisVersion:number};key:string}|null>(null);
 if(measurements.current.length!==document.measurements.length)
  measurements.current=document.measurements.map((_,i)=>measurements.current[i]??createClientRequestId());
 useDigitalDetailNavigationGuard(dirty||unknown,busy,writing,'有未保存或待确认的复版资料。');
 useEffect(()=>{const media=window.matchMedia('(max-width: 720px)');const change=()=>setFullscreen(media.matches);media.addEventListener('change',change);change();return()=>media.removeEventListener('change',change);},[]);
 useEffect(()=>()=>{for(const url of previewUrls.current.values())URL.revokeObjectURL(url);},[]);
 const close=()=>{if(writing.current||unknown)return;if(zoom){setZoom(null);return;}if(screen==='images'){setScreen('edit');return;}if(dirty)setConfirmClose(true);else onClose();};
 const edit=(patch:Partial<DevelopmentDocument>)=>{setDocument(current=>({...current,...patch}));setDirty(true);setReceipt('');};
 const editBrief=(patch:Partial<DevelopmentBoardBrief>)=>{setBrief(current=>({...current,...patch}));setDirty(true);setReceipt('');};
 const hasSewingRows=Boolean(document.workbenchSheet&&(document.templateConfirmed||document.workbenchSheet.sewingRows.length||draft.payload.document.workbenchSheet?.sewingRows.length));
 const projection=hasSewingRows?projectDevelopmentSewingRows(document):undefined;
 const working:DevelopmentRevision={...draft.payload,document:projection?.document??document,boardBrief:brief};
 const applySelection=()=>{
  const references:DevelopmentBoardBrief['references']=[];
  for(const picked of selection){
   const choice=choices.find(item=>commentImageKey(item.ref.commentId,item.attachmentId)===picked);if(!choice)continue;
   const same=references.find(item=>item.ref.commentId===choice.ref.commentId&&item.ref.version===choice.ref.version);
   if(same)same.attachmentIds.push(choice.attachmentId);else references.push({ref:choice.ref,attachmentIds:[choice.attachmentId]});
  }
  if(selection.length+brief.uploads.length>12){setError('本轮说明图最多 12 张');return;}
  editBrief({references});setError('');setScreen('edit');
 };
 const selected=brief.references.flatMap(row=>row.attachmentIds.map(id=>({id,name:choices.find(item=>item.attachmentId===id)?.name??'原评语图',
  src:urlFor(`${base}/attachments/${id}`),source:'评语引用'}))).concat(brief.uploads.map(id=>({id,
  name:fileNames[id]??'本轮说明图',src:previewUrls.current.get(id)??urlFor(`${base}/board-brief/uploads/${id}`),source:'本轮上传'})));
 const upload=async(files:File[])=>{
  if(writing.current||unknown||!files.length)return;
  if(files.length+selected.length>12){setError('本轮说明图最多 12 张');return;}
  writing.current=true;setBusy(true);setError('');
  try{
   const {maxUploadBytes}=await digitalRequest<{maxUploadBytes:number}>(base+'/upload-limits');
   for(const original of files){
    if(!['image/jpeg','image/png','image/webp'].includes(original.type))throw Error('请选择 JPG、PNG 或 WebP 图片');
    const id=await uploadPatternMaterial(original,async file=>(await uploadAttachmentWithRecovery(file,`development-board:${base}:${brief.basisVersion}`,{
     createIntent:input=>digitalRequest(base+'/board-brief/uploads','POST',{basisVersion:brief.basisVersion,file:input},createClientRequestId()),
     finalize:attachmentId=>digitalRequest(`${base}/attachments/${attachmentId}/finalize`,'POST',{}),
    },undefined,undefined,original)).attachmentId,maxUploadBytes);
    previewUrls.current.set(id,URL.createObjectURL(original));setFileNames(names=>({...names,[id]:original.name}));
    setBrief(current=>current.uploads.includes(id)?current:{...current,uploads:[...current.uploads,id]});setDirty(true);
   }
  }catch(reason){setError(reason instanceof Error?reason.message:'说明图还没有上传成功');}finally{writing.current=false;setBusy(false);}
 };
 const send=async(stage:'save'|'publish',body:unknown)=>{
  const prior=attempt.current;
  const key=prior?.stage===stage&&JSON.stringify(prior.body)===JSON.stringify(body)?prior.key:createClientRequestId();
  attempt.current={stage,body,key};
  if(stage==='save'&&draftReadback)return draftReadback.write<{draftVersion:number;sourceId:string;roundNumber:number}>(sourceId,working.basedOnRound,body,key);
  return digitalRequest<{draftVersion:number;sourceId:string;roundNumber:number}>(base+(stage==='save'?'/round-draft':'/round-publish'),stage==='save'?'PUT':'POST',body,key);
 };
 const act=async(publish:boolean)=>{
  if(writing.current||staleBasis||publish&&publicationBlock&&!unknown)return;
  if(publish&&!unknown&&!brief.note.trim()&&!selected.length){setError('请填写本次修改要求，或引用／上传能说明要求的图片');return;}
  if(publish&&!unknown){
   const issues=developmentIssues(working.document,hasSewingRows?String(working.document.quantity??''):quantity,measurements.current,true,working,
    hasSewingRows?undefined:sizeQuantities,sheet.document?.orderDate===null);
   if(projection?.issues.length){setError(projection.issues.map(row=>row.message).join('；'));return;}
   if(issues.length){setError(issues.map(row=>row.message).join('；'));return;}
  }
  writing.current=true;setBusy(true);setError('');setReceipt('');
  try{
   let expected=version;
   const unresolved=unknown?attempt.current:null;
   if(unresolved?.stage!=='publish'&&(dirty||!publish)){
    const payload={expectedDraftVersion:version,revision:working};
    const result=await send('save',unresolved?.body??payload);
    if(!Number.isSafeInteger(result.draftVersion)||result.draftVersion!==version+1)throw Error('草稿写入回执无法核对');
    expected=result.draftVersion;setVersion(expected);setDirty(false);setUnknown(false);attempt.current=null;
    onSaved({version:expected,payload:working});setReceipt('本轮复版草稿已保存');
   }
   if(publish||unresolved?.stage==='publish'){
    const result=await send('publish',{basedOnRound:working.basedOnRound,expectedDraftVersion:expected});
    if(result.sourceId!==sourceId||result.roundNumber!==working.basedOnRound+1)throw Error('发布回执的原单或轮次无法核对');
    attempt.current=null;setUnknown(false);setDirty(false);onPublished(result.roundNumber);
   }
  }catch(reason){setUnknown(reason instanceof DigitalRequestError?reason.resultUnknown:true);setError(reason instanceof Error?reason.message:'复版操作尚未确认');}
  finally{writing.current=false;setBusy(false);}
 };
 const rebase=async()=>{
  if(!staleBasis||writing.current||dirty)return;
  const request=rebaseRequest.current??{body:{expectedDraftVersion:version,basedOnRound:working.basedOnRound,
    expectedPreviousBasisVersion:brief.basisVersion,expectedBasisVersion:sheet.version},key:createClientRequestId()};
  rebaseRequest.current=request;writing.current=true;setBusy(true);setError('');
  try{
   const updated=await digitalRequest<BoardRevisionDraft>(base+'/round-draft','PUT',request.body,request.key);
   if(updated.version!==version+1||updated.payload.basedOnRound!==working.basedOnRound||updated.payload.boardBrief?.basisVersion!==sheet.version)
    throw Error('续办回执仍未确认，请重试核对');
   setDocument(updated.payload.document);setBrief(updated.payload.boardBrief);setVersion(updated.version);
   setQuantity(updated.payload.document.quantity==null?'':String(updated.payload.document.quantity));
   setSizeQuantities(developmentSizeQuantityInputs(updated.payload.document));
   onSaved(updated);setReceipt('已按最新正式资料续办，请核对本轮修改后再发布');setUnknown(false);rebaseRequest.current=null;
  }catch(reason){
   const uncertain=!(reason instanceof DigitalRequestError)||reason.resultUnknown;
   setUnknown(uncertain);if(!uncertain)rebaseRequest.current=null;
   setError(reason instanceof Error?reason.message:'续办尚未确认');
  }finally{writing.current=false;setBusy(false);}
 };
 return <Dialog isOpen purpose="form" variant={fullscreen?'fullscreen':'standard'} padding={0} aria-label="复版编辑" width="min(1100px, calc(100vw - 64px))" maxHeight="min(750px, calc(100dvh - 64px))" className="dx-designer-astryx development-board-dialog" onOpenChange={open=>{if(!open)close();}}>
  <div className="development-board-dialog-shell">
   <header><DialogHeader title={screen==='images'?'引用评语图片':'复版编辑'} onOpenChange={open=>{if(!open)close();}}/>
    <p>{sheet.document?.workbenchSheet?.styleName||sheet.designStyleNo} · {sheet.numberedIdentity?.orderNumber||sheet.designStyleNo} · 第 {working.basedOnRound+1} 轮草稿</p>
   </header>
   <div className="development-board-dialog-body">
    {staleBasis?<section aria-label="核对最新正式资料"><p>本轮草稿依据 v{brief.basisVersion}，同轮正式资料已更新至 v{sheet.version}。</p>
     <p>续办会保留已保存的本轮修改说明、图片和未冲突的编辑。同一字段已有正式订正时以新正式值为准。续办不发布、不派工。</p></section>:
     confirmClose?<section aria-label="关闭前确认"><p>本次修改还没保存。关闭并丢弃未保存内容吗？</p><Button onClick={()=>setConfirmClose(false)}>继续编辑</Button><Button onClick={onClose}>放弃未保存修改</Button></section>:
     zoom?<section aria-label="说明图原件"><Button onClick={()=>setZoom(null)}>返回{screen==='images'?'选择图片':'复版编辑'}</Button><img className="development-board-zoom" src={zoom.src} alt={zoom.name}/><p>{zoom.name}</p></section>:
     screen==='images'?<section aria-label="本单已保存的评语图片">
      {!choices.length&&<p>本单还没有已保存的评语图，可以返回上传新说明图。</p>}
      {[...new Set(choices.map(row=>row.ref.commentId))].map(id=><fieldset key={id}><legend>第 {choices.find(row=>row.ref.commentId===id)!.ref.roundNumber} 轮 · {choices.some(row=>row.ref.commentId===id&&row.ref.roundNumber===working.basedOnRound&&row.latestFeedback)?'最新评语':'评语'}</legend>
       <div className="development-board-images">{choices.filter(row=>row.ref.commentId===id).map(row=><article key={row.attachmentId}>
        <button type="button" className="development-board-picture" onClick={()=>setZoom({src:urlFor(`${base}/attachments/${row.attachmentId}`),name:row.name})}><img alt={row.name} src={urlFor(`${base}/attachments/${row.attachmentId}`)}/></button>
        <label><input type="checkbox" checked={selection.includes(commentImageKey(row.ref.commentId,row.attachmentId))} onChange={event=>{
         const checked=event.target.checked,picked=commentImageKey(row.ref.commentId,row.attachmentId);
         setSelection(items=>checked?[...items.filter(item=>!item.endsWith(`:${row.attachmentId}`)),picked]:items.filter(item=>item!==picked));
        }}/> {row.name}</label>
       </article>)}</div></fieldset>)}
     </section>:
     <><section aria-label="本次修改要求"><p>当前正式依据 · 第 {working.basedOnRound} 轮 · v{brief.basisVersion}</p>
      <div className="development-board-brief-heading"><h3>本次修改要求</h3><div>
       <Button disabled={busy||unknown} onClick={()=>{setSelection(brief.references.flatMap(row=>row.attachmentIds.map(id=>commentImageKey(row.ref.commentId,id))));setScreen('images');}}>引用评语图片</Button>
       <label className="development-board-upload">上传新图<input aria-label="上传新图" type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={busy||unknown} onChange={event=>{const files=Array.from(event.currentTarget.files??[]);event.currentTarget.value='';void upload(files);}}/></label>
      </div></div>
      <label className="development-board-note">本次修改说明<textarea maxLength={4000} value={brief.note} disabled={busy||unknown} onChange={event=>editBrief({note:event.target.value})}/></label>
      <div className="development-board-images">{selected.map(image=><article key={image.id}><button className="development-board-picture" type="button" onClick={()=>setZoom(image)}><img src={image.src} alt={image.name}/></button>
       <small>{image.source} · {image.name}</small><Button disabled={busy||unknown} onClick={()=>editBrief({references:brief.references.map(row=>({...row,attachmentIds:row.attachmentIds.filter(id=>id!==image.id)})).filter(row=>row.attachmentIds.length),uploads:brief.uploads.filter(id=>id!==image.id)})}>移除</Button></article>)}</div>
     </section>
     <DocumentChapterScope chapter={null}><DevelopmentDocumentFields costLocked={!!sheet.costLocked} craftReadOnly={!!sheet.costLocked} boardRevision boardMakingFromRows={hasSewingRows} designerInput basicDetailsExternal materialFactsReadonly fixedCraft document={document} edit={edit}
      readonly={unknown} busy={busy} writing={writing} sizeQuantityInputs={sizeQuantities} setSizeQuantityInputs={setSizeQuantities}
      quantityInput={quantity} setQuantityInput={setQuantity} measurementIds={measurements} successfulUploads={successfulUploads}
      imageUrl={id=>urlFor(`${base}/versions/${brief.basisVersion}/attachments/${id}?round=${working.basedOnRound}`)}
      upload={async()=>{}} fileKind={fileKind} setFileKind={setFileKind} issue={()=>undefined}/></DocumentChapterScope></>}
    {publicationBlock&&<p role="status">{publicationBlock}</p>}{error&&<p role="alert">{error}</p>}{receipt&&<p role="status">{receipt}</p>}
   </div>
   {!confirmClose&&!zoom&&<footer>{staleBasis?<><Button disabled={busy||unknown} onClick={close}>返回本单资料</Button><Button disabled={busy} variant="primary" onClick={()=>void rebase()}>{unknown?'核对原续办回执':'按最新正式资料续办'}</Button></>:
    screen==='images'?<><Button onClick={()=>setScreen('edit')}>返回复版编辑</Button><span>已选 {selection.length} 张</span><Button variant="primary" onClick={applySelection}>引用所选图片</Button></>:
    <><Button disabled={busy||unknown} onClick={close}>返回本单资料</Button>{unknown?<Button disabled={busy} onClick={()=>void act(attempt.current?.stage==='publish')}>核对原复版提交</Button>:
     <><Button disabled={busy} onClick={()=>void act(false)}>保存草稿</Button><Button variant="primary" disabled={busy||Boolean(publicationBlock)} onClick={()=>void act(true)}>发布复版</Button></>}</>}</footer>}
  </div>
 </Dialog>;
}
