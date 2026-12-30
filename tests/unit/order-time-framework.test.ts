import {describe,it,expect} from 'vitest';
import {FrozenOrderTimePlanSchema,reviseOrderTimePlan,type OrderTimeRule} from '../../packages/contracts/src/order-time-plan.js';
import {TimeFrameworkInputSchema,readTimeFrameworkPlan,type TimeFrameworkInput,type FrameworkResponsibilityWindow} from '../../packages/contracts/src/order-time-framework.js';
import {evaluateTimeFrameworkCandidate,freezeTimeFrameworkCandidate,initialFrameworkMilestoneStandard,evaluateFrameworkResponsibility} from '../../apps/api/src/production-platform/order-time-framework.js';
import {fixedTimelineForward} from '../../apps/api/src/production-platform/fixed-timeline-targets.js';
import {overlayFrameworkCompletion,retainedFrameworkWork} from '../../apps/api/src/production-platform/order-time-framework-route.js';
import {formalRemainingSchedule,type FormalRemainingInputs} from '../../apps/api/src/production-platform/order-time-formal-arrangement.js';
import type {OrderTimeInput,StoredOrderTimePlan} from '../../apps/api/src/production-platform/order-time-plan-repository.js';
import {evaluateOrderTimeScenario} from '../../apps/api/src/production-platform/order-time-schedule.js';
import {materialInvestmentWarningAt} from '../../apps/api/src/production-platform/material-investment-reminder.js';
import {arrangedOrderTimeTarget} from '../../apps/api/src/production-platform/framework-node-targets.js';

const at=(day:number,hour=8)=>`2026-11-${String(day).padStart(2,'0')}T${String(hour).padStart(2,'0')}:00:00+08:00`;
const iso=(day:number,hour=8)=>new Date(at(day,hour)).toISOString();
const anchor=(day:number,hour=8)=>({precision:'instant' as const,value:at(day,hour),source:'TEST native evidence'});
const rule=(days:number):OrderTimeRule=>({kind:'work',minutes:days*1440,calendar:'continuous',reminder:{enabled:true,percent:70}});
const context=(day=2)=>({purpose:'order_proposal' as const,observedAt:at(day)});
function fixture():TimeFrameworkInput{
 const standard=initialFrameworkMilestoneStandard('B','TEST original milestone standard',1);
 // This fixture intentionally customizes company offsets. Dates are independent
 // business expectations, not dates obtained by calling the production code.
 for(const key of Object.keys(standard.offsets) as Array<keyof typeof standard.offsets>)if(key!=='color_confirmation')standard.offsets[key]=0;
 standard.offsets.processing_dispatch=5;
 const work=[{id:'fabric',parameterKey:'fabric',stage:2,dependsOn:[]},{id:'pattern',parameterKey:'pattern',stage:2,dependsOn:[]},
  {id:'dispatch',parameterKey:'dispatch',stage:2,dependsOn:['fabric','pattern']},{id:'pack',parameterKey:'pack',stage:2,dependsOn:['dispatch']}];
 return TimeFrameworkInputSchema.parse({scopeRef:'TEST PO1/round1',route:'B',acceptedAt:anchor(2),customerDelivery:{date:'2026-11-10',source:'TEST customer approval',revision:1},
  plan:{version:'order-time-plan-v1',revision:1,company:{version:'order-time-standard-v1',reference:'TEST original company',revision:1,
   nodes:{fabric:rule(3),pattern:rule(2),dispatch:rule(1),pack:rule(2)},stageBufferMinutes:0},overrides:{}},
  milestoneStandard:standard,work,bindings:Object.entries(standard.offsets).filter(([,offset])=>offset!==null).map(([key])=>({key,workIds:[key==='processing_dispatch'?'dispatch':'pack']})),notBefore:{}});
}
const version={reference:'TEST plan1',revision:1,previousReference:null,eventRef:'TEST native approval'};

it('uses adopted working time for the 70 percent reminder without treating a zero-credit window as a deadline',()=>{
 const start='2027-03-19T16:00:00.000Z',due='2027-03-29T16:00:00.000Z';
 expect(materialInvestmentWarningAt(start,due,'continuous',70)).toBe('2027-03-26T16:00:00.000Z');
 expect(materialInvestmentWarningAt(start,due,'beijing_sunday_excluded',70)).toBe('2027-03-26T06:24:00.000Z');
 expect(materialInvestmentWarningAt('2027-03-20T17:00:00.000Z','2027-03-21T15:00:00.000Z','beijing_sunday_excluded',70)).toBeNull();
 expect(materialInvestmentWarningAt(due,start,'continuous',70)).toBeNull();
 expect(materialInvestmentWarningAt('2027-03-19T16:00:00.000Z','2027-03-19T16:00:00.003Z','continuous',50)).toBe('2027-03-19T16:00:00.002Z');
});


