import {randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {DevelopmentDocumentSchema} from "@dx-rework/contracts/first-development-form";
import type {InstructionDocument} from "@dx-rework/contracts/first-development-instruction";
import {isRootActor} from "../access/business-authority.js";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {activeC2WarehouseRole} from "./c2-warehouse-cutting-read.js";
import {canManageFirstDevelopment} from "./first-development-settings.js";
import {formalHash} from "./formal-order-time.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

export const C2AccessoryRecord=z.object({kind:z.literal("accessories_ready"),scopeRef:z.literal("whole"),
 instructionVersion:z.number().int().positive(),expectedVersion:z.number().int().nonnegative(),
 expectedBasis:z.string().regex(/^[a-f0-9]{64}$/),state:z.enum(["ready","partial"]),
 occurredAt:z.iso.datetime({offset:true}),note:z.string().trim().min(1).max(1000)}).strict();
type Actor=TrustedActorContext;
type DB=Pick<PoolClient,"query">;
type Scope={production_order_id:string;source_id:string;source_version:number;source_round:number;instructionVersion:number;
 sourceDocument:unknown;document:InstructionDocument;warehouseWorkerId:string|null};
const missing=():never=>{throw new ApplicationError("NOT_FOUND","未找到本单当前已发布的辅料依据",404);};
const forbidden=():never=>{throw new ApplicationError("FORBIDDEN","仅本单原仓管可登记辅料实物备齐",403);};
const conflict=(message:string):never=>{throw new ApplicationError("PREPARATION_CONFLICT",message,409);};

async function scope(db:DB,id:string){
 return (await db.query<Scope>(`SELECT o.production_order_id,o.source_id,o.source_version,o.source_round,
  v.version AS "instructionVersion",source.document AS "sourceDocument",v.document,
  (SELECT p.warehouse_worker_id FROM digital_preparation_responsibilities p WHERE p.production_order_id=o.production_order_id
   ORDER BY p.version DESC LIMIT 1) AS "warehouseWorkerId"
  FROM digital_production_orders o JOIN digital_development_documents source ON source.source_id=o.source_id
   AND source.version=o.source_version AND source.status='published'
  JOIN digital_instruction_documents d USING(production_order_id)
  JOIN digital_instruction_versions v ON v.production_order_id=d.production_order_id AND v.version=d.published_version
    AND v.source_round=o.source_round
  JOIN digital_instruction_preparation_bases b ON b.production_order_id=v.production_order_id AND b.instruction_version=v.version
  JOIN digital_preparation_rule_adoptions a ON a.resource_kind='order' AND a.resource_id=o.production_order_id
    AND a.creation_event_id=o.creation_event_id AND a.rule_version='production-readiness-20261101'
  WHERE o.production_order_id=$1 AND d.source_version=o.source_version AND d.source_round=o.source_round`,[id])).rows[0]??null;
}

async function readBasis(db:DB,p:Scope){
 const source=DevelopmentDocumentSchema.parse(p.sourceDocument).materials.filter(m=>m.category==="辅料"&&m.name.trim());
 const instruction=p.document.accessories;
 const byId=new Map(source.map(m=>[m.materialId,{id:m.materialId,name:m.name,specification:m.specification}]));
 for(const m of instruction)byId.set(m.id,{id:m.id,name:m.name,specification:m.specification});
 const materials=[...byId.values()];
 // As in Release, a mere edit to unrelated text or version is not a change
 // of materials. A changed requirement, PO mapping or source identity is.
 const basis=formalHash([p.source_id,p.source_round,
  source.map(m=>[m.materialId,m.name,m.color,m.specification,m.width,m.weight,m.composition,m.garmentColor])
    .sort((a,b)=>String(a[0]).localeCompare(String(b[0]))),instruction,[...(await db.query(
     "SELECT line_id,color FROM digital_production_po_lines WHERE production_order_id=$1 ORDER BY line_id",[p.production_order_id])).rows]]);
 const head=(await db.query<{recordId:string;version:number;state:"ready"|"partial";occurredAt:string;
    body:{basis:string;note:string;instructionVersion:number}}>(`SELECT record_id AS "recordId",version,state,occurred_at AS "occurredAt",body
  FROM digital_preparation_material_versions WHERE production_order_id=$1 AND resource_kind='order' AND resource_id=$1
    AND kind='accessories_ready' AND scope_ref='whole' ORDER BY version DESC LIMIT 1`,[p.production_order_id])).rows[0];
 const record=head?{recordId:head.recordId,version:head.version,state:head.state,occurredAt:head.occurredAt,note:head.body.note,
  instructionVersion:head.body.instructionVersion,valid:head.body.basis===basis}:null;
 return {orderId:p.production_order_id,instructionVersion:p.instructionVersion,basis,materials,record,ready:!materials.length||Boolean(record?.valid&&record.state==="ready")};
}

export async function readC2AccessoryReadiness(db:DB,id:string,instructionVersion:number){
 const p=await scope(db,id);
 return p?.instructionVersion===instructionVersion?readBasis(db,p):null;
}

/** One derived actionable item per current preparation. It doesn't write a
 * second task or treat a material receipt as paper/marker completion. */
export async function hasC2AccessorySupplement(db:DB,id:string){
 const candidate=(await db.query<{version:number}>(`SELECT p.instruction_version AS version FROM digital_bulk_preparations p
  JOIN digital_instruction_documents d ON d.production_order_id=p.production_order_id AND d.published_version=p.instruction_version
  JOIN digital_production_tasks t ON t.route_instance_id=p.preparation_id AND t.node_key='bulk_pattern' AND t.state='ready'
  WHERE p.production_order_id=$1 AND EXISTS(SELECT 1 FROM (
    SELECT DISTINCT ON(kind) complete,pending_material_ids FROM digital_bulk_work_ranges WHERE task_id=t.task_id
    ORDER BY kind,version DESC) r WHERE NOT r.complete AND cardinality(r.pending_material_ids)>0)`,[id])).rows[0];
 if(!candidate)return false;
 const state=await readC2AccessoryReadiness(db,id,candidate.version);
 return Boolean(state?.materials.length&&!state.ready);
}

export class C2NativeAccessoryReadiness{
 constructor(private readonly database:Pool,private readonly now=()=>new Date()){}
 private async run<T>(actor:Actor,id:string,write:boolean,action:(db:PoolClient,p:Scope,ledger:TaskLifecycleRepository)=>Promise<T>){
  const db=await this.database.connect(),ledger=new TaskLifecycleRepository(db);
  try{
   await db.query(write?"BEGIN":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   if(write)await ledger.holdLifecycleLock();
   const p=await scope(db,id)??missing();
   const root=isRootActor(actor)&&await canManageFirstDevelopment(db,actor,write);
   if(!root&&(p.warehouseWorkerId!==actor.actorId||!await activeC2WarehouseRole(db,actor,write)))return forbidden();
   const value=await action(db,p,ledger);
   await db.query("COMMIT");return value;
  }catch(e){await db.query("ROLLBACK");throw e;}finally{db.release();}
 }
 read(actor:Actor,id:string){return this.run(actor,id,false,(db,p)=>readBasis(db,p));}
 record(actor:Actor,id:string,input:z.infer<typeof C2AccessoryRecord>,key:string){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))conflict("缺少操作标识");
  return this.run(actor,id,true,async(db,p,ledger)=>{
   if(p.instructionVersion!==input.instructionVersion)conflict("原制单版本已变化，请重新核对辅料");
   const cmd=`preparation:order:${id}:accessories_ready`,hash=formalHash(input);
   const prior=await ledger.readReceipt(actor.actorId,cmd,key);
   if(prior){if(prior.payload_hash!==hash)conflict("同一操作标识不能用于其他内容");return prior.response;}
   const latest=await readBasis(db,p);
   if(!latest.materials.length)conflict("本制单没有需要登记的辅料");
   if(latest.basis!==input.expectedBasis||(latest.record?.version??0)!==input.expectedVersion)
    conflict("本次辅料依据或实物记录已变化，请重新核对");
   if(Date.parse(input.occurredAt)>this.now().getTime())conflict("实际备齐时间不能在未来");
   const recordId=latest.record?.recordId??randomUUID(),version=input.expectedVersion+1;
   await db.query(`INSERT INTO digital_preparation_material_versions(record_id,version,production_order_id,resource_kind,resource_id,
    kind,scope_ref,state,occurred_at,body,actor_id) VALUES($1,$2,$3,'order',$3,'accessories_ready','whole',$4,$5,$6,$7)`,
    [recordId,version,id,input.state,input.occurredAt,JSON.stringify({basis:latest.basis,note:input.note,
      instructionVersion:p.instructionVersion,sourceVersion:p.source_version}),actor.actorId]);
   const result=await readBasis(db,p);
   await ledger.appendReceipt(actor.actorId,cmd,key,hash,result);
   return result;
  });
 }
}
