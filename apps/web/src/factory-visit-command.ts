import {FactoryProductionQcSchema,type FactoryProductionQc,type FactoryFlowSheet} from '@dx-rework/contracts/factory-flow';
import {SubmitQcProgressSchema,type SubmitQcProgress,type QcStageObservation} from '@dx-rework/contracts/qc-production-progress';
import {createClientRequestId} from './client-request-id.js';
import {sessionCacheVersion} from './auth-session.js';
import {digitalRequest,DigitalRequestError} from './digital-production-api.js';
import type {Visit} from './factory-qc-report.js';

type Part<T>={body:T;state:'pending'|'saved'|'unknown'|'failed';error?:string};
export type Attempt={
 id:string;
 progress?:Part<SubmitQcProgress>;
 quality?:Part<FactoryProductionQc>;
};
// Keep an unresolved command under its verified actor, native factory and PO,
// including the exact request body. Refresh must never issue a new quantity key.
export const unresolvedVisits=new Map<string,Attempt>();
export const locked=(part?:Part<unknown>)=>part?.state==='saved'||part?.state==='unknown';
export const issueText=(cause:unknown)=>cause instanceof Error&&'issues'in cause?
 String((cause as {issues:{message:string}[]}).issues[0]?.message):cause instanceof Error?cause.message:'未能确认保存结果';
export type VisitDraft={
 state:QcStageObservation['state']|'';quantity:string;reason:string;note:string;events:string[];related:string;photosOnly:boolean;
 result:'合格'|'需处理'|'';problem:string;opinion:boolean|undefined;
};
export function visitDraft(prior?:Attempt):VisitDraft{
 const progress=prior?.progress?.body,observation=progress?.observations[0],check=prior?.quality?.body.checks[0];
 return {state:observation?.state??'',quantity:observation?.additionalFinishedQuantity?.toString()??'',reason:observation?.reason??'',
  note:progress?.note??'',events:progress?.criticalEvents??[],related:progress?.relatedProgressRecordId??'',photosOnly:progress?.kind==='photos',
  result:check?.result??'',problem:check?.problem??'',opinion:check?.outboundOpinion??observation?.outboundOpinion};
}
export function prepareVisit(visit:Visit,lineId:string,draft:VisitDraft,progressIds:string[],qualityIds:string[],prior?:Attempt){
 const {execution:e,flow}=visit;
 if(prior&&(prior.progress?.body.expectedScopeRevision??prior.quality?.body.expectedScopeRevision)!==e.scopeRevision){
  // Recover a lost receipt with the original payload and key. Never rebuild
  // a rejected part against a different allocation or submit it implicitly.
  if(prior.progress?.state==='unknown'||prior.quality?.state==='unknown')return prior;
  throw Error('工厂或 PO 范围已变化，请核对原厂单。');
 }
 const id=prior?.id??createClientRequestId(),attempt:Attempt={id};
 const progress=draft.photosOnly||draft.state||draft.quantity||draft.reason.trim()||draft.note.trim()||draft.events.length;
 const quality=Boolean(draft.result||draft.problem.trim()||qualityIds.length);
 const opinion=draft.opinion===undefined?{}:{outboundOpinion:draft.opinion};
 if(locked(prior?.progress))attempt.progress=prior!.progress!;
 else if(progress||prior?.progress){
  if(draft.photosOnly&&!draft.related)throw Error('请先选择补传照片对应的原进度');
  attempt.progress={state:'pending',body:SubmitQcProgressSchema.parse({
   submissionId:id,lineId,factoryDecisionId:e.factoryDecisionId,expectedScopeRevision:e.scopeRevision,expectedProgressRevision:e.progressRevision,
   kind:draft.photosOnly?'photos':'progress',relatedProgressRecordId:draft.photosOnly?draft.related:null,criticalEvents:draft.photosOnly?[]:draft.events,
   attachmentIds:progressIds,note:draft.note,observations:draft.photosOnly?[]:[{lineId,state:draft.state||'working',
    cuttingPercent:null,sewingPercent:null,ironingPercent:null,reason:draft.reason,...(quality?{}:opinion),
    ...(draft.quantity?{additionalFinishedQuantity:Number(draft.quantity)}:{})}],
  })};
 }else if(progressIds.length)throw Error('只补进度照请在「现场说明与关键事件」中选择原进度，补照不改变产量。');
 if(locked(prior?.quality))attempt.quality=prior!.quality!;
 else if(quality||prior?.quality){
  if(!draft.result)throw Error('请选择本次检查结论');
  if(draft.result==='需处理'&&!draft.problem.trim())throw Error('请填写具体质量问题');
  attempt.quality={state:'pending',body:FactoryProductionQcSchema.parse({
   expectedRevision:flow.revision,submissionId:id,expectedScopeRevision:e.scopeRevision,factoryDecisionId:e.factoryDecisionId,note:'',
   checks:[{lineId,result:draft.result,problem:draft.problem,...opinion,...(qualityIds.length?{attachmentIds:qualityIds}:{})}],
  })};
 }
 if(!attempt.quality&&(!attempt.progress||draft.photosOnly&&draft.opinion!==undefined))
  throw Error('请填写本次进度或检查结论，出厂意见随当次记录保存。');
 return attempt;
}