it('derives only the material investment target from actual procurement branches and retains the adopted version',()=>{
 const input=fixture(),purchase=(days:number)=>({...rule(days),kind:'forecast' as const});
 input.customerDelivery.date='2027-04-30';
 input.milestoneStandard.offsets.material_investment=32;
 input.milestoneStandard.offsets.fabric_receipt=22;
 input.milestoneStandard.offsets.accessories_ready=22;
 input.plan.company.nodes.fabric_receipt_b=purchase(10);
 input.plan.company.nodes.material_investment={kind:'event',minutes:0,calendar:'continuous',reminder:{enabled:true,percent:70},accessoriesLeadTime:{minutes:5*1440,calendar:'continuous'}};
 input.materialInvestmentScope={reference:'TEST source material handover',fabric:true,accessories:true};
 const oldInput={...input,materialInvestmentScope:undefined};
 const old=evaluateTimeFrameworkCandidate(oldInput,context());
 const adopted=evaluateTimeFrameworkCandidate(input,context());
 const original=freezeTimeFrameworkCandidate(adopted,version);
 const investment=(milestones:typeof adopted.milestones)=>milestones.find(row=>row.key==='material_investment')!;
 expect(investment(old.milestones).date).toBe('2027-03-29');
 expect(investment(adopted.milestones)).toMatchObject({date:'2027-03-29',target:{at:'2027-03-29T16:00:00.000Z',exclusive:true},
  materialInvestmentTargetBasis:{branches:[{kind:'fabric',arrivalDate:'2027-04-08',leadTime:{minutes:14400}},{kind:'accessories',arrivalDate:'2027-04-08',leadTime:{minutes:7200}}]}});
 const revised={...input,plan:reviseOrderTimePlan(input.plan,{fabric_receipt_b:purchase(14)})};
 const next=evaluateTimeFrameworkCandidate(revised,context());
 expect(investment(next.milestones).date).toBe('2027-03-25');
 expect(next.milestones.filter(row=>row.key!=='material_investment')).toEqual(adopted.milestones.filter(row=>row.key!=='material_investment'));
 expect(investment(evaluateTimeFrameworkCandidate(revised,{...context(),adoptedMilestones:original.milestones}).milestones)).toEqual(investment(original.milestones));
 const hourly={...input,plan:reviseOrderTimePlan(input.plan,{fabric_receipt_b:purchase(10.5)})};
 expect(investment(evaluateTimeFrameworkCandidate(hourly,context()).milestones).target).toMatchObject({at:'2027-03-29T04:00:00.000Z',exclusive:true});
 input.plan.company.nodes.material_investment={kind:'event',minutes:0,calendar:'continuous',reminder:{enabled:false,percent:70}};
 expect(investment(evaluateTimeFrameworkCandidate(input,context()).milestones)).toMatchObject({date:null,status:'unknown',target:{at:null,reasons:['待核本单采用的辅料采购周期及备齐目标']}});
 expect(investment(evaluateTimeFrameworkCandidate({...input,materialInvestmentScope:{...input.materialInvestmentScope,accessories:false}},context()).milestones).date).toBe('2027-03-29');
 expect(investment(original.milestones).date).toBe('2027-03-29');
});


it('reports conflicting route A targets in the preview without moving the adopted milestones',()=>{
 const base=fixture(),standard=initialFrameworkMilestoneStandard('A','TEST route A inputs',1);
 const input={...base,route:'A' as const,milestoneStandard:standard,
  bindings:[...base.bindings,{key:'color_confirmation' as const,workIds:['pack']}],
  materialInvestmentScope:{reference:'TEST real material range',fabric:true,accessories:true}};
 input.plan.company.nodes.fabric_receipt_a={...rule(60),kind:'forecast'};
 input.plan.company.nodes.material_investment={kind:'event',minutes:0,calendar:'continuous',reminder:{enabled:true,percent:70},
  accessoriesLeadTime:{minutes:5*1440,calendar:'continuous'}};
 const original=evaluateTimeFrameworkCandidate({...input,materialInvestmentScope:undefined},context());
 const candidate=evaluateTimeFrameworkCandidate(input,context());
 expect(candidate.inputWarnings).toEqual([expect.stringContaining('晚于面料到仓目标'),expect.stringContaining('晚于投面辅料目标截止')]);
 expect(candidate.milestones.filter(row=>row.key!=='material_investment')).toEqual(original.milestones.filter(row=>row.key!=='material_investment'));
 const adopted=freezeTimeFrameworkCandidate(original,version);
 expect(evaluateTimeFrameworkCandidate(input,{...context(),adoptedMilestones:adopted.milestones}).inputWarnings).toEqual([]);
});

