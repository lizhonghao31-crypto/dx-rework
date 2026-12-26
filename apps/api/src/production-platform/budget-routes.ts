import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";


import { businessActor } from "../access/business-authority.js";
import { ApplicationError } from "../platform/errors.js";
import type { AttachmentService } from "../tools/attachments.js";
import type { DigitalIdentityDependencies } from "./identity-routes.js";
import type { DigitalBudgetService } from "./budget-service.js";

export function registerBudgetRoutes(app: FastifyInstance, dependencies: DigitalIdentityDependencies, service: DigitalBudgetService, attachments: AttachmentService) {
  const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
    const result = schema.safeParse(value);
    if (!result.success) throw new ApplicationError("VALIDATION_ERROR", result.error.issues[0]?.message ?? "请检查预算", 400);
    return result.data;
  };
  const actor = async (request: FastifyRequest) => {
    const token = request.headers.cookie?.split(";").map(value => value.trim()).find(value => value.startsWith("dx_rework_session="))?.slice(18);
    return businessActor(dependencies.root, await dependencies.authenticate(token), request.id, "digital_production:view");
  };
  const id = (request: FastifyRequest, name: string) => parse(z.string().uuid(), (request.params as Record<string, unknown>)[name]);
  const base = "/digital-production/orders/:orderId/budget";
  app.get(`${base}/published-versions`,async(request,reply)=>{const q=parse(z.object({page:z.coerce.number().int().min(1).max(1_000_000).default(1),q:z.string().trim().max(100).default('')}).strict(),request.query);reply.header('cache-control','private, no-store');return service.originalVersions(await actor(request),id(request,'orderId'),q.page,q.q);});
  const originalBase=`${base}/original-versions/:version`;
  app.get(originalBase,async(request,reply)=>{parse(z.object({}).strict(),request.query);reply.header('cache-control','private, no-store');return service.originalVersion(await actor(request),id(request,'orderId'),parse(z.coerce.number().int().positive(),(request.params as {version:string}).version));});
  app.get(`${originalBase}/attachments/:attachmentId`,async(request,reply)=>{
    parse(z.object({}).strict(),request.query);const trusted=await actor(request),orderId=id(request,'orderId'),attachmentId=id(request,'attachmentId'),version=parse(z.coerce.number().int().positive(),(request.params as {version:string}).version);
    const grant=await attachments.createDownloadIntent(trusted,attachmentId,row=>Promise.resolve(row.entityType==='digital_budget'&&row.entityId===orderId&&service.canDownloadOriginal(trusted,orderId,version,attachmentId)),'inline');
    return reply.header('cache-control','private, no-store').redirect(grant.downloadUrl);
  });
  const current='/digital-production/orders/:orderId/cost-handoff';
  app.get(current, async(request,reply)=>{
    parse(z.object({}).strict(),request.query);
    reply.header('cache-control','private, no-store');
    return service.read(await actor(request),id(request,'orderId'));
  });
  app.post(current+'/prepare-sourcing', async(request,reply)=>{
    if(!dependencies.creationEnabled)throw new ApplicationError('FORBIDDEN','当前未开放外发申请',403);
    const input=parse(z.object({expectedVersion:z.number().int().positive(),reviewId:z.uuid()}).strict(),request.body);
    const user=await actor(request),orderId=id(request,'orderId');
    const result=await service.prepareSourcing(user,orderId,input.expectedVersion,attachments);
    if(result.reviewId!==input.reviewId)throw new ApplicationError('COST_CHANGED','核价已更新，请重新读取',409);
    reply.header('cache-control','private, no-store');
    return result;
  });
}
