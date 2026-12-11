import {createHash,randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {OrderTimeRuleSchema,OrderTimeStandardSchema} from "@dx-rework/contracts/first-development-order-time";
import {isPatternRoot,patternActorCapabilities} from "../pattern-room/order-authority.js";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

const roleScope=["production_management","owner_group"];

// Identity refresh locks the mapping before its app_users row. A multi-table
// FOR SHARE would acquire executor-chosen row order and can deadlock with it.
export async function lockFirstDevelopmentIdentity(db:Pick<PoolClient,"query">,userId:string) {
  await db.query("SELECT id FROM identity_mappings WHERE user_id=$1 AND active AND employed ORDER BY id FOR SHARE",[userId]);
}
export async function canManageFirstDevelopment(db:PoolClient,actor:TrustedActorContext,lock=false) {
  if(lock)await lockFirstDevelopmentIdentity(db,actor.actorId);
  if(isPatternRoot(actor))return (await db.query<{allowed:boolean}>("SELECT access_is_root_actor($1) allowed",[actor.actorId])).rows[0]?.allowed===true;
  if(!patternActorCapabilities(actor).includes("todo:view"))return false;
  return Boolean((await db.query(`SELECT 1 FROM app_users u
    JOIN user_role_assignments a ON a.user_id=u.id AND a.revoked_at IS NULL AND a.role_code=ANY($2::text[])
    JOIN business_roles r ON a.role_code=r.role_code AND r.enabled
    JOIN identity_mappings i ON i.user_id=u.id AND i.active AND i.employed
    WHERE u.id=$1 AND u.enabled AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)
    ${lock?"FOR SHARE OF u,a,r":""}`,[actor.actorId,actor.actorRoles.filter(r=>roleScope.includes(r))])).rowCount);
}
export async function firstDevelopmentActiveRole(db:Pick<PoolClient,"query">,userId:string,role:string,lock=false) {
  if(lock)await lockFirstDevelopmentIdentity(db,userId);
  return Boolean((await db.query(`SELECT 1 FROM app_users u
    JOIN user_role_assignments a ON a.user_id=u.id AND a.revoked_at IS NULL AND a.role_code=$2
    JOIN business_roles r ON a.role_code=r.role_code AND r.enabled
    JOIN identity_mappings i ON i.user_id=u.id AND i.active AND i.employed
    WHERE u.id=$1 AND u.enabled AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)
    ${lock?"FOR SHARE OF u,a,r":""}`,[userId,role])).rowCount);
}

// The setup writer and handoff commands share the lifecycle transaction lock.
export async function readFirstDevelopmentFixedCutter(db:PoolClient,lock=false) {
  const row=(await db.query<{version:number;worker_id:string;display_name:string}>(`SELECT f.version,f.worker_id,u.display_name
    FROM digital_development_fixed_cutting f JOIN app_users u ON u.id=f.worker_id ORDER BY f.version DESC LIMIT 1`)).rows[0];
  return {version:row?.version??0,assigneeId:row?.worker_id??null,assigneeName:row?.display_name??null,
    valid:Boolean(row&&await firstDevelopmentActiveRole(db,row.worker_id,"pattern_room_worker",lock))};
}

const componentCode=z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9]{0,11}$/);
export const firstDevelopmentNumberSettings=z.object({boys:componentCode.nullable(),girls:componentCode.nullable(),
  designers:z.array(z.object({userId:z.uuid(),code:componentCode}).strict()).max(2000)}).strict();
