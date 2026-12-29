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
});
