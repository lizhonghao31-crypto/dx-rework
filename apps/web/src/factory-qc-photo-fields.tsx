import {useRef} from 'react';
import {Button} from '@dx-rework/ui';
import type {FactoryReturnQcPhotoScope} from '@dx-rework/contracts/factory-flow';

export const factoryQcPhotoKey=(scope:FactoryReturnQcPhotoScope)=>JSON.stringify([scope.preparationId,scope.stepRef,scope.returnFactId,scope.lineId]);
type Preview={attachmentId:string;url:string};
export type FactoryQcPhotoControls={
 upload(scope:FactoryReturnQcPhotoScope,files:File[]):Promise<void>;
 images:Record<string,string[]>;previews:Record<string,Preview[]>;failedUploads:Record<string,File[]>;
 uploading:Record<string,boolean>;uploadErrors:Record<string,string>;invalidPhotos:Record<string,string>;
 removePendingPhoto(key:string,id:string):void;clearFailed(key:string):void;
};
export function FactoryQcPhotoFields({scope,controls,label='检查照片（可选）',disabled=false,previewAlt}:{scope:FactoryReturnQcPhotoScope;controls:FactoryQcPhotoControls;label?:string;disabled?:boolean;previewAlt?:(index:number)=>string}){
 const input=useRef<HTMLInputElement>(null);
 const key=factoryQcPhotoKey(scope),busy=disabled||Boolean(controls.uploading[key]),failed=controls.failedUploads[key]??[];
 return <div>
  <span>{label}</span> <Button type="button" variant="secondary" disabled={busy} onClick={()=>input.current?.click()}>选择照片</Button>
  <input ref={input} hidden aria-label={label} type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={event=>{
   const files=Array.from(event.currentTarget.files??[]);event.currentTarget.value='';void controls.upload(scope,files);
  }}/>
  {controls.uploading[key]&&<p role="status">正在上传本行检查照片…</p>}
  {controls.uploadErrors[key]&&<p role="alert">{controls.uploadErrors[key]}</p>}
  {failed.length>0&&<div>
   <Button type="button" disabled={busy} onClick={()=>void controls.upload(scope,failed)}>重试未上传图片（{failed.length}张）</Button>
   <Button type="button" disabled={busy} onClick={()=>controls.clearFailed(key)}>移除失败图片</Button>
  </div>}
  <div className="factory-qc-images">{controls.previews[key]?.map((photo,index)=><div key={photo.attachmentId}>
   <a href={photo.url} target="_blank" rel="noreferrer"><img src={photo.url} alt={previewAlt?.(index)??'待提交的检查照片'}/></a>
   {controls.invalidPhotos[photo.attachmentId]&&<p role="alert">{controls.invalidPhotos[photo.attachmentId]}</p>}
   <Button type="button" disabled={busy} variant="secondary" onClick={()=>controls.removePendingPhoto(key,photo.attachmentId)}>{`移除本次图片 ${index+1}`}</Button>
  </div>)}</div>
 </div>;
}
