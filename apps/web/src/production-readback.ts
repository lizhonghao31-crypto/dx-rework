import {createContext,useLayoutEffect,useRef,useState,type RefObject} from 'react';
import type {DevelopmentSheet} from '@dx-rework/contracts/digital-development';
import {digitalRequest} from './digital-production-api.js';

export type ProductionReceipt={sourceId:string;version:number;taskId?:string};
type Apply=(value:DevelopmentSheet)=>boolean;
export const ProductionReadback=createContext<RefObject<Apply|null>|null>(null);

// An acknowledged write and a detail GET have different recovery semantics.
// A failed GET only retries reading, never the material or trial command.
export function useProductionReadback(sourceId:string,round:number,changed:()=>void){
 const install=useRef<Apply|null>(null),active=useRef<AbortController|null>(null);
 const [receipt,setReceipt]=useState<ProductionReceipt|null>(null);
 const [state,setState]=useState<'idle'|'reading'|'unavailable'|'dirty'|'ready'>('idle');
 const [revision,setRevision]=useState(0);
 const place=useRef('');
 const location=sourceId+':'+round;
 useLayoutEffect(()=>{
  place.current=location;
  setState('idle');setReceipt(null);
  return ()=>{place.current='';active.current?.abort();};
 },[location]);
 async function read(proof:ProductionReceipt){
  if(place.current!==location)return;
  active.current?.abort();
  const controller=new AbortController(),signal=controller.signal;
  active.current=controller;
  setState('reading');setReceipt(proof);
  try{
   const sheet=await digitalRequest<DevelopmentSheet>('sources/'+sourceId+'/development','GET',undefined,undefined,{signal});
   if(signal.aborted)return;
   if(proof.sourceId!==sourceId||sheet.sourceId!==sourceId||sheet.version<proof.version||
    (sheet.roundNumber??1)!==round||(sheet.latestRoundNumber??1)!==round||!sheet.productionChange||
    proof.taskId&&!sheet.productionChange.trials?.some(t=>t.taskId===proof.taskId)||!install.current){
    setState('unavailable');return;
   }
   if(!install.current(sheet)){setState('dirty');return;}
   setState('ready');setRevision(n=>n+1);changed();
  }catch{if(!signal.aborted)setState('unavailable');}
 }
 return {install,state,revision,read,retry:()=>{if(receipt)void read(receipt);}};
}
