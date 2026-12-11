import {NativeWashQuoteAssignment} from "./native-wash-quote-assignment.js";
import {FirstDevelopmentCraftInput} from "./first-development-craft-input.js";
import {confirmInApp} from "./system-dialog.js";
import {FirstDevelopmentTimeApplication} from "./order-time-application.js";
import {designerAstryxCss} from "./designer-astryx.js";
import {useCallback,useEffect,useId,useRef,useState} from "react";
import {Button,Surface} from "@dx-rework/ui";
import {Selector} from "@astryxdesign/core/Selector";
import {Step,Stepper} from "@astryxdesign/core/Stepper";
import {FormLayout} from "@astryxdesign/core/FormLayout";
import {DevelopmentDocumentSchema,developmentCreationBasicsIssues,developmentPublishErrors,projectDevelopmentSewingRows,firstDevelopmentMainFabricSpecIssues,type DevelopmentDocument,type DevelopmentSheet} from "@dx-rework/contracts/first-development-form";
import {OrderTimeCheckResultSchema,type OrderTimeCheckResult,type FirstDevelopmentOrderTimeOperation} from "@dx-rework/contracts/first-development-order-time";
import {createWebUrls} from "../url-contract.js";
import {DevelopmentEntryLanguage,DevelopmentEntryText} from "./development-entry-controls.js";
import {DevelopmentDocumentFields} from "./development-document-fields.js";
import {DevelopmentPatternLink,type DevelopmentPatternChoice} from "./development-pattern-link.js";
import {WorkbenchDevelopmentSheetFields,emptyWorkbenchDevelopmentSheet} from "./workbench-development-sheet-fields.js";
import {initialGuidedDevelopmentDocument,developmentSizeQuantityInputs} from "./digital-development-editing.js";
import {DocumentSection,DocumentErrors,DocumentToolbar} from "./document-editor.js";
import {createClientRequestId} from "./client-request-id.js";
import {firstDevelopmentExecutionRequest,ExecutionResponseError} from "./first-development-execution-client.js";
import {uploadDevelopmentMaterial} from "./digital-development-upload.js";
import {registerInternalNavigationGuard} from "./internal-navigation.js";
import {NativeBoardRevisionControl} from "./native-board-revision.js";
import {FirstDevelopmentCustomerFeedback} from "./first-development-size-review.js";
import {ConfirmCustomerOrder} from "./formal-order-workspace.js";
import "./digital-development.css";

const urls=createWebUrls(import.meta.env.BASE_URL);
const request=<T,>(path:string,method="GET",body?:unknown,key?:string,signal?:AbortSignal)=>
  firstDevelopmentExecutionRequest<T>("digital-production/"+path,method,body,key,signal);
type Order=NonNullable<DevelopmentDocument["customerOrderDraft"]>["order"];
type FileKind=DevelopmentDocument["files"][number]["kind"];
type LocalPicture={id:string;kind:FileKind;file:File;preview:string};
type SavedAction={path:string;method:string;body:unknown;key:string};
type Publication={sourceId:string;input:{expectedVersion:number;patternOrder:DevelopmentPatternChoice};key:string};
type Options={creationEnabled:boolean;serverToday:string;minimumInitialCustomerDate:string;workbenchNumberedCreation:boolean;
  orderTimeEnabled:boolean;formalEnabled?:boolean;technicalReviewEnabled?:boolean;customers:Array<{code:string;name:string;productGroups:Order["productGroup"][];defaultMerchandiserId:string|null}>};
const GROUPS=["男装","女装","男童","女童"] as const;
const SERIES=Array.from({length:12},(_,i)=>"P"+String(i+1).padStart(2,"0"));
const matches=(actual:DevelopmentSheet,sourceId:string,version:number,state:"draft"|"published")=>
 actual.sourceId===sourceId&&actual.version===version&&actual.status===state&&actual.roundNumber===1;
function initialDevelopmentOrder(today:string):Order{
 return {customerCode:"",designStyleNo:"",temporaryStyleNo:null,productGroup:"男装",primaryMerchandiserId:null,orderDate:"",
   contractDeliveryDate:null,salesYear:Number(today.slice(0,4)),salesSeries:null,requiresColorMatching:false,
   lines:[{poNumber:null,formalStyleNo:null,temporaryStyleNo:null,colorForeign:null,color:"",deliveryDate:null,sizes:[{size:"",quantity:""}]}]};
}

