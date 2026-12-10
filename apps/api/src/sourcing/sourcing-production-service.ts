import {firstDevelopmentActiveRole} from "../production-platform/first-development-settings.js";
import {TaskLifecycleRepository} from "../production-platform/task-lifecycle-repository.js";
import {z} from "zod";
import { memberCanWriteModule } from "../access/member-module-policy.js";
import { JiashunContractClerkScope, JIASHUN_READ, isJiashunClerk } from "./jiashun-contract-clerk-scope.js";
import { productionNotExcluded } from "./production-visibility.js";
import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  DispatchSourcingOrderSchema,
  SourcingProductionOrderSchema,
  type DispatchSourcingOrder,
  type SourcingDispatchState,
  type SourcingProductionOrder,
} from "@dx-rework/contracts";
import { ApplicationError } from "../platform/errors.js";
import { IdempotencyService, OperationEventRepository, type TrustedActorContext } from "../tools/repositories.js";

const ROOT = "root_superuser";
const WRITE = "sourcing:contract:record";
const READ = "sourcing:view";
const has = (actor: TrustedActorContext, capability: string): boolean => actor.actorRoles.includes(ROOT)
  || (actor.authorizationCapabilities ?? [actor.authorizationCapability]).includes(capability);
const fail = (message: string, status = 409): never => {
  throw new ApplicationError(status === 403 ? "FORBIDDEN" : status === 404 ? "NOT_FOUND" : "INVALID_STATE_TRANSITION", message, status);
};
const canWrite = (actor: TrustedActorContext, createdBy: string): boolean => actor.actorRoles.includes(ROOT)
  || (has(actor, WRITE) && actor.actorRoles.includes("order_merchandiser") && actor.actorId === createdBy);
const canReadOrders = (actor: TrustedActorContext): boolean => actor.actorRoles.includes(ROOT)
  || (has(actor, READ) && actor.actorRoles.some((role) => ["order_merchandiser", "production_management", "pmc", "owner_group"].includes(role)));
const readAll = (actor: TrustedActorContext): boolean => actor.actorRoles.some((role) => [ROOT, "production_management", "pmc", "owner_group"].includes(role));

type Source = {
  sourcing_case_id: string; created_by: string;
  sourcing_approval_snapshot_id: string | null;
  sourcing_contract_document_id: string | null; contract_status: string | null;
};
export const C2DispatchInput=z.object({contractId:z.uuid(),supplierId:z.uuid(),expectedBasis:z.string().regex(/^[a-f0-9]{64}$/),
  occurredAt:z.iso.datetime({offset:true}).optional(),note:z.string().trim().min(1).max(1000)}).strict();
type NativeFact={orderId:string;preparationId:string;instructionVersion:number;occurredAt:string;note:string;lines:unknown[]};
type NativeDispatchBasis={order_id:string;sourcing_case_id:string;preparation_id:string;instruction_version:number;warehouse_worker_id:string;
 approval_id:string;contract_id:string;contract_status:string;supplier_id:string;lines:unknown[];last_cut_at:Date};
const nativeFingerprint=(basis:NativeDispatchBasis)=>createHash("sha256").update(JSON.stringify(basis)).digest("hex");
export type ProductionRow = { production_order_id: string; dispatched_at: Date | string; status: SourcingProductionOrder["status"]; [key: string]: unknown };
const iso = (date: Date | string): string => new Date(date).toISOString();
// Only explicit production fields are projected. Never serialize an approval row.
export const selectProduction = `SELECT production.production_order_id,production.sourcing_case_id,
  production.decision_version,production.sourcing_contract_document_id,
  sourcing_contract_display_number(production.sourcing_contract_document_id,production.contract_number) AS contract_number,
  production.contract_version,production.supplier_id,production.supplier_name_snapshot,
  production.gender,production.style_name_snapshot,production.quantity,production.processes,
  sourcing_effective_delivery_date(production.sourcing_case_id,production.delivery_date)::text AS delivery_date,
  sourcing_current_first_style(production.sourcing_case_id) AS first_style_no,production.dispatched_by,production.dispatched_at,dispatch_event.after_state->'nativeDispatch' AS native_dispatch,
  transition.status,source_case.deleted_at IS NOT NULL AS source_case_archived,
  (SELECT COALESCE(sum(quantity),0)::integer FROM effective_sourcing_production_reports
    WHERE production_order_id=production.production_order_id) AS completed_quantity,
  (SELECT min(business_date)::text FROM effective_sourcing_production_reports
    WHERE production_order_id=production.production_order_id AND quantity>0) AS first_reported_on,
  (SELECT jsonb_agg(jsonb_build_object('position',line.position,'styleNo',identity.style_no,
    'alternateStyleNo',identity.alternate_style_no,'color',line.color,'quantity',line.quantity,
    'completedQuantity',(SELECT COALESCE(sum(quantity),0)::integer FROM effective_sourcing_production_reports
      WHERE production_order_id=line.production_order_id AND position=line.position)) ORDER BY line.position)
   FROM sourcing_production_lines line JOIN current_sourcing_case_lines identity ON identity.sourcing_case_id=production.sourcing_case_id AND identity.position=line.position WHERE line.production_order_id=production.production_order_id) AS lines
  FROM sourcing_production_orders production
  JOIN sourcing_cases source_case USING(sourcing_case_id)
  LEFT JOIN operation_events dispatch_event ON dispatch_event.event_id=production.operation_event_id
  JOIN LATERAL (SELECT status FROM sourcing_production_transitions
    WHERE production_order_id=production.production_order_id ORDER BY sequence DESC LIMIT 1) transition ON true`;
