// Per-task access for a previously admitted first-round order, independent
// of the new-intake switch. q/t are the persisted review request and its task.
export const nativeChangesReviewScope = `EXISTS(
 SELECT 1 FROM digital_production_orders o
 JOIN digital_development_documents current_doc ON current_doc.source_id=o.source_id
   AND current_doc.status='published' AND current_doc.version=o.source_version
 JOIN digital_preparation_rule_adoptions adopted ON adopted.resource_kind='order'
   AND adopted.resource_id=o.production_order_id AND adopted.creation_event_id=o.creation_event_id
   AND adopted.rule_version='production-readiness-20261101' AND adopted.revision=1
 JOIN digital_development_final_comments c ON c.comment_id=q.final_comment_id AND c.version=q.final_comment_version
   AND c.source_id=o.source_id AND c.round_number=o.source_round AND c.scope_ref=q.scope_ref
   AND c.customer_code=o.customer_code AND c.is_final AND c.decision='changes_required'
 WHERE o.source_id=q.source_id AND o.source_round=1 AND q.round_number=1 AND q.scope_ref='整款'
   AND t.node_key='development_size_review' AND t.route_version=1
   AND (t.state='completed' OR (
     NOT EXISTS(SELECT 1 FROM digital_instruction_documents doc
       WHERE doc.production_order_id=o.production_order_id AND doc.published_version IS NOT NULL)
     AND NOT EXISTS(SELECT 1 FROM digital_development_final_comments newer
       WHERE newer.source_id=c.source_id AND newer.round_number=c.round_number AND newer.scope_ref=c.scope_ref
         AND newer.is_final AND newer.version>c.version))))`;

// Completion of the revision never means customer approval. This predicate
// only makes the already assigned designer's feedback entry actionable again.
// s/d are the source and its current, published development document.
export const nativeRevisedForLatestFeedback = `EXISTS(
 SELECT 1 FROM digital_development_final_comments c
 JOIN digital_development_size_review_requests q ON q.final_comment_id=c.comment_id
   AND q.final_comment_version=c.version AND q.source_id=c.source_id
   AND q.round_number=c.round_number AND q.scope_ref=c.scope_ref
 JOIN digital_production_tasks t ON t.task_id=q.task_id
   AND t.node_key='development_size_review' AND t.route_version=1 AND t.state='completed'
 JOIN digital_development_size_review_results r ON r.review_id=q.review_id AND r.decision='revise'
 JOIN digital_development_artifact_heads h ON h.source_id=s.source_id AND h.round_number=1 AND h.scope_ref='整款'
   AND h.artifact_set_id=r.artifact_set_id AND h.published_version=r.artifact_version
 JOIN digital_development_artifact_versions v ON v.artifact_set_id=h.artifact_set_id AND v.version=h.published_version
   AND v.source_id=s.source_id AND v.task_id=q.task_id AND v.status='published' AND v.document_version=d.version
   AND v.body#>>'{basedOnFinalComment,id}'=c.comment_id::text
   AND v.body#>>'{basedOnFinalComment,version}'=c.version::text
 WHERE c.source_id=s.source_id AND c.round_number=1 AND c.scope_ref='整款'
   AND c.is_final AND c.decision='changes_required'
   AND NOT EXISTS(SELECT 1 FROM digital_development_final_comments newer
     WHERE newer.source_id=c.source_id AND newer.round_number=c.round_number AND newer.scope_ref=c.scope_ref
       AND newer.is_final AND newer.version>c.version)
   AND jsonb_array_length(v.body->'pltAttachmentIds')>0
   AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(v.body->'pltAttachmentIds') plot(id)
     WHERE NOT EXISTS(SELECT 1 FROM attachments a JOIN digital_development_attachment_bindings b USING(attachment_id)
       WHERE a.attachment_id::text=plot.id AND a.entity_type='digital_development' AND a.entity_id=s.source_id::text
         AND a.status='ready' AND a.mime_type='application/octet-stream' AND b.source_id=s.source_id)))`;
