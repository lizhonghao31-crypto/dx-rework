import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import type {TrustedActorContext} from '../../apps/api/src/tools/repositories.js';
import {ContextBusinessClock} from '../../apps/api/src/acceptance-clock/business-time.js';
import {OrderClosureService} from '../../apps/api/src/production-platform/order-closure-service.js';

// Only in isolated test fixtures. Model a pre-retirement snapshot so historical
// reads and protections remain covered after both application routes are gone.
export async function archivedSpecialClosure(db:Pool,actor:TrustedActorContext,id:string,reason:string){
 const service=new OrderClosureService(db),sheet=await service.read(actor,id);
 const audit=randomUUID(),at=(await new ContextBusinessClock(db).read({kind:'order',id})).now;
 await db.query("INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state) VALUES($1,$2,$3,'digital.order.special_close','digital_production_order',$4,$5)",[audit,actor.requestId,actor.actorId,id,JSON.stringify({reason,outstanding:sheet.outstanding,revision:sheet.revision})]);
 await db.query('INSERT INTO digital_order_closures(production_order_id,reason,outstanding,source_revision,closed_by,audit_event_id,closed_at) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,reason,JSON.stringify(sheet.outstanding),sheet.revision,actor.actorId,audit,at]);
 return service.read(actor,id);
}
