import { createHash } from "node:crypto";
import { CreatePatternOrderSchema, type CreatePatternOrder } from "@dx-rework/contracts/pattern-orders";
import type { PoolClient } from "pg";
import { z } from "zod";
import { ApplicationError } from "../platform/errors.js";
import type { IdempotencyService, OperationEventRepository, TrustedActorContext } from "../tools/repositories.js";
import { authorizePatternOrder, isPatternRoot } from "./order-authority.js";
import { writeInitialPatternOrder } from "./order-create-repository.js";

export const FIRST_DEVELOPMENT_BOARD_SCOPE = "development_through_paper_v1" as const;
const BoardInput = CreatePatternOrderSchema.extend({ sizeColor: z.string().max(2400).nullable() });
const SUBMIT_ACTION = "pattern_room.order.submitted";

type NativePublishedBoardBasis = Readonly<{
  sourceId: string; roundNumber: number; documentVersion: number; status: string; canEdit: boolean; input: unknown;
}>;

type OriginalPublication = Readonly<{
  readBoardBasis(db: PoolClient, actor: TrustedActorContext, sourceId: string): Promise<NativePublishedBoardBasis>;
  approvedOrderTimeSource(db: PoolClient, actor: TrustedActorContext, sourceId: string): Promise<boolean>;
  businessNow(): string;
}>;

type BoardDependencies = Readonly<{
  idempotency: IdempotencyService;
  events: OperationEventRepository;
  ordersEnabled: boolean;
  publication: OriginalPublication;
}>;

const forbidden = (): never => { throw new ApplicationError("FORBIDDEN", "仅当前已授权的开发首次发布可衔接打板", 403); };
const conflict = (message: string): never => { throw new ApplicationError("CONFLICT", message, 409); };

/** The image stays on the same native development source. Link only an original
 * from the immutable first publication, never an inherited or other order's file. */
export async function bindDevelopmentPatternMaterials(db: PoolClient, actor: TrustedActorContext, sourceId: string, orderId: string, roundId: string, ids: readonly string[], reason="创建制作资料") {
  for (const id of [...ids].sort()) {
    const file = (await db.query<{ status: string; entity_type: string | null; entity_id: string | null; mime_type: string; own_source: boolean }>(
      `SELECT file.status,file.entity_type,file.entity_id,file.mime_type,
          EXISTS(SELECT 1 FROM digital_development_attachment_bindings own WHERE own.source_id=$2 AND own.attachment_id=file.attachment_id) own_source
        FROM attachments file WHERE file.attachment_id=$1 FOR UPDATE OF file`, [id, sourceId],
    )).rows[0];
    if (!file || file.status !== "ready" || !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.mime_type)) {
      throw new ApplicationError("VALIDATION_ERROR", "制作资料必须是已上传完成的PDF或图片", 400);
    }
    if (!file.own_source || file.entity_type !== "digital_development" || file.entity_id !== sourceId) forbidden();
    const foreign = await db.query(`SELECT 1 FROM pattern_room_attachment_bindings binding
      LEFT JOIN pattern_room_rounds native USING(round_id) WHERE binding.attachment_id=$1
      AND (native.order_id IS DISTINCT FROM binding.order_id OR binding.order_id<>$2) LIMIT 1`, [id, orderId]);
    if (foreign.rowCount) conflict("其他订单的制作资料不能直接挪用，请上传本单资料");
    await db.query(`INSERT INTO pattern_room_attachment_bindings(order_id,round_id,attachment_id,bound_by,reason)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT(round_id,attachment_id) DO UPDATE SET active=true`, [orderId, roundId, id, actor.actorId,reason]);
  }
}

/** Internal-only adapter called inside the original publication transaction.
 * No BEGIN/COMMIT, no public order endpoint, and no independent publish command.
 * The caller still owns intake, the first-publish receipt, time adoption and quotation. */