/** The original design form restricted to the guided pure-development branch.
 * The native controls keep original source, documents and actions; order
 * confirmation and preorder stay outside this original development entry. */
function blankDevelopmentDocument():DevelopmentDocument{
 const data:DevelopmentDocument=initialGuidedDevelopmentDocument({template:"上衣",rush:false});
 delete data.templateConfirmed;
 return {...data,workbenchSheet:{...emptyWorkbenchDevelopmentSheet(),boardType:"头版",processingSelected:true}};
}
export function DevelopmentCreateForm({options,existingDraft,onCancel,onCreated}:{
 options:Options;existingDraft:DevelopmentSheet|null;onCancel:()=>void;onCreated:(sheet:DevelopmentSheet)=>void;
}){
 const formId=useId(),[document,editDocument]=useState<DevelopmentDocument>(()=>existingDraft?.document??blankDevelopmentDocument());
 const [order,setOrder]=useState<Order>(()=>existingDraft?.document?.customerOrderDraft?.order??initialDevelopmentOrder(options.serverToday));
 const [step,setStep]=useState<1|2>(1),[fileKind,setFileKind]=useState<FileKind>("款图");
 const [pictures,setPictures]=useState<LocalPicture[]>([]),picturesRef=useRef<LocalPicture[]>([]);
 picturesRef.current=pictures;
 const [sizeInputs,setSizeInputs]=useState(()=>developmentSizeQuantityInputs(document)),[quantity,setQuantity]=useState(String(document.quantity??""));
 const measurementIds=useRef(document.measurements.map(()=>createClientRequestId())),successfulUploads=useRef(new Map<string,string>());
 const [sheet,setSheet]=useState<DevelopmentSheet|null>(existingDraft),current=useRef(existingDraft);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[dirty,setDirty]=useState(false);
 const [uncertain,setUncertain]=useState(false),[timing,setTiming]=useState<OrderTimeCheckResult|null>(null);
 const [showMainFabricIssues,setShowMainFabricIssues]=useState(false);
 const mainFabricIssues=showMainFabricIssues?firstDevelopmentMainFabricSpecIssues(document):[];
 const [timeOperation,setTimeOperation]=useState<FirstDevelopmentOrderTimeOperation|null>(null);
 const [patternChoice,setPatternChoice]=useState<DevelopmentPatternChoice|null>(null);
 const selectPattern=useCallback((choice:DevelopmentPatternChoice|null)=>setPatternChoice(choice),[]);
 const writing=useRef(false),latestWrite=useRef<SavedAction|null>(null),pendingPublish=useRef<Publication|null>(null);
 const formPath=(id:string)=>`sources/${id}/development`;
 const tokenFor=(path:string,method:string,body:unknown)=>{
   const prior=latestWrite.current;
   if(prior?.path===path&&prior.method===method&&JSON.stringify(prior.body)===JSON.stringify(body))return prior;
   const op={path,method,body,key:createClientRequestId()};latestWrite.current=op;return op;
 };
 const setOriginal=(value:DevelopmentSheet)=>{
   current.current=value;setSheet(value);
   if(value.document){
     editDocument(value.document);setSizeInputs(developmentSizeQuantityInputs(value.document));setQuantity(String(value.document.quantity??""));
     if(value.document.customerOrderDraft?.order)setOrder(value.document.customerOrderDraft.order);
   }
 };
 useEffect(()=>{
   const dispose=registerInternalNavigationGuard(async()=>!(writing.current||uncertain||dirty));
   const before=(event:BeforeUnloadEvent)=>{if(writing.current||uncertain||dirty){event.preventDefault();event.returnValue="";}};
   window.addEventListener("beforeunload",before);
   return()=>{dispose();window.removeEventListener("beforeunload",before);};
 },[dirty,uncertain]);
 useEffect(()=>()=>picturesRef.current.forEach(picture=>URL.revokeObjectURL(picture.preview)),[]);
 const edit=(patch:Partial<DevelopmentDocument>)=>{editDocument(before=>({...before,...patch}));setDirty(true);setTiming(null);};
 const changeOrder=(patch:Partial<Order>)=>{setOrder(before=>({...before,...patch}));setDirty(true);setTiming(null);};
 const addFiles=async(files:File[],kind=fileKind,stepKey?:string)=>{
   if(!["款图","局部图","工艺开发板"].includes(kind)||writing.current)return;
   if(files.some(f=>!["image/png","image/jpeg","image/webp"].includes(f.type))){setError("款图和局部图请使用 JPG、PNG 或 WebP");return;}
   if(document.files.length+files.length>30){setError("开发附件不能超过 30 个");return;}
   const appended=files.map(file=>({file,kind,id:createClientRequestId(),preview:URL.createObjectURL(file)}));
   const requirements=document.craftRequirements??[];
   const existing=stepKey&&requirements.find(item=>item.stepKey===stepKey);
   const next=stepKey?{...(existing||{stepKey,part:"",specification:"",instructions:"",attachmentIds:[]}),
      attachmentIds:[...(existing?existing.attachmentIds:[]),...appended.map(p=>p.id)]}:null;
   setPictures(before=>[...before,...appended]);edit({files:[...document.files,...appended.map(p=>({attachmentId:p.id,kind:p.kind}))],
     ...(next?{craftRequirements:[...requirements.filter(item=>item.stepKey!==stepKey),next]}:{})});
 };
 const ensureSource=async()=>{
   if(current.current)return current.current;
   const input={developmentType:document.workbenchSheet?.boardType==="头版"?"头版":"开发板",
     temporaryStyleNo:order.temporaryStyleNo,numbering:{kind:"development",customerCode:order.customerCode||null,
       productGroup:order.productGroup,salesYear:order.salesYear??null,salesSeries:order.salesSeries??null}};
   const op=tokenFor("sources/numbered-drafts","POST",input);
   const received=await request<{sourceId:string;orderNumber:string|null}>(op.path,"POST",op.body,op.key);
   if(received.orderNumber!==null||!received.sourceId)throw new ExecutionResponseError("原草稿回执不匹配",true);
   const reserved=await request<DevelopmentSheet>(formPath(received.sourceId));
   if(!matches(reserved,received.sourceId,0,"draft"))throw new ExecutionResponseError("原草稿回执尚未核对",true);
   current.current=reserved;setSheet(reserved);
   return reserved;
 };
 const draftDocument=(next:DevelopmentDocument)=>{
   const basis=next.workbenchSheet?.sewingRows.some(row=>row.color||row.size||row.quantity!==null);
   const projected=basis?projectDevelopmentSewingRows(next):null;
   return projected?.document??next;
 };
 const save=async()=>{
   const reserved=await ensureSource(),base=formPath(reserved.sourceId);
   const staged=pictures.filter(picture=>document.files.some(f=>f.attachmentId===picture.id));
   if(staged.length){
     const limits=await request<{maxUploadBytes:number}>(base+"/upload-limits");
     for(const picture of staged)if(!successfulUploads.current.has(picture.id))
       successfulUploads.current.set(picture.id,await uploadDevelopmentMaterial(base,picture.file,picture.kind,limits.maxUploadBytes));
   }
   const stable=(id:string)=>successfulUploads.current.get(id)??id;
   const next=draftDocument({...document,files:document.files.map(file=>({...file,attachmentId:stable(file.attachmentId)})),
     craftRequirements:document.craftRequirements?.map(row=>({...row,attachmentIds:row.attachmentIds.map(stable)})),
     materials:document.materials.map(m=>m.sampleAttachmentId?{...m,sampleAttachmentId:stable(m.sampleAttachmentId)}:m),
     customerOrderDraft:{withOrder:false,order,wizardStep:step}});
   const body={expectedVersion:reserved.version,document:DevelopmentDocumentSchema.parse(next)};
   const op=tokenFor(base,"PUT",body);
   const stored=await request<DevelopmentSheet>(base,"PUT",op.body,op.key);
   if(!matches(stored,reserved.sourceId,reserved.version+(stored.draftUnchanged===true?0:1),"draft"))throw new ExecutionResponseError("尚未取得本单草稿回执",true);
   setOriginal(stored);setDirty(false);latestWrite.current=null;setNotice("开发资料草稿已保存");
   for(const picture of pictures)URL.revokeObjectURL(picture.preview);
   setPictures([]);successfulUploads.current.clear();
   return stored;
 };
 const showPublished=(proposal:Publication,published:DevelopmentSheet)=>{
   if(!matches(published,proposal.sourceId,proposal.input.expectedVersion+1,"published")||
     !published.designStyleNo||published.numberedIdentity?.orderNumber!==published.designStyleNo||!published.taskId)
       throw new ExecutionResponseError("原首发回执未匹配来源、编号或轮次",true);
   setOriginal(published);setDirty(false);setUncertain(false);pendingPublish.current=null;onCreated(published);
 };
 const run=async(action:"save"|"publish"|"recover")=>{
  if(writing.current||uncertain&&action!=="recover")return;
  writing.current=true;setBusy(true);setError("");setNotice("");
  try{
   if(action==="recover"&&pendingPublish.current){
     const proposal=pendingPublish.current,base=formPath(proposal.sourceId);
     const receipt=await request<{status:"completed"|"unknown";sourceId?:string;documentVersion?:number}>(`${base}/submission-receipt?operation=publish&key=${encodeURIComponent(proposal.key)}`);
     const result=receipt.status==="completed"?await request<DevelopmentSheet>(base):await request<DevelopmentSheet>(base+"/publish","POST",proposal.input,proposal.key);
     if(receipt.status==="completed"&&(receipt.sourceId!==result.sourceId||receipt.documentVersion!==result.version))
       throw new ExecutionResponseError("原首发回执与读取版本不符",true);
     showPublished(proposal,result);
     return;
   }
   if(action==="recover"){setUncertain(false);if(!latestWrite.current)return;await save();return;}
   if(!document.templateConfirmed)throw Error("请在基本资料明确选择衣类");
   if(action==="publish"){
     const specs=firstDevelopmentMainFabricSpecIssues(document);
     if(specs.length){
       setShowMainFabricIssues(true);setStep(1);
       throw Error(specs.map(issue=>issue.message).join("；"));
     }
     setShowMainFabricIssues(false);
     const errors=[...developmentCreationBasicsIssues(document).map(x=>x.message),
       ...projectDevelopmentSewingRows(document).issues.map(x=>x.message),
       ...developmentPublishErrors(draftDocument(document),{allowMissingFabricWidth:true})];
     if(errors.length)throw Error(errors.join("；"));
     if(!patternChoice)throw Error("请先选择有效打板品类与执行价，再正式提交开发单");
   }
   const stored=await save();
   if(action!=="publish"||!patternChoice)return;
   const input={expectedVersion:stored.version,patternOrder:patternChoice};
   const proposal={sourceId:stored.sourceId,input,key:createClientRequestId()};
   const operation={kind:"development_publish" as const,sourceId:proposal.sourceId,input};
   const check=OrderTimeCheckResultSchema.parse(await request("order-time/check","POST",{operation}));
   setTimeOperation(operation);
   setTiming(check);
   if(!["sufficient","not_applicable"].includes(check.feasibility)&&!check.publicationMayProceedWithUnconfirmedFabric){
     setError(check.feasibility==="insufficient"?"本单时间不足，须完成原时效申请和审批，未首发、未发号":check.coverage.join("；")||"本单时效资料不足，未首发");
     return;
   }
   const base=formPath(proposal.sourceId);
   pendingPublish.current=proposal;
   const published=await request<DevelopmentSheet>(base+"/publish","POST",input,proposal.key);
   showPublished(proposal,published);
  }catch(reason){
   const unknown=reason instanceof ExecutionResponseError&&reason.unclear||Boolean(pendingPublish.current)&&!(reason instanceof ExecutionResponseError);
   setUncertain(unknown);if(!unknown)pendingPublish.current=null;
   setError(reason instanceof Error?reason.message:"原操作未完成");
  }finally{setBusy(false);writing.current=false;}
 };
 const fileIdentity=(id:string)=>{
  const f=pictures.find(p=>p.id===id);
  return f?{filename:f.file.name,mimeType:f.file.type,sizeBytes:f.file.size}:undefined;
 };
 const pathFor=(id:string)=>sheet?`${formPath(sheet.sourceId)}/attachments/${id}`:undefined;
 const imageUrl=(id:string)=>pictures.find(p=>p.id===id)?.preview??(pathFor(id)?urls.apiUrl("digital-production/"+pathFor(id)):"");
 const brand=options.customers.find(c=>c.code===order.customerCode);
 const select=(label:string,value:string,items:readonly string[],choose:(v:string)=>void)=>
  <Selector label={label} placeholder="请选择" size="sm" value={value} options={items.map(v=>({value:v,label:v}))} onChange={choose}/>;
 const published=sheet?.status==="published";
 return <DevelopmentEntryLanguage><Surface className="development-workspace development-golden dx-designer-astryx">
  <style data-designer-style="astryx-v0.7.16">{designerAstryxCss}</style>
  <DocumentToolbar title={published?"开发单资料":"创建开发单"} status={published?"已发布":sheet?"草稿":"未保存"}>
   {published&&<NativeBoardRevisionControl key={sheet.sourceId} sourceId={sheet.sourceId} style={sheet.designStyleNo??""}/>}
  </DocumentToolbar>
  {error&&<DocumentErrors error={error} issues={[]}/>}
  {notice&&<p role="status">{notice}</p>}
  {published&&<p role="status">开发资料已发布，订单ID：<strong>{sheet.designStyleNo}</strong></p>}
  {published&&<PublishedCustomerFeedback key={sheet.sourceId} sourceId={sheet.sourceId} defaultEnabled={Boolean(options.technicalReviewEnabled)}/>}
  {published&&sheet.document?.washing==="外洗"&&<NativeWashQuoteAssignment key={sheet.sourceId} sourceId={sheet.sourceId}/>}
  {published&&options.formalEnabled&&<ConfirmCustomerOrder sheet={sheet} customers={options.customers}/>}
  {timing&&<aside aria-label="本单时效结果"><p>{timing.feasibility==="sufficient"?"本单时效充足":"本单时效待处理"}，可用 {timing.availableMinutes??"待核"} 分钟，需 {timing.requiredMinutes??"待核"} 分钟</p></aside>}
  {timing?.feasibility==="insufficient"&&timeOperation&&
    <FirstDevelopmentTimeApplication key={timing.fingerprint} operation={timeOperation} check={timing}/>}
  {uncertain&&<Button type="button" disabled={busy} onClick={()=>void run("recover")}>重新核对原提交</Button>}
  {!published&&<form id={formId} onSubmit={event=>{event.preventDefault();void run("publish");}}>
   <fieldset disabled={busy||uncertain}>
    <Stepper label="建单进度" className="development-creation-steps" activeStep={step-1} onStepClick={value=>setStep(value===1?2:1)}>
      <Step step={0} label="版单"/><Step step={1} label="制作要求" isDisabled={step===1}/>
    </Stepper>
    <section hidden={step!==1}><DocumentSection id="development-create-basics" title="基本资料"><FormLayout>
     <Selector id="development-create-garment" label="衣类" placeholder="请选择衣类" size="sm" isRequired
       value={document.templateConfirmed?document.template:""} options={[{value:"上衣",label:"上装"},{value:"裤子",label:"下装"}]}
       onChange={value=>{if(value==="上衣"||value==="裤子")edit({template:value,templateConfirmed:true});}}/>
     {select("急单",document.rush?"是":"否",["否","是"],value=>edit({rush:value==="是"}))}
     <Selector id="development-create-customer" label="品牌" placeholder="请选择品牌" size="sm" isRequired value={order.customerCode}
      options={options.customers.map(c=>({value:c.code,label:c.name}))} onChange={value=>{
       const c=options.customers.find(x=>x.code===value);if(!c)return;
       changeOrder({customerCode:c.code,primaryMerchandiserId:c.defaultMerchandiserId,productGroup:c.productGroups[0]??"男装"});
       edit({workbenchSheet:{...document.workbenchSheet!,brand:c.name}});
      }}/>
     {select("产品分组",order.productGroup??"",brand?.productGroups??GROUPS,value=>{if(GROUPS.some(x=>x===value))changeOrder({productGroup:value as Order["productGroup"]});})}
     {select("销售年份",String(order.salesYear??""),[options.serverToday.slice(0,4),String(Number(options.serverToday.slice(0,4))+1)],value=>changeOrder({salesYear:Number(value)}))}
     {select("销售系列",order.salesSeries??"",SERIES,value=>changeOrder({salesSeries:value as Order["salesSeries"]}))}
     <DevelopmentEntryText label="临时款号" visibleLabel value={order.temporaryStyleNo??""} maxLength={100}
       onChange={value=>changeOrder({temporaryStyleNo:value||null})}/>
     <p>正式发布后生成订单ID</p>
    </FormLayout></DocumentSection>
    <WorkbenchDevelopmentSheetFields sheet={document.workbenchSheet!} readonly={false} issue={()=>undefined}
      onChange={value=>edit({workbenchSheet:value})} creation part="primary"/>
    </section>
    {step===2&&<WorkbenchDevelopmentSheetFields sheet={document.workbenchSheet!} readonly={false} issue={()=>undefined}
      onChange={value=>edit({workbenchSheet:value})} creation part="sewing"/>}
    {step===2&&<FirstDevelopmentCraftInput document={document} edit={edit} upload={addFiles} imageUrl={imageUrl}/>}
    <DevelopmentDocumentFields key={step} document={document} edit={edit} readonly={false} busy={busy} writing={writing}
      sizeQuantityInputs={sizeInputs} setSizeQuantityInputs={setSizeInputs} quantityInput={quantity} setQuantityInput={setQuantity}
      measurementIds={measurementIds} successfulUploads={successfulUploads} imageUrl={imageUrl} upload={addFiles}
      fileKind={fileKind} setFileKind={setFileKind}
      issue={id=>mainFabricIssues.find(x=>id===`development-${x.materialId}-${x.field}`)?.message} fileIdentity={fileIdentity}
      metadataPath={id=>pictures.some(p=>p.id===id)?undefined:pathFor(id)&&pathFor(id)+"/metadata"}
      creationView={step===1?"sheet":"requirements"} allowExternalWash={document.craft==="无"&&!document.craftSteps?.length} materialSupplierCatalog allowMissingFabricWidth
      uploadHelp="选择后可预览，保存草稿或发布时上传；失败资料仍保留。"
      patternSection={step===2?<DevelopmentPatternLink busy={busy} preparing onSelection={selectPattern} selectedCategoryId={document.patternCategoryId??""}
        onCategoryChange={id=>edit({patternCategoryId:id||null})}/>:null}/>
    <div className="dx-doc-actions"><Button type="button" disabled={busy} onClick={()=>void run("save")}>保存草稿</Button>
    {step===1?<Button type="button" variant="primary" onClick={()=>setStep(2)}>下一步</Button>:<><Button type="button" onClick={()=>setStep(1)}>返回版单</Button>
      <Button type="submit" variant="primary" disabled={!options.creationEnabled||!patternChoice}>发布开发资料</Button></>}</div>
   </fieldset>
  </form>}
  <Button type="button" disabled={busy||uncertain} onClick={async()=>{if(!dirty||await confirmInApp("这一页还有未保存的开发资料，返回草稿箱？"))onCancel();}}>返回开发草稿箱</Button>
 </Surface></DevelopmentEntryLanguage>;
}

