import {readC2AccessoryReadiness} from "./c2-native-accessory-readiness.js";
import {activeC2WarehouseRole} from "./c2-warehouse-cutting-read.js";
import {preshrinkBasisRevision,readC2MaterialEvidence} from "./c2-native-cutting-readiness.js";
import {randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import type {FirstInstructionDraft,InstructionDocument} from "@dx-rework/contracts/first-development-instruction";
import type {TrustedActorContext} from "../tools/repositories.js";
import {ApplicationError} from "../platform/errors.js";
import {canManageFirstDevelopment,firstDevelopmentActiveRole} from "./first-development-settings.js";
import {readNativeInstructionReadiness} from "./c2-native-instruction-readiness.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";
import {formalHash} from "./formal-order-time.js";

export const C2BulkDispatch=z.object({instructionVersion:z.number().int().positive(),expectedVersion:z.number().int().nonnegative(),
 patternWorkerId:z.uuid(),cuttingWorkerId:z.uuid().nullable()}).strict();
export const C2BulkComplete=z.object({taskId:z.uuid(),instructionVersion:z.number().int().positive(),kind:z.enum(["纸样完成","唛架完成","预缩完成"]),
 lineIds:z.array(z.uuid()).min(1).max(50),expectedReadinessRevision:z.string().regex(/^[0-9a-f]{64}$/).optional(),note:z.string().trim().min(1).max(1000),
 range:z.object({expectedVersion:z.number().int().nonnegative(),complete:z.boolean(),pendingMaterialIds:z.array(z.uuid()).max(200)}).strict().optional()}).strict();
type Actor=TrustedActorContext;
type Order={production_order_id:string;source_id:string;source_round:number;source_version:number;creation_event_id:string};
type Published=Order&{instructionVersion:number;document:InstructionDocument;order:FirstInstructionDraft["order"];technicalRevision:string};
type Preparation={id:string;preshrink:string};
type Dispatch={version:number;patternWorkerId:string;cuttingWorkerId:string|null};
type BulkTask={taskId:string;kind:"bulk_pattern"|"bulk_cutting"|"warehouse_preshrink";assigneeId:string|null;state:string};
type FactKind=z.infer<typeof C2BulkComplete>["kind"]|"纸样派交"|"无需预缩"|"裁床派发";
type Queryable=Pick<PoolClient,"query">;
const missing=():never=>{throw new ApplicationError("NOT_FOUND","没有本单当前发布版的原产前任务或授权",404);};
const forbidden=():never=>{throw new ApplicationError("FORBIDDEN","当前岗位不得代办原产前任务",403);};
const conflict=(message:string):never=>{throw new ApplicationError("PREPARATION_CONFLICT",message,409);};

async function publication(db:Queryable,id:string){
 return (await db.query<Published>(`SELECT o.production_order_id,o.source_id,o.source_round,o.source_version,o.creation_event_id,
  v.version AS "instructionVersion",v.document,v.order_snapshot AS "order",b.technical_revision AS "technicalRevision"
  FROM digital_production_orders o JOIN digital_instruction_documents d USING(production_order_id)
  JOIN digital_instruction_versions v ON v.production_order_id=o.production_order_id AND v.version=d.published_version AND v.source_round=o.source_round
  JOIN digital_instruction_preparation_bases b ON b.production_order_id=v.production_order_id AND b.instruction_version=v.version
  JOIN digital_formal_order_time_plans t ON t.production_order_id=o.production_order_id
  JOIN digital_development_documents original ON original.source_id=o.source_id AND original.version=o.source_version AND original.status='published'
  WHERE o.production_order_id=$1 AND d.source_version=o.source_version
   AND (v.document->>'secondaryCraft'='无' OR (coalesce(v.document->>'secondaryCraft','沿用开发')='沿用开发'
    AND original.document->>'craft'='无' AND jsonb_array_length(coalesce(original.document->'craftSteps','[]'::jsonb))=0))`,[id])).rows[0]??null;
}
async function current(db:Queryable,p:Published){
 return (await db.query<Preparation>(`SELECT preparation_id AS id,preshrink FROM digital_bulk_preparations
  WHERE production_order_id=$1 AND instruction_version=$2 AND source_id=$3 AND source_round=$4`,
  [p.production_order_id,p.instructionVersion,p.source_id,p.source_round])).rows[0]??null;
}
async function dispatch(db:Queryable,prep:Preparation|null){
 if(!prep)return null;
 return (await db.query<Dispatch>(`SELECT version,pattern_worker_id AS "patternWorkerId",cutting_worker_id AS "cuttingWorkerId"
  FROM digital_bulk_dispatch WHERE preparation_id=$1`,[prep.id])).rows[0]??null;
}
async function tasks(db:Queryable,prep:Preparation|null){
 if(!prep)return [];
 return (await db.query<BulkTask>(`SELECT t.task_id AS "taskId",a.task_kind AS kind,a.assignee_id AS "assigneeId",t.state
  FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
  WHERE t.route_instance_id=$1 AND a.task_kind IN ('bulk_pattern','bulk_cutting','warehouse_preshrink') ORDER BY a.task_kind`,[prep.id])).rows;
}
async function facts(db:Queryable,prep:Preparation|null){
 if(!prep)return [];
 return (await db.query<{kind:FactKind}>(`SELECT kind FROM digital_bulk_preparation_facts WHERE preparation_id=$1 ORDER BY recorded_at,fact_id`,[prep.id])).rows.map(r=>r.kind);
}
async function ranges(db:Queryable,prep:Preparation|null){
 if(!prep)return [];
 return (await db.query<{kind:"纸样完成"|"唛架完成";version:number;lineIds:string[];complete:boolean;pendingMaterialIds:string[];note:string}>(
  `SELECT DISTINCT ON(kind) kind,version,line_ids AS "lineIds",complete,pending_material_ids AS "pendingMaterialIds",note
   FROM digital_bulk_work_ranges WHERE preparation_id=$1 ORDER BY kind,version DESC`,[prep.id])).rows;
}
async function accessoryRangeBasis(db:Queryable,p:Published,revision:string|null){
 if(!revision)return {current:null,revision:null};
 const current=await readC2AccessoryReadiness(db,p.production_order_id,p.instructionVersion);
 return {current,revision:current&&formalHash([p.production_order_id,p.instructionVersion,revision,current.basis,
  current.record?.recordId,current.record?.version,current.record?.valid,current.ready])};
}
async function fact(db:PoolClient,actor:Actor,prep:Preparation,kind:FactKind,taskId:string|null,payload:unknown={}){
 await db.query(`INSERT INTO digital_bulk_preparation_facts(fact_id,preparation_id,kind,task_id,actor_id,payload)
  VALUES($1,$2,$3,$4,$5,$6)`,[randomUUID(),prep.id,kind,taskId,actor.actorId,JSON.stringify(payload)]);
}
async function createTask(db:PoolClient,actor:Actor,prep:Preparation,p:Published,kind:BulkTask["kind"],role:string,assignee:string|null){
 const id=randomUUID(),ledger=new TaskLifecycleRepository(db);
 await db.query(`INSERT INTO digital_production_task_access(task_id,production_order_id,source_id,task_kind,required_role,assignee_id,created_by)
  VALUES($1,$2,$3,$4,$5,$6,$7)`,[id,p.production_order_id,p.source_id,kind,role,assignee,actor.actorId]);
 await ledger.insertTask(id,kind,prep.id,p.instructionVersion,1);
 // This is a task-ready timestamp, never a receipt, actual cutting or number of pieces.
 if(kind!=="warehouse_preshrink")await ledger.markReady(id,new Date().toISOString(),"现场登记",null);
 else {
  await ledger.addCondition(id,"handover_received","activation");
  await ledger.addCondition(id,"materials_ready","activation");
 }
 return id;
}
async function approvedInHouse(db:Queryable,orderId:string){
 return (await db.query<{approvalId:string;sourcingCaseId:string}>(`SELECT
  snap.sourcing_approval_snapshot_id AS "approvalId", s.sourcing_case_id AS "sourcingCaseId"
  FROM digital_sourcing_budget_bindings b JOIN sourcing_cases s USING(sourcing_case_id)
  JOIN sourcing_approval_snapshots snap USING(sourcing_case_id)
  JOIN sourcing_decisions decision ON decision.sourcing_decision_id=snap.sourcing_decision_id AND decision.cutting_process='in_house'
  JOIN sourcing_owner_decisions owner ON owner.sourcing_case_id=s.sourcing_case_id
    AND owner.sourcing_decision_id=decision.sourcing_decision_id AND owner.decision='approved'
  WHERE b.production_order_id=$1 AND s.deleted_at IS NULL
    AND decision.sourcing_decision_id=(SELECT latest.sourcing_decision_id FROM sourcing_decisions latest
      WHERE latest.sourcing_case_id=s.sourcing_case_id ORDER BY decision_version DESC LIMIT 1)
    AND NOT EXISTS(SELECT 1 FROM digital_sourcing_po_bindings p
      WHERE p.sourcing_case_id=s.sourcing_case_id AND NOT EXISTS(SELECT 1 FROM cutting_orders c
       WHERE c.sourcing_case_id=p.sourcing_case_id AND c.sourcing_line_position=p.position AND c.approval_snapshot_id=snap.sourcing_approval_snapshot_id))
  ORDER BY snap.approved_at DESC LIMIT 1`,[orderId])).rows[0]??null;
}

export class C2NativeBulkPreparation{
 constructor(private readonly pool:Pool,private readonly nativeCutting=false){}
 private async transact<T>(write:boolean,run:(db:PoolClient,ledger:TaskLifecycleRepository)=>Promise<T>){
  const db=await this.pool.connect(),ledger=new TaskLifecycleRepository(db);
  try{
   await db.query(write?"BEGIN":"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   if(write)await ledger.holdLifecycleLock();
   const result=await run(db,ledger);await db.query("COMMIT");return result;
  }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
 }
 private async leader(db:PoolClient,actor:Actor,lock=false){
  return await canManageFirstDevelopment(db,actor,lock);
 }
 private async clerk(db:PoolClient,actor:Actor,lock=false){
  return actor.actorRoles.includes("development_clerk")&&await firstDevelopmentActiveRole(db,actor.actorId,"development_clerk",lock);
 }
 private async availablePeople(db:Queryable){
  return (await db.query<{id:string;name:string;role:string}>(`SELECT DISTINCT u.id,u.display_name AS name,a.role_code AS role
   FROM app_users u JOIN user_role_assignments a ON a.user_id=u.id AND a.revoked_at IS NULL
   JOIN business_roles r ON r.role_code=a.role_code AND r.enabled
   JOIN identity_mappings m ON m.user_id=u.id AND m.active AND m.employed
   WHERE u.enabled AND a.role_code IN ('pattern_room_worker','cutting_worker')
     AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false) ORDER BY name,u.id,role`)).rows;
 }
 private async view(db:PoolClient,actor:Actor,p:Published){
  const prep=await current(db,p),status=await dispatch(db,prep),work=await tasks(db,prep);
  const canAllocateCutting=await this.leader(db,actor),canDispatch=canAllocateCutting||await this.clerk(db,actor);
  const mine=work.find(t=>t.assigneeId===actor.actorId&&t.kind==="bulk_pattern");
  if(!canDispatch&&(!mine||!actor.actorRoles.includes("pattern_room_worker")||
    !await firstDevelopmentActiveRole(db,actor.actorId,"pattern_room_worker")))forbidden();
  const accessory=mine?await accessoryRangeBasis(db,p,(await readNativeInstructionReadiness(db,p)).revision):null;
  return {orderId:p.production_order_id,version:p.instructionVersion,order:p.order,preshrink:p.document.preshrink,
   ...(accessory?.current?.materials.length?{accessoryWork:{materials:accessory.current.materials,ready:accessory.current.ready,
    revision:accessory.revision,ranges:await ranges(db,prep)}}:{}),
   ...(this.nativeCutting?{nativeCuttingReadiness:true}:{}),
   sizeTable:{unit:p.document.unit,sizes:p.document.sizes,measurements:p.document.measurements},
   work,facts:await facts(db,prep),dispatch:status,canDispatch,canAllocateCutting,mine:mine?.taskId??null,
   people:canDispatch?await this.availablePeople(db):[]};
 }
 read(actor:Actor,id:string){return this.transact(false,async db=>this.view(db,actor,await publication(db,id)??missing()));}
 private async command<T>(actor:Actor,id:string,action:string,key:string,input:unknown,
   handle:(db:PoolClient,p:Published)=>Promise<T>,authorize:(db:PoolClient,p:Published)=>Promise<unknown>){
  if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))throw new ApplicationError("VALIDATION_ERROR","缺少操作标识",400);
  return this.transact(true,async(db,ledger)=>{
   const p=await publication(db,id)??missing();
   await authorize(db,p);
   const command=`c2-bulk:${id}:${action}`,hash=formalHash(input),prior=await ledger.readReceipt(actor.actorId,command,key);
   if(prior){if(prior.payload_hash!==hash)conflict("同一操作标识不能用于其他内容");return prior.response as T;}
   const result=await handle(db,p);await ledger.appendReceipt(actor.actorId,command,key,hash,result);return result;
  });
 }
 allocate(actor:Actor,id:string,input:z.infer<typeof C2BulkDispatch>,key:string){
  return this.command(actor,id,"dispatch",key,input,async(db,p)=>{
   const readiness=await readNativeInstructionReadiness(db,p);
   if(p.instructionVersion!==input.instructionVersion||readiness.technicalRevision!==p.technicalRevision)conflict("原制单或当前技术版本已更新，请重新核对");
   if(!["无需预缩","需要预缩"].includes(p.document.preshrink))conflict("请先核对正式制单的预缩要求");
   let prep=await current(db,p);
   const prior=await dispatch(db,prep);
   if((prior?.version??0)!==input.expectedVersion)conflict("原派交已更新，请刷新");
   if((prior?.cuttingWorkerId??null)!==input.cuttingWorkerId&&!await this.leader(db,actor,true))forbidden();
   if(!await firstDevelopmentActiveRole(db,input.patternWorkerId,"pattern_room_worker",true)||
    input.cuttingWorkerId&&!await firstDevelopmentActiveRole(db,input.cuttingWorkerId,"cutting_worker",true))conflict("请选择原在职岗位");
   if(prior&&prep){
    if(prior.patternWorkerId===input.patternWorkerId&&prior.cuttingWorkerId===input.cuttingWorkerId)return this.view(db,actor,p);
    const currentTasks=await tasks(db,prep);
    if(!input.cuttingWorkerId&&currentTasks.some(t=>t.kind==="bulk_cutting"&&t.state==="ready"))
     conflict("已派发的裁床任务不能清空主办，请选择有效原岗位");
    await db.query(`UPDATE digital_bulk_dispatch SET version=version+1,pattern_worker_id=$2,cutting_worker_id=$3,
      changed_by=$4,changed_at=CURRENT_TIMESTAMP WHERE preparation_id=$1`,[prep.id,input.patternWorkerId,input.cuttingWorkerId,actor.actorId]);
    for(const task of currentTasks){
     const assignee=task.kind==="bulk_pattern"?input.patternWorkerId:input.cuttingWorkerId;
     if(task.kind!=="warehouse_preshrink"&&assignee&&task.state==="ready"&&assignee!==task.assigneeId)
      await db.query("UPDATE digital_production_task_access SET assignee_id=$2 WHERE task_id=$1",[task.taskId,assignee]);
    }
    await refreshC2CuttingHandoff(db,actor,p);
    return this.view(db,actor,p);
   }
   if(!prep){
    prep={id:randomUUID(),preshrink:p.document.preshrink};
    await db.query(`INSERT INTO digital_bulk_preparations(preparation_id,production_order_id,instruction_version,source_id,source_round,preshrink,created_by)
     VALUES($1,$2,$3,$4,$5,$6,$7)`,[prep.id,id,p.instructionVersion,p.source_id,p.source_round,p.document.preshrink,actor.actorId]);
   }
   await db.query(`INSERT INTO digital_bulk_dispatch(preparation_id,version,pattern_worker_id,cutting_worker_id,changed_by)
    VALUES($1,1,$2,$3,$4)`,[prep.id,input.patternWorkerId,input.cuttingWorkerId,actor.actorId]);
   const taskId=await createTask(db,actor,prep,p,"bulk_pattern","pattern_room_worker",input.patternWorkerId);
   await fact(db,actor,prep,"纸样派交",taskId);
   if(prep.preshrink==="需要预缩"){
    await createTask(db,actor,prep,p,"warehouse_preshrink","warehouse_receiver",null);
    await syncC2WarehousePreshrink(db,id);
   }else await fact(db,actor,prep,"无需预缩",null);
   return this.view(db,actor,p);
  },async db=>{if(!await this.leader(db,actor,true)&&!await this.clerk(db,actor,true))forbidden();});
 }
 complete(actor:Actor,id:string,input:z.infer<typeof C2BulkComplete>,key:string){
  if(input.kind==="预缩完成"){
   if(input.range||!input.expectedReadinessRevision)throw new ApplicationError("VALIDATION_ERROR","请从原预缩任务读取本次验布和技术依据",400);
   return this.completePreshrink(actor,id,input,key);
  }
  const assigned=async(db:PoolClient,p:Published)=>{
   const prep=await current(db,p)??missing();
   const task=(await tasks(db,prep)).find(t=>t.taskId===input.taskId&&t.kind==="bulk_pattern"&&t.assigneeId===actor.actorId);
   if(!task||!actor.actorRoles.includes("pattern_room_worker")||
    !await firstDevelopmentActiveRole(db,actor.actorId,"pattern_room_worker",true))return forbidden();
   return {prep,task};
  };
  return this.command(actor,id,"complete:"+input.kind,key,input,async(db,p)=>{
   const {prep,task}=await assigned(db,p),ready=await readNativeInstructionReadiness(db,p);
   if(p.instructionVersion!==input.instructionVersion||ready.technicalRevision!==p.technicalRevision)conflict("原制单或当前技术版本已更新");
   const expected=new Set(p.order.lines.map(line=>line.lineId));
   if(new Set(input.lineIds).size!==input.lineIds.length||input.lineIds.some(line=>!expected.has(line)))
    conflict("本次准备范围须为本单款色且不可重复");
   const basis=await accessoryRangeBasis(db,p,ready.revision);
   if(!basis.current)return conflict("本制单辅料依据已变化，请重新核对");
   const accessoryIds=new Set(basis.current.materials.map(m=>m.id)),range=input.range;
   if(accessoryIds.size){
    if(!range)return conflict("请明确本次已做范围和仍欠辅料，不能把局部记为整单");
    if(input.expectedReadinessRevision!==basis.revision)return conflict("实际物料或技术依据已变化，请刷新当前任务");
    if(new Set(range.pendingMaterialIds).size!==range.pendingMaterialIds.length||range.pendingMaterialIds.some(id=>!accessoryIds.has(id)))
     conflict("欠料须来自本单当前制单或开发资料");
    if(range.complete&&(input.lineIds.length!==expected.size||range.pendingMaterialIds.length))
     conflict("整单完成须覆盖本制单全部款色且没有待补物料");
    if(range.complete&&!basis.current.ready)conflict("尚有辅料未备齐，可以先登记不受影响的局部准备");
   }else if(range||input.lineIds.length!==expected.size)conflict("整单准备完成须覆盖本制单全部款色");
   const existing=await facts(db,prep);
   if(existing.includes(input.kind))return this.view(db,actor,p);
   if(task.state!=="ready"||!existing.includes("纸样派交"))conflict("本任务尚未正式派交");
   if(range){
    const previous=(await ranges(db,prep)).find(record=>record.kind===input.kind);
    if((previous?.version??0)!==range.expectedVersion)conflict("本次已做范围已变化，请重新核对");
    await db.query(`INSERT INTO digital_bulk_work_ranges(range_id,preparation_id,task_id,kind,version,line_ids,complete,
      pending_material_ids,note,basis_json,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
     [randomUUID(),prep.id,task.taskId,input.kind,range.expectedVersion+1,input.lineIds,range.complete,range.pendingMaterialIds,input.note,
      JSON.stringify({readinessRevision:basis.revision,technicalRevision:p.technicalRevision,
       accessoryRecord:basis.current.record?.valid?{recordId:basis.current.record.recordId,version:basis.current.record.version}:null}),actor.actorId]);
    if(!range.complete)return this.view(db,actor,p);
   }
   await fact(db,actor,prep,input.kind,task.taskId,{lineIds:input.lineIds,note:input.note});
   if((await facts(db,prep)).filter(kind=>kind==="纸样完成"||kind==="唛架完成").length===2){
    await new TaskLifecycleRepository(db).markCompleted(task.taskId,new Date().toISOString(),"现场登记");
    await refreshC2CuttingHandoff(db,actor,p);
   }
   return this.view(db,actor,p);
  },assigned);
 }
 private async preshrinkAssignment(db:PoolClient,actor:Actor,p:Published,lock=false){
  if(await warehouseResponsible(db,p.production_order_id)!==actor.actorId||!await activeC2WarehouseRole(db,actor,lock))return forbidden();
  const prep=await current(db,p);
  const task=(await tasks(db,prep)).find(t=>t.kind==="warehouse_preshrink"&&t.assigneeId===actor.actorId);
  return {prep,task};
 }
 private async preshrinkView(db:PoolClient,p:Published,prep:Preparation,task:BulkTask){
  const physical=await currentPreshrinkBasis(db,p);
  const completion=await recordedPreshrink(db,prep);
  return {orderId:p.production_order_id,taskId:task.taskId,version:p.instructionVersion,sourceRound:p.source_round,sourceVersion:p.source_version,
   lines:p.order.lines.map(({lineId,poNumber,quantity})=>({lineId,poNumber,quantity})),state:task.state,
   ...(physical.basis?{basisRevision:physical.basis.basisRevision}:{}),reason:physical.reason,fabric:physical.fabric,materials:physical.technical,
   canComplete:task.state==="ready"&&Boolean(physical.basis),completion};
 }
 listPreshrink(actor:Actor){
  return this.transact(false,async db=>{
   if(!await activeC2WarehouseRole(db,actor))return forbidden();
   const items=(await db.query(`SELECT o.production_order_id AS "orderId",t.task_id AS "taskId",o.design_style_no AS style,
    p.instruction_version AS version,t.state FROM digital_production_tasks t
    JOIN digital_production_task_access a USING(task_id) JOIN digital_bulk_preparations p ON p.preparation_id=t.route_instance_id
    JOIN digital_production_orders o ON o.production_order_id=p.production_order_id AND a.production_order_id=o.production_order_id
    JOIN digital_instruction_documents d ON d.production_order_id=o.production_order_id AND d.published_version=p.instruction_version
    WHERE a.task_kind='warehouse_preshrink' AND a.assignee_id=$1 AND t.state IN ('ready','blocked')
     AND p.source_id=o.source_id AND p.source_round=o.source_round AND d.source_version=o.source_version
     AND a.assignee_id=(SELECT r.warehouse_worker_id FROM digital_preparation_responsibilities r
      WHERE r.production_order_id=o.production_order_id ORDER BY r.version DESC LIMIT 1) ORDER BY t.created_at,t.task_id`,[actor.actorId])).rows;
   return {items};
  });
 }
 readPreshrink(actor:Actor,id:string){
  return this.transact(false,async db=>{
   const p=await publication(db,id)??missing();
   const {prep,task}=await this.preshrinkAssignment(db,actor,p);
   return {orderId:id,task:prep&&task?await this.preshrinkView(db,p,prep,task):null};
  });
 }
 private completePreshrink(actor:Actor,id:string,input:z.infer<typeof C2BulkComplete>,key:string){
  const authorized=async(db:PoolClient,p:Published)=>{
   const {prep,task}=await this.preshrinkAssignment(db,actor,p,true);
   if(!prep||!task||prep.preshrink!=="需要预缩"||task.taskId!==input.taskId)conflict("本单没有本人可办理的有效预缩任务");
   return {prep:prep!,task:task!};
  };
  return this.command(actor,id,"complete:预缩完成",key,input,async(db,p)=>{
   const {prep,task}=await authorized(db,p);
   const expected=new Set(p.order.lines.map(line=>line.lineId));
   if(p.instructionVersion!==input.instructionVersion||input.lineIds.length!==expected.size||
     new Set(input.lineIds).size!==expected.size||input.lineIds.some(line=>!expected.has(line)))
    conflict("本次预缩须对应同版制单的实际全部款色");
   const physical=await currentPreshrinkBasis(db,p);
   if(!physical.basis)return conflict(physical.reason??"当前验布与技术依据未齐");
   if(input.expectedReadinessRevision!==physical.basis.basisRevision)
    conflict("实际验布批次或技术依据已变化，请刷新当前任务");
   const prior=await recordedPreshrink(db,prep);
   if(prior){
    if(prior.basisRevision!==physical.basis.basisRevision)conflict("原预缩实绩保留，请由原流程核对变更依据");
    return this.preshrinkView(db,p,prep,task);
   }
   if(task.state!=="ready")conflict("仓管预缩任务尚未由原验布放行");
   await fact(db,actor,prep,"预缩完成",task.taskId,{...physical.basis,lineIds:input.lineIds,note:input.note});
   await new TaskLifecycleRepository(db).markCompleted(task.taskId,new Date().toISOString(),"现场登记");
   await refreshC2CuttingHandoff(db,actor,p);
   return this.preshrinkView(db,p,prep,{...task,state:"completed"});
  },authorized);
 }

}

async function warehouseResponsible(db:Queryable,id:string){
 return (await db.query<{id:string|null}>(`SELECT warehouse_worker_id AS id FROM digital_preparation_responsibilities
   WHERE production_order_id=$1 ORDER BY version DESC LIMIT 1`,[id])).rows[0]?.id??null;
}
async function readPreparationFabric(db:Queryable,p:Published){
 const readiness=await readNativeInstructionReadiness(db,p);
 const current=readiness.publicationBasis;
 return {fabric:current?.fabric??null,reason:!current||readiness.finalReasons.length||readiness.technicalRevision!==p.technicalRevision
  ?readiness.finalReasons[0]??"当前制单依据已变化，请按原入口核对":null};
}
async function currentPreshrinkBasis(db:Queryable,p:Published){
 const accepted=await readPreparationFabric(db,p);
 const technical=await readC2MaterialEvidence(db,p,p.instructionVersion,true);
 const reason=accepted.reason??technical.reason;
 return {reason,fabric:accepted.fabric,technical:technical.refs,
  basis:!reason&&accepted.fabric?{basisRevision:preshrinkBasisRevision(p,p.instructionVersion,accepted.fabric,technical.refs),
   fabric:accepted.fabric,technical:technical.refs,sourceVersion:p.source_version,instructionVersion:p.instructionVersion}:null};
}
async function recordedPreshrink(db:Queryable,prep:Preparation){
 return (await db.query<{payload:NonNullable<Awaited<ReturnType<typeof currentPreshrinkBasis>>["basis"]>}>(`SELECT payload
   FROM digital_bulk_preparation_facts WHERE preparation_id=$1 AND kind='预缩完成'`,[prep.id])).rows[0]?.payload??null;
}
/** Called inside original assignment/receipt/inspection transactions. No
 * substitute QA record is created and activation's first time is retained. */
export async function syncC2WarehousePreshrink(db:PoolClient,id:string){
 const p=await publication(db,id);
 if(!p||p.document.preshrink!=="需要预缩")return;
 const prep=await current(db,p);
 const task=(await tasks(db,prep)).find(t=>t.kind==="warehouse_preshrink"&&t.state!=="completed"&&t.state!=="cancelled");
 if(!task)return;
 const candidate=await warehouseResponsible(db,id);
 const assignee=candidate&&(await firstDevelopmentActiveRole(db,candidate,"warehouse_receiver",true)||
   await firstDevelopmentActiveRole(db,candidate,"warehouse_supervisor",true))?candidate:null;
 if(assignee!==task.assigneeId)await db.query("UPDATE digital_production_task_access SET assignee_id=$2 WHERE task_id=$1",[task.taskId,assignee]);
 const released=await readPreparationFabric(db,p),ready=Boolean(assignee&&released.fabric&&!released.reason);
 const ledger=new TaskLifecycleRepository(db),now=new Date().toISOString();
 await ledger.setCondition(task.taskId,"handover_received",Boolean(assignee),assignee?now:null);
 await ledger.setCondition(task.taskId,"materials_ready",Boolean(released.fabric&&!released.reason),released.fabric&&!released.reason?released.fabric.inspectedAt:null);
 await db.query(`UPDATE digital_production_tasks SET state=$2,blocked_reason=$3,
    entered_at=CASE WHEN $2='ready' THEN coalesce(entered_at,$4) ELSE entered_at END,
    entered_quality=CASE WHEN $2='ready' THEN '现场登记' ELSE entered_quality END WHERE task_id=$1`,
   [task.taskId,ready?"ready":"blocked",ready?null:released.reason??"待原仓管分派",now]);
}

/** Normal producer's join of actual preparation with its original approval.
 * No change to cutting quantity eligibility, materials issuance or C3. */
async function refreshC2CuttingHandoff(db:PoolClient,actor:Actor,p:Published){
 const prep=await current(db,p);
 if(!prep)return;
 const work=await tasks(db,prep);
 if(work.some(t=>t.kind==="bulk_cutting")||!work.some(t=>t.kind==="bulk_pattern"&&t.state==="completed"))return;
 const completed=await facts(db,prep);
 if(!["纸样完成","唛架完成",prep.preshrink==="需要预缩"?"预缩完成":"无需预缩"].every(k=>completed.includes(k as FactKind)))return;
 if(prep.preshrink==="需要预缩"){
  const physical=await currentPreshrinkBasis(db,p);
  const done=await recordedPreshrink(db,prep);
  if(!physical.basis||done?.basisRevision!==physical.basis.basisRevision)return;
 }
 const accessories=await readC2AccessoryReadiness(db,p.production_order_id,p.instructionVersion);
 if(!accessories?.ready)return;
 const plan=await dispatch(db,prep), approval=await approvedInHouse(db,p.production_order_id);
 if(!approval||!plan?.cuttingWorkerId||!await firstDevelopmentActiveRole(db,plan.cuttingWorkerId,"cutting_worker",true))return;
 const readiness=await readNativeInstructionReadiness(db,p);
 if(!readiness.publicationBasis||readiness.finalReasons.length||readiness.technicalRevision!==p.technicalRevision)return;
 const taskId=await createTask(db,actor,prep,p,"bulk_cutting","cutting_worker",plan.cuttingWorkerId);
 await fact(db,actor,prep,"裁床派发",taskId,approval);
}

export async function syncC2AfterOriginalApproval(db:PoolClient,actor:Actor,sourcingCaseId:string){
 if(!(await db.query("SELECT to_regclass('digital_bulk_preparations') AS present")).rows[0]?.present)return;
 const binding=(await db.query<{id:string}>(`SELECT production_order_id AS id FROM digital_sourcing_budget_bindings
   WHERE sourcing_case_id=$1`,[sourcingCaseId])).rows[0];
 if(!binding)return;
 await new TaskLifecycleRepository(db).holdLifecycleLock();
 const p=await publication(db,binding.id);
 if(p)await refreshC2CuttingHandoff(db,actor,p);
}

/** Only the assigned active cutting worker gets the native task in the
 * existing per-PO cutting detail. Existing legacy list/details are untouched. */
export async function readC2CuttingHandoff(db:Queryable,actor:Actor,cuttingId:string){
 if(!actor.actorRoles.includes("cutting_worker")||
  !(await db.query("SELECT to_regclass('digital_bulk_preparations') AS present")).rows[0]?.present)return null;
 return (await db.query<{
   taskId:string;productionOrderId:string;instructionVersion:number;sourceRound:number;poNumber:string|null;
   lineId:string;preparationId:string;taskState:"ready"|"completed";approvalId:string;
   styleName:string;preshrink:"无需预缩"|"需要预缩";preshrinkResult:{fabric:{reportId:string;reportVersion:number};sourceVersion:number;instructionVersion:number}|null;unit:"cm"|"inch";sizes:string[];
   measurements:{id:string;name:string;tolerance:string;method:string;values:string[]}[];
   images:{attachmentId:string;filename:string}[];
 }>(`SELECT t.task_id AS "taskId", p.production_order_id AS "productionOrderId",
    v.version AS "instructionVersion", v.source_round AS "sourceRound", po.po_number AS "poNumber",
    po.line_id AS "lineId",p.preparation_id AS "preparationId",t.state AS "taskState",c.approval_snapshot_id AS "approvalId",
    v.document->>'styleName' AS "styleName",v.document->>'preshrink' AS preshrink,v.document->>'unit' AS unit,
    (SELECT jsonb_build_object('fabric',jsonb_build_object('reportId',s.payload#>>'{fabric,reportId}','reportVersion',s.payload#>'{fabric,reportVersion}'),
     'sourceVersion',s.payload->'sourceVersion','instructionVersion',s.payload->'instructionVersion')
     FROM digital_bulk_preparation_facts s WHERE s.preparation_id=p.preparation_id AND s.kind='预缩完成') AS "preshrinkResult",
    v.document->'sizes' AS sizes,v.document->'measurements' AS measurements,
    coalesce((SELECT jsonb_agg(jsonb_build_object('attachmentId',file.attachment_id,'filename',file.original_filename) ORDER BY image.position)
     FROM jsonb_array_elements(v.document->'images') WITH ORDINALITY image(value,position)
     JOIN digital_development_attachment_bindings original ON original.source_id=p.source_id AND original.attachment_id::text=image.value->>'attachmentId'
     JOIN attachments file ON file.attachment_id=original.attachment_id AND file.status='ready'
      AND file.entity_type='digital_development' AND file.entity_id=p.source_id::text
      AND file.mime_type IN ('image/jpeg','image/png','image/webp')), '[]'::jsonb) AS images
   FROM cutting_orders c JOIN digital_sourcing_po_bindings b ON b.sourcing_case_id=c.sourcing_case_id AND b.position=c.sourcing_line_position
   JOIN sourcing_approval_snapshots snap ON snap.sourcing_approval_snapshot_id=c.approval_snapshot_id
     AND snap.sourcing_case_id=c.sourcing_case_id
   JOIN sourcing_cases sc ON sc.sourcing_case_id=c.sourcing_case_id AND sc.deleted_at IS NULL
   JOIN digital_production_po_lines po ON po.line_id=b.line_id AND po.production_order_id=b.production_order_id
   JOIN digital_bulk_preparations p ON p.production_order_id=b.production_order_id
   JOIN digital_instruction_documents d ON d.production_order_id=p.production_order_id AND d.published_version=p.instruction_version
   JOIN digital_instruction_versions v ON v.production_order_id=d.production_order_id AND v.version=d.published_version AND v.source_round=p.source_round
   JOIN digital_bulk_preparation_facts f ON f.preparation_id=p.preparation_id AND f.kind='裁床派发'
    AND f.payload->>'approvalId'=c.approval_snapshot_id::text AND f.payload->>'sourcingCaseId'=c.sourcing_case_id::text
   JOIN digital_production_tasks t ON t.task_id=f.task_id AND t.route_instance_id=p.preparation_id
    AND t.route_version=v.version AND t.state IN ('ready','completed')
   JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.production_order_id=p.production_order_id AND a.assignee_id=$2
    AND a.task_kind='bulk_cutting' AND a.required_role='cutting_worker'
   JOIN app_users u ON u.id=a.assignee_id AND u.enabled
   WHERE c.cutting_order_id=$1 AND snap.sourcing_decision_id=(SELECT latest.sourcing_decision_id
     FROM sourcing_decisions latest WHERE latest.sourcing_case_id=c.sourcing_case_id ORDER BY decision_version DESC LIMIT 1)
    AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)
    AND EXISTS(SELECT 1 FROM identity_mappings m WHERE m.user_id=u.id AND m.active AND m.employed)
    AND EXISTS(SELECT 1 FROM user_role_assignments r JOIN business_roles role USING(role_code)
     WHERE r.user_id=u.id AND r.role_code='cutting_worker' AND r.revoked_at IS NULL AND role.enabled)`,[cuttingId,actor.actorId])).rows[0]??null;
}