it('separates a formally approved remaining schedule from old evaluation targets and the customer goal',()=>{
 const time={now:'2026-12-06T00:00:00.000Z',scenarioId:null,revision:0}; // 08:00 Beijing
 const source={kind:'source' as const,id:'TEST original source'},scopeRef=`source:${source.id}:round:1`;
 const B={precision:'instant' as const,value:'2026-12-05T00:00:00.000Z',source:'TEST originally adopted B'};
 const M={precision:'date' as const,value:'2026-12-20',source:'TEST original customer M'};
 const input:OrderTimeInput={version:'order-time-input-v1',plan:{...fixture().plan,revision:3,
  company:{...fixture().plan.company,nodes:{paper:rule(.5),cut:rule(1)}},overrides:{cut:rule(2)}},
  route:{complete:true,missing:[]},work:[{id:'paper',parameterKey:'paper',stage:2,dependsOn:[]},{id:'cut',parameterKey:'cut',stage:2,dependsOn:['paper']}],
  scopes:[{scopeRef,lineId:null,terminalIds:['cut'],customerGoalIds:[],goals:{cut:B},customerGoal:M}]};
 const baseline=evaluateOrderTimeScenario({...input,start:{precision:'instant',value:time.now,source:'TEST observed'}})[0]!.targets;
 const targetIndex=Object.fromEntries(baseline.map(row=>[row.id,row]));
 const previous:StoredOrderTimePlan={id:'TEST legacy revision 3',resource:source,revision:3,input,targets:{[scopeRef]:targetIndex},identityHash:'TEST legacy hash',time,actorId:'TEST approver',eventRef:'TEST native confirmation',changeKind:'arrangement'};
 expect(evaluateOrderTimeScenario({...input,start:{precision:'instant',value:time.now,source:'TEST observed'},fixedTargets:targetIndex})[0]!.targets.find(row=>row.id==='cut')?.end.at).toBe(B.value);
 expect(targetIndex.cut!.end.at).toBe(B.value);
 expect(arrangedOrderTimeTarget(previous,scopeRef,'cut')?.end.at).toBeNull();
 expect(arrangedOrderTimeTarget({...previous,changeKind:'initial'},scopeRef,'cut')?.end.at).toBe(B.value);
 const snapshot:FormalRemainingInputs={version:'approved-remaining-v1',notBefore:{},progress:{paper:{completed:true,actualAt:'2026-12-05T23:00:00.000Z',readyAt:null,deadline:null}}};
 const completeAt='2026-12-08T00:00:00.000Z'; // 48 continuous hours after approval
 for(const withOldTargets of [previous,{...previous,targets:{}}]){
  const {targets,terminalEnds}=formalRemainingSchedule(input,snapshot,withOldTargets,time,'TEST supported subsequent approval');
  expect(targets[scopeRef]!.cut).toMatchObject({start:{at:time.now},end:{at:completeAt}});
  expect(terminalEnds[scopeRef]).toEqual([targets[scopeRef]!.cut!.end]);
 }
 const pending=formalRemainingSchedule(input,{...snapshot,progress:{}},previous,time,'TEST independent pending paper variant').targets;
 expect(pending[scopeRef]!.cut!.end.at).toBe('2026-12-08T12:00:00.000Z');
 const active={completed:false,actualAt:null,readyAt:'2026-12-05T23:00:00.000Z',deadline:'2026-12-06T04:00:00.000Z'};
 const started=formalRemainingSchedule(input,{...snapshot,progress:{paper:active}},previous,time,'TEST native active paper').targets;
 expect(started[scopeRef]!.paper).toEqual(targetIndex.paper);
 expect(started[scopeRef]!.cut).toMatchObject({start:{at:active.deadline},end:{at:'2026-12-08T04:00:00.000Z'}});
 const overrun=formalRemainingSchedule(input,{...snapshot,progress:{paper:{...active,deadline:'2026-12-05T23:30:00.000Z'}}},previous,time,'TEST late handoff');
 expect(overrun.lowerBound).toBe(true);
 expect(overrun.targets[scopeRef]!.paper).toEqual(targetIndex.paper);
 expect(overrun.targets[scopeRef]!.cut).toMatchObject({start:{at:time.now},end:{at:completeAt}});
 const missingDeadline=formalRemainingSchedule(input,{...snapshot,progress:{paper:{...active,deadline:null}}},previous,time,'TEST no supported predecessor candidate').targets;
 expect(missingDeadline[scopeRef]!.cut!.end.at).toBeNull();
 const bounded=formalRemainingSchedule(input,{...snapshot,notBefore:{cut:{precision:'instant',value:'2026-12-07T03:00:00Z',source:'TEST known independent condition'}}},previous,time,'TEST independent condition').targets;
 expect(bounded[scopeRef]!.cut!.end.at).toBe('2026-12-09T03:00:00.000Z');
 const missing=formalRemainingSchedule(input,{...snapshot,progress:{paper:{...snapshot.progress.paper!,actualAt:null}}},previous,time,'TEST unknown predecessor evidence').targets;
 expect(missing[scopeRef]!.cut!.end.at).toBeNull();
 const completed='2026-12-05T23:30:00.000Z';
 const finished=formalRemainingSchedule(input,{...snapshot,progress:{...snapshot.progress,cut:{...snapshot.progress.paper!,actualAt:completed}}},previous,time,'TEST already completed terminal');
 expect(finished.targets[scopeRef]!.cut?.end.at).toBeNull();
 expect(finished.terminalEnds[scopeRef]?.[0]?.at).toBe(completed);
 const verified={...previous,input:{...input,formalTargets:{[scopeRef]:targetIndex}}};
 const retained=formalRemainingSchedule(input,{...snapshot,progress:{...snapshot.progress,cut:{...snapshot.progress.paper!,actualAt:completed}}},verified,time,'TEST preserve the recorded prior target');
 expect(retained.targets[scopeRef]!.cut).toEqual(targetIndex.cut);
 expect(retained.terminalEnds[scopeRef]?.[0]?.at).toBe(completed);
 expect(input.scopes[0]).toMatchObject({goals:{cut:B},customerGoal:M});
 expect(previous.targets[scopeRef]!.cut!.end.at).toBe(B.value);
});

