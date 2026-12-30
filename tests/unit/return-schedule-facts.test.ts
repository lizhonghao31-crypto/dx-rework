import {describe,expect,it} from 'vitest';
import {outstandingReturns} from '../../apps/api/src/production-platform/return-schedule-facts.js';
import {evaluateFixedScheduleScope,type ScheduleScopeInput,type ScheduleFact} from '../../apps/api/src/production-platform/fixed-schedule-progress.js';
import {fixedScheduleBasisSnapshot,nextFixedScheduleClassification} from '../../apps/api/src/production-platform/fixed-schedule-basis.js';

const original={productionId:'child',factoryDecisionId:null,lineId:'black',expected:20,remaining:0};
const split={...original,factoryDecisionId:'second',remaining:20};
const blue={...original,lineId:'blue',expected:60,remaining:50};
const day=(n:number)=>new Date(Date.parse('2026-12-31T16:00:00Z')+(n-1)*86400000).toISOString();
const shipment=(id:string|null,n:number)=>({productionId:'child',factoryDecisionId:id,shippedOn:'2026-12-30',evidence:'event:'+id,
 arrivalRange:{fromInclusive:day(n),toExclusive:day(n+1)}});
const ranges=[shipment(null,4),shipment('second',2)];
const key='return_logistics:black',unknown={precision:'unknown' as const};
const fact:ScheduleFact={ready:unknown,clockStart:unknown,completed:unknown,businessCompleted:false,waitingForPredecessors:true,evidenceRefs:[]};
function schedule(arrival:ScheduleFact['returnArrival']):ScheduleScopeInput{
 const work=(id:string,dependsOn:string[],minutes:number,start:string,end:string)=>({id,canonicalWorkRef:id,dependsOn,minutes,start,end,calendar:'continuous' as const,responsibilitySlaRef:null});
 const goal='2027-01-03T03:08:56.000Z';
 return {scopeRef:'po:black',lineId:'black',targetRevision:'v4',plannedReadiness:true,customerGoal:day(12),terminalIds:['pack'],
  work:[work('qc',[],0,day(-1),day(-1)),work(key,['qc'],5760,'2026-12-30T03:08:56.000Z',goal),
   work('inspect',[key],60,goal,'2027-01-03T04:08:56.000Z'),work('pack',['inspect'],60,'2027-01-03T04:08:56.000Z','2027-01-03T05:08:56.000Z')],
  facts:{qc:{...fact,businessCompleted:true,completed:{precision:'instant',at:'2026-12-30T03:01:10.495Z'}},
   [key]:{...fact,...(arrival!==undefined?{returnArrival:arrival}:{})},inspect:fact,pack:fact}};
}
describe('frozen return windows per outstanding PO and factory',()=>{
 it('excludes collected, zero and sibling scopes even if that factory still owes another PO',()=>{
  const rows=[original,blue,split,{...split,lineId:'blue',expected:0,remaining:0}];
  const read=(line:string)=>outstandingReturns(line,rows,[{...shipment(null,9),productionId:'other'},...ranges]);
  expect(read('black')?.arrival?.ranges).toEqual([ranges[1]!.arrivalRange]);
  expect(read('blue')?.arrival?.ranges).toEqual([ranges[0]!.arrivalRange]);
  expect(outstandingReturns('black',[original],ranges)).toBeUndefined();
 });
 it('waits for the last outstanding factory, then discards only the share actually collected',()=>{
  const predict=(remaining:number)=>evaluateFixedScheduleScope(schedule(outstandingReturns('black',[{...original,remaining},split],ranges)?.arrival),day(1));
  expect(predict(1).nodes[1]!.availabilityBound?.earliest).toBe(day(4));
  expect(predict(0).nodes[1]!.availabilityBound?.earliest).toBe(day(2));
  expect(predict(1).nodes[1]!.goalDelta.targetAt).toBe(predict(0).nodes[1]!.goalDelta.targetAt);
 });
 it('retains the unshipped plan and never substitutes a new plan for a missing shipped calendar or ambiguous allocation',()=>{
  const mixed=outstandingReturns('black',[{...original,remaining:20},split],[shipment('second',2)])!;
  expect(mixed.awaitingDispatch).toBe(true);
  const read=(arrival:ScheduleFact['returnArrival'])=>evaluateFixedScheduleScope(schedule(arrival),day(1)).nodes[1]!;
  expect(read(mixed.arrival).availabilityBound).toEqual(read(undefined).availabilityBound);
  for(const result of [outstandingReturns('black',[split],[{...shipment('second',2),arrivalRange:null}]),outstandingReturns('black',[{...split,remaining:null}],ranges)]){
   expect(read(result!.arrival).availabilityBound).toBeNull();
  }
 });
 it('rolls only the live lower bound at midnight and carries inspection and packing exactly once',()=>{
  const source=schedule(outstandingReturns('black',[split],ranges)!.arrival);
  // An early arrival cannot advance downstream stages before their own
  // approved start. A later dispatch can still move both stages back.
  expect(evaluateFixedScheduleScope(source,day(1)).completionEstimate?.earliest).toBe('2027-01-03T05:08:56.000Z');
  const delayed=schedule(outstandingReturns('black',[{...original,remaining:1},split],ranges)!.arrival);
  expect(evaluateFixedScheduleScope(delayed,day(1)).completionEstimate?.earliest).toBe(new Date('2027-01-04T02:00:00+08:00').toISOString());
  const snapshot=fixedScheduleBasisSnapshot({version:'fixed-schedule-basis-v1',scopeRevision:'v4',factRevision:'original',scopes:[source],termination:null,pending:false});
  const read=(at:string)=>evaluateFixedScheduleScope(snapshot.scopes[0]!,at);
  const last='2027-01-02T15:59:59.999Z';
  expect(read(last).nodes[1]!).toMatchObject({estimateKind:'conditional',availabilityBound:{earliest:last,latest:last}});
  expect(nextFixedScheduleClassification(snapshot,last)).toBe(day(3));
  for(const time of [day(3),'2027-01-03T01:00:00.000Z','2027-01-03T08:00:00.000Z']){
   const seen=read(time);
   expect(seen.nodes[1]!).toMatchObject({businessCompleted:false,estimateKind:'lower_bound',availabilityBound:{earliest:time},goalDelta:{targetAt:'2027-01-03T03:08:56.000Z'}});
   expect(seen.completionEstimate).toMatchObject({kind:'lower_bound',earliest:new Date(Math.max(Date.parse(time),Date.parse(source.work[2]!.start!))+7200000).toISOString(),latest:null});
  }
  expect(snapshot.scopes[0]!.facts[key]!.returnArrival?.ranges[0]).toEqual(ranges[1]!.arrivalRange);
 });
});
