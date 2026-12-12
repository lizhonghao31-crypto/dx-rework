import {useCallback,useEffect,useRef,useState} from "react";
import type {DevelopmentSheet} from "@dx-rework/contracts/first-development-form";
import type {DevelopmentArrangement,MaterialVerification} from "@dx-rework/contracts/first-development-material";
import {createWebUrls} from "../url-contract.js";
import {createClientRequestId} from "./client-request-id.js";
import {navigateInternalPage} from "./internal-navigation.js";

export type FirstClerkTask={taskId:string;sourceId:string;orderId?:string|null;materialReadinessOrderId?:string;taskKind:string;routeVersion:number;paused:boolean;fixedCuttingEnabled?:boolean;boardArrangement?:boolean;dispatchOnly?:boolean;identity?:{designStyleNo:string;customerCode:string|null};
  state:"pending"|"ready"|"blocked"|"completed"|"cancelled";unmetConditions?:Array<{name:string;missing:string;responsibleRole:string;action?:string}>};
type FirstClerkState={sheet:DevelopmentSheet;materialVerification:MaterialVerification;arrangement:DevelopmentArrangement;
  fixedCutting:{version:number;assigneeId:string|null;assigneeName:string|null;valid:boolean;canConfigure:boolean}|null;
  canDispatch:boolean;tasks:FirstClerkTask[];people:Array<{id:string;displayName:string;roles:string[]}>};
type Operation={key:string;body:unknown;payload:string;path:string;method:string};
const urls=createWebUrls(import.meta.env.BASE_URL);
export class ExecutionResponseError extends Error{
  constructor(message:string,readonly unclear:boolean){super(message);}
}
export async function firstDevelopmentExecutionRequest<T>(path:string,method="GET",body?:unknown,key?:string,signal?:AbortSignal){
  const response=await fetch(urls.apiUrl(path),{method,credentials:"include",cache:"no-store",
    ...(signal?{signal}:{}),headers:{...(body!==undefined?{"content-type":"application/json"}:{}),...(key?{"idempotency-key":key}:{})},
    ...(body!==undefined?{body:JSON.stringify(body)}:{})});
  const value=await response.json().catch(()=>null);
  if(!response.ok||!value)throw new ExecutionResponseError(value?.error?.message??"办理结果暂未核对",!value||response.status>=500||response.status===408);
  return value as T;
}

/** Scoped transport for the original clerk forms. No other actor, route or
 * content is synthesized. Preserve the exact key when delivery is uncertain. */
export function useDevelopmentExecution({sourceId,onChanged}:{sourceId:string;onChanged?:()=>void}){
  const [state,setState]=useState<FirstClerkState|null>(null),[busy,setBusy]=useState(false),[reading,setReading]=useState(false);
  const [readError,setReadError]=useState<Error|null>(null),[writeError,setWriteError]=useState("");
  const [uncertainWrite,setUncertainWrite]=useState(false);
  const [checkReceipt,setCheckReceipt]=useState<{target:string;round:number}|null>(null);
  const [navigationFailed,setNavigationFailed]=useState(false);
  const [writeOutcome,setWriteOutcome]=useState<{path:string;phase:"writing"|"committed"|"complete"|"unknown"|"rejected"}|null>(null);
  const [committedWrite,setCommittedWrite]=useState<{path:string;key:string}|null>(null);
  const writing=useRef(false),unresolved=useRef(false),committedReadback=useRef(false),op=useRef<Operation|null>(null);
  const base="digital-production/sources/"+sourceId+"/execution";
  const load=useCallback(async(signal?:AbortSignal)=>{
    setReading(true);
    try{
      const fresh=await firstDevelopmentExecutionRequest<FirstClerkState>(base,"GET",undefined,undefined,signal);
      if(signal?.aborted)return;
      if(fresh.sheet.sourceId!==sourceId||fresh.sheet.roundNumber!==1)throw Error("当前不是本人已授权的原首轮");
      setState(fresh);setReadError(null);
      return fresh;
    }catch(reason){if(!signal?.aborted)setReadError(reason instanceof Error?reason:new Error("原核料资料暂未读取"));return undefined;}
    finally{if(!signal?.aborted)setReading(false);}
  },[base,sourceId]);
  useEffect(()=>{const abort=new AbortController();void load(abort.signal);return ()=>abort.abort();},[load]);

  const run=async(path:string,body:unknown,method="POST",retry=false):Promise<FirstClerkState|undefined>=>{
    if(writing.current)return;
    if((unresolved.current&&!retry)||committedReadback.current){setWriteError("请先重新核对原提交结果，避免重办");return;}
    const payload=JSON.stringify([path,body,method]);
    if(op.current?.payload!==payload)op.current={key:createClientRequestId(),payload,path,body,method};
    const operation=op.current;
    writing.current=true;setBusy(true);setWriteError("");setWriteOutcome({path,phase:"writing"});
    try{
      const receipt=await firstDevelopmentExecutionRequest<{taskId?:string;result?:string}>(`${base}/${path}`,method,body,operation.key);
      if(path==="check"&&(receipt.result!=="通过"||receipt.taskId!==(body as {taskId:string}).taskId))
        throw new ExecutionResponseError("收到的核料回执不属于原任务",true);
      setCommittedWrite({path,key:operation.key});setWriteOutcome({path,phase:"committed"});unresolved.current=false;
      if(path==="check"){
        const target=`${urls.pageUrl("ui/digital-production")}?arrangement=${sourceId}&round=1`;
        try{sessionStorage.setItem(`development-check:${sourceId}:1`,"completed");}catch{/* A valid receipt still drives the original handoff. */}
        setCheckReceipt({target,round:1});
      }
      const updated=await load();
      committedReadback.current=!updated;setUncertainWrite(!updated);
      if(updated){op.current=null;setWriteOutcome({path,phase:"complete"});onChanged?.();}
      return updated;
    }catch(reason){
      const unknown=!(reason instanceof ExecutionResponseError)||reason.unclear;
      unresolved.current=unknown;setUncertainWrite(unknown);if(!unknown)op.current=null;
      setWriteOutcome({path,phase:unknown?"unknown":"rejected"});
      const message=reason instanceof Error?reason.message:"原业务未成功响应";
      setWriteError(unknown?`${message}。请重试原操作，系统将沿用同一个操作标识。`:message);
    }finally{writing.current=false;setBusy(false);}
  };
  const recheck=async()=>{
    if(writing.current)return;
    if(unresolved.current&&op.current){const saved=op.current;return run(saved.path,saved.body,saved.method,true);}
    const result=await load();
    if(result&&committedReadback.current){committedReadback.current=false;setUncertainWrite(false);setWriteError("");}
    return result;
  };
  useEffect(()=>{if(checkReceipt&&!busy)void navigateInternalPage(checkReceipt.target).then(done=>{if(!done)setNavigationFailed(true);}).catch(()=>setNavigationFailed(true));},[busy,checkReceipt]);
  return {state,busy,writing,reading,run,readError,checkReceipt,navigationFailed,uncertainWrite,writeOutcome,committedWrite,recheck,
    people:state?.people??[],peopleFor:state?`${sourceId}:${state.arrangement.version}`:"",peopleReading:reading,peopleError:null,
    retryPeople:recheck,error:writeError||readError?.message||"",urls,canReturnMaterial:false};
}
