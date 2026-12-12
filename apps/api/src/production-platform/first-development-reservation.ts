import {FirstDevelopmentOrderTimeOperationSchema,OrderTimeCheckResultSchema,type FirstDevelopmentTimeRequest,type FirstDevelopmentTimeApply,
 type FirstDevelopmentTimeRequestRead} from "@dx-rework/contracts/first-development-order-time";
import { createHash, randomUUID } from "node:crypto";
import type {FirstDevelopmentOrderTimeOperation} from "@dx-rework/contracts/first-development-order-time";
import {checkFirstDevelopmentOrderTime,currentFirstDevelopmentCompanyStandard,buildFirstDevelopmentOrderTime,assertFirstDevelopmentTimeCanPublish} from "./first-development-order-time.js";
import {captureNativeDevelopmentCraft,plannedNativeDevelopmentCraft} from "./native-development-craft-basis.js";
import {validateNativeDevelopmentCraftSelection} from "./native-development-craft-catalog.js";
import {bindPilotFirstDevelopmentNumber,prepareFirstDevelopmentHandoff,freezeInitialFirstDevelopmentTime,nativeFirstDevelopmentScope,writeInitialAutomaticQuotation,
  writeOriginalFirstClerk,type FirstDevelopmentPublicationDependencies} from "./first-development-publication.js";
import { beijingCalendarDate } from "@dx-rework/contracts/first-development-calendar";
import { DevelopmentDocumentSchema, developmentPublishErrors, developmentPreparationQuantityIssues, developmentCreationBasicsIssues,
  developmentMakingSizes, projectDevelopmentSewingRows, creationOrderIssues, firstDevelopmentMainFabricSpecIssues, withoutDevelopmentAlternateSizeDraft, type DevelopmentDocument, type DevelopmentSheet, usesDevelopmentMaterialPlanning } from "@dx-rework/contracts/first-development-form";
import { developmentDraftForSave, validateDevelopmentMaterialPlan } from "./first-development-document-format.js";
import { readDevelopmentMaterialSuppliers, validateDevelopmentMaterialSuppliers } from "./first-development-material-suppliers.js";
import {canManageFirstDevelopment,firstDevelopmentActiveRole,lockFirstDevelopmentIdentity} from "./first-development-settings.js";
import { FirstDevelopmentDraftRepository } from "./first-development-draft-repository.js";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { authorizePatternOrder, isPatternRoot } from "../pattern-room/order-authority.js";
import { ApplicationError } from "../platform/errors.js";
import type { TrustedActorContext } from "../tools/repositories.js";
import { TaskLifecycleRepository } from "./task-lifecycle-repository.js";
import { recordC3ResourceBirth } from "./c3-resource-lifecycle.js";

// The original NumberedDraftInputSchema and SalesSeriesSchema fields, scoped
// at the command (not by silently dropping original fields at the transport).
export const FirstDevelopmentNumberedDraftSchema = z.object({
  developmentType: z.enum(["头版", "开发板"]),
  temporaryStyleNo: z.string().trim().max(100).nullable(),
  numbering: z.object({
    kind: z.enum(["development", "preorder", "formal"]),
    customerCode: z.string().trim().min(1).max(100).nullable(),
    productGroup: z.enum(["男装", "女装", "男童", "女童"]).nullable(),
    salesYear: z.number().int().min(1000).max(9999).nullable(),
    salesSeries: z.enum(["P01", "P02", "P03", "P04", "P05", "P06", "P07", "P08", "P09", "P10", "P11", "P12"]).nullable(),
  }).strict(),
}).strict();

const receiptSchema = z.object({ sourceId: z.uuid(), orderNumber: z.string().min(1).max(100).nullable() }).strict();
const command = "reserve-numbered-draft";

export type FirstDevelopmentSourceAdmission = Readonly<{
  // The publish module supplies the existing intake and authoritative company
  // time admission. Neither value is accepted from the client or inferred from
  // the presence of a relation.
  mode(db: PoolClient): Promise<"accepting" | "stopped">;
  acceptsNewOrderTime(db: PoolClient): Promise<boolean>;
}>;

const conflict = (message: string): never => { throw new ApplicationError("DIGITAL_PRODUCTION_CONFLICT", message, 409); };
const draftConflict = (message: string): never => { throw new ApplicationError("DEVELOPMENT_CONFLICT", message, 409); };
const forbidden = (): never => { throw new ApplicationError("FORBIDDEN", "无权访问该开发来源", 403); };

type ApprovalRow={request_id:string;source_id:string;state:"pending"|"applied"|"withdrawn";version:number;requested_by:string;
 designer_id:string;operation_json:unknown;reason:string;requested_name:string;submitted_fingerprint:string;
 submitted_versions:Record<string,unknown>;applied_plan_id:string|null;result_late_minutes:number|null};
type ApprovedPublication={row:ApprovalRow;timing:ReturnType<typeof buildFirstDevelopmentOrderTime>};
export class FirstDevelopmentReservation {
  constructor(private readonly database: Pool, private readonly admission: FirstDevelopmentSourceAdmission,
    private readonly now:()=>Date=()=>new Date(), private readonly publication?:FirstDevelopmentPublicationDependencies) {}

  private async authorize(client: PoolClient, actor: TrustedActorContext, lock: boolean) {
    const effective = await authorizePatternOrder(client, actor, "pattern_room:orders:create", true);
    if (isPatternRoot(effective)) {
      if(lock)await lockFirstDevelopmentIdentity(client,actor.actorId);
      if (!(await client.query<{ allowed: boolean }>("SELECT access_is_root_actor($1) allowed", [actor.actorId])).rows[0]?.allowed) forbidden();
      return true;
    }
    if(!await firstDevelopmentActiveRole(client,actor.actorId,"sample_designer",lock))forbidden();
    return false;
  }

