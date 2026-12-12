import {assertSourceCanContinue} from "./c3-resource-lifecycle.js";
import {createHash, randomUUID} from "node:crypto";
import type {Pool, PoolClient} from "pg";
import {z} from "zod";
import {DevelopmentDocumentSchema} from "@dx-rework/contracts/first-development-form";
import {beijingCalendarDate,isCalendarDate} from "@dx-rework/contracts/first-development-calendar";
import {TechnicalArtifactBodySchema,type SaveTechnicalArtifact,type TechnicalArtifactBody} from "@dx-rework/contracts/first-development-paper";
import type {NativeReviewedBasis} from "@dx-rework/contracts/first-development-instruction";
import type {TrustedActorContext} from "../tools/repositories.js";
import {ApplicationError} from "../platform/errors.js";
import {authorizePatternOrder} from "../pattern-room/order-authority.js";
import {nativeFirstDevelopmentScope} from "./first-development-publication.js";
import {firstDevelopmentActiveRole} from "./first-development-settings.js";
import {technicalDocumentFingerprint} from "./first-development-paper.js";
import {TaskLifecycleRepository} from "./task-lifecycle-repository.js";
import {nativeChangesReviewScope,nativeRevisedForLatestFeedback} from "./c2-native-first-revision-scope.js";
import {stoppedAdmittedFirstRound,stoppedPublishedPureFirstRound,stoppedFinalApprovalPending,stoppedFirstFinalCommentPending,stoppedFirstPublicationPending,stoppedOriginalConfirmation} from "./c2-stopped-first-round-scope.js";
import {stoppedPureChangesReviewScope,stoppedPureSizeReviewScope,stoppedSizeReviewScope} from "./c2-stopped-size-review-scope.js";

const customerTime = z.discriminatedUnion("precision", [
  z.object({precision:z.literal("instant"),at:z.iso.datetime({offset:true})}).strict(),
  z.object({precision:z.literal("date"),date:z.iso.date()}).strict(),
  z.object({precision:z.literal("unknown")}).strict(),
  z.object({precision:z.literal("current")}).strict(),
]);
const note = z.string().trim().min(1).max(2000);
export const C2NativeCommentInput = z.object({
  roundNumber:z.literal(1),scopeRef:z.literal("整款").default("整款"),expectedVersion:z.number().int().nonnegative(),
  isFinal:z.boolean(),decision:z.enum(["approved","changes_required","noted"]),
  text:z.string().trim().min(1).max(4000),evidenceRefs:z.array(z.uuid()).max(20).refine(v=>new Set(v).size===v.length,"附件不能重复"),
  evidenceNote:note,occurredAt:z.iso.datetime({offset:true}).nullable(),actualTime:customerTime.optional(),
}).strict().superRefine((input,ctx)=>{
  if(input.isFinal&&input.decision==="noted")ctx.addIssue({code:"custom",path:["decision"],message:"最终批复须确认认可或修改"});
  if(input.actualTime&&input.occurredAt!==null)ctx.addIssue({code:"custom",path:["actualTime"],message:"实际发生时间只能采用一种填写方式"});
});
export const C2NativeReviewInput = z.object({
  taskId:z.uuid(),expectedReviewVersion:z.number().int().positive(),
  finalCommentId:z.uuid(),finalCommentVersion:z.number().int().positive(),
  decision:z.enum(["reuse","revise"]),artifactSetId:z.uuid(),artifactVersion:z.number().int().positive(),note,
}).strict();
type Comment = z.infer<typeof C2NativeCommentInput>;
type Review = z.infer<typeof C2NativeReviewInput>;
type Actor = TrustedActorContext;
type ArtifactRow={artifact_set_id:string;version:number;task_id:string;document_version:number;document_fingerprint:string;body:unknown};
type CommentView={commentId:string;version:number;isFinal:boolean;decision:Comment["decision"];text:string;
  occurredAt:Date|null;occurredDate:string|null;recordedAt:Date};
const commentProjection=`c.comment_id AS "commentId",c.version,c.is_final AS "isFinal",c.decision,c.text_value AS "text",
       coalesce(ct.occurred_at,c.occurred_at) AS "occurredAt",ct.occurred_date::text AS "occurredDate",c.recorded_at AS "recordedAt"`;
const artifactView=(v:ArtifactRow|null|undefined)=>v?{artifactSetId:v.artifact_set_id,version:v.version,
  baseSizeTable:TechnicalArtifactBodySchema.parse(v.body).baseSizeTable,
  pltAttachmentIds:TechnicalArtifactBodySchema.parse(v.body).pltAttachmentIds}:null;
const kind = "development_size_review";
const role = "pattern_room_worker";
const missing = (): never => {
  throw new ApplicationError("NOT_FOUND", "本单或任务不在授权范围", 404);
};
const conflict = (message: string): never => {
  throw new ApplicationError("DEVELOPMENT_TECHNICAL_CONFLICT", message, 409);
};

/** Native first-round feedback and size review. Stopped intake continues admitted original tasks only. */
export class C2NativeTechnicalReview {
  constructor(
    private readonly pool: Pool,
    private readonly gates = {review: false, revise: false},
    private readonly now = () => new Date(),
    private readonly adoptedOnly=false,
    private readonly stoppedContinuation=false,
    private readonly stoppedPureDevelopment=false,
  ) {}

