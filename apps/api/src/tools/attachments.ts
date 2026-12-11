import { isPmcOnly } from "@dx-rework/contracts";
import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

import type {
  AttachmentResponse,
  CreateUploadIntent,
  DownloadIntentResponse,
  UploadIntentResponse,
} from "@dx-rework/contracts";
import {TechnicalPlotUploadSchema} from "@dx-rework/contracts/first-development-paper";
import {validateOpaquePlotContent} from "./plot-file-content.js";
import { ApplicationError } from "../platform/errors.js";
import { InvalidStoredFileError, validateStoredFileContent } from "./file-content-validation.js";
import { createPrivateObjectKey, ObjectStorageObjectNotFoundError, type ObjectStorage } from "./storage.js";
import type { TrustedActorContext } from "./repositories.js";
import { OperationEventRepository } from "./repositories.js";
import { isJiashunClerk, JiashunContractClerkScope } from "../sourcing/jiashun-contract-clerk-scope.js";

type JiashunFileScope = Readonly<{sourcingCaseId:string;documentId:string}>;

type PaperAttachmentScope=Readonly<{
  kind?:"paper"|"development-photo"|"material-report"|"development-position";
  authorize(client:PoolClient,attachmentId?:string):Promise<void>;
  record(client:PoolClient,attachmentId:string):Promise<void>;
}>;

const isTechnicalPlotScope=(scope?:Pick<PaperAttachmentScope,"kind">)=>!!scope&&(scope.kind===undefined||scope.kind==="paper");

const MIME_EXTENSIONS: Record<string, readonly string[]> = {
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/webp": ["webp"],
  "application/pdf": ["pdf"],
};

const MAX_ACTIVE_UNBOUND_ATTACHMENTS_PER_ACTOR = 50;
const MAX_CONCURRENT_FINALIZATIONS_PER_ACTOR = 4;

type AttachmentRow = {
  attachment_id: string;
  object_key: string;
  original_filename: string;
  mime_type: string;
  size_bytes: string;
  sha256: string;
  uploaded_by: string;
  entity_type: string | null;
  entity_id: string | null;
  status: "pending" | "ready" | "rejected";
  created_at: Date | string;
};

export type AttachmentCleanupResult = Readonly<{
  candidates: number;
  deleted: number;
  failed: number;
}>;

export class AttachmentService {
  private readonly activeFinalizationsByActor = new Map<string, number>();

  constructor(
    private readonly pool: Pool,
    private readonly storage: ObjectStorage,
    private readonly options: { prefix: string; ttlSeconds: number; maxUploadBytes: number },
    private readonly events = new OperationEventRepository(),
  ) {}

  uploadLimits(): { maxUploadBytes: number } { return { maxUploadBytes: this.options.maxUploadBytes }; }

  // Internal contract rendering only: callers supply the already-frozen case and image IDs.
  // Read private storage directly; never accept a URL or issue a public download grant.
  async readSourcingContractImage(sourcingCaseId: string, attachmentId: string): Promise<{ bytes: Buffer; sha256: string }> {
    const row = (await this.pool.query<AttachmentRow>(`SELECT * FROM attachments
      WHERE attachment_id=$1 AND entity_type='sourcing_case' AND entity_id=$2 AND status='ready'
        AND mime_type IN ('image/jpeg','image/png','image/webp')`,[attachmentId,sourcingCaseId])).rows[0];
    if (!row) throw new ApplicationError("ATTACHMENT_NOT_READY","合同款图不存在或不属于本订单",409);
    return this.readVerifiedSourcingImage(row);
  }

  async readContractContentImage(sourcingCaseId: string, attachmentId: string): Promise<{bytes:Buffer;sha256:string}> {
    const row = (await this.pool.query<AttachmentRow>(`SELECT a.* FROM attachments a
      WHERE a.attachment_id=$1 AND a.status='ready' AND a.mime_type IN ('image/jpeg','image/png','image/webp')
        AND (a.entity_type='sourcing_case' AND a.entity_id=$2 OR a.entity_type='sourcing_contract_document' AND EXISTS(
          SELECT 1 FROM sourcing_contract_documents d WHERE d.sourcing_contract_document_id::text=a.entity_id AND d.sourcing_case_id=$2::uuid))`,[attachmentId,sourcingCaseId])).rows[0];
    if (!row) throw new ApplicationError("ATTACHMENT_NOT_READY","合同款图不存在或不属于本订单",409);
    return this.readVerifiedSourcingImage(row);
  }

