import { contractPoLines, scheduleFactoryPoDates } from "../production-platform/po-factory-date-adapter.js";
import { recordContractBusinessReady } from "../production-platform/contract-business-ready.js";
import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { ContractContentSchema, ScheduleSourcingContractSchema, SOURCING_DATE_ORDER_ERROR, sourcingDatesValid,
  type ContractContent, type ScheduleSourcingContract, type SourcingContractScheduleState } from "@dx-rework/contracts";
import { ApplicationError } from "../platform/errors.js";
import type { AttachmentService } from "../tools/attachments.js";
import { IdempotencyService, OperationEventRepository, type TrustedActorContext } from "../tools/repositories.js";
import type { TodoProjectionService } from "../todos/projection-service.js";
import { hydrateContractContentImages, loadContractContent } from "./sourcing-contract-content.js";
import { renderSourcingContractPdf, sourcingContractFingerprint, type ContractPdfSnapshot } from "./sourcing-contract-pdf.js";
import type { SourcingTransferContractTodos } from "./sourcing-transfer-contract-todos.js";

const CAPABILITY = "sourcing:decision:record";
const ROLE = "production_management";
const STAGING_PDF = "sourcing_schedule_pdf";
const conflict = (message: string): never => { throw new ApplicationError("INVALID_STATE_TRANSITION", message, 409); };
const asDate = (value: string): string | null => /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith("0000-")
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value ? value : null;
type Schedule = NonNullable<SourcingContractScheduleState["item"]>;
type Pending = {
  schedule_change_id: string; base_document_id: string; base_fingerprint: string; reserved_document_id: string;
  reserved_number: string; content: ContractContent; reason: string;
  po_dates:{lineId:string;date:string;expectedVersion:number;oldDate:string}[];
  attempt_id: string; generation_day: string; status: Schedule["status"]; retryable: boolean;
};
type Current = {
  sourcing_contract_document_id: string; snapshot_fingerprint: string | null;
  can_change: boolean; case_status: string; case_version: number; decision_version: number;
};

export class SourcingContractScheduleService {
  constructor(private readonly database: Pool, private readonly attachments: AttachmentService,
    private readonly returns: SourcingTransferContractTodos,
    private readonly todos?: Pick<TodoProjectionService, "actionableForAllAssignedRole" | "cancelOpenByDedupePrefix">,
    private readonly idempotency = new IdempotencyService(), private readonly events = new OperationEventRepository(),
    // A test may pause after the real immutable file has been written, before taking the publication lock.
    private readonly afterStored?: () => Promise<void>) {}