function PublishedCustomerFeedback({sourceId,defaultEnabled}:{sourceId:string;defaultEnabled:boolean}){
 const [enabled,setEnabled]=useState(defaultEnabled);
 useEffect(()=>{
  const controller=new AbortController();
  void request<Options>("options?"+new URLSearchParams({sourceId}),"GET",undefined,undefined,controller.signal)
   .then(options=>{if(!controller.signal.aborted)setEnabled(Boolean(options.technicalReviewEnabled));})
   .catch(()=>{if(!controller.signal.aborted)setEnabled(false);});
  return ()=>controller.abort();
 },[sourceId]);
 return enabled?<FirstDevelopmentCustomerFeedback sourceId={sourceId}/>:null;
}

type DraftRow={sourceId:string;temporaryStyleNo:string|null;designStyleNo:string|null;developmentType:string;version:number;approvalState:string|null;approvalRequestId:string|null};
export function DigitalDesignerWorkspace({search}:{search:string}){
 const params=new URLSearchParams(search),selected=params.get("source"),[options,setOptions]=useState<Options|null>(null);
 const [items,setItems]=useState<DraftRow[]>([]),[open,setOpen]=useState(false),[value,setValue]=useState<DevelopmentSheet|null>(null);
 const [error,setError]=useState(""),[refresh,setRefresh]=useState(0);
 const [query,setQuery]=useState<{bucket:"drafts"|"followup";filter:string;page:number}>({bucket:"drafts",filter:"",page:1});
 const {bucket,filter,page}=query;
 const requestToken=JSON.stringify([bucket,filter,page,refresh]);
 const [listing,setListing]=useState<{token:string;total:number;hasNext:boolean}|null>(null);
 const ready=listing?.token===requestToken;
 useEffect(()=>{
  const abort=new AbortController(),params=new URLSearchParams({bucket,search:filter,page:String(page)});
  void Promise.all([request<Options>("options","GET",undefined,undefined,abort.signal),
    request<{items:DraftRow[];page:number;total:number;hasNext:boolean}>("sources/drafts?"+params,"GET",undefined,undefined,abort.signal)])
   .then(([opts,drafts])=>{
    if(abort.signal.aborted)return;
    setOptions(opts);
    const lastPage=Math.max(1,Math.ceil(drafts.total/15));
    if(drafts.page>lastPage){setQuery(current=>({...current,page:lastPage}));return;}
    setItems(drafts.items);setListing({token:requestToken,total:drafts.total,hasNext:drafts.hasNext});
   })
   .catch(e=>{if(!abort.signal.aborted)setError(e.message);});
  return()=>abort.abort();
 },[requestToken,bucket,filter,page]);
 const resume=useCallback((id:string,signal?:AbortSignal)=>void request<DevelopmentSheet>(`sources/${id}/development`,"GET",undefined,undefined,signal)
  .then(found=>{if(!signal?.aborted){if(found.sourceId!==id||found.roundNumber!==1)throw Error("原草稿与当前轮次不匹配");setValue(found);setOpen(true);}})
  .catch(e=>{if(!signal?.aborted)setError(e.message);}),[]);
 useEffect(()=>{if(!selected)return;const abort=new AbortController();resume(selected,abort.signal);return()=>abort.abort();},[selected,resume]);
 if(open&&options)return <DevelopmentCreateForm key={value?.sourceId??"new-development"} options={options} existingDraft={value}
   onCancel={()=>{setOpen(false);setValue(null);setRefresh(n=>n+1);}} onCreated={()=>setRefresh(n=>n+1)}/>;
 return <Surface className="development-workspace dx-designer-astryx">
  <style data-designer-style="astryx-v0.7.16">{designerAstryxCss}</style><header><h1>创建开发单</h1></header>{error&&<p role="alert">{error}</p>}
  <section className="development-creation-drafts" aria-label="开发草稿箱"><h2>开发草稿箱</h2>
   <DevelopmentEntryText label="搜索草稿款号" visibleLabel value={filter} maxLength={100} onChange={next=>{setError("");setQuery(current=>({...current,filter:next,page:1}));}}/>
   <div role="tablist" aria-label="草稿分类">
    <Button role="tab" aria-selected={bucket==="drafts"} onClick={()=>{setError("");setQuery(current=>({...current,bucket:"drafts",page:1}));}}>草稿箱</Button>
    <Button role="tab" aria-selected={bucket==="followup"} onClick={()=>{setError("");setQuery(current=>({...current,bucket:"followup",page:1}));}}>时效跟进</Button>
   </div>
   {!ready?!error&&<p role="status">正在读取开发草稿…</p>:!items.length?<p>没有符合条件的开发草稿</p>:<ul>{items.map(item=><li key={item.sourceId}>
     <Button type="button" onClick={()=>resume(item.sourceId)}>{item.temporaryStyleNo||item.designStyleNo||item.developmentType+"草稿"} · 继续填写</Button>
     {item.approvalState&&<span>{item.approvalState==="pending"?"时效申请待审批":item.approvalState}</span>}
     {item.approvalRequestId&&<a href={urls.pageUrl("ui/digital-production")+"?timeRequest="+encodeURIComponent(item.approvalRequestId)}>打开原时效申请</a>}</li>)}</ul>}
   {ready&&<nav aria-label="草稿箱分页">
    <Button type="button" disabled={page<=1} onClick={()=>setQuery(current=>({...current,page:current.page-1}))}>上一页</Button>
    <span>第 {page} 页 · 共 {listing.total} 条</span>
    <Button type="button" disabled={!listing.hasNext} onClick={()=>setQuery(current=>({...current,page:current.page+1}))}>下一页</Button>
   </nav>}
  </section>
  {options?.creationEnabled&&<Button type="button" variant="primary" onClick={()=>{setValue(null);setOpen(true);}}>纯开发单</Button>}
  {options&&!options.creationEnabled&&<p>当前停止接收新开发单，已有办理保持原路径。</p>}
 </Surface>;
}