describe('three-layer time foundation, no live adoption',()=>{
 it('retains started native windows and arrangements when a milestone is only partly complete',()=>{
  const input=fixture(),original=evaluateTimeFrameworkCandidate(input,context()),native={completed:false,actualAt:null,readyAt:iso(3),deadline:iso(7),calendar:'continuous' as const,unresolvedOverrun:true};
  const partial=overlayFrameworkCompletion(native,{scopeRef:'whole',completed:false,precision:'unknown',occurredAt:null});
  expect(partial).toEqual(native);
  const kept=retainedFrameworkWork(input,new Map([['fabric',partial]]),{reference:'TEST current plan',arranged:original.arranged});
  expect(kept.fabric?.target).toEqual(original.arranged[0]);
  expect(evaluateTimeFrameworkCandidate(input,{...context(6),retained:kept}).arranged[0]).toEqual(original.arranged[0]);
  const done={...native,completed:true,actualAt:iso(5)};
  expect(overlayFrameworkCompletion(done,{scopeRef:'whole',completed:false,precision:'unknown',occurredAt:null})).toEqual(done);
  expect(overlayFrameworkCompletion({...done,actualAt:null},{scopeRef:'whole',completed:true,precision:'instant',occurredAt:iso(6)})).toEqual({...done,actualAt:iso(6)});
  expect(overlayFrameworkCompletion(done,{scopeRef:'whole',completed:true,precision:'instant',occurredAt:iso(8)})).toEqual(done);
  expect(overlayFrameworkCompletion(native,{scopeRef:input.scopeRef,completed:true,precision:'instant',occurredAt:iso(6)})).toEqual({...native,completed:true,actualAt:iso(6)});
 });
 it('retains a completed original plan while successors use the genuine later completion boundary',()=>{
  const input=fixture(),end={at:iso(5),exclusive:false,reasons:[]},start={...end,at:iso(2)};
  const result=evaluateTimeFrameworkCandidate(input,{...context(6),retained:{fabric:{target:{id:'fabric',start,end},sourceRef:'TEST plan before completion',actualCompletion:{...end,at:iso(6)}}}});
  expect(result.arranged.find(row=>row.id==='fabric')?.end.at).toBe(iso(5));
  // The unstarted pattern cannot be placed before the actual approval on 6th.
  expect(result.arranged.find(row=>row.id==='pattern')?.start.at).toBe(iso(6));
  expect(result.arranged.find(row=>row.id==='dispatch')?.start.at).toBe(iso(8));
  expect(result.retained.fabric?.actualCompletion?.at).toBe(iso(6));
  const snapshot=freezeTimeFrameworkCandidate(result,version);
  expect(readTimeFrameworkPlan(snapshot)).toMatchObject({kind:'framework',plan:{retained:{fabric:{target:{end:{at:iso(5)}},actualCompletion:{at:iso(6)}}}}});
 });
 it('reuses original A8/B7 offsets including shipment without conflating factory and customer dates',()=>{
  const a=initialFrameworkMilestoneStandard('A','TEST A',1),b=initialFrameworkMilestoneStandard('B','TEST B',1);
  expect(a.offsets).toEqual({design_handover:95,material_investment:95,fabric_receipt:54,color_confirmation:42,client_sample_approval:44,accessories_ready:33,processing_dispatch:28,planned_shipment:0});
  expect(b.offsets).toEqual({...a.offsets,design_handover:64,material_investment:64,fabric_receipt:33,color_confirmation:null});
  expect(Object.values(a.offsets).filter(value=>value!==null)).toHaveLength(8);
  expect(Object.values(b.offsets).filter(value=>value!==null)).toHaveLength(7);
 });
 it('plans before ready, detects a late intermediate milestone even though delivery still fits',()=>{
  const result=evaluateTimeFrameworkCandidate(fixture(),context());
  expect(result.arranged.map(row=>[row.id,row.end.at])).toEqual([['fabric',iso(5)],['pattern',iso(4)],['dispatch',iso(6)],['pack',iso(8)]]);
  // Dispatch must finish within Beijing Nov5, so Nov6 08:00 is 8h late.
  expect(result.milestones.find(row=>row.key==='processing_dispatch')).toMatchObject({date:'2026-11-05',status:'insufficient',lateMinutes:480});
  expect(result.milestones.find(row=>row.key==='planned_shipment')).toMatchObject({date:'2026-11-10',status:'sufficient',marginMinutes:64*60});
  expect(result.status).toBe('insufficient');expect(result).not.toHaveProperty('ready');
 });
 it('shortening a noncritical parallel branch saves no total time and does not move milestones',()=>{
  const input=fixture(),before=evaluateTimeFrameworkCandidate(input,context());
  input.plan=reviseOrderTimePlan(input.plan,{pattern:rule(1)});
  const changed=evaluateTimeFrameworkCandidate(input,context());
  expect(changed.arranged.find(row=>row.id==='pack')!.end.at).toBe(iso(8));
  expect(changed.milestones.map(row=>row.date)).toEqual(before.milestones.map(row=>row.date));
  input.plan=reviseOrderTimePlan(input.plan,{fabric:rule(2)});
  expect(evaluateTimeFrameworkCandidate(input,context()).milestones.find(row=>row.key==='processing_dispatch')).toMatchObject({status:'sufficient',marginMinutes:16*60});
 });
 it('reports each shortage without summing them and preserves known late branches beside unknown ones',()=>{
  const input=fixture();input.plan.company.nodes.pattern={...rule(2),minutes:null};
  input.milestoneStandard.offsets.fabric_receipt=7;
  input.bindings.find(row=>row.key==='fabric_receipt')!.workIds=['fabric','pattern'];
  const result=evaluateTimeFrameworkCandidate(input,context());
  expect(result.milestones.find(row=>row.key==='fabric_receipt')).toMatchObject({status:'insufficient',planned:{at:null},lateMinutes:32*60,marginMinutes:null,blockingWorkIds:['fabric','pattern']});
  expect(result.milestones.find(row=>row.key==='planned_shipment')!.status).toBe('unknown');
  expect(result.status).toBe('insufficient');expect(()=>freezeTimeFrameworkCandidate(result,version)).toThrow('必要依据');
 });
 it('requires complete applicable milestone membership, valid references and the original shipment date',()=>{
  const input=fixture();input.bindings.pop();expect(()=>TimeFrameworkInputSchema.parse(input)).toThrow();
  const bad=fixture();bad.bindings[0]!.workIds=['unrelated'];expect(()=>evaluateTimeFrameworkCandidate(bad,context())).toThrow();
  const shipment=fixture();shipment.milestoneStandard.offsets.planned_shipment=1;expect(()=>TimeFrameworkInputSchema.parse(shipment)).toThrow();
  const color=fixture();color.route='A';expect(()=>TimeFrameworkInputSchema.parse(color)).toThrow();
 });
 it('uses current submission as a lower bound once, not as repeated extra waiting at every successor',()=>{
  const result=evaluateTimeFrameworkCandidate(fixture(),context(6));
  expect(result.arranged.map(row=>row.end.at)).toEqual([iso(9),iso(8),iso(10),iso(12)]);
  expect(result.milestones.find(row=>row.key==='planned_shipment')).toMatchObject({status:'insufficient',lateMinutes:32*60});
  expect(result.arranged[0]!.start.at).toBe(iso(6));
 });
 it('keeps completed work before approval and only bounds remaining work at the approval time',()=>{
  const input=fixture(),retained={fabric:{id:'fabric',start:{at:iso(2),exclusive:false,reasons:[]},end:{at:iso(5),exclusive:false,reasons:[]}},
   pattern:{id:'pattern',start:{at:iso(2),exclusive:false,reasons:[]},end:{at:iso(4),exclusive:false,reasons:[]}}};
  const result=evaluateTimeFrameworkCandidate(input,{...context(6),retained:Object.fromEntries(Object.entries(retained).map(([id,target])=>[id,{target,sourceRef:'TEST original native completion '+id}]))});
  expect(result.arranged.find(row=>row.id==='fabric')).toEqual(retained.fabric);
  expect(result.arranged.find(row=>row.id==='dispatch')).toMatchObject({start:{at:iso(6)},end:{at:iso(7)}});
  expect(result.arranged.find(row=>row.id==='pack')!.end.at).toBe(iso(9));
  expect(freezeTimeFrameworkCandidate(result,version).retained.fabric!.sourceRef).toBe('TEST original native completion fabric');
 });
 it('separates settings preview from effective snapshots and never rereads a later company standard',()=>{
  const input=fixture(),preview=evaluateTimeFrameworkCandidate(input,{purpose:'settings_preview',observedAt:at(6)});
  expect(preview.arranged[0]!.start.at).toBe(iso(2));expect(()=>freezeTimeFrameworkCandidate(preview,version)).toThrow('设置演算');
  const saved=freezeTimeFrameworkCandidate(evaluateTimeFrameworkCandidate(input,context()),version);
  input.plan.company.nodes.fabric=rule(30);input.customerDelivery.date='2026-12-31';
  expect(saved.input.plan.company.nodes.fabric!.minutes).toBe(3*1440);
  expect(saved.arranged.find(row=>row.id==='pack')!.end.at).toBe(iso(8));
  const decoded=readTimeFrameworkPlan(JSON.parse(JSON.stringify(saved)));
  expect(decoded).toEqual({kind:'framework',plan:saved});
 });
 it('reads v1 unchanged, rejects unknown/malformed new versions, and does not invent missing layers',()=>{
  const old=FrozenOrderTimePlanSchema.parse(fixture().plan),decoded=readTimeFrameworkPlan(JSON.parse(JSON.stringify(old)));
  expect(decoded).toEqual({kind:'legacy',plan:old});expect(decoded.plan).not.toHaveProperty('milestones');
  expect(()=>readTimeFrameworkPlan({...old,version:'order-time-plan-v999'})).toThrow('不支持');
  const saved=freezeTimeFrameworkCandidate(evaluateTimeFrameworkCandidate(fixture(),context()),version);
  expect(()=>readTimeFrameworkPlan({...saved,arranged:[]})).toThrow();
  expect(()=>readTimeFrameworkPlan({...saved,revision:2,previousReference:null})).toThrow();
  expect(()=>readTimeFrameworkPlan({...saved,revision:2,previousReference:saved.reference})).toThrow();
 });
 it('holds independent scope versions instead of sharing mutable per-PO results',()=>{
  const input=fixture(),one=freezeTimeFrameworkCandidate(evaluateTimeFrameworkCandidate(input,context()),version);
  input.scopeRef='TEST PO2/round1';input.customerDelivery.date='2026-11-20';
  const two=freezeTimeFrameworkCandidate(evaluateTimeFrameworkCandidate(input,context()),{...version,reference:'TEST plan2'});
  expect(one.input.customerDelivery.date).toBe('2026-11-10');expect(two.input.customerDelivery.date).toBe('2026-11-20');
  expect(one.milestones.find(row=>row.key==='processing_dispatch')!.date).toBe('2026-11-05');
 });
 it('does not charge included handoff twice and enforces original parent calendar',()=>{
  const input=fixture();input.plan.company.nodes.handoff={...rule(.25),kind:'included'};
  input.work.push({id:'handoff',parameterKey:'handoff',stage:2,dependsOn:[],includedIn:'fabric',includedPosition:'end'});
  const result=evaluateTimeFrameworkCandidate(input,context());
  expect(result.arranged.find(row=>row.id==='handoff')).toMatchObject({start:{at:iso(5,2)},end:{at:iso(5)}});
  expect(result.arranged.find(row=>row.id==='pack')!.end.at).toBe(iso(8));
  input.work.find(row=>row.id==='dispatch')!.dependsOn=['handoff'];expect(()=>evaluateTimeFrameworkCandidate(input,context())).toThrow('内含交接');
 });
 it('joins stage reserves with max and uses the original Sunday calendar',()=>{
  const input=fixture();input.acceptedAt=anchor(6);input.plan.company.nodes.fabric={...rule(2),calendar:'beijing_sunday_excluded'};
  input.plan.company.nodes.pattern=rule(1);input.plan.company.stageBufferMinutes=60;input.work.find(row=>row.id==='dispatch')!.stage=3;
  input.work.find(row=>row.id==='pack')!.stage=3;
  const result=evaluateTimeFrameworkCandidate(input,context(6));
  expect(result.arranged.find(row=>row.id==='fabric')!.end.at).toBe(iso(9));
  expect(result.arranged.find(row=>row.id==='dispatch')!.start.at).toBe(iso(9,9));
  expect(result.arranged.find(row=>row.id==='pack')!.end.at).toBe(iso(12,9));
 });
 it('does not reinterpret dates as exact actual arrivals or erase unknown planned prerequisites',()=>{
  const input=fixture();input.notBefore.fabric={precision:'date',value:'2026-11-05',source:'TEST expected arrival day'};
  const result=evaluateTimeFrameworkCandidate(input,context());
  expect(result.arranged.find(row=>row.id==='fabric')!.start).toMatchObject({at:iso(6,0),exclusive:true});
  input.notBefore.fabric={precision:'unknown',reason:'采购预计依据待补'};
  expect(evaluateTimeFrameworkCandidate(input,context()).arranged.find(row=>row.id==='fabric')!.end.at).toBeNull();
 });
 it('counts explicitly ordered special work serially without changing the milestone template',()=>{
  const input=fixture();input.plan.company.nodes.special=rule(1);
  input.work.push({id:'special',parameterKey:'special',stage:2,dependsOn:['dispatch']});
  input.work.find(row=>row.id==='pack')!.dependsOn=['special'];
  const result=evaluateTimeFrameworkCandidate(input,context());
  expect(result.arranged.find(row=>row.id==='pack')!.end.at).toBe(iso(9));
  expect(result.milestones.find(row=>row.key==='processing_dispatch')!.date).toBe('2026-11-05');
 });
 it.each([[-1,'sufficient',1/60000,0],[0,'insufficient',0,0],[1,'insufficient',-1/60000,1/60000]] as const)('keeps the true difference at %i ms from the exclusive Beijing date deadline', (offset,status,marginMinutes,lateMinutes)=>{
  const input=fixture(),start=new Date(Date.parse(at(2,0))+offset).toISOString();input.acceptedAt={...anchor(2,0),value:start};input.customerDelivery.date='2026-11-07';
  const result=evaluateTimeFrameworkCandidate(input,{purpose:'order_proposal',observedAt:start});
  expect(result.arranged.find(row=>row.id==='pack')!.end.at).toBe(new Date(Date.parse(iso(8,0))+offset).toISOString());
  expect(result.milestones.find(row=>row.key==='planned_shipment')).toMatchObject({status,marginMinutes,lateMinutes});
 });
 it('keeps an exact-boundary late branch when another completion shares its exclusive upper bound',()=>{
  const input=fixture();input.bindings.find(row=>row.key==='fabric_receipt')!.workIds=['fabric','pattern'];
  const target=(id:string,exclusive:boolean)=>({id,start:{at:iso(2),exclusive:false,reasons:[]},end:{at:iso(11,0),exclusive,reasons:[]}});
  for(const ordered of [['fabric','pattern'],['pattern','fabric']]){
   input.bindings.find(row=>row.key==='fabric_receipt')!.workIds=ordered;
   const result=evaluateTimeFrameworkCandidate(input,{...context(),retained:{fabric:{target:target('fabric',true),sourceRef:'TEST retained date bound'},pattern:{target:target('pattern',false),sourceRef:'TEST retained exact plan'}}});
   expect(result.milestones.find(row=>row.key==='fabric_receipt')).toMatchObject({status:'insufficient',planned:{exclusive:false},marginMinutes:0,lateMinutes:0,blockingWorkIds:['pattern']});
  }
 });
 it('rejects retained wrong identities, backwards time, dependency cycles and duplicate work',()=>{
  const input=fixture();input.work[0]!.dependsOn=['pack'];expect(()=>evaluateTimeFrameworkCandidate(input,context())).toThrow('成环');
  const duplicate=fixture();duplicate.work.push(duplicate.work[0]!);expect(()=>evaluateTimeFrameworkCandidate(duplicate,context())).toThrow('身份重复');
  const work=[{id:'a',minutes:60,calendar:'continuous' as const,dependsOn:[]}];
  const row={id:'b',start:{at:iso(4),exclusive:false,reasons:[]},end:{at:iso(3),exclusive:false,reasons:[]}};
  expect(()=>fixedTimelineForward(work,anchor(2),{},{retained:{a:row}})).toThrow('不属于');
  expect(()=>fixedTimelineForward(work,anchor(2),{},{retained:{a:{...row,id:'a'}}})).toThrow('早于');
 });
});