  private async command<T, S>(
    actor: Actor, source: string, name: "comment" | "review" | "revision-artifact", key: string, input: unknown,
    authorize: (db: PoolClient) => Promise<S>,
    run: (db: PoolClient, ledger: TaskLifecycleRepository, scope: S) => Promise<T>,
  ): Promise<T> {
    if (!this.gates.review) return missing();
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(key)) {
      throw new ApplicationError("VALIDATION_ERROR", "缺少有效操作标识", 400);
    }
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN");
      const ledger = new TaskLifecycleRepository(db);
      await ledger.holdLifecycleLock();
      const scope = await authorize(db); // 回执重试也重新核当前授权
      const command = `development-technical:${source}:${name}`;
      const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const prior = await ledger.readReceipt(actor.actorId, command, key);
      if (prior && prior.payload_hash !== hash) conflict("原操作标识不能用于不同内容");
      if(!prior)await assertSourceCanContinue(db,source);
      const result = prior ? prior.response as T : await run(db, ledger, scope);
      if (!prior) await ledger.appendReceipt(actor.actorId, command, key, hash, result);
      await db.query("COMMIT");
      return result;
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  }

  async availableFor(actor: Actor,source: string|undefined){
    if(this.stoppedContinuation){
      if(!source||!actor.actorRoles.includes("sample_designer"))return false;
      try{
        await this.read(db=>this.authorizeDesigner(db,actor,source,false));
        return true;
      }catch(error){
        if(error instanceof ApplicationError&&(error.statusCode===403||error.statusCode===404))return false;
        throw error;
      }
    }
    if(!this.adoptedOnly)return this.gates.review;
    if(!source||!this.gates.review)return false;
    return Boolean((await this.pool.query(`SELECT 1 FROM digital_production_orders o JOIN digital_preparation_rule_adoptions a
      ON a.resource_kind='order' AND a.resource_id=o.production_order_id AND a.creation_event_id=o.creation_event_id
     WHERE o.source_id=$1 AND a.rule_version='production-readiness-20261101' AND a.revision=1`,[source])).rowCount);
  }

  private async source(db: PoolClient, id: string, lock = true) {
    const row = (await db.query<{
      owner: string; route_id: string; customer_code: string | null;
      doc_version: number; document: unknown;
    }>(`SELECT s.created_by AS owner,t.route_instance_id AS route_id,
        coalesce(o.customer_code,s.customer_code) AS customer_code,
        d.version AS doc_version,d.document
      FROM digital_production_sources s
      JOIN digital_development_first_publications p USING(source_id)
      JOIN audit_events e ON e.id=p.event_id
      JOIN digital_development_documents d USING(source_id)
      JOIN digital_production_tasks t ON t.task_id=d.task_id
      JOIN digital_production_task_access a ON a.task_id=t.task_id AND a.source_id=s.source_id
      LEFT JOIN digital_production_orders o ON o.source_id=s.source_id
      WHERE s.source_id=$1 AND d.status='published' AND t.route_version=1
        AND a.task_kind='development_materials'
        AND e.action='digital_development_first_published' AND e.entity_id=s.source_id::text
        AND e.after_state->>'workflowScope'=$2
        ${this.stoppedPureDevelopment?`AND ${stoppedPublishedPureFirstRound}`:""}
        AND (NOT $3::boolean OR EXISTS(
          SELECT 1 FROM digital_preparation_rule_adoptions current_adoption
          WHERE current_adoption.resource_kind='order' AND current_adoption.resource_id=o.production_order_id
          AND current_adoption.creation_event_id=o.creation_event_id
          AND current_adoption.rule_version='production-readiness-20261101' AND current_adoption.revision=1))
      ${lock?"FOR UPDATE OF s,d":""}`, [id,nativeFirstDevelopmentScope,this.adoptedOnly])).rows[0] ?? missing();
    const doc = DevelopmentDocumentSchema.parse(row.document);
    if (doc.craft !== "无") return missing();
    return {...row, doc};
  }

  private static async published(db: Pick<PoolClient,"query">, source: string, lock = true) {
    return (await db.query<ArtifactRow>(`SELECT v.* FROM digital_development_artifact_heads h
      JOIN digital_development_artifact_versions v
        ON v.artifact_set_id=h.artifact_set_id AND v.version=h.published_version
      WHERE h.source_id=$1 AND h.round_number=1 AND h.scope_ref='整款'
        AND v.status='published' ${lock?"FOR SHARE OF h":""}`, [source])).rows[0];
  }

  private async read<T>(run:(db:PoolClient)=>Promise<T>){
    if(!this.gates.review)return missing();
    const db=await this.pool.connect();
    try{
      await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const value=await run(db);
      await db.query("COMMIT");
      return value;
    }catch(error){await db.query("ROLLBACK");throw error;}
    finally{db.release();}
  }

  private async authorizeDesigner(db:PoolClient,actor:Actor,source:string,lock:boolean){
    const s=await this.source(db,source,lock);
    await authorizePatternOrder(db,actor,"pattern_room:orders:create",true);
    if(s.owner!==actor.actorId||!actor.actorRoles.includes("sample_designer")||
      !await firstDevelopmentActiveRole(db,actor.actorId,"sample_designer",lock))missing();
    if(!this.stoppedContinuation)return {...s,stoppedCanApprove:false,stoppedCanRecordChanges:false};
    if(!actor.authorizationCapabilities?.includes("todo:view"))return missing();
    const rows=(await db.query<{can_approve:boolean;can_change:boolean}>(`
      SELECT (readable.active AND ${stoppedFinalApprovalPending}) AS can_approve,
             (readable.active AND ${stoppedFirstFinalCommentPending}) AS can_change
      FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id)
      JOIN digital_production_sources s ON s.source_id=a.source_id
      JOIN digital_development_documents d ON d.source_id=s.source_id AND d.status='published'
      JOIN LATERAL (SELECT t.state='ready' OR t.state='completed' AND EXISTS(
        SELECT 1 FROM digital_development_route_facts f
        JOIN digital_development_pattern_links pl ON pl.source_id=f.source_id
        JOIN pattern_room_rounds pr ON pr.order_id=pl.order_id AND pr.round_id::text=f.payload->>'nativeRoundId'
        WHERE f.source_id=s.source_id AND f.task_id=t.task_id AND f.route_version=1 AND f.kind='最终设计确认'
          AND pr.status='completed' AND pr.handed_over_at IS NOT NULL AND pr.cancelled_at IS NULL
      ) AS active) readable ON true
      WHERE s.source_id=$1 AND t.route_instance_id=$2 AND a.assignee_id=$3
        AND a.production_order_id IS NULL AND a.task_kind='development_confirmation'
        AND a.required_role='sample_designer' AND ${this.stoppedPureDevelopment?stoppedPublishedPureFirstRound:stoppedAdmittedFirstRound} AND ${stoppedOriginalConfirmation}
      ${lock?"FOR UPDATE OF t,a":""}`,[source,s.route_id,actor.actorId])).rows;
    if(rows.length!==1)return missing();
    return {...s,stoppedCanApprove:rows[0]!.can_approve,
      stoppedCanRecordChanges:this.stoppedPureDevelopment&&this.gates.revise&&rows[0]!.can_change};
  }

  readComments(actor:Actor,source:string){
    return this.read(async db=>{
      const scope=await this.authorizeDesigner(db,actor,source,false);
      const {rows}=await db.query<CommentView>(`SELECT * FROM (
        SELECT DISTINCT ON (c.is_final) ${commentProjection}
        FROM digital_development_final_comments c LEFT JOIN digital_development_comment_times ct USING(comment_id)
        WHERE c.source_id=$1 AND c.round_number=1 AND c.scope_ref='整款' ORDER BY c.is_final,c.version DESC
        ) latest ORDER BY version DESC`,[source]);
      const latestFinal=rows.find(r=>r.isFinal)??null;
      const canRecordApproval=this.stoppedContinuation?scope.stoppedCanApprove
        :latestFinal?.decision==="changes_required"?await this.revisionReadyForApproval(db,source):undefined;
      return {sourceId:source,latestVersion:rows[0]?.version??0,
        latestNote:this.stoppedContinuation?null:rows.find(r=>!r.isFinal)??null,latestFinal,
        ...(this.stoppedContinuation?{approvalOnly:true,canRecordChangesRequired:scope.stoppedCanRecordChanges}:{}),
        canRecordApproval};
    });
  }

  private async revisionReadyForApproval(db:PoolClient,source:string){
    if(!this.gates.revise)return undefined;
    return (await db.query<{ready:boolean}>(`SELECT ${nativeRevisedForLatestFeedback} AS ready
      FROM digital_production_sources s JOIN digital_development_documents d ON d.source_id=s.source_id AND d.status='published'
      WHERE s.source_id=$1 AND ${stoppedAdmittedFirstRound} AND ${stoppedFirstPublicationPending}`,[source])).rows[0]?.ready;
  }

  private get changesReviewScope(){
    return this.stoppedPureDevelopment?stoppedPureChangesReviewScope:nativeChangesReviewScope;
  }

  private static async reviewOrigin(db:PoolClient,source:string,documentVersion:number,
    request:{requested_artifact_set_id:string|null;requested_artifact_version:number|null}){
    return (await db.query<ArtifactRow>(`SELECT * FROM digital_development_artifact_versions
      WHERE artifact_set_id=$1 AND version=$2 AND source_id=$3 AND round_number=1
        AND scope_ref='整款' AND status='published' AND document_version=$4`,[
      request.requested_artifact_set_id,request.requested_artifact_version,source,documentVersion])).rows[0]??missing();
  }

  private static async hasTechnicalChanges(db:PoolClient,original:TechnicalArtifactBody,candidate:TechnicalArtifactBody){
    const number=(v:string)=>{
      const fraction=v.match(/^(?:(\d+)\s+)?(\d+)\/(\d+)$/);
      return fraction?Number(fraction[1]??0)+Number(fraction[2])/Number(fraction[3]):Number(v);
    };
    const facts=(body:TechnicalArtifactBody)=>JSON.stringify({
      unit:body.baseSizeTable.unit,baseSize:body.baseSizeTable.baseSize,
      sizes:[...body.baseSizeTable.sizes].sort(),
      measurements:body.baseSizeTable.measurements.map(row=>[row.name,row.method,row.tolerance,
        Object.fromEntries(body.baseSizeTable.sizes.map((size,i)=>[size,number(row.values[i]!)])
          .sort(([a],[b])=>String(a).localeCompare(String(b))))]).sort(([a],[b])=>String(a).localeCompare(String(b))),
      material:body.consumptionRows.map(row=>[row.materialId,row.unit,number(row.consumption)])
        .sort(([a],[b])=>String(a).localeCompare(String(b))),
    });
    if(facts(original)!==facts(candidate))return true;
    const {rows}=await db.query<{attachment_id:string;sha256:string}>(
      "SELECT attachment_id,sha256 FROM attachments WHERE attachment_id=ANY($1::uuid[])",
      [[...new Set([...original.pltAttachmentIds,...candidate.pltAttachmentIds])]]);
    const digest=new Map(rows.map(file=>[file.attachment_id,file.sha256]));
    const plots=(body:TechnicalArtifactBody)=>JSON.stringify([...new Set(body.pltAttachmentIds.map(id=>digest.get(id)))].sort());
    return plots(original)!==plots(candidate);
  }

  private async revisionRequest(db:PoolClient,actor:Actor,source:string,task:string){
    if(!this.gates.revise||!actor.actorRoles.includes(role)||!actor.authorizationCapabilities?.includes("todo:view")||
      !await firstDevelopmentActiveRole(db,actor.actorId,role,true))return missing();
    const s=await this.source(db,source);
    const q=(await db.query<{commentId:string;commentVersion:number;state:string;requested_artifact_set_id:string|null;requested_artifact_version:number|null}>(`
      SELECT q.final_comment_id AS "commentId",q.final_comment_version AS "commentVersion",t.state,
        q.requested_artifact_set_id,q.requested_artifact_version
      FROM digital_development_size_review_requests q JOIN digital_production_tasks t USING(task_id)
      JOIN digital_production_task_access a USING(task_id)
      WHERE t.task_id=$1 AND q.source_id=$2 AND a.source_id=$2 AND a.production_order_id IS NULL
        AND a.assignee_id=$3 AND a.required_role='pattern_room_worker' AND a.task_kind='development_size_review'
        AND t.route_instance_id=$4 AND ${this.changesReviewScope} FOR UPDATE OF t,a`,[task,source,actor.actorId,s.route_id])).rows[0]??missing();
    return {s,q};
  }

  revisionUploadScope(actor:Actor,source:string,task:string){
    return {
      authorize:async(db:PoolClient,id?:string)=>{
        await new TaskLifecycleRepository(db).holdLifecycleLock();
        const {q}=await this.revisionRequest(db,actor,source,task);
        if(q.state!=="ready")conflict("仅可为原待改版复核任务上传纸样");
        if(id&&!(await db.query(`SELECT 1 FROM digital_development_upload_purposes p
          JOIN attachments a USING(attachment_id)
          WHERE p.attachment_id=$1 AND p.source_id=$2 AND p.task_id=$3 AND a.uploaded_by=$4
            AND p.purpose='纸样成果'`,[id,source,task,actor.actorId])).rowCount)return missing();
      },
      record:async(db:PoolClient,id:string)=>{
        await db.query(`INSERT INTO digital_development_upload_purposes(attachment_id,source_id,task_id,purpose)
          VALUES($1,$2,$3,'纸样成果')`,[id,source,task]);
      }
    };
  }

  saveRevisionArtifact(actor:Actor,source:string,input:SaveTechnicalArtifact,key:string){
    return this.command(actor,source,"revision-artifact",key,input,
      db=>this.revisionRequest(db,actor,source,input.taskId),async(db,_ledger,{s,q})=>{
      if(q.state!=="ready"||input.action!=="publish"||input.scopeRef!=="整款"||input.expectedDocumentVersion!==s.doc_version||
        input.body.basedOnFinalComment?.id!==q.commentId||input.body.basedOnFinalComment.version!==q.commentVersion)
        conflict("改版成果必须引用本次原任务、最终评语及当前开发资料");
      const previous=await C2NativeTechnicalReview.published(db,source)??conflict("请先核对本轮已发布纸样");
      const prior=TechnicalArtifactBodySchema.parse(previous.body);
      const head=(await db.query<{version:number}>(`SELECT current_version AS version
        FROM digital_development_artifact_heads WHERE artifact_set_id=$1 FOR UPDATE`,[previous.artifact_set_id])).rows[0]??missing();
      if(head.version!==input.expectedVersion||previous.document_version!==s.doc_version||
        previous.document_fingerprint!==technicalDocumentFingerprint(s.doc))
        conflict("当前纸样或技术资料已变版，请重新核对");
      if(JSON.stringify(input.body.baseSizeTable.templateRef)!==JSON.stringify(prior.baseSizeTable.templateRef)||
        input.body.consumptionRows.some(row=>!s.doc.materials.some(material=>material.materialId===row.materialId)))
        conflict("改版只能沿用本单物料和原尺寸模板");

      for(const id of [...input.body.pltAttachmentIds].sort()){
        const row=(await db.query<{entity_id:string|null;entity_type:string|null;bound:boolean;own_task:boolean}>(`
          SELECT a.entity_id,a.entity_type,
            EXISTS(SELECT 1 FROM digital_development_attachment_bindings b WHERE b.attachment_id=a.attachment_id AND b.source_id=$2) AS bound,
            EXISTS(SELECT 1 FROM digital_development_upload_purposes p WHERE p.attachment_id=a.attachment_id
              AND p.source_id=$2 AND p.task_id=$3 AND p.purpose='纸样成果' AND a.uploaded_by=$4) AS own_task
          FROM attachments a WHERE a.attachment_id=$1 AND a.status='ready' AND a.mime_type='application/octet-stream'
            AND lower(right(a.original_filename,4))='.plt' FOR UPDATE OF a`,[id,source,input.taskId,actor.actorId])).rows[0];
        if(!row||row.entity_id!==null&&(row.entity_id!==source||row.entity_type!=="digital_development")||
          !row.own_task&&!(prior.pltAttachmentIds.includes(id)&&row.bound&&row.entity_id===source))
          conflict("只能采用原已发布PLT或本次原复核任务已就绪的同单纸样");
        if(!row!.entity_id){
          await db.query("UPDATE attachments SET entity_type='digital_development',entity_id=$2,updated_at=CURRENT_TIMESTAMP WHERE attachment_id=$1",[id,source]);
          await db.query("INSERT INTO digital_development_attachment_bindings(attachment_id,source_id,bound_by) VALUES($1,$2,$3)",[id,source,actor.actorId]);
        }
      }
      if(this.stoppedPureDevelopment){
        const original=await C2NativeTechnicalReview.reviewOrigin(db,source,s.doc_version,q);
        if(!await C2NativeTechnicalReview.hasTechnicalChanges(db,TechnicalArtifactBodySchema.parse(original.body),input.body))
          conflict("修订纸样须实际修改尺寸、用量或 PLT，不能只重新发布原成果");
      }
      const version=head.version+1,id=previous.artifact_set_id;
      await db.query("UPDATE digital_development_artifact_heads SET current_version=$2,published_version=$2 WHERE artifact_set_id=$1",[id,version]);
      await db.query(`INSERT INTO digital_development_artifact_versions
        (artifact_set_id,version,source_id,round_number,scope_ref,task_id,status,document_version,document_fingerprint,body,created_by,created_at)
        VALUES($1,$2,$3,1,'整款',$4,'published',$5,$6,$7,$8,$9)`,
        [id,version,source,input.taskId,s.doc_version,previous.document_fingerprint,JSON.stringify(input.body),actor.actorId,this.now()]);
      return {artifactSetId:id,version,status:"published"};
    });
  }

  private static async availablePlots(db:Pick<PoolClient,"query">,source:string,body:ReturnType<typeof TechnicalArtifactBodySchema.parse>,lock:boolean){
    const plots=body.pltAttachmentIds;
    const result=await db.query(`SELECT a.attachment_id FROM attachments a
      JOIN digital_development_attachment_bindings b USING(attachment_id)
      WHERE a.attachment_id=ANY($1::uuid[]) AND b.source_id=$2
        AND a.entity_type='digital_development' AND a.entity_id=$2::uuid::text
        AND a.status='ready' AND a.mime_type='application/octet-stream'
        AND lower(right(a.original_filename,4))='.plt'
      ORDER BY a.attachment_id ${lock?"FOR SHARE OF a":""}`,[plots,source]);
    return plots.length>0&&result.rowCount===plots.length;
  }


  /** Read-only projection for the original authorized instruction reader. It
   * conveys technical evidence only: it does not set a publish/cutting gate. */
  async instructionBasis(db:PoolClient, source:string, round:number, documentVersion:number, customerCode:string):
    Promise<NativeReviewedBasis|null>{
    return this.gates.review?C2NativeTechnicalReview.effectiveInstructionBasis(db,source,round,documentVersion,customerCode):null;
  }
  static async effectiveInstructionBasis(db:Pick<PoolClient,"query">,source:string,round:number,documentVersion:number,customerCode:string):
    Promise<NativeReviewedBasis|null>{
    if(round!==1)return null;
    const scope=(await db.query<{version:number;document:unknown}>(`
      SELECT d.version,d.document FROM digital_development_documents d
      JOIN digital_development_first_publications p USING(source_id) JOIN audit_events e ON e.id=p.event_id
      WHERE d.source_id=$1 AND d.status='published' AND d.version=$2
        AND e.action='digital_development_first_published' AND e.entity_id=d.source_id::text
        AND e.after_state->>'workflowScope'=$3`,[source,documentVersion,nativeFirstDevelopmentScope])).rows[0];
    if(!scope)return null;
    const doc=DevelopmentDocumentSchema.parse(scope.document);
    if(doc.craft!=="无"||doc.craftSteps?.length||doc.washing!=="免洗")return null;
    const pending={state:"pending",sourceId:source,roundNumber:round} as const;
    const row=(await db.query<{comment_id:string;comment_version:number;decision:string;customer_code:string|null;
      review_id:string|null;review_version:number|null;review_state:string|null;artifact_set_id:string|null;
      artifact_version:number|null;tail_fact_id:string|null}>(`
      SELECT c.comment_id,c.version AS comment_version,c.decision,c.customer_code,
        q.review_id,r.version AS review_version,t.state AS review_state,r.artifact_set_id,r.artifact_version,
        (SELECT f.fact_id FROM digital_development_route_facts f
          JOIN digital_production_tasks tail ON tail.task_id=f.task_id AND tail.route_version=f.route_version
          JOIN digital_production_task_access a ON a.task_id=tail.task_id AND a.source_id=f.source_id AND a.production_order_id IS NULL
          WHERE f.source_id=c.source_id AND f.route_version=c.round_number
            AND tail.state='completed' AND f.kind='尾查通过'
            AND (a.task_kind='development_tail_check' OR (
              a.task_kind='development_patch_tail_check' AND a.required_role='pattern_room_tail_inspector'
              AND tail.node_key=a.task_kind AND EXISTS (
                SELECT 1 FROM digital_development_patch_tasks recheck
                JOIN digital_development_patch_issues issue USING(issue_id)
                JOIN digital_development_patch_decisions choice USING(issue_id)
                JOIN digital_development_route_facts prior ON prior.fact_id=issue.tail_fact_id
                  AND prior.source_id=issue.source_id AND prior.task_id=issue.tail_task_id
                  AND prior.route_version=issue.round_number AND prior.kind='尾查退回'
                JOIN digital_production_tasks original ON original.task_id=prior.task_id
                  AND original.route_instance_id=tail.route_instance_id AND original.state='completed'
                JOIN digital_development_patch_tasks work ON work.issue_id=issue.issue_id AND work.purpose='work'
                JOIN digital_production_task_dependencies edge ON edge.task_id=recheck.task_id AND edge.predecessor_id=work.task_id
                JOIN pattern_room_rounds native ON native.round_id=choice.native_round_id AND native.order_id=issue.native_order_id
                  AND native.cancelled_at IS NULL
                WHERE recheck.task_id=tail.task_id AND recheck.purpose='tail'
                  AND issue.source_id=f.source_id AND issue.round_number=f.route_version AND issue.document_version=$3
                  AND choice.decision='patch' AND prior.sequence<f.sequence
                  AND f.payload->>'issueId'=issue.issue_id::text AND f.payload->>'nativeRoundId'=native.round_id::text
                  AND f.payload#>'{inspection,artifactRef}'=prior.payload#>'{inspection,artifactRef}'
              )
            ))
            AND NOT EXISTS(SELECT 1 FROM digital_development_route_facts newer
              WHERE newer.source_id=f.source_id AND newer.route_version=f.route_version
                AND newer.kind IN ('尾查通过','尾查退回') AND newer.sequence>f.sequence)
          ORDER BY f.sequence DESC LIMIT 1) AS tail_fact_id
      FROM digital_development_final_comments c
      LEFT JOIN digital_development_size_review_requests q ON q.final_comment_id=c.comment_id AND q.final_comment_version=c.version
        AND q.source_id=c.source_id AND q.round_number=c.round_number AND q.scope_ref=c.scope_ref
      LEFT JOIN digital_development_size_review_results r ON r.review_id=q.review_id
      LEFT JOIN digital_production_tasks t ON t.task_id=q.task_id AND t.route_version=c.round_number AND t.node_key='development_size_review'
      WHERE c.source_id=$1 AND c.round_number=$2 AND c.scope_ref='整款' AND c.is_final
      ORDER BY c.version DESC LIMIT 1`,[source,round,documentVersion])).rows[0];
    if(!row||row.decision!=="approved"||row.customer_code!==customerCode||row.review_state!=="completed"||
       !row.review_id||!row.review_version||!row.artifact_set_id||!row.artifact_version||!row.tail_fact_id)return pending;
    const artifact=await C2NativeTechnicalReview.published(db,source,false);
    if(!artifact||artifact.artifact_set_id!==row.artifact_set_id||artifact.version!==row.artifact_version||
       artifact.document_version!==documentVersion||artifact.document_fingerprint!==technicalDocumentFingerprint(doc))return pending;
    const body=TechnicalArtifactBodySchema.parse(artifact.body);
    if(!await C2NativeTechnicalReview.availablePlots(db,source,body,false))return pending;
    return {state:"effective",sourceId:source,roundNumber:round,tailFactId:row.tail_fact_id,
      finalComment:{id:row.comment_id,version:row.comment_version},review:{id:row.review_id,version:row.review_version},
      artifact:{id:artifact.artifact_set_id,version:artifact.version}};
  }

  readReview(actor: Actor, source: string, taskId: string){
    return this.read(async db=>{
      const s=await this.source(db,source,false);
      if(!actor.actorRoles.includes(role)||!actor.authorizationCapabilities?.includes("todo:view")||
         !await firstDevelopmentActiveRole(db,actor.actorId,role,false))return missing();
      const q=(await db.query<CommentView&{state:string;review_id:string;used_set_id:string|null;used_version:number|null;result_decision:Review["decision"]|null;result_note:string|null;reviewed_at:Date|null;current:boolean;revision_scope:boolean;requested_artifact_set_id:string|null;requested_artifact_version:number|null}>(`
       SELECT ${commentProjection},t.state,q.review_id,r.artifact_set_id used_set_id,r.artifact_version used_version,
         r.decision result_decision,r.note result_note,r.reviewed_at,q.requested_artifact_set_id,q.requested_artifact_version,
         ${this.gates.revise?this.changesReviewScope:"false"} AS revision_scope,
         NOT EXISTS(SELECT 1 FROM digital_development_final_comments newer WHERE newer.source_id=c.source_id
           AND newer.round_number=c.round_number AND newer.scope_ref=c.scope_ref AND newer.is_final AND newer.version>c.version) AS current
       FROM digital_development_size_review_requests q JOIN digital_production_tasks t USING(task_id)
       JOIN digital_production_task_access a USING(task_id)
       JOIN digital_development_final_comments c ON c.comment_id=q.final_comment_id AND c.version=q.final_comment_version
       LEFT JOIN digital_development_comment_times ct ON ct.comment_id=c.comment_id
       LEFT JOIN digital_development_size_review_results r USING(review_id)
       WHERE q.task_id=$1 AND q.source_id=$2 AND q.round_number=1 AND q.scope_ref='整款'
         AND a.source_id=q.source_id AND a.production_order_id IS NULL AND a.task_kind=$3 AND a.required_role=$4
         AND a.assignee_id=$5 AND t.route_instance_id=$6 AND t.route_version=1
         ${this.stoppedPureDevelopment?`AND (${stoppedPureSizeReviewScope} OR ${stoppedPureChangesReviewScope})`:this.stoppedContinuation?`AND (${stoppedSizeReviewScope} OR ${nativeChangesReviewScope})`:""}`,
       [taskId,source,kind,role,actor.actorId,s.route_id])).rows[0]??missing();
      const used=q.used_set_id?(await db.query<ArtifactRow>(`SELECT * FROM digital_development_artifact_versions
        WHERE artifact_set_id=$1 AND version=$2 AND source_id=$3 AND round_number=1 AND scope_ref='整款' AND status='published'`,
        [q.used_set_id,q.used_version,source])).rows[0]??missing():null;
      const candidate=q.state==="ready"&&q.current&&!used?await C2NativeTechnicalReview.published(db,source,false):null;
      const canReuse=Boolean(!(q.decision==="changes_required"&&q.revision_scope)&&candidate&&candidate.task_id!==taskId&&candidate.document_version===s.doc_version&&
        candidate.document_fingerprint===technicalDocumentFingerprint(s.doc)&&
        await C2NativeTechnicalReview.availablePlots(db,source,TechnicalArtifactBodySchema.parse(candidate.body),false));
      const comment:CommentView={commentId:q.commentId,version:q.version,isFinal:q.isFinal,decision:q.decision,text:q.text,
        occurredAt:q.occurredAt,occurredDate:q.occurredDate,recordedAt:q.recordedAt};
      const revision=q.revision_scope&&candidate&&candidate.document_version===s.doc_version&&
        candidate.document_fingerprint===technicalDocumentFingerprint(s.doc)?{
          expectedDocumentVersion:s.doc_version,expectedVersion:candidate.version,
          publishedForTask:candidate.task_id===taskId,body:TechnicalArtifactBodySchema.parse(candidate.body)
        }:null;
      const revisionBasis=this.stoppedPureDevelopment&&q.revision_scope
        ?artifactView(await C2NativeTechnicalReview.reviewOrigin(db,source,s.doc_version,q)):null;
      return {sourceId:source,taskId,comment,used:artifactView(used),candidate:artifactView(candidate),canReuse,revision,revisionBasis,
        result:used?{id:q.review_id,decision:q.result_decision,note:q.result_note,reviewedAt:q.reviewed_at}:null};
    });
  }

  recordComment(actor: Actor, source: string, input: Comment, key: string) {
    if(this.stoppedContinuation&&(!input.isFinal||input.decision!=="approved"&&
      !(this.stoppedPureDevelopment&&this.gates.revise&&input.decision==="changes_required")))return missing();
    return this.command(actor, source, "comment", key, input, db=>this.authorizeDesigner(db,actor,source,true), async (db, ledger, s) => {
      // The original key is verified first. A fresh key cannot replace the
      // first approval after stopping, even using the new comment version.
      if(this.stoppedContinuation&&!(input.decision==="changes_required"?s.stoppedCanRecordChanges:s.stoppedCanApprove))
        conflict("原最终批复已登记或当前不可办理");
      if (input.roundNumber !== 1 || input.scopeRef !== "整款" ||
          (input.isFinal && input.decision === "noted")) conflict("请核对本轮最终批复");
      const {n} = (await db.query<{n: number}>(`SELECT coalesce(max(version),0)::int AS n
        FROM digital_development_final_comments
        WHERE source_id=$1 AND round_number=1 AND scope_ref='整款'`, [source])).rows[0]!;
      if (n !== input.expectedVersion) conflict("评语已更新，请刷新");
      if(input.isFinal&&input.decision==="approved"){
        const prior=(await db.query<{decision:Comment["decision"]}>(`SELECT decision FROM digital_development_final_comments
          WHERE source_id=$1 AND round_number=1 AND scope_ref='整款' AND is_final ORDER BY version DESC LIMIT 1`,[source])).rows[0];
        if(!this.stoppedPureDevelopment&&prior?.decision==="changes_required"&&(await this.revisionReadyForApproval(db,source))===false)
          conflict("请先完成原待改版任务，再登记客户实际复批");
      }
      const now = this.now(), at = now.toISOString(), actual = input.actualTime;
      if (actual && input.occurredAt !== null) conflict("实际发生时间只能采用一种填写方式");
      const occurredAt = actual?.precision === "current" ? at
        : actual?.precision === "instant" ? actual.at
        : actual === undefined ? input.occurredAt : null;
      const occurredDate = actual?.precision === "date" ? actual.date : null;
      if ((occurredAt && (!Number.isFinite(Date.parse(occurredAt)) || Date.parse(occurredAt) > now.getTime())) ||
          (occurredDate && (!isCalendarDate(occurredDate) || occurredDate > beijingCalendarDate(now))))
        conflict("客户实际反馈时间无效或在未来");

      // 只复用原来已授权、同源绑定的图片/PDF。新上传未接，不用通用上传放宽。
      const refs = [...new Set(input.evidenceRefs)].sort();
      if (refs.length) {
        const rows = await db.query(`SELECT a.attachment_id FROM attachments a
          JOIN digital_development_attachment_bindings b USING(attachment_id)
          WHERE a.attachment_id=ANY($1::uuid[]) AND b.source_id=$2
            AND a.entity_type='digital_development' AND a.entity_id=$2::uuid::text
            AND a.status='ready' AND a.mime_type IN ('image/jpeg','image/png','image/webp','application/pdf')
          ORDER BY a.attachment_id FOR SHARE OF a`, [refs,source]);
        if (rows.rowCount !== refs.length) conflict("评语附件未就绪或不属于本单");
      }

      const commentId = randomUUID(), version = n + 1;
      await db.query(`INSERT INTO digital_development_final_comments
        (comment_id,source_id,round_number,scope_ref,version,is_final,decision,customer_code,
         text_value,evidence_refs,evidence_note,occurred_at,recorded_at,recorded_by)
        VALUES($1,$2,1,'整款',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [commentId,source,version,input.isFinal,input.decision,s.customer_code,
         input.text,refs,input.evidenceNote,occurredAt,at,actor.actorId]);
      if (actual && (occurredAt || occurredDate)) {
        await db.query(`INSERT INTO digital_development_comment_times
          (evidence_id,comment_id,source_id,round_number,scope_ref,comment_version,precision,occurred_at,occurred_date,note,recorded_by,recorded_at)
          VALUES($1,$2,$3,1,'整款',$4,$5,$6,$7,$8,$9,$10)`,
        [randomUUID(),commentId,source,version,occurredDate ? "date" : "instant",occurredAt,occurredDate,
         input.evidenceNote,actor.actorId,at]);
      }
      if (!input.isFinal) return {commentId,version,reviewTaskId:null};

      const workers = (await db.query<{assignee_id: string}>(`SELECT a.assignee_id
        FROM digital_production_task_access a JOIN digital_production_tasks t USING(task_id)
        WHERE a.source_id=$1 AND a.production_order_id IS NULL
          AND a.task_kind='development_pattern' AND a.required_role='pattern_room_worker'
          AND t.route_instance_id=$2 AND t.route_version=1 AND a.assignee_id IS NOT NULL
        ORDER BY t.created_at DESC,t.task_id DESC FOR SHARE OF a`,
        [source,s.route_id])).rows;
      let assignee: string | null = null;
      for (const worker of workers) {
        if (await firstDevelopmentActiveRole(db,worker.assignee_id,role,true)) {
          assignee = worker.assignee_id;
          break;
        }
      }
      const event = (taskId: string, kind: string, payload: unknown = {}) =>
        ledger.appendEvent({actorId:actor.actorId,taskId,resource:{kind:"source",id:source},
          kind,occurredAt:at,quality:"现场登记",payload,corrects:null});

      const superseded = (await db.query<{task_id: string}>(`UPDATE digital_production_tasks t
        SET state='cancelled',blocked_reason='新最终批复已建立独立复核，原记录保留'
        FROM digital_development_size_review_requests q
        WHERE q.task_id=t.task_id AND q.source_id=$1 AND q.round_number=1 AND q.scope_ref='整款'
          AND t.state NOT IN ('completed','cancelled') RETURNING t.task_id`, [source])).rows;
      for (const old of superseded)
        await event(old.task_id,"cancelled",{reason:"superseded_final_comment"});

      const {next} = (await db.query<{next: number}>(`SELECT coalesce(max(occurrence),0)::int+1 AS next
        FROM digital_production_tasks WHERE route_instance_id=$1 AND node_key=$2`,
        [s.route_id,kind])).rows[0]!;
      const reviewTaskId = randomUUID(), artifact = await C2NativeTechnicalReview.published(db,source);
      await db.query(`INSERT INTO digital_production_task_access
        (task_id,source_id,task_kind,required_role,assignee_id,created_by) VALUES($1,$2,$3,$4,$5,$6)`,
        [reviewTaskId,source,kind,role,assignee,actor.actorId]);
      await ledger.insertTask(reviewTaskId,kind,s.route_id,1,next);
      await ledger.addCondition(reviewTaskId,"business_recorded","completion");
      await db.query(`INSERT INTO digital_development_size_review_requests
        (review_id,task_id,source_id,round_number,scope_ref,final_comment_id,final_comment_version,
         requested_artifact_set_id,requested_artifact_version,requested_at)
        VALUES($1,$2,$3,1,'整款',$4,$5,$6,$7,$8)`,
        [randomUUID(),reviewTaskId,source,commentId,version,
         artifact?.artifact_set_id??null,artifact?.version??null,at]);
      await event(reviewTaskId,"created");
      if (assignee) {
        await event(reviewTaskId,"ready");
        await ledger.markReady(reviewTaskId,at,"现场登记",null);
      }
      // 没有合法原经办人时保留 pending，不派固定裁板或任意技术人员。
      return {commentId,version,reviewTaskId};
    });
  }

  completeReview(actor: Actor, source: string, input: Review, key: string) {
    return this.command(actor, source, "review", key, input, async db => {
      const s = await this.source(db,source);
      const q = (await db.query<{
        review_id: string; state: string; final_comment_id: string;
        final_comment_version: number; result_version: number | null; revision_scope:boolean;
      }>(`SELECT q.review_id,t.state,q.final_comment_id,q.final_comment_version,r.version AS result_version,
         ${this.gates.revise?this.changesReviewScope:"false"} AS revision_scope
        FROM digital_development_size_review_requests q
        JOIN digital_production_tasks t USING(task_id)
        JOIN digital_production_task_access a USING(task_id)
        LEFT JOIN digital_development_size_review_results r USING(review_id)
        WHERE q.task_id=$1 AND q.source_id=$2 AND q.round_number=1 AND q.scope_ref='整款'
          AND a.source_id=q.source_id AND a.production_order_id IS NULL AND a.task_kind=$3
          AND a.required_role=$4 AND a.assignee_id=$5 AND t.route_instance_id=$6 AND t.route_version=1
         ${this.stoppedPureDevelopment?`AND (${stoppedPureSizeReviewScope} OR ${stoppedPureChangesReviewScope})`:this.stoppedContinuation?`AND (${stoppedSizeReviewScope} OR ${nativeChangesReviewScope})`:""}
        FOR UPDATE OF t,a`, [input.taskId,source,kind,role,actor.actorId,s.route_id])).rows[0];
      if (!q || !actor.actorRoles.includes(role) || !actor.authorizationCapabilities?.includes("todo:view") ||
          !await firstDevelopmentActiveRole(db,actor.actorId,role,true)) return missing();
      return {s,q};
    }, async (db, ledger, {s,q}) => {
      if (q.state !== "ready" || q.result_version !== null || input.expectedReviewVersion !== 1)
        conflict("复核已处理或不再可办，请打开当前任务");
      const latest = (await db.query<{comment_id: string; version: number;decision:Comment["decision"]}>(`SELECT comment_id,version,decision
        FROM digital_development_final_comments
        WHERE source_id=$1 AND round_number=1 AND scope_ref='整款' AND is_final
        ORDER BY version DESC LIMIT 1`, [source])).rows[0];
      if (latest?.comment_id !== input.finalCommentId || latest?.version !== input.finalCommentVersion ||
          q.final_comment_id !== input.finalCommentId || q.final_comment_version !== input.finalCommentVersion)
        conflict("已有新的最终批复，请办理对应复核");
      if(input.decision==="reuse"&&latest?.decision==="changes_required"&&q.revision_scope)conflict("客户要求修改，不能按沿用完成原任务");

      const v = await C2NativeTechnicalReview.published(db,source) ?? conflict("本轮尚无已发布纸样");
      if (v.artifact_set_id !== input.artifactSetId || v.version !== input.artifactVersion ||
          v.document_version !== s.doc_version || v.document_fingerprint !== technicalDocumentFingerprint(s.doc))
        conflict("纸样或制作依据已变化");
      const body = TechnicalArtifactBodySchema.parse(v.body);
      if (input.decision === "revise") {
        if (!q.revision_scope||latest?.decision!=="changes_required")conflict("只能在原待改版任务确认本次修订成果");
        if (v.task_id !== input.taskId || body.basedOnFinalComment?.id !== input.finalCommentId ||
            body.basedOnFinalComment?.version !== input.finalCommentVersion)
          conflict("改版必须由本复核任务发布，并且引用本次最终批复");
      } else if (v.task_id === input.taskId) {
        conflict("本任务已发布改版，请按改版采用，不能登记为沿用");
      }

      if(!await C2NativeTechnicalReview.availablePlots(db,source,body,true))conflict("本轮 PLT 原件不可用");

      const at = this.now().toISOString();
      await db.query(`INSERT INTO digital_development_size_review_results
        (review_id,decision,artifact_set_id,artifact_version,note,reviewed_by,reviewed_at)
        VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [q.review_id,input.decision,v.artifact_set_id,v.version,input.note,actor.actorId,at]);
      if (!await ledger.setCondition(input.taskId,"business_recorded",true,at) ||
          !await ledger.conditionsReady(input.taskId,true)) conflict("原任务完成条件未满足");
      for (const [kind,payload] of [
        ["condition",{condition:"business_recorded",satisfied:true,note:input.note}],
        ["completed",{note:input.note}],
      ] as const) {
        await ledger.appendEvent({actorId:actor.actorId,taskId:input.taskId,
          resource:{kind:"source",id:source},kind,occurredAt:at,quality:"现场登记",payload,corrects:null});
      }
      await ledger.markCompleted(input.taskId,at,"现场登记");
      return {reviewId:q.review_id,version:2,adoptedArtifactVersion:v.version};
    });
  }
}
