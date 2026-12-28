import type {PreparationResource} from '@dx-rework/contracts/production-readiness';
import {warehouseWork} from './warehouse-role.js';
import type {TrustedActorContext} from '../tools/repositories.js';
import {DigitalProductionAccessPolicy,digitalForbidden} from './access-policy.js';
import {preparationAvailable,type PreparationDB} from './preparation-material-repository.js';

export async function assignedWarehousePreparationResources(db:PreparationDB,actor:TrustedActorContext):Promise<PreparationResource[]>{
 const policy=new DigitalProductionAccessPolicy(db);
 let active=false;
 for(const role of ['warehouse_receiver','warehouse_supervisor'] as const){
  if(actor.actorRoles.includes(role)&&await policy.activeRole(actor.actorId,role)){active=true;break;}
 }
 if(!active)return digitalForbidden();
 if(!await preparationAvailable(db))return [];
 return warehouseWork(db,actor.actorId);
}
