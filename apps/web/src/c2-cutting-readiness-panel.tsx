import {useCallback,useState,type FormEvent} from "react";
import {Button} from "@dx-rework/ui";
import {sha256Hex} from "./attachment-upload.js";
import {createWebUrls} from "../url-contract.js";
import {firstDevelopmentExecutionRequest} from "./first-development-execution-client.js";
import {useOriginalReadback} from "./first-development-board-work.js";

const urls=createWebUrls(import.meta.env.BASE_URL);
type Report={attachmentId:string;filename:string};
type Material={id:string;name:string;latestVersion:number;files:Report[];decision:{version:number;highTemperatureRequired:boolean|null;basis:string;
 warpShrinkPercent:string|null;weftShrinkPercent:string|null;preshrinkMethod:string|null}|null};
type View={orderId:string;instructionVersion:number|null;sourceRound:number;sourceVersion:number;canDecide:boolean;canRecordLabels:boolean;
 materials:Material[];
 lines:{lineId:string;poNumber:string|null;quantity:number;label:{version:number;quantity:number;state:string}|null}[]};

export function C2CuttingReadinessPanel({orderId,kind}:{orderId:string;kind:"material-decision"|"style-label"}){
 const path="digital-production/orders/"+orderId+"/bulk-preparation/cutting-readiness";
 const validate=useCallback((v:View)=>v.orderId===orderId,[orderId]);
 const ctl=useOriginalReadback(path,path+"/"+kind,validate), view=ctl.view;
 const disabled=ctl.busy||ctl.pending, instructionVersion=view?.instructionVersion??null;
 const labels=kind==="style-label";
 function label(e:FormEvent<HTMLFormElement>,lineId:string,expectedVersion:number){
  e.preventDefault();
  const f=new FormData(e.currentTarget);
  void ctl.submit({lineId,expectedVersion,state:f.get("state"),quantity:Number(f.get("quantity")),
   occurredAt:new Date().toISOString(),note:String(f.get("note")??"")},
   next=>next.lines.some(l=>l.lineId===lineId&&l.label?.version===expectedVersion+1));
 }
 return <section aria-label={labels?"款号唛实物备齐":"物料高温测试判断"}>
  <h3>{labels?"款号唛实物备齐":"物料高温测试判断"}</h3>
  {ctl.error&&<p role="alert">{ctl.error}</p>}
  {(ctl.pending||ctl.error)&&<Button type="button" disabled={ctl.busy} onClick={()=>void ctl.submit()}>重新核对原产前依据</Button>}
  {!labels&&view?.canDecide&&instructionVersion!==null&&view.materials.map(m=><MaterialDecisionForm
   key={m.id+":"+m.latestVersion+":"+view.instructionVersion} path={path} material={m} instructionVersion={instructionVersion}
   disabled={disabled} submit={next=>ctl.submit(next,state=>state.materials.some(x=>x.id===m.id&&x.decision?.version===m.latestVersion+1))}/>)}
  {labels&&view?.canRecordLabels&&view.lines.map(l=><form key={l.lineId+":"+l.label?.version}
   onSubmit={e=>label(e,l.lineId,l.label?.version??0)}>
   <fieldset disabled={disabled}><legend>{l.poNumber??"原款色"}</legend>
    <label>实物数量（枚） <input name="quantity" type="number" min={1} max={10000000} required defaultValue={l.label?.quantity}/></label>
    <label>实物状态 <select name="state" defaultValue={l.label?.state??"partial"}>
     <option value="partial">部分备齐</option><option value="ready">已核实备齐</option>
    </select></label>
    <label>核对说明 <textarea name="note" required maxLength={2000}/></label>
    <Button type="submit">登记本 PO 款号唛</Button>
    {l.label&&<p role="status">已登记第 {l.label.version} 版 · {l.label.quantity} 枚</p>}
   </fieldset>
  </form>)}
 </section>;
}