  async readUnboundSourcingImage(client: Pick<PoolClient, "query">, actorId: string, attachmentId: string): Promise<{ bytes: Buffer; sha256: string; filename: string }> {
    const row = (await client.query<AttachmentRow>(`SELECT * FROM attachments
      WHERE attachment_id=$1 AND uploaded_by=$2 AND status='ready'
        AND entity_type IS NULL AND entity_id IS NULL
        AND mime_type IN ('image/jpeg','image/png','image/webp')`,[attachmentId,actorId])).rows[0];
    if (!row) throw new ApplicationError("ATTACHMENT_NOT_READY","款图必须已上传完成、属于当前账号且尚未绑定",400);
    return {...await this.readVerifiedSourcingImage(row),filename:row.original_filename};
  }

  private async readVerifiedSourcingImage(row: AttachmentRow): Promise<{ bytes: Buffer; sha256: string }> {
    const bytes = Buffer.from(await this.storageCall(() => this.storage.readBytes(row.object_key,this.options.maxUploadBytes)));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (bytes.byteLength !== Number(row.size_bytes) || sha256 !== row.sha256) {
      throw new ApplicationError("ATTACHMENT_METADATA_MISMATCH","合同款图校验失败",422);
    }
    return {bytes,sha256};
  }

  async createUploadIntent(actor: TrustedActorContext, input: CreateUploadIntent, clerkScope?: JiashunFileScope): Promise<UploadIntentResponse> {
    if (isPmcOnly(actor.actorRoles)) throw new ApplicationError("FORBIDDEN", "PMC不能上传或确认附件", 403);
    if (isJiashunClerk(actor.actorRoles)) {
      if (!clerkScope) throw new ApplicationError("FORBIDDEN", "嘉顺文员仅能暂存当前合同回传文件", 403);
      if (!["application/pdf","image/jpeg","image/png"].includes(input.mimeType) || input.sizeBytes > 20 * 1024 * 1024) {
        throw new ApplicationError("VALIDATION_ERROR", "嘉顺合同文件限 PDF/JPG/PNG，单份不超过20 MB", 400);
      }
    }
    this.validate(input);
    return this.createIntent(actor,input,clerkScope);
  }

