import {memberCanWriteModule} from "../access/member-module-policy.js";
import type {GarmentLifecycleScope} from "../receiving/c3-garment-quality.js";
import {nativeFirstDevelopmentScope} from "./first-development-publication.js";
import {ContextBusinessClock} from "../acceptance-clock/business-time.js";
import {createHash,randomUUID} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {ApplicationError} from "../platform/errors.js";
import type {TrustedActorContext} from "../tools/repositories.js";
import {firstDevelopmentActiveRole,lockFirstDevelopmentIdentity} from "./first-development-settings.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";

type DB = Pick<PoolClient,"query">;
type State = "active" | "paused" | "cancelled";
type Authority = "active" | "inactive" | "unknown";

/** Exact mother order and its own source. Missing authority is never active. */
export async function readC3ResourceLifecycle(db:DB,scope:GarmentLifecycleScope):Promise<Authority> {
  // Only canStartRework supplies the current inspection, from an authorized
  // native receipt. A missing lifecycle row alone never proves a live resource.
  const qc=scope.inspection;
  const row=(await db.query<{ order_state:State|null;source_state:State|null;closed:boolean;original:boolean }>(`
    SELECT os.state AS order_state,ss.state AS source_state,closed.production_order_id IS NOT NULL AS closed,
      EXISTS(
        SELECT 1 FROM audit_events first_pub
        JOIN audit_events created ON created.id=o.creation_event_id
        JOIN digital_production_task_events checked ON checked.event_id=$3
        WHERE first_pub.id=published.event_id AND first_pub.entity_type='digital_production'
          AND first_pub.action='digital_development_first_published' AND first_pub.entity_id=o.source_id::text
          AND first_pub.after_state->>'workflowScope'=$4 AND first_pub.after_state->>'createdBy'=o.created_by::text
          AND created.entity_type='digital_production' AND created.action='digital_order_created'
          AND created.entity_id=o.production_order_id::text AND created.after_state->>'sourceId'=o.source_id::text
          AND created.after_state->>'sourceVersion'=o.source_version::text
          AND checked.resource_kind='order' AND checked.resource_id=o.production_order_id
          AND checked.event_kind='garment_receipt_qc' AND checked.payload->>'receiptId'=$5
          AND checked.payload->>'quantityVersion'=$6
      ) AS original
      FROM digital_production_orders o
      JOIN digital_development_first_publications published ON published.source_id=o.source_id
      LEFT JOIN digital_production_resource_lifecycle os ON os.order_id=o.production_order_id
      LEFT JOIN digital_production_resource_lifecycle ss ON ss.source_id=o.source_id
      LEFT JOIN digital_order_closures closed ON closed.production_order_id=o.production_order_id
     WHERE o.production_order_id=$1 AND o.source_id=$2`,
  [scope.orderId,scope.sourceId,qc?.eventId??null,nativeFirstDevelopmentScope,qc?.receiptId??null,qc?.quantityVersion??null])).rows[0];
  if (!row) return "unknown";
  if (row.closed || row.order_state==="paused" || row.order_state==="cancelled" ||
      row.source_state==="paused" || row.source_state==="cancelled") return "inactive";
  // Before 0277 the immutable publication and creation were the initial
  // evidence. The same lock protects later stops; never insert a state on read.
  if(qc)return row.original?"active":"unknown";
  return row.order_state==="active" && row.source_state==="active" ? "active" : "unknown";
}

/** Called only inside the canonical new publication or new formal-order
 * transaction. The SQL trigger binds the exact audit to its own resource.
 * In particular this is not a backfill or a receipt-derived activation. */
export async function recordC3ResourceBirth(
  db:DB,kind:"source"|"order",resourceId:string,actorId:string,eventId:string,
):Promise<void> {
  const result=await db.query(`INSERT INTO digital_production_resource_lifecycle
    (resource_kind,resource_id,state,changed_by,change_event_id,reason)
    VALUES($1,$2,'active',$3,$4,'原正式发布或建单')`,[kind,resourceId,actorId,eventId]);
  if(result.rowCount!==1)
    throw new ApplicationError("CONFLICT","未能绑定本次原订单状态，不保存发布结果",409);
}