function dispatchProjection(value:unknown){
  const shape=SourcingProductionOrderSchema.shape.nativeDispatch.unwrap();
  const raw=z.object({orderId:shape.shape.orderId,instructionVersion:shape.shape.instructionVersion,
    lines:z.array(shape.shape.lines.element.passthrough())}).safeParse(value);
  if(!raw.success)return {};
  const nativeDispatch=shape.parse({...raw.data,lines:raw.data.lines.map(({position,poNumber,quantity})=>({position,poNumber,quantity}))});
  return {nativeDispatch};
}
export const toOrder = (row: ProductionRow): SourcingProductionOrder => SourcingProductionOrderSchema.parse({
  productionOrderId: row.production_order_id, sourcingCaseId: row.sourcing_case_id, sourceCaseArchived: row.source_case_archived,
  decisionVersion: Number(row.decision_version), sourcingContractDocumentId: row.sourcing_contract_document_id,
  contractNumber: row.contract_number, contractVersion: Number(row.contract_version),
  supplierId: row.supplier_id, supplierName: row.supplier_name_snapshot,
  gender: row.gender, styleName: row.style_name_snapshot, quantity: Number(row.quantity),
  completedQuantity: Number(row.completed_quantity ?? 0),
  processes: row.processes, deliveryDate: row.delivery_date, firstStyleNo: row.first_style_no,
  dispatchedBy: row.dispatched_by, dispatchedAt: iso(row.dispatched_at), status: row.status,
  firstReportedOn: row.first_reported_on ?? null, reportingState: row.status === "in_production" && !row.first_reported_on ? "pending_first_report" : null, timeProgress: null, progressAlert: null,
  lines: row.lines, ...dispatchProjection(row.native_dispatch),
});

export class SourcingProductionService {
  constructor(
    private readonly database: Pool,
    private readonly idempotency = new IdempotencyService(),
    private readonly events = new OperationEventRepository(),
  ) {}

  private async source(client: Pick<PoolClient, "query">, sourcingCaseId: string, lock = false): Promise<Source> {
    // Acquire the case lock before reading joined facts, so a concurrent approval
    // or factory change cannot leave this request with a pre-lock decision snapshot.
    if (lock) await client.query("SELECT sourcing_case_id FROM sourcing_cases WHERE sourcing_case_id=$1 FOR UPDATE", [sourcingCaseId]);
    const result = await client.query<Source>(`SELECT source_case.sourcing_case_id,source_case.created_by,
      snapshot.sourcing_approval_snapshot_id,document.sourcing_contract_document_id,document.status AS contract_status
      FROM sourcing_cases source_case
      LEFT JOIN LATERAL (SELECT sourcing_decision_id FROM sourcing_decisions
        WHERE sourcing_case_id=source_case.sourcing_case_id ORDER BY decision_version DESC LIMIT 1) decision ON true
      LEFT JOIN sourcing_approval_snapshots snapshot ON snapshot.sourcing_decision_id=decision.sourcing_decision_id
      LEFT JOIN LATERAL (SELECT * FROM sourcing_contract_documents WHERE sourcing_approval_snapshot_id=snapshot.sourcing_approval_snapshot_id ORDER BY contract_version DESC LIMIT 1) document ON true
      WHERE source_case.sourcing_case_id=$1 AND source_case.deleted_at IS NULL
      `, [sourcingCaseId]);
    return result.rows[0] ?? fail("外发订单不存在", 404);
  }

