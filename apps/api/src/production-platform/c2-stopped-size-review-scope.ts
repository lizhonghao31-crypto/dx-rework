import {stoppedPublishedPureFirstRound} from "./c2-stopped-first-round-scope.js";

// Only the existing first-round review of an admitted, current formal order.
// The caller supplies aliases q (the original review request) and t (its task).
// Keep same-task completed readback/replay after V1, not a new review after V1.
export const stoppedSizeReviewScope = `EXISTS(
  SELECT 1
  FROM digital_production_orders o
  JOIN digital_development_documents current_doc ON current_doc.source_id=o.source_id
    AND current_doc.status='published' AND current_doc.version=o.source_version
  JOIN digital_preparation_rule_adoptions adopted ON adopted.resource_kind='order'
    AND adopted.resource_id=o.production_order_id AND adopted.creation_event_id=o.creation_event_id
    AND adopted.rule_version='production-readiness-20261101' AND adopted.revision=1
  JOIN digital_development_final_comments approved ON approved.comment_id=q.final_comment_id
    AND approved.version=q.final_comment_version AND approved.source_id=o.source_id
    AND approved.round_number=o.source_round AND approved.scope_ref=q.scope_ref
    AND approved.is_final AND approved.decision='approved' AND approved.customer_code=o.customer_code
  WHERE o.source_id=q.source_id AND o.source_round=q.round_number AND t.node_key='development_size_review'
    AND (t.state='completed' OR NOT EXISTS(
      SELECT 1 FROM digital_instruction_documents doc
      WHERE doc.production_order_id=o.production_order_id AND doc.published_version IS NOT NULL))
    AND NOT EXISTS(
      SELECT 1 FROM digital_development_final_comments newer
      WHERE newer.source_id=approved.source_id AND newer.round_number=approved.round_number
        AND newer.scope_ref=approved.scope_ref AND newer.is_final AND newer.version>approved.version)
)`;

// The request must bind the original pure first-round comment and exact artifact.
// Only a completed revision may retain readback after a newer final comment.
const stoppedPureReviewScope = (decision:"approved"|"changes_required") => `EXISTS(
 SELECT 1 FROM digital_production_sources s
 JOIN digital_development_documents d ON d.source_id=s.source_id
 JOIN digital_development_final_comments approved ON approved.source_id=s.source_id
   AND approved.comment_id=q.final_comment_id AND approved.version=q.final_comment_version
   AND approved.round_number=1 AND approved.scope_ref='整款' AND approved.is_final
   AND approved.decision='${decision}' AND approved.customer_code IS NOT DISTINCT FROM s.customer_code
 JOIN digital_development_artifact_versions inspected ON inspected.artifact_set_id=q.requested_artifact_set_id
   AND inspected.version=q.requested_artifact_version AND inspected.source_id=s.source_id
   AND inspected.round_number=1 AND inspected.document_version=d.version AND inspected.scope_ref='整款'
   AND inspected.status='published'
 WHERE s.source_id=q.source_id AND q.round_number=1 AND q.scope_ref='整款'
   AND t.node_key='development_size_review' AND t.route_version=1 AND ${stoppedPublishedPureFirstRound}
   AND (${decision==="changes_required"?"t.state='completed' OR ":""}NOT EXISTS(
     SELECT 1 FROM digital_development_final_comments newer
     WHERE newer.source_id=approved.source_id AND newer.round_number=approved.round_number
       AND newer.scope_ref=approved.scope_ref AND newer.is_final AND newer.version>approved.version))
)`;

export const stoppedPureSizeReviewScope = stoppedPureReviewScope("approved");
export const stoppedPureChangesReviewScope = stoppedPureReviewScope("changes_required");
