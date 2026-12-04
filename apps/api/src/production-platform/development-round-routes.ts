import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {CreateUploadIntentSchema} from '@dx-rework/contracts';
import {SaveDevelopmentRevisionSchema,RebaseDevelopmentBoardRevisionSchema,PublishDevelopmentRevisionSchema} from '@dx-rework/contracts/digital-development-rounds';
import {businessActor} from '../access/business-authority.js';
import {ApplicationError} from '../platform/errors.js';
import type {DigitalIdentityDependencies} from './identity-routes.js';
import type {DevelopmentRoundService} from './development-round-service.js';
import {boardBriefAttachmentEntity} from './development-workbench-board-brief.js';
export function registerDevelopmentRoundRoutes(app:FastifyInstance,dependencies:DigitalIdentityDependencies,service:DevelopmentRoundService){
 const parse=<T>(schema:z.ZodType<T>,input:unknown):T=>{const result=schema.safeParse(input);if(!result.success)throw new ApplicationError('VALIDATION_ERROR',result.error.issues[0]?.message??'请检查复版资料',400);return result.data;};
 const actor=async(request:FastifyRequest)=>{const token=request.headers.cookie?.split(';').map(v=>v.trim()).find(v=>v.startsWith('dx_rework_session='))?.slice(18);return businessActor(dependencies.root,await dependencies.authenticate(token),request.id,'digital_production:view');};
 const id=(request:FastifyRequest)=>parse(z.string().uuid(),(request.params as {sourceId:string}).sourceId);
 const key=(request:FastifyRequest)=>typeof request.headers['idempotency-key']==='string'?request.headers['idempotency-key']:'';
 const base='/digital-production/sources/:sourceId/development';
 app.get(`${base}/rounds`,async request=>service.read(await actor(request),id(request)));
 app.put(`${base}/round-draft`,async request=>{
  const input=parse(z.union([SaveDevelopmentRevisionSchema,RebaseDevelopmentBoardRevisionSchema]),request.body),trusted=await actor(request),sourceId=id(request);
  return 'revision' in input?service.save(trusted,sourceId,input,key(request)):service.rebaseBoardDraft(trusted,sourceId,input,key(request));
 });
 app.post(`${base}/round-publish`,async request=>service.publish(await actor(request),id(request),parse(PublishDevelopmentRevisionSchema,request.body),key(request)));
 const taskQuery=z.object({taskId:z.string().uuid()}).strict();
 const round=(request:FastifyRequest)=>parse(z.coerce.number().int().positive().max(2147483647),(request.params as {round:string}).round);
 const taskBasis=`${base}/rounds/:round/board-basis`;
 app.get(taskBasis,async(request,reply)=>{
  reply.header('cache-control','private, no-store');
  return service.boardTask(await actor(request),id(request),round(request),parse(taskQuery,request.query).taskId);
 });
 const attachments=dependencies.developmentAttachments;
 if(attachments){
  app.post(`${base}/board-brief/uploads`,async request=>{
   const trusted=await actor(request),{basisVersion,file}=parse(z.object({
    basisVersion:z.number().int().positive(),file:CreateUploadIntentSchema.refine(v=>['image/jpeg','image/png','image/webp'].includes(v.mimeType),'复版说明请上传图片'),
   }).strict(),request.body);
   const sourceId=id(request);
   return service.createBoardUpload(trusted,sourceId,key(request),basisVersion,file,()=>attachments.createUploadIntent(trusted,file,undefined,async(client,attachmentId)=>{
    await client.query('UPDATE attachments SET entity_type=$2,entity_id=$3 WHERE attachment_id=$1',[attachmentId,boardBriefAttachmentEntity,sourceId]);
   }));
  });
  app.get(`${base}/board-brief/uploads/:attachmentId`,async(request,reply)=>{
   const trusted=await actor(request),sourceId=id(request);
   const attachmentId=parse(z.string().uuid(),(request.params as {attachmentId:string}).attachmentId);
   if(!await service.canReadBoardDraftUpload(trusted,sourceId,attachmentId))
    throw new ApplicationError('NOT_FOUND','此原件不属于当前复版草稿，或尚未就绪',404);
   const grant=await attachments.createDownloadIntent(trusted,attachmentId,async row=>row.entityType===boardBriefAttachmentEntity&&row.entityId===sourceId,'inline');
   return reply.header('cache-control','private, no-store').redirect(grant.downloadUrl);
  });
  app.get(`${taskBasis}/attachments/:attachmentId`,async(request,reply)=>{
   const trusted=await actor(request),sourceId=id(request),taskId=parse(taskQuery,request.query).taskId;
   const attachmentId=parse(z.string().uuid(),(request.params as {attachmentId:string}).attachmentId);
   const {basis}=await service.boardTask(trusted,sourceId,round(request),taskId);
   const file=basis?.images.find(file=>file.attachmentId===attachmentId&&file.ready);
   if(!file)
    throw new ApplicationError('NOT_FOUND','此原件不属于本任务已发布的修改依据，或尚未就绪',404);
   const grant=await attachments.createDownloadIntent(trusted,attachmentId,async row=>row.entityType===(file.source==='本轮上传'?boardBriefAttachmentEntity:'digital_development')&&row.entityId===sourceId,'inline');
   return reply.header('cache-control','private, no-store').redirect(grant.downloadUrl);
  });
 }
}