type Action = "pause"|"resume"|"cancel";
type Resource = Readonly<{kind:"source"|"order";id:string}>;
type ControlReceipt = Readonly<Resource & {state:State}>;

/** Only terminal tasks or the already-ready design confirmation can be
 * controlled by this slice. Release activate() leaves that ready task and
 * its original clock intact. A pending activation needs its own adapter. */
export class C3CompletedResourceControl {
  constructor(private readonly database:Pool, private readonly scopeCheck?:(db:PoolClient,id:string)=>Promise<boolean>) {}

  async control(actor:TrustedActorContext,resource:Resource,action:Action,note:string,key:string):Promise<ControlReceipt> {
    const reason=note.trim();
    if(!reason||reason.length>1000||!/^[A-Za-z0-9._:-]{1,128}$/.test(key))
      throw new ApplicationError("VALIDATION_ERROR","请填写原业务原因和有效操作标识",400);
    const db=await this.database.connect(),ledger=new TaskLifecycleRepository(db);
    try{
      await db.query("BEGIN");await ledger.holdLifecycleLock();
      const scope=(await db.query<{id:string;source:string;designer:string;merchant:string;closed:boolean}>(`
        SELECT o.production_order_id AS id,o.source_id AS source,s.created_by AS designer,
               o.primary_merchandiser_id AS merchant,c.production_order_id IS NOT NULL AS closed
          FROM digital_production_orders o JOIN digital_production_sources s USING(source_id)
          JOIN digital_development_first_publications f USING(source_id)
          LEFT JOIN digital_order_closures c USING(production_order_id)
         WHERE CASE WHEN $1='source' THEN o.source_id ELSE o.production_order_id END=$2
         FOR UPDATE OF o,s`,[resource.kind,resource.id])).rows[0];
      if(!scope)throw new ApplicationError("NOT_FOUND","未找到同一已发布开发来源和正式订单",404);
      if(!await this.canControl(db,actor,resource.kind,scope))
        throw new ApplicationError("FORBIDDEN","当前岗位不能管理该原业务",403);
      const command=`task-resource:${resource.kind}:${resource.id}`;
      const hash=createHash("sha256").update(JSON.stringify([action,reason])).digest("hex");
      const replay=await ledger.readReceipt(actor.actorId,command,key);
      if(replay){
        if(replay.payload_hash!==hash)throw new ApplicationError("CONFLICT","同一操作标识不能用于不同状态",409);
        await db.query("COMMIT");
        return replay.response as ControlReceipt;
      }
      if(this.scopeCheck&&!await this.scopeCheck(db,scope.id))
        throw new ApplicationError("NOT_FOUND","未在原到仓业务范围内",404);
      const prior=(await db.query<{state:State}>(`SELECT state FROM digital_production_resource_lifecycle
        WHERE resource_kind=$1 AND resource_id=$2 FOR UPDATE`,[resource.kind,resource.id])).rows[0]?.state;
      if(prior==="cancelled" || scope.closed || (action==="resume"&&prior!=="paused"))
        throw new ApplicationError("CONFLICT","原状态无法核验、已经终止或当前没有暂停",409);
      // Do not implement Release's resume by merely setting a ready flag.
      const open=await db.query(`SELECT t.task_id,t.state,a.task_kind FROM digital_production_tasks t
        JOIN digital_production_task_access a USING(task_id)
        WHERE (CASE WHEN $1='source' THEN a.source_id ELSE a.production_order_id END)=$2
          AND t.state NOT IN ('completed','cancelled') ORDER BY t.task_id FOR UPDATE OF t`,[resource.kind,resource.id]);
      if(open.rows.some(task=>resource.kind!=="source" || task.state!=="ready" || task.task_kind!=="development_confirmation"))
        throw new ApplicationError("C3_LIFECYCLE_SCOPE_UNSUPPORTED","该原业务还有在途任务，须由原恢复与待办流程处理",409);
      const state=action==="pause"?"paused":action==="cancel"?"cancelled":"active";
      const eventId=randomUUID();
      await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,before_state,after_state)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[eventId,actor.requestId,actor.actorId,`digital.resource.lifecycle.${action}`,
        `digital_production_${resource.kind}`,resource.id,JSON.stringify({state:prior??null}),JSON.stringify({state,reason})]);
      // A pre-migration resource can be explicitly stopped, never
      // implicitly resumed. Only a signed pause permits a signed resume.
      await db.query(prior?
        `UPDATE digital_production_resource_lifecycle SET state=$3,changed_by=$4,change_event_id=$5,
         changed_at=CURRENT_TIMESTAMP,reason=$6 WHERE resource_kind=$1 AND resource_id=$2`:
        `INSERT INTO digital_production_resource_lifecycle(resource_kind,resource_id,state,changed_by,change_event_id,reason)
         VALUES($1,$2,$3,$4,$5,$6)`,
      [resource.kind,resource.id,state,actor.actorId,eventId,reason]);
      const at=new Date().toISOString();
      for(const task of open.rows){
        if(action==="cancel")await db.query("UPDATE digital_production_tasks SET state='cancelled',terminal_recorded_at=CURRENT_TIMESTAMP WHERE task_id=$1",[task.task_id]);
        await ledger.appendEvent({actorId:actor.actorId,taskId:task.task_id,resource,kind:action,
          occurredAt:at,quality:"现场登记",payload:{reason,auditId:eventId},corrects:null});
      }
      const answer:ControlReceipt={...resource,state};
      await ledger.appendReceipt(actor.actorId,command,key,hash,answer);
      await db.query("COMMIT");
      return answer;
    }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
  }

  private async canControl(db:PoolClient,a:TrustedActorContext,kind:Resource["kind"],scope:{designer:string;merchant:string}){
    if(a.actorRoles.includes("root_superuser")){
      await lockFirstDevelopmentIdentity(db,a.actorId);
      if((await db.query<{valid:boolean}>("SELECT access_is_root_actor($1) AS valid",[a.actorId])).rows[0]?.valid)return true;
    }
    const original=kind==="order"&&scope.merchant===a.actorId?"order_merchandiser":
      kind==="source"&&scope.designer===a.actorId?"sample_designer":null;
    for(const role of ["production_management","owner_group",...(original?[original]:[])]){
      if(a.actorRoles.includes(role)&&await firstDevelopmentActiveRole(db,a.actorId,role,true))
        return memberCanWriteModule(db,a.actorId,"sourcing");
    }
    return false;
  }
}

