import type {PoolClient} from 'pg';
import {ApplicationError} from '../platform/errors.js';

export async function syncDraftAttachments(
    client: PoolClient,
    actorId: string,
    reworkOrderId: string,
    attachmentIds: readonly string[],
  ): Promise<void> {
    const uniqueIds = [...new Set(attachmentIds)];
    if (uniqueIds.length !== attachmentIds.length) {
      throw new ApplicationError("VALIDATION_ERROR", "附件不能重复", 400);
    }
    if (uniqueIds.length > 0) {
      const candidates = await client.query(
        `SELECT attachment_id
         FROM attachments
         WHERE attachment_id=ANY($1::uuid[])
           AND uploaded_by=$2
           AND status='ready'
           AND (
             (entity_type IS NULL AND entity_id IS NULL)
             OR
             (entity_type='rework_order' AND entity_id=$3)
           )
         FOR UPDATE`,
        [uniqueIds, actorId, reworkOrderId],
      );
      if (candidates.rowCount !== uniqueIds.length) {
        throw new ApplicationError(
          "ATTACHMENT_NOT_READY",
          "附件未完成上传、并非本人上传或已绑定其他业务",
          409,
        );
      }
    }
    await client.query(
      `UPDATE attachments
       SET entity_type=NULL,entity_id=NULL,updated_at=CURRENT_TIMESTAMP
       WHERE entity_type='rework_order' AND entity_id=$1
         AND NOT (attachment_id=ANY($2::uuid[]))`,
      [reworkOrderId, uniqueIds],
    );
    if (uniqueIds.length > 0) {
      await client.query(
        `UPDATE attachments
         SET entity_type='rework_order',entity_id=$2,updated_at=CURRENT_TIMESTAMP
         WHERE attachment_id=ANY($1::uuid[])
           AND entity_type IS NULL AND entity_id IS NULL`,
        [uniqueIds, reworkOrderId],
      );
    }
  }