describe('native responsibility is not a plan or a milestone',()=>{
 const window=():FrameworkResponsibilityWindow=>({scopeRef:'TEST PO1/round1',workId:'sew',eventRef:'TEST native readiness',standardRef:'TEST adopted',standardRevision:1,startedAt:at(5),minutes:3*1440,calendar:'continuous',attributionKnown:true});
 it('5th start, three days, 8th finish is within its own window; 9th finish is one day overdue',()=>{
  expect(evaluateFrameworkResponsibility({actual:{state:'completed',completion:anchor(8)},window:window(),observedAt:at(10)})).toMatchObject({deadline:iso(8),overdueMinutes:0,status:'within_window'});
  expect(evaluateFrameworkResponsibility({actual:{state:'completed',completion:anchor(9)},window:window(),observedAt:at(10)})).toMatchObject({deadline:iso(8),overdueMinutes:1440,status:'overdue'});
 });
 it('does not open an unready PO clock and does not reset a sibling from the whole-task start',()=>{
  const a={...window(),startedAt:at(2,2),minutes:1440};
  expect(evaluateFrameworkResponsibility({actual:{state:'running'},window:a,observedAt:at(3,1)})).toMatchObject({deadline:iso(3,2),overdueMinutes:0});
  expect(evaluateFrameworkResponsibility({actual:{state:'not_started'},window:null,observedAt:at(3,1)})).toEqual({deadline:null,overdueMinutes:null,status:'not_started'});
 });
 it('freezes terminated observation at its real event, without claiming completion',()=>{
  for(const day of [9,15,20])expect(evaluateFrameworkResponsibility({actual:{state:'terminated',termination:anchor(9)},window:window(),observedAt:at(day)})).toMatchObject({status:'overdue',overdueMinutes:1440});
  expect(evaluateFrameworkResponsibility({actual:{state:'terminated',termination:{precision:'unknown',reason:'原取消时间缺失'}},window:window(),observedAt:at(20)})).toMatchObject({status:'unknown',overdueMinutes:null});
 });
 it('keeps measured overrun even when its attribution is still unknown',()=>{
  expect(evaluateFrameworkResponsibility({actual:{state:'completed',completion:anchor(9)},window:{...window(),attributionKnown:false},observedAt:at(10)}))
   .toMatchObject({deadline:iso(8),status:'unknown',overdueMinutes:1440});
 });
 it('does not label missing, date-only or future evidence as innocent',()=>{
  const cases=[{completion:anchor(9),window:null},
   {completion:{precision:'date' as const,value:'2026-11-09',source:'TEST date only'},window:window()},
   {completion:anchor(11),window:window()},{completion:anchor(4),window:window()}];
  for(const item of cases)expect(evaluateFrameworkResponsibility({actual:{state:'completed',completion:item.completion},window:item.window,observedAt:at(10)})).toMatchObject({status:'unknown',overdueMinutes:null});
 });
 it('uses the frozen responsibility calendar and counts no Sunday overdue hours',()=>{
  const own={...window(),startedAt:at(6),minutes:24*60,calendar:'beijing_sunday_excluded' as const};
  expect(evaluateFrameworkResponsibility({actual:{state:'running'},window:own,observedAt:at(9)})).toMatchObject({deadline:iso(7),overdueMinutes:1440});
 });
});

