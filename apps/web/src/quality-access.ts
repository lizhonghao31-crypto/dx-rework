import type {AuthorizedUser} from './auth.js';
import {moduleCanWrite} from './member-module-policy.js';

export const qualityLabels={factory:'驻厂 QC 报告',garment:'成衣到仓检查',finishing:'本厂做尾',craft:'二次工艺回仓检查'} as const;
export type QualityKind=keyof typeof qualityLabels;

export function qualityKinds(user:AuthorizedUser|null|undefined):QualityKind[]{
 if(!user)return [];
 const roles=user.businessRoles??[];
 const qc=user.isRoot||roles.includes('quality_control');
 const tail=moduleCanWrite(user,'rework')&&(user.isRoot||roles.includes('owner_group')||
  (roles.includes('tail_supervisor')&&user.capabilities.includes('process:configure')));
 return (Object.keys(qualityLabels) as QualityKind[]).filter(kind=>kind==='finishing'?tail:qc||kind==='garment'&&roles.includes('owner_group')&&moduleCanWrite(user,'rework'));
}

// Bare bookmarks open the first permitted section. Legacy saved filters are craft links.
export function qualityDestination(params:URLSearchParams,allowed:QualityKind[]){
 if(params.has('draftId'))return allowed.find(item=>item==='garment');
 if(params.get('kind')==='inhouse_finishing')return allowed.find(item=>item==='finishing');
 const kind=params.get('kind')??(['search','status','page'].some(key=>params.has(key))?'craft':allowed[0]);
 return allowed.find(item=>item===kind);
}
