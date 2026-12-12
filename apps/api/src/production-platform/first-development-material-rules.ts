// Original material selectors and bulk guards scoped to the first published version.
import {isDevelopmentMaterialPlaceholder,type DevelopmentDocument,type DevelopmentMaterial} from "@dx-rework/contracts/first-development-form";
import {MATERIAL_CHECK_FIELDS,MATERIAL_CHECK_LABELS,type MaterialBulkRules,type DevelopmentReturnIssue,type MaterialVerification,type MaterialVerificationEntry,type SaveMaterialVerification} from "@dx-rework/contracts/first-development-material";
import {ApplicationError} from "../platform/errors.js";
type Check={kind:string;items:Array<{materialId:string;physical:boolean}>;at:string};
type Arrival={materialId:string;at:string};
type Quality={materialIds?:string[]};
/** Only structured facts determine conflicts; unchecked values and free notes are not inferred mismatches. */
export function materialBulkRules(document:DevelopmentDocument,latest:Check|null,arrivals:Arrival[],issues:DevelopmentReturnIssue[],quality:Quality[],supplementalAccessoryCheck=false,returnedMaterialIds:readonly string[]=[]):MaterialBulkRules{
 return document.materials.map(material=>{
  const prior=latest?.items.find(row=>row.materialId===material.materialId);
  const arrived=arrivals.some(row=>row.materialId===material.materialId&&(!latest||new Date(row.at).getTime()>new Date(latest.at).getTime()));
  const physicalMissing=Boolean(prior&&!prior.physical&&!arrived);
  const available=arrived||(prior?prior.physical:material.available);
  // A manually checked accessory can acquire its first receipt through the
  // original supplemental submission. A bulk select cannot supply that fact.
  const canVerifyArrival=supplementalAccessoryCheck&&material.category==='辅料'&&latest?.kind==='核配通过'&&physicalMissing;
  const returnedForClerk=returnedMaterialIds.includes(material.materialId);
  const checks=Object.fromEntries(MATERIAL_CHECK_FIELDS.map(field=>{
   const issue=issues.find(row=>row.materialId===material.materialId&&row.field===field);
   const qualityBlocked=quality.some(row=>!row.materialIds?.length||row.materialIds.includes(material.materialId));
   const manualArrival=(returnedForClerk||field==='physical'&&canVerifyArrival)&&!qualityBlocked;
   const knownConflict=Boolean(issue)||(field==='physical'&&physicalMissing&&!manualArrival);
   const reason=issue?`${MATERIAL_CHECK_LABELS[field]}尚有退回问题：${issue.reason}；请设计师处理原补正／补料事项后重新读取`:manualArrival?(returnedForClerk?'请逐项核实退回材料，正式提交复核后才生效':'请逐项核实实物，提交补核后才记录到料'):field==='physical'&&!available?'暂无实物到料依据；请核实实物，缺料例外不能勾成已到':qualityBlocked?'材料有待决定／停用质量报告，请供应链总监或 Root 在本单处理后重新读取':field!=='physical'&&!material[field].trim()?`${{quantity:'数量',color:'颜色',specification:'规格'}[field]}资料未登记，不能批量判定相符；请先核实资料`:null;
   return [field,{canSelect:reason===null,reason,knownConflict}];
  })) as MaterialBulkRules[number]['checks'];
  return {materialId:material.materialId,checks};
 });
}
export type Stored=MaterialVerificationEntry&{basis:DevelopmentMaterial;changedBy:string;changedAt:string};
export function verificationRows(document:DevelopmentDocument,old:Stored[]){
 return document.materials.filter(m=>!isDevelopmentMaterialPlaceholder(m)||old.some(r=>r.materialId===m.materialId)).map(m=>{
  const prior=old.find(r=>r.materialId===m.materialId);
  const invalidated:string[]=[];
  const sameIdentity=prior&&["name","category","supplier","composition","width","weight","auxiliaryKind"].every(k=>prior.basis[k as keyof DevelopmentMaterial]===m[k as keyof DevelopmentMaterial]);
  const value:MaterialVerification["entries"][number]={materialId:m.materialId,usage:sameIdentity?prior.usage:"pending",physical:sameIdentity?prior.physical:false,quantity:sameIdentity?prior.quantity:false,color:sameIdentity?prior.color:false,specification:sameIdentity?prior.specification:false,note:sameIdentity?prior.note:"",confirmedWith:sameIdentity?prior.confirmedWith:"",changedBy:prior?.changedBy??null,changedAt:prior?.changedAt??null,invalidated,invalidatedChecks:[]};
  if(prior&&!sameIdentity)invalidated.push("材料已变更，请重新确认本轮使用情况及四项核验");
  if(sameIdentity){
   for(const key of ["quantity","color","specification"] as const)if(prior.basis[key]!==m[key]){value[key]=false;value.invalidatedChecks!.push(key);invalidated.push(`${{quantity:"数量",color:"颜色",specification:"规格"}[key]}资料已变更，须重新核验`);}
   if(prior.basis.available!==m.available){value.physical=false;value.invalidatedChecks!.push('physical');invalidated.push("实物资料已变更，须重新核验");}
  }
  return value;
 });
}
export function assertMaterialChecks(verification:MaterialVerification,entries:MaterialVerificationEntry[],bulkChecks:NonNullable<SaveMaterialVerification['bulkChecks']>=[]){
 const fail=(message:string):never=>{throw new ApplicationError('DEVELOPMENT_CONFLICT',message,409);};
 for(const row of entries)if(row.usage==='use')for(const field of MATERIAL_CHECK_FIELDS){
  const rule=verification.bulkRules?.find(item=>item.materialId===row.materialId)?.checks[field];
  if(row[field]&&rule?.knownConflict)fail(rule.reason??'该项有未解决事实，请重新读取核料页核实');
 }
 for(const bulk of bulkChecks){
  const row=entries.find(item=>item.materialId===bulk.materialId),rule=verification.bulkRules?.find(item=>item.materialId===bulk.materialId)?.checks[bulk.field];
  if(!row||row.usage!=='use'||!row[bulk.field]||!rule?.canSelect)fail(rule?.reason??'批量范围已变化，请重新读取本轮核料页；未自动确认其他材料');
 }
}