export async function assertSourceCanContinue(db:DB,source:string){
  if((await db.query("SELECT 1 FROM digital_production_resource_lifecycle WHERE source_id=$1 AND state<>'active'",[source])).rowCount)
    throw new ApplicationError("CONFLICT","开发来源已暂停或取消，原资料保留",409);
}

export type ClosureBasis = Readonly<{
  orderId:string;
  revision:string;
  // The original production scope and complete outstanding-fact proof.
  canClose:boolean;
  outstanding:readonly string[];
}>;
type ClosureReceipt = Readonly<{orderId:string;auditEventId:string;revision:string;closedAt:string}>;

/**
 * Terminal write half of Release's special-closure transaction. The
 * read side must project ALL original facts from the locked client. No
 * caller-provided reason, PO total or requested state is a substitute.
 * This class is not a public endpoint or a closure projection.
 */
export class C3SpecialClosurePersistence {
  constructor(
    private readonly database:Pool,
    private readonly project:(client:PoolClient,orderId:string)=>Promise<ClosureBasis|null>,
  ) {}

  async read(actor:TrustedActorContext,orderId:string){
    const db=await this.database.connect();
    try{
      await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const access=await this.closureAccess(db,actor,false);
      if(!access)throw new ApplicationError("FORBIDDEN","当前岗位不能特殊结案",403);
      const projection=await this.project(db,orderId);
      if(!projection)throw new ApplicationError("CONFLICT","无法确认同单生产、收货和原未清事项",409);
      const {now}=await new ContextBusinessClock(this.database,db).read({kind:"order",id:orderId});
      await db.query("COMMIT");
      return {...projection,canClose:projection.canClose && access==="write",businessTime:now};
    }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
  }

