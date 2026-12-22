import {DesignerBoardDraftReadbackContext} from './designer-board-draft-readback.js';
import {useCallback,useContext,useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {DevelopmentPrintBasis,DevelopmentPrintImage,DevelopmentPrintLayers,DevelopmentPrintSheet,DevelopmentPrintSheetRow} from '@dx-rework/contracts/development-print-sheets';
import {Button} from '@dx-rework/ui';
import {createWebUrls} from '../url-contract.js';
import {DevelopmentPrint} from './digital-development-print.js';
import {DevelopmentPrintOverflow} from './development-print-pages.js';
import {DEVELOPMENT_A4_PDF,DevelopmentPdfOverflowDownload} from './development-pdf-actions.js';
import {prepareDevelopmentPrint} from './development-print-preview.js';
import {defaultPrintPictureHeight,measuredDevelopmentPictureHeight} from './development-print-picture-layout.js';
import {digitalRequest} from './digital-production-api.js';
import {confirmInApp} from './system-dialog.js';
import {createClientRequestId} from './client-request-id.js';
import {sessionCacheVersion} from './auth-session.js';
import {useDigitalDetailNavigationGuard} from './use-digital-detail-navigation-guard.js';
import './development-print-sheet-workspace.css';

const {apiUrl}=createWebUrls(import.meta.env.BASE_URL);
export const DEVELOPMENT_PRINT_BASIS_CHANGED='原版单依据或权限已变化，请关闭后重新打开当前版单。';
const noCraftMimes=async()=>{throw Error('未能核对本版工艺原附件。');};
type ImageResource={url:string;width:number;height:number};
type ArchiveBase={sourceId:string;taskId?:string};
const directoryPath=({sourceId,taskId}:ArchiveBase)=>taskId?`tasks/${taskId}/development-print-sheets`:`sources/${sourceId}/development/print-sheets`;
type Mark=DevelopmentPrintImage['marks'][number];
type Point={x:number;y:number};
type TextMark=Extract<Mark,{kind:'text'}>;
type TextDraft={imageId:string;mark:TextMark;text:string};
type PrintIntent='save'|'print';
const inside=(event:PointerEvent,el:HTMLElement)=>{
 const box=el.getBoundingClientRect();
 return box.width>0&&box.height>0&&event.clientX>=box.left&&event.clientX<=box.right&&event.clientY>=box.top&&event.clientY<=box.bottom;
};
const position=(event:PointerEvent,el:HTMLElement):Point=>{
 const box=el.getBoundingClientRect();
 return {x:Math.min(1,Math.max(0,(event.clientX-box.left)/box.width)),y:Math.min(1,Math.max(0,(event.clientY-box.top)/box.height))};
};

export function DevelopmentPrintSheetDirectory({sourceId,taskId,currentBasis}:ArchiveBase&{currentBasis?:{round:number;version:number;current:boolean}}){
 const path=directoryPath({sourceId,...(taskId?{taskId}:{})});
 const workbench=useContext(DesignerBoardDraftReadbackContext);
 const [items,setItems]=useState<DevelopmentPrintSheetRow[]|null>(null),[error,setError]=useState(''),[next,setNext]=useState<number|null>(1);
 const [active,setActive]=useState<DevelopmentPrintSheet|null>(null),[opening,setOpening]=useState(false);
 const load=useCallback(async(page:number,signal?:AbortSignal)=>{
  try{
   setError('');
   const read=()=>digitalRequest<{items:DevelopmentPrintSheetRow[];nextPage:number|null}>(path+`?page=${page}`,'GET',undefined,undefined,signal?{signal}:undefined);
   const result=workbench&&!taskId&&signal?await workbench.read(read,signal):await read();
   if(signal?.aborted)return;
   setItems(prior=>page===1?result.items:[...prior??[],...result.items]);setNext(result.nextPage);
  }catch(reason){if(!signal?.aborted)setError(reason instanceof Error?reason.message:'保存稿目录未读取成功。');}
 },[path,workbench,taskId]);
 useEffect(()=>{const controller=new AbortController();void load(1,controller.signal);return()=>controller.abort();},[load]);
 const open=async(sheetId:string)=>{
  setOpening(true);setError('');
  try{setActive(await digitalRequest<DevelopmentPrintSheet>(path+'/'+sheetId));}
  catch(reason){setError(reason instanceof Error?reason.message:'未能读取本次保存稿。');}
  finally{setOpening(false);}
 };
 return <section aria-label="已保存的开发单">
  <h3>已保存的开发单</h3>
  {error&&<p role="alert">{error} <Button onClick={()=>void load(1)}>重新读取</Button></p>}
  {items&&!items.length&&<p>尚未保存打印稿。</p>}
  {items?.length?<ul>{items.map(row=><li key={row.sheetId}><Button disabled={opening} onClick={()=>void open(row.sheetId)}>{row.fileName}</Button>
   {currentBasis&&<span> · {currentBasis.current&&row.roundNumber===currentBasis.round&&row.documentVersion===currentBasis.version?'本版保存稿':'历史保存稿'} · 第 {row.roundNumber} 轮 v{row.documentVersion}</span>} · {row.savedBy}</li>)}</ul>:null}
  {next&&next>1&&<Button onClick={()=>void load(next)}>查看更多</Button>}
  {active&&<DevelopmentPrintSheetEditor key={active.sheetId} basis={active} parent={active} path={path} readonly={Boolean(taskId)}
   onSaved={()=>void load(1)} onClose={()=>setActive(null)}/>}
 </section>;
}
export function DevelopmentNewPrintSheet({sourceId,round,version,disabled,onUnavailable}:{
 sourceId:string;round:number;version:number;disabled:boolean;onUnavailable?:()=>void;
}){
 const path=directoryPath({sourceId}),[basis,setBasis]=useState<DevelopmentPrintBasis|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(false);
 const open=async()=>{
  setLoading(true);setError('');
  try{setBasis(await digitalRequest<DevelopmentPrintBasis>(`${path}/basis?round=${round}&documentVersion=${version}`));}
  catch(reason){
   if(onUnavailable&&reason&&typeof reason==='object'&&'status' in reason&&reason.status===404){onUnavailable();return;}
   setError(reason instanceof Error?reason.message:'未能打开本版打印稿。');
  }finally{setLoading(false);}
 };
 return <>
  <Button disabled={disabled||loading} onClick={()=>void open()}>{loading?'正在准备打印…':DEVELOPMENT_A4_PDF}</Button>
  {error&&<p role="alert">{error}</p>}
  {basis&&<DevelopmentPrintSheetEditor basis={basis} path={path} onClose={()=>setBasis(null)}/>}
 </>;
}

function DevelopmentPrintSheetEditor({basis,parent,path,readonly=false,onClose,onSaved}:{
 basis:DevelopmentPrintBasis;parent?:DevelopmentPrintSheet;path:string;readonly?:boolean;onClose:()=>void;onSaved?:()=>void;
}){
 const {snapshot}=basis,identity=useRef(sessionCacheVersion()),dialog=useRef<HTMLDialogElement>(null),source=useRef<HTMLDivElement>(null),previewHost=useRef<HTMLDivElement>(null);
 const paper=useRef<Awaited<ReturnType<typeof prepareDevelopmentPrint>>|null>(null);
 const resources=useRef(new Map<string,ImageResource>()),pendingResources=useRef(new Map<string,Promise<ImageResource>>());
 const savedMarks=useRef(new Map(parent?.layers.images.map(image=>[image.attachmentId,image.marks])));
 const currentKey=useRef<{payload:string;key:string}|null>(null),writing=useRef(false);
 const [layers,setLayers]=useState<DevelopmentPrintLayers|null>(parent?.layers??null);
 const [archive,setArchive]=useState<DevelopmentPrintSheetRow|undefined>(parent),[saveBasis,setSaveBasis]=useState(basis.basisToken);
 const [initial,setInitial]=useState(parent?JSON.stringify(parent.layers):'');
 const [ready,setReady]=useState(false),[prepared,setPrepared]=useState(false),[error,setError]=useState(''),[working,setWorking]=useState(false);
 const [previewOverflow,setPreviewOverflow]=useState(false);
 const [needsMeasure,setNeedsMeasure]=useState(!parent),[invalidMarks,setInvalidMarks]=useState(false),[pickerOpen,setPickerOpen]=useState(false);
 const [candidates,setCandidates]=useState<{id:string;label:string}[]>([]);
 const [selected,setSelected]=useState<string|null>(parent?.layers.images[0]?.attachmentId??null),[mode,setMode]=useState<'select'|'text'|'arrow'|'arrow-from'|'arrow-to'>('select');
 const [activeMark,setActiveMark]=useState<string|null>(null),[whole,setWhole]=useState(false);
 const [draft,setDraft]=useState<TextDraft|null>(null);
 const [editorBox,setEditorBox]=useState<{left:number;top:number;width:number}|null>(null);
 const editor=useRef<HTMLTextAreaElement>(null),isComposing=useRef(false),draftRef=useRef<TextDraft|null>(null);
 const intent=useRef<PrintIntent|null>(null),preparedLayers=useRef<DevelopmentPrintLayers|null>(null);
 const modeRef=useRef(mode),markRef=useRef(activeMark);
 const startText=(imageId:string,mark:TextMark)=>{
  if(draftRef.current)return;
  const next={imageId,mark,text:mark.text};
  draftRef.current=next;setDraft(next);setActiveMark(mark.id);setMode('select');
 };
 const abandonText=()=>{draftRef.current=null;isComposing.current=false;setDraft(null);setEditorBox(null);};
 const draftId=draft?.mark.id;
 useLayoutEffect(()=>{
  if(!draftId)return;
  editor.current?.focus({preventScroll:true});
 },[draftId,Boolean(editorBox)]);
 useLayoutEffect(()=>{
  if(!draft||!prepared)return;
  const host=previewHost.current,frame=paper.current?.iframe;
  if(!host||!frame)return;
  const locate=()=>{
   const tile=frame.contentDocument?.querySelector<HTMLElement>(`[data-print-picture="${CSS.escape(draft.imageId)}"]`);
   const surface=draft.mark.anchor==='tile'?tile:tile?.querySelector<HTMLElement>('.development-print-original-image');
   if(!surface)return;
   const field=surface.getBoundingClientRect(),viewport=host.getBoundingClientRect(),frameBox=frame.getBoundingClientRect();
   const xScale=frameBox.width/frame.clientWidth,yScale=frameBox.height/frame.clientHeight;
   if(!xScale||!yScale)return;
   const width=Math.min(240,Math.max(112,field.width*xScale));
   setEditorBox({
    left:Math.max(0,frameBox.left-viewport.left+host.scrollLeft+Math.min((field.left+field.width*draft.mark.at.x)*xScale,field.right*xScale-width)),
    top:Math.max(0,frameBox.top-viewport.top+host.scrollTop+(field.top+field.height*draft.mark.at.y)*yScale),width,
   });
  };
  locate();
  const resize=new ResizeObserver(locate);resize.observe(host);resize.observe(frame);
  return()=>resize.disconnect();
 },[draft,prepared,whole]);
 useEffect(()=>{
  modeRef.current=mode;markRef.current=activeMark;
  for(const tile of paper.current?.iframe.contentDocument?.querySelectorAll<HTMLElement>('[data-print-picture]')??[])
   tile.style.cursor=mode==='select'?'default':'crosshair';
 },[activeMark,mode]);
 const dirty=!readonly&&Boolean(draft||layers&&initial&&JSON.stringify(layers)!==initial);
 const filePath=`sources/${snapshot.sourceId}/development/versions/${snapshot.documentVersion}/attachments`;
 const accessor=(id:string,metadata=false)=>`${filePath}/${id}${metadata?'/metadata':''}?round=${snapshot.roundNumber}`;
 const acquire=useCallback(async(id:string)=>{
  const known=resources.current.get(id);if(known)return known;
  const inFlight=pendingResources.current.get(id);if(inFlight)return inFlight;
  const work=(async()=>{
   const response=await fetch(apiUrl(`digital-production/${filePath}/${id}?round=${snapshot.roundNumber}`),{credentials:'same-origin',cache:'no-store'});
   if(!response.ok)throw Error('未能读取本版原图 '+id);
   const blob=await response.blob();
   if(!/^image\/(jpeg|png|webp|gif)$/i.test(blob.type))throw Error('本版该附件不能作为打印图片。');
   const url=URL.createObjectURL(blob),image=new Image();
   try{
    image.src=url;await image.decode();
    if(identity.current!==sessionCacheVersion()||!dialog.current?.open)throw Error('本次打印预览已关闭或身份已变化。');
    const result={url,width:image.naturalWidth,height:image.naturalHeight};
    resources.current.set(id,result);return result;
   }catch(reason){URL.revokeObjectURL(url);throw reason;}
  })();
  pendingResources.current.set(id,work);
  try{return await work;}finally{pendingResources.current.delete(id);}
 },[filePath,snapshot.roundNumber]);
 const close=async()=>{
  if(writing.current)return;
  if(dirty&&!await confirmInApp('本次打印标注未保存，确定关闭？'))return;
  onClose();
 };
 useDigitalDetailNavigationGuard(dirty,working,writing,'打印标注尚未保存，确定离开？');
 useEffect(()=>{
  dialog.current?.showModal();
  const current=resources.current;
  return()=>{paper.current?.dispose();for(const image of current.values())URL.revokeObjectURL(image.url);current.clear();};
 },[]);
 useEffect(()=>{
  let live=true;
  const initialize=async()=>{
   const defaults=snapshot.document.files.filter(file=>file.kind==='款图'||file.kind==='局部图');
   const first=defaults.find(file=>file.kind==='款图')??defaults[0];
   const ids=parent?.layers.images.map(image=>image.attachmentId)??(first?[first.attachmentId]:[]);
   await Promise.all(ids.map(acquire));
   if(!live)return;
   for(const image of parent?.layers.images??[]){
    const resource=resources.current.get(image.attachmentId);
    if(!resource||resource.width!==image.width||resource.height!==image.height)throw Error('保存稿原图尺寸不符，请核对该原件。');
   }
   const initialLayers=parent?.layers??{areaHeight:defaultPrintPictureHeight,images:ids.map(attachmentId=>{
    const {width,height}=resources.current.get(attachmentId)!;
    return {attachmentId,width,height,marks:[]};
   })};
   setSelected(ids[0]??null);setLayers(initialLayers);setInitial(JSON.stringify(initialLayers));setReady(true);
  };
  void initialize().catch(reason=>{if(live)setError(reason instanceof Error?reason.message:'本版原图未就绪。');});
  return()=>{live=false;};
 },[acquire,parent,snapshot.document.files]);
 const editMarks=useCallback((id:string,fn:(marks:Mark[])=>Mark[])=>{
  setLayers(current=>current?{...current,images:current.images.map(image=>{
   if(image.attachmentId!==id)return image;
   const marks=fn(image.marks);savedMarks.current.set(id,marks);
   return {...image,marks};
  })}:null);
 },[]);
 useEffect(()=>{
  if(!ready||!layers||!source.current||!previewHost.current)return;
  let live=true,result:Awaited<ReturnType<typeof prepareDevelopmentPrint>>|null=null;
  preparedLayers.current=null;setPrepared(false);setInvalidMarks(false);setPreviewOverflow(false);
  void prepareDevelopmentPrint(source.current,noCraftMimes,previewHost.current).then(value=>{
   result=value;
   if(!live){value.dispose();return;}
   paper.current=value;
   const doc=value.iframe.contentDocument!;
   if(needsMeasure){
    const height=measuredDevelopmentPictureHeight(doc.body);
    setNeedsMeasure(false);
    if(Math.abs(height-layers.areaHeight)>.1){
     const next={...layers,areaHeight:height};setLayers(next);setInitial(JSON.stringify(next));return;
    }
   }
   const tiles=[...doc.querySelectorAll<HTMLElement>('[data-print-picture]')];
   setInvalidMarks(tiles.some(tile=>{
    const bounds=tile.getBoundingClientRect();
    return [...tile.querySelectorAll('[data-print-mark]')].some(mark=>{
     const box=mark.getBoundingClientRect();return box.right>bounds.right+.25||box.bottom>bounds.bottom+.25;
    });
   }));
   if(!readonly)for(const tile of tiles){
    tile.style.cursor=modeRef.current==='select'?'default':'crosshair';
    for(const line of tile.querySelectorAll<SVGLineElement>('line[marker-end]')){line.style.pointerEvents='stroke';line.style.cursor='pointer';}
    tile.addEventListener('pointerdown',event=>{
     if(event.button!==0||draftRef.current)return;
     const id=tile.dataset.printPicture!,image=tile.querySelector<HTMLElement>('.development-print-original-image')!;
     const target=event.target as Element;
     const chosen=target.closest<HTMLElement>('[data-print-mark]')?.dataset.printMark??
      target.closest('line[marker-end]')?.getAttribute('marker-end')?.match(/^url\(#arrow-(.+)\)$/)?.[1];
     const mark=layers.images.find(item=>item.attachmentId===id)?.marks.find(item=>item.id===chosen);
     const pointerMode=modeRef.current,selectedMark=markRef.current;
     if(pointerMode!=='select'&&!inside(event,image))return;
     const at=position(event,image);
     if(pointerMode!=='select'||mark)event.preventDefault();
     setSelected(id);if(chosen)setActiveMark(chosen);else if(pointerMode==='select')setActiveMark(null);
     tile.setPointerCapture(event.pointerId);
     const finish=(end:PointerEvent)=>{
      if(pointerMode==='select'&&mark?.kind==='text'){
       if(Math.hypot(end.clientX-event.clientX,end.clientY-event.clientY)<4)startText(id,mark);
       else{
        const point=position(end,mark.anchor==='tile'?tile:image);
        editMarks(id,marks=>marks.map(item=>item.id===chosen?{...mark,at:point}:item));
       }
      }else if(pointerMode==='text'&&inside(end,image)){
       startText(id,{id:createClientRequestId(),kind:'text',anchor:'image',at:position(end,image),text:'',size:11});
      }else if(pointerMode==='arrow'&&Math.hypot(end.clientX-event.clientX,end.clientY-event.clientY)>=4){
       const fresh:Mark={id:createClientRequestId(),kind:'arrow',from:at,to:position(end,image)};
       editMarks(id,marks=>[...marks,fresh]);setActiveMark(fresh.id);setMode('select');
      }else if(pointerMode==='arrow-from'||pointerMode==='arrow-to'){
       editMarks(id,marks=>marks.map(item=>item.id===selectedMark&&item.kind==='arrow'?
        {...item,[pointerMode==='arrow-from'?'from':'to']:position(end,image)}:item));setMode('select');
      }
     };
     const release=()=>{tile.removeEventListener('pointerup',finish);};
     tile.addEventListener('pointerup',finish,{once:true});
     tile.addEventListener('lostpointercapture',release,{once:true});
    });
   }
   preparedLayers.current=layers;setPrepared(true);
  }).catch(reason=>{if(live){
   intent.current=null;setError(reason instanceof Error?reason.message:'未能排好本版打印稿。');
   setPreviewOverflow(reason instanceof DevelopmentPrintOverflow);
  }});
  return()=>{live=false;result?.dispose();if(paper.current===result)paper.current=null;};
 },[editMarks,layers,needsMeasure,readonly,ready]);

 const openPicker=async()=>{
  setPickerOpen(true);setError('');
  const options=await Promise.all(snapshot.document.files.map(async file=>{
   try{
    const identity=await digitalRequest<{attachmentId:string;mimeType:string;filename?:string}>(accessor(file.attachmentId,true));
    return /^image\/(jpeg|png|webp|gif)$/i.test(identity.mimeType)?{id:file.attachmentId,label:`${file.kind} · ${identity.filename??file.attachmentId.slice(0,8)}`}:null;
   }catch{return null;}
  }));
  setCandidates(options.filter((item):item is {id:string;label:string}=>item!==null));
 };
 const toggle=async(id:string)=>{
  if(!layers||working||draftRef.current)return;
  if(layers.images.some(image=>image.attachmentId===id)){
   const images=layers.images.filter(image=>image.attachmentId!==id);
   setLayers({...layers,images});if(selected===id)setSelected(images[0]?.attachmentId??null);setActiveMark(null);return;
  }
  if(layers.images.length>=4)return;
  setWorking(true);setError('');
  try{const {width,height}=await acquire(id);
   setLayers({...layers,images:[...layers.images,{attachmentId:id,width,height,marks:savedMarks.current.get(id)??[]}]});setSelected(id);setActiveMark(null);
  }catch(reason){setError(reason instanceof Error?reason.message:'该原图未能读取。');}
  finally{setWorking(false);}
 };
 const reorder=(id:string,delta:number)=>{
  if(!layers)return;
  const images=[...layers.images],from=images.findIndex(image=>image.attachmentId===id),to=from+delta;
  if(to<0||to>=images.length)return;
  const [image]=images.splice(from,1);images.splice(to,0,image!);
  setLayers({...layers,images});
 };
 const save=async()=>{
  if(!layers||working||!prepared||preparedLayers.current!==layers||invalidMarks||writing.current||readonly)return;
  const body={round:snapshot.roundNumber,documentVersion:snapshot.documentVersion,basisToken:saveBasis,layers,...(archive?{parentSheetId:archive.sheetId}:{})};
  const payload=JSON.stringify(body);
  if(currentKey.current?.payload!==payload)currentKey.current={payload,key:createClientRequestId()};
  writing.current=true;setWorking(true);setError('');
  try{
   const saved=await digitalRequest<DevelopmentPrintSheetRow&{basisToken:string}>(path,'POST',body,currentKey.current.key);
   setArchive(saved);setSaveBasis(saved.basisToken);setInitial(JSON.stringify(layers));onSaved?.();currentKey.current=null;
  }catch(reason){setError(reason instanceof Error?reason.message:'打印稿尚未保存。');}
  finally{writing.current=false;setWorking(false);}
 };
 const print=async()=>{
  const target=paper.current;
  if(!target||!prepared||preparedLayers.current!==layers||invalidMarks||working)return;
  setWorking(true);setError('');
  try{
   if(identity.current!==sessionCacheVersion())throw Error('登录身份已变化，请重新打开打印稿。');
   if(archive)await digitalRequest<DevelopmentPrintSheet>(path+'/'+archive.sheetId);
   else{
    const refreshed=await digitalRequest<DevelopmentPrintBasis>(`${path}/basis?round=${snapshot.roundNumber}&documentVersion=${snapshot.documentVersion}`);
    if(refreshed.basisToken!==basis.basisToken)throw Error(DEVELOPMENT_PRINT_BASIS_CHANGED);
   }
   const needed=layers?.images.map(image=>image.attachmentId)??[];
   await Promise.all(needed.map(id=>digitalRequest(accessor(id,true))));
   const frame=target.iframe.contentWindow;
   if(!frame||target!==paper.current||identity.current!==sessionCacheVersion())throw Error('打印稿已变化，请核对当前预览后重新打印。');
   frame.focus();frame.print();
  }catch(reason){setError(reason instanceof Error?reason.message:'未能打印本版。');}
  finally{setWorking(false);}
 };
 const hasOriginalPictures=snapshot.document.files.some(file=>file.kind==='款图'||file.kind==='局部图');
 const chosen=layers?.images.find(image=>image.attachmentId===selected),mark=chosen?.marks.find(item=>item.id===activeMark);
 const commitText=(next?:PrintIntent)=>{
  const current=draftRef.current;
  if(!current){if(next==='save')void save();if(next==='print')void print();return;}
  if(isComposing.current){editor.current?.focus({preventScroll:true});return;}
  const text=editor.current?.value.trim()??'';
  if(!text){setError('请填写图上制作提示，或取消这条文字。');editor.current?.focus({preventScroll:true});return;}
  const updated={...current.mark,text};
  intent.current=next??null;
  editMarks(current.imageId,marks=>marks.some(item=>item.id===updated.id)?marks.map(item=>item.id===updated.id?updated:item):[...marks,updated]);
  abandonText();setError('');
 };
 useEffect(()=>{
  if(!intent.current||!prepared||preparedLayers.current!==layers)return;
  const action=intent.current;intent.current=null;
  if(invalidMarks)return;
  if(action==='save')void save();else void print();
 });
 const writeBlocked=working||!prepared||(!draft&&invalidMarks)||Boolean(!layers?.images.length&&(hasOriginalPictures||candidates.length));
 const composingPointer=(event:{preventDefault:()=>void})=>{if(isComposing.current)event.preventDefault();};
 const size=(value:number)=>{
  const size=value as 9|11|14|18;
  if(draft){const next={...draft,mark:{...draft.mark,size}};draftRef.current=next;setDraft(next);}
  else if(chosen&&mark?.kind==='text')editMarks(chosen.attachmentId,marks=>marks.map(item=>item.id===mark.id?{...mark,size}:item));
 };
 return <dialog className="development-print-editor" ref={dialog} onCancel={event=>{event.preventDefault();void close();}} aria-label="版单打印标注">
  <header><h2>{archive?.fileName??'开发版单打印'}</h2>
   <Button onClick={()=>setWhole(value=>!value)}>{whole?'实际大小':'整页'}</Button>
   <Button disabled={writeBlocked} onPointerDown={composingPointer} onClick={()=>commitText('print')}>{DEVELOPMENT_A4_PDF}</Button>
   {!readonly&&<Button disabled={writeBlocked||Boolean(archive&&!dirty)} onPointerDown={composingPointer} onClick={()=>commitText('save')}>保存</Button>}
   <Button disabled={working} onClick={()=>void close()}>关闭</Button>
  </header>
  {error&&<p role="alert">{error}</p>}
  {error&&previewOverflow&&<DevelopmentPdfOverflowDownload version={{sourceId:snapshot.sourceId,round:snapshot.roundNumber,version:snapshot.documentVersion}}/>}
  {invalidMarks&&<p role="alert">有图上文字超出图格，请移动文字或调整字号。</p>}
  {!readonly&&layers&&<section className="development-print-edit-tools" aria-label="款图与标注">
   <Button disabled={Boolean(draft)} onClick={()=>void openPicker()}>选图</Button>
   <Button disabled={!chosen||Boolean(draft)} onClick={()=>setMode('text')}>文字</Button>
   <Button disabled={!chosen||Boolean(draft)} onClick={()=>setMode('arrow')}>箭头</Button>
   {mode!=='select'&&<p role="status">{mode==='text'?'在原图内点放文字。':mode==='arrow'?'在原图内拖出箭头。':'在原图放置选中的端点。'}</p>}
   {pickerOpen&&<fieldset><legend>选择本版原图</legend>{candidates.map(option=><label key={option.id}>
    <input type="checkbox" checked={layers.images.some(i=>i.attachmentId===option.id)} disabled={working||layers.images.length>=4&&!layers.images.some(i=>i.attachmentId===option.id)} onChange={()=>void toggle(option.id)}/>{option.label}
   </label>)}<Button onClick={()=>setPickerOpen(false)}>完成选图</Button></fieldset>}
   <ol>{layers.images.map((image,index)=><li key={image.attachmentId}>
    <Button disabled={Boolean(draft)} aria-pressed={selected===image.attachmentId} onClick={()=>{setSelected(image.attachmentId);setActiveMark(null);}}>
     <img className="development-print-selection-thumb" src={resources.current.get(image.attachmentId)?.url} alt=""/>图 {index+1}
    </Button>
    <Button disabled={Boolean(draft)||working||index===0} onClick={()=>reorder(image.attachmentId,-1)}>前移</Button>
    <Button disabled={Boolean(draft)||working||index===layers.images.length-1} onClick={()=>reorder(image.attachmentId,1)}>后移</Button>
    <Button disabled={Boolean(draft)||working} onClick={()=>void toggle(image.attachmentId)}>移出本次打印</Button>
   </li>)}</ol>
   {chosen&&chosen.marks.length>0&&<label>本图标注<select aria-label="本图标注" disabled={Boolean(draft)} value={mark?.id??''} onChange={event=>setActiveMark(event.target.value||null)}>
    <option value="">选择标注</option>{chosen.marks.map((item,index)=><option key={item.id} value={item.id}>{item.kind==='text'?item.text:`箭头 ${index+1}`}</option>)}
   </select></label>}
   {(draft||mark?.kind==='text')&&<label>字号<select aria-label="字号" value={draft?.mark.size??(mark?.kind==='text'?mark.size:11)} onChange={event=>size(Number(event.target.value))}>{[9,11,14,18].map(points=><option key={points}>{points}</option>)}</select></label>}
   {!draft&&chosen&&mark?.kind==='text'&&<Button onClick={()=>startText(chosen.attachmentId,mark)}>修改文字</Button>}
   {!draft&&mark?.kind==='arrow'&&<><Button onClick={()=>setMode('arrow-from')}>移箭尾</Button><Button onClick={()=>setMode('arrow-to')}>移箭尖</Button></>}
   {!draft&&mark&&chosen&&<Button onClick={()=>{editMarks(chosen.attachmentId,marks=>marks.filter(item=>item.id!==mark.id));setActiveMark(null);}}>删除标注</Button>}
  </section>}
  <div className={`development-print-canvas ${whole?'development-print-fit':'development-print-normal'}`} ref={previewHost}>
   {draft&&editorBox&&<div className="development-print-inline-editor" style={editorBox}>
    <textarea key={draft.mark.id} ref={editor} aria-label="图上制作提示" defaultValue={draft.text} maxLength={300}
     onCompositionStart={()=>{isComposing.current=true;}} onCompositionEnd={()=>{isComposing.current=false;}}
     onKeyDown={event=>{if((event.ctrlKey||event.metaKey)&&event.key==='Enter'&&!event.nativeEvent.isComposing&&event.keyCode!==229){
      event.preventDefault();commitText();
     }}}/>
    <div><Button onPointerDown={composingPointer} onClick={()=>commitText()}>完成文字</Button><Button onClick={abandonText}>取消文字</Button></div>
   </div>}
  </div>
  <div hidden>{layers&&ready&&<DevelopmentPrint printRef={source} document={snapshot.document} layers={layers} enteredMaterialFields={snapshot.enteredMaterialFields}
   imageUrl={id=>resources.current.get(id)?.url??'#'}
   sheet={{sourceId:snapshot.sourceId,roundNumber:snapshot.roundNumber,status:'published',version:snapshot.documentVersion,
    designStyleNo:snapshot.designStyleNo,developmentType:snapshot.developmentType,designerName:snapshot.designerName,customerCode:snapshot.customerCode,
    ...(snapshot.numberedIdentity?{numberedIdentity:snapshot.numberedIdentity}:{}),...(snapshot.workbenchBasics?{workbenchBasics:snapshot.workbenchBasics}:{}),
    ...(snapshot.printTiming?{printTiming:snapshot.printTiming}:{}),...(snapshot.printRevision?{printRevision:snapshot.printRevision}:{})}}/>}</div>
 </dialog>;
}
