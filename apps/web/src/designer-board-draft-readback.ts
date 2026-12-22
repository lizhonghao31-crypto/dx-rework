import {createContext} from 'react';
import {sessionCacheVersion} from './auth-session.js';
import {DigitalReadContextChanged,digitalRequest} from './digital-production-api.js';

type Reader=(revision:number,settled:Promise<unknown>)=>void;

function waitForWrites(writes:Set<Promise<unknown>>,signal:AbortSignal){
 return new Promise<void>(resolve=>{
  const done=()=>{signal.removeEventListener('abort',done);resolve();};
  if(signal.aborted){done();return;}
  signal.addEventListener('abort',done,{once:true});
  void Promise.allSettled(writes).then(done);
 });
}

// Only reads invalidated by this mounted order's own draft or sample
// handover can restart. Never replay a write or retry an authorization error.
export function createDesignerBoardDraftReadback(sourceId:string,round:number){
 const readers=new Set<Reader>();
 function submit<T>(source:string,basedOnRound:number,method:'POST'|'PUT',path:string,body:unknown,key:string){
  if(source!==sourceId||basedOnRound!==round)return digitalRequest<T>(path,method,body,key);
  const session=sessionCacheVersion();
  let finish!:()=>void;
  const settled=new Promise<void>(resolve=>{finish=resolve;});
  const result=digitalRequest<T>(path,method,body,key,{onWriteInvalidated:revision=>{
   if(session===sessionCacheVersion())for(const reader of readers)reader(revision,settled);
  }});
  return result.finally(finish);
 }
 return {
  write<T>(source:string,basedOnRound:number,body:unknown,key:string){
   return submit<T>(source,basedOnRound,'PUT',`sources/${source}/development/round-draft`,body,key);
  },
  confirmSample<T>(source:string,body:{round:number},key:string){
   return submit<T>(source,body.round,'POST',`sources/${source}/production-readiness/sample-handover`,body,key);
  },
  async read<T>(load:()=>Promise<T>,signal:AbortSignal){
   const session=sessionCacheVersion(),causes=new Map<number,Promise<unknown>>();
   const observe:Reader=(revision,settled)=>causes.set(revision,settled);
   const assertCurrent=()=>{
    signal.throwIfAborted();
    if(session!==sessionCacheVersion())throw new DOMException('本单资料的读取范围已切换','AbortError');
   };
   readers.add(observe);
   try{
    for(;;){
     assertCurrent();causes.clear();
     try{const result=await load();assertCurrent();return result;}
     catch(reason){
      assertCurrent();
      if(!(reason instanceof DigitalReadContextChanged)||!reason.revisions)throw reason;
      const {start,end}=reason.revisions,writes=new Set<Promise<unknown>>();
      if(end<=start||end-start>causes.size)throw reason;
      for(let change=start+1;change<=end;change++){
       const settled=causes.get(change);
       if(!settled)throw reason; // Another write or session change isn't this page's operation.
       writes.add(settled);
      }
      await waitForWrites(writes,signal);
     }
    }
   }finally{readers.delete(observe);}
  },
 };
}

export const DesignerBoardDraftReadbackContext=createContext<ReturnType<typeof createDesignerBoardDraftReadback>|null>(null);
