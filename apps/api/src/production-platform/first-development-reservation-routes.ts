import {nativeWashClerkInput,nativeWashPrecheckInput,type NativeDevelopmentWash} from "./native-development-wash.js";
import {initialCraftPositionInput,initialCraftDispatchInput,type NativeInitialCraftFlow} from "./native-initial-craft-flow.js";
import type {NativeDevelopmentCraftCatalog} from "./native-development-craft-catalog.js";
import {registerNativeDevelopmentCraftRoutes} from "./native-development-craft-routes.js";
import type {NativeDevelopmentCraftService} from "./native-development-craft-service.js";
import {NativePatchPhoto,NativeTailPatchDecision,NativeTailPatchWork,type NativeTailPatch} from "./native-tail-patch.js";
import type {NativeBoardExecution} from "./native-board-execution.js";
import {NativeBoardArrangementInput,NativeBoardDraftInput,NativeBoardPublishInput,type NativeBoardRevisions} from "./native-board-revision.js";
import {NativeBoardConfirmationInput,type NativeBoardConfirmation} from "./native-board-confirmation.js";
import type {FirstDevelopmentClerkDispatch} from "./first-development-clerk-dispatch.js";
import {C2NativeCommentInput,C2NativeReviewInput,type C2NativeTechnicalReview} from "./c2-native-technical-review.js";
import {NativeTailPhotoSchema,NativeTailCheckSchema,type FirstDevelopmentTailCheck} from "./first-development-tail-check.js";
import {NativeSewingCompleteSchema,NativeSewingPhotoSchema,type FirstDevelopmentSewing} from "./first-development-sewing.js";
import {FixedCuttingCompleteSchema,type FirstDevelopmentFixedCutting} from "./first-development-fixed-cutting.js";
import {CreateUploadIntentSchema} from "@dx-rework/contracts";
import {FirstPaperUploadSchema,FirstPaperCompleteSchema,SaveTechnicalArtifactSchema} from "@dx-rework/contracts/first-development-paper";
import type {FirstDevelopmentPaper} from "./first-development-paper.js";
import {DevelopmentArrangementSchema,DevelopmentCheckSchema,SaveMaterialVerificationSchema} from "@dx-rework/contracts/first-development-material";
import type {FirstDevelopmentClerk} from "./first-development-clerk.js";
import {FirstDevelopmentOrderTimeCheckSchema,FirstDevelopmentTimeRequestSchema,FirstDevelopmentTimeApplySchema} from "@dx-rework/contracts/first-development-order-time";
import { SaveDevelopmentSchema, PublishDevelopmentSchema } from "@dx-rework/contracts/first-development-form";
import { z } from "zod";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type {FirstDevelopmentTodoProvider} from "./first-development-todos.js";
import type { AttachmentService } from "../tools/attachments.js";
import { businessActor } from "../access/business-authority.js";
import type { RootAuthority } from "../access/root-authority.js";
import type { AuthUser } from "../auth/service.js";
import { ApplicationError } from "../platform/errors.js";
import { type FirstDevelopmentReservation, FirstDevelopmentNumberedDraftSchema } from "./first-development-reservation.js";

import {registerFormalOrderRoutes} from "./formal-order-routes.js";

import {firstDevelopmentSettingsPath,firstDevelopmentSetupInput,type FirstDevelopmentSettings} from "./first-development-settings.js";

export type FirstDevelopmentReservationDependencies = Readonly<{
  mode: "accepting" | "stopped";
  authenticate(token: string | undefined): Promise<AuthUser>;
  root?: RootAuthority;
  service: FirstDevelopmentReservation;
  attachments?: AttachmentService;
  craft?: NativeDevelopmentCraftService;
  initialCraft?: NativeInitialCraftFlow;
  wash?:NativeDevelopmentWash;
  craftCatalog?: NativeDevelopmentCraftCatalog;
  nativeTasks?:Pick<FirstDevelopmentTodoProvider,"readWorkItem">;
  clerk?:FirstDevelopmentClerk;
  clerkDispatch?:FirstDevelopmentClerkDispatch;
  paper?:FirstDevelopmentPaper;
  fixedCutting?:FirstDevelopmentFixedCutting;
  sewing?:FirstDevelopmentSewing;
  tail?:FirstDevelopmentTailCheck;
  tailPatch?:NativeTailPatch;
  technicalReview?:C2NativeTechnicalReview;
  boardConfirmation?:NativeBoardConfirmation;
  boardRevisions?:NativeBoardRevisions;
  boardExecution?:NativeBoardExecution;
  settings?:FirstDevelopmentSettings;
  formal?:Parameters<typeof registerFormalOrderRoutes>[1];
}>;

