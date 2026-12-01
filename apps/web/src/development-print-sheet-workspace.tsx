import {useCallback,useEffect,useRef,useState} from 'react';
import type {DevelopmentPrintBasis,DevelopmentPrintImage,DevelopmentPrintLayers,DevelopmentPrintSheet,DevelopmentPrintSheetRow} from '@dx-rework/contracts/development-print-sheets';
import type {DevelopmentTechnicalState} from '@dx-rework/contracts/digital-development-technical';
import {Button} from '@dx-rework/ui';
import {createWebUrls} from '../url-contract.js';
import {DevelopmentPrint} from './digital-development-print.js';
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
const position=(event:PointerEvent,el:HTMLElement):Point=>{
 const box=el.getBoundingClientRect();
 return {x:Math.min(1,Math.max(0,(event.clientX-box.left)/box.width)),y:Math.min(1,Math.max(0,(event.clientY-box.top)/box.height))};
};

export function DevelopmentPrintSheetDirectory({sourceId,taskId}:ArchiveBase){
 const path=directoryPath({sourceId,...(taskId?{taskId}:{})});
 const [items,setItems]=useState<DevelopmentPrintSheetRow[]|null>(null),[error,setError]=useState(''),[next,setNext]=useState<number|null>(1);
 const [active,setActive]=useState<DevelopmentPrintSheet|null>(null),[opening,setOpening]=useState(false);
 const load=useCallback(async(page:number,signal?:AbortSignal)=>{
  try{
   setError('');
   const result=await digitalRequest<{items:DevelopmentPrintSheetRow[];nextPage:number|null}>(path+`?page=${page}`,'GET',undefined,undefined,signal?{signal}:undefined);
   if(signal?.aborted)return;
   setItems(prior=>page===1?result.items:[...prior??[],...result.items]);setNext(result.nextPage);
  }catch(reason){if(!signal?.aborted)setError(reason instanceof Error?reason.message:'保存稿目录未读取成功。');}
 },[path]);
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
  {items?.length?<ul>{items.map(row=><li key={row.sheetId}><Button disabled={opening} onClick={()=>void open(row.sheetId)}>{row.fileName}</Button> · {row.savedBy}</li>)}</ul>:null}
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
  <Button disabled={disabled||loading} onClick={()=>void open()}>{loading?'正在准备打印…':'打印 / 保存 PDF'}</Button>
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
 const [needsMeasure,setNeedsMeasure]=useState(!parent),[invalidMarks,setInvalidMarks]=useState(false),[pickerOpen,setPickerOpen]=useState(false);
 const [commentChoices,setCommentChoices]=useState<{key:string;label:string;text:string}[]|null>(null),[commentKey,setCommentKey]=useState('');
 const [candidates,setCandidates]=useState<{id:string;label:string}[]>([]);
 const [selected,setSelected]=useState<string|null>(parent?.layers.images[0]?.attachmentId??null),[mode,setMode]=useState<'select'|'text'|'arrow'|'arrow-from'|'arrow-to'>('select');
 const [activeMark,setActiveMark]=useState<string|null>(null),[whole,setWhole]=useState(false);
 const modeRef=useRef(mode),markRef=useRef(activeMark);
 useEffect(()=>{
  modeRef.current=mode;markRef.current=activeMark;
  for(const tile of paper.current?.iframe.contentDocument?.querySelectorAll<HTMLElement>('[data-print-picture]')??[])
   tile.style.cursor=mode==='select'?'default':'crosshair';
 },[activeMark,mode]);
 const dirty=!readonly&&Boolean(layers&&initial&&JSON.stringify(layers)!==initial);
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
 const feedback=snapshot.printFeedback;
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
   await Promise.all([...new Set([...ids,...feedback?.images?.map(image=>image.attachmentId)??[]])].map(acquire));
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
 },[acquire,feedback,parent,snapshot.document.files]);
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
  setPrepared(false);setInvalidMarks(false);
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
    tile.addEventListener('pointerdown',event=>{
     if(event.button!==0)return;
     const id=tile.dataset.printPicture!,image=tile.querySelector<HTMLElement>('.development-print-original-image')!;
     const chosen=(event.target as Element).closest<HTMLElement>('[data-print-mark]')?.dataset.printMark;
     const mark=layers.images.find(item=>item.attachmentId===id)?.marks.find(item=>item.id===chosen);
     const at=position(event,image),pointerMode=modeRef.current,selectedMark=markRef.current;
     if(pointerMode!=='select'||mark?.kind==='text')event.preventDefault();
     setSelected(id);
     tile.setPointerCapture(event.pointerId);
     tile.addEventListener('pointerup',end=>{
      if(chosen)setActiveMark(chosen);
      if(pointerMode==='select'&&mark?.kind==='text'){
       const target=position(end,mark.anchor==='tile'?tile:image);
       editMarks(id,marks=>marks.map(item=>item.id===chosen?{...mark,at:target}:item));
      }else if(pointerMode==='text'){
       const box=image.getBoundingClientRect(),inImage=end.clientX>=box.left&&end.clientX<=box.right&&end.clientY>=box.top&&end.clientY<=box.bottom;
       const fresh:Mark={id:createClientRequestId(),kind:'text',anchor:inImage?'image':'tile',at:position(end,inImage?image:tile),text:'输入制作提示',size:11};
       editMarks(id,marks=>[...marks,fresh]);setActiveMark(fresh.id);setMode('select');
      }else if(pointerMode==='arrow'){
       const fresh:Mark={id:createClientRequestId(),kind:'arrow',from:at,to:position(end,image)};
       editMarks(id,marks=>[...marks,fresh]);setActiveMark(fresh.id);setMode('select');
      }else if(pointerMode==='arrow-from'||pointerMode==='arrow-to'){
       editMarks(id,marks=>marks.map(item=>item.id===selectedMark&&item.kind==='arrow'?
        {...item,[pointerMode==='arrow-from'?'from':'to']:position(end,image)}:item));setMode('select');
      }
     },{once:true});
    });
   }
   setPrepared(true);
  }).catch(reason=>{if(live)setError(reason instanceof Error?reason.message:'未能排好本版打印稿。');});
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
  if(!layers||working)return;
  if(layers.images.some(image=>image.attachmentId===id)){
   setLayers({...layers,images:layers.images.filter(image=>image.attachmentId!==id)});setActiveMark(null);return;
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
  if(!layers||working||!prepared||invalidMarks||writing.current||readonly)return;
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
  if(!target||!prepared||invalidMarks||working)return;
  setWorking(true);setError('');
  try{
   if(identity.current!==sessionCacheVersion())throw Error('登录身份已变化，请重新打开打印稿。');
   if(archive)await digitalRequest<DevelopmentPrintSheet>(path+'/'+archive.sheetId);
   else{
    const refreshed=await digitalRequest<DevelopmentPrintBasis>(`${path}/basis?round=${snapshot.roundNumber}&documentVersion=${snapshot.documentVersion}`);
    if(refreshed.basisToken!==basis.basisToken)throw Error(DEVELOPMENT_PRINT_BASIS_CHANGED);
   }
   const needed=[...new Set([...layers?.images.map(image=>image.attachmentId)??[],...feedback?.images?.map(image=>image.attachmentId)??[]])];
   await Promise.all(needed.map(id=>digitalRequest(accessor(id,true))));
   const frame=target.iframe.contentWindow;
   if(!frame||target!==paper.current||identity.current!==sessionCacheVersion())throw Error('打印稿已变化，请核对当前预览后重新打印。');
   frame.focus();frame.print();
  }catch(reason){setError(reason instanceof Error?reason.message:'未能打印本版。');}
  finally{setWorking(false);}
 };
 const readCommentChoices=async()=>{
  const originals=feedback?.text?[{key:'adopted',label:'本复版采用的原评语',text:feedback.text}]:[];
  try{
   const value=await digitalRequest<DevelopmentTechnicalState>(`sources/${snapshot.sourceId}/execution/technical?roundNumber=${snapshot.roundNumber}`);
   const relevant=value.roundNumber===snapshot.roundNumber?value.comments.filter(row=>row.roundNumber===snapshot.roundNumber&&row.scopeRef===value.scopeRef&&row.text.trim()):[];
   const available=[...originals,...relevant.map(row=>({key:row.commentId,label:`v${row.version} · ${row.text.slice(0,36)}`,text:row.text}))];
   setCommentChoices(available);setCommentKey(available[0]?.key??'');
  }catch(reason){
   setCommentChoices(originals);setCommentKey(originals[0]?.key??'');
   setError(reason instanceof Error?reason.message:'原评语读取失败，可直接输入制作提示。');
  }
 };
 const hasOriginalPictures=snapshot.document.files.some(file=>file.kind==='款图'||file.kind==='局部图');
 const chosen=layers?.images.find(image=>image.attachmentId===selected),mark=chosen?.marks.find(item=>item.id===activeMark);
 const patchText=(patch:Partial<Extract<Mark,{kind:'text'}>>)=>{
  if(chosen&&mark?.kind==='text')editMarks(chosen.attachmentId,marks=>marks.map(item=>item.id===mark.id?{...mark,...patch}:item));
 };
 return <dialog className="development-print-editor" ref={dialog} onCancel={event=>{event.preventDefault();void close();}} aria-label="版单打印标注">
  <header><h2>{archive?.fileName??'开发版单打印'}</h2>
   <Button onClick={()=>setWhole(value=>!value)}>{whole?'实际大小':'整页'}</Button>
   <Button disabled={!prepared||invalidMarks||working||Boolean(!layers?.images.length&&(hasOriginalPictures||candidates.length))} onClick={()=>void print()}>打印 / 保存 PDF</Button>
   {!readonly&&<Button disabled={working||!prepared||invalidMarks||Boolean(archive&&!dirty)||Boolean(!layers?.images.length&&(hasOriginalPictures||candidates.length))} onClick={()=>void save()}>保存</Button>}
   <Button disabled={working} onClick={()=>void close()}>关闭</Button>
  </header>
  {error&&<p role="alert">{error}</p>}
  {invalidMarks&&<p role="alert">有图上文字超出图格，请移动文字或调整字号。</p>}
  {!readonly&&layers&&<section aria-label="款图与标注">
   <Button onClick={()=>void openPicker()}>添加图片</Button>
   <Button disabled={!chosen} onClick={()=>setMode('text')}>文字</Button>
   <Button disabled={!chosen} onClick={()=>setMode('arrow')}>箭头</Button>
   {mode!=='select'&&<p role="status">{mode==='text'?'在选定图格点放文字。':mode==='arrow'?'在原图内拖出箭头。':'在原图放置选中的端点。'}</p>}
   {pickerOpen&&<fieldset><legend>选择本版原图</legend>{candidates.map(option=><label key={option.id}>
    <input type="checkbox" checked={layers.images.some(i=>i.attachmentId===option.id)} disabled={working||layers.images.length>=4&&!layers.images.some(i=>i.attachmentId===option.id)} onChange={()=>void toggle(option.id)}/>{option.label}
   </label>)}<Button onClick={()=>setPickerOpen(false)}>完成选图</Button></fieldset>}
   <ol>{layers.images.map((image,index)=><li key={image.attachmentId}>
    <Button onClick={()=>{setSelected(image.attachmentId);setActiveMark(null);}}>选择图 {index+1}</Button>
    <Button disabled={index===0} onClick={()=>reorder(image.attachmentId,-1)}>前移</Button>
    <Button disabled={index===layers.images.length-1} onClick={()=>reorder(image.attachmentId,1)}>后移</Button>
    <Button disabled={working} onClick={()=>void toggle(image.attachmentId)}>移出</Button>
   </li>)}</ol>
   {chosen&&<label>本图标注<select aria-label="本图标注" value={mark?.id??''} onChange={event=>setActiveMark(event.target.value||null)}>
    <option value="">选择标注</option>{chosen.marks.map((item,index)=><option key={item.id} value={item.id}>{item.kind==='text'?item.text:`箭头 ${index+1}`}</option>)}
   </select></label>}
   {mark?.kind==='text'&&<>
    <label>图上制作提示<textarea aria-label="图上制作提示" value={mark.text} maxLength={300} onChange={event=>patchText({text:event.target.value})}/></label>
    <label>字号<select aria-label="字号" value={mark.size} onChange={event=>patchText({size:Number(event.target.value) as 9|11|14|18})}>{[9,11,14,18].map(size=><option key={size}>{size}</option>)}</select></label>
    {commentChoices===null?<Button onClick={()=>void readCommentChoices()}>选择原评语</Button>:commentChoices.length?
     <><label>原评语<select aria-label="原评语" value={commentKey} onChange={event=>setCommentKey(event.target.value)}>
      {commentChoices.map(option=><option key={option.key} value={option.key}>{option.label}</option>)}
     </select></label><Button disabled={!commentKey} onClick={()=>{
      const choice=commentChoices.find(item=>item.key===commentKey);
      if(choice)patchText({text:choice.text.slice(0,300)});
     }}>摘入所选评语</Button></>:<p>本版没有可引用的原评语。</p>}
   </>}
   {mark?.kind==='arrow'&&<><Button onClick={()=>setMode('arrow-from')}>移箭尾</Button><Button onClick={()=>setMode('arrow-to')}>移箭尖</Button></>}
   {mark&&chosen&&<Button onClick={()=>{editMarks(chosen.attachmentId,marks=>marks.filter(item=>item.id!==mark.id));setActiveMark(null);}}>删除标注</Button>}
  </section>}
  <div className={whole?'development-print-fit':'development-print-normal'} ref={previewHost}/>
  <div hidden>{layers&&ready&&<DevelopmentPrint printRef={source} document={snapshot.document} layers={layers} enteredMaterialFields={snapshot.enteredMaterialFields}
   imageUrl={id=>resources.current.get(id)?.url??'#'}
   sheet={{sourceId:snapshot.sourceId,roundNumber:snapshot.roundNumber,status:'published',version:snapshot.documentVersion,
    designStyleNo:snapshot.designStyleNo,developmentType:snapshot.developmentType,designerName:snapshot.designerName,customerCode:snapshot.customerCode,
    ...(snapshot.numberedIdentity?{numberedIdentity:snapshot.numberedIdentity}:{}),...(snapshot.workbenchBasics?{workbenchBasics:snapshot.workbenchBasics}:{}),
    ...(snapshot.printTiming?{printTiming:snapshot.printTiming}:{}),...(snapshot.printRevision?{printRevision:snapshot.printRevision}:{}),
    ...(feedback?{printFeedback:{...feedback,images:feedback.images?.map(image=>({...image,url:resources.current.get(image.attachmentId)?.url??'#'}))??[]}}:{})}}/>}</div>
 </dialog>;
}
