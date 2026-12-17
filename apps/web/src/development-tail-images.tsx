import type {useDevelopmentExecution} from './digital-development-execution-panel.js';

type Controller=ReturnType<typeof useDevelopmentExecution>;
export function TailImages({controller,taskId}:{controller:Controller;taskId:string}){
 return <>
  {(['检查报告','检查图片'] as const).map(label=><div key={label}>
   <label>{label}<input aria-label={label==='检查报告'?'上传报告':'上传检查图片'} type="file" multiple disabled={controller.busy}
    accept="image/jpeg,image/png,image/webp" onChange={event=>{
     const files=Array.from(event.currentTarget.files??[]);event.currentTarget.value='';
     void controller.upload(files,'尾查照片',taskId,label==='检查报告');
    }}/></label>
   {controller.previews.viewFor([label==='检查报告'?'尾查报告':'尾查照片'])}
  </div>)}
  <p>报告和检查图片合计至少上传一张。</p>
 </>;
}

export function TailImageLinks({controller,payload}:{controller:Controller;payload:{attachmentIds?:string[];reportAttachmentIds?:string[]}}){
 const reports=new Set(payload.reportAttachmentIds);
 return <>{(['检查报告','检查图片'] as const).map(label=>{
  const ids=payload.attachmentIds?.filter(id=>reports.has(id)===(label==='检查报告'));
  return ids?.length?<div key={label}>{label} {ids.map((id,index)=><p key={id}>
   <a target="_blank" rel="noreferrer" href={controller.urls.apiUrl(`digital-production/${controller.base.replace('/execution','')}/development/attachments/${id}`)}>
    查看{label} {index+1}
   </a>
  </p>)}</div>:null;
 })}</>;
}