  private validKey(key: string) {
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(key)) throw new ApplicationError("VALIDATION_ERROR", "缺少有效操作标识", 400);
  }

  async reserve(actor: TrustedActorContext, input: z.infer<typeof FirstDevelopmentNumberedDraftSchema>, key: string) {
    this.validKey(key);
    const client = await this.database.connect();
    try {
      await client.query("BEGIN");
      await this.authorize(client, actor, true);
      const ledger = new TaskLifecycleRepository(client);
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [JSON.stringify([actor.actorId, command, key])]);
      const digest = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const prior = await ledger.readReceipt(actor.actorId, command, key);
      if (prior) {
        if (prior.payload_hash !== digest) conflict("同一操作标识不能用于不同内容");
        const saved = receiptSchema.parse(prior.response);
        const owned = await client.query(`SELECT 1 FROM digital_production_sources
          WHERE source_id=$1 AND created_by=$2 AND draft_reserved AND workbench_numbering_deferred
            AND NOT EXISTS(SELECT 1 FROM digital_development_draft_discards d WHERE d.source_id=$1)`, [saved.sourceId, actor.actorId]);
        if (!owned.rowCount) forbidden();
        await client.query("COMMIT");
        return saved;
      }
      if (input.numbering.kind !== "development") throw new ApplicationError("DEVELOPMENT_PILOT_SCOPE", "当前只办理本阶段纯开发首轮样板", 403);
      if (await this.admission.mode(client) !== "accepting") {
        throw new ApplicationError("DEVELOPMENT_INTAKE_STOPPED", "当前已停止接收新的开发单，已发布同轮继续办理", 409);
      }
      if (input.numbering.customerCode) {
        const customer = await client.query(`SELECT 1 FROM digital_production_customers
          WHERE code=$1 AND enabled AND ($2::text IS NULL OR $2=ANY(product_groups)) FOR SHARE`,
        [input.numbering.customerCode, input.numbering.productGroup]);
        if (!customer.rowCount) conflict("品牌或产品分组不可用");
      }
      const sourceId = randomUUID();
      const managed = await this.admission.acceptsNewOrderTime(client);
      await client.query(`INSERT INTO digital_production_sources
        (source_id,created_by,development_type,temporary_style_no,order_time_managed,draft_reserved,workbench_generated_number,workbench_numbering_deferred)
        VALUES($1,$2,$3,$4,$5,true,true,true)`, [sourceId, actor.actorId, input.developmentType, input.temporaryStyleNo, managed]);
      await client.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,before_state,after_state)
        VALUES($1,$2,$3,'digital_source_draft_reserved','digital_production',$4,NULL,$5)`,
      [randomUUID(), actor.requestId, actor.actorId, sourceId,
        JSON.stringify({ developmentType: input.developmentType, temporaryStyleNo: input.temporaryStyleNo, customerCode: null, designStyleNo: null })]);
      const receipt = { sourceId, orderNumber: null };
      await ledger.appendReceipt(actor.actorId, command, key, digest, receipt);
      await client.query("COMMIT");
      return receipt;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async draftBox(actor: TrustedActorContext, query: {
    page: number; search: string; view?: "count" | undefined; bucket: "drafts" | "followup";
  }) {
    const client = await this.database.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const root = await this.authorize(client, actor, false);
      const from = `FROM digital_production_sources s
        JOIN LATERAL digital_development_draft_box_snapshot(s.source_id) box ON true
        LEFT JOIN digital_development_documents d USING(source_id)`;
      const where = `WHERE ($1::boolean OR s.created_by=$2)
        AND ($3='' OR strpos(lower(coalesce(s.design_style_no,'')),lower($3))>0
          OR strpos(lower(coalesce(s.temporary_style_no,'')),lower($3))>0)
        AND box.in_followup=$4`;
      const values = [root,actor.actorId,query.search,query.bucket==="followup"];
      const total = (await client.query<{ total: number }>(`SELECT count(*)::int AS total ${from} ${where}`, values)).rows[0]!.total;
      const items = query.view === "count" ? [] : (await client.query(`SELECT s.source_id AS "sourceId",s.development_type AS "developmentType",
        s.design_style_no AS "designStyleNo",s.temporary_style_no AS "temporaryStyleNo",s.customer_code AS "customerCode",
        coalesce(s.workbench_generated_number,false) AS "numbered",s.created_by=$2 AS "ownedByRequester",
        box.draft_version AS version,box.updated_at AS "updatedAt",box.can_discard AS "canDiscard",
        box.approval_state AS "approvalState",box.approval_id AS "approvalRequestId",box.approval_version AS "approvalVersion",
        box.return_reason AS "approvalReturnReason",
        CASE WHEN d.document->'customerOrderDraft'->>'withOrder'='false' THEN 'development'
          WHEN d.document->'customerOrderDraft'->>'withOrder'='true' THEN
          CASE WHEN d.document->'customerOrderDraft'->>'stage'='preorder'
           AND d.document->'customerOrderDraft'->>'wizardConfirmPreorder' IS DISTINCT FROM 'true'
            THEN 'preorder' ELSE 'certain_order' END END AS "kind"
        ${from} ${where} ORDER BY "updatedAt" DESC,s.source_id DESC LIMIT 15 OFFSET $5`, [...values,(query.page-1)*15])).rows;
      await client.query("COMMIT");
      return {items,page:query.page,total,hasNext:query.page*15<total};
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async ownedDraft(db: PoolClient, actor: TrustedActorContext, id: string, lock: boolean,owner=actor.actorId) {
    const source = (await db.query<{
      created_at: Date; temporary_style_no: string | null; customer_code: string | null;
      development_type: string; designer_name: string; order_time_managed: boolean;
      version: number | null; document: DevelopmentDocument | null;
    }>(`SELECT s.created_at,s.temporary_style_no,s.customer_code,s.development_type,
           u.display_name designer_name,s.order_time_managed,d.version,d.document
         FROM digital_production_sources s JOIN digital_development_source_lifecycle l USING(source_id)
         JOIN app_users u ON u.id=s.created_by LEFT JOIN digital_development_documents d USING(source_id)
         WHERE s.source_id=$1 AND s.created_by=$2 AND l.is_draft AND s.workbench_numbering_deferred
          AND NOT EXISTS(SELECT 1 FROM digital_development_draft_discards gone WHERE gone.source_id=s.source_id)
          AND (d.source_id IS NULL OR d.status='draft')
         ${lock ? "FOR UPDATE OF s" : ""}`, [id,owner])).rows[0];
    if (!source) throw new ApplicationError("NOT_FOUND", "资料不存在或不在授权范围", 404);
    return source;
  }

  async checkOrderTime(actor:TrustedActorContext, operation:FirstDevelopmentOrderTimeOperation) {
    const db=await this.database.connect();
    try {
      await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const canApply=await this.authorize(db,actor,false);
      const source=await this.ownedDraft(db,actor,operation.sourceId,false);
      if(!source.document||!source.version)draftConflict("请先保存本单开发资料");
      if(source.version!==operation.input.expectedVersion)draftConflict("开发单已更新，请重新打开后核算时效");
      const company=await currentFirstDevelopmentCompanyStandard(db);
      if(!company)throw new ApplicationError("ORDER_TIME_INPUT_REQUIRED","请先由授权管理人在首轮开发样板设置保存本次公司时效，再办理本单时效",409);
      const result=checkFirstDevelopmentOrderTime({operation,company,
        document:DevelopmentDocumentSchema.parse(source.document),observedAt:this.now().toISOString(),canApply});
      await db.query("COMMIT");
      return result;
    } catch(error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  }

  private async draftSheet(db: PoolClient, actor: TrustedActorContext, sourceId: string, owner=actor.actorId): Promise<DevelopmentSheet> {
    const source = await this.ownedDraft(db,actor,sourceId,false,owner);
    const document = source.document ? DevelopmentDocumentSchema.parse(source.document) : null;
    const unavailable = document?.files.length ? (await db.query<{id:string}>(`
      SELECT wanted.id FROM unnest($2::uuid[]) wanted(id) WHERE NOT EXISTS(
        SELECT 1 FROM digital_development_attachment_bindings b JOIN attachments a USING(attachment_id)
        WHERE b.source_id=$1 AND b.attachment_id=wanted.id AND a.status='ready')`,
      [sourceId,document.files.map(file=>file.attachmentId)])).rows.map(row=>row.id):[];
    return {
      sourceId, productionOrderId:null, designStyleNo:"", temporaryStyleNo:source.temporary_style_no,
      customerCode:source.customer_code, developmentType:source.development_type, designerName:source.designer_name,
      version:source.version??0, status:"draft", document, publishedAt:null, taskId:null, canEdit:true, canRevise:true,
      roundNumber:1, latestRoundNumber:1, revisionSource:null, independentRevisions:false, materialEvents:[],materialReadiness:[],
      numberedIdentity:{orderNumber:null}, firstPublishNumbering:true,
      ...(source.order_time_managed?{timelineSchemaVersion:2 as const}:{}),
      orderTimeEnabled:source.order_time_managed||await this.admission.acceptsNewOrderTime(db),
      draftDocumentDate:document?.orderDate??beijingCalendarDate(source.created_at),
      ...(unavailable.length?{unavailableDraftAttachments:unavailable}:{}),
      ...(!isPatternRoot(actor)&&usesDevelopmentMaterialPlanning(document)?{materialForecastOnly:true as const}:{}),
    };
  }

  /** Original designer form options, scoped to this pilot. Do not import
   * bulk customer options or substitute a separate design page. */
  async options(actor:TrustedActorContext, sourceId?:string){
    const db=await this.database.connect();
    try{
      await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await this.authorize(db,actor,false);
      if(sourceId&&!(await db.query(`SELECT 1 FROM digital_production_sources s WHERE s.source_id=$1 AND s.created_by=$2
        AND NOT EXISTS(SELECT 1 FROM digital_development_draft_discards gone WHERE gone.source_id=s.source_id)`,[sourceId,actor.actorId])).rowCount){
        throw new ApplicationError("NOT_FOUND","资料不存在或不在授权范围",404);
      }
      const serverToday=beijingCalendarDate(this.now()),orderTimeEnabled=Boolean(await currentFirstDevelopmentCompanyStandard(db));
      const minimumInitialCustomerDate=orderTimeEnabled?serverToday:beijingCalendarDate(new Date(this.now().valueOf()+30*86400000));
      const creationEnabled=Boolean(this.publication)&&await this.admission.mode(db)==="accepting";
      const customers=(await db.query(`SELECT c.code,c.name,c.product_groups AS "productGroups",
        c.default_merchandiser_id AS "defaultMerchandiserId",u.display_name AS "defaultMerchandiserName"
        FROM digital_production_customers c LEFT JOIN app_users u ON u.id=c.default_merchandiser_id WHERE c.enabled ORDER BY c.code`)).rows;
      await db.query("COMMIT");
      return {creationEnabled,workbenchNumberedCreation:true as const,orderTimeEnabled,serverToday,minimumInitialCustomerDate,customers};
    }catch(error){await db.query("ROLLBACK");throw error;}
    finally{db.release();}
  }

  async readDraft(actor: TrustedActorContext, sourceId: string) {
    const db = await this.database.connect();
    try {
      await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await this.authorize(db,actor,false);
      const published=(await db.query<{response:DevelopmentSheet}>(`SELECT c.response FROM digital_production_sources s
        JOIN digital_development_first_publications p USING(source_id)
        JOIN digital_development_documents d USING(source_id)
        JOIN digital_production_commands c ON c.command='development:'||s.source_id::text||':publish'
          AND (c.actor_id=s.created_by OR EXISTS(SELECT 1 FROM digital_order_time_requests a WHERE a.source_id=s.source_id AND a.state='applied' AND a.applied_by=c.actor_id))
        WHERE s.source_id=$1 AND s.created_by=$2 AND d.status='published'
          AND c.response->>'version'=d.version::text AND c.response->>'taskId'=d.task_id::text`,[sourceId,actor.actorId])).rows[0];
      const result = published?.response ?? await this.draftSheet(db,actor,sourceId);
      await db.query("COMMIT");
      return result;
    } catch(error) { await db.query("ROLLBACK"); throw error; }
    finally { db.release(); }
  }

  async materialsOptions(actor:TrustedActorContext,search:string){
    const db=await this.database.connect();try{
      await this.authorize(db,actor,false);
      return {items:await readDevelopmentMaterialSuppliers(db,search)};
    }finally{db.release();}
  }

  async authorizeDraftUpload(actor:TrustedActorContext,sourceId:string){
    const db=await this.database.connect();try{
      await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await this.authorize(db,actor,false);
      await this.ownedDraft(db,actor,sourceId,false);
      await db.query("COMMIT");
    }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
  }

  async publishReceipt(actor:TrustedActorContext,sourceId:string,key:string){
    this.validKey(key);
    const db=await this.database.connect();try{
      await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await this.authorize(db,actor,false);
      if(!(await db.query(`SELECT 1 FROM digital_production_sources s WHERE s.source_id=$1 AND s.created_by=$2
          AND s.workbench_numbering_deferred AND NOT EXISTS(SELECT 1 FROM digital_development_draft_discards gone WHERE gone.source_id=s.source_id)`,[sourceId,actor.actorId])).rowCount)
        throw new ApplicationError("NOT_FOUND","资料不存在或不在授权范围",404);
      const stored=await new TaskLifecycleRepository(db).readReceipt(actor.actorId,`development:${sourceId}:publish`,key);
      const result=stored?.response as DevelopmentSheet|undefined;
      if(result&&(result.sourceId!==sourceId||result.status!=="published"))throw new ApplicationError("DEVELOPMENT_CONFLICT","原发布回执不匹配，请核对来源",409);
      await db.query("COMMIT");
      return result?{status:"completed" as const,operation:"publish" as const,sourceId,documentVersion:result.version}:{status:"unknown" as const};
    }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
  }

  async draftAttachment(actor: TrustedActorContext, sourceId: string, attachmentId: string) {
    const db=await this.database.connect();
    try {
      await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await this.authorize(db,actor,false);
      const published = (await db.query<{ document: unknown }>(`
        SELECT d.document FROM digital_production_sources s
        JOIN digital_development_documents d USING (source_id)
        JOIN digital_development_first_publications p USING (source_id) JOIN audit_events e ON e.id=p.event_id
        WHERE s.source_id=$1 AND s.created_by=$2 AND d.status='published'
          AND e.action='digital_development_first_published' AND e.entity_id=s.source_id::text
          AND e.after_state->>'workflowScope'=$3`, [sourceId, actor.actorId, nativeFirstDevelopmentScope])).rows[0];
      const document = published ? DevelopmentDocumentSchema.parse(published.document) : (await this.ownedDraft(db, actor, sourceId, false)).document;
      if(!document?.files.some(file=>file.attachmentId===attachmentId))
        throw new ApplicationError("NOT_FOUND","附件不存在或不在授权范围",404);
      const file=(await db.query<{attachment_id:string;original_filename:string;mime_type:string;size_bytes:string;status:string}>(
        `SELECT a.attachment_id,a.original_filename,a.mime_type,a.size_bytes,a.status
          FROM digital_development_attachment_bindings b JOIN attachments a USING(attachment_id)
          WHERE b.source_id=$1 AND b.attachment_id=$2 AND a.entity_type='digital_development' AND a.entity_id=$1::uuid::text`,
        [sourceId,attachmentId])).rows[0];
      if(!file)throw new ApplicationError("NOT_FOUND","附件不存在或不在授权范围",404);
      if(file.status!=="ready")throw new ApplicationError("ATTACHMENT_NOT_READY","附件尚未就绪",409);
      const result={attachmentId:file.attachment_id,filename:file.original_filename,mimeType:file.mime_type,sizeBytes:Number(file.size_bytes)};
      await db.query("COMMIT");
      return result;
    }catch(error){await db.query("ROLLBACK");throw error;}
    finally{db.release();}
  }

  async saveDraft(actor: TrustedActorContext, id: string, input: {expectedVersion:number;document:DevelopmentDocument}, key: string) {
    this.validKey(key);
    const db=await this.database.connect();
    try{
      await db.query("BEGIN");
      await this.authorize(db,actor,true);
      const ledger=new TaskLifecycleRepository(db);
      await ledger.holdLifecycleLock();
      const source=await this.ownedDraft(db,actor,id,true);
      const command=`development:${id}:save`;
      const hash=createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const prior=await ledger.readReceipt(actor.actorId,command,key);
      if(prior){
        if(prior.payload_hash!==hash)draftConflict("同一操作标识不能用于不同内容");
        await db.query("COMMIT");
        return prior.response as DevelopmentSheet;
      }
      if((source.version??0)!==input.expectedVersion)draftConflict("开发单已更新，请重新打开后再保存");
      const previous=source.document?DevelopmentDocumentSchema.parse(source.document):undefined;
      let incoming=input.document;
      const customerDraft=incoming.customerOrderDraft;
      // Do not silently coerce a non-pilot document into this profile.
      if (!customerDraft||customerDraft.withOrder||customerDraft.stage==="preorder"||(incoming.washing!=="免洗"&&incoming.washing!=="外洗")) {
        throw new ApplicationError("DEVELOPMENT_PILOT_SCOPE","当前只办理本阶段纯开发首轮样板",403);
      }
      if(!plannedNativeDevelopmentCraft(incoming))draftConflict("工艺项目与原制作要求不一致");
      await validateNativeDevelopmentCraftSelection(db,incoming.craftSteps??[],previous?.craftSteps??[]);
      if(customerDraft.order.designStyleNo)draftConflict("新草稿发布之前不能填写正式订单ID");
      let draftBrandNormalized=false;
      if(customerDraft.order.customerCode){
        const brand=(await db.query<{name:string;default_merchandiser_id:string|null}>(
          "SELECT name,default_merchandiser_id FROM digital_production_customers WHERE code=$1 AND enabled AND $2=ANY(product_groups) FOR SHARE",
          [customerDraft.order.customerCode,customerDraft.order.productGroup])).rows[0];
        if(!brand)throw new ApplicationError("DEVELOPMENT_CONFLICT","品牌或产品分组不可用",409);
        draftBrandNormalized=customerDraft.order.primaryMerchandiserId!==brand.default_merchandiser_id
          ||Boolean(incoming.workbenchSheet&&incoming.workbenchSheet.brand!==brand.name);
        incoming={...incoming,customerOrderDraft:{...customerDraft,order:{...customerDraft.order,primaryMerchandiserId:brand.default_merchandiser_id}},
          ...(incoming.workbenchSheet?{workbenchSheet:{...incoming.workbenchSheet,brand:brand.name}}:{})};
      }
      const normalized=developmentDraftForSave({...incoming,
        materialUsageSource:previous?previous.materialUsageSource:"published_pattern",materialSupplierCatalog:true},
        previous,source.created_at,true);
      if(!isPatternRoot(actor))validateDevelopmentMaterialPlan(normalized,previous);
      // Reference-backed auxiliaries need their own native registry validation.
      // Fail closed on that exact input until the corresponding scope is wired.
      if(normalized.materials.some(material=>material.auxiliaryCatalog))
        throw new ApplicationError("DEVELOPMENT_PILOT_AUXILIARY_REFERENCE","本样板尚未接入辅料库引用校验，未保存任何改动",409);
      await validateDevelopmentMaterialSuppliers(db,normalized,previous,{catalog:true});
      if(previous&&(await db.query<{same:boolean}>("SELECT ($1::jsonb #- '{customerOrderDraft,wizardStep}')=($2::jsonb #- '{customerOrderDraft,wizardStep}') same",
        [JSON.stringify(previous),JSON.stringify(normalized)])).rows[0]?.same){
        const sheet=await this.draftSheet(db,actor,id);
        const response={...sheet,draftUnchanged:true as const,...(draftBrandNormalized?{draftBrandNormalized:true as const}:{})};
        await ledger.appendReceipt(actor.actorId,command,key,hash,response);
        await db.query("COMMIT");return response;
      }
      await new FirstDevelopmentDraftRepository(db).saveValidated(actor,id,input.expectedVersion,normalized);
      // Preserve the original audit and reviewer identity. A changed draft
      // supersedes the pending request within the same source/approval lock.
      const obsolete=await db.query<{request_id:string;version:number}>(`UPDATE digital_order_time_requests
        SET state='withdrawn',version=version+1,updated_at=CURRENT_TIMESTAMP,return_reason='原草稿已修改，请按新资料重新提交时效申请'
        WHERE source_id=$1 AND state IN ('pending','needs_designer') RETURNING request_id,version`,[id]);
      for(const row of obsolete.rows)await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
        VALUES($1,$2,$3,'digital_first_time_request_withdrawn','digital_order_time_request',$4,$5)`,
        [randomUUID(),actor.requestId,actor.actorId,row.request_id,JSON.stringify({sourceId:id,requestVersion:row.version,draftVersion:input.expectedVersion+1})]);
      const sheet=await this.draftSheet(db,actor,id);
      const response=draftBrandNormalized?{...sheet,draftBrandNormalized:true as const}:sheet;
      await ledger.appendReceipt(actor.actorId,command,key,hash,response);
      await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
        VALUES($1,$2,$3,'development_save','digital_development',$4,$5)`,
      [randomUUID(),actor.requestId,actor.actorId,id,JSON.stringify({command:"save",version:sheet.version})]);
      await db.query("COMMIT");
      return response;
    }catch(error){await db.query("ROLLBACK");throw error;}
    finally{db.release();}
  }

  private async timeRequest(db:PoolClient,id:string,lock=false){
    const value=(await db.query<ApprovalRow>(`SELECT r.*,u.display_name requested_name FROM digital_order_time_requests r
      JOIN app_users u ON u.id=r.requested_by WHERE r.request_id=$1 AND r.state IN ('pending','applied','withdrawn') ${lock?"FOR UPDATE OF r":""}`,[id])).rows[0];
    if(!value)throw new ApplicationError("NOT_FOUND","时效申请不存在或不在授权范围",404);
    return value;
  }
  private async describeTimeRequest(db:PoolClient,actor:TrustedActorContext,row:ApprovalRow,canApply:boolean):Promise<FirstDevelopmentTimeRequestRead>{
    const operation=FirstDevelopmentOrderTimeOperationSchema.parse(row.operation_json);
    const check=row.state!=="pending"?OrderTimeCheckResultSchema.parse(row.submitted_versions.check):(
      await this.requestTiming(db,actor,operation,row.designer_id,canApply)
    ).check;
    const committed=row.state==="applied"?
      (await db.query<{design_style_no:string}>("SELECT design_style_no FROM digital_production_sources WHERE source_id=$1",[row.source_id])).rows[0]:null;
    return {requestId:row.request_id,sourceId:row.source_id,version:row.version,state:row.state,operation,reason:row.reason,
      check,canApply:canApply&&row.state==="pending",
      requestedBy:{id:row.requested_by,name:row.requested_name},result:committed?{designStyleNo:committed.design_style_no,lateMinutes:row.result_late_minutes!}:null};
  }
  private async requestTiming(db:PoolClient,actor:TrustedActorContext,operation:FirstDevelopmentOrderTimeOperation,designerId:string,canApply:boolean,lock=false){
    if(operation.sourceId===undefined)draftConflict("原时效申请缺少来源");
    const draft=await this.ownedDraft(db,actor,operation.sourceId,lock,designerId);
    if(!draft.document||draft.version!==operation.input.expectedVersion)throw new ApplicationError("ORDER_TIME_STALE","原草稿版本已更新，请由设计师沿原入口重新提交本单时效申请",409);
    const company=await currentFirstDevelopmentCompanyStandard(db);
    if(!company)throw new ApplicationError("ORDER_TIME_INPUT_REQUIRED","请先保存公司时效标准",409);
    return buildFirstDevelopmentOrderTime({operation,document:DevelopmentDocumentSchema.parse(draft.document),company,observedAt:this.now().toISOString(),canApply});
  }
  async submitTimeRequest(actor:TrustedActorContext,input:FirstDevelopmentTimeRequest,key:string){
    this.validKey(key);
    const db=await this.database.connect();try{
      await db.query("BEGIN");
      await this.authorize(db,actor,true);
      const ledger=new TaskLifecycleRepository(db);await ledger.holdLifecycleLock();
      const command="development-order-time:request",payload=createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const prior=await ledger.readReceipt(actor.actorId,command,key);
      if(prior){if(prior.payload_hash!==payload)draftConflict("原操作标识不能用于不同申请");await db.query("COMMIT");return prior.response as FirstDevelopmentTimeRequestRead;}
      if(await this.admission.mode(db)!=="accepting")throw new ApplicationError("DEVELOPMENT_INTAKE_STOPPED","当前已停止接收新的开发单",409);
      const timing=await this.requestTiming(db,actor,input.operation,actor.actorId,false,true);
      if(timing.check.fingerprint!==input.fingerprint||timing.check.feasibility!=="insufficient")
        throw new ApplicationError("ORDER_TIME_STALE","本单时效依据已变化，不是待申请的明确不足",409);
      if((await db.query("SELECT 1 FROM digital_order_time_requests WHERE source_id=$1 AND state IN ('pending','needs_designer')",[input.operation.sourceId])).rowCount)
        draftConflict("本单已有待处理的原时效申请");
      const requestId=randomUUID();
      await db.query(`INSERT INTO digital_order_time_requests(request_id,source_id,state,requested_by,designer_id,operation_json,company_snapshot,submitted_versions,submitted_fingerprint,reason)
        VALUES($1,$2,'pending',$3,$3,$4,$5,$6,$7,$8)`,[requestId,input.operation.sourceId,actor.actorId,JSON.stringify(input.operation),
        JSON.stringify(timing.check.plan.company),JSON.stringify({check:timing.check}),timing.check.fingerprint,input.reason]);
      const result=await this.describeTimeRequest(db,actor,await this.timeRequest(db,requestId),false);
      await ledger.appendReceipt(actor.actorId,command,key,payload,result);
      await db.query("COMMIT");return result;
    }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
  }
  async readTimeRequest(actor:TrustedActorContext,id:string){
    const db=await this.database.connect();try{
      await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const row=await this.timeRequest(db,id),canApply=actor.actorId!==row.designer_id&&await canManageFirstDevelopment(db,actor);
      if(!canApply){if(row.designer_id!==actor.actorId)forbidden();await this.authorize(db,actor,false);}
      const result=await this.describeTimeRequest(db,actor,row,canApply);
      await db.query("COMMIT");return result;
    }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
  }
  async approveTimeRequest(actor:TrustedActorContext,id:string,input:FirstDevelopmentTimeApply,key:string){
    this.validKey(key);
    const db=await this.database.connect();try{
      await db.query("BEGIN");
      const ledger=new TaskLifecycleRepository(db);await ledger.holdLifecycleLock();
      const row=await this.timeRequest(db,id,true);
      if(row.designer_id===actor.actorId||!await canManageFirstDevelopment(db,actor,true))forbidden();
      const command="development-order-time:apply:"+id,payload=createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const prior=await ledger.readReceipt(actor.actorId,command,key);
      if(prior){if(prior.payload_hash!==payload)draftConflict("原操作标识不能用于不同审批结果");await db.query("COMMIT");return prior.response as FirstDevelopmentTimeRequestRead;}
      if(row.state!=="pending"||row.version!==input.expectedVersion)throw new ApplicationError("ORDER_TIME_STALE","原申请版本已更新或已处理",409);
      const operation=FirstDevelopmentOrderTimeOperationSchema.parse(row.operation_json);
      const timing=await this.requestTiming(db,actor,operation,row.designer_id,true,true);
      if(timing.check.fingerprint!==input.fingerprint||timing.check.fingerprint!==row.submitted_fingerprint)
        throw new ApplicationError("ORDER_TIME_STALE","公司时效或原资料已变化，原审批未采用",409);
      if(timing.check.feasibility!=="insufficient")throw new ApplicationError("ORDER_TIME_STALE","本单已不是明确不足，尚未采用",409);
      if(!input.acceptLate)throw new ApplicationError("ORDER_TIME_LATE_CONFIRMATION","请明确确认原计划的交期风险，尚未采用",409);
      await this.publishLocked(db,actor,row.source_id,operation.input,`order-time:${id}:${row.version}`,{row,timing});
      const result=await this.describeTimeRequest(db,actor,await this.timeRequest(db,id),true);
      await ledger.appendReceipt(actor.actorId,command,key,payload,result);
      await db.query("COMMIT");return result;
    }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
  }

  async publish(actor:TrustedActorContext, id:string, input:{expectedVersion:number;patternOrder?:{categoryId:string;priceVersion:number}|undefined},key:string){
    this.validKey(key);
    const db=await this.database.connect();
    try{
      await db.query("BEGIN");
      await this.authorize(db,actor,true);
      const ledger=new TaskLifecycleRepository(db);
      await ledger.holdLifecycleLock();
      const result=await this.publishLocked(db,actor,id,input,key);
      await db.query("COMMIT");return result;
    }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
  }

  private async publishLocked(db:PoolClient,actor:TrustedActorContext,id:string,
    input:{expectedVersion:number;patternOrder?:{categoryId:string;priceVersion:number}|undefined},key:string,approval?:ApprovedPublication){
      const publication=this.publication;
      if(!publication)throw new ApplicationError("NOT_FOUND","资料不存在或不在授权范围",404);
      const designerId=approval?.row.designer_id??actor.actorId,ledger=new TaskLifecycleRepository(db);
      const owner=await db.query(`SELECT 1 FROM digital_production_sources s
        WHERE s.source_id=$1 AND s.created_by=$2 AND s.draft_reserved AND s.workbench_numbering_deferred
        AND NOT EXISTS(SELECT 1 FROM digital_development_draft_discards gone WHERE gone.source_id=s.source_id)
        FOR UPDATE OF s`,[id,designerId]);
      if(!owner.rowCount)throw new ApplicationError("NOT_FOUND","资料不存在或不在授权范围",404);
      const patternOrder=input.patternOrder;
      const operation={kind:"development_publish" as const,sourceId:id,input:{expectedVersion:input.expectedVersion,...(patternOrder?{patternOrder}:{})}};
      const command=`development:${id}:publish`, hash=createHash("sha256").update(JSON.stringify(operation.input)).digest("hex");
      const prior=await ledger.readReceipt(actor.actorId,command,key);
      if(prior){
        if(prior.payload_hash!==hash)draftConflict("同一操作标识不能用于不同内容");
        return prior.response as DevelopmentSheet;
      }
      const published=await db.query("SELECT 1 FROM digital_development_first_publications WHERE source_id=$1",[id]);
      if(published.rowCount)draftConflict("开发单已经发布，请沿原操作回执核对");
      if(await this.admission.mode(db)!=="accepting")
        throw new ApplicationError("DEVELOPMENT_INTAKE_STOPPED","当前已停止接收新的开发单，已发布同轮继续办理",409);
      const source=await this.ownedDraft(db,actor,id,true,designerId), sheet=await this.draftSheet(db,actor,id,designerId);
      if(!source.document||source.version!==input.expectedVersion)draftConflict("开发单已更新，请重新打开后发布");
      if(!patternOrder)throw new ApplicationError("DEVELOPMENT_CONFLICT","请先选择有效打板品类与执行价，再正式提交开发单",409);
      if(!approval&&(await db.query(`SELECT 1 FROM digital_order_time_requests WHERE source_id=$1 AND state IN ('needs_designer','pending')
        AND operation_json->>'kind'='development_publish'`,[id])).rowCount)
        throw new ApplicationError("ORDER_TIME_REQUEST_REQUIRED","本开发草稿已有待处理的时效申请，请沿原审批继续",409);
      const document=DevelopmentDocumentSchema.parse(source.document);
      const mainFabricIssues=firstDevelopmentMainFabricSpecIssues(document);
      if(mainFabricIssues.length)throw new ApplicationError("VALIDATION_ERROR",mainFabricIssues.map(issue=>issue.message).join("；"),400);
      const company=await currentFirstDevelopmentCompanyStandard(db);
      if(!company)throw new ApplicationError("ORDER_TIME_INPUT_REQUIRED","请先由授权管理人在首轮开发样板设置保存本次公司时效，再办理本单时效",409);
      const time={now:this.now().toISOString(),scenarioId:null,revision:0 as const};
      if(approval&&approval.timing.check.plan.company.reference!==company.reference)throw new ApplicationError("ORDER_TIME_STALE","公司标准已变化，本次未采用",409);
      const timing=approval?.timing??buildFirstDevelopmentOrderTime({operation,document,company,observedAt:time.now,canApply:false});
      if(!approval)assertFirstDevelopmentTimeCanPublish(timing.check);
      const errors=[...developmentPublishErrors(document,{allowMissingFabricWidth:true}),
        ...creationOrderIssues(document.customerOrderDraft?.order).map(v=>v.message),
        ...developmentPreparationQuantityIssues(document,false).map(v=>v.message),
        ...developmentCreationBasicsIssues(document).map(v=>v.message)];
      const projected=projectDevelopmentSewingRows(document);
      errors.push(...projected.issues.map(v=>v.message));
      if(projected.document&&(projected.document.quantity!==document.quantity||
        JSON.stringify(projected.document.sizes)!==JSON.stringify(document.sizes)||
        JSON.stringify(projected.document.sizeQuantities)!==JSON.stringify(document.sizeQuantities)))
        errors.push("制作数量与当前打板分行资料不一致，请在打板信息核对");
      if(sheet.unavailableDraftAttachments?.length)errors.push("原开发资料附件未就绪");
      if(errors.length)throw new ApplicationError("VALIDATION_ERROR",errors.join("；"),400);
      await validateNativeDevelopmentCraftSelection(db,document.craftSteps??[],document.craftSteps??[]);
      await validateDevelopmentMaterialSuppliers(db,document,document,{catalog:true,publish:true});
      const clerkId=await prepareFirstDevelopmentHandoff(db);
      const numbered=await bindPilotFirstDevelopmentNumber(db,id,designerId,document);
      const publishedDocument=withoutDevelopmentAlternateSizeDraft(numbered.document);
      const version=input.expectedVersion+1, eventId=randomUUID();
      await db.query(`INSERT INTO audit_events(id,request_id,actor_id,action,entity_type,entity_id,after_state)
        VALUES($1,$2,$3,'digital_development_first_published','digital_production',$4,$5)`,
      [eventId,actor.requestId,actor.actorId,id,JSON.stringify({businessTime:time,createdBy:designerId,workflowScope:nativeFirstDevelopmentScope})]);
      await db.query("INSERT INTO digital_development_first_publications(source_id,event_id,business_time) VALUES($1,$2,$3)",[id,eventId,JSON.stringify(time)]);
      if(publication.recordC3LifecycleBirth)await recordC3ResourceBirth(db,"source",id,actor.actorId,eventId);
      await db.query(`INSERT INTO digital_order_time_subjects(resource_kind,source_id,effective,created_by,created_business_time,creation_event_ref)
        VALUES('source',$1,true,$2,$3,$4)`,[id,actor.actorId,JSON.stringify(time),"audit_events:"+eventId]);
      const {taskId}=await writeOriginalFirstClerk(db,actor,id,time.now,clerkId);
      await db.query(`UPDATE digital_development_documents SET status='published',published_at=$2,task_id=$3,version=$4,updated_by=$5,
        updated_at=CURRENT_TIMESTAMP,document=$6 WHERE source_id=$1`,[id,time.now,taskId,version,actor.actorId,JSON.stringify(publishedDocument)]);
      await publication.patternOrders.linkFirstDevelopmentInPublication(db,actor,id,`development-publish:${createHash("sha256").update(`${id}:${key}`).digest("hex")}`,{
        async approvedOrderTimeSource(){return Boolean(approval);},
        businessNow:()=>time.now,
        readBoardBasis:async(client,_actor,sourceId)=>{
          const current=(await client.query<{status:string;version:number;document:unknown;design_style_no:string;customer_code:string|null}>(
            `SELECT d.status,d.version,d.document,s.design_style_no,s.customer_code
              FROM digital_development_documents d JOIN digital_production_sources s USING(source_id) WHERE source_id=$1`,[sourceId])).rows[0]!;
          const basis=DevelopmentDocumentSchema.parse(current.document);
          return {sourceId,roundNumber:1,documentVersion:current.version,status:current.status,canEdit:sourceId===id,input:{
            ...patternOrder,styleNo:current.design_style_no,quantity:basis.quantity,attachmentIds:basis.files.map(f=>f.attachmentId),
            requiredDate:basis.returnDate,customer:current.customer_code,sizeColor:developmentMakingSizes(basis),
            referenceStyleNo:null,variant:"初版",note:basis.instructions||null,
          }};
        },
      });
      await writeInitialAutomaticQuotation(db,{sourceId:id,designerId,actorId:actor.actorId,document:publishedDocument,version,now:time.now});
      if(plannedNativeDevelopmentCraft(publishedDocument)?.length)await captureNativeDevelopmentCraft(db,id,version);
      const planId=await freezeInitialFirstDevelopmentTime(db,{sourceId:id,actor,designerId,time,timing,
          ...(approval?{approval:{requestId:approval.row.request_id,requestVersion:approval.row.version,requestedBy:approval.row.requested_by}}:{})});
      if(approval){
        const applied=await db.query(`UPDATE digital_order_time_requests
          SET state='applied',version=version+1,applied_by=$3,applied_plan_id=$4,result_late_minutes=$5,updated_at=CURRENT_TIMESTAMP
          WHERE request_id=$1 AND state='pending' AND version=$2`,
          [approval.row.request_id,approval.row.version,actor.actorId,planId,Math.ceil(Math.max(0,timing.check.lateMinutes??0))]);
        if(applied.rowCount!==1)draftConflict("原时效申请已经处理");
      }
      const result={...sheet,designStyleNo:numbered.number,customerCode:numbered.customerCode,document:publishedDocument,version,
        status:"published" as const,publishedAt:time.now,taskId,numberedIdentity:{orderNumber:numbered.number},
        orderTimeEnabled:true,timelineSchemaVersion:2 as const,canRevise:false,canEdit:false};
      await ledger.appendReceipt(actor.actorId,command,key,hash,result);
      return result;
  }

  async receipt(actor: TrustedActorContext, key: string) {
    this.validKey(key);
    const client = await this.database.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await this.authorize(client, actor, false);
      const { rows } = await client.query<{ source_id: string; reserved_number: string | null }>(
        `SELECT s.source_id,c.response->>'orderNumber' AS reserved_number
        FROM digital_production_commands c JOIN digital_production_sources s ON s.source_id::text=c.response->>'sourceId'
        WHERE c.actor_id=$1 AND c.command=$2 AND c.key=$3
          AND s.created_by=$1 AND s.workbench_generated_number AND s.workbench_numbering_deferred
          AND NOT EXISTS(SELECT 1 FROM digital_development_draft_discards d WHERE d.source_id=s.source_id)`, [actor.actorId, command, key]);
      await client.query("COMMIT");
      return {sourceId: rows[0]?.source_id ?? null, orderNumber: rows[0]?.reserved_number ?? null};
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