it('derives event constraints from frozen milestones and downstream preparation without inventing event work or changing the plan',async()=>{
 const {frameworkNodeTargets,frameworkTargetPrecision}=await import('../../apps/api/src/production-platform/framework-node-targets.js');
 const input=fixture(),event={kind:'event' as const,minutes:0 as const,calendar:'continuous' as const,reminder:{enabled:false,percent:70}};
 input.plan.company.nodes.budget=event;input.plan.company.nodes.design_handover=event;
 input.work.push({id:'budget',parameterKey:'budget',stage:2,dependsOn:[]},{id:'handover',parameterKey:'design_handover',stage:1,dependsOn:[]});
 input.work.find(row=>row.id==='dispatch')!.dependsOn.push('budget');
 input.bindings.find(row=>row.key==='design_handover')!.workIds=['handover'];
 const frozen=freezeTimeFrameworkCandidate(evaluateTimeFrameworkCandidate(input,context()),version),before=structuredClone(frozen);
 const targets=frameworkNodeTargets(frozen);
 expect(targets.get('handover')!.end).toMatchObject({at:iso(11,0),exclusive:true});
 // Dispatch must end by November5, and takes one day; budget has no extra
 // work quota, but must be available before that downstream work begins.
 expect(targets.get('budget')!.end).toMatchObject({at:iso(5,0),exclusive:true});
 expect(frameworkTargetPrecision(targets.get('budget'))).toEqual({targetPrecision:'date',targetDate:'2026-11-04'});
 expect(frozen.arranged.find(row=>row.id==='budget')!.end.at).toBe(iso(2));
 expect(frozen).toEqual(before);
 const later=freezeTimeFrameworkCandidate(evaluateTimeFrameworkCandidate(input,context(3)),{...version,reference:"TEST plan2",revision:2,previousReference:version.reference});
 expect(later.arranged.find(row=>row.id==='budget')!.end.at).toBe(iso(3));
 expect(frameworkNodeTargets(later).get('budget')).toEqual(targets.get('budget'));
 expect(frameworkTargetPrecision({id:'precise',start:{at:iso(5,0),exclusive:false,reasons:[]},end:{at:iso(5,0),exclusive:false,reasons:[]}})).toEqual({targetPrecision:'instant',targetDate:null});
});