async function savePart<T>(part:Part<T>|undefined,submit:(body:T)=>Promise<boolean>){
 if(!part||part.state==='saved'||part.state==='failed')return;
 try{
  if(!await submit(part.body))throw new DigitalRequestError('回执与原提交不一致，请核对原记录',null);
  part.state='saved';delete part.error;
 }catch(cause){
  part.state=part.state!=='unknown'&&cause instanceof DigitalRequestError&&!cause.resultUnknown?'failed':'unknown';
  part.error=issueText(cause);
 }
}
export async function saveVisit(owner:string,visit:Visit,attempt:Attempt){
 const base='orders/'+visit.flow.orderId,execution=visit.execution,session=sessionCacheVersion();
 unresolvedVisits.set(owner,attempt);
 await savePart(attempt.progress,async body=>{
  const ack=await digitalRequest<{committed:boolean;submissionId:string;recordId:string}>(base+'/qc-progress','POST',body,attempt.id);
  return ack.committed===true&&ack.submissionId===attempt.id&&Boolean(ack.recordId);
 });
 await savePart(attempt.quality,async body=>{
  if(session!==sessionCacheVersion())throw new DigitalRequestError('登录账号已变化，请用原账号核对原提交',403);
  const ack=await digitalRequest<FactoryFlowSheet>(base+'/factory-flow/production-qc','POST',body,attempt.id);
  return ack.orderId===visit.flow.orderId&&Boolean(ack.productionInspectionHistory?.some(event=>event.submissionId===attempt.id&&
   event.productionId===execution.productionId&&event.factoryDecisionId===execution.factoryDecisionId&&event.checks.some(c=>c.lineId===body.checks[0]!.lineId)));
 });
 const entries=[['进度',attempt.progress],['质检',attempt.quality]] as const;
 const pending=entries.filter(([,part])=>part&&part.state!=='saved');
 if(!pending.length){unresolvedVisits.delete(owner);return null;}
 // A rejected (rather than uncertain) input remains editable until the user
 // leaves. A partial commit or a missing response always keeps the same key.
 if(entries.every(([,part])=>!locked(part)))unresolvedVisits.delete(owner);
 const states=entries.flatMap(([label,part])=>part?[label+({saved:'已保存',unknown:'结果待核对',failed:'未保存',pending:'未提交'})[part.state]]:[]);
 return {summary:states.join('，')+'。',action:'点「重新保存」'+(pending.some(([,p])=>p?.state==='unknown')?'核对原提交':'只补交'+pending.map(([name])=>name).join('和'))+'。',
  details:pending.map(([,part])=>part?.error).join(' ')};
}
