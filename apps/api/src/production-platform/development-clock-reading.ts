import {explicitlyUnlimitedSla} from '../todos/sla-presentation.js';

type CapturedPolicy={
 sla_basis?:unknown;
 sla_seconds?:number|string|null;
 policy_edited?:boolean;
 due_at?:Date|string|null;
};

/** Only interpret the policy referenced by the effective revision. In particular,
 * a seeded null is not an operator's decision to remove the deadline. */
export function developmentClockReading(state:string,enteredAt:unknown,revision?:CapturedPolicy){
 const basis=revision?.sla_basis as {preorderNonAssessable?:boolean;parameterKey?:string;seconds?:number|null}|null;
 if(basis?.preorderNonAssessable)return {preorderNonAssessable:true,deadlineHint:'预下单暂不考核'};
 if(revision?.due_at&&enteredAt)return {};
 if(state==='pending')return {deadlineHint:'等待前置，尚未起算'};
 if(state==='cancelled')return {deadlineHint:'已取消'};
 if(!revision?.due_at&&(explicitlyUnlimitedSla(basis)||(!basis&&revision?.policy_edited&&revision.sla_seconds===null))){
  return {deadlineMode:'unlimited' as const,deadlineHint:basis?.parameterKey==='development_accessories'?'本轮辅料补收不单独计时':'按本单设置无独立时限'};
 }
 if(!enteredAt)return {deadlineHint:'缺少可信起算时间，暂不判逾期'};
 if(!revision||revision.policy_edited==null&&!basis)return {deadlineHint:'缺少采用的时限版本，暂不判逾期'};
 return {deadlineHint:(basis?basis.seconds:revision.sla_seconds)==null?'未设置本岗位时限，暂不判逾期':'缺少可信截止时间，暂不判逾期'};
}