  private async nativeCase(client:Pick<PoolClient,"query">,caseId:string){
    if(!(await client.query("SELECT to_regclass('digital_sourcing_budget_bindings') AS present")).rows[0]?.present)return false;
    return Boolean((await client.query("SELECT 1 FROM digital_sourcing_budget_bindings WHERE sourcing_case_id=$1",[caseId])).rowCount);
  }
  private async warehouse(client:PoolClient,actor:TrustedActorContext,orderId:string,lock=false){
    const row=(await client.query<{sourcing_case_id:string|null;warehouse_worker_id:string}>(`SELECT b.sourcing_case_id,r.warehouse_worker_id
      FROM digital_production_orders o
      JOIN digital_preparation_rule_adoptions a ON a.resource_kind='order' AND a.resource_id=o.production_order_id
        AND a.creation_event_id=o.creation_event_id AND a.rule_version='production-readiness-20261101'
      LEFT JOIN digital_sourcing_budget_bindings b ON b.production_order_id=o.production_order_id
      JOIN LATERAL (SELECT warehouse_worker_id FROM digital_preparation_responsibilities
      WHERE production_order_id=o.production_order_id ORDER BY version DESC LIMIT 1) r ON true
      WHERE o.production_order_id=$1`,[orderId])).rows[0];
    if(!row||row.warehouse_worker_id!==actor.actorId||actor.authorizationCapability!=="digital_production:view"||
      !actor.actorRoles.includes("warehouse_receiver")||!await firstDevelopmentActiveRole(client,actor.actorId,"warehouse_receiver",lock))
      return fail("仅本单原分派仓管可登记实际发厂",403);
    return row;
  }
  private async nativeBasis(client:PoolClient,orderId:string){
    const {rows}=await client.query<NativeDispatchBasis>("SELECT * FROM c2_factory_dispatch_basis WHERE order_id=$1",[orderId]);
    return rows.length===1?rows[0]:null;
  }
  private async nativeReceipt(client:PoolClient,caseId:string){
    return (await client.query<ProductionRow>(`${selectProduction} WHERE production.sourcing_case_id=$1`,[caseId])).rows[0];
  }
  async nativeDispatchState(actor:TrustedActorContext,orderId:string){
    const client=await this.database.connect();
    try{
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const warehouse=await this.warehouse(client,actor,orderId);
      const prior=warehouse.sourcing_case_id?await this.nativeReceipt(client,warehouse.sourcing_case_id):null;
      const basis=await this.nativeBasis(client,orderId);
      const canDispatch=!prior&&basis?.contract_status==="ready";
      const result={orderId,canDispatch,dispatch:prior?toOrder(prior):null,
        basis:canDispatch&&basis?{revision:nativeFingerprint(basis),contractId:basis.contract_id,supplierId:basis.supplier_id,lines:basis.lines}:null};
      await client.query("COMMIT");return result;
    }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
  }
  async dispatchNative(actor:TrustedActorContext,orderId:string,input:z.infer<typeof C2DispatchInput>,key:string){
    if(!/^[A-Za-z0-9._:-]{1,128}$/.test(key))return fail("缺少实际发厂操作标识",400);
    const client=await this.database.connect();
    try{
      await client.query("BEGIN");
      await new TaskLifecycleRepository(client).holdLifecycleLock();
      const warehouse=await this.warehouse(client,actor,orderId,true);
      if(!warehouse.sourcing_case_id)return fail("本单没有原外发批准及合同依据");
      const source=await this.source(client,warehouse.sourcing_case_id,true);
      const result=await this.idempotency.execute(client,{scope:"c2.factory.dispatch",actorKey:actor.actorId,key,
        requestHash:createHash("sha256").update(JSON.stringify({orderId,input})).digest("hex"),expiresAt:new Date("9999-12-31T00:00:00Z")},async()=>{
        if(await this.nativeReceipt(client,source.sourcing_case_id))return fail("本单已有正式派单或实际发厂事实，请读回原记录");
        const basis=await this.nativeBasis(client,orderId);
        if(!basis||basis.contract_status!=="ready"||basis.contract_id!==source.sourcing_contract_document_id||
          basis.approval_id!==source.sourcing_approval_snapshot_id||basis.supplier_id!==input.supplierId||
          basis.contract_id!==input.contractId||nativeFingerprint(basis)!==input.expectedBasis)
          return fail("实裁、批准工厂或当前合同已变，不能登记实际发厂");
        const now=(await client.query<{now:Date}>("SELECT CURRENT_TIMESTAMP AS now")).rows[0]!.now;
        const at=input.occurredAt?new Date(input.occurredAt):now;
        if(at>now||at<basis.last_cut_at)return fail("实际发厂时间不能晚于当前或早于全部实裁");
        return this.writeDispatch(client,actor,source,basis.contract_id,{orderId,preparationId:basis.preparation_id,
          instructionVersion:basis.instruction_version,occurredAt:at.toISOString(),note:input.note,lines:basis.lines});
      });
      await client.query("COMMIT");
      return result.response;
    }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
  }

