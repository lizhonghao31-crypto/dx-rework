import {createContext} from 'react';
import {sessionCacheVersion} from './auth-session.js';
import {DigitalReadContextChanged} from './digital-production-api.js';

/** Only the mounted designer order shares its ordinary-feedback receipt with its revision reader. */
export function createBoardFeedbackSync(sourceId:string){
 const byRound=new Map<number,{session:number;receipt:Promise<void>}>();
 const listeners=new Set<(round:number)=>void>();
 return {
  current(round:number){const tracked=byRound.get(round);return tracked?.session===sessionCacheVersion()?tracked.receipt:undefined;},
  track(source:string,round:number,request:Promise<unknown>){
   if(source!==sourceId)return;
   const session=sessionCacheVersion();
   const receipt=request.then(()=>undefined);
   const tracked={session,receipt};byRound.set(round,tracked);
   void receipt.then(()=>{
    if(byRound.get(round)===tracked&&session===sessionCacheVersion())for(const notify of listeners)notify(round);
   },()=>{if(byRound.get(round)===tracked)byRound.delete(round);});
  },
  subscribe(notify:(round:number)=>void){listeners.add(notify);return ()=>{listeners.delete(notify);};}
 };
}
export type BoardFeedbackSync=ReturnType<typeof createBoardFeedbackSync>;
export const BoardFeedbackSyncContext=createContext<BoardFeedbackSync|null>(null);

export async function readAfterBoardFeedback<T>(sync:BoardFeedbackSync|null,round:number,current:()=>boolean,read:()=>Promise<T>):Promise<T>{
 const assertCurrent=()=>{if(!current())throw new DOMException('本单资料的读取范围已切换','AbortError');};
 for(let attempt=0;attempt<2;attempt++){
  const waited=sync?.current(round);
  if(waited)await waited;
  assertCurrent();
  if(waited!==sync?.current(round))continue;
  try{
   const result=await read();assertCurrent();
   if(waited===sync?.current(round))return result;
  }catch(error){
   if(!(error instanceof DigitalReadContextChanged)||!current()||waited===sync?.current(round)||attempt>0)throw error;
  }
 }
 throw new DigitalReadContextChanged();
}
