import {z} from 'zod';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import {CreateUploadIntentSchema} from '@dx-rework/contracts';
import {GarmentInspectionSchema} from '@dx-rework/contracts/production-readiness';
import type {TrustedActorContext} from '../tools/repositories.js';
import type {AttachmentService} from '../tools/attachments.js';
import {ApplicationError} from '../platform/errors.js';
import type {GarmentInspectionService} from './garment-inspection-service.js';

export function registerGarmentInspectionRoutes(app:FastifyInstance,actor:(request:FastifyRequest)=>Promise<TrustedActorContext>,
 service:GarmentInspectionService,attachments:AttachmentService|undefined){
 const base='/digital-production/quality/garment/receipts/:receiptId',photo=base+'/:quantityVersion';
 const parse=<T>(schema:z.ZodType<T>,value:unknown):T=>{
  const parsed=schema.safeParse(value);
  if(!parsed.success)throw new ApplicationError('VALIDATION_ERROR','请核对本笔收货、检查报告及检查结论',400);
  return parsed.data;
 };
 const id=(request:FastifyRequest,key='receiptId')=>parse(z.uuid(),(request.params as Record<string,unknown>)[key]);
 app.get(base,async(request,reply)=>{
  reply.header('cache-control','private, no-store');
  return service.detail(await actor(request),id(request));
 });
 app.post(base,async request=>service.record(await actor(request),id(request),parse(GarmentInspectionSchema,request.body),
  typeof request.headers['idempotency-key']==='string'?request.headers['idempotency-key']:''));
 if(!attachments)return;
 app.post(photo+'/upload-intents',async request=>{
  const trusted=await actor(request);
  await service.authorizeUpload(trusted,id(request),id(request,'quantityVersion'));
  const input=parse(CreateUploadIntentSchema,request.body);
  if(!['image/jpeg','image/png','image/webp'].includes(input.mimeType))throw new ApplicationError('VALIDATION_ERROR','检查报告仅支持 JPG、PNG、WebP',400);
  return attachments.createUploadIntent(trusted,input);
 });
 app.post(photo+'/attachments/:attachmentId/finalize',async request=>{
  const trusted=await actor(request);
  await service.authorizeUpload(trusted,id(request),id(request,'quantityVersion'));
  return attachments.finalize(trusted,id(request,'attachmentId'));
 });
 for(const kind of ['style','history'] as const){
  app.get(kind==='style'?base+'/style/:attachmentId':photo+'/history/:eventId/attachments/:attachmentId',async(request,reply)=>{
   const trusted=await actor(request),receiptId=id(request),image=id(request,'attachmentId');
   const allowed=()=>kind==='style'?service.canReadStyle(trusted,receiptId,image)
      :service.canReadReport(trusted,receiptId,id(request,'quantityVersion'),id(request,'eventId'),image);
   if(!await allowed())throw new ApplicationError('NOT_FOUND','图片不可查看',404);
   const grant=await attachments.createDownloadIntent(trusted,image,allowed,'inline');
   reply.header('cache-control','private, no-store');return reply.redirect(grant.downloadUrl);
  });
 }
}