export async function linkFirstDevelopmentBoardInPublication(
  db: PoolClient, actor: TrustedActorContext, sourceId: string, key: string, deps: BoardDependencies,
): Promise<{ orderId: string }> {
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(key)) throw new ApplicationError("VALIDATION_ERROR", "缺少有效操作标识，请重试", 400);
  const scope = (await db.query<{ designer_id: string; version: number; first_attachments: string[] }>(
    `SELECT s.created_by designer_id,doc.version,
        ARRAY(SELECT f->>'attachmentId' FROM jsonb_array_elements(doc.document->'files') f ORDER BY f->>'attachmentId') first_attachments
      FROM digital_production_sources s JOIN digital_development_documents doc USING(source_id)
      JOIN digital_development_first_publications first USING(source_id) JOIN audit_events event ON event.id=first.event_id
      WHERE s.source_id=$1 AND doc.status='published' AND s.design_style_no IS NOT NULL
        AND event.action='digital_development_first_published' AND event.entity_id=s.source_id::text
        AND event.after_state->>'workflowScope'=$2 FOR UPDATE OF s,doc`, [sourceId, FIRST_DEVELOPMENT_BOARD_SCOPE],
  )).rows[0] ?? forbidden();
  const admitted = await deps.publication.approvedOrderTimeSource(db, actor, sourceId);
  const effective = admitted ? actor : await authorizePatternOrder(db, actor, "pattern_room:orders:create", deps.ordersEnabled);
  if (!admitted && scope.designer_id !== actor.actorId && !isPatternRoot(effective)) forbidden();
  const sheet = await deps.publication.readBoardBasis(db, effective, sourceId);
  if (sheet.sourceId !== sourceId || sheet.roundNumber !== 1 || sheet.status !== "published" || !sheet.canEdit || sheet.documentVersion !== scope.version) forbidden();
  const checked = BoardInput.safeParse(sheet.input);
  if (!checked.success) throw new ApplicationError("VALIDATION_ERROR", checked.error.issues[0]?.message ?? "请检查必填资料", 400);
  // The server read is based on the actual published document, not supplied by
  // a client. Check its exact attachments against the stored first-round basis.
  const parsed = { ...checked.data, taskName: null } satisfies CreatePatternOrder & { taskName: null };
  if (JSON.stringify([...parsed.attachmentIds].sort()) !== JSON.stringify(scope.first_attachments)) forbidden();
  const { response } = await deps.idempotency.execute(db, {
    scope: SUBMIT_ACTION, actorKey: actor.actorId, key,
    requestHash: createHash("sha256").update(JSON.stringify({ parsed, developmentSourceId: sourceId })).digest("hex"),
    expiresAt: new Date("9999-12-31T00:00:00Z"),
  }, async () => {
    const prior = (await db.query<{ order_id: string }>("SELECT order_id FROM digital_development_pattern_links WHERE source_id=$1", [sourceId])).rows[0];
    if (prior) return { statusCode: 200, response: { orderId: prior.order_id } };
    const { orderId, roundId } = await writeInitialPatternOrder(db, effective, "pattern", parsed,
      { designerId: scope.designer_id, now: deps.publication.businessNow() });
    await db.query("INSERT INTO digital_development_pattern_links(source_id,order_id,linked_by) VALUES($1,$2,$3)", [sourceId, orderId, effective.actorId]);
    await bindDevelopmentPatternMaterials(db, effective, sourceId, orderId, roundId, parsed.attachmentIds);
    await deps.events.append(db, effective, {
      action: SUBMIT_ACTION, entityType: "pattern_room_order", entityId: orderId,
      after: { orderId, roundId, value: { ...parsed, developmentSourceId: sourceId, developmentRound: 1 } },
    });
    // Original digital clerk owns this pilot's first actionable step. The
    // public legacy create still projects its own supervisor todo; projecting
    // that here would create a second route and a DingTalk outbox item.
    return { statusCode: 200, response: { orderId } };
  });
  return response;
}
