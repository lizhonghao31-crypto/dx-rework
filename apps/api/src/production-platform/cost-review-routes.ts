import {AdvanceDecisionSchema} from '@dx-rework/contracts/production-readiness';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import sharp from 'sharp';
import {z} from 'zod';
import {CostDecisionSchema} from '@dx-rework/contracts/digital-quotation';
import {businessActor} from '../access/business-authority.js';
import {assertBusinessExportAllowed} from '../access/export-authority.js';
import {ApplicationError} from '../platform/errors.js';
import type {DigitalIdentityDependencies} from './identity-routes.js';
import {canReview,costGrant,type FinanceCostReviews} from './cost-review.js';
import {costWorkbook} from './cost-workbook.js';

export function registerCostReviews(app:FastifyInstance,deps:DigitalIdentityDependencies,service:FinanceCostReviews){
 const base='/digital-production/cost-reviews';
 const actor=async(request:FastifyRequest)=>{
  const token=request.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith('dx_rework_session='))?.slice(18);
  return businessActor(deps.root,await deps.authenticate(token),request.id,costGrant);
 };
 const parse=<T>(schema:z.ZodType<T>,input:unknown)=>{
  const parsed=schema.safeParse(input);
  if(!parsed.success)throw new ApplicationError('VALIDATION_ERROR','请核对核价版本、退回行及原因',400);
  return parsed.data;
 };
 const id=(r:FastifyRequest)=>parse(z.object({id:z.uuid()}),r.params).id;
 app.get(base,async(request,reply)=>{
  reply.header('cache-control','private, no-store');
  const q=parse(z.object({status:z.enum(['pending','approved','returned']),q:z.string().trim().max(100).default('')}).strict(),request.query);
  return service.list(await actor(request),q.status,q.q);
 });
 app.get(base+'/advances',async(request,reply)=>{
  reply.header('cache-control','private, no-store');
  const q=parse(z.object({status:z.enum(['pending','approved','returned']),q:z.string().trim().max(100).default('')}).strict(),request.query);
  return service.advances(await actor(request),q.status,q.q);
 });
 app.post(base+'/advances/:id/decision',async(request,reply)=>{
  reply.header('cache-control','private, no-store');
  return service.decideAdvance(await actor(request),id(request),parse(AdvanceDecisionSchema,request.body));
 });
 app.get(base+'/:id',async(request,reply)=>{
  reply.header('cache-control','private, no-store');
  return service.open(await actor(request),id(request));
 });
 app.post(base+'/:id/decision',async(request,reply)=>{
  reply.header('cache-control','private, no-store');
  return service.decide(await actor(request),id(request),parse(CostDecisionSchema,request.body));
 });
 app.post(base+'/:id/final-decision',async(request,reply)=>{
  reply.header('cache-control','private, no-store');
  return service.decide(await actor(request),id(request),parse(CostDecisionSchema,request.body),true);
 });
 for(const format of ['image','excel'] as const){
  app.get(base+'/:id/'+format,async(request,reply)=>{
   const user=await actor(request),review=await service.detail(user,id(request));
   if(format==='excel'){
    if(!canReview(user))throw new ApplicationError('FORBIDDEN','无权导出核价单',403);
    assertBusinessExportAllowed(user.actorRoles);
   }
   const {image}=review.snapshot;
   let png:Buffer|undefined;
   if(image){
    const file=await deps.developmentAttachments?.readDevelopmentPdfAttachment(image,
     row=>service.matchesImage(review.snapshot,row),AbortSignal.timeout(15000));
    if(!file?.bytes)throw new ApplicationError('ATTACHMENT_NOT_READY','无法读取送审时的款图',409);
    png=await sharp(file.bytes,{limitInputPixels:40000000}).rotate().resize(640,480,{fit:'inside',withoutEnlargement:true}).png().toBuffer();
   }
   reply.header('cache-control','private, no-store');
   if(format==='image'){
    if(!png)throw new ApplicationError('NOT_FOUND','本版无款图',404);
    return reply.type('image/png').send(png);
   }
   return reply.header('content-disposition',`attachment; filename="cost-${review.id}-v${review.revision}.xlsx"`)
    .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(costWorkbook(review,png));
  });
 }
}
