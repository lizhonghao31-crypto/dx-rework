import {nativeFirstDevelopmentScope} from "./first-development-publication.js";
import {nativeRevisedForLatestFeedback} from "./c2-native-first-revision-scope.js";

// These predicates are embedded only in native first-round queries with the
// fixed aliases s (source), d (current published document), t (original task).
export const stoppedAdmittedFirstRound = `EXISTS(
 SELECT 1 FROM digital_production_orders o
 JOIN digital_preparation_rule_adoptions adopted ON adopted.resource_kind='order'
   AND adopted.resource_id=o.production_order_id AND adopted.creation_event_id=o.creation_event_id
   AND adopted.rule_version='production-readiness-20261101' AND adopted.revision=1
 WHERE o.source_id=s.source_id AND o.source_round=1 AND o.source_version=d.version)`;

// Stopped intake must let an already published pure development source
// continue its original route without inventing a formal-order adoption.
export const stoppedPublishedPureFirstRound = `(
 d.status='published' AND s.design_style_no IS NOT NULL AND d.document->>'craft'='无'
 AND NOT EXISTS(SELECT 1 FROM digital_production_orders formal WHERE formal.source_id=s.source_id)
 AND EXISTS(SELECT 1 FROM digital_development_first_publications first
  JOIN audit_events e ON e.id=first.event_id
  JOIN digital_production_task_access materials ON materials.task_id=d.task_id
    AND materials.source_id=s.source_id AND materials.production_order_id IS NULL
    AND materials.task_kind='development_materials'
  JOIN digital_production_tasks origin ON origin.task_id=materials.task_id
    AND origin.route_instance_id=t.route_instance_id AND origin.route_version=1 AND origin.occurrence=1
    AND origin.node_key='development_materials' AND origin.state='completed'
  WHERE first.source_id=s.source_id AND e.entity_id=s.source_id::text
    AND e.action='digital_development_first_published'
    AND e.after_state->>'workflowScope'='${nativeFirstDevelopmentScope}'))`;

/** Only actual dispatched and received first-round craft may rejoin the
 * original board tail/confirmation while intake is stopped. External wash
 * also requires the completed same-route return. This predicate is
 * not used to change the customer feedback, preparation or C2 admission gates. */
export const stoppedPublishedCraftBoardFirstRound = `(
 ${stoppedPublishedPureFirstRound.replace("d.document->>'craft'='无'","d.document->>'washing' IN ('免洗','外洗')")}
 AND d.document->>'craft'<>'无'
 AND (d.document->>'washing'='免洗' OR EXISTS(
  SELECT 1 FROM digital_development_route_facts received
  JOIN digital_production_tasks wash ON wash.task_id=received.task_id
   AND wash.route_instance_id=t.route_instance_id AND wash.route_version=t.route_version
   AND wash.node_key='development_washing' AND wash.state='completed'
  JOIN digital_production_task_access wash_access ON wash_access.task_id=wash.task_id
   AND wash_access.source_id=s.source_id AND wash_access.production_order_id IS NULL
   AND wash_access.task_kind='development_washing' AND wash_access.required_role='development_clerk'
  WHERE received.source_id=s.source_id AND received.route_version=t.route_version AND received.kind='洗水完成'))
 AND EXISTS(SELECT 1 FROM digital_development_craft_steps steps WHERE steps.source_id=s.source_id
   AND steps.document_version=d.version AND steps.round_number=1 AND steps.kind<>'external_wash')
 AND NOT EXISTS(SELECT 1 FROM digital_development_craft_steps steps WHERE steps.source_id=s.source_id
   AND steps.document_version=d.version AND steps.round_number=1 AND steps.kind<>'external_wash'
   AND (NOT EXISTS(SELECT 1 FROM digital_production_tasks dispatch JOIN digital_production_task_access access USING(task_id)
        WHERE access.source_id=s.source_id AND dispatch.route_instance_id=steps.step_id AND dispatch.node_key='development_craft_dispatch'
         AND dispatch.route_version=1 AND dispatch.state='completed')
     OR NOT EXISTS(SELECT 1 FROM digital_development_craft_attempts attempt
        JOIN digital_development_route_facts received ON received.fact_id=attempt.settled_receipt_id AND received.source_id=s.source_id
         AND received.route_version=1 AND received.kind='工艺文员实收'
        WHERE attempt.step_id=steps.step_id AND attempt.attempt_no=0 AND attempt.ended_at IS NOT NULL))))`;

export const stoppedFirstPublicationPending = `NOT EXISTS(
 SELECT 1 FROM digital_production_orders o JOIN digital_instruction_documents doc USING(production_order_id)
 WHERE o.source_id=s.source_id AND doc.published_version IS NOT NULL)`;

export const stoppedFirstFinalCommentPending = `NOT EXISTS(
 SELECT 1 FROM digital_development_final_comments c
 WHERE c.source_id=s.source_id AND c.round_number=1 AND c.scope_ref='整款' AND c.is_final)`;

export const stoppedFinalApprovalPending = `(${stoppedFirstPublicationPending}
 AND (${stoppedFirstFinalCommentPending} OR ${nativeRevisedForLatestFeedback}))`;

export const stoppedOriginalConfirmation = `(t.node_key='development_confirmation' AND t.route_version=1
 AND t.occurrence=1 AND t.state IN ('ready','completed') AND EXISTS(
  SELECT 1 FROM digital_production_task_dependencies edge
  JOIN digital_production_tasks tail ON tail.task_id=edge.predecessor_id
    AND tail.route_instance_id=t.route_instance_id AND tail.route_version=1
    AND tail.occurrence=1 AND tail.node_key IN ('development_tail_check','development_patch_tail_check') AND tail.state='completed'
  JOIN digital_production_task_access tail_access ON tail_access.task_id=tail.task_id AND tail_access.source_id=s.source_id
    AND tail_access.task_kind=tail.node_key AND tail_access.production_order_id IS NULL
  JOIN digital_development_route_facts f ON f.task_id=tail.task_id AND f.source_id=s.source_id
    AND f.route_version=1 AND f.kind='尾查通过'
  JOIN digital_development_artifact_versions inspected ON inspected.artifact_set_id::text=f.payload#>>'{inspection,artifactRef,id}'
    AND inspected.version::text=f.payload#>>'{inspection,artifactRef,version}' AND inspected.document_version=d.version
  WHERE edge.task_id=t.task_id AND (tail.node_key='development_tail_check' OR EXISTS(
   SELECT 1 FROM digital_development_patch_tasks confirmation
   JOIN digital_development_patch_tasks review ON review.issue_id=confirmation.issue_id AND review.task_id=tail.task_id AND review.purpose='tail'
   JOIN digital_development_patch_issues issue ON issue.issue_id=confirmation.issue_id AND issue.source_id=s.source_id
     AND issue.round_number=1 AND issue.document_version=d.version
   JOIN digital_development_patch_decisions choice ON choice.issue_id=issue.issue_id AND choice.decision='patch'
     AND choice.native_round_id::text=f.payload->>'nativeRoundId'
   WHERE confirmation.task_id=t.task_id AND confirmation.purpose='confirmation'))))`;