  async close(actor:TrustedActorContext,orderId:string,input:{expectedRevision:string;reason:string},key:string):Promise<ClosureReceipt>{
    const reason=input.reason.trim();
    if(!reason||reason.length>2000||!/^[a-f0-9]{64}$/.test(input.expectedRevision)||!/^[A-Za-z0-9._:-]{1,128}$/.test(key))
      throw new ApplicationError("VALIDATION_ERROR","须有原结案版本、明确原因和操作标识",400);
    const db=await this.database.connect(),ledger=new TaskLifecycleRepository(db);
    try{
      await db.query("BEGIN");await ledger.holdLifecycleLock();
      if(await this.closureAccess(db,actor,true)!=="write")
        throw new ApplicationError("FORBIDDEN","当前岗位不能特殊结案",403);
      const command=`closure:${orderId}`;
      const hash=createHash("sha256").update(JSON.stringify([input.expectedRevision,reason])).digest("hex");
      const replay=await ledger.readReceipt(actor.actorId,command,key);
      if(replay){
        if(replay.payload_hash!==hash)throw new ApplicationError("CONFLICT","同一操作标识不能用于不同结案资料",409);
        await db.query("COMMIT");
        return replay.response as ClosureReceipt;
      }
      // Release locks native fact writers before the mother row. Do not add
      // an inner cut/style lock: a native writer could already be holding it.
      await db.query(`LOCK TABLE receiving_batches, receiving_receipts, receiving_receipt_corrections,
        receiving_packing_revisions, receiving_difference_resolutions, rework_orders, rework_wage_items IN SHARE MODE`);
      if(!(await db.query("SELECT 1 FROM digital_production_orders WHERE production_order_id=$1 FOR UPDATE",[orderId])).rowCount)
        throw new ApplicationError("NOT_FOUND","未找到原正式单",404);
      if((await db.query("SELECT 1 FROM digital_order_closures WHERE production_order_id=$1",[orderId])).rowCount)
        throw new ApplicationError("CONFLICT","原正式单已经特殊结案",409);
      const facts=await this.project(db,orderId);
      if(!facts || facts.orderId!==orderId || !facts.canClose || !facts.outstanding.length || facts.revision!==input.expectedRevision)
        throw new ApplicationError("CONFLICT","原生产或未清事项不能核验，或原结案版本已变化",409);
      if((await db.query(`SELECT t.task_id FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
        WHERE a.production_order_id=$1 AND t.state NOT IN ('completed','cancelled') FOR UPDATE OF t`,[orderId])).rowCount)
        throw new ApplicationError("C3_LIFECYCLE_SCOPE_UNSUPPORTED","必须先接回待办终止与原结案审计，不能单独标记结案",409);
      const eventId=randomUUID();
      await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
        VALUES($1,$2,$3,'digital.order.special_close','digital_production_order',$4,$5)`,
      [eventId,actor.requestId,actor.actorId,orderId,JSON.stringify({reason,revision:facts.revision,outstanding:facts.outstanding})]);
      const {now:closedAt}=await new ContextBusinessClock(this.database,db).read({kind:"order",id:orderId});
      if(!Number.isFinite(Date.parse(closedAt)))throw new ApplicationError("CONFLICT","无法核对结案业务时间",409);
      const written=(await db.query<{closed_at:Date}>(`INSERT INTO digital_order_closures
        (production_order_id,reason,outstanding,source_revision,closed_by,audit_event_id,closed_at)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING closed_at`,
      [orderId,reason,JSON.stringify(facts.outstanding),facts.revision,actor.actorId,eventId,closedAt])).rows[0];
      const value={orderId,auditEventId:eventId,revision:facts.revision,closedAt:written!.closed_at.toISOString()};
      await ledger.appendReceipt(actor.actorId,command,key,hash,value);
      await db.query("COMMIT");return value;
    }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
  }

  private async closureAccess(db:PoolClient,actor:TrustedActorContext,lock:boolean){
    if(actor.actorRoles.includes("root_superuser")){
      if(lock)await lockFirstDevelopmentIdentity(db,actor.actorId);
      if((await db.query<{valid:boolean}>("SELECT access_is_root_actor($1) AS valid",[actor.actorId])).rows[0]?.valid)return "write";
    }
    for(const role of ["production_management","owner_group"]){
      if(actor.actorRoles.includes(role)&&await firstDevelopmentActiveRole(db,actor.actorId,role,lock))
        return await memberCanWriteModule(db,actor.actorId,"sourcing")?"write":"read";
    }
    return null;
  }
}
