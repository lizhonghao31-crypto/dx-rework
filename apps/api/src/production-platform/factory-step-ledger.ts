import type {Range} from './production-craft-scope.js';
import {craftStepIdentity,type AdoptedCraftStep} from '@dx-rework/contracts/digital-craft';
import {factoryBatchLedger,factoryBatchReleaseAvailable,scopes,type BatchFact,type BatchCheck,type BatchRow,type FactoryBatch,type FactoryScope} from './factory-batch-ledger.js';

export function priorCraftReleasedPieces(prior:{completion:ReadonlyArray<{lineId:string;complete:boolean}>},row:BatchRow){
 return prior.completion.find(item=>item.lineId===row.lineId)?.complete?factoryBatchReleaseAvailable(row):row.releasedAvailable??0;
}

type Step=Pick<AdoptedCraftStep,'stepId'|'craftKind'|'sequence'|'specialCraft'>;
/** Original immutable movements stay the quantity source. A second craft is
 * another operation on the same pieces, never another supply of cut pieces.
 */
export function factoryStepLedger(lines:FactoryScope[],facts:BatchFact[],checks:BatchCheck[],steps:readonly Step[],ranges?:ReadonlyMap<string,Range>){
 if(!steps.length||steps.length>64||new Set(steps.map(step=>step.stepId)).size!==steps.length
  ||new Set(steps.map(craftStepIdentity)).size!==steps.length||steps.some((step,index)=>step.sequence!==index+1))throw Error('独立工艺路线身份或先后顺序无效');
 const scoped=steps.some(step=>ranges?.has(craftStepIdentity(step)));
 const result=steps.map((step,index)=>{
  const range=ranges?.get(craftStepIdentity(step));
  const own=facts.filter(fact=>fact.payload.stepRef===step.stepId);
  const ownReturnIds=new Set(own.filter(fact=>fact.kind==='工艺回仓').map(fact=>fact.fact_id));
  // A genuine next-step handoff consumes the previous return's available
  // pieces exactly as the original batch ledger consumes a re-send.
  const next=steps[index+1],transfers=next?facts.filter(fact=>fact.kind==='工艺发出'&&(scoped?steps.slice(index+1).some(s=>s.stepId===fact.payload.stepRef):fact.payload.stepRef===next.stepId)&&typeof fact.payload.fromReturnId==='string'&&ownReturnIds.has(fact.payload.fromReturnId)):[];
  const ledger=factoryBatchLedger(lines,[...own,...transfers],checks.filter(check=>ownReturnIds.has(check.return_fact_id)),false);
  const batches=ledger.batches.map(batch=>({...batch,stepRef:step.stepId}));
  const completion=lines.map(line=>{
   const qualified=batches.reduce((sum,batch)=>{
    const row=batch.rows.find(row=>row.lineId===line.lineId);if(!row||!row.allowDispatch&&row.releasedAvailable===undefined)return sum;
    const handedOn=transfers.filter(fact=>fact.payload.fromReturnId===batch.factId).reduce((n,fact)=>n+(scopes(fact.payload.lines).find(scope=>scope.lineId===line.lineId)?.quantity??0),0);
    return sum+factoryBatchReleaseAvailable(row)+row.sent+handedOn;
   },0);
   const required=craftRequirement(range,line);
   if(range){
    const returns=ownReturnIds;
    const issued=own.filter(f=>f.kind==='工艺发出'&&!returns.has(String(f.payload.fromReturnId)))
      .reduce((n,f)=>n+(scopes(f.payload.lines).find(l=>l.lineId===line.lineId)?.quantity??0),0);
    ledger.totals.find(l=>l.lineId===line.lineId)!.craftRemaining=Math.max(0,required-issued);
   }
   return {lineId:line.lineId,qualified,complete:qualified===required,conflict:qualified>required};
  });
  const ownSendIds=new Set(own.filter(fact=>fact.kind==='工艺发出').map(fact=>fact.fact_id));
  return {step,batches,totals:ledger.totals,pendingSends:ledger.pendingSends.filter(send=>ownSendIds.has(send.factId)),completion,quantityConflict:ledger.quantityConflict||completion.some(line=>line.conflict)};
 });
 const terminal=result.at(-1)!;
 const route=scoped?scopedMovements(lines,facts,result,ranges!):undefined;
 const batches=route?.batches??terminal.batches;
 const totals=route?.totals??terminal.totals;
 return {steps:result,terminalStepRef:terminal.step.stepId,
  batches,totals,pendingSends:result.flatMap(step=>step.pendingSends.map(send=>({...send,stepRef:step.step.stepId}))),
  quantityConflict:result.some(step=>step.quantityConflict)||totals.some(l=>l.sent>l.quantity),
  complete:totals.length>0&&totals.every(line=>line.sent===line.quantity),
  canDispatch:batches.some(batch=>batch.rows.some(row=>factoryBatchReleaseAvailable(row)>0)),
  // Requested lines must additionally satisfy these per-PO predecessor facts
  // in the original write transaction; one ready PO does not unlock a sibling.
  sources:route?.sources,sendable:route?.sendable??result.map((step,index)=>({stepRef:step.step.stepId,lines:lines.map(line=>{
   const own=step.totals.find(total=>total.lineId===line.lineId)!;
   const prior=index?result[index-1]!:null,priorRows=prior?.batches.flatMap(batch=>batch.rows.filter(row=>row.lineId===line.lineId))??[];
   // Existing orders wait for their original whole-PO release. A new counted check
   // can additionally prove an explicit partial scope on its own exact lot.
   const available=prior?priorRows.reduce((sum,row)=>sum+priorCraftReleasedPieces(prior,row),0):0;
   return {lineId:line.lineId,remaining:!prior?own.craftRemaining:Math.min(own.craftRemaining,available)};
  })}))};
}