it('keeps a non-midnight exclusive preparation deadline derived from a date milestone',async()=>{
 const {frameworkNodeTargets,frameworkTargetPrecision}=await import('../../apps/api/src/production-platform/framework-node-targets.js');
 const input=fixture();input.plan.company.nodes.budget={kind:'event',minutes:0,calendar:'continuous',reminder:{enabled:false,percent:70}};
 input.plan.company.nodes.dispatch=rule(0.5);input.work.push({id:'budget',parameterKey:'budget',stage:2,dependsOn:[]});input.work.find(row=>row.id==='dispatch')!.dependsOn.push('budget');
 const frozen=freezeTimeFrameworkCandidate(evaluateTimeFrameworkCandidate(input,context()),version),target=frameworkNodeTargets(frozen).get('budget')!;
 expect(target.end).toMatchObject({at:iso(5,12),exclusive:true});
 expect(frameworkTargetPrecision(target)).toEqual({targetPrecision:'instant',targetDate:null});
});

it('跨单库存已备齐但无实收时刻时，保留本单安排，后续按当前时点起算，不借用别单时间',()=>{
 const input=fixture();
 input.work.find(row=>row.id==='fabric')!.parameterKey='warehouse_accessories';
 input.plan.company.nodes.warehouse_accessories=rule(3);
 input.bindings.find(row=>row.key==='accessories_ready')!.workIds=['fabric'];
 const prior=evaluateTimeFrameworkCandidate(input,context());
 const held={completed:true,actualAt:null,readyAt:null,deadline:null};
 const retained=retainedFrameworkWork(input,new Map([['fabric',held]]),{reference:'TEST 原有安排',arranged:prior.arranged},iso(6));
 const next=evaluateTimeFrameworkCandidate(input,{...context(6),retained});
 expect(next.retained.fabric?.actualCompletion?.at).toBeNull();
 expect(next.arranged.find(row=>row.id==='fabric')).toEqual(prior.arranged.find(row=>row.id==='fabric'));
 expect(next.arranged.find(row=>row.id==='dispatch')?.start.at).toBe(iso(8));
 expect(()=>freezeTimeFrameworkCandidate(next,version)).not.toThrow();
 // No missing time outside this stock decision becomes a completion.
 input.work.find(row=>row.id==='fabric')!.parameterKey='fabric';
 expect(evaluateTimeFrameworkCandidate(input,{...context(6),retained}).coverage).toContain('dispatch');
});

