import {useCallback,useEffect,useRef,useState} from "react";
import type {DevelopmentDocument} from "@dx-rework/contracts/first-development-form";
import type {TechnicalArtifact} from "@dx-rework/contracts/first-development-paper";
import {sha256Hex} from "./attachment-upload.js";
import {createClientRequestId} from "./client-request-id.js";
import {firstDevelopmentExecutionRequest} from "./first-development-execution-client.js";
type PaperState={
 sheet:{sourceId:string;roundNumber:number;version:number;document:DevelopmentDocument;designStyleNo:string};
 task:{taskId:string;state:string;taskKind:string;canExecute:boolean};
 technical:{enrolled:boolean;scopeRef:string;artifacts:TechnicalArtifact[]};
};
type Write={path:string;body:unknown;key:string};
type Grant={attachmentId:string;uploadMethod:"POST";uploadUrl:string;uploadFields:Record<string,string>};

export async function uploadFirstPaperPlot(base:string,input:File,taskScope?:{taskId:string;purpose:string},scopedFinalize=false){
 if(!/\.plt$/i.test(input.name)||!input.size)throw Error("请选择非空的 .plt 纸样原件");
 const file=new File([input],input.name,{type:"application/octet-stream",lastModified:input.lastModified});
 const grant=await firstDevelopmentExecutionRequest<Grant>(base+"/upload-intents","POST",
   {filename:file.name,mimeType:file.type,sizeBytes:file.size,sha256:await sha256Hex(file),...taskScope});
 if(grant.uploadMethod!=="POST")throw Error("暂未收到有效上传授权");
 const form=new FormData();
 for(const [key,value] of Object.entries(grant.uploadFields))form.append(key,value);
 form.append("file",file);
 if(!(await fetch(grant.uploadUrl,{method:"POST",body:form,credentials:"omit"})).ok)throw Error("PLT 上传未完成");
 await firstDevelopmentExecutionRequest(base+"/attachments/"+grant.attachmentId+"/finalize"+(scopedFinalize&&taskScope?"?"+new URLSearchParams({taskId:taskScope.taskId}):""),"POST");
 return {id:grant.attachmentId,name:file.name};
}

export function useFirstDevelopmentPaper(source:string,taskId:string,round=1){
 const base=`digital-production/sources/${source}/execution`;
 const [state,setState]=useState<PaperState|null>(null),[files,setFiles]=useState<Array<{id:string;name:string}>>([]),[busy,setBusy]=useState(false);
 const [error,setError]=useState(""),[uncertainWrite,setUncertain]=useState(false);
 const [writeOutcome,setWriteOutcome]=useState<{path:string;phase:"complete"|"unknown"}|null>(null);
 const active=useRef(false),operation=useRef<Write|null>(null),ambiguous=useRef(false);
 const load=useCallback(async(signal?:AbortSignal)=>{
   const value=await firstDevelopmentExecutionRequest<PaperState>(base+"/technical"+(round>1?"?"+new URLSearchParams({taskId}):""),"GET",undefined,undefined,signal);
   if(value.sheet.sourceId!==source||value.sheet.roundNumber!==round||value.task.taskId!==taskId)throw Error("返回的制作依据不属于本人原任务");
   if(!signal?.aborted)setState(value);
   return value;
 },[base,source,taskId,round]);
 useEffect(()=>{const signal=new AbortController();void load(signal.signal).catch(e=>{if(!signal.signal.aborted)setError(e.message);});return()=>signal.abort();},[load]);
 const deliver=async(op:Write)=>{
   if(active.current)return;
   active.current=true;setBusy(true);setError("");
   let acknowledged=false;
   try{
     await firstDevelopmentExecutionRequest(`${base}/${op.path}`,"POST",op.body,op.key);
     acknowledged=true;
     const fresh=await load();
     if(op.path==="technical/artifacts")setFiles([]);
     ambiguous.current=false;operation.current=null;setUncertain(false);setWriteOutcome({path:op.path,phase:"complete"});
     return fresh;
   }catch(reason){
     const unclear=acknowledged||!(reason instanceof Error)||!("unclear" in reason)||Boolean(reason.unclear);
     ambiguous.current=unclear;setUncertain(unclear);if(!unclear)operation.current=null;
     setWriteOutcome({path:op.path,phase:"unknown"});
     setError(reason instanceof Error?reason.message:"原操作回执暂不可核对");
   }finally{active.current=false;setBusy(false);}
 };
 const run=(path:string,body:unknown)=>{
   if(active.current||ambiguous.current)return Promise.resolve(undefined);
   const op={path,body,key:createClientRequestId()};
   operation.current=op;return deliver(op);
 };
 const recheck=()=>operation.current?deliver(operation.current):load();
 const upload=async(files:File[],purpose:string,ownerTask:string)=>{
   if(active.current||ambiguous.current||purpose!=="纸样成果"||ownerTask!==taskId)return;
   active.current=true;setBusy(true);setError("");
   try{
     for(const input of files){
       const ready=await uploadFirstPaperPlot(base,input,{taskId,purpose},round>1);
       setFiles(previous=>[...previous,ready]);
     }
   }catch(reason){setError(reason instanceof Error?reason.message:"纸样附件校验失败");}
   finally{active.current=false;setBusy(false);}
 };
 return {state,busy,error,craftFiles:files.map(file=>file.id),uncertainWrite,writeOutcome,upload,run,recheck,
   previews:{viewFor:(purposes:string[])=>purposes.includes("纸样成果")&&files.length>0?
     <ul aria-label="已核对的本轮PLT原件">{files.map(file=><li key={file.id}>{file.name} · 原件已就绪</li>)}</ul>:null}};
}