function craftRequirement(range:Range|undefined,line:FactoryScope){
 return range?Math.min(line.quantity,range.lines.find(row=>row.lineId===line.lineId)?.quantity??0):line.quantity;
}

// Direct delivery is possible only for the intersection of the quantities
// exempt from every operation. Returned pieces always keep their original QC.
export function directCraftLimits(lines:FactoryScope[],facts:BatchFact[],ranges:ReadonlyArray<Range|undefined>){
 if(!ranges.length||ranges.some(r=>!r))return [];
 const dispatched=facts.filter(f=>f.kind==='仓库实际发厂'&&!f.payload.returnFactId);
 return lines.flatMap(line=>{
  const limit=Math.max(...ranges.map(range=>craftRequirement(range,line)));
  const already=dispatched.reduce((n,f)=>n+(scopes(f.payload.lines).find(l=>l.lineId===line.lineId)?.quantity??0),0);
  const issued=facts.filter(f=>f.kind==='工艺发出'&&!f.payload.fromReturnId)
   .reduce((n,f)=>n+(scopes(f.payload.lines).find(l=>l.lineId===line.lineId)?.quantity??0),0);
  const remaining=line.quantity-Math.max(limit,issued)-already;
  return remaining>0?[{lineId:line.lineId,remaining}]:[];
 });
}


type StepState={step:Step;completion:{lineId:string;complete:boolean}[];
 batches:Array<FactoryBatch&{stepRef:string}>;
 totals:Array<{lineId:string;craftRemaining:number}>};
type Limit={lineId:string;remaining:number};
type Source={id:string|null;rows:Limit[]};

// A PO only visits its own operations. A source can skip a step for the
// quantity exempt from that step, never for pieces still requiring its QC.
// A return keeps its identity even if a later operation applies to other POs.
function scopedMovements(lines:FactoryScope[],facts:BatchFact[],steps:StepState[],ranges:ReadonlyMap<string,Range>){
 const quantities=steps.map(s=>lines.map(l=>craftRequirement(ranges.get(craftStepIdentity(s.step)),l)));
 const totals=factoryBatchLedger(lines,facts,[],false).totals;
 const amount=(f:BatchFact,l:FactoryScope)=>scopes(f.payload.lines).find(r=>r.lineId===l.lineId)?.quantity??0;
 const dispatch=steps.length;
 const sources:Array<{stepRef:string;options:Source[]}>=[];
 const batches:StepState['batches']=[];
 for(let target=0;target<=dispatch;target++){
  const options:Source[]=[];
  const spent=facts.filter(f=>target===dispatch?f.kind==='仓库实际发厂':f.kind==='工艺发出'&&f.payload.stepRef===steps[target]!.step.stepId);
  const ref=(f:BatchFact)=>target===dispatch?f.payload.returnFactId:f.payload.fromReturnId;
  const between=lines.map(()=>0);
  for(let origin=target-1;origin>=(target===dispatch?0:-1);origin--){
   const prior=steps[origin];
   const drawn=spent.filter(f=>prior?prior.batches.some(b=>b.factId===ref(f)):!ref(f));
   const limits=lines.map((l,i)=>{
    const required=quantities[target]?.[i]??l.quantity;
    const prev=quantities[origin]?.[i]??l.quantity;
    const bound=Math.min(required,prev)-between[i]!;
    between[i]=Math.max(between[i]!,prev);
    const unspent=bound-drawn.reduce((n,f)=>n+amount(f,l),0);
    return {lineId:l.lineId,remaining:Math.max(0,Math.min(unspent,steps[target]?.totals[i]?.craftRemaining??totals[i]!.remaining))};
   });
   if(!prior){
    if(limits.some(l=>l.remaining>0))options.push({id:null,rows:limits});
    continue;
   }
   for(const batch of prior.batches){
    const available=(row:BatchRow)=>limits.find(l=>l.lineId===row.lineId)?.remaining??0;
    if(target===dispatch){
     const rows=batch.rows.filter(r=>available(r)>0||r.sent>0).map(row=>({...row,
      releasedAvailable:Math.min(available(row),factoryBatchReleaseAvailable(row))}));
     if(rows.length)batches.push({...batch,rows});
    }else{
     const rows=batch.rows.map(row=>({lineId:row.lineId,remaining:Math.min(available(row),priorCraftReleasedPieces(prior,row))}));
     if(rows.some(row=>row.remaining>0))options.push({id:batch.factId,rows});
    }
   }
  }
  if(target!==dispatch)sources.push({stepRef:steps[target]!.step.stepId,options});
 }
 const sendable=sources.map(({stepRef,options},index)=>({stepRef,lines:lines.map((l,i)=>({lineId:l.lineId,
   remaining:Math.min(steps[index]!.totals[i]!.craftRemaining,options.reduce((n,o)=>n+(o.rows.find(r=>r.lineId===l.lineId)?.remaining??0),0))}))}));
 return {sources,sendable,batches,totals};
}