  /** A separate, task-authorized original file entry, not the generic upload API. */
  async createFirstPaperUploadIntent(actor:TrustedActorContext,raw:unknown,scope:PaperAttachmentScope):Promise<UploadIntentResponse>{
    if(isPmcOnly(actor.actorRoles)||isJiashunClerk(actor.actorRoles))throw new ApplicationError("FORBIDDEN","当前账号不能上传纸样原件",403);
    const parsed=TechnicalPlotUploadSchema.safeParse(raw);
    if(!parsed.success)throw new ApplicationError("VALIDATION_ERROR","请上传有效的 .plt 原件",400);
    this.validate(parsed.data,true);
    return this.createIntent(actor,parsed.data,undefined,scope);
  }
  async createDevelopmentPhotoUploadIntent(actor:TrustedActorContext,input:CreateUploadIntent,scope:PaperAttachmentScope):Promise<UploadIntentResponse>{
    if(isPmcOnly(actor.actorRoles)||isJiashunClerk(actor.actorRoles)||
       !["image/jpeg","image/png","image/webp"].includes(input.mimeType))
      throw new ApplicationError("FORBIDDEN","当前入口只上传本任务的原成果照片",403);
    this.validate(input);
    return this.createIntent(actor,input,undefined,{...scope,kind:"development-photo"});
  }
  async createDevelopmentPositionUploadIntent(actor:TrustedActorContext,input:CreateUploadIntent,scope:PaperAttachmentScope):Promise<UploadIntentResponse>{
    if(isPmcOnly(actor.actorRoles)||isJiashunClerk(actor.actorRoles))
      throw new ApplicationError("FORBIDDEN","当前账号不能上传本轮定位原件",403);
    this.validate(input);
    return this.createIntent(actor,input,undefined,{...scope,kind:"development-position"});
  }
  async createMaterialReportUploadIntent(actor:TrustedActorContext,input:CreateUploadIntent,scope:PaperAttachmentScope):Promise<UploadIntentResponse>{
    if(isPmcOnly(actor.actorRoles)||isJiashunClerk(actor.actorRoles))
      throw new ApplicationError("FORBIDDEN","当前账号不能上传本轮物料技术报告",403);
    this.validate(input);
    return this.createIntent(actor,input,undefined,{...scope,kind:"material-report"});
  }
  private async createIntent(actor:TrustedActorContext,input:Omit<CreateUploadIntent,"mimeType">&{mimeType:string},
    clerkScope?:JiashunFileScope,paper?:PaperAttachmentScope):Promise<UploadIntentResponse>{
    const attachmentId = randomUUID();
    const objectKey = createPrivateObjectKey(this.options.prefix, input.filename,undefined,isTechnicalPlotScope(paper)?{technicalPlot:true}:{});
    const uploadGrant = await this.storageCall(() => this.storage.createExactSizeNonOverwritableUploadGrant(objectKey, {
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      sha256: input.sha256,
      ttlSeconds: this.options.ttlSeconds,
    }));

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      if (clerkScope) await new JiashunContractClerkScope(this.pool)
        .assertCurrentDocument(actor,clerkScope.sourcingCaseId,clerkScope.documentId,client);
      if(paper)await paper.authorize(client);
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [`attachment-upload:${actor.actorId}`],
      );
      const active = await client.query<{ active_count: number }>(
        `SELECT count(*)::int active_count
         FROM attachments
         WHERE uploaded_by=$1
           AND entity_type IS NULL
           AND entity_id IS NULL
           AND status IN ('pending','ready')`,
        [actor.actorId],
      );
      if ((active.rows[0]?.active_count ?? 0) >= MAX_ACTIVE_UNBOUND_ATTACHMENTS_PER_ACTOR) {
        throw new ApplicationError(
          "RATE_LIMITED",
          "待处理附件过多，请先完成当前上传后再试",
          429,
        );
      }
      await client.query(
        `INSERT INTO attachments(attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,uploaded_by) VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [attachmentId, objectKey, input.filename, input.mimeType, input.sizeBytes, input.sha256, actor.actorId],
      );
      if(paper)await paper.record(client,attachmentId);
      if (clerkScope) await client.query(`INSERT INTO sourcing_jiashun_contract_uploads(
        attachment_id,actor_id,sourcing_case_id,sourcing_contract_document_id) VALUES($1,$2,$3,$4)`,
      [attachmentId,actor.actorId,clerkScope.sourcingCaseId,clerkScope.documentId]);
      await this.events.append(client, actor, {
        action: "attachment.upload_requested",
        entityType: "attachment",
        entityId: attachmentId,
        after: { objectKey, mimeType: input.mimeType, sizeBytes: input.sizeBytes },
      });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    return {
      attachmentId,
      objectKey,
      uploadMethod: uploadGrant.method,
      uploadUrl: uploadGrant.uploadUrl,
      uploadFields: uploadGrant.fields,
      expiresAt: uploadGrant.expiresAt,
    };
  }

  async clerkUploadContext(actorId:string,attachmentId:string):Promise<JiashunFileScope|null>{
    const rows=await this.pool.query<{sourcing_case_id:string;sourcing_contract_document_id:string}>(`SELECT sourcing_case_id,sourcing_contract_document_id
      FROM sourcing_jiashun_contract_uploads WHERE attachment_id=$1 AND actor_id=$2`,[attachmentId,actorId]);
    return rows.rows[0]?{sourcingCaseId:rows.rows[0].sourcing_case_id,documentId:rows.rows[0].sourcing_contract_document_id}:null;
  }

  async finalize(actor: TrustedActorContext, attachmentId: string, paper?:Pick<PaperAttachmentScope,"authorize"|"kind">): Promise<AttachmentResponse> {
    if (isPmcOnly(actor.actorRoles)) throw new ApplicationError("FORBIDDEN", "PMC不能上传或确认附件", 403);
    const clerk = isJiashunClerk(actor.actorRoles);
    const scope = clerk ? await this.clerkUploadContext(actor.actorId, attachmentId) : null;
    if (clerk && !scope) throw new ApplicationError("FORBIDDEN", "附件不属于当前嘉顺合同上传", 403);
    const row = await this.owned(attachmentId, actor.actorId);
    const isPlot=isTechnicalPlotScope(paper);
    if((row.mime_type==="application/octet-stream")!==isPlot)
      throw new ApplicationError("FORBIDDEN","纸样原件只能从原任务确认",403);
    if(!paper&&["image/jpeg","image/png","image/webp","application/pdf"].includes(row.mime_type)&&
      (await this.pool.query("SELECT to_regclass('digital_development_upload_purposes') AS relation")).rows[0]?.relation&&
      (await this.pool.query("SELECT 1 FROM digital_development_upload_purposes WHERE attachment_id=$1 AND purpose IN ('车板成果','尾查照片','面料报告','定位图')",[attachmentId])).rowCount)
      throw new ApplicationError("FORBIDDEN","本任务成果只能从原办理入口确认",403);
    if(paper){
      const client=await this.pool.connect();
      try{await paper.authorize(client,attachmentId);}finally{client.release();}
    }
    if (scope) await new JiashunContractClerkScope(this.pool)
      .assertCurrentDocument(actor,scope.sourcingCaseId,scope.documentId);
    if (row.status === "ready") return this.dto(row);
    if (row.status !== "pending") {
      throw new ApplicationError("INVALID_STATE_TRANSITION", "Attachment is not pending", 409);
    }

    const active = this.activeFinalizationsByActor.get(actor.actorId) ?? 0;
    if (active >= MAX_CONCURRENT_FINALIZATIONS_PER_ACTOR) {
      throw new ApplicationError(
        "RATE_LIMITED",
        "附件校验请求过多，请稍后重试",
        429,
      );
    }
    this.activeFinalizationsByActor.set(actor.actorId, active + 1);
    try {
      return await this.finalizePending(actor, row, attachmentId, scope, paper);
    } finally {
      const remaining = (this.activeFinalizationsByActor.get(actor.actorId) ?? 1) - 1;
      if (remaining <= 0) this.activeFinalizationsByActor.delete(actor.actorId);
      else this.activeFinalizationsByActor.set(actor.actorId, remaining);
    }
  }

  private async finalizePending(
    actor: TrustedActorContext,
    row: AttachmentRow,
    attachmentId: string,
    scope: JiashunFileScope | null,
    paper?:Pick<PaperAttachmentScope,"authorize"|"kind">,
  ): Promise<AttachmentResponse> {
    const metadata = await this.verificationCall(actor, row, () => this.storage.head(row.object_key));

    if (
      metadata.sizeBytes !== Number(row.size_bytes)
      || metadata.mimeType.toLowerCase() !== row.mime_type
      || metadata.sha256 !== row.sha256
    ) {
      await this.rejectVerification(actor, row, "metadata_mismatch", "Uploaded object metadata does not match the upload intent");
    }

    const content = await this.verificationCall(
      actor,
      row,
      () => this.storage.readBytes(row.object_key, this.options.maxUploadBytes),
    );
    if (content.byteLength !== Number(row.size_bytes)) {
      await this.rejectVerification(actor, row, "content_size_mismatch", "Uploaded object size does not match the upload intent");
    }
    const actualSha256 = createHash("sha256").update(content).digest("hex");
    if (actualSha256 !== row.sha256) {
      await this.rejectVerification(actor, row, "content_sha256_mismatch", "Uploaded object digest does not match the upload intent");
    }
    try {
      if(isTechnicalPlotScope(paper))validateOpaquePlotContent(content);else await validateStoredFileContent(content, row.mime_type);
    } catch (error) {
      if (error instanceof InvalidStoredFileError) {
        await this.rejectVerification(actor, row, "content_invalid", "Uploaded object is not a valid file of the declared type");
      }
      throw error;
    }

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      if(paper)await paper.authorize(client,attachmentId);
      if (scope) await new JiashunContractClerkScope(this.pool)
        .assertCurrentDocument(actor,scope.sourcingCaseId,scope.documentId,client);
      const updated = await client.query<AttachmentRow>(
        `UPDATE attachments SET status='ready',ready_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE attachment_id=$1 AND status='pending' RETURNING *`,
        [attachmentId],
      );
      if (updated.rowCount !== 1) throw new ApplicationError("CONFLICT", "Attachment changed concurrently", 409);
      await this.events.append(client, actor, {
        action: "attachment.ready",
        entityType: "attachment",
        entityId: attachmentId,
        before: { status: "pending" },
        after: { status: "ready" },
      });
      await client.query("COMMIT");
      return this.dto(updated.rows[0]!);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async storeGenerated(
    actor: TrustedActorContext,
    input: Readonly<{
      filename: string;
      mimeType: "application/pdf";
      content: Uint8Array;
      entityType: string;
      entityId: string;
    }>,
  ): Promise<AttachmentResponse> {
    const sha256 = createHash("sha256").update(input.content).digest("hex");
    const existing = await this.pool.query<AttachmentRow>(
      `SELECT * FROM attachments
       WHERE entity_type=$1 AND entity_id=$2 AND mime_type=$3
         AND sha256=$4 AND status='ready'
       ORDER BY created_at DESC LIMIT 1`,
      [input.entityType,input.entityId,input.mimeType,sha256],
    );
    if (existing.rows[0]) return this.dto(existing.rows[0]);
    if (input.content.byteLength < 1 || input.content.byteLength > this.options.maxUploadBytes) {
      throw new ApplicationError("VALIDATION_ERROR", "Generated file exceeds the configured size limit", 413);
    }
    this.validate({ filename: input.filename, mimeType: input.mimeType,
      sizeBytes: input.content.byteLength, sha256 });
    const attachmentId = randomUUID();
    const objectKey = createPrivateObjectKey(this.options.prefix, input.filename);
    await this.storageCall(() => this.storage.writeImmutable(objectKey, input.content, {
      mimeType: input.mimeType,sha256,
    }));
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const inserted = await client.query<AttachmentRow>(
        `INSERT INTO attachments(
           attachment_id,object_key,original_filename,mime_type,size_bytes,sha256,
           uploaded_by,entity_type,entity_id,status,ready_at
         ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'ready',CURRENT_TIMESTAMP)
         ON CONFLICT DO NOTHING
         RETURNING *`,
        [attachmentId,objectKey,input.filename,input.mimeType,input.content.byteLength,
          sha256,actor.actorId,input.entityType,input.entityId],
      );
      const stored = inserted.rows[0];
      if (!stored) {
        await client.query("ROLLBACK");
        await this.storage.deleteObject(objectKey).catch(() => undefined);
        const concurrent = await this.pool.query<AttachmentRow>(
          `SELECT * FROM attachments
           WHERE entity_type=$1 AND entity_id=$2 AND mime_type=$3
             AND sha256=$4 AND status='ready'
           ORDER BY created_at DESC LIMIT 1`,
          [input.entityType,input.entityId,input.mimeType,sha256],
        );
        if (concurrent.rows[0]) return this.dto(concurrent.rows[0]);
        throw new ApplicationError("CONFLICT", "Generated attachment changed concurrently", 409);
      }
      await this.events.append(client, actor, {
        action: "attachment.generated",
        entityType: "attachment",
        entityId: attachmentId,
        after: { boundEntityType: input.entityType, boundEntityId: input.entityId,
          mimeType: input.mimeType, sizeBytes: input.content.byteLength, sha256 },
      });
      await client.query("COMMIT");
      return this.dto(stored);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      await this.storage.deleteObject(objectKey).catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async createDownloadIntent(
    actor: TrustedActorContext,
    attachmentId: string,
    authorizeBound?: (row: Readonly<{ attachmentId: string; entityType: string; entityId: string; uploadedBy: string; mimeType: string }>) => Promise<boolean>,
    disposition: "attachment" | "inline" = "attachment",
    variant?: "thumbnail",
    options?: { requireBound?: boolean; firstDevelopmentPaper?: boolean },
  ): Promise<DownloadIntentResponse> {
    const row = await this.ownedOrBound(attachmentId, actor.actorId, authorizeBound,
      options?.requireBound === true || options?.firstDevelopmentPaper === true || isJiashunClerk(actor.actorRoles));
    if (row.mime_type === "application/octet-stream" && !options?.firstDevelopmentPaper) {
      throw new ApplicationError("FORBIDDEN", "纸样原件只能从本人原任务下载", 403);
    }
    if (row.status !== "ready") throw new ApplicationError("ATTACHMENT_NOT_READY", "Attachment is not ready", 409);
    if (variant === "thumbnail" && !row.mime_type.startsWith("image/")) throw new ApplicationError("VALIDATION_ERROR", "该文件不是图片", 400);
    const grant = await this.storageCall(() => this.storage.createDownloadGrant(row.object_key, {
      ttlSeconds: this.options.ttlSeconds,
      filename: row.original_filename,
      disposition,
      ...(variant ? { variant } : {}),
    }));
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await this.events.append(client, actor, {
        action: "attachment.download_grant_issued",
        entityType: "attachment",
        entityId: attachmentId,
        after: {
          boundEntityType: row.entity_type,
          boundEntityId: row.entity_id,
          expiresAt: grant.expiresAt,
        },
      });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return grant;
  }

  async cleanupExpiredUnbound(
    now = new Date(),
    requestedLimit = 50,
  ): Promise<AttachmentCleanupResult> {
    const limit = Math.max(1, Math.min(50, Math.trunc(requestedLimit)));
    const shortCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const readyCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const candidates = await this.pool.query<Pick<AttachmentRow, "attachment_id">>(
      `SELECT attachment_id
       FROM attachments
       WHERE entity_type IS NULL
         AND entity_id IS NULL
         AND (
           (status IN ('pending','rejected') AND created_at<$1)
           OR (status='ready' AND created_at<$2)
         )
       ORDER BY created_at,attachment_id
       LIMIT $3`,
      [shortCutoff, readyCutoff, limit],
    );

    let deleted = 0;
    let failed = 0;
    for (const candidate of candidates.rows) {
      try {
        if (await this.cleanupOne(candidate.attachment_id, shortCutoff, readyCutoff)) deleted += 1;
      } catch {
        failed += 1;
      }
    }
    return { candidates: candidates.rows.length, deleted, failed };
  }

  private async cleanupOne(
    attachmentId: string,
    shortCutoff: Date,
    readyCutoff: Date,
  ): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const locked = await client.query<Pick<AttachmentRow, "object_key">>(
        `SELECT object_key
         FROM attachments
         WHERE attachment_id=$1
           AND entity_type IS NULL
           AND entity_id IS NULL
           AND (
             (status IN ('pending','rejected') AND created_at<$2)
             OR (status='ready' AND created_at<$3)
           )
         FOR UPDATE`,
        [attachmentId, shortCutoff, readyCutoff],
      );
      const row = locked.rows[0];
      if (!row) {
        await client.query("COMMIT");
        return false;
      }
      await this.storage.deleteObject(row.object_key);
      const result = await client.query(
        `DELETE FROM attachments
         WHERE attachment_id=$1 AND entity_type IS NULL AND entity_id IS NULL`,
        [attachmentId],
      );
      await client.query("COMMIT");
      return result.rowCount === 1;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async verificationCall<T>(
    actor: TrustedActorContext,
    row: AttachmentRow,
    operation: () => Promise<T>,
  ): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      return this.handleVerificationFailure(actor, row, error);
    }
  }

  private async handleVerificationFailure(actor: TrustedActorContext, row: AttachmentRow, error: unknown): Promise<never> {
    if (error instanceof ApplicationError) {
      if (error.code === "ATTACHMENT_METADATA_MISMATCH") {
        await this.rejectVerification(actor, row, "content_size_mismatch", error.message);
      }
      throw error;
    }
    if (error instanceof ObjectStorageObjectNotFoundError) {
      await this.rejectVerification(actor, row, "object_not_found", "Uploaded object does not exist");
    }
    throw new ApplicationError("STORAGE_UNAVAILABLE", "Object storage is temporarily unavailable", 503);
  }

  private async rejectVerification(actor: TrustedActorContext, row: AttachmentRow, reason: string, message: string): Promise<never> {
    await this.rejectMetadata(actor, row, reason);
    throw new ApplicationError("ATTACHMENT_METADATA_MISMATCH", message, 422);
  }

  private async rejectMetadata(actor: TrustedActorContext, row: AttachmentRow, reason: string): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const updated = await client.query(
        `UPDATE attachments SET status='rejected',rejection_reason=$2,updated_at=CURRENT_TIMESTAMP WHERE attachment_id=$1 AND status='pending'`,
        [row.attachment_id, reason],
      );
      if (updated.rowCount !== 1) throw new ApplicationError("CONFLICT", "Attachment changed concurrently", 409);
      await this.events.append(client, actor, {
        action: "attachment.rejected",
        entityType: "attachment",
        entityId: row.attachment_id,
        before: { status: "pending" },
        after: { status: "rejected", reason },
        reason,
      });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async storageCall<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof ApplicationError) throw error;
      throw new ApplicationError("STORAGE_UNAVAILABLE", "Object storage is temporarily unavailable", 503);
    }
  }

  private validate(input: Omit<CreateUploadIntent,"mimeType">&{mimeType:string},plot=false): void {
    if (input.sizeBytes > this.options.maxUploadBytes) {
      throw new ApplicationError("VALIDATION_ERROR", "File exceeds the configured size limit", 413);
    }
    const extension = input.filename.toLowerCase().split(".").at(-1) ?? "";
    if (!(plot&&input.mimeType==="application/octet-stream"&&extension==="plt")&&!MIME_EXTENSIONS[input.mimeType]?.includes(extension)) {
      throw new ApplicationError("VALIDATION_ERROR", "Filename extension does not match MIME type", 400);
    }
    if (input.filename.includes("/") || input.filename.includes("\\") || input.filename.includes("..")) {
      throw new ApplicationError("VALIDATION_ERROR", "Unsafe filename", 400);
    }
  }

  private async owned(id: string, userId: string): Promise<AttachmentRow> {
    const result = await this.pool.query<AttachmentRow>(
      `SELECT * FROM attachments WHERE attachment_id=$1 AND uploaded_by=$2`,
      [id, userId],
    );
    if (!result.rows[0]) throw new ApplicationError("FORBIDDEN", "Attachment access denied", 403);
    return result.rows[0];
  }

  private async ownedOrBound(
    id: string,
    userId: string,
    authorizeBound?: (row: { attachmentId: string; entityType: string; entityId: string; uploadedBy: string; mimeType: string }) => Promise<boolean>,
    requireBound = false,
  ): Promise<AttachmentRow> {
    const result = await this.pool.query<AttachmentRow>(`SELECT * FROM attachments WHERE attachment_id=$1`, [id]);
    const row = result.rows[0];
    if (!row) throw new ApplicationError("NOT_FOUND", "Attachment not found", 404);
    if (row.entity_type && row.entity_id) {
      if (!authorizeBound || !(await authorizeBound({ attachmentId: row.attachment_id, entityType: row.entity_type, entityId: row.entity_id, uploadedBy: row.uploaded_by, mimeType: row.mime_type }))) {
        throw new ApplicationError("FORBIDDEN", "Attachment access denied", 403);
      }
    } else if (row.uploaded_by !== userId || requireBound) {
      throw new ApplicationError("FORBIDDEN", "Attachment access denied", 403);
    }
    return row;
  }

  private dto(row: AttachmentRow): AttachmentResponse {
    return {
      attachmentId: row.attachment_id,
      filename: row.original_filename,
      mimeType: row.mime_type,
      sizeBytes: Number(row.size_bytes),
      sha256: row.sha256,
      status: row.status,
      createdAt: row.created_at instanceof Date
        ? row.created_at.toISOString()
        : new Date(row.created_at).toISOString(),
    };
  }
}
