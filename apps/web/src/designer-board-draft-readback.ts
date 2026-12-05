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

/** The three readers keep their own AbortSignal and result checks. Recover only
 * the exact invalidations produced by this mounted order's original draft PUT. */
export function createDesignerBoardDraftReadback(sourceId:string,round:number){
 const readers=new Set<Reader>();
 return {
  write<T>(source:string,basedOnRound:number,body:unknown,key:string){
   const path=`sources/${source}/development/round-draft`;
   if(source!==sourceId||basedOnRound!==round)return digitalRequest<T>(path,'PUT',body,key);
   const session=sessionCacheVersion();
   let finish!:()=>void;
   const settled=new Promise<void>(resolve=>{finish=resolve;});
   const result=digitalRequest<T>(path,'PUT',body,key,{onWriteInvalidated:revision=>{
    if(session===sessionCacheVersion())for(const reader of readers)reader(revision,settled);
   }});
   return result.finally(finish);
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
       if(!settled)throw reason; // Another write or session change isn't this page's draft.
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
