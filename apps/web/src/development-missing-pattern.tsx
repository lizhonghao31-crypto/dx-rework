import {useState} from 'react';
import type {TechnicalArtifact} from '@dx-rework/contracts/digital-development-technical';
import type {useDevelopmentExecution} from './digital-development-execution-panel.js';
import {WorkbenchAction} from './workbench-action.js';

type Props={controller:ReturnType<typeof useDevelopmentExecution>;taskId:string;artifact:TechnicalArtifact};
export type MissingPaper={taskId:string;cutId:string;kind:'尺寸'|'文件';detail:string;artifactSetId:string;version:number};
export function RequestMissing({controller,taskId,artifact}:Props){
 const [open,setOpen]=useState(false);
 if(!open)return <WorkbenchAction type="button" onClick={()=>setOpen(true)}>缺纸样资料</WorkbenchAction>;
 return <form onSubmit={e=>{
  e.preventDefault();
  const data=new FormData(e.currentTarget);
  void controller.run('technical/request-missing',{taskId,artifactSetId:artifact.artifactSetId,version:artifact.version,
   kind:data.get('kind'),detail:data.get('detail')});
 }}><fieldset disabled={controller.busy||controller.uncertainWrite}>
  <legend>缺纸样资料</legend>
  <label>缺项<select name="kind"><option>尺寸</option><option>文件</option></select></label>
  <label>具体缺项<input name="detail" required maxLength={500} placeholder="例如 袖口 M 码"/></label>
  <WorkbenchAction variant="primary" type="submit">交原纸样师傅补齐</WorkbenchAction>
  <WorkbenchAction type="button" onClick={()=>setOpen(false)}>取消</WorkbenchAction>
 </fieldset></form>;
}
export function FillMissing({controller,taskId,artifact,request}:Props&{request:MissingPaper}){
 const table=artifact.body.baseSizeTable,files=controller.technicalUploads['纸样成果']??[];
 if(artifact.artifactSetId!==request.artifactSetId||artifact.version!==request.version)return <p role="alert">原纸样已有变化，请核对实际采用版。</p>;
 return <form onSubmit={e=>{
   e.preventDefault();
   const data=new FormData(e.currentTarget);
   void controller.run('technical/fill-missing',{taskId,artifactSetId:request.artifactSetId,version:request.version,kind:request.kind,
    ...(request.kind==='尺寸'?{name:data.get('name'),values:data.getAll('value')}:{files})});
  }}><fieldset disabled={controller.busy||controller.uncertainWrite}>
   <legend>裁板请补{request.kind} · 纸样 v{request.version}</legend><p>{request.detail}</p>
   {request.kind==='尺寸'?<>
    <label>补充部位<input name="name" required maxLength={100}/></label>
    {table.sizes.map(size=><label key={size}>{size}（{table.unit}）<input name="value" aria-label={'补充尺寸 '+size} required maxLength={32}/></label>)}
   </>:<><label>补充 PLT 原件<input type="file" multiple accept=".plt" onChange={e=>{
     const selected=Array.from(e.currentTarget.files??[]);e.currentTarget.value='';void controller.upload(selected,'纸样成果',taskId);
   }}/></label>{controller.previews.viewFor(['纸样成果'])}</>}
   <WorkbenchAction variant="primary" type="submit" disabled={request.kind==='文件'&&!files.length}>补齐并交回裁板</WorkbenchAction>
  </fieldset></form>;
}
