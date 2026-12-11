import {useEffect,useRef,useState} from "react";
import {Button} from "@dx-rework/ui";
import {firstDevelopmentExecutionRequest} from "./first-development-execution-client.js";
import {createClientRequestId} from "./client-request-id.js";

type View={sourceId:string;rowId:string;version:number;canAssign:boolean;assigneeId:string|null;people:{id:string;name:string}[]};
export function NativeWashQuoteAssignment({sourceId}:{sourceId:string}){
 const endpoint="digital-production/source/"+sourceId+"/quotation/washing-assignment";
 const [view,setView]=useState<View|null>(null),[selected,setSelected]=useState(""),[busy,setBusy]=useState(false);
 const [message,setMessage]=useState(""),[error,setError]=useState("");
 const operation=useRef<{id:string;version:number;key:string}|null>(null),working=useRef(false);
 useEffect(()=>{
  const abort=new AbortController();
  void firstDevelopmentExecutionRequest<View>(endpoint,"GET",undefined,undefined,abort.signal)
   .then(v=>{if(!abort.signal.aborted){setView(v);setSelected(v.assigneeId??"");}})
   .catch(reason=>{if(!abort.signal.aborted)setError(reason instanceof Error?reason.message:"无法读取原外洗报价分派");});
  return ()=>abort.abort();
 },[endpoint]);
 return <section aria-label="外洗报价分派"><h3>外洗报价分派</h3>
  {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
  {view&&<form onSubmit={async event=>{
   event.preventDefault();if(!selected||!view.canAssign||working.current)return;
   const prev=operation.current;
   const key=prev?.id===selected&&prev.version===view.version?prev.key:createClientRequestId();
   operation.current={id:selected,version:view.version,key};
   working.current=true;setBusy(true);setMessage("");setError("");
   try{
    const result=await firstDevelopmentExecutionRequest<{rowId:string;assigneeId:string}>(endpoint,"PUT",{expectedVersion:view.version,assigneeId:selected},key);
    if(result.rowId!==view.rowId||result.assigneeId!==selected)throw Error("原报价行分派尚待核对");
    const fresh=await firstDevelopmentExecutionRequest<View>(endpoint);
    if(fresh.rowId!==view.rowId||fresh.assigneeId!==selected)throw Error("原报价行分派尚待核对");
    setView(fresh);setMessage("原外洗报价已分派");
   }catch(reason){setError(reason instanceof Error?reason.message:"原报价行分派尚待核对");}
   finally{working.current=false;setBusy(false);}
  }}>
   <label>绣花洗水跟单 <select value={selected} disabled={busy||!view.canAssign} onChange={event=>setSelected(event.currentTarget.value)}>
    <option value="">待分派</option>{view.people.map(person=><option value={person.id} key={person.id}>{person.name}</option>)}
   </select></label>{" "}
   <Button type="submit" disabled={!selected||busy||!view.canAssign}>保存外洗报价分派</Button>
  </form>}
 </section>;
}
