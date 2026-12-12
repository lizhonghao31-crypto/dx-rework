import {AsyncLocalStorage} from 'node:async_hooks';
import type {Pool,PoolClient} from 'pg';

// Release 1faf2a03: scoped read only. No clock HTTP endpoint or scenario storage.
/** Business time is scoped by a trusted order/source identity, never a request date. */
export type BusinessTimeScope = Readonly<{ kind: "order" | "source"; id: string }>;
export type BusinessTime = Readonly<{ now: string; scenarioId: string | null; revision: number }>;
export interface BusinessClock {
  read(scope: BusinessTimeScope): Promise<BusinessTime>;
}

type AcceptanceBusinessContext=Readonly<{
 time:BusinessTime;
 assertScope:(scope:BusinessTimeScope)=>Promise<void>;
}>;
const contexts=new AsyncLocalStorage<AcceptanceBusinessContext>();
type ClockReader=Readonly<{
 read:(scope:BusinessTimeScope,transaction?:PoolClient)=>Promise<BusinessTime|null>;
}>;
const readers=new WeakMap<object,ClockReader>();
/** Called once by the boot-verified runtime, not by a public configuration endpoint. */
export function installAcceptanceClockReader(database:Pool,reader:ClockReader){readers.set(database,reader);}
export function withAcceptanceBusinessTime<T>(context:AcceptanceBusinessContext,action:()=>T):T{
 return contexts.run(context,action);
}
export function observedBusinessTime(fallback:()=>Date=()=>new Date()):BusinessTime{
 const context=contexts.getStore();return context?{...context.time}:{now:fallback().toISOString(),scenarioId:null,revision:0};
}
export class ContextBusinessClock implements BusinessClock{
 /** Pass only the caller's existing transaction from this same guarded pool. */
 constructor(private readonly database?:Pool,private readonly transaction?:PoolClient){}
 async read(scope:BusinessTimeScope,fallback?:()=>Date):Promise<BusinessTime>{
  return (await this.readObservation(scope,fallback?{now:fallback,mode:'fixed'}:undefined)).time;
 }
 /** Only the selected ordinary fallback can prove a live observation. A
  * trusted reader or guarded context may freeze time with a null scenario ID. */
 async readObservation(scope:BusinessTimeScope,fallback?:Readonly<{now:()=>Date;mode:'live'|'fixed'}>):Promise<{time:BusinessTime;mode:'live'|'fixed'}>{
  const context=contexts.getStore();
  if(context){await context.assertScope(scope);return {time:observedBusinessTime(),mode:'fixed'};}
  const trusted=this.database?await readers.get(this.database)?.read(scope,this.transaction):null;
  if(trusted)return {time:trusted,mode:'fixed'};
  return {time:observedBusinessTime(fallback?.now),mode:fallback?.mode??'live'};
 }
}