  private async lock(client: PoolClient, caseId: string) {
    const row = await client.query("SELECT 1 FROM sourcing_cases WHERE sourcing_case_id=$1 AND deleted_at IS NULL FOR UPDATE", [caseId]);
    if (!row.rowCount) throw new ApplicationError("NOT_FOUND", "外发订单不存在", 404);
  }
  private async allowed(db: Pick<Pool,"query">, actor: TrustedActorContext) {
    return actor.actorRoles.includes(ROLE) && (actor.authorizationCapabilities ?? [actor.authorizationCapability]).includes(CAPABILITY)
      && (await db.query<{allowed:boolean}>("SELECT sourcing_schedule_actor_can_write($1) AS allowed", [actor.actorId])).rows[0]?.allowed === true;
  }
  private async assertWrite(client: PoolClient, actor: TrustedActorContext) {
    if (actor.authorizationCapability !== CAPABILITY || !await this.allowed(client, actor))
      throw new ApplicationError("FORBIDDEN", "仅有本单外发写权限的供应链总监可修改交期", 403);
  }
  private async transaction<T>(run: (client: PoolClient) => Promise<T>) {
    const client = await this.database.connect();
    try {
      await client.query("BEGIN");
      const result = await run(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
  }
  private async current(db: Pick<Pool,"query">, caseId: string) {
    return (await db.query<Current>(`SELECT d.sourcing_contract_document_id,d.snapshot_fingerprint,
      sourcing_schedule_basis_current(d.sourcing_case_id,d.sourcing_contract_document_id,d.snapshot_fingerprint) AS can_change,
      source.status AS case_status,source.version AS case_version,decision.decision_version
      FROM sourcing_contract_documents d JOIN current_sourcing_cases source USING(sourcing_case_id)
      JOIN sourcing_decisions decision ON decision.sourcing_decision_id=d.sourcing_decision_id
      WHERE d.sourcing_case_id=$1 ORDER BY d.contract_version DESC LIMIT 1`, [caseId])).rows[0];
  }
  private async attempt(db: Pick<Pool,"query">, caseId: string, id?: string) {
    return (await db.query<Pending>(`SELECT s.*,
      to_char(s.attempt_started_at AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD') AS generation_day,
      COALESCE((SELECT e.after_state->'poDates' FROM operation_events e WHERE e.event_id=s.request_event_id),'[]'::jsonb) AS po_dates,
      s.status='failed' OR s.status='generating' AND s.attempt_started_at<=clock_timestamp()-interval '5 minutes' AS retryable
      FROM sourcing_contract_schedule_changes s
      WHERE s.sourcing_case_id=$1 AND ($2::uuid IS NULL OR s.schedule_change_id=$2)
      ORDER BY (s.status IN ('generating','failed')) DESC,s.attempt_started_at DESC,s.schedule_change_id DESC LIMIT 1`, [caseId,id ?? null])).rows[0];
  }
  async state(actor: TrustedActorContext, caseId: string, displayedDocumentId: string): Promise<SourcingContractScheduleState | undefined> {
    if (!await this.allowed(this.database, actor)) return;
    const [current, change] = await Promise.all([this.current(this.database,caseId), this.attempt(this.database,caseId)]);
    const pending = change?.status === "generating" || change?.status === "failed";
    const compatible = current?.sourcing_contract_document_id === displayedDocumentId;
    const lines=compatible && current.can_change && !pending ? await contractPoLines(this.database,caseId,displayedDocumentId) : null;
    return { canRequest: Boolean(compatible && current.can_change && !pending),
      ...(lines ? {poDates:lines.map(line=>({lineId:line.line_id,position:line.position,expectedVersion:line.factory_date_version,date:line.factory}))} : {}),
      item: change && (pending || change.base_document_id === displayedDocumentId || change.reserved_document_id === displayedDocumentId)
        ? { id: change.schedule_change_id, status: change.status,
          canRetry: Boolean(pending && change.retryable && compatible && current.can_change && change.base_document_id === displayedDocumentId),
          canCancel: pending } : null };
  }
  private async event(client: PoolClient, actor: TrustedActorContext, caseId: string, action: string, reason: string,
    before: Record<string,unknown>, after: Record<string,unknown>) {
    return this.events.append(client,actor,{ action, entityType:"sourcing_case", entityId:caseId, before, after, reason });
  }
  private async idem(client: PoolClient, actor: TrustedActorContext, caseId: string, action: string, key: string, payload: unknown,
    work: () => Promise<{id:string|null; attemptId:string|null}>) {
    return this.idempotency.execute(client,{scope:`sourcing.contract.schedule.${action}`,actorKey:actor.actorId,key,
      requestHash:createHash("sha256").update(JSON.stringify({caseId,payload})).digest("hex"),expiresAt:new Date(Date.now()+86400000)},
    async()=>({statusCode:200,response:await work()}));
  }

  async request(actor: TrustedActorContext, caseId: string, untrusted: ScheduleSourcingContract, key: string) {
    const parsed = ScheduleSourcingContractSchema.safeParse(untrusted);
    if (!parsed.success) throw new ApplicationError("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "请核对改期资料",400);
    const input = parsed.data;
    const result = await this.transaction(async client => {
      await this.lock(client,caseId);
      await this.assertWrite(client,actor);
      return this.idem(client,actor,caseId,"request",key,input,async()=>{
        const current = await this.current(client,caseId);
        if (current?.sourcing_contract_document_id !== input.expectedContractDocumentId || current.snapshot_fingerprint !== input.expectedFingerprint)
          return conflict("合同已更新，请刷新后再改期");
        if (!current.can_change) return conflict("当前合同不可改期，请核对合同、财务核对或在途转厂／调价");
        const active = await this.attempt(client,caseId);
        if (active?.status === "generating" || active?.status === "failed") return conflict("本单已有未生效的改期");
        const old = ContractContentSchema.parse((await client.query("SELECT sourcing_schedule_original_content($1) AS content",
          [input.expectedContractDocumentId])).rows[0]?.content);
        const send = input.estimatedCutPieceSendDate ?? asDate(old.estimatedCutPieceSendDate);
        const rows=await contractPoLines(client,caseId,input.expectedContractDocumentId);
        const requested=input.poDates??[];
        if (rows && input.deliveryDate || !rows && requested.length || new Set(requested.map(line=>line.lineId)).size!==requested.length)
          return conflict("请按当前合同的工厂交期修改，不可跨单或重复填写");
        const poDates:Pending["po_dates"]=[];
        for (const edit of requested) {
          const row=rows?.find(line=>line.line_id===edit.lineId);
          if (!row || row.factory_date_version!==edit.expectedVersion) return conflict("PO 工厂交期已更新，请重新读取当前合同");
          if (row.factory!==edit.date) poDates.push({...edit,oldDate:row.factory});
        }
        const lines=old.lines.map(line=>{
          if (!rows) return line;
          const row=rows.find(r=>r.line_id===line.lineId && r.position===line.position);
          if (!row || row.factory!==line.deliveryDate) return conflict("原合同与工厂交期明细不一致，请核对当前合同");
          const date=poDates.find(edit=>edit.lineId===row.line_id)?.date ?? row.factory;
          if (!date || !sourcingDatesValid(send,date) || row.customer && date>row.customer)
            return conflict("工厂交期不能早于预计发裁片日或晚于对应客户交期");
          return {...line,deliveryDate:date};
        });
        if (rows && rows.length!==lines.length) return conflict("请核对当前合同的 PO 范围");
        const delivery = rows ? lines.map(line=>line.deliveryDate!).sort()[0]! : input.deliveryDate ?? asDate(old.deliveryDate);
        if (!sourcingDatesValid(send,delivery)) throw new ApplicationError("VALIDATION_ERROR",SOURCING_DATE_ORDER_ERROR,422);
        if (!poDates.length && send === asDate(old.estimatedCutPieceSendDate) && delivery === asDate(old.deliveryDate)) return {id:null,attemptId:null};
        const id = randomUUID(), documentId = randomUUID(), attemptId = randomUUID();
        const number = (await client.query<{number:string}>(`SELECT 'DX-WF-'||to_char(clock_timestamp() AT TIME ZONE 'Asia/Shanghai','YYYYMMDD')||'-'||lpad(nextval('sourcing_contract_number_seq')::text,6,'0') AS number`)).rows[0]!.number;
        const content = {...old,contractNumber:number,lines,
          ...(input.estimatedCutPieceSendDate===undefined?{}:{estimatedCutPieceSendDate:input.estimatedCutPieceSendDate}),
          ...(delivery?{deliveryDate:delivery}:{})};
        const event = await this.event(client,actor,caseId,"sourcing.contract.schedule.request",input.reason,
          {documentId:input.expectedContractDocumentId,send:old.estimatedCutPieceSendDate,delivery:old.deliveryDate},
          {scheduleId:id,documentId,poDates,send:content.estimatedCutPieceSendDate,delivery:content.deliveryDate});
        await client.query(`INSERT INTO sourcing_contract_schedule_changes(schedule_change_id,sourcing_case_id,base_document_id,base_fingerprint,
          reserved_document_id,reserved_number,send_on,deliver_on,old_content,content,reason,requested_by,request_event_id,attempt_id)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [id,caseId,input.expectedContractDocumentId,input.expectedFingerprint,documentId,number,input.estimatedCutPieceSendDate ?? null,
          rows?delivery:input.deliveryDate ?? null,old,content,input.reason,actor.actorId,event,attemptId]);
        return {id,attemptId};
      });
    });
    if (!result.reused && result.response.id && result.response.attemptId)
      await this.generate(actor,caseId,result.response.id,result.response.attemptId);
  }

  async retry(actor: TrustedActorContext, caseId: string, id: string, key: string) {
    const result = await this.transaction(async client => {
      await this.lock(client,caseId);
      await this.assertWrite(client,actor);
      return this.idem(client,actor,caseId,"retry",key,id,async()=>{
        const change=await this.attempt(client,caseId,id);
        if (!change?.retryable) return conflict("当前改期不能重试生成");
        if (!await this.basis(client,caseId,change)) {
          await this.invalidate(client,actor,caseId,change);
          return {id,attemptId:null};
        }
        const attemptId=randomUUID();
        await client.query(`UPDATE sourcing_contract_schedule_changes SET status='generating',attempt_id=$2,attempt_started_at=clock_timestamp()
          WHERE schedule_change_id=$1`,[id,attemptId]);
        await this.event(client,actor,caseId,"sourcing.contract.schedule.retry",change.reason,{scheduleId:id,attemptId:change.attempt_id},{scheduleId:id,attemptId});
        return {id,attemptId};
      });
    });
    if (!result.reused && result.response.attemptId) await this.generate(actor,caseId,id,result.response.attemptId);
  }

  async cancel(actor: TrustedActorContext, caseId: string, id: string, key: string) {
    await this.transaction(async client => {
      await this.lock(client,caseId);
      await this.assertWrite(client,actor);
      await this.idem(client,actor,caseId,"cancel",key,id,async()=>{
        const change=await this.attempt(client,caseId,id);
        if (!change || !["generating","failed"].includes(change.status)) return conflict("只能撤销尚未生效的改期");
        if (!await this.basis(client,caseId,change)) await this.invalidate(client,actor,caseId,change);
        else {
          await client.query("UPDATE sourcing_contract_schedule_changes SET status='cancelled' WHERE schedule_change_id=$1",[id]);
          await this.event(client,actor,caseId,"sourcing.contract.schedule.cancel",change.reason,{scheduleId:id,attemptId:change.attempt_id},{scheduleId:id,status:"cancelled"});
        }
        return {id,attemptId:null};
      });
    });
  }

  private async basis(client: PoolClient, caseId: string, change: Pending) {
    const current=await this.current(client,caseId);
    return current?.can_change && current.sourcing_contract_document_id===change.base_document_id
      && current.snapshot_fingerprint===change.base_fingerprint ? current : null;
  }
  private async invalidate(client: PoolClient, actor: TrustedActorContext, caseId: string, change: Pending) {
    await client.query("UPDATE sourcing_contract_schedule_changes SET status='invalidated' WHERE schedule_change_id=$1",[change.schedule_change_id]);
    await this.event(client,actor,caseId,"sourcing.contract.schedule.invalidate","原合同或办理状态已变化",
      {scheduleId:change.schedule_change_id,documentId:change.base_document_id},{scheduleId:change.schedule_change_id,status:"invalidated"});
  }

  private async generate(actor: TrustedActorContext, caseId: string, id: string, attemptId: string) {
    const change=await this.attempt(this.database,caseId,id);
    if (!change || change.status!=="generating" || change.attempt_id!==attemptId) return;
    try {
      // A manually edited legacy document uses the full-content renderer, regardless of the stored template number.
      const {templateVersion,taxIncluded}=await loadContractContent(this.database,change.base_document_id);
      // The header belongs to this generation attempt (including a retry). The original
      // contract date and both signatures remain part of the unmodified legal content.
      const frozen:ContractPdfSnapshot={...change.content,templateVersion,...(taxIncluded?{taxIncluded}:{}),generatedOn:change.generation_day};
      const snapshot=await hydrateContractContentImages(this.attachments,caseId,frozen);
      const attachment=await this.attachments.storeGenerated(actor,{filename:`${change.reserved_number}.pdf`,mimeType:"application/pdf",
        content:await renderSourcingContractPdf(snapshot),entityType:STAGING_PDF,entityId:attemptId});
      await this.afterStored?.();
      await this.transaction(async client=>{
        await this.lock(client,caseId);
        const currentAttempt=await this.attempt(client,caseId,id);
        if (currentAttempt?.status!=="generating" || currentAttempt.attempt_id!==attemptId) return;
        const current=await this.basis(client,caseId,change);
        if (!current || !await this.allowed(client,actor)) {await this.invalidate(client,actor,caseId,change);return;}
        const event=await this.event(client,actor,caseId,"sourcing.contract.schedule.publish",change.reason,
          {scheduleId:id,documentId:change.base_document_id,status:current.case_status},
          {scheduleId:id,documentId:change.reserved_document_id,attemptId,send:change.content.estimatedCutPieceSendDate,delivery:change.content.deliveryDate});
        await scheduleFactoryPoDates(client,actor,caseId,event,change.reason,change.po_dates);
        await client.query(`INSERT INTO sourcing_contract_documents(sourcing_contract_document_id,sourcing_case_id,sourcing_approval_snapshot_id,
          sourcing_decision_id,contract_version,contract_number,template_version,approval_snapshot,missing_fields,status,prepared_by,identity_version,
          revision_of,information_revision,information_refresh_event_id,prepared_at)
          SELECT $1,sourcing_case_id,sourcing_approval_snapshot_id,sourcing_decision_id,contract_version+1,$2,template_version,approval_snapshot,
            '{}','generation_pending',$3,identity_version,sourcing_contract_document_id,information_revision+1,$4,CURRENT_TIMESTAMP
          FROM sourcing_contract_documents WHERE sourcing_contract_document_id=$5`,
        [change.reserved_document_id,change.reserved_number,actor.actorId,event,change.base_document_id]);
        await client.query("INSERT INTO sourcing_contract_content_overrides(sourcing_contract_document_id,content,operation_event_id) VALUES($1,$2,$3)",
          [change.reserved_document_id,change.content,event]);
        const bound=await client.query(`UPDATE attachments SET entity_type='sourcing_contract_document',entity_id=$2
          WHERE attachment_id=$1 AND entity_type=$3 AND entity_id=$4 AND status='ready'`,
        [attachment.attachmentId,change.reserved_document_id,STAGING_PDF,attemptId]);
        if (!bound.rowCount) throw new ApplicationError("CONFLICT","无法绑定本次生成的合同文件",409);
        await client.query(`UPDATE sourcing_contract_documents SET status='ready',snapshot_fingerprint=$2,pdf_attachment_id=$3,
          pdf_sha256=$4,generated_at=prepared_at WHERE sourcing_contract_document_id=$1`,
        [change.reserved_document_id,sourcingContractFingerprint(snapshot),attachment.attachmentId,attachment.sha256]);
        await recordContractBusinessReady(client,this.database,actor,this.events,caseId,change.reserved_document_id);
        await client.query(`UPDATE sourcing_contract_schedule_changes SET status='published',publish_event_id=$2,
          effective_at=(SELECT generated_at FROM sourcing_contract_documents WHERE sourcing_contract_document_id=reserved_document_id)
          WHERE schedule_change_id=$1`,[id,event]);
        if (["closed","pending_exception_verification"].includes(current.case_status)) {
          await client.query(`INSERT INTO sourcing_case_transitions(sourcing_transition_id,sourcing_case_id,sequence,from_status,to_status,
            business_action,transition_reason,actor_id,operation_event_id,request_id)
            VALUES($1,$2,$3,$4,'pending_finance_reconciliation','contract_content_revised',$5,$6,$7,$8)`,
          [randomUUID(),caseId,Number(current.case_version)+1,current.case_status,change.reason,actor.actorId,event,actor.requestId]);
          await this.todos?.cancelOpenByDedupePrefix(client,actor,`sourcing:${caseId}:finance:`,"当前合同版本须重新核对");
          await this.todos?.cancelOpenByDedupePrefix(client,actor,`sourcing:${caseId}:exception:`,"当前合同版本须重新核对");
          const n=(await client.query("SELECT COALESCE(max(reconciliation_version),0)+1 AS version FROM sourcing_finance_reconciliations WHERE sourcing_case_id=$1",[caseId])).rows[0]!.version;
          await this.todos?.actionableForAllAssignedRole(client,actor,{category:"sourcing_finance_reconcile",sourceEventId:event,sourceAction:"sourcing.contract.schedule.publish",
            entityType:"sourcing_case",entityId:caseId,requiredRole:"factory_payables",requiredCapability:"sourcing:finance:reconcile",
            route:{routeName:"sourcing_detail",entityId:caseId},policyKey:"general",
            dedupeKey:`sourcing:${caseId}:finance:${current.decision_version}:${n}:contract:${change.reserved_document_id}`});
        }
        await this.returns.synchronize(client,actor,caseId);
      });
    } catch (error) {
      await this.transaction(async client=>{
        await this.lock(client,caseId);
        const failed=await client.query(`UPDATE sourcing_contract_schedule_changes SET status='failed'
          WHERE schedule_change_id=$1 AND attempt_id=$2 AND status='generating'`,[id,attemptId]);
        if (failed.rowCount) await this.event(client,actor,caseId,"sourcing.contract.schedule.failed","新版合同生成失败，当前合同和日期不变",
          {scheduleId:id,attemptId},{scheduleId:id,status:"failed",errorCode:error instanceof ApplicationError?error.code:"PDF_GENERATION_FAILED"});
      });
    }
  }
}
