import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {OrderJourney,CockpitHomeOrder} from '@dx-rework/contracts/digital-production-journey';
import {CockpitCompletionEstimate} from '../../apps/web/src/cockpit-home-progress.js';
import {PoForecast} from '../../apps/web/src/po-forecast.js';
import {it,expect} from 'vitest';
import {deliveryOutlook} from '../../apps/web/src/po-forecast.js';
it('uses the Beijing PO day and carries a lower bound forward without promising on-time delivery',()=>{
 const at=(earliest:string)=>deliveryOutlook({kind:'lower_bound',earliest,latest:null},'2026-12-31');
 expect(at('2026-12-31T15:59:00Z')).toMatchObject({date:'12-31 起',tone:'warn'});
 expect(at('2026-12-31T16:00:00Z')).toMatchObject({date:'2027-01-01 起',risk:'至少晚 1 天'});
 expect(at('2027-01-02T16:00:00Z')).toMatchObject({date:'2027-01-03 起',risk:'至少晚 3 天'});
});
it('distinguishes recovery, finite ranges, missing commitments, bad facts and termination',()=>{
 const earliest='2027-03-20T02:00:00Z',latest='2027-03-21T01:00:00Z',goal='2027-03-20';
 expect(deliveryOutlook({kind:'conditional',earliest,latest},goal)).toMatchObject({risk:'有风险',date:'03-20 至 03-21'});
 expect(deliveryOutlook({kind:'actual',earliest,latest:earliest},goal).risk).toBe('按期完成');
 expect(deliveryOutlook({kind:'conditional',earliest,latest},null).reason).toBe('客户交期未登记');
 expect(deliveryOutlook({kind:'conditional',earliest:latest,latest:earliest},goal).risk).toBe('待核');
 expect(deliveryOutlook({kind:'terminated',earliest,latest},goal).risk).toBe('已终止');
});
it('keeps the exclusive Beijing midnight on its intended day without moving inclusive or actual events',()=>{
 const earliest='2027-03-01T16:00:00Z',goal='2027-03-01',forecast={kind:'conditional' as const,earliest,latest:earliest};
 expect(deliveryOutlook(forecast,goal,true)).toMatchObject({date:'03-01',risk:'预计按期'});
 expect(deliveryOutlook(forecast,goal,false)).toMatchObject({date:'03-02',risk:'预计晚 1 天'});
 expect(deliveryOutlook({...forecast,kind:'actual'},goal,true).risk).toBe('晚 1 天');
 expect(deliveryOutlook({...forecast,exclusive:true,latest:'2027-03-02T16:00:00Z',latestExclusive:false},goal).date).toBe('03-01 至 03-03');
});

it('keeps home, PO and drilldown on the same Beijing day without moving a true midnight',()=>{
 const t='2027-05-16T16:00:00.000Z';
 for(const exclusive of [true,false]){
  const lines=[{id:'a',color:'黑',po:'TEST',orderedQuantity:1,formalStyleNo:'A'}];
  const order={designStyleNo:'A',stages:[],lines,poDeliveryDates:[{lineId:'a',customerDeliveryDate:'2027-05-20'}],
   fixedSchedule:{asOf:'2027-05-15T16:00:00.000Z',scopes:[{lineId:'a',scopeRef:'po:a',state:'normal',lagMinutes:null,coverage:[],nodes:[],
    completionEstimate:{kind:'conditional',earliest:t,latest:t,exclusive}}]}};
  const home=renderToStaticMarkup(createElement(CockpitCompletionEstimate,{order:order as unknown as CockpitHomeOrder}));
  const detail=renderToStaticMarkup(createElement(PoForecast,{order:order as unknown as OrderJourney,lines:lines as OrderJourney['lines']}));
  expect(home).toContain(exclusive?'>2027-05-16<':'>2027-05-17<');
  expect(detail).toContain(exclusive?'<b>05-16</b>':'<b>05-17</b>');
  expect(detail).toContain(exclusive?'2027-05-16 当日结束前':'2027-05-17 00:00:00');
 }
});
