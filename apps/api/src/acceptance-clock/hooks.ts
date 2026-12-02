import {journeySpan} from '../platform/journey-diagnostic.js';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import type {AuthService} from '../auth/service.js';
import type {RootAuthority} from '../access/root-authority.js';
import {businessActor} from '../access/business-authority.js';
import {ApplicationError} from '../platform/errors.js';
import {clockRequestIds,clockRoots,clockUuid,clockOrderTimeRequestRoots,clockLifecycleRoots} from './scope.js';
import {clockConflict} from './repository.js';
import type {AcceptanceClockRuntime} from './runtime.js';
import {clockRequest} from './request-lifetime.js';

const businessPath = (path:string) => /^\/(?:digital-production|sourcing|production-reporting|cutting|receiving|rework|work-|pattern-room)/.test(path);
export const acceptanceCookie=(request:FastifyRequest,name:string)=>request.headers.cookie?.split(';').map(v=>v.trim()).find(v=>v.startsWith(`${name}=`))?.slice(name.length+1);
export async function acceptanceClockActor(request:FastifyRequest,auth:AuthService,root:RootAuthority|undefined,runtime:AcceptanceClockRuntime){
 const identities=await auth.listAcceptanceIdentities(acceptanceCookie(request,'dx_acceptance_control'));
 const user=await auth.authenticate(acceptanceCookie(request,'dx_rework_session'));
 if(!identities.some(i=>i.userId===user.id&&i.active&&i.employed))throw new ApplicationError('ACCEPTANCE_ISOLATION','请先切换到有效UAT业务身份',403);
 const actor=await businessActor(root,user,request.id,'digital_production:view');await runtime.assertActor(actor);return actor;
}
/** Only installed after the existing Acceptance boot guard; production has no hook. */
export function registerAcceptanceClockHooks(app:FastifyInstance,runtime:AcceptanceClockRuntime,auth:AuthService,root:RootAuthority|undefined){
 const scopes = new WeakMap<FastifyRequest,string>();
 const mutations = new WeakMap<FastifyRequest,() => Promise<void>>();
 app.addHook('onRequest',(request,reply,done)=>{
  const path=request.routeOptions.url??request.url;
  if(!businessPath(path) && !path.startsWith('/acceptance/clock/'))return done();
  const controller=new AbortController();
  const closed=()=>controller.abort(new ApplicationError('ACCEPTANCE_REQUEST_CLOSED','请求已断开',499));
  const cleanup=()=>{
   request.raw.off('aborted',closed);
   reply.raw.off('close',onClose);
   reply.raw.off('finish',cleanup);
  };
  const onClose=()=>{if(!reply.raw.writableFinished)closed();cleanup();};
  request.raw.once('aborted',closed);
  reply.raw.once('close',onClose);
  reply.raw.once('finish',cleanup);
  if(request.raw.aborted || reply.raw.destroyed)closed();
  clockRequest.run(controller.signal,done);
 });
 app.addHook('preHandler',async request=>{
  const path=request.routeOptions.url??request.url;
  if(!businessPath(path))return;
  const endClock=journeySpan('clock_prehandler');
  try{
   await auth.authenticate(acceptanceCookie(request,'dx_rework_session'));
   const claimed=request.headers['x-acceptance-scenario'];
   if(claimed!==undefined&&!clockUuid(claimed))throw new ApplicationError('VALIDATION_ERROR','测试场景标识无效',400);
   const roots=(await Promise.all(clockRequestIds(request.params,request.body,request.query).map(id=>clockRoots(runtime.database,id)))).flat();
   if(path==='/digital-production/lifecycle/:kind/:resourceId'){
    const params=request.params as {kind?:unknown;resourceId?:unknown};
    roots.push(...await clockLifecycleRoots(runtime.database,params.kind,params.resourceId));
   }
   const preparation=path.match(/^\/digital-production\/(orders|sources)\/:resourceId\/production-readiness(?:\/(?:materials|material-investment-reminder\/close))?$/);
   if(preparation){
    const {resourceId}=request.params as {resourceId?:unknown};
    if(clockUuid(resourceId)){
     const kind=preparation[1]==='orders'?'order':'source';
     roots.push(...(await clockRoots(runtime.database,resourceId)).filter(root=>root.kind===kind&&root.id===resourceId.toLowerCase()));
    }
   }
   if(/^\/digital-production\/order-time\/requests\/:requestId(?:\/|$)/.test(path))roots.push(...await clockOrderTimeRequestRoots(runtime.database,(request.params as {requestId?:unknown}).requestId));
   const scenes=new Set(roots.map(r=>r.scenarioId).filter((id):id is string=>Boolean(id)));
   if(claimed)scenes.add(claimed as string);
   if(!scenes.size)return;
   if(scenes.size!==1||roots.some(r=>!r.scenarioId))clockConflict('不能混用其他场景或非测试订单');
   const id=[...scenes][0]!;
   if(!roots.length&&!['POST /digital-production/sources','POST /digital-production/sources/drafts','POST /digital-production/orders'].includes(`${request.method} ${path}`))clockConflict('请从测试单原关联入口办理；全局统计不使用单场景测试时间');
   await acceptanceClockActor(request,auth,root,runtime);
   scopes.set(request,id);
  }finally{endClock();}
 });
 app.addHook('onRoute',route=>{
  if(!businessPath(route.url))return;
  const handle=route.handler;
  route.handler=async function(request,reply){
   const id=scopes.get(request);
   if(!id)return handle.call(this,request,reply);
   return runtime.withScenarioLock(id,async()=>{
    reply.header('x-acceptance-clock','scenario');
    let registered:Promise<void>|undefined;
    const register=async()=>{
     if(reply.statusCode>=200 && reply.statusCode<300 && !['GET','HEAD','OPTIONS'].includes(request.method)){
      registered??=runtime.repository.markBusinessMutation(id);
      await registered;
     }
    };
    mutations.set(request,register);
    const result=await handle.call(this,request,reply);
    await register();
    return result;
   });
  };
 });
 app.addHook('onSend',async(request,_reply,payload)=>{
  await mutations.get(request)?.();
  return payload;
 });
}
