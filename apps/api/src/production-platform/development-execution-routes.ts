import {DevelopmentExternalPatternSchema,ReopenDevelopmentMaterialsSchema,SaveMaterialVerificationSchema} from "@dx-rework/contracts/digital-development-execution";
import {ConfirmDevelopmentCraftSampleSchema,KeepDevelopmentCraftPriceSchema,ReceiveDevelopmentCraftSampleSchema,StartDevelopmentCraftReworkBatchSchema,StartDevelopmentCraftReworkSchema} from '@dx-rework/contracts/digital-development-execution';
import type {FastifyInstance,FastifyRequest} from "fastify";
import {z} from "zod";
import {DevelopmentArrangementSchema,DevelopmentExecutionTransferSchema} from "@dx-rework/contracts/development-arrangement";
import QRCode from "qrcode";
import {CreateUploadIntentSchema} from "@dx-rework/contracts";
import {DevelopmentRouteActionSchema,DevelopmentPatternOrderSchema,DevelopmentCustomerSampleSchema,DevelopmentDispatchSchema,DevelopmentCheckSchema,DevelopmentWorkSchema,DevelopmentFabricReportSchema,DevelopmentFabricDecisionSchema} from "@dx-rework/contracts/digital-development-execution";
import {businessActor} from "../access/business-authority.js";
import {ApplicationError} from "../platform/errors.js";
import type {AttachmentService} from "../tools/attachments.js";
import type {DigitalIdentityDependencies} from "./identity-routes.js";
import type {DevelopmentExecutionService} from "./development-execution-service.js";
import {SavePatternUsagesSchema,SavePatternSizesSchema,SaveTechnicalArtifactSchema,RecordFinalCommentSchema,SupplementCommentTimeSchema,CompletePositionSchema,TechnicalPlotUploadSchema,DEVELOPMENT_UPLOAD_PURPOSES,DEVELOPMENT_PURPOSE_TASK_KIND,DevelopmentUrgentRequestSchema,SavePreparationBasisSchema,DevelopmentCycleDraftSchema,DevelopmentCyclePublishSchema,SaveTechnicalTemplateSchema,ExternalPaperIntervalSchema,DevelopmentPatchDecisionSchema,CompleteDevelopmentPatchSchema} from '@dx-rework/contracts/digital-development-technical';
export function registerDevelopmentExecutionRoutes(app:FastifyInstance,dependencies:DigitalIdentityDependencies,service:DevelopmentExecutionService,attachments:AttachmentService){
  const parse=<T>(schema:z.ZodType<T>,input:unknown):T=>{const result=schema.safeParse(input);if(!result.success)throw new ApplicationError("VALIDATION_ERROR",result.error.issues[0]?.message??"请检查办理资料",400);return result.data;};
  const actor=async(request:FastifyRequest)=>{const token=request.headers.cookie?.split(";").map(v=>v.trim()).find(v=>v.startsWith("dx_rework_session="))?.slice(18);return businessActor(dependencies.root,await dependencies.authenticate(token),request.id,"digital_production:view");};
  const id=(request:FastifyRequest,name="sourceId")=>parse(z.string().uuid(),(request.params as Record<string,unknown>)[name]);
  const key=(request:FastifyRequest)=>typeof request.headers["idempotency-key"]==="string"?request.headers["idempotency-key"]:"";
  const base="/digital-production/sources/:sourceId/execution";
  const technical=service.technicalEvidenceService();
  app.get(`${base}/technical`,async request=>{const query=parse(z.object({roundNumber:z.coerce.number().int().positive().optional(),scopeRef:z.string().trim().min(1).max(100).default('整款')}).strict(),request.query);return technical.read(await actor(request),id(request),query.roundNumber,query.scopeRef);});
  app.post(`${base}/technical/sizes`,async request=>technical.saveSizes(await actor(request),id(request),parse(SavePatternSizesSchema,request.body),key(request)));
  app.post(`${base}/technical/usages`,async request=>technical.saveUsages(await actor(request),id(request),parse(SavePatternUsagesSchema,request.body),key(request)));
  app.post(`${base}/technical/artifacts`,async request=>technical.saveArtifact(await actor(request),id(request),parse(SaveTechnicalArtifactSchema,request.body),key(request)));
  app.post(`${base}/technical/comment-time`,async request=>technical.supplementCommentTime(await actor(request),id(request),parse(SupplementCommentTimeSchema,request.body),key(request)));
  app.post(`${base}/technical/comments`,async request=>technical.recordComment(await actor(request),id(request),parse(RecordFinalCommentSchema,request.body),key(request)));
  app.post(`${base}/technical/size-review`,async request=>{await actor(request);throw new ApplicationError('SIZE_REVIEW_RETIRED','原尺寸复核已停用，需要调整时请直接保存本轮尺寸表',410);});
  app.post(`${base}/technical/external-paper-interval`,async request=>technical.externalPaperInterval(await actor(request),id(request),parse(ExternalPaperIntervalSchema,request.body),key(request)));
  app.post(`${base}/technical/position`,async request=>technical.completePosition(await actor(request),id(request),parse(CompletePositionSchema,request.body),key(request)));
  app.post(`${base}/technical/urgent`,async request=>technical.urgent(await actor(request),id(request),parse(DevelopmentUrgentRequestSchema,request.body),key(request)));
  app.post(`${base}/technical/preparation-basis`,async request=>technical.savePreparationBasis(await actor(request),id(request),parse(SavePreparationBasisSchema,request.body),key(request)));
  app.post(`${base}/technical/resume-patch`,async request=>technical.resumePatch(await actor(request),id(request),parse(z.object({issueId:z.string().uuid()}).strict(),request.body).issueId,key(request)));
  app.post(`${base}/technical/patch-decision`,async request=>technical.decidePatch(await actor(request),id(request),parse(DevelopmentPatchDecisionSchema,request.body),key(request)));
  app.post(`${base}/technical/patch-complete`,async request=>technical.completePatch(await actor(request),id(request),parse(CompleteDevelopmentPatchSchema,request.body),key(request)));
  app.get(`${base}/technical/history`,async request=>technical.history(await actor(request),id(request),parse(z.object({roundNumber:z.coerce.number().int().positive(),scopeRef:z.string().trim().min(1).max(100).default('整款'),kind:z.enum(['artifacts','comments']),beforeVersion:z.coerce.number().int().positive().max(2147483647).optional(),version:z.coerce.number().int().positive().max(2147483647).optional(),view:z.literal('directory').optional(),adoptedArtifactId:z.string().uuid().optional()}).strict().refine(v=>!(v.version&&v.beforeVersion),'指定版本与分页游标不能同时使用').refine(v=>!v.adoptedArtifactId||(v.kind==='artifacts'&&v.version!==undefined),'沿用成果须指定原关联版本'),request.query)));
  const settings=technical.settingsService(),settingsBase='/digital-production/development-technical-settings';
  app.get(settingsBase,async request=>settings.read(await actor(request),parse(z.object({version:z.coerce.number().int().positive().optional()}).strict(),request.query).version));
  app.post(`${settingsBase}/preview`,async request=>settings.preview(await actor(request),parse(DevelopmentCycleDraftSchema,request.body)));
  app.post(`${settingsBase}/publish`,async request=>settings.publish(await actor(request),parse(DevelopmentCyclePublishSchema,request.body),key(request)));
  app.get('/digital-production/technical-size-templates',async request=>settings.templates(await actor(request),parse(z.object({customerCode:z.string().trim().min(1).max(30).optional()}).strict(),request.query).customerCode));
  app.get('/digital-production/technical-size-templates/:templateId/versions/:version',async(request,reply)=>{reply.header('cache-control','no-store');const params=parse(z.object({templateId:z.string().uuid(),version:z.coerce.number().int().positive().max(2147483647)}).strict(),request.params);return settings.templateVersion(await actor(request),params.templateId,params.version);});
  app.post('/digital-production/technical-size-templates',async request=>settings.saveTemplate(await actor(request),parse(SaveTechnicalTemplateSchema,request.body),key(request)));
  app.get(base,async request=>({...await service.read(await actor(request),id(request)),qrAvailable:Boolean(dependencies.developmentQrBase)}));
  app.put(`${base}/dispatch`,async request=>service.dispatch(await actor(request),id(request),parse(DevelopmentDispatchSchema,request.body),key(request)));
  app.put(`${base}/arrangement`,async request=>service.arrange(await actor(request),id(request),parse(DevelopmentArrangementSchema,request.body),key(request)));
  app.put(`${base}/fixed-cutting`,async request=>service.configureFixedCutting(await actor(request),id(request),parse(z.object({expectedVersion:z.number().int().nonnegative(),assigneeId:z.string().uuid(),reason:z.string().trim().min(1).max(1000)}).strict(),request.body),key(request)));
  app.get(`${base}/native-execution`,async request=>service.readNativeExecution(await actor(request),id(request)));
  app.post(`${base}/transfer-execution`,async request=>service.transferExecution(await actor(request),id(request),parse(DevelopmentExecutionTransferSchema,request.body),key(request)));
  app.get(`${base}/transfer-execution/receipt`,async request=>service.transferExecutionReceipt(await actor(request),id(request),parse(z.object({key:z.string().min(1).max(128)}).strict(),request.query).key));
  app.post(`${base}/material-verification`,async request=>service.saveMaterials(await actor(request),id(request),parse(SaveMaterialVerificationSchema,request.body),key(request)));
  app.post(`${base}/check`,async request=>service.check(await actor(request),id(request),parse(DevelopmentCheckSchema,request.body),key(request)));
  app.post(`${base}/supplement-check`,async request=>service.supplementCheck(await actor(request),id(request),parse(z.object({taskId:z.string().uuid()}).strict(),request.body).taskId,key(request)));
  app.post(`${base}/reopen-materials`,async request=>service.reopenMaterials(await actor(request),id(request),parse(ReopenDevelopmentMaterialsSchema,request.body),key(request)));
  app.post(`${base}/resubmit`,async request=>service.resubmit(await actor(request),id(request),parse(z.object({taskId:z.string().uuid()}).strict(),request.body).taskId,key(request)));
  app.post(`${base}/complete`,async request=>service.complete(await actor(request),id(request),parse(DevelopmentWorkSchema,request.body),key(request)));
  app.post(`${base}/send-washing`,async request=>{const input=parse(z.object({taskId:z.string().uuid(),note:z.string().trim().max(2000)}).strict(),request.body);return service.sendWashing(await actor(request),id(request),input.taskId,input.note,key(request));});
  app.post(`${base}/route`,async request=>service.route(await actor(request),id(request),parse(DevelopmentRouteActionSchema,request.body),key(request)));
  app.post(`${base}/craft-reworks`,async request=>{
    const input=parse(z.union([StartDevelopmentCraftReworkSchema,StartDevelopmentCraftReworkBatchSchema]),request.body),trusted=await actor(request);
    return 'samples' in input?service.startCraftReworkBatch(trusted,id(request),input,key(request)):service.startCraftRework(trusted,id(request),input,key(request));
  });
  app.post(`${base}/craft-reworks/:reworkId/keep-price`,async request=>service.keepCraftPrice(await actor(request),id(request),id(request,'reworkId'),parse(KeepDevelopmentCraftPriceSchema,request.body).expectedVersion,key(request)));
  app.post(`${base}/craft-samples/confirm`,async request=>service.confirmCraftSample(await actor(request),id(request),parse(ConfirmDevelopmentCraftSampleSchema,request.body),key(request)));
  app.post(`${base}/craft-samples/receive`,async request=>service.receiveCraftReworkSample(await actor(request),id(request),parse(ReceiveDevelopmentCraftSampleSchema,request.body),key(request)));
  app.get(`${base}/craft-samples/:sampleId/photos/:attachmentId`,async(request,reply)=>{
    const trusted=await actor(request),sourceId=id(request),attachmentId=id(request,'attachmentId'),sampleId=id(request,'sampleId');
    const snapshot=await service.read(trusted,sourceId);
    if(!snapshot.trialPhotos?.some(item=>item.taskId===sampleId&&item.photoIds.includes(attachmentId))&&
       !snapshot.craftHandling?.some(item=>item.sampleFactId===sampleId&&item.photoIds.includes(attachmentId)))throw new ApplicationError('NOT_FOUND','本道没有这张可查看的回样照片',404);
    const grant=await attachments.createDownloadIntent(trusted,attachmentId,async file=>
      file.entityType==='digital_development'&&file.entityId===sourceId&&['image/jpeg','image/png','image/webp'].includes(file.mimeType),'inline');
    return reply.header('cache-control','private, no-store').redirect(grant.downloadUrl);
  });
  app.post(`${base}/external-pattern`,async request=>service.externalPattern(await actor(request),id(request),parse(DevelopmentExternalPatternSchema,request.body),key(request)));
  app.post(`${base}/pattern-order`,async request=>service.patternOrder(await actor(request),id(request),parse(DevelopmentPatternOrderSchema,request.body),key(request)));
  app.post(`${base}/customer-sample`,async request=>service.customerSample(await actor(request),id(request),parse(DevelopmentCustomerSampleSchema,request.body),key(request)));
  app.post(`${base}/fabric-reports`,async request=>service.report(await actor(request),id(request),parse(DevelopmentFabricReportSchema,request.body),key(request)));
  app.post(`${base}/fabric-decisions`,async request=>service.decideFabric(await actor(request),id(request),parse(DevelopmentFabricDecisionSchema,request.body),key(request)));
  app.get(`${base}/upload-limits`,async request=>{await service.authorizeUpload(await actor(request),id(request));return attachments.uploadLimits();});
  app.post(`${base}/upload-intents`,async request=>{
    const trusted=await actor(request),sourceId=id(request);await service.authorizeUpload(trusted,sourceId);
    const extras={purpose:z.enum(DEVELOPMENT_UPLOAD_PURPOSES),taskId:z.string().uuid().optional()};
    const {purpose,taskId,...input}=parse(z.union([CreateUploadIntentSchema.extend(extras),TechnicalPlotUploadSchema.extend(extras)]).superRefine((value,context)=>{
      if(Boolean(DEVELOPMENT_PURPOSE_TASK_KIND[value.purpose])!==Boolean(value.taskId))context.addIssue({code:'custom',message:'成果须指定原任务；一般依据不附带任务'});
      if(value.mimeType==='application/octet-stream'&&value.purpose!=='纸样成果')context.addIssue({code:'custom',message:'PLT仅用于本次纸样或尺寸复核成果'});
    }),request.body);
    if(purpose==='外部纸样')await service.authorizeExternalPattern(trusted,sourceId);
    await service.authorizeResultPurpose(trusted,sourceId,purpose,taskId);
    const intent=input.mimeType==='application/octet-stream'?await attachments.createTechnicalPlotUploadIntent(trusted,sourceId,taskId!,input):await attachments.createUploadIntent(trusted,input);
    await service.recordUploadPurpose(trusted,sourceId,intent.attachmentId,purpose,taskId);return intent;
  });
  app.post(`${base}/attachments/:attachmentId/finalize`,async request=>{const trusted=await actor(request);await service.authorizeFinalize(trusted,id(request),id(request,"attachmentId"));return attachments.finalize(trusted,id(request,"attachmentId"));});
  app.get(`${base}/tasks/:taskId/qr`,async(request,reply)=>{
    const state=await service.read(await actor(request),id(request));const taskId=id(request,"taskId");if(!state.tasks.some(task=>task.taskId===taskId))throw new ApplicationError("NOT_FOUND","任务不存在",404);
    if(!dependencies.developmentQrBase)throw new ApplicationError("NOT_FOUND","随单码地址未配置，请从待办查单",404);
    reply.type("image/png");reply.header("cache-control","no-store");return reply.send(await QRCode.toBuffer(`${dependencies.developmentQrBase}ui/digital-production?task=${taskId}`,{width:240,margin:2}));
  });
}
