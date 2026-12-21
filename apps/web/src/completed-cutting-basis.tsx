import {useEffect,useState} from 'react';
import type {TechnicalArtifact} from '@dx-rework/contracts/digital-development-technical';
import type {useDevelopmentExecution} from './digital-development-execution-panel.js';
import {digitalRequest} from './digital-production-api.js';

export function CompletedCuttingBasis({controller,taskId,round}:{controller:ReturnType<typeof useDevelopmentExecution>;taskId:string;round:number}){
 const {state,base,urls}=controller;
 const refs=state?.cuttingBasis?.filter(b=>b.taskId===taskId&&b.round===round)??[];
 const ref=refs.length===1?refs[0]:null;
 const sourceId=state?.sheet.sourceId;
 const local=ref&&state?.technical?.roundNumber===round&&state.technical.artifacts.find(a=>
  a.status==='published'&&a.artifactSetId===ref.id&&a.version===ref.version&&a.scopeRef===ref.scopeRef);
 const path=ref&&!local?base+'/technical/history?'+new URLSearchParams({
  roundNumber:String(round),kind:'artifacts',scopeRef:ref.scopeRef,version:String(ref.version),
  ...(ref.inherited?{adoptedArtifactId:ref.id}:{})}):null;
 const [result,setResult]=useState<{path:string;items:TechnicalArtifact[]}>();
 useEffect(()=>{
  if(!path)return;
  const signal=new AbortController();
  void digitalRequest<{items:TechnicalArtifact[]}>(path,'GET',undefined,undefined,{signal:signal.signal})
   .then(data=>{if(!signal.signal.aborted)setResult({path,items:data.items});})
   .catch(()=>{if(!signal.signal.aborted)setResult({path,items:[]});});
  return ()=>signal.abort();
 },[path]);
 if(path&&result?.path!==path)return <p role="status">正在读取原裁板依据…</p>;
 const artifact=local||result?.items.find(a=>ref&&a.artifactSetId===ref.id&&a.version===ref.version&&a.status==='published');
 if(!ref||!artifact||!sourceId||state?.sheet.roundNumber!==round)return <p role="status">原裁板采用的纸样版本待核，请查看原记录。</p>;
 const {baseSizeTable:table,consumptionRows,pltAttachmentIds}=artifact.body;
 const owner=artifact.sourceId;
 return <section className="development-technical-summary" aria-label="原裁板依据">
  <h4>第 {round} 轮裁板 · {ref.inherited?'沿用':''}纸样 v{artifact.version}</h4>
  <p>基码 {table.baseSize} · {table.unit}</p>
  {table.measurements.map(m=><p key={m.pointId}>{m.name} · {m.values.join(' / ')}（{table.sizes.join(' / ')}）</p>)}
  {consumptionRows.map((row,i)=><p key={row.materialId}>{state.sheet.document?.materials.find(m=>m.materialId===row.materialId)?.name||'物料 '+(i+1)} · {row.consumption?row.consumption+' '+row.unit:'用量未登记'}</p>)}
  {pltAttachmentIds.map((id,i)=><p key={id}><a href={urls.apiUrl(`digital-production/sources/${owner}/development/attachments/${id}`)}>下载原 PLT {i+1}</a></p>)}
 </section>;
}
