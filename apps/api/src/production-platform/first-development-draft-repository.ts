import type { PoolClient } from "pg";
import { ApplicationError } from "../platform/errors.js";
import type { TrustedActorContext } from "../tools/repositories.js";
import { TaskLifecycleRepository } from "./task-lifecycle-repository.js";

type DocumentWithOriginalFiles = Readonly<{
  files: readonly { attachmentId: string; kind: string }[];
}>;
type DraftRow<T> = Readonly<{ version: number; status: "draft" | "published"; document: T }>;

const conflict = (message: string): never => { throw new ApplicationError("DEVELOPMENT_CONFLICT", message, 409); };
const notFound = (): never => { throw new ApplicationError("NOT_FOUND", "资料不存在或不在授权范围", 404); };
const forbidden = (): never => { throw new ApplicationError("FORBIDDEN", "不能绑定其他来源或账号上传的资料", 403); };
const MIME = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

/**
 * Original first-round draft storage on the owned command connection.
 * Callers must already authenticate the designer and run the native document,
 * supplier, auxiliary and time-approval validation. This is not an HTTP draft
 * editor or permission grant. Inherited files and later rounds are outside it.
 */
export class FirstDevelopmentDraftRepository {
  constructor(private readonly db: PoolClient) {}

  async saveValidated<T extends DocumentWithOriginalFiles>(
    actor: TrustedActorContext, sourceId: string, expectedVersion: number, document: T,
  ): Promise<DraftRow<T>> {
    await new TaskLifecycleRepository(this.db).holdLifecycleLock();
    const source = (await this.db.query<{ is_draft: boolean }>(
      `SELECT l.is_draft FROM digital_production_sources s
       JOIN digital_development_source_lifecycle l USING(source_id)
       WHERE s.source_id=$1 AND s.created_by=$2 AND s.workbench_numbering_deferred
        AND NOT EXISTS(SELECT 1 FROM digital_development_draft_discards d WHERE d.source_id=s.source_id)
       FOR UPDATE OF s`, [sourceId, actor.actorId],
    )).rows[0] ?? notFound();
    if (!source.is_draft) conflict("已发布开发单不可覆盖，请通过复版记录实际修改");
    const current = (await this.db.query<DraftRow<T>>(
      "SELECT version,status,document FROM digital_development_documents WHERE source_id=$1 FOR UPDATE", [sourceId],
    )).rows[0];
    if ((current?.version ?? 0) !== expectedVersion) conflict("开发单已更新，请重新打开后再保存");
    if (current?.status === "published") conflict("已发布开发单不可覆盖，请通过复版记录实际修改");

    for (const file of [...document.files].sort((a, b) => a.attachmentId.localeCompare(b.attachmentId))) {
      const original = (await this.db.query<{ mime_type: string; status: string; entity_type: string | null; entity_id: string | null; uploaded_by: string; bound_source: string | null }>(
        `SELECT f.mime_type,f.status,f.entity_type,f.entity_id,f.uploaded_by,b.source_id AS bound_source
         FROM attachments f LEFT JOIN digital_development_attachment_bindings b USING(attachment_id)
         WHERE f.attachment_id=$1 FOR UPDATE OF f`, [file.attachmentId],
      )).rows[0];
      if (!original || original.status !== "ready" || !MIME.includes(original.mime_type)) conflict("附件必须是已上传完成的图片或 PDF");
      if (["款图", "局部图"].includes(file.kind) && !original!.mime_type.startsWith("image/")) conflict("款图和局部图请使用图片");
      if (original!.bound_source && original!.bound_source !== sourceId) forbidden();
      if (original!.entity_type ? original!.entity_type !== "digital_development" || original!.entity_id !== sourceId
        : original!.uploaded_by !== actor.actorId) forbidden();
      await this.db.query("UPDATE attachments SET entity_type='digital_development',entity_id=$2,updated_at=CURRENT_TIMESTAMP WHERE attachment_id=$1",
        [file.attachmentId, sourceId]);
      await this.db.query(`INSERT INTO digital_development_attachment_bindings(attachment_id,source_id,bound_by)
        VALUES($1,$2,$3) ON CONFLICT(attachment_id) DO NOTHING`, [file.attachmentId, sourceId, actor.actorId]);
    }
    const saved = (await this.db.query<DraftRow<T>>(
      `INSERT INTO digital_development_documents(source_id,version,status,document,updated_by) VALUES($1,$4,'draft',$2,$3)
       ON CONFLICT(source_id) DO UPDATE SET version=EXCLUDED.version,document=EXCLUDED.document,updated_by=EXCLUDED.updated_by,updated_at=CURRENT_TIMESTAMP
       WHERE digital_development_documents.status='draft' AND digital_development_documents.version=$5
       RETURNING version,status,document`, [sourceId, JSON.stringify(document), actor.actorId, expectedVersion + 1, expectedVersion],
    )).rows[0] ?? conflict("开发单已更新，请重新打开后再保存");
    return saved;
  }
}