export function registerFirstDevelopmentReservationRoutes(app: FastifyInstance, dependencies: FirstDevelopmentReservationDependencies) {
  const sessionToken = (request: FastifyRequest) => request.headers.cookie?.split(";").map(value => value.trim())
    .find(value => value.startsWith("dx_rework_session="))?.slice("dx_rework_session=".length);
  const actor = async (request: FastifyRequest, capability="pattern_room:orders:create") =>
    businessActor(dependencies.root, await dependencies.authenticate(sessionToken(request)), request.id, capability);
  if(dependencies.formal)registerFormalOrderRoutes(app,dependencies.formal,actor);
  const initialCraft=dependencies.initialCraft;
  if(initialCraft){
    const path="/digital-production/sources/:sourceId/execution";
    const id=(request:FastifyRequest)=>body(z.object({sourceId:z.uuid()}),request.params).sourceId;
    app.get(path+"/craft-handoff/:taskId",async(request,reply)=>{
      reply.header("cache-control","private, no-store");
      return initialCraft.read(await actor(request,"todo:view"),id(request),body(z.object({taskId:z.uuid()}),request.params).taskId);
    });
    const photos=dependencies.attachments;
    if(photos)app.get(path+"/craft-handoff/:taskId/photos/:attachmentId",async(request,reply)=>{
      const source=id(request),trusted=await actor(request,"todo:view");
      const ids=body(z.object({taskId:z.uuid(),attachmentId:z.uuid()}),request.params);
      const visibility=await initialCraft.authorizeImage(trusted,source,ids.taskId,ids.attachmentId);
      const grant=await photos.createDownloadIntent(trusted,ids.attachmentId,async row=>row.entityType==="digital_development"&&row.entityId===source,
        "inline",undefined,visibility);
      return reply.header("cache-control","private, no-store").redirect(grant.downloadUrl);
    });
    app.post(path+"/craft-position/complete",async request=>initialCraft.finishPosition(await actor(request,"todo:view"),id(request),body(initialCraftPositionInput,request.body),key(request)));
    app.post(path+"/craft-dispatch/complete",async request=>initialCraft.send(await actor(request,"todo:view"),id(request),body(initialCraftDispatchInput,request.body),key(request)));
  }
  const wash=dependencies.wash;
  if(wash){
    const path="/digital-production/sources/:sourceId/execution";
    const id=(request:FastifyRequest)=>body(z.object({sourceId:z.uuid()}),request.params).sourceId;
    app.get(path+"/washing/:taskId",async(request,reply)=>{
      reply.header("cache-control","private, no-store");
      return wash.read(await actor(request,"todo:view"),id(request),body(z.object({taskId:z.uuid()}),request.params).taskId);
    });
    app.post(path+"/pre-wash-check",async request=>wash.complete(await actor(request,"todo:view"),id(request),body(nativeWashPrecheckInput,request.body),key(request),"development_pre_wash_check"));
    app.post(path+"/send-washing",async request=>wash.complete(await actor(request,"todo:view"),id(request),body(nativeWashClerkInput,request.body),key(request),"development_washing_dispatch"));
    app.post(path+"/receive-washing",async request=>wash.complete(await actor(request,"todo:view"),id(request),body(nativeWashClerkInput,request.body),key(request),"development_washing"));
  }
  if(dependencies.craft&&dependencies.attachments&&dependencies.craftCatalog)
    registerNativeDevelopmentCraftRoutes(app,dependencies.craft,dependencies.attachments,dependencies.craftCatalog,actor);
  app.get("/digital-production/pilot-state", async (request, reply) => {
    await dependencies.authenticate(sessionToken(request));
    return reply.header("cache-control", "private, no-store").send({ mode: dependencies.mode, ...(dependencies.formal?{formalEnabled:true}:{}), ...(dependencies.formal?.warehouseFabric?{warehouseFabricEnabled:true}:{}) });
  });
  const tasks=dependencies.nativeTasks;
  if(tasks)app.get("/digital-production/tasks/:taskId",async(request,reply)=>{
    const input=z.object({taskId:z.uuid()}).strict().safeParse(request.params);
    if(!input.success)throw new ApplicationError("VALIDATION_ERROR","无效任务标识",400);
    reply.header("cache-control","private, no-store");
    return tasks.readWorkItem(await actor(request,"todo:view"),input.data.taskId);
  });
  const key = (request: FastifyRequest) => typeof request.headers["idempotency-key"] === "string" ? request.headers["idempotency-key"] : "";
  const dispatch=dependencies.clerkDispatch;
  if(dispatch){
    const taskPath="/digital-production/tasks/:taskId";
    const taskId=(request:FastifyRequest)=>{
      const result=z.object({taskId:z.uuid()}).strict().safeParse(request.params);
      if(!result.success)throw new ApplicationError("VALIDATION_ERROR","无效任务标识",400);
      return result.data.taskId;
    };
    app.get(taskPath+"/reassign-candidates",async(request,reply)=>{
      reply.header("cache-control","private, no-store");
      return dispatch.candidates(await actor(request,"todo:view"),taskId(request));
    });
    app.post(taskPath+"/reassign",async request=>{
      const input=z.object({assigneeId:z.uuid()}).strict().safeParse(request.body);
      if(!input.success)throw new ApplicationError("VALIDATION_ERROR","请选择原核料任务经办人",400);
      return dispatch.assign(await actor(request,"todo:view"),taskId(request),input.data.assigneeId,key(request));
    });
  }
  app.get("/digital-production/options",async(request,reply)=>{
    const trusted=await actor(request);
    const query=z.object({sourceId:z.uuid().optional()}).strict().safeParse(request.query);
    if(!query.success)throw new ApplicationError("VALIDATION_ERROR","开发来源不正确",400);
    reply.header("cache-control","private, no-store");
    return {...await dependencies.service.options(trusted,query.data.sourceId), ...(dependencies.formal?{formalEnabled:true}:{}), ...(await dependencies.technicalReview?.availableFor(trusted,query.data.sourceId)?{technicalReviewEnabled:true}:{})};
  });
  app.get("/digital-production/development/material-suppliers",async(request,reply)=>{
    const query=z.object({q:z.string().trim().max(100).default("")}).strict().safeParse(request.query);
    if(!query.success)throw new ApplicationError("VALIDATION_ERROR","供应商查询不正确",400);
    reply.header("cache-control","private, no-store");
    return dependencies.service.materialsOptions(await actor(request),query.data.q);
  });
  const draftBoxQuery = z.object({
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    search: z.string().trim().max(100).default(""),
    view: z.literal("count").optional(),
    bucket: z.enum(["drafts","followup"]).default("drafts"),
  }).strict();
  app.get("/digital-production/sources/drafts", async (request, reply) => {
    const trusted = await actor(request);
    const query = draftBoxQuery.safeParse(request.query);
    if (!query.success) throw new ApplicationError("VALIDATION_ERROR", "请检查草稿箱查询", 400);
    reply.header("cache-control", "private, no-store");
    return dependencies.service.draftBox(trusted, query.data);
  });
  app.post("/digital-production/order-time/check",async (request,reply)=>{
    const trusted=await actor(request);
    const parsed=FirstDevelopmentOrderTimeCheckSchema.safeParse(request.body);
    if(!parsed.success)throw new ApplicationError("VALIDATION_ERROR","请核对本单时效资料",400);
    reply.header("cache-control","private, no-store");
    return dependencies.service.checkOrderTime(trusted,parsed.data.operation);
  });
  const doc = "/digital-production/sources/:sourceId/development";
  const sourceId = (request: FastifyRequest) => {
    const parsed = z.object({sourceId:z.uuid()}).safeParse(request.params);
    if(!parsed.success)throw new ApplicationError("VALIDATION_ERROR","开发来源不正确",400);
    return parsed.data.sourceId;
  };
  const baseExecution="/digital-production/sources/:sourceId/execution";
  const body=<T,>(schema:z.ZodType<T>,value:unknown):T=>{
      const result=schema.safeParse(value);
      if(!result.success)throw new ApplicationError("VALIDATION_ERROR",result.error.issues[0]?.message??"核料资料不正确",400);
      return result.data;
  };
  const settings=dependencies.settings;
  if(settings){
    app.get(firstDevelopmentSettingsPath,async(request,reply)=>{
      reply.header("cache-control","private, no-store");
      return settings.read(await actor(request,"todo:view"));
    });
    app.post(firstDevelopmentSettingsPath,async request=>
      settings.save(await actor(request,"todo:view"),body(firstDevelopmentSetupInput,request.body),key(request)));
  }
  const timeRequestId=(request:FastifyRequest)=>body(z.object({requestId:z.uuid()}).strict(),request.params).requestId;
  app.post("/digital-production/order-time/requests",async request=>
    dependencies.service.submitTimeRequest(await actor(request),body(FirstDevelopmentTimeRequestSchema,request.body),key(request)));
  app.get("/digital-production/order-time/requests/:requestId",async(request,reply)=>{
    reply.header("cache-control","private, no-store");
    return dependencies.service.readTimeRequest(await actor(request,"todo:view"),timeRequestId(request));
  });
  app.post("/digital-production/order-time/requests/:requestId/apply",async request=>
    dependencies.service.approveTimeRequest(await actor(request,"todo:view"),timeRequestId(request),
      body(FirstDevelopmentTimeApplySchema,request.body),key(request)));
  if(dependencies.clerk){
    const clerk=dependencies.clerk, base=baseExecution;
    app.get(base,async(request,reply)=>{
      reply.header("cache-control","private, no-store");
      return clerk.read(await actor(request,"todo:view"),sourceId(request));
    });
    app.post(`${base}/material-verification`,async request=>clerk.saveMaterials(await actor(request,"todo:view"),sourceId(request),body(SaveMaterialVerificationSchema,request.body),key(request)));
    app.post(`${base}/check`,async request=>clerk.check(await actor(request,"todo:view"),sourceId(request),body(DevelopmentCheckSchema,request.body),key(request)));
    app.put(`${base}/arrangement`,async request=>clerk.arrange(await actor(request,"todo:view"),sourceId(request),body(DevelopmentArrangementSchema,request.body),key(request)));
  }

  const board=dependencies.boardRevisions;
  if(board){
    const path="/digital-production/sources/:sourceId/development";
    const taskId=(request:FastifyRequest)=>body(z.object({taskId:z.uuid()}).strict(),request.query).taskId;
    const round=(request:FastifyRequest)=>body(z.object({round:z.coerce.number().int().min(2)}),request.params).round;
    app.get(path+"/rounds",async(request,reply)=>{
      reply.header("cache-control","private, no-store");
      return board.read(await actor(request),sourceId(request));
    });
    app.put(path+"/round-draft",async request=>board.save(await actor(request),sourceId(request),body(NativeBoardDraftInput,request.body),key(request)));
    app.post(path+"/round-publish",async request=>board.publish(await actor(request),sourceId(request),body(NativeBoardPublishInput,request.body),key(request)));
    app.get(path+"/rounds/:round/arrangement",async(request,reply)=>{
      reply.header("cache-control","private, no-store");
      const query=body(z.object({taskId:z.uuid().optional()}).strict(),request.query);
      return board.arrangement(await actor(request,"todo:view"),sourceId(request),round(request),query.taskId??null);
    });
    app.put(path+"/rounds/:round/arrangement",async request=>{
      const input=body(NativeBoardArrangementInput,request.body);
      if(input.roundNumber!==round(request))throw new ApplicationError("VALIDATION_ERROR","本轮分派编号不符",400);
      return board.assignOriginalTask(await actor(request,"todo:view"),sourceId(request),input,key(request));
    });
    app.get(path+"/rounds/:round/board-basis",async(request,reply)=>{
      const basis=await board.taskBasis(await actor(request,"todo:view"),sourceId(request),taskId(request));
      if(basis.roundNumber!==round(request))throw new ApplicationError("NOT_FOUND","未找到本任务发布轮次",404);
      return reply.header("cache-control","private, no-store").send(basis);
    });
    const files=dependencies.attachments;
    if(files){
      const ids=(request:FastifyRequest)=>body(z.object({attachmentId:z.uuid()}),request.params).attachmentId;
      app.get(path+"/board-comment-images/:attachmentId",async(request,reply)=>{
        const trusted=await actor(request),source=sourceId(request),id=ids(request);
        await board.authorizeReference(trusted,source,id);
        const grant=await files.createDownloadIntent(trusted,id,async row=>row.entityType==="digital_development"&&row.entityId===source,"inline");
        return reply.header("cache-control","private, no-store").redirect(grant.downloadUrl);
      });
      app.get(path+"/rounds/:round/board-basis/attachments/:attachmentId",async(request,reply)=>{
        const trusted=await actor(request,"todo:view"),source=sourceId(request),id=ids(request);
        const basis=await board.taskBasis(trusted,source,taskId(request));
        if(basis.roundNumber!==round(request)||!basis.referenceImages.some(file=>file.attachmentId===id)&&
          !basis.document.files.some(file=>file.attachmentId===id)&&
          !basis.tailReturn?.photos.some(file=>file.attachmentId===id))throw new ApplicationError("NOT_FOUND","此原件不属于本任务发布的制作依据",404);
        const originalTailPhoto=Boolean(basis.tailReturn?.photos.some(file=>file.attachmentId===id));
        const grant=await files.createDownloadIntent(trusted,id,async row=>row.entityType==="digital_development"&&row.entityId===source,"inline",undefined,
          originalTailPhoto?{requireBound:true}:undefined);
        return reply.header("cache-control","private, no-store").redirect(grant.downloadUrl);
      });
    }
  }
  const boardConfirmation=dependencies.boardConfirmation;
  if(boardConfirmation){
    app.get(`${baseExecution}/design-confirmation/:taskId`,async(request,reply)=>{
      const {taskId}=body(z.object({taskId:z.uuid()}),request.params);
      reply.header("cache-control","private, no-store");
      return boardConfirmation.read(await actor(request,"todo:view"),sourceId(request),taskId);
    });
    app.post(`${baseExecution}/design-confirmation`,async request=>
      boardConfirmation.confirm(await actor(request,"todo:view"),sourceId(request),body(NativeBoardConfirmationInput,request.body),key(request)));
  }
  const technicalReview=dependencies.technicalReview;
  if(technicalReview){
    app.get(`${baseExecution}/technical/comments`,async(request,reply)=>{
      reply.header("cache-control","private, no-store");
      return technicalReview.readComments(await actor(request),sourceId(request));
    });
    app.post(`${baseExecution}/technical/comments`,async request=>
      technicalReview.recordComment(await actor(request),sourceId(request),body(C2NativeCommentInput,request.body),key(request)));
  }
  const sizeReview=technicalReview;
  if(sizeReview){
    app.get(`${baseExecution}/technical/size-reviews/:taskId`,async(request,reply)=>{
      const {taskId}=body(z.object({taskId:z.uuid()}),request.params);
      reply.header("cache-control","private, no-store");
      return sizeReview.readReview(await actor(request,"todo:view"),sourceId(request),taskId);
    });
    app.post(`${baseExecution}/technical/size-review`,async request=>
      sizeReview.completeReview(await actor(request,"todo:view"),sourceId(request),body(C2NativeReviewInput,request.body),key(request)));
    const reviewFiles=dependencies.attachments;
    if(reviewFiles){
      const reviewPath=`${baseExecution}/technical/size-reviews/:taskId`;
      const getTaskId=(request:FastifyRequest)=>body(z.object({taskId:z.uuid()}),request.params).taskId;
      app.post(`${reviewPath}/upload-intents`,async request=>{
        const trusted=await actor(request,"todo:view");
        return reviewFiles.createFirstPaperUploadIntent(trusted,request.body,
          sizeReview.revisionUploadScope(trusted,sourceId(request),getTaskId(request)));
      });
      app.post(`${reviewPath}/attachments/:attachmentId/finalize`,async request=>{
        const trusted=await actor(request,"todo:view");
        const {attachmentId}=body(z.object({attachmentId:z.uuid()}),request.params);
        return reviewFiles.finalize(trusted,attachmentId,sizeReview.revisionUploadScope(trusted,sourceId(request),getTaskId(request)));
      });
      app.get(`${reviewPath}/attachments/:attachmentId/download`,async(request,reply)=>{
        const trusted=await actor(request,"todo:view"),source=sourceId(request);
        const {attachmentId}=body(z.object({attachmentId:z.uuid()}),request.params);
        const grant=await reviewFiles.createDownloadIntent(trusted,attachmentId,async file=>{
          if(file.entityType!=="digital_development"||file.entityId!==source)return false;
          const view=await sizeReview.readReview(trusted,source,getTaskId(request));
          return Boolean((view.used??view.candidate)?.pltAttachmentIds.includes(attachmentId)||view.revisionBasis?.pltAttachmentIds.includes(attachmentId));
        },"attachment",undefined,{firstDevelopmentPaper:true,requireBound:true});
        return reply.header("cache-control","private, no-store").redirect(grant.downloadUrl);
      });
    }
  }
  const paper=dependencies.paper, files=dependencies.attachments;
  const sewing=dependencies.sewing,tail=dependencies.tail;
  if(sewing&&files){
    app.get(`${baseExecution}/sewing/:taskId`,async(request,reply)=>{
      const {taskId}=body(z.object({taskId:z.uuid()}),request.params);
      reply.header("cache-control","private, no-store");
      return sewing.read(await actor(request,"todo:view"),sourceId(request),taskId);
    });
    app.post(`${baseExecution}/route`,async request=>{
      const trusted=await actor(request,"todo:view"),source=sourceId(request);
      if(tail?.passEnabled){
        const {taskId}=body(z.object({taskId:z.uuid()}),request.body);
        const declaresTail=request.body!==null&&typeof request.body==="object"&&Object.hasOwn(request.body,"expectedArtifact");
        if(declaresTail||await tail.assignedTask(trusted,source,taskId))
          return tail.complete(trusted,source,body(NativeTailCheckSchema,request.body),key(request));
      }
      if(tail&&trusted.actorRoles.includes("pattern_room_tail_inspector")&&!trusted.actorRoles.includes("pattern_room_worker"))
        throw new ApplicationError("NOT_FOUND","尾查在本人原任务范围外",404);
      return sewing.complete(trusted,source,body(NativeSewingCompleteSchema,request.body),key(request));
    });
    app.get(`${baseExecution}/sewing/:taskId/attachments/:attachmentId`,async(request,reply)=>{
      const trusted=await actor(request,"todo:view"),source=sourceId(request);
      const {taskId,attachmentId}=body(z.object({taskId:z.uuid(),attachmentId:z.uuid()}),request.params);
      const grant=await files.createDownloadIntent(trusted,attachmentId,async row=>{
        if(row.entityType!=="digital_development"||row.entityId!==source)return false;
        const view=await sewing.read(trusted,source,taskId);
        return Boolean(view.evidence?.attachmentIds.includes(attachmentId));
      },"attachment",undefined,{requireBound:true});
      return reply.header("cache-control","private, no-store").redirect(grant.downloadUrl);
    });
  }
  if(tail&&files){
    app.get(`${baseExecution}/tail-check/:taskId`,async(request,reply)=>{
      const {taskId}=body(z.object({taskId:z.uuid()}),request.params);
      reply.header("cache-control","private, no-store");
      return tail.read(await actor(request,"todo:view"),sourceId(request),taskId);
    });
    if(tail.passEnabled)app.get(`${baseExecution}/tail-check/:taskId/attachments/:attachmentId`,async(request,reply)=>{
      const trusted=await actor(request,"todo:view"),source=sourceId(request);
      const {taskId,attachmentId}=body(z.object({taskId:z.uuid(),attachmentId:z.uuid()}),request.params);
      const grant=await files.createDownloadIntent(trusted,attachmentId,async row=>{
        if(row.entityType!=="digital_development"||row.entityId!==source)return false;
        return Boolean((await tail.read(trusted,source,taskId)).result?.attachmentIds.includes(attachmentId));
      },"attachment",undefined,{requireBound:true});
      return reply.header("cache-control","private, no-store").redirect(grant.downloadUrl);
    });
  }
  const patch=dependencies.tailPatch;
  if(patch&&files){
    const patternPath="/pattern-room/orders/:orderId/development-tail-return";
    const orderId=(request:FastifyRequest)=>body(z.object({orderId:z.uuid()}),request.params).orderId;
    app.get(patternPath,async(request,reply)=>reply.header("cache-control","private, no-store")
      .send(await patch.list(await actor(request,"todo:view"),orderId(request))));
    app.get(patternPath+"/:issueId/photos/:attachmentId",async(request,reply)=>{
      const {issueId,attachmentId}=body(z.object({issueId:z.uuid(),attachmentId:z.uuid()}),request.params);
      const trusted=await actor(request,"todo:view"),source=await patch.supervisorPhotoSource(trusted,orderId(request),issueId,attachmentId);
      const grant=await files.createDownloadIntent(trusted,attachmentId,async row=>row.entityType==="digital_development"&&row.entityId===source,
        "inline",undefined,{requireBound:true});
      return reply.header("cache-control","private, no-store").redirect(grant.downloadUrl);
    });
    app.post(patternPath,async request=>patch.decide(await actor(request,"todo:view"),orderId(request),body(NativeTailPatchDecision,request.body),key(request)));
    const patchPath=baseExecution+"/tail-patch/:stage/:taskId",params=z.object({stage:z.enum(["work","tail"]),taskId:z.uuid()});
    app.get(patchPath,async(request,reply)=>{
      const {stage,taskId}=body(params,request.params);
      return reply.header("cache-control","private, no-store").send(await patch.read(await actor(request,"todo:view"),sourceId(request),taskId,stage));
    });
    app.get(patchPath+"/return-photos/:attachmentId",async(request,reply)=>{
      const {stage,taskId,attachmentId}=body(params.extend({attachmentId:z.uuid()}),request.params);
      const trusted=await actor(request,"todo:view"),source=sourceId(request);
      await patch.taskReturnPhoto(trusted,source,stage,taskId,attachmentId);
      const grant=await files.createDownloadIntent(trusted,attachmentId,async row=>row.entityType==="digital_development"&&row.entityId===source,
        "inline",undefined,{requireBound:true});
      return reply.header("cache-control","private, no-store").redirect(grant.downloadUrl);
    });
    app.post(patchPath,async request=>{
      const {stage,taskId}=body(params,request.params),input=body(NativeTailPatchWork,request.body);
      if(taskId!==input.taskId)throw new ApplicationError("NOT_FOUND","原补做任务不匹配",404);
      return patch.complete(await actor(request,"todo:view"),sourceId(request),stage,input,key(request));
    });
    app.post(patchPath+"/upload-intents",async request=>{
      const {stage,taskId}=body(params,request.params),input=body(NativePatchPhoto,request.body),trusted=await actor(request,"todo:view");
      if(taskId!==input.taskId)throw new ApplicationError("NOT_FOUND","原补做附件任务不匹配",404);
      const {filename,mimeType,sizeBytes,sha256}=input;
      return files.createDevelopmentPhotoUploadIntent(trusted,{filename,mimeType,sizeBytes,sha256},patch.uploadScope(trusted,sourceId(request),taskId,stage));
    });
    app.post(patchPath+"/attachments/:attachmentId/finalize",async request=>{
      const {stage,taskId,attachmentId}=body(params.extend({attachmentId:z.uuid()}),request.params),trusted=await actor(request,"todo:view");
      return files.finalize(trusted,attachmentId,patch.uploadScope(trusted,sourceId(request),taskId,stage));
    });
  }
  if(paper&&files){
    app.get(`${baseExecution}/technical`,async(request,reply)=>{
      reply.header("cache-control","private, no-store");
      return paper.read(await actor(request,"todo:view"),sourceId(request),body(z.object({taskId:z.uuid().optional()}).strict(),request.query).taskId);
    });
    app.post(`${baseExecution}/technical/artifacts`,async request=>{
      const trusted=await actor(request,"todo:view"),source=sourceId(request),input=body(SaveTechnicalArtifactSchema,request.body);
      if(technicalReview&&input.body.basedOnFinalComment)
        return technicalReview.saveRevisionArtifact(trusted,source,input,key(request));
      return paper.save(trusted,source,input,key(request));
    });
    app.post(`${baseExecution}/complete`,async request=>{
      const trusted=await actor(request,"todo:view"),source=sourceId(request),cut=dependencies.fixedCutting;
      if(cut){
        const {taskId}=body(z.object({taskId:z.uuid()}).passthrough(),request.body);
        const boardKind=await dependencies.boardExecution?.kind(source,taskId);
        if(boardKind==="development_cutting")
          return dependencies.boardExecution!.completeCut(trusted,source,body(FixedCuttingCompleteSchema,request.body),key(request));
        if(!boardKind&&await cut.ownCompletionKind(trusted,source,taskId)==="development_cutting")
          return cut.complete(trusted,source,body(FixedCuttingCompleteSchema,request.body),key(request));
      }
      return paper.complete(trusted,source,body(FirstPaperCompleteSchema,request.body),key(request));
    });
    app.post(`${baseExecution}/upload-intents`,async request=>{
      const trusted=await actor(request,"todo:view"),source=sourceId(request);
      if(initialCraft&&(request.body as {purpose?:unknown}|null)?.purpose==="定位图"){
        const {taskId,filename,mimeType,sizeBytes,sha256}=body(CreateUploadIntentSchema.extend({taskId:z.uuid(),purpose:z.literal("定位图")}).strict(),request.body);
        return files.createDevelopmentPositionUploadIntent(trusted,{filename,mimeType,sizeBytes,sha256},initialCraft.positionUploadScope(trusted,source,taskId));
      }
      if(tail?.passEnabled&&(request.body as {purpose?:unknown}|null)?.purpose==="尾查照片"){
        const input=body(NativeTailPhotoSchema,request.body);
        const {filename,mimeType,sizeBytes,sha256}=input;
        return files.createDevelopmentPhotoUploadIntent(trusted,{filename,mimeType,sizeBytes,sha256},tail.uploadScope(trusted,source,input.taskId));
      }
      if(sewing&&(request.body as {purpose?:unknown}|null)?.purpose==="车板成果"){
        const input=body(NativeSewingPhotoSchema,request.body);
        const {filename,mimeType,sizeBytes,sha256}=input;
        return files.createDevelopmentPhotoUploadIntent(trusted,{filename,mimeType,sizeBytes,sha256},sewing.uploadScope(trusted,source,input.taskId));
      }
      const {taskId,...input}=body(FirstPaperUploadSchema,request.body);
      const plot={filename:input.filename,mimeType:input.mimeType,sizeBytes:input.sizeBytes,sha256:input.sha256};
      return files.createFirstPaperUploadIntent(trusted,plot,paper.uploadScope(trusted,source,taskId));
    });
    app.post(`${baseExecution}/attachments/:attachmentId/finalize`,async request=>{
      const trusted=await actor(request,"todo:view"),source=sourceId(request);
      const ids=z.object({sourceId:z.uuid(),attachmentId:z.uuid()}).strict().safeParse(request.params);
      if(!ids.success)throw new ApplicationError("VALIDATION_ERROR","附件标识不正确",400);
      const photoScope=await initialCraft?.scopeForPositionUpload(trusted,source,ids.data.attachmentId)
        ??await tail?.scopeForPhoto(trusted,source,ids.data.attachmentId)??await sewing?.scopeForPhoto(trusted,source,ids.data.attachmentId);
      return files.finalize(trusted,ids.data.attachmentId,photoScope??paper.uploadScope(trusted,source,body(z.object({taskId:z.uuid().optional()}).strict(),request.query).taskId));
    });
  }
  app.get(doc,async (request,reply)=>{
    const scope=z.object({round:z.coerce.number().int().positive().optional()}).strict().safeParse(request.query);
    if(!scope.success)throw new ApplicationError("VALIDATION_ERROR","开发轮次不正确",400);
    if(scope.data.round!==undefined&&scope.data.round!==1)throw new ApplicationError("NOT_FOUND","资料不存在或不在授权范围",404);
    reply.header("cache-control","private, no-store");
    return dependencies.service.readDraft(await actor(request),sourceId(request));
  });
  app.put(doc,async request=>{
    const trusted=await actor(request);
    const input=SaveDevelopmentSchema.safeParse(request.body);
    if(!input.success)throw new ApplicationError("VALIDATION_ERROR",input.error.issues[0]?.message??"请检查开发单",400);
    return dependencies.service.saveDraft(trusted,sourceId(request),input.data,key(request));
  });
  app.post(`${doc}/publish`,async (request,reply)=>{
    const trusted=await actor(request), parsed=PublishDevelopmentSchema.safeParse(request.body);
    if(!parsed.success)throw new ApplicationError("VALIDATION_ERROR",parsed.error.issues[0]?.message??"请检查首发资料",400);
    reply.header("cache-control","private, no-store");
    return dependencies.service.publish(trusted,sourceId(request),parsed.data,key(request));
  });
  app.get(`${doc}/submission-receipt`,async(request,reply)=>{
    const query=body(z.object({operation:z.literal("publish"),key:z.string().min(1).max(128)}).strict(),request.query);
    reply.header("cache-control","private, no-store");
    return dependencies.service.publishReceipt(await actor(request),sourceId(request),query.key);
  });
  const identifyAttachment=(request:FastifyRequest)=>{
    const parsed=z.object({sourceId:z.uuid(),attachmentId:z.uuid()}).safeParse(request.params);
    if(!parsed.success)throw new ApplicationError("VALIDATION_ERROR","来源或附件不正确",400);
    return parsed.data;
  };
  app.get(`${doc}/attachments/:attachmentId/metadata`,async(request,reply)=>{
    const trusted=await actor(request),ids=identifyAttachment(request);
    reply.header("cache-control","private, no-store");
    return dependencies.service.draftAttachment(trusted,ids.sourceId,ids.attachmentId);
  });
  const attachments=dependencies.attachments;
  if(attachments){
    app.get(`${doc}/upload-limits`,async request=>{
      await dependencies.service.authorizeDraftUpload(await actor(request),sourceId(request));
      return attachments.uploadLimits();
    });
    app.post(`${doc}/upload-intents`,async request=>{
      const trusted=await actor(request),source=sourceId(request);
      await dependencies.service.authorizeDraftUpload(trusted,source);
      const parsed=CreateUploadIntentSchema.safeParse(request.body);
      if(!parsed.success||!parsed.data.mimeType.startsWith("image/"))throw new ApplicationError("VALIDATION_ERROR","款图和局部图请使用 JPG、PNG 或 WebP",400);
      return attachments.createUploadIntent(trusted,parsed.data);
    });
    app.post(`${doc}/attachments/:attachmentId/finalize`,async request=>{
      const trusted=await actor(request),ids=identifyAttachment(request);
      await dependencies.service.authorizeDraftUpload(trusted,ids.sourceId);
      return attachments.finalize(trusted,ids.attachmentId);
    });
    const readAttachment=(disposition:"inline"|"attachment")=>async(request:FastifyRequest,reply:FastifyReply)=>{
      const trusted=await actor(request),ids=identifyAttachment(request);
      await dependencies.service.draftAttachment(trusted,ids.sourceId,ids.attachmentId);
      const grant=await attachments.createDownloadIntent(trusted,ids.attachmentId,async row=>{
        if(row.entityType!=="digital_development"||row.entityId!==ids.sourceId)return false;
        await dependencies.service.draftAttachment(trusted,ids.sourceId,ids.attachmentId);
        return true;
      },disposition,undefined,{requireBound:true});
      return reply.header("cache-control","private, no-store").redirect(grant.downloadUrl);
    };
    app.get(`${doc}/attachments/:attachmentId`,readAttachment("inline"));
    app.get(`${doc}/attachments/:attachmentId/download`,readAttachment("attachment"));

    const clerk = dependencies.clerk;
    if (clerk) app.get(`${baseExecution}/attachments/:attachmentId/download`, async (request, reply) => {
      const trusted = await actor(request, "todo:view"), ids = identifyAttachment(request);
      const grant = await attachments.createDownloadIntent(trusted, ids.attachmentId, async file => {
        if (file.entityType !== "digital_development" || file.entityId !== ids.sourceId) return false;
        await clerk.authorizeDocumentDownload(trusted, ids.sourceId, ids.attachmentId);
        return true;
      }, "attachment", undefined, { requireBound: true });
      return reply.header("cache-control", "private, no-store").redirect(grant.downloadUrl);
    });

    if (paper) app.get(`${baseExecution}/technical/attachments/:attachmentId/download`, async (request, reply) => {
      const trusted = await actor(request, "todo:view"), ids = identifyAttachment(request);
      const grant = await attachments.createDownloadIntent(trusted, ids.attachmentId, async file => {
        if (file.entityType !== "digital_development" || file.entityId !== ids.sourceId) return false;
        await paper.authorizeFileDownload(trusted, ids.sourceId, ids.attachmentId, file.mimeType === "application/octet-stream",body(z.object({taskId:z.uuid().optional()}).strict(),request.query).taskId);
        return true;
      }, "attachment", undefined, { firstDevelopmentPaper: true });
      return reply.header("cache-control", "private, no-store").redirect(grant.downloadUrl);
    });
  }
  const base = "/digital-production/sources/numbered-drafts";
  app.get(`${base}/receipt`, async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    return dependencies.service.receipt(await actor(request), key(request));
  });
  app.post(base, async request => {
    const trusted = await actor(request);
    const input = FirstDevelopmentNumberedDraftSchema.safeParse(request.body);
    if (!input.success) throw new ApplicationError("VALIDATION_ERROR", input.error.issues[0]?.message ?? "请检查开发来源资料", 400);
    return dependencies.service.reserve(trusted, input.data, key(request));
  });
}
