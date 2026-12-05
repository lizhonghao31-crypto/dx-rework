import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import type {DevelopmentRevision} from '@dx-rework/contracts/digital-development-rounds';
import type {TrustedActorContext} from '../../apps/api/src/tools/repositories.js';
import {businessNow,ContextBusinessClock} from '../../apps/api/src/acceptance-clock/business-time.js';
import {DigitalDevelopmentService} from '../../apps/api/src/production-platform/development-service.js';
import {captureTechnicalRound} from '../../apps/api/src/production-platform/development-cycle-evidence.js';
import {captureDevelopmentTimeline} from '../../apps/api/src/production-platform/fixed-development-adoption.js';
import {captureDeferredDevelopmentRoute,deferredDevelopmentRoute} from '../../apps/api/src/production-platform/development-native-route.js';
import {developmentSlaPlan} from '../../apps/api/src/production-platform/development-sla-enrollment.js';
import {linkedDevelopmentOrder} from '../../apps/api/src/production-platform/development-native-round.js';
import {readDevelopmentRevisionPlan} from '../../apps/api/src/production-platform/development-round-plan.js';
import {developmentDocumentRow} from '../../apps/api/src/production-platform/development-round-repository.js';
import {assembleQuotation} from '../../apps/api/src/production-platform/quotation-assembly.js';
import {DevelopmentRouteService} from '../../apps/api/src/production-platform/development-route-service.js';
import {DevelopmentTechnicalService} from '../../apps/api/src/production-platform/development-technical-service.js';
import {DigitalProductionTaskService} from '../../apps/api/src/production-platform/task-service.js';

// A fixture for continuity of already-published records from the old release.
// Never use it as evidence of a new publication or a physical sample outcome.
export async function historicalBoardPublicationFixture(db:Pool,actor:TrustedActorContext,sourceId:string,input:DevelopmentRevision,boardOnly=true){
 const client=await db.connect();
 try{
  await client.query('BEGIN');
  const current=await new DigitalDevelopmentService(db,true).read(actor,sourceId,client),document=input.document;
  const original=await developmentDocumentRow(client,sourceId);
  if(current.status!=='published'||current.roundNumber!==input.basedOnRound)throw Error('TEST invalid original historical publication basis');
  const plan=await developmentSlaPlan(client,sourceId),deferred=Boolean(current.preorderPublication&&await deferredDevelopmentRoute(client,sourceId));
  const {route:planned,inherited,affectedNodes}=await readDevelopmentRevisionPlan(client,sourceId,input,current.document!,deferred?2:plan?.route_schema_version,boardOnly);
  const route=input.boardBrief?planned.filter(kind=>kind!=='development_shipping'):planned;
  const roundNumber=input.basedOnRound+1,routeId=randomUUID(),eventId=randomUUID(),version=current.version+1;
  const link=await linkedDevelopmentOrder(client,sourceId);
  await client.query(`INSERT INTO digital_development_rounds(source_id,round_number,based_on_round,document_version,document,origin,customer_comment,internal_problem,explanation,categories,affected_nodes,output_kind,route_nodes,inherited,route_id,created_by,published_at,board_only,board_brief)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,[sourceId,roundNumber,input.basedOnRound,version,JSON.stringify(document),input.origin,
   input.customerComment,input.internalProblem,input.explanation,input.categories,affectedNodes,input.outputKind,route,JSON.stringify(inherited),routeId,actor.actorId,businessNow().toISOString(),boardOnly,input.boardBrief?JSON.stringify(input.boardBrief):null]);
  const cycle=(await client.query('SELECT * FROM digital_development_cycle_rounds WHERE source_id=$1 AND round_number=$2',[sourceId,input.basedOnRound])).rows[0];
  if(cycle)await captureTechnicalRound(client,actor.actorId,sourceId,roundNumber,businessNow().toISOString(),cycle.internal_wash_minutes,Number(cycle.warning_ratio));
  const clock=new ContextBusinessClock(db,client);
  if(plan?.timeline_schema_version===2)await captureDevelopmentTimeline(client,actor.actorId,sourceId,roundNumber,routeId,route,document,version,`TEST historic board:${sourceId}:${roundNumber}`,await clock.read({kind:'source',id:sourceId}));
  await client.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
   VALUES($1,$2,$3,'development_round_published','digital_development',$4,$5)`,[eventId,actor.requestId,actor.actorId,sourceId,JSON.stringify({roundNumber,origin:input.origin,route,affectedNodes,inherited,
    ...(input.boardBrief?{sameOrderBoardRevision:true,basisVersion:input.boardBrief.basisVersion,documentVersion:version}:link?{nativeRoundId:link.current_round_id}:{})})]);
  if(deferred)await captureDeferredDevelopmentRoute(client,actor.actorId,sourceId,roundNumber,routeId,route,document,version,eventId,await clock.read({kind:'source',id:sourceId}));
  if(!input.boardBrief)await new DigitalProductionTaskService(db).supersedeSourceTasksWithClient(client,actor,sourceId,input.basedOnRound,undefined,boardOnly);
  await new DevelopmentRouteService(db).startRound(client,actor,sourceId,route[0]!,routeId,roundNumber);
  await new DevelopmentTechnicalService(db,true).ensurePositionForRound(client,actor,sourceId,roundNumber,routeId);
  if(!input.boardBrief)await assembleQuotation(client,sourceId,actor.actorId,undefined,original);
  await client.query('COMMIT');return {sourceId,roundNumber};
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
