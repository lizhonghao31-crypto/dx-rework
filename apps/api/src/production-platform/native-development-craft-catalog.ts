import {randomUUID,createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {SpecialCraftDefinitionSchema,type CraftStepChoice} from "@dx-rework/contracts/first-development-craft";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {isRootActor} from "../access/business-authority.js";
import {firstDevelopmentActiveRole,lockFirstDevelopmentIdentity} from "./first-development-settings.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

export const nativeSpecialCraftInput=z.object({
 id:z.uuid().nullable(),expectedVersion:z.number().int().nonnegative(),definition:SpecialCraftDefinitionSchema,
}).strict();
type CatalogRow={craft_id:string;version:number;definition:unknown;recorded_at:Date};
const asVersion=(row:CatalogRow)=>({id:row.craft_id,version:row.version,definition:SpecialCraftDefinitionSchema.parse(row.definition),
 recordedAt:row.recorded_at.toISOString()});
const stale=(message:string):never=>{throw new ApplicationError("SPECIAL_CRAFT_CONFLICT",message,409);};
const denied=():never=>{throw new ApplicationError("FORBIDDEN","当前账号无权办理特殊工艺设置",403);};
const catalogueRoles=["production_management","owner_group"] as const;
const chooseRoles=["sample_designer","order_merchandiser","development_clerk",...catalogueRoles] as const;
async function permitted(db:PoolClient,actor:TrustedActorContext,roles:readonly string[],lock:boolean){
 if(isRootActor(actor)){
  if(lock)await lockFirstDevelopmentIdentity(db,actor.actorId);
  return (await db.query<{ok:boolean}>("SELECT access_is_root_actor($1) AS ok",[actor.actorId])).rows[0]?.ok===true;
 }
 for(const role of roles)if(actor.actorRoles.includes(role)&&await firstDevelopmentActiveRole(db,actor.actorId,role,lock))return true;
 return false;
}

export class NativeDevelopmentCraftCatalog{
 constructor(private readonly pool:Pool){}
 private async tx<T>(write:boolean,action:(db:PoolClient,ledger:TaskLifecycleRepository)=>Promise<T>){
  const db=await this.pool.connect();
  try{
   await db.query(write?"BEGIN":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   const ledger=new TaskLifecycleRepository(db);
   if(write)await db.query("SELECT pg_advisory_xact_lock(hashtextextended('special-craft-library-v1',0))");
   const result=await action(db,ledger);await db.query("COMMIT");return result;
  }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
 }
 list(actor:TrustedActorContext,choices=false){
  return this.tx(false,async db=>{
   if(!await permitted(db,actor,choices?chooseRoles:[...catalogueRoles,"pmc"],false))return denied();
   const {rows}=await db.query<CatalogRow>(`SELECT v.* FROM digital_special_craft_heads h
    JOIN digital_special_craft_versions v ON v.craft_id=h.craft_id AND v.version=h.current_version
    ${choices?"WHERE v.definition->>'enabled'='true'":""} ORDER BY v.definition->>'name',v.craft_id`);
   return {items:rows.map(asVersion)};
  });
 }
 save(actor:TrustedActorContext,input:z.infer<typeof nativeSpecialCraftInput>,key:string){
  return this.tx(true,async(db,ledger)=>{
   if(!await permitted(db,actor,catalogueRoles,true))return denied();
   if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))return stale("缺少工艺设置的原操作标识");
   const command="special-craft-library:save",hash=createHash("sha256").update(JSON.stringify(input)).digest("hex"),
    recorded=await ledger.readReceipt(actor.actorId,command,key);
   if(recorded){
    if(recorded.payload_hash!==hash)return stale("原操作标识不能用于不同内容");
    return recorded.response;
   }
   const head=input.id?(await db.query<{current_version:number}>("SELECT current_version FROM digital_special_craft_heads WHERE craft_id=$1 FOR UPDATE",[input.id])).rows[0]:undefined;
   if(input.id&&!head||(head?.current_version??0)!==input.expectedVersion)return stale("特殊工艺设置已更新，请重新读取");
   const id=input.id??randomUUID(),version=input.expectedVersion+1;
   const inserted=(await db.query<CatalogRow>(`INSERT INTO digital_special_craft_versions(craft_id,version,definition,created_by)
    VALUES($1,$2,$3,$4) RETURNING *`,[id,version,input.definition,actor.actorId])).rows[0]!;
   await db.query(`INSERT INTO digital_special_craft_heads(craft_id,current_version) VALUES($1,$2)
    ON CONFLICT(craft_id) DO UPDATE SET current_version=EXCLUDED.current_version`,[id,version]);
   await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
    VALUES($1,$2,$3,'special_craft_saved','special_craft',$4,$5)`,[randomUUID(),actor.requestId,actor.actorId,id,{version,enabled:input.definition.enabled}]);
   const value=asVersion(inserted);
   await ledger.appendReceipt(actor.actorId,command,key,hash,value);
   return value;
  });
 }
}

/** Check the original management-owned snapshot, not an option supplied by
 * the browser. A retained exact selection may survive later disablement. */
export async function validateNativeDevelopmentCraftSelection(db:PoolClient,selected:readonly CraftStepChoice[],previous:readonly CraftStepChoice[]){
 for(const item of selected){
  if(item.craftKind!=="special")continue;
  const option=item.specialCraft;
  if(!option)return stale("请选择具体特殊工艺");
  const retained=previous.some(prior=>prior.craftKind==="special"&&isDeepStrictEqual(prior.specialCraft,option));
  const stored=(await db.query<CatalogRow>(`SELECT v.* FROM digital_special_craft_versions v
   JOIN digital_special_craft_heads h ON h.craft_id=v.craft_id
   WHERE v.craft_id=$1 AND v.version=$2 AND ($3 OR h.current_version=v.version AND v.definition->>'enabled'='true') FOR SHARE OF h`,
  [option.id,option.version,retained])).rows[0];
  if(!stored||!isDeepStrictEqual(asVersion(stored),option))return stale("特殊工艺设置已变化，请重新选择");
  if(option.definition.development.minutes===null||option.definition.development.calendar===null)
   return stale("本单适用工艺的用时和计时日历尚未设置");
 }
}