it('keeps undated final sample approval unknown without blocking a complete remaining plan or relaxing any other PO',async()=>{
 const {evaluateFrameworkSubmission}=await import('../../apps/api/src/production-platform/order-time-framework-submission.js');
 const input=fixture();
 input.plan.company.nodes.client_sample_approval={kind:'event',minutes:0,calendar:'continuous',reminder:{enabled:false,percent:70}};
 input.work.push({id:'sample',parameterKey:'client_sample_approval',stage:2,dependsOn:[]});
 input.work.find(row=>row.id==='dispatch')!.dependsOn.push('sample');
 input.bindings.find(row=>row.key==='client_sample_approval')!.workIds=['sample'];
 const occurred={completed:true,actualAt:null,readyAt:null,deadline:null},observedAt=iso(3);
 const retained=retainedFrameworkWork(input,new Map([['sample',occurred]]),undefined,observedAt);
 const submission={mode:'adjustment' as const,acceptLate:true,observedAt};
 const result=evaluateFrameworkSubmission({...submission,scopes:[{input,retained}]});
 expect(result.missing).toEqual([]);
 expect(result.action).toBe('adopt');
 expect(result.gaps.map(row=>row.key)).toContain('processing_dispatch');
 const frozen=freezeTimeFrameworkCandidate(result.candidates[0]!,version);
 expect(frozen.milestones.find(row=>row.key==='client_sample_approval')).toMatchObject({planned:{at:null},status:'unknown'});
 expect(frozen.retained.sample?.actualCompletion?.at).toBeNull();
 expect(frozen.arranged.find(row=>row.id==='dispatch')!.end.at).toBe(iso(7));
 const another={...input,scopeRef:'TEST PO2/round1',notBefore:{sample:{precision:'unknown' as const,reason:'TEST 缺少本 PO 必要依据'}}};
 const blocked=evaluateFrameworkSubmission({...submission,scopes:[{input,retained},{input:another}]});
 expect(blocked.action).toBe('complete_inputs');
 expect(blocked.candidates[1]!.retained.sample).toBeUndefined();
 expect(()=>freezeTimeFrameworkCandidate(blocked.candidates[1]!,version)).toThrow('必要依据未齐');
 const unrelated=retainedFrameworkWork(input,new Map([['sample',occurred],['pattern',occurred]]),undefined,observedAt);
 expect(evaluateFrameworkSubmission({...submission,scopes:[{input,retained:unrelated}]}).action).toBe('complete_inputs');
});
