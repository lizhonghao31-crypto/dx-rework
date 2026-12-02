import sharp from 'sharp';
import type {DevelopmentPublishedVersion} from '@dx-rework/contracts/digital-development';
import {ApplicationError} from '../platform/errors.js';
import type {TrustedActorContext} from '../tools/repositories.js';
import type {AttachmentService} from '../tools/attachments.js';
import type {DigitalDevelopmentService} from './development-service.js';
import {developmentFullPdfName,developmentPdfFileLabel,renderDevelopmentFullPdf,type DevelopmentPdfAsset} from './development-full-pdf.js';

const MAX_IMAGES_BYTES=64*1024*1024;
const MAX_DECODED_PIXELS=64_000_000;
const MAX_IMAGE_PIXELS=24_000_000;
const MAX_ACTIVE_PDFS=2;

type PublishedRef={sourceId:string;round:number;documentVersion:number};
/** A read-only, exact-version export. Locks are released by publishedVersion
 * before loading private files or doing CPU work. */
export class DevelopmentFullPdfService {
 private active=0;
 constructor(private readonly development:DigitalDevelopmentService,private readonly attachments:AttachmentService,private readonly apiPath:string){}
 async basis(actor:TrustedActorContext,ref:PublishedRef){
  return this.development.publishedVersion(actor,ref.sourceId,ref.round,ref.documentVersion);
 }
 async create(actor:TrustedActorContext,ref:PublishedRef,requestSignal?:AbortSignal){
  const exact=await this.basis(actor,ref);
  if(this.active>=MAX_ACTIVE_PDFS)throw new ApplicationError('DEVELOPMENT_PDF_BUSY','正在生成其他开发单，请稍后重试。',503);
  this.active++;
  try{
   const timeout=AbortSignal.timeout(25_000);
   const signal=requestSignal?AbortSignal.any([timeout,requestSignal]):timeout;
   const assets=await this.assets(actor,ref,exact,signal);
   const bytes=await renderDevelopmentFullPdf(exact,assets,signal);
   signal.throwIfAborted();
   if(bytes.length>MAX_IMAGES_BYTES)throw this.tooLarge();
   return {bytes,filename:developmentFullPdfName(exact)};
  }catch(error){
   if(error instanceof ApplicationError)throw error;
   throw new ApplicationError('DEVELOPMENT_PDF_UNAVAILABLE',`第 ${ref.round} 轮 v${ref.documentVersion} 完整版暂未生成。请检查原附件或稍后重试。`,503);
  }finally{this.active--;}
 }
 private tooLarge(){
  return new ApplicationError('DEVELOPMENT_PDF_LIMIT','所选版本的原件或成品超过一次 PDF 的处理容量，未生成文件。',422);
 }
 private async assets(actor:TrustedActorContext,ref:PublishedRef,exact:DevelopmentPublishedVersion,signal:AbortSignal){
  const all=new Map<string,DevelopmentPdfAsset>();
  let total=0,pixels=0;
  for(const file of exact.document.files){
   const {attachmentId,kind}=file;
   let name='';
   try{
    const asset=await this.attachments.readDevelopmentPdfAttachment(attachmentId,
     async row=>{
      const allowed=await this.development.canDownloadVersion(actor,ref.sourceId,ref.round,ref.documentVersion,row.attachmentId);
      if(allowed)name=developmentPdfFileLabel(row.filename);
      return allowed;
     },signal);
    if(!asset.bytes){
     if(kind==='款图'||kind==='局部图')throw Error('Expected a selected original image');
     all.set(attachmentId,{filename:name,href:`${this.apiPath}/digital-production/sources/${ref.sourceId}/development/versions/${ref.documentVersion}/attachments/${attachmentId}/download?round=${ref.round}`});
     continue;
    }
    total+=asset.bytes.length;
    if(total>MAX_IMAGES_BYTES)throw this.tooLarge();
    const image=sharp(asset.bytes,{limitInputPixels:MAX_IMAGE_PIXELS,failOn:'error'});
    const meta=await image.metadata();
    if(!meta.width||!meta.height)throw Error('Image dimensions missing');
    pixels+=meta.width*meta.height;
    if(pixels>MAX_DECODED_PIXELS)throw this.tooLarge();
    signal.throwIfAborted();
    const {data:bytes,info}=await image.autoOrient().png().toBuffer({resolveWithObject:true});
    signal.throwIfAborted();
    total+=bytes.length;
    if(total>MAX_IMAGES_BYTES)throw this.tooLarge();
    all.set(attachmentId,{filename:name,bytes,width:info.width,height:info.height});
   }catch(error){
    if(error instanceof ApplicationError&&error.code==='DEVELOPMENT_PDF_LIMIT')throw error;
    throw new ApplicationError('DEVELOPMENT_PDF_FILE_UNAVAILABLE',
     `第 ${ref.round} 轮 v${ref.documentVersion} 的${kind}${name?'「'+name+'」':''}读取失败。请检查原附件后重试。`,422);
   }
  }
  return all;
 }
}
