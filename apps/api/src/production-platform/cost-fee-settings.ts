import {createHash,randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {CostFeesSchema,type CostFees} from '@dx-rework/contracts/digital-quotation';
import type {TrustedActorContext} from '../tools/repositories.js';
import {ApplicationError} from '../platform/errors.js';

type Db=Pick<PoolClient,'query'>;
const ready=async(db:Db)=>Boolean((await db.query("SELECT to_regclass('digital_source_cost_fees') AS relation")).rows[0]?.relation);

export async function freezeCostFees(db:Db,id:string,parent?:string){
 if(!await ready(db))return;
 if(parent)await db.query('INSERT INTO digital_source_cost_fees(source_id,version) SELECT $1,version FROM digital_source_cost_fees WHERE source_id=$2',[id,parent]);
 else await db.query('INSERT INTO digital_source_cost_fees(source_id,version) SELECT $1,version FROM digital_cost_fee_versions ORDER BY version DESC LIMIT 1',[id]);
}
export async function sourceCostFees(db:Db,id:string){
 if(!await ready(db))return;
 const row=(await db.query('SELECT f.version,f.amounts FROM digital_source_cost_fees s JOIN digital_cost_fee_versions f USING(version) WHERE s.source_id=$1',[id])).rows[0];
 return row?CostFeesSchema.parse(row):undefined;
}
export async function costFees(db:Db){
 return CostFeesSchema.parse((await db.query('SELECT version,amounts FROM digital_cost_fee_versions ORDER BY version DESC LIMIT 1')).rows[0]);
}
// Called only inside the existing settings write transaction, after its authority and clock checks.
export async function saveFees(db:PoolClient,actor:TrustedActorContext,raw:CostFees,key:string){
 const input=CostFeesSchema.parse(raw);
 if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))throw new ApplicationError('VALIDATION_ERROR','缺少本次保存标识',400);
 await db.query("SELECT pg_advisory_xact_lock(hashtext('digital-cost-fee-settings'))");
 const command='cost-fees:save',hash=createHash('sha256').update(JSON.stringify(input)).digest('hex');
 const prior=(await db.query('SELECT payload_hash,response FROM digital_production_commands WHERE actor_id=$1 AND command=$2 AND key=$3',[actor.actorId,command,key])).rows[0];
 if(prior){
  if(prior.payload_hash!==hash)throw new ApplicationError('COST_FEES_CONFLICT','同一次保存的内容已改变',409);
  return CostFeesSchema.parse(prior.response);
 }
 if((await costFees(db)).version!==input.version)throw new ApplicationError('COST_FEES_CONFLICT','默认费用已更新，请重新读取后核对',409);
 const result={version:input.version+1,amounts:input.amounts},id=randomUUID();
 await db.query('INSERT INTO digital_cost_fee_versions(version,amounts,created_by) VALUES($1,$2,$3)',[result.version,result.amounts,actor.actorId]);
 await db.query('INSERT INTO digital_production_commands(actor_id,command,key,payload_hash,response) VALUES($1,$2,$3,$4,$5)',[actor.actorId,command,key,hash,result]);
 await db.query("INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state) VALUES($1,$2,$3,'cost_fees_saved','cost_fee_version',$4,$5)",[randomUUID(),actor.requestId,actor.actorId,id,result]);
 return result;
}
