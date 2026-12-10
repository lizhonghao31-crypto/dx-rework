import {useEffect,useRef,useState} from "react";
import {Button,Surface} from "@dx-rework/ui";
import type {FirstInstructionDraft,InstructionDocument,SaveFirstInstructionDraft,PublishFirstInstruction} from "@dx-rework/contracts/first-development-instruction";
import {DocumentField,DocumentSection,DocumentTableScroll,DocumentToolbar} from "./document-editor.js";
import {firstDevelopmentExecutionRequest} from "./first-development-execution-client.js";
import {createClientRequestId} from "./client-request-id.js";
import {usePatternDraftGuard} from "./use-pattern-draft-guard.js";

export function ProductionInstructionPanel({orderId,publishedView}:{orderId:string;publishedView?:{version:number;returnHref:string}}){
 const path="digital-production/orders/"+encodeURIComponent(orderId)+"/instruction"+
  (publishedView?"/published?version="+publishedView.version:"");
 const expectedPublication=publishedView?.version;
 const [sheet,setSheet]=useState<FirstInstructionDraft|null>(null);
 const [document,setDocument]=useState<InstructionDocument|null>(null);
 const [busy,setBusy]=useState(false),[saved,setSaved]=useState(false),[error,setError]=useState("");
 const publishKey=useRef<{value:string;key:string}|null>(null);
 const signature=useRef<{value:string;key:string}|null>(null);
 const {markSaved}=usePatternDraftGuard(JSON.stringify(document),busy);
 useEffect(()=>{
  const controller=new AbortController();
  void firstDevelopmentExecutionRequest<FirstInstructionDraft>(path,"GET",undefined,undefined,controller.signal)
   .then(value=>{
    if(controller.signal.aborted)return;
    if(expectedPublication!==undefined&&(value.order.productionOrderId!==orderId||value.version!==expectedPublication||
       value.publishedVersion!==expectedPublication||value.canEdit))throw Error("正式制单版本未能确认，请返回原单重新查询");
    setDocument(value.document);setSheet(value);
   })
   .catch((e:unknown)=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:"无法读取本单制单");});
  return ()=>controller.abort();
 },[path,orderId,expectedPublication]);
 useEffect(()=>{if(sheet&&document===sheet.document)markSaved();},[sheet,document,markSaved]);
 const change=(patch:Partial<InstructionDocument>)=>{
  setDocument(current=>current?{...current,...patch}:current);
  setSaved(false);
 };
 async function save(){
  if(publishedView||busy||!sheet?.canEdit||!document)return;
  const proposed:SaveFirstInstructionDraft={expectedVersion:sheet.version,orderVersion:sheet.order.version,
   sourceRound:sheet.sourceRound,expectedDevelopmentBasis:sheet.developmentBasis,document};
  const value=JSON.stringify(proposed);
  if(signature.current?.value!==value)signature.current={value,key:createClientRequestId()};
  setBusy(true);setError("");setSaved(false);
  try{
   const next=await firstDevelopmentExecutionRequest<FirstInstructionDraft>(path,"PUT",proposed,signature.current.key);
   if(next.order.productionOrderId!==orderId||next.version!==sheet.version+1||next.publishedVersion!==sheet.publishedVersion)throw Error("保存结果未确认，请重试原草稿");
   signature.current=null;
   setDocument(next.document);setSheet(next);setSaved(true);
  }catch(e){setError(e instanceof Error?e.message:"未确认保存，请保留原输入重试");}
  finally{setBusy(false);}
 }
 async function publish(){
  if(publishedView||busy||!sheet?.canEdit||!sheet.readiness||!sheet.version||document!==sheet.document)return;
  const proposed:PublishFirstInstruction={expectedVersion:sheet.version,orderVersion:sheet.order.version,
   expectedDevelopmentBasis:sheet.developmentBasis,expectedReadinessRevision:sheet.readiness.revision,expectedPatternRevision:sheet.readiness.technicalRevision};
  const signature=JSON.stringify(proposed);
  if(publishKey.current?.value!==signature)publishKey.current={value:signature,key:createClientRequestId()};
  setBusy(true);setError("");setSaved(false);
  try{
   const receipt=await firstDevelopmentExecutionRequest<{publishedVersion:number}>(path+"/publish","POST",proposed,publishKey.current.key);
   if(receipt.publishedVersion!==sheet.version)throw Error("尚未核到本次原制单发布记录");
   const reopened=await firstDevelopmentExecutionRequest<FirstInstructionDraft>(path);
   if(reopened.order.productionOrderId!==orderId||reopened.publishedVersion!==receipt.publishedVersion)throw Error("发布结果待核，请勿重复办理");
   setSheet(reopened);setDocument(reopened.document);publishKey.current=null;
  }catch(e){setError(e instanceof Error?e.message:"未确认发布，请保留本次提交");}
  finally{setBusy(false);}
 }
 const field=(name:"styleName"|"category"|"season"|"fabricType"|"patternMaker"|"process"|"remarks"|"comments"|"sewingRequirements",label:string,multiline=false)=>
  document&&<label>{label}<DocumentField id={"instruction-"+name} label={label} value={document[name]} readonly={!sheet?.canEdit}
   onValue={value=>change({[name]:value})} disabled={busy} maxLength={multiline?5000:200} multiline={multiline}/></label>;
 const technical=sheet?.readiness?.technicalSizeTable;
 function adoptTechnical(){
  if(!technical||!document)return;
  const matching=new Set(technical.measurements.map(row=>row.name));
  const additional=document.measurements.filter(row=>!matching.has(row.name)).map(row=>({...row,
   values:technical.sizes.map(size=>document.unit===technical.unit?row.values[document.sizes.indexOf(size)]??"":"")}));
  change({unit:technical.unit,sizes:technical.sizes,measurements:[...technical.measurements.map(row=>({id:row.pointId,name:row.name,
   tolerance:row.tolerance,method:row.method,values:row.values})),...additional]});
 }
 return <Surface className="dx-doc-instruction">
  {publishedView&&<a href={publishedView.returnHref}>返回查单结果</a>}
  <DocumentToolbar title="大货制单" status={!sheet?"正在读取":sheet.publishedVersion===sheet.version?"已发布 · 第 "+sheet.publishedVersion+" 版":sheet.version?"未发布草稿 · 第 "+sheet.version+" 版":"尚未保存"}>
   {sheet?.canEdit&&<Button type="button" disabled={busy} onClick={()=>void save()}>保存草稿</Button>}
   {sheet?.readiness&&sheet.canEdit&&<Button type="button" disabled={busy||!sheet.version||sheet.publishedVersion===sheet.version||Boolean(sheet.readiness.finalReasons.length)||document!==sheet.document} onClick={()=>void publish()}>发布大货制单</Button>}
  </DocumentToolbar>
  {error&&<p role="alert">{error}</p>}
  {saved&&<p role="status">原大货制单草稿已保存。</p>}
  {sheet&&document&&<>
   {!publishedView&&<p role="status">制单草稿不构成生产放行。本单在正式依据齐备前不能登记新实裁。</p>}
   {!!sheet.readiness?.finalReasons.length&&<ul aria-label="正式发布待核事项">{sheet.readiness.finalReasons.map(reason=><li key={reason}>{reason}</li>)}</ul>}
   {sheet.publishedVersion&&sheet.version!==sheet.publishedVersion&&<p>当前正式发布仍为第 {sheet.publishedVersion} 版。</p>}
   {technical&&sheet.canEdit&&<div><Button type="button" disabled={busy} onClick={adoptTechnical}>采用当前技术尺寸表</Button>
    <p>当前技术表 · {technical.sizes.join(" / ")} · {technical.measurements.length} 行</p></div>}
   {sheet.nativeReviewedBasis&&<div aria-label="本轮技术依据">
     {sheet.nativeReviewedBasis.state==="effective"?
       <p>本轮技术依据有效 · 已采用纸样第 {sheet.nativeReviewedBasis.artifact.version} 版</p>:
       <p>本轮技术依据待齐。</p>}
   </div>}
   {sheet.nativeFabricBasis&&<section aria-label="本单实收和验布依据">
     <h3>本单实收和验布依据</h3>
     {sheet.nativeFabricBasis.accepted?<p>验布合格 · 第 {sheet.nativeFabricBasis.accepted.reportVersion} 版 · 本单有效</p>:
       <p>{sheet.nativeFabricBasis.reason}</p>}
     {sheet.nativeFabricBasis.purchaseScopes.map(scope=><section key={JSON.stringify([scope.materialId,scope.lineId])}>
       <p>{scope.name} · {scope.lineId?"原 PO 采购":"同单共享采购"} · 应收 {scope.ordered} {scope.unit} · 实收 {scope.received} {scope.unit}</p>
       <ul>{scope.batches.map(batch=><li key={batch.recordId}>第 {batch.version} 批 · {batch.quantity} {scope.unit}</li>)}</ul>
     </section>)}
   </section>}
   <DocumentSection id="instruction-quantities" title="一、PO / 颜色 / 尺码数量" detail="母单订购量，只读">
    <p>{sheet.order.designStyleNo} · {sheet.order.customerCode} · 客户合同交期 {sheet.order.contractDeliveryDate??"未登记"} · 第 {sheet.sourceRound} 轮</p>
    <DocumentTableScroll><table className="instruction-quantity-table"><thead><tr><th>PO</th><th>颜色</th><th>尺码</th><th>订购量</th></tr></thead>
     <tbody>{sheet.order.lines.map(line=><tr key={line.lineId}><td>{line.poNumber??line.temporaryStyleNo??"未编号"}</td><td>{line.color}</td>
      <td>{line.sizes.map(s=>s.size+" "+s.quantity).join(" / ")}</td><td>{line.quantity}</td></tr>)}</tbody></table></DocumentTableScroll>
   </DocumentSection>
   <DocumentSection id="instruction-main" title="二、生产要求">
    <div className="instruction-form-grid">{field("styleName","款名")}{field("category","类型")}{field("season","季节")}
     {field("fabricType","面料类别")}{field("patternMaker","制版师")}
     <label>制单日期<DocumentField id="instruction-date" label="制单日期" type="date" value={document.date??""} readonly={!sheet.canEdit} disabled={busy} onValue={date=>change({date:date||null})}/></label>
     <div><label htmlFor="instruction-preshrink">预缩要求</label><select id="instruction-preshrink" value={document.preshrink} disabled={busy||!sheet.canEdit} onChange={event=>{
      const value=event.target.value;
      if(value==="待确认"||value==="需要预缩"||value==="无需预缩")change({preshrink:value});
     }}><option>待确认</option><option>需要预缩</option><option>无需预缩</option></select></div>
    </div>{field("process","工艺",true)}{field("remarks","备注",true)}
   </DocumentSection>
   <DocumentSection id="instruction-requirements" title="三、制单说明 / 特别要求">{field("sewingRequirements","车缝要求",true)}{field("comments","技术说明",true)}</DocumentSection>
   <DocumentSection id="instruction-related" title="四、相关表单内容" detail="来源资料随原草稿保存，不是最终技术确认">
    <ul><li>面料 {document.fabrics.length} 项</li><li>辅料 {document.accessories.length} 项</li>
     <li>原开发附图 {document.images.length} 张</li><li>尺寸 {document.measurements.length} 行</li></ul>
   </DocumentSection>
  </>}
 </Surface>;
}