const scope={
  order_creation:"event", development_materials:"work", development_pattern:"work", development_cutting:"work",
  development_sewing:"work", development_tail_check:"work", development_confirmation:"event", development_accessories:"work",
  development_sewing_transfer:"included",development_cycle_normal:"supervision",
  development_printing:"work",development_embroidery:"work",development_craft_dispatch:"included",development_craft_return:"included",
  development_pre_wash_check:"work",development_washing:"work",development_washing_dispatch:"included",
} as const;
const settingsNodes=z.partialRecord(z.enum(Object.keys(scope)),OrderTimeRuleSchema).superRefine((nodes,ctx)=>{
  for(const [name,kind] of Object.entries(scope)){
    const v=nodes[name];
    if(!v&&["development_accessories","development_printing","development_embroidery","development_craft_dispatch","development_craft_return","development_pre_wash_check","development_washing","development_washing_dispatch"].includes(name))continue;
    if(!v||v.kind!==kind||v.minutes===null||(v.minutes>0&&!v.calendar))
      ctx.addIssue({code:"custom",path:[name],message:"请保存该原时效节点适用的时长和日历，不能修改节点性质"});
  }
});
const brand=z.object({code:z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9-]{0,39}$/).refine(v=>v!=="DEV"),
  name:z.string().trim().min(1).max(100),productGroups:z.array(z.enum(["男装","女装","男童","女童"])).min(1).max(4)}).strict();
export const firstDevelopmentSetupInput=z.object({
  expectedVersion:z.number().int().min(0),
  values:z.object({
    time:z.object({stageBufferMinutes:z.number().int().min(0).max(525600),nodes:settingsNodes}).strict(),
    numbering:firstDevelopmentNumberSettings,
    cutterId:z.uuid(), newBrand:brand.optional(),
  }).strict(),
  reason:z.string().trim().min(1).max(300),
}).strict();
type Setup=z.infer<typeof firstDevelopmentSetupInput>;
const forbidden=()=>new ApplicationError("FORBIDDEN","当前账号无权维护首轮开发样板设置",403);
const invalid=(message:string)=>new ApplicationError("DEVELOPMENT_PILOT_SETTINGS",message,409);
const setupCommand="first-development-pilot-settings";
export const firstDevelopmentSettingsPath="/digital-production/pilot-settings";

