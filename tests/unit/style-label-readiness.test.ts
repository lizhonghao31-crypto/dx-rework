import {expect,it} from 'vitest';
import {SERIES_MILESTONE_OFFSETS,SeriesMilestoneOffsetsSchema} from '@dx-rework/contracts/digital-series-plan';
import {activePreparationWork,type OrderTimeInput} from '../../apps/api/src/production-platform/order-time-plan-repository.js';
import {FrozenOrderTimePlanSchema} from '@dx-rework/contracts/order-time-plan';

it('drops only the old label milestone from historical company standards',()=>{
 const {A,B}=SERIES_MILESTONE_OFFSETS,previous={A:{...A,style_label_ready:33},B:{...B,style_label_ready:40}};
 expect(SeriesMilestoneOffsetsSchema.parse(previous)).toEqual({A,B});
 expect(previous.B.style_label_ready).toBe(40);
 expect(SeriesMilestoneOffsetsSchema.safeParse({...previous,A:{...previous.A,invented:45}}).success).toBe(false);
});
it('keeps old preparation records untouched while removing the retired gate and parallelising technical work',()=>{
 const rule={kind:'work' as const,minutes:120,calendar:'continuous' as const,reminder:{enabled:true,percent:70}};
 const work=(id:string,...dependsOn:string[])=>({id,parameterKey:id,stage:3 as const,dependsOn});
 const retired='style_label_ready';
 const input:OrderTimeInput={
  version:'order-time-input-v1',route:{complete:true,missing:[]},scopes:[],
  plan:{version:'order-time-plan-v1',revision:3,overrides:{[retired]:rule},company:{
   version:'order-time-standard-v1',reference:'TEST retained',revision:1,stageBufferMinutes:10,
   nodes:{[retired]:rule,customer_confirmation:rule,fabric_inspection:rule,production_sheet:rule,bulk_cutting:rule}
  }},
  work:[work(retired),work('customer_confirmation'),work('fabric_inspection'),
   work('production_sheet','customer_confirmation','fabric_inspection'),
   work('bulk_cutting','production_sheet','fabric_inspection',retired)]
 };
 const archived=structuredClone(input),active=activePreparationWork(input);
 expect(input).toEqual(archived);
 expect(active.plan).toEqual(FrozenOrderTimePlanSchema.parse(archived.plan));
 expect(active.plan.company.nodes).not.toHaveProperty(retired);
 expect(active.plan.overrides).toEqual({});
 expect(active.work).toEqual([work('customer_confirmation'),work('fabric_inspection'),
  work('production_sheet','customer_confirmation'),work('bulk_cutting','production_sheet','fabric_inspection')]);
 expect(activePreparationWork(active)).toBe(active);
});