function MaterialDecisionForm({path,material:m,instructionVersion,disabled,submit}:{path:string;material:Material;instructionVersion:number;
 disabled:boolean;submit:(body:unknown)=>Promise<boolean>}){
 const [files,setFiles]=useState(m.files),[uploading,setUploading]=useState(false),[error,setError]=useState("");
 async function upload(file:File){
  setUploading(true);setError("");
  try{
   if(!["application/pdf","image/jpeg","image/png","image/webp"].includes(file.type)||!file.size)throw Error("请选择 PDF、JPG、PNG 或 WebP 原报告");
   const selection={materialId:m.id,instructionVersion};
   const grant=await firstDevelopmentExecutionRequest<{attachmentId:string;uploadMethod:string;uploadUrl:string;uploadFields:Record<string,string>}>(
    path+"/report-upload-intents","POST",{...selection,filename:file.name,mimeType:file.type,sizeBytes:file.size,sha256:await sha256Hex(file)});
   if(grant.uploadMethod!=="POST")throw Error("没有取得本物料报告上传授权");
   const form=new FormData();
   for(const [k,v] of Object.entries(grant.uploadFields))form.append(k,v);
   form.append("file",file);
   if(!(await fetch(grant.uploadUrl,{method:"POST",body:form,credentials:"omit"})).ok)throw Error("报告上传未完成");
   await firstDevelopmentExecutionRequest(path+"/reports/"+grant.attachmentId+"/finalize","POST",selection);
   setFiles(previous=>[...previous,{attachmentId:grant.attachmentId,filename:file.name}]);
  }catch(e){setError(e instanceof Error?e.message:"本物料报告上传失败");}finally{setUploading(false);}
 }
 function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const f=new FormData(e.currentTarget),choice=f.get("required");
  const number=(key:string)=>String(f.get(key)||"").trim()===""?null:Number(f.get(key));
  void submit({materialId:m.id,expectedVersion:m.latestVersion,instructionVersion,highTemperatureRequired:choice==="unknown"?null:choice==="yes",
   basis:String(f.get("basis")??""),supplierEvidenceIds:files.map(file=>file.attachmentId),
   warpShrinkPercent:number("warp"),weftShrinkPercent:number("weft"),preshrinkMethod:f.get("method")||null});
 }
 return <form onSubmit={save}><fieldset disabled={disabled||uploading}><legend>{m.name} · 正式制单第 {instructionVersion} 版</legend>
  <label>是否需高温测试 <select name="required" defaultValue={m.decision?.highTemperatureRequired==null?"unknown":m.decision.highTemperatureRequired?"yes":"no"}>
   <option value="unknown">尚未确定</option><option value="yes">需要</option><option value="no">有依据确认无需</option>
  </select></label>
  <label>供应商依据与技术判断 <textarea name="basis" required maxLength={2000} defaultValue={m.decision?.basis}/></label>
  <label>产前预缩方法 <select name="method" defaultValue={m.decision?.preshrinkMethod??""}>
   <option value="">尚未确认</option><option>专业针织预缩</option><option>常规梭织预缩</option><option>其它经技术确认</option>
  </select></label>
  <label>经向缩率 % <input type="number" min={0} max={100} step="any" name="warp" defaultValue={m.decision?.warpShrinkPercent??""}/></label>
  <label>纬向缩率 % <input type="number" min={0} max={100} step="any" name="weft" defaultValue={m.decision?.weftShrinkPercent??""}/></label>
  <label>上传面料原报告 <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={e=>{
   const file=e.currentTarget.files?.[0];e.currentTarget.value="";if(file)void upload(file);
  }}/></label>
  {error&&<p role="alert">{error}</p>}
  <ul>{files.map(file=><li key={file.attachmentId}>
   {m.files.some(saved=>saved.attachmentId===file.attachmentId)?<a href={urls.apiUrl(path+"/reports/"+file.attachmentId+"/download")}>{file.filename}</a>:file.filename}
   {" · 已就绪"} <Button type="button" onClick={()=>setFiles(list=>list.filter(item=>item.attachmentId!==file.attachmentId))}>移除报告引用</Button>
  </li>)}</ul>
  <Button type="submit">保存本物料技术依据</Button>
  {m.decision&&<p role="status">技术依据第 {m.decision.version} 版</p>}
 </fieldset></form>;
}
