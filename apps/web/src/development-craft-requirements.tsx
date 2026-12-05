import {Button} from '@astryxdesign/core/Button';
import {FileInput} from '@astryxdesign/core/FileInput';
import {Selector} from '@astryxdesign/core/Selector';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {
  developmentCraftRequirementOptions, type DevelopmentCraftRequirement, type DevelopmentDocument,
} from '@dx-rework/contracts/digital-development';
import type {ReactNode} from 'react';
import {AttachmentIdentity, type AttachmentIdentityData} from './attachment-identity.js';
import {DocumentSection} from './document-editor.js';
import {DevelopmentCraftReadout,hasDevelopmentCraftFacts} from './development-craft-entry.js';

export const DEVELOPMENT_CRAFT_FILE_TYPES='image/jpeg,image/png,image/webp,application/pdf';

export function DevelopmentReadOnlyCraft({document,viewFile,metadataPath,downloadFile}:{
 document:DevelopmentDocument;viewFile:(id:string)=>string;metadataPath:(id:string)=>string;downloadFile:(id:string)=>string;
}){
 if(!hasDevelopmentCraftFacts(document))return null;
 return <DevelopmentCraftRequirements document={document} controls={<DevelopmentCraftReadout document={document}/>}
  readonly fixedAttachments disabled draftsOnly={false} edit={()=>{}} upload={async()=>{}} viewFile={viewFile}
  metadataPath={metadataPath} downloadFile={downloadFile}/>;
}

export function DevelopmentCraftRequirements({
  document, edit, controls, chapterId, separateCraftBoards=false, readonly, fixedAttachments=false, disabled, draftsOnly, upload, viewFile, fileIdentity, metadataPath,downloadFile,
}:{document:DevelopmentDocument;edit:(patch:Partial<DevelopmentDocument>)=>void;controls?:ReactNode;chapterId?:string|undefined;separateCraftBoards?:boolean;
  readonly:boolean;fixedAttachments?:boolean;disabled:boolean;draftsOnly:boolean;
  upload:(files:File[],kind:'工艺开发板',stepKey:string)=>Promise<void>;viewFile:(id:string)=>string;
  fileIdentity?:((id:string)=>AttachmentIdentityData|undefined)|undefined;
  metadataPath?:((id:string)=>string|undefined)|undefined;
  downloadFile?:((id:string)=>string)|undefined;
}){
  const steps=developmentCraftRequirementOptions(document),boards=document.files.filter(file=>file.kind==='工艺开发板');
  return <DocumentSection id="development-craft-requirements" chapterId={chapterId} title="工艺要求">
    {controls}
    {steps.map(({key,label})=>{
      const saved=document.craftRequirements?.find(row=>row.stepKey===key);
      if(readonly&&!saved)return null;
      const row=saved??{stepKey:key,part:'',specification:'',instructions:'',attachmentIds:[]};
      const change=(patch:Partial<DevelopmentCraftRequirement>)=>{
        const next={...row,...patch};
        const requirements=document.craftRequirements??[];
        edit({craftRequirements:saved?requirements.map(item=>item===saved?next:item):[...requirements,next]});
      };
      // Only new associations are constrained; frozen associations and washing edits are retained.
      const otherBoards=separateCraftBoards&&key!=='外洗'
        ?new Set(document.craftRequirements?.filter(item=>item.stepKey!==key).flatMap(item=>item.attachmentIds)):null;
      const availableBoards=boards.filter(file=>!row.attachmentIds.includes(file.attachmentId)&&!otherBoards?.has(file.attachmentId));
      return <fieldset key={key} className="development-craft-requirement">
        <legend>{label}</legend>
        {draftsOnly&&key!=='外洗'&&<p>对应师傅：待分派</p>}
        {key==='外洗'?null:readonly?<dl><dt>部位</dt><dd>{row.part||'—'}</dd><dt>规格 / 效果</dt><dd>{row.specification||'—'}</dd>
          <dt>制作说明</dt><dd>{row.instructions||'—'}</dd></dl>:
          <div className="development-craft-requirement-fields">
            <TextInput label={`${label}部位`} size="sm" value={row.part} ref={input=>{if(input)input.maxLength=100;}}
              isDisabled={disabled} onChange={part=>change({part})}/>
            <TextInput label={`${label}规格 / 效果`} size="sm" value={row.specification} ref={input=>{if(input)input.maxLength=100;}}
              isDisabled={disabled} onChange={specification=>change({specification})}/>
            <TextArea label={`${label}制作说明`} value={row.instructions} maxLength={1000} isDisabled={disabled} onChange={instructions=>change({instructions})}/>
          </div>}
        {row.attachmentIds.length>0&&<ul className="development-craft-attachments">{row.attachmentIds.map((id,index)=>{
          const file=fileIdentity?.(id), labelText=`${label}附件 ${index+1}`, url=viewFile(id);
          return <li key={id}>
            {url&&<a href={url} target="_blank" rel="noreferrer" aria-label={`查看${labelText}原件`}>
              {(!file||file.mimeType.startsWith('image/'))&&<img src={url} alt="" onError={event=>{event.currentTarget.hidden=true;}}/>}
              查看原件
            </a>}
            <AttachmentIdentity label={labelText} local={file} metadataPath={metadataPath?.(id)} directName={Boolean(downloadFile)}/>
            {downloadFile&&<a href={downloadFile(id)}>下载原附件</a>}
            {!readonly&&!fixedAttachments&&<Button label="解除本项引用" variant="ghost" size="sm" type="button" isDisabled={disabled}
              onClick={()=>change({attachmentIds:row.attachmentIds.filter(other=>other!==id)})}/>}
          </li>;
        })}</ul>}
        {!readonly&&!fixedAttachments&&<div className="development-craft-attachment-actions">
          <FileInput label={`添加${label}图片或文件`} value={null} isMultiple accept={DEVELOPMENT_CRAFT_FILE_TYPES}
            isDisabled={disabled||document.files.length>=30} onChange={files=>{if(files)void upload(Array.isArray(files)?files:[files],'工艺开发板',key);}}/>
          {availableBoards.length>0&&<Selector label={`${label}引用已有工艺开发板`} placeholder="选择本版附件"
            size="sm" value="" isDisabled={disabled} options={availableBoards.map(file=>({
              value:file.attachmentId,label:fileIdentity?.(file.attachmentId)?.filename??`工艺开发板 ${boards.indexOf(file)+1}`,
            }))} onChange={id=>{
              if(availableBoards.some(file=>file.attachmentId===id))change({attachmentIds:[...row.attachmentIds,id]});
            }}/>}
        </div>}
      </fieldset>;
    })}
  </DocumentSection>;
}
