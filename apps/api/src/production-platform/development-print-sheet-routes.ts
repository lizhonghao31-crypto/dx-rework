import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {SaveDevelopmentPrintSheetSchema} from '@dx-rework/contracts/development-print-sheets';
import {businessActor} from '../access/business-authority.js';
import {ApplicationError} from '../platform/errors.js';
import type {DigitalIdentityDependencies} from './identity-routes.js';
import type {DevelopmentPrintSheetService} from './development-print-sheet-service.js';

export function registerDevelopmentPrintSheetRoutes(app:FastifyInstance,deps:DigitalIdentityDependencies,service:DevelopmentPrintSheetService){
 const parse=<T>(schema:z.ZodType<T>,input:unknown):T=>{
  const result=schema.safeParse(input);
  if(!result.success)throw new ApplicationError('VALIDATION_ERROR',result.error.issues[0]?.message??'请核对版单打印稿',400);
  return result.data;
 };
 const id=(request:FastifyRequest,key:string)=>parse(z.uuid(),(request.params as Record<string,unknown>)[key]);
 const actor=async(request:FastifyRequest)=>{
  const token=request.headers.cookie?.split(';').map(value=>value.trim()).find(value=>value.startsWith('dx_rework_session='))?.slice(18);
  return businessActor(deps.root,await deps.authenticate(token),request.id,'digital_production:view');
 };
 const page=(request:FastifyRequest)=>parse(z.object({page:z.coerce.number().int().min(1).max(10000).default(1)}).strict(),request.query).page;
 const source='/digital-production/sources/:sourceId/development/print-sheets',task='/digital-production/tasks/:taskId/development-print-sheets';
 app.get(source,async(request,reply)=>{
  reply.header('cache-control','private, no-store');
  return service.list(await actor(request),{sourceId:id(request,'sourceId')},page(request));
 });
 app.get(source+'/basis',async(request,reply)=>{
  const {round,documentVersion}=parse(z.object({round:z.coerce.number().int().positive(),documentVersion:z.coerce.number().int().positive()}).strict(),request.query);
  reply.header('cache-control','private, no-store');
  return service.basis(await actor(request),id(request,'sourceId'),round,documentVersion);
 });
 app.get(source+'/:sheetId',async(request,reply)=>{
  reply.header('cache-control','private, no-store');
  return service.read(await actor(request),{sourceId:id(request,'sourceId')},id(request,'sheetId'));
 });
 app.get(task,async(request,reply)=>{
  reply.header('cache-control','private, no-store');
  return service.list(await actor(request),{taskId:id(request,'taskId')},page(request));
 });
 app.get(task+'/:sheetId',async(request,reply)=>{
  reply.header('cache-control','private, no-store');
  return service.read(await actor(request),{taskId:id(request,'taskId')},id(request,'sheetId'));
 });
 if(deps.creationEnabled)app.post(source,async request=>service.save(await actor(request),id(request,'sourceId'),parse(SaveDevelopmentPrintSheetSchema,request.body),
  typeof request.headers['idempotency-key']==='string'?request.headers['idempotency-key']:''));
}