  async state(actor: TrustedActorContext, sourcingCaseId: string): Promise<SourcingDispatchState> {
    const clerk=isJiashunClerk(actor.actorRoles);
    if (clerk) {
      if (actor.authorizationCapability!==JIASHUN_READ || !(actor.authorizationCapabilities??[]).includes(JIASHUN_READ))
        fail("无权查看派单状态",403);
      await new JiashunContractClerkScope(this.database).assertCase(actor,sourcingCaseId);
    } else if (!has(actor, READ)) fail("无权查看派单状态", 403);
    const source = await this.source(this.database, sourcingCaseId);
    const result = await this.database.query<ProductionRow>(`${selectProduction}
      WHERE production.sourcing_case_id=$1`, [sourcingCaseId]);
    const row = result.rows[0];
    return {
      item: row ? { productionOrderId: row.production_order_id, status: row.status, dispatchedAt: iso(row.dispatched_at) } : null,
      canDispatch: !clerk && !row && !await this.nativeCase(this.database,sourcingCaseId) && await memberCanWriteModule(this.database, actor.actorId, "sourcing") && canWrite(actor, source.created_by) && source.contract_status === "ready",
    };
  }

  async dispatch(actor: TrustedActorContext, sourcingCaseId: string, input: DispatchSourcingOrder, key: string) {
    const parsed = DispatchSourcingOrderSchema.safeParse(input);
    if (!parsed.success || !/^[A-Za-z0-9._:-]{1,200}$/.test(key)) {
      throw new ApplicationError("VALIDATION_ERROR", "请确认派单信息后提交", 400);
    }
    if (!has(actor, WRITE) || (!actor.actorRoles.includes(ROOT) && !actor.actorRoles.includes("order_merchandiser"))) {
      fail("仅本订单跟单或 Root 可正式派单", 403);
    }
    const client = await this.database.connect();
    try {
      await client.query("BEGIN");
      const source = await this.source(client, sourcingCaseId, true);
      if (await this.nativeCase(client,sourcingCaseId))return fail("数字订单须由本单仓管在原实际发厂入口登记");
      if (!canWrite(actor, source.created_by)) fail("仅本订单跟单或 Root 可正式派单", 403);
      const scope = "sourcing.production.dispatch";
      const outcome = await this.idempotency.execute(client, {
        scope, actorKey: actor.actorId, key,
        requestHash: createHash("sha256").update(JSON.stringify({ sourcingCaseId, input: parsed.data })).digest("hex"),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      }, async () => {
        // A changed contract cannot start a second execution of the same case.
        // Replays of the dispatched contract still return its immutable receipt.
        const existing = await client.query<ProductionRow>(`${selectProduction}
          WHERE production.sourcing_case_id=$1`, [sourcingCaseId]);
        const dispatched = existing.rows[0];
        if (dispatched) {
          if (dispatched.sourcing_contract_document_id !== parsed.data.sourcingContractDocumentId) {
            fail("本订单已正式派单，不能按新合同重复派单；生产转厂功能尚未开放");
          }
          return { statusCode: 200, response: toOrder(dispatched) };
        }
        if (!source.sourcing_approval_snapshot_id || source.contract_status !== "ready"
          || source.sourcing_contract_document_id !== parsed.data.sourcingContractDocumentId) {
          fail("请确认老板已批准、当前合同已生成，并刷新后重新确认派单");
        }
        return this.writeDispatch(client,actor,source,parsed.data.sourcingContractDocumentId);
      });
      await client.query("COMMIT");
      return { value: outcome.response, reused: outcome.reused, statusCode: outcome.statusCode };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
  }

  private async writeDispatch(client:PoolClient,actor:TrustedActorContext,source:Source,contractId:string,native?:NativeFact){
    const productionOrderId = randomUUID();
    const eventId = await this.events.append(client, { ...actor, authorizationCapability: native?"digital_production:view":WRITE }, {
      action: "sourcing.production.dispatch", entityType: "sourcing_production_order", entityId: productionOrderId,
      after: { sourcingCaseId: source.sourcing_case_id, contractDocumentId: contractId, status: "in_production", ...(native?{nativeDispatch:native}:{}) },
      reason: native?native.note:"跟单确认供应商、数量、交期和合同后正式派单",
    });
    await client.query(`INSERT INTO sourcing_production_orders(
      production_order_id,sourcing_case_id,sourcing_approval_snapshot_id,sourcing_decision_id,decision_version,
      sourcing_contract_document_id,contract_number,contract_version,supplier_id,supplier_name_snapshot,
      gender,style_name_snapshot,quantity,processes,delivery_date,first_style_no,dispatched_by,operation_event_id,dispatched_at)
      SELECT $1,snapshot.sourcing_case_id,snapshot.sourcing_approval_snapshot_id,snapshot.sourcing_decision_id,snapshot.decision_version,
        document.sourcing_contract_document_id,document.contract_number,document.contract_version,
        snapshot.supplier_id,snapshot.supplier_name_snapshot,snapshot.gender,snapshot.style_name_snapshot,
        snapshot.quantity,snapshot.processes,snapshot.delivery_date,
        (SELECT style_no FROM sourcing_approval_snapshot_lines WHERE sourcing_approval_snapshot_id=snapshot.sourcing_approval_snapshot_id ORDER BY position LIMIT 1),$2,$3,COALESCE($6::timestamptz,CURRENT_TIMESTAMP)
      FROM sourcing_approval_snapshots snapshot JOIN sourcing_contract_documents document USING(sourcing_approval_snapshot_id)
      WHERE snapshot.sourcing_approval_snapshot_id=$4 AND document.sourcing_contract_document_id=$5`,
    [productionOrderId, actor.actorId, eventId, source.sourcing_approval_snapshot_id, contractId,native?.occurredAt??null]);
    await client.query(`INSERT INTO sourcing_production_lines(production_order_id,position,style_no,alternate_style_no,color,quantity)
      SELECT $1,position,style_no,alternate_style_no,color,quantity FROM sourcing_approval_snapshot_lines
      WHERE sourcing_approval_snapshot_id=$2 ORDER BY position`, [productionOrderId, source.sourcing_approval_snapshot_id]);
    await client.query(`INSERT INTO sourcing_production_transitions(
      production_transition_id,production_order_id,sequence,status,business_date,actor_id,operation_event_id)
      VALUES($1,$2,1,'in_production',(COALESCE($5::timestamptz,CURRENT_TIMESTAMP) AT TIME ZONE 'Asia/Shanghai')::date,$3,$4)`,
    [randomUUID(), productionOrderId, actor.actorId, eventId,native?.occurredAt??null]);
    const created = await client.query<ProductionRow>(`${selectProduction} WHERE production.production_order_id=$1`, [productionOrderId]);
    return { statusCode: 201, response: toOrder(created.rows[0]!) };
  }

  async get(actor: TrustedActorContext, productionOrderId: string): Promise<SourcingProductionOrder> {
    if (!canReadOrders(actor)) fail("无权查看生产订单", 403);
    const result = await this.database.query<ProductionRow>(`${selectProduction}
      WHERE production.production_order_id=$1 AND ${productionNotExcluded}
        AND ($2::boolean OR source_case.created_by=$3)`, [productionOrderId, readAll(actor), actor.actorId]);
    return result.rows[0] ? toOrder(result.rows[0]) : fail("生产订单不存在或不在负责范围内", 404);
  }

  async list(actor: TrustedActorContext, page = 1) {
    if (!canReadOrders(actor)) fail("无权查看生产订单", 403);
    if (!Number.isInteger(page) || page < 1 || page > 100000) {
      throw new ApplicationError("VALIDATION_ERROR", "分页页码无效", 400);
    }
    const result = await this.database.query<ProductionRow>(`${selectProduction}
      WHERE ${productionNotExcluded} AND ($1::boolean OR source_case.created_by=$2)
      ORDER BY production.dispatched_at DESC,production.production_order_id LIMIT 15 OFFSET $3`,
    [readAll(actor), actor.actorId, (page - 1) * 15]);
    const count = await this.database.query<{ total: string }>(`SELECT count(*)::text AS total
      FROM sourcing_production_orders production JOIN sourcing_cases source_case USING(sourcing_case_id)
      WHERE ${productionNotExcluded} AND ($1::boolean OR source_case.created_by=$2)`, [readAll(actor), actor.actorId]);
    return { items: result.rows.map(toOrder), page, pageSize: 15 as const, totalCount: Number(count.rows[0]?.total ?? 0) };
  }
}
