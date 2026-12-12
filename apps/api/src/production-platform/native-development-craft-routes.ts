import {nativeSpecialCraftInput,type NativeDevelopmentCraftCatalog} from "./native-development-craft-catalog.js";
import type {FastifyInstance,FastifyRequest} from "fastify";
import {z} from "zod";
import type {TrustedActorContext} from "../tools/repositories.js";
import type {AttachmentService} from "../tools/attachments.js";
import {ApplicationError} from "../platform/errors.js";
import {nativeWashAssignmentInput,craftWorkInput,craftConfirmInput,craftReceiveInput,craftReworkInput,craftQuotationInput,craftDecisionInput,craftPhotoInput,
 type NativeDevelopmentCraftService} from "./native-development-craft-service.js";

export function registerNativeDevelopmentCraftRoutes(app:FastifyInstance,service:NativeDevelopmentCraftService,files:AttachmentService,catalog:NativeDevelopmentCraftCatalog,
 actor:(request:FastifyRequest,capability?:string)=>Promise<TrustedActorContext>){
 const source="/digital-production/sources/:sourceId";
 const execution=source+"/execution";
 const quote="/digital-production/source/:sourceId/quotation/secondary-craft/:rowId";
 const parse=<T>(schema:z.ZodType<T>,raw:unknown):T=>{
  const result=schema.safeParse(raw);
  if(!result.success)throw new ApplicationError("VALIDATION_ERROR",result.error.issues[0]?.message??"请核对原工艺资料",400);
  return result.data;
 };
 const sourceId=(request:FastifyRequest)=>parse(z.object({sourceId:z.uuid()}),request.params).sourceId;
 const rowId=(request:FastifyRequest)=>parse(z.object({rowId:z.uuid()}),request.params).rowId;
 const taskId=(request:FastifyRequest)=>parse(z.object({taskId:z.uuid()}),request.params).taskId;
 const key=(request:FastifyRequest)=>typeof request.headers["idempotency-key"]==="string"?request.headers["idempotency-key"]:"";
 const who=(request:FastifyRequest)=>actor(request,"todo:view");
 const catalogPath="/digital-production/special-craft-library";
 app.get(catalogPath,async(request,reply)=>{
  reply.header("cache-control","private, no-store");
  return catalog.list(await who(request));
 });
 app.get(catalogPath+"/choices",async(request,reply)=>{
  reply.header("cache-control","private, no-store");
  return catalog.list(await who(request),true);
 });
 app.post(catalogPath,async request=>catalog.save(await who(request),parse(nativeSpecialCraftInput,request.body),key(request)));
 app.get("/digital-production/source/:sourceId/quotation/washing-assignment",async(request,reply)=>{
  reply.header("cache-control","private, no-store");
  return service.washAssignment(await who(request),sourceId(request));
 });
 app.put("/digital-production/source/:sourceId/quotation/washing-assignment",async request=>
  service.setWashAssignment(await who(request),sourceId(request),parse(nativeWashAssignmentInput,request.body),key(request)));
 app.get(execution+"/craft-tasks/:taskId",async(request,reply)=>{
  reply.header("cache-control","private, no-store");
  return service.read(await who(request),sourceId(request),taskId(request));
 });
 app.post(execution+"/craft-tasks/complete",async request=>service.complete(await who(request),sourceId(request),parse(craftWorkInput,request.body),key(request)));
 app.post(execution+"/craft-samples/confirm",async request=>service.confirm(await who(request),sourceId(request),parse(craftConfirmInput,request.body),key(request)));
 app.post(execution+"/craft-samples/receive",async request=>service.receive(await who(request),sourceId(request),parse(craftReceiveInput,request.body),key(request)));
 app.post(execution+"/craft-reworks/:attemptId/keep-price",async request=>{
  const attempt=parse(z.object({attemptId:z.uuid()}),request.params).attemptId;
  const {expectedVersion}=parse(z.object({expectedVersion:z.number().int().nonnegative()}).strict(),request.body);
  return service.restore(await who(request),sourceId(request),attempt,expectedVersion,key(request));
 });
 app.post(execution+"/craft-reworks",async request=>service.start(await who(request),sourceId(request),parse(craftReworkInput,request.body),key(request)));
 app.post(execution+"/craft-upload-intents",async request=>{
  const trusted=await who(request),{taskId,stepId,...photo}=parse(craftPhotoInput,request.body);
  return files.createDevelopmentPhotoUploadIntent(trusted,photo,service.uploadScope(trusted,sourceId(request),stepId,taskId));
 });
 app.post(execution+"/craft-uploads/:attachmentId/finalize",async request=>{
  const trusted=await who(request),{taskId,stepId}=parse(z.object({taskId:z.uuid(),stepId:z.uuid()}).strict(),request.body);
  const id=parse(z.object({attachmentId:z.uuid()}),request.params).attachmentId;
  return files.finalize(trusted,id,service.uploadScope(trusted,sourceId(request),stepId,taskId));
 });
 app.get(execution+"/craft-tasks/:taskId/references/:attachmentId",async(request,reply)=>{
  const trusted=await who(request),source=sourceId(request);
  const {attachmentId}=parse(z.object({attachmentId:z.uuid()}),request.params);
  await service.readReference(trusted,source,taskId(request),attachmentId);
  const grant=await files.createDownloadIntent(trusted,attachmentId,async row=>row.entityType==="digital_development"&&
    row.entityId===source,"inline",undefined,{requireBound:true});
  return reply.header("cache-control","private, no-store").redirect(grant.downloadUrl);
 });
 app.get(execution+"/craft-samples/:sampleId/photos/:attachmentId",async(request,reply)=>{
  const trusted=await who(request),source=sourceId(request),{sampleId,attachmentId}=parse(z.object({sampleId:z.uuid(),attachmentId:z.uuid()}),request.params);
  const {taskId}=parse(z.object({taskId:z.uuid()}).strict(),request.query);
  await service.readPhoto(trusted,source,taskId,sampleId,attachmentId);
  const grant=await files.createDownloadIntent(trusted,attachmentId,async row=>row.entityType==="digital_development"&&row.entityId===source&&
    ["image/jpeg","image/png","image/webp"].includes(row.mimeType),"inline",undefined,{requireBound:true});
  return reply.header("cache-control","private, no-store").redirect(grant.downloadUrl);
 });
 app.get(quote,async(request,reply)=>{
  const {attempt}=parse(z.object({attempt:z.uuid().optional()}).strict(),request.query);
  reply.header("cache-control","private, no-store");
  return service.quotation(await who(request),sourceId(request),rowId(request),attempt);
 });
 app.put(quote+"/draft",async request=>service.quote(await who(request),sourceId(request),rowId(request),"draft",parse(craftQuotationInput,request.body),key(request)));
 app.post(quote+"/submit",async request=>service.quote(await who(request),sourceId(request),rowId(request),"submit",parse(craftQuotationInput,request.body),key(request)));
 app.post(quote+"/decision",async request=>service.decide(await who(request),sourceId(request),rowId(request),parse(craftDecisionInput,request.body),key(request)));
}