export class FirstDevelopmentSettings {
  constructor(private readonly database:Pool){}
  private async snapshot(db:PoolClient){
    const standard=(await db.query<{standard_id:string;version:number;standard_json:unknown}>(
      "SELECT standard_id,version,standard_json FROM digital_order_time_standards ORDER BY version DESC LIMIT 1")).rows[0];
    const number=(await db.query<{version:number;values_json:unknown}>(
      "SELECT version,values_json FROM digital_order_number_settings ORDER BY version DESC LIMIT 1")).rows[0];
    const cutter=(await db.query<{version:number;worker_id:string}>(
      "SELECT version,worker_id FROM digital_development_fixed_cutting ORDER BY version DESC LIMIT 1")).rows[0];
    const time=standard?OrderTimeStandardSchema.parse(standard.standard_json):null;
    const values=time&&number&&cutter?{time:{nodes:time.nodes,stageBufferMinutes:time.stageBufferMinutes},
      numbering:firstDevelopmentNumberSettings.parse(number.values_json),cutterId:cutter.worker_id}:null;
    return {standard,number,cutter,values,version:Math.max(standard?.version??0,number?.version??0,cutter?.version??0)};
  }
  async read(actor:TrustedActorContext) {
    const db=await this.database.connect();
    try{
      await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      if(!await canManageFirstDevelopment(db,actor))throw forbidden();
      const {version,values}=await this.snapshot(db);
      const people=(await db.query<{userId:string;name:string;role:string}>(`SELECT DISTINCT u.id "userId",u.display_name name,a.role_code role
        FROM app_users u JOIN user_role_assignments a ON a.user_id=u.id AND a.revoked_at IS NULL
        JOIN business_roles b ON b.role_code=a.role_code AND b.enabled JOIN identity_mappings i ON i.user_id=u.id AND i.active AND i.employed
        WHERE u.enabled AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)
        AND a.role_code IN ('sample_designer','pattern_room_worker') ORDER BY name,"userId",role`)).rows;
      const brands=(await db.query<{code:string;name:string}>("SELECT code,name FROM digital_production_customers WHERE enabled ORDER BY code")).rows;
      await db.query("COMMIT");return {version,values,people,brands};
    }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
  }
  async save(actor:TrustedActorContext,input:Setup,key:string) {
    if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))throw new ApplicationError("VALIDATION_ERROR","缺少有效操作标识",400);
    const db=await this.database.connect();
    try{
      await db.query("BEGIN");
      const ledger=new TaskLifecycleRepository(db);
      await ledger.holdLifecycleLock();
      if(!await canManageFirstDevelopment(db,actor,true))throw forbidden();
      const hash=createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const prior=await ledger.readReceipt(actor.actorId,setupCommand,key);
      if(prior){
        if(prior.payload_hash!==hash)throw invalid("同一操作标识不能用于不同配置");
        await db.query("COMMIT");return prior.response;
      }
      const current=await this.snapshot(db),{numbering,cutterId,time,newBrand}=input.values;
      if(current.version!==input.expectedVersion)throw invalid("配置已更新，请刷新后重试");
      if(!numbering.designers.length||new Set(numbering.designers.map(v=>v.userId)).size!==numbering.designers.length||
          new Set(numbering.designers.map(v=>v.code)).size!==numbering.designers.length)
        throw invalid("请填写已授权设计师的唯一编号");
      for(const v of [...numbering.designers].sort((a,b)=>a.userId.localeCompare(b.userId))){
        if(!await firstDevelopmentActiveRole(db,v.userId,"sample_designer",true))throw invalid("选择的设计师不是当前有效设计师");
      }
      if(!await firstDevelopmentActiveRole(db,cutterId,"pattern_room_worker",true))throw invalid("请选择当前有效的固定裁板师傅");
      if(newBrand){
        if(new Set(newBrand.productGroups).size!==newBrand.productGroups.length)throw invalid("同一品牌的产品组不能重复");
        const inserted=await db.query(`INSERT INTO digital_production_customers(code,name,product_groups)
          VALUES($1,$2,$3) ON CONFLICT(code) DO NOTHING`,[newBrand.code,newBrand.name,newBrand.productGroups]);
        if(!inserted.rowCount)throw invalid("品牌编码已存在，请沿用原品牌，不覆盖已有设置");
      }
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended('digital-order-number-settings',0))");
      const version=current.version+1,id=randomUUID();
      const standard=OrderTimeStandardSchema.parse({version:"order-time-standard-v1",revision:version,reference:"order-time-company:"+id,...time});
      await db.query(`INSERT INTO digital_order_time_standards(standard_id,version,standard_json,source_standard_id,source_reference,created_by,request_key)
        VALUES($1,$2,$3,$4,$5,$6,$7)`,[id,version,JSON.stringify(standard),current.standard?.standard_id??null,
        current.standard?"order-time-company:"+current.standard.standard_id:null,actor.actorId,"pilot:"+createHash("sha256").update(actor.actorId+":"+key).digest("hex")]);
      await db.query("INSERT INTO digital_order_number_settings(version,values_json,created_by) VALUES($1,$2,$3)",[version,JSON.stringify(numbering),actor.actorId]);
      await db.query("INSERT INTO digital_development_fixed_cutting(version,worker_id,changed_by,reason) VALUES($1,$2,$3,$4)",[version,cutterId,actor.actorId,input.reason]);
      await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,before_state,after_state)
        VALUES($1,$2,$3,'digital_first_development_setup','digital_production_settings',$4,$5,$6)`,
      [randomUUID(),actor.requestId,actor.actorId,id,JSON.stringify({version:current.version}),
        JSON.stringify({version,reason:input.reason,cutterId,designers:numbering.designers.map(v=>v.userId),newBrand:newBrand?.code??null})]);
      const receipt={version};
      await ledger.appendReceipt(actor.actorId,setupCommand,key,hash,receipt);
      await db.query("COMMIT");return receipt;
    }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
  }
}
