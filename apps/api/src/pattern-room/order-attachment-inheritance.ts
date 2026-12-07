import type {PoolClient} from 'pg';

type DB=Pick<PoolClient,'query'>;

/** An order may use an original it owns, or a chain of recorded grants for this
 * exact file. The family root is a consistency check, never a grant on its own. */
export async function patternDevelopmentAttachmentOrders(db:DB,attachmentId:string,originalSourceId:string,orderIds:readonly string[]){
 if(!orderIds.length)return new Set<string>();
 const ready=(await db.query(`SELECT to_regclass('digital_development_pattern_links') IS NOT NULL AS links,
  to_regclass('digital_development_inherited_files') IS NOT NULL AS inherited`)).rows[0];
 if(!ready?.links)return new Set<string>();
 const candidates=`SELECT link.order_id,link.source_id FROM digital_development_pattern_links link
  JOIN pattern_room_orders orders ON orders.order_id=link.order_id AND orders.kind='pattern'
  WHERE link.order_id=ANY($2::uuid[])`;
 if(!ready.inherited){
  const {rows}=await db.query<{order_id:string}>(`SELECT order_id FROM (${candidates}) linked WHERE source_id::text=$1`,[originalSourceId,orderIds]);
  return new Set(rows.map(row=>row.order_id));
 }
 const {rows}=await db.query<{order_id:string}>(`WITH RECURSIVE proof(order_id,source_id,visited) AS (
   SELECT order_id,source_id,ARRAY[source_id] FROM (${candidates}) linked
   UNION ALL
   SELECT proof.order_id,revision.parent_source_id,proof.visited||revision.parent_source_id
   FROM proof
   JOIN digital_development_revision_sources revision ON revision.source_id=proof.source_id
   JOIN digital_development_inherited_files file ON file.source_id=revision.source_id
     AND file.attachment_id=$3 AND file.original_source_id::text=$1
   LEFT JOIN digital_development_revision_sources parent_revision ON parent_revision.source_id=revision.parent_source_id
   WHERE proof.source_id::text<>$1 AND NOT revision.parent_source_id=ANY(proof.visited)
    AND revision.root_source_id=COALESCE(parent_revision.root_source_id,revision.parent_source_id)
    AND EXISTS (
     SELECT 1 FROM digital_development_documents parent
     WHERE parent.source_id=revision.parent_source_id AND revision.parent_round=1 AND parent.status='published'
      AND parent.document->'files' @> jsonb_build_array(jsonb_build_object('attachmentId',$3::text))
     UNION ALL
     SELECT 1 FROM digital_development_rounds parent
     WHERE parent.source_id=revision.parent_source_id AND parent.round_number=revision.parent_round
      AND parent.document->'files' @> jsonb_build_array(jsonb_build_object('attachmentId',$3::text))
     UNION ALL
     SELECT 1 FROM digital_development_amendments parent
     WHERE parent.source_id=revision.parent_source_id AND parent.round_number=revision.parent_round
      AND parent.published_at<=file.recorded_at
      AND parent.document->'files' @> jsonb_build_array(jsonb_build_object('attachmentId',$3::text))
    )
  ) SELECT DISTINCT order_id FROM proof WHERE source_id::text=$1`,[originalSourceId,orderIds,attachmentId]);
 return new Set(rows.map(row=>row.order_id));
}
